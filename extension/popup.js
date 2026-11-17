const $ = (id) => document.getElementById(id);

async function render() {
  const st = await chrome.storage.local.get(['pending', 'fileName', 'recordDuels', 'recordTeam', 'saveState']);
  $('recDuels').checked = st.recordDuels !== false;
  $('recTeam').checked = st.recordTeam !== false;
  const p = (st.pending || []).length;
  const s = (st.saveState || {}).state;
  let detail;
  if (!st.fileName) detail = 'Choose your tracker file on the tracker page.';
  else if (p && s === 'needsPermission') detail = `${p} game${p > 1 ? 's' : ''} waiting. Open the tracker page and click Allow saving.`;
  else if (p && s === 'locked') detail = `${p} waiting: close the tracker in Excel and they're saved.`;
  else if (p) detail = `${p} game${p > 1 ? 's' : ''} waiting to be saved.`;
  else if (st.recordDuels === false && st.recordTeam === false) detail = 'Nothing is being recorded.';
  else detail = `Recording automatically · ${st.fileName}`;
  $('detail').textContent = detail;
  $('open').textContent = p && s === 'needsPermission' ? 'Open tracker page to allow saving' : 'Open tracker page';
}

$('recDuels').onchange = (e) => chrome.storage.local.set({ recordDuels: e.target.checked });
$('recTeam').onchange = (e) => chrome.storage.local.set({ recordTeam: e.target.checked });
$('open').onclick = async () => { await chrome.runtime.sendMessage({ type: 'openTracker' }); window.close(); };
render();
