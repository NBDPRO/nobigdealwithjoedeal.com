#!/usr/bin/env node
/*
 * roof-check-findings-2026-12-29.test.js: the Roof Condition Report with facts, limits and findings apart
 * (flag roofCheckFindings, off; ADD-46). The real report engine, findings module and claim filter run in a vm, and the
 * real PDF template is filled in: with Handlebars where functions/node_modules has it, and always with the small
 * reader below, which knows only the tags those two files use and throws on any other.
 *
 * Every job and name is made up. Zero deps. Run: node tests/roof-check-findings-2026-12-29.test.js
 */
'use strict';
const path = require('path');
const K = require('./lib/src-kit');
const { ok, section, done } = K.suite('Roof check findings');
const RF = require('../docs/pro/js/roof-check-findings.js');
const CW = require('../docs/pro/js/claim-wording-filter.js');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── the PDF template, filled in ──────────────────────────────────────
const PRINT = 'functions/print/';
const PARTIALS = { roofCheckFindings: K.read(PRINT + 'partials/roofCheckFindings.hbs'), roofCheckPhoto: K.read(PRINT + 'partials/roofCheckPhoto.hbs'), coverPage: '' };
const TPL = K.read(PRINT + 'templates/inspection.hbs').replace(/\{\{> coverPage[\s\S]*?\}\}/, '');
const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"'`=]/g, (c) => '&#' + c.charCodeAt(0) + ';');
function fill(src, ctx, root) {
  const toks = src.replace(/\{\{!--[\s\S]*?--\}\}/g, '').split(/(\{\{[^}]*\}\})/);
  const val = (p, c) => p.replace(/^@root\./, () => { c = root; return ''; }).split('.').reduce((o, k) => (k === 'this' ? o : o == null ? undefined : o[k]), c);
  const truthy = (v) => (Array.isArray(v) ? v.length > 0 : !!v);
  let i = 0;
  function run(c, live) {
    let out = '';
    for (; i < toks.length; i++) {
      const m = /^\{\{(.*)\}\}$/.exec(toks[i]);
      if (!m) { if (live) out += toks[i]; continue; }
      const t = m[1].trim(), a = t.split(/\s+/);
      if (t === 'else' || a[0][0] === '/') return out;
      if (a[0] === '#if' && live && !/^\(/.test(a[1])) {
        const yes = truthy(val(a[1], c)); i++;
        out += run(c, yes);
        if (toks[i] === '{{else}}') { i++; out += run(c, !yes); }
      } else if (a[0] === '#each' && live) {
        const at = ++i, items = val(a[1], c) || [];
        if (!items.length) run(c, false);
        items.forEach((x) => { i = at; out += run(x, true); });
      } else if (a[0][0] === '#') { i++; run(c, false); if (toks[i] === '{{else}}') { i++; run(c, false); } }
      else if (!live) continue;
      else if (a[0] === '>') out += fill(PARTIALS[a[1]], a[2] ? val(a[2], c) : c, root);
      else if (a[0] === 'severityClass' || a[0] === 'money') out += escHtml(val(a[1], c));
      else if (a.length === 1) out += escHtml(val(t, c));
      else throw new Error('a tag this reader does not know: ' + t);
    }
    return out;
  }
  return run(ctx, true);
}
let HB = null;
try { HB = require(path.join(K.ROOT, 'functions/node_modules/handlebars')).create(); } catch (e) { /* not installed here: the reader alone */ }
function realFill(ctx) {
  const h = (n, f) => HB.registerHelper(n, f);
  h('severityClass', (c) => String(c || '')); h('money', String); h('inc', (n) => n + 1); h('gt', (a, b) => a > b); h('eq', (a, b) => a === b); h('len', (v) => (Array.isArray(v) ? v.length : 0));
  Object.keys(PARTIALS).forEach((n) => HB.registerPartial(n, PARTIALS[n]));
  return HB.compile(TPL)(ctx);
}
const words = (h) => String(h).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#0?(\d+);/g, (m, n) => String.fromCharCode(n)).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// ── the engine ───────────────────────────────────────────────────────
function world(flag, more) {
  const w = Object.assign({
    setTimeout, clearTimeout, Blob: function () {}, FormData: function () { this.entries = () => []; }, showToast: (m, k) => w.toasts.push([k, m]), toasts: [],
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    _user: { uid: 'owner-1', displayName: 'Sam Rep' }, _userClaims: { companyId: 'co-1', role: 'company_admin' }, db: {},
    _leads: [{ id: 'L1', name: 'Pat Sample', address: '1 Test St' }],
    NBDFlags: { enabled: (n) => n === 'roofCheckFindings' && flag },
  }, more || {});
  const files = ['docs/pro/js/claim-wording-filter.js', 'docs/pro/js/inspection-report-engine.js'];
  if (!more || !more.lazy) files.push('docs/pro/js/roof-check-findings.js');
  return K.loadInVm(files, w, { dom: true });
}
const pic = (n, x) => Object.assign({ url: 'https://pics.test/' + n, typed: '', where: '', stamp: '', scaleNote: '' }, x);
const FULL = () => ({
  inspectorName: 'Sam Rep', inspectionDate: '2026-12-29', roofType: 'Asphalt shingle',
  components: {
    'Gutters': { condition: 'Fair', saw: 'Leaves in the gutters.', limit: '', notes: 'The gutters should be cleaned.' },
    'Flashing (Pipe Boots)': { condition: 'Poor', saw: 'The rubber collar around the pipe is <b>cracked</b>.', limit: '', notes: 'The pipe boot is worn and should be replaced.' },
    'Shingles/Material': { condition: 'Critical', saw: 'Four shingles are missing.', limit: 'Steep. Seen from a ladder, not walked.', notes: 'Replace them. Insurance will cover a full replacement.' },
    'Skylights': { condition: 'Good', saw: '', limit: '', notes: '' },
    'Decking': { condition: '', saw: '', limit: 'Hidden under the shingles.', notes: '' },
  },
  damageAssessment: { type: 'Wind damage', severity: 3, area: '40', location: 'Back slope', description: 'Shingles were on the lawn.', summary: '' },
  photos: [pic(1, { typed: 'Cracked collar', where: 'Back slope · Severe', stamp: 'Dec 29, 2026' }), pic(2, { typed: 'Same boot, closer' }), pic(3, { typed: 'The yard', scaleNote: 'coin' })],
  photoParts: [{ url: 'https://pics.test/1', part: 'Flashing (Pipe Boots)' }, { url: 'https://pics.test/2', part: 'Flashing (Pipe Boots)' }, { url: 'https://pics.test/3', part: 'Gone part' }],
});

(async () => {
  section('The report with the switch off is the report as it was');
  {
    const off = world(false), h = off.InspectionReportEngine.generateReport('L1', 'full-inspection', FULL());
    ok('the old table and the old photo page print, and nothing of the new pages', /Roof Components Checklist/.test(h) && /Photo Documentation/.test(h) && !/rf-|What we found|What we saw/.test(h));
    const p = off.InspectionReportEngine._buildInspectionPayload({ leadId: 'L1', data: FULL() });
    ok('the PDF is asked for exactly what it was asked for before', !('check' in p) && /^INS-/.test(p.reportNumber));
    const t = words(fill(TPL, { summary: { headline: 'H' }, findings: [{ component: 'Gutters', condition: 'Fair', notes: 'n' }] }, {}));
    const said = (s) => t.indexOf(s) !== -1;
    ok('the PDF template without `check` prints its old pages', said('At a Glance H') && said('Component Findings') && said('Gutters Fair n') && !said('What we'), t);
    const asked = [], lazy = world(false, { lazy: true, ScriptLoader: { load: async (s) => { asked.push(s); } } });
    lazy.document.body.innerHTML = '<div id="box"></div>'; lazy.document.getElementById = (id) => lazy.document.body.querySelector('#' + id);
    await lazy.InspectionReportEngine.openBuilder('box', 'L1', 'full-inspection');
    ok('opening the builder fetches nothing new', asked.length === 0);
    lazy.NBDFlags.enabled = (n) => n === 'roofCheckFindings';
    await lazy.InspectionReportEngine.openBuilder('box', 'L1', 'full-inspection');
    ok('with the switch on it fetches the one file, by the name it is kept under', asked.length === 1 && K.exists('docs/pro/' + asked[0].split('?')[0]), asked);
    ok('and if that file does not arrive, the old builder still opens', /Create Roof Report/.test(lazy.document.body.textContent) && lazy.InspectionReportEngine._findings() === null);
  }

  section('The summary is counted from what was entered');
  const m = RF.report(Object.assign({ parts: ['Shingles/Material', 'Flashing (Pipe Boots)', 'Gutters', 'Skylights', 'Decking', 'Soffit'], damage: FULL().damageAssessment }, FULL()));
  ok('work first is Critical, then Poor; then to watch; then what could not be seen', same(m.groups.map((g) => [g.title, g.items.map((i) => i.part)]), [['Needs work first', ['Shingles/Material', 'Flashing (Pipe Boots)']], ['Worth watching', ['Gutters']], ['Could not be fully seen', ['Shingles/Material', 'Decking']]]), m.groups);
  ok('the counts', m.headline === '2 parts need work first.' && m.counts === 'We rated 4 parts: 2 need work first, 1 is worth watching and 1 is in good condition. 2 parts could not be fully seen.', [m.headline, m.counts]);
  ok('a part nobody filled in is not on the report', !m.rows.some((r) => r.part === 'Soffit') && m.rows.length === 5);
  const head = (c) => RF.report({ parts: Object.keys(c), components: c });
  const C = (condition, limit) => ({ condition, saw: '', limit: limit || '', notes: '' });
  ok('one part to watch, none that needs work', head({ A: C('Fair') }).headline === 'No part we rated needs work first. 1 part is worth watching.');
  ok('all good says so only for the parts that were rated', head({ A: C('Good'), B: C('Good'), D: C('', 'Covered with snow or ice.') }).headline === 'The 2 parts we rated are in good condition.' && head({ A: C('Good') }).headline === 'The 1 part we rated is in good condition.');
  ok('a part seen but not rated is never called good', head({ A: { saw: 'Moss.', notes: '' } }).headline === 'No part was given a condition.' && head({ A: { saw: 'Moss.' } }).counts === '');
  ok('nothing entered prints no summary and no parts page', head({}).headline === '' && RF.summaryHtml(head({})) === '' && RF.partsHtml(head({})) === '');

  section('Facts, limits and findings print apart, the same on the screen and in the PDF');
  const on = world(true), E = on.InspectionReportEngine;
  const screen = E.generateReport('L1', 'full-inspection', FULL());
  const payload = E._claimSafe(E._buildInspectionPayload({ leadId: 'L1', data: FULL() }));
  const pdfs = [['the reader', fill(TPL, payload, payload)]].concat(HB ? [['Handlebars', realFill(payload)]] : []);
  const cut = (h, a, b) => { const t = words(h), i = t.indexOf(a), j = b ? t.indexOf(b, i) : t.length; if (i === -1 || j === -1) throw new Error('not in the paper: ' + a + ' … ' + b); return t.slice(i, j).trim(); };
  const boot = cut(screen, 'Flashing (Pipe Boots) What we saw', 'Gutters');
  ok('each under its own label', /What we saw The rubber collar around the pipe is <b>cracked<\/b>\. What we think Poor The pipe boot is worn/.test(boot), boot);
  ok('its photos sit with it, and a photo whose part is not on the report goes to the end', /Cracked collar Back slope · Severe Dec 29, 2026 Same boot, closer/.test(boot) && /More photos The yard Scale: coin/.test(words(screen)), boot);
  ok('what was typed is escaped', !/<b>cracked/.test(screen) && !pdfs.some((p) => /<b>cracked/.test(p[1])));
  pdfs.forEach(([who, h]) => {
    ok(who + ': the summary reads the same', cut(h, 'What we found', 'Property Overview') === cut(screen, 'What we found', 'Property Overview'), [cut(h, 'What we found', 'Property Overview'), cut(screen, 'What we found', 'Property Overview')]);
    const tail = (x, end) => cut(x, 'Part by part', end);
    ok(who + ': the parts, the notes and the photos read the same', tail(h, 'This report was prepared') === tail(screen, 'Signature'), [tail(h, 'This report was prepared'), tail(screen, 'Signature')]);
    ok(who + ': so does the small print', RF.WORDS.small.every((s) => words(h).includes(s) && words(screen).includes(s)));
  });
  ok('a claim promise is taken out of both, and out of the summary', /Replace them\./.test(screen) && !/Insurance will cover/.test(screen + pdfs[0][1]));
  {
    const sent = async (w) => {
      let got = null;
      w._functions = {}; w.open = () => {};
      w._httpsCallable = () => async (x) => { got = x; return { data: { ok: true, url: 'https://pdf.test/1' } }; };
      await w.InspectionReportEngine._tryServerRender({ leadId: 'L1', data: FULL() });
      return got;
    };
    const now = await sent(on), before = await sent(world(false));
    ok('what is sent for the PDF carries the pages, and the file is not named an inspection', now.filename.startsWith('Roof-Check-Pat-Sample-RC-') && now.payload.check.rows.length === 5, now.filename);
    ok('with the switch off the file keeps its name', before.filename.startsWith('Inspection-Pat-Sample-INS-') && !before.payload.check, before.filename);
  }

  section('No AI words, and no cause nobody typed');
  {
    const f = RF.photoFields({ aiSuggestion: { caption: 'Hail damage', severity: 'severe' }, aiAnalysis: { severity: 'severe', observations: ['Hail hits'] }, location: 'front_slope' });
    ok('an AI caption never reaches the report', same(f, { typed: '', where: 'Front slope', tag: 'front_slope' }), f);
    const d = FULL(); d.photos[2].aiAnalysis = { severity: 'severe', observations: ['Hail hits'] }; d.photos[2].description = 'Hail damage';
    ok('nor does the AI box', !/Hail|AI Assessment/.test(E.generateReport('L1', 'full-inspection', d)));
    on._photoCache = { L1: [{ url: 'https://pics.test/1', aiSuggestion: { caption: 'Hail damage' } }] };
    ok('nor the cover', E._buildInspectionPayload({ leadId: 'L1', data: Object.assign(FULL(), { photos: [pic(1)] }) }).coverCaption === null);
  }

  section('The built-in words');
  const all = [];
  Object.keys(RF.STARTERS).forEach((p) => RF.STARTERS[p].forEach((r) => all.push(r[0], r[1])));
  const W = Object.keys(RF.WORDS).filter((k) => k !== 'small').map((k) => RF.WORDS[k]);
  const built = all.concat(RF.GOOD, RF.LIMITS, W);
  ok('every one passes the test a company sentence has to pass', built.every((s) => RF.whyNot(s) === ''), built.filter((s) => RF.whyNot(s)));
  ok('and the claim filter leaves every one alone, the small print too', built.concat(RF.WORDS.small).every((s) => CW.cleanText(s) === s));
  const step = K.parseTags(E._renderInspectionDetails({ leadId: 'L1', templateId: 'full-inspection', data: {} }));
  const parts = step.$$('details').map((d) => d.attr('data-rf-part'));
  ok('every starter belongs to a part the report has', parts.length === 21 && Object.keys(RF.STARTERS).every((p) => parts.indexOf(p) !== -1), parts);
  ok('a sentence the report may not carry is refused, with the reason', ['The roof was inspected.', 'Hail hit the vent.', 'Insurance should pay.', 'The new shingles match.', 'Under warranty.', 'It costs $200.', 'About 5 years left.'].every((s) => RF.whyNot(s)) && RF.whyNot('The rubber collar is cracked.') === '');
  ok('our own visit is a roof check; somebody else’s inspection keeps its name', RF.houseWords('Seen during our roof inspection. We inspected the ridge.') === 'Seen during our roof check. We checked the ridge.' && RF.houseWords('The city inspection and your home inspection.') === 'The city inspection and your home inspection.');

  section('The company’s ready sentences');
  {
    let b = RF.change([], 'Gutters', { add: { id: 'own-1', saw: 'The gutter leaks at a seam.', think: 'Reseal the seam.' } });
    ok('its own come first, then the starters', same(RF.readyFor(b, 'Gutters').map((r) => r.id), ['own-1', 'std-1', 'std-2', 'std-good']));
    b = RF.change(b, 'Gutters', { remove: 'std-1' });
    ok('a starter comes off for this part only, and can come back', !RF.readyFor(b, 'Gutters').some((r) => r.id === 'std-1') && RF.readyFor(b, 'Fascia').some((r) => r.id === 'std-1') && RF.readyFor(RF.change(b, 'Gutters', { restore: true }), 'Gutters').length === 4);
    ok('taking off the last change leaves nothing behind', same(RF.change(RF.change(b, 'Gutters', { restore: true }), 'Gutters', { remove: 'own-1' }), []));
    ok('what comes back from the database is checked', same(RF.cleanBlocks([null, { part: 'Gutters', rows: [{ id: 'x' }, { saw: 'no id' }, { id: 'y', saw: 5, think: 'z'.repeat(400) }], off: [3] }, { part: 'Gutters' }]), [{ part: 'Gutters', rows: [{ id: 'y', saw: '5', think: 'z'.repeat(240) }], off: [] }]) && same(RF.cleanBlocks('x'), []));
  }

  section('The builder: tap, edit, save for the team');
  const saved = { doc: null }, wrote = [];
  const fire = { doc: (db, ...p) => p.join('/'), serverTimestamp: () => 'now', nbdConfirm: async () => true,
    getDoc: async () => ({ exists: () => !!saved.doc, data: () => saved.doc, metadata: { fromCache: !!saved.offline } }),
    setDoc: async (r, d) => { wrote.push([r, d]); saved.doc = JSON.parse(JSON.stringify(d)); }, updateDoc: async (r, d) => { wrote.push([r, d]); Object.assign(saved.doc, JSON.parse(JSON.stringify(d))); } };
  async function builder(role) {
    const w = world(true, Object.assign({}, fire, { _userClaims: { companyId: 'co-1', role } }));
    const host = w.document.createElement('div'); w.document.body.appendChild(host);
    host.innerHTML = w.NBDRoofFindings.formHtml(['Gutters', 'Decking'], ['Good', 'Fair'], { Gutters: { condition: 'Fair', saw: '', limit: '', notes: '' } });
    host.querySelectorAll('textarea').forEach((t) => { t.value = t.textContent; });
    host.querySelectorAll('select').forEach((s) => { const o = s.querySelectorAll('option').filter((x) => x.attrs.selected != null)[0]; s.value = o ? o.getAttribute('value') : ''; });
    await w.NBDRoofFindings.bind(host);
    const row = host.querySelector('[data-rf-part="Gutters"]'), box = (k) => row.querySelector('[data-rf-in="' + k + '"]');
    const click = async (sel) => { K.click(w.__dom, row.querySelector(sel)); for (let i = 0; i < 12; i++) await null; await new Promise((r) => setTimeout(r, 0)); };
    return { w, host, row, box, click };
  }
  {
    const b = await builder('manager');
    await b.click('[data-id="std-2"]');
    ok('one tap fills the fact and the finding, each in its own box, and leaves the condition to the person', b.box('saw').value === 'The gutters have leaves and debris in them.' && b.box('notes').value === 'The gutters should be cleaned.' && b.box('condition').value === 'Fair');
    await b.click('[data-id="std-2"]');
    ok('tapping it twice does not say it twice', b.box('saw').value === 'The gutters have leaves and debris in them.');
    b.box('saw').value = 'The back gutter has leaves in it.';
    await b.click('[data-rf="limit"]');
    ok('collected in the shape the report reads, and an empty part is left out', same(JSON.parse(JSON.stringify(b.w.NBDRoofFindings.collect(b.host))), { Gutters: { condition: 'Fair', saw: 'The back gutter has leaves in it.', limit: 'Steep. Seen from a ladder, not walked.', notes: 'The gutters should be cleaned.' } }));
    await b.click('[data-rf="save"]');
    const [ref, d] = wrote[0] || ['', {}];
    ok('kept in the company’s own place', ref === 'companies/co-1/docFormats/roof-findings', ref);
    const RULE = /function docFormatOk\(\)[\s\S]*?hasOnly\(\[([^\]]*)\]/.exec(K.read('firestore.rules'))[1];
    ok('in a shape the rules already take', Object.keys(d).every((k) => RULE.includes("'" + k + "'")) && d.kind === 'template' && d.v === 1 && d.status === 'active' && d.updatedBy === 'owner-1' && d.createdBy === 'owner-1' && d.blocks.length === 1 && same(d.look, {}), d);
    ok('Template Builder leaves it out of its list', new RegExp("r\\.category !== '" + d.category + "'").test(K.read('docs/pro/js/template-builder.js')));
    ok('and it is on the list at once', /The back gutter has leaves in it\./.test(b.row.querySelector('.rf-list').textContent));
    b.box('saw').value = 'Hail hit the gutter.';
    await b.click('[data-rf="save"]');
    ok('a sentence with a cause in it is not kept for every report', wrote.length === 1 && /leave the cause out/.test(b.w.toasts.slice(-1)[0][1]), b.w.toasts);
    saved.offline = true; b.box('saw').value = 'The gutter sags.';
    await b.click('[data-rf="save"]');
    ok('no connection: it says not saved, and nothing is written', wrote.length === 1 && /Not saved: no connection/.test(b.w.toasts.slice(-1)[0][1]));
    saved.offline = false;
  }
  {
    const r = await builder('sales_rep');
    ok('a rep uses the list and cannot change it', /The back gutter has leaves in it\./.test(r.row.textContent) && !r.row.querySelector('[data-rf="save"]') && !r.row.querySelector('[data-rf="remove"]'));
    ok('a viewer cannot either; a solo owner can', [['viewer', 'co-1', false], ['', 'owner-1', true], ['', 'co-1', false]].every(([role, companyId, want]) => { const w = world(true, { _userClaims: { companyId, role } }); return w.NBDRoofFindings.canEdit() === want; }));
  }

  section('Which part a photo shows');
  {
    const comps = { Valleys: {}, Gutters: {} };
    const p = RF.partsForPhotos([{ url: 'a', tag: 'Valley' }, { url: 'b', tag: 'Flashing' }, { url: 'c', tag: 'Chimney' }, { url: 'd', tag: 'Valley' }], [{ url: 'd', part: '' }], comps);
    ok('its own tag names the part; an unclear tag, a part not filled in, or a pick already made is left alone', same(p.map((x) => x.part), ['Valleys', '', '', '']), p);
  }
  done();
})().catch((e) => { console.error(e); process.exit(1); });
