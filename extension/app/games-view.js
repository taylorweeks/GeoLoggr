// The list of games, games that weren't recorded, and the form to add or change one.
import * as db from '../core/db.js';
import { FORMATS, MODES, cleanGame, linkFor, newId, sortKey, localDate } from '../core/games.js';
import { h, int, many, delta, modeTag, day, when, table, cells, card, toast } from './ui.js';

const PAGE = 100;
export function gamesView(app) {
  const { D } = app, ui = app.ui;
  const sort = ui.sort || (ui.sort = { key: 'when', dir: -1 });
  const q = (ui.search || '').trim().toLowerCase();
  const val = { when: (i) => i, change: (i) => D.change[i], rating: (i) => D.after[i], opp: (i) => D.games[i].opp ?? -1, map: (i) => (D.games[i].map || '').toLowerCase(), rounds: (i) => D.games[i].rounds ?? -1 }[sort.key];
  const rows = app.ix.filter((i) => !q || (D.games[i].map || '').toLowerCase().includes(q) || D.games[i].date.includes(q)).sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : a - b) * sort.dir; });
  const pages = Math.max(1, Math.ceil(rows.length / PAGE)), page = Math.min(ui.page || 0, pages - 1);
  const again = (change) => { Object.assign(ui, change); app.render(); };
  const head = (key, text, cls = '') => h('th' + cls, { 'aria-sort': sort.key === key ? (sort.dir > 0 ? 'ascending' : 'descending') : null }, h('button', { onclick: () => again({ page: 0, sort: { key, dir: sort.key === key ? -sort.dir : -1 } }) }, text));
  const list = table([head('when', 'Played', '.l'), h('th.l', null, 'Mode'), head('map', 'Map', '.l'), head('change', 'ELO'), head('rating', 'Rating'), head('opp', 'Opponent'), head('rounds', 'Rounds'), 'HP left', h('th', null, h('span', { hidden: true }, 'Actions'))],
    rows.slice(page * PAGE, page * PAGE + PAGE).map((i) => {
      const g = D.games[i], url = linkFor(g);
      return h('tr', null, cells(h('td', null, day(g.date), g.time ? h('small', null, g.time) : null), h('td.l', null, modeTag(g.mode)), h('td.l', null, g.map || '–'), delta(g.change),
        h('td', { title: D.known[i] ? null : 'Worked out from ELO changes' }, int(D.after[i])), int(g.opp), int(g.rounds), g.hp === null ? '–' : `${int(g.hp)} – ${int(g.oppHp)}`,
        h('td', null, url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, 'Open') : null, ' ', h('button.btn.small', { onclick: () => editGame(app, g) }, 'Edit'))));
    }));
  return h('div.grid', null, skippedCard(app), gapsCard(app), h('section.card', null,
    h('header', null, h('h2', null, many(rows.length, 'game')), h('div.row', null,
      h('input', { type: 'search', id: 'gameSearch', placeholder: 'Find by map or date', 'aria-label': 'Find by map or date', value: ui.search || '', oninput: (e) => { again({ search: e.target.value, page: 0 }); const n = document.getElementById('gameSearch'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }),
      h('button.btn', { onclick: () => editGame(app, null) }, 'Add a game'))),
    rows.length ? list : h('p.soft', null, 'No games match.'),
    pages > 1 ? h('div.row.foot', null, h('button.btn.small', { disabled: page === 0, onclick: () => again({ page: page - 1 }) }, 'Previous'), `Page ${page + 1} of ${pages}`, h('button.btn.small', { disabled: page === pages - 1, onclick: () => again({ page: page + 1 }) }, 'Next')) : null));
}

function skippedCard(app) {
  if (!app.skipped.length) return null;
  const drop = async (id) => { const { skipped = [] } = await chrome.storage.local.get('skipped'); await chrome.storage.local.set({ skipped: id ? skipped.filter((x) => x.id !== id) : [] }); };
  const again = async (button, x) => {
    button.disabled = true; button.textContent = 'Reading…';
    const res = await chrome.runtime.sendMessage({ type: 'retry', id: x.id, format: x.format }).catch(() => null);
    if (res && res.status === 'have') { await app.refresh(); toast('This game was already saved.'); return; }
    if (res && res.status === 'recorded') { await app.refresh(); toast(`Recorded ${res.label}: ${res.detail}`); return; }
    button.disabled = false; button.textContent = 'Record now';
    toast(res && res.status === 'opened' ? 'Reading it from its summary page. The result shows there in a few seconds.' : `Couldn’t read this game${res && res.reason ? ': ' + res.reason : ''}`);
  };
  return card('', 'Not recorded', 'These games failed a check, so nothing was saved', table([h('th.l', null, 'When'), h('th.l', null, 'Type'), h('th.l', null, 'Why'), ''], app.skipped.slice().reverse().map((x) => h('tr', null,
    h('td', null, when(x.at)), h('td.l', null, FORMATS[x.format] || ''), h('td.l.wrap', null, x.reason), h('td', null, h('span.row', { style: { 'justify-content': 'flex-end' } },
      h('button.btn.small.main', { onclick: (e) => again(e.currentTarget, x) }, 'Record now'), h('button.btn.small', { onclick: () => drop(x.id) }, 'Dismiss')))))),
    h('p.foot', null, '“Record now” reads the game from GeoGuessr again, opening its summary page if it has to. Still stuck? ',
      h('button.btn.small', { onclick: async () => {
        const { lastTry = null, lastSeen = null } = await chrome.storage.local.get(['lastTry', 'lastSeen']);
        const report = { version: chrome.runtime.getManifest().version, browser: navigator.userAgent, notRecorded: app.skipped.slice(-3), lastTry, lastSeen };
        try { await navigator.clipboard.writeText(JSON.stringify(report, null, 1)); toast('Report copied. It holds game details, but no names.'); } catch (_) { toast('Couldn’t copy. Click the page first, then try again.'); }
      } }, 'Copy report')));
}

// The rating moved between two games with nothing recorded in between, so a game is missing there.
function gapsCard(app) {
  if (!app.gaps.length) return null;
  const at = (g) => [day(g.date), g.time].filter(Boolean).join(', ');
  const ignore = async (key) => {
    const { ignoredGaps = [] } = await chrome.storage.local.get('ignoredGaps');
    await chrome.storage.local.set({ ignoredGaps: [...ignoredGaps, key].slice(-500) });
  };
  return card('', 'Possible missing games', 'Your rating changed here, but no game was recorded', table([h('th.l', null, 'Type'), h('th.l', null, 'After'), h('th.l', null, 'Before'), 'Rating', 'Change', ''],
    app.gaps.slice().reverse().slice(0, 50).map((x) => h('tr', null, cells(FORMATS[x.b.format], h('td.l', null, at(x.a)), h('td.l', null, at(x.b)), `${int(x.from)} → ${int(x.to)}`, delta(x.moved),
      h('td', null, h('span.row', { style: { 'justify-content': 'flex-end', 'flex-wrap': 'nowrap' } }, h('button.btn.small.main', { onclick: () => editGame(app, null, x) }, 'Add it'), h('button.btn.small', { onclick: () => ignore(x.key) }, 'Ignore'))))))),
    h('p.foot', null, 'Look for it in your GeoGuessr history between those two times. If you play on another computer, import its backup first: the game may be there.'));
}

// gap: where a missing game belongs, to fill in what is already known about it
export function editGame(app, game, gap = null) {
  const g = game || { format: gap ? gap.b.format : app.filter.format, date: gap ? gap.b.date : localDate(new Date()), time: null, mode: 'NM', change: gap && Math.abs(gap.moved) <= 100 ? gap.moved : null, rating: gap ? gap.to : null, opp: null, map: null, rounds: null, hp: null, oppHp: null };
  const input = (name, label, type, props) => h('label', null, label, h('input', { name, type, value: g[name] ?? '', ...props }));
  const pick = (name, label, options) => h('label', null, label, h('select', { name }, options.map(([v, t]) => h('option', { value: v, selected: g[name] === v }, t))));
  const error = h('div.note.bad', { hidden: true, role: 'alert' });
  const form = h('form', { method: 'dialog', onsubmit: save }, h('h2', null, game ? 'Edit game' : 'Add a game'),
    gap ? h('p.soft', null, `Played between ${day(gap.a.date)} and ${day(gap.b.date)}. Set the mode, and the date if you know it. If more than one game is missing, enter the last one’s own numbers.`) : null, h('div.fields', null,
    pick('format', 'Type', Object.entries(FORMATS)), pick('mode', 'Mode', MODES.map((m) => [m, m])), input('date', 'Date', 'date', { required: true }), input('time', 'Time', 'time'),
    input('change', 'ELO change (minus for a loss)', 'number', { required: true, min: -100, max: 100 }), input('rating', 'Rating after', 'number', { min: 1, max: 5000 }), input('opp', 'Opponent rating', 'number', { min: 1, max: 5000 }),
    input('map', 'Map', 'text', { maxlength: 80 }), input('rounds', 'Rounds', 'number', { min: 1, max: 50 }), input('hp', 'Your HP left', 'number', { min: 0 }), input('oppHp', 'Opponent HP left', 'number', { min: 0 })), error,
    h('div.row.between', null, h('div', null, game ? h('button.btn.danger', { type: 'button', onclick: remove }, 'Delete game') : null), h('div.row', null, h('button.btn', { type: 'button', onclick: () => box.close() }, 'Cancel'), h('button.btn.main', null, 'Save'))));
  const box = h('dialog', { onclose: () => box.remove() }, form);
  document.body.append(box);
  box.showModal();

  async function save(e) {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    // with no clock time, a missing game goes right before the game that showed it was missing
    const between = gap && (gap.a.date === gap.b.date ? (gap.a.t + gap.b.t) / 2 : gap.b.t - 1);
    const moved = !game || v.date !== game.date || (v.time || null) !== game.time;
    const res = cleanGame({ id: game ? game.id : newId(), src: game ? game.src : 'manual', batch: game ? game.batch : null, ...v, t: gap && v.date === gap.b.date && !v.time ? between : moved ? sortKey(v.date, v.time || null, game ? game.t % 60000 : 59000) : game.t });
    if (!res.ok) { error.textContent = `Can’t save: ${res.error}.`; error.hidden = false; return; }
    try { await db.putGame(res.game); } catch (x) { error.textContent = `Can’t save: ${x.message}`; error.hidden = false; return; }
    box.close(); await app.refresh(); toast(game ? 'Game updated' : 'Game added');
  }
  async function remove() {
    await db.deleteGame(game.id);
    box.close(); await app.refresh();
    toast('Game deleted', 'Undo', async () => { await db.putGame(game); app.refresh(); });
  }
}
