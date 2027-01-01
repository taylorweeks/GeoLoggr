// The list of games, and games that weren't recorded.
import { FORMATS, linkFor } from '../../core/games.js';
import { editGame } from '../game-form.js';
import { copyReport } from '../pieces.js';
import { h, int, many, delta, modeTag, day, when, table, row, left, text, played, card, live, sortHead, toast } from '../ui.js';

const PAGE = 100;
export function games(app) {
  const { D } = app, ui = app.ui.games || (app.ui.games = { search: '', page: 0, sort: { key: 'when', dir: -1 } });
  const BY = { when: (i) => i, change: (i) => D.change[i], rating: (i) => D.after[i], opp: (i) => (Number.isNaN(D.opp[i]) ? -1 : D.opp[i]), map: (i) => (D.games[i].map || '').toLowerCase(), rounds: (i) => D.games[i].rounds ?? -1 };
  const list = live((again) => {
    const get = BY[ui.sort.key], q = ui.search.trim().toLowerCase(), head = sortHead(ui, again);
    const rows = app.ix.filter((i) => !q || (D.games[i].map || '').toLowerCase().includes(q) || D.games[i].date.includes(q)).sort((a, b) => { const x = get(a), y = get(b); return (x < y ? -1 : x > y ? 1 : a - b) * ui.sort.dir; });
    const pages = Math.max(1, Math.ceil(rows.length / PAGE)), page = ui.page = Math.min(ui.page, pages - 1), turn = (by) => () => { ui.page += by; again(); };
    if (!rows.length) return h('p.soft', null, 'No games match.');
    return [table([head('when', 'Played', '.l'), left('Mode'), head('map', 'Map', '.l'), head('change', 'ELO'), head('rating', 'Rating'), head('opp', 'Opponent'), head('rounds', 'Rounds'), 'HP left', ''], rows.slice(page * PAGE, page * PAGE + PAGE).map((i) => gameRow(app, i))),
      h('div.row.foot', null, pages > 1 ? [h('button.btn.small', { disabled: page === 0, onclick: turn(-1) }, 'Previous'), `Page ${page + 1} of ${pages}`, h('button.btn.small', { disabled: page === pages - 1, onclick: turn(1) }, 'Next')] : null, q ? many(rows.length, 'game') + ' found' : null)];
  });
  return h('div.grid', null, skippedCard(app), gapsCard(app), h('section.card', null,
    h('header', null, h('h2', null, many(app.ix.length, 'game')), h('div.row', null,
      h('input', { type: 'search', placeholder: 'Find by map or date', 'aria-label': 'Find by map or date', value: ui.search, oninput: (e) => { ui.search = e.target.value; ui.page = 0; list.again(); } }),
      h('button.btn', { onclick: () => editGame(app, null) }, 'Add a game'))), list.el));
}

function gameRow(app, i) {
  const { D } = app, g = D.games[i], url = linkFor(g), worked = (ok) => ({ title: ok ? null : 'Worked out from the ELO change', class: ok ? null : 'soft' });
  return row(played(g), text(modeTag(g.mode)), text(g.map || '–'), delta(g.change),
    h('td', worked(D.known[i]), int(D.after[i])), h('td', worked(g.opp !== null || Number.isNaN(D.opp[i])), int(D.opp[i])), int(g.rounds), g.hp === null ? '–' : `${int(g.hp)} – ${int(g.oppHp)}`,
    h('td', null, url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, 'Open') : null, ' ', h('button.btn.small', { onclick: () => editGame(app, g) }, 'Edit')));
}

function skippedCard(app) {
  if (!app.skipped.length) return null;
  const drop = async (id) => { const { skipped = [] } = await chrome.storage.local.get('skipped'); await chrome.storage.local.set({ skipped: skipped.filter((x) => x.id !== id) }); };
  const again = async (button, x) => {
    button.disabled = true; button.textContent = 'Reading…';
    const res = await chrome.runtime.sendMessage({ type: 'retry', id: x.id, format: x.format }).catch(() => null);
    if (res && ['have', 'recorded'].includes(res.status)) { await app.refresh(); toast(res.status === 'have' ? 'This game was already saved.' : `Recorded ${res.label}: ${res.detail}`); return; }
    button.disabled = false; button.textContent = 'Record now';
    toast(res && res.status === 'opened' ? 'Reading it from its summary page. The result shows there in a few seconds.' : `Couldn’t read this game${res && res.reason ? ': ' + res.reason : ''}`);
  };
  return card('', 'Not recorded', 'These games failed a check, so nothing was saved', table([left('When'), left('Type'), left('Why'), ''], app.skipped.slice().reverse().map((x) => row(when(x.at), text(FORMATS[x.format] || ''), h('td.l.wrap', null, x.reason), h('span.row', { style: { 'justify-content': 'flex-end' } },
      h('button.btn.small.main', { onclick: (e) => again(e.currentTarget, x) }, 'Record now'), h('button.btn.small', { onclick: () => drop(x.id) }, 'Dismiss'))))),
    h('p.foot', null, '“Record now” reads the game from GeoGuessr again, opening its summary page if it has to. Still stuck? ', copyReport(app)));
}

// The rating moved between two games with nothing recorded in between, so a game is missing there.
function gapsCard(app) {
  if (!app.gaps.length) return null;
  const at = (g) => [day(g.date), g.time].filter(Boolean).join(', ');
  const ignore = async (key) => {
    const { ignoredGaps = [] } = await chrome.storage.local.get('ignoredGaps');
    await chrome.storage.local.set({ ignoredGaps: [...ignoredGaps, key].slice(-500) });
  };
  return card('', 'Possible missing games', 'Your rating changed here, but no game was recorded', table([left('Type'), left('After'), left('Before'), 'Rating', 'Change', ''],
    app.gaps.slice().reverse().slice(0, 50).map((x) => row(FORMATS[x.b.format], text(at(x.a)), text(at(x.b)), `${int(x.from)} → ${int(x.to)}`, delta(x.moved),
      h('td', null, h('span.row', { style: { 'justify-content': 'flex-end', 'flex-wrap': 'nowrap' } }, h('button.btn.small.main', { onclick: () => editGame(app, null, x) }, 'Add it'), h('button.btn.small', { onclick: () => ignore(x.key) }, 'Ignore')))))),
    h('p.foot', null, 'Look for it in your GeoGuessr history between those two times. If you play on another computer, import its backup first: the game may be there.'));
}
