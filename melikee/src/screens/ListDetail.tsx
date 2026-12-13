import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { priceValue } from '@/lib/match';
import { listById, useApp, visSummary } from '@/store/useApp';
import type { Item } from '@/store/types';
import { brand, palette } from '@/theme/tokens';
import { Lock } from '@/ui/icons';
import { Appear } from '@/ui/motion';
import { BackHeader, GhostButton, LimeButton, OptionPill, PhotoBox, T, Tap, TextLink } from '@/ui/primitives';
import { VisIcon } from './shared';
import { useGrid } from '@/ui/layout';

export type SortKey = 'star' | 'new' | 'price';
export const SORTS: [SortKey, string][] = [
  ['star', 'Really want'],
  ['new', 'Newest'],
  ['price', 'Price'],
];

export function sortItems<I extends { star?: boolean; price: string }>(items: I[], by: SortKey, newest: (i: I) => number) {
  return items.slice().sort((a, b) => {
    if (by === 'price') return priceValue(a.price) - priceValue(b.price);
    if (by === 'new') return newest(b) - newest(a);
    return (b.star ? 1 : 0) - (a.star ? 1 : 0);
  });
}

export function SortRow({ by, onPick, note }: { by: SortKey; onPick: (k: SortKey) => void; note: string }) {
  return (
    <View style={{ paddingHorizontal: 22, paddingBottom: 12, flexDirection: 'row', gap: 16, alignItems: 'center' }}>
      {SORTS.map(([k, l]) => (
        <OptionPill key={k} label={l} on={by === k} onPress={() => onPick(k)} />
      ))}
      {/* The ★ badge on each tile says it already; the note stays for screen readers. */}
      <View accessible accessibilityLabel={note} />
    </View>
  );
}

export function ListDetail({ id }: { id: string }) {
  const grid = useGrid(4, 20);
  const s = useApp((st) => st);
  const list = listById(s, id);
  // Gift ideas for someone else: private, titled "For <name>", linked to their wishlist when they're a friend.
  const who = list.forPerson;
  const whoFriend = who?.friendId ? s.friends.find((f) => f.id === who.friendId) : undefined;
  const openTheirs = () => {
    const theirs = s.friendLists.filter((l) => l.friendId === whoFriend?.id);
    const pick = theirs.find((l) => l.isBirthday) ?? theirs[0];
    if (pick) s.go({ name: 'friendList', id: pick.id });
    else s.showToast(`${whoFriend?.name ?? 'They'} hasn’t shared a list with you yet`);
  };
  const insets = useSafeAreaInsets();
  const [by, setBy] = useState<SortKey>('star');

  /**
   * Picking several shinies at once. Sorting a pile of captures into Birthday
   * and Christmas is the job that was missing: one at a time, through each
   * item's own page, it was a dozen round trips. Null means not selecting.
   */
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const selecting = picked !== null;
  const toggle = (itemId: number) =>
    setPicked((cur) => {
      const next = new Set(cur ?? []);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  const done = () => setPicked(null);

  // Our toolbar takes the dock's place while picking. Cleared on the way out
  // too, so leaving mid-pick — back gesture, a tab, a notification — can never
  // strand the app without its dock.
  const setDockHidden = s.setDockHidden;
  useEffect(() => {
    setDockHidden(selecting);
    return () => setDockHidden(false);
  }, [selecting, setDockHidden]);
  // Just saved from the camera: it leads the list, marked, while its receipt shows.
  const justAdded = s.filing?.itemId;
  const sorted = sortItems(
    s.items.filter((i) => i.list === list.id),
    by,
    (i: Item) => i.createdAt,
  );
  const items = justAdded == null ? sorted : [...sorted.filter((i) => i.id === justAdded), ...sorted.filter((i) => i.id !== justAdded)];

  return (
    <Appear style={{ flex: 1 }}>
      <View style={{ paddingTop: 14, paddingHorizontal: 22, paddingBottom: 12 }}>
        <BackHeader
          title={selecting ? (picked.size ? `${picked.size} selected` : 'Pick shinies') : who ? `For ${who.name}` : list.name}
          onBack={selecting ? done : s.back}
          sub={
            who ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, flexWrap: 'wrap' }}>
                <Lock size={12} color={palette.muted} />
                <T size={13} color={palette.muted}>
                  Only you see this{whoFriend ? ' · ' : ''}
                </T>
                {whoFriend ? <TextLink label={`${whoFriend.name}’s wishlist`} size={13} color={palette.muted} style={{ minHeight: 32 }} onPress={openTheirs} /> : null}
              </View>
            ) : (
            <Tap
              onPress={() => s.openSheet({ type: 'vis', listId: list.id })}
              accessibilityLabel="Who sees this list"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 }}
            >
              <VisIcon vis={list.vis} size={12} color={palette.muted} />
              <T size={13} color={palette.muted} style={{ textDecorationLine: 'underline' }}>
                {visSummary(s, list)}
              </T>

            </Tap>
            )
          }
          right={
            selecting ? (
              <TextLink label="Done" onPress={done} size={14} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 }} />
            ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              {items.length ? (
                <TextLink label="Select" onPress={() => setPicked(new Set())} size={14} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 }} />
              ) : null}
              {list.vis !== 'me' ? <GhostButton label="Share" size={12} pad={6} onPress={() => s.openSheet({ type: 'share', listId: list.id })} /> : null}
              <Tap onPress={() => s.openSheet({ type: 'listSettings', listId: list.id })} accessibilityLabel="List settings" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <T size={18} color={palette.text}>
                  ⋯
                </T>
              </Tap>
            </View>
            )
          }
        />
      </View>
      <SortRow by={by} onPick={setBy} note="★ = really want" />
      <ScrollView contentContainerStyle={[{ paddingTop: 2, paddingHorizontal: 22, paddingBottom: 110, flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 22 }, grid?.row, grid && { rowGap: 28 }]}>
        {selecting ? null : (
        <Tap
          onPress={() => s.openCamera({ dest: list.id })}
          style={{ width: grid?.w ?? '47.5%', aspectRatio: 1, alignSelf: 'flex-start', backgroundColor: palette.inset, borderRadius: 6, alignItems: 'center', justifyContent: 'center', gap: 6 }}
        >
          <T size={28} w={300} color={palette.text} style={{ lineHeight: 30 }}>
            +
          </T>
          <T size={13} color={palette.soft} style={{ textAlign: 'center', paddingHorizontal: 8 }}>
            {who ? `Add an idea for ${who.name}` : `Add to ${list.name}`}
          </T>
        </Tap>
        )}
        {items.map((it) => {
          const on = !!picked?.has(it.id);
          return (
          <Tap
            key={it.id}
            onPress={() => (selecting ? toggle(it.id) : s.go({ name: 'item', id: it.id }))}
            // A press-and-hold starts picking, with this one already in.
            onLongPress={selecting ? undefined : () => setPicked(new Set([it.id]))}
            accessibilityRole={selecting ? 'checkbox' : 'button'}
            accessibilityState={selecting ? { checked: on } : undefined}
            accessibilityHint={selecting ? undefined : 'Press and hold to select several'}
            style={{ width: grid?.w ?? '47.5%', gap: 8 }}
          >
            <View style={{ borderRadius: 6, overflow: 'hidden', borderWidth: 2, borderColor: on || it.id === justAdded ? palette.text : 'transparent' }}>
              <PhotoBox uri={it.image} fallback={it.photo} fit={it.pending ? 'cover' : 'contain'} light style={{ aspectRatio: 1 }} />
              {it.id === justAdded ? (
                <View style={{ position: 'absolute', top: 7, left: 7, backgroundColor: palette.text, borderRadius: 999, paddingVertical: 3, paddingHorizontal: 9 }}>
                  <T size={11} w={500} color={palette.bg}>
                    Just added ✓
                  </T>
                </View>
              ) : it.star ? (
                <View style={{ position: 'absolute', top: 7, left: 7, backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: 999, paddingVertical: 3, paddingHorizontal: 9 }}>
                  <T size={11} w={500} color={palette.text}>
                    ★ Really want
                  </T>
                </View>
              ) : null}
              {selecting ? (
                <View
                  style={{
                    position: 'absolute',
                    top: 8,
                    right: 8,
                    width: 26,
                    height: 26,
                    borderRadius: 13,
                    borderWidth: 2,
                    borderColor: on ? palette.text : '#ffffff',
                    backgroundColor: on ? palette.text : 'rgba(0,0,0,0.18)',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {on ? (
                    <T size={14} w={600} color="#ffffff" style={{ lineHeight: 16 }}>
                      ✓
                    </T>
                  ) : null}
                </View>
              ) : null}
            </View>
            <View style={{ gap: 2 }}>
              <T size={14} numberOfLines={2} style={{ lineHeight: 19 }}>
                {it.name}
              </T>
              <T size={14} w={500} color={it.pending ? palette.muted : palette.text}>
                {it.pending ? 'still matching' : it.price}
              </T>
              {!it.pending ? (
                <T size={13} color={palette.muted} numberOfLines={1}>
                  {[it.store, it.size].filter(Boolean).join(' · ')}
                </T>
              ) : null}
            </View>
          </Tap>
          );
        })}
      </ScrollView>

      {/* While picking, this stands in for the dock — two bars stacked at the
          bottom would be one too many, and the tabs aren't wanted mid-task. */}
      {selecting ? (
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 6,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 16,
            paddingHorizontal: 22,
            paddingTop: 12,
            paddingBottom: Math.max(insets.bottom, 12) + 8,
            backgroundColor: palette.bg,
            borderTopWidth: 1,
            borderTopColor: palette.vio33,
          }}
        >
          <LimeButton
            label={picked.size ? `Move ${picked.size === 1 ? 'it' : picked.size} to…` : 'Move to…'}
            flex
            disabled={!picked.size}
            onPress={() => {
              s.openSheet({ type: 'move', ids: [...picked] });
              done();
            }}
          />
          <TextLink
            label="Remove"
            color={picked.size ? brand.pink : palette.muted}
            disabled={!picked.size}
            onPress={() => {
              const n = picked.size;
              picked.forEach((itemId) => s.removeItem(itemId));
              done();
              s.showToast(`${n === 1 ? 'Removed' : `${n} removed`} from ${list.name}`);
            }}
          />
        </View>
      ) : null}
    </Appear>
  );
}
