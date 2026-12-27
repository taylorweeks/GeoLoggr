import test from 'node:test';
import assert from 'node:assert/strict';
import { describe, isConflict, modeFromText, parsePage, readResult, verify } from '../extension/core/recorder.js';

const PAGE = 'Duels - Turbo\nDec 20, 2026, 8:14 PM\nVICTORY!\n+14 RATING\nYou\n1014\nVictory!\nROUND 1\n6,000 HP\n5,200 HP\nROUND 6\n2,400 HP\n0 HP\nDefeat!';
const side = (id, player, before, after, health) => ({ id, health, players: [{ playerId: player, rating: before, progressChange: { rankedSystemProgress: { ratingBefore: before, ratingAfter: after } } }] });
const data = (o = {}) => ({ status: 'Finished', options: { isRated: true, movementOptions: { forbidMoving: true }, map: { name: 'A Community World' } }, currentRoundNumber: 6,
  result: { winningTeamId: 'a' }, teams: [side('a', 'me', 1000, 1014, 2400), side('b', 'them', 1040, 1026, 0)], ...o });
const read = (o = {}) => readResult({ id: 'abcdef12-3456', team: false, text: PAGE, data: data(), me: 'me', at: Date.now(), ...o });

test('a normal win is read in full', () => {
  const { status, game } = read();
  assert.equal(status, 'game');
  const { t, ...g } = game;
  assert.deepEqual(g, { id: 'abcdef12-3456', format: 'duels', date: '2026-12-20', time: '20:14', mode: 'Turbo', change: 14, rating: 1014, opp: 1040, map: 'A Community World', rounds: 6, hp: 2400, oppHp: 0, src: 'live', batch: null });
});
test('a big ELO change (61 to 100) is recorded; the old version dropped it', () => {
  const r = read({ text: PAGE.replace('+14', '+75'), data: data({ teams: [side('a', 'me', 1000, 1075, 2400), side('b', 'them', 1040, 1026, 0)] }) });
  assert.equal(r.game.change, 75);
});
test('works from the page alone, and from the game data alone when the mode is certain', () => {
  const p = read({ data: null }).game;
  assert.deepEqual([p.change, p.rating, p.opp, p.map, p.hp], [14, 1014, null, null, 2400]);
  assert.match(read({ text: null }).reason, /NM or Turbo/);
  const nmpz = data({ options: { movementOptions: { forbidMoving: true, forbidZooming: true, forbidRotating: true } } });
  assert.equal(read({ text: null, data: nmpz }).game.mode, 'NMPZ');
});
test('disagreements are refused with a reason', () => {
  assert.match(read({ text: PAGE.replace('+14', '+15') }).reason, /differs/);
  assert.ok(isConflict(read({ text: PAGE.replace('+14', '+15') }).reason) && isConflict(read({ data: data({ result: { winningTeamId: 'b' } }) }).reason));
  assert.ok(!isConflict('Moving games are not tracked') && !isConflict(read({ text: null }).reason));
  assert.match(read({ data: data({ result: { winningTeamId: 'b' } }) }).reason, /says loss/);
  assert.match(read({ text: PAGE.replace('Turbo', 'NMPZ') }).reason, /mode differs/);
  assert.match(read({ text: PAGE.replace('Turbo', 'Moving') }).reason, /mode differs/, 'the game data says no moving');
  const still = data({ options: { isRated: false }, teams: [side('a', 'me', 1000, 1000, 2400), side('b', 'them', 1040, 1040, 0)] });
  assert.equal(read({ text: null, data: still }).status, 'unranked');
});
test('a rating that changed means ranked, whatever the flag says', () => {
  const g = data({ options: { isRated: false, movementOptions: { forbidMoving: false } } });
  assert.equal(read({ text: null, data: g }).game.mode, 'Moving');
});
test('the bug report has no names or ids', () => {
  const s = JSON.stringify(describe({ team: false, text: PAGE + '\nSomeName', data: data(), me: 'me' }));
  assert.ok(!/SomeName|them|"me"/.test(s)); assert.match(s, /RATING/);
});
test('moving games are recorded, and "No moving" is not mistaken for one', () => {
  const moving = data({ options: { isRated: true, movementOptions: { forbidMoving: false, forbidZooming: false, forbidRotating: false } } });
  assert.equal(read({ text: PAGE.replace('Turbo', 'Moving'), data: moving }).game.mode, 'Moving');
  assert.equal(read({ text: PAGE.replace('Turbo', 'Moving'), data: null }).game.mode, 'Moving');
  assert.equal(read({ text: null, data: moving }).game.mode, 'Moving');
  assert.deepEqual(['Moving', 'No Moving', 'No Move', 'NoMove', 'NM', 'NMPZ', 'Turbo'].map(modeFromText), ['Moving', 'NM', 'NM', 'NM', 'NM', 'NMPZ', 'Turbo']);
});
test('team duels never borrow the duels rating, and average the opponents', () => {
  const p = (id, r) => ({ playerId: id, rating: 1, progressChange: { rankedSystemProgress: { ratingBefore: 1, ratingAfter: 2 }, rankedTeamDuelsProgress: { ratingBefore: r, ratingAfter: r - 11 } } });
  const team = data({ result: { winningTeamId: 'b' }, teams: [{ id: 'a', health: 0, players: [p('me', 900), p('mate', 800)] }, { id: 'b', health: 500, players: [p('x', 950), p('y', 1000)] }] });
  const g = read({ team: true, data: team, text: PAGE.replace('Duels -', 'Team Duels -').replace('+14', '-11').replace('VICTORY!', 'DEFEAT!').replace('2,400 HP\n0 HP', '0 HP\n500 HP') }).game;
  assert.deepEqual([g.format, g.change, g.rating, g.opp, g.hp, g.oppHp], ['team', -11, 889, 975, 0, 500]);
  assert.equal(verify(null, parsePage(PAGE), true).rec.rating, null);
});
test('details that do not fit the result are left empty', () => {
  const g = read({ text: PAGE.replace('2,400 HP\n0 HP', '0 HP\n2,400 HP') }).game;
  assert.deepEqual([g.hp, g.oppHp], [null, null]);
  assert.equal(read({ text: PAGE.replace('ROUND 6', 'ROUND 7') }).game.rounds, null);
});
