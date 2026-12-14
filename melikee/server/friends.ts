/**
 * Friends, server side.
 *
 *   acct:<phoneKey>        the account (server/auth.ts), now with uid, handle, name, findByPhone
 *   uid:<uid>              phoneKey — from a stable id back to the account
 *   handles                sorted set of handles, for starts-with search
 *   names                  sorted set of "<word>|<uid>", every word of every searchable name
 *   sughide:<uid>          hash: uids this account doesn't want suggested again
 *   huid:<handle>          uid — which account a handle belongs to
 *   fr:<uid>               hash: otherUid → Rel, this account's side of each relationship
 *
 * A relationship is written on both sides (mine says "out", theirs says
 * "in"; both say "friends" once accepted). Blocking writes only my side and
 * removes theirs, so they can't see or reach me again.
 *
 * What a friend sees of me: my Friends and Friends + link lists, minus any
 * I switched off for them (Rel.access[listId] === false), read from my
 * published page. Dibs live in the same hash as gifters' dibs on links, so
 * a friend and a link gifter can't both claim one shiny.
 */
import { randomBytes } from 'node:crypto';

import type { FriendListView, FriendView, Pending, Person, Relation, SearchResult, SyncResponse } from '../src/lib/friendsContract';
import type { DibsView } from '../src/lib/pagesContract';
import { ageOn, allow, normalizePhone, phoneKey, sha, type Account } from './auth';
import { dibsKey, getStore, hash, pageKey, view, type DibsEntry, type PageDoc } from './pages';

type Rel = { s: 'friends' | 'out' | 'in' | 'blocked'; at: number; access?: Record<string, boolean> };
type Me = { key: string; acct: Account & { uid: string } };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HANDLES = 'handles';
const NAMES = 'names';
const relKey = (uid: string) => `fr:${uid}`;

export class FriendsError extends Error {
  constructor(
    readonly code: 'signed_out' | 'not_found' | 'not_friends' | 'blocked' | 'taken' | 'rate_limited' | 'bad_request',
    message: string,
  ) {
    super(message);
  }
}

// ── accounts ───────────────────────────────────────────────────────────────

async function saveAcct(key: string, acct: Account) {
  await getStore().set(`acct:${key}`, acct);
}

/** Accounts made before friends existed get a uid the first time they're seen. */
async function withUid(key: string, acct: Account): Promise<Account & { uid: string }> {
  if (acct.uid) return acct as Account & { uid: string };
  const uid = randomBytes(9).toString('base64url');
  const next = { ...acct, uid };
  await saveAcct(key, next);
  await getStore().set(`uid:${uid}`, key);
  return next;
}

/** The signed-in account behind a device secret, or null. */
export async function accountForSecret(secret: unknown): Promise<Me | null> {
  if (typeof secret !== 'string' || secret.length < 16) return null;
  const s = getStore();
  const key = await s.get<string>(`owner:${sha(secret)}`);
  if (!key) return null;
  const acct = await s.get<Account>(`acct:${key}`);
  if (!acct) return null;
  return listed({ key, acct: await withUid(key, acct) });
}

/**
 * Make sure an account is findable: its handle on the account and in the
 * search index. Accounts made before friends existed only get one when their
 * phone next publishes; this fills it in from the page that account's device
 * already published (`owns:<secretHash>` → handle).
 */
async function listed(me: Me): Promise<Me> {
  if (me.acct.handle) return me;
  const s = getStore();
  const handle = await s.get<string>(`owns:${me.acct.secretHash}`);
  if (handle == null) return me;
  const h = String(handle);
  const doc = await s.get<PageDoc>(pageKey(h));
  if (!doc || doc.owner !== me.acct.secretHash) return me;
  const acct = { ...me.acct, handle: h, name: me.acct.name || doc.name };
  await saveAcct(me.key, acct);
  await s.zadd(HANDLES, h);
  await s.set(`huid:${h}`, acct.uid);
  if (acct.findByName !== false) await indexName(acct.uid, undefined, acct.name);
  return { key: me.key, acct };
}

/**
 * One pass over every published page, indexing the accounts behind them.
 * Runs once (flag in the database); afterwards publishing keeps it current.
 */
const BACKFILL = 'idx:handles:v1';
async function backfill() {
  const s = getStore();
  if (await s.get(BACKFILL)) return;
  let n = 0;
  for (const k of await s.scan('owns:*')) {
    const secretHash = k.slice('owns:'.length);
    const key = await s.get<string>(`owner:${secretHash}`);
    const acct = key ? await s.get<Account>(`acct:${key}`) : null;
    if (!key || !acct || acct.secretHash !== secretHash) continue;
    const me = await listed({ key, acct: await withUid(key, acct) });
    if (me.acct.handle) {
      await s.zadd(HANDLES, String(me.acct.handle));
      await s.set(`huid:${me.acct.handle}`, me.acct.uid);
      n++;
    }
  }
  await s.set(BACKFILL, { at: Date.now(), n });
  console.log(`[friends] indexed ${n} existing accounts`);
}

/** An account's friends (both sides agree), by uid and name. For the Chrome extension's "Who's it for?". */
export async function friendsOf(acctKey: string): Promise<{ uid: string; name: string }[]> {
  const s = getStore();
  const acct = await s.get<Account>(`acct:${acctKey}`);
  if (!acct?.uid) return [];
  const rels = await s.hgetall<Rel>(relKey(acct.uid));
  const out: { uid: string; name: string }[] = [];
  for (const [uid, mine] of Object.entries(rels)) {
    if (mine.s !== 'friends') continue;
    const them = await accountForUid(uid);
    if (them) out.push({ uid, name: person(them.acct).name });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function accountForUid(uid: string): Promise<Me | null> {
  if (typeof uid !== 'string' || uid.length > 40) return null;
  const s = getStore();
  const key = await s.get<string>(`uid:${uid}`);
  if (!key) return null;
  const acct = await s.get<Account>(`acct:${key}`);
  return acct?.uid === uid ? { key, acct: acct as Account & { uid: string } } : null;
}

function person(a: Account & { uid: string }): Person {
  const handle = String(a.handle ?? '');
  return {
    uid: a.uid,
    handle,
    name: a.name || handle,
    birthday: a.birth ? `${MONTHS[a.birth.month - 1]} ${a.birth.day}` : undefined,
  };
}

/**
 * Called after a device publishes its page: keeps the account's handle, name
 * and search index current. A handle change moves the index entry.
 */
export async function indexAccount(secret: string, handle: string, name: string) {
  const me = await accountForSecret(secret);
  if (!me) return;
  const s = getStore();
  const old = me.acct.handle ? String(me.acct.handle) : undefined;
  if (old && old !== handle && (await s.get<string>(`huid:${old}`)) === me.acct.uid) {
    await s.zrem(HANDLES, old);
    await s.del(`huid:${old}`);
  }
  await s.zadd(HANDLES, handle);
  await s.set(`huid:${handle}`, me.acct.uid);
  const next = name.slice(0, 60);
  if (me.acct.name !== next) await indexName(me.acct.uid, me.acct.name, me.acct.findByName === false ? undefined : next);
  if (old !== handle || me.acct.name !== name) await saveAcct(me.key, { ...me.acct, handle, name: next });
}

// ── the name index ─────────────────────────────────────────────────────────

/**
 * The words a name is found by: "Zoë O'Brien-Lee" → zoe, obrien, lee.
 * Letters and digits only (accents dropped), so a prefix range works.
 */
export function nameWords(name: string | undefined): string[] {
  if (!name) return [];
  const flat = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '');
  return [...new Set(flat.split(/[^a-z0-9]+/).filter(Boolean))].slice(0, 6);
}
const nameMember = (word: string, uid: string) => `${word}|${uid}`;

/** Moves an account's entries in the name index from `before` to `after` (undefined: not searchable). */
async function indexName(uid: string, before: string | undefined, after: string | undefined) {
  const s = getStore();
  const gone = nameWords(before);
  const keep = new Set(nameWords(after));
  for (const w of gone) if (!keep.has(w)) await s.zrem(NAMES, nameMember(w, uid));
  for (const w of keep) await s.zadd(NAMES, nameMember(w, uid));
}

export async function setFindByName(me: Me, on: boolean) {
  await saveAcct(me.key, { ...me.acct, findByName: on });
  await indexName(me.acct.uid, me.acct.name, on ? me.acct.name : undefined);
}

/** Names of accounts made before name search existed: indexed once. */
const NAMES_BACKFILL = 'idx:names:v1';
async function backfillNames() {
  const s = getStore();
  if (await s.get(NAMES_BACKFILL)) return;
  let n = 0;
  for (const k of await s.scan('acct:*')) {
    const acct = await s.get<Account>(k);
    if (!acct?.uid || !acct.handle || !acct.name || acct.findByName === false) continue;
    await indexName(acct.uid, undefined, acct.name);
    n++;
  }
  await s.set(NAMES_BACKFILL, { at: Date.now(), n });
  console.log(`[friends] name-indexed ${n} existing accounts`);
}

// ── relationships ──────────────────────────────────────────────────────────

const getRel = (from: string, to: string) => getStore().hget<Rel>(relKey(from), to);
const setRel = (from: string, to: string, rel: Rel) => getStore().hset(relKey(from), to, rel);
const delRel = (from: string, to: string) => getStore().hdel(relKey(from), to);

export function stateOf(mine: Rel | null): Relation {
  if (!mine) return 'none';
  return mine.s === 'friends' ? 'friends' : mine.s === 'out' ? 'outgoing' : mine.s === 'in' ? 'incoming' : 'none';
}

async function other(uid: string): Promise<Me> {
  const them = await accountForUid(uid);
  if (!them) throw new FriendsError('not_found', 'That account doesn’t exist anymore.');
  return them;
}

export async function request(me: Me, uid: string): Promise<Relation> {
  if (uid === me.acct.uid) throw new FriendsError('bad_request', 'That’s you.');
  await other(uid);
  const mine = await getRel(me.acct.uid, uid);
  const theirs = await getRel(uid, me.acct.uid);
  if (mine?.s === 'blocked') throw new FriendsError('blocked', 'You blocked them. Unblock first.');
  if (mine?.s === 'friends') return 'friends';
  if (mine?.s === 'out') return 'outgoing';
  // They asked first: asking back accepts.
  if (mine?.s === 'in') return accept(me, uid);
  if (!(await allow('friendreq', me.acct.uid, 40, 86400))) throw new FriendsError('rate_limited', 'That’s a lot of requests for one day. Try again tomorrow.');
  const at = Date.now();
  await setRel(me.acct.uid, uid, { s: 'out', at });
  // Someone who blocked me never hears about it; my side just waits.
  if (theirs?.s !== 'blocked') await setRel(uid, me.acct.uid, { s: 'in', at });
  return 'outgoing';
}

export async function accept(me: Me, uid: string): Promise<Relation> {
  const mine = await getRel(me.acct.uid, uid);
  if (mine?.s === 'friends') return 'friends';
  if (mine?.s !== 'in') throw new FriendsError('not_found', 'That request isn’t there anymore.');
  await other(uid);
  const at = Date.now();
  await setRel(me.acct.uid, uid, { s: 'friends', at });
  await setRel(uid, me.acct.uid, { s: 'friends', at });
  return 'friends';
}

/** Decline, cancel and remove all end the relationship on both sides. */
export async function end(me: Me, uid: string, from: Rel['s']): Promise<Relation> {
  const mine = await getRel(me.acct.uid, uid);
  if (mine?.s !== from) return stateOf(mine);
  await delRel(me.acct.uid, uid);
  const theirs = await getRel(uid, me.acct.uid);
  if (theirs && theirs.s !== 'blocked') await delRel(uid, me.acct.uid);
  return 'none';
}

export async function block(me: Me, uid: string): Promise<Relation> {
  if (uid === me.acct.uid) throw new FriendsError('bad_request', 'That’s you.');
  await setRel(me.acct.uid, uid, { s: 'blocked', at: Date.now() });
  const theirs = await getRel(uid, me.acct.uid);
  if (theirs && theirs.s !== 'blocked') await delRel(uid, me.acct.uid);
  return 'none';
}

/** Which of my lists a friend sees. Missing means on. */
export async function setAccess(me: Me, uid: string, list: string, on: boolean) {
  const mine = await getRel(me.acct.uid, uid);
  if (mine?.s !== 'friends') throw new FriendsError('not_friends', 'You’re not friends anymore.');
  await setRel(me.acct.uid, uid, { ...mine, access: { ...(mine.access ?? {}), [list.slice(0, 40)]: on } });
}

/** My friends (both sides agree on my side's record), by uid. */
async function friendUids(uid: string): Promise<Set<string>> {
  const rels = await getStore().hgetall<Rel>(relKey(uid));
  return new Set(Object.entries(rels).filter(([, r]) => r.s === 'friends').map(([u]) => u));
}

/** Friends `me` and `them` have in common. */
async function mutualWith(mine: Set<string>, them: string, names: Map<string, string>): Promise<SearchResult['mutual']> {
  if (!mine.size) return undefined;
  const theirs = await friendUids(them);
  const both = [...theirs].filter((u) => mine.has(u));
  if (!both.length) return undefined;
  return { count: both.length, names: (await Promise.all(both.slice(0, 2).map((u) => nameOf(u, names)))).filter(Boolean) };
}

async function nameOf(uid: string, cache: Map<string, string>) {
  if (!cache.has(uid)) {
    const a = await accountForUid(uid);
    cache.set(uid, a ? person(a.acct).name : '');
  }
  return cache.get(uid)!;
}

/** People as I see them: never blocked (either way), with our relation and friends in common. */
async function asResults(me: Me, people: Me[], extra?: Map<string, Partial<SearchResult>>): Promise<SearchResult[]> {
  const mine = await friendUids(me.acct.uid);
  const names = new Map<string, string>();
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  for (const them of people) {
    const uid = them.acct.uid;
    if (uid === me.acct.uid || !them.acct.handle || seen.has(uid)) continue;
    seen.add(uid);
    const rel = await getRel(me.acct.uid, uid);
    const theirs = await getRel(uid, me.acct.uid);
    // Blocked either way: they don't exist to each other.
    if (rel?.s === 'blocked' || theirs?.s === 'blocked') continue;
    const mutual = await mutualWith(mine, uid, names);
    out.push({ ...person(them.acct), state: stateOf(rel), ...(mutual ? { mutual } : {}), ...extra?.get(uid) });
  }
  return out;
}

export async function setFindByPhone(me: Me, on: boolean) {
  await saveAcct(me.key, { ...me.acct, findByPhone: on });
}

/**
 * The account's birthday. Month and day are what friends see. A year is taken
 * only if it keeps the account 13+ (otherwise the signed-up year stays).
 */
export async function setBirthday(me: Me, month: number, day: number, year?: number) {
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(day) || day < 1 || day > 31) throw new FriendsError('bad_request', 'That’s not a date.');
  const keepYear = me.acct.birth?.year ?? new Date().getFullYear() - 13;
  const candidate = Number.isInteger(year) && year! > 1900 ? year! : keepYear;
  const y = ageOn({ year: candidate, month, day }) >= 13 ? candidate : keepYear;
  await saveAcct(me.key, { ...me.acct, birth: { year: y, month, day } });
}

// ── search ─────────────────────────────────────────────────────────────────

/**
 * Search as you type. A whole US/Canadian phone number finds one account (if
 * it allows it). Otherwise: @handles that start with it, and names where every
 * word typed starts a word of the name ("sar tal" finds Sarah Talach). People
 * with friends in common come first.
 */
export async function search(me: Me, q: string): Promise<SearchResult[]> {
  if (!(await allow('search', me.acct.uid, 600, 3600))) throw new FriendsError('rate_limited', 'Too many searches. Try again in a bit.');
  const s = getStore();
  await backfill().catch((e) => console.error('[friends] backfill', e));
  await backfillNames().catch((e) => console.error('[friends] name backfill', e));
  const text = q.trim().slice(0, 40);
  const digits = text.replace(/\D/g, '');
  const byPhone = !/[a-z_]/i.test(text) && digits.length >= 10;
  // uid → how well it matched (higher first).
  const score = new Map<string, number>();
  const found = new Map<string, Me>();
  const hit = (them: Me, n: number) => {
    found.set(them.acct.uid, them);
    score.set(them.acct.uid, Math.max(score.get(them.acct.uid) ?? 0, n));
  };
  if (byPhone) {
    const e164 = normalizePhone(digits);
    if (e164) {
      const key = phoneKey(e164);
      const acct = await s.get<Account>(`acct:${key}`);
      if (acct && acct.findByPhone !== false) hit(await listed({ key, acct: await withUid(key, acct) }), 100);
    }
  } else {
    const bare = text.toLowerCase().replace(/^@/, '');
    // @handles: one word, handle characters.
    const prefix = bare.replace(/[^a-z0-9_.]/g, '');
    if (prefix.length >= 1 && !/\s/.test(bare)) {
      for (const h of await s.zprefix(HANDLES, prefix, 15)) {
        const uid = await s.get<string>(`huid:${h}`);
        const them = uid ? await accountForUid(String(uid)) : null;
        // The index can lag a handle change by one publish; trust the account.
        if (them && String(them.acct.handle) === h) hit(them, h === prefix ? 90 : 50);
      }
    }
    // Names: every word typed must start a different word of the name.
    const words = text.startsWith('@') ? [] : nameWords(text);
    if (words.length) {
      const first = [...words].sort((x, y) => y.length - x.length)[0];
      const uids = new Set((await s.zprefix(NAMES, first, 80)).map((m) => m.slice(m.indexOf('|') + 1)));
      for (const uid of uids) {
        const them = await accountForUid(uid);
        if (!them || them.acct.findByName === false) continue;
        const have = nameWords(them.acct.name);
        const used = new Set<number>();
        const all = words.every((w) => {
          const i = have.findIndex((h, n) => !used.has(n) && h.startsWith(w));
          if (i < 0) return false;
          used.add(i);
          return true;
        });
        if (!all) continue;
        // A full word, or the start of the first name, counts for more.
        const exact = words.filter((w) => have.includes(w)).length;
        hit(them, 40 + exact * 5 + (have[0]?.startsWith(words[0]) ? 3 : 0));
      }
    }
  }
  const out = await asResults(me, [...found.values()]);
  const rank = (r: SearchResult) => (score.get(r.uid) ?? 0) + Math.min(r.mutual?.count ?? 0, 10) * 4 + (r.state === 'friends' ? 2 : 0);
  out.sort((x, y) => rank(y) - rank(x) || x.name.localeCompare(y.name));
  // Counts only: what people search for stays private.
  console.log(`[friends] search ${byPhone ? 'phone' : 'text'} found=${found.size} shown=${Math.min(out.length, 10)}`);
  return out.slice(0, 10);
}

/**
 * People you may know: friends of my friends I'm not connected to, most
 * friends in common first. Never someone blocked (either way), someone I've
 * already asked or been asked by, or someone I hid.
 */
export async function suggest(me: Me): Promise<SearchResult[]> {
  if (!(await allow('suggest', me.acct.uid, 120, 3600))) throw new FriendsError('rate_limited', 'Too many refreshes. Try again in a bit.');
  const s = getStore();
  const mineRels = await s.hgetall<Rel>(relKey(me.acct.uid));
  const hidden = await s.hgetall<number>(`sughide:${me.acct.uid}`);
  const friends = Object.entries(mineRels).filter(([, r]) => r.s === 'friends').map(([u]) => u).slice(0, 300);
  const counts = new Map<string, number>();
  for (const f of friends) {
    for (const [c, r] of Object.entries(await s.hgetall<Rel>(relKey(f)))) {
      if (r.s !== 'friends' || c === me.acct.uid || mineRels[c] || hidden[c]) continue;
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
  const people: Me[] = [];
  for (const [uid] of top) {
    const them = await accountForUid(uid);
    if (them) people.push(them);
  }
  const out = (await asResults(me, people)).filter((r) => r.state === 'none' && r.mutual);
  out.sort((x, y) => (y.mutual?.count ?? 0) - (x.mutual?.count ?? 0) || x.name.localeCompare(y.name));
  return out.slice(0, 12);
}

/** Don't suggest this person again. */
export async function hideSuggestion(me: Me, uid: string) {
  if (typeof uid !== 'string' || uid.length > 40) throw new FriendsError('bad_request', 'Who?');
  await getStore().hset(`sughide:${me.acct.uid}`, uid, Date.now());
}

/**
 * Which of these numbers (picked from the person's contacts) belong to
 * people on MeLikee who let themselves be found by phone. The numbers are
 * only fingerprinted to look them up; nothing is stored or logged.
 */
export async function matchContacts(me: Me, phones: unknown): Promise<SearchResult[]> {
  if (!Array.isArray(phones)) throw new FriendsError('bad_request', 'contacts needs phones.');
  if (!(await allow('contacts', me.acct.uid, 20, 86400))) throw new FriendsError('rate_limited', 'That’s a lot of contact checks today. Try again tomorrow.');
  const s = getStore();
  const keys = new Map<string, number>();
  phones.slice(0, 1000).forEach((p, i) => {
    const e164 = typeof p === 'string' && p.length <= 40 ? normalizePhone(p) : null;
    if (e164) {
      const k = phoneKey(e164);
      if (!keys.has(k)) keys.set(k, i);
    }
  });
  const found: Me[] = [];
  const extra = new Map<string, Partial<SearchResult>>();
  const entries = [...keys.entries()];
  for (let n = 0; n < entries.length; n += 50) {
    const part = entries.slice(n, n + 50);
    const accts = await Promise.all(part.map(([k]) => s.get<Account>(`acct:${k}`)));
    for (let j = 0; j < part.length; j++) {
      const acct = accts[j];
      if (!acct || acct.findByPhone === false) continue;
      const them = await listed({ key: part[j][0], acct: await withUid(part[j][0], acct) });
      found.push(them);
      extra.set(them.acct.uid, { contact: part[j][1] });
    }
  }
  const out = await asResults(me, found, extra);
  out.sort((x, y) => Number(x.state === 'friends') - Number(y.state === 'friends') || x.name.localeCompare(y.name));
  console.log(`[friends] contacts checked=${keys.size} found=${out.length}`);
  return out;
}

// ── what friends share ─────────────────────────────────────────────────────

/** The lists `owner` shares with `viewer`, with dibs as the viewer sees them. */
async function sharedWith(owner: Account & { uid: string }, viewerUid: string, access: Record<string, boolean>): Promise<FriendListView[]> {
  if (!owner.handle) return [];
  const s = getStore();
  const doc = await s.get<PageDoc>(pageKey(String(owner.handle)));
  if (!doc) return [];
  const lists: FriendListView[] = [];
  for (const l of doc.lists) {
    if (access[l.id] === false) continue;
    const entries = await s.hgetall<DibsEntry>(dibsKey(String(owner.handle), l.id));
    lists.push({ id: l.id, name: l.name, isBirthday: l.isBirthday, date: l.date, items: l.items, dibs: view(entries, friendGifter(viewerUid)) });
  }
  return lists;
}

/** Friends call dibs under a gifter id derived from their account. */
const friendGifter = (uid: string) => `friend:${uid}`;

export async function sync(me: Me): Promise<SyncResponse> {
  const s = getStore();
  const rels = await s.hgetall<Rel>(relKey(me.acct.uid));
  const friends: FriendView[] = [];
  const incoming: Pending[] = [];
  const outgoing: Pending[] = [];
  for (const [uid, mine] of Object.entries(rels)) {
    if (mine.s === 'blocked') continue;
    const them = await accountForUid(uid);
    if (!them) {
      await delRel(me.acct.uid, uid);
      continue;
    }
    if (mine.s === 'in') incoming.push({ ...person(them.acct), at: mine.at });
    else if (mine.s === 'out') outgoing.push({ ...person(them.acct), at: mine.at });
    else {
      const theirs = await getRel(uid, me.acct.uid);
      // They removed or blocked me: the friendship is over on my side too.
      if (theirs?.s !== 'friends') {
        await delRel(me.acct.uid, uid);
        continue;
      }
      friends.push({ ...person(them.acct), since: mine.at, access: mine.access ?? {}, lists: await sharedWith(them.acct, me.acct.uid, theirs.access ?? {}) });
    }
  }
  return {
    ok: true,
    me: { uid: me.acct.uid, handle: String(me.acct.handle ?? ''), findByPhone: me.acct.findByPhone !== false, findByName: me.acct.findByName !== false, birth: me.acct.birth },
    friends,
    incoming: incoming.sort((a, b) => b.at - a.at),
    outgoing: outgoing.sort((a, b) => b.at - a.at),
  };
}

/** A friend calls (or drops) dibs on one of my shinies — or rather, I do on theirs. */
export async function friendDibs(me: Me, uid: string, listId: string, itemId: number, claim: boolean): Promise<DibsView> {
  const mine = await getRel(me.acct.uid, uid);
  const theirs = await getRel(uid, me.acct.uid);
  if (mine?.s !== 'friends' || theirs?.s !== 'friends') throw new FriendsError('not_friends', 'You’re not friends anymore.');
  if (theirs.access?.[listId] === false) throw new FriendsError('not_found', 'That list isn’t shared with you anymore.');
  const owner = await other(uid);
  const handle = String(owner.acct.handle ?? '');
  const s = getStore();
  const doc = handle ? await s.get<PageDoc>(pageKey(handle)) : null;
  const list = doc?.lists.find((l) => l.id === listId);
  const item = list?.items.find((i) => i.id === itemId);
  if (!list || !item) throw new FriendsError('not_found', 'That shiny isn’t on the list anymore.');
  if (item.pending) throw new FriendsError('bad_request', 'They’re still choosing that one.');
  const key = dibsKey(handle, listId);
  const field = String(itemId);
  const gifter = hash(friendGifter(me.acct.uid));
  if (claim) {
    const won = await s.hsetnx(key, field, { name: (me.acct.name || String(me.acct.handle ?? 'A friend')).slice(0, 40), gifter, at: Date.now() } satisfies DibsEntry);
    if (!won) {
      const cur = await s.hget<DibsEntry>(key, field);
      if (cur?.gifter !== gifter) throw new FriendsError('taken', `${cur?.name ?? 'Someone'} already has it.`);
    }
  } else {
    const cur = await s.hget<DibsEntry>(key, field);
    if (cur && cur.gifter === gifter) await s.hdel(key, field);
  }
  return view(await s.hgetall<DibsEntry>(key), friendGifter(me.acct.uid));
}
