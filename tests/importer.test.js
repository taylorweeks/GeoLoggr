import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openXlsx, parseDelimited, toCsv, makeBackup, readBackup } from '../extension/core/files.js';
import { detect, usable, readRows, readDate, readTime, readMode, dateOrder } from '../extension/core/importer.js';
import { cleanGame, planImport, linkFor } from '../extension/core/games.js';

const bytes = (f) => { const b = readFileSync(new URL(f, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const csv = (text, opts = {}) => { const rows = parseDelimited(text); return readRows(rows, detect(rows), { format: 'duels', ...opts }); };
const make = (o = {}) => { const r = cleanGame({ format: 'duels', date: '2026-01-05', mode: 'NM', change: 12, ...o }); assert.ok(r.ok, r.error); return r.game; };

test('the old ELO spreadsheet: dates filled down, ratings kept, notes ignored', async () => {
  const book = await openXlsx(bytes('./fixtures/old-elo-sheet.xlsx'));
  assert.deepEqual(book.sheets.map((s) => s.name), ['ELO']);
  const rows = await book.sheets[0].rows();
  const det = detect(rows, 'ELO');
  assert.ok(usable(det));
  assert.deepEqual(det.columns, { date: 0, mode: 2, change: 3, rating: 4 });
  assert.equal(det.format, null, 'nothing says duels or team duels, so the user is asked');
  const { games, problems } = readRows(rows, det, { format: 'team' });
  assert.equal(games.length, 30);
  assert.deepEqual(problems, []);
  assert.equal(games[0].date, '2025-03-02');
  assert.equal(games[3].date, '2025-03-02');
  assert.equal(games[4].date, '2025-03-03');
  for (let i = 1; i < 30; i++) { assert.ok(games[i].t > games[i - 1].t); assert.equal(games[i].rating - games[i].change, games[i - 1].rating); }
});

test('importing the same file twice adds nothing the second time', async () => {
  const rows = await (await openXlsx(bytes('./fixtures/old-elo-sheet.xlsx'))).sheets[0].rows();
  const read = () => readRows(rows, detect(rows), { format: 'team' }).games;
  const first = planImport([], read());
  assert.equal(first.add.length, 30);
  const again = planImport(first.add, read());
  assert.deepEqual([again.add.length, again.update.length, again.same], [0, 0, 30]);
});

test('one column per mode, as in the GeoLoggr workbook', () => {
  const { games, problems } = csv('Date,NM,NMPZ,Turbo,Map,Rounds,Your HP,Opp HP,Time,Link,Opp Rating,Rating,Mode,ELO Change,ELO\n'
    + '2026-03-01,,14,,Europe,6,2000,0,20:15,https://www.geoguessr.com/team-duels/abcdef12-3456/summary,1100,1014,,,\n2026-03-01,-9,,,,,,,,,,,,,1005\n2026-03-01,1,2,,,,,,,,,,,,\n');
  assert.equal(games.length, 2);
  const { t, ...g } = games[0];
  assert.deepEqual(g, { id: 'abcdef12-3456', format: 'team', date: '2026-03-01', time: '20:15', mode: 'NMPZ', change: 14, rating: 1014, opp: 1100, map: 'Europe', rounds: 6, hp: 2000, oppHp: 0, r: null, src: 'import', batch: null });
  assert.equal(games[1].mode, 'NM');
  assert.equal(games[1].rating, 1005, 'worked-out ELO fills in for a missing rating');
  assert.ok(games[1].t > games[0].t, 'an untimed game stays after the timed one above it');
  assert.deepEqual(problems, [{ row: 4, reason: 'ELO change filled in under more than one mode' }]);
});

test('newest-first sheets, win/loss columns, ratings without changes, no header', () => {
  const a = csv('Date,Mode,Change\n2026-03-03,NM,5\n2026-03-02,NM,6\n2026-03-01,NM,7');
  assert.ok(a.newestFirst);
  assert.deepEqual(a.games.map((g) => g.change), [7, 6, 5]);
  const b = csv('Date;Mode;Points;Result\n2026-03-01;No move;15;L\n2026-03-01;no moving no pan;15;W');
  assert.deepEqual(b.games.map((g) => [g.mode, g.change]), [['NM', -15], ['NMPZ', 15]]);
  const c = csv('Date,Mode,Rating\n2026-03-01,NM,1000\n2026-03-01,NM,1012\n2026-03-02,NM,1001');
  assert.deepEqual(c.games.map((g) => [g.change, g.rating]), [[12, 1012], [-11, 1001]]);
  assert.equal(c.problems.length, 1);
  const d = csv('2026-03-01\tTurbo\t12\t1012\n2026-03-02\tNM\t-9\t1003\n2026-03-02\tNM\t11\t1014');
  assert.deepEqual(d.games.map((g) => [g.mode, g.change, g.rating]), [['Turbo', 12, 1012], ['NM', -9, 1003], ['NM', 11, 1014]]);
});

test('bad rows are reported, never guessed', () => {
  const { games, problems } = csv('Date,Mode,Change\n2026-13-40,NM,5\n2026-03-01,Chess,5\n2026-03-01,NM,0\n2026-03-01,NM,500\n2026-03-01,NM,abc\n2026-03-01,NM,8');
  assert.equal(games.length, 1);
  assert.deepEqual(problems.map((p) => p.row), [2, 3, 4, 5, 6]);
});

test('dates and times', () => {
  assert.deepEqual(readDate('3/4/2026'), { date: '2026-03-04', time: null });
  assert.equal(readDate('3/4/2026', { dayFirst: true }).date, '2026-04-03');
  assert.equal(readDate('4.3.26', { dayFirst: true }).date, '2026-03-04');
  assert.equal(readDate('Mar 4, 2026').date, '2026-03-04');
  assert.equal(readDate('4th March 2026').date, '2026-03-04');
  assert.deepEqual(readDate('2026-03-04T21:05:00'), { date: '2026-03-04', time: '21:05' });
  assert.deepEqual(readDate(46085.5), { date: '2026-03-04', time: '12:00' });
  assert.equal(readDate('31/2/2026', { dayFirst: true }).date, null);
  assert.equal(readTime('9:05 PM'), '21:05'); assert.equal(readTime('12:30 am'), '00:30'); assert.equal(readTime(0.75), '18:00'); assert.equal(readTime('7pm'), '19:00');
  assert.equal(readTime('25:00'), null);
  assert.equal(readMode('Duels - NMPZ'), 'NMPZ'); assert.equal(readMode('Moving'), 'Moving'); assert.equal(readMode('?'), null);
  const order = (s) => { const rows = parseDelimited('Date,Mode,Change\n' + s); return dateOrder(rows, detect(rows)); };
  assert.equal(order('13/2/2026,NM,5'), 'day'); assert.equal(order('2/13/2026,NM,5'), 'month'); assert.equal(order('2/3/2026,NM,5'), 'ask'); assert.equal(order('2026-02-03,NM,5'), null);
});

test('csv export reads back as the same games, and never as a formula', () => {
  const games = [make({ id: 'abcdef12-0001', time: '20:00', map: '=HYPERLINK("x"),\nboo', rating: 1012, opp: 1001, rounds: 5, hp: 900, oppHp: 0 }), make({ change: -8, format: 'team', mode: 'Turbo' })];
  const text = toCsv(games.map((g) => ({ ...g, link: linkFor(g) })));
  assert.ok(!/(^|,)"?=/m.test(text));
  const rows = parseDelimited(text);
  const back = readRows(rows, detect(rows)).games;
  assert.equal(back[0].map, games[0].map);
  const plan = planImport(games, back);
  assert.deepEqual([plan.add.length, plan.update.length, plan.same], [0, 0, 2]);
});

test('merging two computers', () => {
  const live = make({ id: 'abcdef12-0001', time: '20:00', rating: 1012 });
  const typed = make({});                                   // the same game typed into an old sheet: no id, no time
  const twin = make({});                                    // a second, identical-looking game that day
  let p = planImport([live], [typed, twin]);
  assert.deepEqual([p.add.length, p.same], [1, 1], 'one is the game we have, the other is a real second game');
  p = planImport([typed], [live]);
  assert.deepEqual([p.add.length, p.update.length], [0, 1]);
  assert.equal(p.update[0].oldId, typed.id);
  assert.equal(p.update[0].game.id, live.id, 'gains the real id');
  assert.equal(p.update[0].game.rating, 1012);
  p = planImport([live], [make({ id: 'abcdef12-0002', time: '20:00', rating: 1012 })]);
  assert.equal(p.add.length, 1, 'two different GeoGuessr ids are never the same game');
  p = planImport([live], [make({ time: '21:30' })]);
  assert.equal(p.add.length, 1, 'a different time is a different game');
  p = planImport([live], [{ ...live, rating: 999, map: 'New' }]);
  assert.equal(p.update[0].game.rating, 1012, 'stored values are never overwritten');
  assert.equal(p.update[0].game.map, 'New');
});

test('backups: round trip, and rubbish is refused', () => {
  const games = [make({ id: 'abcdef12-0001', r: [[4000, 3000, 6000, 5000, 1, 'fr'], [2000, 5000, 3000, 5000, 1.5, null]] }), make({})];
  assert.equal(games[0].r.length, 2); assert.equal(make({ r: [[4000, 3000], [9999, 1]] }).r, null); assert.equal(make({ r: 'x' }).r, null);
  const older = [{ ...games[0], r: undefined }], fill = planImport(older, [games[0]]); assert.deepEqual(fill.update[0].game.r, games[0].r, 'a backup can add rounds to a game that lacks them');
  const back = readBackup(makeBackup(games, {})).games.map((g) => cleanGame(g).game);
  assert.deepEqual(back, games);
  assert.throws(() => readBackup('{"a":1}'), /isn’t a GeoLoggr backup/);
  assert.throws(() => readBackup('{"app":"GeoL'), /damaged/);
  assert.throws(() => readBackup('{"app":"GeoLoggr","version":9,"games":[]}'), /newer version/);
  for (const bad of [null, {}, { ...games[0], format: 'constructor' }, { ...games[0], date: '2026-02-30' }, { ...games[0], change: 'x' }]) assert.equal(cleanGame(bad).ok, false);
  assert.match(cleanGame({ ...games[0], id: '"><script>' }).game.id, /^x-/);
});
