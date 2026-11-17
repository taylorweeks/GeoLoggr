// Tracker page: choose the tracker file, pause or resume recording, give Chrome permission to save,
// and see recent games. Saving itself happens in the background, so this tab can be closed.
/* global TrackerIO, readTrackerSummary, JSZip */
const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;
let handle = null;
let pickError = null;

const pad = (n) => String(n).padStart(2, '0');
const sign = (n) => (n > 0 ? '+' + n : String(n));
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const hhmm = (t) => { const x = new Date(t); return `${pad(x.getHours())}:${pad(x.getMinutes())}`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const save = () => chrome.runtime.sendMessage({ type: 'save' }).catch(() => {});

async function render() {
  const st = await store.get(['pending', 'recentLog', 'trackerGames', 'trackerDuels', 'fileName', 'recordDuels', 'recordTeam', 'saveState', 'ggDiag', 'skippedLog']);
  const on = st.recordDuels !== false || st.recordTeam !== false;
  $('fileName').textContent = handle ? (handle.name || st.fileName || 'Tracker') : 'No file chosen';
  $('fileInfo').textContent = pickError || (handle
    ? (st.trackerGames != null ? `${plural(st.trackerDuels || 0, 'duel')} and ${plural(st.trackerGames, 'team duel')} in the tracker.` : 'Remembered.')
    : "Pick your GeoLoggr.xlsx once; it's remembered.");
  $('fileInfo').className = pickError ? 'err' : 'muted';

  $('recDuels').checked = st.recordDuels !== false;
  $('recTeam').checked = st.recordTeam !== false;

  const np = (st.pending || []).length;
  const s = st.saveState || {};
  const box = $('saveBox'), txt = $('saveText');
  let cls = 'muted', msg;
  if (!handle) { msg = 'Choose your tracker file to start saving games.'; cls = 'warnline'; }
  else if (np && s.state === 'needsPermission') { msg = `${np} game${np > 1 ? 's' : ''} waiting. Chrome needs your OK to edit the tracker again.`; cls = 'warnline'; }
  else if (np && s.state === 'locked') { msg = `${np} game${np > 1 ? 's' : ''} waiting: the tracker is open in Excel. They're saved as soon as you close it.`; cls = 'warnline'; }
  else if (np && s.state === 'error') { msg = s.message; cls = 'err'; }
  else if (np) { msg = `Saving ${np} game${np > 1 ? 's' : ''}…`; }
  else if (s.state === 'ok' && s.at) { msg = `All games saved. Last: ${s.label} at ${hhmm(s.at)}.`; cls = 'ok'; }
  else msg = on ? 'All set. Games are saved automatically after each ranked game.' : 'Both boxes are unticked: nothing is being recorded.';
  txt.textContent = msg; txt.className = cls;
  box.classList.toggle('alert', cls === 'warnline' || cls === 'err');
  $('allow').hidden = !(handle && np && s.state === 'needsPermission');
  $('retry').hidden = !(handle && np && (s.state === 'locked' || s.state === 'error'));

  const d = st.ggDiag;
  $('tabStatus').textContent = d ? `GeoGuessr tab, ${hhmm(d.at)}: ${d.text}` : '';

  const rows = [...(st.recentLog || []).map((g) => ({ ...g, ok: true })), ...(st.pending || []).map((g) => ({ ...g, ok: false }))];
  const tb = $('log');
  tb.innerHTML = '';
  if (!rows.length) tb.innerHTML = '<tr><td colspan="10" class="muted">No games yet.</td></tr>';
  rows.slice().reverse().slice(0, 30).forEach((g) => {
    const tr = document.createElement('tr');
    const isDuel = g.format === 'Duels' || g.format === 'Solo';
    const when = (g.date === todayISO() ? '' : g.date.slice(5).replace('-', '/') + ' ') + (g.time || '');
    tr.innerHTML = `<td>${g.ok ? '#' + g.number : '–'}</td><td>${esc(when)}</td>` +
      `<td><span class="chip ${isDuel ? 'duels' : 'team'}">${isDuel ? 'Duels' : 'Team Duels'}</span></td><td><span class="tag ${esc(g.mode)}">${esc(g.mode)}</span></td><td class="map">${esc(g.map || '')}</td>` +
      `<td class="r ${g.change > 0 ? 'pos' : 'neg'}">${sign(g.change)}</td><td class="r">${esc(g.rating || '')}</td><td class="r">${esc(g.rounds || '')}</td>` +
      `<td class="r">${g.myHP !== '' && g.myHP != null ? esc(fmtHP(g.myHP) + ' – ' + fmtHP(g.oppHP)) : ''}</td>` +
      `<td>${g.ok ? '<span class="ok">In tracker</span>' : '<span class="muted">Waiting</span>'}</td>`;
    tb.appendChild(tr);
  });
  const sk = (st.skippedLog || []).slice().reverse().slice(0, 10);
  $('skippedCard').hidden = !sk.length;
  $('skipped').innerHTML = sk.map((x) => `<tr><td>${esc(new Date(x.at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</td>` +
    `<td><span class="chip ${x.format === 'Duels' ? 'duels' : 'team'}">${esc(x.format)}</span></td><td>${esc(x.reason)}</td>` +
    `<td><button class="btn small" data-retry="${esc(x.gameId)}" data-link="${esc(x.link)}">Record now</button></td></tr>`).join('');
  $('skipped').querySelectorAll('[data-retry]').forEach((b) => {
    b.onclick = () => chrome.runtime.sendMessage({ type: 'retry', gameId: b.dataset.retry, link: b.dataset.link });
  });
  $('pendingInfo').textContent = np ? `${np} game${np > 1 ? 's' : ''} waiting to be saved.` : '';
  $('copy').hidden = !np;
}
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

$('pick').onclick = async () => {
  try {
    const [h] = await window.showOpenFilePicker({
      types: [{ description: 'Excel workbook', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }],
      excludeAcceptAllOption: true, multiple: false,
    });
    if ((await h.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Permission to edit the file was not given.');
    const sum = await readTrackerSummary(await (await h.getFile()).arrayBuffer(), JSZip);
    handle = h;
    await TrackerIO.set('handle', h);
    await store.set({ fileName: h.name, trackerGames: sum.games, trackerDuels: sum.duels, trackerLastDate: sum.lastDate, saveState: null });
    pickError = null;
    save();
  } catch (e) {
    if (e.name !== 'AbortError') pickError = e.message || String(e);
  }
  render();
};

$('recDuels').onchange = (e) => store.set({ recordDuels: e.target.checked });
$('recTeam').onchange = (e) => store.set({ recordTeam: e.target.checked });
const fmtHP = (n) => Number(n).toLocaleString('en-US');

$('allow').onclick = async () => {
  try {
    if ((await handle.requestPermission({ mode: 'readwrite' })) === 'granted') { await store.set({ saveState: null }); save(); }
  } catch (_) { /* shown via saveState */ }
  render();
};
$('retry').onclick = () => { save(); };

// Both logs have the same columns. Duels are copied first, then team duels on the next click.
const isDuel = (g) => g.format === 'Solo' || g.format === 'Duels';
async function copyGroup(duels) {
  const { pending = [] } = await store.get('pending');
  const modes = ['NM', 'NMPZ', 'Turbo'];
  const games = pending.filter((g) => isDuel(g) === duels);
  const tsv = games.map((g) => [g.date, ...modes.map((m) => (m === g.mode ? g.change : '')), g.map || '', g.rounds ?? '', g.myHP ?? '', g.oppHP ?? '', g.time, g.link || '', g.oppRating ?? '', g.rating ?? ''].join('\t')).join('\r\n');
  await navigator.clipboard.writeText(tsv);
  const tab = duels ? 'Duels Log' : 'Team Duels Log';
  return `Copied ${games.length} ${duels ? 'duel' : 'team duel'}${games.length === 1 ? '' : 's'}. Paste into the Date cell of the first empty row under the ${tab} table.`;
}
$('copy').onclick = async () => {
  const { pending = [] } = await store.get('pending');
  const hasDuels = pending.some(isDuel), hasTeam = pending.some((g) => !isDuel(g));
  if (hasDuels) {
    $('pendingInfo').textContent = (await copyGroup(true)) + (hasTeam ? ' Click again after pasting to copy the team duels.' : '');
    if (hasTeam) $('copy').onclick = async () => { $('pendingInfo').textContent = await copyGroup(false); };
  } else if (hasTeam) {
    $('pendingInfo').textContent = await copyGroup(false);
  }
};

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.pending || changes.recentLog || changes.saveState || changes.recordDuels || changes.recordTeam || changes.ggDiag || changes.trackerGames || changes.skippedLog)) render();
});

(async () => {
  try { handle = (await TrackerIO.get('handle')) || null; } catch (_) { handle = null; }
  render();
  save();
})();
