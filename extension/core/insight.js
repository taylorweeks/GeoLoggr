// Descriptions and estimates: your true level, what luck alone would do, where the rating may go, sessions, records.
import { MODES } from './games.js';
import { ELO_SCALE, expectedScore, mean, months, sessionList, streaks, summary } from './derive.js';
import { zTestP } from './math.js';

// ---------------------------------------------------------------- true level
// Your level is treated as something that can't be seen and slowly drifts. Every game is a noisy look at it: beating a
// strong opponent says more than beating a weak one. How fast it drifts is learned from your own history, by picking
// the speed that best predicted each game from the ones before it (a Kalman filter on wins and losses).
const C = Math.LN10 / ELO_SCALE;
const DRIFT = [0, 1, 3, 6, 12, 25, 50, 100];                                       // variance added per game, in rating points²
const theirs = (D, i) => (Number.isNaN(D.opp[i]) ? D.before[i] : D.opp[i]);   // unknown: assume an even match

function follow(D, ix, drift, sharp = null) {
  const n = ix.length, at = new Float64Array(n), spread = new Float64Array(n);
  let m = D.before[ix[0]], P = 150 ** 2, fit = 0, wins = 0;       // fit: how well each game was predicted; wins: just who won
  for (let k = 0; k < n; k++) {
    const i = ix[k], opp = theirs(D, i);
    if (k) P += drift;
    const e = expectedScore(m, opp), sure = 1 / Math.sqrt(1 + 3 * C * C * P / (Math.PI * Math.PI)), seen = expectedScore(m * sure, opp * sure);
    const called = Math.log(D.win[i] ? seen : 1 - seen);
    wins += called;
    const margin = sharp ? sharp.margin[k] : NaN;
    if (Number.isNaN(margin)) { fit += called; P = 1 / (1 / P + C * C * e * (1 - e)); m += P * C * (D.win[i] - e); }
    else {
      const miss = margin - sharp.slope * (m - opp), spreadOut = sharp.noise + sharp.slope * sharp.slope * P;
      fit -= (Math.log(spreadOut) + miss * miss / spreadOut) / 2;
      P = 1 / (1 / P + sharp.slope * sharp.slope / sharp.noise);
      m += P * sharp.slope / sharp.noise * miss;
    }
    at[k] = m; spread[k] = P;
  }
  return { at, spread, drift, fit, wins };
}

// Round scores say more about a game than who won it: a narrow loss and a rout aren't the same. This works out how much
// the average margin of a round grows with the difference in level. They are only used if they clearly do follow the
// level, and tell more about it than the bare result.
function roundSignal(D, ix, path) {
  const margin = new Float64Array(ix.length).fill(NaN), x = [], y = [];
  ix.forEach((i, k) => {
    const r = D.games[i].r;
    if (!r || Number.isNaN(D.opp[i])) return;
    margin[k] = r.reduce((s, q) => s + q[0] - q[1], 0) / r.length;
    x.push(path[k] - D.opp[i]); y.push(margin[k]);
  });
  const n = x.length;
  if (n < 60) return null;
  let xx = 0, xy = 0, left = 0;
  for (let k = 0; k < n; k++) { xx += x[k] * x[k]; xy += x[k] * y[k]; }
  const slope = xy / xx;
  for (let k = 0; k < n; k++) left += (y[k] - slope * x[k]) ** 2;
  const noise = left / (n - 1);
  if (!(slope / Math.sqrt(noise / xx) > 3) || slope * slope / noise < C * C / 4) return null;
  return { slope, noise, margin, games: n };
}

// → { now, se, lo, hi, n, drift, guessed, path: level after each game, looking back over all of them }
export function level(D, ix) {
  const n = ix.length;
  if (n < 30) return null;
  const plain = blend(D, ix, null);
  const sharp = roundSignal(D, ix, plain.path), better = sharp && blend(D, ix, sharp);
  // kept only if it also predicts who wins at least as well
  const used = !!better && better.wins >= plain.wins, { path, se, drift } = used ? better : plain;
  const rating = path[n - 1], s = se[n - 1];
  return { rating, se: s, lo: rating - 1.96 * s, hi: rating + 1.96 * s, n, drift, path, pathSe: se, guessed: ix.filter((i) => Number.isNaN(D.opp[i])).length, sharpened: used ? sharp.games : 0 };
}

// Several speeds of drift usually fit about as well as each other. Betting on one would make the range too narrow, so
// this averages over all of them, each counting by how well it predicted. There is a slight preference for moderate
// drift, which only matters while there are few games.
function blend(D, ix, sharp) {
  const n = ix.length, tries = DRIFT.map((d, k) => { const f = follow(D, ix, d, sharp); f.fit -= 0.15 * Math.abs(k - 3); return f; });
  const top = Math.max(...tries.map((f) => f.fit)), raw = tries.map((f) => Math.exp(f.fit - top)), total = raw.reduce((a, b) => a + b, 0);
  const path = new Float64Array(n), square = new Float64Array(n);
  let drift = 0, wins = 0;
  tries.forEach((f, t) => {
    const w = raw[t] / total;
    drift += w * f.drift; wins += w * f.wins;
    if (w < 1e-4) return;
    const b = lookBack(f);
    for (let k = 0; k < n; k++) { path[k] += w * b.path[k]; square[k] += w * (b.se[k] ** 2 + b.path[k] ** 2); }
  });
  return { path, se: path.map((p, k) => Math.sqrt(Math.max(0, square[k] - p * p))), drift, wins };
}

// Later games say something about earlier ones too, so go back over them once.
function lookBack({ at, spread, drift }) {
  const n = at.length, path = new Float64Array(n), se = new Float64Array(n);
  path[n - 1] = at[n - 1]; se[n - 1] = Math.sqrt(spread[n - 1]);
  for (let k = n - 2, V = spread[n - 1]; k >= 0; k--) {
    const g = spread[k] / (spread[k] + drift);
    path[k] = at[k] + g * (path[k + 1] - at[k]);
    V = spread[k] + g * g * (V - spread[k] - drift);
    se[k] = Math.sqrt(V);
  }
  return { path, se };
}

// Each game's ELO change without the part that only came from your rating being above or below your level just then.
// Uses every game of the type, whatever the filters, and is worked out once for each set of games.
const steadied = new WeakMap();
export function steady(D) {
  if (steadied.has(D)) return steadied.get(D);
  const out = Float64Array.from(D.change);
  for (const team of [0, 1]) {
    const ix = [];
    for (let i = 0; i < D.n; i++) if (D.team[i] === team) ix.push(i);
    const lvl = level(D, ix);
    if (!lvl) continue;
    const s = summary(D, ix), K = D.k || s.gain + s.loss || 0;
    ix.forEach((i, k) => { const opp = theirs(D, i); out[i] -= K * (expectedScore(lvl.path[k], opp) - expectedScore(D.before[i], opp)); });
  }
  steadied.set(D, out);
  return out;
}

// How much stronger or weaker you play in each mode than your overall level at the time.
export function levelByMode(D, ix, lvl) {
  if (!lvl) return [];
  const where = new Map(ix.map((i, k) => [i, k]));
  return MODES.map((mode) => {
    const inside = ix.filter((i) => D.games[i].mode === mode), w = inside.reduce((s, i) => s + D.win[i], 0);
    if (inside.length < 30 || !w || w === inside.length) return null;
    let off = 0, info = 1;
    for (let step = 0; step < 20; step++) {
      let expected = 0;
      info = 0;
      for (const i of inside) { const e = expectedScore(lvl.path[where.get(i)] + off, theirs(D, i)); expected += e; info += e * (1 - e); }
      off += Math.max(-150, Math.min(150, (w - expected) / info / C));
    }
    const half = 1.96 / C / Math.sqrt(info);
    return { mode, n: inside.length, off, lo: off - half, hi: off + half, rating: lvl.rating + off };
  }).filter(Boolean);
}

// ---------------------------------------------------------------- results by strength
// 95% interval for a win rate that behaves with few games (Wilson)
function interval(w, n) {
  const z = 1.96, p = w / n, d = 1 + z * z / n, mid = (p + z * z / (2 * n)) / d, half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return { lo: mid - half, hi: mid + half };
}
function binned(ix, get, size, least) {
  const bins = new Map();
  for (const i of ix) { const v = get(i); if (Number.isNaN(v)) continue; const b = Math.floor(v / size); if (!bins.has(b)) bins.set(b, []); bins.get(b).push(i); }
  return [...bins].sort((a, b) => a[0] - b[0]).filter(([, list]) => list.length >= least).map(([b, list]) => ({ from: b * size, to: (b + 1) * size, ix: list }));
}

// Win rate by how much stronger or weaker the opponent was.
export function winCurve(D, ix) {
  const gap = (i) => D.opp[i] - D.before[i];
  return binned(ix, (i) => gap(i) + 25, 50, 10).map((b) => {
    const s = summary(D, b.ix);
    return { gap: mean(b.ix.map(gap)), from: b.from - 25, to: b.to - 25, n: s.n, rate: s.winRate, expected: mean(b.ix.map((i) => D.exp[i])), ...interval(s.w, s.n) };
  });
}

// ELO per game by your own rating at the time: where the climb gets hard.
export const ratingBands = (D, ix) => binned(ix, (i) => D.before[i], 50, 10).map((b) => ({ from: b.from, to: b.to - 1, ...summary(D, b.ix) }));

// ---------------------------------------------------------------- luck
// Runs of wins and of losses, beside how many there would be if every game were independent of the last.
export function streakReport(D, ix, longest = 8) {
  const n = ix.length;
  if (n < 50) return null;
  // each game's chance of a win: what the ratings say, moved so that the total matches what you won
  const base = ix.map((i) => (Number.isNaN(D.exp[i]) ? 0.5 : D.exp[i]));
  const wins = ix.reduce((s, i) => s + D.win[i], 0);
  const shift = (wins - base.reduce((a, b) => a + b, 0)) / n;
  const p = base.map((x) => Math.min(0.99, Math.max(0.01, x + shift)));
  const side = (won) => {
    const real = new Array(longest).fill(0), luck = new Array(longest).fill(0);
    let run = 0;
    for (let k = 0; k <= n; k++) {
      if (k < n && !!D.win[ix[k]] === won) run++;
      else { if (run) real[Math.min(run, longest) - 1]++; run = 0; }
    }
    const q = (k) => (won ? p[k] : 1 - p[k]);
    for (let a = 0; a < n; a++) {
      let chance = a ? 1 - q(a - 1) : 1;                          // a run starts at a …
      for (let len = 1; len <= longest && a + len <= n; len++) {
        chance *= q(a + len - 1);
        luck[len - 1] += len === longest ? chance : chance * (a + len < n ? 1 - q(a + len) : 1);   // … and ends len games on
      }
    }
    return { real, luck };
  };
  // do results follow the one before? (each game's surprise times the last one's)
  let s = 0, v = 0;
  for (let k = 1; k < n; k++) { s += (D.win[ix[k]] - p[k]) * (D.win[ix[k - 1]] - p[k - 1]); v += p[k] * (1 - p[k]) * p[k - 1] * (1 - p[k - 1]); }
  const z = s / Math.sqrt(v), pValue = zTestP(z);
  return { wins: side(true), losses: side(false), z, p: pValue, verdict: pValue >= 0.05 ? 'chance' : z > 0 ? 'streaky' : 'alternating' };
}

// The same numbers every time, so the forecast doesn't flicker.
function seeded(seed) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Plays the next games out 2,000 times: your level (its uncertainty, and the drift it has shown before), opponents
// like your recent ones, and GeoGuessr's rating formula.
export function forecast(D, ix, now, lvl, { games = 100, runs = 2000 } = {}) {
  if (!lvl) return null;
  const s = summary(D, ix), K = D.k || s.gain + s.loss, rnd = seeded(7);
  const gaps = ix.slice(-200).map((i) => theirs(D, i) - D.before[i]);
  const paths = new Float64Array(runs * (games + 1));
  const normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()), step = Math.sqrt(lvl.drift);
  for (let r = 0; r < runs; r++) {
    let mine = lvl.rating + lvl.se * normal();
    let rating = now;
    paths[r * (games + 1)] = now;
    for (let g = 1; g <= games; g++) {
      if (step) mine += step * normal();
      const gap = gaps[Math.floor(rnd() * gaps.length)], e = expectedScore(0, gap);
      rating += rnd() < expectedScore(mine, rating + gap) ? K * (1 - e) : -K * e;
      paths[r * (games + 1) + g] = rating;
    }
  }
  const steps = [];
  const column = new Float64Array(runs);
  for (let g = 0; g <= games; g++) {
    for (let r = 0; r < runs; r++) column[r] = paths[r * (games + 1) + g];
    column.sort();
    const q = (x) => column[Math.min(runs - 1, Math.floor(x * runs))];
    steps.push({ g, lo: q(0.1), q1: q(0.25), mid: q(0.5), q3: q(0.75), hi: q(0.9) });
  }
  return { steps, games,
    // chance of touching a rating at some point within the next `within` games
    reach(target, within = games) {
      const up = target >= now;
      let hits = 0;
      for (let r = 0; r < runs; r++) for (let g = 0, at = r * (games + 1); g <= within; g++) if (up ? paths[at + g] >= target : paths[at + g] <= target) { hits++; break; }
      return hits / runs;
    } };
}

// ---------------------------------------------------------------- climbs and falls
// The biggest rises and drops, none overlapping another of its kind.
export function swings(D, ix, count = 3) {
  const r = ix.length ? [D.before[ix[0]], ...ix.map((i) => D.after[i])] : [];
  const find = (sign) => {
    const out = [];
    const search = (a, b) => {
      let best = null, low = a;
      for (let k = a + 1; k <= b; k++) {
        if (sign * r[k] < sign * r[low]) low = k;
        const size = sign * (r[k] - r[low]);
        if (size > 0 && (!best || size > best.size)) best = { a: low, b: k, size };
      }
      if (best) { out.push(best); if (best.size >= 60) { search(a, best.a); search(best.b, b); } }
    };
    if (r.length > 1) search(0, r.length - 1);
    return out.filter((x) => x.size >= 30).sort((x, y) => y.size - x.size).slice(0, count).map(({ a, b }) => {
      const part = ix.slice(a, b);
      return { from: r[a], to: r[b], first: part[0], last: part[part.length - 1], ...summary(D, part) };
    });
  };
  return { climbs: find(1), falls: find(-1) };
}

export function days(D, ix) {
  const out = new Map();
  for (const i of ix) { const d = D.games[i].date; if (!out.has(d)) out.set(d, []); out.get(d).push(i); }
  return new Map([...out].map(([d, list]) => [d, summary(D, list)]));
}

// ---------------------------------------------------------------- sessions
export function sessionReport(D, ix) {
  const list = sessionList(D, ix), real = list.filter((s) => s.n >= 3);
  // average ELO at each position in a session; every session counts at every position it reached
  const curve = [];
  for (let k = 1; k <= 20; k++) {
    const at = ix.filter((i) => D.gameNo[i] === k);
    if (at.length < 15) break;
    const s = summary(D, at);
    let v = 0;
    for (const i of at) v += (D.change[i] - s.perGame) ** 2;
    const half = 1.96 * Math.sqrt(v / (s.n - 1) / s.n);
    curve.push({ k, n: s.n, y: s.perGame, winRate: s.winRate, lo: s.perGame - half, hi: s.perGame + half });
  }
  return { list, real, curve, up: real.filter((s) => s.net > 0).length / real.length, length: mean(list.map((s) => s.n)),
    size: mean(real.map((s) => Math.abs(s.net))), endWin: mean(real.map((s) => D.win[s.ix[s.ix.length - 1]])), winRate: summary(D, ix).winRate };
}

// How many sessions ended in each 25-point step; the ends are open.
export function sessionResults(real) {
  const edge = 100, step = 25, bars = [];
  for (let a = -edge - step; a < edge + step; a += step) bars.push({ from: a, to: a + step, n: 0, open: a < -edge ? 'low' : a >= edge ? 'high' : null });
  for (const s of real) bars[Math.max(0, Math.min(bars.length - 1, Math.floor((s.net + edge + step) / step)))].n++;
  return bars;
}

// ---------------------------------------------------------------- how matches end, records, missing games
// HP left at the end: losses to the left (what the opponent had left), wins to the right (what you had left).
export function margins(D, ix) {
  const bars = Array.from({ length: 12 }, (_, k) => ({ from: (k - 6) * 1000, to: (k - 5) * 1000, n: 0 }));
  let n = 0;
  for (const i of ix) {
    const g = D.games[i];
    if (g.hp === null) continue;
    const hp = Math.min(5999, D.win[i] ? g.hp : g.oppHp);
    bars[D.win[i] ? 6 + Math.floor(hp / 1000) : 5 - Math.floor(hp / 1000)].n++; n++;
  }
  return { bars, n };
}

// Only duels ratings decay. A team rating never changes without a game, so there a drop is a missing game (see gaps).
export function decay(D, ix) {
  ix = ix.filter((i) => !D.team[i]);
  return [['1 day', 1, 1], ['2–3 days', 2, 3], ['4–7 days', 4, 7], ['8–30 days', 8, 30], ['Over 30 days', 31, Infinity]].map(([label, lo, hi]) => {
    const v = ix.filter((i) => D.gapDays[i] >= lo && D.gapDays[i] <= hi && !Number.isNaN(D.decay[i])).map((i) => Math.max(0, D.decay[i]));
    return { label, n: v.length, avg: mean(v), most: v.length ? Math.max(...v) : 0, total: v.reduce((s, x) => s + x, 0) };
  }).filter((r) => r.n > 0);
}

// Descriptions of how matches went. These are results, not causes, so nothing here is tested or called an effect.
export function matches(D, ix, settings) {
  const g = D.games;
  const left = (i) => Math.max(g[i].hp, g[i].oppHp);
  const hp = ix.filter((i) => g[i].hp !== null), rounds = ix.filter((i) => g[i].rounds !== null);
  const rows = (list, specs) => specs.map(([label, test]) => ({ label, ...summary(D, list.filter(test)) })).filter((r) => r.n > 0);
  const avg = (list, get) => mean(list.map(get));
  return {
    length: rows(rounds, [['5 rounds or fewer', (i) => g[i].rounds <= 5], ['6–7 rounds', (i) => g[i].rounds >= 6 && g[i].rounds <= 7],
                          ['8–9 rounds', (i) => g[i].rounds >= 8 && g[i].rounds <= 9], ['10+ rounds', (i) => g[i].rounds >= 10]]),
    close: rows(hp, [[`Close (winner had ${settings.closeHp.toLocaleString('en-US')} HP or less)`, (i) => left(i) <= settings.closeHp], ['Everything else', (i) => left(i) > settings.closeHp]]),
    byMode: MODES.map((m) => {
      const r = rounds.filter((i) => g[i].mode === m), h = hp.filter((i) => g[i].mode === m);
      return { mode: m, n: Math.max(r.length, h.length), rounds: avg(r, (i) => g[i].rounds), hpWin: avg(h.filter((i) => D.win[i]), (i) => g[i].hp),
               hpLoss: avg(h.filter((i) => !D.win[i]), (i) => g[i].oppHp), close: h.length ? h.filter((i) => left(i) <= settings.closeHp).length / h.length : NaN };
    }).filter((r) => r.n > 0),
  };
}

export function records(D, ix) {
  if (!ix.length) return null;
  const best = (list, get) => list.reduce((b, x) => (b === null || get(x) > get(b) ? x : b), null);
  const s = sessionList(D, ix);
  const upsets = ix.filter((i) => D.win[i] && D.games[i].opp !== null && D.games[i].opp > D.before[i]);
  return { peak: best(ix, (i) => D.after[i]), bestSession: best(s, (x) => x.net), worstSession: best(s, (x) => -x.net),
           bestMonth: best(months(D, ix), (m) => m.net), upset: best(upsets, (i) => D.games[i].opp - D.before[i]), ...streaks(D, ix) };
}

// Places where the rating moved between two recorded games with nothing to explain it: a game is missing there.
// In duels a drop after a day or more away can be decay, so only other moves count.
export function gaps(D, format) {
  const team = format === 'team' ? 1 : 0, out = [];
  for (let i = 0; i < D.n; i++) {
    const p = D.before1[i], moved = -D.decay[i];
    if (D.team[i] !== team || !moved || Number.isNaN(moved)) continue;
    if (!team && moved < 0 && D.gapDays[i] >= 1) continue;
    const a = D.games[p], b = D.games[i];
    out.push({ key: `${a.id}|${b.id}`, a, b, moved, from: D.after[p], to: D.before[i] });
  }
  return out;
}

