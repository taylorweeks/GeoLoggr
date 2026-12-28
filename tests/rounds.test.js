import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../extension/core/stats.js';
import { roundPlayer } from './player.js';

const settings = { sessionGap: 60, minGames: 20, closeHp: 1500 };
const load = (games) => { const D = S.derive(games); return [D, S.select(D, { format: 'duels' })]; };

test('round scores make the true level sharper, and it stays honest', () => {
  let plain = 0, sharp = 0, used = 0, inside = 0;
  const runs = 80;
  for (let s = 0; s < runs; s++) {
    const skill = (g) => 1000 + 90 * Math.sin(g / 70 + s * 2.4);       // everyone is somewhere else in their ups and downs
    const games = roundPlayer(s + 1, 250, { skill }), [D, ix] = load(games), [E, jx] = load(games.map((g) => ({ ...g, r: null })));
    const a = S.level(E, jx), b = S.level(D, ix), now = skill(249);
    plain += (a.rating - now) ** 2 / runs; sharp += (b.rating - now) ** 2 / runs; if (b.sharpened) used++;
    if (b.lo <= now && b.hi >= now) inside++;
  }
  console.log(`# level now: off by ${Math.sqrt(plain).toFixed(0)} from results alone, ${Math.sqrt(sharp).toFixed(0)} with rounds; rounds used for ${used} of ${runs}; range right ${inside} times`);
  assert.ok(sharp < plain); assert.ok(inside / runs > 0.8);
});

test('luck is not reported as a pattern in rounds', () => {
  let clear = 0, below = 0, tested = 0;
  const runs = 120;
  for (let s = 0; s < runs; s++) {
    const [D, ix] = load(roundPlayer(500 + s, 150)), rows = S.roundBreakdowns(D, S.roundFacts(D, ix), settings).flatMap((b) => b.rows).filter((r) => r.p != null && !r.mirror);
    tested += rows.length; below += rows.filter((r) => r.p < 0.05).length; if (rows.some((r) => r.verdict === 'clear')) clear++;
  }
  console.log(`# rounds, luck only: p < 0.05 in ${(100 * below / tested).toFixed(1)}% of comparisons; a "clear" claim for ${(100 * clear / runs).toFixed(1)}% of players`);
  assert.ok(below / tested < 0.07); assert.ok(clear / runs < 0.1);
});

test('real habits are found: fading late, and one weak mode, sooner than from results alone', () => {
  let fade = 0, mode = 0, results = 0;
  const runs = 40;
  for (let s = 0; s < runs; s++) {
    const [D, ix] = load(roundPlayer(900 + s, 200, { lean: (g, r) => (r >= 5 ? -700 : 250) }));
    const stage = S.roundBreakdowns(D, S.roundFacts(D, ix), settings).find((b) => b.id === 'stage').rows; if (stage[0].verdict === 'clear' && stage[0].diff > 0) fade++;
    const [E, jx] = load(roundPlayer(1500 + s, 200, { lean: (g) => (g.mode === 'NM' ? 330 : -330) }));
    const by = (list) => list.find((b) => b.id === 'mode').rows.find((r) => r.label === 'NM').verdict === 'clear';
    if (by(S.roundBreakdowns(E, S.roundFacts(E, jx), settings))) mode++; if (by(S.breakdowns(E, jx, settings))) results++;
  }
  console.log(`# rounds: fading found for ${fade} of ${runs}; a weak mode for ${mode}, against ${results} from results alone`);
  assert.ok(fade >= 30); assert.ok(mode > results);
});

test('summaries add up, and nothing breaks with no rounds or few', () => {
  const [D, ix] = load(roundPlayer(3, 80)), F = S.roundFacts(D, ix), s = S.roundSummary(D, F), shape = S.damageShape(D, F), sum = (a) => a.reduce((x, y) => x + y, 0);
  assert.equal(s.games, 80); assert.ok(Math.abs(s.mine - s.theirs - s.margin) < 1e-6);
  assert.equal(sum(S.marginBars(F).map((b) => b.n)), F.margin.filter(Boolean).length); assert.equal(shape.lost.n + shape.won.n, 80); assert.equal(sum(shape.lost.counts), shape.lost.n);
  const come = S.comebacks(D, F); assert.ok(come[0].winRate < come[4].winRate); assert.ok(S.byNumber(F)[0].n === 80);
  for (const n of [0, 1, 5]) { const [E, jx] = load(roundPlayer(4, n)), G = S.roundFacts(E, jx); S.roundSummary(E, G); S.byNumber(G); S.marginBars(G); S.damageShape(E, G); S.comebacks(E, G); S.roundBreakdowns(E, G, settings); S.level(E, jx); }
});
