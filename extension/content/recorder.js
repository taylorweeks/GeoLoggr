// GeoLoggr — runs on geoguessr.com. Notices finished ranked games and hands them to the background worker, which
// checks and stores them. It never reads anything during a game except whether the game has ended.
(() => {
  const API = 'https://game-server.geoguessr.com/api/duels/';
  const CHECK_END_MS = 15000;          // while a game is open: has it ended?
  const SETTLE_MS = 4000;              // the result is showing, but something else on the page keeps changing
  const GIVE_UP_MS = 12000;            // the result never showed: go by the game data
  const done = new Set();              // games dealt with in this tab
  const seenLive = new Set();          // games this tab saw in progress
  let path = null, here = null, me = null, busy = false, lastEndCheck = 0;
  let page = {};                       // the summary page that is open: { openedAt, resultAt, text, tried, asked }

  const alive = () => { try { return !!chrome.runtime.id; } catch (_) { return false; } };
  const send = (msg) => chrome.runtime.sendMessage(msg), wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const load = (url) => fetch(url, { credentials: 'include', signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const route = () => {
    const m = /^\/(?:[a-z]{2}\/)?(team-duels|duels)\/([A-Za-z0-9-]{6,64})(\/summary)?/.exec(location.pathname);
    return m ? { team: m[1] === 'team-duels', id: m[2], summary: !!m[3] } : null;
  };

  async function getJSON(url) {
    const data = await load(url);
    return data || (await send({ type: 'fetchJSON', url }).catch(() => null))?.data || null;   // or else the background tries
  }
  const getGame = (id) => getJSON(API + id);
  const myId = async () => (me ||= (await getJSON('https://www.geoguessr.com/api/v3/profiles'))?.user?.id || null);
  const ended = (g) => String(g?.status).toLowerCase() === 'finished';

  // This runs every second, so on any page that isn't a game it does nothing but compare the address.
  async function tick() {
    if (location.pathname !== path) {
      const left = here;
      path = location.pathname; here = route(); lastEndCheck = 0; page = { openedAt: Date.now() };
      if (here?.summary) {
        page.asked = !!(await send({ type: 'asked', id: here.id }))?.asked;
        if (page.asked && !done.has(here.id)) note('wait', label(here), 'This takes up to 20 seconds.');
      }
      if (left && !left.summary && seenLive.has(left.id) && !done.has(left.id) && here?.id !== left.id) lateCheck(left, Date.now(), 0);
    }
    if (!here || done.has(here.id)) return;
    if (here.summary) await onSummary(here);
    else if (Date.now() - lastEndCheck >= CHECK_END_MS) { lastEndCheck = Date.now(); await onGame(here); }
  }

  async function onGame(r) {
    const game = await getGame(r.id);
    if (!ended(game)) {
      if (!seenLive.has(r.id)) { seenLive.add(r.id); await send({ type: 'watch', id: r.id, team: r.team }); }
      return;
    }
    if (!seenLive.has(r.id)) { done.add(r.id); return; }           // an old game's page
    // it just ended: give the summary page a moment to open, since its label settles NM vs Turbo
    await wait(8000);
    const now = route();
    if (now?.id === r.id && now.summary) return;
    await finish(r, null, game);
  }

  async function onSummary(r) {
    const own = document.querySelector('.ggsl-note');              // GeoLoggr's note is on the page, but isn't GeoGuessr's
    const text = own ? document.body.innerText.replace(own.innerText, '') : document.body.innerText;
    const now = Date.now(), showing = /\d\s*RATING\b/i.test(text);
    if (showing) page.resultAt ||= now;
    const settled = showing && (text === page.text || now - page.resultAt >= SETTLE_MS);
    page.text = text;
    if (!settled && (page.tried || now - page.openedAt < GIVE_UP_MS)) return;
    page.tried = true;
    const ask = await send({ type: 'summary', id: r.id, team: r.team, text });
    if (ask?.status === 'fetch') await finish(r, text, await getGame(r.id));
    else if (settled || ask?.status !== 'old') { done.add(r.id); if (page.asked) answer(r, ask); }
  }

  async function finish(r, text, data, at = Date.now()) {
    if (done.has(r.id)) return;
    done.add(r.id);
    let res;
    try { res = await send({ type: 'finish', id: r.id, team: r.team, text, data, me: await myId(), at }); }
    catch (_) { res = { status: 'error', reason: 'GeoLoggr didn’t answer. Refresh this page to try again.' }; }
    answer(r, res);
  }
  const label = (r) => ({ label: r.team ? 'Team Duels' : 'Duels', format: r.team ? 'team' : 'duels' });
  // Ordinary games stay quiet when there is nothing to say; "Record now" always gets an answer.
  function answer(r, res) {
    const s = res?.status, { asked } = page;
    if (s === 'recorded') { if (asked || !res.quiet) note(true, res, res.detail); }
    else if (s === 'failed') note(false, res, res.reason);
    else if (s === 'have') { if (asked) note(true, label(r), 'This game was already saved.'); }
    else if (s === 'error' || asked) note(false, label(r), res?.reason || 'GeoLoggr didn’t answer. Refresh this page to try again.');
  }

  // Left the game before its summary showed (or closed the tab): look again shortly, up to three times.
  async function lateCheck(r, at, tries) {
    await wait(tries ? 60000 : 5000);
    if (!alive() || done.has(r.id) || here?.id === r.id) return;
    const game = await getGame(r.id);
    if (ended(game)) await finish(r, null, game, at);
    else if (tries < 2) await lateCheck(r, at, tries + 1);
  }
  async function unfinishedBusiness() {
    for (const [id, v] of Object.entries((await send({ type: 'watching' })) || {})) {
      if (!v?.at || route()?.id === id || done.has(id)) continue;
      const g = await getGame(id);
      if (ended(g)) await finish({ id, team: !!v.team }, null, g, v.at);
    }
  }

  // ---------- the small note in the corner ----------
  function note(ok, { label, format }, detail) {
    document.querySelectorAll('.ggsl-note').forEach((n) => n.remove());
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    const [kind, title, icon] = ok === 'wait' ? ['wait', 'Reading this game…', '…'] : ok ? ['ok', 'Match recorded', '✓'] : ['bad', 'Match not recorded', '!'];
    const box = el('div', 'ggsl-note ' + kind), text = el('span', 'ggsl-text'), sub = el('span', 'ggsl-sub');
    box.setAttribute('role', 'status');
    sub.append(el('span', 'ggsl-chip ' + (format === 'team' ? 'team' : 'duels'), label), ' ' + (detail || ''));
    text.append(el('b', '', title), sub);
    box.append(el('span', 'ggsl-icon', icon), text);
    document.body.append(box);
    if (kind === 'wait') return;                                              // replaced by the answer
    setTimeout(() => box.classList.add('out'), ok ? 4500 : 9000);
    setTimeout(() => box.remove(), ok ? 5000 : 9500);
  }

  // The background worker asks for a finished game this way when it can't read GeoGuessr by itself.
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type !== 'read' || !/^https:\/\/(www|game-server)\.geoguessr\.com\/api\//.test(msg.url)) return false;
    load(msg.url).then((data) => reply({ data }));
    return true;
  });

  const timer = setInterval(async () => {
    if (!alive()) return clearInterval(timer);                     // the extension was updated: its new copy takes over
    if (busy) return;
    busy = true;
    try { await tick(); } catch (e) { console.debug('GeoLoggr: trying again in a second.', e); } finally { busy = false; }
  }, 1000);
  setTimeout(() => { if (alive()) unfinishedBusiness().catch(() => {}); }, 4000);
})();
