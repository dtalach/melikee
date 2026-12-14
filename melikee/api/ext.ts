/**
 * POST /api/ext — the Chrome extension. See server/ext.ts.
 *
 * From the signed-in app (with the device `secret`): connect, browsers, disconnect.
 * From the extension (with its own `token`): add, move, undo.
 */
import { isConfigured } from '../server/pages';
import { browsers, connect, disconnect, ExtError, quickAdd, quickDests, quickMove, quickPreview, quickUndo, type Dest } from '../server/ext';
import { VaultError } from '../server/vault';

type Req = { method?: string; body?: unknown };
type Res = { status: (c: number) => Res; json: (b: unknown) => void; setHeader: (k: string, v: string) => void; end: () => void };
type Body = { action?: string; secret?: unknown; token?: unknown; name?: unknown; id?: unknown; url?: unknown; page?: unknown; item?: unknown; list?: unknown; dest?: unknown; known?: unknown };

const STATUS: Record<ExtError['code'], number> = { signed_out: 401, disconnected: 401, bad_request: 400, too_many: 429, not_found: 404 };

export default async function handler(req: Req, res: Res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, code: 'bad_request', message: 'POST only.' });
  if (!isConfigured()) return res.status(503).json({ ok: false, code: 'not_configured', message: 'MeLikee needs a database on this deployment.' });

  let b: Body | null = null;
  try {
    b = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as Body | null;
  } catch {
    // falls through to bad_request
  }
  if (!b || typeof b !== 'object' || typeof b.action !== 'string') return res.status(400).json({ ok: false, code: 'bad_request', message: 'Expected { action }.' });

  try {
    switch (b.action) {
      case 'connect':
        return res.status(200).json({ ok: true, ...(await connect(b.secret, b.name)) });
      case 'browsers':
        return res.status(200).json({ ok: true, browsers: await browsers(b.secret) });
      case 'disconnect':
        await disconnect(b.secret, b.id);
        return res.status(200).json({ ok: true });
      case 'dests':
        return res.status(200).json({ ok: true, ...(await quickDests(b.token)) });
      case 'preview':
        return res.status(200).json({ ok: true, ...(await quickPreview(b.token, b.url, b.page)) });
      case 'add':
        return res.status(200).json({ ok: true, ...(await quickAdd(b.token, b.url, b.page, dest(b.dest), b.known)) });
      case 'move': {
        // Older extensions send { list }.
        const r = await quickMove(b.token, b.item, dest(b.dest) ?? { list: b.list });
        return res.status(200).json({ ok: true, list: r, ...(r.people ? { people: r.people } : {}) });
      }
      case 'undo':
        await quickUndo(b.token, b.item);
        return res.status(200).json({ ok: true });
      default:
        return res.status(400).json({ ok: false, code: 'bad_request', message: 'Unknown action.' });
    }
  } catch (e) {
    if (e instanceof ExtError) return res.status(STATUS[e.code]).json({ ok: false, code: e.code, message: e.message });
    if (e instanceof VaultError) return res.status(e.code === 'too_big' ? 413 : 400).json({ ok: false, code: e.code, message: e.message });
    console.error('[ext]', e);
    return res.status(502).json({ ok: false, code: 'upstream', message: 'Couldn’t reach MeLikee. Try again.' });
  }
}

function dest(d: unknown): Dest | undefined {
  return d && typeof d === 'object' ? (d as Dest) : undefined;
}
