#!/usr/bin/env node
/**
 * scripts/sync-crew-sheet.js: keep the crew sheet PDF's server copies the same as the browser's files (2026-12-29).
 *
 * functions/ deploys on its own, so the server prints from byte-identical copies of the browser files below, and from
 * functions/data/crew-catalog.json: what the crew sheet reads off the line item catalog, which is each code's kind and
 * its Ohio and Kentucky code sections. No name, cost or price is written there.
 *
 *   node scripts/sync-crew-sheet.js          write the copies
 *   node scripts/sync-crew-sheet.js --check  say what is out of date, exit 1
 *
 * tenant-rules.js is here for the Economy contract check (customer-estimate-rows.js economyPaperHold, 2026-12-30).
 *
 * Run it after changing one of them. tests/crew-and-supplement-pdfs-2026-12-29.test.js fails until you do.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const MIRRORS = ['plain-scope.js', 'build-scope.js', 'roof-systems.js', 'crew-spanish.js', 'tenant-rules.js'];
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

function catalogJson() {
  const window = {};
  window.window = window;
  vm.runInNewContext(read('docs/pro/js/estimate-catalog-xactimate.js'), { window, console: { log() {}, warn() {}, error() {} } });
  const by = window.NBD_XACT_CATALOG.byCode, rows = [];
  Object.keys(by).sort().forEach((code) => {
    const r = by[code].codeRefs || {}, v = [by[code].sub || '', r.oh || '', r.ky || ''];
    if (v.some(Boolean)) rows.push('  ' + JSON.stringify(code) + ': ' + JSON.stringify(v));
  });
  return '{\n' + rows.join(',\n') + '\n}\n';
}

/** [{ file, want }] for everything the server keeps a copy of. */
function wanted() {
  return MIRRORS.map((f) => ({ file: 'functions/' + f, want: read('docs/pro/js/' + f) })).concat({ file: 'functions/data/crew-catalog.json', want: catalogJson() });
}
const stale = () => wanted().filter((x) => !fs.existsSync(path.join(ROOT, x.file)) || read(x.file) !== x.want);

module.exports = { MIRRORS, stale };

if (require.main === module) {
  const old = stale();
  if (process.argv.includes('--check')) {
    old.forEach((x) => console.log('out of date: ' + x.file));
    process.exit(old.length ? 1 : 0);
  }
  old.forEach((x) => { fs.writeFileSync(path.join(ROOT, x.file), x.want); console.log('wrote ' + x.file); });
  if (!old.length) console.log('already the same');
}
