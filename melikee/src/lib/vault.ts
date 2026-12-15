/**
 * Backup, app side: keeps the account's copy on the server (/api/vault) in
 * step with this phone. See src/lib/vaultContract.ts and server/vault.ts.
 *
 * - Every change to a list, a shiny or a setting is noted with when it was
 *   made (`vault.dirty*`, kept on the phone), then sent shortly after.
 *   Offline, the notes wait and go up when the connection comes back.
 * - Each send also brings back whatever changed on the server since the last
 *   one (another device, the Chrome extension), and puts it in place, unless
 *   this phone changed the same thing more recently.
 * - The first time after signing in, it fetches everything the account has.
 *   An account that has never been backed up (everyone, the first time this
 *   version runs) uploads everything on the phone instead.
 */
import { apiBase } from './match';
import { AppState as RNAppState } from 'react-native';

import type { PeekResponse, Rec, VaultList, VaultRequest, VaultResponse, VaultSettings } from './vaultContract';
import { useApp, type AppState, type VaultBook } from '@/store/useApp';
import type { Item, WishList } from '@/store/types';

const DEBOUNCE_MS = 1200;
const RETRY_MS = 30_000;
const PULL_EVERY_MS = 5 * 60_000;
/** While the app is on screen, ask "anything new?" this often (cheap), and sync only if so. */
const PEEK_EVERY_MS = 15_000;
/** One call stays well under the server's limits. */
const BATCH_RECORDS = 150;
/** Under the database's 1 MB limit for one write. */
const BATCH_BYTES = 700_000;
/** Photos fetched per call when catching up. */
const PHOTOS_PER_CALL = 20;

/** The settings that are backed up. */
const SETTINGS = ['onboarded', 'profile', 'notifSettings', 'lastList', 'cleanupYear', 'ideaFeedback'] as const;

async function post(body: VaultRequest): Promise<VaultResponse> {
  try {
    const res = await fetch(`${apiBase()}/api/vault`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => null)) as VaultResponse | null;
    return json ?? { ok: false, code: 'upstream', message: `Backup answered ${res.status}.` };
  } catch {
    return { ok: false, code: 'upstream', message: 'Couldn’t reach MeLikee. Check your connection.' };
  }
}

// ── noticing changes ───────────────────────────────────────────────────────

/** Ids whose record changed between two arrays (added, edited or removed). */
function changedIds<T>(prev: T[], next: T[], id: (x: T) => string): string[] {
  if (prev === next) return [];
  const before = new Map(prev.map((x) => [id(x), x]));
  const out: string[] = [];
  for (const x of next) {
    const k = id(x);
    if (before.get(k) !== x) out.push(k);
    before.delete(k);
  }
  return [...out, ...before.keys()];
}

const stamp = (ids: string[], at: number) => Object.fromEntries(ids.map((k) => [k, at]));
const itemKey = (i: Item) => String(i.id);
const listKey = (l: WishList) => l.id;

/** True while this module itself is writing what came from the server. */
let applying = false;

function noteChanges(s: AppState, prev: AppState) {
  if (applying) return;
  const lists = changedIds(prev.lists, s.lists, listKey);
  const items = changedIds(prev.items, s.items, itemKey);
  const settings = SETTINGS.some((k) => s[k] !== prev[k]);
  if (!lists.length && !items.length && !settings) return;
  const now = Date.now();
  useApp.setState((st) => ({
    vault: {
      ...st.vault,
      dirtyLists: { ...st.vault.dirtyLists, ...stamp(lists, now) },
      dirtyItems: { ...st.vault.dirtyItems, ...stamp(items, now) },
      dirtySettings: settings ? now : st.vault.dirtySettings,
    },
  }));
  schedule();
}

/** Everything on the phone, as changes to send (the very first backup). */
function everythingDirty(s: AppState): Partial<VaultBook> {
  const now = Date.now();
  return { dirtyLists: stamp(s.lists.map(listKey), now), dirtyItems: stamp(s.items.map(itemKey), now), dirtySettings: now };
}

// ── what to send ───────────────────────────────────────────────────────────

const settingsOf = (s: AppState): VaultSettings => ({
  onboarded: s.onboarded,
  profile: s.profile,
  notifSettings: s.notifSettings,
  lastList: s.lastList,
  cleanupYear: s.cleanupYear,
  ideaFeedback: s.ideaFeedback,
});

type Batch = { body: Omit<VaultRequest, 'secret' | 'cursor'>; sent: { lists: Record<string, number>; items: Record<string, number>; settings: number | null }; count: number };

/** The next lot of unsaved changes, small enough for one call. */
function nextBatch(s: AppState): Batch {
  const v = s.vault;
  const lists: Rec<VaultList>[] = [];
  const items: Rec<Item>[] = [];
  const sent: Batch['sent'] = { lists: {}, items: {}, settings: null };
  let bytes = 0;
  let count = 0;
  const room = (n: number) => count < BATCH_RECORDS && (count === 0 || bytes + n < BATCH_BYTES);

  let settings: Rec<VaultSettings> | undefined;
  if (v.dirtySettings != null) {
    settings = { id: 's', at: v.dirtySettings, data: settingsOf(s) };
    sent.settings = v.dirtySettings;
    bytes += JSON.stringify(settings).length;
    count++;
  }
  for (const [id, at] of Object.entries(v.dirtyLists)) {
    const pos = s.lists.findIndex((l) => l.id === id);
    const rec: Rec<VaultList> = pos >= 0 ? { id, at, data: { ...s.lists[pos], pos } } : { id, at, del: true };
    const n = JSON.stringify(rec).length;
    if (!room(n)) break;
    lists.push(rec);
    sent.lists[id] = at;
    bytes += n;
    count++;
  }
  const byId = new Map(s.items.map((i) => [itemKey(i), i]));
  for (const [id, at] of Object.entries(v.dirtyItems)) {
    const it = byId.get(id);
    const rec: Rec<Item> = it ? { id, at, data: it } : { id, at, del: true };
    const n = JSON.stringify(rec).length;
    if (!room(n)) break;
    items.push(rec);
    sent.items[id] = at;
    bytes += n;
    count++;
  }
  return { body: { lists, items, settings }, sent, count };
}

/** Forget the changes that were saved, unless they changed again meanwhile. */
function clearSent(v: VaultBook, sent: Batch['sent']): Partial<VaultBook> {
  const keep = (d: Record<string, number>, done: Record<string, number>) => Object.fromEntries(Object.entries(d).filter(([k, at]) => done[k] !== at));
  return {
    dirtyLists: keep(v.dirtyLists, sent.lists),
    dirtyItems: keep(v.dirtyItems, sent.items),
    dirtySettings: v.dirtySettings != null && v.dirtySettings === sent.settings ? null : v.dirtySettings,
  };
}

// ── putting the server's copy in place ─────────────────────────────────────

/**
 * Applies records from the server, skipping any this phone changed more
 * recently (they're on their way up). With `restore`, this is the account's
 * whole copy arriving on a phone that just signed in: what the phone has that
 * the account doesn't is kept and sent up.
 */
function applyRemote(r: Extract<VaultResponse, { ok: true }>, opts: { restore?: boolean; sent?: Batch['sent'] } = {}) {
  applying = true;
  try {
    useApp.setState((st) => {
      const v = st.vault;
      const newer = (dirty: Record<string, number>, rec: Rec<unknown>) => dirty[rec.id] != null && dirty[rec.id] > rec.at;
      const mine = (sent: Record<string, number> | undefined, rec: Rec<unknown>) => sent?.[rec.id] === rec.at;

      // Shinies the sign-in brought back from shared pages: the real ones are here.
      const dropped = new Set(opts.restore ? (v.pageRestored ?? []) : []);
      let items = dropped.size ? st.items.filter((i) => !dropped.has(i.id)) : st.items.slice();
      const itemAt = new Map(items.map((i, n) => [itemKey(i), n]));
      const fresh: Item[] = [];
      const gone = new Set<string>();
      for (const rec of r.items) {
        if (newer(v.dirtyItems, rec) || mine(opts.sent?.items, rec)) continue;
        const n = itemAt.get(rec.id);
        if (rec.del || !rec.data) {
          gone.add(rec.id);
          continue;
        }
        const local = n != null ? items[n] : undefined;
        // A photo only travels when it's there; never lose the one on this phone.
        const it: Item = { ...rec.data, photo: rec.data.photo ?? local?.photo };
        if (n != null) items[n] = it;
        else fresh.push(it);
      }
      items = [...fresh, ...items.filter((i) => !gone.has(itemKey(i)))];

      let lists = st.lists.slice();
      for (const rec of [...r.lists].sort((a, b) => (a.data?.pos ?? 0) - (b.data?.pos ?? 0))) {
        if (newer(v.dirtyLists, rec) || mine(opts.sent?.lists, rec)) continue;
        const n = lists.findIndex((l) => l.id === rec.id);
        if (rec.del || !rec.data) {
          if (n >= 0) lists.splice(n, 1);
          continue;
        }
        const { pos, ...list } = rec.data;
        if (n >= 0) lists[n] = list;
        else lists.splice(Math.min(pos, lists.length), 0, list);
      }
      if (!lists.length) lists = st.lists;
      if (opts.restore) {
        // The account's order, not whatever the sign-in shuffled them into; lists only this phone has go last.
        const pos = new Map(r.lists.filter((x) => x.data).map((x) => [x.id, x.data!.pos]));
        lists = lists.map((l, n) => ({ l, k: pos.get(l.id) ?? 1e6 + n })).sort((x, y) => x.k - y.k).map((x) => x.l);
      }

      const patch: Partial<AppState> = { items, lists };
      const rs = r.settings;
      if (rs?.data && !(v.dirtySettings != null && v.dirtySettings > rs.at) && opts.sent?.settings !== rs.at) {
        const d = rs.data;
        // Signed in is signed in: an old copy can't send this phone back to the start.
        Object.assign(patch, { profile: d.profile, notifSettings: d.notifSettings, cleanupYear: d.cleanupYear, ideaFeedback: d.ideaFeedback, onboarded: st.onboarded || d.onboarded });
        if (lists.some((l) => l.id === d.lastList)) patch.lastList = d.lastList;
      }

      const later = r.items.filter((x) => x.photoLater).map((x) => x.id);
      let book: VaultBook = { ...v, pageRestored: opts.restore ? undefined : v.pageRestored, photosDue: later.length ? [...new Set([...(v.photosDue ?? []), ...later])] : v.photosDue };
      if (opts.restore) {
        // Whatever this phone has that the account doesn't goes up.
        const theirsL = new Set(r.lists.map((x) => x.id));
        const theirsI = new Set(r.items.map((x) => x.id));
        const now = Date.now();
        book = {
          ...book,
          dirtyLists: { ...book.dirtyLists, ...stamp(lists.map(listKey).filter((k) => !theirsL.has(k)), now) },
          dirtyItems: { ...book.dirtyItems, ...stamp(items.map(itemKey).filter((k) => !theirsI.has(k)), now) },
        };
      }
      patch.vault = book;
      return patch;
    });
  } finally {
    applying = false;
  }
}

/** Fetched photos onto their shinies, without counting as a change to send back. */
function applyPhotos(photos: Record<string, string>) {
  if (!Object.keys(photos).length) return;
  applying = true;
  try {
    useApp.setState((st) => ({ items: st.items.map((i) => (photos[itemKey(i)] && !i.photo ? { ...i, photo: photos[itemKey(i)] } : i)) }));
  } finally {
    applying = false;
  }
}

// ── the loop ───────────────────────────────────────────────────────────────

let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let again = false;

function schedule(ms = DEBOUNCE_MS) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void syncVault(), ms);
}

const setVault = (p: Partial<VaultBook>) => useApp.setState((st) => ({ vault: { ...st.vault, ...p } }));

/** Did a call fail? Note why, and try again later where that can help. */
function failed(r: VaultResponse): r is Extract<VaultResponse, { ok: false }> {
  if (r.ok) return false;
  if (r.code === 'signed_out') useApp.setState({ phone: null, vaultState: 'idle' });
  else if (r.code === 'not_configured') useApp.setState({ vaultState: 'off' });
  else {
    useApp.setState({ vaultState: 'offline' });
    schedule(RETRY_MS);
  }
  return true;
}

/** Send what's changed and bring in what's new. Safe to call any time. */
export function syncVault(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    const s0 = useApp.getState();
    if (!s0.onboarded || !s0.phone) return;
    useApp.setState({ vaultState: 'saving' });

    if (s0.vault.cursor == null) {
      const r = await post({ secret: s0.ownerSecret, cursor: 0 });
      if (failed(r)) return;
      if (r.empty) setVault({ ...everythingDirty(useApp.getState()), pageRestored: undefined });
      else applyRemote(r, { restore: true });
      setVault({ cursor: r.rev });
    }

    // Up in batches until nothing's left; one call even with nothing to send, to bring in what's new.
    for (let first = true; ; first = false) {
      const s = useApp.getState();
      const b = nextBatch(s);
      if (!b.count && !first) break;
      const r = await post({ secret: s.ownerSecret, cursor: s.vault.cursor ?? 0, ...b.body });
      if (failed(r)) return;
      applyRemote(r, { sent: b.sent });
      setVault({ ...clearSent(useApp.getState().vault, b.sent), cursor: r.rev });
      if (!b.count) break;
    }
    // Photos that didn't fit, a few at a time.
    for (let due = useApp.getState().vault.photosDue ?? []; due.length; due = useApp.getState().vault.photosDue ?? []) {
      const ask = due.slice(0, PHOTOS_PER_CALL);
      const s = useApp.getState();
      const r = await post({ secret: s.ownerSecret, cursor: s.vault.cursor ?? 0, photos: ask });
      if (failed(r)) return;
      applyRemote(r);
      applyPhotos(r.photos ?? {});
      setVault({ cursor: r.rev, photosDue: (useApp.getState().vault.photosDue ?? []).filter((id) => !ask.includes(id)) });
    }

    const v = useApp.getState().vault;
    const pending = Object.keys(v.dirtyLists).length + Object.keys(v.dirtyItems).length + (v.dirtySettings != null ? 1 : 0);
    useApp.setState({ vaultState: pending ? 'saving' : 'saved' });
    if (!pending) setVault({ savedAt: Date.now() });
  })()
    .catch(() => {
      useApp.setState({ vaultState: 'offline' });
      schedule(RETRY_MS);
    })
    .finally(() => {
      running = null;
      if (again) {
        again = false;
        schedule(0);
      }
    });
  return running;
}

/** On screen right now? (A hidden browser tab or a backgrounded app isn't.) */
function onScreen() {
  if (typeof document !== 'undefined' && document.visibilityState) return document.visibilityState === 'visible';
  return RNAppState.currentState === 'active';
}

/**
 * Something changed elsewhere (another device, the Chrome extension)? Ask for
 * just the revision; sync only when it has moved past ours.
 */
async function peekForNews() {
  const s = useApp.getState();
  if (running || !onScreen() || !s.onboarded || !s.phone || s.vault.cursor == null) return;
  try {
    const res = await fetch(`${apiBase()}/api/vault`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: s.ownerSecret, peek: true }) });
    const r = (await res.json().catch(() => null)) as PeekResponse | null;
    if (r?.ok && r.rev > (useApp.getState().vault.cursor ?? 0)) void syncVault();
  } catch {
    // Offline: the regular sync will notice.
  }
}

/**
 * Start backing up: watch for changes, sync now, peek for news every 15
 * seconds while on screen, and sync anyway every few minutes. Returns a stop
 * function. Shell calls this once.
 */
export function startVault() {
  const unsub = useApp.subscribe((s, prev) => {
    noteChanges(s, prev);
    // Signing in (or finishing sign-up) starts a sync.
    if ((s.phone && !prev.phone) || (s.onboarded && !prev.onboarded) || s.ownerSecret !== prev.ownerSecret) schedule(0);
  });
  schedule(0);
  const every = setInterval(() => void syncVault(), PULL_EVERY_MS);
  const peeks = setInterval(() => void peekForNews(), PEEK_EVERY_MS);
  return () => {
    unsub();
    clearInterval(every);
    clearInterval(peeks);
    if (timer) clearTimeout(timer);
  };
}

// ── Recently deleted ───────────────────────────────────────────────────────

export type Trash = NonNullable<Extract<VaultResponse, { ok: true }>['trash']>;

/**
 * Sync first (so nothing waiting to go up is lost), then make one more call
 * that also asks the server for something extra, and take in what it changed.
 */
async function withExtra(extra: Pick<VaultRequest, 'trash' | 'undelete'>): Promise<Extract<VaultResponse, { ok: true }> | { ok: false; message: string }> {
  await syncVault();
  const s = useApp.getState();
  if (!s.onboarded || !s.phone || s.vault.cursor == null) return { ok: false, message: 'Sign in to see what you’ve deleted.' };
  const r = await post({ secret: s.ownerSecret, cursor: s.vault.cursor, ...extra });
  if (!r.ok) return { ok: false, message: r.message };
  applyRemote(r);
  if (r.photos) applyPhotos(r.photos);
  setVault({ cursor: r.rev });
  return r;
}

/** What this account deleted that can still come back, newest first. */
export async function fetchTrash(): Promise<{ ok: true; trash: Trash } | { ok: false; message: string }> {
  const r = await withExtra({ trash: true });
  return r.ok ? { ok: true, trash: r.trash ?? [] } : r;
}

/** Bring deleted shinies / lists back (by id, or everything since a moment). Returns how many, and the trash left. */
export async function restoreTrash(undelete: NonNullable<VaultRequest['undelete']>): Promise<{ ok: true; restored: number; trash: Trash } | { ok: false; message: string }> {
  const r = await withExtra({ undelete, trash: true });
  return r.ok ? { ok: true, restored: r.undeleted ?? 0, trash: r.trash ?? [] } : r;
}
