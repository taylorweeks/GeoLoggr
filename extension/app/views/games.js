// The list of games, games that weren't recorded, and the form to add or change one.
import * as db from '../../core/db.js';
import { FORMATS, cleanGame, linkFor, newId, sortKey, localDate } from '../../core/games.js';
import { copyReport } from '../pieces.js';
import { h, int, many, delta, modeTag, day, when, table, cells, card, toast, live, sortHead } from '../ui.js';

const PAGE = 100;
export function games(app) {
  const { D } = app, ui = app.ui.games || (app.ui.games = { search: '', page: 0, sort: { key: 'when', dir: -1 } });
  const BY = { when: (i) => i, change: (i) => D.change[i], rating: (i) => D.after[i], opp: (i) => (Number.isNaN(D.opp[i]) ? -1 : D.opp[i]), map: (i) => (D.games[i].map || '').toLowerCase(), rounds: (i) => D.games[i].rounds ?? -1 };
  const list = live((again) => {
    const get = BY[ui.sort.key], q = ui.search.trim().toLowerCase(), head = sortHead(ui, again);
    const rows = app.ix.filter((i) => !q || (D.games[i].map || '').toLowerCase().includes(q) || D.games[i].date.includes(q)).sort((a, b) => { const x = get(a), y = get(b); return (x < y ? -1 : x > y ? 1 : a - b) * ui.sort.dir; });
    const pages = Math.max(1, Math.ceil(rows.length / PAGE)), page = ui.page = Math.min(ui.page, pages - 1), turn = (by) => () => { ui.page += by; again(); };
    if (!rows.length) return h('p.soft', null, 'No games match.');
    return [table([head('when', 'Played', '.l'), h('th.l', null, 'Mode'), head('map', 'Map', '.l'), head('change', 'ELO'), head('rating', 'Rating'), head('opp', 'Opponent'), head('rounds', 'Rounds'), 'HP left', ''], rows.slice(page * PAGE, page * PAGE + PAGE).map((i) => gameRow(app, i))),
      h('div.row.foot', null, pages > 1 ? [h('button.btn.small', { disabled: page === 0, onclick: turn(-1) }, 'Previous'), `Page ${page + 1} of ${pages}`, h('button.btn.small', { disabled: page === pages - 1, onclick: turn(1) }, 'Next')] : null, q ? many(rows.length, 'game') + ' found' : null)];
  });
  return h('div.grid', null, skippedCard(app), gapsCard(app), h('section.card', null,
    h('header', null, h('h2', null, many(app.ix.length, 'game')), h('div.row', null,
      h('input', { type: 'search', placeholder: 'Find by map or date', 'aria-label': 'Find by map or date', value: ui.search, oninput: (e) => { ui.search = e.target.value; ui.page = 0; list.again(); } }),
      h('button.btn', { onclick: () => editGame(app, null) }, 'Add a game'))), list.el));
}

function gameRow(app, i) {
  const { D } = app, g = D.games[i], url = linkFor(g), worked = (ok) => ({ title: ok ? null : 'Worked out from the ELO change', class: ok ? null : 'soft' });
  return h('tr', null, cells(h('td', null, day(g.date), g.time ? h('small', null, g.time) : null), h('td.l', null, modeTag(g.mode)), h('td.l', null, g.map || '–'), delta(g.change),
    h('td', worked(D.known[i]), int(D.after[i])), h('td', worked(g.opp !== null || Number.isNaN(D.opp[i])), int(D.opp[i])), int(g.rounds), g.hp === null ? '–' : `${int(g.hp)} – ${int(g.oppHp)}`,
    h('td', null, url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, 'Open') : null, ' ', h('button.btn.small', { onclick: () => editGame(app, g) }, 'Edit'))));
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
copyReport(app)));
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
  const g = game || { format: gap ? gap.b.format : app.filter.format, date: gap ? gap.b.date : localDate(new Date()), time: null, mode: app.modes[0], change: gap && Math.abs(gap.moved) <= 100 ? gap.moved : null, rating: gap ? gap.to : null, opp: null, map: null, rounds: null, hp: null, oppHp: null };
  const input = (name, label, type, props) => h('label', null, label, h('input', { name, type, value: g[name] ?? '', ...props }));
  const pick = (name, label, options) => h('label', null, label, h('select', { name }, options.map(([v, t]) => h('option', { value: v, selected: g[name] === v }, t))));
  const error = h('div.note.bad', { hidden: true, role: 'alert' });
  const form = h('form', { method: 'dialog', onsubmit: save }, h('h2', null, game ? 'Edit game' : 'Add a game'),
    !game && !gap ? linkBox() : null, gap ? h('p.soft', null, `Played between ${day(gap.a.date)} and ${day(gap.b.date)}. Set the mode, and the date if you know it. If more than one game is missing, enter the last one’s own numbers.`) : null, h('div.fields', null,
    pick('format', 'Type', Object.entries(FORMATS)), pick('mode', 'Mode', app.modes.map((m) => [m, m])), input('date', 'Date', 'date', { required: true }), input('time', 'Time', 'time'),
    input('change', 'ELO change (minus for a loss)', 'number', { required: true, min: -100, max: 100 }), input('rating', 'Rating after', 'number', { min: 1, max: 5000 }), input('opp', 'Opponent rating', 'number', { min: 1, max: 5000 }),
    input('map', 'Map', 'text', { maxlength: 80 }), input('rounds', 'Rounds', 'number', { min: 1, max: 50 }), input('hp', 'Your HP left', 'number', { min: 0 }), input('oppHp', 'Opponent HP left', 'number', { min: 0 })), game && game.r ? roundList(game.r) : null, error,
    h('div.row.between', null, h('div', null, game ? h('button.btn.danger', { type: 'button', onclick: remove }, 'Delete game') : null), h('div.row', null, h('button.btn', { type: 'button', onclick: () => box.close() }, 'Cancel'), h('button.btn.main', null, 'Save'))));
  const box = h('dialog', { onclose: () => box.remove() }, form);
  document.body.append(box);
  box.showModal();

  // the quick way: GeoGuessr's own data for the game behind a link
  function linkBox() {
    const field = h('input', { type: 'text', placeholder: 'https://www.geoguessr.com/team-duels/…/summary', 'aria-label': 'GeoGuessr link', style: { flex: 1, 'min-width': '220px' }, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); fetchIt(); } } });
    const button = h('button.btn.main', { type: 'button', onclick: fetchIt }, 'Get game');
    async function fetchIt() {
      const m = /(team-duels|duels)\/([A-Za-z0-9-]{6,64})/.exec(field.value);
      error.hidden = !!m;
      if (!m) { error.textContent = 'Paste the link of a duel or team duel, from the address bar of its summary page.'; return; }
      button.disabled = true; button.textContent = 'Reading…';
      const res = await chrome.runtime.sendMessage({ type: 'retry', id: m[2], format: m[1] === 'team-duels' ? 'team' : 'duels' }).catch(() => null);
      button.disabled = false; button.textContent = 'Get game';
      if (res && ['recorded', 'have', 'opened'].includes(res.status)) {
        box.close(); await app.refresh();
        toast(res.status === 'recorded' ? `Recorded ${res.label}: ${res.detail}` : res.status === 'have' ? 'This game was already saved.' : 'Reading it from its summary page. The result shows there in a few seconds.');
      } else { error.textContent = `Couldn’t read this game${res && res.reason ? ': ' + res.reason : ''}.`; error.hidden = false; }
    }
    return h('div', { style: { margin: '12px 0 4px' } }, h('p.soft', null, 'Paste its GeoGuessr link and everything is filled in for you, or type the details below.'), h('div.row', null, field, button));
  }

  async function save(e) {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    // with no clock time, a missing game goes right before the game that showed it was missing
    const between = gap && (gap.a.date === gap.b.date ? (gap.a.t + gap.b.t) / 2 : gap.b.t - 1);
    const moved = !game || v.date !== game.date || (v.time || null) !== game.time;
    const res = cleanGame({ id: game ? game.id : newId(), src: game ? game.src : 'manual', batch: game ? game.batch : null, r: game ? game.r : null, ...v, t: gap && v.date === gap.b.date && !v.time ? between : moved ? sortKey(v.date, v.time || null, game ? game.t % 60000 : 59000) : game.t });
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

const roundList = (rounds) => h('details', null, h('summary', null, `Round by round (${rounds.length})`), table([h('th.l', null, 'Round'), 'You', 'Opponent', 'Margin', 'HP after'], rounds.map(([mine, theirs, hp, opp], k) => h('tr', null, cells(String(k + 1), int(mine), int(theirs), delta(mine - theirs), hp === null || opp === null ? '–' : `${int(hp)} – ${int(opp)}`)))));
