/**
 * tests/crm-templates-estimates-2026-12-14.test.js — J-021 part B.
 *
 * The NBD-9417 live test (Dec 14) through Job Templates and the estimates list:
 *   Bug 9  — the template preview (customer paper): no hourly lines or "HR"
 *            units, the company's entity name, no O&P row, no tax by default
 *            (a "Charge sales tax" box turns it on), the customer it was
 *            opened for on the paper, and Save / Send (Send hands the lines
 *            to Quick Quote, which emails it).
 *   Bug 10 — search across the templates: each word on its own, in the
 *            name or the description, in any order.
 *   Bug 11 — junk entries in the estimates lists are hidden (never deleted)
 *            behind "Show N hidden".
 *
 * Real engine + real job-templates-ui.js in a fake DOM (harness from
 * tests/job-templates-late-refresh-2026-10-06.test.js).
 *
 * Zero deps. Run: node tests/crm-templates-estimates-2026-12-14.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = process.env.J021_ROOT || path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(p, 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}
function section(name) { console.log('\n' + name); }

const DOM_IDS = ['jtModal', 'jtModalBody', 'jtModalFoot', 'jtStepLbl', 'jtUIStyles', 'jtEditModal',
  'jtEstName', 'jtLeadSel', 'jtRunTotal', 'jtEditCard', 'jtCreateErr'];
function makeSandbox(extraWin) {
  const byId = {};
  const listeners = {};
  function el(tag) {
    const classes = new Set();
    return {
      tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '',
      style: {}, dataset: {}, disabled: false, firstChild: null,
      classList: {
        add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); },
        toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); },
      },
      appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; return ch; },
      setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; },
      focus() {}, setSelectionRange() {}, remove() {},
    };
  }
  const document = {
    head: el('head'), body: el('body'),
    createElement: el,
    getElementById(id) {
      if (byId[id]) return byId[id];
      if (DOM_IDS.indexOf(id) === -1) return null;
      const e = el('div'); e.id = id; byId[id] = e; return e;
    },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
  };
  function storage() {
    const store = {};
    return {
      getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; }, _store: store,
    };
  }
  const localStorage = storage();
  const sessionStorage = storage();
  const location = { origin: 'https://example.test', hostname: 'example.test', href: '' };
  const win = Object.assign({ localStorage, sessionStorage, document, location }, extraWin || {});
  win.window = win;
  const sandbox = {
    window: win, document, localStorage, sessionStorage, location, navigator: { userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise,
    CSS: { escape: (s) => String(s) },
  };
  vm.createContext(sandbox);
  return { win, sandbox, byId, listeners };
}
function load(env, rel) {
  vm.runInContext(read(path.join(ROOT, rel)), env.sandbox, { filename: path.basename(rel) });
}
const ENGINE_FILES = [
  'docs/pro/js/company-profile.js',
  'docs/pro/js/estimate-config.js',
  'docs/pro/js/product-data.js',
  'docs/pro/js/roofivent-catalog.js',
  'docs/pro/js/estimate-labor-catalog.js',
  'docs/pro/js/estimate-builder-v2.js',
  'docs/pro/js/estimate-catalog-xactimate.js',
  'docs/pro/js/estimate-logic-engine.js',
  'docs/pro/js/job-templates-data.js',
  'docs/pro/js/job-templates.js',
  'docs/pro/js/customer-estimate-rows.js',
  'docs/pro/js/job-templates-ui.js',
];
function stack(extra) {
  const env = makeSandbox(extra);
  ENGINE_FILES.forEach((f) => load(env, f));
  env.click = (action, id) => env.listeners.click.forEach((fn) => fn({
    target: { closest: () => ({ tagName: 'BUTTON', dataset: { jtAction: action, id: id } }) },
  }));
  env.input = (target) => env.listeners.input.forEach((fn) => fn({ target }));
  env.body = () => (env.byId.jtModalBody ? env.byId.jtModalBody.innerHTML : '');
  return env;
}
const stripTags = (h) => String(h).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const paperOf = (h) => { const i = h.indexOf('<div class="jt-prop">'); const j = h.indexOf('<div class="jt-createbar">'); return i === -1 ? '' : h.slice(i, j === -1 ? undefined : j); };
const cents = (s) => Math.round(parseFloat(String(s).replace(/[^0-9.\-−]/g, '').replace('−', '-')) * 100);
// Rows of the paper table: [name, qty, unit, per, total]
function tableRows(paper) {
  const out = [];
  const tb = paper.split('<tbody>')[1] || '';
  (tb.split('</tbody>')[0].match(/<tr>[\s\S]*?<\/tr>/g) || []).forEach((tr) => {
    out.push((tr.match(/<td[^>]*>([\s\S]*?)<\/td>/g) || []).map((td) => stripTags(td).trim()));
  });
  return out;
}
function totalsRows(paper) {
  const t = (paper.split('<div class="jt-prop-tots">')[1] || '');
  return (t.match(/<div class="r[^"]*"><span>([\s\S]*?)<\/span><span>([\s\S]*?)<\/span><\/div>/g) || []).map((r) => {
    const m = r.match(/<span>([\s\S]*?)<\/span><span>([\s\S]*?)<\/span>/);
    return [stripTags(m[1]).trim(), stripTags(m[2]).trim()];
  });
}

const FASTENER = 'jt_rr_fastener_sweep'; // carries LAB DTL-HR (Detail Work, Per Hour) × 3
// Its sealant line has no price of its own, and Send refuses a line with no
// price (2026-12-27), so these quotes carry a made-up company cost book.
const pricedBook = () => ({ jobItem: () => ['materialCost', 'laborCost'].reduce((o, k) => Object.assign(o, { [k]: 12 }), {}), jobItemKeys: () => [],
  jobRetail: () => null, jobRetails: () => ({}), crewDayRates: () => null, readCount: () => 1, hydrate: async () => true });

(async function () {
  // ══════════════════════════════════════════════════════════════════
  section('Bug 10 — template search (engine)');
  // ══════════════════════════════════════════════════════════════════
  {
    const env = stack();
    const JT = env.win.JobTemplates;
    const all = JT.list();
    ok('116 templates load', all.length === 116, all.length);
    const ids = (q) => JT.search(q).map((t) => t.id);
    ok('a word in the name finds it ("fastener")', ids('fastener').indexOf(FASTENER) !== -1);
    ok('a word only in the description finds it ("punctures")', ids('punctures').indexOf(FASTENER) !== -1,
      JT.get(FASTENER).description);
    ok('name + description words together, any order ("punctures nail sweep")', ids('punctures nail sweep')[0] === FASTENER, ids('punctures nail sweep'));
    ok('two words that are not side by side ("roof leak") find more than the old phrase match did',
      ids('roof leak').length > 2, ids('roof leak').length);
    ok('extra spaces and capitals do not matter ("  Chimney   REFLASH ")', ids('  Chimney   REFLASH ').indexOf('jt_rr_chimney_reflash') !== -1 || ids('  Chimney   REFLASH ').length > 0, ids('  Chimney   REFLASH '));
    ok('a plural finds the singular ("leaks")', ids('leaks').length >= ids('leak').length && ids('leaks').length > 0);
    const cabana = ids('cabana roof leak');
    ok('a word no template uses ("cabana") does not empty the list', cabana.length > 0, cabana.length);
    ok('...and the closest templates come first (all of "roof leak")',
      cabana.length > 0 && /roof/i.test(JSON.stringify(JT.get(cabana[0]))) && /leak/i.test(JSON.stringify(JT.get(cabana[0]))));
    ok('no match at all is empty ("zzzqqq")', ids('zzzqqq').length === 0);
    ok('empty query lists every template', ids('   ').length === 116);
    ok('filters still apply', JT.search('repair', { category: 'gutters' }).every((t) => t.category === 'gutters'));
  }

  // ══════════════════════════════════════════════════════════════════
  section('Template wording (Joe, 2026-12-14): every name and description passes the customer word check');
  // ══════════════════════════════════════════════════════════════════
  {
    // The paper prints each template's name and description, and Send hands the
    // description to Quick Quote, whose wording check refuses the banned words.
    const env = stack();
    const QQ = require(require('path').join(__dirname, '..', 'docs', 'pro', 'js', 'quick-quote-logic.js'));
    const all = env.win.JobTemplates.list();
    const bad = [];
    all.forEach((t) => {
      const custom = (t.items || []).map((it) => it && it.custom ? String(it.custom.name || '') + '\n' + String(it.custom.desc || '') : '').join('\n');
      const hits = QQ.scanForbidden(String(t.name || '') + '\n' + String(t.description || '') + '\n' + custom).filter((h) => h.id !== 'hourly');
      if (hits.length) bad.push(t.id + ': ' + hits.map((h) => h.word).join(','));
    });
    ok('control: the check reads all 116 templates', all.length === 116, all.length);
    ok('no template name, description or custom item carries a banned word', bad.length === 0, bad.length + ' — ' + bad.slice(0, 6).join(' | '));
    ok('control: the check does catch a banned word', QQ.scanForbidden('a free inspection').length === 1);

    // The paper also prints every line's item name (from the catalogs), so the
    // items the templates pull in pass the same check (J-021, 2026-12-15:
    // "Photo Documentation (Insurance)" and "Initial Damage Inspection").
    const badItems = new Set();
    ['cash', 'insurance'].forEach((jobMode) => all.forEach((t) => {
      const res = env.win.JobTemplates.resolveSelection([{ templateId: t.id }], { jobMode });
      ((res && res.lines) || []).forEach((l) => {
        // An hourly name ("Detail Work (Per Hour)") prints as one JOB with the
        // hours wording dropped; the hours rule is checked in its own suite.
        const hits = QQ.scanForbidden(String(l.name || '')).filter((h) => h.id !== 'hourly');
        if (hits.length) badItems.add(l.code + ' "' + l.name + '"');
      });
    }));
    ok('no item name a template prints carries a banned word', badItems.size === 0, Array.from(badItems).join(' | '));
  }

  // ══════════════════════════════════════════════════════════════════
  section('Bug 10 — search box keeps itself (UI)');
  // ══════════════════════════════════════════════════════════════════
  {
    const env = stack();
    env.win.JobTemplatesUI.openPicker();
    const body = env.byId.jtModalBody;
    ok('the library paints a results box', /class="jt-results"/.test(body.innerHTML));
    const before = body.innerHTML;
    const results = { innerHTML: '' };
    const showing = { textContent: '' };
    body.querySelector = (sel) => (sel === '.jt-results' ? results : sel === '[data-jt-showing]' ? showing : null);
    const box = { dataset: { jtAction: 'search' }, value: 'punctures', closest: (sel) => (sel === '#jtModalBody' ? body : null) };
    env.input(box);
    ok('typing repaints the results', /Nail Pop/.test(results.innerHTML) && !/5-Shingle Roof Repair/.test(results.innerHTML),
      stripTags(results.innerHTML).slice(0, 120));
    ok('...and the count', showing.textContent === String(env.win.JobTemplates.search('punctures').length), showing.textContent);
    ok('...without rebuilding the search box (phone keyboard stays open)', body.innerHTML === before);
  }

  // ══════════════════════════════════════════════════════════════════
  section('Bug 9 — template preview is customer paper');
  // ══════════════════════════════════════════════════════════════════
  {
    const env = stack({ NBDCatalogCosts: pricedBook() });
    env.click('quick-use', FASTENER);
    const build = env.body();
    ok('the build screen (internal) still shows the hours', />\s*HR\s*</.test(build) || /\bHR\b/.test(stripTags(build)));
    env.click('go-preview');
    const paper = paperOf(env.body());
    ok('the preview painted', paper.length > 0);
    const text = stripTags(paper);
    const rows = tableRows(paper);
    ok('no "HR" unit on the paper', rows.every((r) => !/^(hr|hrs|hour|hours)$/i.test(r[2] || '')), rows.map((r) => r[2]));
    ok('no hourly wording on the paper', !/\bhours?\b|\bhourly\b|\bper hour\b|\(hr\)/i.test(text), text.match(/.{0,30}(hour|\(hr\)).{0,30}/i));
    const detail = rows.find((r) => /^Detail Work/.test(r[0]));
    ok('the hourly line prints as one flat line (qty 1, JOB)', !!detail && detail[1] === '1' && detail[2] === 'JOB' && detail[3] === detail[4], detail);
    ok('company name is the entity: No Big Deal Solutions LLC', /No Big Deal Solutions LLC/.test(paper) && !/No Big Deal Home Solutions/.test(paper));
    ok('no Overhead & Profit row', !/Overhead/i.test(text) && !/O&P/.test(text));
    const tots = totalsRows(paper);
    ok('no Tax row by default', !tots.some((r) => /^Tax/i.test(r[0])), tots);
    const sumRows = rows.reduce((s, r) => s + cents(r[4]), 0);
    const sub = tots.find((r) => r[0] === 'Subtotal');
    ok('the lines foot to the Subtotal (O&P is in the line prices)', !!sub && sumRows === cents(sub[1]), { sumRows, sub });
    const adj = tots.filter((r) => /Rounding|Minimum job charge/.test(r[0])).reduce((s, r) => s + cents(r[1]), 0);
    const total = tots.find((r) => r[0] === 'Total');
    ok('Subtotal + adjustment = Total', !!total && cents(sub[1]) + adj === cents(total[1]), { sub, adj, total });
    ok('Save and Send are both offered', /data-jt-action="create-estimate"/.test(env.body()) && /data-jt-action="send-quick-quote"[^>]*>Send</.test(env.body()));
    ok('no "Insurance" wording on the paper in insurance mode either', (() => {
      env.click('back-to-preconfirm'); env.click('set-jobmode', 'insurance'); env.click('go-preview');
      const p2 = stripTags(paperOf(env.body()));
      env.click('back-to-preconfirm'); env.click('set-jobmode', 'cash');
      return !/insurance/i.test(p2);
    })());

    // Tax on: the box on the build screen
    env.click('back-to-preconfirm');
    ok('the build screen has a "Charge sales tax" box, off', /data-jt-action="set-tax-on"(?![^>]*checked)[^>]*>\s*Charge sales tax/.test(env.body()));
    env.input({ dataset: { jtAction: 'set-tax-on' }, checked: true, type: 'checkbox' });
    env.click('go-preview');
    const taxed = totalsRows(paperOf(env.body()));
    ok('ticked: a Tax row prints', taxed.some((r) => r[0] === 'Tax' && cents(r[1]) > 0), taxed);
    ok('ticked: the total is higher than untaxed', cents(taxed.find((r) => r[0] === 'Total')[1]) > cents(total[1]));
    // The saved estimate carries the same tax as the paper
    const JT = env.win.JobTemplates;
    const res0 = JT.resolveSelection([{ templateId: FASTENER }], { jobMode: 'cash', taxOn: false });
    const res1 = JT.resolveSelection([{ templateId: FASTENER }], { jobMode: 'cash' });
    ok('engine: taxOn:false prices no tax', res0.totals && res0.totals.tax === 0, res0.totals && res0.totals.tax);
    ok('engine: no taxOn (every other caller) prices tax as before', res1.totals && res1.totals.tax > 0, res1.totals && res1.totals.tax);
    env.win.JobTemplatesUI.closeModal();
    env.click('quick-use', FASTENER); env.click('go-preview');
    ok('closing the screen turns the tax box back off', !totalsRows(paperOf(env.body())).some((r) => r[0] === 'Tax'));
  }

  // ══════════════════════════════════════════════════════════════════
  section('Bug 9 — tied to the customer; Save; Send');
  // ══════════════════════════════════════════════════════════════════
  {
    const lead = { id: 'NBD-9417-L', firstName: 'Sam', lastName: 'Sample', address: '1 Test Way, Testville' };
    const env = stack({ _leads: [lead], NBDCatalogCosts: pricedBook() });
    env.win.JobTemplatesUI.openPicker({ leadId: lead.id });
    env.click('quick-use', FASTENER);
    env.click('go-preview');
    const page = env.body();
    const paper = paperOf(page);
    ok('the paper names who it is prepared for', /Prepared for/.test(paper) && /Sam Sample/.test(paper) && /1 Test Way/.test(paper));
    ok('the lead travels to the save (hidden lead field preset)', /id="jtLeadSel" value="NBD-9417-L"/.test(page));
    ok('Save reads "Save to customer"', /data-jt-action="create-estimate"[^>]*>Save to customer</.test(page));
    ok('one filled button in the create bar', ((page.split('<div class="jt-createbar">')[1] || '').match(/jt-btn-primary/g) || []).length === 1);

    // Save: createEstimate gets the lead
    let saved = null;
    env.win.JobTemplates.createEstimate = (sel, opts) => { saved = opts; return Promise.resolve({ id: 'est1' }); };
    env.byId.jtLeadSel = { value: lead.id };
    env.click('create-estimate');
    await new Promise((r) => setTimeout(r, 0));
    ok('Save writes the estimate to that customer', saved && saved.leadId === lead.id && saved.taxOn === false, saved && { leadId: saved.leadId, taxOn: saved.taxOn });

    // Send from the dashboard (no Quick Quote here): hand-off + navigate
    env.win.JobTemplatesUI.closeModal();
    env.win.JobTemplatesUI.openPicker({ leadId: lead.id });
    env.click('quick-use', FASTENER);
    env.click('go-preview');
    const tot = totalsRows(paperOf(env.body())).find((r) => r[0] === 'Total');
    env.byId.jtLeadSel = { value: lead.id };
    env.click('send-quick-quote');
    const raw = env.win.sessionStorage.getItem('nbd_qq_prefill_v1');
    const hand = raw ? JSON.parse(raw) : null;
    ok('Send on the dashboard leaves a Quick Quote hand-off', !!hand && hand.leadId === lead.id && hand.rec && hand.rec.type === 'quick_quote');
    ok('...and opens that customer\'s page', env.win.location.href === '/pro/customer.html?id=' + encodeURIComponent(lead.id), env.win.location.href);
    const qLines = hand ? hand.rec.quickQuote.lines : [];
    ok('the quick quote lines foot to the paper Total', qLines.reduce((s, l) => s + l.cents, 0) === cents(tot[1]), { lines: qLines, tot });
    ok('the quick quote has no hourly wording and no id (a NEW quote)', qLines.every((l) => !/hour|\(hr\)/i.test(l.text)) && !hand.rec.id);
    ok('no tax on the hand-off by default', hand && hand.rec.quickQuote.taxOn === false);

    // Send on a page that has Quick Quote for this customer: opens it directly
    let opened = null;
    env.win.openQuickQuote = (rec) => { opened = rec; };
    env.win._customerId = lead.id;
    env.win.JobTemplatesUI.openPicker({ leadId: lead.id });
    env.click('quick-use', FASTENER);
    env.click('go-preview');
    env.byId.jtLeadSel = { value: lead.id };
    env.click('send-quick-quote');
    ok('Send with Quick Quote on the page opens it with the lines', !!opened && opened.type === 'quick_quote' && opened.quickQuote.lines.length > 0);

    // Send with no customer: refused with a reason
    const env2 = stack();
    env2.click('quick-use', FASTENER);
    env2.click('go-preview');
    env2.byId.jtLeadSel = { value: '' };
    env2.click('send-quick-quote');
    ok('Send with no customer is refused, nothing handed off', !env2.win.sessionStorage.getItem('nbd_qq_prefill_v1') && /Pick the customer first/.test(env2.byId.jtCreateErr.textContent || ''), env2.byId.jtCreateErr.textContent);
  }

  // ══════════════════════════════════════════════════════════════════
  section('Bug 9 — Quick Quote picks up the hand-off on the customer page');
  // ══════════════════════════════════════════════════════════════════
  {
    const env = makeSandbox();
    load(env, 'docs/pro/js/quick-quote-logic.js');
    const rec = { type: 'quick_quote', quickQuote: { lines: [{ text: 'Roof repair', cents: 102500 }], options: [], taxOn: false } };
    env.win.sessionStorage.setItem('nbd_qq_prefill_v1', JSON.stringify({ leadId: 'L1', at: Date.now(), rec }));
    load(env, 'docs/pro/js/quick-quote.js');
    ok('the hand-off is used once (removed on read)', env.win.sessionStorage.getItem('nbd_qq_prefill_v1') === null);
    let got = null;
    env.win.openQuickQuote = (r) => { got = r; };
    env.win._customerId = 'L1'; env.win._currentLead = { id: 'L1' }; env.win.nbdModal = { open() {}, close() {} };
    await new Promise((r) => setTimeout(r, 700));
    ok('it opens Quick Quote for that customer as a new quote', !!got && got.type === 'quick_quote' && !got.id && got.quickQuote.lines[0].cents === 102500, got);

    const env2 = makeSandbox();
    load(env2, 'docs/pro/js/quick-quote-logic.js');
    env2.win.sessionStorage.setItem('nbd_qq_prefill_v1', JSON.stringify({ leadId: 'L1', at: Date.now(), rec }));
    load(env2, 'docs/pro/js/quick-quote.js');
    let got2 = null;
    env2.win.openQuickQuote = (r) => { got2 = r; };
    env2.win._customerId = 'OTHER'; env2.win._currentLead = { id: 'OTHER' }; env2.win.nbdModal = { open() {}, close() {} };
    await new Promise((r) => setTimeout(r, 700));
    ok('another customer\'s page ignores it', got2 === null);

    const env3 = makeSandbox();
    load(env3, 'docs/pro/js/quick-quote-logic.js');
    env3.win.sessionStorage.setItem('nbd_qq_prefill_v1', JSON.stringify({ leadId: 'L1', at: Date.now() - 11 * 60 * 1000, rec }));
    load(env3, 'docs/pro/js/quick-quote.js');
    let got3 = null;
    env3.win.openQuickQuote = (r) => { got3 = r; };
    env3.win._customerId = 'L1'; env3.win._currentLead = { id: 'L1' }; env3.win.nbdModal = { open() {}, close() {} };
    await new Promise((r) => setTimeout(r, 700));
    ok('a hand-off older than ten minutes is dropped', got3 === null);

    // The customer page boots without the shared logic (boot-budget tag
    // ceiling): the first open fetches it, then opens.
    const env4 = makeSandbox();
    const asked = [], toasts4 = [];
    env4.win.showToast = (m) => toasts4.push(String(m));
    env4.win.ScriptLoader = { load: (src) => { asked.push(src); load(env4, 'docs/pro/js/quick-quote-logic.js'); return Promise.resolve(); } };
    load(env4, 'docs/pro/js/quick-quote.js');
    env4.win.openQuickQuote();
    await new Promise((r) => setTimeout(r, 0));
    ok('the first open fetches quick-quote-logic.js once', asked.length === 1 && /\/pro\/js\/quick-quote-logic\.js\?v=\d+$/.test(asked[0]), asked);
    ok('...then carries on with the open (here: the customer is not loaded yet)', !!env4.win.NBDQuickQuote && /customer is still loading/.test(toasts4.join('|')), toasts4);

    // quick-quote.js is not a boot script either: the customer page's bootstrap
    // installs a stand-in that fetches it on the first open, and the real
    // screen replaces the stand-in. Runs the bootstrap's own stand-in block.
    const BOOT = read(path.join(ROOT, 'docs/pro/js/customer-bootstrap.module.js'));
    const from = BOOT.indexOf('// Quick Quote (J-021) is not a boot script');
    const block = from < 0 ? '' : BOOT.slice(from, BOOT.indexOf('\nfunction _nextStageFor', from));
    const env5 = makeSandbox();
    const asked5 = [], toasts5 = [];
    env5.win.showToast = (m) => toasts5.push(String(m));
    env5.win.ScriptLoader = { load: (src) => { asked5.push(src);
      if (/quick-quote\.js/.test(src)) load(env5, 'docs/pro/js/quick-quote.js'); else load(env5, 'docs/pro/js/quick-quote-logic.js');
      return Promise.resolve(); } };
    vm.runInContext(block, env5.sandbox, { filename: 'customer-bootstrap.module.js(quick quote stand-in)' });
    const stand = env5.win.openQuickQuote;
    stand();
    await new Promise((r) => setTimeout(r, 0));
    ok('customer page: the first open fetches quick-quote.js, which replaces the stand-in and opens',
      !!block && asked5.length === 2 && /\/pro\/js\/quick-quote\.js\?v=\d+$/.test(asked5[0]) && env5.win.openQuickQuote !== stand
        && /customer is still loading/.test(toasts5.join('|')), { asked5, toasts5 });
  }

  // ══════════════════════════════════════════════════════════════════
  section('Bug 11 — junk estimates are hidden, never deleted');
  // ══════════════════════════════════════════════════════════════════
  {
    const CR = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
    ok('docs and functions copies stay byte-identical',
      read(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js')) === read(path.join(ROOT, 'functions/customer-estimate-rows.js')));
    const J = (e, o) => CR.isJunkEstimate(e, o);
    ok('"GOOD ESTIMATE $1" with a $1 total is junk', J({ id: 'a', title: 'GOOD ESTIMATE $1', amount: 1 }) === true);
    ok('a $0 total is junk', J({ id: 'a', name: 'Roof', grandTotal: 0 }) === true);
    ok('"(COPY)" in the name is junk', J({ id: 'a', name: 'Garage roof (COPY)', grandTotal: 1350 }) === true);
    ok('the word TEST is junk', J({ id: 'a', name: 'test quote', grandTotal: 900 }) === true);
    ok('"Contest" / "testimonial" are not junk (whole word only)', J({ id: 'a', name: 'Contest roof', grandTotal: 900 }) === false && J({ id: 'b', name: 'Testimonial job', grandTotal: 900 }) === false);
    ok('a real estimate is kept', J({ id: 'a', name: 'Garage roof leak repair', grandTotal: 1350 }) === false);
    ok('a draft with no total at all is kept', J({ id: 'a', title: 'Estimate' }) === false);
    ok('the primary estimate is never hidden', J({ id: 'p', name: 'TEST', grandTotal: 1 }, { primaryId: 'p' }) === false);
    ok('a signed / sent-for-signature one is never hidden', J({ id: 'a', name: 'TEST', grandTotal: 1, signatureStatus: 'signed' }) === false && J({ id: 'a', name: 'x (copy)', signatureStatus: 'sent' }) === false);
    ok('one shared with the homeowner is never hidden', J({ id: 'a', name: 'x (COPY)', sharedWithHomeowner: true }) === false);
    ok('a sent quick quote is never hidden', J({ id: 'a', type: 'quick_quote', name: 'TEST', grandTotal: 1, status: 'Sent' }) === false);
    const parts = CR.partitionEstimates([{ id: 1, name: 'A', grandTotal: 500 }, { id: 2, name: 'GOOD ESTIMATE $1', amount: 1 }, { id: 3, name: 'B (COPY)', grandTotal: 500 }]);
    ok('partition keeps order and drops nothing', parts.shown.map((e) => e.id).join() === '1' && parts.hidden.map((e) => e.id).join() === '2,3');

    // Wiring: both lists hide by default and offer the toggle; neither deletes.
    const cb = read(path.join(ROOT, 'docs/pro/js/customer-bootstrap.module.js'));
    const le = cb.slice(cb.indexOf('async function loadEstimates('), cb.indexOf('// ── W146'));
    ok('customer page list hides through partitionEstimates', /partitionEstimates\(/.test(le));
    ok('customer page list deletes nothing', !/deleteDoc|\.delete\(|deleted:\s*true/.test(le));
    const dw = read(path.join(ROOT, 'docs/pro/js/dashboard-widgets.js'));
    const rl = dw.slice(dw.indexOf('function renderEstimatesList('), dw.indexOf('// Phone audit 2026-09-25 (estimate#0 sibling): the list\'s customer chips'));
    ok('dashboard list hides through partitionEstimates', /partitionEstimates\(/.test(rl));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
