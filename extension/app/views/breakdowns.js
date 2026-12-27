// Breakdowns: every comparison that isn't about sessions, all of them at once, and how matches end.
import * as S from '../../core/stats.js';
import { h, int, dec, pct, many, delta, modeTag, table, cells, card } from '../ui.js';
import { HOW_TO_READ, breakdownCards, left, scaleOf, verdictTable } from '../pieces.js';
import { columnChart } from '../charts.js';

export function breakdowns(app) {
  const { max, cards } = breakdownCards(app, (b) => !['Sessions', 'Maps'].includes(b.group));
  return h('div.grid', null, h('p.lead', null, HOW_TO_READ(max), ' ', h('a', { href: '#sessions' }, 'Sessions'), ' and ', h('a', { href: '#maps' }, 'maps'), ' have their own pages.'),
    combinedCard(app), ...[...new Set(cards.map((c) => c.group))].flatMap((g) => [h('h3', null, g), ...cards.filter((c) => c.group === g).map((c) => c.el)]),
    h('h3', null, 'How your matches end'), ...matchCards(app));
}

function combinedCard(app) {
  const m = app.memo('combined', () => S.combined(app.D, app.ix, app.settings));
  return card('', 'All factors together', 'Separates things that happen at the same time, like playing late and playing a long session',
    m.rows ? verdictTable({ first: 'With everything else held equal', columns: [['Games', (r) => int(r.n)], ['ELO / game', (r) => delta(r.diff, 1)]], rows: m.rows, max: scaleOf(m.rows, 10), rangeTitle: 'Likely range' })
      : h('p.soft', null, m.need ? `Needs ${m.need} games; you have ${int(m.n)} here.` : `Needs games from ${m.needSessions} sessions; you have ${int(m.sessions)} here.`));
}

function matchCards(app) {
  const { D, ix } = app, m = S.matches(D, ix, app.settings), end = S.margins(D, ix);
  if (!m.byMode.length) return [card('', null, null, h('p.soft', null, 'Fills in from games with rounds and HP, which are recorded automatically.'))];
  const simple = (rows) => table([left(''), 'Games', 'Win %', 'ELO / game'], rows.map((r) => h('tr', null, cells(r.label, int(r.n), pct(r.winRate), delta(r.perGame, 1)))));
  return [
    end.n >= 10 ? card('.c7.fill', 'Winning and losing margins', `HP left at the end, ${many(end.n, 'game')}`, columnChart({ label: 'Games by HP left at the end', height: 290, yFmt: int, groups: end.bars.map((b) => {
      const won = b.from >= 0, lo = won ? b.from : -b.to, hi = lo + 1000;
      return { label: won ? `+${lo / 1000}k` : `−${hi / 1000}k`, values: [{ v: b.n, color: won ? 'var(--good-mark)' : 'var(--bad-mark)' }], tip: () => [h('b', null, int(b.n)), b.n === 1 ? ' game' : ' games', h('div.soft', null, `${won ? 'Won' : 'Lost'} with ${int(lo)}–${int(hi)} HP ${won ? 'left' : 'left to them'}`)] };
    }) }), h('p.foot', null, 'Losses on the left, wins on the right. The middle is the close games; the ends are the one-sided ones.')) : null,
    card('.c5.fill', 'Match length', null, simple(m.length), m.close.length ? [h('h2', { style: { margin: '18px 0 8px' } }, 'Close matches'), simple(m.close)] : null),
    card('', 'Matches by mode', 'Averages', table([left('Mode'), 'Games', 'Rounds', 'HP left when you win', 'Opponent’s HP when you lose', 'Close matches'], m.byMode.map((r) => h('tr', null, cells(modeTag(r.mode), int(r.n), dec(r.rounds), int(r.hpWin), int(r.hpLoss), pct(r.close))))),
      h('p.foot', null, 'These describe how matches ended. They’re results, not causes, so they get no verdict.'))];
}
