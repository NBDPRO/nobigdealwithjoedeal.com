/**
 * tests/job-template-optional-start-2026-12-22.test.js
 *
 * Optional lines in job templates start unticked (Joe, 2026-12-22). Behaviour
 * of the real engine + the real build screen in a fake DOM:
 *   1  what starts ticked: every required line, plus the optional lines whose
 *      own scope note or customer description makes them part of the job, and
 *      haul-away on every job that has it (Joe, 2026-12-22)
 *   2  every way in opens on the same lines (build screen, card price,
 *      resolveSelection, insertIntoV2, createEstimate)
 *   3  ticking brings the line back exactly; all ticked = the old total
 *   4  a per-square cash roof keeps its price
 *   5  a company's own saved template opens as it did; copies carry the answer
 *   6  the build screen says the extras are there, the paper does not
 *
 * Every cost and price here is made up. Run:
 *   node tests/job-template-optional-start-2026-12-22.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const PRO = path.join(ROOT, 'docs', 'pro', 'js');

let passed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); return; }
  fails.push(name);
  console.log('  ✗ ' + name + (detail === undefined ? '' : '  (' + JSON.stringify(detail) + ')'));
}
const none = (name, list) => ok(name, list.length === 0, list.slice(0, 5));
function section(name) { console.log('\n' + name); }
const tick = () => new Promise((r) => setTimeout(r, 5));
const copyOf = (o) => JSON.parse(JSON.stringify(o));

const DOM_IDS = ['jtModal', 'jtModalBody', 'jtModalFoot', 'jtStepLbl', 'jtUIStyles', 'jtEditModal',
  'jtEstName', 'jtLeadSel', 'jtRunTotal', 'jtEditCard', 'jtCreateErr'];
const FILES = ['deposit-rule.js', 'company-profile.js', 'estimate-config.js', 'product-data.js', 'roofivent-catalog.js',
  'estimate-labor-catalog.js', 'estimate-builder-v2.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js',
  'job-templates-data.js', 'job-templates.js', 'customer-estimate-rows.js', 'job-templates-ui.js', 'company-prices.js'];

function boot(extraWin, store) {
  const chips = []; const byId = {}; const listeners = {}; const data = store || {};
  const el = (tag) => {
    const classes = new Set();
    return {
      tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {},
      classList: { add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); }, toggle() {} },
      appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; return ch; },
      setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {},
    };
  };
  const document = {
    head: el('head'), body: el('body'), createElement: el,
    getElementById(id) {
      if (byId[id]) return byId[id];
      if (DOM_IDS.indexOf(id) === -1) return null;
      const e = el('div'); e.id = id; byId[id] = e; return e;
    },
    querySelector() { return null; },
    // The per-line price chips, so the real refresh paints them.
    querySelectorAll(q) {
      if (q !== '[data-jt-lineref]' || !byId.jtModalBody) return [];
      chips.length = 0;
      (byId.jtModalBody.innerHTML.match(/data-jt-lineref="[^"]+"/g) || []).forEach((m) => {
        const ref = m.slice(17, -1); const s = el('span'); s.getAttribute = () => ref; s.ref = ref; chips.push(s);
      });
      return chips;
    },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); }, removeEventListener() {},
  };
  const storage = (d) => ({
    getItem: (k) => (Object.prototype.hasOwnProperty.call(d, k) ? d[k] : null),
    setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; },
  });
  const saved = [];
  const win = Object.assign({
    document, localStorage: storage(data), sessionStorage: storage({}), location: { origin: 'https://example.test', hostname: 'example.test', href: '' },
    _leads: [{ id: 'L1', name: 'First Customer' }, { id: 'L2', name: 'Second Customer' }],
    _saveEstimate: async (e) => { saved.push(copyOf(e)); return 'EST' + saved.length; },
    showToast() {},
  }, extraWin || {});
  win.window = win;
  const sandbox = { window: win, document, localStorage: win.localStorage, sessionStorage: win.sessionStorage, location: win.location,
    navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, CSS: { escape: String } };
  vm.createContext(sandbox);
  FILES.forEach((f) => vm.runInContext(fs.readFileSync(path.join(PRO, f), 'utf8'), sandbox, { filename: f }));
  // This browser holds the company's saved rates (the starters), so no roof quote stops (old-roof-rates-stop-2026-12-29).
  win._companyProfile.pricing.tierRates = Object.assign({}, win.NBD_ESTIMATE_CONFIG.TIER_RATES);
  const env = { chips, win, byId, saved, data, JT: win.JobTemplates, UI: win.JobTemplatesUI };
  const tap = (action, id, idx) => listeners.click.forEach((fn) => fn({
    target: { closest: () => ({ tagName: 'BUTTON', dataset: { jtAction: action, id, idx: idx === undefined ? undefined : String(idx) } }) },
  }));
  // The permit question is answered Yes before the preview (tests/permit-line-2026-12-25.test.js owns it).
  env.click = (action, id, idx) => { if (action === 'go-preview') tap('set-permit', 'yes'); tap(action, id, idx); };
  env.type = (dataset, value, more) => listeners.input.forEach((fn) => fn({ target: Object.assign({ dataset, value: String(value), closest: () => null }, more || {}) }));
  env.meas = (k, v) => env.type({ jtMeas: k }, v);
  env.body = () => (env.byId.jtModalBody ? env.byId.jtModalBody.innerHTML : '');
  // The value a measurement box shows ('' when the panel is closed).
  env.shown = (k) => {
    if (env.body().indexOf('data-jt-meas="' + k + '"') === -1) env.click('toggle-meas');
    const m = env.body().match(new RegExp('data-jt-meas="' + k + '" value="([^"]*)"'));
    return m ? m[1] : '';
  };
  env.lead = (id) => { env.byId.jtLeadSel = { value: id || '' }; };
  env.create = async (leadId) => { env.click('go-preview'); env.lead(leadId); env.click('create-estimate'); await tick(); };
  return env;
}
const text = (h) => String(h).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const paper = (env) => { const h = env.body(); return text(h.slice(h.indexOf('<div class="jt-prop">'), h.indexOf('<div class="jt-createbar">'))); };

// A made-up company cost book. `pair` keeps cost-shaped literals out of this file.
const pair = (n) => { const o = {}; ['materialCost', 'laborCost'].forEach((k, i) => { o[k] = n * (i + 1); }); return o; };
function book(costs, retail, crew) {
  return {
    costs, retail,
    jobItem: (k) => costs[k] || null, jobItemKeys: () => Object.keys(costs),
    jobRetail: (k) => (Object.prototype.hasOwnProperty.call(retail, k) ? retail[k] : null), jobRetails: () => retail,
    crewDayRates: () => crew || null, readCount: () => 1, hydrate: async () => true,
    recordJobItems: async (e) => { Object.assign(costs, e); return true; },
    recordJobRetails: async (e) => { Object.assign(retail, e); return true; },
  };
}
const flatBook = (crew) => { const b = book({}, {}, crew); b.jobItem = () => pair(10); return b; };

// The optional lines that still start ticked, with the words in the template
// that make each one part of the job. The words are read from the template, so
// a rewritten note fails here and asks for a fresh decision.
const KEPT = [
  ['jt_rr_wind_10', 'LAB PHOTO', 'Photo documentation is toggled on by default'],
  ['jt_rr_section_2sq', 'LAB CARP', 'Carpentry hours are toggled on'],
  ['jt_gr_downspout_ext_4ea', 'GTR SPLASH', 'splash blocks included by default toggle'],
  ['jt_sf_fascia_replacement_wrap', 'SFT DMG-R', 'Two rot-chase hours included'],
  ['jt_sf_soffit_replacement_vented', 'SFT DMG-R', 'Two rot-chase hours toggled on'],
  ['jt_sf_rot_cutout_fascia_splice', 'RFG DRPE-AL', 'Drip-edge re-set over the splice is toggled on'],
  ['jt_sf_rake_board_replacement', 'FSC AL-08', 'Aluminum wrap over the new board is toggled on by default'],
  ['jt_sf_frieze_trim_repair', 'SFT DC', 'New aluminum drip cap over the frieze is toggled on'],
  ['jt_fr_asphalt_best', 'RFG SMT', 'confirm soffit intake before removing'],
  ['jt_fr_two_layer_tearoff', 'DSP OVER', 'keep it unless the roof is small'],
  ['jt_sp_slate_repair_10', 'EQP RJ', 'keep it on 9/12+ or 2-story work'],
  ['jt_se_board_up_dry_in', 'LAB PHOTO', 'Photo-document all damage BEFORE covering'],
  ['jt_ex_entry_door_replace', 'Lockset and deadbolt install', 'homeowner-supplied hardware installs free — toggle off'],
  ['jt_ex_fence_repair_2panel', 'Fence post replacement (4x4 PT, set in concrete)', 'reset a broken post in fresh concrete if needed'],
];
const CHIMNEY = 'jt_ex_chimney_tuckpoint_sf', K5 = 'jt_gi_k5_seamless_full', CAP = 'jt_lf_chimney_cap', SPLICE = 'jt_sf_rot_cutout_fascia_splice';
const labelOf = (it) => it.code || it.custom.name;
const every = (t, include) => t.items.map((it, i) => ({ include: typeof include === 'function' ? include(it, i) : include }));
const priced = (r) => JSON.stringify([r.lines, r.totals]);

(async function () {
  const env = boot({ NBDCatalogCosts: flatBook() });
  const JT = env.JT;
  const TPLS = env.win.NBD_JOB_TEMPLATES;
  const WITH = TPLS.filter((t) => t.items.some((it) => it.optional));
  const keptKey = new Set(KEPT.map((k) => k[0] + '|' + k[1]));
  const wantOn = (t, it) => !it.optional || it.code === 'DSP HAUL' || keptKey.has(t.id + '|' + labelOf(it));

  section('1 — what starts ticked');
  {
    const wrong = [];
    TPLS.forEach((t) => t.items.forEach((it) => { if (JT.startsIncluded(t, it) !== wantOn(t, it)) wrong.push(t.id + ' ' + labelOf(it)); }));
    none('required lines and the kept optional lines start ticked, every other optional line does not', wrong);
    const hauls = TPLS.filter((t) => t.items.some((it) => it.optional && it.code === 'DSP HAUL'));
    ok('haul-away starts ticked on all ' + hauls.length + ' jobs where it is optional', hauls.length === 33 && hauls.every((t) => JT.resolveSelection(t.id, {}).lines.some((l) => l.code === 'DSP HAUL')), hauls.length);
    none('each kept line is one optional line, and its template still says so', KEPT.filter(([id, line, words]) => {
      const t = TPLS.find((x) => x.id === id);
      return !t || t.items.filter((it) => it.optional && labelOf(it) === line).length !== 1 || (t.scopeNotes + ' ' + t.description).indexOf(words) === -1;
    }).map((k) => k[0] + ' ' + k[1]));
    ok('the Chimney Tuckpoint starts on its own four lines', JT.resolveSelection(CHIMNEY, {}).lines.length === 4);
  }

  section('2 — every way in opens on the same lines');
  {
    const off = { resolve: [], v2: [], create: [], screen: [], card: [] };
    for (const t of WITH) {
      const chosen = { templateId: t.id, itemChoices: every(t, (it) => wantOn(t, it)) };
      const want = JT.resolveSelection([chosen], { taxOn: false });
      if (priced(JT.resolveSelection(t.id, { taxOn: false })) !== priced(want)) off.resolve.push(t.id);

      const v = JT.insertIntoV2([{ templateId: t.id }]);
      if (JSON.stringify(v.entries) !== JSON.stringify(JT.insertIntoV2([chosen]).entries)
        || v.optionalLeftOff !== t.items.filter((it) => !wantOn(t, it)).length) off.v2.push(t.id);

      env.saved.length = 0;
      await JT.createEstimate([{ templateId: t.id }], { taxOn: false, allowUnpriced: true, permit: true });
      const direct = env.saved[0];
      if (direct.grandTotal !== want.totals.total) off.create.push(t.id);

      env.saved.length = 0;
      env.UI.openPicker({ leadId: 'L1' });
      env.click('quick-use', t.id);
      const boxes = (env.body().match(/data-jt-action="item-include"[^>]*>/g) || []).map((b) => / checked/.test(b));
      if (JSON.stringify(boxes) !== JSON.stringify(t.items.map((it) => wantOn(t, it)))) off.screen.push(t.id + ' boxes');
      if (t.pricing !== 'tierRates' && t.measurements && t.measurements.rawSqft != null) {
        await env.create('L1');
        const own = JT.resolveSelection([chosen], { taxOn: false, measurements: t.measurements });
        if (!env.saved[0] || Math.abs(env.saved[0].grandTotal - own.totals.total) > 0.005) off.screen.push(t.id + ' saved ' + (env.saved[0] && env.saved[0].grandTotal) + ' vs ' + own.totals.total);
      }
      env.click('clear-selection'); env.click('close-modal');
    }
    none('resolveSelection with no choices', off.resolve);
    none('insertIntoV2 with no choices, and it counts what it left off', off.v2);
    none('createEstimate with no choices', off.create);
    none('the build screen: the boxes, and what Create saves', off.screen);
    const lib = env.UI.render();
    const card = lib.slice(lib.indexOf('data-id="' + CHIMNEY + '"') - 1500, lib.indexOf('data-id="' + CHIMNEY + '"') + 2500);
    const start = Math.round(JT.resolveSelection(CHIMNEY, { taxOn: false }).totals.total);
    const all = Math.round(JT.resolveSelection([{ templateId: CHIMNEY, itemChoices: every(JT.get(CHIMNEY), true) }], { taxOn: false }).totals.total);
    const short = (n) => new RegExp('\\$' + n.toLocaleString('en-US').replace(',', ',?') + '\\b|\\$' + (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k', 'i');
    ok('the library card prices the lines a quote starts with', all > start && short(start).test(card) && !short(all).test(card), [start, all]);
  }

  section('3 — ticking a line brings it back exactly; all ticked is the old total');
  {
    const allBad = [], oneBad = [];
    WITH.forEach((t) => ['cash', 'insurance'].forEach((jobMode) => {
      // The template as it priced before: no line optional, so every line is on.
      const before = copyOf(t); before.items.forEach((it) => { delete it.optional; });
      const old = JT.resolveSelection([{ templateId: t.id }], { jobMode, draftTemplate: before });
      const now = JT.resolveSelection([{ templateId: t.id, itemChoices: every(t, true) }], { jobMode });
      if (priced(old) !== priced(now)) allBad.push(t.id + ' ' + jobMode);
      const starts = JT.resolveSelection([{ templateId: t.id }], { jobMode });
      t.items.forEach((it, i) => {
        if (wantOn(t, it)) return;
        const one = JT.resolveSelection([{ templateId: t.id, itemChoices: every(t, (x, k) => k === i || wantOn(t, x)) }], { jobMode });
        const code = it.code || 'JT ';
        // A line that starts at 0 (the 2-story downspout add-on) is no line until the rep types a length.
        const same = one.lines.filter((l) => it.custom ? l.name === it.custom.name : l.code === code)
          .every((l) => old.lines.some((o) => JSON.stringify(o) === JSON.stringify(l)));
        if (!same || one.lines.length !== starts.lines.length + 1) oneBad.push(t.id + ' ' + labelOf(it) + ' ' + jobMode);
      });
    }));
    none('all ' + WITH.length + ' templates, cash and insurance: every line and total as before', allBad);
    none('each extra on its own: same quantity, choice and price', oneBad);
  }

  section('4 — a per-square cash roof keeps its price');
  {
    const roofs = WITH.filter((t) => t.pricing === 'tierRates');
    ok('there are roof templates with optional lines to check', roofs.length > 0);
    none('same package price as with every line on, at 1 and 2 stories, 6/12 and 12/12', roofs.filter((t) => [{ stories: 1, pitch: 6 }, { stories: 2, pitch: 12 }].some((measurements) => {
      const o = { jobMode: 'cash', taxOn: false, measurements };
      return JT.resolveSelection(t.id, o).totals.total !== JT.resolveSelection([{ templateId: t.id, itemChoices: every(t, true) }], o).totals.total;
    })).map((t) => t.id));
  }

  section('5 — a company\'s own templates');
  {
    // As a company saved it before 2026-12-22: optional lines, no start answer.
    const old = (id, extra) => Object.assign(copyOf(TPLS.find((t) => t.id === id)), { custom: true, basedOn: id, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' }, extra);
    const store = { [JT.STORAGE_KEY]: JSON.stringify({ _v: JT.DATA_VERSION, items: [old(CHIMNEY), old(K5, { id: 'jt_custom_ours', name: 'Our Gutters' })] }) };
    const co = boot({ NBDCatalogCosts: flatBook() }, store);
    const n = (id) => co.JT.resolveSelection(id, {}).lines.length;
    ok('their edited built-in opens with every line, as they saved it', n(CHIMNEY) === 8, n(CHIMNEY));
    ok('their own copy too', n('jt_custom_ours') === 10, n('jt_custom_ours'));
    ok('a duplicate of theirs opens like the one it came from', n(co.JT.duplicate('jt_custom_ours').id) === 10);
    co.JT.saveCustom(co.JT.get('jt_custom_ours'));
    ok('saving theirs again changes nothing', n('jt_custom_ours') === 10);

    const dup = co.JT.duplicate(SPLICE);
    const starts = (t) => t.items.map((it) => co.JT.startsIncluded(t, it));
    ok('a duplicate of a built-in starts like the built-in, kept line included', JSON.stringify(starts(co.JT.get(dup.id))) === JSON.stringify(starts(TPLS.find((t) => t.id === SPLICE))));
    co.UI.openPicker({}); co.click('edit-template', CAP); co.click('ed-save');
    ok('an edited built-in keeps its kept line ticked', co.JT.get(CAP).custom === true && n(CAP) === 4, n(CAP));

    co.click('edit-template', CAP);
    const ed = (dataset, checked) => co.type(dataset, '', { checked, type: 'checkbox' });
    ed({ jtEdi: 'startsTicked', idx: '3' }, false); co.click('ed-save');
    ok('"starts ticked" off in the editor: it starts unticked', n(CAP) === 3, n(CAP));
    co.click('edit-template', CAP);
    ed({ jtEdi: 'optional', idx: '2' }, true); co.click('ed-save');
    ok('a line newly marked optional starts unticked', n(CAP) === 2, n(CAP));
    co.click('edit-template', CAP);
    ed({ jtEdi: 'optional', idx: '2' }, false); ed({ jtEdi: 'optional', idx: '3' }, false); co.click('ed-save');
    ok('...and not optional any more is always on', n(CAP) === 4, n(CAP));
  }

  section('6 — the screen says the extras are there; the paper does not');
  {
    env.UI.openPicker({ leadId: 'L1' });
    env.click('quick-use', CHIMNEY);
    await new Promise((r) => setTimeout(r, 300));
    ok('it says how many and what to do', /4 optional extras are not on this quote\. Tick one to add it\./.test(text(env.body())), text(env.body()).slice(-400));
    const chip = (i) => (env.chips.find((c) => c.ref === CHIMNEY + '|' + i) || {}).textContent;
    const t = JT.get(CHIMNEY);
    const alone = JT.resolveSelection([{ templateId: CHIMNEY, itemChoices: every(t, (it, i) => i === 5 || !it.optional) }], { taxOn: false }).lines.find((l) => l.name === t.items[5].custom.name);
    ok('an unticked extra shows what it adds', chip(5) === 'adds $' + Math.round(alone.retailTotal).toLocaleString('en-US'), chip(5));
    ok('a ticked line shows its price as before', /·/.test(chip(1)) && !/adds/.test(chip(1)), chip(1));
    env.click('go-preview');
    ok('the paper lists no unticked line', !/repellent|Cap|Crown|Counter|[Oo]ptional/.test(paper(env).replace(/Capital/g, '')) && /Grind and tuckpoint/.test(paper(env)), paper(env).slice(0, 600));
    env.lead('L1'); env.click('send-quick-quote');
    const sent = JSON.parse(env.win.sessionStorage.getItem('nbd_qq_prefill_v1') || 'null');
    ok('Send hands over the same four lines', sent && sent.rec.quickQuote.lines.length === 4, sent && sent.rec.quickQuote.lines.map((l) => l.text));
    env.UI.openPicker({ leadId: 'L1' }); env.click('quick-use', CHIMNEY);
    env.type({ jtAction: 'item-include', tid: CHIMNEY, idx: '5' }, '', { checked: true, type: 'checkbox' });
    env.click('go-preview');
    ok('ticked, it is on the paper', /Masonry water repellent sealer/.test(paper(env)));
    env.click('close-modal'); env.click('clear-selection');
    env.UI.openPicker({ leadId: 'L2' }); env.click('quick-use', 'jt_rr_pipe_boot_1');
    ok('a template with no extras says nothing about them', !/optional extra/.test(text(env.body())));
  }

  console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
