/**
 * POST /api/vault — the account's own copy of its lists, shinies, photos and
 * settings. Send what changed and the last revision you have; get back
 * everything newer. With `peek: true`, just the current revision. See src/lib/vaultContract.ts and server/vault.ts.
 */
import type { VaultRequest } from '../src/lib/vaultContract';
import { isConfigured } from '../server/pages';
import { LIMITS, peek, sync, VaultError } from '../server/vault';

type Req = { method?: string; body?: unknown };
type Res = { status: (c: number) => Res; json: (b: unknown) => void; setHeader: (k: string, v: string) => void; end: () => void };

const STATUS: Record<VaultError['code'], number> = { signed_out: 401, bad_request: 400, too_big: 413 };

export default async function handler(req: Req, res: Res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, code: 'bad_request', message: 'POST only.' });
  if (!isConfigured()) return res.status(503).json({ ok: false, code: 'not_configured', message: 'Backup needs a database on this deployment.' });

  let b: VaultRequest | null = null;
  try {
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? null);
    if (raw.length > LIMITS.callBytes) return res.status(413).json({ ok: false, code: 'too_big', message: 'Too much in one go.' });
    b = JSON.parse(raw) as VaultRequest | null;
  } catch {
    // falls through to bad_request
  }
  if (!b || typeof b !== 'object' || typeof b.secret !== 'string') return res.status(400).json({ ok: false, code: 'bad_request', message: 'Expected { secret, cursor }.' });

  try {
    if ((b as { peek?: unknown }).peek === true) return res.status(200).json(await peek(b.secret));
    return res.status(200).json(await sync(b.secret, b));
  } catch (e) {
    if (e instanceof VaultError) return res.status(STATUS[e.code]).json({ ok: false, code: e.code, message: e.message });
    console.error('[vault]', e);
    return res.status(502).json({ ok: false, code: 'upstream', message: 'Couldn’t reach backup. Try again.' });
  }
}
