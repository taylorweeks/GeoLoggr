// Descriptions and estimates: your true level, what luck alone would do, where the rating may go, sessions, records.
import { MODES } from './games.js';
import { ELO_SCALE, expectedScore, mean, months, sessionList, streaks, summary } from './derive.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), last = (a) => a[a.length - 1];
import { zTestP } from './math.js';

// ---------------------------------------------------------------- true level
// Your level is treated as something that can't be seen and slowly drifts. Every game is a noisy look at it: beating a
// strong opponent says more than beating a weak one. How fast it drifts is learned from your own history, by picking
// the speed that best predicted each game from the ones before it (a Kalman filter on wins and losses).
const C = Math.LN10 / ELO_SCALE;
const DRIFT = [0, 1, 3, 6, 12, 25, 50, 100];                             // variance added per game, in rating points²
const theirs = (D, i) => (Number.isNaN(D.opp[i]) ? D.before[i] : D.opp[i]);   // unknown: assume an even match

function follow(D, ix, opps, drift, sharp) {
  const n = ix.length, at = new Float64Array(n), spread = new Float64Array(n), weight = sharp ? sharp.slope / sharp.noise : 0;
  let m = D.before[ix[0]], P = 150 ** 2, fit = 0, wins = 0;       // fit: how well each game was predicted; wins: just who won
  for (let k = 0; k < n; k++) {
    const opp = opps[k], win = D.win[ix[k]], margin = sharp ? sharp.margin[k] : NaN;
    if (k) P += drift;
    const seen = 1 / (1 + Math.exp(C * (opp - m) / Math.sqrt(1 + 3 * C * C * P / (Math.PI * Math.PI)))), called = Math.log(win ? seen : 1 - seen);
    wins += called;
    if (Number.isNaN(margin)) {
      const e = 1 / (1 + Math.exp(C * (opp - m)));
      fit += called;
      P = 1 / (1 / P + C * C * e * (1 - e));
      m += P * C * (win - e);
    } else {
      const miss = margin - sharp.slope * (m - opp), room = sharp.noise + sharp.slope * sharp.slope * P;
      fit -= (Math.log(room) + miss * miss / room) / 2;
      P = 1 / (1 / P + sharp.slope * weight);
      m += P * weight * miss;
    }
    at[k] = m; spread[k] = P;
  }
  return { at, spread, drift, fit, wins };
}

// Round scores say more about a game than who won it: a narrow loss and a rout aren't the same. This works out how much
// the average margin of a round grows with the difference in level. They are only used if they clearly do follow the
// level, and tell more about it than the bare result.
function roundSignal(D, ix, opps, path) {
  const margin = new Float64Array(ix.length).fill(NaN), used = [];
  ix.forEach((i, k) => { const { r } = D.games[i]; if (r && !Number.isNaN(D.opp[i])) { margin[k] = r.reduce((s, q) => s + q[0] - q[1], 0) / r.length; used.push(k); } });
  if (used.length < 60) return null;
  let xx = 0, xy = 0, noise = 0;
  for (const k of used) { const x = path[k] - opps[k]; xx += x * x; xy += x * margin[k]; }
  const slope = xy / xx;
  for (const k of used) noise += (margin[k] - slope * (path[k] - opps[k])) ** 2 / (used.length - 1);
  return slope / Math.sqrt(noise / xx) > 3 && slope * slope / noise >= C * C / 4 ? { slope, noise, margin, games: used.length } : null;
}

// → { rating (now), se, lo, hi, n, drift, guessed, sharpened, path: level after each game, looking back over all of them }
// Remembered for each list of games, since several parts of a page start from it.
const levels = new WeakMap();
export function level(D, ix) {
  if (!levels.has(ix)) levels.set(ix, ix.length < 30 ? null : findLevel(D, ix));
  return levels.get(ix);
}
function findLevel(D, ix) {
  const opps = Float64Array.from(ix, (i) => theirs(D, i)), plain = blend(D, ix, opps, null);
  const sharp = roundSignal(D, ix, opps, plain.path), better = sharp && blend(D, ix, opps, sharp);
  // kept only if it also predicts who wins at least as well
  const used = !!better && better.wins >= plain.wins, { path, pathSe, drift } = used ? better : plain, rating = last(path), se = last(pathSe);
  return { rating, se, lo: rating - 1.96 * se, hi: rating + 1.96 * se, n: ix.length, drift, path, pathSe, guessed: ix.filter((i) => Number.isNaN(D.opp[i])).length, sharpened: used ? sharp.games : 0 };
}

// Several speeds of drift usually fit about as well as each other. Betting on one would make the range too narrow, so
// this averages over all of them, each counting by how well it predicted. There is a slight preference for moderate
// drift, which only matters while there are few games.
function blend(D, ix, opps, sharp) {
  const n = ix.length, path = new Float64Array(n), pathSe = new Float64Array(n);
  const tries = DRIFT.map((d, k) => { const f = follow(D, ix, opps, d, sharp); f.fit -= 0.15 * Math.abs(k - 3); return f; });
  const top = Math.max(...tries.map((f) => f.fit)), weights = tries.map((f) => Math.exp(f.fit - top)), total = weights.reduce((a, b) => a + b, 0);
  let drift = 0, wins = 0;
  tries.forEach((f, t) => {
    const w = weights[t] / total;
    drift += w * f.drift; wins += w * f.wins;
    if (w >= 1e-4) lookBack(f, (k, m, V) => { path[k] += w * m; pathSe[k] += w * (V + m * m); });
  });
  for (let k = 0; k < n; k++) pathSe[k] = Math.sqrt(Math.max(0, pathSe[k] - path[k] * path[k]));
  return { path, pathSe, drift, wins };
}

// Later games say something about earlier ones too, so go back over them once.
function lookBack({ at, spread, drift }, use) {
  let k = at.length - 1, m = at[k], V = spread[k];
  use(k, m, V);
  while (--k >= 0) {
    const g = spread[k] / (spread[k] + drift);
    m = at[k] + g * (m - at[k]);
    V = spread[k] + g * g * (V - spread[k] - drift);
    use(k, m, V);
  }
}

// Each game's ELO change without the part that only came from your rating being above or below your level just then.
// Uses every game of the type, whatever the filters, and is worked out once for each set of games.
export function steady(D) {
  if (D.steady) return D.steady;
  const out = D.steady = Float64Array.from(D.change);
  for (const ix of D.of) {
    const lvl = level(D, ix);
    if (!lvl) continue;
    const { gain, loss } = summary(D, ix), K = D.k || gain + loss || 0;
    ix.forEach((i, k) => { const opp = theirs(D, i); out[i] -= K * (expectedScore(lvl.path[k], opp) - expectedScore(D.before[i], opp)); });
  }
  return out;
}

// How much stronger or weaker you play in each mode than your overall level at the time.
export function levelByMode(D, ix, lvl) {
  return !lvl ? [] : MODES.map((mode) => {
    const at = [], opp = [];                                       // your level, and the opponent's, in each game
    let wins = 0, off = 0, info = 1;
    ix.forEach((i, k) => { if (D.games[i].mode === mode) { at.push(lvl.path[k]); opp.push(theirs(D, i)); wins += D.win[i]; } });
    const n = at.length;
    if (n < 30 || !wins || wins === n) return null;
    for (let step = 0, move = 1; step < 20 && Math.abs(move) > 1e-9; step++) {
      let expected = 0;
      info = 0;
      for (let k = 0; k < n; k++) { const e = expectedScore(at[k] + off, opp[k]); expected += e; info += e * (1 - e); }
      off += move = clamp((wins - expected) / info / C, -150, 150);
    }
    const half = 1.96 / C / Math.sqrt(info);
    return { mode, n, off, lo: off - half, hi: off + half, rating: lvl.rating + off };
  }).filter(Boolean);
}

// ---------------------------------------------------------------- results by strength
// 95% interval for a win rate that behaves with few games (Wilson)
function interval(w, n) {
  const z = 1.96, p = w / n, d = 1 + z * z / n, mid = (p + z * z / (2 * n)) / d, half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return { lo: mid - half, hi: mid + half };
}
// games grouped by a number in steps of `size`, leaving out groups with fewer than 10
function binned(ix, get, size) {
  const bins = new Map();
  for (const i of ix) { const b = Math.floor(get(i) / size); if (Number.isNaN(b)) continue; if (!bins.has(b)) bins.set(b, []); bins.get(b).push(i); }
  return [...bins].filter(([, list]) => list.length >= 10).sort((a, b) => a[0] - b[0]).map(([b, list]) => ({ from: b * size, ix: list }));
}

// Win rate by how much stronger or weaker the opponent was.
export function winCurve(D, ix) {
  const gap = (i) => D.opp[i] - D.before[i];
  return binned(ix, (i) => gap(i) + 25, 50).map((b) => { const { n, w, winRate } = summary(D, b.ix); return { gap: mean(b.ix.map(gap)), n, rate: winRate, expected: mean(b.ix.map((i) => D.exp[i])), ...interval(w, n) }; });
}

// ELO per game by your own rating at the time: where the climb gets hard.
export const ratingBands = (D, ix) => binned(ix, (i) => D.before[i], 50).map(({ from, ix: list }) => ({ from, to: from + 49, ...summary(D, list) }));

// ---------------------------------------------------------------- luck
// Runs of wins and of losses, beside how many there would be if every game were independent of the last.
export function streakReport(D, ix, longest = 8) {
  const n = ix.length;
  if (n < 50) return null;
  // each game's chance of a win: what the ratings say, moved so that the total matches what you won
  const won = ix.map((i) => D.win[i]), base = ix.map((i) => (Number.isNaN(D.exp[i]) ? 0.5 : D.exp[i])), shift = mean(won) - mean(base), p = base.map((x) => clamp(x + shift, 0.01, 0.99));
  const side = (win) => {
    const real = new Array(longest).fill(0), luck = new Array(longest).fill(0), q = win ? p : p.map((x) => 1 - x);
    for (let k = 0, run = 0; k <= n; k++) {
      if (won[k] === win) run++;
      else { if (run) real[Math.min(run, longest) - 1]++; run = 0; }
    }
    for (let a = 0; a < n; a++) {
      let chance = a ? 1 - q[a - 1] : 1;                          // a run starts at a …
      for (let len = 1; len <= longest && a + len <= n; len++) {
        chance *= q[a + len - 1];
        luck[len - 1] += len === longest || a + len === n ? chance : chance * (1 - q[a + len]);   // … and ends len games on
      }
    }
    return { real, luck };
  };
  // do results follow the one before? (each game's surprise times the last one's)
  let s = 0, v = 0;
  for (let k = 1; k < n; k++) { s += (won[k] - p[k]) * (won[k - 1] - p[k - 1]); v += p[k] * (1 - p[k]) * p[k - 1] * (1 - p[k - 1]); }
  const z = s / Math.sqrt(v);
  return { wins: side(1), losses: side(0), verdict: zTestP(z) >= 0.05 ? 'chance' : z > 0 ? 'streaky' : 'alternating' };
}

// The same numbers every time, so the forecast doesn't flicker.
function seeded(seed) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Plays the next games out 2,000 times: your level (its uncertainty, and the drift it has shown before), opponents
// like your recent ones, and GeoGuessr's rating formula. → where the rating is after every 5 games
// All runs move one game at a time, so a shorter forecast is exactly the start of a longer one.
export function forecast(D, ix, now, lvl, { games = 100, runs = 2000 } = {}) {
  const { gain, loss } = summary(D, ix), K = D.k || gain + loss;
  if (!lvl || !K) return null;                                   // K isn't known until there are both wins and losses
  const rnd = seeded(7), drift = Math.sqrt(lvl.drift);
  const gaps = ix.slice(-200).map((i) => theirs(D, i) - D.before[i]), cost = gaps.map((gap) => K * expectedScore(0, gap));
  const ratings = [new Float64Array(runs).fill(now)], steps = [];        // after each game, in every run
  const mine = Float64Array.from(ratings[0], () => lvl.rating + lvl.se * Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()));
  for (let g = 1; g <= games; g++) {
    const before = ratings[g - 1], after = ratings[g] = new Float64Array(runs);
    for (let r = 0; r < runs; r++) {
      const level = mine[r] += rnd() < 0.5 ? drift : -drift, k = Math.floor(rnd() * gaps.length);   // a step up or down each game adds up to normal drift
      after[r] = before[r] - (rnd() < 1 / (1 + Math.exp(C * (before[r] + gaps[k] - level))) ? cost[k] - K : cost[k]);
    }
  }
  for (let g = 0; g <= games; g += 5) {
    const sorted = ratings[g].slice().sort(), q = (x) => sorted[Math.floor(x * runs)];
    steps.push({ g, lo: q(0.1), q1: q(0.25), mid: q(0.5), q3: q(0.75), hi: q(0.9) });
  }
  return { steps,
    at: (g) => steps[g / 5],
    // chance of touching a rating at some point within the next `within` games
    reach(target, within = games) {
      const up = target >= now, hit = new Uint8Array(runs);
      for (let g = 0; g <= within; g++) for (let r = 0; r < runs; r++) if (up ? ratings[g][r] >= target : ratings[g][r] <= target) hit[r] = 1;
      return mean(hit);
    } };
}

// ---------------------------------------------------------------- climbs and falls
// The biggest rises and drops, none overlapping another of its kind.
export function swings(D, ix, count = 3) {
  const r = ix.length ? [D.before[ix[0]], ...ix.map((i) => D.after[i])] : [];
  const find = (sign) => {
    const out = [];
    const search = (a, b) => {
      let best = { size: 0 }, low = a;
      for (let k = a + 1; k <= b; k++) {
        if (sign * (r[k] - r[low]) < 0) low = k;
        else if (sign * (r[k] - r[low]) > best.size) best = { a: low, b: k, size: sign * (r[k] - r[low]) };
      }
      if (best.size >= 30) out.push(best);
      if (best.size >= 60) { search(a, best.a); search(best.b, b); }
    };
    search(0, r.length - 1);
    return out.sort((x, y) => y.size - x.size).slice(0, count).map(({ a, b }) => ({ from: r[a], to: r[b], first: ix[a], last: ix[b - 1], ...summary(D, ix.slice(a, b)) }));
  };
  return { climbs: find(1), falls: find(-1) };
}

// ---------------------------------------------------------------- sessions
export function sessionReport(D, ix) {
  const list = sessionList(D, ix), real = list.filter((s) => s.n >= 3), curve = [], at = Array.from({ length: 21 }, () => []);
  // average ELO at each position in a session; every session counts at every position it reached
  for (const i of ix) if (D.gameNo[i] <= 20) at[D.gameNo[i]].push(i);
  for (let k = 1; k <= 20 && at[k].length >= 15; k++) {
    const { n, perGame: y, winRate } = summary(D, at[k]), half = 1.96 * Math.sqrt(at[k].reduce((v, i) => v + (D.change[i] - y) ** 2, 0) / (n - 1) / n);
    curve.push({ k, n, y, winRate, lo: y - half, hi: y + half });
  }
  return { list, real, curve, up: mean(real.map((s) => +(s.net > 0))), length: mean(list.map((s) => s.n)), size: mean(real.map((s) => Math.abs(s.net))), endWin: mean(real.map((s) => D.win[last(s.ix)])), winRate: summary(D, ix).winRate };
}

// How many sessions ended in each 25-point step; the ends are open.
export function sessionResults(real) {
  const bars = Array.from({ length: 10 }, (_, k) => ({ from: 25 * k - 125, to: 25 * k - 100, n: 0, open: k === 0 ? 'low' : k === 9 ? 'high' : null }));
  for (const s of real) bars[clamp(Math.floor(s.net / 25) + 5, 0, 9)].n++;
  return bars;
}

// ---------------------------------------------------------------- how matches end, records, missing games
// HP left at the end: losses to the left (what the opponent had left), wins to the right (what you had left).
export function margins(D, ix) {
  const bars = Array.from({ length: 12 }, (_, k) => ({ from: (k - 6) * 1000, to: (k - 5) * 1000, n: 0 })), games = ix.filter((i) => D.games[i].hp !== null);
  for (const i of games) { const { hp, oppHp } = D.games[i], step = (v) => Math.min(5, Math.floor(v / 1000)); bars[D.win[i] ? 6 + step(hp) : 5 - step(oppHp)].n++; }
  return { bars, n: games.length };
}

// Only duels ratings decay. A team rating never changes without a game, so there a drop is a missing game (see gaps).
export function decay(D, ix) {
  const lost = ix.filter((i) => !D.team[i] && !Number.isNaN(D.decay[i]));
  return [['1 day', 1, 2], ['2–3 days', 2, 4], ['4–7 days', 4, 8], ['8–30 days', 8, 31], ['Over 30 days', 31, Infinity]].map(([label, lo, hi]) => {
    const v = lost.filter((i) => D.gapDays[i] >= lo && D.gapDays[i] < hi).map((i) => Math.max(0, D.decay[i]));
    return { label, n: v.length, avg: mean(v), most: Math.max(0, ...v), total: v.reduce((s, x) => s + x, 0) };
  }).filter((r) => r.n);
}

// Descriptions of how matches went. These are results, not causes, so nothing here is tested or called an effect.
export function matches(D, ix, { closeHp }) {
  const g = D.games, close = (i) => Math.max(g[i].hp, g[i].oppHp) <= closeHp, hp = ix.filter((i) => g[i].hp !== null), rounds = ix.filter((i) => g[i].rounds !== null);
  const rows = (list, specs) => specs.map(([label, test]) => ({ label, ...summary(D, list.filter(test)) })).filter((r) => r.n);
  const length = (lo, hi) => (i) => g[i].rounds >= lo && g[i].rounds <= hi;
  return {
    length: rows(rounds, [['5 rounds or fewer', length(0, 5)], ['6–7 rounds', length(6, 7)], ['8–9 rounds', length(8, 9)], ['10+ rounds', length(10, 99)]]),
    close: rows(hp, [[`Close (winner had ${closeHp.toLocaleString('en-US')} HP or less)`, close], ['Everything else', (i) => !close(i)]]),
    byMode: MODES.map((mode) => {
      const r = rounds.filter((i) => g[i].mode === mode), h = hp.filter((i) => g[i].mode === mode);
      return { mode, n: Math.max(r.length, h.length), rounds: mean(r.map((i) => g[i].rounds)), hpWin: mean(h.filter((i) => D.win[i]).map((i) => g[i].hp)), hpLoss: mean(h.filter((i) => !D.win[i]).map((i) => g[i].oppHp)), close: mean(h.map((i) => +close(i))) };
    }).filter((r) => r.n),
  };
}

export function records(D, ix) {
  const best = (list, get) => list.reduce((b, x) => (b === null || get(x) > get(b) ? x : b), null), s = sessionList(D, ix);
  return ix.length ? { peak: best(ix, (i) => D.after[i]), bestSession: best(s, (x) => x.net), worstSession: best(s, (x) => -x.net), bestMonth: best(months(D, ix), (m) => m.net),
    upset: best(ix.filter((i) => D.win[i] && D.games[i].opp > D.before[i]), (i) => D.opp[i] - D.before[i]), ...streaks(D, ix) } : null;
}

// Places where the rating moved between two recorded games with nothing to explain it: a game is missing there.
// In duels a drop after a day or more away can be decay, so only other moves count.
export function gaps(D, format) {
  const team = format === 'team', games = D.of[team ? 1 : 0], out = [];
  games.forEach((i, k) => {
    const moved = -D.decay[i];
    if (!moved || (!team && moved < 0 && D.gapDays[i] >= 1)) return;    // nothing moved (or not known), or it can be decay
    const p = games[k - 1], a = D.games[p], b = D.games[i];
    out.push({ key: `${a.id}|${b.id}`, a, b, moved, from: D.after[p], to: D.before[i] });
  });
  return out;
}
