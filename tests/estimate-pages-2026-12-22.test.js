#!/usr/bin/env node
/*
 * estimate-pages-2026-12-22.test.js — a company's own pages around its estimate
 * (J-055, flag templateBuilder, off by default).
 *
 *   list     estimate-pages-core.js: the estimate is always in it, once
 *   server   functions/estimate-pages.js: what may ride along, the order, the page numbers
 *   render   the plain estimate is asked for and printed exactly as before
 *   builder  the ticks in the estimate builder and what they send
 *   setup    the screen on /pro/template-builder
 *
 * The PDF half runs on a stand-in for pdf-lib everywhere, and on the real one too
 * where functions/ deps are installed (CI).
 *
 * Run: node tests/estimate-pages-2026-12-22.test.js
 */
'use strict';
const path = require('path');
const Module = require('module');
const vm = require('vm');
const { read, sliceFn, loadInVm, suite, fire, click } = require('./lib/src-kit');
const P = require('../docs/pro/js/estimate-pages-core.js');
const EP = require('../functions/estimate-pages.js');
const FORMATS = require('../docs/pro/js/template-builder-formats.js');

const t = suite('Pages around an estimate');
const { ok, section } = t;
class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
const ids = (l) => l.map((p) => p.id).join();
const FN = path.join(__dirname, '..', 'functions');

(async () => {
  section('The list');
  {
    ok('nothing saved: cover, estimate, and photos switched off', ids(P.sanitizePages(null)) === 'cover,estimate,photos' && P.sanitizePages(null)[2].on === false);
    ok('…which is the plain estimate', P.plan(null, { photoCount: 4 }) === null);
    const l = P.sanitizePages([{ type: 'pdf', ref: 'p1', title: 'Shingles' }, { type: 'estimate', on: false }, { type: 'estimate' }, { type: 'cover', line: 'Hi\u0000 there', on: false }, { type: 'template', ref: 'a/../b' }, { type: 'template', ref: 't1' }, { type: 'template', ref: 't1' }, { type: 'evil' }, null]);
    ok('the estimate is there once and can\'t be hidden; the cover is first; junk and repeats go', ids(l) === 'cover,pdf-p1,estimate,template-t1,photos' && l[2].on === true && l[0].line === 'Hi there', ids(l));
    ok('there is a limit on pages of each kind', P.sanitizePages(Array.from({ length: 30 }, (_, i) => ({ type: 'template', ref: 't' + i }))).filter((p) => p.type === 'template').length === P.MAX.templates);
    ok('a page moves one step, never above the cover', ids(P.move(l, 'template-t1', -1)) === 'cover,pdf-p1,template-t1,estimate,photos' && ids(P.move(l, 'pdf-p1', -1)) === ids(l) && ids(P.move(l, 'cover', 1)) === ids(l));
    const pl = P.plan([{ type: 'cover', on: true }, { type: 'template', ref: 't1' }, { type: 'estimate' }, { type: 'photos', on: true }, { type: 'pdf', ref: 'p1' }], { skip: ['pdf-p1'], photoCount: 0 });
    ok('a plan leaves out what was unticked, and photos when none are picked', pl.cover && ids(pl.before) === 'template-t1' && !pl.after.length);
    ok('what is stored is a shape Firestore takes', !JSON.stringify(l).includes('[[') && l.every((p) => Object.values(p).every((v) => v !== undefined)));
    ['estimate-pages-core.js', 'template-builder-core.js', 'claim-wording-filter.js'].forEach((f) => ok('functions/' + f + ' is the same file the browser runs', read('functions/' + f) === read('docs/pro/js/' + f)));
  }

  section('What may ride along');
  const BUCKET = 'nobigdeal-pro.firebasestorage.app';
  const PHOTO = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/photos%2Fu%2Fa.jpg?alt=media&token=x`;
  const company = { isNbd: false, footerName: 'Sample Roofing LLC', phone: '555-0100', email: 'office@example.com', brandTag: '', colors: { primary: '#224466' }, logoUrl: '', affiliates: [] };
  const docs = new Map(), files = {};
  const ref = (k) => ({ get: async () => ({ exists: docs.has(k), data: () => docs.get(k) }), collection: (c) => ({ doc: (id) => ref(k + '/' + c + '/' + id) }) });
  const db = { doc: ref, collection: (c) => ({ doc: (id) => ref(c + '/' + id) }) };
  const bucket = { name: BUCKET, file: (p) => ({ getMetadata: async () => [{ size: files[p] ? files[p].length : 0 }], download: async () => [files[p]] }) };
  const set = (blocks, more) => docs.set('companies/co/docFormats/estimate-pages', Object.assign({ kind: 'estimatePages', status: 'active', blocks }, more || {}));
  const tpl = (id, blocks, more) => docs.set('companies/co/docFormats/' + id, Object.assign({ kind: 'template', status: 'active', name: 'About us', blocks }, more || {}));
  const pdf = (id, more) => { files[`doc-templates/own/${id}/template.pdf`] = Buffer.from('pdf-' + id); docs.set('pdfTemplates/' + id, Object.assign({ ownerUid: 'own', companyId: 'co', shared: true, title: id, sourcePath: `doc-templates/own/${id}/template.pdf`, pageCount: 2, fields: [] }, more || {})); };
  const prep = (ask, co) => EP.prepare(ask || {}, co || 'co', company, { db, bucket, HttpsError });
  const no = async (ask) => { try { await prep(ask); return ''; } catch (e) { return e.code + ' ' + e.message; } };
  {
    ok('no list saved: the plain estimate', await prep() === null);
    tpl('t1', [{ id: 'a', type: 'text', text: 'Hi {{first name}}, <b>we</b> are {{company name}}. Today is {{today}}.' }]);
    pdf('p1');
    set([{ type: 'cover', on: true, line: 'Our line' }, { type: 'template', ref: 't1', title: 'About us' }, { type: 'estimate' }, { type: 'photos', on: true, title: 'Your roof' }, { type: 'pdf', ref: 'p1', title: 'Shingles' }]);
    const r = await prep({ customer: { firstName: 'Pat', lastName: '<i>Example' }, today: '2026-12-22', photos: [{ url: PHOTO }, { url: 'https://evil.example/x.jpg' }, { url: 'http://169.254.169.254/' }, { url: PHOTO.replace(BUCKET, BUCKET + '.evil.example') }] });
    const html = r.pages['template-t1'].html;
    ok('a page is filled in from the customer and the company', /Hi Pat, &lt;b&gt;we&lt;\/b&gt; are Sample Roofing LLC\. Today is December 22, 2026\./.test(html));
    ok('it wears the company\'s own name and no script', !/no big deal|<script|\son\w+=/i.test(html));
    ok('only photos in our own storage are fetched', (r.pages.photos.html.match(/<img src/g) || []).length === 1 && r.pages.photos.html.includes('&amp;token=x') && !/evil|169\.254/.test(r.pages.photos.html));
    ok('the PDF comes as it was uploaded', r.pages['pdf-p1'].pdf.toString() === 'pdf-p1' && r.plan.line === 'Our line');
    ok('another company\'s list is never read', await prep({}, 'other') === null);
    ok('unticking everything prints the plain estimate', (set([{ type: 'cover', on: true }, { type: 'pdf', ref: 'p1' }, { type: 'estimate' }]), await prep({ skip: ['pdf-p1'] })) === null);

    const only = (type, id) => set([{ type: 'estimate' }, { type, ref: id, title: 'The page' }]);
    only('template', 't1'); tpl('t1', [{ type: 'text', text: 'x' }], { status: 'archived' });
    ok('an archived page says so', /failed-precondition “The page” isn’t in your templates/.test(await no()));
    tpl('t1', [{ type: 'text', text: 'x' }, { type: 'signatures', labels: ['Homeowner'] }]);
    ok('a page with signature lines is refused: the estimate has its own', /has signature lines/.test(await no()));
    tpl('t1', [{ type: 'text', text: 'We handle your insurance claim and negotiate with the adjuster for you.' }]);
    ok('insurance wording that oversteps is refused', /can’t print yet/.test(await no()));
    tpl('t1', FORMATS.find((f) => f.id === 'about').blocks);
    ok('About us with the “Write here” part untouched is refused', /Write here/.test(await no()));
    only('pdf', 'p1'); pdf('p1', { shared: false });
    ok('a PDF that is no longer shared is refused', /isn’t shared with your team/.test(await no()));
    pdf('p1', { companyId: 'other' });
    ok('…and so is another company\'s', /isn’t shared with your team/.test(await no()));
    pdf('p1', { fields: [{ id: 's', type: 'signature' }] });
    ok('a PDF with boxes to sign goes out on its own', /boxes to fill in or sign/.test(await no()));
    pdf('p1', { sourcePath: 'esign/own/lead/x/source.pdf' });
    ok('a template record pointing at another file is refused', /isn’t shared/.test(await no()));
    pdf('p1', { pageCount: 41 });
    ok('too many PDF pages are refused', /more than 40 pages/.test(await no()));
    pdf('p1');
  }

  section('Put together');
  {
    // A stand-in PDF is its page names, one per line.
    const make = (names) => Buffer.from(names.join('\n'));
    const fakeLib = {
      StandardFonts: { Helvetica: 'H' }, rgb: () => 'grey',
      PDFDocument: {
        load: async (b) => ({ names: b.toString().split('\n'), getPageIndices() { return this.names.map((_, i) => i); } }),
        create: async () => { const pages = []; return { copyPages: async (s, ix) => ix.map((i) => ({ name: s.names[i], drawn: [], getWidth: () => 612, drawText(x, o) { this.drawn.push(x); this.at = o; } })), addPage: (p) => pages.push(p), getPages: () => pages, embedFont: async () => ({ widthOfTextAtSize: (x) => x.length * 4 }), save: async () => Buffer.from(JSON.stringify(pages.map((p) => [p.name, p.drawn.join()]))) }; },
      },
    };
    const asked = [];
    const deps = { pdfLib: fakeLib, renderHtml: async (h) => make([h]), renderEstimate: async (css) => { asked.push(css === EP.PART_CSS.cover ? 'cover' : css === EP.PART_CSS.body ? 'body' : css === EP.PART_CSS.rest ? 'rest' : 'whole'); return make(css === EP.PART_CSS.cover ? ['cover'] : css ? ['e1', 'e2'] : ['cover', 'e1', 'e2']); } };
    const run = async (blocks, o) => { asked.length = 0; const plan = P.plan(blocks, Object.assign({ photoCount: 1 }, o || {})); const pages = {}; plan.before.concat(plan.after).forEach((p) => { pages[p.id] = p.type === 'pdf' ? { pdf: make(['x1', 'x2']) } : { html: p.id }; }); return JSON.parse((await EP.build({ plan, pages }, deps)).toString()); };
    const T1 = { type: 'template', ref: 't1' }, X = { type: 'pdf', ref: 'p1' }, E = { type: 'estimate' };
    let r = await run([{ type: 'cover', on: true }, T1, E, X, { type: 'photos', on: true }]);
    ok('cover, about us, estimate, PDF, photos: in that order', r.map((x) => x[0]).join() === 'cover,template-t1,e1,e2,x1,x2,photos', JSON.stringify(r));
    ok('one run of page numbers, and the uploaded PDF is left unmarked', r.map((x) => x[1]).join('|') === 'Page 1 of 7|Page 2 of 7|Page 3 of 7|Page 4 of 7|||Page 7 of 7');
    ok('the letterhead prints once: on the cover, not again on the estimate\'s first page', asked.join() === 'rest,cover' && /doc-band-top/.test(EP.PART_CSS.rest) && !/doc-band-top/.test(EP.PART_CSS.body), asked.join());
    r = await run([{ type: 'cover', on: true }, E, X]);
    ok('nothing before the estimate: it is rendered once, whole', asked.join() === 'whole' && r.map((x) => x[0]).join() === 'cover,e1,e2,x1,x2');
    r = await run([{ type: 'cover', on: false }, E, X]);
    ok('cover off: the estimate starts at its own first page', asked.join() === 'body' && r[0][0] === 'e1');

    let real = null; try { real = require(path.join(FN, 'node_modules', 'pdf-lib')); } catch (_) { /* no functions/ deps here */ }
    if (real) {
      const sheet = async (n, w) => { const d = await real.PDFDocument.create(); for (let i = 0; i < n; i++) d.addPage([w, 792]); return Buffer.from(await d.save()); };
      const plan = P.plan([{ type: 'cover', on: true }, T1, E, X], {});
      const out = await EP.build({ plan, pages: { 'template-t1': { html: 'x' }, 'pdf-p1': { pdf: await sheet(2, 500) } } }, { pdfLib: real, renderHtml: () => sheet(1, 611), renderEstimate: (css) => sheet(css === EP.PART_CSS.cover ? 1 : 3, 612) });
      const back = await real.PDFDocument.load(out);
      ok('real pdf-lib: every page is there, in order', back.getPages().map((p) => p.getWidth()).join() === '612,611,612,612,612,500,500');
    } else console.log('  · real pdf-lib check skipped (functions/ deps not installed)');
  }

  section('The estimate itself');
  {
    // renderPdf for real, with Firebase, Handlebars and Chromium stood in for. A "PDF" is what Chromium was handed.
    const load = Module._load, shots = [];
    const page = () => { let html = ''; return { setContent: async (h) => { html = h; }, evaluate: async () => {}, evaluateHandle: async () => {}, close: async () => {}, pdf: async (o) => { shots.push({ html, foot: o.footerTemplate }); return Buffer.from('pdf'); } }; };
    const pdfDoc = { copyPages: async () => [{ getWidth: () => 612, drawText() {} }], addPage() {}, getPages: () => [], embedFont: async () => ({ widthOfTextAtSize: () => 1 }), save: async () => Buffer.from('merged'), getPageIndices: () => [0] };
    const saves = [];
    const stubs = {
      'firebase-functions/v2/https': { onCall: (_o, fn) => fn, HttpsError }, 'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
      'firebase-admin/firestore': { getFirestore: () => db, FieldValue: { serverTimestamp: () => 0, increment: () => 0, delete: () => 0 } },
      'firebase-admin/storage': { getStorage: () => ({ bucket: () => Object.assign({}, bucket, { file: (x) => Object.assign(bucket.file(x), { save: async (b) => { saves.push(b.toString()); }, getSignedUrl: async () => ['https://signed'] }) }) }) },
      './shared': { callableRateLimit: async () => {}, assertNotViewer() {} }, './integrations/sentry': { withSentry: (_n, fn) => fn },
      handlebars: { partials: {}, helpers: {}, registerPartial() {}, registerHelper() {}, SafeString: String, compile: () => (c) => JSON.stringify(c) },
      'puppeteer-core': { launch: async () => ({ newPage: async () => page(), connected: true, isConnected: () => true, on() {}, process: () => null }) },
      '@sparticuz/chromium': { args: [], executablePath: async () => '/x', headless: true, setGraphicsMode: false },
      'pdf-lib': { StandardFonts: {}, rgb: () => 0, PDFDocument: { create: async () => pdfDoc, load: async () => pdfDoc } },
    };
    Module._load = function (q) { return Object.prototype.hasOwnProperty.call(stubs, q) ? stubs[q] : load.apply(this, arguments); };
    docs.set('companyProfile/co', { brand: { legalName: 'Sample Roofing LLC', contact: {} } });
    const R = require(path.join(FN, 'render-pdf.js')), PAY = { total: 12000, lines: [{ description: 'Tear off' }], coverTagline: 'Usual' };
    const render = async (pages, template) => { shots.length = 0; saves.length = 0; await R.renderPdf({ auth: { uid: 'rep', token: { companyId: 'co', role: 'sales_rep' } }, data: Object.assign({ template: template || 'estimate', payload: JSON.parse(JSON.stringify(PAY)) }, pages ? { pages } : {}) }); return { shots: shots.slice(), saved: saves[0] }; };
    const plainOne = await render(null);
    tpl('t1', [{ type: 'text', text: 'We are {{company name}}.' }]);
    set([{ type: 'cover', on: true, line: 'Our line' }, { type: 'template', ref: 't1', title: 'About us' }, { type: 'estimate' }]);
    const asked = await render({}), notAsked = await render(null), invoice = await render({}, 'invoice');
    ok('with pages set up but not asked for, the estimate prints exactly as before', plainOne.shots.length === 1 && JSON.stringify(notAsked.shots) === JSON.stringify(plainOne.shots) && plainOne.saved === 'pdf' && /class="pageNumber"/.test(plainOne.shots[0].foot));
    ok('no other document takes them', invoice.shots.length === 1 && invoice.saved === 'pdf');
    // Undo the only two things that may differ, the cover line and the part's styles, and the estimate is the same one.
    const same = asked.shots.filter((x) => x.html.includes('Tear off')).map((x) => [EP.PART_CSS.cover, EP.PART_CSS.rest].reduce((h, c) => h.split(JSON.stringify(c).slice(1, -1)).join(''), x.html).split('Our line').join('Usual'));
    ok('asked for: the same estimate, price and all, cut in two, with About us rendered beside it', asked.shots.length === 3 && same.length === 2 && same.every((h) => h === plainOne.shots[0].html) && asked.saved === 'merged' && asked.shots.some((x) => x.html.includes('We are Sample Roofing LLC.')));
    ok('page numbers wait until everything is together', asked.shots.every((x) => !/class="pageNumber"/.test(x.foot)));
    Module._load = load;
    ok('the cover partial is followed by a section, which is what the cut relies on', /\{\{> coverPage[\s\S]*?\}\}\s*(\{\{!--[\s\S]*?--\}\}\s*)?<section class="page-break">/.test(read('functions/print/templates/estimate.hbs')));
    ok('the signed copy never carries these pages', !/estimate-pages/.test(read('functions/estimate-esign-pdf.js')));

    // The builder's own render call, run for real with everything around it faked.
    const send = async (format, own, fail) => {
      const calls = [], opened = [], toasts = [];
      const ctx = vm.createContext({ console, Object, Date, String, Error, save() {}, _unsavedNow: () => true, _buildEstimatePayload: () => ({ preparedFor: { name: 'Pat' }, total: 100 }), state: { customer: {} } });
      ctx.window = { _functions: {}, _httpsCallable: () => async (d) => { calls.push(d); if (fail && d.pages) throw Object.assign(new Error('“About us” can’t print yet.'), { code: 'functions/failed-precondition' }); return { data: { ok: true, url: 'https://x/y.pdf' } }; }, NBDDocViewer: { open: (o) => opened.push(o) }, showToast: (m) => toasts.push(m) };
      if (own !== undefined) ctx.window.NBDEstimatePages = { forRender: async () => own, why: (e) => e.message + ' This copy is the estimate without them.' };
      if (own === 'offline') { ctx.window.NBDEstimatePages = undefined; ctx.window.NBDFlags = { enabled: () => true }; ctx.window.ScriptLoader = { load: async () => { throw new Error('offline'); } }; }
      const ui = read('docs/pro/js/estimate-v2-ui.js');
      const fn = vm.runInContext(sliceFn(ui, '_loadOwnPages') + ';' + sliceFn(ui, '_estimateCheck') + ';(' + sliceFn(ui, '_tryServerRenderEstimate') + ')', ctx);
      const done = await fn(format, {}, { estimate: { number: 7 } }, '<p>preview</p>');
      return { calls, opened, toasts, done };
    };
    let s = await send('retail-quote', undefined);
    ok('switch off: the request and the preview are what they were', s.done === true && s.calls.length === 1 && Object.keys(s.calls[0]).join() === 'template,payload,filename' && s.opened[0].html === '<p>preview</p>');
    s = await send('retail-quote', null);
    ok('…and the same with nothing set up', Object.keys(s.calls[0]).join() === 'template,payload,filename' && s.opened[0].html === '<p>preview</p>');
    s = await send('retail-quote', { skip: [] });
    ok('with pages, the viewer offers the whole PDF, not an estimate-only preview', s.calls.length === 1 && !!s.calls[0].pages && s.opened[0].html === undefined && s.opened[0].url === 'https://x/y.pdf');
    s = await send('retail-quote', 'offline');
    ok('pages that can\'t be fetched: the rep is told, and the estimate still prints', s.calls.length === 1 && !s.calls[0].pages && s.toasts.some((m) => /without them/.test(m)) && s.opened[0].html === '<p>preview</p>');
    s = await send('internal-view', { skip: [] });
    ok('the Internal View never asks for them', !s.calls[0].pages);
    s = await send('retail-quote', { skip: [] }, true);
    ok('a page that can\'t be added: the rep hears why and still gets the estimate', s.calls.length === 2 && !s.calls[1].pages && s.toasts.some((m) => /can’t print yet.*without them/.test(m)) && s.opened[0].html === '<p>preview</p>');
  }

  section('In the estimate builder');
  {
    const boot = (flag, blocks) => {
      const reads = [];
      const ctx = loadInVm([], { NBDFlags: { enabled: (n) => flag && n === 'templateBuilder' }, db: {}, _userClaims: { companyId: 'co' }, _user: { uid: 'u' }, doc: (_d, ...p) => p.join('/'), getDoc: async (p) => { reads.push(p); return { exists: () => !!blocks, data: () => ({ kind: 'estimatePages', status: 'active', blocks }) }; } }, { dom: true });
      ['estimate-pages-core', 'estimate-pages'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f + '.js'), ctx));
      const host = ctx.document.createElement('div'); host.hidden = true; ctx.document.body.appendChild(host);
      return { ctx, host, reads, api: ctx.NBDEstimatePages, tick: () => new Promise((r) => setImmediate(r)) };
    };
    const LIST = [{ type: 'cover', on: true }, { type: 'template', ref: 't1', title: 'About us' }, { type: 'estimate' }, { type: 'photos', on: true, title: 'Your roof' }];
    let b = boot(false, LIST); b.api.mount(b.host, { photos: [] }); await b.tick();
    ok('switch off: nothing shows, nothing is read, nothing is asked for', b.host.hidden === true && !b.reads.length && await b.api.forRender({ photos: [] }) === null);
    b = boot(true, null); b.api.mount(b.host, {}); await b.tick();
    ok('nothing set up: nothing shows', b.host.hidden === true && await b.api.forRender({}) === null && b.reads[0] === 'companies/co/docFormats/estimate-pages');
    b = boot(true, LIST); b.api.mount(b.host, { photos: [], leadId: 'L1' }); await b.tick();
    const ticks = () => b.host.querySelectorAll('input');
    ok('each page has a tick, and photos wait for a photo', b.host.hidden === false && ticks().length === 3 && ticks()[2].disabled === true && b.host.textContent.includes('tap photos above'));
    b.api.mount(b.host, { photos: [{ url: 'p' }], leadId: 'L1' });
    ticks()[1].checked = false; fire(b.ctx.__dom, ticks()[1], 'change');
    let ask = await b.api.forRender({ photos: [{ id: 'x', url: 'p' }], customer: { firstName: 'Pat', notes: 'private', claimNumber: '1' }, today: '2026-12-22' });
    ok('an unticked page is left out this time', ask.skip.join() === 'template-t1');
    ok('only the customer\'s contact details go along', Object.keys(ask.customer).join() === 'firstName' && JSON.stringify(ask.photos) === '[{"url":"p"}]');
    b.api.mount(b.host, { photos: [], leadId: 'L2' });
    ask = await b.api.forRender({ photos: [] });
    ok('the next customer starts with every page on', !ask.skip.length && ticks()[1].checked === true);
const fetchPages = async (flag, broken) => {
      const asked = [];
      const ctx = vm.createContext({ Promise });
      ctx.window = { NBDFlags: { enabled: (n) => flag && n === 'templateBuilder' }, ScriptLoader: { load: async (src) => {
        asked.push(src.replace(/\?v=\d+$/, ''));
        if (broken) throw new Error('offline');
        if (/estimate-pages\.js/.test(src)) ctx.window.NBDEstimatePages = { ready: true };
      } } };
      const load = vm.runInContext('(' + sliceFn(read('docs/pro/js/estimate-v2-ui.js'), '_loadOwnPages') + ')', ctx);
      let got; try { got = await load(); } catch (e) { got = e.message; }
      return { asked, got };
    };
    let f = await fetchPages(false);
    ok('switch off: the builder never fetches these files', f.got === null && !f.asked.length);
    f = await fetchPages(true);
    ok('switch on: the rules load first, then the pages', f.got.ready === true && f.asked.join() === '/pro/js/estimate-pages-core.js,/pro/js/estimate-pages.js');
    ok('a dropped signal is an error, not "no pages"', (await fetchPages(true, true)).got === 'offline');
    ok('the loader every page boots with doesn\'t name them', !/estimate-pages/.test(read('docs/pro/js/script-loader.js')));
  }

  section('Setting it up');
  {
    const boot = async (over) => {
      const saved = [];
      const ctx = loadInVm([], { setTimeout: () => 0, clearTimeout() {} }, { dom: true });
      ctx.document.createTextNode = (s) => { const n = ctx.document.createElement('span'); n.textContent = s; return n; };
      ['template-builder-core', 'template-builder-formats', 'estimate-pages-core', 'template-builder-ui'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f + '.js'), ctx));
      const host = ctx.document.createElement('main'); ctx.document.body.appendChild(host);
      const app = await ctx.NBDTemplateBuilderUI.mount(host, Object.assign({ canEdit: true, brand: () => ({ brand: {} }), load: async () => ({ templates: [{ id: 't1', name: 'About us', blocks: [], status: 'active' }], looks: [] }),
        pages: { load: async () => null, save: async (l) => { saved.push(l); }, pdfs: async () => [{ id: 'p1', title: 'Shingle colors', pageCount: 2, boxes: false }, { id: 'p2', title: 'Contract', pageCount: 9, boxes: true }] } }, over || {}));
      const btn = (x) => host.querySelectorAll('button').filter((b) => b.textContent === x || b.getAttribute('aria-label') === x)[0];
      const pick = (i, v) => { const s = host.querySelectorAll('select')[i]; s.value = v; fire(ctx.__dom, s, 'change'); };
      return { ctx, host, app, saved, btn, pick, press: (x) => click(ctx.__dom, btn(x)), tick: () => new Promise((r) => setImmediate(r)) };
    };
    let a = await boot(); a.press('Set up estimate pages'); await a.tick(); await a.tick();
    ok('it opens on the plain estimate', a.app.state.screen === 'pages' && ids(a.app.state.pages) === 'cover,estimate,photos' && a.host.textContent.includes('stays just the estimate'));
    ok('a PDF with boxes to sign isn\'t offered', !a.host.textContent.includes('Contract (9'));
    a.pick(0, 't1'); a.pick(a.host.querySelectorAll('select').length - 1, 'p1');
    ok('a page that can\'t print yet says why, before it is needed', a.host.textContent.includes('It can’t print yet. Add at least one block.'));
    ok('a template and a PDF go on the end', ids(a.app.state.pages) === 'cover,estimate,photos,template-t1,pdf-p1', ids(a.app.state.pages));
    a.press('Move About us up'); a.press('Move About us up');
    ok('and move above the estimate', ids(a.app.state.pages) === 'cover,template-t1,estimate,photos,pdf-p1');
    ok('the estimate has no tick to hide it', a.host.querySelectorAll('input').filter((i) => i.getAttribute('type') === 'checkbox').length === 4);
    a.press('← Templates');
    ok('leaving with changes asks first', a.app.state.screen === 'pages' && a.host.textContent.includes('aren’t saved'));
    a.press('Save'); await a.tick();
    ok('Save keeps the list', a.saved.length === 1 && ids(a.saved[0]) === 'cover,template-t1,estimate,photos,pdf-p1' && a.app.state.dirty === false);
    ok('…and Save doesn\'t promise what won\'t happen', a.host.textContent.includes('Saved, but “About us” can’t print yet') && !a.host.textContent.includes('Your next estimate prints with these pages'));
    a = await boot({ load: async () => ({ templates: [{ id: 't1', name: 'About us', blocks: [{ type: 'text', text: 'Hi' }], status: 'active' }, { id: 't2', name: 'Walk through', blocks: [{ type: 'text', text: 'Hi' }, { type: 'signatures', labels: ['Customer'] }], status: 'active' }], looks: [] }) });
    a.press('Set up estimate pages'); await a.tick(); await a.tick(); a.pick(0, 't1');
    ok('a finished page has nothing to say', !a.host.textContent.includes('can’t print'));
    a.pick(0, 't2');
    ok('one with signature lines says so', a.host.textContent.includes('It has signature lines, so it can’t print here.'));
    a = await boot({ canEdit: false });
    ok('someone who can\'t edit templates can\'t set this up', !a.btn('Set up estimate pages'));
  }
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
