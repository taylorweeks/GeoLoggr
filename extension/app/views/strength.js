// Strength: your true level, and how you do against weaker and stronger opponents.
import * as S from '../../core/stats.js';
import { h, int, pct, signed, many, delta, modeTag, table, cells, card } from '../ui.js';
import { getLevel, getNow, left, legend, range, scaleOf, verdictTable } from '../pieces.js';
import { columnChart, lineChart, ticks } from '../charts.js';

export function strength(app) {
  const o = app.memo('opponents', () => S.opponents(app.D, app.ix, app.settings));
  const points = (v) => signed(v * 100) + ' pts';
  return h('div.grid', null, levelCard(app), curveCard(app), bandsCard(app),
    card('', 'Wins against expectation', 'How often you win, compared with what the two ratings predict', o.n ? [
      verdictTable({ first: 'Opponent', columns: [['Games', (r) => int(r.n)], ['Win %', (r) => pct(r.winRate)], ['Expected', (r) => pct(r.expected)], ['Extra wins', (r) => delta(r.extra, 1)]], rows: o.rows, max: scaleOf(o.rows, 0.25), fmt: points, rangeTitle: 'Above or below expected' }),
      o.workedOut ? h('p.foot', null, `${many(o.workedOut, 'game')} had no opponent rating saved, so it’s worked out from the ELO change. Your fully recorded games confirm GeoGuessr’s formula (K = ${app.D.k}), so this is usually within about 10 points.`) : null] : noOpponents()));
}
const noOpponents = () => h('p.soft', null, 'Needs games with an opponent rating. Games recorded by the extension include it.');

function levelCard(app) {
  const lvl = getLevel(app), now = getNow(app), modes = S.levelByMode(app.D, app.ix, lvl);
  if (!lvl) return card('', 'Your true level', null, h('p.soft', null, 'Needs at least 30 games.'));
  const said = now > lvl.hi ? 'Your rating is above your level, so expect to give some back.' : now < lvl.lo ? 'Your rating is below your level, so climbing is the likely direction.' : 'Your rating is about where your results say it should be.';
  const max = Math.max(50, ...modes.map((m) => Math.max(Math.abs(m.lo), Math.abs(m.hi))));
  return [card(modes.length > 1 ? '.c6.fill' : '', 'Your true level', 'What your results say you’re worth', h('div.figures', null, [['Likely level', int(lvl.rating)], ['Likely range', `${int(lvl.lo)}–${int(lvl.hi)}`], ['Rating now', int(now)], ['Rating minus level', signed(now - lvl.rating)]].map(([a, b]) => h('div', null, h('div.soft', null, a), h('div.big', null, b)))),
    h('p', null, said), h('p.foot', null, 'Every result counts, recent ones most, and beating a strong opponent counts for more. How fast old games fade is learned from how much your own level has moved.', lvl.sharpened ? ` Round scores from ${many(lvl.sharpened, 'game')} make it sharper.` : '', lvl.guessed ? ` ${many(lvl.guessed, 'game has', 'games have')} no opponent rating and are treated as even matches.` : '')),
    modes.length > 1 ? card('.c6.fill', 'Level by mode', 'Against your overall level at the time', table([left('Mode'), 'Games', 'Level now', h('th.range', null, 'Above or below overall')], modes.map((m) => h('tr', null, cells(modeTag(m.mode), int(m.n), int(m.rating), range({ ...m, diff: m.off, verdict: m.lo > 0 || m.hi < 0 ? 'clear' : 'none' }, max, (v) => signed(v)))))),
      h('p.foot', null, modes.every((m) => m.lo <= 0 && m.hi >= 0) ? 'Every range reaches the middle, so you’re about equally strong in all of them.' : 'A bar that doesn’t reach the middle means a real difference.')) : null];
}

function curveCard(app) {
  const c = S.winCurve(app.D, app.ix);
  if (c.length < 3) return card('.c7.fill', 'Win chance by opponent', null, noOpponents());
  const percent = (v) => pct(v), expected = [];
  for (let g = Math.floor(c[0].gap / 25) * 25; g <= c[c.length - 1].gap + 25; g += 25) expected.push({ x: g, y: S.expectedScore(0, g) });
  return card('.c7.fill', 'Win chance by opponent', 'How much stronger or weaker they were', lineChart({ label: 'Win rate by opponent strength', height: 280, range: [0, 1], yFmt: percent, xTicks: (lo, hi, n) => ticks(lo, hi, n).map((x) => ({ x, label: signed(x) })),
    series: [{ name: 'You', color: 'var(--chart)', marks: true, points: c.map((b) => ({ x: b.gap, y: b.rate, lo: b.lo, hi: b.hi, b })) }, { name: 'Expected', color: 'var(--soft)', dash: true, points: expected }],
    tip: ([a]) => { const b = a.point.b; return b ? [h('b', null, pct(b.rate)), ' won', h('div.soft', null, `${many(b.n, 'game')} against opponents ${Math.abs(b.gap) < 25 ? 'about even with you' : `about ${int(Math.abs(b.gap))} ${b.gap > 0 ? 'stronger' : 'weaker'}`}`), h('div.soft', null, `Ratings predict ${pct(b.expected)}`)] : [h('b', null, pct(a.point.y)), ' expected']; } }),
    legend([['Your win rate, with its likely range', 'var(--chart)'], ['What the ratings predict', 'var(--soft)']]));
}

function bandsCard(app) {
  const b = S.ratingBands(app.D, app.ix);
  if (b.length < 3) return null;
  return card('.c5.fill', 'ELO by your own rating', 'Average a game while you were rated there', columnChart({ label: 'Average ELO per game by your rating at the time', height: 280, yFmt: (v) => signed(v), groups: b.map((x) => ({ label: String(x.from), values: [{ v: x.perGame, color: x.perGame >= 0 ? 'var(--good-mark)' : 'var(--bad-mark)' }],
    tip: () => [h('b', null, signed(x.perGame, 1)), ' ELO a game', h('div.soft', null, `Rated ${x.from}–${x.to}: ${many(x.n, 'game')}, ${pct(x.winRate)} won`)] })) }),
    h('p.foot', null, 'Expect more green below your level and more red above it. That’s what keeps a rating near its level.'));
}
