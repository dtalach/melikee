// MeLikee for Chrome (lightweight version).
//
// The extension holds no account, data or screens of its own: it opens
// melikee.app/?add=<link> in a small window, and the web app does the rest
// (match the product, pick the list, "Want it"), signed in as whoever is
// signed in to melikee.app in this Chrome.

const APP = 'https://melikee.app';
const WIDTH = 420;
const HEIGHT = 820;

async function openAdd(url, page) {
  // A web page's link goes in; anything else (a new tab, chrome:// pages)
  // still opens MeLikee, so the button never seems to do nothing.
  let target = APP;
  if (/^https?:\/\//i.test(url || '')) {
    target = `${APP}/?add=${encodeURIComponent(url)}`;
    if (page) target += `&page=${encodeURIComponent(page)}`;
  }
  const base = { url: target, type: 'popup', width: WIDTH, height: HEIGHT, focused: true };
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

/**
 * Runs inside the product page (on the click only, via activeTab): what the
 * person is looking at, so the match can't drift to another colour or an old
 * price. Store markup first (Amazon), then the standard product data most
 * shops publish (JSON-LD, Open Graph), then "Color: …" style labels.
 * Returns a few short lines, or "" if nothing useful.
 */
function readPage() {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const text = (sel) => clean(document.querySelector(sel)?.textContent);
  const meta = (k) => clean(document.querySelector(`meta[property="${k}"],meta[name="${k}"]`)?.getAttribute('content'));
  const lines = [];
  const add = (label, v) => {
    v = clean(String(v ?? ''));
    if (v && v.length < 300 && !lines.some((l) => l.startsWith(label + ':'))) lines.push(`${label}: ${v}`);
  };

  // Structured product data, when the page has it.
  let ld = null;
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const all = [].concat(JSON.parse(s.textContent));
      const flat = all.flatMap((x) => (x && x['@graph']) || x);
      ld = flat.find((x) => x && /Product/i.test([].concat(x['@type']).join(' '))) || ld;
    } catch {
      // Broken JSON on the page: skip it.
    }
  }

  add('Title', text('#productTitle') || ld?.name || meta('og:title') || document.title);
  // Selected options. Amazon: the twister ("Color: Black").
  for (const el of document.querySelectorAll('[id^="inline-twister-expanded-dimension-text-"], [id^="variation_"] .selection')) {
    const id = el.id || el.closest('[id^="variation_"]')?.id || '';
    const dim = id.replace(/^inline-twister-expanded-dimension-text-|^variation_/, '').replace(/_name$/, '').replace(/_/g, ' ');
    add(dim ? dim[0].toUpperCase() + dim.slice(1) : 'Option', el.textContent);
  }
  if (ld?.color) add('Color', ld.color);
  if (ld?.size) add('Size', typeof ld.size === 'string' ? ld.size : ld.size?.name);
  // Elsewhere: a "Color: Navy" / "Size: M" label near the buy box.
  if (!lines.some((l) => /^(Color|Colour|Size|Style):/i.test(l))) {
    for (const el of document.querySelectorAll('label, legend, span, p, div')) {
      if (el.children.length > 3) continue;
      const m = clean(el.textContent).match(/^(Colou?r|Size|Style|Finish|Capacity)\s*:\s*(.{1,40})$/i);
      if (m) add(m[1][0].toUpperCase() + m[1].slice(1).toLowerCase(), m[2]);
      if (lines.length > 6) break;
    }
  }
  const offer = [].concat(ld?.offers || [])[0];
  add('Price', text('#corePrice_feature_div .a-offscreen') || text('.priceToPay .a-offscreen') || (offer?.price && `${offer.priceCurrency === 'USD' || !offer.priceCurrency ? '$' : offer.priceCurrency + ' '}${offer.price}`) || meta('product:price:amount'));
  add('Brand', typeof ld?.brand === 'string' ? ld.brand : ld?.brand?.name || text('#bylineInfo').replace(/^(Visit the|Brand:)\s*/i, '').replace(/\s*Store$/i, ''));
  add('Image', document.querySelector('#landingImage')?.getAttribute('src') || meta('og:image') || [].concat(ld?.image || [])[0]);
  return lines.join('\n').slice(0, 900);
}

/** The open tab's own reading, or "" (pages Chrome won't let extensions read). */
async function read(tabId) {
  if (tabId == null) return '';
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: readPage });
    return typeof r?.result === 'string' ? r.result : '';
  } catch {
    return '';
  }
}

// Toolbar button: add the page you're on, with what's on it. Chrome only
// shares the tab (address and page) with "activeTab", granted for this click.
chrome.action.onClicked.addListener(async (tab) => openAdd(tab.url || tab.pendingUrl, await read(tab.id)));

// Right-click: add a link, or the page.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: 'melikee-link', title: 'Add link to MeLikee', contexts: ['link'] });
  chrome.contextMenus.create({ id: 'melikee-page', title: 'Add this page to MeLikee', contexts: ['page'] });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'melikee-link') openAdd(info.linkUrl);
  else if (info.menuItemId === 'melikee-page') read(tab?.id).then((page) => openAdd(info.pageUrl || tab?.url, page));
});
