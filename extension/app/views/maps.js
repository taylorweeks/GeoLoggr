// Maps: how you do on each, and whether new ones cost you.
import { h, int, pct, many, delta, modeTag, day, table, cells, card, live, sortHead } from '../ui.js';
import { breakdownCards, chip, elo, getMaps, range, scaleOf } from '../pieces.js';

const BY = { label: (r) => r.label.toLowerCase(), n: (r) => r.n, winRate: (r) => r.winRate, perGame: (r) => r.perGame, net: (r) => r.net, last: (r) => r.last };
export function maps(app) {
  const m = getMaps(app);
  if (!m.n) return card('', null, null, h('p.soft', null, 'None of these games has a map name. Games recorded by the extension include it.'));
  const ui = app.ui.maps || (app.ui.maps = { search: '', sort: { key: 'n', dir: -1 } }), max = scaleOf(m.rows, 10);
  const best = (r) => { const e = Object.entries(r.modes).filter(([, s]) => s.n >= 10); return e.length < 2 ? null : e.sort((a, b) => b[1].perGame - a[1].perGame)[0][0]; };
  const list = live((again) => {
    const get = BY[ui.sort.key], q = ui.search.toLowerCase(), head = sortHead(ui, again);
    const rows = m.rows.filter((r) => r.label.toLowerCase().includes(q)).sort((a, b) => (get(a) < get(b) ? -1 : get(a) > get(b) ? 1 : 0) * ui.sort.dir);
    return [table([head('label', 'Map', '.l'), head('n', 'Games'), head('winRate', 'Win %'), head('perGame', 'ELO / game'), head('net', 'Net ELO'), h('th.range', null, 'Compared with other maps'), h('th.l', null, 'Verdict'), h('th.l', { title: 'Needs 10 games in at least two modes on the map' }, 'Best mode so far'), head('last', 'Last played')],
      rows.slice(0, 200).map((r) => { const b = best(r); return h('tr', { class: r.verdict === 'few' ? 'few' : null }, cells(r.label, int(r.n), pct(r.winRate), delta(r.perGame, 1), delta(r.net), range(r, max, elo), h('td.l', null, chip(r)), h('td.l', null, b ? modeTag(b) : '–'), day(r.last))); })),
      h('p.foot', null, `Maps with fewer than ${app.settings.minGames} games are listed but not judged.${rows.length > 200 ? ' Showing the first 200.' : ''}${m.n < app.ix.length ? ` ${many(app.ix.length - m.n, 'older game has', 'older games have')} no map saved.` : ''}`)];
  });
  return h('div.grid', null,
    h('section.card', null, h('header', null, h('h2', null, many(m.rows.length, 'map')), m.rows.length > 5 ? h('input', { type: 'search', placeholder: 'Find a map', 'aria-label': 'Find a map', value: ui.search, oninput: (e) => { ui.search = e.target.value; list.again(); } }) : null), list.el),
    breakdownCards(app, (b) => b.group === 'Maps').cards.map((c) => c.el));
}
