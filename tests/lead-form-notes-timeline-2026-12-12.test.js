/**
 * tests/lead-form-notes-timeline-2026-12-12.test.js
 *
 * Jo's 2026-12-12 live CRM test, P1: "Add Lead 'Notes' field doesn't save a note."
 *
 * Root cause: the Add/Edit Lead modal's Notes box (#lNotes) was saved only as
 * the plain string lead.notes (crm-leads.js saveLead). The customer page's
 * Notes timeline reads only the top-level `notes` collection
 * (where('leadId','==',id)), so the note was stored but never shown.
 *
 * Fix: after the lead is written, saveLead also adds a `notes` doc
 * { leadId, userId, text, createdAt, createdBy } (the customer page's
 * quickAddNote shape and the rules' create check). lead.notes still saves.
 * Edits add only text appended to the stored lead.notes (the box is prefilled
 * with it), so a re-save never repeats an old note on the timeline.
 *
 * Also P2 "two save buttons ... silently does nothing": a Save tapped while
 * one is already running now toasts "Still saving…" instead of returning
 * without a word.
 *
 * Runs the REAL crm-leads.js in a vm (same harness as
 * tests/lead-drive-link-2026-11-06.test.js). Zero deps.
 * Run: node tests/lead-form-notes-timeline-2026-12-12.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const LEADS_SRC = fs.readFileSync(path.join(ROOT, 'docs/pro/js/crm-leads.js'), 'utf8');
const STAGE_SRC = fs.readFileSync(path.join(ROOT, 'docs/pro/js/stage-write.js'), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

function makeSandbox(opts) {
  const el = (v) => ({ value: v, checked: false, style: {}, textContent: '', innerHTML: '', classList: { add() {}, remove() {} },
    options: [], focus() {}, scrollIntoView() {}, addEventListener() {}, querySelectorAll: () => [] });
  const fields = { lFname: el('Test'), lAddr: el('100 Test St'), lEditId: el(opts.editId || ''), lStage: el('new'),
    lJobType: el('insurance'), lNotes: el(opts.notes || '') };
  const shared = {};
  const document = {
    getElementById: (id) => fields[id] || shared[id] || (shared[id] = el('')),
    querySelector: (sel) => (sel === '#leadModal .msave' ? (shared.__btn = shared.__btn || { disabled: false, textContent: 'Save lead' }) : null),
    querySelectorAll: () => [], addEventListener() {}, dispatchEvent() {},
  };
  const rec = { saved: [], added: [], toasts: [] };
  let release = null;
  const win = {
    db: {}, updateDoc: async () => {}, deleteDoc() {}, getDoc() {}, getDocs() {}, where() {}, orderBy() {}, query() {},
    doc: (db, col, id) => col + '/' + id, collection: (db, name) => name,
    addDoc: async (colName, data) => { rec.added.push({ col: colName, data }); return { id: 'n1' }; },
    serverTimestamp: () => 'TS', arrayUnion: (x) => ({ arrayUnion: x }),
    runTransaction: async (db, fn) => fn({ get: async () => ({ exists: () => true, data: () => ({ stage: 'new' }) }), update() {} }),
    stageRole: () => 'active', normalizeStage: (s) => s, missingRequiredFields: () => [], requiredFieldLabel: (f) => f,
    _leads: opts.editId ? [Object.assign({ id: opts.editId, stage: 'new', jobType: 'insurance' }, opts.stored || {})] : [],
    auth: { currentUser: { uid: 'uid-rep', email: 'rep@example.test' } },
    _currentUser: { email: 'rep@example.test' },
    _saveLead: async (d) => {
      rec.saved.push(d);
      if (opts.hold) await new Promise((r) => { release = r; });
      return opts.saveReturns !== undefined ? opts.saveReturns : (d.id || 'new-lead-1');
    },
  };
  const sandbox = { window: win, document, console: { log() {}, warn() {}, error() {} }, setTimeout: () => 0, clearTimeout() {},
    CustomEvent: function () {}, showToast: (m, t) => rec.toasts.push({ m, t }) };
  vm.createContext(sandbox);
  vm.runInContext(STAGE_SRC.replace(/^export\s+/gm, '') + '\nglobalThis.__stageWrite = { commitStageChange };', sandbox);
  vm.runInContext(LEADS_SRC.split("import('./stage-write.js')").join('Promise.resolve(globalThis.__stageWrite)'), sandbox);
  return { sandbox, rec, release: () => release && release() };
}
const notesDocs = (rec) => rec.added.filter((a) => a.col === 'notes');

(async () => {
  console.log('1. A NEW lead with Notes puts the note on the customer timeline');
  {
    const s = makeSandbox({ notes: '  Gate code is at the side door. Roof is ~15 yrs.  ' });
    await s.sandbox.saveLead();
    ok('the lead saved (positive control)', s.rec.saved.length === 1 && s.rec.saved[0].firstName === 'Test');
    ok('lead.notes is still saved, trimmed', s.rec.saved[0].notes === 'Gate code is at the side door. Roof is ~15 yrs.');
    const n = notesDocs(s.rec);
    ok('exactly one `notes` doc is written', n.length === 1, JSON.stringify(s.rec.added));
    const d = (n[0] || {}).data || {};
    ok('…on the new lead id, by the signed-in rep (the rules\' create check)', d.leadId === 'new-lead-1' && d.userId === 'uid-rep', JSON.stringify(d));
    ok('…with the text, a server timestamp and the author', d.text === 'Gate code is at the side door. Roof is ~15 yrs.' && d.createdAt === 'TS' && d.createdBy === 'rep@example.test');
  }
  {
    const s = makeSandbox({ notes: '   ' });
    await s.sandbox.saveLead();
    ok('a blank Notes box writes no note', s.rec.saved.length === 1 && notesDocs(s.rec).length === 0);
  }
  {
    const s = makeSandbox({ notes: 'Note on a duplicate', saveReturns: null });
    await s.sandbox.saveLead();
    ok('no note when the lead itself was not written (dedup / plan cap)', notesDocs(s.rec).length === 0);
  }

  console.log('2. Edits never repeat an old note');
  {
    const s = makeSandbox({ editId: 'lead-9', stored: { notes: 'Old note' }, notes: 'Old note' });
    await s.sandbox.saveLead();
    ok('an edit with the notes unchanged writes no timeline note', s.rec.saved.length === 1 && notesDocs(s.rec).length === 0);
  }
  {
    const s = makeSandbox({ editId: 'lead-9', stored: { notes: 'Old note' }, notes: 'Old note\nCalled back, wants Friday.' });
    await s.sandbox.saveLead();
    const n = notesDocs(s.rec);
    ok('text added after the stored note goes on the timeline, alone', n.length === 1 && n[0].data.text === 'Called back, wants Friday.' && n[0].data.leadId === 'lead-9', JSON.stringify(n));
  }
  {
    const s = makeSandbox({ editId: 'lead-9', stored: {}, notes: 'First note on an old lead' });
    await s.sandbox.saveLead();
    const n = notesDocs(s.rec);
    ok('a note typed on a lead that had none goes on the timeline', n.length === 1 && n[0].data.text === 'First note on an old lead');
  }
  {
    const s = makeSandbox({ editId: 'lead-9', stored: { notes: 'Old note' }, notes: 'Rewritten entirely' });
    await s.sandbox.saveLead();
    ok('a rewritten note is saved on the lead but not posted again', s.rec.saved[0].notes === 'Rewritten entirely' && notesDocs(s.rec).length === 0);
  }

  console.log('3. A second Save while one runs says so');
  {
    const s = makeSandbox({ notes: '', hold: true });
    const first = s.sandbox.saveLead();
    await new Promise((r) => setImmediate(r));
    await s.sandbox.saveLead();
    ok('the second tap writes nothing', s.rec.saved.length === 1);
    ok('…and toasts "Still saving…"', s.rec.toasts.some((t) => /still saving/i.test(t.m)), JSON.stringify(s.rec.toasts));
    s.release();
    await first;
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
