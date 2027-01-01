/**
 * tests/crm-photos-2026-12-14.test.js — customer-page photos (J-021, P3).
 *
 * The NBD-9417 live test (Dec 14) hit three photo problems on the customer page:
 *   Bug 2  picking more than 25 photos kept the first 25 and dropped the rest
 *          behind one easy-to-miss toast (the cap existed because every staged
 *          photo was read whole into a data: URL for its thumbnail).
 *   Bug 3  uploads ran one photo at a time, and nothing warned before leaving
 *          the page mid-batch; the modal gave no hint it could be put away.
 *   Bug 4  there was no way to choose Before / During / After at upload, so
 *          every photo showed under During.
 *
 * Runs the real photo-upload section of customer-bootstrap.module.js in a vm
 * (the window is the vm's global, like the browser) with a fake
 * uploadSinglePhoto, and reads customer.html for the picker markup.
 * Zero deps. Run: node tests/crm-photos-2026-12-14.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '  -- ' + String(detail).slice(0, 300) : '')); }
}

const K = require('./lib/src-kit');
const BOOT = read('docs/pro/js/customer-bootstrap.module.js');
const HTML = read('docs/pro/customer.html');
const PAGE = K.parseTags(HTML);
const CSS_RULES = K.cssRules(read('docs/pro/css/customer-bootstrap.css'));

// The upload system, from its banner to the real uploadSinglePhoto (which we
// replace with a fake), plus the one helper it calls from earlier in the file.
const START = BOOT.indexOf('// PHOTO UPLOAD SYSTEM');
const END = BOOT.indexOf('function holdPickedPhoto(item)');
const SECTION = START >= 0 && END > START ? BOOT.slice(BOOT.lastIndexOf('\n', START - 1), END) : '';
const CB_NOTIFY = (() => { const i = BOOT.indexOf('function _cbNotify(msg, kind) {'); const j = BOOT.indexOf('\n}\n', i); return i < 0 || j < 0 ? '' : BOOT.slice(i, j + 3); })();
ok('control: the photo upload section is found', SECTION.length > 5000, SECTION.length);
ok('control: _cbNotify is found', CB_NOTIFY.length > 80, CB_NOTIFY.length);

function makeEl(attrs) {
  const a = Object.assign({}, attrs || {});
  const classes = new Set((a.class || '').split(/\s+/).filter(Boolean));
  return {
    style: {}, hidden: false, textContent: '', innerHTML: '', value: '', dataset: {},
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), toggle: (c, on) => { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); } },
    getAttribute: (k) => (k in a ? a[k] : null),
    setAttribute: (k, v) => { a[k] = String(v); },
    _classes: classes,
  };
}

function sandbox(opts) {
  opts = opts || {};
  const toasts = [], listeners = {}, revoked = [];
  let urlN = 0;
  const phaseBtns = ['Before', 'During', 'After', 'Sort later'].map((p) => makeEl({ 'data-arg': p, class: 'upload-phase-btn' }));
  const picker = Object.assign(makeEl({}), { querySelectorAll: () => phaseBtns });
  const els = { uploadPhasePicker: picker, uploadBgHint: Object.assign(makeEl({}), { hidden: true }) };
  const win = {
    console: { log() {}, warn() {}, error() {} },
    Promise, Array, Error, Date, String, Number, Object, Math, Set, Map, JSON, setTimeout, clearTimeout,
    URL: { createObjectURL: () => 'blob:test/' + (++urlN), revokeObjectURL: (u) => revoked.push(u) },
    FileReader: function () { throw new Error('FileReader must not be needed when createObjectURL exists'); },
    document: { getElementById: (id) => els[id] || null, documentElement: { style: { setProperty() {}, removeProperty() {} } }, querySelectorAll: () => [] },
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
    removeEventListener: (t, f) => { listeners[t] = (listeners[t] || []).filter((g) => g !== f); },
    showToast: (m, k) => toasts.push([String(m), k]),
    nbdModal: { open() {}, close() {} },
    _customerId: 'L1',
    auth: { currentUser: { uid: 'u1' } },
  };
  Object.assign(win, opts.win || {});
  win.window = win;
  vm.createContext(win);
  const fake = '\nasync function uploadSinglePhoto(item, index) { return window.__fakeUpload(item, index); }\n'
    + 'async function holdPickedPhoto(item) { if (window.__fakeHold) return window.__fakeHold(item); }\n'
    + 'async function loadAllCustomerPhotos() {}\n';
  vm.runInContext(CB_NOTIFY + SECTION + fake, win, { filename: 'customer-bootstrap.module.js(photo section)' });
  return { win, toasts, listeners, revoked, phaseBtns, els };
}

const files = (n, size) => Array.from({ length: n }, (_, i) => ({ name: 'p' + i + '.jpg', type: 'image/jpeg', size: size || 2 * 1024 * 1024 }));

(async () => {
  console.log('\nBUG 2 — no silent 25-photo cap');
  {
    const S = sandbox();
    S.win.isSupportedImageFile = () => true;
    vm.runInContext('addFilesToQueue(__f);', Object.assign(S.win, { __f: files(60) }));
    ok('all 60 picked photos are queued (was: first 25 kept)', S.win._uploadQueue.length === 60, S.win._uploadQueue.length);
    ok('no "Only the first 25" notice', !S.toasts.some(([m]) => /Only the first/.test(m)), JSON.stringify(S.toasts));
    ok('thumbnails are object URLs, not whole-file data: URLs', S.win._uploadQueue.every((it) => /^blob:/.test(it.preview)));
    vm.runInContext('window.removeFromQueue(0);', S.win);
    ok('removing a staged photo releases its thumbnail URL', S.revoked.length === 1 && S.win._uploadQueue.length === 59, JSON.stringify(S.revoked));
    vm.runInContext('_resetUploadQueue();', S.win);
    ok('clearing the queue releases every thumbnail URL', S.revoked.length === 60, S.revoked.length);
  }
  {
    // The old engine path (no createObjectURL) still queues through FileReader.
    const S = sandbox({ win: {
      URL: {},
      FileReader: function () { this.readAsDataURL = () => { setTimeout(() => this.onload({ target: { result: 'data:image/jpeg;base64,/9g=' } }), 0); }; },
    } });
    S.win.isSupportedImageFile = () => true;
    vm.runInContext('addFilesToQueue(__f);', Object.assign(S.win, { __f: files(30) }));
    await new Promise((r) => setTimeout(r, 20));
    ok('control: without createObjectURL all 30 still queue (FileReader fallback)', S.win._uploadQueue.length === 30, S.win._uploadQueue.length);
  }
  {
    const S = sandbox();
    S.win.isSupportedImageFile = () => true;
    vm.runInContext('addFilesToQueue(__f);', Object.assign(S.win, { __f: files(3, 20 * 1024 * 1024).concat(files(2)) }));
    ok('control: the per-file 15 MB limit still applies, and says which file', S.win._uploadQueue.length === 2 && S.toasts.filter(([m]) => /too large/.test(m)).length === 3, JSON.stringify(S.toasts));
  }
  {
    // The upload modal's rendered text (parsed, tags dropped), not the file's spelling.
    const modal = PAGE.byId('uploadModal');
    const said = modal ? modal.text.replace(/\s+/g, ' ') : '';
    ok('control: the upload modal\'s text is read (it states the per-file limit)', /15 MB per file/.test(said), said.slice(0, 200));
    ok('the upload modal no longer promises "25 per batch"', !/\b25\b[^.•]*\bbatch\b/i.test(said), said.slice(0, 200));
  }

  console.log('\nBUG 3 — uploads run a few at a time, the page warns before leaving mid-batch');
  {
    const S = sandbox();
    S.win.isSupportedImageFile = () => true;
    vm.runInContext('addFilesToQueue(__f);', Object.assign(S.win, { __f: files(8) }));
    let live = 0, peak = 0, order = [];
    const gates = [];
    S.win.__fakeUpload = (item, i) => new Promise((resolve) => {
      live++; peak = Math.max(peak, live); order.push(i);
      gates.push(() => { live--; resolve(); });
    });
    const run = vm.runInContext('window.uploadPhotos()', S.win);
    await new Promise((r) => setTimeout(r, 0));
    ok('three photos start at once (was: one)', live === 3 && peak === 3, live + '/' + peak);
    const bu = (S.listeners.beforeunload || []);
    ok('a beforeunload guard is on while the batch runs', bu.length === 1);
    if (bu.length) {
      const ev = { returnValue: undefined, preventDefault() { this.prevented = true; } };
      bu[0](ev);
      ok('...and it asks the browser to confirm leaving', ev.prevented === true && ev.returnValue === '', JSON.stringify(ev));
    }
    // A photo added mid-batch joins it.
    vm.runInContext('addFilesToQueue(__f2);', Object.assign(S.win, { __f2: files(1) }));
    while (gates.length) { gates.shift()(); await new Promise((r) => setTimeout(r, 0)); }
    await run;
    ok('every photo was sent exactly once, including the one added mid-batch', order.length === 9 && new Set(order).size === 9, JSON.stringify(order));
    ok('never more than three in flight', peak === 3, peak);
    ok('the toast counts all nine', S.toasts.some(([m]) => m === '✓ Uploaded 9 photos'), JSON.stringify(S.toasts));
    ok('the beforeunload guard is off once the batch ends', (S.listeners.beforeunload || []).length === 0);
  }
  {
    const S = sandbox();
    S.win.isSupportedImageFile = () => true;
    vm.runInContext('addFilesToQueue(__f);', Object.assign(S.win, { __f: files(5) }));
    S.win.__fakeUpload = async (item, i) => { if (i === 1) throw Object.assign(new Error('x'), { code: 'storage/unauthorized' }); };
    await vm.runInContext('window.uploadPhotos()', S.win);
    ok('one failure is that photo\'s alone: 4 of 5 saved, the toast says so', S.toasts.some(([m]) => /^Uploaded 4 of 5 photos — 1 failed \(permission denied\)$/.test(m)), JSON.stringify(S.toasts));
    ok('the guard is off after a batch with a failure too', (S.listeners.beforeunload || []).length === 0);
  }
  {
    // 2026-12-29: held first, all of them; then what stays on the phone is said once, and the modal closes.
    const S = sandbox({ win: { PhotoEngine: { pickedMessage: (r) => ({ text: JSON.stringify([r.sent, r.held, r.failed]), kind: 'info' }), flushUploadQueue() {} } } });
    S.win.isSupportedImageFile = () => true;
    vm.runInContext('addFilesToQueue(__f);', Object.assign(S.win, { __f: files(4) }));
    const log = [];
    S.win.__fakeHold = async (it) => { log.push('hold'); };
    S.win.__fakeUpload = async (it, i) => { log.push('send'); return i > 1 ? { held: true, durable: true } : {}; };
    await vm.runInContext('window.uploadPhotos()', S.win);
    ok('every photo is held before the first is sent', log.join() === 'hold,hold,hold,hold,send,send,send,send', log.join());
    ok('two sent and two kept on the phone: one toast says so', S.toasts.length === 1 && S.toasts[0][0] === '[2,2,0]', JSON.stringify(S.toasts));
    ok('kept photos are not left in the modal to be picked again', S.win._uploadQueue.length === 0, S.win._uploadQueue.length);
  }
  {
    const S = sandbox({ win: { NBD_PHOTO_UPLOAD_CONCURRENCY: 1 } });
    S.win.isSupportedImageFile = () => true;
    vm.runInContext('addFilesToQueue(__f);', Object.assign(S.win, { __f: files(4) }));
    let live = 0, peak = 0;
    S.win.__fakeUpload = async () => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 1)); live--; };
    await vm.runInContext('window.uploadPhotos()', S.win);
    ok('control: the concurrency can be set to 1 (the e2e rig holds one photo in flight)', peak === 1, peak);
  }
  {
    const S = sandbox();
    vm.runInContext('_setPhotoUploadBusy(true);', S.win);
    const on = S.els.uploadBgHint.hidden === false;
    vm.runInContext('_setPhotoUploadBusy(false);', S.win);
    ok('while busy the modal says it can be closed (hint shown, then hidden)', on && S.els.uploadBgHint.hidden === true);
  }
  {
    const hint = PAGE.byId('uploadBgHint');
    ok('customer.html carries the background hint, hidden by default, inside the upload modal',
      !!hint && hint.has('hidden') && !!PAGE.byId('uploadModal') && PAGE.byId('uploadModal').contains(hint));
  }

  console.log('\nBUG 4 — choose the phase at upload');
  {
    const picker = PAGE.byId('uploadPhasePicker');
    ok('the upload modal has a phase picker', !!picker);
    // The buttons are built by setUploadPhase (customer.html size budget):
    // an empty picker gets one setUploadPhase button per phase, once.
    const built = [];
    const S0 = sandbox();
    Object.assign(S0.els.uploadPhasePicker, { querySelectorAll: () => built.slice(), appendChild: (e) => built.push(e) });
    S0.win.document.createElement = () => makeEl({});
    vm.runInContext('window.setUploadPhase("During"); window.setUploadPhase("After");', S0.win);
    const phases = built.map((b) => (b.getAttribute('data-action') === 'setUploadPhase' ? b.getAttribute('data-arg') : '?'));
    ok('...with Before, During, After and Sort later, each a setUploadPhase button', phases.join() === 'Before,During,After,Sort later', phases.join());
    ok('...built once, with After pressed', built.length === 4 && built.map((b) => b.getAttribute('aria-pressed')).join() === 'false,false,true,false');
    ok('...and no inline style', !!picker && !picker.has('style') && picker.$$('[style]').length === 0);
    ok('the picker sits inside the upload modal', !!picker && !!PAGE.byId('uploadModal') && PAGE.byId('uploadModal').contains(picker));
    // A rule in customer-bootstrap.css whose selector targets the .upload-phase-btn class and sets something.
    const btnRules = CSS_RULES.filter((r) => r.selectors.some((s) => s.split(/[\s>+~]+/).some((c) => c.split(/(?=[.#:[])/).indexOf('.upload-phase-btn') !== -1)));
    ok('its styles live in customer-bootstrap.css', btnRules.some((r) => Object.keys(r.decls).length > 0), btnRules.map((r) => r.selectors.join()).join(' | '));
  }
  {
    const S = sandbox({ win: { _photoFilter: 'After', nbdModal: { open() {}, close() {} } } });
    vm.runInContext('window.openUploadModal();', S.win);
    ok('opening the modal on the After tab picks After', S.win._uploadPhase === 'After', S.win._uploadPhase);
    ok('...and marks that button pressed', S.phaseBtns.map((b) => b.getAttribute('aria-pressed')).join() === 'false,false,true,false');
    S.win._photoFilter = 'all';
    vm.runInContext('window.openUploadModal();', S.win);
    ok('opening it on All with a stage nobody knows picks During', S.win._uploadPhase === 'During', S.win._uploadPhase);
    // J-135 A9 (2026-12-30): the job's stage picks it, by the camera's own stage list.
    const engine = fs.readFileSync(path.join(ROOT, 'docs/pro/js/photo-engine.js'), 'utf8').replace(/\r\n/g, '\n');
    const table = engine.slice(engine.indexOf('const _PHASE_DURING ='), engine.indexOf('/** The phase a rep\'s TAGS name'));
    const phaseForStage = vm.runInNewContext(table + ';phaseForStage');
    const byStage = (stage) => { S.win._currentLead = { stage }; vm.runInContext('window.openUploadModal();', S.win); return S.win._uploadPhase; };
    S.win.PhotoEngine = { _capture: { phaseForStage } };
    ok('a new lead starts on Before, an install under way on During, a finished job on After',
      [byStage('new'), byStage('New Lead'), byStage('install_in_progress'), byStage('install_complete')].join() === 'Before,Before,During,After');
    // First open of the page: the photo tools are still loading.
    let land;
    S.win.PhotoEngine = undefined;
    S.win.ScriptLoader = { loadBundle: () => new Promise((r) => { land = () => { S.win.PhotoEngine = { _capture: { phaseForStage } }; r(); }; }) };
    byStage('new'); land(); await new Promise((r) => setTimeout(r, 5));
    ok('...also when the photo tools finish loading after the box opened', S.win._uploadPhase === 'Before', S.win._uploadPhase);
    S.win.PhotoEngine = undefined;
    byStage('new'); vm.runInContext('window.setUploadPhase("After");', S.win); land(); await new Promise((r) => setTimeout(r, 5));
    ok('...and never over a phase the person tapped meanwhile', S.win._uploadPhase === 'After', S.win._uploadPhase);
    delete S.win.ScriptLoader; delete S.win._currentLead;
    // Photos handed straight to the file box, without openUploadModal: the picker used to stay empty.
    {
      const drawn = [], T = sandbox({ win: { _uploadPhase: '', _currentLead: { stage: 'new' }, PhotoEngine: { _capture: { phaseForStage } }, nbdModal: { open() {}, close() {} } } });
      Object.assign(T.els.uploadPhasePicker, { querySelectorAll: () => drawn.slice(), appendChild: (e) => drawn.push(e) });
      T.win.document.createElement = () => makeEl({});
      T.win.document.querySelector = (q) => (q === '#uploadPhasePicker button' ? drawn[0] || null : null);
      T.els.uploadModal = { classList: { contains: () => false } };
      T.win.isSupportedImageFile = () => true;
      vm.runInContext('addFilesToQueue(__f);', Object.assign(T.win, { __f: files(1) }));
      ok('photos dropped into a closed box open it with the phase buttons drawn, on Before', drawn.length === 4 && T.win._uploadPhase === 'Before', drawn.length + ' ' + T.win._uploadPhase);
    }
    vm.runInContext('window.setUploadPhase("Before");', S.win);
    ok('tapping Before picks Before', S.win._uploadPhase === 'Before' && S.phaseBtns[0].getAttribute('aria-pressed') === 'true');
    vm.runInContext('window.setUploadPhase("Bogus");', S.win);
    ok('an unknown phase is ignored', S.win._uploadPhase === 'Before');

    S.win.isSupportedImageFile = () => true;
    vm.runInContext('addFilesToQueue(__f);', Object.assign(S.win, { __f: files(2) }));
    const seen = [];
    S.win.__fakeUpload = async (item) => { seen.push(item.phase); };
    await vm.runInContext('window.uploadPhotos()', S.win);
    ok('each photo carries the chosen phase into its upload', seen.join() === 'Before,Before', seen.join());

    // Sort later (Joe, 2026-12-14): the batch goes up with no phase, so Review & Sort lists it as unsorted.
    vm.runInContext('window.openUploadModal();', S.win);
    vm.runInContext('window.setUploadPhase("Sort later");', S.win);
    ok('tapping Sort later picks no phase and marks only that button pressed',
      !S.win._uploadPhase && S.phaseBtns.map((b) => b.getAttribute('aria-pressed')).join() === 'false,false,false,true',
      String(S.win._uploadPhase) + ' ' + S.phaseBtns.map((b) => b.getAttribute('aria-pressed')).join());
    vm.runInContext('addFilesToQueue(__f);', Object.assign(S.win, { __f: files(2) }));
    const later = [];
    S.win.__fakeUpload = async (item) => { later.push(item.phase); };
    await vm.runInContext('window.uploadPhotos()', S.win);
    ok('...and each photo goes up with no phase (null), not During', later.length === 2 && later.every((v) => v === null), JSON.stringify(later));
  }
  {
    // The photo carries the item's phase and the page's job: the real functions, over a stub engine.
    // (What the engine writes from them is run in tests/offline-photos-2026-12-29.test.js.)
    const UPLOAD_ONE = ['holdPickedPhoto', 'uploadSinglePhoto'].map((n) => K.sliceFn(BOOT, n, { unique: true })).join('\n');
    ok('control: the real picker functions are found', /holdPicked/.test(UPLOAD_ONE) && /sendPicked/.test(UPLOAD_ONE), UPLOAD_ONE.length);
    const writeDoc = async (itemPhase, pagePhase, page) => {
      const docs = [];
      const ctx = K.loadInVm(['upload-one'], Object.assign({
        _customerId: 'L1', _uploadPhase: pagePhase,
        PhotoEngine: { holdPicked: async (_lead, _file, o) => { docs.push(Object.assign({ phase: o.phase }, o.fields)); return {}; }, sendPicked: async () => ({}) },
      }, page || {}), { src: { 'upload-one': UPLOAD_ONE + '\nwindow.__uploadOne = uploadSinglePhoto;' } });
      await ctx.__uploadOne({ file: { name: 'a.jpg', size: 10, type: 'image/jpeg' }, phase: itemPhase }, 0);
      return docs;
    };
    const picked = await writeDoc('After', 'Before');
    const fromModal = await writeDoc(undefined, 'Before');
    const none = await writeDoc(undefined, undefined);
    const otherJob = await writeDoc('After', null, { _focusJobId: 'j2' });
    ok('on another job\'s page the photo names that job; otherwise the server files it (2026-12-29)', otherJob[0].jobId === 'j2' && !('jobId' in none[0]));
    ok('the photo carries the chosen phase (the item\'s, then the modal\'s, null only when none was chosen)',
      picked.length === 1 && picked[0].phase === 'After' && fromModal[0].phase === 'Before' && none[0].phase === null,
      JSON.stringify([picked, fromModal, none].map((d) => d[0] && d[0].phase)));
  }
  {
    // Changing it after: the Edit Photo popup (tap a photo) and the bulk bar.
    // The real showPhotoActions, run with a recording document; its popup markup is then parsed.
    const SHOW_ACTIONS = K.sliceFn(read('docs/pro/js/customer-tasks-ui.js'), 'showPhotoActions', { unique: true });
    const made = [];
    const mkNode = () => {
      const n = { style: {}, innerHTML: '', children: [], setAttribute() {}, addEventListener() {}, querySelector: () => null };
      n.appendChild = (c) => { n.children.push(c); return c; };
      made.push(n);
      return n;
    };
    const popupCtx = K.loadInVm(['show-photo-actions'], {
      console, _allPhotos: [{ id: 'ph1', phase: 'During', url: 'https://storage.test/p.jpg' }],
      document: { getElementById: () => null, createElement: mkNode, body: { appendChild() {} }, activeElement: null },
      nbdEscFn: () => (s) => String(s), _dmgOptions: () => [], _dmgNorm: (s) => s, _closePhotoActionPopup() {},
    }, { src: { 'show-photo-actions': SHOW_ACTIONS || '' } });
    popupCtx.showPhotoActions(0);
    const card = made.map((n) => K.parseTags(n.innerHTML)).find((d) => d.byId('qePhaseButtons'));
    const quickPhases = card ? card.byId('qePhaseButtons').$$('button[data-action=quickSetPhase]').map((b) => b.attrs['data-arg']) : [];
    ok('the Edit Photo popup offers Before / During / After (quickSetPhase)', quickPhases.join() === 'Before,During,After', quickPhases.join() || made.length);
    const bulk = PAGE.byId('nbdBulkPhase');
    ok('the bulk bar can set the phase of selected photos', !!bulk && bulk.tag === 'select' && bulk.attrs['data-arg'] === 'phase' && !!bulk.attrs['data-change-action'], bulk && bulk.attrs);
    const rules = read('firestore.rules');
    const m = /match \/photos\/\{photoId\} \{[\s\S]*?allow update: if ([\s\S]*?);/.exec(rules);
    ok('firestore.rules lets the photo\'s owner update it (phase is not frozen)', !!m && /isOwner\(resource\.data\.userId\)/.test(m[1]) && !/'phase'/.test(m[1]), m && m[1]);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('  ✗ harness threw — ' + (e && e.stack)); process.exit(1); });
