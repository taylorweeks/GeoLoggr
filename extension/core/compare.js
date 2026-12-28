// Comparisons: does a mode, an hour or a habit really change your results, or is it luck?
//
// The yardstick is ELO per game rather than win %. ELO already accounts for who you played (beating a stronger
// player pays more, losing to a weaker one costs more), so "worse on Tuesdays" can't just mean "tougher
// opponents on Tuesdays".
//
// It is also corrected for how strong you were at the time. In a slump the rating runs behind your level and every
// game costs a little extra, so whatever you happened to do more of then would look bad through no fault of its own.
//
// Two safeguards against mistaking luck for a pattern:
//   - games in one session aren't independent, so uncertainty is measured across sessions as well as games
//   - many groups are compared at once, so results are held to a false-discovery rate, not a bare p < 0.05
import { tTestP, zTestP, tCrit, falseDiscovery, clusteredRegression } from './math.js';
import { MODES } from './games.js';
import { summary } from './derive.js';
import { steady } from './insight.js';

// ---------------------------------------------------------------- comparisons
// Is a group's average different from the others' (or, with no others, from zero)?
// The standard error is the larger of the plain one and the one that treats each session as a single unit;
// degrees of freedom come from the number of sessions. Both choices err towards "could be luck".
const compare = (D, a, b, value = D.change) => contrast(a, b, value, D.session, D.sessions);

// a, b: positions in `value`; cluster[position]: which group of related entries it belongs to, out of `clusters`
export function contrast(a, b, value, cluster, clusters) {
  const sum = new Float64Array(clusters), seen = new Uint8Array(clusters);   // seen: 1 = in a, 2 = in b
  const part = (ix, sign, mark) => {
    let total = 0, squares = 0, groups = 0;
    for (const i of ix) total += value[i];
    const m = total / ix.length;
    for (const i of ix) {
      const e = value[i] - m, s = cluster[i];
      squares += e * e; sum[s] += sign * e / ix.length;
      if (!(seen[s] & mark)) { seen[s] |= mark; groups++; }
    }
    return { m, groups, plain: squares / (ix.length - 1) / ix.length };
  };
  const A = part(a, 1, 1), B = b ? part(b, -1, 2) : null;
  let v = 0, G = 0;
  for (let s = 0; s < clusters; s++) if (seen[s]) { G++; v += sum[s] * sum[s]; }
  const se = Math.sqrt(Math.max(v * G / (G - 1), A.plain + (B ? B.plain : 0)));
  const df = Math.min(A.groups, B ? B.groups : Infinity) - 1;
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
export function judge(rows, total) {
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
    { id: 'start', group: 'Sessions', title: 'After a slow or fast start', ask: 'Does the start of a session predict the rest? Games 4 onwards, by how the first three went.', all: (i) => D.gameNo[i] > 3,
      rows: [{ label: 'Won 0 or 1 of the first 3', say: 'after a slow start (0 or 1 wins in the first 3 games)', than: 'after a good one', test: (i) => D.start[D.session[i]] <= 1 },
             { label: 'Won 2 or 3 of the first 3', say: 'after a good start (2 or 3 wins in the first 3 games)', than: 'after a slow one', test: (i) => D.start[D.session[i]] >= 2 }] },
    { id: 'previous', group: 'Momentum', title: 'After the previous game', ask: 'Does the last result carry over?', all: (i) => D.prev[i] >= 0,
      rows: [{ label: 'After a win', say: 'right after a win', test: (i) => !prevLoss(i) },
             { label: 'After a loss', say: 'right after a loss', test: prevLoss }] },
    { id: 'lossKind', group: 'Momentum', title: 'After a loss, by kind of loss', ask: 'Which losses stay with you? Compared with your other games after a loss.', all: (i) => prevLoss(i) && has(D.exp[D.prev[i]]),
      rows: [{ label: 'To a stronger opponent', say: 'after losing to a stronger opponent', than: 'after other losses', test: (i) => D.exp[D.prev[i]] < 0.5 },
             { label: 'To an equal or weaker opponent', say: 'after losing to an equal or weaker opponent', than: 'after other losses', test: (i) => D.exp[D.prev[i]] >= 0.5 }] },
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
    const c = enough ? compare(D, inside, outside, steady(D)) : null;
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
      c = compare(D, inside, known.filter((i) => !set.has(i)), steady(D));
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
  const gap = (i) => D.opp[i] - D.before[i];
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
  return { rows: judge(rows, ix.length), n: rated.length, workedOut: rated.filter((i) => D.games[i].opp === null).length };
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
  const fit = clusteredRegression([...nuisance, ...usable.map((f) => f.col)], Float64Array.from(ix, (i) => steady(D)[i]), Int32Array.from(ix, (i) => D.session[i]));
  if (fit.df < 20) return { needSessions: 21, sessions: fit.df + 1, n: ix.length };
  const rows = usable.map((f, k) => {
    const c = fit.coef[nuisance.length + k];
    if (!c || !(c.se > 0)) return null;
    const half = tCrit(fit.df) * c.se;
    return { label: f.label, n: f.n, scale: !!f.scale, diff: c.beta, se: c.se, p: tTestP(c.beta / c.se, fit.df), lo: c.beta - half, hi: c.beta + half };
  }).filter(Boolean);
  return { rows: judge(rows, ix.length), n: ix.length, base };
}

// ---------------------------------------------------------------- recent form and headlines
export function form(D, ix, settings, recent = 50, before = 200) {
  const a = ix.slice(-recent), b = ix.slice(-recent - before, -recent);
  if (a.length < recent || b.length < settings.minGames) return null;
  const c = compare(D, a, b);
  if (!c) return null;
  const row = { recent: summary(D, a), before: summary(D, b), ...c, q: c.p };
  row.verdict = c.p < 0.05 ? 'clear' : 'none';
  return row;
}

// The strongest result of each comparison, for the overview. One each: if one mode is bad, the others look good
// by contrast, and that is the same finding again.
export function findings(tables) {
  const strength = (r) => Math.abs(r.diff / r.se);
  const order = (a, b) => (a.verdict === b.verdict ? strength(b) - strength(a) : a.verdict === 'clear' ? -1 : 1);
  return tables.map((rows) => rows.filter((r) => !r.mirror && (r.verdict === 'clear' || r.verdict === 'hint')).sort(order)[0]).filter(Boolean).sort(order);
}
