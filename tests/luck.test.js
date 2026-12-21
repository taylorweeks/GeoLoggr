import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../extension/core/stats.js';
import { player } from './player.js';

const settings = { sessionGap: 60, minGames: 20, closeHp: 1500 };
const all = (D) => S.select(D, { format: 'duels' });

test('pure luck is not reported as a pattern, even when form varies from session to session', () => {
  const runs = 150;
  let anyClear = 0, tested = 0, below = 0, modelTested = 0, modelBelow = 0;
  for (let r = 0; r < runs; r++) {
    const D = S.derive(player(r + 1, 90, { mood: 0.15 })), ix = all(D);
    const rows = S.breakdowns(D, ix, settings).flatMap((b) => b.rows).filter((x) => x.p != null && !x.mirror);
    tested += rows.length; below += rows.filter((x) => x.p < 0.05).length;
    if (rows.some((x) => x.verdict === 'clear')) anyClear++;
    const m = S.combined(D, ix, settings).rows || [];
    modelTested += m.length; modelBelow += m.filter((x) => x.p < 0.05).length;
  }
  console.log(`# luck only: p < 0.05 in ${(100 * below / tested).toFixed(1)}% of comparisons, ${(100 * modelBelow / modelTested).toFixed(1)}% in the model; a "clear" claim for ${(100 * anyClear / runs).toFixed(1)}% of players`);
  assert.ok(below / tested < 0.06); assert.ok(modelBelow / modelTested < 0.08); assert.ok(anyClear / runs < 0.08);
});
