import test from 'node:test';
import assert from 'node:assert/strict';
import { describe, isConflict, modeFromText, parsePage, parseRounds, readResult, verify } from '../extension/core/recorder.js';

const PAGE = 'Duels - Turbo\nDec 20, 2026, 8:14 PM\nVICTORY!\n+14 RATING\nYou\n1014\nVictory!\nROUND 1\n6,000 HP\n5,200 HP\nROUND 6\n2,400 HP\n0 HP\nDefeat!';
const side = (id, player, before, after, health) => ({ id, health, players: [{ playerId: player, rating: before, progressChange: { rankedSystemProgress: { ratingBefore: before, ratingAfter: after } } }] });
const data = (o = {}) => ({ status: 'Finished', options: { isRated: true, movementOptions: { forbidMoving: true }, map: { name: 'A Community World' } }, currentRoundNumber: 6,
  result: { winningTeamId: 'a' }, teams: [side('a', 'me', 1000, 1014, 2400), side('b', 'them', 1040, 1026, 0)], ...o });
const read = (o = {}) => readResult({ id: 'abcdef12-3456', team: false, text: PAGE, data: data(), me: 'me', at: Date.now(), ...o });

test('a normal win is read in full', () => {
  const { status, game } = read();
  assert.equal(status, 'game');
  const { t, ...g } = game;
  assert.deepEqual(g, { id: 'abcdef12-3456', format: 'duels', date: '2026-12-20', time: '20:14', mode: 'Turbo', change: 14, rating: 1014, opp: 1040, map: 'A Community World', rounds: 6, hp: 2400, oppHp: 0, r: null, src: 'live', batch: null });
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

// a finished game with rounds: scores for each side, and the HP that follows from them
const withRounds = (scores = [[4000, 3500], [3000, 4200], [4800, 1000], [4900, 2600]], mult = [1, 1, 1, 1]) => {
  const hp = [4500, 4500]; const a = [], b = [];
  scores.forEach(([m, t], k) => { const hit = Math.round(Math.abs(m - t) * mult[k]); if (m > t) hp[1] = Math.max(0, hp[1] - hit); else hp[0] = Math.max(0, hp[0] - hit);
    a.push({ roundNumber: k + 1, score: m, healthAfter: hp[0], multiplier: mult[k] }); b.push({ roundNumber: k + 1, score: t, healthAfter: hp[1], multiplier: mult[k] }); });
  const [x, y] = [side('a', 'me', 1000, 1014, hp[0]), side('b', 'them', 1040, 1026, hp[1])];
  return data({ teams: [{ ...x, roundResults: a }, { ...y, roundResults: b }], currentRoundNumber: 4, rounds: scores.map((_, k) => ({ roundNumber: k + 1, startTime: `2026-12-19T20:0${k}:00Z`, panorama: { countryCode: 'FR', lat: 1, lng: 2 } })) });
};
test('rounds are read, from either side of the table', () => {
  const g = withRounds(), { rounds } = parseRounds(g, 'me');
  assert.deepEqual(rounds, [[4000, 3500, 4500, 4000, 1, 'fr'], [3000, 4200, 3300, 4000, 1, 'fr'], [4800, 1000, 3300, 200, 1, 'fr'], [4900, 2600, 3300, 0, 1, 'fr']]);
  assert.deepEqual(parseRounds({ ...g, result: {} }, 'them').rounds.map((r) => r.slice(0, 2)), rounds.map(([a, b]) => [b, a]));
});
test('a team score can come from its best guess, or from its players’ guesses', () => {
  const g = withRounds();
  g.teams[0].roundResults = g.teams[0].roundResults.map(({ score, ...x }) => ({ ...x, bestGuess: { score } }));
  g.teams[1].players.push({ playerId: 'mate', guesses: g.teams[1].roundResults.map((x) => ({ roundNumber: x.roundNumber, score: x.score })) });
  g.teams[1].players[0].guesses = g.teams[1].roundResults.map((x) => ({ roundNumber: x.roundNumber, score: 10 }));
  g.teams[1].roundResults = g.teams[1].roundResults.map(({ score, ...x }) => x);
  assert.deepEqual(parseRounds(g, 'me').rounds.map((r) => r.slice(0, 2)), [[4000, 3500], [3000, 4200], [4800, 1000], [4900, 2600]]);
});
test('rounds that do not add up are refused, and the game is still recorded', () => {
  const broken = (change) => { const g = withRounds(); change(g); return parseRounds(g, 'me'); };
  assert.match(broken((g) => { g.teams[0].roundResults[1].score = 4900; }).reason, /round 2: the HP and the scores disagree/);
  assert.match(broken((g) => { g.teams[0].health = 1; }).reason, /final HP/);
  assert.match(broken((g) => { g.teams[0].roundResults.pop(); }).reason, /both sides/);
  assert.match(broken((g) => { g.teams[0].roundResults[2].roundNumber = 9; }).reason, /gaps/);
  assert.match(broken((g) => { delete g.teams[1].roundResults[0].score; }).reason, /no score/);
  assert.match(broken((g) => { g.teams[1].roundResults[0].score = 99999; }).reason, /no score/);
  assert.match(broken((g) => { g.teams.forEach((t) => t.roundResults.forEach((x) => { delete x.healthAfter; })); g.teams[0].roundResults[3].score = 0; }).reason, /winner/);
  const g = withRounds(); g.teams[0].roundResults[1].score = 4900;
  const res = read({ data: g, text: null, team: false }); assert.equal(res.status, 'failed', 'NM still needs the page');
  const moving = { ...g, options: { isRated: true, movementOptions: { forbidMoving: false } } }, ok = read({ data: moving, text: null, at: null });
  assert.equal(ok.game.r, null); assert.equal(ok.game.date, '2026-12-19', 'dated by the first round');
  assert.match(read({ data: { ...moving, rounds: [] }, text: null, at: null }).reason, /date not found/);
  assert.ok(!JSON.stringify(describe({ team: false, text: null, data: g, me: 'me' })).includes('them'));
});
