// Turns the stored games into columns of facts (one array per fact, one entry per game), then picks and sums them.
import { byTime } from './games.js';

const DAY = 86400000;
export const ELO_SCALE = 400;
export const expectedScore = (mine, theirs) => 1 / (1 + 10 ** ((theirs - mine) / ELO_SCALE));

// ---------------------------------------------------------------- per-game facts (computed once per change to the data)
export function derive(allGames, { sessionGap = 60 } = {}) {
  const games = allGames.slice().sort(byTime);
  const n = games.length;
  const D = {
    n, games,
    of: [[], []],                                // positions of the duels, and of the team duels
    team: new Uint8Array(n), win: new Uint8Array(n), change: new Float64Array(n), day: new Int32Array(n),
    before: new Float64Array(n), after: new Float64Array(n), known: new Uint8Array(n),   // rating; known = recorded, not worked out
    opp: new Float64Array(n).fill(NaN),          // opponent's rating: recorded, or worked out from the ELO change
    exp: new Float64Array(n).fill(NaN),          // chance of winning, from the two ratings
    k: null,                                     // the K in GeoGuessr's rating formula, once your own games confirm it
    session: new Int32Array(n), gameNo: new Int32Array(n), sessionMin: new Float64Array(n).fill(NaN),
    prev: new Int32Array(n).fill(-1),            // previous game in the same session
    daysOff: new Float64Array(n).fill(NaN),      // days without playing before this session
    hour: new Int8Array(n).fill(-1), weekday: new Int8Array(n), mapNo: new Int32Array(n),
    decay: new Float64Array(n).fill(NaN), gapDays: new Float64Array(n).fill(NaN),   // since the last game of the same type: rating lost, days
    sessions: 0, start: null,                    // how many sessions; wins in the first three games of each
  };
  games.forEach((g, i) => {
    D.team[i] = g.format === 'team' ? 1 : 0;
    D.change[i] = g.change; D.win[i] = g.change > 0 ? 1 : 0;
    D.day[i] = Math.floor(g.t / DAY);
    D.weekday[i] = (D.day[i] + 3) % 7;           // 0 = Monday
    if (g.time) D.hour[i] = +g.time.slice(0, 2);
    D.of[D.team[i]].push(i);
  });
  for (const ix of D.of) ratings(D, ix);

  // sessions run across both formats: an hour of team duels before a duel is still an hour of play
  const first = [];                              // first game of each session
  const lastOf = [-1, -1];
  let lastTimed = -1;
  const seen = new Map();
  for (let i = 0; i < n; i++) {
    const g = games[i], f = D.team[i], same = lastOf[f];
    let p = -1;
    if (g.time && lastTimed >= 0 && g.t - games[lastTimed].t <= sessionGap * 60000) p = lastTimed;
    else if (same >= 0 && D.day[same] === D.day[i] && !(g.time && games[same].time)) p = same;   // no clock times: one session a day
    if (p >= 0) {
      D.session[i] = D.session[p]; D.gameNo[i] = D.gameNo[p] + 1; D.prev[i] = p;
      D.daysOff[i] = D.daysOff[p];
    } else {
      D.session[i] = first.length; D.gameNo[i] = 1; first.push(i);
      if (i > 0) D.daysOff[i] = D.day[i] - D.day[i - 1];
    }
    const s = games[first[D.session[i]]];
    if (g.time && s.time) D.sessionMin[i] = (g.t - s.t) / 60000;
    if (same >= 0) {
      D.gapDays[i] = D.day[i] - D.day[same];
      if (D.known[i] && D.known[same]) D.decay[i] = D.after[same] - D.before[i];
    }
    if (g.map) { const k = f + g.map.toLowerCase(); const c = (seen.get(k) || 0) + 1; seen.set(k, c); D.mapNo[i] = c; }
    lastOf[f] = i;
    if (g.time) lastTimed = i;
  }
  D.sessions = first.length;
  D.start = new Uint8Array(D.sessions);
  for (let i = 0; i < n; i++) if (D.gameNo[i] <= 3) D.start[D.session[i]] += D.win[i];
  opponentRatings(D);
  return D;
}

// GeoGuessr pays K × (1 − chance of winning) for a win and takes K × (chance of winning) for a loss. So the ELO change
// alone tells how strong the opponent was, even in games where that was never recorded. This is only used when the
// games that do have an opponent rating fit the formula to within rounding.
function opponentRatings(D) {
  const share = (i) => (D.win[i] ? 1 - D.exp[i] : D.exp[i]), check = [];
  let paid = 0, shares = 0, miss = 0;
  for (let i = 0; i < D.n; i++) {
    if (D.games[i].opp === null) continue;
    D.opp[i] = D.games[i].opp;
    D.exp[i] = expectedScore(D.before[i], D.opp[i]);
    if (D.known[i]) { check.push(i); paid += Math.abs(D.change[i]); shares += share(i); }
  }
  if (check.length < 10) return;
  const K = Math.round(paid / shares);
  for (const i of check) miss += (Math.abs(D.change[i]) - K * share(i)) ** 2;
  if (Math.sqrt(miss / check.length) > 0.75) return;
  D.k = K;
  for (let i = 0; i < D.n; i++) {
    if (D.games[i].opp !== null) continue;
    const s = Math.min(0.985, Math.max(0.015, Math.abs(D.change[i]) / K));
    D.exp[i] = D.win[i] ? 1 - s : s;
    D.opp[i] = D.before[i] + ELO_SCALE * Math.log10(1 / D.exp[i] - 1);
  }
}

// Recorded ratings are used as they are; gaps are filled from the ELO changes on either side.
function ratings(D, ix) {
  const k = ix.findIndex((i) => D.games[i].rating !== null);
  let r = 1000;
  if (k >= 0) { r = D.games[ix[k]].rating; for (let j = k; j >= 0; j--) r -= D.change[ix[j]]; }
  for (const i of ix) {
    const g = D.games[i];
    if (g.rating !== null) { D.known[i] = 1; D.after[i] = g.rating; D.before[i] = g.rating - g.change; }
    else { D.before[i] = r; D.after[i] = r + g.change; }
    r = D.after[i];
  }
}

export const mean = (a) => { let s = 0; for (const v of a) s += v; return a.length ? s / a.length : NaN; };

// ---------------------------------------------------------------- filters
// filter: { format, modes: Set|null, hide: Set|null, from, to (YYYY-MM-DD|null), days, last }
export function select(D, { format, modes, hide, from, to, days, last }, today = new Date()) {
  const every = D.of[format === 'team' ? 1 : 0], day = (date) => Date.parse(date) / DAY;
  const lo = days ? Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / DAY - days + 1 : from ? day(from) : -Infinity, hi = to ? day(to) : Infinity;
  const anyDay = lo === -Infinity && hi === Infinity, anyMode = !(modes && modes.size) && !(hide && hide.size);
  // with no filter this is the shared list itself, so whatever was worked out for it before is found again
  const out = anyDay && anyMode ? every : every.filter((i) => {
    const { mode } = D.games[i];
    return D.day[i] >= lo && D.day[i] <= hi && !(hide && hide.has(mode)) && !(modes && modes.size && !modes.has(mode));
  });
  return last && last < out.length ? out.slice(-last) : out;
}

// Your rating after the last of these games. If games of a hidden mode came straight after it, they still moved the
// rating, so it is counted after them.
export function ratingNow(D, ix, hide) {
  let i = ix[ix.length - 1];
  const every = D.of[D.team[i]];
  if (hide && hide.size) for (let k = every.indexOf(i) + 1; k < every.length && hide.has(D.games[every[k]].mode); k++) i = every[k];
  return D.after[i];
}

// ---------------------------------------------------------------- summaries
export function summary(D, ix) {
  let w = 0, net = 0, up = 0, down = 0;
  for (const i of ix) { const c = D.change[i]; net += c; if (c > 0) { w++; up += c; } else down -= c; }
  const n = ix.length, l = n - w;
  const gain = w ? up / w : NaN, loss = l ? down / l : NaN;
  return { n, w, l, net, winRate: n ? w / n : NaN, perGame: n ? net / n : NaN, gain, loss, breakEven: loss / (gain + loss) };
}

export function streaks(D, ix) {
  let run = 0, bestW = 0, bestL = 0;
  for (const i of ix) {
    run = D.win[i] ? (run > 0 ? run + 1 : 1) : (run < 0 ? run - 1 : -1);
    bestW = Math.max(bestW, run); bestL = Math.max(bestL, -run);
  }
  return { current: run, bestW, bestL };
}

// Neighbouring games with the same key, summed up: → [{ key, ix, …summary }]
function group(D, ix, keyOf) {
  const out = [];
  for (const i of ix) {
    const key = keyOf(i);
    if (!out.length || out[out.length - 1].key !== key) out.push({ key, ix: [] });
    out[out.length - 1].ix.push(i);
  }
  return out.map((g) => ({ ...g, ...summary(D, g.ix) }));
}
export const sessionList = (D, ix) => group(D, ix, (i) => D.session[i]).map((s) => ({ ...s, date: D.games[s.ix[0]].date, time: D.games[s.ix[0]].time }));
export const months = (D, ix) => group(D, ix, (i) => D.games[i].date.slice(0, 7)).map((m) => ({ ...m, end: D.after[m.ix[m.ix.length - 1]] }));
export const days = (D, ix) => new Map(group(D, ix, (i) => D.games[i].date).map((d) => [d.key, d]));

// average ELO per game over a sliding window
export function rolling(D, ix, window) {
  const out = [];
  let sum = 0;
  ix.forEach((i, k) => {
    sum += D.change[i];
    if (k >= window) sum -= D.change[ix[k - window]];
    if (k >= window - 1) out.push({ i, k, v: sum / window });
  });
  return out;
}

export function cumulativeByMode(D, ix) {
  const out = {};
  ix.forEach((i, k) => {
    const m = D.games[i].mode;
    const s = out[m] || (out[m] = [{ k: k - 1, v: 0, i }]);
    s.push({ k, v: s[s.length - 1].v + D.change[i], i });
  });
  return out;
}
