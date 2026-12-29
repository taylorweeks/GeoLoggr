import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, step, dir, launch, idOf, watchErrors } from './setup.js';

await run(async ({ ctx, id, dash, games, open, shot }) => {
  await step('imports the old ELO spreadsheet, asks what it can’t know, and can undo', async () => {
    await open('data');
    await dash.setInputFiles('#file', fileURLToPath(new URL('../fixtures/old-elo-sheet.xlsx', import.meta.url)));
    await dash.getByText('Say whether these are duels or team duels.').waitFor(); await shot('import-1');
    await dash.getByLabel('These games are').selectOption('team');
    await dash.getByText('30 new games').waitFor(); await shot('import-2');
    await dash.getByRole('button', { name: 'Import 30 games' }).click();
    await dash.getByText('30 games imported').waitFor();
    assert.equal((await games()).length, 30);
    await dash.setInputFiles('#file', fileURLToPath(new URL('../fixtures/old-elo-sheet.xlsx', import.meta.url)));
    await dash.getByLabel('These games are').selectOption('team');
    assert.ok(await dash.getByRole('button', { name: 'Nothing new to import' }).isDisabled());
    await dash.getByRole('button', { name: 'Undo' }).click(); await dash.getByRole('button', { name: 'Undo import' }).click();
    await dash.getByText('30 games removed').waitFor(); assert.equal((await games()).length, 0);
  });
  await step('pasted cells, ambiguous dates', async () => {
    await dash.getByText('Paste cells instead').click();
    await dash.locator('#paste').fill('Date\tMode\tChange\n3/4/2025\tNM\t10\n5/4/2025\tNM\t-9');
    await dash.getByRole('button', { name: 'Read these rows' }).click();
    await dash.getByLabel('These games are').selectOption('duels'); await dash.getByLabel('Dates like 3/4 mean').selectOption('day');
    await dash.getByRole('button', { name: 'Import 2 games' }).click(); await dash.getByText('2 games imported').waitFor();
    assert.ok((await games()).some((g) => g.date === '2025-04-03'));
  });
  await step('what is being typed is left alone, and leaving an import lets the dashboard go on', async () => {
    const other = await ctx.newPage(); await other.goto(`chrome-extension://${id}/popup/popup.html`); await dash.bringToFront();   // the dashboard hears about changes made elsewhere
    const put = (game) => other.evaluate(async (x) => (await import('/core/db.js')).putGame({ ...(await import('/core/games.js')).cleanGame({ id: x, format: 'duels', date: '2026-10-01', mode: 'NM', change: 7, map: 'Fresh' }).game }), game);
    await dash.getByText('Paste cells instead').click(); await dash.locator('#paste').fill('half a table'); await dash.locator('#paste').blur();
    await dash.evaluate(() => chrome.storage.local.set({ lastSeen: { at: Date.now(), text: 'Watching a game in progress.' }, ignoredGaps: ['a|b'] })); await dash.waitForTimeout(600); assert.equal(await dash.locator('#paste').inputValue(), 'half a table');
    await dash.locator('#paste').fill('Date\tMode\tChange\n2026-09-01\tNM\t10'); await dash.getByRole('button', { name: 'Read these rows' }).click(); await dash.getByLabel('These games are').waitFor();
    await open('games'); await put('x-fresh-one'); await dash.getByRole('cell', { name: 'Fresh' }).waitFor();
    await other.evaluate(async () => (await import('/core/db.js')).deleteGame('x-fresh-one')); await dash.getByRole('cell', { name: 'Fresh' }).waitFor({ state: 'detached' }); await other.close(); await open('data');
  });
  await step('files that are not games are refused politely', async () => {
    const bad = join(dir, 'x.json'); writeFileSync(bad, '{"a":1}');
    await dash.setInputFiles('#file', bad); await dash.getByText('isn’t a GeoLoggr backup').waitFor();
  });

  await step('a missing team game is spotted, added in the right place, or ignored', async () => {
    await open('data'); await dash.reload(); await dash.getByText('Paste cells instead').click();
    await dash.locator('#paste').fill('Date\tTime\tMode\tChange\tRating\n2026-12-02\t20:32\tNM\t10\t1014\n2026-12-09\t22:22\tTurbo\t13\t1013\n2026-12-09\t22:40\tNM\t9\t1030');
    await dash.getByRole('button', { name: 'Read these rows' }).click(); await dash.getByLabel('These games are').selectOption('team');
    await dash.getByRole('button', { name: 'Import 3 games' }).click(); await dash.getByText('3 games imported').waitFor();
    await open('games'); await dash.getByRole('button', { name: 'Team Duels' }).click(); await dash.getByText('Possible missing games').waitFor(); await shot('missing');
    const row = (t) => dash.getByRole('row', { name: t });
    await row(/1,014 → 1,000/).getByRole('button', { name: 'Add it' }).click(); await dash.locator('dialog select[name=mode]').selectOption('Moving'); await shot('missing-add'); await dash.getByRole('button', { name: 'Save' }).click(); await dash.getByText('Game added').waitFor();
    assert.equal(await row(/1,014 → 1,000/).count(), 0);
    const g = (await games()).filter((x) => x.format === 'team').sort((a, b) => a.t - b.t);
    assert.deepEqual(g.map((x) => [x.mode, x.change, x.rating]), [['NM', 10, 1014], ['Moving', -14, 1000], ['Turbo', 13, 1013], ['NM', 9, 1030]]);
    await row(/1,013 → 1,021/).getByRole('button', { name: 'Ignore' }).click(); await dash.getByText('Possible missing games').waitFor({ state: 'detached' });
    await open('progress'); assert.equal(await dash.getByText('Rating lost while away').count(), 0);
    for (const x of g) await dash.evaluate(async (id) => (await import('/core/db.js')).deleteGame(id), x.id);
    await open('games'); await dash.reload(); await dash.getByRole('button', { name: 'Duels', exact: true }).click();
  });

  let backup;
  await step('add, edit, delete and undo a game by hand', async () => {
    await open('games'); await dash.getByRole('button', { name: 'Add a game' }).click();
    await dash.getByLabel('ELO change').fill('-12'); await dash.getByRole('textbox', { name: 'Map' }).fill('My map'); await shot('edit'); await dash.getByRole('button', { name: 'Save' }).click();
    await dash.getByText('Game added').waitFor(); assert.equal((await games()).length, 3);
    await dash.getByRole('row', { name: /My map/ }).getByRole('button').click(); await dash.getByRole('button', { name: 'Delete game' }).click();
    await dash.getByText('Game deleted').waitFor(); assert.equal((await games()).length, 2);
    await dash.locator('#toast button').click(); await dash.getByText('My map').waitFor(); assert.equal((await games()).length, 3);
  });
  await step('duels and team duels can be exported on their own', async () => {
    await dash.evaluate(async () => { const { putGame } = await import('/core/db.js'); const { cleanGame } = await import('/core/games.js'); await putGame(cleanGame({ id: 'team-only-1', format: 'team', date: '2026-05-01', mode: 'NM', change: 7 }).game); });
    await open('data'); await dash.reload();
    const read = async (button) => { const [d] = await Promise.all([dash.waitForEvent('download'), dash.getByRole('button', { name: button }).click()]); const f = join(dir, 'part'); await d.saveAs(f); return [d.suggestedFilename(), readFileSync(f, 'utf8')]; };
    for (const [name, slug, format, n] of [['Team Duels', 'team-duels', 'team', 1], ['Duels', 'duels', 'duels', 3]]) {
      await dash.getByRole('group', { name: 'What to export' }).getByRole('button', { name, exact: true }).click();
      const [csvName, csv] = await read('Save a spreadsheet'), [jsonName, json] = await read('Save a backup');
      assert.match(csvName, new RegExp(`^geologgr-${slug}-\\d`)); assert.match(jsonName, new RegExp(`^geologgr-backup-${slug}-\\d`));
      assert.equal(csv.trim().split('\n').length, n + 1); assert.deepEqual([...new Set(JSON.parse(json).games.map((g) => g.format))], [format]); assert.equal(JSON.parse(json).games.length, n);
    }
    await dash.getByText('No full backup yet').waitFor();
    await dash.evaluate(async () => (await import('/core/db.js')).deleteGame('team-only-1')); await dash.reload();
  });
  await step('a backup moves every game to another computer, and merging back adds nothing', async () => {
    await open('data');
    const [d] = await Promise.all([dash.waitForEvent('download'), dash.getByRole('button', { name: 'Save a backup' }).click()]);
    backup = join(dir, 'backup.json'); await d.saveAs(backup);
    const [c] = await Promise.all([dash.waitForEvent('download'), dash.getByRole('button', { name: 'Save a spreadsheet' }).click()]);
    const csv = join(dir, 'games.csv'); await c.saveAs(csv);
    const here = (await games()).sort((a, b) => (a.id < b.id ? -1 : 1));
    const two = await launch('b'), id2 = await idOf(two);
    assert.equal(id2, id, 'the extension has the same identity on every computer');
    const p = watchErrors(await two.newPage()); await p.goto(`chrome-extension://${id2}/app/index.html#data`);
    await p.setInputFiles('#file', backup); await p.getByRole('button', { name: 'Import 3 games' }).click(); await p.getByText('3 games imported').waitFor();
    const there = (await p.evaluate(async () => (await import('/core/db.js')).allGames())).sort((a, b) => (a.id < b.id ? -1 : 1));
    assert.deepEqual(there.map(({ batch, ...g }) => g), here.map(({ batch, ...g }) => g));
    await two.close();
    for (const f of [backup, csv]) { await dash.reload(); await dash.setInputFiles('#file', f); assert.ok(await dash.getByRole('button', { name: 'Nothing new to import' }).isDisabled(), f); }
  });
});
