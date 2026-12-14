/**
 * /api/backup — email backups (see server/backup.ts).
 *
 *   POST { action: 'status' | 'setup' | 'off' | 'send' | 'restore', secret, email?, freq?, file? }
 *   GET  ?confirm=<token>   the link in the confirmation email
 *   GET  ?stop=<token>      "Stop these emails"
 */
import { BackupError, confirm, off, restore, sendNow, setup, status, stopLink } from '../server/backup';
import { isConfigured } from '../server/pages';

type Req = { method?: string; body?: unknown; query?: Record<string, string | string[] | undefined> };
type Res = { status: (c: number) => Res; json: (b: unknown) => void; send: (b: string) => void; setHeader: (k: string, v: string) => void; end: () => void };

const STATUS: Record<BackupError['code'], number> = { signed_out: 401, bad_request: 400, not_ready: 503, too_many: 429, not_found: 404 };

/** A small page for the links in emails. */
function page(res: Res, code: number, title: string, body: string) {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.status(code).send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MeLikee</title></head>
<body style="margin:0;padding:48px 16px;font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#111;background:#fff"><div style="max-width:440px;margin:0 auto">
<div style="font-weight:300;font-size:20px;letter-spacing:-0.4px">MeLikee</div><h1 style="font-weight:500;font-size:24px;margin:24px 0 8px">${esc(title)}</h1>
<p style="color:#555">${esc(body)}</p><p style="margin-top:28px"><a href="/" style="display:inline-block;background:#d4ff2e;color:#111;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:600">Open MeLikee</a></p></div></body></html>`);
}

export default async function handler(req: Req, res: Res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!isConfigured()) return res.status(503).json({ ok: false, code: 'not_ready', message: 'Backups need a database on this deployment.' });

  if (req.method === 'GET') {
    const q = (k: string) => {
      const v = req.query?.[k];
      return Array.isArray(v) ? v[0] : v;
    };
    try {
      if (q('confirm')) {
        const email = await confirm(q('confirm'));
        return page(res, 200, 'Backups are on ✓', `Your first backup is on its way to ${email}. After that, they come by themselves.`);
      }
      if (q('stop')) {
        await stopLink(q('stop'));
        return page(res, 200, 'Backup emails stopped', 'You won’t get any more. Turn them back on any time in MeLikee → Settings → Email backups.');
      }
      return page(res, 404, 'Nothing here', 'That link isn’t valid.');
    } catch (e) {
      if (e instanceof BackupError) return page(res, STATUS[e.code], 'That didn’t work', e.message);
      console.error('[backup]', e);
      return page(res, 502, 'That didn’t work', 'Something went wrong. Try again in a minute.');
    }
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, code: 'bad_request', message: 'GET or POST only.' });

  const b = (typeof req.body === 'string' ? JSON.parse(req.body || 'null') : req.body) as { action?: string; secret?: unknown; email?: unknown; freq?: unknown; file?: unknown } | null;
  if (!b || typeof b !== 'object' || typeof b.action !== 'string') return res.status(400).json({ ok: false, code: 'bad_request', message: 'Expected { action, secret }.' });
  try {
    switch (b.action) {
      case 'status':
        return res.status(200).json({ ok: true, ...(await status(b.secret)) });
      case 'setup':
        return res.status(200).json({ ok: true, ...(await setup(b.secret, b.email, b.freq)) });
      case 'off':
        return res.status(200).json({ ok: true, ...(await off(b.secret)) });
      case 'send':
        return res.status(200).json({ ok: true, ...(await sendNow(b.secret)) });
      case 'restore':
        return res.status(200).json({ ok: true, ...(await restore(b.secret, b.file)) });
      default:
        return res.status(400).json({ ok: false, code: 'bad_request', message: 'Unknown action.' });
    }
  } catch (e) {
    if (e instanceof BackupError) return res.status(STATUS[e.code]).json({ ok: false, code: e.code, message: e.message });
    console.error('[backup]', e);
    return res.status(502).json({ ok: false, code: 'upstream', message: 'Something went wrong. Try again.' });
  }
}
