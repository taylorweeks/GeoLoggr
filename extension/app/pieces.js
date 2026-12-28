// Pieces used on more than one page.
import * as S from '../core/stats.js';
import { h, int, pct, signed, delta, modeTag, day, table, cells, card, toast } from './ui.js';
import { lineChart, ticks } from './charts.js';
import { editGame } from './views/games.js';

export const left = (...c) => h('th.l', null, ...c);
const num = (...c) => h('th.num', null, ...c);
const middle = (...c) => h('th.range', null, ...c);
export const elo = (v) => signed(v, 1);

// ---------------------------------------------------------------- results shared between pages, each worked out once
export const getLevel = (app) => app.memo('level', () => S.level(app.D, app.ix));
export const getBreakdowns = (app) => app.memo('breakdowns', () => S.breakdowns(app.D, app.ix, app.settings));
export const getMaps = (app) => app.memo('maps', () => S.maps(app.D, app.ix, app.settings));
export const getSessions = (app) => app.memo('sessions', () => S.sessionReport(app.D, app.ix));
export const getNow = (app) => S.ratingNow(app.D, app.ix, app.hidden);
export const getForecast = (app) => app.memo('forecast', () => S.forecast(app.D, app.ix, getNow(app), getLevel(app)));

// ---------------------------------------------------------------- verdicts and ranges
const WORDS = { clear: { up: '▲ Clearly better', down: '▼ Clearly worse' }, hint: { up: '△ Maybe better', down: '▽ Maybe worse' } };
export function chip(r, words = WORDS) {
  const dir = r.diff > 0 ? 'up' : 'down';
  if (r.verdict === 'few') return h('span.chip.few', null, 'Too few games');
  if (r.verdict === 'none') return h('span.chip.none', null, words.none || 'No clear difference');
  return h('span.chip', { class: `${dir} ${r.verdict}`, title: r.needed ? `If this is real, it should be clear after about ${int(r.needed)} games in total` : null }, words[r.verdict][dir]);
}
// where the true difference probably lies, on a scale from −max to +max
export function range(r, max, fmt) {
  if (r.lo == null || r.verdict === 'few') return null;
  const at = (v) => 50 + 50 * Math.max(-1, Math.min(1, v / max));
  const dir = r.verdict === 'none' ? '' : r.diff > 0 ? 'up' : 'down', text = `${fmt(r.diff)}, likely between ${fmt(r.lo)} and ${fmt(r.hi)}`;
  return h('div.span', { class: dir, role: 'img', title: text, 'aria-label': `Difference ${text}` },
    h('i'), h('b', { style: { left: at(r.lo) + '%', width: at(r.hi) - at(r.lo) + '%' } }), h('u', { style: { left: at(r.diff) + '%' } }));
}
// wide enough for every result that matters and nine in ten of the rest; a very uncertain row runs off the edge
// instead of squashing the others
export function scaleOf(rows, cap) {
  const end = (r) => Math.max(Math.abs(r.lo), Math.abs(r.hi));
  const tested = rows.filter((r) => r.p != null), ends = tested.map(end).sort((a, b) => a - b);
  const wanted = Math.max(cap / 5, ends[Math.floor((ends.length - 1) * 0.9)] || 0);
  return Math.max(Math.min(cap, wanted), ...tested.filter((r) => r.verdict === 'clear' || r.verdict === 'hint').map(end));
}

// Every "is this group different?" table: label, numbers, range, verdict.
// columns: [[heading, row → cell], …] between the label and the range
export function verdictTable({ first, columns, rows, max, fmt = elo, rangeTitle = 'Compared with the rest', words, label = (r) => [r.mode ? modeTag(r.mode) : r.total ? h('strong', null, r.label) : r.label, r.note ? h('small', null, r.note) : null] }) {
  return table([left(first || ''), ...columns.map(([t]) => num(t)), middle(rangeTitle), h('th.says.l', null, 'Verdict')],
    rows.map((r) => h('tr', { class: r.verdict === 'few' ? 'few' : null }, h('td', null, label(r)), cells(...columns.map(([, get]) => get(r))), h('td', null, range(r, max, fmt)), h('td.l', null, chip(r, words)))), { class: 'compare' });
}
const USUAL = [['Games', (r) => int(r.n)], ['Win %', (r) => pct(r.winRate)], ['ELO / game', (r) => delta(r.perGame, 1)]];
const breakdownCard = (b, max) => card('', b.title, b.ask, verdictTable({ columns: USUAL, rows: b.rows, max }));

// The cards for some of the comparisons, all drawn to one scale. Without a second group there is nothing to compare.
export function breakdownCards(app, wanted) {
  const list = getBreakdowns(app).filter((b) => b.rows.length > 1 && wanted(b));
  const max = scaleOf(list.flatMap((b) => b.rows), 10);
  return { max, cards: list.map((b) => ({ group: b.group, el: breakdownCard(b, max) })) };
}
export const HOW_TO_READ = (max) => `Each row is compared with the other games in its table, by ELO per game, corrected for how strong your opponents were and how strong you were at the time. The bar shows where the true difference probably lies (edge to edge is ${signed(-max, 1)} to ${signed(max, 1)}). If it reaches across the middle line, it could be luck.`;

// ---------------------------------------------------------------- charts over a player's history
const gameTip = (D, i) => {
  const g = D.games[i];
  return [h('b', null, int(D.after[i])), ' ', delta(g.change), h('div.soft', null, [day(g.date), g.time, g.mode, g.map].filter(Boolean).join(' · ')), D.known[i] ? null : h('div.soft', null, 'Rating worked out from ELO changes')].filter(Boolean);
};
export const wholeTicks = (lo, hi, n) => ticks(lo, hi, n).filter((v) => v >= 1 && Number.isInteger(v)).map((x) => ({ x, label: int(x) }));
// x axis either by game number or by date
export function xAxis(app) {
  if (!app.ui.byDate) return { x: (_, k) => k + 1, xTicks: wholeTicks };
  const label = (x, wide) => new Date(x).toLocaleDateString([], { timeZone: 'UTC', ...(wide ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' }) });
  return { x: (i) => app.D.games[i].t, xTicks: (lo, hi, n) => Array.from({ length: n }, (_, k) => lo + (hi - lo) * (k + 0.5) / n).map((x) => ({ x, label: label(x, hi - lo > 200 * 86400000) })) };
}
export const xSwitch = (app) => h('div.seg', { role: 'group', 'aria-label': 'Chart by' }, [['By game', false], ['By date', true]].map(([t, v]) => h('button', { 'aria-pressed': String(!!app.ui.byDate === v), onclick: () => { app.ui.byDate = v; app.render(); } }, t)));

// The rating, and on request the true level behind it.
export function ratingChart(app, { level = false, height = 280 } = {}) {
  const { D, ix } = app, { x, xTicks } = xAxis(app), lvl = level ? getLevel(app) : null;
  const series = [{ name: 'Rating', color: 'var(--chart)', area: !lvl, points: ix.map((i, k) => ({ x: x(i, k), y: D.after[i], i })) }];
  if (lvl) series.push({ name: 'True level', color: 'var(--level)', band: true, points: ix.map((i, k) => ({ x: x(i, k), y: lvl.path[k], lo: lvl.path[k] - 1.96 * lvl.pathSe[k], hi: lvl.path[k] + 1.96 * lvl.pathSe[k] })) });
  return [lineChart({ series, label: `Rating over ${ix.length} games`, height, yFmt: int, xTicks, onpick: (p) => editGame(app, D.games[p.i]),
    tip: ([a, b]) => [...gameTip(D, a.point.i), b ? h('div', null, key('var(--level)'), `Level ${int(b.point.y)} `, h('span.soft', null, `(${int(b.point.lo)}–${int(b.point.hi)})`)) : null].filter(Boolean) }),
    lvl ? legend([['Rating', 'var(--chart)'], ['True level and its likely range', 'var(--level)']]) : null];
}
export const key = (color) => h('span.key', { style: { '--c': color } });
export const legend = (items) => h('div.legend', null, items.map(([text, color]) => h('span.mode', { style: { '--c': color } }, text)));
export const tile = (label, value, sub, cls = '') => h('div', null, h('div.label', null, label), h('div.value' + cls, null, value), h('div.sub', null, sub));

export function sessionTable(app, list) {
  const { D } = app;
  return table([left('Session'), 'Games', 'Won', 'Lost', 'Win %', 'ELO', 'Rating after', left('Modes')], list.map((s) => h('tr', null, cells(
    h('td', null, day(s.date), s.time ? h('small', null, s.time) : null), int(s.n), int(s.w), int(s.l), pct(s.winRate), delta(s.net), int(D.after[s.ix[s.ix.length - 1]]),
    h('td.l', null, h('span.row', null, [...new Set(s.ix.map((i) => D.games[i].mode))].map(modeTag)))))));
}

// What the last attempt to read a game saw, to paste into a problem report.
export const copyReport = (app) => h('button.btn.small', { onclick: async () => {
  const { lastTry = null, lastSeen = null } = await chrome.storage.local.get(['lastTry', 'lastSeen']);
  const report = { version: chrome.runtime.getManifest().version, browser: navigator.userAgent, notRecorded: app.skipped.slice(-3), lastTry, lastSeen };
  try { await navigator.clipboard.writeText(JSON.stringify(report, null, 1)); toast('Report copied. It holds game details, but no names.'); } catch (_) { toast('Couldn’t copy. Click the page first, then try again.'); }
} }, 'Copy report');
