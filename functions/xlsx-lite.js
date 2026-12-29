'use strict';
/**
 * xlsx-lite.js: writes a plain Excel workbook with no dependency, on top of zip-lite.js.
 *
 * buildXlsx([{ name, cols: [width, ...], freeze: n, rows: [[cell, ...], ...] }], now) -> Buffer
 *
 * A cell is null | 'text' | 12 | { v, f, s }
 *   f (number format)  'money' (v in integer CENTS) | 'int' | 'pct' (v = 41.7 shows 41.7%) | 'date' (v = 'YYYY-MM-DD')
 *   s (look)           'title' | 'head' | 'bold' | 'note' | 'warn' | 'total' | 'flow' (runs on over the empty cells beside it)
 * A heading over a column of numbers lines up with the numbers.
 * Text is always written as text, never as a formula, so a payee called "=1+1" stays a name.
 */
const { buildZip } = require('./zip-lite');

const LOOKS = ['', 'title', 'head', 'bold', 'note', 'warn', 'total', 'flow', 'flag', 'headr'];
const FORMATS = ['', 'money', 'int', 'pct', 'date'];
const FMT_ID = { '': 0, money: 164, int: 3, pct: 165, date: 166 };
// One cell style per look and format, in this order.
const styleId = (s, f) => Math.max(0, LOOKS.indexOf(s || '')) * FORMATS.length + Math.max(0, FORMATS.indexOf(f || ''));

// XML 1.0 refuses most control characters, and Excel refuses the whole file with them.
const clean = (v) => Array.from(String(v == null ? '' : v)).filter((ch) => {
  const c = ch.codePointAt(0);
  return c === 9 || c === 10 || (c >= 32 && c < 0xD800) || (c >= 0xE000 && c < 0xFFFE) || c > 0xFFFF;
}).join('').slice(0, 32000);
const esc = (v) => clean(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function colName(i) { let n = i + 1, s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = (n - 1 - r) / 26; } return s; }
/** 'YYYY-MM-DD' -> Excel's day number, or null when it is not a real day. */
function dayNumber(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return new Date(t).toISOString().slice(0, 10) === m[0] ? Math.round(t / 86400000) + 25569 : null;
}

function cellXml(cell, ref) {
  if (cell == null || cell === '') return '';
  const c = typeof cell === 'object' ? cell : { v: cell };
  if (c.v == null || c.v === '') return c.s ? `<c r="${ref}" s="${styleId(c.s)}"/>` : '';
  let n = typeof c.v === 'number' && Number.isFinite(c.v) ? c.v : null;
  if (c.f === 'date') n = dayNumber(c.v);
  // Cents to dollars as text, so no float is ever written into the file.
  if (n != null) {
    const out = c.f === 'money' ? (n < 0 ? '-' : '') + Math.floor(Math.abs(n) / 100) + '.' + String(Math.abs(n) % 100).padStart(2, '0')
      : c.f === 'pct' ? String(Math.round(n * 10) / 1000) : String(n);
    return `<c r="${ref}" s="${styleId(c.s, c.f)}"><v>${out}</v></c>`;
  }
  return `<c r="${ref}" s="${styleId(c.s)}" t="inlineStr"><is><t xml:space="preserve">${esc(c.v)}</t></is></c>`;
}

function sheetXml(sheet) {
  const cols = (sheet.cols || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const n = sheet.freeze || 0;
  const pane = n ? `<pane ySplit="${n}" topLeftCell="A${n + 1}" activePane="bottomLeft" state="frozen"/>` : '';
  const over = (i, j) => { const n = sheet.rows.slice(i + 1, i + 6).map((r) => (r || [])[j]).find((c) => c != null && c !== ''); return !!n && typeof n === 'object' && !!n.f; };
  const rows = sheet.rows.map((r, i) => `<row r="${i + 1}">${(r || []).map((c, j) => cellXml(c && c.s === 'head' && over(i, j) ? { v: c.v, s: 'headr' } : c, colName(j) + (i + 1))).join('')}</row>`).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
    + `<sheetViews><sheetView workbookViewId="0" showGridLines="0">${pane}</sheetView></sheetViews>`
    + (cols ? `<cols>${cols}</cols>` : '') + `<sheetData>${rows}</sheetData>`
    + '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>';
}

function stylesXml() {
  const font = (o) => `<font>${o.b ? '<b/>' : ''}${o.i ? '<i/>' : ''}<sz val="${o.sz || 11}"/><color rgb="${o.c || 'FF1F2933'}"/><name val="Calibri"/><family val="2"/></font>`;
  const fonts = [{}, { b: 1, sz: 16, c: 'FF1A3057' }, { b: 1, c: 'FFFFFFFF' }, { b: 1 }, { i: 1, c: 'FF52606D' }, { c: 'FF9C2F10' }, { b: 1 }, {}, { c: 'FF9C2F10' }, { b: 1, c: 'FFFFFFFF' }].map(font);
  const fill = (c) => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`;
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', fill('FF1A3057'), fill('FFFBEDE6'), fill('FFEEF2F7')];
  const line = '<border><left/><right/><top/><bottom style="thin"><color rgb="FFD9E2EC"/></bottom><diagonal/></border>';
  const over = '<border><left/><right/><top style="thin"><color rgb="FF1A3057"/></top><bottom/><diagonal/></border>';
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>', line, over];
  const look = { '': [0, 1], title: [0, 0], head: [2, 0], bold: [0, 0], note: [0, 0], warn: [3, 1], total: [4, 2], flow: [0, 0], flag: [0, 0], headr: [2, 0] };
  const xfs = [];
  LOOKS.forEach((s, i) => FORMATS.forEach((f) => {
    const side = s === 'title' || s === 'note' || s === 'flag' ? '' : ` horizontal="${f || s === 'headr' ? 'right' : 'left'}" indent="1"`;
    const wrap = ['', 'head', 'headr', 'warn', 'total'].includes(s) ? ' wrapText="1"' : '';
    xfs.push(`<xf numFmtId="${FMT_ID[f]}" fontId="${i}" fillId="${look[s][0]}" borderId="${look[s][1]}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"${side}${wrap}/></xf>`);
  }));
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00;[Red]\\-&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="166" formatCode="mm/dd/yyyy"/></numFmts>'
    + `<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders>`
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

function buildXlsx(sheets, now) {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files = [
    { name: '[Content_Types].xml', data: head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>' },
    { name: '_rels/.rels', data: head + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: head + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets>`
      + sheets.map((s, i) => `<sheet name="${esc(String(s.name).replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
      + `<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: stylesXml() },
  ];
  sheets.forEach((s, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) }));
  return buildZip(files, now);
}

module.exports = { buildXlsx, dayNumber, colName };
