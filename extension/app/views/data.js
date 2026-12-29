// Import, export and backups.
import * as db from '../../core/db.js';
import { FORMATS, byTime, cleanGame, planImport, linkFor, localDate } from '../../core/games.js';
import { openXlsx, parseDelimited, toCsv, makeBackup, readBackup } from '../../core/files.js';
import { FIELDS, detect, usable, dateOrder, readRows } from '../../core/importer.js';
import { h, int, signed, many, delta, modeTag, day, when, table, row, left, text, played, segments, card, live, toast, download, confirmBox } from '../ui.js';

// what: 'all', 'duels' or 'team'
const pick = (app, what) => app.games.filter((g) => what === 'all' || g.format === what).sort(byTime);
const NAMES = { all: 'games', duels: 'duels', team: 'team-duels' };
export async function backup(app, what = 'all') {
  const games = pick(app, what);
  download(`geologgr-backup-${what === 'all' ? '' : NAMES[what] + '-'}${localDate(new Date())}.json`, makeBackup(games, app.settings), 'application/json');
  if (what === 'all') await chrome.storage.local.set({ lastBackup: { at: Date.now(), games: games.length } });
  toast(`Backup saved to your downloads: ${many(games.length, 'game')}`);
}
function exportCsv(app, what) {
  const games = pick(app, what).filter((g) => !app.hidden.has(g.mode));
  download(`geologgr-${NAMES[what]}-${localDate(new Date())}.csv`, toCsv(games.map((g) => ({ ...g, link: linkFor(g) }))), 'text/csv');
  toast(`Spreadsheet saved to your downloads: ${many(games.length, 'game')}`);
}

// ---------------------------------------------------------------- the page
export function data(app) {
  const work = h('div');                                    // where the import steps appear
  const start = () => { app.ui.importing = false; work.replaceChildren(chooser((source) => step(app, work, source, start))); };
  start();
  const n = app.games.length, last = app.lastBackup;
  return h('div.grid', null,
    card('.c7.fill', 'Import', 'From a spreadsheet, or a GeoLoggr backup', work),
    h('div.c5.grid', { style: { 'grid-template-columns': '1fr' } },
      card('', 'Export', null, h('p', null, n ? `${many(n, 'game')} stored in this browser. Removing the extension deletes them, so keep a backup.` : 'Nothing to export yet.'),
        live((again) => {
          const count = (w) => pick(app, w).length, what = app.ui.what || 'all';
          return [segments('What to export', [['all', 'Everything'], ...Object.entries(FORMATS)], what, (id) => { app.ui.what = id; again(); }),
            h('div.row', { style: { margin: '12px 0' } }, h('button.btn.main', { disabled: !count(what), onclick: () => backup(app, what) }, 'Save a backup'), h('button.btn', { disabled: !count(what), onclick: () => exportCsv(app, what) }, 'Save a spreadsheet')),
            h('p.foot', null, 'A backup can be imported on any computer. A spreadsheet (.csv) opens in Excel or Google Sheets, and can be imported too.', what === 'all' ? '' : ` Only ${FORMATS[what]} will be included.`)];
        }).el,
        h('p.foot', null, last ? `Last full backup: ${when(last.at)}, ${many(last.games, 'game')}.` : 'No full backup yet.')),
      card('', 'Using two computers', null, h('p', null, 'Save a backup on one and import it on the other, in both directions. Games are combined: nothing is overwritten, and a game that’s already there isn’t added twice.'))),
    app.batches.length ? card('', 'Past imports', null, table([left('When'), left('File'), 'Added', 'Filled in', ''], app.batches.slice().sort((a, b) => b.at - a.at).map((b) => row(when(b.at), text(b.name), int(b.added), int(b.updated), h('button.btn.small.danger', { onclick: () => undo(app, b) }, 'Undo'))))) : null);
}

async function undo(app, b) {
  if (!(await confirmBox(`Undo the import of ${b.name}?`, `This deletes the games it added. Details it filled in on games you already had stay.`, 'Undo import'))) return;
  const n = await db.undoImport(b.id), last = app.lastBackup;
  await app.refresh();
  if (last && last.games > app.games.length) await chrome.storage.local.set({ lastBackup: { ...last, games: app.games.length } });   // so the reminder counts from here
  toast(`${many(n, 'game')} removed`);
}
// ---------------------------------------------------------------- step 1: choose
function chooser(next) {
  const error = h('div.note.bad', { hidden: true, role: 'alert' });
  const take = async (name, read) => { error.hidden = true; try { await next({ name, ...(await read()) }); } catch (e) { error.textContent = e.message || String(e); error.hidden = false; } };
  const file = (f) => f && take(f.name, () => readFile(f));
  const input = h('input', { type: 'file', id: 'file', hidden: true, accept: '.json,.xlsx,.xlsm,.csv,.tsv,.txt', onchange: (e) => { file(e.target.files[0]); e.target.value = ''; } });
  const area = h('textarea', { id: 'paste', 'aria-label': 'Pasted cells', placeholder: 'Date\tMode\tELO change\tRating' });
  return h('div', null,
    h('div.drop', { ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); }, ondragleave: (e) => e.currentTarget.classList.remove('over'), ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); file(e.dataTransfer.files[0]); } },
      input, h('button.btn.main', { onclick: () => input.click() }, 'Choose a file'), h('p.soft', { style: { margin: '10px auto 0' } }, 'or drop it here: Excel (.xlsx), .csv, or a GeoLoggr backup (.json)')), error,
    h('details', null, h('summary', null, 'Paste cells instead'), h('p.soft', null, 'Copy the rows from Excel or Google Sheets, including the headings, and paste them here.'), area,
      h('button.btn', { style: { 'margin-top': '8px' }, onclick: () => take('Pasted cells', async () => { const rows = parseDelimited(area.value); if (!rows.some((r) => r.some(Boolean))) throw new Error('Paste some rows first.'); return { sheets: [{ name: '', rows }] }; }) }, 'Read these rows')),
    h('details', null, h('summary', null, 'What should my spreadsheet look like?'), h('p.soft', null, 'One row per game, with a date, a mode and the ELO change. Rating after the game helps a lot. Time, map, opponent rating, rounds and HP are optional. Your own headings are fine: you can match them up in the next step, and nothing is saved until you confirm.'),
      h('button.btn.small', { onclick: () => download('geologgr-template.csv', toCsv([]), 'text/csv') }, 'Download an empty template')));
}

async function readFile(f) {
  if (f.size > 100 * 1024 * 1024) throw new Error('This file is over 100 MB, which is too large to be a list of games.');
  const buffer = await f.arrayBuffer(), b = new Uint8Array(buffer);
  if (b[0] === 0x50 && b[1] === 0x4b) {
    if (/\.(numbers|ods)$/i.test(f.name)) throw new Error('Export this from your spreadsheet program as .xlsx or .csv first, then choose that file.');
    const book = await openXlsx(buffer), sheets = [];
    for (const s of book.sheets) { const rows = await s.rows(); if (rows.length) sheets.push({ name: s.name, rows }); }
    if (!sheets.length) throw new Error('There’s nothing in this workbook.');
    return { sheets, date1904: book.date1904 };
  }
  if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error('This is an old .xls file, or one with a password. Open it in Excel and save it as .xlsx or .csv, then choose that file.');
  const text = new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(buffer);
  if (/^\s*[{[]/.test(text)) return { backup: readBackup(text) };
  if (text.includes('\u0000')) throw new Error('This isn’t a spreadsheet or a GeoLoggr backup.');
  return { sheets: [{ name: '', rows: parseDelimited(text) }] };
}

// ---------------------------------------------------------------- steps 2 and 3: match columns, check, confirm
async function step(app, work, source, restart) {
  app.ui.importing = true;
  if (source.backup) {
    const games = [], problems = [];
    source.backup.games.forEach((raw, k) => { const r = cleanGame({ ...raw, batch: null }); if (r.ok) games.push(r.game); else problems.push({ row: k + 1, reason: r.error }); });
    const settings = h('input', { type: 'checkbox', checked: !app.games.length });
    work.replaceChildren(preview(app, source.name, games, problems, 'Game', restart, async () => {
      if (!settings.checked) return;
      const s = db.cleanSettings(source.backup.settings);
      // Chrome's permission to save files doesn't come along with the backup
      await db.saveSettings({ ...s, autoBackup: s.autoBackup && await chrome.permissions.contains({ permissions: ['downloads'] }) });
    },
      h('label.switch', { style: { margin: '12px 0' } }, settings, 'Also use the settings from this backup')));
    return;
  }
  const parts = source.sheets.map((s) => { const det = detect(s.rows, s.name); return { ...s, det, on: false, format: det.format, mode: null, dayFirst: null }; });
  const good = parts.filter((p) => usable(p.det));
  // a GeoLoggr workbook has two logs; its analysis tabs aren't lists of games
  const best = Math.max(0, ...good.map((p) => p.det.score));
  for (const p of good) p.on = p.det.score >= Math.max(3, best - 1) || good.length === 1;
  if (!good.some((p) => p.on)) (good[0] || parts[0]).on = true;
  const draw = () => work.replaceChildren(mapper(app, source, parts, draw, restart));
  draw();
}

function mapper(app, source, parts, redraw, restart) {
  const out = h('div', null, h('div.row.between', null, h('strong', null, source.name), h('button.btn.small', { onclick: restart }, 'Start again')));
  if (parts.length > 1) out.append(h('div.row', { style: { margin: '12px 0' } }, h('span.soft', null, 'Sheets to import:'), parts.map((p) => h('label.row', { style: { gap: '6px' } }, h('input', { type: 'checkbox', checked: p.on, onchange: (e) => { p.on = e.target.checked; redraw(); } }), p.name))));
  const games = [], problems = [], asks = [];
  for (const p of parts.filter((x) => x.on)) {
    const { det } = p, ask = [];
    const width = Math.min(60, Math.max(0, ...p.rows.slice(0, 200).map((r) => r.length)));
    const example = (c) => { const v = p.rows.slice(det.header + 1).find((r) => r[c] !== null && r[c] !== undefined); return v ? String(v[c]).slice(0, 14) : 'empty'; };
    const letter = (c) => (c >= 26 ? String.fromCharCode(64 + Math.floor(c / 26)) : '') + String.fromCharCode(65 + c % 26);
    const heading = (c) => (det.header >= 0 && p.rows[det.header][c]) || `Column ${letter(c)}`;
    const columns = Array.from({ length: width }, (_, c) => [c, `${heading(c)} (${example(c)})`]);
    const picker = (label, value, set, options, blank) => h('label', null, label, h('select', { onchange: (e) => { set(e.target.value === '' ? null : e.target.value); redraw(); } }, h('option', { value: '', selected: value === null || value === undefined }, blank), options.map(([v, t]) => h('option', { value: v, selected: v === value }, t))));
    const column = (f) => picker(f.label, det.columns[f.id], (v) => { if (v === null) delete det.columns[f.id]; else det.columns[f.id] = +v; }, columns, 'Not in this sheet');
    const perMode = Object.keys(det.modeColumns);

    if (det.columns.date === undefined) ask.push('Choose the column with the date.');
    if (!perMode.length && det.columns.change === undefined && det.columns.rating === undefined) ask.push('Choose the column with the ELO change, or the rating after each game.');
    const order = dateOrder(p.rows, det);
    const dayFirst = order === 'day' || (order === 'ask' && p.dayFirst === true);
    const read = () => readRows(p.rows, det, { format: p.format, mode: p.mode, dayFirst, date1904: source.date1904 });
    let res = ask.length ? { games: [], problems: [] } : read();
    const lacks = (word) => res.problems.some((x) => x.reason.startsWith(word));
    const needFormat = !p.format && lacks('type'), needMode = !p.mode && (lacks('mode') || (res.games.length === 0 && det.columns.mode === undefined && !perMode.length));
    if (needFormat) ask.push('Say whether these are duels or team duels.');
    if (needMode && !needFormat && det.columns.mode === undefined && !perMode.length) ask.push('Choose the mode column, or one mode for every game.');
    if (order === 'ask' && p.dayFirst === null) ask.push('Say which way round the dates are.');

    out.append(h('section', { style: { 'margin-top': '14px' } }, parts.length > 1 ? h('h2', null, p.name) : null,
      ask.length ? h('div.note.ask', null, ask.join(' ')) : null,
      h('div.fields', null,
        det.columns.format === undefined || lacks('type') || p.format ? picker('These games are', p.format, (v) => { p.format = v; }, Object.entries(FORMATS), 'Choose…') : null,
        order === 'ask' ? picker('Dates like 3/4 mean', p.dayFirst === null ? null : p.dayFirst ? 'day' : 'month', (v) => { p.dayFirst = v === null ? null : v === 'day'; }, [['month', 'March 4 (month first)'], ['day', '3 April (day first)']], 'Choose…') : null,
        !perMode.length && (det.columns.mode === undefined || lacks('mode') || p.mode) ? picker('Mode, where a row doesn’t say', p.mode, (v) => { p.mode = v; }, app.modes.map((m) => [m, m]), 'Choose…') : null),
      h('details', { open: det.columns.date === undefined || (!perMode.length && det.columns.change === undefined && det.columns.rating === undefined) || p.open, ontoggle: (e) => { p.open = e.target.open; } }, h('summary', null, 'Check which column is which'),
        perMode.length ? h('p.soft', null, `ELO changes are read from the ${perMode.join(', ')} columns.`) : null,
        h('div.fields', null, FIELDS.filter((f) => !(perMode.length && (f.id === 'mode' || f.id === 'change' || f.id === 'result'))).map(column)))));
    if (ask.length) { asks.push(...ask); continue; }
    games.push(...res.games);
    problems.push(...res.problems.map((x) => ({ ...x, sheet: parts.length > 1 ? p.name : null })));
    if (res.newestFirst) out.append(h('p.foot', null, 'This sheet lists the newest games first, so it’s being read from the bottom up.'));
  }
  if (!asks.length && parts.some((p) => p.on)) out.append(preview(app, source.name, games, problems, 'Row', null, null));
  else if (!asks.length) out.append(h('p.soft', null, 'Tick at least one sheet.'));
  return out;
}

function preview(app, name, games, problems, unit, restart, extra, option) {
  const plan = planImport(app.games, games);
  const sorted = games.slice().sort(byTime);
  const changes = plan.add.length + plan.update.length;
  const button = h('button.btn.main', { disabled: !changes, onclick: go }, plan.add.length ? `Import ${many(plan.add.length, 'game')}` : plan.update.length ? `Fill in ${many(plan.update.length, 'game')}` : 'Nothing new to import');
  const counts = [plan.add.length ? `${many(plan.add.length, 'new game')}` : null, plan.same ? `${int(plan.same)} already here` : null, plan.update.length ? `${int(plan.update.length)} already here, with missing details to fill in` : null, problems.length ? `${int(problems.length)} can’t be read` : null].filter(Boolean);
  const net = { duels: 0, team: 0 }, count = { duels: 0, team: 0 };
  for (const g of games) { net[g.format] += g.change; count[g.format]++; }
  async function go() {
    button.disabled = true;
    try {
      const batch = { id: crypto.randomUUID(), at: Date.now(), name, added: plan.add.length, updated: plan.update.length };
      await db.applyImport(plan, batch);
      if (extra) await extra();
      app.ui.importing = false;
      const biggest = count.team > count.duels ? 'team' : 'duels';
      if (!app.games.length) app.filter.format = biggest;
      await app.refresh();
      toast(plan.add.length ? `${many(plan.add.length, 'game')} imported` : 'Details filled in', 'See them', () => { location.hash = '#overview'; });
    } catch (e) { button.disabled = false; out.append(h('div.note.bad', { role: 'alert' }, `Nothing was imported: ${e.message}`)); }
  }
  const ends = sorted.length > 7 ? [...sorted.slice(0, 3), null, ...sorted.slice(-3)] : sorted;
  const out = h('div', null, h('div.note', null, h('strong', null, counts.join(' · ') || 'No games found'),
    sorted.length ? h('div.soft', null, `${day(sorted[0].date)} to ${day(sorted[sorted.length - 1].date)}. `, ['duels', 'team'].filter((f) => count[f]).map((f) => `${FORMATS[f]}: ${int(count[f])}, net ${signed(net[f])} ELO`).join('. ') + '.') : null),
    sorted.length ? table([left('Date'), left('Type'), left('Mode'), 'ELO', 'Rating', left('Map')], ends.map((g) => (g ? row(played(g), text(FORMATS[g.format]), text(modeTag(g.mode)), delta(g.change), int(g.rating), text(g.map || '–')) : row(h('td.soft', { colspan: 6 }, `… ${int(sorted.length - 6)} more …`))))) : null,
    problems.length ? h('details', null, h('summary', null, `${many(problems.length, unit.toLowerCase())} that can’t be read, and why`), table([left(unit), left('Why')], problems.slice(0, 200).map((p) => row([p.sheet, p.row].filter(Boolean).join(', '), h('td.l.wrap', null, p.reason))))) : null,
    option, h('div.row', { style: { 'margin-top': '14px' } }, button, restart ? h('button.btn', { onclick: restart }, 'Cancel') : null));
  return out;
}
