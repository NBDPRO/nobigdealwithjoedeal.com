/**
 * scripts/copy-preset-prices-to-company.js — copy the preset job-template
 * customer prices into ONE company's own prices, at
 * catalogCosts/{companyId}.jtRetail (2026-12-14, J-018).
 *
 * Why: since the company-prices change, a company's estimate lines use its own
 * price when it has one and the shared preset otherwise. A company that is
 * happy with today's presets can pin them, so a later change to the shared
 * presets does not move what it charges. This is exactly what "Use the preset
 * prices" does at setup, for a company that was set up before that step existed.
 *
 * Retail prices only. It never reads or writes costs, jtCosts or any other map
 * on the document, and it writes nothing for any other company.
 *
 * It only FILLS lines the company has not priced yet. A line that already has a
 * company price keeps it, so re-running it is harmless and nothing the company
 * typed is ever overwritten. priceSetup is set to { mode: 'preset' } only when
 * the company has no priceSetup yet.
 *
 * ⚠ THIS WRITES TO PROD FIRESTORE. Dry run is the DEFAULT; the write needs --yes,
 *   and an agent runs --yes only on Joe's OK for that run (CLAUDE.md rule f).
 *   Auth: GOOGLE_APPLICATION_CREDENTIALS / ADC, as the other admin scripts.
 *
 * Run:
 *   node scripts/copy-preset-prices-to-company.js --company <companyId>        # dry run
 *   node scripts/copy-preset-prices-to-company.js --company <companyId> --yes  # write + read back
 *
 * Exit codes: 0 = ok, 1 = refused, 2 = fatal.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const COLLECTION = 'catalogCosts';
const MAX_RETAIL = 100000; // docs/pro/js/catalog-costs.js MAX_RETAIL
const KEY_RE = /^jt-[a-z0-9-]+-\d+$/; // docs/pro/js/catalog-costs.js recordJobRetails

// A following FLAG is not a value (`--company --yes` must not target "--yes").
function arg(name) {
  const i = process.argv.indexOf(name);
  if (i < 0) return null;
  const v = process.argv[i + 1];
  if (!v || v.startsWith('--')) {
    console.error('FATAL: ' + name + ' requires a value (got ' + (v ? v : 'nothing') + ').');
    process.exit(2);
  }
  return v;
}
const COMPANY = arg('--company');
const WRITE = process.argv.includes('--yes');

if (!COMPANY) {
  console.error('FATAL: --company <companyId> is required. Prices belong to exactly one company.');
  process.exit(2);
}
if (!/^[A-Za-z0-9_-]{1,1500}$/.test(COMPANY)) {
  console.error('FATAL: --company "' + COMPANY + '" is not a plausible companyId.');
  process.exit(2);
}

// ── the preset snapshot, computed by the same code the setup step runs ──────
function loadSnapshot() {
  const win = {};
  win.window = win;
  const sandbox = { window: win, Date, Math, JSON, Set, Map, Object, Number, String, isFinite, console: { log() {}, warn() {}, info() {} } };
  for (const f of ['job-templates-data.js', 'company-prices.js']) {
    const p = path.join(ROOT, 'docs', 'pro', 'js', f);
    vm.runInNewContext(fs.readFileSync(p, 'utf8'), sandbox, { filename: f });
  }
  const CP = win.NBDCompanyPrices;
  if (!CP || typeof CP.presetSnapshot !== 'function') throw new Error('company-prices.js did not load');
  return CP.presetSnapshot(win.NBD_JOB_TEMPLATES || []);
}

let snapshot;
try { snapshot = loadSnapshot(); } catch (e) {
  console.error('FATAL: cannot build the preset snapshot — ' + e.message);
  process.exit(2);
}

const bad = Object.keys(snapshot).filter((k) => {
  const v = snapshot[k];
  return !KEY_RE.test(k) || typeof v !== 'number' || !isFinite(v) || v < 0 || v > MAX_RETAIL;
});
const keys = Object.keys(snapshot).sort();
console.log('preset prices   : ' + keys.length + ' lines');
console.log('target          : ' + COLLECTION + '/' + COMPANY + '.jtRetail');
if (!keys.length || bad.length) {
  console.error('REFUSING: ' + (keys.length ? bad.length + ' preset entries are not valid prices: ' + bad.slice(0, 5).join(', ') : 'the preset snapshot is empty') + '.');
  process.exit(1);
}

if (!WRITE) {
  keys.forEach((k) => console.log('  ' + k + ' = $' + snapshot[k]));
  console.log('\nDRY RUN — no write. Lines the company already priced are kept when it runs with --yes.');
  process.exit(0);
}

// ── write (firebase-admin only past the dry-run exit, as the other scripts) ─
const { initAdmin, getFirestore } = require('./_admin');
initAdmin();

(async () => {
  const db = getFirestore();
  const ref = db.doc(COLLECTION + '/' + COMPANY);
  const before = await ref.get();
  const data = before.exists ? (before.data() || {}) : {};
  const existing = data.jtRetail || {};

  const fill = {};
  keys.forEach((k) => { if (!Object.prototype.hasOwnProperty.call(existing, k)) fill[k] = snapshot[k]; });
  const kept = keys.length - Object.keys(fill).length;
  console.log('company prices  : ' + Object.keys(existing).length + ' already set (' + kept + ' of them kept as they are)');
  console.log('to fill         : ' + Object.keys(fill).length);

  if (Object.keys(fill).length || !data.priceSetup) {
    const payload = { jtRetail: fill };
    if (!data.priceSetup) payload.priceSetup = { mode: 'preset', at: new Date().toISOString() };
    // merge:true deep-merges the jtRetail map, so only the filled keys change.
    await ref.set(payload, { merge: true });
  }

  // Read back and prove every preset line now has a company price.
  const after = (await ref.get()).data() || {};
  const got = after.jtRetail || {};
  const missing = keys.filter((k) => !Object.prototype.hasOwnProperty.call(got, k));
  const wrong = Object.keys(fill).filter((k) => got[k] !== fill[k]);
  console.log('read back       : ' + Object.keys(got).length + ' company prices, priceSetup ' + JSON.stringify(after.priceSetup || null));
  if (missing.length || wrong.length) {
    console.error('READ-BACK MISMATCH: missing ' + missing.length + ', different ' + wrong.length);
    process.exit(2);
  }
  console.log('\nDone. ' + Object.keys(fill).length + ' preset prices copied into ' + COLLECTION + '/' + COMPANY + '.jtRetail.');
  process.exit(0);
})().catch((e) => {
  console.error('FATAL: write failed — ' + e.message);
  process.exit(2);
});
