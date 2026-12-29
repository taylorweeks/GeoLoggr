// Round by round: where games are won and lost. A round's margin is your score minus theirs (0 to 5,000 each).
import { mean } from './derive.js';
import { breakdownSpecs, contrast, runTests } from './compare.js';
import { level } from './insight.js';

// One entry per round, for the games that have them. `value` is the margin after allowing for the opponent.
export function roundFacts(D, ix) {
  const games = ix.filter((i) => D.games[i].r), F = { games, game: [], order: [], no: [], margin: [], lead: [], before: [] };
  games.forEach((i, g) => D.games[i].r.forEach(([mine, theirs], k, r) => {
    const last = r[k - 1];
    F.game.push(i); F.order.push(g); F.no.push(k + 1); F.margin.push(mine - theirs);
    F.lead.push(!k ? 0 : last[2] === null || last[3] === null ? NaN : last[2] - last[3]);   // HP ahead going in
    F.before.push(k ? last[0] - last[1] : NaN);
  }));
  F.n = F.margin.length; F.all = F.margin.map((_, k) => k); F.value = Float64Array.from(F.margin);
  // how much a stronger opponent is worth, from these games
  const lvl = games.length >= 40 ? level(D, ix) : null;
  if (lvl) {
    const edge = new Map(ix.map((i, k) => [i, Number.isNaN(D.opp[i]) ? 0 : lvl.path[k] - D.opp[i]])), x = F.game.map((i) => edge.get(i)), mx = mean(x), my = mean(F.margin);
    let xx = 0, xy = 0;
    x.forEach((v, k) => { xx += (v - mx) ** 2; xy += (v - mx) * (F.margin[k] - my); });
    const slope = xx ? Math.max(0, xy / xx) : 0;
    x.forEach((v, k) => { F.value[k] -= slope * v; });
  }
  return F;
}

function sum(F, ks) {
  let won = 0, total = 0;
  for (const k of ks) { const m = F.margin[k]; total += m; if (m > 0) won++; }
  return { n: ks.length, winRate: won / ks.length, margin: total / ks.length };
}

export function roundSummary(D, F) {
  const scores = F.games.flatMap((i) => D.games[i].r);
  return { ...sum(F, F.all), games: F.games.length, mine: mean(scores.map((q) => q[0])), theirs: mean(scores.map((q) => q[1])) };
}

// Average margin in round 1, round 2, … with its likely range.
export function byNumber(F) {
  const out = [];
  for (let r = 1; r <= 15; r++) {
    const ks = F.all.filter((k) => F.no[k] === r), s = sum(F, ks), half = 1.96 * Math.sqrt(ks.reduce((t, k) => t + (F.margin[k] - s.margin) ** 2, 0) / (s.n - 1) / s.n);
    if (s.n < 10) break;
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
  const side = (won) => {
    const counts = [0, 0, 0];
    for (const i of F.games) {
      if (D.win[i] !== won) continue;
      const hits = D.games[i].r.map(([mine, theirs, , , mult]) => Math.max(0, won ? mine - theirs : theirs - mine) * (mult ?? 1)), share = Math.max(...hits) / hits.reduce((a, b) => a + b, 0);
      if (!Number.isNaN(share)) counts[share >= 0.5 ? 0 : share >= 0.3 ? 1 : 2]++;
    }
    return { n: counts[0] + counts[1] + counts[2], counts };
  };
  return { labels: ['One round did half of it', 'Two or three bad rounds', 'A steady leak'], lost: side(0), won: side(1) };
}

// How often you win from a given lead after round 3 (of games that got that far).
export function comebacks(D, F) {
  const lead = (i) => { const q = D.games[i].r[2]; return q[2] === null || q[3] === null ? NaN : q[2] - q[3]; }, games = F.games.filter((i) => D.games[i].r.length > 3);
  return [['2,000+ behind', -Infinity, -2000], ['500–2,000 behind', -2000, -500], ['About level', -500, 501], ['500–2,000 ahead', 501, 2000], ['2,000+ ahead', 2000, Infinity]].map(([label, lo, hi]) => {
    const at = games.filter((i) => lead(i) >= lo && lead(i) < hi);
    return { label, n: at.length, winRate: mean(at.map((i) => D.win[i])) };
  });
}

// The same kind of tests as everywhere else, in points a round. Rounds of one game are treated as related.
export function roundBreakdowns(D, F, settings) {
  const { no, before, lead, game, order } = F, inside = (title, ask, rows, all) => ({ group: 'Inside a game', title, ask, all, rows: rows.map(([label, test, note]) => ({ label, note, test })) });
  const specs = [
    { id: 'stage', ...inside('Stage of the game', 'Do you start slowly, or fade?', [['Rounds 1–2', (k) => no[k] <= 2], ['Rounds 3–4', (k) => no[k] === 3 || no[k] === 4], ['Rounds 5–6', (k) => no[k] === 5 || no[k] === 6], ['Round 7 onwards', (k) => no[k] >= 7]]) },
    { id: 'after', ...inside('After the previous round', 'Does a bad round rattle you?', [['After winning a round', (k) => before[k] > 0], ['After narrowly losing one', (k) => before[k] <= 0 && before[k] > -1500, 'by under 1,500'], ['After losing one badly', (k) => before[k] <= -1500, 'by 1,500 or more']], (k) => no[k] > 1) },
    { id: 'lead', ...inside('Ahead or behind', 'How do you play with a lead, and under pressure?', [['Behind', (k) => lead[k] < -500, 'by over 500 HP'], ['About level', (k) => Math.abs(lead[k]) <= 500], ['Ahead', (k) => lead[k] > 500, 'by over 500 HP']], (k) => no[k] > 1 && !Number.isNaN(lead[k])) },
    // the questions from Breakdowns and Sessions, asked again with every round as a result
    ...breakdownSpecs(D, settings).filter((s) => s.id !== 'lossKind' && s.id !== 'lossSize').map((s) => ({ ...s, group: 'Same questions, by round', all: s.all && ((k) => s.all(game[k])), rows: s.rows.map((r) => ({ ...r, test: (k) => r.test(game[k]) })) })),
  ];
  // rounds come in the order of their games, so the games in a list can be counted by its changes
  const enough = (ks) => { let n = 0, g = -1; for (const k of ks) if (order[k] !== g) { g = order[k]; if (++n === 15) return true; } return false; };
  return runTests(specs, F.all, F.n, (ks) => sum(F, ks), (a, b) => (enough(a) && enough(b) ? contrast(a, b, F.value, order, F.games.length) : null));
}
