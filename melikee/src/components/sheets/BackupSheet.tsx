/**
 * Settings → Email backups: a copy of every list emailed to you, weekly or
 * monthly, and restoring from one of those files.
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';

import { backupStatus, restoreBackup, sendBackupNow, setupBackup, stopBackup, type BackupStatus, type Freq } from '@/lib/backup';
import { shortDate } from '@/lib/dates';
import { useApp } from '@/store/useApp';
import { brand, palette } from '@/theme/tokens';
import { Field, LimeButton, GhostButton, OptionPill, SectionLabel, SheetTitle, T, TextLink } from '@/ui/primitives';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function BackupSheet() {
  const secret = useApp((s) => s.ownerSecret);
  const showToast = useApp((s) => s.showToast);
  const [st, setSt] = useState<BackupStatus | null>(null);
  const [email, setEmail] = useState('');
  const [freq, setFreq] = useState<Freq>('weekly');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let live = true;
    backupStatus(secret).then(
      (s) => {
        if (!live) return;
        setSt(s);
        if (s.email) setEmail(s.email);
        if (s.freq) setFreq(s.freq);
      },
      (e: Error) => live && setProblem(e.message),
    );
    return () => {
      live = false;
    };
  }, [secret]);

  const run = async (what: string, f: () => Promise<BackupStatus>, toast?: string) => {
    setBusy(what);
    setProblem(null);
    try {
      const s = await f();
      setSt(s);
      setEditing(false);
      if (toast) showToast(toast);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const turnOn = () => run('setup', () => setupBackup(secret, email, freq));
  const often = (f: Freq) => {
    setFreq(f);
    if (st?.on && st.confirmed && st.email) void run('freq', () => setupBackup(secret, st.email!, f), f === 'weekly' ? 'Backups every week' : 'Backups every month');
  };

  const pickFile = () => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (!fileInput.current) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = async () => {
        const f = input.files?.[0];
        input.value = '';
        if (!f) return;
        setBusy('restore');
        setProblem(null);
        try {
          const r = await restoreBackup(secret, await f.text());
          showToast(r.items || r.lists ? `Brought back ${count(r.items, 'shiny', 'shinies')}${r.lists ? ` and ${count(r.lists, 'list', 'lists')}` : ''}` : 'Nothing missing — you already have everything in that backup');
        } catch (e) {
          setProblem((e as Error).message);
        } finally {
          setBusy(null);
        }
      };
      fileInput.current = input;
    }
    fileInput.current.click();
  };

  const on = !!(st?.on && st.confirmed);
  const waiting = !!(st?.email && !st.confirmed);
  const form = !on && (!waiting || editing);

  return (
    <>
      <SheetTitle sub="A copy of all your lists, emailed to you, so it lives in your own Gmail or iCloud Mail too.">Email backups</SheetTitle>

      {st == null && !problem ? (
        <ActivityIndicator color={palette.muted} />
      ) : st && !st.ready ? (
        <T size={13} color={palette.soft} style={{ lineHeight: 20 }}>
          Email backups aren’t switched on for MeLikee yet. You can still restore from a backup file below.
        </T>
      ) : st ? (
        <>
          {on ? (
            <View style={{ gap: 4 }}>
              <T size={15} w={500}>
                Backups on ✓
              </T>
              <T size={13} color={palette.soft}>
                to {st.email}
                {st.last ? ` · last sent ${shortDate(st.last)}` : ''}
                {st.next ? ` · next ${shortDate(st.next)}` : ''}
              </T>
            </View>
          ) : waiting && !editing ? (
            <View style={{ gap: 6 }}>
              <T size={15} w={500}>
                Check your inbox
              </T>
              <T size={13} color={palette.soft} style={{ lineHeight: 19 }}>
                Tap the link we sent to {st.email} to start. Your first backup comes right after. (Not there? Check spam.)
              </T>
            </View>
          ) : null}

          {form ? (
            <Field
              value={email}
              onChangeText={setEmail}
              placeholder="you@gmail.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              accessibilityLabel="Email address for backups"
              onSubmitEditing={turnOn}
            />
          ) : null}

          {form || on ? (
            <View style={{ flexDirection: 'row', gap: 20 }}>
              <OptionPill label="Every week" on={freq === 'weekly'} onPress={() => often('weekly')} />
              <OptionPill label="Every month" on={freq === 'monthly'} onPress={() => often('monthly')} />
            </View>
          ) : null}

          {form ? (
            <View style={{ gap: 8 }}>
              <LimeButton label={busy === 'setup' ? 'Sending…' : 'Send me backups'} onPress={turnOn} disabled={!!busy || !email.trim()} />
              <T size={12} color={palette.muted} style={{ lineHeight: 18 }}>
                We’ll email you a link to confirm it’s your address. If 10 or more shinies are ever deleted in a day, you also get an extra backup right away.
              </T>
            </View>
          ) : null}

          {on ? (
            <View style={{ flexDirection: 'row', gap: 18, flexWrap: 'wrap', alignItems: 'center' }}>
              <TextLink label={busy === 'send' ? 'Sending…' : 'Send one now'} disabled={!!busy} onPress={() => void run('send', () => sendBackupNow(secret), `Backup sent to ${st.email}`)} />
              <TextLink label="Change address" disabled={!!busy} onPress={() => setSt({ ...st, on: false, confirmed: false, email: undefined })} />
              <TextLink label="Turn off" disabled={!!busy} onPress={() => void run('off', () => stopBackup(secret), 'Backup emails off')} />
            </View>
          ) : waiting && !editing ? (
            <View style={{ flexDirection: 'row', gap: 18, flexWrap: 'wrap' }}>
              <TextLink label={busy === 'setup' ? 'Sending…' : 'Send the link again'} disabled={!!busy} onPress={() => void turnOn()} />
              <TextLink label="Use another address" onPress={() => setEditing(true)} />
            </View>
          ) : null}
        </>
      ) : null}

      {problem ? (
        <T size={12.5} color={brand.pink} style={{ lineHeight: 18 }}>
          {problem}
        </T>
      ) : null}

      <SectionLabel>RESTORE</SectionLabel>
      {Platform.OS === 'web' ? (
        <View style={{ gap: 8 }}>
          <GhostButton label={busy === 'restore' ? 'Restoring…' : 'Restore from a backup file'} onPress={pickFile} />
          <T size={12} color={palette.muted} style={{ lineHeight: 18 }}>
            Choose the file attached to a backup email. Anything missing comes back; nothing you have now is changed.
          </T>
        </View>
      ) : (
        <T size={12.5} color={palette.muted} style={{ lineHeight: 18 }}>
          To restore, open melikee.app on a computer, sign in, and choose the file attached to a backup email in Settings → Email backups.
        </T>
      )}
    </>
  );
}
