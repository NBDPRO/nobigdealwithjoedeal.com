/**
 * tests/bin-keeps-signed-docs-2026-12-21.test.js
 *
 * J-052 (Joe 2026-12-21, "Fix all five"): keep signed contracts when a lead
 * is deleted from the bin. The rules already refuse to delete a signed
 * document row, but "Remove" in the Deleted bin hard-deletes the lead, and
 * onLeadDeleted (functions/lead-artifact-cleanup.js) then sweeps every row
 * and Storage file under it, signed contracts included. Now
 * window._permanentDeleteLead checks the lead's documents for a signed row
 * first and keeps the lead in the bin (it resolves the message the bin shows);
 * a failed check resolves
 * false like any failed delete. The bin's Remove says which. Drives the real functions,
 * lifted from their files, against stubs. Synthetic data only.
 *
 * Run: node tests/bin-keeps-signed-docs-2026-12-21.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
function lift(src, marker) {
  const start = src.indexOf(marker);
  if (start < 0) return null;
  const bodyStart = src.indexOf('{', start + marker.length - 1);
  let depth = 0, i = bodyStart;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return i < src.length ? src.slice(start, i + 1) : null;
}
const QUIET = { log() {}, warn() {}, error() {} };

const BOOT = read('docs/pro/js/dashboard-bootstrap.module.js');
const permSrc = lift(BOOT, 'window._permanentDeleteLead = async (id) =>');
const BRIDGE = read('docs/pro/js/crm-portal-bridge.js');
const bridgePerm = lift(BRIDGE, 'async function permanentDeleteLead(id, name)');
ok('both functions lifted', !!permSrc && !!bridgePerm);

// rows: the lead's documents subcollection. The query matches a row whose
// signedAt is set (every signing path stamps it).
function loadPerm(rows, opts) {
  const o = opts || {};
  const calls = { deletes: [], reads: [] };
  const win = {};
  const ctx = vm.createContext({
    window: win, db: {}, console: QUIET, String,
    doc: (db, col, id) => ({ path: col + '/' + id }),
    collection: (db, ...segs) => ({ path: segs.join('/') }),
    where: (f, op, v) => ({ f, op, v }),
    limit: (n) => ({ limit: n }),
    query: (col, w) => ({ col, w }),
    getDocs: async (q) => {
      calls.reads.push(q.col.path);
      if (o.readThrows) { const e = new Error('unavailable'); e.code = 'unavailable'; throw e; }
      const hit = rows.some((r) => (q.w.op === '==' ? r[q.w.f] === q.w.v : r[q.w.f] != null));
      return { empty: !hit };
    },
    deleteDoc: async (ref) => { calls.deletes.push(ref.path); },
  });
  vm.runInContext(permSrc + ';', ctx);
  return { calls, perm: win._permanentDeleteLead };
}

(async () => {
  console.log('\n1. a lead with a signed document stays in the bin');
  {
    const t = loadPerm([{ status: 'sent' }, { status: 'signed', signedAt: 1 }]);
    const r = await t.perm('L1');
    ok('signed contract → resolves the "Kept" message, lead not deleted', /^Kept: it has a signed document/.test(r) && t.calls.deletes.length === 0, JSON.stringify([r, t.calls]));
    ok('...it read the lead\'s own documents', t.calls.reads[0] === 'leads/L1/documents');
  }
  {
    const t = loadPerm([{ source: 'signed_upload', signedAt: 5 }]);
    ok('an older signed upload (signedAt, no status) counts as signed',
      /^Kept/.test(await t.perm('L1')) && t.calls.deletes.length === 0);
  }
  {
    const t = loadPerm([], { readThrows: true });
    ok('the check fails → false (a failed delete), nothing deleted', (await t.perm('L1')) === false && t.calls.deletes.length === 0);
  }
  {
    const t = loadPerm([{ status: 'draft' }, { status: 'sent' }]);
    ok('control: no signed document → deleted as before', (await t.perm('L1')) === true && t.calls.deletes.join() === 'leads/L1');
  }

  console.log('\n2. the bin\'s Remove says why the lead stayed');
  async function press(result) {
    const toasts = [];
    const card = { style: { opacity: '', pointerEvents: '' } };
    const calls = { badge: 0, drawer: 0 };
    const ctx = vm.createContext({
      window: { nbdConfirm: async () => true, _permanentDeleteLead: async () => result },
      console: QUIET,
      document: { getElementById: (id) => (id === 'dc-L1' ? card : null) },
      showToast: (m, k) => toasts.push({ m: String(m), k }),
      refreshTrashBadge: () => { calls.badge++; },
      renderDeletedDrawer: async () => { calls.drawer++; },
    });
    vm.runInContext(bridgePerm + '\n;this.__perm = permanentDeleteLead;', ctx);
    await ctx.__perm('L1', 'Jane');
    return { toasts, card, calls };
  }
  {
    const b = await press('Kept: it has a signed document.');
    ok('kept: says it has a signed document and stays in the bin, no "Permanently deleted"',
      b.toasts.length === 1 && /^Kept: it has a signed document/.test(b.toasts[0].m)
      && !b.toasts.some((t) => /Permanently deleted/.test(t.m)) && b.card.style.opacity === '' && b.calls.drawer === 0,
      JSON.stringify(b.toasts));
  }
  {
    const b = await press(false);
    ok('control: a failed delete still says it is in the Deleted bin',
      b.toasts.length === 1 && /still in the Deleted bin/.test(b.toasts[0].m) && b.calls.badge === 0, JSON.stringify(b.toasts));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
