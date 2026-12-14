/**
 * The Chrome extension's one-click add.
 *
 * A browser is connected once, from the signed-in web app: it gets its own
 * key, separate from the phone's secret, that can only add a shinies (and
 * move or undo the one it just added). It can't read lists, publish or delete
 * anything else. Settings → Chrome extension lists connected browsers and
 * disconnects them.
 *
 *   ext:<sha(key)>     → { acct, at, name }
 *   exts:<acct>        hash: sha(key) → { name, at, used? }
 *   extseen:<acct>     hash: page link → shiny id (so a second click says "already there")
 *
 * An add matches the page exactly as the app does (same search, same cache),
 * then writes the shiny into the account's vault; the phone picks it up on its
 * next sync, like any change made on another device.
 */
import { randomBytes } from 'node:crypto';

import { MONTHS } from '../src/lib/dates';
import type { Item } from '../src/store/types';
import type { VaultList } from '../src/lib/vaultContract';
import { sha } from './auth';
import { cached, cacheKey, DAY } from './cache';
import { httpsUrl } from './image';
import { cleanLink, findListings, hostOf, isConfigured } from './match';
import { getStore } from './pages';
import { accountKey, readVault, syncAccount } from './vault';

export class ExtError extends Error {
  constructor(
    readonly code: 'signed_out' | 'disconnected' | 'bad_request' | 'too_many' | 'not_found',
    message: string,
  ) {
    super(message);
  }
}

const tokKey = (h: string) => `ext:${h}`;
const listKey = (acct: string) => `exts:${acct}`;
/** Page link → the shiny the extension added from it. */
const seenKey = (acct: string) => `extseen:${acct}`;
/** Connected browsers an account may have; connecting one more forgets the oldest. */
const MAX_BROWSERS = 10;
/** Adds per browser per hour. */
const PER_HOUR = 120;

type Conn = { acct: string; at: number; name: string };
type ConnInfo = { name: string; at: number; used?: number };
export type Browser = { id: string; name: string; at: number; used?: number };

/** Connect this browser: a new extension key for the signed-in account. */
export async function connect(secret: unknown, name: unknown): Promise<{ token: string; id: string }> {
  const acct = await accountKey(secret);
  if (!acct) throw new ExtError('signed_out', 'Sign in to MeLikee first.');
  const s = getStore();
  const label = typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : 'Chrome';
  const token = `mx_${randomBytes(24).toString('base64url')}`;
  const h = sha(token);
  const at = Date.now();
  await s.set(tokKey(h), { acct, at, name: label } satisfies Conn);
  await s.hset(listKey(acct), h, { name: label, at } satisfies ConnInfo);
  const all = await s.hgetall<ConnInfo>(listKey(acct));
  const old = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(MAX_BROWSERS);
  for (const [oh] of old) await forget(acct, oh);
  return { token, id: h.slice(0, 12) };
}

export async function browsers(secret: unknown): Promise<Browser[]> {
  const acct = await accountKey(secret);
  if (!acct) throw new ExtError('signed_out', 'Sign in to MeLikee first.');
  const all = await getStore().hgetall<ConnInfo>(listKey(acct));
  return Object.entries(all)
    .map(([h, c]) => ({ id: h.slice(0, 12), name: c.name, at: c.at, used: c.used }))
    .sort((a, b) => (b.used ?? b.at) - (a.used ?? a.at));
}

export async function disconnect(secret: unknown, id: unknown): Promise<void> {
  const acct = await accountKey(secret);
  if (!acct) throw new ExtError('signed_out', 'Sign in to MeLikee first.');
  if (typeof id !== 'string' || id.length < 8) throw new ExtError('bad_request', 'Which browser?');
  const all = await getStore().hgetall<ConnInfo>(listKey(acct));
  for (const h of Object.keys(all)) if (h.startsWith(id)) await forget(acct, h);
}

async function forget(acct: string, h: string) {
  const s = getStore();
  await s.del(tokKey(h));
  await s.hdel(listKey(acct), h);
}

/** The account behind an extension key, if that browser is still connected. */
async function who(token: unknown): Promise<{ acct: string; h: string }> {
  if (typeof token !== 'string' || !token.startsWith('mx_') || token.length < 20) throw new ExtError('disconnected', 'Connect this browser to MeLikee.');
  const h = sha(token);
  const s = getStore();
  const c = await s.get<Conn>(tokKey(h));
  const info = c ? await s.hget<ConnInfo>(listKey(c.acct), h) : null;
  if (!c || !info) throw new ExtError('disconnected', 'This browser was disconnected from MeLikee.');
  return { acct: c.acct, h };
}

export type QuickItem = { id: number; name: string; price: string; store: string; image?: string; size?: string; pending?: boolean };
export type QuickList = { id: string; name: string };
export type QuickAdd = { item: QuickItem; list: QuickList; lists: QuickList[]; already?: boolean };

const listName = (l: VaultList) => (l.forPerson ? `For ${l.forPerson.name}` : l.name);
/** Lists to move a shiny to: the account's own, in its order, then "For" lists. */
function choices(lists: VaultList[]): QuickList[] {
  const open = lists.filter((l) => !l.archived).sort((a, b) => a.pos - b.pos);
  return [...open.filter((l) => !l.forPerson), ...open.filter((l) => l.forPerson)].map((l) => ({ id: l.id, name: listName(l) }));
}
const brief = (i: Item): QuickItem => ({ id: i.id, name: i.name, price: i.price, store: i.store, image: i.image, size: i.size, pending: i.pending || undefined });
/** One of the page reader's lines ("Title: …"). */
const line = (page: string, label: string) => page.match(new RegExp(`^${label}: (.+)$`, 'mi'))?.[1]?.trim();

/** Add the page (or a right-clicked link) to the list used last. */
export async function quickAdd(token: unknown, rawUrl: unknown, rawPage: unknown): Promise<QuickAdd> {
  const { acct, h } = await who(token);
  if (typeof rawUrl !== 'string' || !/^https?:\/\/\S+$/i.test(rawUrl) || rawUrl.length > 2000) throw new ExtError('bad_request', 'Open a shop’s product page, then click MeLikee.');
  const page = typeof rawPage === 'string' ? rawPage.slice(0, 900) : '';
  const s = getStore();
  if ((await s.incr(`extrate:${h.slice(0, 32)}`, 3600)) > PER_HOUR) throw new ExtError('too_many', 'That’s a lot of adds — try again in a bit.');
  void s.hset(listKey(acct), h, { ...((await s.hget<ConnInfo>(listKey(acct), h)) ?? { name: 'Chrome', at: Date.now() }), used: Date.now() });

  const url = cleanLink(rawUrl);
  const v = await readVault(acct);
  const lists = v.lists.length ? v.lists : [];
  const live = (id: string | undefined) => lists.find((l) => l.id === id && !l.archived);
  const name = (id: string): QuickList => {
    const l = live(id);
    return { id, name: l ? listName(l) : 'My wants' };
  };

  // Clicked twice on the same page: it's already there. (The shiny's own link
  // can be the store's tidier one, so the page each add came from is kept too.)
  const seenId = await s.hget<number>(seenKey(acct), url);
  const dup = v.items.find((i) => i.id === seenId) ?? v.items.find((i) => i.url && cleanLink(i.url) === url);
  if (dup) return { item: brief(dup), list: name(dup.list), lists: choices(lists), already: true };

  // The list used last, as in the app; "For" lists are never remembered.
  const last = live(v.settings?.lastList);
  const target = last && !last.forPerson ? last.id : 'w';

  const now = Date.now();
  const id = now * 100 + Math.floor(Math.random() * 100);
  const d = new Date(now);
  const added = `from Chrome · ${MONTHS[d.getMonth()]} ${d.getDate()}`;
  const pageImage = httpsUrl(line(page, 'Image'), url);
  let item: Item | null = null;
  if (isConfigured()) {
    try {
      // Exactly the app's link search, so a link added either way shares one answer.
      const f = { mode: 'find' as const, source: 'link' as const, url, hint: page || undefined };
      const out = await cached(cacheKey('find', { s: f.source, q: undefined, h: f.hint, u: undefined, l: f.url }), DAY, (r) => r.found, () => findListings(f));
      const c = out.found ? out.candidates[0] : undefined;
      if (c) {
        const colour = c.color && !c.name.toLowerCase().includes(c.color.toLowerCase()) ? c.color : undefined;
        item = { id, list: target, name: c.name, price: c.price, store: c.store, upc: c.upc ?? '—', url: c.url ?? url, image: c.image ?? pageImage, others: c.others, checkedAt: now, added, createdAt: now, size: colour, alert: true };
      }
    } catch (e) {
      console.error(`[ext] match failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // Couldn't tell what it is: keep the link so it isn't lost; the app can fix it.
  if (!item) {
    const title = line(page, 'Title');
    item = {
      id,
      list: target,
      name: title ? title.slice(0, 120) : 'Saved link — pick the product',
      price: line(page, 'Price') ?? '—',
      store: hostOf(url),
      upc: '—',
      url,
      image: pageImage,
      added,
      createdAt: now,
      pending: true,
      query: title?.slice(0, 80),
    };
  }
  await syncAccount(acct, { cursor: Number.MAX_SAFE_INTEGER, items: [{ id: String(id), at: now, data: item }] });
  await s.hset(seenKey(acct), url, id);
  return { item: brief(item), list: name(target), lists: choices(lists) };
}

/** Move the shiny this browser added to another list. */
export async function quickMove(token: unknown, itemId: unknown, listId: unknown): Promise<QuickList> {
  const { acct } = await who(token);
  const v = await readVault(acct);
  const item = v.items.find((i) => i.id === Number(itemId));
  const list = v.lists.find((l) => l.id === listId && !l.archived);
  if (!item || !list) throw new ExtError('not_found', 'That shiny or list is gone.');
  await syncAccount(acct, { cursor: Number.MAX_SAFE_INTEGER, items: [{ id: String(item.id), at: Date.now(), data: { ...item, list: list.id } }] });
  return { id: list.id, name: listName(list) };
}

/** Undo the add (it goes to Recently deleted, like any deletion). */
export async function quickUndo(token: unknown, itemId: unknown): Promise<void> {
  const { acct } = await who(token);
  const v = await readVault(acct);
  const item = v.items.find((i) => i.id === Number(itemId));
  if (!item) return;
  await syncAccount(acct, { cursor: Number.MAX_SAFE_INTEGER, items: [{ id: String(item.id), at: Date.now(), del: true }] });
}
