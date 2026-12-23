import assert from 'node:assert/strict';
import { run, step, add, state } from './setup.js';

await run(async ({ ctx, dash, games, open, shot }) => {
  const geo = await ctx.newPage(), G = 'aaaaaaaa-0000-4000-8000-00000000000';

  await step('starts empty and says what to do', async () => { await open('overview'); await dash.getByText('No games yet').waitFor(); await shot('empty'); });

  await step('records a finished game from its summary, and shows it without a reload', async () => {
    add(G + 1); await geo.goto(`https://www.geoguessr.com/duels/${G}1/summary`);
    await geo.locator('.ggsl-note.ok').waitFor();
    assert.match(await geo.locator('.ggsl-note').innerText(), /Turbo · \+14 · → 1014 · A <b>Map<\/b>/);
    await dash.getByText('Your highest yet').waitFor();
    const [g] = await games();
    assert.deepEqual([g.id, g.mode, g.change, g.rating, g.opp, g.rounds, g.hp, g.src], [G + 1, 'Turbo', 14, 1014, 1040, 6, 2400, 'live']);
  });
  await step('the same summary twice is one game; an old game is left alone', async () => {
    await geo.reload(); await geo.waitForTimeout(3500);
    add(G + 2, { when: new Date(Date.now() - 86400000) }); await geo.goto(`https://www.geoguessr.com/duels/${G}2/summary`); await geo.waitForTimeout(3500);
    assert.equal((await games()).length, 1); assert.equal(await geo.locator('.ggsl-note').count(), 0);
  });
  await step('a game whose numbers disagree is refused, listed, and recorded on request', async () => {
    add(G + 3, { change: -9, pageChange: -8 }); await geo.goto(`https://www.geoguessr.com/duels/${G}3/summary`);
    await geo.locator('.ggsl-note.bad').waitFor();
    await open('games'); await dash.getByText('ELO change differs').waitFor(); await shot('not-recorded');
    add(G + 3, { change: -9, when: new Date(Date.now() - 86400000) });
    const [tab] = await Promise.all([ctx.waitForEvent('page'), dash.getByRole('button', { name: 'Record now' }).click()]);
    await tab.locator('.ggsl-note.ok').waitFor(); await tab.close();
    assert.equal((await games()).length, 2);
    await dash.getByText('Not recorded').waitFor({ state: 'detached' });
  });
  await step('a moving game that an older version refused is recorded with "Record now"', async () => {
    const id = G + 6;
    add(id, { change: 8, label: 'Moving', moving: true, when: new Date(Date.now() - 86400000) });
    await dash.evaluate((x) => chrome.storage.local.set({ skipped: [{ id: x, format: 'duels', reason: 'Moving games are not tracked', at: Date.now() }] }), id);
    await dash.getByText('Moving games are not tracked').waitFor();
    const [tab] = await Promise.all([ctx.waitForEvent('page'), dash.getByRole('button', { name: 'Record now' }).click()]);
    await tab.locator('.ggsl-note.ok').waitFor(); await tab.close();
    assert.equal((await games()).find((g) => g.id === id).mode, 'Moving');
    await dash.getByText('Not recorded').waitFor({ state: 'detached' });
    await open('overview'); await dash.getByRole('group', { name: 'Modes' }).getByRole('button', { name: 'Moving' }).click(); await dash.getByText('1 won, 0 lost').first().waitFor(); await shot('moving');
    await open('games');
  });
  await step('leaving a game before its summary still records it; unranked games are ignored', async () => {
    add(G + 4, { change: 11 }); state[G + 4].finished = false;
    const d = state[G + 4].data; state[G + 4].data = () => { const x = d(); x.options.movementOptions = { forbidMoving: true, forbidZooming: true, forbidRotating: true }; return x; };
    await geo.goto(`https://www.geoguessr.com/duels/${G}4`); await geo.waitForTimeout(2500);
    state[G + 4].finished = true;
    await geo.evaluate(() => history.pushState({}, '', '/'));
    await geo.locator('.ggsl-note.ok').waitFor({ timeout: 12000 });
    assert.equal((await games()).find((g) => g.id.endsWith('4')).mode, 'NMPZ');
    add(G + 5, { rated: false }); await geo.goto(`https://www.geoguessr.com/duels/${G}5/summary`); await geo.waitForTimeout(3500);
    assert.equal((await games()).length, 4);
  });
  await step('pages that are not games cause no traffic', async () => { state.calls = 0; await geo.goto('https://www.geoguessr.com/'); await geo.waitForTimeout(6000); assert.equal(state.calls, 0); await geo.close(); });
});
