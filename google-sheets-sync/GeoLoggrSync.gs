/**
 * GeoLoggr → Google Sheets (values only)
 *
 * Copies your GeoLoggr workbook from a OneDrive share link into this Google Sheet: every visible tab,
 * as plain values (the numbers exactly as Excel last calculated them), with the workbook's colours,
 * bold text, number formats and column widths. Runs every 30 minutes once set up.
 *
 * Setup: see the instructions that came with this file. In short:
 *   1. Paste your OneDrive "Anyone with the link can view" link into ONEDRIVE_LINK below.
 *   2. Run  syncNow  once (allow access when Google asks).
 *   3. Run  startAutoSync  once.
 */

const ONEDRIVE_LINK = 'PASTE-YOUR-ONEDRIVE-LINK-HERE';
const SYNC_EVERY_MINUTES = 30;   // 5, 10, 15 or 30

// ------------------------------------------------------------------ entry points

function syncNow() {
  const blob = downloadWorkbook_(ONEDRIVE_LINK);
  const files = {};
  Utilities.unzip(blob.setContentType('application/zip')).forEach((b) => { files[b.getName()] = b; });
  const text = (name) => (files[name] ? files[name].getDataAsString('UTF-8') : null);
  const book = GeoLoggrXlsx.readWorkbook(text);
  writeToSpreadsheet_(SpreadsheetApp.getActive(), book);
  Logger.log('Synced ' + book.sheets.length + ' tabs: ' + book.sheets.map((s) => s.name).join(', '));
}

function startAutoSync() {
  stopAutoSync();
  ScriptApp.newTrigger('syncNow').timeBased().everyMinutes(SYNC_EVERY_MINUTES).create();
  Logger.log('Auto-sync on: every ' + SYNC_EVERY_MINUTES + ' minutes.');
}

function stopAutoSync() {
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === 'syncNow').forEach((t) => ScriptApp.deleteTrigger(t));
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('GeoLoggr').addItem('Sync now', 'syncNow').addToUi();
}

// ------------------------------------------------------------------ OneDrive download

function downloadWorkbook_(link) {
  if (!link || link.indexOf('http') !== 0) throw new Error('Paste your OneDrive share link into ONEDRIVE_LINK at the top of the script.');
  const tries = [];
  const isZip = (r) => r.getResponseCode() === 200 && r.getContent().length > 4 && r.getContent()[0] === 0x50 && r.getContent()[1] === 0x4b;  // "PK"
  const attempt = (url) => {
    try {
      const r = UrlFetchApp.fetch(url, { followRedirects: true, muteHttpExceptions: true });
      tries.push(url.slice(0, 60) + '… → ' + r.getResponseCode());
      return isZip(r) ? r.getBlob() : null;
    } catch (e) { tries.push(url.slice(0, 60) + '… → ' + e.message); return null; }
  };
  const encoded = 'u!' + Utilities.base64EncodeWebSafe(link).replace(/=+$/, '');
  const candidates = [
    link.indexOf('sharepoint.com') > -1 ? link + (link.indexOf('?') > -1 ? '&' : '?') + 'download=1' : null,   // work/school OneDrive
    'https://api.onedrive.com/v1.0/shares/' + encoded + '/root/content',                                        // personal OneDrive
    link.indexOf('embed') > -1 ? link.replace('embed', 'download') : null,                                    // "Embed" links
    link + (link.indexOf('?') > -1 ? '&' : '?') + 'download=1',
  ].filter(Boolean);
  for (const url of candidates) { const blob = attempt(url); if (blob) return blob; }
  throw new Error('Could not download the workbook from OneDrive. Check the link is set to "Anyone with the link can view". Tried: ' + tries.join(' | '));
}

// ------------------------------------------------------------------ writing values + formatting

function writeToSpreadsheet_(ss, book) {
  const keep = {};
  book.sheets.forEach((src, i) => {
    let sh = ss.getSheetByName(src.name);
    if (!sh) sh = ss.insertSheet(src.name, i);
    keep[src.name] = true;
    sh.clear();
    sh.clearConditionalFormatRules();
    const rows = src.values.length, cols = rows ? src.values[0].length : 0;
    if (!rows || !cols) return;
    if (sh.getMaxRows() < rows) sh.insertRowsAfter(sh.getMaxRows(), rows - sh.getMaxRows());
    if (sh.getMaxColumns() < cols) sh.insertColumnsAfter(sh.getMaxColumns(), cols - sh.getMaxColumns());
    const rng = sh.getRange(1, 1, rows, cols);
    rng.setValues(src.values);
    applyNumberFormats_(sh, src.formats);
    rng.setBackgrounds(src.fills);
    rng.setFontColors(src.colors);
    rng.setFontWeights(src.weights);
    rng.setFontFamily('Arial').setFontSize(10);
    rng.setHorizontalAlignments(src.aligns);
    src.widths.forEach((w, j) => { if (w) sh.setColumnWidth(j + 1, w); });
    if (src.freezeRows) sh.setFrozenRows(src.freezeRows);
    if (src.tabColor) sh.setTabColor('#' + src.tabColor);
  });
  ss.getSheets().forEach((sh) => { if (!keep[sh.getName()] && ss.getSheets().length > 1) ss.deleteSheet(sh); });
  const first = ss.getSheetByName(book.sheets[0].name);
  if (first) ss.setActiveSheet(first);
  const stamp = ss.getSheetByName(book.sheets[0].name);
  if (stamp) stamp.getRange(1, Math.max(8, book.sheets[0].values[0].length)).setValue('Synced ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'MMM d, h:mm a')).setFontColor('#6B6A66').setFontSize(8);
}

// Number formats grouped into one call per format (cells left on Automatic where Excel used General).
function applyNumberFormats_(sh, formats) {
  const groups = {};
  const colA1 = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const cols = formats.length ? formats[0].length : 0;
  for (let c = 0; c < cols; c++) {
    let start = 0;
    for (let r = 1; r <= formats.length; r++) {
      const cur = formats[start][c];
      if (r < formats.length && formats[r][c] === cur) continue;
      if (cur && cur !== 'General') (groups[cur] = groups[cur] || []).push(colA1(c + 1) + (start + 1) + ':' + colA1(c + 1) + r);
      start = r;
    }
  }
  Object.keys(groups).forEach((fmt) => {
    const list = groups[fmt];
    for (let i = 0; i < list.length; i += 400) sh.getRangeList(list.slice(i, i + 400)).setNumberFormat(fmt);
  });
}

// ------------------------------------------------------------------ reading the .xlsx (no Google formulas involved)
// Plain JavaScript, shared with the tests: takes a function name -> XML text.

const GeoLoggrXlsx = (() => {
  const attr = (s, name) => { const m = s.match(new RegExp('\\b' + name + '="([^"]*)"')); return m ? m[1] : null; };
  const unesc = (s) => s.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const colNum = (letters) => letters.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const texts = (xml) => { const out = []; const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g; let m; while ((m = re.exec(xml))) out.push(unesc(m[1])); return out.join(''); };

  function readWorkbook(text) {
    const wb = text('xl/workbook.xml');
    const rels = text('xl/_rels/workbook.xml.rels');
    const relMap = {};
    (rels.match(/<Relationship\b[^>]*>/g) || []).forEach((r) => { relMap[attr(r, 'Id')] = attr(r, 'Target'); });
    const shared = [];
    const ss = text('xl/sharedStrings.xml');
    if (ss) (ss.match(/<si>[\s\S]*?<\/si>/g) || []).forEach((si) => shared.push(texts(si)));
    const styles = readStyles(text('xl/styles.xml') || '');
    const sheets = [];
    (wb.match(/<sheet\b[^>]*\/?>/g) || []).forEach((tag) => {
      if (/state="(hidden|veryHidden)"/.test(tag)) return;
      const name = unesc(attr(tag, 'name'));
      const rid = attr(tag, 'r:id');
      let target = relMap[rid] || '';
      target = target.replace(/^\/?xl\//, '').replace(/^\//, '');
      const xml = text('xl/' + target);
      if (xml) sheets.push(readSheet(name, xml, shared, styles));
    });
    return { sheets };
  }

  function readStyles(xml) {
    const numFmts = {};
    (xml.match(/<numFmt\b[^>]*\/>/g) || []).forEach((t) => { numFmts[attr(t, 'numFmtId')] = unesc(attr(t, 'formatCode')); });
    const builtin = { 0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm',
                      17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm', 49: '@' };
    const block = (tag) => { const m = xml.match(new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)</' + tag + '>')); return m ? m[1] : ''; };
    const fills = (block('fills').match(/<fill>[\s\S]*?<\/fill>|<fill\/>/g) || []).map((f) => {
      if (!/patternType="solid"/.test(f)) return null;
      const c = f.match(/<fgColor\b[^>]*rgb="([0-9A-Fa-f]{6,8})"/); return c ? '#' + c[1].slice(-6) : null;
    });
    const fonts = (block('fonts').match(/<font>[\s\S]*?<\/font>|<font\/>/g) || []).map((f) => {
      const c = f.match(/<color\b[^>]*rgb="([0-9A-Fa-f]{6,8})"/);
      return { bold: /<b\/>|<b val="(1|true)"\/>/.test(f), color: c ? '#' + c[1].slice(-6) : '#1F1F1E' };
    });
    const xfs = (block('cellXfs').match(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g) || []).map((x) => {
      const id = attr(x, 'numFmtId') || '0';
      const fmt = numFmts[id] || builtin[id] || 'General';
      const al = x.match(/<alignment\b[^>]*horizontal="([a-z]+)"/);
      const align = al ? ({ center: 'center', centerContinuous: 'center', left: 'left', right: 'right' }[al[1]] || null) : null;
      return { fmt, fill: fills[+(attr(x, 'fillId') || 0)] || null, font: fonts[+(attr(x, 'fontId') || 0)] || { bold: false, color: '#1F1F1E' }, align };
    });
    return xfs;
  }

  const isDateFmt = (f) => { const s = f.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, ''); return /[dmyhs]/i.test(s) && !/^[#0.,%+\-;E]*$/i.test(s); };
  function serialToDate(n) { const ms = Math.round((n - 25569) * 86400000); const d = new Date(ms); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()); }
  // Google Sheets understands Excel number formats; only tidy the few things it doesn't.
  const gfmt = (f) => (!f || f === 'General' ? 'General' : f.replace(/(^|[^\\"])±/g, '$1\\±'));

  function readSheet(name, xml, shared, styles) {
    const hiddenCols = {}, widthOf = {};
    (xml.match(/<col\b[^>]*\/>/g) || []).forEach((c) => {
      const min = +attr(c, 'min'), max = +attr(c, 'max');
      for (let j = min; j <= max; j++) {
        if (attr(c, 'hidden') === '1' || attr(c, 'hidden') === 'true') hiddenCols[j] = true;
        if (attr(c, 'width')) widthOf[j] = Math.round(+attr(c, 'width') * 7 + 5);
      }
    });
    const cells = {}; let maxR = 0, maxC = 0;
    const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g; let rm;
    while ((rm = rowRe.exec(xml))) {
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let cm;
      while ((cm = cellRe.exec(rm[2]))) {
        const a = cm[1], body = cm[2] || '';
        const ref = attr(a, 'r'); if (!ref) continue;
        const mm = ref.match(/^([A-Z]+)(\d+)$/); const c = colNum(mm[1]), r = +mm[2];
        if (hiddenCols[c]) continue;
        const t = attr(a, 't'), s = +(attr(a, 's') || 0);
        const vm = body.match(/<v>([\s\S]*?)<\/v>/);
        let v = '';
        if (t === 's') v = vm ? shared[+vm[1]] : '';
        else if (t === 'inlineStr') v = texts(body);
        else if (t === 'str' || t === 'e') v = vm ? unesc(vm[1]) : '';
        else if (t === 'b') v = vm ? vm[1] === '1' : '';
        else if (vm && vm[1] !== '') v = +vm[1];   // a formula Excel hasn't calculated yet stays blank
        if (t === 'e') v = (v === '#N/A' ? '' : v);
        const st = styles[s] || { fmt: 'General', fill: null, font: { bold: false, color: '#1F1F1E' }, align: null };
        if (typeof v === 'number' && isDateFmt(st.fmt)) v = serialToDate(v);
        cells[r + ',' + c] = { v, st };
        if (v !== '' || st.fill) { maxR = Math.max(maxR, r); maxC = Math.max(maxC, c); }
      }
    }
    // keep visible columns only, in order
    const colsKept = []; for (let j = 1; j <= maxC; j++) if (!hiddenCols[j]) colsKept.push(j);
    const values = [], formats = [], fills = [], colors = [], weights = [], aligns = [];
    for (let r = 1; r <= maxR; r++) {
      const V = [], Fm = [], Fi = [], Co = [], W = [], Al = [];
      colsKept.forEach((c) => {
        const cell = cells[r + ',' + c];
        const st = cell ? cell.st : null;
        V.push(cell ? cell.v : '');
        Fm.push(st ? gfmt(st.fmt) : 'General');
        Fi.push(st && st.fill ? st.fill : null);
        Co.push(st ? st.font.color : '#1F1F1E');
        W.push(st && st.font.bold ? 'bold' : 'normal');
        Al.push(st && st.align ? st.align : null);
      });
      values.push(V); formats.push(Fm); fills.push(Fi); colors.push(Co); weights.push(W); aligns.push(Al);
    }
    const fr = xml.match(/<pane\b[^>]*ySplit="(\d+)"[^>]*state="frozen"/);
    const tab = xml.match(/<tabColor\b[^>]*rgb="([0-9A-Fa-f]{6,8})"/);
    return { name, values, formats, fills, colors, weights, aligns, widths: colsKept.map((c) => widthOf[c] || null),
             freezeRows: fr ? +fr[1] : 0, tabColor: tab ? tab[1].slice(-6) : null };
  }

  return { readWorkbook };
})();

if (typeof module !== 'undefined') module.exports = { GeoLoggrXlsx };
