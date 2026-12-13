import { ScrollView, View } from 'react-native';

import { daysUntil, label } from '@/lib/dates';
import { forLists, listAccent, listDays, shinies, useApp, visibleLists, visWord, type AppState } from '@/store/useApp';
import { brand, palette } from '@/theme/tokens';
import { Lock, Share } from '@/ui/icons';
import { Appear } from '@/ui/motion';
import { LimePill, T, Tap, TextLink } from '@/ui/primitives';
import { XMAS_GREEN } from '@/ui/gift';
import { BoardCover, BoardDecoration, boardDecor, coverShots, isXmasList, VisIcon } from './shared';
import { useGrid } from '@/ui/layout';

export function Lists() {
  const grid = useGrid(3, 24);
  const state = useApp((s) => s);
  const side = useApp((s) => s.listsSide);
  const setSide = useApp((s) => s.setListsSide);
  const lists = visibleLists(state);
  const theirs = forLists(state);
  const go = useApp((s) => s.go);
  const openSheet = useApp((s) => s.openSheet);
  const noItems = state.items.length === 0;

  const seg = (k: 'mine' | 'others', label: string) => {
    const on = side === k;
    return (
      <Tap onPress={() => setSide(k)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ paddingVertical: 8, paddingHorizontal: 16, borderRadius: 999, backgroundColor: on ? palette.text : 'transparent' }}>
        <T size={14} w={500} color={on ? palette.bg : palette.muted}>
          {label}
        </T>
      </Tap>
    );
  };

  return (
    <Appear style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ paddingTop: 16, paddingHorizontal: 22, paddingBottom: 110, gap: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
          <T size={38} w={300} style={{ flex: 1, letterSpacing: -1.2 }}>
            Lists
          </T>
          <LimePill label="+ New list" onPress={() => openSheet({ type: side === 'others' ? 'newFor' : 'newList' })} />
        </View>
        <View accessibilityRole="tablist" style={{ alignSelf: 'flex-start', flexDirection: 'row', gap: 2, padding: 3, borderRadius: 999, backgroundColor: palette.inset }}>
          {seg('mine', 'Mine')}
          {seg('others', 'For others')}
        </View>
        {side === 'mine' ? (
          <>
            <View style={[{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 22 }, grid?.row]}>
              {lists.map((l) => (
                <ListBoard key={l.id} s={state} id={l.id} onOpen={() => go({ name: 'list', id: l.id })} onShare={() => openSheet({ type: 'share', listId: l.id })} onVis={() => openSheet({ type: 'vis', listId: l.id })} onDate={() => openSheet({ type: 'bday' })} />
              ))}
            </View>
            {noItems ? (
              <T size={13} color={palette.muted} style={{ paddingVertical: 6, lineHeight: 20 }}>
                You start with these four. Snap your first shiny and it lands in My wants — make more lists for anything else.
              </T>
            ) : null}
          </>
        ) : theirs.length ? (
          <>
            <View style={[{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 22 }, grid?.row]}>
              {theirs.map((l) => (
                <ForBoard key={l.id} s={state} id={l.id} onOpen={() => go({ name: 'list', id: l.id })} />
              ))}
            </View>
            <T size={13} color={palette.muted} style={{ lineHeight: 20 }}>
              Only you see these. Save ideas from a friend’s list, or snap anything and pick their list.
            </T>
          </>
        ) : (
          <View style={{ gap: 10, paddingTop: 24 }}>
            <T size={24} w={300} style={{ letterSpacing: -0.6 }}>
              Gift ideas for your people
            </T>
            <T size={14} color={palette.muted} style={{ lineHeight: 21, maxWidth: 320 }}>
              Keep a private list for Mom, a friend, anyone. Only you see it, and they never do.
            </T>
            <TextLink label="Start a list for someone" size={14} onPress={() => openSheet({ type: 'newFor' })} />
          </View>
        )}
      </ScrollView>
    </Appear>
  );
}

/** A "For" list as a board: who it's for, their next birthday if they're a friend, how many ideas. */
function ForBoard({ s, id, onOpen }: { s: AppState; id: string; onOpen: () => void }) {
  const grid = useGrid(3, 24);
  const l = s.lists.find((x) => x.id === id)!;
  const its = s.items.filter((i) => i.list === l.id);
  const who = l.forPerson!;
  const friend = who.friendId ? s.friends.find((f) => f.id === who.friendId) : undefined;
  const days = friend ? daysUntil(friend.birthday) : null;
  return (
    <View style={{ width: grid?.w ?? '48%', gap: 8 }}>
      <Tap onPress={onOpen} accessibilityLabel={`Gift ideas for ${who.name}, ${its.length} ${its.length === 1 ? 'idea' : 'ideas'}`}>
        <BoardCover shots={coverShots(its)} accent={palette.inset} initial={(who.name[0] ?? '').toUpperCase()} initialInk={palette.text}>
          {days != null && days <= 60 ? (
            <View style={{ position: 'absolute', top: 7, left: 7, backgroundColor: brand.pink, borderRadius: 999, paddingVertical: 3, paddingHorizontal: 9 }}>
              <T size={11} w={500} color={brand.white}>
                {days === 0 ? 'birthday today!' : `birthday · ${days} days`}
              </T>
            </View>
          ) : null}
        </BoardCover>
      </Tap>
      <View style={{ gap: 2 }}>
        <T size={15} numberOfLines={1} onPress={onOpen}>
          For {who.name}
        </T>
        <T size={12} color={palette.muted}>
          {its.length} {its.length === 1 ? 'idea' : 'ideas'}
          {friend ? ` · birthday ${label(friend.birthday)}` : ''}
        </T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Lock size={11} color={palette.muted} />
          <T size={12} color={palette.muted}>
            Only you
          </T>
        </View>
      </View>
    </View>
  );
}

/** A list as a Pinterest-style board: a photo cover, its name, and a line about it. */
function ListBoard({ s, id, onOpen, onShare, onVis, onDate }: { s: AppState; id: string; onOpen: () => void; onShare: () => void; onVis: () => void; onDate: () => void }) {
  const grid = useGrid(3, 24);
  const l = s.lists.find((x) => x.id === id)!;
  const its = s.items.filter((i) => i.list === l.id);
  const days = listDays(s, l);
  const acc = listAccent(l);
  const xmas = isXmasList(l);
  const overlay = { position: 'absolute' as const, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.92)' };
  return (
    <View style={{ width: grid?.w ?? '48%', gap: 8 }}>
      <Tap onPress={onOpen} accessibilityLabel={`${l.name}, ${shinies(its.length)}`}>
        <BoardCover shots={coverShots(its)} accent={acc} initial={l.name[0]} initialInk={l.id === 'w' ? brand.limeInk : brand.white}>
          <BoardDecoration decor={boardDecor(l)} />
          {days != null ? (
            <Tap onPress={l.isBirthday ? onDate : onOpen} accessibilityLabel={`${l.name} in ${days} days`} style={{ position: 'absolute', top: 7, left: 7, backgroundColor: l.isBirthday ? brand.pink : xmas ? XMAS_GREEN : 'rgba(255,255,255,0.92)', borderRadius: 999, paddingVertical: 3, paddingHorizontal: 9 }}>
              <T size={11} w={500} color={l.isBirthday || xmas ? brand.white : palette.text}>
                {days === 0 ? 'today!' : days === 1 ? '1 day' : `${days} days`}
              </T>
            </Tap>
          ) : null}
          {l.vis !== 'me' ? (
            <Tap onPress={onShare} accessibilityLabel={`Share ${l.name}`} style={[overlay, { top: 6, right: 6, width: 30, height: 30, alignItems: 'center', justifyContent: 'center' }]}>
              <Share color={palette.text} />
            </Tap>
          ) : null}
        </BoardCover>
      </Tap>
      <View style={{ gap: 2, paddingHorizontal: 2 }}>
        <T size={15} numberOfLines={1} onPress={onOpen}>
          {l.name}
        </T>
        <T size={12} color={palette.muted}>
          {shinies(its.length)}
        </T>
        <Tap onPress={onVis} accessibilityLabel={`Who sees it: ${visWord(l.vis)}. Change`} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', paddingVertical: 2 }}>
          <VisIcon vis={l.vis} color={palette.muted} />
          <T size={12} color={palette.muted} numberOfLines={1} style={{ flexShrink: 1 }}>
            {visWord(l.vis)}
          </T>
        </Tap>
      </View>
    </View>
  );
}

