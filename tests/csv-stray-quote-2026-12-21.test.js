/**
 * tests/csv-stray-quote-2026-12-21.test.js — CRM sweep J-052.
 *
 * Both CSV readers (the lead importer, data-import.js, and the Home Depot
 * receipt import, hd-import.js, which Lowe's reuses) opened a quoted cell on
 * ANY double quote, not only at a cell's start. One inch mark in an unquoted
 * cell (Has 5" gutters) swallowed the rest of the file into that cell: the
 * import said "1 row detected" and the other leads were gone.
 *
 * A quote now opens a quoted cell only at the start of a cell (spaces before
 * it allowed); anywhere else it is the character itself. Quoted cells, ""
 * escapes, commas and newlines inside quotes, CRLF and the BOM still work.
 *
 * Zero deps. Run: node tests/csv-stray-quote-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

// data-import.js: the real parseCsv, sliced from the file (it is not exported).
const di = fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'js', 'data-import.js'), 'utf8');
const a = di.indexOf('  function parseCsv(text) {');
const b = di.indexOf('\n  }\n', a) + 4;
// eslint-disable-next-line no-new-func
const leadCsv = new Function(di.slice(a, b) + '\nreturn parseCsv;')();

// hd-import.js: the exported one.
const win = { addEventListener() {} }; win.window = win;
const ctx = { window: win, document: { addEventListener() {} }, console: { log() {}, warn() {} } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'js', 'hd-import.js'), 'utf8'), ctx);
const hdCsv = win.NBDHdImport.parseCsv;

[['lead import (data-import.js)', leadCsv], ['receipt import (hd-import.js)', hdCsv]].forEach(([label, parse]) => {
  console.log('\n' + label);
  const rows = parse('First Name,Notes,Phone\nAnn,Has 5" gutters,5135550101\nBob,ok,5135550102\nCal,ok,5135550103\n');
  ok('an inch mark mid-cell keeps every row', rows.length === 4, rows.length);
  ok('...and is kept as the character', rows[1] && rows[1][1] === 'Has 5" gutters' && rows[1][2] === '5135550101', rows[1]);
  ok('...and the next rows parse', rows[2] && rows[2][0] === 'Bob' && rows[3] && rows[3][2] === '5135550103', rows.slice(2));
  const q = parse('a,"b, with comma","line\none","say ""hi"""\r\nx, "spaced",z\r\n');
  ok('a quoted cell with a comma still works', q[0] && q[0][1] === 'b, with comma', q[0]);
  ok('a newline inside quotes still works', q[0] && q[0][2] === 'line\none', q[0]);
  ok('"" inside quotes is one quote', q[0] && q[0][3] === 'say "hi"', q[0]);
  ok('a quote after leading spaces still opens a quoted cell', q[1] && q[1][1] === 'spaced' && q[1][2] === 'z', q[1]);
  const bom = parse('\uFEFFName\nAnn\n');
  ok('control: header row parses', bom[0] && /Name$/.test(bom[0][0]), bom[0]);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
