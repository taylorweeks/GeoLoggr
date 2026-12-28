import assert from 'node:assert/strict';
import { run, step, add, state } from './setup.js';

await run(async ({ ctx, dash, games, open, shot }) => {
  const geo = await ctx.newPage(), G = 'aaaaaaaa-0000-4000-8000-00000000000', day = new Date(Date.now() - 86400000);
  // clears the list first: a row left from the last game can have the same words, and would be the one clicked
  const refuse = async (id, reason = 'Moving games are not tracked') => {
    await dash.evaluate(() => chrome.storage.local.set({ skipped: [] })); await cleared();
    await dash.evaluate(([x, r, at]) => chrome.storage.local.set({ skipped: [{ id: x, format: 'duels', reason: r, at }] }), [id, reason, day.getTime()]);
    await dash.getByText(reason).waitFor();
  };
  const recordNow = async () => { const [tab] = await Promise.all([ctx.waitForEvent('page'), dash.getByRole('button', { name: 'Record now' }).click()]); return tab; };
  const cleared = () => dash.getByText('Not recorded', { exact: true }).waitFor({ state: 'detached' });

  await open('games');
  await step('"Record now" on a refused moving game: from its summary page', async () => {
    add(G + 6, { change: 8, label: 'Moving', moving: true, when: day }); await refuse(G + 6);
    const tab = await recordNow(); await tab.locator('.ggsl-note.ok').waitFor(); await tab.close();
    assert.equal((await games()).find((g) => g.id === G + 6).mode, 'Moving'); await cleared();
    await open('overview'); await dash.getByRole('cell', { name: 'Moving' }).first().waitFor(); await dash.getByText('1 won, 0 lost').first().waitFor(); await shot('moving');
    await open('games');
  });
  await step('"Record now" when the page never shows the result: from the game data, dated when it was played', async () => {
    add(G + 7, { change: 9, moving: true, when: day, page: '<p>Game breakdown</p>' }); await refuse(G + 7);
    const tab = await recordNow(); await tab.locator('.ggsl-note.ok').waitFor({ timeout: 20000 }); await tab.close();
    const g = (await games()).find((x) => x.id === G + 7);
    assert.deepEqual([g.mode, g.change, g.date], ['Moving', 9, await dash.evaluate((t) => new Date(t).toLocaleDateString('sv'), day.getTime())]); await cleared();
  });
  await step('a page whose text never stops changing', async () => {
    add(G + 8, { change: 7 }); state[G + 8].text += '<i id="c"></i><script>setInterval(() => { document.getElementById("c").textContent = Date.now(); }, 100)</script>';
    await geo.goto(`https://www.geoguessr.com/duels/${G}8/summary`); await geo.locator('.ggsl-note.ok').waitFor();
    assert.equal((await games()).find((x) => x.id === G + 8).change, 7);
    await geo.goto('about:blank');                              // an open GeoGuessr tab would answer for the background worker
  });
  await step('"Record now" says so when a game can’t be read', async () => {
    state[G + 9] = { data: () => ({}), text: '<p>Nothing here</p>' }; await refuse(G + 9);
    const tab = await recordNow(); await tab.locator('.ggsl-note.bad').waitFor({ timeout: 20000 }); await tab.close();
    await dash.getByText('ELO change not found').waitFor();
  });
  await step('"Record now" on an unranked game, a saved game, and with recording switched off: always an answer', async () => {
    add(G + 1, { rated: false, still: true, page: '<p>Game over</p>' }); await refuse(G + 1);
    let tab = await recordNow(); await tab.locator('.ggsl-note.wait').waitFor(); await tab.locator('.ggsl-note.bad').waitFor({ timeout: 20000 });
    assert.match(await tab.locator('.ggsl-note').innerText(), /unranked/); await tab.close();
    await dash.context().grantPermissions(['clipboard-read', 'clipboard-write']); await dash.bringToFront();
    await dash.getByRole('button', { name: 'Copy report' }).click(); await dash.getByText('Report copied').waitFor();
    const report = JSON.parse(await dash.evaluate(() => navigator.clipboard.readText()));
    assert.equal(report.lastTry.id, G + 1); assert.deepEqual(report.lastTry.summaryPage.page.lines, [], 'does not read its own note'); assert.equal(report.lastTry.summaryPage.result, 'unranked'); assert.ok(report.lastTry.direct);
    await dash.evaluate(() => chrome.storage.local.set({ settings: { recordDuels: false } }));
    add(G + 2, { change: 4, label: 'Moving', moving: true, rated: false, when: day }); await refuse(G + 2);
    tab = await recordNow(); await tab.locator('.ggsl-note.ok').waitFor(); await tab.close(); await cleared();
    await refuse(G + 2); await dash.getByRole('button', { name: 'Record now' }).click(); await dash.getByText('already saved').waitFor(); await cleared();
  });
  await step('a hidden mode is recorded without a word', async () => {
    await dash.evaluate(() => chrome.storage.local.set({ settings: { showMoving: false } }));
    add(G + 5, { change: 3, label: 'Moving', moving: true }); await geo.goto(`https://www.geoguessr.com/duels/${G}5/summary`); await geo.waitForTimeout(3500);
    assert.equal((await games()).find((g) => g.id === G + 5).mode, 'Moving'); assert.equal(await geo.locator('.ggsl-note').count(), 0);
    await dash.evaluate(() => chrome.storage.local.set({ settings: {} }));
  });
  await step('"Record now" without opening a page, but never when the page had disagreed', async () => {
    const id = 'bbbbbbbb-0000-4000-8000-000000000001', two = 'bbbbbbbb-0000-4000-8000-000000000002';
    add(id, { change: 6, moving: true }); add(two, { change: 5, moving: true, pageChange: 4, label: 'Moving' });
    state.direct = true;
    await refuse(id);
    const tabs = ctx.pages().length;
    await dash.getByRole('button', { name: 'Record now' }).click(); await dash.getByText('Recorded Duels: Moving · +6').waitFor();
    assert.equal(ctx.pages().length, tabs); await cleared();
    await refuse(two, 'ELO change differs (game data 5, page 4)');
    const tab = await recordNow(); await tab.locator('.ggsl-note.bad').waitFor(); await tab.close();
    assert.ok(!(await games()).some((x) => x.id === two));
    await dash.getByRole('button', { name: 'Dismiss' }).click(); await cleared();
  });
});
