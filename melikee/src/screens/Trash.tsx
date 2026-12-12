/**
 * Settings → Recently deleted: everything this account deleted, newest first
 * and grouped by day. Bring back one shiny (or a whole list), or everything
 * deleted in the last 24 hours, 7 days, 30 days or ever. The server keeps the
 * newest 2,000 (server/vault.ts); restoring syncs to every device and the page.
 */
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { fetchTrash, restoreTrash, type Trash as TrashList } from '@/lib/vault';
import type { Item, WishList } from '@/store/types';
import { useApp } from '@/store/useApp';
import { palette } from '@/theme/tokens';
import { Appear, Pulse } from '@/ui/motion';
import { BackHeader, LimeButton, PhotoBox, SectionLabel, T, TextLink } from '@/ui/primitives';

const RANGES = [
  ['day', '24 hours', 86_400_000],
  ['week', '7 days', 7 * 86_400_000],
  ['month', '30 days', 30 * 86_400_000],
  ['all', 'All time', Infinity],
] as const;
type Range = (typeof RANGES)[number][0];

const dayLabel = (t: number) => {
  const d = new Date(t);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(today) - start(d)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
};
const timeLabel = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function Trash() {
  const back = useApp((s) => s.back);
  const showToast = useApp((s) => s.showToast);
  const lists = useApp((s) => s.lists);
  const [trash, setTrash] = useState<TrashList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [range, setRange] = useState<Range>('week');

  const take = useCallback((r: Awaited<ReturnType<typeof fetchTrash>>) => {
    if (r.ok) {
      setTrash(r.trash);
      setError(null);
    } else setError(r.message);
  }, []);
  useEffect(() => {
    let live = true;
    void fetchTrash().then((r) => live && take(r));
    return () => {
      live = false;
    };
  }, [take]);
  const load = () => {
    setError(null);
    void fetchTrash().then(take);
  };

  const span = RANGES.find((r) => r[0] === range)![2];
  // Captured when the screen loads the trash, so the range doesn't drift while it's open.
  const [now] = useState(() => Date.now());
  const shown = (trash ?? []).filter((e) => now - e.wasAt <= span);
  const deletedLists = new Map((trash ?? []).filter((e) => e.kind === 'list').map((e) => [e.id, e.data as WishList]));
  const listName = (id: string) => {
    const l = lists.find((x) => x.id === id) ?? deletedLists.get(id);
    return l ? (l.forPerson ? `For ${l.forPerson.name}` : l.name) : 'a list';
  };

  const restore = async (undelete: Parameters<typeof restoreTrash>[0], what: string) => {
    if (busy) return;
    setBusy(true);
    const r = await restoreTrash(undelete);
    setBusy(false);
    if (!r.ok) {
      showToast(r.message);
      return;
    }
    setTrash(r.trash);
    showToast(r.restored ? `${what} restored ✓` : 'Nothing to restore');
  };

  // A deleted list comes back with the shinies deleted along with it.
  const restoreList = (id: string, at: number, name: string) => {
    const items = (trash ?? []).filter((e) => e.kind === 'item' && (e.data as Item).list === id && Math.abs(e.wasAt - at) < 120_000).map((e) => e.id);
    void restore({ lists: [id], items }, name);
  };

  const groups: { day: string; entries: TrashList }[] = [];
  for (const e of shown) {
    const day = dayLabel(e.wasAt);
    const g = groups[groups.length - 1];
    if (g && g.day === day) g.entries.push(e);
    else groups.push({ day, entries: [e] });
  }
  const label = RANGES.find((r) => r[0] === range)![1];

  return (
    <Appear style={{ flex: 1 }}>
      <View style={{ paddingTop: 14, paddingHorizontal: 22, paddingBottom: 8 }}>
        <BackHeader title="Recently deleted" onBack={back} sub={<T size={13} color={palette.muted}>Bring back anything you deleted.</T>} />
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 22, paddingBottom: 120, gap: 14 }}>
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: 18, flexWrap: 'wrap' }}>
          {RANGES.map(([k, l]) => {
            const on = range === k;
            return (
              <T
                key={k}
                size={12}
                w={on ? 500 : 400}
                color={on ? palette.text : palette.muted}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => setRange(k)}
                style={{ letterSpacing: 1.4, textTransform: 'uppercase', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: on ? palette.text : 'transparent' }}
              >
                {l}
              </T>
            );
          })}
        </View>

        {trash == null && !error ? (
          <Pulse style={{ gap: 10 }}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={{ height: 56, borderRadius: 6, backgroundColor: palette.inset }} />
            ))}
          </Pulse>
        ) : null}
        {error ? (
          <View style={{ gap: 6, paddingTop: 10 }}>
            <T size={14} color={palette.muted}>
              {error}
            </T>
            <TextLink label="Try again" onPress={() => void load()} />
          </View>
        ) : null}

        {trash && !shown.length ? (
          <T size={14} color={palette.muted} style={{ paddingTop: 16, lineHeight: 21 }}>
            {range === 'all' ? 'Nothing deleted yet. When you delete a shiny or a list, it waits here so you can bring it back.' : `Nothing deleted in the last ${label.toLowerCase()}.`}
          </T>
        ) : null}

        {shown.length ? (
          <LimeButton
            label={busy ? 'Restoring…' : `Restore ${shown.length === 1 ? '1 thing' : `all ${shown.length}`} from ${range === 'all' ? 'all time' : `the last ${label.toLowerCase()}`}`}
            disabled={busy}
            onPress={() => void restore({ since: range === 'all' ? 0 : now - span }, shown.length === 1 ? '1 thing' : `${shown.length} things`)}
          />
        ) : null}

        {groups.map((g) => (
          <View key={g.day} style={{ gap: 2 }}>
            <SectionLabel style={{ marginTop: 8, marginBottom: 4 }}>{g.day}</SectionLabel>
            {g.entries.map((e) => {
              if (e.kind === 'list') {
                const l = e.data as WishList;
                const name = l.forPerson ? `For ${l.forPerson.name}` : l.name;
                const n = (trash ?? []).filter((x) => x.kind === 'item' && (x.data as Item).list === e.id && Math.abs(x.wasAt - e.wasAt) < 120_000).length;
                return (
                  <View key={`l${e.id}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, borderTopWidth: 1, borderTopColor: palette.vio33 }}>
                    <View style={{ width: 48, height: 48, borderRadius: 6, backgroundColor: palette.inset, alignItems: 'center', justifyContent: 'center' }}>
                      <T size={20} w={300} color={palette.muted}>
                        {(name[0] ?? '').toUpperCase()}
                      </T>
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <T size={14} numberOfLines={1}>
                        List · {name}
                      </T>
                      <T size={12} color={palette.muted} numberOfLines={1}>
                        {n ? `with ${n} ${n === 1 ? 'shiny' : 'shinies'} · ` : ''}
                        {timeLabel(e.wasAt)}
                      </T>
                    </View>
                    <TextLink label="Restore" onPress={() => restoreList(e.id, e.wasAt, name)} accessibilityLabel={`Restore list ${name}`} disabled={busy} />
                  </View>
                );
              }
              const it = e.data as Item;
              return (
                <View key={`i${e.id}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, borderTopWidth: 1, borderTopColor: palette.vio33 }}>
                  <PhotoBox uri={it.image} label="" light style={{ width: 48, height: 48, borderRadius: 6 }} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <T size={14} numberOfLines={1}>
                      {it.name}
                    </T>
                    <T size={12} color={palette.muted} numberOfLines={1}>
                      {[it.price !== '—' ? it.price : '', `from ${listName(it.list)}`, timeLabel(e.wasAt)].filter(Boolean).join(' · ')}
                    </T>
                  </View>
                  <TextLink label="Restore" onPress={() => void restore({ items: [e.id] }, it.name)} accessibilityLabel={`Restore ${it.name}`} disabled={busy} />
                </View>
              );
            })}
          </View>
        ))}
      </ScrollView>
    </Appear>
  );
}
