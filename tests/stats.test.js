import test from 'node:test';
import assert from 'node:assert/strict';
import { tTestP, tCrit, zTestP, falseDiscovery, clusteredRegression } from '../extension/core/math.js';
import * as S from '../extension/core/stats.js';
import { cleanGame } from '../extension/core/games.js';
import { player, random } from './player.js';

const near = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) <= e, `${a} is not within ${e} of ${b}`);
const settings = { sessionGap: 60, minGames: 20, closeHp: 1500 };
const game = (o) => { const r = cleanGame({ format: 'duels', mode: 'NM', change: 10, ...o }); assert.ok(r.ok, r.error); return r.game; };
const all = (D) => S.select(D, { format: 'duels' });

test('distributions match published tables', () => {
  near(tTestP(2.228, 10), 0.05); near(tTestP(12.706, 1), 0.05); near(zTestP(1.96), 0.05); near(zTestP(2.5758), 0.01);
  near(tCrit(10), 2.228); near(tCrit(30), 2.042); near(tCrit(1e6), 1.961, 2e-3); near(tCrit(4), 2.776);
  assert.deepEqual(falseDiscovery([0.01, null, 0.04, 0.03]).map((q) => q && +q.toFixed(3)), [0.03, null, 0.04, 0.04]);
});

test('regression recovers known coefficients and drops a duplicated column', () => {
  const rnd = random(1), n = 2000, a = [], b = [], y = [], one = Array(n).fill(1);
  for (let i = 0; i < n; i++) { a.push(rnd() < 0.5 ? 1 : 0); b.push(rnd()); y.push(3 + 2 * a[i] - 4 * b[i] + rnd() - 0.5); }
  const { coef } = clusteredRegression([one, a, a, b], y, y.map((_, i) => i % 200));
  near(coef[0].beta, 3, 0.05); near(coef[1].beta, 2, 0.05); assert.equal(coef[2], null); near(coef[3].beta, -4, 0.06);
  near(coef[1].se, 2 * Math.sqrt(1 / 12) / Math.sqrt(n), 0.003);
});

test('ratings: recorded ones kept, gaps filled from both sides, decay found', () => {
  const D = S.derive([
    game({ date: '2026-01-01', change: 10 }), game({ date: '2026-01-02', change: -5, rating: 1005 }), game({ date: '2026-01-03', change: 8 }),
    game({ date: '2026-01-13', change: 10, rating: 998 }), game({ date: '2026-01-23', change: 10, rating: 1000 }), game({ date: '2026-01-02', change: 9, format: 'team' })]);
  const ix = all(D);
  assert.deepEqual(ix.map((i) => [D.before[i], D.after[i]]), [[1000, 1010], [1010, 1005], [1005, 1013], [988, 998], [990, 1000]]);
  assert.deepEqual(S.decay(D, ix), [{ label: '8–30 days', n: 1, avg: 8, most: 8, total: 8 }], 'only counted between two recorded ratings');
});

test('missing games: any unexplained move in team duels; in duels not a drop after time away', () => {
  const pair = (format, before, days = 7) => [game({ format, date: '2026-01-01', time: '20:00', change: 10, rating: 1014 }), game({ format, date: `2026-01-0${1 + days}`, time: '21:00', change: 13, rating: before + 13 })];
  const found = (list, f) => S.gaps(S.derive(list), f).map((g) => [g.from, g.to, g.moved]);
  assert.deepEqual(found(pair('team', 1000), 'team'), [[1014, 1000, -14]]);
  assert.deepEqual(found(pair('team', 1014), 'team'), []);
  assert.deepEqual(found(pair('duels', 1000), 'duels'), [], 'could be decay');
  assert.deepEqual(found(pair('duels', 1000, 0), 'duels'), [[1014, 1000, -14]], 'ratings do not decay within a day');
  assert.deepEqual(found(pair('duels', 1025), 'duels'), [[1014, 1025, 11]], 'ratings never rise on their own');
  const D = S.derive(pair('team', 1000)); assert.deepEqual(S.decay(D, S.select(D, { format: 'team' })), []);
  assert.deepEqual(found([game({ format: 'team', date: '2026-01-01', rating: null }), pair('team', 1000)[1]], 'team'), [], 'needs two recorded ratings');
});

test('sessions: by clock time, across formats and midnight; by date when there are no times', () => {
  const D = S.derive([
    game({ date: '2026-01-01', time: '23:30' }), game({ date: '2026-01-01', time: '23:50', format: 'team' }), game({ date: '2026-01-02', time: '00:20', change: -4 }),
    game({ date: '2026-01-02', time: '15:00' }), game({ date: '2026-01-05' }), game({ date: '2026-01-05' })]);
  assert.deepEqual([...D.session], [0, 0, 0, 1, 2, 2]);
  assert.deepEqual([...D.gameNo], [1, 2, 3, 1, 1, 2]);
  assert.deepEqual([...D.prev], [-1, 0, 1, -1, -1, 4]);
  assert.deepEqual([...D.daysOff].map(String), ['NaN', 'NaN', 'NaN', '0', '3', '3']);
  assert.equal(D.sessionMin[2], 50);
  assert.equal(D.weekday[0], 3, '1 January 2026 is a Thursday');
});

test('summary, streaks and break-even', () => {
  const D = S.derive([12, 12, -8, -8, -8, 12].map((change, k) => game({ date: `2026-01-0${k + 1}`, change })));
  const s = S.summary(D, all(D));
  assert.deepEqual([s.n, s.w, s.l, s.net], [6, 3, 3, 12]);
  near(s.breakEven, 0.4);
  assert.deepEqual(S.streaks(D, all(D)), { current: 1, bestW: 2, bestL: 3 });
});

test('filters', () => {
  const D = S.derive([game({ date: '2026-01-01' }), game({ date: '2026-02-01', mode: 'Turbo' }), game({ date: '2026-02-10' })]);
  const count = (f) => S.select(D, { format: 'duels', ...f }, new Date(2026, 1, 10, 9)).length;
  assert.equal(count({}), 3); assert.equal(count({ days: 1 }), 1); assert.equal(count({ days: 10 }), 2); assert.equal(count({ last: 2 }), 2);
  assert.equal(count({ modes: new Set(['Turbo']) }), 1); assert.equal(count({ from: '2026-01-02', to: '2026-02-01' }), 1);
});

test('true level: recovers the strength behind the results, and says when it cannot', () => {
  const D = S.derive(player(7, 120)), ix = all(D), l = S.level(D, ix);
  assert.ok(l.lo < l.rating && l.rating < l.hi && l.n === 200 && l.guessed === 0);
  const opp = ix.slice(-200).reduce((s, i) => s + S.expectedScore(l.rating, D.games[i].opp), 0);
  near(opp, ix.slice(-200).filter((i) => D.win[i]).length, 1e-3);
  assert.equal(S.level(D, ix.slice(0, 10)), null);
  const E = S.derive(player(7, 120, { noOpp: true }));
  assert.equal(S.level(E, all(E)).guessed, 200);
});

test('every view copes with no games, one game, and games with nothing optional filled in', () => {
  const bare = Array.from({ length: 60 }, (_, k) => game({ date: `2026-01-${String(1 + k % 28).padStart(2, '0')}`, change: k % 3 ? 9 : -14 }));
  for (const list of [[], [game({ date: '2026-01-01' })], bare]) {
    const D = S.derive(list), ix = all(D);
    S.summary(D, ix); S.streaks(D, ix); S.sessionList(D, ix); S.months(D, ix); S.rolling(D, ix, 50); S.cumulativeByMode(D, ix); S.breakdowns(D, ix, settings);
    S.byMode(D, ix, settings); S.maps(D, ix, settings); S.opponents(D, ix, settings); S.level(D, ix); S.combined(D, ix, settings); S.form(D, ix, settings); S.decay(D, ix);
    S.matches(D, ix, settings); S.records(D, ix); S.findings(S.breakdowns(D, ix, settings).map((b) => b.rows));
  }
});

test('10,000 games are worked out quickly', () => {
  const games = player(3, 1500).slice(0, 10000);
  const t0 = performance.now();
  const D = S.derive(games), ix = all(D);
  const t1 = performance.now();
  S.breakdowns(D, ix, settings); S.byMode(D, ix, settings); S.maps(D, ix, settings); S.opponents(D, ix, settings); S.level(D, ix);
  const t2 = performance.now();
  S.combined(D, ix, settings);
  console.log(`# ${games.length} games: facts ${(t1 - t0).toFixed(0)} ms, every comparison ${(t2 - t1).toFixed(0)} ms, model ${(performance.now() - t2).toFixed(0)} ms`);
  assert.ok(performance.now() - t0 < 3000);
});
