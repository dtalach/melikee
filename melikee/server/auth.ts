/**
 * Phone sign-in, server side. A texted code via Twilio Verify (4–10 digits:
 * the length is a setting on the Verify service, read with `codeLength`).
 *
 *   acct:<phoneKey>      { phoneLast2, birth, secretHash (its first device: owns the page), createdAt }
 *   owner:<secretHash>   phoneKey — which verified account a device secret belongs to (one per device)
 *   owns:<secretHash>    handle — the page that device secret publishes
 *   gid:<googleKey>      account key — the account a Google login opens (see Google below)
 *   rl:<scope>:<id>      rate-limit counters
 *
 * Numbers are never stored: `phoneKey` is an HMAC of the E.164 number with a
 * server-only pepper (MELIKEE_PHONE_PEPPER), so the database alone can't be
 * turned back into phone numbers.
 *
 * MeLikee is 13+ only: a new account needs a birthday at least 13 years ago.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';

import { getStore } from './pages';

export type Birth = { year: number; month: number; day: number };
export type Account = {
  phoneLast2: string;
  birth: Birth;
  secretHash: string;
  createdAt: number;
  /** A Google login opens this account (gid:<googleKey> points here). */
  google?: boolean;
  /** Stable id other people's friend records point at (handles can change). */
  uid?: string;
  handle?: string;
  name?: string;
  /** Others can find this account by its full phone number. Missing = on. */
  findByPhone?: boolean;
  /** Others can find this account by its name (search, autocomplete). Missing = on. */
  findByName?: boolean;
};

export const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Twilio credentials: an API key (TWILIO_API_KEY_SID + TWILIO_API_KEY_SECRET,
 * preferred: revocable on its own) or the account's Auth Token
 * (TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN).
 */
function twilioAuth(): string | null {
  const e = process.env;
  if (e.TWILIO_API_KEY_SID && e.TWILIO_API_KEY_SECRET) return `${e.TWILIO_API_KEY_SID}:${e.TWILIO_API_KEY_SECRET}`;
  if (e.TWILIO_ACCOUNT_SID && e.TWILIO_AUTH_TOKEN) return `${e.TWILIO_ACCOUNT_SID}:${e.TWILIO_AUTH_TOKEN}`;
  return null;
}

export function smsConfigured() {
  return process.env.MELIKEE_SMS === 'fake' || Boolean(twilioAuth() && process.env.TWILIO_VERIFY_SERVICE_SID);
}

export function phoneKey(e164: string) {
  const pepper = process.env.MELIKEE_PHONE_PEPPER;
  if (!pepper) throw new Error('MELIKEE_PHONE_PEPPER is not set');
  return createHmac('sha256', pepper).update(e164).digest('hex');
}

/** US/Canada only for now: a smaller target for SMS-pumping fraud. Returns +1XXXXXXXXXX or null. */
export function normalizePhone(raw: string): string | null {
  const d = raw.replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  // NANP: area code and exchange can't start with 0 or 1.
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return null;
  return `+1${ten}`;
}

export function ageOn(b: Birth, now = new Date()) {
  const had = now.getMonth() + 1 > b.month || (now.getMonth() + 1 === b.month && now.getDate() >= b.day);
  return now.getFullYear() - b.year - (had ? 0 : 1);
}

// ── rate limits ────────────────────────────────────────────────────────────

/** Fixed-window counter. True while under `max` per `windowSec`. */
export async function allow(scope: string, id: string, max: number, windowSec: number) {
  const s = getStore();
  const key = `rl:${scope}:${sha(id).slice(0, 32)}`;
  const n = await s.incr(key, windowSec);
  return n <= max;
}

// ── Twilio Verify ──────────────────────────────────────────────────────────

async function twilio(path: string, form: Record<string, string>) {
  const auth = Buffer.from(twilioAuth()!).toString('base64');
  const res = await fetch(`https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SERVICE_SID}/${path}`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form),
  });
  const json = (await res.json().catch(() => ({}))) as { status?: string; code?: number; message?: string };
  return { http: res.status, ...json };
}

/**
 * How many digits the Verify service's codes have (its Code Length setting,
 * 4–10), so the app knows when a code is complete. Remembered for the life of
 * the function instance; null if Twilio doesn't say.
 */
let knownLength: number | null = null;
/** Fake mode's code is all zeros, 6 long unless MELIKEE_FAKE_CODE_LENGTH says otherwise. */
const fakeLength = () => Number(process.env.MELIKEE_FAKE_CODE_LENGTH) || 6;
export async function codeLength(): Promise<number | null> {
  if (process.env.MELIKEE_SMS === 'fake') return fakeLength();
  if (knownLength) return knownLength;
  try {
    const res = await fetch(`https://verify.twilio.com/v2/Services/${process.env.TWILIO_VERIFY_SERVICE_SID}`, {
      headers: { Authorization: `Basic ${Buffer.from(twilioAuth()!).toString('base64')}` },
    });
    const json = (await res.json().catch(() => ({}))) as { code_length?: number };
    const n = Number(json.code_length);
    if (n >= 4 && n <= 10) knownLength = n;
  } catch {
    // The app copes without it: it waits for Continue.
  }
  return knownLength;
}

/** Text a code. Fake mode (local tests only) sends nothing; the code is 000000. */
export async function sendCode(e164: string): Promise<'sent' | 'invalid' | 'failed'> {
  if (process.env.MELIKEE_SMS === 'fake') return 'sent';
  const r = await twilio('Verifications', { To: e164, Channel: 'sms' });
  if (r.http === 201 || r.status === 'pending') return 'sent';
  console.error('[auth] send failed', r.http, r.code, r.message);
  // 60200: invalid parameter (bad number); 60205: SMS not supported (landline).
  return r.code === 60200 || r.code === 60205 ? 'invalid' : 'failed';
}

export async function checkCode(e164: string, code: string): Promise<boolean> {
  if (process.env.MELIKEE_SMS === 'fake') return code === '0'.repeat(fakeLength());
  const r = await twilio('VerificationCheck', { To: e164, Code: code });
  return r.http === 200 && r.status === 'approved';
}

// ── accounts ───────────────────────────────────────────────────────────────

export type VerifyResult =
  | { kind: 'created'; secret: string }
  | { kind: 'restored'; secret: string; handle: string | null; birth: Birth }
  | { kind: 'needs_birthday' }
  | { kind: 'too_young' };

/**
 * After a correct code: sign in to the existing account for this number, or
 * create one. Either way the device gets a fresh secret. On an existing
 * account the device joins it: every device signed in stays signed in (a
 * phone and a laptop at once), and they all publish the account's one page,
 * which stays owned by the account's first secret (see ownerOf in pages.ts).
 */
export async function signIn(e164: string, opts: { birth?: Birth; deviceSecret?: string }): Promise<VerifyResult> {
  const s = getStore();
  const key = phoneKey(e164);
  const existing = await s.get<Account>(`acct:${key}`);
  const secret = randomBytes(24).toString('base64url');
  const secretHash = sha(secret);

  if (!existing) {
    if (!opts.birth) return { kind: 'needs_birthday' };
    if (ageOn(opts.birth) < 13) return { kind: 'too_young' };
    await s.set(`acct:${key}`, { phoneLast2: e164.slice(-2), birth: opts.birth, secretHash, createdAt: Date.now() } satisfies Account);
    await s.set(`owner:${secretHash}`, key);
    // A device that published before signing up keeps its page.
    if (opts.deviceSecret) await movePage(sha(opts.deviceSecret), secretHash);
    return { kind: 'created', secret };
  }

  // Existing account: this device joins it. The others stay signed in.
  await s.set(`owner:${secretHash}`, key);
  const handle = await s.get<string>(`owns:${existing.secretHash}`);
  return { kind: 'restored', secret, handle: handle == null ? null : String(handle), birth: existing.birth };
}

// ── Google ─────────────────────────────────────────────────────────────────
//   gid:<googleKey>   account key — which account a Google login opens
// googleKey is an HMAC of Google's account id with the same pepper as phones,
// so the database can't be matched to Google accounts on its own. An account
// made with Google lives at acct:<googleKey>; one made with a phone keeps its
// phoneKey and gets the gid: pointer when Google is connected.

export function googleKey(sub: string) {
  const pepper = process.env.MELIKEE_PHONE_PEPPER;
  if (!pepper) throw new Error('MELIKEE_PHONE_PEPPER is not set');
  return 'g' + createHmac('sha256', pepper).update(`google:${sub}`).digest('hex');
}

/**
 * Sign in with a verified Google account: join the account it's connected to,
 * or (with a birthday, 13+) create one. Same rules as a phone: every device
 * stays signed in, and a device that published before keeps its page.
 */
export async function signInGoogle(sub: string, opts: { birth?: Birth; deviceSecret?: string }): Promise<VerifyResult> {
  const s = getStore();
  const gk = googleKey(sub);
  const key = await s.get<string>(`gid:${gk}`);
  const secret = randomBytes(24).toString('base64url');
  const secretHash = sha(secret);
  const existing = key ? await s.get<Account>(`acct:${key}`) : null;

  if (!key || !existing) {
    if (!opts.birth) return { kind: 'needs_birthday' };
    if (ageOn(opts.birth) < 13) return { kind: 'too_young' };
    await s.set(`acct:${gk}`, { phoneLast2: '', birth: opts.birth, secretHash, createdAt: Date.now(), google: true } satisfies Account);
    await s.set(`gid:${gk}`, gk);
    await s.set(`owner:${secretHash}`, gk);
    if (opts.deviceSecret) await movePage(sha(opts.deviceSecret), secretHash);
    return { kind: 'created', secret };
  }

  await s.set(`owner:${secretHash}`, key);
  const handle = await s.get<string>(`owns:${existing.secretHash}`);
  return { kind: 'restored', secret, handle: handle == null ? null : String(handle), birth: existing.birth };
}

/**
 * Connect a Google login to the signed-in account (a phone account adding
 * Google). Refused if that Google login already opens a different account.
 */
export async function linkGoogle(deviceSecret: string, sub: string): Promise<'ok' | 'signed_out' | 'taken'> {
  const s = getStore();
  const key = await s.get<string>(`owner:${sha(deviceSecret)}`);
  if (!key) return 'signed_out';
  const acct = await s.get<Account>(`acct:${key}`);
  if (!acct) return 'signed_out';
  const gk = googleKey(sub);
  const current = await s.get<string>(`gid:${gk}`);
  if (current && current !== key) return 'taken';
  await s.set(`gid:${gk}`, key);
  if (!acct.google) await s.set(`acct:${key}`, { ...acct, google: true } satisfies Account);
  return 'ok';
}

/** Re-points a page from one device secret to another. Returns its handle. */
async function movePage(fromHash: string, toHash: string): Promise<string | null> {
  const s = getStore();
  const handle = await s.get<string>(`owns:${fromHash}`);
  if (!handle) return null;
  const page = await s.get<{ owner: string }>(`page:${handle}`);
  if (page && page.owner === fromHash) await s.set(`page:${handle}`, { ...page, owner: toHash });
  await s.del(`owns:${fromHash}`);
  await s.set(`owns:${toHash}`, handle);
  return handle;
}

/** Is this device secret a signed-in account? */
export async function isVerified(secret: string) {
  return !!(await getStore().get<string>(`owner:${sha(secret)}`));
}
