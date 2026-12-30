#!/usr/bin/env node
/*
 * job-photo-lists-2026-12-29.test.js: the six job photo lists (flag jobPhotoLists; plan 4.4 and ADD-47): their words,
 * which one a job gets, what is saved on the job, skipping with a reason, the company's own version and who may
 * change it, the example picture, what is still uploading, and what a report prints. The real files run in a vm over
 * a small DOM; every job, photo and person is made up. The roof check rules keep their own suite,
 * roof-check-photos-2026-12-28.test.js. Run: node tests/job-photo-lists-2026-12-29.test.js
 */
'use strict';
const vm = require('vm');
const { read, suite, makeDom, fire, click, sliceFn } = require('./lib/src-kit');
const { ok, section, done } = suite('Job photo lists');
const D = require('../docs/pro/js/photo-lists-data.js');
const JS = 'docs/pro/js/';
const tick = async (n) => { for (let i = 0; i < (n || 4); i++) await new Promise((r) => setImmediate(r)); };

section('The six lists');
ok('roof check, full roof, repair, gutters, siding, storm', D.LISTS.map((l) => l.name).join() === 'Roof check,Full roof,Repair,Gutters,Siding,Storm');
ok('every shot is stored whole: nothing is cut or dropped by the save check', D.LISTS.every((l) => { const c = D.cleanShots(l.shots); return c.length === l.shots.length && c.every((s, i) => ['id', 'label', 'tip', 'group', 'need', 'must', 'when'].every((k) => s[k] === l.shots[i][k])); }));
ok('each shot has a name, a one-line tip and at least one must-have per list', D.LISTS.every((l) => l.shots.some((s) => s.must) && l.shots.every((s) => s.label && /\.$/.test(s.tip) && s.tip.length < 110)));
const words = JSON.stringify(D.LISTS.map((l) => l.shots));
ok('no shot or tip names a cause, an insurance word, a price or an inspection, or says matching', !/\b(damage\w*|hail|wind|storm|claim\w*|insur\w*|adjuster|warrant\w*|match\w*|inspect\w*|certif\w*|approved)\b|\$/i.test(words), (words.match(/\b(damage\w*|hail|wind|storm|claim\w*|insur\w*|adjuster|warrant\w*|match\w*|inspect\w*)\b/gi) || []).join());
ok('no manufacturer or program is named', !/\b(TAMKO|GAF|IKO|RSA|HailGuard|Timberline)\b/i.test(read(JS + 'photo-lists-data.js')));
const used = {}; let clash = '';
D.LISTS.forEach((l) => l.shots.forEach((s) => { if (used[s.id] && used[s.id] !== s.label) clash = s.id; used[s.id] = s.label; }));
ok('a tag means the same shot on every list', !clash, clash);
ok('a shot before and the one after never tick each other', !D.shows({ tags: ['roof_before', 'before'], location: 'Old roof, each slope' }, 'slopes_after') && !D.shows({ tags: ['spot_wide', 'before'], location: 'Repair area' }, 'spot_done_wide'));

section('Which list a job gets');
const auto = (l, t) => D.autoList(l, t);
ok('a lead: the roof check, whatever the trade', ['new', 'contacted', 'inspected', 'estimate_sent_cash', ''].every((stage) => auto({ stage, trades: ['gutters'] }) === 'roof_check') && auto(null) === 'roof_check');
ok('a claim is in: the storm list, until the job is signed', auto({ stage: 'claim_filed' }) === 'storm' && auto({ stage: 'contract_signed', jobType: 'insurance' }) === 'roof');
ok('signed, by the trade', auto({ stage: 'job_created', trades: ['gutters'] }) === 'gutters' && auto({ stage: 'job_created', trades: ['siding', 'gutters'] }) === 'siding' && auto({ _stageKey: 'contract_signed', stage: 'x', trades: ['roofing', 'siding'] }) === 'roof' && auto({ stage: 'contract_signed', trades: ['windows_doors'] }) === 'repair');
ok('signed, by the work', auto({ stage: 'contract_signed', workType: 'repair', trades: ['roofing'] }) === 'repair' && auto({ stage: 'contract_signed', workType: 'emergency_tarp' }) === 'storm' && auto({ stage: 'closed', workType: 'roof_check' }) === 'roof_check' && auto({ stage: 'warranty_claim', trades: ['roofing'] }) === 'repair');
ok('signed, by the template on the estimate when no Work Type is set', auto({ stage: 'contract_signed', trades: ['roofing'] }, ['jt_rr_pipe_boot_1']) === 'repair' && auto({ stage: 'contract_signed' }, ['jt_gi_k5_seamless_full']) === 'gutters' && auto({ stage: 'contract_signed' }, ['jt_ex_siding_whole_house']) === 'siding' && auto({ stage: 'contract_signed' }, ['jt_gi_downspout_only', 'jt_fr_asphalt_best']) === 'roof' && auto({ stage: 'contract_signed' }, ['jt_se_emergency_tarp']) === 'storm');
ok('older jobs, by their job type', auto({ stage: 'contract_signed', jobType: 'service' }) === 'repair' && auto({ stage: 'contract_signed', subType: 'repair' }) === 'repair' && auto({ stage: 'contract_signed', jobType: 'cash' }) === 'roof');
const box = { window: {} }; vm.runInNewContext(read(JS + 'job-templates-data.js'), box);
const T = Object.values(box.window).find((v) => Array.isArray(v) && v[0] && v[0].id);
ok('every template the app ships lands on a list or on none, and the full roofs on full roof', T.length > 60 && T.filter((t) => /^jt_fr_/.test(t.id)).every((t) => auto({ stage: 'contract_signed' }, [t.id]) === 'roof'));

section('Editing the shots');
const roof = D.cleanShots(D.shotsOf('roof'));
ok('a new shot goes last, in the last part, with a readable tag', (() => { const s = D.addShot(roof, '  Copper  cap ').slice(-1)[0]; return s.id === 'copper_cap' && s.label === 'Copper cap' && s.group === 'After' && s.when === 'after' && s.must; })());
ok('a new shot never takes a tag that already means something', D.newId('Ridge', []) === 'ridge_shot' && D.newId('Before', []) === 'before_shot' && D.newId('Hail', []) === 'hail_shot' && D.newId('Copper cap', [{ id: 'copper_cap' }]) === 'copper_cap_2' && D.newId('¿?', []) === 'shot');
ok('no name, no shot; and the list has a limit', D.addShot(roof, '  ') === roof && D.addShot(Array(40).fill(roof[0]), 'x').length === 40);
const at = roof.findIndex((s) => s.group === 'During'), up = D.moveShot(roof, at, -1);
ok('moving past the edge of a part joins that part first, then moves', up[at].group === 'Before' && up[at].when === 'before' && up[at].id === roof[at].id && D.moveShot(up, at, -1)[at - 1].id === roof[at].id && D.moveShot(roof, 0, -1) === roof);
ok('junk from the database is refused', D.cleanShots([{ id: 'x"><b', label: 'a' }, { id: 'a', label: '' }, null, { id: 'ok', label: 'Fine', need: 99, when: 'x', pic: 'data:image/svg+xml;base64,AAAA' }, { id: 'ok', label: 'Twice' }], true).map((s) => [s.id, s.need, s.when, s.pic].join()).join() === 'ok,9,,');

section('What is missing, and what a report prints');
const small = [{ id: 'aa', label: 'One', group: 'G', need: 1, no: 'Not on this job' }, { id: 'bb', label: 'Two', group: 'G', need: 2, must: false, no: '' }, { id: 'cc', label: 'Three', group: 'G', need: 1, no: '' }];
let v = D.build({}, {}, small);
ok('a shot that is not a must-have is never missing', v.total === 2 && v.missing.map((r) => r.id).join() === 'aa,cc' && D.statusOf(v.rows[1]) === 'Optional');
ok('it still counts once it is taken', D.build({ bb: 2 }, {}, small).total === 3 && D.build({ bb: 2 }, {}, small).done === 1);
v = D.build({}, { skip: { aa: true, cc: true }, why: { cc: 'Dog in the yard' } }, small);
ok('skipped: the reason shows, and it leaves the count', v.total === 0 && D.statusOf(v.rows[2]) === 'Skipped: Dog in the yard' && D.statusOf(v.rows[0]) === 'Not on this job');
const lead = { stage: 'contract_signed', activeJobId: 'j2', roofCheckList: { at: 'x', skip: { attic: true, hip: true, ridge: true }, why: { attic: 'Hatch painted shut', ridge: 'Too steep' } },
  photoLists: { j1: { gutters: { shots: small, skip: { aa: true }, why: { aa: 'Other job' } } }, j2: { gutters: { shots: small, skip: { cc: true }, why: { cc: 'Owner asked us not to' } } } } };
ok('a report gets the shots skipped with a reason on this job, and only those', JSON.stringify(D.notTaken(lead, [{ tags: ['ridge'] }])) === '[{"shot":"Attic","why":"Hatch painted shut"},{"shot":"Three","why":"Owner asked us not to"}]', JSON.stringify(D.notTaken(lead, [])));
ok('the roof check report gets the roof check only', D.notTaken(lead, [], 'roof_check').map((r) => r.shot).join() === 'Ridge,Attic');
ok('a skip from the first switch has no reason, so nothing prints', !D.notTaken({ roofCheckList: { at: 'x', skip: { hip: true } } }, []).length && !D.notTaken({}, []).length && !D.notTaken(null, null).length);
const CW = require('../docs/pro/js/claim-wording-filter.js');
ok('the reasons offered pass the wording filter untouched', D.LISTS.every((l) => l.shots.every((s) => D.reasonsFor(s).concat(s.label).every((r) => CW.cleanText(r) === r))));
const REPORT = read(JS + 'photo-report.js'), HEALTH = require('../docs/pro/js/roof-health-photos.js');
const skippedFn = (flag, extra) => vm.runInNewContext('(' + sliceFn(REPORT, '_shotsNotTaken') + ')', { console, window: Object.assign({ NBDFlags: { enabled: () => flag }, NBDPhotoLists: D, NBDClaimWording: CW }, extra) });
const bare = REPORT.slice(REPORT.indexOf('  function buildReportHTML('), REPORT.indexOf('\n  // D-6: Report options') > 0 ? REPORT.indexOf('\n  // D-6: Report options') : undefined);
ok('the page and the PDF print it only when there is something to print', /\(notTaken \|\| \[\]\)\.length \?/.test(bare) && /if \(\(opts\.notTaken \|\| \[\]\)\.length\) payload\.notTaken = opts\.notTaken;/.test(REPORT) && /\{\{#if notTaken\.length\}\}/.test(read('functions/print/templates/photoReport.hbs')));
const plain = HEALTH.buildRoofHealthPhotoReportHtml({ address: '1 Main St' }, [], {}, {}), told = HEALTH.buildRoofHealthPhotoReportHtml({ address: '1 Main St' }, [], {}, { notTaken: [{ shot: 'Attic', why: 'Hatch <painted> shut' }] });
ok('the roof check report lists them, escaped, and is the same as before with none', /Photos not taken<\/h2><ul class="rh-list"><li><strong>Attic<\/strong>: Hatch &lt;painted&gt; shut<\/li>/.test(told) && !/not taken/i.test(plain) && plain === HEALTH.buildRoofHealthPhotoReportHtml({ address: '1 Main St' }, [], {}, { notTaken: [] }));

// ── the screens ───────────────────────────────────────────────────────
const LISTS = 'companies/co/docFormats';
function world(o) {
  const dom = makeDom(), w = { document: dom.document, console: { warn() {}, error: console.error, log() {} }, Date, Promise, JSON, on: {}, timers: [], writes: [], sets: [], toasts: [], asked: [], docs: o.docs || {}, queue: o.queue || [] };
  w.window = w; w.setTimeout = (f) => { w.timers.push(f); return w.timers.length; }; w.clearTimeout = () => {};
  w.addEventListener = (t, f) => { (w.on[t] = w.on[t] || []).push(f); };
  w.CustomEvent = function (type, x) { this.type = type; Object.assign(this, x); };
  w.dispatchEvent = (e) => { (w.on[e.type] || []).forEach((f) => f(e)); };
  w._user = { uid: o.uid || 'rep' }; w._userClaims = Object.assign({ companyId: 'co' }, o.claims); w.db = {};
  w._leads = o.leads || [{ id: 'pat', firstName: 'Pat', lastName: 'Example', stage: 'contract_signed', trades: ['gutters'] }];
  w._photoCache = o.photos || { pat: [] };
  w.showToast = (m) => w.toasts.push(m); w.nbdConfirm = async (q) => { w.asked.push(q); return true; };
  w.NBDFlags = { enabled: (n) => (o.flags || ['jobPhotoLists']).includes(n) };
  w.doc = (db, ...p) => p.join('/'); w.collection = w.doc; w.query = (c) => c; w.where = (...a) => a; w.serverTimestamp = () => 5000 + w.sets.length;
  const snap = (id, d) => ({ id, exists: () => !!d, data: () => d });
  w.getDocs = async (c) => { if (o.down) throw new Error('no connection'); return { metadata: {}, forEach: (f) => Object.keys(w.docs).filter((k) => k.startsWith(c + '/')).forEach((k) => f(snap(k.split('/').pop(), w.docs[k]))) }; };
  w.getDoc = async (r) => snap(r, w.docs[r]);
  w.setDoc = async (r, d) => { w.sets.push(['set', r, d]); w.docs[r] = JSON.parse(JSON.stringify(d)); };
  w.updateDoc = async (r, d) => { if (r.startsWith('leads/')) { if (w.deny) throw new Error('no connection'); w.writes.push([r, JSON.parse(JSON.stringify(d))]); } else { w.sets.push(['update', r, d]); w.docs[r] = Object.assign({}, w.docs[r], JSON.parse(JSON.stringify(d))); } };
  w.NBDPhotoQueueStore = { reads: 0, count: async () => w.queue.length, all: async () => { w.NBDPhotoQueueStore.reads++; return w.queue.slice(); } };
  w.hub = 0; w.CustomerPhotoHub = { refresh() { w.hub++; } };
  w.PhotoEngine = { _burst: { saveFallbackFiles: async (f, id, part) => { w.picked = [f.length, id, part]; return { held: f.length }; } },
    openCamera(id, g) { w.guide = g; const m = dom.document.createElement('div'); m.innerHTML = '<div class="pe-cam-viewfinder"></div><button id="cam-back-btn"></button>'; dom.document.body.appendChild(m); g.mount(m); } };
  if (o.settings) { const p = dom.document.createElement('div'); p.setAttribute('id', 'stab-panel-company'); dom.document.body.appendChild(p); }
  vm.createContext(w);
  (o.files || ['photo-lists-data.js', 'photo-lists-settings.js', 'roof-check-photos.js']).forEach((f) => vm.runInContext(read(JS + f), w, { filename: f }));
  w.dom = dom;
  w.q = (s) => dom.document.querySelector(s);
  w.row = (id) => w.q('[data-rc-part="' + id + '"]');
  w.press = async (el) => { if (!el) throw new Error('nothing to press'); click(dom, el); await tick(); };
  w.cam = (a) => w.q('.rc-cam').querySelector('[data-rc-cam="' + a + '"]');
  w.lists = () => (w._leads[0].photoLists || {}).j1 || {};
  return w;
}

(async () => {
  section('Who sees it');
  let w = world({ flags: ['roofCheckPhotos'], claims: { role: 'manager' }, settings: true });
  let html = w.NBDRoofCheck.card('pat');
  ok('only the roof check switch on: the roof check, one skip button per part, no other list, no editor', /Roof check photos/.test(html) && /0 of 24 parts/.test(html) && !/rc-chip/.test(html) && !w.q('.pl-panel'));
  await w.NBDRoofCheck.open('pat');
  await w.press(w.row('skylight').querySelector('[data-rc="skip"]'));
  ok('and it saves exactly what it saved before', Object.keys(w.writes[0][1]).join() === 'roofCheckList' && Object.keys(w.writes[0][1].roofCheckList).sort().join() === 'at,by,skip');
  ok('both switches off, or a viewer: nothing', world({ flags: [] }).NBDRoofCheck.card('pat') === '' && world({ claims: { role: 'viewer' } }).NBDRoofCheck.card('pat') === '');

  section('The right list, by itself and by tap');
  w = world({});
  html = w.NBDRoofCheck.card('pat');
  ok('a signed gutter job opens on the gutter list, with one tap for each of the six', /<b>Gutters photos<\/b>/.test(html) && (html.match(/data-rc="pick"/g) || []).length === 6 && /data-rc-list="gutters"[^>]*aria-pressed="true"/.test(html));
  await w.NBDRoofCheck.open('pat'); await tick();
  await w.press(w.q('#roofCheckModal').querySelector('[data-rc-list="siding"]'));
  ok('tapping another list shows it and is saved on this job', w.q('.rc-title').textContent === 'Siding photos' && w.writes[0][1]['photoLists.j1.pick'].id === 'siding' && w.writes[0][1]['photoLists.j1.pick'].over === 'gutters');
  w._leads[0].trades = ['roofing'];
  ok('once the job itself moves to another list, that one shows again', /Full roof photos/.test(w.NBDRoofCheck.card('pat')));
  w._leads[0].trades = ['gutters'];
  await w.NBDRoofCheck.open('pat');
  await w.press(w.q('#roofCheckModal').querySelector('[data-rc-list="gutters"]'));
  ok('tapping the job\'s own list drops the pick', w.writes[1][1]['photoLists.j1.pick'] === null);

  section('Taking the photos');
  await w.press(w.row('gutters_before').querySelector('[data-rc="shoot"]'));
  const part = w.guide.part();
  ok('each shot carries its own tag, its phase and where it is', part.tags.join() === 'gutters_before,before' && part.location === 'Gutter runs');
  w.guide.shot(part); w.guide.shot(part); await tick();
  ok('the shot ticks itself, and the camera moves on only when told', /✓ 2 photos/.test(w.q('.rc-cam').textContent) && w.guide.part().id === 'gutters_before');
  const began = w.writes.find((x) => x[1]['photoLists.j1.gutters']);
  ok('the first photo puts the list, as it is today, on the job', began && began[1]['photoLists.j1.gutters'].shots.length === D.shotsOf('gutters').length && w.writes.filter((x) => x[1]['photoLists.j1.gutters']).length === 1);
  await w.press(w.cam('next'));
  ok('Next is the next one missing', w.guide.part().id === 'downspouts_before');
  await w.press(w.cam('ask'));
  ok('Skip asks why first', !w.lists().gutters.skip.downspouts_before && /Why skip it\?/.test(w.q('.rc-cam').textContent));
  await w.press(w.cam('why'));
  ok('a reason, then on to the next', w.lists().gutters.skip.downspouts_before === true && w.lists().gutters.why.downspouts_before === 'Not on this job' && w.guide.part().id === 'fascia_bare');
  w.guide.done();
  await w.press(w.row('gutter_hangers').querySelector('[data-rc="ask"]'));
  await w.press(w.row('gutter_hangers').querySelectorAll('[data-rc="why"]').slice(-1)[0]);
  ok('no reason typed: it says so and skips nothing', /reason/.test(w.toasts.slice(-1)[0]) && !w.lists().gutters.skip.gutter_hangers);
  w.row('gutter_hangers').querySelector('.rc-why-in').value = '  Ladder   would not reach <i> ';
  await w.press(w.row('gutter_hangers').querySelectorAll('[data-rc="why"]').slice(-1)[0]);
  ok('a typed reason is saved and shown, escaped', w.lists().gutters.why.gutter_hangers === 'Ladder would not reach <i>' && /Skipped: Ladder would not reach <i>/.test(w.row('gutter_hangers').textContent) && /reach &lt;i>/.test(w.row('gutter_hangers').innerHTML));
  await w.press(w.row('gutter_hangers').querySelector('[data-rc="back"]'));
  ok('Put it back drops the reason too', !w.lists().gutters.skip.gutter_hangers && !('gutter_hangers' in w.lists().gutters.why));
  const made = []; const mk = w.document.createElement; w.document.createElement = (t) => { const e = mk(t); if (t === 'input') { e.click = () => {}; made.push(e); } return e; };
  await w.press(w.row('gutter_corners').querySelector('[data-rc="files"]'));
  made[0].files = [{}, {}]; fire(w.dom, made[0], 'change'); await tick();
  ok('a picked photo is saved the same way and ticks the same shot', w.picked[0] === 2 && w.picked[1] === 'pat' && w.picked[2].tags.join() === 'gutter_corners,after' && /✓ 2 photos/.test(w.row('gutter_corners').textContent), JSON.stringify(w.picked));
  w.deny = true;
  await w.press(w.row('fascia_bare').querySelector('[data-rc="ask"]'));
  await w.press(w.row('fascia_bare').querySelector('[data-rc="why"]'));
  ok('a skip that did not save says so and goes back', /Not saved: no connection/.test(w.toasts.join()) && !w.lists().gutters.skip.fascia_bare && w.lists().gutters.skip.downspouts_before === true);
  w.deny = false;
  w._leads[0].activeJobId = 'j2';
  ok('a second job for the same customer starts clean', /Missing: Front of House/.test(w.NBDRoofCheck.card('pat')) && !D.checkOf(w._leads[0], 'gutters').skip);

  section('Still uploading');
  const held = (t, x) => Object.assign({ leadId: 'pat', uid: 'rep', tags: [t], timestamp: Date.parse('2026-01-05'), blob: {} }, x);
  w = world({ queue: [held('gutters_before'), held('gutters_before'), held('ridge'), held('yard_after', { leadId: 'sam' }), held('yard_after', { uid: 'other' }), held('yard_after', { capture: { edit: {} } })] });
  w.NBDRoofCheck.card('pat'); await tick();
  ok('the card counts this list\'s photos still on the phone, and nobody else\'s', /2 photos are still uploading from this phone/.test(w.NBDRoofCheck.card('pat')));
  await w.NBDRoofCheck.open('pat'); await tick();
  ok('the list says which', /✓ 2 photos, 2 still uploading/.test(w.row('gutters_before').textContent) && !/uploading/.test(w.row('yard_after').textContent));
  const reads = w.NBDPhotoQueueStore.reads;
  w.timers.slice(-1)[0](); await tick();
  ok('nothing changed: the photos are not read again', w.NBDPhotoQueueStore.reads === reads);
  w.queue.splice(0, 1); w._photoCache.pat.push({ id: 'n1', tags: ['gutters_before'], createdAt: '2026-01-05' });
  w.timers.slice(-1)[0](); await tick();
  ok('one landed: the count goes down and it is not counted twice', /✓ 2 photos, 1 still uploading/.test(w.row('gutters_before').textContent), w.row('gutters_before').textContent);

  section('The company\'s own list');
  const mine = [{ id: 'gutters_before', label: 'Old runs', tip: 'All of them.', group: 'Before', need: 1, must: true, when: 'before', pic: 'data:image/jpeg;base64,AAAA' }, { id: 'copper_cap', label: 'Copper cap', tip: '', group: 'After', need: 1, must: false, when: 'after' }];
  const docOf = (blocks, x) => ({ [LISTS + '/photo-list-gutters']: Object.assign({ v: 1, kind: 'template', category: 'photoList', status: 'active', blocks, updatedAt: 1000 }, x) });
  w = world({ docs: docOf(mine) });
  w.NBDRoofCheck.card('pat'); await tick();
  await w.NBDRoofCheck.open('pat');
  ok('a job that has not started shows the company\'s list, with its example beside the tip', w.dom.document.querySelectorAll('[data-rc-part]').length === 2 && w.row('gutters_before').querySelector('.rc-ex').getAttribute('src') === mine[0].pic);
  ok('no example until one is picked', !w.row('copper_cap').querySelector('.rc-ex'));
  await w.press(w.row('gutters_before').querySelector('[data-rc="shoot"]'));
  ok('the example shows over the camera too', !!w.q('.rc-cam').querySelector('.rc-ex'));
  w.guide.shot(w.guide.part()); await tick();
  ok('the job keeps the list without the pictures', w.lists().gutters.shots.length === 2 && !/base64/.test(JSON.stringify(w.writes)));
  w.guide.done();
  w.docs = docOf([mine[1]], { updatedAt: 2000 }); await w.NBDPhotoListStore.load(true); await tick();
  ok('changed later: this job keeps the one it started with', w.dom.document.querySelectorAll('[data-rc-part]').length === 2 && w.NBDPhotoListStore.shots('gutters').length === 1);
  await w.press(w.q('[data-rc="new"]'));
  ok('starting the list again takes today\'s', w.lists().gutters.shots.length === 1 && !!w.lists().gutters.since);
  w = world({ leads: [{ id: 'pat', stage: 'new', roofCheckList: { at: 'x', skip: { hip: true } } }], docs: { [LISTS + '/photo-list-roof-check']: { status: 'active', blocks: [mine[1]] } } });
  w.NBDRoofCheck.card('pat'); await tick();
  ok('a roof check begun with the first switch keeps its parts and its skips', /0 of 23 shots/.test(w.NBDRoofCheck.card('pat')), w.NBDRoofCheck.card('pat').slice(0, 160));
  w = world({ down: true });
  w.NBDRoofCheck.card('pat'); await tick(); await w.NBDRoofCheck.open('pat');
  await w.press(w.row('gutters_before').querySelector('[data-rc="shoot"]')); w.guide.shot(w.guide.part()); await tick();
  ok('the company\'s list did not load: shooting works, and no list is pinned to the job yet', !w.writes.length && /1 of 2/.test(w.q('.rc-cam').textContent));

  section('Who can change it');
  for (const [who, o, can] of [['a rep', { claims: { role: 'sales_rep' } }, false], ['a viewer', { claims: { role: 'viewer' } }, false], ['a manager', { claims: { role: 'manager' } }, true], ['a company admin', { claims: { role: 'company_admin' } }, true], ['the owner', { uid: 'co', claims: {} }, true], ['a team member with no role yet', { uid: 'x', claims: {} }, false]]) {
    w = world(Object.assign({ settings: true }, o)); await tick();
    ok(who + (can ? ' gets the editor' : ' does not'), !!w.q('.pl-panel') === can && w.NBDPhotoListStore.canEdit() === can);
  }
  const RULES = read('firestore.rules'), fmt = RULES.slice(RULES.indexOf('function docFormatOk()'), RULES.indexOf('match /docFormats/{formatId}'));
  ok('the rules already there say the same people, and hold what is saved', /isCompanyStaff\(\)/.test(fmt) && /notViewer\(\)/.test(fmt) && /blocks\.size\(\) <= 60/.test(fmt) && D.MAX.shots <= 60);
  const keys = /hasOnly\(\[([^\]]+)\]\)/.exec(fmt)[1].match(/\w+/g);

  section('Changing it');
  w = world({ settings: true, claims: { role: 'manager' }, uid: 'mo', photos: { pat: [{ id: 'p1', url: 'https://pics.test/o/a', urls: { med: 'https://pics.test/o/a_med' }, leadId: 'pat', geo: { lat: 39.1, lng: -84.5 } }] } }); await tick();
  const P = (a, id) => w.q('.pl-panel').querySelectorAll('[data-pl="' + a + '"]').find((b) => !id || b.getAttribute('data-pl-id') === id || (b.closest('[data-pl-shot]') && b.closest('[data-pl-shot]').getAttribute('data-pl-shot') === id));
  await w.press(P('list', 'gutters'));
  const shotRow = (id) => w.q('.pl-panel').querySelector('[data-pl-shot="' + id + '"]');
  const type = async (el, val) => { el.value = val; fire(w.dom, el, 'input'); await tick(1); };
  await type(shotRow('gutter_guards').querySelector('[data-pl-in="label"]'), 'Guard "A"');
  const must = shotRow('gutter_corners').querySelector('[data-pl-in="must"]'); must.checked = false; fire(w.dom, must, 'input');
  await w.press(P('remove', 'gutter_water'));
  await w.press(P('up', 'yard_after'));
  w.q('.pl-panel').querySelector('[data-pl-in="new"]').value = 'Splash blocks'; await w.press(P('add'));
  let drawn = null;
  w.Image = class { set src(u) { this.width = 640; this.height = 480; this.from = u; setImmediate(() => this.onload()); } };
  const mk2 = w.document.createElement; w.document.createElement = (t) => { const e = mk2(t); if (t === 'canvas') { e.getContext = () => ({ drawImage: (i, x, y, cw, ch) => { drawn = [i.from, i.crossOrigin, cw, ch]; } }); e.toDataURL = (type_, q) => 'data:' + type_ + ';base64,' + 'A'.repeat(q > 0.6 ? 30000 : 800); } return e; };
  await w.press(P('example', 'gutters_after')); await w.press(P('job', 'pat')); await w.press(P('use', 'p1'));
  ok('the example is a new small picture drawn from the photo, not the photo or a link to it', drawn && /a_med\?example=1$/.test(drawn[0]) && drawn[1] === 'anonymous' && drawn[2] === 320 && drawn[3] === 240 && shotRow('gutters_after').querySelector('.pl-ex').getAttribute('src').length === 823, JSON.stringify([drawn, w.toasts]));
  await w.press(P('save'));
  const s = w.sets[0], ids = s && s[2].blocks.map((b) => b.id);
  ok('saved for the company as one doc the rules take', s && s[0] === 'set' && s[1] === LISTS + '/photo-list-gutters' && Object.keys(s[2]).every((k) => keys.includes(k)) && s[2].kind === 'template' && s[2].createdBy === 'mo' && s[2].updatedBy === 'mo' && s[2].status === 'active', JSON.stringify([w.toasts, s && Object.keys(s[2])]));
  ok('renamed, reordered, removed, added and must-have off', ids.join() === 'house_front,gutters_before,downspouts_before,fascia_bare,fascia_new,gutter_hangers,gutters_after,gutter_corners,downspouts_after,yard_after,gutter_guards,splash_blocks' && s[2].blocks.find((b) => b.id === 'gutter_guards').label === 'Guard "A"' && s[2].blocks.find((b) => b.id === 'gutter_corners').must === false, ids.join());
  ok('nothing of the customer or the place goes with it', !/pat|p1|39\.1|84\.5|pics\.test/i.test(JSON.stringify(s[2]).replace(/patio/g, '')));
  await type(shotRow('house_front').querySelector('[data-pl-in="tip"]'), 'From the street.');
  w.docs[LISTS + '/photo-list-gutters'].updatedAt = 99999;
  await w.press(P('save'));
  ok('someone else saved it meanwhile: refused, not overwritten', /someone else changed this list/.test(w.toasts.slice(-1)[0]) && w.sets.length === 1);
  w.docs[LISTS + '/photo-list-gutters'].updatedAt = s[2].updatedAt; await w.press(P('save'));
  await w.press(P('standard'));
  ok('back to the standard list keeps the company\'s version, unused', w.sets.slice(-1)[0][0] === 'update' && w.sets.slice(-1)[0][2].status === 'archived' && !('createdBy' in w.sets.slice(-1)[0][2]) && w.sets.slice(-1)[0][2].blocks.length === 12 && w.NBDPhotoListStore.shots('gutters').length === D.shotsOf('gutters').length);
  ok('Template Builder leaves these out of its own list', /r\.kind === 'template' && r\.category !== 'photoList'/.test(read(JS + 'template-builder.js')));

  section('The report asks only when it should');
  ok('flag off: nothing', (await skippedFn(false)(lead, [])).length === 0);
  ok('no reason on the job: nothing is fetched', (await skippedFn(true, { NBDPhotoLists: null, ScriptLoader: { load() { throw new Error('fetched'); } } })({ roofCheckList: { skip: {} } }, [])).length === 0);
  ok('flag on: the shot and the reason', JSON.stringify(await skippedFn(true)(lead, [{ tags: ['ridge'] }])) === '[{"shot":"Attic","why":"Hatch painted shut"},{"shot":"Three","why":"Owner asked us not to"}]');
  done();
})().catch((e) => { console.error(e); process.exit(1); });
