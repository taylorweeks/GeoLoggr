// Sessions: how a sitting usually goes, from the first game to the last.
import * as S from '../../core/stats.js';
import { h, int, dec, pct, signed, many, card } from '../ui.js';
import { HOW_TO_READ, breakdownCards, getSessions, tile, wholeTicks } from '../pieces.js';
import { columnChart, lineChart } from '../charts.js';

export function sessions(app) {
  const s = getSessions(app), { max, cards } = breakdownCards(app, (b) => b.group === 'Sessions');
  const losses = 1 - s.endWin;
  return h('div.grid', null,
    h('section.card.top.four', null,
      tile('Sessions', int(s.list.length), `${dec(s.length)} games on average`),
      tile('Ended up', s.real.length ? pct(s.up) : '–', 'of sessions with 3+ games'),
      tile('Typical result', s.real.length ? `±${int(s.size)}` : '–', 'ELO, up or down'),
      tile('Stopped after a loss', s.real.length ? pct(losses) : '–', `You lose ${pct(1 - s.winRate)} of all games`)),
    s.real.length >= 15 && losses > 0.65 ? h('section.card', null, h('p', { style: { margin: 0 } }, h('strong', null, 'You nearly always stop on a loss. '),
      'That alone doesn’t cost you rating. But it makes sessions feel worse than they were, because the last thing you remember is losing.')) : null,
    card('.c6.fill', 'ELO by game of the session', 'Average for your 1st game, 2nd game, and so on', s.curve.length > 2 ? [lineChart({ label: 'Average ELO by game of the session', range: [0, 0], yFmt: (v) => signed(v), xTicks: wholeTicks,
      series: [{ name: 'Average', color: 'var(--chart)', marks: true, points: s.curve.map((c) => ({ x: c.k, y: c.y, lo: c.lo, hi: c.hi, c })) }],
      tip: ([{ point: { c } }]) => [h('b', null, signed(c.y, 1)), ' ELO', h('div.soft', null, `Game ${c.k}: ${many(c.n, 'session')}, ${pct(c.winRate)} won`), h('div.soft', null, `Likely ${signed(c.lo, 1)} to ${signed(c.hi, 1)}`)] }),
      h('p.foot', null, 'The lines show the likely range. Where they cross zero, that game is no better or worse than even.')] : h('p.soft', null, 'Needs more sessions.')),
    card('.c6.fill', 'How sessions end', 'Net ELO, sessions with 3+ games', s.real.length >= 5 ? [columnChart({ label: 'Sessions by net ELO', height: 260, yFmt: int, groups: S.sessionResults(s.real).map((b) => ({
      label: b.open === 'low' ? `<−${-b.to}` : b.open === 'high' ? `${b.from}+` : signed(b.from), values: [{ v: b.n, color: b.from >= 0 ? 'var(--good-mark)' : 'var(--bad-mark)' }],
      tip: () => [h('b', null, int(b.n)), b.n === 1 ? ' session' : ' sessions', h('div.soft', null, b.open === 'low' ? `lost more than ${-b.to}` : b.open === 'high' ? `won ${b.from} or more` : `${signed(b.from)} to ${signed(b.to - 1)}`)] })) }),
      h('p.foot', null, 'How many sessions finished at each result, in steps of 25. Big wins and big losses are both rare.')] : h('p.soft', null, 'Needs more sessions.')),
    cards.length ? h('p.lead', null, HOW_TO_READ(max)) : null, cards.map((c) => c.el));
}
