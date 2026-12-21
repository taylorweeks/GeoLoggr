import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../extension/core/stats.js';
import { player } from './player.js';

const settings = { sessionGap: 60, minGames: 20, closeHp: 1500 };
const all = (D) => S.select(D, { format: 'duels' });

test('a real effect is found, with an interval that usually contains the truth', () => {
  let found = 0, covered = 0;
  const runs = 200;
  for (let r = 0; r < runs; r++) {
    const D = S.derive(player(500 + r, 260, { edge: (g) => (g.mode === 'Turbo' ? -0.16 : 0) })), ix = all(D);
    const row = S.breakdowns(D, ix, settings).find((b) => b.id === 'mode').rows.find((x) => x.label === 'Turbo');
    if (row.verdict === 'clear' && row.diff < 0) found++;
    if (row.lo <= -4 && row.hi >= -4) covered++;            // 0.16 × 25 points
  }
  console.log(`# real effect: found for ${found} of ${runs} players, interval right for ${covered}`);
  assert.ok(found >= 190); assert.ok(covered / runs > 0.91);
});
