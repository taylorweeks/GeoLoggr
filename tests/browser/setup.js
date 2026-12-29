// Shared by the browser tests: the real extension in Chromium, with a stand-in for geoguessr.com.
// The browser has no network at all, so the tests never touch the real site.
// Needs Playwright. SHOTS=folder saves screenshots.
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ext = fileURLToPath(new URL('../../extension', import.meta.url));
export const dir = mkdtempSync(join(tmpdir(), 'geologgr-'));
export const shots = process.env.SHOTS;
export const errors = [];
export const watchErrors = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_FAILED/.test(m.text())) errors.push(m.text()); }); return p; };
export const step = async (name, fn) => { const t = Date.now(); await fn(); console.log(`ok  ${name} (${Date.now() - t} ms)`); };

export const launch = (profile) => chromium.launchPersistentContext(join(dir, profile), { channel: 'chromium', headless: true, viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'] });
export const idOf = async (ctx) => { const w = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker'); return new URL(w.url()).host; };

// ---------- the stand-in site ----------
export const state = {};   // game id → { finished, data, text }
const stamp = (d) => d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export function add(id, { change = 14, label = 'Turbo', when = new Date(), pageChange = change, rated = true, moving = false, page = null, still = false, rounds = false } = {}) {
  // six rounds that end on 2,400–0 for a win and 0–900 for a loss
  const mineWon = change > 0, end = mineWon ? 2400 : 900, scores = (a) => {
    const winner = [4500, 1000, 4800, 1500, 4900, 4000], loser = [3000, 1000 + (6000 - end), 3300, 1500, 2900, 3000], hp = [6000, 6000], out = [];
    if (loser[1] > 5000) { loser[3] = 1500 + loser[1] - 5000; loser[1] = 5000; }
    winner.forEach((w, k) => { const d = w - loser[k]; if (d > 0) hp[1] = Math.max(0, hp[1] - d); else hp[0] = Math.max(0, hp[0] + d); out.push(a === mineWon ? [w, hp[0]] : [loser[k], hp[1]]); });
    return out;
  };
  const win = change > 0, side = (t, p, r, c, hp) => ({ id: t, health: hp, ...(rounds ? { roundResults: scores(t === 'a').map(([m, h], k) => ({ roundNumber: k + 1, score: m, healthAfter: h, multiplier: 1 })) } : {}), players: [{ playerId: p, progressChange: { rankedSystemProgress: { ratingBefore: r, ratingAfter: r + (still ? 0 : c) } } }] });
  state[id] = { finished: true,
    data: () => ({ status: state[id].finished ? 'Finished' : 'Started', options: { isRated: rated, movementOptions: { forbidMoving: !moving }, map: { name: 'A <b>Map</b>' } }, currentRoundNumber: 6, rounds: Array.from({ length: 6 }, (_, k) => ({ roundNumber: k + 1, startTime: new Date(when.getTime() - 600000 + k * 60000).toISOString(), panorama: { countryCode: 'FR' } })), result: { winningTeamId: win ? 'a' : 'b' }, teams: [side('a', 'me', 1000, change, win ? 2400 : 0), side('b', 'x', 1040, -change, win ? 0 : 900)] }),
    text: page || `<pre>Duels - ${label}\n${stamp(when)}\n${win ? 'VICTORY!' : 'DEFEAT!'}\n${pageChange > 0 ? '+' : ''}${pageChange} RATING\nROUND 6\n${win ? '2,400 HP\n0 HP' : '0 HP\n900 HP'}</pre>` };
}
async function mock(ctx) {
  await ctx.route(/geoguessr\.com/, async (route) => {
    const u = new URL(route.request().url());
    const json = (b) => route.fulfill({ json: b, headers: { 'access-control-allow-origin': 'https://www.geoguessr.com', 'access-control-allow-credentials': 'true' } });
    // state.direct: can the background worker read GeoGuessr itself, or only the page?
    if (route.request().serviceWorker() && !state.direct) return route.fulfill({ status: 401, body: '' });
    if (u.pathname === '/api/v3/profiles') state.profiles = (state.profiles || 0) + 1;
    if (u.pathname === '/api/v3/profiles') return json({ user: { id: 'me' } });
    const api = /^\/api\/duels\/(.+)/.exec(u.pathname);
    if (api) { state.calls = (state.calls || 0) + 1; await state.hold; return state[api[1]] ? json(state[api[1]].data()) : route.fulfill({ status: 404, body: '' }); }
    const s = /^\/duels\/([^/]+)\/summary/.exec(u.pathname);
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><body>${s && state[s[1]] ? state[s[1]].text : 'GeoGuessr'}</body>` });
  });
}


// opens the extension, hands the test what it needs, and cleans up whatever happens
export async function run(test) {
  let ctx, t;
  try {
    ctx = await launch('a'); ctx.setDefaultTimeout(12000); await mock(ctx);
    const id = await idOf(ctx), dash = watchErrors(await ctx.newPage());
    t = { ctx, id, dash,
      games: () => dash.evaluate(async () => (await import('/core/db.js')).allGames()),
      open: async (view) => { await dash.goto(`chrome-extension://${id}/app/index.html#${view}`); await dash.waitForFunction(() => document.getElementById('view').children.length > 0); },
      shot: async (name, page = dash) => { if (shots) await page.screenshot({ path: join(shots, name + '.png'), fullPage: true }); } };
    await t.open('overview');
    await test(t);
    if (errors.length) throw new Error('errors in the page: ' + errors.join(' | '));
  } catch (e) {
    console.error('FAILED:', e.message, errors);
    if (shots && t) await t.dash.screenshot({ path: join(shots, 'failure.png') }).catch(() => {});
    process.exitCode = 1;
  } finally {
    if (ctx) await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
