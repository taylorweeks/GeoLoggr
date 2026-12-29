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

const NONE = { diff: null, p: null, lo: null, hi: null, se: null };          // not tested

// ---------------------------------------------------------------- comparisons
// Is a group's average different from the others' (or, with no others, from zero)?
// The standard error is the larger of the plain one and the one that treats each session as a single unit;
// degrees of freedom come from the number of sessions. Both choices err towards "could be luck".
const compare = (D, a, b, value = D.change) => contrast(a, b, value, D.session, D.sessions);

// a, b: positions in `value`; cluster[position]: which group of related entries it belongs to, out of `clusters`
export function contrast(a, b, value, cluster, clusters) {
  const sum = new Float64Array(clusters), seen = new Uint8Array(clusters);   // seen: 1 = in a, 2 = in b
  const part = (ix, sign, mark) => {
    const n = ix.length;
    let total = 0, squares = 0, groups = 0;
    for (let k = 0; k < n; k++) total += value[ix[k]];
    const m = total / n;
    for (let k = 0; k < n; k++) {
      const e = value[ix[k]] - m, s = cluster[ix[k]];
      squares += e * e; sum[s] += sign * e / n;
      if (!(seen[s] & mark)) { seen[s] |= mark; groups++; }
    }
    return { m, groups, plain: squares / (n - 1) / n };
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

// Settles the verdict of every row of a page together.
//   clear: holds up after allowing for every comparison made · hint: unlikely by luck on its own, but not proven
export function judge(rows, total) {
  const q = falseDiscovery(rows.map((r) => (r.mirror ? null : r.p)));
  rows.forEach((r, k) => {
    r.q = r.mirror ? r.mirror.q : q[k];
    r.verdict = r.p == null ? 'few' : r.q < 0.05 ? 'clear' : r.p < 0.05 ? 'hint' : 'none';
    // roughly how many games (at the same mix) before a hint this size would be clear, if it is real:
    // 3.6 is about q < 0.05 among many comparisons, with 80% power
    r.needed = r.verdict === 'hint' ? Math.ceil(total * (3.6 * r.se / Math.abs(r.diff)) ** 2 / 50) * 50 : null;
  });
  return rows;
}

// Runs a list of comparisons. specs: [{ all: position → belongs here at all?, rows: [{ test }] }]
// sum(positions) describes a group · test(inside, outside) → contrast, or null when there is too little to go on
export function runTests(specs, positions, total, sum, test) {
  const out = specs.map(({ all, rows: groups, ...about }) => {
    const universe = all ? positions.filter(all) : positions;
    const rows = groups.map(({ test: belongs, ...r }) => {
      const inside = [], outside = [];
      for (const i of universe) (belongs(i) ? inside : outside).push(i);
      return inside.length ? { ...r, ...sum(inside), ...NONE, ...test(inside, outside) } : null;
    }).filter(Boolean);
    // two groups that make up everything are one comparison seen from both sides: count it once
    if (rows.length === 2 && rows[0].n + rows[1].n === universe.length) rows[1].mirror = rows[0];
    return { ...about, rows };
  });
  judge(out.flatMap((b) => b.rows), total);
  return out;
}

// ---------------------------------------------------------------- breakdowns
// Every group is fixed here in advance and is the same for everyone. None was chosen by looking at results,
// which is what makes the tests mean anything. `say` and `than` make the sentence "<say>: +2 ELO a game better than <than>".
const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export function breakdownSpecs(D, { closeHp }) {
  const g = D.games, { prev } = D, lost = (i) => prev[i] >= 0 && !D.win[prev[i]], played = (i) => prev[i] >= 0;
  const left = (i) => { const x = g[prev[i]]; return x.hp === null ? NaN : Math.max(x.hp, x.oppHp); };
  // groups by a number, each from `lo` up to the next one's
  const steps = (get, rows) => rows.map(([lo, label, say, note], k) => { const hi = k + 1 < rows.length ? rows[k + 1][0] : Infinity; return { label, say, note, test: (i) => get(i) >= lo && get(i) < hi }; });
  const either = (test, [label, say, than, note], [label2, say2, than2]) => [{ label, say, than, note, test }, { label: label2, say: say2, than: than2, test: (i) => !test(i) }];
  return [
    { id: 'mode', group: 'Mode', title: 'Mode', ask: 'Which mode earns you the most rating?', rows: MODES.map((mode) => ({ label: mode, say: `playing ${mode}`, mode, test: (i) => g[i].mode === mode })) },
    { id: 'switch', group: 'Mode', title: 'Switching modes', ask: 'Does changing mode mid-session cost you?', all: played,
      rows: either((i) => g[i].mode === g[prev[i]].mode, ['Same mode as the game before', 'when you stay in the same mode'], ['Just switched mode', 'right after switching mode']) },
    { id: 'time', group: 'When you play', title: 'Time of day', ask: 'Are you sharper at certain hours?', all: (i) => D.hour[i] >= 0,
      rows: steps((i) => (D.hour[i] + 19) % 24, [[0, 'Morning', 'in the morning', '5 am – noon'], [7, 'Afternoon', 'in the afternoon', 'noon – 5 pm'], [12, 'Evening', 'in the evening', '5 – 10 pm'], [17, 'Night', 'at night', '10 pm – 5 am']]) },
    { id: 'weekday', group: 'When you play', title: 'Day of the week', ask: 'Is any day better or worse?', rows: steps((i) => D.weekday[i], WEEK.map((d, k) => [k, d, `on ${d}s`])) },
    { id: 'gameno', group: 'Sessions', title: 'Game of the session', ask: 'Do you need a warm-up, and do you fade?',
      rows: steps((i) => D.gameNo[i], [[1, 'First game', 'in the first game of a session'], [2, 'Games 2–3', 'in games 2–3 of a session'], [4, 'Games 4–6', 'in games 4–6 of a session'], [7, 'Games 7–10', 'in games 7–10 of a session'], [11, 'Game 11 onwards', 'from game 11 of a session onwards']]) },
    { id: 'minutes', group: 'Sessions', title: 'Time into the session', ask: 'How long do you stay at your best?', all: (i) => D.sessionMin[i] >= 0,
      rows: steps((i) => D.sessionMin[i], [[0, 'First 30 minutes', 'in the first 30 minutes'], [30, '30–60 minutes', '30–60 minutes into a session'], [60, '1–2 hours', '1–2 hours into a session'], [120, 'Over 2 hours', 'more than 2 hours into a session']]) },
    { id: 'break', group: 'Sessions', title: 'Time off before the session', ask: 'Does a break help or hurt?', all: (i) => D.daysOff[i] >= 0,
      rows: steps((i) => D.daysOff[i], [[0, 'Same day', 'in a second session on the same day'], [1, 'Played the day before', 'when you also played the day before'], [2, '2–3 days', 'after 2–3 days off'], [4, '4–7 days', 'after 4–7 days off'], [8, '8+ days', 'after 8 or more days off']]) },
    { id: 'start', group: 'Sessions', title: 'After a slow or fast start', ask: 'Does the start of a session predict the rest? Games 4 onwards, by how the first three went.', all: (i) => D.gameNo[i] > 3,
      rows: either((i) => D.start[D.session[i]] <= 1, ['Won 0 or 1 of the first 3', 'after a slow start (0 or 1 wins in the first 3 games)', 'after a good one'], ['Won 2 or 3 of the first 3', 'after a good start (2 or 3 wins in the first 3 games)', 'after a slow one']) },
    { id: 'previous', group: 'Momentum', title: 'After the previous game', ask: 'Does the last result carry over?', all: played, rows: either((i) => !lost(i), ['After a win', 'right after a win'], ['After a loss', 'right after a loss']) },
    { id: 'lossKind', group: 'Momentum', title: 'After a loss, by kind of loss', ask: 'Which losses stay with you? Compared with your other games after a loss.', all: (i) => lost(i) && D.exp[prev[i]] >= 0,
      rows: either((i) => D.exp[prev[i]] < 0.5, ['To a stronger opponent', 'after losing to a stronger opponent', 'after other losses'], ['To an equal or weaker opponent', 'after losing to an equal or weaker opponent', 'after other losses']) },
    { id: 'lossSize', group: 'Momentum', title: 'After a loss, by how close it was', ask: 'Compared with your other games after a loss.', all: (i) => lost(i) && left(i) >= 0,
      rows: either((i) => left(i) <= closeHp, ['Close loss', 'after a close loss', 'after a clear one', `${closeHp.toLocaleString('en-US')} HP or less in it`], ['Clear loss', 'after a clear loss', 'after a close one']) },
    { id: 'familiar', group: 'Maps', title: 'Map familiarity', ask: 'Are new maps costing you?', all: (i) => D.mapNo[i] > 0,
      rows: steps((i) => D.mapNo[i], [[1, 'First 3 games on a map', 'in your first 3 games on a map'], [4, 'Games 4–10', 'in games 4–10 on a map'], [11, 'Game 11 onwards', 'on maps you have played more than 10 times']]) },
  ];
}
export function breakdowns(D, ix, settings) {
  const value = steady(D), { minGames } = settings;
  return runTests(breakdownSpecs(D, settings), ix, ix.length, (a) => summary(D, a), (a, b) => (a.length >= minGames && b.length >= minGames ? compare(D, a, b, value) : null));
}

// Is each mode gaining or losing rating? (compared with zero, not with the other modes)
export function byMode(D, ix, { minGames }) {
  return judge(MODES.map((mode) => {
    const a = ix.filter((i) => D.games[i].mode === mode);
    return { mode, ...summary(D, a), recent: summary(D, a.slice(-30)), ...NONE, ...(a.length >= minGames ? compare(D, a, null) : null) };
  }).filter((r) => r.n), ix.length);
}

export function maps(D, ix, { minGames }) {
  const g = D.games, names = new Map(), known = ix.filter((i) => g[i].map), key = (i) => g[i].map.toLowerCase(), value = steady(D);
  for (const i of known) { if (!names.has(key(i))) names.set(key(i), []); names.get(key(i)).push(i); }
  const rows = [...names].map(([name, a]) => {
    const enough = a.length >= minGames && known.length - a.length >= minGames, label = g[a[0]].map;
    const modes = Object.fromEntries(MODES.map((m) => [m, summary(D, a.filter((i) => g[i].mode === m))]).filter(([, s]) => s.n));
    return { label, say: `on ${label}`, ...summary(D, a), modes, last: g[a[a.length - 1]].date, ...NONE, ...(enough ? compare(D, a, known.filter((i) => key(i) !== name), value) : null) };
  });
  return { rows: judge(rows, ix.length).sort((a, b) => b.n - a.n), n: known.length };
}

// ---------------------------------------------------------------- opponents
export function opponents(D, ix, { minGames }) {
  const rated = ix.filter((i) => D.exp[i] >= 0), gap = (i) => D.opp[i] - D.before[i];
  const rows = [
    ['All rated opponents', () => true, { total: true }], ['100+ stronger', (x) => x >= 100], ['30–99 stronger', (x) => x >= 30 && x < 100], ['Evenly matched', (x) => Math.abs(x) < 30, { note: 'within 30' }],
    ['30–99 weaker', (x) => x <= -30 && x > -100], ['100+ weaker', (x) => x <= -100],
  ].map(([label, test, extra]) => {
    const a = rated.filter((i) => test(gap(i))), s = summary(D, a);
    let e = 0, v = 0;
    for (const i of a) { e += D.exp[i]; v += D.exp[i] * (1 - D.exp[i]); }
    const se = Math.sqrt(v) / s.n, diff = s.winRate - e / s.n;
    return { label, ...extra, ...s, expected: e / s.n, extra: s.w - e, diff, se, p: s.n >= minGames ? zTestP(diff / se) : null, lo: diff - 1.96 * se, hi: diff + 1.96 * se };
  }).filter((r) => r.n);
  return { rows: judge(rows, ix.length), n: rated.length, workedOut: rated.filter((i) => D.games[i].opp === null).length };
}

// ---------------------------------------------------------------- everything at once
// One regression with all factors together, so overlapping ones (late at night AND deep in a session) are separated.
export function combined(D, ix, { minGames }) {
  const n = ix.length, count = {}, g = D.games, { hour, prev, gameNo } = D;
  if (n < 150) return { need: 150, n };
  for (const i of ix) count[g[i].mode] = (count[g[i].mode] || 0) + 1;
  const base = Object.keys(count).sort((a, b) => count[b] - count[a])[0], column = (get) => { const out = new Float64Array(n); for (let k = 0; k < n; k++) out[k] = get(ix[k]); return out; };
  const factors = [
    ...MODES.filter((m) => m !== base).map((m) => [`${m} instead of ${base}`, (i) => g[i].mode === m]),
    ['Switched mode since the last game', (i) => prev[i] >= 0 && g[i].mode !== g[prev[i]].mode],
    ['Morning instead of evening', (i) => hour[i] >= 5 && hour[i] < 12], ['Afternoon instead of evening', (i) => hour[i] >= 12 && hour[i] < 17], ['Night instead of evening', (i) => hour[i] >= 22 || (hour[i] >= 0 && hour[i] < 5)],
    ['Weekend', (i) => D.weekday[i] >= 5], ['First game of a session', (i) => gameNo[i] === 1], ['Every 5 games into a session', (i) => (gameNo[i] - 1) / 5, true],
    ['Last game was a loss', (i) => prev[i] >= 0 && !D.win[prev[i]]], ['First session after 4+ days off', (i) => D.daysOff[i] >= 4], ['One of your first 3 games on the map', (i) => D.mapNo[i] >= 1 && D.mapNo[i] <= 3],
  ].map(([label, get, scale]) => { const col = column(get); return { label, col, scale, n: col.reduce((s, v) => s + (v !== 0), 0) }; }).filter((f) => f.n >= minGames && (f.scale || n - f.n >= minGames));
  // the plain average, and games with no clock time or map, so that those don't lean on a factor
  const other = [column(() => 1), column((i) => hour[i] < 0), column((i) => !D.mapNo[i])], value = steady(D);
  const fit = clusteredRegression([...other, ...factors.map((f) => f.col)], column((i) => value[i]), ix.map((i) => D.session[i]));
  if (fit.df < 20) return { needSessions: 21, sessions: fit.df + 1, n };
  const rows = factors.map((f, k) => {
    const c = fit.coef[other.length + k];
    if (!c || !(c.se > 0)) return null;
    const half = tCrit(fit.df) * c.se;
    return { label: f.label, n: f.n, diff: c.beta, se: c.se, p: tTestP(c.beta / c.se, fit.df), lo: c.beta - half, hi: c.beta + half };
  }).filter(Boolean);
  return { rows: judge(rows, n), n };
}

// ---------------------------------------------------------------- recent form and headlines
export function form(D, ix, { minGames }, recent = 50, before = 200) {
  const a = ix.slice(-recent), b = ix.slice(-recent - before, -recent);
  const c = a.length === recent && b.length >= minGames ? compare(D, a, b) : null;
  return c && { recent: summary(D, a), before: summary(D, b), ...c, verdict: c.p < 0.05 ? 'clear' : 'none' };
}

// The strongest result of each comparison, for the overview. One each: if one mode is bad, the others look good
// by contrast, and that is the same finding again.
export function findings(tables) {
  const strength = (r) => Math.abs(r.diff / r.se);
  const order = (a, b) => (a.verdict === b.verdict ? strength(b) - strength(a) : a.verdict === 'clear' ? -1 : 1);
  return tables.map((rows) => rows.filter((r) => !r.mirror && (r.verdict === 'clear' || r.verdict === 'hint')).sort(order)[0]).filter(Boolean).sort(order);
}
