// Rounds: where games are won and lost, round by round.
import * as S from '../../core/stats.js';
import { hasRealId } from '../../core/games.js';
import { h, int, pct, signed, many, card, toast } from '../ui.js';
import { scaleOf, verdictTable, wholeTicks, key, legend, tile, copyReport } from '../pieces.js';
import { columnChart, lineChart } from '../charts.js';

const GOOD = 'var(--good-mark)', BAD = 'var(--bad-mark)', points = (v) => signed(v);
export function rounds(app) {
  const F = app.memo('rounds', () => S.roundFacts(app.D, app.ix)), fetchCard = getRounds(app, F);
  if (F.games.length < 5) return h('div.grid', null, fetchCard, card('', 'What this page shows', null, h('p', null, 'Every round you play is a result of its own, so rounds answer questions much sooner than wins and losses do. Once a few games have their rounds, this page shows how you do round by round, whether you lose to one disaster or a steady leak, how often you come back, and what a bad round does to the next one.')));
  const s = S.roundSummary(app.D, F), list = app.memo('roundTests', () => S.roundBreakdowns(app.D, F, app.settings)).filter((b) => b.rows.length > 1);
  const max = scaleOf(list.flatMap((b) => b.rows), 1500), groups = [...new Set(list.map((b) => b.group))];
  return h('div.grid', null, fetchCard,
    h('section.card.top.four', null, tile('Rounds', int(s.n), `in ${many(s.games, 'game')}`), tile('Rounds won', pct(s.winRate, 1), 'by scoring more than them'),
      tile('Average margin', points(s.margin), 'points a round'), tile('Average score', int(s.mine), `Opponents: ${int(s.theirs)}`)),
    byNumberCard(F), marginCard(F), shapeCard(app, F), comebackCard(app, F),
    h('p.lead', null, `Below, each row is compared with the other rounds in its table, in points a round, corrected for how strong the opponent was (edge to edge is ${points(-max)} to ${points(max)}). If a bar reaches across the middle line, it could be luck.`),
    groups.map((g) => [h('h3', null, g), ...list.filter((b) => b.group === g).map((b) => card('', b.title, b.ask, verdictTable({ rows: b.rows, max, fmt: points,
      columns: [['Rounds', (r) => int(r.n)], ['Won', (r) => pct(r.winRate)], ['Margin', (r) => h('span', { class: Math.round(r.margin) > 0 ? 'pos' : Math.round(r.margin) < 0 ? 'neg' : '' }, points(r.margin))]] })))]));
}

function byNumberCard(F) {
  const list = S.byNumber(F);
  return card('.c6.fill', 'Round by round', 'Average margin in each round', list.length > 1 ? [lineChart({ label: 'Average margin by round number', range: [0, 0], yFmt: points, xTicks: wholeTicks,
    series: [{ color: 'var(--chart)', marks: true, points: list.map((r) => ({ x: r.r, y: r.margin, lo: r.lo, hi: r.hi, r })) }],
    tip: ([{ point: { r } }]) => [h('b', null, points(r.margin)), ' points', h('div.soft', null, `Round ${r.r}: ${many(r.n, 'game')}, ${pct(r.winRate)} won`), h('div.soft', null, `Likely ${points(r.lo)} to ${points(r.hi)}`)] }),
    h('p.foot', null, 'Above zero, you outscore them in that round. The lines show the likely range.')] : h('p.soft', null, 'Needs 10 games.'));
}

function marginCard(F) {
  return card('.c6.fill', 'How rounds go', 'Rounds by margin', columnChart({ label: 'Rounds by margin', height: 260, yFmt: int, groups: S.marginBars(F).map((b) => {
    const won = b.from >= 0, lo = won ? b.from : -b.to, hi = won ? b.to : -b.from;
    return { label: won ? `+${lo / 1000}k` : `−${hi / 1000}k`, values: [{ v: b.n, color: won ? GOOD : BAD }], tip: () => [h('b', null, int(b.n)), b.n === 1 ? ' round' : ' rounds', h('div.soft', null, `${won ? 'Won' : 'Lost'} by ${b.open ? `over ${int(lo)}` : `${int(lo)}–${int(hi)}`} points`)] };
  }) }), h('p.foot', null, 'Rounds you lost on the left, rounds you won on the right.'));
}

function shapeCard(app, F) {
  const { labels, lost, won } = S.damageShape(app.D, F), share = (side, k) => (side.n ? side.counts[k] / side.n : 0);
  return card('.c6.fill', 'One disaster, or a steady leak?', 'How the damage in a game added up', columnChart({ label: 'Games by how the damage added up', yFmt: (v) => pct(v), groups: labels.map((label, k) => ({ label, values: [{ v: share(lost, k), color: BAD }, { v: share(won, k), color: GOOD }],
    tip: () => [h('b', null, label), h('div', null, key(BAD), `${pct(share(lost, k))} of your losses (${int(lost.counts[k])})`), h('div', null, key(GOOD), `${pct(share(won, k))} of your wins (${int(won.counts[k])})`)] })) }),
    legend([['Games you lost', BAD], ['Games you won', GOOD]]));
}

function comebackCard(app, F) {
  const list = S.comebacks(app.D, F).filter((b) => b.n >= 3);
  return card('.c6.fill', 'Comebacks', 'How often you win from each position after round 3', list.length > 1 ? columnChart({ label: 'Win rate by lead after round 3', yFmt: (v) => pct(v), groups: list.map((b) => ({ label: b.label, values: [{ v: b.winRate, color: 'var(--chart)' }],
    tip: () => [h('b', null, pct(b.winRate)), ' won', h('div.soft', null, `${b.label} HP after round 3: ${many(b.n, 'game')}`)] })) }) : h('p.soft', null, 'Needs more games.'));
}

// Games saved before rounds were can still get them, as long as GeoGuessr has the game. One at a time, so as not to be a nuisance.
function getRounds(app, F) {
  if (app.ui.fetching) return app.ui.fetching;             // still going since you were last here
  const mine = app.D.games.filter((g) => g.format === app.filter.format && !app.hidden.has(g.mode)), missing = mine.filter((g) => !g.r && hasRealId(g) && !app.noRounds.includes(g.id)), have = mine.filter((g) => g.r).length;
  if (!missing.length) return F.games.length < 5 && !have ? card('', 'No rounds yet', null, h('p.soft', null, 'Rounds are saved with every game from now on. Games that came from a spreadsheet without a GeoGuessr link can’t get them.')) : null;
  const text = h('p', null, `${many(missing.length, 'game')} saved without rounds ${missing.length === 1 ? 'has' : 'have'} a GeoGuessr link, so their rounds can still be read. You need to be signed in to GeoGuessr in this browser. It takes about ${missing.length < 90 ? 'a minute' : `${Math.ceil(missing.length / 60)} minutes`}.`);
  const bar = h('i', { style: { width: 0 } }), meter = h('div.meter', { hidden: true }, bar), report = h('span');
  let running = false;
  const button = h('button.btn.main', { onclick: () => { if (running) running = false; else go(); } }, 'Get the rounds');
  async function go() {
    running = true; app.ui.fetching = el;                  // keeps the page still while games change underneath it
    button.textContent = 'Stop'; meter.hidden = false; report.replaceChildren();
    const none = [];
    let done = 0, filled = 0, failures = 0, why = '';
    for (const g of missing) {
      if (!running || failures >= 3) break;
      const res = await chrome.runtime.sendMessage({ type: 'details', id: g.id }).catch((e) => ({ status: 'error', reason: e.message }));
      if (res && res.status === 'filled') { filled++; failures = 0; } else if (res && res.status === 'none') { none.push(g.id); why = res.reason; failures = 0; } else { failures++; why = (res && res.reason) || 'no answer'; }
      done++; bar.style.width = `${100 * done / missing.length}%`; text.textContent = `${int(done)} of ${int(missing.length)} read, ${int(filled)} with rounds.`;
      await new Promise((ok) => setTimeout(ok, 350));
    }
    // if none at all worked, the reader is more likely at fault than every game: leave them to be tried again
    if (filled && none.length) await chrome.storage.local.set({ noRounds: [...app.noRounds, ...none].slice(-5000) });
    running = false; app.ui.fetching = null;               // the dashboard redraws itself now if games changed
    if (filled) { toast(`Rounds added to ${many(filled, 'game')}${failures >= 3 ? `, then it stopped: ${why}` : none.length ? `. ${many(none.length, 'other')} had none that could be read` : ''}`); return; }
    button.textContent = 'Try again';
    text.textContent = done ? `Couldn’t read any rounds: ${why}. Nothing was changed.` : 'Stopped.';
    if (done) report.replaceChildren(copyReport(app));
  }
  const el = card('', have ? 'More rounds to get' : 'Get the rounds of your past games', null, text, meter, h('div.row', { style: { 'margin-top': '10px' } }, button, report));
  return el;
}
