/**
 * Email backups: each account can have a copy of all its lists emailed to
 * itself, weekly or monthly — readable in the email, plus an attached file
 * that Settings → Email backups → Restore brings back. If a lot is deleted at
 * once, an extra backup goes out straight away with what was there before.
 *
 *   backup:<phoneKey>    BackupCfg
 *   backups              hash: phoneKey → next due (epoch ms), the accounts with backups on
 *   bkconf:<token>       phoneKey, while a confirmation link is valid (24 h)
 *   bkstop:<token>       phoneKey, the "stop these emails" link in every backup
 *
 * Sends through Resend (RESEND_API_KEY). Without one, backups are "not set up
 * yet". MELIKEE_EMAIL=fake keeps sent mail in memory for tests.
 */
import { randomBytes } from 'node:crypto';

import type { Item } from '../src/store/types';
import type { VaultList } from '../src/lib/vaultContract';
import { getStore } from './pages';
import { accountKey, readVault, syncAccount } from './vault';

export type Freq = 'weekly' | 'monthly';
type BackupCfg = {
  email: string;
  freq: Freq;
  /** The address was confirmed from the email itself. */
  confirmed: boolean;
  on: boolean;
  stop: string;
  last?: number;
  next?: number;
  lastAlert?: number;
};
/** What Settings shows. */
export type BackupStatus = { ready: boolean; email?: string; freq?: Freq; confirmed?: boolean; on?: boolean; last?: number; next?: number };

/** The attached file. */
export type BackupFile = {
  kind: 'melikee-backup';
  version: 1;
  createdAt: number;
  name?: string;
  lists: VaultList[];
  items: Item[];
  /** In a mass-delete alert: what was deleted in the last day. */
  deleted?: { lists: VaultList[]; items: Item[] };
};

export class BackupError extends Error {
  constructor(
    readonly code: 'signed_out' | 'bad_request' | 'not_ready' | 'too_many' | 'not_found',
    message: string,
  ) {
    super(message);
  }
}

const DAY = 86_400_000;
const PERIOD: Record<Freq, number> = { weekly: 7 * DAY, monthly: 30 * DAY };
/** This many shinies deleted within a day sends an extra backup. */
export const ALERT_AT = 10;
const EMAIL = /^[^\s@<>"',;]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const base = () => process.env.MELIKEE_BASE_URL || 'https://melikee.app';
const cfgKey = (k: string) => `backup:${k}`;
const INDEX = 'backups';

// ── Sending ────────────────────────────────────────────────────────────────

type Mail = { to: string; subject: string; html: string; text: string; attachment?: { filename: string; content: string }; stop?: string };
/** MELIKEE_EMAIL=fake: what would have been sent (tests). */
export const outbox: Mail[] = [];

export const emailReady = () => process.env.MELIKEE_EMAIL === 'fake' || !!process.env.RESEND_API_KEY;

async function sendMail(m: Mail) {
  if (process.env.MELIKEE_EMAIL === 'fake') {
    outbox.push(m);
    return;
  }
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new BackupError('not_ready', 'Email backups aren’t set up on MeLikee yet.');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.BACKUP_FROM || 'MeLikee <backups@melikee.app>',
      to: [m.to],
      subject: m.subject,
      html: m.html,
      text: m.text,
      ...(m.attachment ? { attachments: [{ filename: m.attachment.filename, content: Buffer.from(m.attachment.content).toString('base64') }] } : {}),
      ...(m.stop ? { headers: { 'List-Unsubscribe': `<${m.stop}>` } } : {}),
    }),
  });
  if (!res.ok) {
    console.error(`[backup] resend ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
    throw new BackupError('not_ready', 'Couldn’t send the email just now. Try again later.');
  }
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const day = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' });
const httpsOnly = (u?: string) => (u && /^https:\/\//i.test(u) ? u : undefined);

/** The lists, written out: own lists first, then secret gift lists. */
function listsHtml(lists: VaultList[], items: Item[]) {
  const order = [...lists].sort((a, b) => Number(!!a.forPerson) - Number(!!b.forPerson) || Number(!!a.archived) - Number(!!b.archived) || a.pos - b.pos);
  const known = new Set(order.map((l) => l.id));
  const loose = items.filter((i) => !known.has(i.list));
  const block = (title: string, sub: string, its: Item[]) =>
    `<h3 style="margin:22px 0 2px;font:600 16px -apple-system,Segoe UI,sans-serif">${esc(title)}</h3>` +
    `<div style="color:#8a8a8a;font:12px -apple-system,Segoe UI,sans-serif;margin-bottom:6px">${esc(sub)}</div>` +
    (its.length
      ? `<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font:14px -apple-system,Segoe UI,sans-serif">${its
          .map((i) => {
            const link = httpsOnly(i.url);
            const name = link ? `<a href="${esc(link)}" style="color:#111">${esc(i.name)}</a>` : esc(i.name);
            const meta = [i.price !== '—' ? i.price : '', i.store, i.size, i.note].filter(Boolean).map(esc).join(' · ');
            return `<tr><td style="padding:6px 0;border-top:1px solid #eee">${name}${i.star ? ' ★' : ''}<div style="color:#8a8a8a;font-size:12px">${meta}</div></td></tr>`;
          })
          .join('')}</table>`
      : `<div style="color:#8a8a8a;font:13px -apple-system,Segoe UI,sans-serif">Nothing on it.</div>`);
  const count = (n: number) => `${n} ${n === 1 ? 'shiny' : 'shinies'}`;
  return (
    order
      .map((l) => {
        const its = items.filter((i) => i.list === l.id).sort((a, b) => b.createdAt - a.createdAt);
        const title = l.forPerson ? `For ${l.forPerson.name}` : l.name;
        const sub = [count(its.length), l.forPerson ? 'secret gift ideas' : '', l.archived ? 'archived' : ''].filter(Boolean).join(' · ');
        return block(title, sub, its);
      })
      .join('') + (loose.length ? block('Not on a list', count(loose.length), loose) : '')
  );
}

function listsText(lists: VaultList[], items: Item[]) {
  return [...lists]
    .sort((a, b) => a.pos - b.pos)
    .map((l) => `${l.forPerson ? `For ${l.forPerson.name} (secret)` : l.name}\n${items
      .filter((i) => i.list === l.id)
      .map((i) => `  - ${i.name}${i.price !== '—' ? ` · ${i.price}` : ''}${i.store ? ` · ${i.store}` : ''}${i.url ? `\n    ${i.url}` : ''}`)
      .join('\n') || '  (empty)'}`)
    .join('\n\n');
}

/** Photos you took stay out of the file (they're big); store photos are links. */
const strip = (i: Item): Item => {
  const { photo: _p, ...rest } = i;
  void _p;
  return rest as Item;
};

function shell(inner: string, stop: string) {
  return `<!doctype html><html><body style="margin:0;padding:24px 16px;background:#fff;color:#111"><div style="max-width:560px;margin:0 auto">
<div style="font:300 20px -apple-system,Segoe UI,sans-serif;letter-spacing:-0.4px">MeLikee</div>${inner}
<p style="margin-top:28px;color:#8a8a8a;font:12px/1.5 -apple-system,Segoe UI,sans-serif">The attached file is your backup. To bring it back: MeLikee → Settings → Email backups → Restore from a backup file. Anything missing comes back; nothing you have is touched.<br><br>
You get these because you turned on email backups in MeLikee. <a href="${esc(stop)}" style="color:#8a8a8a">Stop these emails</a>.</p></div></body></html>`;
}

/** Email one backup. `alert`: the deleted-in-bulk extra one. */
async function sendBackup(key: string, cfg: BackupCfg, alert?: { lists: VaultList[]; items: Item[] }) {
  const v = await readVault(key);
  const items = v.items.map(strip);
  const now = Date.now();
  const name = v.settings?.profile?.name;
  const file: BackupFile = { kind: 'melikee-backup', version: 1, createdAt: now, name, lists: v.lists, items, ...(alert ? { deleted: { lists: alert.lists, items: alert.items.map(strip) } } : {}) };
  const stop = `${base()}/api/backup?stop=${cfg.stop}`;
  const stamp = new Date(now).toISOString().slice(0, 10);
  const total = `${items.length} ${items.length === 1 ? 'shiny' : 'shinies'} on ${v.lists.length} ${v.lists.length === 1 ? 'list' : 'lists'}`;
  const intro = alert
    ? `<h2 style="font:500 22px -apple-system,Segoe UI,sans-serif;margin:18px 0 6px">${alert.items.length} shinies were just deleted</h2>
<p style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;color:#555;margin:0">If that wasn’t you (or was a mistake), they’re in MeLikee → Settings → Recently deleted, and also in the attached file. Here’s what was deleted:</p>${listsHtml(
        [...v.lists, ...alert.lists.filter((l) => !v.lists.some((x) => x.id === l.id))],
        alert.items,
      )}<h2 style="font:500 18px -apple-system,Segoe UI,sans-serif;margin:30px 0 0">What you have now</h2>`
    : `<h2 style="font:500 22px -apple-system,Segoe UI,sans-serif;margin:18px 0 6px">Your backup · ${esc(day(now))}</h2>
<p style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;color:#555;margin:0">${esc(total)}.</p>`;
  await sendMail({
    to: cfg.email,
    subject: alert ? `MeLikee: ${alert.items.length} shinies deleted — backup attached` : `Your MeLikee backup · ${day(now)}`,
    html: shell(intro + listsHtml(v.lists, items), stop),
    text: `${alert ? `${alert.items.length} shinies were just deleted. They're in Settings → Recently deleted and in the attached file.\n\n` : `Your MeLikee backup, ${day(now)}: ${total}.\n\n`}${listsText(v.lists, items)}\n\nRestore: MeLikee → Settings → Email backups → Restore from a backup file.\nStop these emails: ${stop}`,
    attachment: { filename: `melikee-backup-${stamp}.json`, content: JSON.stringify(file) },
    stop,
  });
}

// ── Settings ───────────────────────────────────────────────────────────────

async function acct(secret: unknown) {
  const key = await accountKey(secret);
  if (!key) throw new BackupError('signed_out', 'Sign in to set up backups.');
  return key;
}

const view = (c: BackupCfg | null): BackupStatus => ({ ready: emailReady(), ...(c ? { email: c.email, freq: c.freq, confirmed: c.confirmed, on: c.on, last: c.last, next: c.on && c.confirmed ? c.next : undefined } : {}) });

export async function status(secret: unknown): Promise<BackupStatus> {
  return view(await getStore().get<BackupCfg>(cfgKey(await acct(secret))));
}

/** Turn on, change the address, or change how often. A new address gets a confirmation link first. */
export async function setup(secret: unknown, rawEmail: unknown, rawFreq: unknown): Promise<BackupStatus> {
  const key = await acct(secret);
  if (!emailReady()) throw new BackupError('not_ready', 'Email backups aren’t set up on MeLikee yet.');
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (!EMAIL.test(email)) throw new BackupError('bad_request', 'That doesn’t look like an email address.');
  const freq: Freq = rawFreq === 'monthly' ? 'monthly' : 'weekly';
  const s = getStore();
  const cur = await s.get<BackupCfg>(cfgKey(key));
  const now = Date.now();
  if (cur?.confirmed && cur.email === email) {
    // Same address: just how often (and back on).
    const next = cur.on && cur.freq === freq && cur.next ? cur.next : (cur.last ?? now) + PERIOD[freq];
    const cfg = { ...cur, freq, on: true, next: Math.max(next, now + 3_600_000) };
    await s.set(cfgKey(key), cfg);
    await s.hset(INDEX, key, cfg.next);
    return view(cfg);
  }
  if ((await s.incr(`bkmail:${key}`, 86400)) > 5) throw new BackupError('too_many', 'That’s a lot of confirmation emails today. Try again tomorrow.');
  const token = randomBytes(18).toString('base64url');
  const cfg: BackupCfg = { email, freq, confirmed: false, on: false, stop: cur?.stop ?? randomBytes(18).toString('base64url') };
  await s.set(cfgKey(key), cfg);
  await s.hdel(INDEX, key);
  await s.set(`bkconf:${token}`, key, 86400);
  await s.set(`bkstop:${cfg.stop}`, key);
  const link = `${base()}/api/backup?confirm=${token}`;
  await sendMail({
    to: email,
    subject: 'Confirm your MeLikee backups',
    html: `<!doctype html><html><body style="padding:24px 16px;color:#111;font:15px/1.5 -apple-system,Segoe UI,sans-serif"><div style="max-width:520px;margin:0 auto">
<div style="font:300 20px -apple-system,Segoe UI,sans-serif">MeLikee</div>
<p>Tap to start getting a ${freq} backup of your MeLikee lists at this address. The first one comes right away.</p>
<p><a href="${esc(link)}" style="display:inline-block;background:#d4ff2e;color:#111;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:600">Yes, send my backups here</a></p>
<p style="color:#8a8a8a;font-size:12px">If you didn’t ask for this, ignore this email; nothing will be sent. The link works for 24 hours.</p></div></body></html>`,
    text: `Confirm your MeLikee backups (${freq}) at this address:\n${link}\n\nIf you didn't ask for this, ignore this email. The link works for 24 hours.`,
  });
  return view(cfg);
}

/** The link in the confirmation email: on, and the first backup now. */
export async function confirm(token: unknown): Promise<string> {
  if (typeof token !== 'string' || token.length > 64) throw new BackupError('not_found', 'That link isn’t valid.');
  const s = getStore();
  const key = await s.get<string>(`bkconf:${token}`);
  const cfg = key ? await s.get<BackupCfg>(cfgKey(key)) : null;
  if (!key || !cfg) throw new BackupError('not_found', 'That link has expired. Set up backups again in MeLikee → Settings.');
  await s.del(`bkconf:${token}`);
  const now = Date.now();
  const on: BackupCfg = { ...cfg, confirmed: true, on: true, last: now, next: now + PERIOD[cfg.freq] };
  await s.set(cfgKey(key), on);
  await s.hset(INDEX, key, on.next);
  await sendBackup(key, on);
  return on.email;
}

export async function off(secret: unknown): Promise<BackupStatus> {
  const key = await acct(secret);
  return view(await stopFor(key));
}

async function stopFor(key: string) {
  const s = getStore();
  const cur = await s.get<BackupCfg>(cfgKey(key));
  await s.hdel(INDEX, key);
  if (!cur) return null;
  const cfg = { ...cur, on: false };
  await s.set(cfgKey(key), cfg);
  return cfg;
}

/** "Stop these emails" in a backup. */
export async function stopLink(token: unknown) {
  if (typeof token !== 'string' || token.length > 64) throw new BackupError('not_found', 'That link isn’t valid.');
  const key = await getStore().get<string>(`bkstop:${token}`);
  if (!key) throw new BackupError('not_found', 'That link isn’t valid.');
  await stopFor(key);
}

/** "Send one now". */
export async function sendNow(secret: unknown): Promise<BackupStatus> {
  const key = await acct(secret);
  const s = getStore();
  const cfg = await s.get<BackupCfg>(cfgKey(key));
  if (!cfg?.confirmed) throw new BackupError('bad_request', 'Confirm your email first (check your inbox).');
  if ((await s.incr(`bknow:${key}`, 86400)) > 3) throw new BackupError('too_many', 'That’s three today. The next one comes on schedule.');
  const now = Date.now();
  await sendBackup(key, cfg);
  const next = { ...cfg, last: now };
  await s.set(cfgKey(key), next);
  return view(next);
}

// ── On schedule ────────────────────────────────────────────────────────────

/** Send every backup that's due. Safe to run more than once: each is moved to its next date first. */
export async function runDue(limit = 300): Promise<{ sent: number; failed: number }> {
  if (!emailReady()) return { sent: 0, failed: 0 };
  const s = getStore();
  const now = Date.now();
  const due = Object.entries(await s.hgetall<number>(INDEX))
    .filter(([, t]) => Number(t) <= now)
    .slice(0, limit);
  let sent = 0;
  let failed = 0;
  for (const [key] of due) {
    const cfg = await s.get<BackupCfg>(cfgKey(key));
    if (!cfg?.on || !cfg.confirmed) {
      await s.hdel(INDEX, key);
      continue;
    }
    const next = { ...cfg, next: now + PERIOD[cfg.freq] };
    await s.hset(INDEX, key, next.next);
    try {
      await sendBackup(key, next);
      next.last = now;
      sent++;
    } catch (e) {
      // Try again tomorrow rather than in a week.
      next.next = now + DAY;
      await s.hset(INDEX, key, next.next);
      failed++;
      console.error(`[backup] send failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    await s.set(cfgKey(key), next);
  }
  return { sent, failed };
}

/**
 * After a sync that deleted shinies: if ALERT_AT or more went in the last day
 * and backups are on, send the extra backup (once a day at most).
 */
export async function deletionAlert(key: string, recent: { lists: VaultList[]; items: Item[] }) {
  if (recent.items.length < ALERT_AT || !emailReady()) return;
  const s = getStore();
  const cfg = await s.get<BackupCfg>(cfgKey(key));
  if (!cfg?.on || !cfg.confirmed) return;
  const now = Date.now();
  if (cfg.lastAlert && now - cfg.lastAlert < DAY) return;
  await s.set(cfgKey(key), { ...cfg, lastAlert: now });
  try {
    await sendBackup(key, cfg, recent);
  } catch (e) {
    console.error(`[backup] alert failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// ── Restore ────────────────────────────────────────────────────────────────

/** Bring back from a backup file whatever isn't there now (deleted or never synced). Nothing there is changed. */
export async function restore(secret: unknown, raw: unknown): Promise<{ lists: number; items: number }> {
  const key = await acct(secret);
  const f = raw as Partial<BackupFile> | null;
  if (!f || f.kind !== 'melikee-backup' || !Array.isArray(f.lists) || !Array.isArray(f.items)) throw new BackupError('bad_request', 'That isn’t a MeLikee backup file.');
  if ((await getStore().incr(`bkrest:${key}`, 3600)) > 10) throw new BackupError('too_many', 'That’s a lot of restores. Try again in a bit.');
  const fromFile = {
    lists: [...f.lists, ...(f.deleted?.lists ?? [])].filter((l): l is VaultList => !!l && typeof l === 'object' && typeof l.id === 'string' && typeof l.name === 'string'),
    items: [...f.items, ...(f.deleted?.items ?? [])].filter((i): i is Item => !!i && typeof i === 'object' && typeof i.id === 'number' && typeof i.name === 'string' && typeof i.list === 'string'),
  };
  const v = await readVault(key);
  const haveL = new Set(v.lists.map((l) => l.id));
  const haveI = new Set(v.items.map((i) => i.id));
  const lists = new Map<string, VaultList>();
  for (const l of fromFile.lists) if (!haveL.has(l.id) && !lists.has(l.id)) lists.set(l.id, l);
  const items = new Map<number, Item>();
  for (const i of fromFile.items) if (!haveI.has(i.id) && !items.has(i.id)) items.set(i.id, i);
  // A shiny whose list is nowhere goes to My wants.
  const onList = (i: Item): Item => (haveL.has(i.list) || lists.has(i.list) ? i : { ...i, list: 'w' });
  const now = Date.now();
  const recs = [
    ...[...lists.values()].map((l) => ({ kind: 'l' as const, rec: { id: l.id, at: now, data: l } })),
    ...[...items.values()].map((i) => ({ kind: 'i' as const, rec: { id: String(i.id), at: now, data: onList(i) } })),
  ];
  for (let n = 0; n < recs.length; n += 200) {
    const part = recs.slice(n, n + 200);
    await syncAccount(key, { cursor: Number.MAX_SAFE_INTEGER, lists: part.filter((r) => r.kind === 'l').map((r) => r.rec), items: part.filter((r) => r.kind === 'i').map((r) => r.rec) });
  }
  return { lists: lists.size, items: items.size };
}
