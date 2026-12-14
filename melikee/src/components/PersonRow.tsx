/**
 * One person you could add: from search, people you may know, or your
 * contacts. Shows why they're here (friends in common, contact name) and the
 * Add / Accept / Requested button.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import type { SearchResult } from '@/lib/friendsContract';
import { friendAction, suggestPeople } from '@/lib/friends';
import { useApp } from '@/store/useApp';
import { brand, palette } from '@/theme/tokens';
import { Close } from '@/ui/icons';
import { Avatar, T, Tap } from '@/ui/primitives';

/** "Friends with Sarah", "Friends with Sarah and Colton", "Friends with Sarah + 3 more". */
export function whyLine(p: SearchResult, contactName?: string): string {
  if (p.state === 'incoming') return 'wants to be friends';
  if (p.state === 'friends') return 'already friends';
  const parts: string[] = [];
  if (contactName) parts.push(`in your contacts as ${contactName}`);
  const m = p.mutual;
  if (m?.count) {
    const [a, b] = m.names.map((n) => n.split(' ')[0]);
    if (m.count === 1 && a) parts.push(`Friends with ${a}`);
    else if (m.count === 2 && a && b) parts.push(`Friends with ${a} and ${b}`);
    else if (a) parts.push(`Friends with ${a} + ${m.count - 1} more`);
    else parts.push(`${m.count} friend${m.count === 1 ? '' : 's'} in common`);
  }
  return parts.join(' · ') || 'on MeLikee';
}

export function PersonRow({ p, contactName, busy, onAct, onHide }: { p: SearchResult; contactName?: string; busy?: boolean; onAct: (p: SearchResult) => void; onHide?: (p: SearchResult) => void }) {
  const label = p.state === 'friends' ? 'Friends ✓' : p.state === 'outgoing' ? 'Requested ✓' : p.state === 'incoming' ? 'Accept' : 'Add';
  const done = p.state === 'friends' || p.state === 'outgoing';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Avatar initial={(p.name[0] ?? '?').toUpperCase()} size={38} ring={palette.deep} gap={palette.chip} w={700} fontSize={13} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <T size={13} w={700} numberOfLines={1}>
          {p.name === p.handle ? '' : `${p.name} `}
          <T size={13} w={600} color={palette.vio}>
            @{p.handle}
          </T>
        </T>
        <T size={11} color={palette.muted} numberOfLines={1}>
          {whyLine(p, contactName)}
        </T>
      </View>
      <Tap
        disabled={done || busy}
        onPress={() => onAct(p)}
        accessibilityLabel={`${label} ${p.handle}`}
        style={{ backgroundColor: done ? palette.chip : brand.lime, borderWidth: 1, borderColor: palette.vio44, paddingVertical: 6, paddingHorizontal: 14, borderRadius: 999, opacity: busy ? 0.6 : 1 }}
      >
        <T size={11.5} w={800} color={done ? palette.muted : brand.limeInk}>
          {label}
        </T>
      </Tap>
      {onHide && !done ? (
        <Tap onPress={() => onHide(p)} accessibilityLabel={`Hide ${p.handle}`} style={{ padding: 4 }}>
          <Close size={13} color={palette.muted} />
        </Tap>
      ) : null}
    </View>
  );
}

/**
 * A list of people with their Add buttons wired up: updates the row in place
 * when a request is sent or accepted.
 */
export function usePeopleActions(setList: (fn: (rs: SearchResult[] | null) => SearchResult[] | null) => void) {
  const s = useApp((st) => st);
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (p: SearchResult) => {
    setBusy(p.uid);
    if (p.state === 'incoming') {
      await s.acceptRequest(p.uid);
      setList((rs) => rs?.map((x) => (x.uid === p.uid ? { ...x, state: 'friends' } : x)) ?? null);
    } else {
      const err = await s.sendRequest(p.uid, p.name);
      if (err) s.showToast(err);
      else setList((rs) => rs?.map((x) => (x.uid === p.uid ? { ...x, state: 'outgoing' } : x)) ?? null);
    }
    setBusy(null);
  };
  const hide = (p: SearchResult) => {
    setList((rs) => rs?.filter((x) => x.uid !== p.uid) ?? null);
    void friendAction(s.ownerSecret, { action: 'hide', uid: p.uid });
  };
  return { busy, act, hide };
}

/** People you may know: friends of friends, fetched when shown. */
export function useSuggestions() {
  const secret = useApp((st) => st.ownerSecret);
  const friendCount = useApp((st) => st.friends.length);
  const [list, setList] = useState<SearchResult[] | null>(null);
  useEffect(() => {
    let live = true;
    void suggestPeople(secret).then((r) => {
      if (live) setList(r.ok ? r.results : []);
    });
    return () => {
      live = false;
    };
  }, [secret, friendCount]);
  return [list, setList] as const;
}
