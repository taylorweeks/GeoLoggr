import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run, step, dir, add, state } from './setup.js';
import { roundPlayer } from '../player.js';
import { makeBackup } from '../../extension/core/files.js';

await run(async ({ ctx, dash, games, open, shot }) => {
  const G = 'dddddddd-0000-4000-8000-0000000000', day = new Date(Date.now() - 3 * 86400000), get = async (id) => (await games()).find((g) => g.id === id);
  const put = (list) => dash.evaluate(async (all) => { const { putGame } = await import('/core/db.js'); const { cleanGame } = await import('/core/games.js'); for (const g of all) await putGame(cleanGame(g).game); }, list);

  await step('a new game is saved with its rounds', async () => {
    const geo = await ctx.newPage(); add(G + '01', { rounds: true }); await geo.goto(`https://www.geoguessr.com/duels/${G}01/summary`); await geo.locator('.ggsl-note.ok').waitFor(); await geo.close();
    const g = await get(G + '01'); assert.equal(g.r.length, 6); assert.deepEqual(g.r[0], [4500, 3000, 6000, 4500, 1, 'fr']); assert.deepEqual(g.r[5].slice(2, 4), [2400, 0]);
  });
  await step('past games get their rounds; ones that do not fit stay as they were', async () => {
    state.direct = true;
    const base = (id, change, rounds = 6) => ({ id, format: 'duels', date: '2026-12-01', time: '20:00', mode: 'NM', change, rounds, hp: change > 0 ? 2400 : 0, oppHp: change > 0 ? 0 : 900 });
    add(G + '02', { rounds: true }); add(G + '03', { change: -9, rounds: true }); add(G + '04', { rounds: false }); add(G + '05', { rounds: true });
    await put([base(G + '02', 14), base(G + '03', -9), base(G + '04', 14), base(G + '05', 14, 9), { ...base('x-00000000', 5), id: undefined }]);
    await open('rounds'); await dash.reload(); await dash.getByText('4 games saved without rounds have a GeoGuessr link').waitFor(); await shot('rounds-get');
    state.profiles = 0; await dash.getByRole('button', { name: 'Get the rounds' }).click(); await dash.getByText('Rounds added to 2 games. 2 others had none that could be read').waitFor();
    assert.deepEqual([(await get(G + '02')).r.length, (await get(G + '03')).r.length, (await get(G + '04')).r, (await get(G + '05')).r], [6, 6, null, null]);
    assert.equal(state.profiles, 1, 'asks who you are once, not for every game');
    assert.equal((await get(G + '03')).change, -9); await dash.reload(); await dash.waitForTimeout(300); assert.equal(await dash.getByRole('button', { name: 'Get the rounds' }).count(), 0, 'not asked for again');
  });
  await step('without access it stops, says why, and offers a report', async () => {
    state.direct = false; await dash.evaluate(() => chrome.storage.local.remove('noRounds')); await dash.reload();
    await dash.getByRole('button', { name: 'Get the rounds' }).click(); await dash.getByText(/Couldn’t read any rounds: HTTP 401/).waitFor(); await dash.getByRole('button', { name: 'Copy report' }).waitFor();
    const geo = await ctx.newPage(); add(G + '04', { rounds: true }); await geo.goto('https://www.geoguessr.com/'); await dash.bringToFront();
    await dash.getByRole('button', { name: 'Try again' }).click(); await dash.getByText(/Rounds added to 1 game/).waitFor(); assert.equal((await get(G + '04')).r.length, 6, 'read through an open GeoGuessr tab'); await geo.close();
  });
  await step('a pasted link becomes a complete game, on the day it was played', async () => {
    state.direct = true; add(G + '06', { change: 9, moving: true, when: day, rounds: true });
    await open('games'); await dash.getByRole('button', { name: 'Add a game' }).click();
    await dash.getByLabel('GeoGuessr link').fill('hello'); await dash.getByRole('button', { name: 'Get game' }).click(); await dash.getByText('Paste the link of a duel').waitFor(); await shot('link');
    await dash.getByLabel('GeoGuessr link').fill(`https://www.geoguessr.com/duels/${G}06/summary`); await dash.getByRole('button', { name: 'Get game' }).click(); await dash.getByText('Recorded Duels: Moving').waitFor();
    const g = await get(G + '06'); assert.deepEqual([g.mode, g.change, g.r.length], ['Moving', 9, 6]); assert.equal(g.date, await dash.evaluate((t) => new Date(t).toLocaleDateString('sv'), day.getTime() - 600000));
    await dash.getByRole('row', { name: /Moving/ }).getByRole('button', { name: 'Edit' }).click(); await dash.getByText('Round by round (6)').click(); await dash.getByRole('cell', { name: '4,500', exact: true }).first().waitFor(); await shot('edit-rounds');
    await dash.getByRole('textbox', { name: 'Map' }).fill('Renamed'); await dash.getByRole('button', { name: 'Save' }).click(); await dash.getByText('Game updated').waitFor(); assert.equal((await get(G + '06')).r.length, 6, 'editing keeps the rounds');
  });
  await step('automatic backup: once a week, one file a month, never a much smaller one', async () => {
    const sw = ctx.serviceWorkers()[0];
    await sw.evaluate(() => { self.saved = []; chrome.permissions.contains = async () => true; chrome.downloads = { download: async (o) => { self.saved.push(o); return 1; } }; });
    const saved = () => sw.evaluate(() => self.saved), poke = () => dash.evaluate(async (n) => { const { settings = {} } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, autoBackup: true, minGames: 20 + n } }); }, Math.floor(Math.random() * 100));
    await poke(); await dash.waitForTimeout(500); let list = await saved(); assert.equal(list.length, 1); assert.match(list[0].filename, /^GeoLoggr\/geologgr-backup-\d{4}-\d{2}\.json$/); assert.equal(list[0].conflictAction, 'overwrite');
    const text = Buffer.from(list[0].url.split(',')[1], 'base64').toString('utf8'); assert.equal(JSON.parse(text).games.length, (await games()).length); assert.ok(JSON.parse(text).games.some((g) => g.r));
    await poke(); await dash.waitForTimeout(400); assert.equal((await saved()).length, 1, 'not again within the week');
    const old = (games) => dash.evaluate(([at, n]) => chrome.storage.local.set({ lastAuto: { at, games: n } }), [Date.now() - 8 * 86400000, games]);
    await old(500); await poke(); await dash.waitForTimeout(400); assert.equal((await saved()).length, 1, 'a good backup is not replaced by a small one');
    await old(3); await poke(); await dash.waitForTimeout(400); assert.equal((await saved()).length, 2);
    await dash.evaluate(() => chrome.storage.local.set({ settings: {} }));
  });
  await step('the Rounds page with a long history', async () => {
    const f = join(dir, 'rounds.json'), all = roundPlayer(8, 400, { skill: (g) => 1000 + 80 * Math.sin(g / 60), lean: (g, r) => (r >= 6 ? -500 : 150) }); writeFileSync(f, makeBackup(all, {}));
    await open('data'); await dash.reload(); await dash.setInputFiles('#file', f); await dash.getByRole('button', { name: /^Import 400 games/ }).click(); await dash.getByText('400 games imported').waitFor();
    const t = Date.now(); await dash.evaluate(() => { document.getElementById('toast').hidden = true; location.hash = 'rounds'; }); await dash.getByText('Stage of the game').waitFor(); console.log(`    drawn in ${Date.now() - t} ms`); await dash.waitForTimeout(300);
    assert.equal(await dash.evaluate(() => /NaN|undefined|Infinity|\[object/.test(document.querySelector('main').innerText)), false); await shot('rounds');
    await dash.emulateMedia({ colorScheme: 'dark' }); await shot('rounds-dark'); await dash.setViewportSize({ width: 420, height: 800 }); await dash.waitForTimeout(250); assert.ok(await dash.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await dash.setViewportSize({ width: 1440, height: 1000 });
    const [d] = await Promise.all([dash.waitForEvent('download'), (async () => { await open('data'); await dash.getByRole('button', { name: 'Save a backup' }).click(); })()]); const b = join(dir, 'b.json'); await d.saveAs(b); assert.ok(JSON.parse(readFileSync(b, 'utf8')).games.filter((g) => g.r).length > 400, 'backups carry the rounds');
  });
});
