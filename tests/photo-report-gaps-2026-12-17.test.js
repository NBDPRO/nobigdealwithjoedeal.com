#!/usr/bin/env node
/**
 * Photo report gaps (2026-12-17, J-024 Stronger Summit row 20,
 * "show, don't tell" photo reports).
 *
 * What the photo reports must do, executed against the real code:
 *   (a) every photo carries its date, and a photo whose only date is its
 *       upload says "Uploaded <date>" instead of passing the upload off as
 *       the day it was taken (photo-report.js _dateLabel; the inspection
 *       engine's _photoStamp, through _stampSource). The homeowner report
 *       now dates every photo too.
 *   (b) the rep's scale reference ("chalk circle = 1 test square"), typed in
 *       the photo editor's new Scale reference box, prints under the photo
 *       on every report (client fallback, photoReport.hbs, inspection.hbs and
 *       the engine's own templates).
 *   (c) the property address prints; raw GPS coordinates never do, and no
 *       report embeds an original upload that may still carry EXIF (GPS).
 *       Only the pipeline's re-encoded variants, or a canvas-drawn frame,
 *       are printed.
 *   plus the banned customer-facing words ("inspection", "assessment") are
 *   gone from the two server report templates.
 *
 * photoReport.hbs / inspection.hbs are checked as source: rendering them
 * needs functions/node_modules/handlebars, which this sandbox (and CI's node
 * bucket) does not install. photo-report-builder.test.js renders them where
 * the deps exist.
 *
 * Plain node, no deps. Run: node tests/photo-report-gaps-2026-12-17.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { sliceFn, parseTags } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0;
let failed = 0;
const pending = [];
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); }
}
function test(label, fn) { pending.push([label, fn]); }

// ── Fixtures ─────────────────────────────────────────────────────────
const AUG14 = Date.UTC(2026, 7, 14, 15);
const SEP02 = Date.UTC(2026, 8, 2, 15);
const ts = (ms) => ({ toMillis: () => ms });
const LAT = 39.123456;
const LNG = -84.654321;
const ADDRESS = '100 Example Lane, Testville OH';
const VAR = (id) => ({
  thumb: 'https://cdn.example/' + id + '_thumb.webp',
  med: 'https://cdn.example/' + id + '_med.webp',
  full: 'https://cdn.example/' + id + '_full.webp',
});

// One photo per writer shape the reports meet.
const PHOTOS = [
  // photo-engine camera shot: device clock IS the shutter, variants made.
  { id: 'cam', phase: 'before', capturedAt: AUG14, capturedAtSource: 'device', createdAt: ts(SEP02),
    url: 'https://storage.example/cam.jpg', urls: VAR('cam'), location: 'Ridge',
    geoLocation: { lat: LAT, lng: LNG, accuracy: 8, at: AUG14 }, onSite: true,
    scaleNote: 'chalk circle = 1 test square', description: 'Ridge cap' },
  // customer-page file with no EXIF date: capturedAt is the clock at upload.
  { id: 'file', phase: 'before', capturedAt: SEP02, capturedAtSource: 'device', filename: 'IMG_1.jpg',
    date: ts(SEP02), createdAt: ts(SEP02), uploadedAt: ts(SEP02),
    url: 'https://storage.example/file.jpg', urls: VAR('file'), location: 'Valley' },
  // customer-page file WITH an EXIF date and GPS, variants made.
  { id: 'exif', phase: 'after', capturedAt: AUG14, capturedAtSource: 'exif', deviceCapturedAt: SEP02,
    filename: 'IMG_2.jpg', createdAt: ts(SEP02), url: 'https://storage.example/exif.jpg', urls: VAR('exif'),
    geoLocation: { lat: LAT, lng: LNG, accuracy: null, at: AUG14, source: 'exif' }, location: 'Ridge' },
  // legacy upload with only write time.
  { id: 'legacy', phase: 'after', createdAt: ts(SEP02), url: 'https://storage.example/legacy.jpg',
    urls: VAR('legacy'), location: 'Gutter' },
  // fresh picked file, variants not made yet: the original may hold GPS.
  { id: 'raw', phase: 'after', capturedAt: AUG14, capturedAtSource: 'exif', name: 'IMG_3.jpg',
    createdAt: ts(SEP02), url: 'https://storage.example/raw.jpg',
    geoLocation: { lat: LAT, lng: LNG, source: 'exif' } },
];
// JSON drops toMillis; rebuild the fixtures per run instead of cloning them.
const freshPhotos = () => PHOTOS.map((p) => Object.assign({}, p));

// ── Load the real photo-report.js into a browser-like sandbox ────────
function loadPhotoReport(opts) {
  const captured = { payload: null, html: null, toasts: [] };
  const docs = (opts.photos || freshPhotos()).map((p) => ({ id: p.id, data: () => Object.assign({}, p) }));
  const window = {
    _user: { uid: 'u1', displayName: 'Rep Name' },
    _leads: [{ id: 'L1', firstName: 'Pat', lastName: 'Example', address: ADDRESS }],
    db: {},
    where: () => ({}),
    query: () => ({}),
    collection: () => ({}),
    getDocs: async () => ({ docs }),
    NBDDocViewer: { open: (o) => { captured.html = o.html || null; captured.viewer = o; } },
    open: () => null,
  };
  if (opts.server) {
    window._functions = {};
    window._httpsCallable = () => async (req) => {
      captured.payload = req.payload;
      return { data: { ok: true, url: 'https://files.example/report.pdf', filename: 'report.pdf' } };
    };
  } else {
    window._functions = {};
    window._httpsCallable = () => async () => { throw new Error('server down'); };
  }
  const sandbox = {
    window, console: { log() {}, warn() {}, error() {} },
    showToast: (m) => captured.toasts.push(String(m)),
    setTimeout, clearTimeout, Promise, Date, JSON, Math, Object, Array, String, Number, RegExp, Set, Map,
  };
  vm.createContext(sandbox);
  vm.runInContext(read('docs/pro/js/photo-damage-types.js'), sandbox, { filename: 'photo-damage-types.js' });
  vm.runInContext(read('docs/pro/js/claim-wording-filter.js'), sandbox, { filename: 'claim-wording-filter.js' });
  vm.runInContext(read('docs/pro/js/photo-report.js'), sandbox, { filename: 'photo-report.js' });
  return { window, captured };
}

// Pure helpers lifted straight out of photo-report.js.
function endOfFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('no function ' + name);
  let i = src.indexOf('{', src.indexOf(')', start)), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return i + 1; }
  }
  throw new Error('unbalanced ' + name);
}
const PR_SRC = read('docs/pro/js/photo-report.js');
const PURE = {};
vm.createContext(PURE);
['_photoTimestampMs', '_dateLabel', '_scaleNote', '_originalMayCarryExif', '_reportImageUrl', '_imgAttrs', '_esc']
  .forEach((n) => {
    const at = PR_SRC.indexOf('function ' + n + '(');
    if (at < 0) return; // _esc may be an arrow; handled below
    vm.runInContext(PR_SRC.slice(at, endOfFn(PR_SRC, n)), PURE);
  });
if (typeof PURE._esc !== 'function') {
  vm.runInContext("function _esc(s){return String(s==null?'':s).replace(/[&<>\"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c];});}", PURE);
}

// The inspection engine's pure helpers, executed through the real object.
function loadEngine() {
  const window = {};
  const sandbox = { window, document: undefined, console: { log() {}, warn() {}, error() {} }, setTimeout, Date };
  vm.createContext(sandbox);
  vm.runInContext(read('docs/pro/js/inspection-report-engine.js'), sandbox, { filename: 'inspection-report-engine.js' });
  const E = window.InspectionReportEngine || window.NBDInspectionReports || Object.values(window)
    .find((v) => v && typeof v === 'object' && typeof v._photoStamp === 'function');
  if (E) E.__window = window;
  return E;
}

const day = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

console.log('PHOTO REPORT GAPS (2026-12-17): dates, scale reference, location');

// ══ (a) dates ══════════════════════════════════════════════════════
test('(a) capture vs upload date labels', () => {
  const L = PURE._dateLabel;
  ok('EXIF takenAt prints as the plain capture date', L({ exif: { takenAt: '2026-08-14T15:00:00Z' }, createdAt: ts(SEP02) }) === day(AUG14));
  ok('a photo-engine camera shot (device clock, no file name) is a capture date',
    L({ capturedAt: AUG14, capturedAtSource: 'device', createdAt: ts(SEP02) }) === day(AUG14));
  ok('a legacy photo-engine capturedAt with no source is a capture date', L({ capturedAt: AUG14 }) === day(AUG14));
  ok('a picked file whose capturedAt is the upload clock says Uploaded (customer page: filename)',
    L({ capturedAt: SEP02, capturedAtSource: 'device', filename: 'a.jpg' }) === 'Uploaded ' + day(SEP02));
  ok('a picked file whose capturedAt is the upload clock says Uploaded (dashboard: name)',
    L({ capturedAt: SEP02, capturedAtSource: 'device', name: 'a.jpg' }) === 'Uploaded ' + day(SEP02));
  ok('a picked file with an EXIF date prints the capture date',
    L({ capturedAt: AUG14, capturedAtSource: 'exif', filename: 'a.jpg', createdAt: ts(SEP02) }) === day(AUG14));
  ok('createdAt only says Uploaded', L({ createdAt: ts(SEP02) }) === 'Uploaded ' + day(SEP02));
  ok('uploadedAt only says Uploaded', L({ uploadedAt: SEP02 }) === 'Uploaded ' + day(SEP02));
  ok('the customer page `date` field says Uploaded', L({ date: '2026-09-02T15:00:00Z' }) === 'Uploaded ' + day(SEP02));
  ok('no timestamp prints nothing (never a made-up date)', L({}) === '' && L(null) === '');
});

test('(a) both report modes date every photo by default', () => {
  const sandbox = {};
  vm.createContext(sandbox);
  const from = PR_SRC.indexOf('const REPORT_DEFAULTS');
  vm.runInContext(PR_SRC.slice(from, endOfFn(PR_SRC, '_reportOptions')), sandbox);
  const opt = vm.runInContext('_reportOptions', sandbox);
  ok('homeowner report shows dates', opt('homeowner').showDate === true);
  ok('adjuster report shows dates', opt('adjuster').showDate === true);
  ok('the rep can still switch dates off', opt('homeowner', { showDate: false }).showDate === false);
});

test('(a) the inspection engine stamp says Uploaded for an upload-only date', () => {
  const E = loadEngine();
  ok('the engine loads with _photoStamp', E && typeof E._photoStamp === 'function');
  if (!E) return;
  const stamp = (p) => E._photoStamp(E._stampSource(p));
  ok('camera capture prints the capture day, no Uploaded',
    stamp({ capturedAt: AUG14, capturedAtSource: 'device' }).indexOf(day(AUG14)) === 0);
  ok('EXIF capture prints the capture day', stamp({ exif: { takenAt: '2026-08-14T15:00:00Z' } }).indexOf(day(AUG14)) === 0);
  ok('createdAt only starts with Uploaded', /^Uploaded /.test(stamp({ createdAt: ts(SEP02) })));
  ok('a picked file with a device-clock capturedAt starts with Uploaded',
    /^Uploaded /.test(stamp({ capturedAt: SEP02, capturedAtSource: 'device', filename: 'a.jpg', createdAt: ts(SEP02) })));
  ok('_stampSource does not change the stored photo',
    (() => { const p = { capturedAt: SEP02, capturedAtSource: 'device', filename: 'a.jpg' }; E._stampSource(p); return p.capturedAt === SEP02; })());
  ok('on-site still prints, coordinates never do',
    (() => { const s = stamp({ capturedAt: AUG14, onSite: true, geoLocation: { lat: LAT, lng: LNG } }); return /On-site$/.test(s) && s.indexOf(String(LAT)) < 0; })());
});

// ══ (b) scale reference ═══════════════════════════════════════════
test('(b) scale reference note', () => {
  const S = PURE._scaleNote;
  ok('reads scaleNote', S({ scaleNote: 'chalk circle = 1 test square' }) === 'chalk circle = 1 test square');
  ok('one line, trimmed', S({ scaleNote: '  chalk\n circle  ' }) === 'chalk circle');
  ok('at most 120 characters', S({ scaleNote: 'x'.repeat(300) }).length === 120);
  ok('unset is empty', S({}) === '' && S(null) === '');

  // The photo editor, run: its tag panel and the Save Tags payload.
  const ED_SRC = read('docs/pro/js/photo-editor.js');
  const ed = {
    S: { damageType: '', severity: '', location: '', phase: 'Before', notes: '', tags: [],
      brightness: 0, contrast: 0, scaleNote: 'chalk "circle" = 1 <square>' },
    annotations: [], DAMAGE_TYPES: () => [], SEVERITY_LEVELS: {}, ROOF_LOCATIONS: [], PHASES: ['Before'],
    buildAnnListHTML: () => '', _dmgNorm: (v) => v, JSON,
  };
  vm.createContext(ed);
  vm.runInContext(ED_SRC.slice(ED_SRC.indexOf('const esc = '), ED_SRC.indexOf('\n', ED_SRC.indexOf('const esc = '))), ed);
  vm.runInContext(sliceFn(ED_SRC, 'buildPanelHTML'), ed);
  vm.runInContext(sliceFn(ED_SRC, '_metaNow'), ed);
  const panel = parseTags(vm.runInContext('buildPanelHTML()', ed));
  const box = panel.$('#nbd-scale-note');
  ok('photo editor has a Scale reference box', !!box && box.attr('maxlength') === '120');
  // parseTags decodes entities, so an intact value round-trip and no stray
  // element from the note's '<square>' prove it was escaped.
  ok('the box shows the saved note, escaped',
    !!box && box.attr('value') === 'chalk "circle" = 1 <square>' && panel.$$('square').length === 0);
  ok('Save Tags writes scaleNote', vm.runInContext('_metaNow(false).scaleNote', ed) === 'chalk "circle" = 1 <square>');
  ok('the annotated save writes scaleNote and both load paths read it',
    /tags: S\.tags, scaleNote: S\.scaleNote, isAnnotated: true/.test(ED_SRC)
      && (ED_SRC.match(/S\.scaleNote = (photoData|d)\.scaleNote \|\| ''/g) || []).length === 2);

  // The server templates: the scale line is a real element in the photo cell.
  const HBS = parseTags(read('functions/print/templates/photoReport.hbs'));
  ok('photoReport.hbs has a scale line in the photo cell', !!HBS.$('.photo-cell .photo-meta .pr-scale'));
  const INS = parseTags(read('functions/print/templates/inspection.hbs'));
  ok('inspection.hbs has a scale line on each photo', !!INS.$('.photo-scale'));

  // The engine's own client templates, run.
  const E = loadEngine();
  ok('engine _scaleNote matches the report rule', E && E._scaleNote({ scaleNote: ' a  b ' }) === 'a b');
  if (E) {
    E._effectiveLead = () => ({ id: 'L1', address: ADDRESS, name: 'Pat Example' });
    const data = { photos: [{ url: 'https://cdn.example/a_full.webp', scaleNote: 'chalk circle = 1 test square',
      stamp: 'Aug 14, 2026 · 9:00 AM' }], damageAssessment: { type: 'hail' } };
    const html = [
      E._generateFullInspection('L1', data),
      E._generateStormDamage('L1', data),
      E._generateCompletion('L1', Object.assign({ afterPhotos: data.photos }, data)),
    ];
    const withScale = html.filter((h) => parseTags(h).$$('.photo-scale').length > 0);
    ok('the engine photo pages print the scale note (full roof check + storm reports)', withScale.length >= 2,
      'reports with it: ' + withScale.length);
    ok('the engine prints the address on its reports', html.every((h) => h.indexOf(ADDRESS) >= 0));
  }
});

// ══ (c) location: address yes, GPS / EXIF never ═══════════════════
test('(c) printable image rule', () => {
  const U = PURE._reportImageUrl;
  ok('full variant first', U({ urls: VAR('a'), url: 'https://o/a.jpg' }) === VAR('a').full);
  ok('med when full is missing', U({ urls: { med: 'https://cdn/m.webp' } }) === 'https://cdn/m.webp');
  ok('a canvas-drawn original (no file name, no EXIF read) may print', U({ url: 'https://o/c.jpg' }) === 'https://o/c.jpg');
  ok('a picked file (filename) waits for its variants', U({ url: 'https://o/f.jpg', filename: 'f.jpg' }) === '');
  ok('a picked file (name) waits for its variants', U({ url: 'https://o/f.jpg', name: 'f.jpg' }) === '');
  ok('an EXIF-dated original waits', U({ url: 'https://o/f.jpg', capturedAtSource: 'exif' }) === '');
  ok('an original with EXIF GPS waits', U({ url: 'https://o/f.jpg', geoLocation: { source: 'exif' } }) === '');
  ok('an original with a smart-ingest exif block waits', U({ url: 'https://o/f.jpg', exif: { make: 'X' } }) === '');
  ok('a non-http url never prints', U({ url: 'gs://bucket/x.jpg' }) === '' && U(null) === '');
  ok('fallback tile: a picked file with no variants gets an empty src, not the original',
    PURE._imgAttrs({ url: 'https://o/f.jpg', filename: 'f.jpg' }) === 'src=""');

  const E = loadEngine();
  ok('the engine uses the same rule',
    E && E._reportImageUrl({ url: 'https://o/f.jpg', filename: 'f.jpg' }) === ''
      && E._reportImageUrl({ urls: VAR('b') }) === VAR('b').full
      && E._reportImageUrl({ url: 'https://o/c.jpg' }) === 'https://o/c.jpg');
  if (E) {
    // The engine's PDF payload, run against the photo cache it reads.
    E._getLead = () => ({ id: 'L1', name: 'Pat Example', address: ADDRESS });
    E.__window._photoCache = { L1: freshPhotos() };
    const P = E._buildInspectionPayload({ leadId: 'L1', data: {} });
    const json = JSON.stringify(P);
    ok('engine payload: the photo with no safe image yet is left out', P.photos.length === 4 && !/raw\.jpg/.test(json));
    ok('engine payload: no original upload URL, no coordinates',
      !/storage\.example/.test(json) && json.indexOf(String(LAT)) < 0 && json.indexOf(String(LNG)) < 0);
    ok('engine payload: upload-only photos say Uploaded',
      P.photos.filter((x) => /^Uploaded /.test(x.stamp)).length === 2);
    ok('engine payload: the scale note rides on the photo',
      P.photos.some((x) => x.scaleNote === 'chalk circle = 1 test square'));
    ok('engine payload: pairs use variants only',
      (P.photoPairs || P.pairs || []).every((pr) => /_full\.webp$/.test(pr.before.url) && /_full\.webp$/.test(pr.after.url)));
  }
});

test('(c)+(a)+(b) server report payload', async () => {
  const { window, captured } = loadPhotoReport({ server: true });
  await window.generatePhotoReport('L1', 'homeowner', {});
  const P = captured.payload;
  ok('the server render was called', !!P);
  if (!P) return;
  const photos = [].concat(...P.sections.map((s) => s.photos));
  const json = JSON.stringify(P);
  ok('the photo with no safe image yet is left out', photos.length === 4 && !/raw\.jpg/.test(json));
  ok('the rep is told a photo was left out',
    captured.toasts.some((t) => /1 photo is still being prepared for printing and was left out/.test(t)));
  ok('only re-encoded variants are printed', photos.every((p) => /_full\.webp$/.test(p.url)));
  ok('no original upload URL anywhere in the payload', !/storage\.example/.test(json));
  ok('no GPS coordinates anywhere in the payload', json.indexOf(String(LAT)) < 0 && json.indexOf(String(LNG)) < 0
    && !/geoLocation|"lat"|"lng"/.test(json));
  ok('every photo has a date label', photos.every((p) => p.dateLabel));
  const byUrl = (id) => photos.find((p) => p.url === VAR(id).full);
  ok('camera shot: capture date', byUrl('cam').dateLabel === day(AUG14));
  ok('file with no EXIF date: Uploaded', byUrl('file').dateLabel === 'Uploaded ' + day(SEP02));
  ok('file with an EXIF date: capture date', byUrl('exif').dateLabel === day(AUG14));
  ok('legacy write-time only: Uploaded', byUrl('legacy').dateLabel === 'Uploaded ' + day(SEP02));
  ok('the homeowner report shows the dates (opts.showDate)', P.opts.showDate === true);
  ok('the scale note rides on the photo', byUrl('cam').scaleNote === 'chalk circle = 1 test square');
  ok('the property address is on the report', P.preparedFor.address === ADDRESS
    && P.meta.some((r) => r.label === 'Property' && r.value === ADDRESS));
  ok('NBD contact on the photo report is info@', P.preparedBy.email === 'info@nobigdealwithjoedeal.com');
  ok('pairs use only variants too', (P.pairs || []).every((pr) => /_full\.webp$/.test(pr.before.url) && /_full\.webp$/.test(pr.after.url)));
});

test('(c)+(a)+(b) client fallback report HTML', async () => {
  for (const mode of ['homeowner', 'adjuster']) {
    const { window, captured } = loadPhotoReport({ server: false });
    await window.generatePhotoReport('L1', mode, {});
    const H = captured.html || '';
    ok(mode + ': the fallback report opened', H.length > 1000);
    ok(mode + ': address printed', H.indexOf(ADDRESS) >= 0);
    ok(mode + ': no GPS coordinates', H.indexOf(String(LAT)) < 0 && H.indexOf(String(LNG)) < 0);
    ok(mode + ': no original upload URL (EXIF) in the page', !/storage\.example/.test(H));
    ok(mode + ': capture dates print', H.indexOf('<div class="ph-date">' + day(AUG14) + '</div>') >= 0);
    ok(mode + ': upload-only dates say Uploaded', H.indexOf('<div class="ph-date">Uploaded ' + day(SEP02) + '</div>') >= 0);
    ok(mode + ': scale note prints', H.indexOf('<div class="ph-scale">Scale: chalk circle = 1 test square</div>') >= 0);
  }
  // Escaping: a scale note is rep text and must not become markup.
  const evil = freshPhotos().slice(0, 1).map((p) => Object.assign(p, { scaleNote: '<img src=x onerror=1>' }));
  const { window, captured } = loadPhotoReport({ server: false, photos: evil });
  await window.generatePhotoReport('L1', 'homeowner', {});
  ok('scale note is HTML-escaped', (captured.html || '').indexOf('<img src=x') < 0
    && (captured.html || '').indexOf('&lt;img src=x onerror=1&gt;') >= 0);
});

test('(c) nothing to print yet stops with a message', async () => {
  const only = freshPhotos().filter((p) => p.id === 'raw');
  const { window, captured } = loadPhotoReport({ server: true, photos: only });
  await window.generatePhotoReport('L1', 'homeowner', {});
  ok('no render is attempted', captured.payload === null && captured.html === null);
  ok('the rep is told why', captured.toasts.some((t) => /No photos are ready to print yet/.test(t)));
});

// ══ Banned customer-facing words in the two server report templates ═══
test('no "inspection" / "assessment" in customer-visible template text', () => {
  // Template text with Handlebars comments and expressions taken out: field
  // names such as inspectorName stay as they are; only words a reader sees count.
  const strip = (s) => s.replace(/\{\{!--[\s\S]*?--\}\}/g, '').replace(/\{\{[^}]*\}\}/g, '')
    // The one line that says what the report is NOT (Lincoln, 2026-12-29).
    .replace('It is not a home inspection, a warranty or a guarantee.', '');
  for (const f of ['functions/print/templates/inspection.hbs', 'functions/print/templates/photoReport.hbs']) {
    ok(f + ' has no "inspect…" or "assess…" in its text', !/inspect|assess/i.test(strip(read(f))));
  }
  // The PDF footer label and seal for the roof check report (render-pdf.js).
  ok('the renderer footer/seal for inspection.hbs carries no banned word',
    !/inspection:\s*\{[^}]*(docType|seal): '[^']*(Inspect|Assess)/i.test(read('functions/render-pdf.js')));
});

(async () => {
  for (const [label, fn] of pending) {
    console.log('\n' + label);
    try { await fn(); }
    catch (e) { failed++; console.log('  ✗ threw: ' + (e && e.stack || e)); }
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
