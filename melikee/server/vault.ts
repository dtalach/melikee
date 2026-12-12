/**
 * The account's own copy of everything it keeps, server side.
 * See src/lib/vaultContract.ts.
 *
 *   vault:<phoneKey>     hash: "l:<id>" | "i:<id>" | "s" → Stored record
 *   vaultph:<phoneKey>   hash: item id → photo (small JPEG data URI)
 *   vaultrev:<phoneKey>  counter: the account's revision
 *
 * Keyed by the account, not the device secret, so signing in on a new phone
 * finds it all. Photos sit in their own hash so a sync never reads them all;
 * only a shiny that changed brings its photo along.
 *
 * Only the account itself ever reads this. Friends and gifters see what the
 * phone publishes to page:<handle>, never this.
 */
import type { Item } from '../src/store/types';
import type { Rec, VaultList, VaultRequest, VaultResponse, VaultSettings } from '../src/lib/vaultContract';
import { sha } from './auth';
import { getStore } from './pages';

/**
 * `was`/`wasAt`: a deleted record keeps its last contents for TRASH_MS, never
 * sent to devices, so a deletion by mistake (or a bug) can be undone with
 * `undelete`.
 */
type Stored<T> = { at: number; rev: number; del?: true; data?: T; photo?: true; was?: T; wasAt?: number };

/** How long a deleted shiny or list can still be brought back. */
export const TRASH_MS = 30 * 86_400_000;

const vaultKey = (k: string) => `vault:${k}`;
const photoKey = (k: string) => `vaultph:${k}`;
const revKey = (k: string) => `vaultrev:${k}`;

/** Limits that keep one account, and one call, a sensible size. */
export const LIMITS = { recordsPerCall: 250, lists: 200, items: 3000, recordBytes: 24_000, photoBytes: 150_000, callBytes: 3_500_000, photosOut: 1_500_000, photosAsked: 40 };

export class VaultError extends Error {
  constructor(
    readonly code: 'signed_out' | 'bad_request' | 'too_big',
    message: string,
  ) {
    super(message);
  }
}

/** The account behind a device secret: its phone key, or null when signed out. */
export async function accountKey(secret: unknown): Promise<string | null> {
  if (typeof secret !== 'string' || secret.length < 16) return null;
  return getStore().get<string>(`owner:${sha(secret)}`);
}

const ID = /^[A-Za-z0-9_.:-]{1,48}$/;
const PHOTO = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

/** Checks one incoming record. A clock far in the future can't win forever: it's pulled back to now. */
function check<T>(r: unknown, now: number): Rec<T> {
  const x = r as Rec<T> | null;
  if (!x || typeof x.id !== 'string' || !ID.test(x.id) || typeof x.at !== 'number' || !Number.isFinite(x.at)) throw new VaultError('bad_request', 'Malformed record.');
  if (!x.del && (!x.data || typeof x.data !== 'object')) throw new VaultError('bad_request', 'A record needs data or del.');
  return { id: x.id, at: Math.min(x.at, now + 60_000), del: x.del ? true : undefined, data: x.del ? undefined : x.data };
}

export async function sync(secret: string, req: VaultRequest): Promise<Extract<VaultResponse, { ok: true }>> {
  const key = await accountKey(secret);
  if (!key) throw new VaultError('signed_out', 'Verify your phone to back up your lists.');
  const cursor = typeof req.cursor === 'number' && req.cursor >= 0 ? req.cursor : 0;
  const now = Date.now();
  const lists = Array.isArray(req.lists) ? req.lists : [];
  const items = Array.isArray(req.items) ? req.items : [];
  if (lists.length + items.length + (req.settings ? 1 : 0) > LIMITS.recordsPerCall) throw new VaultError('too_big', 'Too many changes in one go.');

  const s = getStore();
  const all = await s.hgetall<Stored<unknown>>(vaultKey(key));
  const empty = Object.keys(all).length === 0;

  // Merge: a change lands only if it's at least as new as what's stored.
  const incoming: [string, Rec<unknown>, string | undefined][] = [
    ...lists.map((r) => ['l:', check<VaultList>(r, now), undefined] as [string, Rec<unknown>, undefined]),
    ...items.map((r) => {
      const rec = check<Item>(r, now);
      // The photo is stored apart from the shiny.
      let photo: string | undefined;
      if (rec.data) {
        const { photo: p, ...rest } = rec.data;
        if (typeof p === 'string' && p.length <= LIMITS.photoBytes && PHOTO.test(p)) photo = p;
        rec.data = rest as Item;
      }
      return ['i:', rec, photo] as [string, Rec<unknown>, string | undefined];
    }),
    ...(req.settings ? [['', { ...check<VaultSettings>(req.settings, now), id: 's' }, undefined] as [string, Rec<unknown>, undefined]] : []),
  ];

  let rev0 = 0;
  const writes: Record<string, Stored<unknown>> = {};
  // Undo deletions made since a moment (Settings → Recently deleted, or support).
  const since = typeof req.undelete?.since === 'number' ? Math.max(req.undelete.since, now - TRASH_MS) : null;
  let undeleted = 0;
  if (since != null) {
    for (const [field, cur] of Object.entries(all)) {
      if (!cur.del || !cur.was || (cur.wasAt ?? 0) < since) continue;
      if (!rev0) rev0 = await s.counter(revKey(key));
      writes[field] = { at: now, rev: rev0, data: cur.was, ...(cur.photo ? { photo: true } : {}) };
      undeleted++;
    }
  }
  const photos: Record<string, string> = {};
  const dropPhotos: string[] = [];
  let rev = rev0;
  for (const [prefix, rec, photo] of incoming) {
    const field = prefix ? `${prefix}${rec.id}` : 's';
    const cur = all[field];
    if (cur && cur.at > rec.at) continue;
    if (rec.data && JSON.stringify(rec.data).length > LIMITS.recordBytes) throw new VaultError('too_big', 'One of these is too big to save.');
    if (!rev) rev = await s.counter(revKey(key));
    const keepPhoto = prefix === 'i:' && !rec.del && photo != null;
    // Deleting keeps the last contents (and photo) in the trash for a while.
    const trash = rec.del ? (cur && !cur.del && cur.data ? { was: cur.data, wasAt: now } : cur?.was && (cur.wasAt ?? 0) > now - TRASH_MS ? { was: cur.was, wasAt: cur.wasAt } : {}) : {};
    writes[field] = { at: rec.at, rev, ...(rec.del ? { del: true } : { data: rec.data }), ...(keepPhoto || (rec.del && cur?.photo) ? { photo: true } : {}), ...trash };
    if (prefix === 'i:') {
      if (photo) photos[rec.id] = photo;
      else if (cur?.photo && !rec.del) dropPhotos.push(rec.id);
    }
  }

  // Size caps count live records only; tombstones are cheap.
  const merged: Record<string, Stored<unknown>> = { ...all, ...writes };
  const live = (p: string) => Object.entries(merged).filter(([f, r]) => f.startsWith(p) && !r.del).length;
  if (live('l:') > LIMITS.lists || live('i:') > LIMITS.items) throw new VaultError('too_big', 'That’s more than one account can keep.');

  await s.hmset(vaultKey(key), writes);
  await s.hmset(photoKey(key), photos);
  for (const id of dropPhotos) await s.hdel(photoKey(key), id);

  const current = rev || (await s.get<number>(revKey(key))) || 0;

  // Everything after the cursor, with photos for the shinies that carry one.
  // A whole account's photos can be more than one answer may hold (a new
  // phone restoring): past a budget they're marked to fetch afterwards.
  const changed = Object.entries(merged).filter(([, r]) => r.rev > cursor);
  const wantPhotos = changed.filter(([f, r]) => f.startsWith('i:') && r.photo).map(([f]) => f.slice(2));
  const fetched = await s.hmget<string>(photoKey(key), wantPhotos.filter((id) => !photos[id]));
  const known = { ...fetched, ...photos };
  const gotPhotos: Record<string, string> = {};
  let budget = LIMITS.photosOut;
  for (const id of wantPhotos) {
    const p = known[id];
    if (p && p.length <= budget) {
      gotPhotos[id] = p;
      budget -= p.length;
    }
  }
  // Photos asked for by id, after an answer that couldn't fit them.
  const asked = Array.isArray(req.photos) ? req.photos.filter((x): x is string => typeof x === 'string' && ID.test(x)).slice(0, LIMITS.photosAsked) : [];
  const askedPhotos = asked.length ? await s.hmget<string>(photoKey(key), asked) : {};
  const out = <T>(f: string, r: Stored<unknown>, extra?: Partial<T>): Rec<T> => ({ id: f.includes(':') ? f.slice(f.indexOf(':') + 1) : f, at: r.at, ...(r.del ? { del: true as const } : { data: { ...(r.data as T), ...extra } }) });

  return {
    ok: true,
    rev: current,
    empty,
    ...(since != null ? { undeleted } : {}),
    lists: changed.filter(([f]) => f.startsWith('l:')).map(([f, r]) => out<VaultList>(f, r)),
    items: changed
      .filter(([f]) => f.startsWith('i:'))
      .map(([f, r]) => {
        const p = r.photo ? gotPhotos[f.slice(2)] : null;
        const rec = out<Item>(f, r, p ? ({ photo: p } as Partial<Item>) : undefined);
        return r.photo && !p && !r.del ? { ...rec, photoLater: true as const } : rec;
      }),
    settings: changed.find(([f]) => f === 's') ? out<VaultSettings>('s', merged.s) : undefined,
    ...(asked.length ? { photos: Object.fromEntries(Object.entries(askedPhotos).filter((e): e is [string, string] => typeof e[1] === 'string')) } : {}),
  };
}
