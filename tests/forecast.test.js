import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../extension/core/stats.js';
import { player } from './player.js';

test('the forecast is honest: its 80% range holds about 80% of the time', () => {
  let inside = 0, total = 0;
  for (let r = 0; r < 60; r++) {
    const D = S.derive(player(2000 + r, 60, { skill: 1000 + (r % 5) * 50 })), ix = S.select(D, { format: 'duels' });
    for (const cut of [160, 260]) {
      if (cut + 50 > ix.length) continue;
      const past = ix.slice(0, cut), f = S.forecast(D, past, D.after[past[cut - 1]], S.level(D, past), { games: 50, runs: 400 }), end = D.after[ix[cut + 49]];
      total++; if (end >= f.at(50).lo && end <= f.at(50).hi) inside++;
    }
  }
  console.log(`# forecast: 80% range held ${inside} of ${total} times`);
  assert.ok(total > 90); assert.ok(inside / total > 0.7 && inside / total < 0.95);
  const D = S.derive(player(1, 60)), ix = S.select(D, { format: 'duels' }), f = S.forecast(D, ix, 1000, S.level(D, ix));
  const short = S.forecast(D, ix, 1000, S.level(D, ix), { games: 50 }); assert.deepEqual(short.at(50), f.at(50), 'a shorter forecast is the start of a longer one');
  const only = S.derive(player(1, 60).filter((g) => g.change > 0).map((g) => ({ ...g, rating: null, opp: null }))), wins = S.select(only, { format: 'duels' }); assert.ok(wins.length > 30); assert.equal(S.forecast(only, wins, 1000, S.level(only, wins)), null, 'nothing to go on with wins alone');
  assert.equal(f.reach(1000), 1); assert.ok(f.reach(1100, 25) <= f.reach(1100, 100)); assert.ok(f.reach(1050) >= f.reach(1100)); assert.ok(f.reach(900) > 0);
});
