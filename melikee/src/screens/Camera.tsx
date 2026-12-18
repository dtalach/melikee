/**
 * Full-screen camera (Camera Options 1b): opened from the dock, no dock and no
 * top chrome, ✕ returns to wherever you came from.
 *
 * Modes: Scan (captures as soon as it reads a barcode; shutter dims; torch
 * appears), Snap (tap), Say (hold the shutter, let go to search). Swipe across
 * the screen to switch. Every capture is matched for real by /api/match.
 */
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useEffect, useRef, useState } from 'react';
import { Linking, PanResponder, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { hostOf, isExact, matchBadge } from '@/lib/match';
import { cropCenter, preparePhoto } from '@/lib/photo';
import { fillImage, listById, useApp, type CaptureMode } from '@/store/useApp';
import { brand, font, palette } from '@/theme/tokens';
import { Close, Photos, Sparkle, Torch } from '@/ui/icons';
import { Appear, Burst, Flash, SheetOut, Shimmer, Spin, Twinkle } from '@/ui/motion';
import { AccentButton, ChipButton, LimeButton, LimeFill, PhotoBox, RadialGround, SectionLabel, T, Tap, TextLink, Toggle, noOutline } from '@/ui/primitives';

const MODES: CaptureMode[] = ['scan', 'snap', 'say'];
const native = Platform.OS !== 'web';
const MAX_ZOOM = 5;
type Touch = { pageX: number; pageY: number };
/** The pinch in progress, read by gesture handlers between renders (one camera at a time). */
const g8 = { zoom: 1, pinch: null as { dist: number; zoom: number } | null };
const spread = (t: ArrayLike<Touch>) => Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
const BARCODES = ['upc_a', 'upc_e', 'ean13', 'ean8'] as const;

export function Camera() {
  const c = useApp((s) => s.capture);
  const firstRun = useApp((s) => s.firstRun);
  const setCapture = useApp((s) => s.setCapture);
  const runCapture = useApp((s) => s.runCapture);
  const closeCamera = useApp((s) => s.closeCamera);
  const showToast = useApp((s) => s.showToast);

  const cameraRef = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const asked = useRef(false);
  useEffect(() => {
    // Ask as soon as the camera opens (the + tap that opened it counts as the
    // tap browsers want). Already allowed: no prompt, the camera just starts.
    if (asked.current || !permission || permission.granted || !permission.canAskAgain) return;
    asked.current = true;
    requestPermission().catch(() => undefined);
  }, [permission, requestPermission]);
  const live = !!permission?.granted;

  // Pinch to zoom: 1× to 5×. Native zooms the camera itself; the web enlarges
  // the picture and crops the photo to match (browsers rarely let a page zoom the lens).
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    g8.zoom = 1;
    g8.pinch = null;
  }, []);
  const applyZoom = (z: number) => {
    const next = Math.round(Math.min(MAX_ZOOM, Math.max(1, z)) * 20) / 20;
    g8.zoom = next;
    setZoom(next);
  };
  const denied = !!permission && !permission.granted && (!permission.canAskAgain || permission.status === 'denied');
  const ensureCamera = () => {
    if (!native && permission && !permission.granted && permission.canAskAgain) requestPermission().catch(() => undefined);
  };

  // A link on the clipboard offers itself (only when one is actually there).
  const [clip, setClip] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    (async () => {
      try {
        if (useApp.getState().capture.noLens) return;
        if (!(await Clipboard.hasStringAsync())) return;
        const text = (await Clipboard.getStringAsync()).trim();
        if (on && /^https?:\/\/\S+$/i.test(text)) setClip(text);
      } catch {
        // Clipboard can be unavailable (web without permission): no chip then.
      }
    })();
    return () => {
      on = false;
    };
  }, []);

  const [torch, setTorch] = useState(false);
  const idle = c.phase === 'idle';

  // ── Snap ──
  const snap = async () => {
    if (!idle) return;
    ensureCamera();
    if (!live || !cameraRef.current) {
      showToast(denied ? 'Camera’s off — type it or use a screenshot' : 'Allow the camera, then snap');
      if (denied) setCapture({ phase: 'type', typeQ: '' });
      return;
    }
    if (native) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    try {
      const taken = await cameraRef.current.takePictureAsync({ quality: 0.8, base64: !native });
      if (!taken) throw new Error('no photo');
      // The web zooms by enlarging the picture: keep just the middle you saw.
      const shot = !native && g8.zoom > 1 ? await cropCenter(taken, g8.zoom) : taken;
      const prepared = await preparePhoto(shot);
      void runCapture({ source: 'photo', image: prepared.image, uri: prepared.uri, thumb: prepared.thumb });
    } catch {
      showToast(ready ? 'That photo didn’t take — try again' : 'Camera’s still starting — try again');
    }
  };

  // ── Screenshot / camera roll ──
  const fromRoll = async () => {
    if (!idle) return;
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, base64: !native });
      const asset = res.canceled ? null : res.assets[0];
      if (!asset) return;
      const prepared = await preparePhoto({ uri: asset.uri, width: asset.width, height: asset.height, base64: asset.base64 });
      void runCapture({ source: 'screenshot', image: prepared.image, uri: prepared.uri, thumb: prepared.thumb });
    } catch {
      showToast('Couldn’t open your photos');
    }
  };

  // ── Scan ──
  const scanned = useRef(false);
  useEffect(() => {
    if (c.mode === 'scan' && idle) scanned.current = false;
  }, [c.mode, idle]);
  const onBarcode = (r: BarcodeScanningResult) => {
    const digits = r.data.replace(/\D/g, '');
    if (scanned.current || useApp.getState().capture.phase !== 'idle' || digits.length < 6) return;
    scanned.current = true;
    if (native) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    void runCapture({ source: 'barcode', upc: digits });
  };

  // ── Say: hold the shutter, let go to search ──
  const finalRef = useRef('');
  useSpeechRecognitionEvent('result', (e) => {
    const text = e.results[0]?.transcript ?? '';
    finalRef.current = text;
    setCapture({ transcript: text });
  });
  useSpeechRecognitionEvent('end', () => {
    const st = useApp.getState().capture;
    setCapture({ listening: false });
    const said = finalRef.current.trim();
    finalRef.current = '';
    // What you said lands in the text box, so a misheard word is one tap to fix before searching.
    if (st.phase === 'idle' && st.mode === 'say' && said) setCapture({ phase: 'type', typeQ: said, typeHeard: true });
  });
  useSpeechRecognitionEvent('error', (e) => {
    setCapture({ listening: false });
    showToast(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'MeLikee needs the mic to hear you' : e.error === 'no-speech' ? 'Didn’t hear anything — hold and say it' : 'Couldn’t listen — try typing it');
  });
  const listen = async () => {
    try {
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
        showToast('Voice isn’t available here — type it instead');
        setCapture({ phase: 'type', typeQ: '' });
        return;
      }
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        showToast('MeLikee needs the mic to hear you');
        return;
      }
      finalRef.current = '';
      setCapture({ listening: true, transcript: '' });
      ExpoSpeechRecognitionModule.start({ lang: 'en-US', interimResults: true, continuous: false });
    } catch {
      setCapture({ listening: false });
    }
  };
  const stopListening = () => {
    if (useApp.getState().capture.listening) ExpoSpeechRecognitionModule.stop();
  };

  const setMode = (m: CaptureMode) => {
    ensureCamera();
    setCapture({ mode: m });
  };

  // Swipe the screen to move between modes.
  // Two fingers: pinch to zoom.
  const [pan] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: (e) => e.nativeEvent.touches.length >= 2,
      onMoveShouldSetPanResponder: (e, g) => e.nativeEvent.touches.length >= 2 || (Math.abs(g.dx) > 30 && Math.abs(g.dy) < 30),
      onPanResponderTerminationRequest: () => !g8.pinch,
      onPanResponderMove: (e) => {
        const t = e.nativeEvent.touches as unknown as ArrayLike<Touch>;
        if (t.length < 2) return;
        const d = spread(t);
        if (!g8.pinch) g8.pinch = { dist: d, zoom: g8.zoom };
        else if (g8.pinch.dist > 0) applyZoom(g8.pinch.zoom * (d / g8.pinch.dist));
      },
      onPanResponderRelease: (_, g) => {
        if (g8.pinch) {
          g8.pinch = null;
          return;
        }
        const st = useApp.getState().capture;
        if (st.phase !== 'idle' || Math.abs(g.dx) < 60) return;
        const i = MODES.indexOf(st.mode) + (g.dx < 0 ? 1 : -1);
        if (i >= 0 && i < MODES.length) useApp.getState().setCapture({ mode: MODES[i] });
      },
    }),
  );

  // Holding the shutter is Say: switch on press-and-hold, search on release.
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holding = useRef(false);
  // The finger that opened the camera from the dock's + can lift over this
  // shutter; ignore it for a moment so it doesn't snap or start Say.
  const openedAt = useRef(0);
  useEffect(() => {
    openedAt.current = Date.now();
  }, []);
  const justOpened = () => Date.now() - openedAt.current < 500;
  const onPressIn = () => {
    holding.current = false;
    if (justOpened()) return;
    holdTimer.current = setTimeout(() => {
      holding.current = true;
      if (native) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
      setCapture({ mode: 'say' });
      void listen();
    }, c.mode === 'say' ? 0 : 450);
  };
  const onPressOut = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    if (holding.current) stopListening();
  };
  const onShutter = () => {
    if (justOpened()) return;
    if (holding.current) {
      holding.current = false;
      return;
    }
    if (c.mode === 'say') showToast('Hold the shutter and say what you want');
    else if (c.mode === 'snap') void snap();
  };

  const pasteClip = () => {
    const url = clip;
    setClip(null);
    if (url) void runCapture({ source: 'link', url });
    else setCapture({ phase: 'type', typeQ: '' });
  };

  return (
    <View style={{ flex: 1, backgroundColor: brand.camBottom, overflow: 'hidden' }} {...pan.panHandlers}>
      <RadialGround inner={brand.camTop} outer={brand.camBottom} cy="35%" rx="70%" ry="65%" />
      {live && !denied && !c.noLens ? (
        <View style={[StyleSheet.absoluteFill, !native && zoom > 1 ? { transform: [{ scale: zoom }] } : null]}>
        <CameraView
          ref={cameraRef}
          style={StyleSheet.absoluteFill}
          facing="back"
          zoom={native ? ((zoom - 1) / (MAX_ZOOM - 1)) * 0.5 : 0}
          onCameraReady={() => setReady(true)}
          enableTorch={torch && c.mode === 'scan'}
          barcodeScannerSettings={{ barcodeTypes: [...BARCODES] }}
          onBarcodeScanned={c.mode === 'scan' && idle ? onBarcode : undefined}
        />
        </View>
      ) : null}
      {live && !denied && !c.noLens && zoom > 1 && idle ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 252, alignItems: 'center', zIndex: 3 }}>
          <Tap onPress={() => applyZoom(1)} accessibilityLabel="Zoom back out" style={{ backgroundColor: 'rgba(10,8,16,0.55)', borderRadius: 999, paddingVertical: 6, paddingHorizontal: 12 }}>
            <T size={12} w={700} color={brand.camText}>
              {zoom.toFixed(1)}×
            </T>
          </Tap>
        </View>
      ) : null}

      {clip && idle && !denied ? (
        <View style={{ position: 'absolute', top: 66, left: 0, right: 0, alignItems: 'center', zIndex: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: palette.bg, borderRadius: 999, paddingVertical: 4, paddingLeft: 16, paddingRight: 4, boxShadow: '0 4px 16px rgba(0,0,0,0.18)' }}>
            <Tap onPress={pasteClip} style={{ flexShrink: 1 }}>
              <T size={13} color={palette.text} numberOfLines={1}>
                Copied link · <T size={13} color={palette.muted}>{hostOf(clip).slice(0, 18)}…</T>
              </T>
            </Tap>
            <Tap onPress={pasteClip} style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: 6 }}>
              <T size={13} w={500} color={palette.text} style={{ textDecorationLine: 'underline' }}>
                Add
              </T>
            </Tap>
            <Tap onPress={() => setClip(null)} accessibilityLabel="Dismiss" style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
              <Close size={12} color={palette.muted} />
            </Tap>
          </View>
        </View>
      ) : null}

      {c.mode === 'scan' && idle && !denied ? (
        <Tap
          onPress={() => setTorch((t) => !t)}
          accessibilityRole="switch"
          accessibilityLabel="Flashlight"
          accessibilityState={{ checked: torch }}
          style={{ position: 'absolute', top: 70, right: 18, zIndex: 3, width: 44, height: 44, borderRadius: 22, backgroundColor: torch ? brand.lime : palette.card, alignItems: 'center', justifyContent: 'center' }}
        >
          <Torch color={torch ? brand.limeInk : palette.text} fill={torch ? brand.limeInk : 'none'} />
        </Tap>
      ) : null}

      {idle ? <IdleLayer mode={c.mode} firstRun={firstRun} denied={denied} live={live} onPaste={pasteClip} onRoll={fromRoll} /> : null}
      {c.phase === 'snap' ? <Flash /> : null}
      {c.phase === 'scan' ? <Matching /> : null}
      {c.phase === 'found' || c.phase === 'fly' ? <FoundSheet /> : null}
      {c.phase === 'fly' ? <FlyBurst /> : null}
      {c.phase === 'nomatch' ? <MissSheet /> : null}
      {c.phase === 'alts' ? <Alternates /> : null}
      {c.phase === 'type' ? <TypeIt /> : null}

      {c.phase === 'alts' || c.phase === 'type' || c.phase === 'scan' ? (
        <Tap
          onPress={useApp.getState().resetCapture}
          accessibilityLabel="Cancel"
          style={{ position: 'absolute', top: 70, left: 16, zIndex: 6, width: 34, height: 34, borderRadius: 17, backgroundColor: palette.cardT, borderWidth: 1, borderColor: palette.vio44, alignItems: 'center', justifyContent: 'center' }}
        >
          <Close size={14} strokeWidth={1.6} color={palette.muted} />
        </Tap>
      ) : null}

      {idle ? (
        <>
          <LinearGradient pointerEvents="none" colors={['rgba(10,8,16,0)', 'rgba(10,8,16,0.85)']} locations={[0, 0.45]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 240 }} />
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: 40, zIndex: 4, alignItems: 'center', gap: 14 }}>
            {firstRun ? (
              <T size={12.5} w={600} color={brand.camSoft}>
                {c.mode === 'snap' ? 'Tap to snap · hold for voice · swipe for modes' : c.mode === 'scan' ? 'Point at any barcode' : 'Hold the shutter and say what you want'}
              </T>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 22, alignItems: 'center' }}>
              {MODES.map((m) => (
                <Tap key={m} onPress={() => setMode(m)} accessibilityState={{ selected: c.mode === m }} style={{ paddingVertical: 10, paddingHorizontal: 2 }}>
                  <T size={12} w={c.mode === m ? 500 : 400} color={c.mode === m ? brand.camText : brand.camSoft} style={{ letterSpacing: 1.6, textTransform: 'uppercase' }}>
                    {m}
                  </T>
                  <View style={{ height: 1, marginTop: 4, backgroundColor: c.mode === m ? brand.camText : 'transparent' }} />
                </Tap>
              ))}
            </View>
            <View style={{ width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 34 }}>
              <Tap onPress={fromRoll} accessibilityLabel="Add from a screenshot">
                <LinearGradient colors={[palette.ph1, palette.ph2]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 46, height: 46, borderRadius: 12, borderWidth: 2, borderColor: brand.camText, alignItems: 'center', justifyContent: 'center' }}>
                  <Photos color={brand.camText} />
                </LinearGradient>
              </Tap>
              <Pressable
                onPress={onShutter}
                onPressIn={onPressIn}
                onPressOut={onPressOut}
                accessibilityRole="button"
                accessibilityLabel={c.mode === 'say' ? 'Hold and say what you want' : 'Snap'}
                style={{ width: 82, height: 82, borderRadius: 41, borderWidth: 3.5, borderColor: 'rgba(246,242,255,0.92)', alignItems: 'center', justifyContent: 'center', opacity: c.mode === 'scan' ? 0.45 : 1, transform: [{ scale: c.listening ? 1.08 : 1 }] }}
              >
                <LinearGradient
                  colors={[brand.limeTop, brand.lime, brand.limeDeep]}
                  locations={[0, 0.55, 1]}
                  start={{ x: 0.3, y: 0.25 }}
                  end={{ x: 1, y: 1 }}
                  style={{ width: 64, height: 64, borderRadius: 32, boxShadow: `0 0 ${c.listening ? 40 : 26}px rgba(200,245,66,0.5)` }}
                />
              </Pressable>
              <Tap onPress={closeCamera} accessibilityLabel="Close camera" style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: 'rgba(246,242,255,0.14)', alignItems: 'center', justifyContent: 'center' }}>
                <Close color={brand.camText} />
              </Tap>
            </View>
          </View>
        </>
      ) : null}
    </View>
  );
}

function IdleLayer({ mode, firstRun, denied, live, onPaste, onRoll }: { mode: CaptureMode; firstRun: boolean; denied: boolean; live: boolean; onPaste: () => void; onRoll: () => void }) {
  const showToast = useApp((s) => s.showToast);
  const transcript = useApp((s) => s.capture.transcript);
  const listening = useApp((s) => s.capture.listening);
  const setCapture = useApp((s) => s.setCapture);
  return (
    <>
      {mode === 'scan' && !denied ? (
        <>
          <View pointerEvents="none" style={{ position: 'absolute', left: '50%', top: '40%', width: 240, height: 120, marginLeft: -120, marginTop: -60, borderRadius: 14, borderWidth: 2, borderColor: brand.lime, boxShadow: '0 0 0 2000px rgba(0,0,0,0.35)', overflow: 'hidden' }}>
            <Twinkle period={1200} style={{ position: 'absolute', left: 10, right: 10, top: 58 }}>
              <View style={{ height: 2, backgroundColor: brand.pink, boxShadow: `0 0 10px ${brand.pink}` }} />
            </Twinkle>
          </View>
          <T size={12.5} w={600} color={brand.camText} style={{ position: 'absolute', left: 0, right: 0, top: '49%', textAlign: 'center', marginTop: 16, textShadowColor: 'rgba(12,12,12,0.8)', textShadowRadius: 8 }}>
            {live ? 'Hold steady on the barcode' : 'Allow the camera to scan barcodes'}
          </T>
        </>
      ) : null}

      {denied ? (
        <View style={{ position: 'absolute', left: 28, right: 28, top: '22%', zIndex: 2, backgroundColor: palette.card, borderWidth: 1, borderColor: palette.vio33, borderRadius: 18, padding: 18, gap: 10 }}>
          <T size={16} w={800} style={{ textAlign: 'center' }}>
            Camera’s off for MeLikee
          </T>
          <T size={12} color={palette.muted} style={{ textAlign: 'center', lineHeight: 18 }}>
            No problem. Add from a screenshot or a link instead, or turn the camera on in Settings.
          </T>
          <LimeButton label="Use a screenshot" size={13} pad={11} onPress={onRoll} />
          <AccentButton label="Paste a link" size={13} pad={11} onPress={onPaste} />
          <Tap
            onPress={() => {
              if (native) Linking.openSettings().catch(() => undefined);
              else showToast('Turn the camera on in your browser’s site settings');
            }}
            style={{ alignItems: 'center', paddingVertical: 4 }}
          >
            <T size={12} w={700} color={palette.muted}>
              Open Settings
            </T>
          </Tap>
        </View>
      ) : null}


      {mode === 'say' ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top: '52%', alignItems: 'center', gap: 8 }}>
          <View style={{ flexDirection: 'row', gap: 4, alignItems: 'flex-end', height: 26, opacity: listening ? 1 : 0.4 }}>
            {[10, 22, 15, 24].map((h, i) =>
              listening ? (
                <Twinkle key={i} period={1000} delay={i * 150}>
                  <View style={{ width: 4, height: h, borderRadius: 2, backgroundColor: brand.lime }} />
                </Twinkle>
              ) : (
                <View key={i} style={{ width: 4, height: h, borderRadius: 2, backgroundColor: brand.lime }} />
              ),
            )}
          </View>
          <T size={13} w={600} color={palette.soft} style={{ maxWidth: 260, textAlign: 'center' }}>
            {transcript ? `“${transcript}”` : listening ? 'Listening…' : 'Hold the shutter and say what you want'}
          </T>
          {!listening ? (
            <Tap
              onPress={() => setCapture({ phase: 'type', typeQ: '', typeHeard: false })}
              accessibilityLabel="Type it instead"
              style={{ marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: 'rgba(246,242,255,0.35)', backgroundColor: 'rgba(12,12,12,0.45)', borderRadius: 999, paddingVertical: 8, paddingHorizontal: 16 }}
            >
              <T size={12.5} w={700} color={brand.camText}>
                or type it
              </T>
            </Tap>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

function Matching() {
  const c = useApp((s) => s.capture);
  const [h, setH] = useState(800);
  const label = c.input?.source === 'voice' ? `“${c.input.query}”` : c.input?.source === 'link' ? hostOf(c.input.url) : c.input?.source === 'search' ? `“${c.input.query}”` : c.fromRoll ? 'your screenshot' : 'your shot';
  return (
    <View style={StyleSheet.absoluteFill} onLayout={(e) => setH(e.nativeEvent.layout.height)}>
      <LinearGradient colors={[brand.shotTop, brand.shotBottom]} start={{ x: 0.3, y: 0 }} end={{ x: 0.7, y: 1 }} style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
        {c.shotUri ? (
          <PhotoBox uri={c.shotUri} fit="cover" label="" style={StyleSheet.absoluteFill} />
        ) : (
          <T size={11} color="#b8aec8" style={{ maxWidth: 260, textAlign: 'center' }}>
            {label}
          </T>
        )}
      </LinearGradient>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
        <Shimmer height={h}>
          <LinearGradient colors={['rgba(200,245,66,0)', 'rgba(200,245,66,0.28)', 'rgba(200,245,66,0)']} style={{ flex: 1 }} />
        </Shimmer>
      </View>
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 64, alignItems: 'center', paddingHorizontal: 24 }}>
        <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(20,16,31,0.75)', borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14, maxWidth: '100%' }}>
          <Spin>
            <Sparkle size={13} color={brand.lime} />
          </Spin>
          <T size={12.5} w={600} color={brand.camText} numberOfLines={1} style={{ flexShrink: 1 }}>
            {c.note}
          </T>
        </View>
      </View>
    </View>
  );
}

function ShotDim() {
  return <LinearGradient pointerEvents="none" colors={[brand.shotTop, brand.shotBottom]} start={{ x: 0.3, y: 0 }} end={{ x: 0.7, y: 1 }} style={[StyleSheet.absoluteFill, { opacity: 0.6 }]} />;
}

/** The found sheet: photo, name, price and a few spec rows, then "Want it". */
function FoundSheet() {
  const c = useApp((s) => s.capture);
  // This add's list: a one-off "For" list if one was picked, else your own last-used list.
  const destId = useApp((s) => s.capture.dest ?? s.lastList);
  const dest = useApp((s) => listById(s, s.capture.dest ?? s.lastList));
  const allLists = useApp((s) => s.lists);
  const lists = allLists.filter((l) => !l.archived && !l.forPerson);
  const others = allLists.filter((l) => !l.archived && !!l.forPerson);
  const destLabel = dest.forPerson ? `For ${dest.forPerson.name}` : dest.name;
  const dupe = useApp((s) => (c.match ? s.items.find((i) => i.name === c.match!.name && !i.pending) : undefined));
  const dupeList = useApp((s) => (dupe ? listById(s, dupe.list).name : ''));
  const set = useApp((s) => s.setCapture);
  const pickVariant = useApp((s) => s.pickVariant);
  const reset = useApp((s) => s.resetCapture);
  const wantIt = useApp((s) => s.wantIt);
  const m = c.match;
  if (!m) return null;
  const exact = isExact(m);
  const stores = [{ store: m.store, price: m.price, best: true }, ...(m.others ?? []).map((x) => ({ ...x, best: false }))];
  const hasAlts = c.alternates.length > 1;

  // One spec row: small-caps label on the left, the value (or control) on the right.
  // A row with no action of its own is a plain View, so controls inside it stay tappable.
  const row = (label: string, value: React.ReactNode, onPress?: () => void, a11y?: string) => {
    const style = { flexDirection: 'row' as const, alignItems: 'center' as const, minHeight: 48, borderTopWidth: 1, borderTopColor: palette.vio33, gap: 12 };
    const inner = (
      <>
        <SectionLabel style={{ width: 104 }}>{label}</SectionLabel>
        <View style={{ flex: 1, alignItems: 'flex-end' }}>{typeof value === 'string' ? <T size={14}>{value}</T> : value}</View>
      </>
    );
    return onPress ? (
      <Tap onPress={onPress} accessibilityLabel={a11y} style={style}>
        {inner}
      </Tap>
    ) : (
      <View style={style}>{inner}</View>
    );
  };
  const optionLabel = m.optionLabel || 'Color';
  const hasVariants = (m.variants?.length ?? 0) > 1;

  return (
    <>
      <ShotDim />
      <SheetOut active={c.phase === 'fly'} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 5 }}>
        <Appear distance={60} duration={300}>
          <ScrollView
            bounces={false}
            style={{ maxHeight: 680 }}
            contentContainerStyle={{ backgroundColor: palette.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 10, paddingHorizontal: 24, paddingBottom: 34, gap: 14, boxShadow: '0 -20px 40px rgba(0,0,0,0.12)' }}
          >
            <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: palette.vio55, alignSelf: 'center' }} />
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <SectionLabel style={{ flex: 1 }}>{matchBadge(m, c.chosen)}</SectionLabel>
              <Tap onPress={reset} accessibilityLabel="Close" style={{ width: 44, height: 44, marginRight: -12, alignItems: 'center', justifyContent: 'center' }}>
                <Close size={13} strokeWidth={1.3} color={palette.text} />
              </Tap>
            </View>
            <PhotoBox
              uri={m.image}
              // Your shot stands in only while it's the colour you photographed.
              fallback={c.variant && c.variant !== m.color && m.optionChangesLook !== false ? null : c.shotUri}
              label="finding a photo…"
              light
              style={{ height: 190, borderRadius: 6 }}
            >
              {!exact && c.shotUri && m.image ? (
                <View style={{ position: 'absolute', left: 10, bottom: 10, width: 54, height: 54, borderRadius: 6, borderWidth: 2, borderColor: palette.bg, overflow: 'hidden' }}>
                  <PhotoBox uri={c.shotUri} fit="cover" label="you" style={{ flex: 1 }} />
                </View>
              ) : null}
            </PhotoBox>
            <View style={{ gap: 4 }}>
              <T size={22} w={300} style={{ lineHeight: 28, letterSpacing: -0.4 }}>
                {m.name}
              </T>
              {m.searching ? (
                <T size={13} color={palette.muted} accessibilityLabel="Finding stores and prices">
                  Finding stores and prices… you can save it now
                </T>
              ) : (
                <T size={28} w={300} style={{ letterSpacing: -0.6 }}>
                  {m.price}
                </T>
              )}
            </View>
            {dupe ? (
              <T size={13} color={brand.pink}>
                Already in {dupeList}
              </T>
            ) : null}
            <View>
              {m.searching
                ? null
                : row(
                    'Store',
                    <T size={14}>
                      {m.store}
                      {stores.length > 1 ? (
                        <T size={14} color={palette.muted} style={{ textDecorationLine: 'underline' }}>
                          {'  '}
                          {c.storesOpen ? 'hide' : `+${stores.length - 1} more`}
                        </T>
                      ) : null}
                    </T>,
                    stores.length > 1 ? () => set({ storesOpen: !c.storesOpen }) : undefined,
                  )}
              {c.storesOpen ? (
                <View style={{ paddingBottom: 8 }}>
                  {stores.map((s, i) => (
                    <View key={s.store + i} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7, paddingLeft: 116 }}>
                      <T size={13} color={palette.soft}>
                        {s.store}
                      </T>
                      <T size={13} w={s.best ? 500 : 400} color={s.best ? palette.text : palette.soft}>
                        {s.price}
                      </T>
                    </View>
                  ))}
                </View>
              ) : null}
              {hasVariants
                ? row(
                    optionLabel,
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingVertical: 6 }}>
                      {m.variants!.map((v) => {
                        const on = (c.variant ?? m.color) === v;
                        return (
                          <Tap
                            key={v}
                            onPress={() => pickVariant(v)}
                            accessibilityRole="button"
                            accessibilityState={{ selected: on }}
                            accessibilityLabel={`${optionLabel} ${v}`}
                            style={{ paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: on ? palette.text : 'transparent' }}
                          >
                            <T size={14} color={on ? palette.text : palette.muted}>
                              {v}
                            </T>
                          </Tap>
                        );
                      })}
                    </ScrollView>,
                  )
                : null}
              {row(
                hasVariants ? 'Size' : 'Size / color',
                <T size={14} color={c.size ? palette.text : palette.muted} style={c.size ? undefined : { textDecorationLine: 'underline' }}>
                  {c.size || 'Add'}
                </T>,
                () => set({ sizeEditing: !c.sizeEditing }),
                hasVariants ? 'Size' : 'Size or color',
              )}
              {c.sizeEditing ? (
                <TextInput
                  value={c.size}
                  onChangeText={(v) => set({ size: v })}
                  placeholder={hasVariants ? 'Size — e.g. M, 9.5' : 'Size, color — e.g. M, black'}
                  placeholderTextColor={palette.muted}
                  autoFocus
                  style={{ backgroundColor: palette.inset, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 14, marginBottom: 10, fontSize: 14, fontFamily: font[400], color: palette.text , ...noOutline }}
                />
              ) : null}
              {row(
                'Add to',
                <T size={14}>
                  {destLabel} <T size={11} color={palette.muted}>▾</T>
                </T>,
                () => set({ destOpen: !c.destOpen }),
                `Add to ${destLabel}`,
              )}
              {c.destOpen ? (
                <View style={{ paddingBottom: 8 }}>
                  {[...lists, ...others].map((l, n) => {
                    const on = l.id === destId;
                    const label = l.forPerson ? `For ${l.forPerson.name}` : l.name;
                    return (
                      <View key={l.id}>
                        {l.forPerson && n === lists.length ? (
                          <SectionLabel style={{ alignSelf: 'flex-end', marginTop: 8, marginBottom: 2 }}>Gift ideas for others</SectionLabel>
                        ) : null}
                        <Tap
                          onPress={() => {
                            // Your own list becomes the one used last; a "For" list is for this add only.
                            if (l.forPerson) set({ dest: l.id, destOpen: false });
                            else {
                              useApp.setState({ lastList: l.id });
                              set({ dest: undefined, destOpen: false });
                            }
                          }}
                          accessibilityLabel={label}
                          style={{ minHeight: 40, justifyContent: 'center', alignItems: 'flex-end' }}
                        >
                          <T size={14} w={on ? 500 : 400} color={on ? palette.text : palette.soft}>
                            {on ? `✓ ${label}` : label}
                          </T>
                        </Tap>
                      </View>
                    );
                  })}
                </View>
              ) : null}
              {row('Really want', <Toggle on={c.star} />, () => set({ star: !c.star }), 'Really want')}
            </View>
            <View style={{ gap: 4, marginTop: 4 }}>
              <LimeButton label={dupe ? 'Add again' : 'Want it'} onPress={wantIt} />
              <TextLink
                label={exact ? 'Wrong product?' : 'Not it'}
                color={palette.soft}
                style={{ alignSelf: 'center' }}
                onPress={() => set(hasAlts ? { phase: 'alts' } : { phase: 'type', typeQ: m.searching ? m.name : '' })}
              />
            </View>
          </ScrollView>
        </Appear>
      </SheetOut>
    </>
  );
}

function FlyBurst() {
  const sparks = [
    { dx: -34, dy: -26, d: 550, s: 13, c: brand.lime },
    { dx: 32, dy: -30, d: 580, s: 11, c: brand.pink },
    { dx: -20, dy: 24, d: 600, s: 10, c: palette.vio },
    { dx: 40, dy: 14, d: 620, s: 9, c: brand.lime },
    { dx: -42, dy: 6, d: 560, s: 9, c: brand.pink },
  ];
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: '50%', bottom: 36, zIndex: 2 }}>
      {sparks.map((p, i) => (
        <Burst key={i} dx={p.dx} dy={p.dy} delay={p.d}>
          <Sparkle size={p.s} color={p.c} />
        </Burst>
      ))}
    </View>
  );
}

function MissSheet() {
  const c = useApp((s) => s.capture);
  const set = useApp((s) => s.setCapture);
  const reset = useApp((s) => s.resetCapture);
  const runCapture = useApp((s) => s.runCapture);
  const savePending = useApp((s) => s.savePending);
  const showToast = useApp((s) => s.showToast);
  const miss = c.miss;
  if (!miss) return null;
  const isLink = c.input?.source === 'link';
  const isPhoto = c.input?.source === 'photo' || c.input?.source === 'screenshot';
  // An error (not a "nothing found") can just be tried again with the same input.
  const retry = miss.kind === 'error' && c.input ? () => void runCapture(c.input!) : reset;
  const canSave = c.fixItem == null && !!c.input;
  return (
    <>
      <ShotDim />
      <Appear style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 5 }} distance={60} duration={300}>
        <View style={{ backgroundColor: palette.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 16, paddingHorizontal: 18, paddingBottom: 34, gap: 11, boxShadow: '0 -12px 40px rgba(0,0,0,0.55)' }}>
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            {c.shotUri ? (
              <PhotoBox uri={c.shotUri} fit="cover" label="" style={{ width: 58, height: 58, borderRadius: 12 }} />
            ) : (
              <LinearGradient colors={[brand.shotTop, brand.shotBottom]} style={{ width: 58, height: 58, borderRadius: 12 }} />
            )}
            <View style={{ flex: 1 }}>
              <T size={17} w={800}>
                {miss.title}
              </T>
              <T size={12} color={palette.muted} style={{ lineHeight: 17, marginTop: 2 }}>
                {miss.body}
              </T>
            </View>
          </View>
          <ChipButton label="Try again" onPress={retry} />
          <AccentButton label="Type it instead" width={1} onPress={() => set({ phase: 'type', typeQ: c.input && 'query' in c.input ? c.input.query : '' })} />
          {canSave ? (
            <LimeButton
              label={isLink ? 'Save link anyway' : isPhoto ? 'Save photo, keep matching' : 'Save it, keep matching'}
              size={13.5}
              pad={12}
              onPress={() => {
                savePending();
                showToast('Saved — we’ll keep matching it');
              }}
            />
          ) : null}
        </View>
      </Appear>
    </>
  );
}

/** "Which one is it?" — near matches from the search, also used by "Wrong product?". */
function Alternates() {
  const c = useApp((s) => s.capture);
  const set = useApp((s) => s.setCapture);
  const fixWith = useApp((s) => s.fixWith);
  const reset = useApp((s) => s.resetCapture);
  const savePending = useApp((s) => s.savePending);
  const showToast = useApp((s) => s.showToast);
  const fixing = c.fixItem != null;
  return (
    <Appear style={[StyleSheet.absoluteFill, { justifyContent: 'center', paddingHorizontal: 34, gap: 9, backgroundColor: 'rgba(10,8,16,0.55)' }]}>
      <T size={15} w={800} color={brand.camText} style={{ textAlign: 'center', marginBottom: 4 }}>
        Which one is it?
      </T>
      {c.alternates.map((a, i) => (
        <Tap
          key={a.name + i}
          onPress={() => (fixing ? fixWith(a) : (set({ chosen: i, match: a, variant: null, phase: 'found' }), fillImage(a)))}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: palette.card, borderWidth: 2, borderColor: !fixing && c.match?.name === a.name ? brand.lime : palette.vio44, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 12 }}
        >
          <PhotoBox uri={a.image} label="photo" labelSize={8} style={{ width: 42, height: 42, borderRadius: 9 }} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <T size={12.5} w={700} style={{ lineHeight: 16 }} numberOfLines={2}>
              {a.name}
            </T>
            <T size={11} color={palette.muted} numberOfLines={1}>
              {a.tag} · {a.store}
            </T>
          </View>
          <T size={12.5} w={700} color={palette.limeText}>
            {a.price}
          </T>
        </Tap>
      ))}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
        <AccentButton label="Type it instead" size={12.5} pad={11} width={1} flex onPress={() => set({ phase: 'type', typeQ: '' })} />
        <ChipButton
          label={fixing ? 'Keep as is' : c.input?.source === 'photo' || c.input?.source === 'screenshot' ? 'Save photo' : 'Save for later'}
          size={12.5}
          pad={11}
          flex
          onPress={() => {
            if (fixing) {
              reset();
              return;
            }
            savePending();
            showToast('Saved — we’ll keep matching it');
          }}
        />
      </View>
    </Appear>
  );
}

function TypeIt() {
  const c = useApp((s) => s.capture);
  const set = useApp((s) => s.setCapture);
  const runCapture = useApp((s) => s.runCapture);
  const openAlternates = useApp((s) => s.openAlternates);
  const q = c.typeQ.trim();
  const search = () => {
    if (!q) return;
    if (c.fixItem != null) void openAlternates(c.fixItem, q);
    // Said and (maybe) fixed: still read as speech, which is looser than a typed search.
    else void runCapture({ source: c.typeHeard ? 'voice' : 'search', query: q });
  };
  return (
    <View style={StyleSheet.absoluteFill}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(10,8,16,0.85)' }]} />
      <Appear style={{ position: 'absolute', left: 24, right: 24, top: '26%', zIndex: 5, gap: 12 }}>
        <T size={18} w={800} color={brand.camText}>
          {c.typeHeard ? 'Is this right?' : 'What is it?'}
        </T>
        <T size={12} color={brand.camSoft} style={{ marginTop: -6 }}>
          {c.typeHeard ? 'Here’s what we heard. Fix anything we got wrong, then search.' : 'Brand and name work best, like “Stanley tumbler 40oz pink”. Or tap the mic on your keyboard to say it.'}
        </T>
        <TextInput
          value={c.typeQ}
          onChangeText={(v) => set({ typeQ: v })}
          accessibilityLabel="What is it?"
          onSubmitEditing={search}
          placeholder="e.g. Stanley tumbler, pink"
          placeholderTextColor={palette.muted}
          autoFocus
          returnKeyType="search"
          style={{ backgroundColor: palette.card, borderWidth: 1, borderColor: palette.vio55, borderRadius: 14, paddingVertical: 13, paddingHorizontal: 14, fontSize: 14, fontFamily: font[600], color: palette.text , ...noOutline }}
        />
        <Tap onPress={search} disabled={!q} style={{ opacity: q ? 1 : 0.45 }}>
          <LimeFill style={{ paddingVertical: 13, alignItems: 'center' }}>
            <T size={14} w={800} color={brand.limeInk}>
              Search
            </T>
          </LimeFill>
        </Tap>
      </Appear>
    </View>
  );
}
