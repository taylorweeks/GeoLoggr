// Outlook: what luck alone does to a rating, where yours may go next, and whether your streaks mean anything.
import * as S from '../../core/stats.js';
import { h, int, pct, many, table, cells, card } from '../ui.js';
import { getForecast, getNow, key, left, legend } from '../pieces.js';
import { columnChart, lineChart, ticks } from '../charts.js';

export function outlook(app) {
  const f = getForecast(app), now = getNow(app);
  if (!f) return card('', null, null, h('p.soft', null, 'Needs at least 30 games, with both wins and losses.'));
  return h('div.grid', null,
    card('.c8.fill', 'Your next 100 games', '2,000 simulations of you, playing the kind of opponents you usually get', lineChart({ label: 'Forecast of your rating', height: 320, yFmt: int, xTicks: (lo, hi, n) => ticks(lo, hi, n).map((x) => ({ x, label: x ? `+${x}` : 'Now' })),
      series: [{ name: 'Middle', color: 'var(--level)', bands: [['lo', 'hi'], ['q1', 'q3']], points: f.steps.filter((s) => s.g % 5 === 0).map((s) => ({ x: s.g, y: s.mid, ...s })) }],
      tip: ([{ point: p }]) => [h('b', null, p.g ? `${int(p.lo)}–${int(p.hi)}` : int(now)), h('div.soft', null, p.g ? `After ${many(p.g, 'game')}, 4 times in 5` : 'Now'), p.g ? h('div.soft', null, `Half the time ${int(p.q1)}–${int(p.q3)}`) : null].filter(Boolean) }),
      legend([['Half of the time in the dark band, 4 times in 5 in the light one', 'var(--level)']]),
      h('p.foot', null, 'It allows for your level drifting as much as it has before. Getting better, or a new partner, can beat it.')),
    card('.c4.fill', 'Will you reach it?', null, planner(app, f, now)),
    streakCards(app));
}

function planner(app, f, now) {
  const s = S.summary(app.D, app.ix), out = h('div'), peak = Math.max(...app.ix.map((i) => app.D.after[i]));
  const input = h('input', { type: 'number', min: 100, max: 5000, step: 10, value: app.ui.target ?? Math.ceil((now + 25) / 50) * 50, 'aria-label': 'Target rating', style: { width: '110px' }, oninput: draw });
  function draw() {
    const target = input.valueAsNumber;
    if (!(target >= 100 && target <= 5000)) { out.replaceChildren(h('p.soft', null, 'Type a rating.')); return; }
    app.ui.target = target;
    const need = s.breakEven + (target - now) / (50 * (s.gain + s.loss)), word = target >= now ? 'reach' : 'drop to';
    const chance = (p) => (p < 0.01 ? 'Under 1%' : p > 0.99 ? 'Over 99%' : pct(p));
    out.replaceChildren(table([left(`Chance you ${word} ${int(target)}`), ''], [25, 50, 100].map((g) => h('tr', null, cells(`Within ${g} games`, h('strong', null, chance(f.reach(target, g))))))),
      target > now ? h('p.foot', null, need < 0.95 ? `To get there in 50 games you’d need to win about ${pct(need)} of them. You usually win ${pct(s.winRate)}.` : 'That’s too far for 50 games.') : null);
  }
  draw();
  return [h('div.row', null, h('label.row', null, 'Target', input), h('button.btn.small', { onclick: () => { input.value = peak + 1; draw(); } }, 'New peak')), h('div', { style: { height: '10px' } }), out];
}

function streakCards(app) {
  const r = S.streakReport(app.D, app.ix);
  if (!r) return null;
  const say = { chance: 'Your streaks look just like luck. A bad run doesn’t mean the next game is lost, and a good one doesn’t mean you’re hot.',
    streaky: 'Your results are streakier than luck: wins tend to follow wins, and losses follow losses.', alternating: 'You bounce back more than luck would: wins and losses alternate more than expected.' };
  const chart = (side, name, color) => card('.c6.fill', `${name} streaks`, 'Yours beside what luck alone would give', columnChart({ label: `${name} streaks by length`, yFmt: int, groups: side.real.map((n, k) => ({ label: k === side.real.length - 1 ? `${k + 1}+` : String(k + 1), values: [{ v: n, color }, { v: side.luck[k], color: 'var(--quiet)' }],
    tip: () => [h('b', null, `${k + 1}${k === side.real.length - 1 ? ' or more' : ''} in a row`), h('div', null, key(color), `You: ${many(n, 'time')}`), h('div', null, key('var(--quiet)'), `Luck: about ${int(side.luck[k])}`)] })) }), legend([['You', color], ['Luck alone', 'var(--quiet)']]));
  return [h('section.card', null, h('h2', null, 'Do your streaks mean anything?'), h('p', { style: { 'margin-bottom': 0 } }, say[r.verdict])), chart(r.wins, 'Winning', 'var(--good-mark)'), chart(r.losses, 'Losing', 'var(--bad-mark)')];
}
