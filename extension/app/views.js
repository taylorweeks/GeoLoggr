// Overview, Progress, Breakdowns, Opponents and Maps.
import * as S from '../core/stats.js';
import { FORMATS } from '../core/games.js';
import { h, int, dec, pct, signed, many, delta, modeTag, day, month, table, cells, card } from './ui.js';
import { lineChart, barChart, ticks } from './charts.js';
import { editGame } from './games-view.js';

const num = (...c) => h('th.num', null, ...c);
const left = (...c) => h('th.l', null, ...c);
const upper = (s) => s[0].toUpperCase() + s.slice(1);

// ---------------------------------------------------------------- shared pieces
const WORDS = { clear: { up: '▲ Clearly better', down: '▼ Clearly worse' }, hint: { up: '△ Maybe better', down: '▽ Maybe worse' } };
function chip(r, words = WORDS) {
  const dir = r.diff > 0 ? 'up' : 'down';
  if (r.verdict === 'few') return h('span.chip.few', null, 'Too few games');
  if (r.verdict === 'none') return h('span.chip.none', null, words.none || 'No clear difference');
  return h('span.chip', { class: `${dir} ${r.verdict}`, title: r.needed ? `If this is real, it should be clear after about ${int(r.needed)} games in total` : null }, words[r.verdict][dir]);
}
// where the true difference probably lies, on a scale from −max to +max
function range(r, max, fmt) {
  if (r.p == null) return null;
  const at = (v) => 50 + 50 * Math.max(-1, Math.min(1, v / max));
  const dir = r.verdict === 'none' ? '' : r.diff > 0 ? 'up' : 'down';
  return h('div.span', { class: dir, role: 'img', title: `${fmt(r.diff)}, likely between ${fmt(r.lo)} and ${fmt(r.hi)}`, 'aria-label': `Difference ${fmt(r.diff)}, likely between ${fmt(r.lo)} and ${fmt(r.hi)}` },
    h('i'), h('b', { style: { left: at(r.lo) + '%', width: at(r.hi) - at(r.lo) + '%' } }), h('u', { style: { left: at(r.diff) + '%' } }));
}
// wide enough for every result that matters and nine in ten of the rest; a very uncertain row runs off the edge
// instead of squashing the others
const scaleOf = (rows, cap) => {
  const end = (r) => Math.max(Math.abs(r.lo), Math.abs(r.hi));
  const tested = rows.filter((r) => r.p != null), ends = tested.map(end).sort((a, b) => a - b);
  const wanted = Math.max(cap / 5, ends[Math.floor((ends.length - 1) * 0.9)] || 0);
  return Math.max(Math.min(cap, wanted), ...tested.filter((r) => r.verdict === 'clear' || r.verdict === 'hint').map(end));
};
const elo = (v) => signed(v, 1);

function compareTable(rows, max, first = '') {
  return table([left(first), num('Games'), num('Win %'), num('ELO / game'), h('th.range', { style: { 'text-align': 'center' } }, 'Compared with the rest'), h('th.says.l', null, 'Verdict')],
    rows.map((r) => h('tr', { class: r.verdict === 'few' ? 'few' : null }, cells(h('td', null, r.mode ? modeTag(r.mode) : r.label, r.note ? h('small', null, r.note) : null), int(r.n), pct(r.winRate), delta(r.perGame, 1), range(r, max, elo), h('td.l', null, chip(r))))), { class: 'compare' });
}
const getBreakdowns = (app) => app.memo('breakdowns', () => S.breakdowns(app.D, app.ix, app.settings));
const getMaps = (app) => app.memo('maps', () => S.maps(app.D, app.ix, app.settings));

const gameTip = (D, i) => {
  const g = D.games[i];
  return [h('b', null, int(D.after[i])), ' ', delta(g.change), h('div.soft', null, [day(g.date), g.time, g.mode, g.map].filter(Boolean).join(' · ')), D.known[i] ? null : h('div.soft', null, 'Rating worked out from ELO changes')].filter(Boolean);
};
// x axis either by game number or by date
function xAxis(app) {
  if (app.ui.byDate) return { x: (i) => app.D.games[i].t, xTicks: (lo, hi, n) => Array.from({ length: n }, (_, k) => lo + (hi - lo) * (k + 0.5) / n).map((x) => ({ x, label: new Date(x).toLocaleDateString([], { timeZone: 'UTC', ...(hi - lo > 200 * 86400000 ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' }) }) })) };
  return { x: (_, k) => k + 1, xTicks: (lo, hi, n) => ticks(lo, hi, n).filter((v) => v >= 1 && Number.isInteger(v)).map((x) => ({ x, label: int(x) })) };
}
const xSwitch = (app) => h('div.seg', { role: 'group', 'aria-label': 'Chart by' }, [['By game', false], ['By date', true]].map(([t, v]) => h('button', { 'aria-pressed': String(!!app.ui.byDate === v), onclick: () => { app.ui.byDate = v; app.render(); } }, t)));

function ratingChart(app) {
  const { D, ix } = app, { x, xTicks } = xAxis(app);
  return lineChart({ series: [{ name: 'Rating', color: 'var(--accent)', points: ix.map((i, k) => ({ x: x(i, k), y: D.after[i], i })) }], label: `Rating over ${many(ix.length, 'game')}`, height: 280, area: true,
    yFmt: int, xTicks, tip: (_, [hit]) => gameTip(D, hit.point.i), onpick: (p) => editGame(app, D.games[p.i]) });
}

// ---------------------------------------------------------------- overview
export function overview(app) {
  const { D, ix } = app;
  const s = S.summary(D, ix), run = S.streaks(D, ix), last = ix[ix.length - 1];
  const recent = S.summary(D, ix.slice(-50)), lvl = app.memo('level', () => S.level(D, ix));
  const peak = ix.reduce((b, i) => (D.after[i] > D.after[b] ? i : b), ix[0]);
  const tile = (label, value, sub) => h('div', null, h('div.label', null, label), h('div.value', null, value), h('div.sub', null, sub));
  const top = h('section.card.top', null,
    h('div', null, h('div.label', null, `${FORMATS[app.filter.format]} rating`), h('div.value.hero', null, int(D.after[last])), h('div.sub', null, D.after[last] >= D.after[peak] ? 'Your highest yet' : `Peak ${int(D.after[peak])}, ${day(D.games[peak].date)}`)),
    tile('Record', pct(s.winRate, 1), `${int(s.w)} won, ${int(s.l)} lost`),
    tile(`Last ${Math.min(50, ix.length)} games`, delta(recent.net), `${pct(recent.winRate)} won`),
    tile('Net ELO', delta(s.net), `${signed(s.perGame, 2)} a game`),
    tile('Streak', run.current > 0 ? many(run.current, 'win') : many(-run.current, 'loss', 'losses'), `Longest: ${run.bestW} won, ${run.bestL} lost`),
    tile('True level', lvl ? int(lvl.rating) : '–', lvl ? `Likely ${int(lvl.lo)} to ${int(lvl.hi)}` : 'Needs 30 games'));
  return h('div.grid', null, top,
    h('section.card.c8.fill', null, h('header', null, h('h2', null, 'Rating'), xSwitch(app)), ratingChart(app)),
    card('.c4.fill', 'What stands out', null, findingsList(app)),
    card('.c8', 'By mode', 'Is each mode gaining or losing you rating?', modeTable(app)),
    card('.c4', 'Last 20 games', null, lastGames(app)),
    card('', 'Recent sessions', null, sessionTable(app)));
}

function findingsList(app) {
  const b = getBreakdowns(app);
  const list = S.findings([...b.map((x) => x.rows), getMaps(app).rows]).slice(0, 4);
  const tested = b.flatMap((x) => x.rows).filter((r) => r.p != null).length;
  if (!tested) return h('p.soft', null, `Patterns need at least ${app.settings.minGames} games on each side of a comparison. Keep playing.`);
  if (!list.length) return [h('p', null, 'Nothing yet. Every difference in your games so far is small enough to be luck.'), h('p.soft', null, 'That’s a real answer: no mode, hour or habit is clearly costing you rating.')];
  return [h('ul.found', null, list.map((r) => h('li', null,
    r.verdict === 'hint' ? 'Maybe: ' : '', h('strong', null, r.verdict === 'hint' ? r.say : upper(r.say)), ' you do ', h('span', { class: r.diff > 0 ? 'pos' : 'neg' }, `${dec(Math.abs(r.diff))} ELO a game ${r.diff > 0 ? 'better' : 'worse'}`), ` than ${r.than || 'the rest of the time'}.`,
    h('div.soft', null, `Likely between ${signed(r.lo, 1)} and ${signed(r.hi, 1)}, from ${many(r.n, 'game')}`)))),
    h('p.foot', null, h('a', { href: '#breakdowns' }, 'See every comparison')),
    list.some((r) => r.verdict === 'hint') ? h('p.foot', null, '“Maybe” means it could still be luck. Don’t change anything over it yet.') : null];
}

const TREND = { clear: { up: '▲ Gaining', down: '▼ Losing' }, hint: { up: '△ Maybe gaining', down: '▽ Maybe losing' }, none: 'About even' };
function modeTable(app) {
  const rows = app.memo('byMode', () => S.byMode(app.D, app.ix, app.settings));
  return [table([left('Mode'), 'Games', 'Win %', h('th', { title: 'The win rate that keeps your rating flat in this mode, given what you gain and lose per game' }, 'Break-even'), 'ELO / game', 'Net ELO', 'Last 30', left('Verdict')],
    rows.map((r) => h('tr', { class: r.verdict === 'few' ? 'few' : null }, cells(modeTag(r.mode), int(r.n), pct(r.winRate, 1), pct(r.breakEven, 1), delta(r.perGame, 2), delta(r.net), delta(r.recent.net), h('td.l', null, chip(r, TREND)))))),
    h('p.foot', null, 'Break-even is the win rate that keeps your rating flat, given what you usually gain and lose.')];
}

function lastGames(app) {
  const { D } = app, ix = app.ix.slice(-20), max = Math.max(...ix.map((i) => Math.abs(D.change[i])));
  const s = S.summary(D, ix);
  return [h('div.run', { role: 'img', 'aria-label': `${s.w} won and ${s.l} lost` }, ix.map((i) => h('span', { class: D.win[i] ? 'w' : 'd', style: { '--h': 48 * Math.abs(D.change[i]) / max + '%' }, title: `${day(D.games[i].date)} · ${D.games[i].mode} · ${signed(D.change[i])}` }))),
    h('p.foot', null, `${s.w} won, ${s.l} lost, `, delta(s.net), ' ELO. Up is a win; height is the ELO change.')];
}

function sessionTable(app) {
  const { D } = app, list = app.memo('sessions', () => S.sessionList(D, app.ix)).slice(-8).reverse();
  return table([left('Session'), 'Games', 'Won', 'Lost', 'Win %', 'ELO', 'Rating after', left('Modes')], list.map((s) => h('tr', null, cells(
    h('td', null, day(s.date), s.time ? h('small', null, s.time) : null), int(s.n), int(s.w), int(s.l), pct(s.winRate), delta(s.net), int(D.after[s.ix[s.ix.length - 1]]),
    h('td.l', null, h('span.row', null, [...new Set(s.ix.map((i) => D.games[i].mode))].map(modeTag)))))));
}

// ---------------------------------------------------------------- progress
export function progress(app) {
  const { D, ix } = app, window = 50, { x, xTicks } = xAxis(app);
  const roll = S.rolling(D, ix, window), byMode = S.cumulativeByMode(D, ix), f = S.form(D, ix, app.settings);
  const ms = S.months(D, ix), rec = S.records(D, ix), dec_ = S.decay(D, ix);
  const modes = Object.keys(byMode);
  const color = (m) => `var(--${m.toLowerCase()})`;
  const formNote = !f ? `Needs ${window + app.settings.minGames} games to compare your form with before.`
    : `Your last ${window} games averaged ${signed(f.recent.perGame, 1)} ELO, against ${signed(f.before.perGame, 1)} in the ${f.before.n} before. ${f.verdict === 'clear' ? (f.diff > 0 ? 'That’s a real improvement, not just luck.' : 'That’s a real dip, not just bad luck.') : 'A gap that size is normal luck.'}`;
  return h('div.grid', null,
    h('section.card', null, h('header', null, h('h2', null, 'Rating'), xSwitch(app)), ratingChart(app)),
    card('.c6.fill', 'Form', `Average ELO per game over your last ${window} games, at each point`, roll.length > 1 ? lineChart({ series: [{ name: 'Form', color: 'var(--accent)', points: roll.map((p) => ({ x: x(p.i, p.k), y: p.v, i: p.i })) }], label: 'Average ELO per game, last 50 games', zero: true, yFmt: (v) => signed(v, 1), xTicks,
      tip: (_, [p]) => [h('b', null, signed(p.point.y, 1)), ' ELO a game', h('div.soft', null, `${window} games up to ${day(D.games[p.point.i].date)}`)] }) : null, h('p.foot', null, formNote)),
    card('.c6.fill', 'Net ELO by mode', 'Running total, all games in order', lineChart({ series: modes.map((m) => ({ name: m, color: color(m), points: byMode[m].map((p) => ({ x: p.k < 0 ? x(p.i, 0) : x(p.i, p.k), y: p.v })) })), label: 'Net ELO by mode', zero: true, yFmt: (v) => signed(v), xTicks,
      tip: (_, hits) => hits.map((q) => h('div', null, h('span.key', { style: { '--c': q.series.color } }), h('b', null, signed(q.point.y)), ' ', h('span.soft', null, q.series.name))) }), h('div.legend', null, modes.map((m) => h('span.mode', { class: m }, `${m} ${signed(byMode[m][byMode[m].length - 1].v)}`)))),
    card('.c8.fill', 'Month by month', 'Net ELO', barChart({ label: 'Net ELO by month', yFmt: (v) => signed(v), bars: ms.map((m) => ({ label: month(m.key, true), value: m.net, tip: () => [h('b', null, signed(m.net)), ' ELO', h('div.soft', null, `${month(m.key)}: ${many(m.n, 'game')}, ${pct(m.winRate)} won`)] })) }),
      h('details', null, h('summary', null, 'Show as a table'), table([left('Month'), 'Games', 'Win %', 'Net ELO', 'Rating at the end'], ms.slice().reverse().map((m) => h('tr', null, cells(month(m.key), int(m.n), pct(m.winRate), delta(m.net), int(m.end))))))),
    card('.c4.fill', 'Records', null, h('table', null, h('tbody', null, [
      ['Highest rating', day(D.games[rec.peak].date), int(D.after[rec.peak])],
      ['Best session', `${day(rec.bestSession.date)}, ${many(rec.bestSession.n, 'game')}`, delta(rec.bestSession.net)],
      ['Worst session', `${day(rec.worstSession.date)}, ${many(rec.worstSession.n, 'game')}`, delta(rec.worstSession.net)],
      ['Best month', month(rec.bestMonth.key), delta(rec.bestMonth.net)],
      rec.upset === null ? null : ['Biggest upset', day(D.games[rec.upset].date), `beat ${int(D.games[rec.upset].opp)}`],
      ['Longest win streak', '', int(rec.bestW)], ['Longest losing streak', '', int(rec.bestL)],
    ].filter(Boolean).map(([a, b, c]) => h('tr', null, h('td.wrap', null, a, b ? h('div.soft', null, b) : null), h('td', null, c)))))),
    dec_.some((r) => r.total > 0) ? card('', 'Rating lost while away', 'Duels ratings only: your rating when you stopped, minus your rating when you came back', table([left('Time away'), 'Times', 'Average lost', 'Most lost', 'Total lost'], dec_.map((r) => h('tr', null, cells(r.label, int(r.n), dec(r.avg), int(r.most), int(r.total)))))) : null);
}

// ---------------------------------------------------------------- breakdowns
export function breakdowns(app) {
  const list = getBreakdowns(app).filter((b) => b.rows.length > 1);
  const max = scaleOf(list.flatMap((b) => b.rows), 10);
  const groups = [...new Set(list.map((b) => b.group))];
  return [h('p.lead', null, `Each row is compared with the other games in its table, using ELO per game, which already allows for how strong your opponents were. The bar shows where the true difference probably lies (edge to edge is ${signed(-max, 1)} to ${signed(max, 1)}). If it reaches across the middle line, it could be luck.`),
    combinedCard(app),
    ...groups.flatMap((g) => [h('h3', null, g), h('div.grid', null, list.filter((b) => b.group === g).map((b) => card('', b.title, b.ask, compareTable(b.rows, max))))]),
    h('h3', null, 'How your matches go'), matchesCards(app)];
}

function combinedCard(app) {
  const m = app.memo('combined', () => S.combined(app.D, app.ix, app.settings));
  const title = 'All factors together', ask = 'Separates things that happen at the same time, like playing late and playing a long session';
  if (!m.rows) return card('', title, ask, h('p.soft', null, m.need ? `Needs ${m.need} games; you have ${int(m.n)} here.` : `Needs games from ${m.needSessions} sessions; you have ${int(m.sessions)} here.`));
  const max = scaleOf(m.rows, 10);
  return card('', title, ask, table([left('With everything else held equal'), num('Games'), num('ELO / game'), h('th.range', { style: { 'text-align': 'center' } }, 'Likely range'), h('th.says.l', null, 'Verdict')],
    m.rows.map((r) => h('tr', null, cells(r.label, int(r.n), delta(r.diff, 1), range(r, max, elo), h('td.l', null, chip(r))))), { class: 'compare' }));
}

function matchesCards(app) {
  const m = S.matches(app.D, app.ix, app.settings);
  const simple = (rows) => table([left(''), 'Games', 'Win %', 'ELO / game'], rows.map((r) => h('tr', null, cells(r.label, int(r.n), pct(r.winRate), delta(r.perGame, 1)))));
  if (!m.byMode.length) return h('div.grid', null, card('', null, null, h('p.soft', null, 'Fills in from games with rounds and HP, which are recorded automatically.')));
  return h('div.grid', null,
    m.length.length ? card('.c6.fill', 'Match length', null, simple(m.length)) : null, m.close.length ? card('.c6.fill', 'Close matches', null, simple(m.close)) : null,
    card('', 'By mode', 'Averages', table([left('Mode'), 'Games', 'Rounds', 'HP left when you win', 'Opponent’s HP when you lose', 'Close matches'], m.byMode.map((r) => h('tr', null, cells(modeTag(r.mode), int(r.n), dec(r.rounds), int(r.hpWin), int(r.hpLoss), pct(r.close))))),
      h('p.foot', null, 'These describe how matches ended. They’re results, not causes, so they get no verdict.')));
}

// ---------------------------------------------------------------- opponents
export function opponents(app) {
  const { D, ix } = app, o = app.memo('opponents', () => S.opponents(D, ix, app.settings)), lvl = app.memo('level', () => S.level(D, ix));
  const points = (v) => signed(v * 100, 0) + ' pts', max = scaleOf(o.rows, 0.25);
  const gap = lvl && lvl.now - lvl.rating;
  const said = !lvl ? null : lvl.now > lvl.hi ? 'Your rating is running above your level, so expect to give some back.' : lvl.now < lvl.lo ? 'Your rating is running below your level, so climbing is the likely direction.' : 'Your rating is about where your results say it should be.';
  return h('div.grid', null,
    card('', 'Your true level', 'The rating that best explains your recent results, given who you played', lvl ? [
      h('div.row', { style: { gap: '40px' } }, [['Likely level', int(lvl.rating)], ['Likely range', `${int(lvl.lo)} to ${int(lvl.hi)}`], ['Rating now', int(lvl.now)], ['Rating minus level', signed(gap)]].map(([a, b]) => h('div', null, h('div.soft', null, a), h('div.big', null, b)))),
      h('p', null, said), h('p.foot', null, `From your last ${many(lvl.n, 'game')} here.${lvl.guessed ? ` ${many(lvl.guessed, 'of them has', 'of them have')} no opponent rating, so those are assumed to be even matches.` : ''}`)]
      : h('p.soft', null, 'Needs at least 30 games, with both wins and losses.')),
    card('', 'Wins against expectation', 'How often you win, compared with what the two ratings predict', o.n ? [table([left('Opponent'), num('Games'), num('Win %'), num('Expected'), num('Extra wins'), h('th.range', { style: { 'text-align': 'center' } }, 'Above or below expected'), h('th.says.l', null, 'Verdict')],
      o.rows.map((r) => h('tr', { class: r.verdict === 'few' ? 'few' : null }, cells(h('td', null, r.total ? h('strong', null, r.label) : r.label, r.note ? h('small', null, r.note) : null), int(r.n), pct(r.winRate), pct(r.expected), delta(r.extra, 1), range(r, max, points), h('td.l', null, chip(r))))), { class: 'compare' }),
      o.n < ix.length ? h('p.foot', null, `${many(ix.length - o.n, 'game')} without an opponent rating ${ix.length - o.n === 1 ? 'is' : 'are'} left out.`) : null] : h('p.soft', null, 'None of these games has an opponent rating. Games recorded by the extension include it.')));
}

// ---------------------------------------------------------------- maps
export function maps(app) {
  const m = getMaps(app);
  if (!m.n) return card('', null, null, h('p.soft', null, 'None of these games has a map name. Games recorded by the extension include it.'));
  const sort = app.ui.mapSort || (app.ui.mapSort = { key: 'n', dir: -1 });
  const get = { label: (r) => r.label.toLowerCase(), n: (r) => r.n, winRate: (r) => r.winRate, perGame: (r) => r.perGame, net: (r) => r.net, last: (r) => r.last }[sort.key];
  const q = (app.ui.mapSearch || '').toLowerCase();
  const rows = m.rows.filter((r) => r.label.toLowerCase().includes(q)).sort((a, b) => (get(a) < get(b) ? -1 : get(a) > get(b) ? 1 : 0) * sort.dir);
  const head = (key, text, cls = '') => h('th' + cls, { 'aria-sort': sort.key === key ? (sort.dir > 0 ? 'ascending' : 'descending') : null }, h('button', { onclick: () => { app.ui.mapSort = { key, dir: sort.key === key ? -sort.dir : key === 'label' ? 1 : -1 }; app.render(); } }, text));
  const max = scaleOf(m.rows, 10);
  const best = (r) => { const e = Object.entries(r.modes).filter(([, s]) => s.n >= 10); return e.length < 2 ? null : e.sort((a, b) => b[1].perGame - a[1].perGame)[0]; };
  const body = h('div', null, table([head('label', 'Map', '.l'), head('n', 'Games'), head('winRate', 'Win %'), head('perGame', 'ELO / game'), head('net', 'Net ELO'), h('th.range', { style: { 'text-align': 'center' } }, 'Compared with other maps'), h('th.l', null, 'Verdict'), h('th.l', { title: 'Needs 10 games in at least two modes on the map' }, 'Best mode so far'), head('last', 'Last played')],
    rows.slice(0, 200).map((r) => { const b = best(r); return h('tr', { class: r.verdict === 'few' ? 'few' : null }, cells(r.label, int(r.n), pct(r.winRate), delta(r.perGame, 1), delta(r.net), range(r, max, elo), h('td.l', null, chip(r)), h('td.l', null, b ? modeTag(b[0]) : '–'), day(r.last))); })));
  const fam = getBreakdowns(app).find((b) => b.id === 'familiar');
  return h('div.grid', null,
    h('section.card', null, h('header', null, h('h2', null, many(m.rows.length, 'map')), h('input', { type: 'search', placeholder: 'Find a map', 'aria-label': 'Find a map', value: app.ui.mapSearch || '', id: 'mapSearch', oninput: (e) => { app.ui.mapSearch = e.target.value; app.render(); const n = document.getElementById('mapSearch'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); } })), body,
      h('p.foot', null, `Maps with fewer than ${app.settings.minGames} games are listed but not judged.${rows.length > 200 ? ' Showing the first 200.' : ''}`)),
    fam.rows.length > 1 ? card('', fam.title, fam.ask, compareTable(fam.rows, scaleOf(fam.rows, 10))) : null);
}
