// MeLikee for Chrome.
//
// Click the toolbar button on a product page: it's added to the list you used
// last, and the panel under the button confirms it (Undo, Change list). The
// add runs here, in the background, so it finishes even if the panel closes.
// Right-click a link: "Add link to MeLikee" does the same for that link.
//
// The extension keeps one thing: a key from melikee.app (Settings → Chrome
// extension → Connect) that can only add shinies to your lists.

const APP = 'https://melikee.app';

/**
 * The add in progress or just done, for the panel to show. Changes go one at a
 * time, so the panel's choice and the add finishing can't overwrite each other.
 */
let queue = Promise.resolve();
function patch(fn) {
  queue = queue
    .then(async () => {
      const { current } = await chrome.storage.session.get('current');
      const next = fn(current);
      if (next) await chrome.storage.session.set({ current: { ...next, at: Date.now() } });
    })
    .catch(() => undefined);
  return queue;
}
const setState = (s) => patch(() => s);
const now = async () => (await chrome.storage.session.get('current')).current;

async function api(body) {
  try {
    const res = await fetch(`${APP}/api/ext`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return (await res.json().catch(() => null)) || { ok: false, code: 'upstream', message: `MeLikee answered ${res.status}.` };
  } catch {
    return { ok: false, code: 'offline', message: 'Couldn’t reach MeLikee. Check your connection.' };
  }
}

/** A line of the page reading ("Title: …"). */
const line = (page, label) => (page.match(new RegExp(`^${label}: (.+)$`, 'm')) || [])[1];

/** The toolbar badge, for a moment: ✓ added, ! problem. */
function flash(text, color) {
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 4000);
}

/** Where it can go: my lists, and the people I save gift ideas for. */
const destsOf = (r) => ({ mine: r.mine, lists: r.lists || [], people: r.people || [] });

async function failed(r, run, url, tabId, preview) {
  if (r.code === 'disconnected') {
    // Disconnected from MeLikee's Settings: stays so until Connect is clicked.
    await chrome.storage.local.remove(['token', 'id']);
    await chrome.storage.local.set({ revoked: true });
    return setState({ status: 'connect', url, message: r.message, tabId });
  }
  await patch((c) => (c?.run === run ? { status: 'error', url, preview, message: r.message || 'Something went wrong. Try again.', tabId } : null));
  flash('!', '#ff3d8b');
}

/**
 * Add the page. First it's identified (a few seconds) without saving, while
 * the panel asks "Who's it for?": a person picked by then gets it straight on
 * their secret list, so a gift idea never shows on your own. Picked later, it moves.
 */
async function add(url, tabId) {
  if (!/^https?:\/\//i.test(url || '')) return setState({ status: 'notpage', url: url || '', tabId });
  const { token } = await chrome.storage.local.get('token');
  if (!token) return setState({ status: 'connect', url, tabId });
  const run = `${Date.now()}${Math.random()}`;
  const page = tabId != null ? await read(tabId) : '';
  const preview = { title: line(page, 'Title') || '', image: line(page, 'Image') || '' };
  await setState({ status: 'adding', run, url, preview, tabId });
  // The choices come back quickly; identifying the product takes longer.
  api({ action: 'dests', token }).then((d) => d.ok && patch((c) => (c?.run === run && !c.dests ? { ...c, dests: destsOf(d) } : null)));
  const pv = await api({ action: 'preview', token, url, page });
  if (!pv.ok) return failed(pv, run, url, tabId, preview);
  if (pv.already) {
    await patch((c) => (c?.run === run ? { ...c, status: 'added', result: pv } : null));
    return flash('✓', '#111111');
  }
  let picked = null;
  await patch((c) => {
    if (c?.run !== run) return null;
    picked = c.pick || null;
    return { ...c, item: pv.item, dests: destsOf(pv), saving: true };
  });
  const r = await api({ action: 'add', token, url, page, dest: picked?.dest, known: pv.item.pending ? 'pending' : undefined });
  if (!r.ok) return failed(r, run, url, tabId, preview);
  let later = null;
  await patch((c) => {
    if (c?.run !== run) return null;
    if (c.pick && JSON.stringify(c.pick) !== JSON.stringify(picked)) later = c.pick;
    return { ...c, status: 'added', result: r, saving: false, moving: !!later };
  });
  flash('✓', '#111111');
  // Picked while it was being saved: put it there now.
  if (later) await move(r.item.id, later.dest);
}

/** The panel's "Who's it for?": before the save it's remembered; after, the shiny moves. */
async function pick(p) {
  const c = await now();
  if (!c) return;
  if (c.status === 'added' && c.result?.item?.id && !c.result.already) return move(c.result.item.id, p.dest);
  if (c.status === 'adding') await patch((x) => (x?.run === c.run ? { ...x, pick: p } : null));
}

async function move(itemId, dest) {
  const { token } = await chrome.storage.local.get('token');
  await patch((c) => (c?.result ? { ...c, moving: true, message: null } : null));
  const r = await api({ action: 'move', token, item: itemId, dest: dest || {} });
  await patch((c) => {
    if (!c?.result || c.result.item.id !== itemId) return null;
    if (!r.ok) return { ...c, moving: false, message: r.message };
    return { ...c, moving: false, moved: true, result: { ...c.result, list: r.list, people: r.people || c.result.people, already: false } };
  });
}

async function undo(itemId) {
  const { token } = await chrome.storage.local.get('token');
  const r = await api({ action: 'undo', token, item: itemId });
  await patch((c) => (c ? (r.ok ? { ...c, status: 'undone' } : { ...c, message: r.message }) : null));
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

/** Connect: melikee.app connects this browser; the add that asked waits until it has. */
async function connectThen() {
  const { current } = await chrome.storage.session.get('current');
  if (current?.url && /^https?:\/\//i.test(current.url)) await chrome.storage.session.set({ pendingAdd: { url: current.url, tabId: current.tabId ?? null, at: Date.now() } });
  await chrome.tabs.create({ url: `${APP}/?connect=ext` });
}

/** Just connected (from melikee.app): finish the waiting add, and say what it was. */
async function afterConnect() {
  const { pendingAdd } = await chrome.storage.session.get('pendingAdd');
  await chrome.storage.session.remove('pendingAdd');
  if (!pendingAdd || Date.now() - pendingAdd.at > 15 * 60 * 1000) return {};
  await add(pendingAdd.url, pendingAdd.tabId);
  const { current } = await chrome.storage.session.get('current');
  return current?.status === 'added' ? { added: { name: current.result.item.name, list: current.result.list.name } } : {};
}

// From the panel and melikee.app.
chrome.runtime.onMessage.addListener((m, _sender, reply) => {
  if (m?.type === 'add') add(m.url, m.tabId).then(() => reply(true));
  else if (m?.type === 'pick') pick(m.pick).then(() => reply(true));
  else if (m?.type === 'undo') undo(m.item).then(() => reply(true));
  else if (m?.type === 'connect') connectThen().then(() => reply(true));
  else if (m?.type === 'connected') afterConnect().then(reply);
  else return false;
  return true;
});

// Right-click: add a link, or the page. The panel opens to show it when Chrome
// allows; the badge says ✓ either way.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: 'melikee-link', title: 'Add link to MeLikee', contexts: ['link'] });
  chrome.contextMenus.create({ id: 'melikee-page', title: 'Add this page to MeLikee', contexts: ['page'] });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  const link = info.menuItemId === 'melikee-link';
  const url = link ? info.linkUrl : info.pageUrl || tab?.url;
  // The panel shows this add rather than starting one for the open tab.
  chrome.storage.session.set({ menuAt: Date.now() });
  chrome.action.openPopup?.().catch(() => undefined);
  add(url, link ? null : tab?.id);
});
