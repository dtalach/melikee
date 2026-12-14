// MeLikee for Chrome, on melikee.app only: lets the signed-in web app hand
// this browser its key (it does so by itself when you're signed in), and
// shows the app whether the extension is here and connected. Nothing else on
// the page is read or changed.

const root = document.documentElement;

const post = (m) => window.postMessage(m, location.origin);

// "revoked": disconnected (from Settings, here or on another device). The app
// then doesn't reconnect it on its own; only Connect does.
async function mark() {
  const { token, id, revoked } = await chrome.storage.local.get(['token', 'id', 'revoked']);
  root.dataset.melikeeExt = token ? 'connected' : revoked ? 'revoked' : 'ready';
  if (id) root.dataset.melikeeExtId = id;
  else delete root.dataset.melikeeExtId;
}
// Tell the app the extension is here, once it can see that.
mark().then(() => post({ type: 'melikee:ext' }));

window.addEventListener('message', async (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const d = e.data || {};
  if (d.type === 'melikee:connect' && typeof d.token === 'string' && d.token.startsWith('mx_')) {
    await chrome.storage.local.set({ token: d.token, id: typeof d.id === 'string' ? d.id : '' });
    await chrome.storage.local.remove('revoked');
    await mark();
    post({ type: 'melikee:connected' });
    // The add that was waiting for this (the click that asked to connect) goes through now.
    const r = await chrome.runtime.sendMessage({ type: 'connected' }).catch(() => null);
    if (r?.added) post({ type: 'melikee:added', name: r.added.name, list: r.added.list });
  } else if (d.type === 'melikee:forget') {
    await chrome.storage.local.remove(['token', 'id']);
    await chrome.storage.local.set({ revoked: true });
    await mark();
    post({ type: 'melikee:forgot' });
  }
});
