// Progress: how the rating, the level behind it and your form have moved over time.
import * as S from '../../core/stats.js';
import { h, int, dec, pct, signed, many, delta, day, month, table, cells, card, showTip, hideTip } from '../ui.js';
import { getLevel, key, left, legend, ratingChart, xAxis, xSwitch } from '../pieces.js';
import { columnChart, lineChart } from '../charts.js';

const WINDOW = 50;
export function progress(app) {
  const { D, ix } = app, lvl = getLevel(app), sw = S.swings(D, ix), away = S.decay(D, ix);
  return h('div.grid', null,
    h('section.card', null, h('header', null, h('h2', null, 'Rating and true level'), xSwitch(app)), ratingChart(app, { level: true, height: 320 }),
      lvl ? h('p.foot', null, 'The level is what your results say you’re worth, with the luck smoothed out. When the rating strays far from it, it usually comes back.') : null),
    formCard(app), modesCard(app), calendarCard(app), monthsCard(app), recordsCard(app),
    swingCard(app, 'Biggest climbs', sw.climbs), swingCard(app, 'Biggest falls', sw.falls),
    away.some((r) => r.total > 0) ? card('', 'Rating lost while away', 'Duels ratings only: your rating when you stopped, minus your rating when you came back',
      table([left('Time away'), 'Times', 'Average lost', 'Most lost', 'Total lost'], away.map((r) => h('tr', null, cells(r.label, int(r.n), dec(r.avg), int(r.most), int(r.total)))))) : null);
}

function formCard(app) {
  const { D, ix } = app, { x, xTicks } = xAxis(app), roll = S.rolling(D, ix, WINDOW), f = S.form(D, ix, app.settings);
  const note = !f ? `Needs ${WINDOW + app.settings.minGames} games to compare your form with before.`
    : `Your last ${WINDOW} games averaged ${signed(f.recent.perGame, 1)} ELO, against ${signed(f.before.perGame, 1)} in the ${f.before.n} before. ${f.verdict !== 'clear' ? 'A gap that size is normal luck.' : f.diff > 0 ? 'That’s a real improvement, not just luck.' : 'That’s a real dip, not just bad luck.'}`;
  return card('.c6.fill', 'Form', `Average ELO a game, last ${WINDOW} games`, roll.length > 1 ? lineChart({ series: [{ name: 'Form', color: 'var(--chart)', points: roll.map((p) => ({ x: x(p.i, p.k), y: p.v, i: p.i })) }], label: `Average ELO per game over the last ${WINDOW} games`, range: [0, 0], yFmt: (v) => signed(v, 1), xTicks,
    tip: ([p]) => [h('b', null, signed(p.point.y, 1)), ' ELO a game', h('div.soft', null, `${WINDOW} games up to ${day(D.games[p.point.i].date)}`)] }) : null, h('p.foot', null, note));
}

function modesCard(app) {
  const { D, ix } = app, { x, xTicks } = xAxis(app), all = S.cumulativeByMode(D, ix);
  const series = app.modes.filter((m) => all[m]).map((m) => ({ name: m, color: `var(--${m.toLowerCase()})`, points: all[m].map((p) => ({ x: x(p.i, Math.max(0, p.k)), y: p.v })) }));
  return card('.c6.fill', 'Net ELO by mode', 'Running total', lineChart({ series, label: 'Net ELO by mode', range: [0, 0], yFmt: (v) => signed(v), xTicks,
    tip: (hits) => hits.map((q) => h('div', null, key(q.series.color), h('b', null, signed(q.point.y)), ' ', h('span.soft', null, q.series.name))) }),
    legend(series.map((s) => [`${s.name} ${signed(s.points[s.points.length - 1].y)}`, s.color])));
}

// One square a day. Green won rating, red lost it (with a dot, so it doesn't rest on colour), stronger for bigger days.
function calendarCard(app) {
  const days = S.days(app.D, app.ix), DAY = 86400000, weeks = 53;
  const first = Date.parse(app.D.games[app.ix[0]].date), last = Date.parse(app.D.games[app.ix[app.ix.length - 1]].date);
  const monday = (t) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
  let end = monday(last);
  const body = h('div'), iso = (t) => new Date(t).toISOString().slice(0, 10);
  const draw = () => {
    const start = end - (weeks - 1) * 7 * DAY, months = [], cellsOut = [];
    let shown = 0, active = 0;
    for (let w = 0; w < weeks; w++) {
      const t = start + w * 7 * DAY, d = new Date(t);
      if (d.getUTCDate() <= 7) months.push(h('span', { style: { 'grid-column': w + 1 } }, d.toLocaleDateString([], { month: 'short', timeZone: 'UTC' })));
      for (let k = 0; k < 7; k++) {
        const date = iso(t + k * DAY), s = days.get(date);
        if (s) { shown += s.n; active++; }
        const size = !s ? 0 : Math.abs(s.net) >= 50 ? 3 : Math.abs(s.net) >= 20 ? 2 : 1;
        cellsOut.push(h('i', s ? { class: `${s.net >= 0 ? 'won' : 'lost'} s${size}`, onpointerenter: (e) => { const r = e.target.getBoundingClientRect(); showTip(r.right, r.top, [h('b', null, signed(s.net)), ' ELO', h('div.soft', null, `${day(date)}: ${many(s.n, 'game')}, ${s.w}–${s.l}`)]); }, onpointerleave: hideTip } : null));
      }
    }
    const move = (by) => () => { end += by * weeks * 7 * DAY; draw(); };
    body.replaceChildren(h('div.scroll', null, h('div.calendar', null, h('div.cal-months', null, months), h('div.cal-days', null, ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].map((t) => h('span', null, t))), h('div.cal-cells', { role: 'img', 'aria-label': `${shown} games on ${active} days` }, cellsOut))),
      h('div.row.between.foot', null, h('div.legend', { style: { margin: 0 } }, h('span.swatch', null, h('i.lost.s3'), 'Lost rating'), h('span.swatch', null, h('i.won.s3'), 'Won rating'), h('span', null, `${many(shown, 'game')} on ${many(active, 'day')}`)),
        first < start || end < monday(last) ? h('div.row', null, h('button.btn.small', { disabled: first >= start, onclick: move(-1) }, 'Earlier'), h('button.btn.small', { disabled: end >= monday(last), onclick: move(1) }, 'Later')) : null));
  };
  draw();
  return card('', 'Day by day', 'Net ELO each day you played; stronger colour, bigger day', body);
}

function monthsCard(app) {
  const ms = S.months(app.D, app.ix);
  return card('.c8.fill', 'Month by month', 'Net ELO', columnChart({ label: 'Net ELO by month', height: 330, yFmt: (v) => signed(v), groups: ms.map((m) => ({ label: month(m.key, true), values: [{ v: m.net, color: m.net >= 0 ? 'var(--good-mark)' : 'var(--bad-mark)' }],
    tip: () => [h('b', null, signed(m.net)), ' ELO', h('div.soft', null, `${month(m.key)}: ${many(m.n, 'game')}, ${pct(m.winRate)} won`)] })) }),
    h('details', null, h('summary', null, 'Show as a table'), table([left('Month'), 'Games', 'Win %', 'Net ELO', 'Rating at the end'], ms.slice().reverse().map((m) => h('tr', null, cells(month(m.key), int(m.n), pct(m.winRate), delta(m.net), int(m.end)))))));
}

function recordsCard(app) {
  const { D, ix } = app, r = S.records(D, ix), session = (s) => `${day(s.date)}, ${many(s.n, 'game')}`;
  const rows = [['Highest rating', day(D.games[r.peak].date), int(D.after[r.peak])], ['Best session', session(r.bestSession), delta(r.bestSession.net)], ['Worst session', session(r.worstSession), delta(r.worstSession.net)],
    ['Best month', month(r.bestMonth.key), delta(r.bestMonth.net)], r.upset === null ? null : ['Biggest upset', `${day(D.games[r.upset].date)}, as a ${int(D.before[r.upset])}`, `beat ${int(D.opp[r.upset])}`],
    ['Longest win streak', '', int(r.bestW)], ['Longest losing streak', '', int(r.bestL)]].filter(Boolean);
  return card('.c4.fill', 'Records', null, h('table', null, h('tbody', null, rows.map(([a, b, c]) => h('tr', null, h('td.wrap', null, a, b ? h('div.soft', null, b) : null), h('td', null, c))))));
}

function swingCard(app, title, list) {
  const { D } = app;
  return list.length ? card('.c6.fill', title, null, table([left('When'), 'Rating', 'Change', 'Games', 'Win %'], list.map((x) => h('tr', null, cells(
    `${day(D.games[x.first].date)} – ${day(D.games[x.last].date)}`, `${int(x.from)} → ${int(x.to)}`, delta(x.to - x.from), int(x.n), pct(x.winRate)))))) : null;
}
