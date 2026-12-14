// The panel under the toolbar button. Opening it on a product page adds that
// page (the background does the work); it then shows what was added, with
// "Who's it for?" (you, or a gift idea for someone), Change list and Undo. Reopened on the same page, it shows that add again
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

let lastState = null;
function render(s) {
  lastState = s;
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
      return adding(s);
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

const metaOf = (item) => (item.pending ? 'still choosing the exact product' : [item.price !== '—' ? item.price : '', item.store, item.size].filter(Boolean).join(' · '));
const personOf = (list) => list.name.replace(/^For /, '');

/** "+ Someone else": typing survives the panel redrawing. */
let naming = false;
let draft = '';

/**
 * Who's it for? Me, the people I save gift ideas for (their secret lists, and
 * friends), or anyone by name. `sel`: the chosen one's key ('me' for me).
 */
function whoFor(d, sel, busy, extra) {
  if (!d) return null;
  const people = extra && !d.people.some((p) => p.key === extra.key) ? [...d.people, extra] : d.people;
  const choose = (p) => {
    naming = false;
    send({ type: 'pick', pick: p });
  };
  const chip = (key, label, p) =>
    el('button', { class: `chip${sel === key ? ' on' : ''}`, 'aria-pressed': sel === key ? 'true' : 'false', disabled: busy, onclick: () => sel !== key && choose(p) }, label);
  const asDest = (key) => (key.startsWith('l:') ? { list: key.slice(2) } : { friend: key.slice(2) });
  const submit = () => {
    const name = draft.trim();
    if (!name) return;
    draft = '';
    choose({ key: `n:${name.toLowerCase()}`, name, dest: { name } });
  };
  const input = naming
    ? el(
        'form',
        { class: 'naming', onsubmit: (e) => (e.preventDefault(), submit()) },
        el('input', { class: 'who', placeholder: 'Their name', maxlength: '40', value: draft, 'aria-label': 'Who it’s for', oninput: (e) => (draft = e.target.value) }),
        el('button', { class: 'chip on', type: 'submit', disabled: busy }, 'Save'),
      )
    : null;
  if (input) setTimeout(() => input.querySelector('input')?.focus(), 0);
  return el(
    'div',
    { class: 'for' },
    el('div', { class: 'label' }, 'Who’s it for?'),
    el(
      'div',
      { class: 'chips' },
      chip('me', 'Me', { key: 'me', dest: null }),
      people.map((p) => (p.key.startsWith('n:') ? chip(p.key, p.name, extra) : chip(p.key, p.name, { key: p.key, name: p.name, dest: asDest(p.key) }))),
      naming ? null : el('button', { class: 'chip add', disabled: busy, onclick: () => ((naming = true), render(lastState)) }, '+ Someone else'),
    ),
    input,
  );
}

/** My own lists, when it's for me (there's more than one). */
function listPicker(d, current, busy) {
  if (!d || d.lists.length < 2) return null;
  return el(
    'select',
    {
      'aria-label': 'Which list',
      disabled: busy,
      onchange: (e) => send({ type: 'pick', pick: { key: 'me', dest: { list: e.target.value } } }),
    },
    d.lists.map((l) => el('option', { value: l.id, selected: l.id === current }, l.name)),
  );
}

function adding(s) {
  const item = s.item;
  const sel = s.pick?.key || 'me';
  const gift = sel !== 'me' ? s.pick.name : null;
  const list = s.pick?.dest?.list || s.dests?.mine?.id;
  return [
    product(item?.image || s.preview?.image, item?.name || s.preview?.title || s.url, item ? metaOf(item) : null),
    whoFor(s.dests, sel, false, s.pick?.key?.startsWith('n:') ? s.pick : null),
    gift ? null : el('div', { class: 'actions' }, listPicker(s.dests, list, false)),
    el(
      'div',
      { class: 'row', style: 'margin-top:14px' },
      el('div', { class: 'spin' }),
      gift ? `Saving a gift idea for ${gift}…` : `Adding to ${s.dests?.lists.find((l) => l.id === list)?.name || 'your list'}…`,
    ),
  ];
}

function added(s) {
  const { item, list, already } = s.result;
  const d = s.result.mine ? { mine: s.result.mine, lists: s.result.lists, people: s.result.people } : null;
  const gift = !!list.gift;
  const sel = gift ? d?.people.find((p) => p.key === `l:${list.id}`)?.key : 'me';
  const where = gift ? `a gift idea for ${personOf(list)}` : list.name;
  const busy = !!s.moving;
  return [
    product(item.image, item.name, metaOf(item)),
    el('div', { class: 'done' }, already ? (gift ? `Already ${where} ✓` : `Already on ${where} ✓`) : s.moved ? (gift ? `Now ${where} ✓` : `Moved to ${where} ✓`) : gift ? `Saved as ${where} ✓` : `Added to ${where} ✓`),
    gift ? el('div', { class: 'note' }, `Secret — only you can see it, never ${personOf(list)}.`) : null,
    item.pending ? el('div', { class: 'note' }, 'Couldn’t pin down the exact product. It’s saved; open it in MeLikee to pick the right one.') : null,
    s.message ? el('div', { class: 'err' }, s.message) : null,
    already ? null : whoFor(d, sel, busy),
    el(
      'div',
      { class: 'actions' },
      already || gift ? null : listPicker(d, list.id, busy),
      busy ? el('div', { class: 'spin' }) : null,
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
