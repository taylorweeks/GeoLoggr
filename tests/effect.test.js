import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../extension/core/stats.js';
import { player, random } from './player.js';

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

test('most of what a slump does to a comparison is taken out', () => {
  // equally strong in every mode, but strength falls by 250 and NMPZ happens to be played more from then on.
  // `perfect` corrects with the true strength, which only a simulation knows: what is left there is plain chance.
  const strength = (k) => 1000 - 250 * Math.min(1, Math.max(0, (k - 300) / 200)), runs = 80;
  let plain = 0, corrected = 0, perfect = 0, clear = 0;
  for (let r = 0; r < runs; r++) {
    const rnd = random(r + 1), games = player(3000 + r, 95, { skill: strength }).map((g, k) => ({ ...g, mode: rnd() < (k < 300 ? 0.2 : 0.8) ? 'NMPZ' : 'NM' }));
    const D = S.derive(games), ix = all(D), steady = S.steady(D), rows = S.breakdowns(D, ix, settings).find((b) => b.id === 'mode').rows;
    const gap = (value) => { const mean = (mode) => { const a = ix.filter((i) => D.games[i].mode === mode); return a.reduce((s, i) => s + value(i), 0) / a.length; }; return mean('NMPZ') - mean('NM'); };
    plain += gap((i) => D.change[i]) / runs; corrected += gap((i) => steady[i]) / runs;
    perfect += gap((i) => D.change[i] - D.k * (S.expectedScore(strength(i), D.opp[i]) - D.exp[i])) / runs;
    assert.ok(Math.abs(rows.find((x) => x.label === 'NMPZ').diff - gap((i) => steady[i])) < 1e-9, 'the comparison uses the corrected values');
    if (rows.some((x) => x.verdict === 'clear')) clear++;
  }
  console.log(`# slump: fake effect ${(plain - perfect).toFixed(2)} a game before correcting, ${(corrected - perfect).toFixed(2)} after; called clear for ${clear} of ${runs}`);
  assert.ok(plain - perfect < -0.2); assert.ok(Math.abs(corrected - perfect) < Math.abs(plain - perfect) / 2); assert.ok(clear <= 5);
});
