#!/usr/bin/env node
/**
 * scripts/copy-estimate-engine.js: put the Estimate Builder's own files into the functions package (J-110, 2026-12-29).
 *
 * functions/estimate-engine.js prices a bot's DRAFT estimate with the same files the browser uses. Only functions/
 * is uploaded on a deploy, so firebase.json runs this as the functions `predeploy` step: it copies the files named
 * in functions/estimate-engine-files.json from docs/pro/js into functions/estimate-engine/ (gitignored, never
 * edited, never committed). One source, no second copy of the pricing to keep in step.
 *
 * A missing or empty file fails the deploy: a half-copied engine must never go live.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

function copy(root, log) {
  const list = JSON.parse(fs.readFileSync(path.join(root, 'functions', 'estimate-engine-files.json'), 'utf8'));
  const out = path.join(root, 'functions', 'estimate-engine');
  fs.mkdirSync(out, { recursive: true });
  list.files.forEach((f) => {
    if (!/^[a-z0-9-]+\.js$/.test(f)) throw new Error('Not a plain file name: ' + f);
    const src = fs.readFileSync(path.join(root, list.from, f), 'utf8');
    if (!src.trim()) throw new Error('Empty engine file: ' + f);
    fs.writeFileSync(path.join(out, f), src);
  });
  log('Estimate engine: ' + list.files.length + ' files copied into functions/estimate-engine/');
  return list.files.length;
}

module.exports = { copy };
if (require.main === module) {
  try { copy(ROOT, console.log); } catch (e) { console.error('Estimate engine copy failed: ' + e.message); process.exit(1); }
}
