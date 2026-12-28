// Round by round: where games are won and lost. A round's margin is your score minus theirs (0 to 5,000 each).
import { mean } from './derive.js';
import { breakdownSpecs, contrast, judge } from './compare.js';
import { level } from './insight.js';

// One entry per round, for the games that have them. `value` is the margin after allowing for the opponent.
export function roundFacts(D, ix) {
  const games = ix.filter((i) => D.games[i].r), game = [], no = [], margin = [], mult = [], lead = [], before = [], order = [];
  games.forEach((i, g) => {
    const r = D.games[i].r;
    r.forEach((q, k) => {
      const last = k ? r[k - 1] : null;
      game.push(i); order.push(g); no.push(k + 1); margin.push(q[0] - q[1]); mult.push(q[4] ?? NaN);
      lead.push(!k ? 0 : last[2] === null || last[3] === null ? NaN : last[2] - last[3]);   // HP ahead going in
      before.push(k ? last[0] - last[1] : NaN);
    });
  });
  const F = { games, n: margin.length, game, order, no, margin, mult, lead, before, value: Float64Array.from(margin) };
  // how much a stronger opponent is worth, from these games
  const lvl = level(D, ix);
  if (lvl && games.length >= 40) {
    const at = new Map(ix.map((i, k) => [i, k])), x = game.map((i) => (Number.isNaN(D.opp[i]) ? 0 : lvl.path[at.get(i)] - D.opp[i])), mx = mean(x), my = mean(margin);
    let xx = 0, xy = 0;
    x.forEach((v, k) => { xx += (v - mx) ** 2; xy += (v - mx) * (margin[k] - my); });
    const slope = xx ? Math.max(0, xy / xx) : 0;
    x.forEach((v, k) => { F.value[k] -= slope * v; });
  }
  return F;
}

const all = (F) => F.margin.map((_, k) => k);
function sum(F, ks) {
  const m = ks.map((k) => F.margin[k]), avg = mean(m);
  return { n: ks.length, winRate: ks.length ? m.filter((v) => v > 0).length / ks.length : NaN, margin: avg };
}

export function roundSummary(D, F) {
  const s = sum(F, all(F)), scores = F.games.flatMap((i) => D.games[i].r);
  return { ...s, games: F.games.length, mine: mean(scores.map((q) => q[0])), theirs: mean(scores.map((q) => q[1])) };
}

// Average margin in round 1, round 2, … with its likely range.
export function byNumber(F) {
  const out = [];
  for (let r = 1; r <= 15; r++) {
    const ks = all(F).filter((k) => F.no[k] === r);
    if (ks.length < 10) break;
    const s = sum(F, ks), half = 1.96 * Math.sqrt(ks.reduce((t, k) => t + (F.margin[k] - s.margin) ** 2, 0) / (ks.length - 1) / ks.length);
    out.push({ r, ...s, lo: s.margin - half, hi: s.margin + half });
  }
  return out;
}

// How many rounds were won or lost by how much, in steps of 500.
export function marginBars(F) {
  const bars = Array.from({ length: 12 }, (_, k) => ({ from: (k - 6) * 500, to: (k - 5) * 500, n: 0, open: k === 0 ? 'low' : k === 11 ? 'high' : null }));
  for (const m of F.margin) if (m) bars[Math.max(0, Math.min(11, m > 0 ? 5 + Math.ceil(m / 500) : 6 + Math.floor(m / 500)))].n++;
  return bars;
}

// Was it one round, or many? Shares of games by how much of the losing side's damage came from its worst round.
export function damageShape(D, F) {
  const kinds = [['One round did half of it', (s) => s >= 0.5], ['Two or three bad rounds', (s) => s >= 0.3 && s < 0.5], ['A steady leak', (s) => s < 0.3]];
  const side = (won) => {
    const shares = F.games.filter((i) => !!D.win[i] === won).map((i) => {
      const hits = D.games[i].r.map((q) => Math.max(0, won ? q[0] - q[1] : q[1] - q[0]) * (q[4] ?? 1)), total = hits.reduce((a, b) => a + b, 0);
      return total ? Math.max(...hits) / total : null;
    }).filter((v) => v !== null);
    return { n: shares.length, counts: kinds.map(([, test]) => shares.filter(test).length) };
  };
  return { labels: kinds.map(([l]) => l), lost: side(false), won: side(true) };
}

// How often you win from a given lead after round 3 (of games that got that far).
export function comebacks(D, F) {
  const lead = F.games.filter((i) => D.games[i].r.length > 3).map((i) => { const q = D.games[i].r[2]; return [i, q[2] === null || q[3] === null ? NaN : q[2] - q[3]]; }).filter(([, v]) => !Number.isNaN(v));
  return [['2,000+ behind', -Infinity, -2000], ['500–2,000 behind', -2000, -500], ['About level', -500, 500.5], ['500–2,000 ahead', 500.5, 2000], ['2,000+ ahead', 2000, Infinity]].map(([label, lo, hi]) => {
    const at = lead.filter(([, v]) => (v >= lo && v < hi));
    return { label, n: at.length, winRate: at.length ? at.filter(([i]) => D.win[i]).length / at.length : NaN };
  });
}

// The same kind of tests as everywhere else, in points a round. Rounds of one game are treated as related.
export function roundBreakdowns(D, F, settings) {
  const spec = (id, title, ask, rows, inside = () => true) => ({ id, group: 'Inside a game', title, ask, all: inside, rows });
  const own = [
    spec('stage', 'Stage of the game', 'Do you start slowly, or fade?', [['Rounds 1–2', 1, 2], ['Rounds 3–4', 3, 4], ['Rounds 5–6', 5, 6], ['Round 7 onwards', 7, Infinity]].map(([label, lo, hi]) => ({ label, test: (k) => F.no[k] >= lo && F.no[k] <= hi }))),
    spec('after', 'After the previous round', 'Does a bad round rattle you?', [
      { label: 'After winning a round', test: (k) => F.before[k] > 0 }, { label: 'After narrowly losing one', note: 'by under 1,500', test: (k) => F.before[k] <= 0 && F.before[k] > -1500 }, { label: 'After losing one badly', note: 'by 1,500 or more', test: (k) => F.before[k] <= -1500 }], (k) => !Number.isNaN(F.before[k])),
    spec('lead', 'Ahead or behind', 'How do you play with a lead, and under pressure?', [
      { label: 'Behind', note: 'by over 500 HP', test: (k) => F.lead[k] < -500 }, { label: 'About level', test: (k) => Math.abs(F.lead[k]) <= 500 }, { label: 'Ahead', note: 'by over 500 HP', test: (k) => F.lead[k] > 500 }], (k) => F.no[k] > 1 && !Number.isNaN(F.lead[k])),
  ];
  // the questions from Breakdowns and Sessions, asked again with every round as a result
  const asked = breakdownSpecs(D, settings).filter((s) => !['lossKind', 'lossSize'].includes(s.id)).map((s) => ({ ...s, group: 'Same questions, by round', all: (k) => s.all(F.game[k]), rows: s.rows.map((r) => ({ ...r, test: (k) => r.test(F.game[k]) })) }));
  const out = [...own, ...asked].map((s) => {
    const universe = all(F).filter(s.all), gamesIn = (ks) => new Set(ks.map((k) => F.order[k])).size;
    const rows = s.rows.map((r) => {
      const a = [], b = [];
      for (const k of universe) (r.test(k) ? a : b).push(k);
      const enough = gamesIn(a) >= 15 && gamesIn(b) >= 15;
      return { ...r, ...sum(F, a), games: gamesIn(a), diff: null, p: null, lo: null, hi: null, se: null, ...((enough && contrast(a, b, F.value, F.order, F.games.length)) || {}) };
    }).filter((r) => r.n > 0);
    if (rows.length === 2 && rows[0].n + rows[1].n === universe.length) rows[1].mirror = rows[0];
    return { id: s.id, group: s.group, title: s.title, ask: s.ask, rows };
  });
  judge(out.flatMap((b) => b.rows), F.n);
  return out;
}
