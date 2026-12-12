// MeLikee for Chrome (lightweight version).
//
// The extension holds no account, data or screens of its own: it opens
// melikee.app/?add=<link> in a small window, and the web app does the rest
// (match the product, pick the list, "Want it"), signed in as whoever is
// signed in to melikee.app in this Chrome.

const APP = 'https://melikee.app';
const WIDTH = 420;
const HEIGHT = 820;

async function openAdd(url) {
  if (!/^https?:\/\//i.test(url || '')) return; // chrome://, new tabs, files: nothing to add
  const target = `${APP}/?add=${encodeURIComponent(url)}`;
  const base = { url: target, type: 'popup', width: WIDTH, height: HEIGHT };
  // Beside the current window's right edge, like a phone next to the page,
  // kept inside that window so Chrome never refuses it as off-screen.
  try {
    const w = await chrome.windows.getLastFocused();
    const height = Math.max(480, Math.min(HEIGHT, (w.height ?? HEIGHT) - 40));
    const left = Math.max(0, (w.left ?? 0) + (w.width ?? WIDTH) - WIDTH - 24);
    const top = Math.max(0, (w.top ?? 0) + Math.min(72, Math.max(0, (w.height ?? 0) - height)));
    await chrome.windows.create({ ...base, height, left, top });
  } catch {
    // Unusual screen setup: let Chrome place it.
    await chrome.windows.create(base);
  }
}

// Toolbar button: add the page you're on.
chrome.action.onClicked.addListener((tab) => openAdd(tab.url));

// Right-click: add a link, or the page.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'melikee-link', title: 'Add link to MeLikee', contexts: ['link'] });
  chrome.contextMenus.create({ id: 'melikee-page', title: 'Add this page to MeLikee', contexts: ['page'] });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'melikee-link') openAdd(info.linkUrl);
  else if (info.menuItemId === 'melikee-page') openAdd(info.pageUrl || tab?.url);
});
