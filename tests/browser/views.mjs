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
  for (const v of ['overview', 'progress', 'breakdowns', 'opponents', 'maps', 'games', 'data', 'settings']) {
    await step(`view: ${v}`, async () => {
      await dash.evaluate((x) => { location.hash = x; }, v); await dash.waitForTimeout(250);
      assert.equal(await dash.evaluate(() => /NaN|undefined|Infinity|\[object/.test(document.querySelector('main').innerText)), false, 'no broken numbers');
      assert.ok(await dash.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
      await shot('light-' + v);
    });
  }
  await step('redraw time per view with the full history', async () => {
    const ms = await dash.evaluate(async () => {
      const out = {}, sel = () => document.querySelector('#filters select');
      for (const v of ['overview', 'progress', 'breakdowns', 'opponents', 'maps', 'games']) {
        location.hash = v; await new Promise((r) => setTimeout(r, 200));
        const t = performance.now(); sel().value = 'n500'; sel().dispatchEvent(new Event('change')); sel().value = 'all'; sel().dispatchEvent(new Event('change')); out[v] = Math.round(performance.now() - t);
      }
      return out;
    });
    console.log('    ms for two redraws:', JSON.stringify(ms)); assert.ok(Math.max(...Object.values(ms)) < 1500);
  });
  await step('dark, narrow, filters, chart tooltip, popup', async () => {
    await dash.emulateMedia({ colorScheme: 'dark' });
    for (const v of ['overview', 'progress', 'breakdowns']) { await open(v); await dash.waitForTimeout(250); await shot('dark-' + v); }
    await open('overview'); await dash.waitForTimeout(200);
    const c = await dash.locator('.chart').first().boundingBox(); await dash.mouse.move(c.x + c.width / 2, c.y + 100); await dash.locator('#tip').waitFor(); if (shots) await dash.screenshot({ path: join(shots, 'tooltip.png') });
    await dash.getByRole('button', { name: 'Team Duels' }).click(); await dash.getByText('Team Duels rating').waitFor();
    await dash.getByRole('button', { name: 'NMPZ' }).click(); await dash.waitForTimeout(150);
    await dash.setViewportSize({ width: 420, height: 800 }); await dash.waitForTimeout(250);
    for (const v of ['overview', 'progress', 'breakdowns', 'data']) { await open(v); await dash.waitForTimeout(150); assert.ok(await dash.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a narrow window: ' + v); await shot('narrow-' + v); }
    const pop = watchErrors(await ctx.newPage()); await pop.setViewportSize({ width: 320, height: 420 }); await pop.goto(`chrome-extension://${id}/popup/popup.html`); await pop.getByText('Open dashboard').waitFor(); await shot('popup', pop);
    const before = ctx.pages().length; await pop.getByText('Open dashboard').click(); await dash.waitForTimeout(600); assert.ok(ctx.pages().length <= before, 'reuses the open dashboard');
  });
});
