/**
 * Settings → Chrome extension: connect this browser for one-click adds, and
 * see or disconnect the browsers that are connected.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { ago, shortDate } from '@/lib/dates';
import { connectBrowser, disconnectBrowser, extState, listBrowsers, type Browser } from '@/lib/ext';
import { useApp } from '@/store/useApp';
import { brand, palette } from '@/theme/tokens';
import { LimeButton, SectionLabel, SheetTitle, T, TextLink } from '@/ui/primitives';

export function ExtSheet() {
  const secret = useApp((s) => s.ownerSecret);
  const showToast = useApp((s) => s.showToast);
  const [here, setHere] = useState(extState);
  const [list, setList] = useState<Browser[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    listBrowsers(secret).then(
      (b) => live && setList(b),
      (e: Error) => live && setProblem(e.message),
    );
    return () => {
      live = false;
    };
  }, [secret]);

  const refresh = async () => {
    setHere(extState());
    setList(await listBrowsers(secret));
  };

  const connect = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await connectBrowser(secret);
      await refresh();
      showToast('Connected — click MeLikee on any shop');
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const drop = async (b: Browser) => {
    setProblem(null);
    try {
      await disconnectBrowser(secret, b.id);
      await refresh();
      showToast(`${b.name} disconnected`);
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  return (
    <>
      <SheetTitle sub="On any shop’s product page, click MeLikee in Chrome’s toolbar: it’s added to the list you used last, no extra steps.">Chrome extension</SheetTitle>

      {!here.installed ? (
        <T size={13} color={palette.soft} style={{ lineHeight: 20 }}>
          The MeLikee extension isn’t in this browser. Open this page in the Chrome that has it to connect.
        </T>
      ) : here.connected ? (
        <T size={14} w={500}>
          This browser is connected ✓
        </T>
      ) : (
        <View style={{ gap: 8 }}>
          <LimeButton label={busy ? 'Connecting…' : 'Connect this browser'} onPress={connect} disabled={busy} />
          <T size={12} color={palette.muted} style={{ lineHeight: 18 }}>
            The extension gets its own key that can only add to your lists. It can’t see or delete anything.
          </T>
        </View>
      )}

      {problem ? (
        <T size={12.5} color={brand.pink} style={{ lineHeight: 18 }}>
          {problem}
        </T>
      ) : null}

      <SectionLabel>CONNECTED BROWSERS</SectionLabel>
      {list == null && !problem ? (
        <ActivityIndicator color={palette.muted} />
      ) : list?.length ? (
        list.map((b) => (
          <View key={b.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <T size={14}>
                {b.name}
                {here.id === b.id ? ' · this one' : ''}
              </T>
              <T size={12} color={palette.muted}>
                connected {shortDate(b.at)}
                {b.used ? ` · last add ${ago(b.used) === 'now' ? 'just now' : `${ago(b.used)} ago`}` : ''}
              </T>
            </View>
            <TextLink label="Disconnect" onPress={() => void drop(b)} accessibilityLabel={`Disconnect ${b.name}`} />
          </View>
        ))
      ) : (
        <T size={13} color={palette.muted}>
          None yet.
        </T>
      )}
    </>
  );
}
