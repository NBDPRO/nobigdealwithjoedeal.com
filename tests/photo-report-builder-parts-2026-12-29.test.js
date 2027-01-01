#!/usr/bin/env node
/*
 * photo-report-builder-parts-2026-12-29.test.js: the newer parts of a photo report (flag photoReportBuilder; plan
 * 4.5): saved setups, before and after pairs, the location / direction / date and time switches, and the phone page
 * behind a shared link. The real files run: photo-report.js, photo-report-builder.js, the picker and
 * customer-doc-open.js in a vm over a small DOM, report-sharing.js and photo-report-gallery.js over a made-up
 * database and bucket. Every name, photo and link is made up. Run: node tests/photo-report-builder-parts-2026-12-29.test.js
 */
'use strict';
const path = require('path'), vm = require('vm'), Module = require('module');
const { PassThrough } = require('stream');
const { ROOT, read, suite, makeDom, fire, click } = require('./lib/src-kit');
const { ok, section, done } = suite('Photo report builder parts');
const FN = path.join(ROOT, 'functions'), JS = 'docs/pro/js/';
const G = require('../functions/photo-report-gallery.js'), CW = require('../docs/pro/js/claim-wording-filter.js');
const { readZip } = require('../functions/zip-lite.js');
const tick = async (n) => { for (let i = 0; i < (n || 6); i++) await new Promise((r) => setImmediate(r)); };

const BUCKET = 'made-up.appspot.com', TAKEN = Date.UTC(2026, 7, 14, 19, 42);
const store = (p) => 'https://firebasestorage.googleapis.com/v0/b/' + BUCKET + '/o/' + encodeURIComponent(p) + '?alt=media&token=secret-' + p.length;
const copies = (uid, id) => ({ thumb: store(`photos/${uid}/L/_variants/${id}_thumb.webp`), med: store(`photos/${uid}/L/_variants/${id}_med.webp`), full: store(`photos/${uid}/L/_variants/${id}_full.webp`) });
const photo = (id, x) => Object.assign({ id, userId: 'rep', companyId: 'co', leadId: 'L', url: store(`photos/rep/L/${id}-ORIGINAL.jpg`), storagePath: `photos/rep/L/${id}-ORIGINAL.jpg`, filename: id + '.jpg', urls: copies('rep', id),
  location: 'North slope', exif: { takenAt: new Date(TAKEN).toISOString(), lat: 39.123456, lng: -84.654321, heading: 45 }, geoLocation: { lat: 39.123456, lng: -84.654321, source: 'exif' }, capturedAt: TAKEN, createdAt: { seconds: TAKEN / 1000 } }, x);
const PHOTOS = [photo('b1', { phase: 'Before', description: 'Lifted shingles by the vent' }), photo('b2', { phase: 'Before', location: 'Chimney' }), photo('a1', { phase: 'After', description: 'New shingles' }), photo('a2', { phase: 'After', location: 'Chimney' })];
/** Any trace of where, which way or when. */
const FACTS = /North slope|Chimney|Northeast|Facing|39\.12|84\.65|Aug 14|2026-08-14|1786\d{6}|heading|takenAt/i;

section('The switches, on the server: anything but an exact yes is off');
const full = (details, x) => Object.assign({ mode: 'homeowner', details, opts: { showLocation: true, showDate: true, columns: 2 }, coverCaption: 'North slope', coverPhoto: copies('rep', 'b1').full, coverTagline: 'The work,<br>in pictures.',
  sections: [{ id: 'before', title: 'Before', photos: [{ url: copies('rep', 'b1').full, n: 1, caption: 'Lifted shingles', location: 'North slope', direction: 'Northeast', dateLabel: 'Aug 14, 2026, 3:42 PM', takenAt: TAKEN, geo: '39.12' }, { url: copies('rep', 'b2').full, n: 2, caption: 'north slope ', location: 'North slope' }] }],
  pairs: [{ before: { url: copies('rep', 'b1').full, id: 'b1' }, after: { url: copies('rep', 'a1').full }, location: 'North slope', caption: 'Vent, before and after' }], legacyPhases: [{ title: 'Before', photos: [{ url: 'x', location: 'North slope' }] }] }, x);
[undefined, null, 'on', {}, [], { location: 'true', direction: 1, dateTime: 'yes' }, { location: false, direction: false, dateTime: false }].forEach((d) => {
  const out = G.applyDetails(full(d));
  ok('details ' + JSON.stringify(d) + ': no location, direction or time is left in what is printed', !FACTS.test(JSON.stringify(out)) && out.opts.showLocation === false && out.opts.showDate === false && out.opts.columns === 2, JSON.stringify(out).match(FACTS));
});
let P = G.applyDetails(full({ location: true, direction: true, dateTime: true }));
ok('all three on: they print, and a field nobody listed still does not', P.sections[0].photos[0].location === 'North slope' && P.sections[0].photos[0].direction === 'Northeast' && P.sections[0].photos[0].dateLabel === 'Aug 14, 2026, 3:42 PM' && !('takenAt' in P.sections[0].photos[0]) && !('geo' in P.sections[0].photos[0]) && P.pairs[0].location === 'North slope' && P.coverCaption === 'North slope');
P = G.applyDetails(full({ location: false, direction: false, dateTime: true }));
ok('one on, two off', P.sections[0].photos[0].dateLabel && !/North slope|Northeast/i.test(JSON.stringify(P)));
const legacy = full(undefined); delete legacy.details;
ok('a report from before this has no details key and comes back untouched, the very same object', G.applyDetails(legacy) === legacy && G.applyDetails(null) === null);
P = G.applyDetails(full({}, { coverPhoto: PHOTOS[0].url, sections: [{ title: 'Before', photos: [{ url: PHOTOS[0].url, caption: 'raw' }] }], pairs: [{ before: { url: PHOTOS[0].url }, after: { url: copies('rep', 'a1').full } }] }));
ok('an untouched original is never printed: not a photo, not a pair, not the cover', P.coverPhoto === null && !P.sections[0].photos.length && !P.pairs.length);
ok('the renderer runs every photo report through it', /if \(templateKey === 'photoReport'\) payload = require\('\.\/photo-report-gallery'\)\.applyDetails\(payload, ownUrls\);/.test(read('functions/render-pdf.js')));
const HBS = read('functions/print/templates/photoReport.hbs');
ok('the PDF prints a pair’s caption, and the way the camera faced', /pr-pair-caption[^>]*>\{\{this\.caption\}\}/.test(HBS) && /\{\{#if this\.direction\}\}<div class="photo-loc">Facing \{\{this\.direction\}\}<\/div>\{\{\/if\}\}/.test(HBS));

section('The words');
P = G.applyDetails(full({}, { notes: { coverLetter: 'Hello. We handle your insurance claim.', closing: 'Thank you.' }, coverTagline: 'Your roof inspection', sections: [{ title: 'Matching shingles', note: 'We could not find matching shingles. The vent is new.', photos: [{ url: copies('rep', 'b1').full, caption: 'Inspection photo. New vent.' }] }], notTaken: [{ shot: 'Attic', why: 'Hatch painted shut' }] }));
ok('captions, titles and notes pass the claim filter, and never say matching, or inspection to a homeowner', P.notes.coverLetter === 'Hello.' && P.notes.closing === 'Thank you.' && P.coverTagline === '' && P.sections[0].title === '' && P.sections[0].note === 'The vent is new.' && P.sections[0].photos[0].caption === 'New vent.' && P.notTaken.length === 1, JSON.stringify(P));
ok('an insurance report may say inspection, never matching', G.words('Inspection of the ridge.', 'adjuster') === 'Inspection of the ridge.' && G.words('These do not match.', 'adjuster') === '' && G.words('Inspection.', 'something else') === '');

const stubWin = { document: null, NBDClaimWording: CW };
const Bpure = (() => { const m = { exports: {} }; vm.runInNewContext(read(JS + 'photo-report-builder.js'), { module: m, window: stubWin, console }); return m.exports; })();
ok('the browser and the server have the same two extra rules', String(Bpure.NEVER_MATCHING) === String(G.NEVER_MATCHING) && String(Bpure.NEVER_INSPECTION) === String(G.NEVER_INSPECTION));
ok('no wording filter loaded: no words, not unchecked words', (() => { const m = { exports: {} }; vm.runInNewContext(read(JS + 'photo-report-builder.js'), { module: m, window: {}, console }); return m.exports.words('Hello', 'adjuster') === ''; })());

// ── the share link, over a made-up database and bucket ──
let stubs = null;
const realLoad = Module._load;
Module._load = function (r) { return stubs && Object.prototype.hasOwnProperty.call(stubs, r) ? stubs[r] : realLoad.apply(this, arguments); };
const ts = (ms) => ({ toMillis: () => ms }), DEL = { del: 1 };
function server(docs, objects) {
  const s = { docs, objects, read: [], limits: [] };
  const apply = (p, d) => { docs[p] = Object.assign({}, docs[p], d); Object.keys(docs[p]).forEach((k) => { if (docs[p][k] === DEL) delete docs[p][k]; }); };
  const ref = (p) => ({ path: p, get: async () => ({ exists: docs[p] != null, id: p.split('/').pop(), data: () => docs[p], ref: ref(p) }), update: async (d) => { if (!docs[p]) throw new Error('no doc'); apply(p, d); }, set: async (d) => { apply(p, d); } });
  const db = { doc: ref, getAll: async (...r) => Promise.all(r.map((x) => x.get())), batch: () => { const w = []; return { update: (r, d) => w.push([r, d]), commit: async () => { w.forEach(([r, d]) => apply(r.path, d)); } }; },
    collection: (n) => ({ where: (k, _o, v) => { const rows = () => Object.keys(docs).filter((p) => p.startsWith(n + '/') && docs[p][k] === v).map((p) => ({ ref: ref(p), id: p.split('/').pop(), data: () => docs[p] })); const q = { get: async () => { const r = rows(); return { empty: !r.length, docs: r, forEach: (f) => r.forEach(f) }; }, limit: () => q, where: () => q }; return q; } }) };
  const file = (p) => { s.read.push(p); const o = () => { if (!objects[p]) throw new Error('No such object'); return objects[p]; }; return {
    getMetadata: async () => [Object.assign({ size: String(o().body.length), generation: '1' }, o().meta)],
    download: async (x) => [x && typeof x.start === 'number' ? Buffer.from(o().body).slice(x.start, x.end + 1) : Buffer.from(o().body)],
    createReadStream: () => { const st = new PassThrough(); setImmediate(() => st.end(Buffer.from(o().body))); return st; } }; };
  const noop = () => {};
  class HttpsError extends Error { constructor(c, m) { super(m); this.code = c; } }
  stubs = {
    'firebase-functions/v2/https': { onRequest: (o, h) => h, onCall: (o, h) => h, HttpsError }, 'firebase-functions/v2': { logger: { info: noop, warn: noop, error: noop } }, 'firebase-functions/params': { defineSecret: (n) => ({ name: n, value: () => '' }) },
    'firebase-admin/firestore': { getFirestore: () => db, FieldValue: { serverTimestamp: () => 'now', increment: (n) => n, delete: () => DEL }, Timestamp: { fromMillis: ts } },
    'firebase-admin/storage': { getStorage: () => ({ bucket: () => ({ name: BUCKET, file }) }) },
    './integrations/upstash-ratelimit': { httpRateLimit: async (q, r, n) => { s.limits.push(n); return true; }, clientIp: (q) => q.ip || '1.1.1.1' }, './integrations/_shared': { secretOr: (a, d) => d },
    './shared': { callableRateLimit: async () => {}, assertNotViewer: (t) => { if (t.role === 'viewer') throw new HttpsError('permission-denied', 'read only'); } }, './estimate-view-alert': { recordEstimateView: async () => { s.alerts = (s.alerts || 0) + 1; } },
  };
  delete require.cache[path.join(FN, 'report-sharing.js')];
  const R = require(path.join(FN, 'report-sharing.js'));
  s.call = (data, auth) => R.createReportShareToken({ data, auth: auth || { uid: 'rep', token: { companyId: 'co', role: 'manager' } } });
  s.open = async (p, x) => {
    const r = new PassThrough(); const chunks = []; r.on('data', (c) => chunks.push(c));
    r.code = 200; r.h = {}; r.set = (k, v) => { r.h[k.toLowerCase()] = v; return r; }; r.status = (c) => { r.code = c; return r; }; r.send = (b) => { r.body = b; return r; };
    await R.getSharedReport(Object.assign({ path: p, method: 'GET', get: () => 'Mozilla iPhone' }, x), r);
    await tick(3);
    r.text = r.body == null ? Buffer.concat(chunks).toString() : String(r.body);
    return r;
  };
  return s;
}
const PDF = 'pdf-renders/rep/1-Report.pdf';
const webp = (id, size) => ({ meta: { contentType: 'image/webp' }, body: 'webp:' + id + ':' + size });
function world(x) {
  const docs = { 'leads/L': { userId: 'owner', companyId: 'co', address: '1 Example Ln' }, 'companyProfile/co': { brand: { legalName: 'Made Up Roofing' } },
    'leads/L/documents/D': { source: 'photo_report', name: 'Report.pdf', storagePath: PDF, reportNumber: 'MU-PHO-2026-1229-0001', gallery: x && x.gallery } };
  const objects = { [PDF]: { meta: { contentType: 'application/pdf', metadata: { renderedBy: 'rep' } }, body: '%PDF-1.7 the report' } };
  PHOTOS.concat((x && x.more) || []).forEach((p) => { docs['photos/' + p.id] = p; ['thumb', 'med', 'full'].forEach((k) => { if (p.urls) objects[decodeURIComponent(/\/o\/([^?]+)/.exec(p.urls[k])[1])] = webp(p.id, k); }); if (p.storagePath) objects[p.storagePath] = { meta: { contentType: 'image/jpeg' }, body: 'ORIGINAL ' + p.id }; });
  return server(docs, objects);
}
const LIST = (details, x) => Object.assign({ v: 1, mode: 'homeowner', details, title: 'The work, in pictures.', sections: [
  { title: 'Before', note: 'Two <b>lifted</b> rows.', photos: [{ id: 'b1', n: 1, caption: 'Lifted shingles by the vent', location: 'North slope', direction: 'Northeast', when: 'Aug 14, 2026, 3:42 PM' }, { id: 'b2', n: 2, caption: 'Chimney', location: 'Chimney' }] },
  { title: 'After', photos: [{ id: 'a1', n: 3, caption: 'New shingles' }] }], pairs: [{ before: 'b1', after: 'a1', caption: 'By the vent' }] }, x);
const code = (e) => e && e.code;
const fails = async (p) => { try { await p; return 'no error'; } catch (e) { return code(e) || String(e); } };

(async () => {
  section('Sharing: what is kept on the link');
  let s = world({ gallery: LIST({ location: false, direction: false, dateTime: false }) });
  let r = await s.call({ leadId: 'L', documentId: 'D' });
  ok('without the switch the link is what it was: straight to the PDF', !('gallery' in s.docs['report_share_tokens/' + r.token]) && (await s.open('/report/' + r.token)).h['content-type'] === 'application/pdf');
  s = world({ gallery: LIST({ location: false, direction: false, dateTime: false }) });
  r = await s.call({ leadId: 'L', documentId: 'D', gallery: true });
  let tok = s.docs['report_share_tokens/' + r.token];
  ok('with it, the photo list is kept, by stripped copy', tok.gallery.items.length === 3 && tok.gallery.items.every((i) => /^photos\/rep\/L\/_variants\/\w+_full\.webp$/.test(i.full)) && tok.gallery.brand === 'Made Up Roofing');
  ok('switched off, those facts are not even stored on the link', !/North slope|Northeast|Aug 14|Chimney/.test(JSON.stringify(tok)), JSON.stringify(tok.gallery));
  for (const d of [undefined, 'on', { location: 'true', direction: 1, dateTime: 'yes' }]) {
    const w = world({ gallery: LIST(d) }), t = await w.call({ leadId: 'L', documentId: 'D', gallery: true });
    ok('a broken switch (' + JSON.stringify(d) + ') is off', !FACTS.test(JSON.stringify(w.docs['report_share_tokens/' + t.token].gallery)) && !FACTS.test((await w.open('/report/' + t.token)).text));
  }
  s = world({ gallery: LIST({ location: true, direction: true, dateTime: true }) });
  r = await s.call({ leadId: 'L', documentId: 'D', gallery: true });
  const told = (await s.open('/report/' + r.token)).text;
  ok('switched on, they show', /North slope/.test(told) && /Facing Northeast/.test(told) && /Aug 14, 2026, 3:42 PM/.test(told));

  const other = [photo('x1', { userId: 'spy', companyId: 'other', leadId: 'THEIRS', urls: copies('spy', 'x1') }), photo('x2', { userId: 'spy', companyId: 'other', leadId: 'L', urls: copies('spy', 'x2') }), photo('x3', { leadId: 'ELSE' }),
    photo('x4', { urls: copies('spy', 'x1') }), photo('x5', { urls: null }), photo('x6', { urls: { full: photo('b1').url, med: photo('b1').url } }), photo('x7', { urls: { full: store('photos/rep/_variants/../../docs/rep/contract_full.webp') } }), photo('x8', { urls: { full: copies('rep', 'b1').full.replace(BUCKET, 'elsewhere') } })];
  s = world({ gallery: LIST({}, { sections: [{ title: 'Before', photos: ['b1'].concat(other.map((p) => p.id), ['nope', '../leads/L', '']).map((id) => ({ id })) }], pairs: [{ before: 'b1', after: 'x1' }] }), more: other.filter((p) => p.urls && p.urls.thumb) });
  other.forEach((p) => { s.docs['photos/' + p.id] = p; });
  r = await s.call({ leadId: 'L', documentId: 'D', gallery: true });
  tok = s.docs['report_share_tokens/' + r.token];
  ok('another company’s photo, another customer’s, someone else’s folder, an original, a climb out of the folder, another bucket: all refused', tok.gallery.items.length === 1 && /b1_full/.test(tok.gallery.items[0].full) && tok.gallery.pairs.length === 0 && tok.gallery.missing === 9, JSON.stringify(tok.gallery));
  ok('the page says how many are only in the PDF', /9 more photos are in the PDF only/.test((await s.open('/report/' + r.token)).text));
  s = world({ gallery: LIST({}, { sections: [{ photos: [{ id: 'nope' }] }] , pairs: [] }) });
  r = await s.call({ leadId: 'L', documentId: 'D', gallery: true });
  ok('nothing on the list can be shown: the link opens the PDF', !s.docs['report_share_tokens/' + r.token].gallery);

  section('Opening the link');
  s = world({ gallery: LIST({ location: false, direction: false, dateTime: false }) });
  r = await s.call({ leadId: 'L', documentId: 'D', gallery: true });
  const T = '/report/' + r.token;
  s.read.length = 0;
  let page = await s.open(T);
  ok('a phone page: title, company, sections, the pair with its caption, one button each for the PDF and the photos', page.code === 200 && /<h1>The work, in pictures\.<\/h1>/.test(page.text) && /Made Up Roofing/.test(page.text) && /<h2>Before<\/h2>/.test(page.text) && /<figcaption>By the vent<\/figcaption>/.test(page.text) && />Open the full report \(PDF\)</.test(page.text) && />Download the photos</.test(page.text));
  ok('what the rep typed is text, never markup', /Two &lt;b&gt;lifted&lt;\/b&gt; rows\./.test(page.text));
  ok('no storage path, download token, photo id, address or switched-off fact is in the page', !/_variants|firebasestorage|token=|secret-|ORIGINAL|photos\/rep|\b(b1|b2|a1)\b|Example Ln|pdf-renders/.test(page.text) && !FACTS.test(page.text), (page.text.match(/_variants|firebasestorage|token=|secret-|ORIGINAL|\b(b1|b2|a1)\b/) || page.text.match(FACTS) || []).join());
  ok('it cannot be framed, indexed, cached or run anything but our own script', /default-src 'none'/.test(page.h['content-security-policy']) && /script-src 'self'/.test(page.h['content-security-policy']) && /frame-ancestors 'none'/.test(page.h['content-security-policy']) && !/unsafe|https:/.test(page.h['content-security-policy']) && page.h['x-robots-tag'] === 'noindex, nofollow' && page.h['cache-control'] === 'no-store' && !/<script>|\son\w+=|style=/.test(page.text));
  ok('opening it counts one view and one alert', s.docs['report_share_tokens/' + r.token].viewCount === 1 && s.alerts === 1);
  const small = await s.open(T + '/photo/0'), big = await s.open(T + '/photo/0/full');
  ok('a photo: the small copy on the page, the large one on a tap, always as webp', small.text === 'webp:b1:med' && big.text === 'webp:b1:full' && small.h['content-type'] === 'image/webp' && small.h['x-content-type-options'] === 'nosniff' && /^private/.test(small.h['cache-control']));
  const zip = await s.open(T + '/zip/0'), inZip = readZip(zip.body);
  ok('the download: every photo on the report once, by its number, stripped copies only', zip.h['content-type'] === 'application/zip' && Object.keys(inZip).join() === 'photo-001.webp,photo-002.webp,photo-003.webp' && Object.values(inZip).every((b) => /^webp:\w+:full$/.test(b.toString())), Object.keys(inZip).join());
  const pdf = await s.open(T + '/pdf');
  ok('the PDF is the filed one, under the same link', pdf.h['content-type'] === 'application/pdf' && /^%PDF/.test(pdf.text) && s.alerts === 1);
  ok('the untouched originals were never read', s.read.length > 0 && !s.read.some((p) => /ORIGINAL/.test(p)), s.read.join());
  ok('photos do not use up the page’s own limit', s.limits.length === 3);
  ok('past the end, or a strange path: refused', (await s.open(T + '/photo/9')).code === 404 && (await s.open(T + '/zip/1')).code === 404 && (await s.open(T + '/photo/../x')).code === 400 && (await s.open(T + '/photo/-1')).code === 400 && (await s.open(T, { method: 'POST' })).code === 405);
  s.objects['photos/rep/L/_variants/b1_med.webp'] = { meta: { contentType: 'text/html' }, body: '<script>1</script>' };
  ok('a copy someone replaced with a page is not served', (await s.open(T + '/photo/0')).code === 404);
  delete s.objects['photos/rep/L/_variants/b2_full.webp'];
  ok('a photo deleted since is left out of the download, the rest still come', Object.keys(readZip((await s.open(T + '/zip/0')).body)).join() === 'photo-001.webp,photo-003.webp');
  let last; for (let i = 0; i < 601; i++) last = G.photoAllowed('9.9.9.9', 60000);
  ok('one address asking for hundreds of photos a minute is stopped, and only that one', last === false && G.photoAllowed('8.8.8.8', 60000) && G.photoAllowed('9.9.9.9', 120000));
  const many = LIST({}, { sections: [{ title: 'All', photos: Array.from({ length: 60 }, (_, i) => ({ id: 'm' + i, n: i + 1 })) }], pairs: [] });
  const w60 = world({ gallery: many, more: Array.from({ length: 60 }, (_, i) => photo('m' + i)) }), t60 = await w60.call({ leadId: 'L', documentId: 'D', gallery: true });
  const p60 = (await w60.open('/report/' + t60.token)).text;
  ok('a long report downloads in parts, none missing', /Download photos 1 to 25</.test(p60) && /Download photos 51 to 60</.test(p60) && Object.keys(readZip((await w60.open('/report/' + t60.token + '/zip/2')).body)).length === 10);

  section('Turned off, run out, somebody else’s');
  const again = await s.call({ leadId: 'L', documentId: 'D', gallery: true });
  ok('sharing twice is one link', again.token === r.token && again.reused === true);
  s.docs['report_share_tokens/OLDERLINK2345'] = { kind: 'lead_document', leadId: 'L', documentId: 'D', storagePath: PDF, status: 'active', expiresAt: ts(Date.now() + 1e7) };
  s.docs['report_share_tokens/SECURELINK234'] = { kind: 'lead_document', leadId: 'L', documentId: 'D', purpose: 'secure_doc', status: 'active' };
  s.docs['report_share_tokens/OTHERDOCS2345'] = { kind: 'lead_document', leadId: 'L', documentId: 'E', storagePath: PDF, status: 'active', expiresAt: ts(Date.now() + 1e7) };
  ok('another company, a rep on a teammate’s lead, a viewer: none may turn it off or share it', await fails(s.call({ leadId: 'L', documentId: 'D', off: true }, { uid: 'spy', token: { companyId: 'other', role: 'company_admin' } })) === 'permission-denied'
    && await fails(s.call({ leadId: 'L', documentId: 'D', off: true }, { uid: 'rep2', token: { companyId: 'co', role: 'sales_rep' } })) === 'permission-denied' && await fails(s.call({ leadId: 'L', documentId: 'D', off: true }, { uid: 'owner', token: { companyId: 'co', role: 'viewer' } })) === 'permission-denied'
    && await fails(s.call({ leadId: 'L', documentId: 'D', gallery: true }, { uid: 'spy', token: { companyId: 'other', role: 'company_admin' } })) === 'permission-denied' && (await s.open(T)).code === 200);
  ok('turning off needs a document, not a report id', await fails(s.call({ reportId: 'abcdefgh', off: true })) === 'invalid-argument');
  const boss = { uid: 'boss', token: { companyId: 'co', role: 'manager' } };
  const off = await s.call({ leadId: 'L', documentId: 'D', off: true }, boss);
  ok('a manager turns it off: every link to this report, nothing else', off.off === 2 && s.docs['report_share_tokens/OTHERDOCS2345'].status === 'active' && s.docs['report_share_tokens/SECURELINK234'].status === 'active');
  const row = s.docs['leads/L/documents/D'];
  ok('the row no longer carries a link', !row.shareUrl && !row.shareToken && row.shareOffAt === 'now');
  s.read.length = 0;
  for (const p of ['', '/photo/0', '/photo/0/full', '/zip/0', '/pdf']) {
    const o = await s.open(T + p);
    ok('turned off' + (p ? ', ' + p : '') + ': it says so plainly and serves nothing', o.code === 410 && /This link was turned off by the company that shared it\. Ask them for a new one\./.test(o.text) && !/inspection/i.test(o.text) && !s.read.length);
  }
  const fresh = await s.call({ leadId: 'L', documentId: 'D', gallery: true });
  ok('sharing again makes a new link; the old one stays off', fresh.token !== r.token && (await s.open('/report/' + fresh.token)).code === 200 && (await s.open(T)).code === 410);
  s.docs['report_share_tokens/' + fresh.token].expiresAt = ts(Date.now() - 1);
  for (const p of ['', '/photo/0', '/zip/0', '/pdf']) ok('run out' + (p ? ', ' + p : '') + ': refused', (await s.open('/report/' + fresh.token + p)).code === 410);
  ok('an unknown link, and a photo path on a plain PDF link: refused', (await s.open('/report/NOSUCHLINK2345/photo/0')).code === 404 && (await s.open('/report/OTHERDOCS2345/photo/0')).code === 400);
  stubs = null;

  // ── the browser ──
  section('Making the report');
  function browser(o) {
    const dom = makeDom(), w = { document: dom.document, console: { warn() {}, log() {}, error() {} }, Date, Promise, JSON, Map, Math, toasts: [], rows: [], sent: [], docs: o.docs || {}, loads: [] };
    w.window = w; w.setTimeout = () => 0; w.clearTimeout = () => {}; w.addEventListener = () => {}; w.location = { hash: '' };
    w._user = { uid: o.uid || 'rep', displayName: 'Sam Rep' }; w._userClaims = Object.assign({ companyId: 'co' }, o.claims); w.db = {}; w._customerId = 'L';
    w._leads = [{ id: 'L', firstName: 'Pat', lastName: 'Example', address: '1 Example Ln' }]; w._allPhotos = o.photos || PHOTOS;
    w.showToast = (m) => w.toasts.push(m); w.nbdConfirm = async () => true; w.nbdModal = { open() {}, close() {} };
    w.NBDFlags = { enabled: (n) => (o.flag === false ? false : n === 'photoReportBuilder') };
    const isReport = (c) => /documents$/.test(c), snap = (id, d) => ({ id, exists: () => !!d, data: () => d });
    w.doc = (db, ...p) => p.join('/'); w.collection = w.doc; w.query = (c) => c; w.where = (...a) => a; w.serverTimestamp = () => 7000 + w.loads.length + Object.keys(w.docs).length;
    w.getDocs = async (c) => { if (isReport(c)) return { docs: [], forEach() {} }; const list = c === 'photos' ? w._allPhotos.map((p) => snap(p.id, p)) : Object.keys(w.docs).filter((k) => k.startsWith(c + '/')).map((k) => snap(k.split('/').pop(), w.docs[k])); return { docs: list, forEach: (f) => list.forEach(f) }; };
    w.getDoc = async (r) => snap(r, w.docs[r]);
    w.setDoc = async (r, d) => { w.docs[r] = JSON.parse(JSON.stringify(d)); }; w.updateDoc = async (r, d) => { w.docs[r] = Object.assign({}, w.docs[r], JSON.parse(JSON.stringify(d))); }; w.addDoc = async (c, d) => { w.rows.push(d); };
    w._functions = {}; w._httpsCallable = (f, name) => async (d) => { w.sent.push(Object.assign({ name }, JSON.parse(JSON.stringify(d)))); if (o.noServer) throw new Error('down'); return { data: { ok: true, url: 'https://x.example/r.pdf', path: PDF } }; };
    w.NBDDocViewer = { open: (x) => { w.view = x; } };
    vm.createContext(w);
    const run = (f) => vm.runInContext(read(JS + f), w, { filename: f });
    w.ScriptLoader = { load: async (f) => { w.loads.push(f); if (/photo-report-builder\.js/.test(f) && !o.lost) run('photo-report-builder.js'); }, loadBundle: async () => {} };
    ['photo-damage-types.js', 'claim-wording-filter.js', 'photo-report.js'].forEach(run);
    w.run = run; w.dom = dom; w.q = (x) => dom.document.querySelector(x);
    w.make = async (mode, build) => { await w.generatePhotoReport('L', mode, build); await tick(); };
    return w;
  }
  const ORIG = /ORIGINAL/;
  let w = browser({ flag: false });
  await w.make('homeowner');
  ok('switch off: no new file is fetched and nothing new is in the report or the filed row', !w.loads.length && !('details' in w.sent[0].payload) && !('gallery' in w.rows[0]) && /Uploaded|Aug 14/.test(JSON.stringify(w.sent[0].payload)));
  w = browser({});
  await w.make('homeowner');
  let sent = JSON.stringify(w.sent[0].payload) + JSON.stringify(w.rows[0]);
  ok('a homeowner report starts with all three off: none of it reaches the server or the filed row', JSON.stringify(w.sent[0].payload.details) === '{"location":false,"direction":false,"dateTime":false}' && !FACTS.test(sent), sent.match(FACTS));
  ok('and no original does either', !ORIG.test(sent));
  await w.make('adjuster');
  const ins = w.sent[1].payload.sections[0].photos[0];
  ok('an insurance report starts with all three on', ins.location === 'North slope' && ins.direction === 'Northeast' && /^Aug 14, 2026, \d+:42/.test(ins.dateLabel), JSON.stringify(ins));
  ok('coordinates never print, on any report', !/39\.12|84\.65/.test(JSON.stringify(w.sent)) && !/39\.12|84\.65/.test(JSON.stringify(w.rows)));
  await w.make('homeowner', { options: { showDate: true } });
  sent = JSON.stringify(w.sent[2].payload);
  ok('the rep turns one on: that one prints, the others do not', /Aug 14, 2026/.test(sent) && !/North slope|Northeast/.test(sent));
  await w.make('homeowner', { title: 'Your new roof', pairPicks: [{ before: 'b2', after: 'a1', caption: 'By the chimney stack' }, { before: 'b1', after: 'gone' }], notes: { closing: 'Matching shingles. Call any time.' }, sectionTitles: { before: 'Inspection' } });
  const pay = w.sent[3].payload, row4 = w.rows[3];
  ok('two photos the rep paired print together with one caption, in place of the automatic pairs', pay.pairs.length === 1 && /b2_full/.test(pay.pairs[0].before.url) && /a1_full/.test(pay.pairs[0].after.url) && pay.pairs[0].caption === 'By the chimney stack');
  ok('the title prints, and is the shared page’s title', pay.coverTagline === 'Your new roof' && row4.gallery.title === 'Your new roof' && row4.gallery.pairs[0].before === 'b2');
  ok('words that can’t go on it are left out, and the rep is told which', pay.notes.closing === 'Call any time.' && pay.sections[0].title === 'Before' && w.toasts.some((t) => /left out: “Inspection”/.test(t)), w.toasts.join(' | '));
  ok('the filed list survives the server’s own check whole', row4.gallery.sections.every((x) => x.photos.every((p) => /^[ab][12]$/.test(p.id))));
  w = browser({ noServer: true });
  await w.make('homeowner', { title: 'Your new roof', pairPicks: [{ before: 'b1', after: 'a2', caption: 'Front of the house' }] });
  ok('on screen and from the browser’s own print: the same pair and caption, the title, and no switched-off fact', /class="ba-pair"/.test(w.view.html) && /class="ba-cap">Front of the house</.test(w.view.html) && /Your new roof<\/h1>/.test(w.view.html) && !FACTS.test(w.view.html) && !ORIG.test(w.view.html), (w.view.html.match(FACTS) || []).join());
  await w.make('adjuster', { pairPicks: [{ before: 'b1', after: 'a2', caption: 'Front' }] });
  ok('an insurance report on screen shows the pair and all three facts', /class="ba-cap">Front</.test(w.view.html) && /North slope/.test(w.view.html) && /Facing Northeast/.test(w.view.html) && /Aug 14, 2026, /.test(w.view.html));
  w = browser({ lost: true });
  await w.make('homeowner');
  ok('the switch is on but its file did not load: no report at all, rather than one that tells too much', !w.sent.length && !w.view && w.toasts.some((t) => /did not load/.test(t)));
  w = browser({ photos: PHOTOS.concat(photo('n1', { phase: 'Before', urls: null, filename: undefined })) });
  await w.make('homeowner');
  ok('a photo with no stripped copy yet is left out and the rep is told', w.sent[0].payload.sections[0].photos.length === 2 && w.toasts.some((t) => /1 photo has no print copy yet/.test(t)));
  w = browser({ photos: [photo('b1', { phase: 'Before', location: 'Northeast facade', inferredLocation: { label: 'Northeast facade', source: 'heading-only' } })] });
  await w.make('adjuster', { options: { showDirection: false } });
  ok('a place guessed from the bearing alone counts as direction', !/Northeast/.test(JSON.stringify(w.sent[0].payload)));

  section('Setups');
  const B = w.NBDReportBuilder;
  ok('four ready-made ones, in words that pass the filters', B.BUILT_IN.length === 4 && B.BUILT_IN.every((x) => [x.name, x.title].concat(Object.values(x.titles || {})).every((t) => B.words(t, x.mode) === t)));
  const c = B.cleanSetup({ mode: 'x', title: 'a'.repeat(300), order: ['after', 'after', 'zz'], off: ['during', 'q'], titles: { before: ' B ', z: 'no' }, options: { cover: 'evil', columns: 9, density: 'compact', showLocation: 'yes', showPairs: 'no', other: 1 }, photos: ['b1'] });
  ok('one read from the database is put in shape; a detail switch that is not an exact yes is off', JSON.stringify(c) === JSON.stringify({ mode: 'homeowner', title: 'a'.repeat(120), order: ['after', 'before', 'during'], off: ['during'], titles: { before: 'B' }, options: { density: 'compact', showLocation: false } }), JSON.stringify(c));
  const mk = (claims, uid) => { const x = browser({ claims, uid }); x.run('photo-report-builder.js'); return x; };
  let m = mk({ role: 'manager' });
  const id = await m.NBDReportBuilder.save('Spring roofs', { mode: 'homeowner', title: 'Your new roof', options: { columns: 2 } }, '');
  const saved = m.docs['companies/co/docFormats/' + id];
  ok('a manager saves one for the company, in the shape the rules already allow', saved.kind === 'template' && saved.category === 'photoReport' && saved.status === 'active' && saved.v === 1 && saved.blocks.length === 1 && saved.createdBy === 'rep' && Object.keys(saved).every((k) => ['v', 'kind', 'name', 'category', 'desc', 'look', 'blocks', 'status', 'basedOn', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy'].includes(k)));
  const says = async (p) => { try { await p; return ''; } catch (e) { return e.message; } };
  ok('no name, a taken name, or words that can’t print: not saved', /name/.test(await says(m.NBDReportBuilder.save(' ', {}, ''))) && /already/.test(await says(m.NBDReportBuilder.save('spring ROOFS', {}, ''))) && /words/.test(await says(m.NBDReportBuilder.save('X', { title: 'Matching shingles' }, ''))));
  m.docs['companies/co/docFormats/' + id].updatedAt = 1;
  ok('someone else changed it first: theirs is not overwritten', /someone else/.test(await says(m.NBDReportBuilder.save('Spring roofs', { title: 'Mine' }, id))) && m.docs['companies/co/docFormats/' + id].blocks[0].title === 'Your new roof');
  await m.NBDReportBuilder.save('Spring roofs', { title: 'Mine' }, id);
  await m.NBDReportBuilder.takeOff(id);
  ok('taking it off the list keeps the record', m.docs['companies/co/docFormats/' + id].status === 'archived' && m.docs['companies/co/docFormats/' + id].blocks[0].title === 'Mine' && !m.NBDReportBuilder._state().saved.length);
  ok('the owner and an admin may save; a rep and a viewer may only use them', mk({ role: 'company_admin' }).NBDReportBuilder.canEdit() && mk({ companyId: undefined }, 'solo').NBDReportBuilder.canEdit() && !mk({ role: 'sales_rep' }).NBDReportBuilder.canEdit() && !mk({ role: 'viewer' }).NBDReportBuilder.canEdit() && /owner or a manager/.test(await says(mk({ role: 'sales_rep' }).NBDReportBuilder.save('X', {}, ''))));
  ok('Template Builder leaves them out of its own list', /r\.category !== 'photoReport'/.test(read(JS + 'template-builder.js')));

  section('The screen');
  async function screen(o) {
    const x = browser(o), d = x.dom.document, wrap = d.createElement('div');
    wrap.setAttribute('id', 'photoReportPicker');
    wrap.innerHTML = '<div><div><button data-prp-preset="homeowner"></button><button data-prp-preset="adjuster"></button></div><div id="prpBuilder" hidden></div><button id="prpToggle"></button><button id="prpGenerate"></button></div>';
    d.body.appendChild(wrap);
    if (d.readyState === 'loading') d.readyState = 'complete';
    x.run('customer-photo-report-picker.js');
    x.openPhotoReportPicker(); await tick(10);
    x.press = async (sel) => { const e = typeof sel === 'string' ? x.q(sel) : sel; if (!e) throw new Error('nothing to press: ' + sel); click(x.dom, e); await tick(10); };
    x.type = (sel, v, type) => { const e = x.q(sel); e.value = v; fire(x.dom, e, type || 'input'); };
    return x;
  }
  let S = await screen({ flag: false });
  ok('switch off: the screen is the one there was', !S.q('#prpSetups') && !S.q('[data-prx]') && !!S.q('[data-opt="showDate"]') && !('title' in S._prpCollect()));
  S = await screen({ claims: { role: 'manager' } });
  ok('on: pick a setup, a title, the three switches (off for a homeowner), and pairs', !!S.q('[data-prx-in="setup"]') && !!S.q('[data-prx-in="title"]') && ['showLocation', 'showDirection', 'showDate'].every((k) => S.q('.prx-sw [data-opt="' + k + '"]') && !S.q('.prx-sw [data-opt="' + k + '"]').checked) && !!S.q('[data-prx="pair"]'));
  await S.press('[data-prx="pair"]'); await S.press('[data-prx-id="b2"]');
  ok('after the before photo, it asks for the after photo, and does not offer the same one', /Tap the after photo/.test(S.q('#prpBuilder').innerHTML) && !S.q('[data-prx-id="b2"]'));
  await S.press('[data-prx-id="a2"]');
  S.type('[data-prx-in="caption"]', 'The chimney'); S.type('[data-prx-in="title"]', 'Your new roof');
  ok('both go to the report', JSON.stringify(S._prpCollect().pairPicks) === '[{"before":"b2","after":"a2","caption":"The chimney"}]' && S._prpCollect().title === 'Your new roof');
  const sel = S.q('[data-prx-in="setup"]'); sel.value = 'before-after'; if (!sel.tagName) sel.tagName = 'SELECT'; fire(S.dom, sel, 'change'); await tick(10);
  let got = S._prpCollect();
  ok('a setup sets the title, sections and layout, and keeps the pairs', got.title === 'Before & After' && got.disabledSections.join() === 'during' && got.options.columns === 2 && got.pairPicks.length === 1, JSON.stringify(got));
  await S.press('[data-prx="name"]'); S.type('[data-prx-in="name"]', 'Ours'); await S.press('[data-prx="save-new"]');
  const kept = Object.values(S.docs).find((d) => d.name === 'Ours');
  ok('saved from the screen: the setup only, never the pairs, photos or a caption', !!kept && kept.blocks[0].title === 'Before & After' && !/chimney|b2|pair[^s]/i.test(JSON.stringify(kept.blocks)) && S.toasts.includes('Setup saved for your company'), JSON.stringify(kept) + S.toasts.join());
  S = await screen({ claims: { role: 'sales_rep' }, docs: { 'companies/co/docFormats/photo-report-z': { category: 'photoReport', status: 'active', name: 'Boss’s <b>', blocks: [{ mode: 'adjuster', title: 'T' }], updatedAt: 1 } } });
  ok('a rep sees the company’s setups and no save button', S.NBDReportBuilder.setupsHtml({ mode: 'homeowner' }).includes('Boss’s &lt;b&gt;</option>') && !S.q('[data-prx="name"]'), S.q('#prpSetups').innerHTML);
  await S.press('[data-prp-preset="adjuster"]');
  ok('the insurance kind turns the three on', ['showLocation', 'showDirection', 'showDate'].every((k) => S._prpCollect().options[k] === true));
  S = await screen({ lost: true });
  ok('its file did not load: the old defaults are not sent along', S._prpCollect().options === undefined);

  section('The link, on the document’s row');
  const D = makeDom(), dw = { document: D.document, console, calls: [], copied: [], toasts: [], refreshed: 0, Date, Promise, Object };
  dw.window = dw; dw.setTimeout = () => 0; dw.navigator = { clipboard: { writeText: async (t) => dw.copied.push(t) } }; dw.showToast = (t) => dw.toasts.push(t); dw._customerId = 'L';
  let flagOn = true; dw.NBDFlags = { enabled: () => flagOn };
  dw._customerDocs = [{ id: 'D', shareUrl: 'https://made.example/report/ABC', shareEnds: new Date(Date.now() + 1e9) }];
  let choice = 'copy';
  dw.NBDCustomerDocs = { call: async (n, d) => { dw.calls.push([n, JSON.parse(JSON.stringify(d))]); return { shareUrl: 'https://made.example/report/NEW', emailed: true, sentTo: 'pat@made.example' }; }, refresh: async () => { dw.refreshed++; }, dialog: async (build) => { const box = D.document.createElement('div'); let out; build(box, (v) => { out = v; }); dw.said = box.textContent; const b = box.querySelectorAll('button'); click(D, [].find.call(b, (x) => x.textContent === ({ copy: 'Copy link', off: 'Turn off link' })[choice])); return out; } };
  vm.createContext(dw); vm.runInContext(read(JS + 'customer-doc-open.js'), dw);
  await dw.NBDDocOpen.share('D');
  ok('it says the link is on and until when; copying asks the server for nothing', /link is on/.test(dw.said) && /until/.test(dw.said) && !dw.calls.length && dw.copied[0] === 'https://made.example/report/ABC');
  choice = 'off'; await dw.NBDDocOpen.share('D');
  ok('turning it off is one tap', JSON.stringify(dw.calls) === '[["createReportShareToken",{"leadId":"L","documentId":"D","off":true}]]' && dw.refreshed === 1 && /turned off/.test(dw.toasts.slice(-1)[0]));
  dw._customerDocs[0].shareUrl = ''; await dw.NBDDocOpen.share('D');
  ok('a new link asks for the phone page, and says when it was also emailed', dw.calls[1][1].gallery === true && /emailed to pat@made\.example/.test(dw.toasts.slice(-1)[0]));
  flagOn = false; dw._customerDocs[0].shareUrl = 'https://made.example/report/ABC'; await dw.NBDDocOpen.share('D');
  ok('switch off: the button does what it did', JSON.stringify(dw.calls[2]) === '["createReportShareToken",{"leadId":"L","documentId":"D"}]');

  section('Tapping a photo on the shared page');
  const pg = makeDom(), pw = { document: pg.document, Array, Math, history: { state: null, pushState(x) { this.state = x; }, back() { this.state = null; pw.pop(); } }, addEventListener: (t, f) => { if (t === 'popstate') pw.pop = f; } };
  pw.window = pw;
  const body = /<body[^>]*>([\s\S]*)<\/body>/.exec(page.text)[1], holder = pg.document.createElement('div'); holder.innerHTML = body; pg.document.body.appendChild(holder);
  vm.createContext(pw); vm.runInContext(read(JS + 'report-gallery.js'), pw);
  const q = (x) => pg.document.querySelector(x), bar = () => q('.rg-bar').querySelector('span').textContent;
  click(pg, q('.rg-sec .rg-grid [data-rg="0"]'));
  ok('it opens large, with its words, one of three', /\/photo\/0\/full$/.test(q('.rg-big img').src || q('.rg-big img').getAttribute('src')) && /\(1 of 3\)/.test(bar()) && /Lifted shingles/.test(q('.rg-words').textContent), q('.rg-big') && bar());
  const btns = () => [].slice.call(q('.rg-nav').querySelectorAll('button'));
  click(pg, btns()[1]);
  ok('the arrow goes on', /\(2 of 3\)/.test(bar()));
  const touch = (type, x) => fire(pg, q('.rg-big'), type, { touches: [{ clientX: x, clientY: 5 }], changedTouches: [{ clientX: x, clientY: 5 }] });
  touch('touchstart', 300); touch('touchend', 100);
  ok('so does a swipe, and it stops at the last one', /\(3 of 3\)/.test(bar()) && btns()[1].disabled);
  touch('touchstart', 100); touch('touchend', 300);
  ok('a swipe the other way goes back', /\(2 of 3\)/.test(bar()));
  pw.history.back();
  ok('the phone’s back button closes the photo, not the report', !q('.rg-big'));
  done();
})().catch((e) => { console.error(e); process.exitCode = 1; });
