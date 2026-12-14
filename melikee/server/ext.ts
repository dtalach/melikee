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
import { friendsOf } from './friends';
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
/** A list to put it on. `gift`: a secret "For …" list. */
export type QuickList = { id: string; name: string; gift?: true };
/** Someone to save a gift idea for: `l:<listId>` (their secret list) or `u:<uid>` (a friend; the list is made on first use). */
export type QuickPerson = { key: string; name: string };
/** Where to put it: one of my lists, a friend, or anyone by name. None: the list used last. */
export type Dest = { list?: unknown; friend?: unknown; name?: unknown };
export type QuickDests = { mine: QuickList; lists: QuickList[]; people: QuickPerson[] };
export type QuickAdd = QuickDests & { item: QuickItem; list: QuickList; already?: boolean };

const asList = (l: VaultList): QuickList => (l.forPerson ? { id: l.id, name: `For ${l.forPerson.name}`, gift: true } : { id: l.id, name: l.name });
const brief = (i: Item): QuickItem => ({ id: i.id, name: i.name, price: i.price, store: i.store, image: i.image, size: i.size, pending: i.pending || undefined });
/** One of the page reader's lines ("Title: …"). */
const line = (page: string, label: string) => page.match(new RegExp(`^${label}: (.+)$`, 'mi'))?.[1]?.trim();
type Vault = Awaited<ReturnType<typeof readVault>>;

/** My lists, and the people I keep gift ideas for (their secret lists, then friends without one yet). */
async function destsOf(acct: string, v: Vault): Promise<QuickDests> {
  const open = v.lists.filter((l) => !l.archived).sort((a, b) => a.pos - b.pos);
  const own = open.filter((l) => !l.forPerson);
  const gifts = open.filter((l) => l.forPerson);
  // The list used last, as in the app; "For" lists are never remembered.
  const last = own.find((l) => l.id === v.settings?.lastList);
  const mine = last ? asList(last) : { id: 'w', name: own.find((l) => l.id === 'w')?.name ?? 'My wants' };
  const linked = new Set(gifts.map((l) => l.forPerson!.friendId).filter(Boolean));
  const friends = (await friendsOf(acct)).filter((f) => !linked.has(f.uid));
  return {
    mine,
    lists: own.length ? own.map(asList) : [mine],
    people: [...gifts.map((l) => ({ key: `l:${l.id}`, name: l.forPerson!.name })), ...friends.map((f) => ({ key: `u:${f.uid}`, name: f.name }))],
  };
}

/** Which list a destination means, making a secret list for a friend or a name the first time. */
async function resolve(acct: string, v: Vault, dest: Dest | undefined, mine: QuickList): Promise<{ id: string; made?: VaultList }> {
  const gifts = v.lists.filter((l) => l.forPerson && !l.archived);
  if (dest && typeof dest.list === 'string') {
    if (!v.lists.some((l) => l.id === dest.list && !l.archived)) throw new ExtError('not_found', 'That list is gone.');
    return { id: dest.list };
  }
  let who: { name: string; friendId?: string } | null = null;
  if (dest && typeof dest.friend === 'string') {
    const have = gifts.find((l) => l.forPerson!.friendId === dest.friend);
    if (have) return { id: have.id };
    const f = (await friendsOf(acct)).find((x) => x.uid === dest.friend);
    if (!f) throw new ExtError('not_found', 'That friend isn’t on your list any more.');
    who = { name: f.name, friendId: f.uid };
  } else if (dest && typeof dest.name === 'string' && dest.name.trim()) {
    const name = dest.name.trim().replace(/\s+/g, ' ').slice(0, 40);
    const have = gifts.find((l) => l.forPerson!.name.toLowerCase() === name.toLowerCase());
    if (have) return { id: have.id };
    who = { name };
  }
  if (!who) return { id: mine.id };
  const made: VaultList = {
    id: `f${Date.now().toString(36)}${randomBytes(2).toString('hex')}`,
    name: who.name,
    vis: 'me',
    accent: '#111111',
    linkToken: randomBytes(9).toString('base64url'),
    linkExpiry: 'always',
    forPerson: who.friendId ? { name: who.name, friendId: who.friendId } : { name: who.name },
    pos: Math.max(0, ...v.lists.map((l) => l.pos ?? 0)) + 1,
  };
  return { id: made.id, made };
}

/** What the page is: the app's own link search (same cache); or, if that can't tell, the page's own title. */
async function identify(url: string, page: string, skip: boolean): Promise<Omit<Item, 'id' | 'list' | 'added' | 'createdAt'>> {
  const now = Date.now();
  const pageImage = httpsUrl(line(page, 'Image'), url);
  if (!skip && isConfigured()) {
    try {
      const f = { mode: 'find' as const, source: 'link' as const, url, hint: page || undefined };
      const out = await cached(cacheKey('find', { s: f.source, q: undefined, h: f.hint, u: undefined, l: f.url }), DAY, (r) => r.found, () => findListings(f));
      const c = out.found ? out.candidates[0] : undefined;
      if (c) {
        const colour = c.color && !c.name.toLowerCase().includes(c.color.toLowerCase()) ? c.color : undefined;
        return { name: c.name, price: c.price, store: c.store, upc: c.upc ?? '—', url: c.url ?? url, image: c.image ?? pageImage, others: c.others, checkedAt: now, size: colour, alert: true };
      }
    } catch (e) {
      console.error(`[ext] match failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // Couldn't tell what it is: keep the link so it isn't lost; the app can fix it.
  const title = line(page, 'Title');
  return { name: title ? title.slice(0, 120) : 'Saved link — pick the product', price: line(page, 'Price') ?? '—', store: hostOf(url), upc: '—', url, image: pageImage, pending: true, query: title?.slice(0, 80) };
}

function pageArgs(rawUrl: unknown, rawPage: unknown) {
  if (typeof rawUrl !== 'string' || !/^https?:\/\/\S+$/i.test(rawUrl) || rawUrl.length > 2000) throw new ExtError('bad_request', 'Open a shop’s product page, then click MeLikee.');
  return { url: cleanLink(rawUrl), page: typeof rawPage === 'string' ? rawPage.slice(0, 900) : '' };
}

/** Already added from this page (clicked twice)? The shiny's own link can be the store's tidier one, so the page each add came from is kept too. */
async function already(acct: string, v: Vault, url: string) {
  const seenId = await getStore().hget<number>(seenKey(acct), url);
  return v.items.find((i) => i.id === seenId) ?? v.items.find((i) => i.url && cleanLink(i.url) === url);
}

const listOf = (v: Vault, id: string, mine: QuickList): QuickList => {
  const l = v.lists.find((x) => x.id === id);
  return l ? asList(l) : mine;
};

/** Just the choices (fast): for the panel's "Who's it for?" while the page is being identified. */
export async function quickDests(token: unknown): Promise<QuickDests> {
  const { acct } = await who(token);
  return destsOf(acct, await readVault(acct));
}

/** What this page is, and where it would go, without saving it. */
export async function quickPreview(token: unknown, rawUrl: unknown, rawPage: unknown): Promise<QuickAdd> {
  const { acct } = await who(token);
  const { url, page } = pageArgs(rawUrl, rawPage);
  const v = await readVault(acct);
  const d = await destsOf(acct, v);
  const dup = await already(acct, v, url);
  if (dup) return { ...d, item: brief(dup), list: listOf(v, dup.list, d.mine), already: true };
  const found = await identify(url, page, false);
  return { ...d, item: { id: 0, name: found.name, price: found.price, store: found.store, image: found.image, size: found.size, pending: found.pending }, list: d.mine };
}

/** Add the page (or a right-clicked link): to `dest`, or the list used last. */
export async function quickAdd(token: unknown, rawUrl: unknown, rawPage: unknown, dest?: Dest, known?: unknown): Promise<QuickAdd> {
  const { acct, h } = await who(token);
  const { url, page } = pageArgs(rawUrl, rawPage);
  const s = getStore();
  if ((await s.incr(`extrate:${h.slice(0, 32)}`, 3600)) > PER_HOUR) throw new ExtError('too_many', 'That’s a lot of adds — try again in a bit.');
  void s.hset(listKey(acct), h, { ...((await s.hget<ConnInfo>(listKey(acct), h)) ?? { name: 'Chrome', at: Date.now() }), used: Date.now() });

  const v = await readVault(acct);
  const d = await destsOf(acct, v);
  const dup = await already(acct, v, url);
  if (dup) return { ...d, item: brief(dup), list: listOf(v, dup.list, d.mine), already: true };

  // A preview that couldn't identify it needn't search again.
  const found = await identify(url, page, known === 'pending');
  const to = await resolve(acct, v, dest, d.mine);
  const now = Date.now();
  const id = now * 100 + Math.floor(Math.random() * 100);
  const day = new Date(now);
  const item: Item = { ...found, id, list: to.id, added: `from Chrome · ${MONTHS[day.getMonth()]} ${day.getDate()}`, createdAt: now };
  await syncAccount(acct, {
    cursor: Number.MAX_SAFE_INTEGER,
    lists: to.made ? [{ id: to.made.id, at: now, data: to.made }] : [],
    items: [{ id: String(id), at: now, data: item }],
  });
  await s.hset(seenKey(acct), url, id);
  const after = to.made ? { ...v, lists: [...v.lists, to.made] } : v;
  return { ...(to.made ? await destsOf(acct, after) : d), item: brief(item), list: listOf(after, to.id, d.mine) };
}

/** Put the shiny this browser added somewhere else: another of my lists, or a gift idea for someone. */
export async function quickMove(token: unknown, itemId: unknown, dest: Dest): Promise<QuickList & { people?: QuickPerson[] }> {
  const { acct } = await who(token);
  const v = await readVault(acct);
  const item = v.items.find((i) => i.id === Number(itemId));
  if (!item) throw new ExtError('not_found', 'That shiny is gone.');
  const d = await destsOf(acct, v);
  const to = await resolve(acct, v, dest, d.mine);
  const now = Date.now();
  await syncAccount(acct, {
    cursor: Number.MAX_SAFE_INTEGER,
    lists: to.made ? [{ id: to.made.id, at: now, data: to.made }] : [],
    items: [{ id: String(item.id), at: now, data: { ...item, list: to.id } }],
  });
  const after = to.made ? { ...v, lists: [...v.lists, to.made] } : v;
  return { ...listOf(after, to.id, d.mine), ...(to.made ? { people: (await destsOf(acct, after)).people } : {}) };
}

/** Undo the add (it goes to Recently deleted, like any deletion). */
export async function quickUndo(token: unknown, itemId: unknown): Promise<void> {
  const { acct } = await who(token);
  const v = await readVault(acct);
  const item = v.items.find((i) => i.id === Number(itemId));
  if (!item) return;
  await syncAccount(acct, { cursor: Number.MAX_SAFE_INTEGER, items: [{ id: String(item.id), at: Date.now(), del: true }] });
}
