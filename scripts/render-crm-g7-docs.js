#!/usr/bin/env node
/**
 * scripts/render-crm-g7-docs.js — writes before/after renders of the customer
 * documents the CRM-048..069 fixes touch (fake data only) to
 * documentation/qa/crm-master-fix-2026-12-14/rendered/.
 *
 *   <name>.before.html  rendered from the generators on a git ref (default origin/main)
 *   <name>.after.html   rendered from the working tree
 *
 * Read-only apart from that folder: no network, no Firestore. The "before"
 * generators are read with `git show <ref>:<file>` into a temp folder.
 *
 * Usage: node scripts/render-crm-g7-docs.js [--ref origin/main]
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { renderAll } = require('../tests/lib/crm-g7-render.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'documentation/qa/crm-master-fix-2026-12-14/rendered');
const refIdx = process.argv.indexOf('--ref');
const REF = refIdx > 0 ? process.argv[refIdx + 1] : 'origin/main';
const FILES = ['ky-insurance-law.js', 'deposit-rule.js', 'estimate-config.js', 'tenant-rules.js', 'document-generator.js',
  'document-generator-templates.js', 'document-generator-library.js', 'doc-preflight.js', 'inspection-report-engine.js'];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-g7-before-'));
fs.mkdirSync(path.join(tmp, 'docs/pro/js'), { recursive: true });
for (const f of FILES) {
  const src = execFileSync('git', ['show', REF + ':docs/pro/js/' + f], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
  fs.writeFileSync(path.join(tmp, 'docs/pro/js', f), src);
}

const before = renderAll(tmp);
const after = renderAll(ROOT);
fs.mkdirSync(OUT, { recursive: true });
const head = (label) => '<!-- crm-master-fix-2026-12-14 G7 render (' + label + '), fake data only -->\n';
let n = 0;
for (const name of Object.keys(after)) {
  if (before[name] != null) { fs.writeFileSync(path.join(OUT, name + '.before.html'), head('before: ' + REF) + before[name]); n++; }
  fs.writeFileSync(path.join(OUT, name + '.after.html'), head('after: working tree') + after[name]); n++;
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log('render-crm-g7-docs: wrote ' + n + ' files to ' + path.relative(ROOT, OUT));
