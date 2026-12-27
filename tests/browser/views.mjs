import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run, step, dir, shots, watchErrors } from './setup.js';
import { player } from '../player.js';
import { makeBackup } from '../../extension/core/files.js';

await run(async ({ ctx, id, dash, open, shot }) => {
  await step('a long history: 5,000 games', async () => {
    const many = [...player(11, 330, { edge: (g) => (g.mode === 'NMPZ' ? -0.13 : g.map === 'Europe' ? 0.08 : 0.02), mood: 0.05, skill: 1120 }), ...player(12, 420, { skill: 980 }).map((g) => ({ ...g, format: 'team' }))];
    const shift = Date.now() - Math.max(...many.map((g) => g.t)) - 86400000, days = Math.floor(shift / 86400000);
    for (const g of many) { g.date = new Date(Date.parse(g.date) + days * 86400000).toISOString().slice(0, 10); g.t += days * 86400000; }
    const f = join(dir, 'big.json'); writeFileSync(f, makeBackup(many, {}));
    await open('data'); await dash.setInputFiles('#file', f);
    const t = Date.now(); await dash.getByRole('button', { name: /^Import [\d,]+ games/ }).click(); await dash.getByText('games imported').waitFor();
    console.log(`    ${many.length} games imported in ${Date.now() - t} ms`);
  });
  await open('overview'); await dash.getByRole('button', { name: 'Duels', exact: true }).click();
  for (const v of ['overview', 'progress', 'sessions', 'breakdowns', 'strength', 'maps', 'outlook', 'games', 'data', 'settings']) {
    await step(`view: ${v}`, async () => {
      await dash.evaluate((x) => { location.hash = x; }, v); await dash.waitForTimeout(250);
      assert.equal(await dash.evaluate(() => /NaN|undefined|Infinity|\[object/.test(document.querySelector('main').innerText)), false, 'no broken numbers');
      assert.ok(await dash.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
      await shot('light-' + v);
    });
  }
  await step('groups with too few games show no range', async () => { await dash.evaluate(() => { location.hash = 'strength'; }); await dash.waitForTimeout(200); assert.ok(await dash.locator('tr.few').count() > 0); assert.equal(await dash.locator('tr.few .span').count(), 0); });
  await step('redraw time per view with the full history', async () => {
    const ms = await dash.evaluate(async () => {
      const out = {}, sel = () => document.querySelector('#filters select');
      for (const v of ['overview', 'progress', 'sessions', 'breakdowns', 'strength', 'maps', 'outlook', 'games']) {
        location.hash = v; await new Promise((r) => setTimeout(r, 200));
        const t = performance.now(); sel().value = 'n500'; sel().dispatchEvent(new Event('change')); sel().value = 'all'; sel().dispatchEvent(new Event('change')); out[v] = Math.round(performance.now() - t);
      }
      return out;
    });
    console.log('    ms for two redraws:', JSON.stringify(ms)); assert.ok(Math.max(...Object.values(ms)) < 1500);
  });
  await step('Moving can be hidden everywhere, without changing the rating', async () => {
    const pages = ['overview', 'progress', 'sessions', 'breakdowns', 'strength', 'maps', 'outlook', 'games', 'data'];
    await dash.evaluate(async () => { const { putGame } = await import('/core/db.js'); const { cleanGame } = await import('/core/games.js'); const day = new Date().toISOString().slice(0, 10); for (let k = 0; k < 25; k++) await putGame(cleanGame({ id: 'moving-' + (100 + k), format: 'duels', date: day, mode: 'Moving', map: 'A Moving World', change: 5, t: Date.parse(day) + 60000 + k }).game); });
    const go = async (v) => { await dash.evaluate((x) => { location.hash = x; }, v); await dash.waitForTimeout(120); };
    await open('overview'); await dash.reload(); await dash.getByRole('cell', { name: 'Moving' }).first().waitFor();
    const rating = await dash.locator('.hero').innerText();
    await go('settings'); await dash.getByLabel('Show Moving games').uncheck(); await dash.waitForTimeout(400);
    for (const v of pages) { await go(v); assert.ok(!/\bmoving\b/i.test(await dash.locator('body').innerText()), v); }
    await go('games'); await dash.getByRole('button', { name: 'Add a game' }).click(); assert.equal(await dash.locator('dialog option', { hasText: 'Moving' }).count(), 0); await dash.getByRole('button', { name: 'Cancel' }).click();
    await go('overview'); assert.equal(await dash.locator('.hero').innerText(), rating, 'the real rating is still shown');
    const pop = watchErrors(await ctx.newPage()); await pop.goto(`chrome-extension://${id}/popup/popup.html`); await pop.getByText('Open dashboard').waitFor(); assert.ok(!/\bmoving\b/i.test(await pop.locator('body').innerText())); assert.ok((await pop.locator('body').innerText()).includes(rating)); await pop.close();
    await go('settings'); await dash.getByLabel('Show Moving games').check(); await dash.waitForTimeout(400); await go('overview'); await dash.getByRole('cell', { name: 'Moving' }).first().waitFor();
    await dash.evaluate(async () => { const { allGames, deleteGame } = await import('/core/db.js'); for (const g of await allGames()) if (g.mode === 'Moving') await deleteGame(g.id); });
  });
  await step('the sun and moon button switches the theme and is remembered', async () => {
    const dark = () => dash.evaluate(() => getComputedStyle(document.body).backgroundColor), button = dash.locator('#theme');
    await dash.emulateMedia({ colorScheme: 'light' }); await open('settings'); await dash.reload(); await button.locator('svg').waitFor(); const light = await dark();
    assert.equal(await dash.getByText('Theme').count(), 0);
    await dash.getByRole('button', { name: 'Switch to dark mode' }).click(); await dash.getByRole('button', { name: 'Switch to light mode' }).waitFor(); assert.notEqual(await dark(), light);
    await dash.reload(); await dash.getByRole('button', { name: 'Switch to light mode' }).waitFor(); await dash.waitForFunction((l) => getComputedStyle(document.body).backgroundColor !== l, light);
    const box = await button.boundingBox(); assert.ok(box.x + box.width > 1380 && box.y < 60, 'top right');
    await dash.getByRole('button', { name: 'Switch to light mode' }).click(); await dash.waitForFunction((l) => getComputedStyle(document.body).backgroundColor === l, light);
  });
  await step('dark, narrow, filters, chart tooltip, popup', async () => {
    await dash.emulateMedia({ colorScheme: 'dark' });
    for (const v of ['overview', 'progress', 'sessions', 'strength', 'outlook']) { await open(v); await dash.waitForTimeout(250); await shot('dark-' + v); }
    await open('overview'); await dash.waitForTimeout(200);
    const c = await dash.locator('.chart').first().boundingBox(); await dash.mouse.move(c.x + c.width / 2, c.y + 100); await dash.locator('#tip').waitFor(); if (shots) await dash.screenshot({ path: join(shots, 'tooltip.png') });
    await dash.getByRole('button', { name: 'Team Duels' }).click(); await dash.getByText('Team Duels rating').waitFor();
    await dash.getByRole('button', { name: 'NMPZ' }).click(); await dash.waitForTimeout(150);
    await dash.setViewportSize({ width: 420, height: 800 }); await dash.waitForTimeout(250);
    for (const v of ['overview', 'progress', 'sessions', 'breakdowns', 'strength', 'outlook', 'data']) { await open(v); await dash.waitForTimeout(150); assert.ok(await dash.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a narrow window: ' + v); await shot('narrow-' + v); }
    const pop = watchErrors(await ctx.newPage()); await pop.setViewportSize({ width: 320, height: 420 }); await pop.goto(`chrome-extension://${id}/popup/popup.html`); await pop.getByText('Open dashboard').waitFor(); await shot('popup', pop);
    const before = ctx.pages().length; await pop.getByText('Open dashboard').click(); await dash.waitForTimeout(600); assert.ok(ctx.pages().length <= before, 'reuses the open dashboard');
  });
});
