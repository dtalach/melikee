/**
 * The Chrome extension, from the web app's side: connect this browser (hand
 * the extension a key that can only add shinies), and see or disconnect
 * connected browsers. See server/ext.ts and extension/.
 *
 * The extension's content script on melikee.app marks the page
 * (<html data-melikee-ext="ready|connected|revoked" data-melikee-ext-id="…">) and
 * passes a new key on to the extension when the page posts it.
 */
import { Platform } from 'react-native';

import { apiBase } from './match';

export type Browser = { id: string; name: string; at: number; used?: number };
/** `revoked`: this browser was disconnected (here or from another device); it isn't reconnected on its own. */
export type ExtState = { installed: boolean; connected: boolean; revoked: boolean; id?: string };

async function call<T>(body: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/api/ext`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Couldn’t reach MeLikee. Check your connection.');
  }
  const json = (await res.json().catch(() => null)) as ({ ok: true } & T) | { ok: false; message: string } | null;
  if (!json) throw new Error(`MeLikee answered ${res.status}.`);
  if (!json.ok) throw new Error(json.message);
  return json;
}

/** Whether the extension is in this browser, and connected. */
export function extState(): ExtState {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return { installed: false, connected: false, revoked: false };
  const d = document.documentElement.dataset;
  return { installed: !!d.melikeeExt, connected: d.melikeeExt === 'connected', revoked: d.melikeeExt === 'revoked', id: d.melikeeExtId || undefined };
}

/** "Chrome on Mac" and the like, so the list of browsers means something. */
function browserName() {
  if (typeof navigator === 'undefined') return 'Chrome';
  const ua = navigator.userAgent;
  const os = /CrOS/.test(ua) ? 'Chromebook' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const app = /Edg\//.test(ua) ? 'Edge' : /Brave/.test(ua) ? 'Brave' : 'Chrome';
  return os ? `${app} on ${os}` : app;
}

/** Ask the extension to take (or drop) a key; resolves when it says it has. */
function tellExtension(msg: { type: 'melikee:connect'; token: string; id: string } | { type: 'melikee:forget' }): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      window.removeEventListener('message', on);
      clearTimeout(timer);
      resolve(ok);
    };
    const on = (e: MessageEvent) => {
      if (e.source === window && e.data?.type === (msg.type === 'melikee:connect' ? 'melikee:connected' : 'melikee:forgot')) done(true);
    };
    const timer = setTimeout(() => done(false), 4000);
    window.addEventListener('message', on);
    window.postMessage(msg, window.location.origin);
  });
}

/** Connect this browser's extension to the signed-in account. */
export async function connectBrowser(secret: string): Promise<void> {
  const r = await call<{ token: string; id: string }>({ action: 'connect', secret, name: browserName() });
  if (!(await tellExtension({ type: 'melikee:connect', token: r.token, id: r.id }))) {
    await call({ action: 'disconnect', secret, id: r.id }).catch(() => undefined);
    throw new Error('The extension didn’t answer. Reload it in chrome://extensions, then this page, and try again.');
  }
}

export async function listBrowsers(secret: string): Promise<Browser[]> {
  return (await call<{ browsers: Browser[] }>({ action: 'browsers', secret })).browsers;
}

export async function disconnectBrowser(secret: string, id: string): Promise<void> {
  await call({ action: 'disconnect', secret, id });
  // This browser's own extension forgets its key too.
  if (extState().id === id) await tellExtension({ type: 'melikee:forget' });
}

let connecting: Promise<boolean> | null = null;

/**
 * Signed in, and the extension is here but not connected: connect it, no
 * button needed. A browser that was disconnected stays that way unless
 * `force` (the extension's own Connect button sent the person here).
 * Resolves true when it connected this time.
 */
export function autoConnect(secret: string, force = false): Promise<boolean> {
  const st = extState();
  if (!st.installed || st.connected || (st.revoked && !force)) return Promise.resolve(false);
  connecting ??= connectBrowser(secret)
    .then(() => true, () => false)
    .finally(() => {
      connecting = null;
    });
  return connecting;
}
