/**
 * Onboarding. MeLikee is 13+ only, and every account is a verified phone.
 *
 *   sign up:  birthday (13+) → phone → code → name + handle → parent (under 18, optional)
 *             → where new shinies go → find your people
 *   sign in:  phone → code → back in, with the lists you'd shared
 *   verify:   for anyone already using the app without a verified phone
 */
import { useEffect, useState } from 'react';
import { Linking, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { handleNote, useHandleCheck } from '@/components/useHandleCheck';
import { GoogleButton, googleAvailable } from '@/components/GoogleButton';
import { formatPhone, googleSignIn, phoneDigits, sendCode, verifyCode } from '@/lib/auth';
import type { VerifyResponse } from '@/lib/authContract';
import { ageOn, DAYS, MONTHS, type Month } from '@/lib/dates';
import { useApp } from '@/store/useApp';
import { brand, font, palette } from '@/theme/tokens';
import { Chevron } from '@/ui/icons';
import { Appear } from '@/ui/motion';
import { LEGAL } from '@/lib/links';
import { AccentButton, BetaTag, Field, LimeButton, noOutline, SectionLabel, Select, T, Tap, TextLink } from '@/ui/primitives';

/** 'google': signing up with Google (birthday, then handle; no phone). */
type Mode = 'signup' | 'signin' | 'verify' | 'google';
type Step = 'welcome' | 'verifyIntro' | 'birthday' | 'phone' | 'code' | 'handle' | 'parent';

const RESEND_SECONDS = 30;

/** Twilio Verify codes are 4–10 digits, set on the Verify service. */
const MIN_CODE = 4;
const MAX_CODE = 10;

export function Onboarding() {
  const insets = useSafeAreaInsets();
  const profile = useApp((s) => s.profile);
  const onboarded = useApp((s) => s.onboarded);
  const verified = useApp((s) => !!s.phone);
  const ageBlocked = useApp((s) => s.ageBlocked);
  const ownerSecret = useApp((s) => s.ownerSecret);
  const finish = useApp((s) => s.finishOnboarding);
  const applySignIn = useApp((s) => s.applySignIn);
  const showToast = useApp((s) => s.showToast);

  // Someone already using the app without a verified phone gets the short path.
  const [mode, setMode] = useState<Mode>(onboarded && !verified ? 'verify' : 'signup');
  const [step, setStep] = useState<Step>(onboarded && !verified ? 'verifyIntro' : 'welcome');

  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 96 }, (_, i) => String(thisYear - 5 - i));
  const [month, setMonth] = useState<Month>(profile.birthday.month);
  const [day, setDay] = useState(String(profile.birthday.day));
  const [year, setYear] = useState(String(Math.min(profile.birthday.year, thisYear - 5)));
  const birth = { month, day: parseInt(day, 10), year: parseInt(year, 10) };
  const age = ageOn(birth);

  const [phone, setPhone] = useState('');
  /** Digits in the texted code, as the server reports Twilio's setting. */
  const [codeLen, setCodeLen] = useState<number | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noAccount, setNoAccount] = useState(false);
  /** The Google ID token while a new Google sign-up gives its birthday. */
  const [gcred, setGcred] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (step !== 'code') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [step]);

  const [handle, setHandle] = useState(profile.handle);
  const [parent, setParent] = useState(profile.parent?.contact ?? '');
  // Optional: family see "David's wishlist" instead of "@dtalach's".
  const [firstName, setFirstName] = useState(profile.name && profile.name !== profile.handle ? profile.name : '');
  const h = handle.trim();
  const hStatus = useHandleCheck(h);
  const hOk = hStatus === 'free' || hStatus === 'unknown';

  const order: Step[] =
    mode === 'signin'
      ? ['welcome', 'phone', 'code']
      : mode === 'verify'
        ? ['verifyIntro', 'phone', 'code']
        : mode === 'google'
          ? ['welcome', 'birthday', 'handle', ...(age < 18 ? (['parent'] as Step[]) : [])]
        : ['welcome', 'birthday', 'phone', 'code', 'handle', ...(age < 18 ? (['parent'] as Step[]) : [])];
  const index = order.indexOf(step);
  const last = index === order.length - 1;
  const go = (s: Step) => {
    setError(null);
    setStep(s);
  };
  const next = () => go(order[index + 1]);
  const back = () => {
    // Once a code is accepted there's no going back to it.
    if (step === 'handle') return;
    if (index > 0) go(order[index - 1]);
    if (step === 'phone' && mode === 'signin') setMode('signup');
  };

  // ── phone + code ──
  const text = async () => {
    if (phoneDigits(phone).length !== 10 || busy) return;
    setBusy(true);
    setError(null);
    const r = await sendCode(phoneDigits(phone));
    setBusy(false);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    setCodeLen(r.codeLength ?? null);
    setCode('');
    setResendAt(Date.now() + RESEND_SECONDS * 1000);
    setNow(Date.now());
    if (step !== 'code') go('code');
  };

  const check = async (value: string) => {
    if (value.length < MIN_CODE || busy) return;
    setBusy(true);
    setError(null);
    setNoAccount(false);
    const r: VerifyResponse = await verifyCode({
      phone: phoneDigits(phone),
      code: value,
      birth: mode === 'signin' ? undefined : { year: birth.year, month: MONTHS.indexOf(month) + 1, day: birth.day },
      deviceSecret: ownerSecret,
    });
    setBusy(false);
    if (!r.ok) {
      if (r.code === 'too_young') useApp.setState({ ageBlocked: true });
      else if (r.code === 'needs_birthday') setNoAccount(true);
      else setError(r.message);
      setCode('');
      return;
    }
    applySignIn(r);
    if (r.kind === 'restored' || mode !== 'signup') {
      // Back in (or just verified): straight to the app.
      useApp.setState({ onboarded: true, stack: [{ name: 'feed' }] });
      showToast(r.kind === 'restored' ? `Welcome back, @${useApp.getState().profile.handle}` : 'Phone verified ✓');
      return;
    }
    next();
  };

  // ── Google ──
  const birthNum = { year: birth.year, month: MONTHS.indexOf(month) + 1, day: birth.day };
  const withGoogle = async (credential: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    let r = await googleSignIn({ credential, deviceSecret: ownerSecret });
    // Already using the app here, just not signed in: this profile's birthday makes the account.
    if (!r.ok && r.code === 'needs_birthday' && mode === 'verify') r = await googleSignIn({ credential, deviceSecret: ownerSecret, birth: birthNum });
    setBusy(false);
    if (!r.ok) {
      if (r.code === 'needs_birthday') {
        // New to MeLikee: birthday (13+), then a handle. No phone needed.
        setGcred(credential);
        setMode('google');
        go('birthday');
      } else if (r.code === 'too_young') useApp.setState({ ageBlocked: true });
      else setError(r.message);
      return;
    }
    applySignIn(r);
    useApp.setState({ onboarded: true, stack: [{ name: 'feed' }] });
    showToast(r.kind === 'restored' ? `Welcome back, @${useApp.getState().profile.handle}` : 'Signed in with Google ✓');
  };
  const googleSignUp = async () => {
    if (!gcred || busy) return;
    setBusy(true);
    setError(null);
    const r = await googleSignIn({ credential: gcred, deviceSecret: ownerSecret, birth: birthNum });
    setBusy(false);
    if (!r.ok) {
      if (r.code === 'too_young') useApp.setState({ ageBlocked: true });
      else {
        // The Google token is short-lived: start over from the button.
        setError(r.message);
        setMode('signup');
        go('welcome');
      }
      return;
    }
    applySignIn(r);
    if (r.kind === 'restored') {
      useApp.setState({ onboarded: true, stack: [{ name: 'feed' }] });
      showToast(`Welcome back, @${useApp.getState().profile.handle}`);
      return;
    }
    go('handle');
  };
  const orGoogle = googleAvailable() ? (
    <View style={{ gap: 10, alignItems: 'center' }}>
      <T size={12} color={palette.muted} style={{ letterSpacing: 1.6, textTransform: 'uppercase' }}>
        or
      </T>
      <GoogleButton onCredential={(c) => void withGoogle(c)} />
    </View>
  ) : null;

  const done = (parentContact = parent) => {
    finish({ handle: h, name: firstName.trim(), birthday: birth, parent: parentContact.trim() });
    showToast(firstName.trim() ? `Welcome, ${firstName.trim()}` : `Welcome, @${h}`);
  };

  // ── layout pieces ──
  const title = (t: string, sub: string) => (
    <>
      <T size={32} w={300} style={{ letterSpacing: -0.9, lineHeight: 38 }}>
        {t}
      </T>
      <T size={14} color={palette.muted} style={{ lineHeight: 21, marginTop: -6 }}>
        {sub}
      </T>
    </>
  );
  const nextBtn = (label: string, onPress: () => void = next, disabled = false) => <LimeButton label={label} size={15} pad={15} disabled={disabled || busy} onPress={onPress} />;
  const errorLine = error ? (
    <T size={13} color={brand.pink} style={{ marginTop: -8 }} accessibilityLiveRegion="polite">
      {error}
    </T>
  ) : null;
  const inputBox = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, backgroundColor: palette.inset, borderRadius: 10, paddingVertical: 14, paddingHorizontal: 14 };

  if (ageBlocked) {
    return (
      <View style={{ flex: 1, backgroundColor: palette.bg, paddingTop: insets.top, paddingHorizontal: 24, justifyContent: 'center', gap: 12 }}>
        <SectionLabel>MeLikee</SectionLabel>
        <T size={32} w={300} style={{ letterSpacing: -0.9, lineHeight: 38 }}>
          MeLikee is for 13 and up
        </T>
        <T size={15} color={palette.soft} style={{ lineHeight: 22, maxWidth: 320 }}>
          We’ll be here when you’re ready. Until then, a grown-up can make a list and share it with you.
        </T>
      </View>
    );
  }

  const showBar = step !== 'welcome' && step !== 'verifyIntro';
  const total = order.length - 1;

  return (
    <View style={{ flex: 1, backgroundColor: palette.bg, paddingTop: insets.top }}>
      {showBar ? (
        <View style={{ gap: 10, paddingTop: 8, paddingHorizontal: 24 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Tap onPress={back} disabled={step === 'handle'} accessibilityLabel="Back" style={{ width: 44, height: 44, marginLeft: -12, alignItems: 'center', justifyContent: 'center', opacity: step === 'handle' ? 0 : 1 }}>
              <Chevron color={palette.text} strokeWidth={1.3} />
            </Tap>
            <View style={{ flex: 1 }} />
            <SectionLabel>{`Step ${index} of ${total}`}</SectionLabel>
          </View>
          <View style={{ height: 2, backgroundColor: palette.deep }}>
            <View style={{ height: '100%', width: `${Math.round((index / total) * 100)}%`, backgroundColor: palette.text }} />
          </View>
        </View>
      ) : null}
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, gap: 16, paddingTop: 28, paddingHorizontal: 24, paddingBottom: 40 + insets.bottom }}>
        <Appear key={step + mode} style={{ flex: 1, gap: 16 }}>
          {step === 'welcome' ? (
            <>
              <View style={{ flex: 1, justifyContent: 'flex-end', gap: 14, paddingBottom: 40 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <SectionLabel>MeLikee</SectionLabel>
                  <BetaTag />
                </View>
                <T size={56} w={200} style={{ letterSpacing: -2.4, lineHeight: 60 }}>
                  {'Ooh.\nShiny.'}
                </T>
                <T size={16} color={palette.soft} style={{ maxWidth: 300, lineHeight: 24 }}>
                  Snap what you want. Friends see it. Family calls dibs. No more guessing gifts.
                </T>
              </View>
              {errorLine}
              {nextBtn('Get started', () => {
                setMode('signup');
                go('birthday');
              })}
              {orGoogle}
              <TextLink
                label="I already have an account"
                color={palette.soft}
                size={14}
                style={{ alignSelf: 'center' }}
                onPress={() => {
                  setMode('signin');
                  go('phone');
                }}
              />
              <T size={11.5} color={palette.muted} style={{ textAlign: 'center', lineHeight: 17 }}>
                A free side project, in beta. By continuing you agree to the{' '}
                <T size={11.5} color={palette.muted} style={{ textDecorationLine: 'underline' }} onPress={() => void Linking.openURL(LEGAL.terms)} accessibilityRole="link">
                  Terms
                </T>{' '}
                and{' '}
                <T size={11.5} color={palette.muted} style={{ textDecorationLine: 'underline' }} onPress={() => void Linking.openURL(LEGAL.privacy)} accessibilityRole="link">
                  Privacy policy
                </T>
                .
              </T>
            </>
          ) : null}

          {step === 'verifyIntro' ? (
            <>
              <View style={{ flex: 1, justifyContent: 'center', gap: 14 }}>
                {title('Verify your phone', 'MeLikee now signs in with your phone number. It keeps your page yours, even on a new phone. We text you a code; your number stays private.')}
              </View>
              {nextBtn('Continue', () => go('phone'))}
              {orGoogle}
            </>
          ) : null}

          {step === 'birthday' ? (
            <>
              {title('When’s your birthday?', 'It powers your countdown. Your year stays private — MeLikee is for 13 and up.')}
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
                <Select value={month} options={MONTHS} onChange={setMonth} size={15} pad={13} style={{ flex: 1 }} accessibilityLabel="Month" />
                <Select value={day} options={DAYS} onChange={setDay} size={15} pad={13} style={{ flex: 1 }} accessibilityLabel="Day" />
                <Select value={year} options={years} onChange={setYear} size={15} pad={13} style={{ flex: 1 }} accessibilityLabel="Year" />
              </View>
              <View style={{ flex: 1 }} />
              {errorLine}
              {nextBtn('Next', () => (age < 13 ? useApp.setState({ ageBlocked: true }) : mode === 'google' ? void googleSignUp() : next()))}
            </>
          ) : null}

          {step === 'phone' ? (
            <>
              {title(mode === 'signin' ? 'Welcome back' : 'What’s your number?', mode === 'signin' ? 'Enter the number you signed up with and we’ll text you a code.' : 'We’ll text you a code to sign in. Your number stays private — friends find you by your handle.')}
              <View style={inputBox}>
                <T size={15} color={palette.muted}>
                  +1
                </T>
                <TextInput
                  value={phone}
                  onChangeText={(v) => setPhone(formatPhone(v))}
                  onSubmitEditing={text}
                  placeholder="(555) 123-4567"
                  placeholderTextColor={palette.muted}
                  keyboardType="phone-pad"
                  autoComplete="tel"
                  textContentType="telephoneNumber"
                  autoFocus
                  accessibilityLabel="Phone number"
                  style={{ flex: 1, fontSize: 15, fontFamily: font[500], color: palette.text, padding: 0, outlineWidth: 0, ...noOutline }}
                />
              </View>
              {errorLine}
              <T size={12} color={palette.muted} style={{ lineHeight: 18 }}>
                US and Canadian mobile numbers for now. Message and data rates may apply.
              </T>
              <View style={{ flex: 1 }} />
              {nextBtn(busy ? 'Sending…' : 'Text me a code', text, phoneDigits(phone).length !== 10)}
              {mode !== 'signup' ? orGoogle : null}
            </>
          ) : null}

          {step === 'code' ? (
            <>
              {title('Enter your code', `We texted a ${codeLen ? `${codeLen}-digit ` : ''}code to ${phone}.`)}
              <TextInput
                value={code}
                onChangeText={(v) => {
                  const c = v.replace(/\D/g, '').slice(0, MAX_CODE);
                  setCode(c);
                  // Sends itself once it's the length Twilio uses; otherwise Continue does.
                  if (codeLen && c.length === codeLen) void check(c);
                }}
                placeholder={'•'.repeat(codeLen ?? 6)}
                placeholderTextColor={palette.muted}
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                maxLength={MAX_CODE}
                autoFocus
                accessibilityLabel="Code"
                style={{ backgroundColor: palette.inset, borderRadius: 10, paddingVertical: 14, paddingHorizontal: 14, fontSize: 30, letterSpacing: 12, textAlign: 'center', fontFamily: font[300], color: palette.text, ...noOutline }}
              />
              {errorLine}
              {noAccount ? (
                <View style={{ borderTopWidth: 1, borderTopColor: palette.vio33, paddingTop: 12, gap: 4, alignItems: 'flex-start' }}>
                  <T size={14}>No account for {phone} yet.</T>
                  <AccentButton
                    label="Sign up instead"
                    size={13}
                    pad={11}
                    onPress={() => {
                      setNoAccount(false);
                      setMode('signup');
                      go('birthday');
                    }}
                  />
                </View>
              ) : null}
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <TextLink label="Wrong number?" color={palette.soft} onPress={() => go('phone')} />
                {now < resendAt ? (
                  <T size={13} color={palette.muted} style={{ alignSelf: 'center' }}>
                    Resend in {Math.ceil((resendAt - now) / 1000)}s
                  </T>
                ) : (
                  <TextLink label="Send a new code" onPress={text} disabled={busy} />
                )}
              </View>
              <View style={{ flex: 1 }} />
              {nextBtn(busy ? 'Checking…' : 'Continue', () => void check(code), code.length < MIN_CODE)}
            </>
          ) : null}

          {step === 'handle' ? (
            <>
              {title('What should we call you?', 'Your handle is how friends find you. Family see your first name on your lists.')}
              <Field
                value={firstName}
                onChangeText={setFirstName}
                placeholder="First name (optional)"
                autoCapitalize="words"
                maxLength={40}
                accessibilityLabel="First name"
                style={{ fontSize: 15, paddingVertical: 14, paddingHorizontal: 14, borderRadius: 10 }}
              />
              <View style={inputBox}>
                <T size={15} color={palette.muted}>
                  @
                </T>
                <TextInput
                  value={handle}
                  onChangeText={(v) => setHandle(v.toLowerCase().replace(/\s/g, ''))}
                  autoCapitalize="none"
                  autoCorrect={false}
                  accessibilityLabel="Handle"
                  style={{ flex: 1, fontSize: 15, fontFamily: font[500], color: palette.text, padding: 0, outlineWidth: 0, ...noOutline }}
                />
              </View>
              <T size={13} color={hOk || hStatus === 'checking' ? palette.muted : brand.pink} style={{ marginTop: -8 }}>
                {handleNote(h, hStatus)}
              </T>
              <View style={{ flex: 1 }} />
              {last ? nextBtn('Start', () => done(), !hOk) : nextBtn('Next', next, !hOk)}
            </>
          ) : null}

          {step === 'parent' ? (
            <>
              {title('Add a parent?', 'Optional. Some families like it — you can always add one later in Settings.')}
              <Field value={parent} onChangeText={setParent} placeholder="Parent's phone or email" autoCapitalize="none" keyboardType="email-address" style={{ fontSize: 15, paddingVertical: 14, paddingHorizontal: 14, borderRadius: 10 }} />
              <View style={{ borderTopWidth: 1, borderTopColor: palette.vio33, paddingTop: 12 }}>
                <T size={13} color={palette.muted} style={{ lineHeight: 20 }}>
                  They’ll see your shared lists and friends. Never your private lists, and never who called dibs.
                </T>
              </View>
              <View style={{ flex: 1 }} />
              {nextBtn(parent.trim() ? 'Send request' : 'Start', () => done())}
              <TextLink label="Skip for now" color={palette.soft} size={14} style={{ alignSelf: 'center' }} onPress={() => done('')} />
            </>
          ) : null}

        </Appear>
      </ScrollView>
    </View>
  );
}
