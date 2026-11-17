// GeoLoggr — content script
// Records each finished ranked duel / team duel automatically. No input needed.
// Data comes from GeoGuessr's game data; the summary page is read too and used to cross-check it.
// A game is only recorded when the checks pass, so wrong data never reaches the tracker:
//   ELO change = rating after − rating before · win/loss agrees with the change · mode found and consistent.
// Optional details (rating, map, rounds, final HP) are only written when they are consistent too.

(() => {
  const GAME_SERVER = 'https://game-server.geoguessr.com/api/duels/';
  const POLL_MS = 5000;
  const MODES = ['NM', 'NMPZ', 'Turbo'];
  const RECENT_MIN = 15;   // a summary this fresh counts as just played; older ones are left alone

  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (_) { return false; } };
  const timers = [];
  const every = (fn, ms) => timers.push(setInterval(() => { if (!alive()) { timers.forEach(clearInterval); return; } fn(); }, ms));

  let rec = { duels: true, team: true };
  let myId = null;
  let activeGameId = null;
  let pollTimer = null;
  const watched = new Set();   // games seen in progress in this tab
  const busy = new Set();      // games being handled right now

  // ---------- settings + status reporting ----------
  async function refreshSettings() {
    try { const r = await chrome.runtime.sendMessage({ type: 'live' }); rec = { duels: r.duels !== false, team: r.team !== false }; }
    catch (_) { rec = { duels: false, team: false }; }
    return rec.duels || rec.team;
  }
  let lastDiag = '', lastDiagAt = 0;
  function diag(text) {
    if (!alive() || (text === lastDiag && Date.now() - lastDiagAt < 10000)) return;
    lastDiag = text; lastDiagAt = Date.now();
    chrome.storage.local.set({ ggDiag: { at: Date.now(), text } }).catch(() => {});
  }

  // ---------- helpers ----------
  async function getJSON(url) {
    let why = '';
    try {
      const r = await fetch(url, { credentials: 'include' });
      if (r.ok) return await r.json();
      why = 'HTTP ' + r.status;
    } catch (e) { why = String(e && e.message || e); }
    const res = await chrome.runtime.sendMessage({ type: 'fetchJSON', url });
    if (res && res.ok) return res.data;
    throw new Error(`${why || '?'} / ${(res && res.error) || '?'}`);
  }
  async function getMyId() {
    if (myId) return myId;
    const p = await getJSON('https://www.geoguessr.com/api/v3/profiles');
    myId = p && p.user && p.user.id;
    return myId;
  }
  function route() {
    const m = location.pathname.match(/^\/(?:[a-z]{2}\/)?(duels|team-duels)\/([A-Za-z0-9-]+)(\/summary)?/);
    return m ? { id: m[2], team: m[1] === 'team-duels', summary: !!m[3] } : null;
  }
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

  // {ratingBefore, ratingAfter} from a player's progressChange. Team duels look only in team-duels
  // progress and duels only in duels progress, so one rating is never recorded as the other.
  function findRatingChange(obj, team = false, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 4) return null;
    if (num(obj.ratingBefore) != null && num(obj.ratingAfter) != null) return { before: obj.ratingBefore, after: obj.ratingAfter };
    const preferred = team ? ['rankedTeamDuelsProgress', 'teamDuelsProgress', 'competitiveProgress']
                           : ['rankedSystemProgress', 'competitiveProgress', 'rankedDuelsProgress'];
    const avoid = team ? ['rankedSystemProgress', 'rankedDuelsProgress'] : ['rankedTeamDuelsProgress', 'teamDuelsProgress'];
    for (const k of preferred) { const hit = findRatingChange(obj[k], team, depth + 1); if (hit) return hit; }
    for (const k of Object.keys(obj)) {
      if (preferred.includes(k) || avoid.includes(k)) continue;
      const hit = findRatingChange(obj[k], team, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  function playerRatingBefore(p, team) {
    const rcp = findRatingChange(p && p.progressChange, team);
    if (rcp) return rcp.before;
    return num(p && p.rating);
  }
  function modeFromText(t) {
    const s = String(t || '').toLowerCase();
    if (s.includes('turbo')) return 'Turbo';
    if (s.includes('nmpz')) return 'NMPZ';
    if (/no ?move|\bnm\b/.test(s)) return 'NM';
    if (/\bmoving\b/.test(s)) return 'Moving';
    return null;
  }
  function findMapName(game) {
    const o = game.options || {};
    for (const v of [o.map && o.map.name, game.map && game.map.name, o.mapName, game.mapName]) if (typeof v === 'string' && v.trim()) return v.trim();
    const seen = new Set();
    const walk = (x, depth) => {
      if (!x || typeof x !== 'object' || depth > 4 || seen.has(x)) return null;
      seen.add(x);
      for (const [k, v] of Object.entries(x)) {
        if (/^map$/i.test(k) && v && typeof v === 'object' && typeof v.name === 'string' && v.name.trim()) return v.name.trim();
        if (/^mapName$/i.test(k) && typeof v === 'string' && v.trim()) return v.trim();
      }
      for (const v of Object.values(x)) { const hit = walk(v, depth + 1); if (hit) return hit; }
      return null;
    };
    return walk(game, 0);
  }
  function detectMode(game) {
    const opts = game.options || {};
    if (JSON.stringify(opts).toLowerCase().includes('turbo')) return 'Turbo';
    const cgm = String(opts.competitiveGameMode || opts.gameMode || '').toLowerCase();
    if (cgm.includes('nmpz')) return 'NMPZ';
    if (cgm.includes('nomove')) return 'NM';
    const mv = opts.movementOptions || {};
    if (mv.forbidMoving && mv.forbidZooming && mv.forbidRotating) return 'NMPZ';
    if (mv.forbidMoving) return 'NM';
    if (mv.forbidMoving === false) return 'Moving';
    return null;
  }

  // ---------- reading the summary page (used to cross-check) ----------
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const toInt = (s) => parseInt(String(s).replace(/[−–]/, '-').replace(/[\s,.]/g, ''), 10);
  function readPage() {
    const text = (document.body && document.body.innerText) || '';
    const out = { change: null, mode: null, when: null, rating: null, won: null, rounds: null, myHP: null, oppHP: null };
    const c = text.match(/([+\-−–]?\s?\d{1,3})\s*RATING\b/i);
    if (c) { const n = toInt(c[1]); if (Number.isFinite(n) && n !== 0 && Math.abs(n) <= 100) out.change = n; }
    const h = text.match(/(?:team\s+)?duels\s*[-–—:]\s*([A-Za-z ]{2,20})/i);
    if (h) out.mode = modeFromText(h[1]);
    const d = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*(am|pm)?/i);
    if (d) {
      let hr = +d[4];
      if (d[6]) hr = (hr % 12) + (d[6].toLowerCase() === 'pm' ? 12 : 0);
      out.when = new Date(+d[3], MONTHS[d[1].toLowerCase()], +d[2], hr, +d[5]);
    }
    const you = text.match(/\n\s*You\s*\n\s*(\d{3,4})\s*(?:\n|$)/);
    if (you) out.rating = +you[1];
    const vic = /\bvictory!/i.test(text), def = /\bdefeat!/i.test(text);
    // the header shows the player's own result first; both words appear in the side panel (one per side)
    const first = text.search(/\b(victory|defeat)!/i);
    if (first >= 0) out.won = /^victory/i.test(text.slice(first));
    else if (vic !== def) out.won = vic;
    // rounds and final HP from the side panel: "ROUND n" blocks, each with both sides' HP
    const rounds = [...text.matchAll(/\bROUND\s+(\d{1,2})\b/gi)].map((m) => +m[1]);
    if (rounds.length) {
      out.rounds = Math.max(...rounds);
      const lastIdx = text.search(new RegExp(`\\bROUND\\s+${out.rounds}\\b`, 'i'));
      const hp = [...text.slice(lastIdx).matchAll(/(\d[\d,.]*)\s*HP\b/gi)].map((m) => toInt(m[1]));
      if (hp.length >= 2) { out.myHP = hp[0]; out.oppHP = hp[1]; }
    }
    return out;
  }

  // ---------- handled games ----------
  async function alreadyHandled(id) {
    const { handled = [], loggedIds = [] } = await chrome.storage.local.get(['handled', 'loggedIds']);
    return handled.includes(id) || loggedIds.includes(id);
  }
  async function markHandled(id) {
    const { handled = [] } = await chrome.storage.local.get('handled');
    if (!handled.includes(id)) handled.push(id);
    await chrome.storage.local.set({ handled: handled.slice(-1000) });
  }

  // ---------- main loop ----------
  async function tick() {
    const r = route();
    const on = await refreshSettings();
    if (!r) {
      if (activeGameId) { stopPolling(); activeGameId = null; }
      if (on) diag('GeoGuessr tab connected. Waiting for a ranked game.');
      return;
    }
    if (!on) { diag('Recording is off for both duels and team duels.'); return; }
    if (busy.has(r.id) || (await alreadyHandled(r.id))) return;
    if (r.summary) return checkSummary(r);
    if (r.id !== activeGameId) {
      stopPolling();
      activeGameId = r.id;
      diag(`Watching game ${r.id.slice(0, 8)}…`);
      pollTimer = setInterval(() => checkGame(r), POLL_MS);
      checkGame(r);
    }
  }
  function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }

  async function checkGame(r) {
    if (!alive()) return stopPolling();
    if (busy.has(r.id)) return;
    let game;
    try { game = await getJSON(GAME_SERVER + r.id); }
    catch (e) { watched.add(r.id); diag(`Watching game ${r.id.slice(0, 8)}… (game data unavailable: ${e.message})`); return; }
    if (String(game.status).toLowerCase() !== 'finished') { watched.add(r.id); diag(`Watching game ${r.id.slice(0, 8)}… (in progress)`); return; }
    if (!watched.has(r.id)) return;
    stopPolling();
    // finished while we watched: wait for the summary page so its numbers can cross-check the game data
    setTimeout(() => { if (!route() || route().id !== r.id || !route().summary) finish(r, game, null); }, 6000);
  }

  async function checkSummary(r) {
    const page = readPage();
    if (page.change == null) { diag(`Summary of ${r.id.slice(0, 8)}… open, waiting for the result to show.`); return; }
    const ageMin = page.when ? (Date.now() - page.when.getTime()) / 60000 : null;
    const { retryIds = [] } = await chrome.storage.local.get('retryIds');
    if (retryIds.includes(r.id)) watched.add(r.id);   // "Record now" from the tracker page
    if (!watched.has(r.id) && !(ageMin != null && ageMin <= RECENT_MIN)) {
      diag(`Summary of a game from ${ageMin == null ? 'an unknown time' : Math.round(ageMin) + ' min ago'}: left alone (only games just played are recorded).`);
      return;
    }
    let game = null;
    try { game = await getJSON(GAME_SERVER + r.id); } catch (e) { diag(`Game data unavailable (${e.message}); using the summary page.`); }
    if (game && String(game.status).toLowerCase() !== 'finished') game = null;
    stopPolling();
    await finish(r, game, page);
  }

  // ---------- build, verify, record ----------
  async function finish(r, game, page) {
    if (busy.has(r.id)) return;
    busy.add(r.id);
    try {
      if (await alreadyHandled(r.id)) return;
      const api = {};
      let isTeam = r.team;
      if (game) {
        if ((game.options || {}).isRated === false) { await markHandled(r.id); diag(`Game ${r.id.slice(0, 8)}… is unranked: not recorded.`); return; }
        let me = null; try { me = await getMyId(); } catch (_) { /* checked below */ }
        const teams = game.teams || [];
        const myTeam = teams.find((t) => (t.players || []).some((p) => p.playerId === me));
        const oppTeam = myTeam ? teams.find((t) => t !== myTeam) : null;
        isTeam = r.team || teams.some((t) => (t.players || []).length > 1);
        const meP = myTeam && myTeam.players.find((p) => p.playerId === me);
        const rc = meP ? findRatingChange(meP.progressChange, isTeam) : null;
        if (rc && rc.after !== rc.before) { api.before = Math.round(rc.before); api.after = Math.round(rc.after); api.change = api.after - api.before; }
        api.mode = detectMode(game);
        api.map = findMapName(game);
        const opp = ((oppTeam && oppTeam.players) || []).map((p) => playerRatingBefore(p, isTeam)).filter((v) => v != null);
        if (opp.length) api.oppRating = Math.round(opp.reduce((a, b) => a + b, 0) / opp.length);
        const w = game.result && game.result.winningTeamId;
        if (w && myTeam) api.won = w === myTeam.id;
        if (myTeam && oppTeam) { api.myHP = num(myTeam.health); api.oppHP = num(oppTeam.health); }
        const rr = (myTeam && myTeam.roundResults) || [];
        api.rounds = num(game.currentRoundNumber) || (rr.length || null);
      }
      const format = isTeam ? 'Team Duels' : 'Duels';
      if (!(isTeam ? rec.team : rec.duels)) { await markHandled(r.id); diag(`${format} recording is turned off: game not recorded.`); return; }

      const v = verify(api, page || {}, isTeam);
      const when = (page && page.when) || new Date();
      if (!v.ok) {
        await markHandled(r.id);
        await logSkipped({ gameId: r.id, format, reason: v.reason, at: Date.now(), link: linkFor(isTeam, r.id) });
        diag(`Game ${r.id.slice(0, 8)}… NOT recorded: ${v.reason}`);
        notify(false, format, v.reason);
        return;
      }
      const entry = { gameId: r.id, format, ...v.rec, playedAt: when.toISOString(), link: linkFor(isTeam, r.id) };
      let res;
      try { res = await chrome.runtime.sendMessage({ type: 'log', entry }); } catch (_) { res = { ok: false, error: 'Extension was reloaded. Press F5.' }; }
      if (!res || !res.ok) { notify(false, format, (res && res.error) || 'could not be queued'); return; }
      await markHandled(r.id);
      const sign = (n) => (n > 0 ? '+' + n : String(n));
      diag(`Recorded ${format.toLowerCase()} ${entry.mode} ${sign(entry.change)}` + (v.notes.length ? ` (left out: ${v.notes.join('; ')})` : '') + '.');
      notify(true, format, [entry.mode, sign(entry.change), entry.rating ? '→ ' + entry.rating : '', entry.map || ''].filter(Boolean).join(' · '));
    } finally {
      busy.delete(r.id);
    }
  }
  const linkFor = (team, id) => `https://www.geoguessr.com/${team ? 'team-duels' : 'duels'}/${id}/summary`;

  async function logSkipped(item) {
    const { skippedLog = [] } = await chrome.storage.local.get('skippedLog');
    skippedLog.push(item);
    await chrome.storage.local.set({ skippedLog: skippedLog.slice(-30) });
  }

  // Cross-checks every value it can. Core values must agree or the game is not recorded;
  // an optional value that doesn't check out is left blank (noted), never written wrong.
  function verify(api, page, isTeam) {
    const fail = (reason) => ({ ok: false, reason });
    const notes = [];
    // ELO change: rating after − before from the game data; must match the summary page when both exist
    let change = api.change != null ? api.change : page.change;
    if (change == null) return fail('ELO change not found');
    if (api.change != null && page.change != null && api.change !== page.change) return fail(`ELO change differs (game data ${api.change}, page ${page.change})`);
    if (!Number.isInteger(change) || change === 0 || Math.abs(change) > 100) return fail(`ELO change ${change} looks wrong`);
    // result must agree with the sign of the change
    for (const [src, won] of [['game data', api.won], ['summary page', page.won]]) {
      if (won != null && won !== change > 0) return fail(`${src} says ${won ? 'win' : 'loss'} but ELO change is ${change}`);
    }
    // mode: the page's label ("Duels - Turbo") is what GeoGuessr itself calls the game, so it wins.
    // Turbo is no-move with a faster timer, so the game data's movement settings read as NM for it.
    // A real conflict is only NM vs NMPZ (movement settings disagree with the label).
    const pageTurbo = page.mode === 'Turbo';
    if (api.mode && page.mode && api.mode !== page.mode && !(pageTurbo || api.mode === 'Turbo')) {
      return fail(`mode differs (game data ${api.mode}, page ${page.mode})`);
    }
    if (!page.mode && api.mode === 'NM') return fail('mode not confirmed: game data says NM, which can also be Turbo, and the page label was not read');
    const mode = page.mode || api.mode;
    if (!mode) return fail('mode not found');
    if (!MODES.includes(mode)) return fail(`${mode} games are not tracked`);
    // rating after: game data (checked: after − before = change). The page's "You" rating is a duels rating.
    let rating = api.after != null ? api.after : null;
    if (rating == null && !isTeam && page.rating != null) rating = page.rating;
    if (rating == null) notes.push('rating not found');
    // rounds
    let rounds = api.rounds != null ? api.rounds : page.rounds;
    if (api.rounds != null && page.rounds != null && api.rounds !== page.rounds) { notes.push('rounds differ'); rounds = null; }
    if (rounds != null && !(Number.isInteger(rounds) && rounds >= 1 && rounds <= 50)) { notes.push('rounds out of range'); rounds = null; }
    // final HP: the winner must have more left
    let myHP = api.myHP != null ? api.myHP : page.myHP, oppHP = api.oppHP != null ? api.oppHP : page.oppHP;
    if (api.myHP != null && page.myHP != null && (api.myHP !== page.myHP || api.oppHP !== page.oppHP)) { notes.push('HP differs'); myHP = oppHP = null; }
    if (myHP != null && oppHP != null) {
      const okRange = myHP >= 0 && oppHP >= 0 && myHP <= 20000 && oppHP <= 20000;
      if (!okRange || (change > 0 ? !(myHP > oppHP) : !(myHP < oppHP))) { notes.push('HP not consistent with result'); myHP = oppHP = null; }
    } else { myHP = oppHP = null; }
    const map = api.map || null;
    if (!map) notes.push('map not found');
    return { ok: true, notes, rec: { mode, change, rating, oppRating: api.oppRating ?? null, map, rounds, myHP, oppHP } };
  }

  // ---------- the small note in the corner ----------
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function notify(ok, format, detail) {
    document.querySelectorAll('.ggsl-note').forEach((n) => n.remove());
    const el = document.createElement('div');
    el.className = 'ggsl-note ' + (ok ? 'ok' : 'bad');
    el.innerHTML = `<span class="ggsl-icon">${ok ? '✓' : '!'}</span>
      <span class="ggsl-text"><b>${ok ? 'Match recorded' : 'Match not recorded'}</b>
      <span class="ggsl-sub"><span class="ggsl-chip ${format === 'Duels' ? 'duels' : 'team'}">${format}</span> ${esc(detail || '')}</span></span>`;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add('out'), ok ? 4500 : 9000);
    setTimeout(() => el.remove(), ok ? 5000 : 9500);
  }

  // GeoGuessr is a single-page app: check the page every 1.5 s.
  let ticking = false;
  every(async () => { if (ticking) return; ticking = true; try { await tick(); } catch (e) { diag('Error: ' + (e && e.message || e)); } finally { ticking = false; } }, 1500);
  tick().catch(() => {});
})();
