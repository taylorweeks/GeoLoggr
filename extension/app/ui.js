// Small helpers: building elements, formatting numbers, tooltip, toast.
// Everything shown is inserted as text, never as HTML, so nothing in a map name or an imported file can run.
const SVG = new Set(['svg', 'path', 'line', 'text', 'circle', 'rect', 'g']);

// h('div.card.wide', { onclick, title }, child, [children], 'text')
export function h(spec, props, ...children) {
  const [tag, ...cls] = spec.split('.');
  const el = SVG.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag || 'div');
  if (cls.length) el.setAttribute('class', cls.join(' '));
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === 'class') el.setAttribute('class', [...cls, v].join(' '));
    else if (['value', 'checked', 'disabled', 'hidden', 'selected'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return el;
}

const ok = (v) => v !== null && v !== undefined && Number.isFinite(v);
// formatters are slow to make and quick to use, so each is made once
const number = new Intl.NumberFormat('en-US'), dates = {};
const date = (d, style, options) => (dates[style] ||= new Intl.DateTimeFormat([], options)).format(d);
export const int = (v) => (ok(v) ? number.format(Math.round(v)).replace('-', '−') : '–');
export const dec = (v, d = 1) => (ok(v) ? v.toFixed(d).replace('-', '−') : '–');
export const pct = (v, d = 0) => (ok(v) ? (v * 100).toFixed(d) + '%' : '–');
export const signed = (v, d = 0) => { if (!ok(v)) return '–'; const s = Math.abs(v).toFixed(d); return (Number(s) === 0 ? '' : v > 0 ? '+' : '−') + (d ? s : number.format(s)); };
export const many = (n, one, more = one + 's') => `${int(n)} ${n === 1 ? one : more}`;
const tone = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
export const delta = (v, d = 0) => h('span', { class: tone(ok(v) ? Number(v.toFixed(d)) : 0) }, signed(v, d));
export const modeTag = (m) => h('span.mode', { class: m }, m);
const parse = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const thisYear = String(new Date().getFullYear());
export const day = (iso) => (iso.startsWith(thisYear) ? date(parse(iso), 'day', { day: 'numeric', month: 'short' }) : date(parse(iso), 'year', { day: 'numeric', month: 'short', year: 'numeric' }));
export const month = (key, short) => (short ? date(parse(key + '-01'), 'mon', { month: 'short', year: '2-digit' }) : date(parse(key + '-01'), 'month', { month: 'long', year: 'numeric' }));
export const when = (ms) => date(ms, 'when', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const utcDay = (ms, style) => date(ms, 'utc ' + style, { timeZone: 'UTC', ...{ day: { day: 'numeric', month: 'short' }, month: { month: 'short', year: '2-digit' }, name: { month: 'short' } }[style] });

export const table = (heads, rows, props) => h('div.scroll', null, h('table', props, h('thead', null, h('tr', null, heads.map((x) => (x instanceof Node ? x : h('th', null, x))))), h('tbody', null, rows)));
const cells = (list) => list.map((c) => (c instanceof HTMLTableCellElement ? c : h('td', null, c)));
export const row = (...list) => h('tr', null, cells(list));
export const judged = (r, ...list) => h('tr', { class: r.verdict === 'few' ? 'few' : null }, cells(list));   // greyed out when there are too few games
export const left = (...c) => h('th.l', null, ...c);           // left-aligned: a heading, and a cell
export const text = (...c) => h('td.l', null, ...c);
export const played = (g) => h('td', null, day(g.date), g.time ? h('small', null, g.time) : null);
// a row of buttons of which one is on. options: [[value, label], …]
export const segments = (label, options, current, pick) => h('div.seg', { role: 'group', 'aria-label': label }, options.map(([v, name]) => h('button', { type: 'button', 'aria-pressed': String(v === current), onclick: () => pick(v) }, name)));
export const card = (spec, title, note, ...body) => h('section.card' + spec, null, title ? h('header', null, h('h2', null, title), note ? h('p', null, note) : null) : null, body);

const tip = () => document.getElementById('tip');
export function showTip(x, y, content) {
  const t = tip();
  t.replaceChildren(...[content].flat());
  t.hidden = false;
  const r = t.getBoundingClientRect();
  t.style.left = Math.max(8, x + 16 + r.width > innerWidth - 8 ? x - r.width - 16 : x + 16) + 'px';
  t.style.top = Math.max(8, Math.min(innerHeight - r.height - 8, y - r.height / 2)) + 'px';
}
export const hideTip = () => { tip().hidden = true; };

// Part of a page that redraws by itself, so typing in a search box or sorting doesn't rebuild everything around it.
export function live(draw) {
  const el = h('div'), again = () => el.replaceChildren(...[draw(again)].flat().filter(Boolean));
  again();
  return { el, again };
}
// Column headings that sort: state.sort = { key, dir }
export const sortHead = (state, again) => (key, text, cls = '') => h('th' + cls, { 'aria-sort': state.sort.key === key ? (state.sort.dir > 0 ? 'ascending' : 'descending') : null },
  h('button', { onclick: () => { state.sort = { key, dir: state.sort.key === key ? -state.sort.dir : cls === '.l' && key !== 'when' ? 1 : -1 }; state.page = 0; again(); } }, text));

let toastTimer;
export function toast(text, action, onAction) {
  const t = document.getElementById('toast');
  t.replaceChildren(text, ...(action ? [h('button', { onclick: () => { t.hidden = true; onAction(); } }, action)] : []));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 9000 : 4000);
}
export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
// Resolves to true only if the action is confirmed.
export function confirmBox(title, text, action) {
  return new Promise((resolve) => {
    const box = h('dialog', { onclose: () => { resolve(box.returnValue === 'yes'); box.remove(); } }, h('form', { method: 'dialog' }, h('h2', null, title), h('p', null, text),
      h('div.row', { style: { 'justify-content': 'flex-end' } }, h('button.btn', { value: 'no' }, 'Cancel'), h('button.btn.danger', { value: 'yes' }, action))));
    document.body.append(box); box.showModal();
  });
}
