/*
 * Adds games to the GeoLoggr (.xlsx): team duels to the "TeamDuels" table (Team Duels Log),
 * duels to the "Duels" table (Duels Log),
 * touching nothing else in the workbook:
 *   - one new <row> per game (input cells + the table's own column formulas, styles copied from the row above)
 *   - the table's range grows to include the new rows
 *   - Excel is told to recalculate everything when the file is next opened
 *
 * Works on plain strings (no DOM), so it runs in a page, a worker, or Node for testing.
 * Usage: const out = await appendGamesToTracker(arrayBuffer, games, JSZip)
 *   games: [{ format: 'Team Duels'|'Duels', date: 'YYYY-MM-DD', time: 'HH:MM', mode, change: 14, link, oppRating, rating }]
 *   Older trackers with Game Log / Solo Log tabs are still recognised.
 *   returns { buffer, results: [{ number, table } | { error }] }
 */
(function (root) {
  // [sheet, table] pairs, newest names first (older tracker versions used the second pair)
  const TEAM_TARGETS = [['Team Duels Log', 'TeamDuels'], ['Game Log', 'Games']];
  const DUEL_TARGETS = [['Duels Log', 'Duels'], ['Solo Log', 'SoloGames']];
  const MODE_COLUMNS = ['NM', 'NMPZ', 'Turbo'];
  const DUEL_MODE_COLUMNS = ['NM', 'NMPZ', 'Turbo'];

  // ---------------------------------------------------------------- small helpers
  function attrs(tag) {
    const out = {};
    const re = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
    let m;
    while ((m = re.exec(tag))) out[m[1]] = m[2];
    return out;
  }
  function xmlEscape(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function unescapeName(s) {
    return s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
  function colToNum(col) { let n = 0; for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }
  function numToCol(n) { let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; }
  function splitRef(ref) {
    const m = /^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/.exec(ref);
    if (!m) throw new Error('Unexpected range: ' + ref);
    return { c1: m[1], r1: +m[2], c2: m[3] || m[1], r2: +(m[4] || m[2]) };
  }
  function resolvePath(base, target) {
    if (target.startsWith('/')) return target.slice(1);
    const parts = base.split('/'); parts.pop();
    for (const seg of target.split('/')) {
      if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg);
    }
    return parts.join('/');
  }
  function relsPathFor(part) {
    const i = part.lastIndexOf('/');
    return part.slice(0, i) + '/_rels/' + part.slice(i + 1) + '.rels';
  }
  function relationships(xml) {
    const out = [];
    const re = /<Relationship\b[^>]*>/g;
    let m;
    while ((m = re.exec(xml))) out.push(attrs(m[0]));
    return out;
  }
  function excelSerialDate(iso) {
    const [y, mo, d] = iso.split('-').map(Number);
    return Math.round((Date.UTC(y, mo - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
  }
  function excelTime(hhmm) {
    const [h, mi] = hhmm.split(':').map(Number);
    return (h * 60 + mi) / 1440;
  }

  // Find the full XML of row r inside sheetData: returns {start, end, xml} or null
  function findRow(sheetXml, r) {
    const re = new RegExp('<row\\b[^>]*\\br="' + r + '"[^>]*?(\\/>|>)', 'g');
    const m = re.exec(sheetXml);
    if (!m) return null;
    const start = m.index;
    if (m[1] === '/>') return { start, end: start + m[0].length, xml: m[0] };
    const close = sheetXml.indexOf('</row>', start);
    return { start, end: close + 6, xml: sheetXml.slice(start, close + 6) };
  }

  // Cells of a row: { 'A': {attrs, inner} }
  function rowCells(rowXml) {
    const cells = {};
    const re = /<c\b([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g;
    let m;
    while ((m = re.exec(rowXml))) {
      const a = attrs(m[1]);
      const col = /^([A-Z]+)/.exec(a.r || '');
      if (col) cells[col[1]] = { attrs: a, inner: m[3] || '' };
    }
    return cells;
  }

  // Formula text of a cell (escaped XML), resolving shared formulas through their master cell
  function formulaOf(cell, sheetXml) {
    if (!cell) return null;
    const m = /<f\b([^>]*?)(\/>|>([\s\S]*?)<\/f>)/.exec(cell.inner);
    if (!m) return null;
    const a = attrs(m[1]);
    if (m[3] && m[3].length) return m[3];
    if (a.t === 'shared' && a.si !== undefined) {
      const re = /<f\b([^>]*?)>([\s\S]*?)<\/f>/g;
      let mm;
      while ((mm = re.exec(sheetXml))) {
        const fa = attrs(mm[1]);
        if (fa.t === 'shared' && fa.si === a.si && fa.ref && mm[2].length) return mm[2];
      }
    }
    return null;
  }

  function hasValue(cell) {
    return !!cell && (/<v>[^<]+<\/v>/.test(cell.inner) || /<is>/.test(cell.inner));
  }

  // ---------------------------------------------------------------- locating sheets and tables
  async function locateTable(zip, sheetName, tableName) {
    const read = async (p) => { const f = zip.file(p); if (!f) throw new Error('Missing part ' + p); return f.async('string'); };
    const wbPath = 'xl/workbook.xml';
    const wbXml = await read(wbPath);
    const sheetTag = (wbXml.match(/<sheet\b[^>]*>/g) || []).map(attrs).find((a) => unescapeName(a.name || '') === sheetName);
    if (!sheetTag) return null;
    const rid = sheetTag['r:id'] || Object.entries(sheetTag).find(([k]) => /:id$/.test(k))?.[1];
    const sheetRel = relationships(await read(relsPathFor(wbPath))).find((r) => r.Id === rid);
    if (!sheetRel) return null;
    const sheetPath = resolvePath(wbPath, sheetRel.Target);
    const relsFile = zip.file(relsPathFor(sheetPath));
    if (!relsFile) return null;
    for (const r of relationships(await relsFile.async('string'))) {
      if (!/\/table$/.test(r.Type || '')) continue;
      const p = resolvePath(sheetPath, r.Target);
      const x = await read(p);
      const t = attrs((/<table\b[^>]*>/.exec(x) || [''])[0]);
      if (t.displayName === tableName || t.name === tableName) return { sheetPath, tablePath: p };
    }
    return null;
  }

  async function locateAny(zip, targets) {
    for (const [sheet, table] of targets) {
      const loc = await locateTable(zip, sheet, table);
      if (loc) return { ...loc, sheet };
    }
    return null;
  }

  // Appends rows to one table. rows: [{ 'Column name': { n: number } | { s: 'text' } }]
  // keyCols: columns that hold a value in every real row (used to spot a half-filled last row).
  async function appendRows(zip, loc, rows, keyCols) {
    let tableXml = await zip.file(loc.tablePath).async('string');
    let sheetXml = await zip.file(loc.sheetPath).async('string');
    if (sheetXml.indexOf('<sheetData') < 0) throw new Error('Unexpected sheet format');
    const tableTag = /<table\b[^>]*>/.exec(tableXml)[0];
    const ref = splitRef(attrs(tableTag).ref);
    const columns = [];
    const colRe = /<tableColumn\b([^>]*?)(\/>|>([\s\S]*?)<\/tableColumn>)/g;
    let cm;
    while ((cm = colRe.exec(tableXml))) {
      const a = attrs(cm[1]);
      const cf = /<calculatedColumnFormula\b[^>]*>([\s\S]*?)<\/calculatedColumnFormula>/.exec(cm[3] || '');
      columns.push({ name: unescapeName(a.name), calc: cf ? cf[1] : null });
    }
    const firstCol = colToNum(ref.c1);
    const colLetter = (name) => { const i = columns.findIndex((c) => c.name === name); return i < 0 ? null : numToCol(firstCol + i); };
    for (const k of keyCols) if (!colLetter(k)) throw new Error('Table is missing the "' + k + '" column');

    const headerRow = ref.r1;
    let lastRow = ref.r2;
    const templateRow = findRow(sheetXml, lastRow);
    if (!templateRow) throw new Error('Could not read the last row of the table');
    const tCells = rowCells(templateRow.xml);
    const lastIsEmpty = lastRow > headerRow && keyCols.every((k) => !hasValue(tCells[colLetter(k)]));
    let nextRow = lastIsEmpty ? lastRow : lastRow + 1;
    const formulas = {};
    columns.forEach((c, i) => { formulas[c.name] = c.calc || formulaOf(tCells[numToCol(firstCol + i)], sheetXml); });
    const rowAttrs = attrs(/<row\b[^>]*>/.exec(templateRow.xml)[0]);
    const extra = ['ht', 'customHeight', 's', 'customFormat'].filter((k) => rowAttrs[k] !== undefined).map((k) => ` ${k}="${rowAttrs[k]}"`).join('');

    const lastCol = colToNum(ref.c2);
    const numbers = [];
    for (const values of rows) {
      const r = nextRow;
      const parts = [];   // [colNumber, xml]
      columns.forEach((c, i) => {
        const L = numToCol(firstCol + i);
        const s = tCells[L] && tCells[L].attrs.s !== undefined ? ` s="${tCells[L].attrs.s}"` : '';
        const at = `${L}${r}`;
        const v = values[c.name];
        let cell = null;
        if (v && v.n !== undefined && v.n !== null && v.n !== '' && Number.isFinite(Number(v.n))) cell = `<c r="${at}"${s}><v>${Number(v.n)}</v></c>`;
        else if (v && v.s) cell = `<c r="${at}"${s} t="inlineStr"><is><t>${xmlEscape(v.s)}</t></is></c>`;
        else if (formulas[c.name]) cell = `<c r="${at}"${s}><f>${formulas[c.name]}</f></c>`;
        else if (s) cell = `<c r="${at}"${s}/>`;
        if (cell) parts.push([firstCol + i, cell]);
      });
      const existing = findRow(sheetXml, r);
      let rowAttrText = extra;
      if (existing) {
        // keep anything in this row that sits outside the table (e.g. a summary beside it)
        const re = /<c\b([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g;
        let mm;
        while ((mm = re.exec(existing.xml))) {
          const col = /^([A-Z]+)/.exec(attrs(mm[1]).r || '');
          if (!col) continue;
          const n = colToNum(col[1]);
          if (n < firstCol || n > lastCol) parts.push([n, mm[0]]);
        }
        const ea = attrs(/<row\b[^>]*>/.exec(existing.xml)[0]);
        rowAttrText = Object.entries(ea).filter(([k]) => k !== 'r' && k !== 'spans').map(([k, v]) => ` ${k}="${v}"`).join('');
      }
      parts.sort((x, y) => x[0] - y[0]);
      const newRowXml = `<row r="${r}"${rowAttrText}>${parts.map((x) => x[1]).join('')}</row>`;
      if (existing) {
        sheetXml = sheetXml.slice(0, existing.start) + newRowXml + sheetXml.slice(existing.end);
      } else {
        const re = /<row\b[^>]*\br="(\d+)"/g;
        let m, pos = -1;
        while ((m = re.exec(sheetXml))) { if (+m[1] > r) { pos = m.index; break; } }
        if (pos < 0) {
          const endTag = sheetXml.indexOf('</sheetData>');
          if (endTag < 0) sheetXml = sheetXml.replace(/<sheetData\s*\/>/, `<sheetData>${newRowXml}</sheetData>`);
          else sheetXml = sheetXml.slice(0, endTag) + newRowXml + sheetXml.slice(endTag);
        } else {
          sheetXml = sheetXml.slice(0, pos) + newRowXml + sheetXml.slice(pos);
        }
      }
      numbers.push(r - headerRow);
      lastRow = Math.max(lastRow, r);
      nextRow = r + 1;
    }
    const newRef = `${ref.c1}${ref.r1}:${ref.c2}${lastRow}`;
    tableXml = tableXml.replace(tableTag, tableTag.replace(/\bref="[^"]*"/, `ref="${newRef}"`));
    tableXml = tableXml.replace(/(<autoFilter\b[^>]*\bref=")[^"]*(")/, `$1${newRef}$2`);
    sheetXml = sheetXml.replace(/<dimension\b[^>]*\bref="([^"]*)"/, (whole, dref) => {
      try { const d = splitRef(dref); return whole.replace(dref, `${d.c1}${d.r1}:${d.c2}${Math.max(d.r2, lastRow)}`); }
      catch (_) { return whole; }
    });
    zip.file(loc.tablePath, tableXml);
    zip.file(loc.sheetPath, sheetXml);
    return numbers;
  }

  async function finishWorkbook(zip) {
    const read = async (p) => zip.file(p).async('string');
    const wbPath = 'xl/workbook.xml';
    let wbXml = await read(wbPath);
    if (/<calcPr\b/.test(wbXml)) {
      wbXml = wbXml.replace(/<calcPr\b([^>]*?)(\/?)>/, (whole, a, sl) => `<calcPr${a.replace(/\s+fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"${sl}>`);
    } else {
      const anchor = wbXml.indexOf('</definedNames>') >= 0 ? '</definedNames>' : '</sheets>';
      wbXml = wbXml.replace(anchor, anchor + '<calcPr fullCalcOnLoad="1"/>');
    }
    zip.file(wbPath, wbXml);
    const wbRelsPath = relsPathFor(wbPath);
    let wbRelsXml = await read(wbRelsPath);
    const chainRel = relationships(wbRelsXml).find((r) => /\/calcChain$/.test(r.Type || ''));
    if (chainRel) {
      const chainPath = resolvePath(wbPath, chainRel.Target);
      zip.remove(chainPath);
      wbRelsXml = wbRelsXml.replace(new RegExp('<Relationship\\b[^>]*Id="' + chainRel.Id + '"[^>]*/>'), '');
      zip.file(wbRelsPath, wbRelsXml);
      const ct = await read('[Content_Types].xml');
      zip.file('[Content_Types].xml', ct.replace(new RegExp('<Override\\b[^>]*PartName="/' + chainPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*/>'), ''));
    }
  }

  // ---------------------------------------------------------------- main
  // games: [{ format: 'Team Duels'|'Duels', date, time, mode, change, link, oppRating, rating }]
  // returns { buffer (null if nothing could be written), results: [{ number, table } | { error }] in input order }
  async function tableColumnNames(zip, loc) {
    const xml = await zip.file(loc.tablePath).async('string');
    const names = [];
    const re = /<tableColumn\b([^>]*?)(\/>|>)/g;
    let m;
    while ((m = re.exec(xml))) names.push(unescapeName(attrs(m[1]).name));
    return names;
  }

  async function appendGamesToTracker(buffer, games, JSZip) {
    if (!games || !games.length) throw new Error('No games to add');
    const zip = await JSZip.loadAsync(buffer);
    const results = games.map(() => null);
    const duos = [], solos = [];
    const num = (x) => (x === '' || x == null || !Number.isFinite(Number(x)) ? null : { n: Math.round(Number(x)) });
    games.forEach((g, i) => {
      const change = Math.round(Number(g.change));
      if (!Number.isFinite(change) || change === 0) { results[i] = { error: 'Missing ELO change' }; return; }
      const base = { Date: g.date ? { n: excelSerialDate(g.date) } : null, Time: g.time ? { n: excelTime(g.time) } : null,
                     Link: g.link ? { s: g.link } : null, 'Opp Rating': num(g.oppRating), Rating: num(g.rating),
                     Map: g.map ? { s: String(g.map) } : null, Rounds: num(g.rounds), 'Your HP': num(g.myHP), 'Opp HP': num(g.oppHP) };
      if (g.format === 'Duels' || g.format === 'Solo') solos.push({ i, g, change, base });
      else {
        if (!MODE_COLUMNS.includes(g.mode)) { results[i] = { error: 'Team duels mode must be NM, NMPZ or Turbo' }; return; }
        duos.push({ i, row: { ...base, [g.mode]: { n: change } } });
      }
    });
    let wrote = false;
    if (duos.length) {
      const loc = await locateAny(zip, TEAM_TARGETS);
      if (!loc) throw new Error('This workbook has no Team Duels Log table. Pick your GeoLoggr workbook.');
      const nums = await appendRows(zip, loc, duos.map((d) => d.row), MODE_COLUMNS);
      duos.forEach((d, k) => { results[d.i] = { number: nums[k], table: 'Team Duels Log' }; });
      wrote = true;
    }
    if (solos.length) {
      const loc = await locateAny(zip, DUEL_TARGETS);
      if (!loc) {
        solos.forEach((d) => { results[d.i] = { error: 'This tracker has no Duels Log tab yet. Use the updated tracker file.' }; });
      } else {
        const names = await tableColumnNames(zip, loc);
        const modeCols = DUEL_MODE_COLUMNS.filter((m) => names.includes(m));
        const ok = [];
        for (const d of solos) {
          if (modeCols.length) {
            // current layout: the ELO change goes in its mode's column, like team duels
            if (!modeCols.includes(d.g.mode)) { results[d.i] = { error: 'Duels mode must be ' + modeCols.join(', ') }; continue; }
            ok.push({ i: d.i, row: { ...d.base, [d.g.mode]: { n: d.change } } });
          } else {
            // older layout: Mode as text + ELO Change
            ok.push({ i: d.i, row: { ...d.base, Mode: { s: d.g.mode }, 'ELO Change': { n: d.change } } });
          }
        }
        if (ok.length) {
          const nums = await appendRows(zip, loc, ok.map((d) => d.row), modeCols.length ? modeCols : ['ELO Change']);
          ok.forEach((d, k) => { results[d.i] = { number: nums[k], table: 'Duels Log' }; });
          wrote = true;
        }
      }
    }
    if (!wrote) return { buffer: null, results };
    await finishWorkbook(zip);
    const out = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    return { buffer: out, results, gameNumbers: results.map((r) => (r && r.number) || null) };
  }

  // Reads the number of logged games and the last played date (ISO) from the tracker.
  async function readTrackerSummary(buffer, JSZip) {
    const zip = await JSZip.loadAsync(buffer);
    const read = async (p) => { const f = zip.file(p); if (!f) throw new Error('Missing part ' + p); return f.async('string'); };
    const loc = await locateAny(zip, TEAM_TARGETS);
    if (!loc) throw new Error('This file has no Team Duels Log table. Pick your GeoLoggr workbook.');
    const sheetPath = loc.sheetPath;
    const tableXml = await read(loc.tablePath);
    const ref = splitRef(attrs(/<table\b[^>]*>/.exec(tableXml)[0]).ref);
    const names = [];
    const re = /<tableColumn\b([^>]*?)(\/>|>)/g;
    let m;
    while ((m = re.exec(tableXml))) names.push(unescapeName(attrs(m[1]).name));
    const L = (n) => numToCol(colToNum(ref.c1) + names.indexOf(n));
    const sheetXml = await read(sheetPath);
    let games = 0, lastDate = null, lastGameRow = null;
    for (let r = ref.r2; r > ref.r1; r--) {
      const row = findRow(sheetXml, r);
      if (!row) continue;
      const cells = rowCells(row.xml);
      const isGame = MODE_COLUMNS.some((mc) => hasValue(cells[L(mc)]));
      if (isGame && lastGameRow === null) { lastGameRow = r; games = r - ref.r1; }
      if (lastGameRow !== null) {
        const v = /<v>([^<]+)<\/v>/.exec((cells[L('Date')] || {}).inner || '');
        if (v) {
          const d = new Date(Date.UTC(1899, 11, 30) + Math.round(Number(v[1])) * 86400000);
          lastDate = d.toISOString().slice(0, 10);
          break;
        }
      }
    }
    // duels count (blank if the tracker has no duels table)
    let duels = 0;
    const dloc = await locateAny(zip, DUEL_TARGETS);
    if (dloc) {
      const dt = await read(dloc.tablePath);
      const dref = splitRef(attrs(/<table\b[^>]*>/.exec(dt)[0]).ref);
      const dn = [];
      const dre = /<tableColumn\b([^>]*?)(\/>|>)/g;
      let dm;
      while ((dm = dre.exec(dt))) dn.push(unescapeName(attrs(dm[1]).name));
      const keys = DUEL_MODE_COLUMNS.filter((k) => dn.includes(k));
      const keyCols = (keys.length ? keys : ['ELO Change']).map((k) => numToCol(colToNum(dref.c1) + dn.indexOf(k)));
      const dsx = await read(dloc.sheetPath);
      for (let r = dref.r2; r > dref.r1; r--) {
        const row = findRow(dsx, r);
        if (!row) continue;
        const cells = rowCells(row.xml);
        if (keyCols.some((c) => hasValue(cells[c]))) { duels = r - dref.r1; break; }
      }
    }
    return { games, duels, lastDate };
  }

  root.appendGamesToTracker = appendGamesToTracker;
  root.readTrackerSummary = readTrackerSummary;
  if (typeof module !== 'undefined') module.exports = { appendGamesToTracker, readTrackerSummary };
})(typeof self !== 'undefined' ? self : globalThis);
