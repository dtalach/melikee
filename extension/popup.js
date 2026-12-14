// The panel under the toolbar button. Opening it on a product page adds that
// page (the background does the work); it then shows what was added, with
// Change list and Undo. Reopened on the same page, it shows that add again
// instead of adding twice.

const APP = 'https://melikee.app';
/** How long reopening the panel on the same page shows the last add, not a new one. */
const KEEP_MS = 10 * 60 * 1000;
const app = document.getElementById('app');

/** A small DOM builder: text is always text, never HTML. */
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k instanceof Node ? k : String(k));
  return n;
}

const send = (m) => chrome.runtime.sendMessage(m);
const close = () => window.close();
function thumb(src) {
  if (!src || !/^https:\/\//.test(src)) return el('div', { class: 'thumb' });
  // A photo that won't load becomes the plain grey square, not a broken-image icon.
  return el('img', { class: 'thumb', src, alt: '', onerror: (e) => e.target.replaceWith(el('div', { class: 'thumb' })) });
}

function product(image, name, meta) {
  return el('div', { class: 'row' }, thumb(image), el('div', {}, el('div', { class: 'name' }, name), meta ? el('div', { class: 'meta' }, meta) : null));
}

function render(s) {
  app.replaceChildren(...view(s).filter(Boolean));
}

function view(s) {
  if (!s) return [el('div', { class: 'row' }, el('div', { class: 'spin' }), 'Adding…')];
  switch (s.status) {
    case 'notpage':
      return [el('div', { class: 'done' }, 'Open a product page'), el('div', { class: 'note' }, 'Go to the thing you want in any shop, then click MeLikee to add it.')];
    case 'connect':
      return [
        el('div', { class: 'done' }, 'Connect MeLikee'),
        el('div', { class: 'note' }, s.message || 'Once: MeLikee opens, connects this browser, and adds this. Sign in there if you aren’t already.'),
        el('button', { class: 'btn lime', onclick: () => send({ type: 'connect' }).then(close) }, 'Connect this browser'),
      ];
    case 'adding':
      return [
        product(s.preview?.image, s.preview?.title || s.url, null),
        el('div', { class: 'row', style: 'margin-top:14px' }, el('div', { class: 'spin' }), 'Adding to your list…'),
      ];
    case 'error':
      return [
        s.preview?.title ? product(s.preview.image, s.preview.title, null) : null,
        el('div', { class: 'err' }, s.message),
        el('button', { class: 'btn', onclick: () => send({ type: 'add', url: s.url, tabId: s.tabId }) }, 'Try again'),
      ];
    case 'undone':
      return [
        el('div', { class: 'done' }, 'Removed'),
        el('div', { class: 'note' }, `${s.result.item.name} is off ${s.result.list.name}. It’s in Recently deleted if you change your mind.`),
        el('button', { class: 'btn', onclick: () => send({ type: 'add', url: s.url, tabId: s.tabId }) }, 'Add it again'),
      ];
    case 'added':
      return added(s);
    default:
      return [];
  }
}

function added(s) {
  const { item, list, lists, already } = s.result;
  const meta = item.pending ? 'still choosing the exact product' : [item.price !== '—' ? item.price : '', item.store, item.size].filter(Boolean).join(' · ');
  const picker = el(
    'select',
    {
      'aria-label': 'Change list',
      onchange: (e) => {
        e.target.disabled = true;
        send({ type: 'move', item: item.id, list: e.target.value });
      },
    },
    lists.map((l) => el('option', { value: l.id, selected: l.id === list.id }, l.name)),
  );
  return [
    product(item.image, item.name, meta),
    el('div', { class: 'done' }, already ? `Already on ${list.name} ✓` : s.moved ? `Moved to ${list.name} ✓` : `Added to ${list.name} ✓`),
    item.pending ? el('div', { class: 'note' }, 'Couldn’t pin down the exact product. It’s saved; open it in MeLikee to pick the right one.') : null,
    s.message ? el('div', { class: 'err' }, s.message) : null,
    el(
      'div',
      { class: 'actions' },
      lists.length > 1 ? picker : null,
      already ? null : el('button', { class: 'link', onclick: () => send({ type: 'undo', item: item.id }) }, 'Undo'),
      el('a', { href: `${APP}/`, target: '_blank', rel: 'noopener' }, 'Open MeLikee'),
    ),
  ];
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.current) render(changes.current.newValue);
});

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { current, menuAt } = await chrome.storage.session.get(['current', 'menuAt']);
  const fresh = (t) => t && Date.now() - t < KEEP_MS;
  // Opened by the right-click menu: show that add.
  if (menuAt && Date.now() - menuAt < 3000) {
    await chrome.storage.session.remove('menuAt');
    return render(current && Date.now() - current.at < 3000 ? current : null);
  }
  const url = tab?.url || tab?.pendingUrl || '';
  // Same page as the last add: show it, don't add twice.
  if (current && current.url === url && fresh(current.at) && ['adding', 'added', 'undone'].includes(current.status)) return render(current);
  render(null);
  send({ type: 'add', url, tabId: tab?.id });
})();
