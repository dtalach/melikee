// MeLikee for Chrome, on melikee.app only: lets the signed-in web app hand
// this browser its key (Settings → Chrome extension → Connect), and shows the
// app whether the extension is here and connected. Nothing else on the page
// is read or changed.

const root = document.documentElement;

async function mark() {
  const { token, id } = await chrome.storage.local.get(['token', 'id']);
  root.dataset.melikeeExt = token ? 'connected' : 'ready';
  if (id) root.dataset.melikeeExtId = id;
  else delete root.dataset.melikeeExtId;
}
mark();

window.addEventListener('message', async (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const d = e.data || {};
  if (d.type === 'melikee:connect' && typeof d.token === 'string' && d.token.startsWith('mx_')) {
    await chrome.storage.local.set({ token: d.token, id: typeof d.id === 'string' ? d.id : '' });
    await mark();
    window.postMessage({ type: 'melikee:connected' }, location.origin);
  } else if (d.type === 'melikee:forget') {
    await chrome.storage.local.remove(['token', 'id']);
    await mark();
    window.postMessage({ type: 'melikee:forgot' }, location.origin);
  }
});
