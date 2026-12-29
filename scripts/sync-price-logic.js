#!/usr/bin/env node
/**
 * scripts/sync-price-logic.js: copy the SHARED block of functions/price-logic.js into
 * docs/pro/js/price-logic.js (the screen copy). Both file headers name this script; it was
 * missing until 2026-12-26. tests/price-logic-2026-11.test.js fails when the two differ.
 *
 *   node scripts/sync-price-logic.js           copy the block
 *   node scripts/sync-price-logic.js --check   say whether they match; exit 1 when not
 *
 * The export lists under the block are not copied: add a new name to both by hand.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const SERVER = path.join(__dirname, '..', 'functions', 'price-logic.js');
const SCREEN = path.join(__dirname, '..', 'docs', 'pro', 'js', 'price-logic.js');
const BEGIN = '// ---- BEGIN SHARED', END = '// ---- END SHARED ----';

function parts(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const eol = /\r\n/.test(raw) ? '\r\n' : '\n';
  const text = raw.replace(/\r\n/g, '\n');
  const a = text.indexOf(BEGIN), b = text.indexOf(END);
  if (a === -1 || b < a) throw new Error('No SHARED block in ' + file);
  return { eol, before: text.slice(0, a), block: text.slice(a, b), after: text.slice(b) };
}

const server = parts(SERVER), screen = parts(SCREEN);
if (server.block === screen.block) { console.log('The two copies match.'); process.exit(0); }
if (process.argv.includes('--check')) { console.error('The two copies differ. Run: node scripts/sync-price-logic.js'); process.exit(1); }
fs.writeFileSync(SCREEN, (screen.before + server.block + screen.after).replace(/\n/g, screen.eol));
console.log('Copied the SHARED block to docs/pro/js/price-logic.js.');
