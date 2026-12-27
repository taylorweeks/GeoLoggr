// The stats engine: turns the list of games into everything the dashboard shows.
//
// The yardstick is ELO per game rather than win %. ELO already accounts for who you played (beating a stronger
// player pays more, losing to a weaker one costs more), so "worse on Tuesdays" can't just mean "tougher
// opponents on Tuesdays", and it works for old games that have no opponent rating.
//
// Two safeguards against mistaking luck for a pattern:
//   - games in one session aren't independent, so uncertainty is measured across sessions as well as games
//   - many groups are compared at once, so results are held to a false-discovery rate, not a bare p < 0.05
import { tTestP, zTestP, tCrit, falseDiscovery, clusteredRegression } from './math.js';
import { MODES, byTime } from './games.js';

const DAY = 86400000;
export const ELO_SCALE = 400;
export const expectedScore = (mine, theirs) => 1 / (1 + 10 ** ((theirs - mine) / ELO_SCALE));

// ---------------------------------------------------------------- per-game facts (computed once per change to the data)
export function derive(allGames, { sessionGap = 60 } = {}) {
  const games = allGames.slice().sort(byTime);
  const n = games.length;
  const D = {
    n, games,
    team: new Uint8Array(n), win: new Uint8Array(n), change: new Float64Array(n), day: new Int32Array(n),
    before: new Float64Array(n), after: new Float64Array(n), known: new Uint8Array(n),   // rating; known = recorded, not worked out
    exp: new Float64Array(n).fill(NaN),          // chance of winning from the two ratings
    session: new Int32Array(n), gameNo: new Int32Array(n), sessionMin: new Float64Array(n).fill(NaN),
    prev: new Int32Array(n).fill(-1),            // previous game in the same session
    daysOff: new Float64Array(n).fill(NaN),      // days without playing before this session
    hour: new Int8Array(n).fill(-1), weekday: new Int8Array(n), mapNo: new Int32Array(n),
    before1: new Int32Array(n).fill(-1),         // the game before this one of the same type, in any session
    decay: new Float64Array(n).fill(NaN), gapDays: new Float64Array(n).fill(NaN),
    sessions: 0,
  };
  games.forEach((g, i) => {
    D.team[i] = g.format === 'team' ? 1 : 0;
    D.change[i] = g.change; D.win[i] = g.change > 0 ? 1 : 0;
    D.day[i] = Math.floor(g.t / DAY);
    D.weekday[i] = (D.day[i] + 3) % 7;           // 0 = Monday
    if (g.time) D.hour[i] = +g.time.slice(0, 2);
  });
  ratings(D, 0); ratings(D, 1);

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
      D.before1[i] = same;
      D.gapDays[i] = D.day[i] - D.day[same];
      if (D.known[i] && D.known[same]) D.decay[i] = D.after[same] - D.before[i];
    }
    if (g.opp !== null) D.exp[i] = expectedScore(D.before[i], g.opp);
    if (g.map) { const k = f + g.map.toLowerCase(); const c = (seen.get(k) || 0) + 1; seen.set(k, c); D.mapNo[i] = c; }
    lastOf[f] = i;
    if (g.time) lastTimed = i;
  }
  D.sessions = first.length;
  const losses = [0, 1].map((f) => mean(range(n).filter((i) => D.team[i] === f && !D.win[i]).map((i) => D.change[i])));
  // was the opponent stronger? from the ratings, else from the size of a loss (small loss = stronger opponent)
  D.stronger = (i) => (Number.isNaN(D.exp[i]) ? (D.win[i] ? null : D.change[i] > losses[D.team[i]]) : D.exp[i] < 0.5);
  return D;
}

// Recorded ratings are used as they are; gaps are filled from the ELO changes on either side.
function ratings(D, f) {
  const ix = range(D.n).filter((i) => D.team[i] === f);
  const k = ix.findIndex((i) => D.games[i].rating !== null);
  let r;
  if (k < 0) r = 1000;
  else { r = D.games[ix[k]].rating; for (let j = k; j >= 0; j--) r -= D.change[ix[j]]; }
  for (const i of ix) {
    const g = D.games[i];
    if (g.rating !== null) { D.known[i] = 1; D.after[i] = g.rating; D.before[i] = g.rating - g.change; }
    else { D.before[i] = r; D.after[i] = r + g.change; }
    r = D.after[i];
  }
}

const range = (n) => Array.from({ length: n }, (_, i) => i);
const mean = (a) => { let s = 0; for (const v of a) s += v; return a.length ? s / a.length : NaN; };

// ---------------------------------------------------------------- filters
// filter: { format, modes: Set|null, from, to (YYYY-MM-DD|null), days, last }
export function select(D, filter, today = Date.now()) {
  const f = filter.format === 'team' ? 1 : 0;
  const d = new Date(today);
  const now = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
  const from = filter.days ? now - filter.days + 1 : filter.from ? Date.parse(filter.from) / DAY : -Infinity;
  const to = filter.to ? Date.parse(filter.to) / DAY : Infinity;
  let out = [];
  for (let i = 0; i < D.n; i++) {
    if (D.team[i] !== f || D.day[i] < from || D.day[i] > to) continue;
    if (filter.modes && filter.modes.size && !filter.modes.has(D.games[i].mode)) continue;
    out.push(i);
  }
  if (filter.last) out = out.slice(-filter.last);
  return out;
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

export function sessionList(D, ix) {
  const out = [];
  for (const i of ix) {
    let s = out[out.length - 1];
    if (!s || s.id !== D.session[i]) out.push(s = { id: D.session[i], date: D.games[i].date, time: D.games[i].time, ix: [] });
    s.ix.push(i);
  }
  for (const s of out) Object.assign(s, summary(D, s.ix));
  return out;
}

export function months(D, ix) {
  const out = [];
  for (const i of ix) {
    const key = D.games[i].date.slice(0, 7);
    let m = out[out.length - 1];
    if (!m || m.key !== key) out.push(m = { key, ix: [] });
    m.ix.push(i);
  }
  for (const m of out) { Object.assign(m, summary(D, m.ix)); m.end = D.after[m.ix[m.ix.length - 1]]; }
  return out;
}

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

// ---------------------------------------------------------------- comparisons
// Is a group's average different from the others' (or, with no others, from zero)?
// The standard error is the larger of the plain one and the one that treats each session as a single unit;
// degrees of freedom come from the number of sessions. Both choices err towards "could be luck".
function compare(D, a, b) {
  const part = (ix) => {
    const m = mean(ix.map((i) => D.change[i]));
    const sess = new Map();
    let ss = 0;
    for (const i of ix) { const e = D.change[i] - m; ss += e * e; sess.set(D.session[i], (sess.get(D.session[i]) || 0) + e); }
    return { m, n: ix.length, sess, plain: ss / (ix.length - 1) / ix.length };
  };
  const A = part(a), B = b ? part(b) : null;
  const G = new Set([...A.sess.keys(), ...(B ? B.sess.keys() : [])]);
  let v = 0;
  for (const s of G) { const u = (A.sess.get(s) || 0) / A.n - (B ? (B.sess.get(s) || 0) / B.n : 0); v += u * u; }
  v *= G.size / (G.size - 1);
  const se = Math.sqrt(Math.max(v, A.plain + (B ? B.plain : 0)));
  const df = Math.min(A.sess.size, B ? B.sess.size : Infinity) - 1;
  const diff = A.m - (B ? B.m : 0);
  if (!(se > 0) || df < 4) return null;
  const half = tCrit(df) * se;
  return { diff, se, df, p: tTestP(diff / se, df), lo: diff - half, hi: diff + half };
}

// clear: holds up after allowing for every comparison made · hint: unlikely by luck on its own, but not proven
export function verdict(row) {
  if (row.p == null) return 'few';
  if (row.q < 0.05) return 'clear';
  if (row.p < 0.05) return 'hint';
  return 'none';
}
// roughly how many games (at the same mix) before an effect this size would be clear, if it is real
function gamesNeeded(row, total) {
  if (row.verdict !== 'hint') return null;
  const z = 3.6;   // about q < 0.05 among many comparisons, with 80% power
  return Math.ceil(total * (z * row.se / Math.abs(row.diff)) ** 2 / 50) * 50;
}
function judge(rows, total) {
  const q = falseDiscovery(rows.map((r) => (r.mirror ? null : r.p)));
  rows.forEach((r, k) => { r.q = q[k]; });
  for (const r of rows) { if (r.mirror) r.q = r.mirror.q; r.verdict = verdict(r); r.needed = gamesNeeded(r, total); }
  return rows;
}

// ---------------------------------------------------------------- breakdowns
// Every group is fixed here in advance and is the same for everyone. None was chosen by looking at results,
// which is what makes the tests mean anything. `say` and `than` make the sentence "<say>: +2 ELO a game better than <than>".
export function breakdownSpecs(D, settings) {
  const g = D.games, has = (v) => !Number.isNaN(v);
  const prevLoss = (i) => D.prev[i] >= 0 && !D.win[D.prev[i]];
  const left = (i) => { const x = g[D.prev[i]]; return x.hp === null ? NaN : Math.max(x.hp, x.oppHp); };
  const between = (get, lo, hi) => (i) => get(i) >= lo && get(i) <= hi;
  return [
    { id: 'mode', group: 'Mode', title: 'Mode', ask: 'Which mode earns you the most rating?', all: () => true,
      rows: MODES.map((m) => ({ label: m, say: `playing ${m}`, mode: m, test: (i) => g[i].mode === m })) },
    { id: 'switch', group: 'Mode', title: 'Switching modes', ask: 'Does changing mode mid-session cost you?', all: (i) => D.prev[i] >= 0,
      rows: [{ label: 'Same mode as the game before', say: 'when you stay in the same mode', test: (i) => g[i].mode === g[D.prev[i]].mode },
             { label: 'Just switched mode', say: 'right after switching mode', test: (i) => g[i].mode !== g[D.prev[i]].mode }] },
    { id: 'time', group: 'When you play', title: 'Time of day', ask: 'Are you sharper at certain hours?', all: (i) => D.hour[i] >= 0,
      rows: [{ label: 'Morning', note: '5 am – noon', say: 'in the morning', test: (i) => D.hour[i] >= 5 && D.hour[i] < 12 },
             { label: 'Afternoon', note: 'noon – 5 pm', say: 'in the afternoon', test: (i) => D.hour[i] >= 12 && D.hour[i] < 17 },
             { label: 'Evening', note: '5 – 10 pm', say: 'in the evening', test: (i) => D.hour[i] >= 17 && D.hour[i] < 22 },
             { label: 'Night', note: '10 pm – 5 am', say: 'at night', test: (i) => D.hour[i] >= 22 || D.hour[i] < 5 }] },
    { id: 'weekday', group: 'When you play', title: 'Day of the week', ask: 'Is any day better or worse?', all: () => true,
      rows: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d, k) => ({ label: d, say: `on ${d}s`, test: (i) => D.weekday[i] === k })) },
    { id: 'gameno', group: 'Sessions', title: 'Game of the session', ask: 'Do you need a warm-up, and do you fade?', all: () => true,
      rows: [['First game', 1, 1, 'in the first game of a session'], ['Games 2–3', 2, 3, 'in games 2–3 of a session'], ['Games 4–6', 4, 6, 'in games 4–6 of a session'],
             ['Games 7–10', 7, 10, 'in games 7–10 of a session'], ['Game 11 onwards', 11, Infinity, 'from game 11 of a session onwards']]
        .map(([label, lo, hi, say]) => ({ label, say, test: between((i) => D.gameNo[i], lo, hi) })) },
    { id: 'minutes', group: 'Sessions', title: 'Time into the session', ask: 'How long do you stay at your best?', all: (i) => has(D.sessionMin[i]),
      rows: [['First 30 minutes', 0, 29.99, 'in the first 30 minutes'], ['30–60 minutes', 30, 59.99, '30–60 minutes into a session'],
             ['1–2 hours', 60, 119.99, '1–2 hours into a session'], ['Over 2 hours', 120, Infinity, 'more than 2 hours into a session']]
        .map(([label, lo, hi, say]) => ({ label, say, test: between((i) => D.sessionMin[i], lo, hi) })) },
    { id: 'break', group: 'Sessions', title: 'Time off before the session', ask: 'Does a break help or hurt?', all: (i) => has(D.daysOff[i]),
      rows: [['Same day', 0, 0, 'in a second session on the same day'], ['Played the day before', 1, 1, 'when you also played the day before'],
             ['2–3 days', 2, 3, 'after 2–3 days off'], ['4–7 days', 4, 7, 'after 4–7 days off'], ['8+ days', 8, Infinity, 'after 8 or more days off']]
        .map(([label, lo, hi, say]) => ({ label, say, test: between((i) => D.daysOff[i], lo, hi) })) },
    { id: 'previous', group: 'Momentum', title: 'After the previous game', ask: 'Does the last result carry over?', all: (i) => D.prev[i] >= 0,
      rows: [{ label: 'After a win', say: 'right after a win', test: (i) => !prevLoss(i) },
             { label: 'After a loss', say: 'right after a loss', test: prevLoss }] },
    { id: 'lossKind', group: 'Momentum', title: 'After a loss, by kind of loss', ask: 'Which losses stay with you? Compared with your other games after a loss.', all: prevLoss,
      rows: [{ label: 'To a stronger opponent', say: 'after losing to a stronger opponent', than: 'after other losses', test: (i) => D.stronger(D.prev[i]) === true },
             { label: 'To an equal or weaker opponent', say: 'after losing to an equal or weaker opponent', than: 'after other losses', test: (i) => D.stronger(D.prev[i]) === false }] },
    { id: 'lossSize', group: 'Momentum', title: 'After a loss, by how close it was', ask: 'Compared with your other games after a loss.', all: (i) => prevLoss(i) && has(left(i)),
      rows: [{ label: 'Close loss', note: `${settings.closeHp.toLocaleString('en-US')} HP or less in it`, say: 'after a close loss', than: 'after a clear one', test: (i) => left(i) <= settings.closeHp },
             { label: 'Clear loss', say: 'after a clear loss', than: 'after a close one', test: (i) => left(i) > settings.closeHp }] },
    { id: 'familiar', group: 'Maps', title: 'Map familiarity', ask: 'Are new maps costing you?', all: (i) => D.mapNo[i] > 0,
      rows: [['First 3 games on a map', 1, 3, 'in your first 3 games on a map'], ['Games 4–10', 4, 10, 'in games 4–10 on a map'], ['Game 11 onwards', 11, Infinity, 'on maps you have played more than 10 times']]
        .map(([label, lo, hi, say]) => ({ label, say, test: between((i) => D.mapNo[i], lo, hi) })) },
  ];
}

function groupRows(D, universe, rows, minGames) {
  return rows.map((r) => {
    const inside = [], outside = [];
    for (const i of universe) (r.test(i) ? inside : outside).push(i);
    const enough = inside.length >= minGames && outside.length >= minGames;
    const c = enough ? compare(D, inside, outside) : null;
    return { ...r, ...summary(D, inside), diff: null, p: null, lo: null, hi: null, se: null, ...(c || {}) };
  }).filter((r) => r.n > 0);
}

export function breakdowns(D, ix, settings) {
  const out = breakdownSpecs(D, settings).map((s) => {
    const universe = ix.filter(s.all);
    const rows = groupRows(D, universe, s.rows, settings.minGames);
    // two groups that make up everything are one comparison seen from both sides: count it once
    if (rows.length === 2 && rows[0].n + rows[1].n === universe.length) rows[1].mirror = rows[0];
    return { id: s.id, group: s.group, title: s.title, ask: s.ask, n: universe.length, rows };
  });
  judge(out.flatMap((b) => b.rows), ix.length);
  return out;
}

// Is each mode gaining or losing rating? (compared with zero, not with the other modes)
export function byMode(D, ix, settings) {
  const rows = MODES.map((m) => {
    const inside = ix.filter((i) => D.games[i].mode === m);
    const c = inside.length >= settings.minGames ? compare(D, inside, null) : null;
    const recent = summary(D, inside.slice(-30));
    return { mode: m, ...summary(D, inside), recent, diff: null, p: null, ...(c || {}) };
  }).filter((r) => r.n > 0);
  return judge(rows, ix.length);
}

export function maps(D, ix, settings) {
  const names = new Map();
  const known = ix.filter((i) => D.games[i].map);
  for (const i of known) { const k = D.games[i].map.toLowerCase(); if (!names.has(k)) names.set(k, { label: D.games[i].map, ix: [] }); names.get(k).ix.push(i); }
  const rows = [...names.values()].map(({ label, ix: inside }) => {
    let c = null;
    if (inside.length >= settings.minGames && known.length - inside.length >= settings.minGames) {
      const set = new Set(inside);
      c = compare(D, inside, known.filter((i) => !set.has(i)));
    }
    const modes = {};
    for (const m of MODES) { const s = summary(D, inside.filter((i) => D.games[i].mode === m)); if (s.n) modes[m] = s; }
    return { label, say: `on ${label}`, ...summary(D, inside), modes, last: D.games[inside[inside.length - 1]].date, diff: null, p: null, ...(c || {}) };
  });
  return { rows: judge(rows, ix.length).sort((a, b) => b.n - a.n), n: known.length };
}

// ---------------------------------------------------------------- opponents
export function opponents(D, ix, settings) {
  const rated = ix.filter((i) => !Number.isNaN(D.exp[i]));
  const gap = (i) => D.games[i].opp - D.before[i];
  const rows = [
    { label: 'All rated opponents', total: true, test: () => true },
    { label: '100+ stronger', test: (i) => gap(i) >= 100 },
    { label: '30–99 stronger', test: (i) => gap(i) >= 30 && gap(i) < 100 },
    { label: 'Evenly matched', note: 'within 30', test: (i) => Math.abs(gap(i)) < 30 },
    { label: '30–99 weaker', test: (i) => gap(i) <= -30 && gap(i) > -100 },
    { label: '100+ weaker', test: (i) => gap(i) <= -100 },
  ].map((r) => {
    const inside = rated.filter(r.test);
    let e = 0, v = 0;
    for (const i of inside) { e += D.exp[i]; v += D.exp[i] * (1 - D.exp[i]); }
    const s = summary(D, inside);
    const se = Math.sqrt(v) / s.n;
    const diff = s.winRate - e / s.n;
    const ok = s.n >= settings.minGames;
    return { ...r, ...s, expected: e / s.n, extra: s.w - e, diff: s.n ? diff : null, se,
             p: ok ? zTestP(diff / se) : null, lo: diff - 1.96 * se, hi: diff + 1.96 * se };
  }).filter((r) => r.n > 0);
  return { rows: judge(rows, ix.length), n: rated.length };
}

// The rating at which your recent results are exactly what the ratings predict: a truer read of your strength
// than the current number, which also carries the last few games' luck.
export function level(D, ix, window = 200) {
  const use = ix.slice(-window);
  if (use.length < 30) return null;
  let wins = 0, guessed = 0;
  const opp = use.map((i) => { wins += D.win[i]; if (D.games[i].opp === null) { guessed++; return D.before[i]; } return D.games[i].opp; });
  if (wins === 0 || wins === use.length) return null;
  let lo = 0, hi = 5000;
  const at = (r) => opp.reduce((s, o) => s + expectedScore(r, o), 0);
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (at(mid) < wins) lo = mid; else hi = mid; }
  const r = (lo + hi) / 2;
  const info = opp.reduce((s, o) => { const e = expectedScore(r, o); return s + e * (1 - e); }, 0);
  const se = ELO_SCALE / Math.LN10 / Math.sqrt(info);
  return { rating: r, lo: r - 1.96 * se, hi: r + 1.96 * se, n: use.length, guessed, now: D.after[ix[ix.length - 1]] };
}

// ---------------------------------------------------------------- everything at once
// One regression with all factors together, so overlapping ones (late at night AND deep in a session) are separated.
export function combined(D, ix, settings) {
  if (ix.length < 150) return { need: 150, n: ix.length };
  const count = {};
  for (const i of ix) count[D.games[i].mode] = (count[D.games[i].mode] || 0) + 1;
  const base = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
  const timed = (i) => D.hour[i] >= 0;
  const factors = [
    ...MODES.filter((m) => m !== base).map((m) => ({ label: `${m} instead of ${base}`, get: (i) => +(D.games[i].mode === m) })),
    { label: 'Switched mode since the last game', get: (i) => +(D.prev[i] >= 0 && D.games[i].mode !== D.games[D.prev[i]].mode) },
    { label: 'Morning instead of evening', get: (i) => +(D.hour[i] >= 5 && D.hour[i] < 12) },
    { label: 'Afternoon instead of evening', get: (i) => +(D.hour[i] >= 12 && D.hour[i] < 17) },
    { label: 'Night instead of evening', get: (i) => +(timed(i) && (D.hour[i] >= 22 || D.hour[i] < 5)) },
    { label: 'Weekend', get: (i) => +(D.weekday[i] >= 5) },
    { label: 'First game of a session', get: (i) => +(D.gameNo[i] === 1) },
    { label: 'Every 5 games into a session', scale: true, get: (i) => (D.gameNo[i] - 1) / 5 },
    { label: 'Last game was a loss', get: (i) => +(D.prev[i] >= 0 && !D.win[D.prev[i]]) },
    { label: 'First session after 4+ days off', get: (i) => +(D.daysOff[i] >= 4) },
    { label: 'One of your first 3 games on the map', get: (i) => +(D.mapNo[i] >= 1 && D.mapNo[i] <= 3) },
  ];
  const usable = factors.map((f) => {
    const col = Float64Array.from(ix, f.get);
    const n = col.reduce((s, v) => s + (v !== 0), 0);
    return { ...f, col, n };
  }).filter((f) => f.n >= settings.minGames && ix.length - f.n >= settings.minGames || (f.scale && f.n >= settings.minGames));
  const nuisance = [Float64Array.from(ix, () => 1), Float64Array.from(ix, (i) => +!timed(i)), Float64Array.from(ix, (i) => +!D.mapNo[i])];
  const fit = clusteredRegression([...nuisance, ...usable.map((f) => f.col)], Float64Array.from(ix, (i) => D.change[i]), Int32Array.from(ix, (i) => D.session[i]));
  if (fit.df < 20) return { needSessions: 21, sessions: fit.df + 1, n: ix.length };
  const rows = usable.map((f, k) => {
    const c = fit.coef[nuisance.length + k];
    if (!c || !(c.se > 0)) return null;
    const half = tCrit(fit.df) * c.se;
    return { label: f.label, n: f.n, scale: !!f.scale, diff: c.beta, se: c.se, p: tTestP(c.beta / c.se, fit.df), lo: c.beta - half, hi: c.beta + half };
  }).filter(Boolean);
  return { rows: judge(rows, ix.length), n: ix.length, base };
}

// ---------------------------------------------------------------- form, decay, how matches go, records
export function form(D, ix, settings, recent = 50, before = 200) {
  const a = ix.slice(-recent), b = ix.slice(-recent - before, -recent);
  if (a.length < recent || b.length < settings.minGames) return null;
  const c = compare(D, a, b);
  if (!c) return null;
  const row = { recent: summary(D, a), before: summary(D, b), ...c, q: c.p };
  row.verdict = c.p < 0.05 ? 'clear' : 'none';
  return row;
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

// The strongest result of each comparison, for the overview. One each: if one mode is bad, the others look good
// by contrast, and that is the same finding again.
export function findings(tables) {
  const strength = (r) => Math.abs(r.diff / r.se);
  const order = (a, b) => (a.verdict === b.verdict ? strength(b) - strength(a) : a.verdict === 'clear' ? -1 : 1);
  return tables.map((rows) => rows.filter((r) => !r.mirror && (r.verdict === 'clear' || r.verdict === 'hint')).sort(order)[0]).filter(Boolean).sort(order);
}
