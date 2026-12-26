/**
 * tests/job-template-measured-qty-2026-12-22.test.js
 *
 * Job template quantities follow the measurements the rep types (2026-12-22).
 * Typing 260 ft of eave on the seamless gutter template used to quote its
 * 150 LF, and a flat roof priced its tear-off at 20 SQ whatever its size.
 * Behaviour of the real engine and build screen, in a fake DOM:
 *   1  a template with nothing typed quotes what it did without `follows`,
 *      all templates, cash and insurance, every tier
 *   2  typed measurements move the lines that follow them, and only those
 *   3  a quantity typed on the line wins, whichever was typed first
 *   4  size words on the paper ("60 LF") carry the measured size
 *   5  copies saved before this change, saved estimates and price keys hold
 *   6  the build screen names the measurement and offers only the boxes used
 *
 * Every price here is made up. Run:
 *   node tests/job-template-measured-qty-2026-12-22.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PRO = path.join(__dirname, '..', 'docs', 'pro', 'js');
let passed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); return; }
  fails.push(name);
  console.log('  ✗ ' + name + (detail === undefined ? '' : '  (' + JSON.stringify(detail) + ')'));
}
const section = (name) => console.log('\n' + name);
const copyOf = (o) => JSON.parse(JSON.stringify(o));
const tick = () => new Promise((r) => setTimeout(r, 5));

const DOM_IDS = ['jtModal', 'jtModalBody', 'jtModalFoot', 'jtStepLbl', 'jtUIStyles', 'jtEditModal',
  'jtEstName', 'jtLeadSel', 'jtRunTotal', 'jtEditCard', 'jtCreateErr'];
const FILES = ['deposit-rule.js', 'company-profile.js', 'estimate-config.js', 'product-data.js', 'roofivent-catalog.js',
  'estimate-labor-catalog.js', 'estimate-builder-v2.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js',
  'job-templates-data.js', 'job-templates.js', 'customer-estimate-rows.js', 'job-templates-ui.js'];

// A made-up flat cost for every custom line. Built by key so no cost-shaped literal sits here.
const flat = (n) => { const o = {}; ['materialCost', 'laborCost'].forEach((k) => { o[k] = n; }); return o; };

function boot(store) {
  const byId = {}; const listeners = {}; const data = store || {};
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
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); }, removeEventListener() {},
  };
  const storage = (d) => ({
    getItem: (k) => (Object.prototype.hasOwnProperty.call(d, k) ? d[k] : null),
    setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; },
  });
  const saved = []; const costKeys = {};
  const win = {
    document, localStorage: storage(data), sessionStorage: storage({}), location: { origin: 'https://example.test', hostname: 'example.test', href: '' },
    _leads: [{ id: 'L1', name: 'Test Customer' }],
    _saveEstimate: async (e) => { saved.push(copyOf(e)); return 'EST' + saved.length; },
    showToast() {},
    NBDCatalogCosts: { jobItem: (k) => { costKeys[k] = true; return flat(10); }, jobItemKeys: () => [], jobRetail: () => null, jobRetails: () => ({}),
      crewDayRates: () => null, readCount: () => 1, hydrate: async () => true, recordJobItems: async () => true, recordJobRetails: async () => true },
  };
  win.window = win;
  const sandbox = { window: win, document, localStorage: win.localStorage, sessionStorage: win.sessionStorage, location: win.location,
    navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, CSS: { escape: String } };
  vm.createContext(sandbox);
  FILES.forEach((f) => vm.runInContext(fs.readFileSync(path.join(PRO, f), 'utf8'), sandbox, { filename: f }));
  const env = { win, byId, saved, costKeys, JT: win.JobTemplates, UI: win.JobTemplatesUI };
  env.click = (action, id) => listeners.click.forEach((fn) => fn({ target: { closest: () => ({ tagName: 'BUTTON', dataset: { jtAction: action, id } }) } }));
  env.type = (dataset, value) => listeners.input.forEach((fn) => fn({ target: { dataset, value: String(value), closest: () => null } }));
  env.meas = (k, v) => env.type({ jtMeas: k }, v);
  env.lineQty = (tid, idx, v) => env.type({ jtAction: 'item-qty', tid, idx: String(idx) }, v);
  env.body = () => (env.byId.jtModalBody ? env.byId.jtModalBody.innerHTML : '');
  env.repaint = () => { env.click('toggle-meas'); env.click('toggle-meas'); };
  env.boxes = () => {
    if (!/class="jt-meas"/.test(env.body())) env.click('toggle-meas');
    return (env.body().match(/data-jt-meas="(\w+)"/g) || []).map((s) => s.slice(14, -1));
  };
  // The quantity box and the note of a line, as painted.
  env.row = (tid, idx) => {
    env.repaint();
    const h = env.body();
    const q = h.match(new RegExp('data-jt-action="item-qty" data-tid="' + tid + '" data-idx="' + idx + '" value="([^"]*)"'));
    const n = h.match(new RegExp('data-jt-follow="' + tid + '\\|' + idx + '">📐 ([^<]*)<'));
    return { qty: q ? q[1] : null, note: n ? n[1] : '' };
  };
  env.start = (id) => { env.UI.openPicker({ leadId: 'L1' }); env.click('clear-selection'); env.click('quick-use', id); };
  env.paper = () => {
    env.click('go-preview');
    const h = env.body();
    const t = h.slice(h.indexOf('<div class="jt-prop">'), h.indexOf('<div class="jt-createbar">')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    return t;
  };
  env.save = async () => { env.click('go-preview'); env.byId.jtLeadSel = { value: 'L1' }; env.click('create-estimate'); await tick(); return env.saved[env.saved.length - 1]; };
  return env;
}

const GUTTERS = 'jt_gi_k5_seamless_full', TPO = 'jt_sp_tpo_flat_full', FASCIA = 'jt_sf_fascia_replacement_wrap',
  SOFFIT = 'jt_sf_soffit_replacement_vented', COMBO = 'jt_sf_refresh_combo', BOOT1 = 'jt_rr_pipe_boot_1',
  REROOF = 'jt_fr_asphalt_better', WINDOW = 'jt_ex_window_replace_1';

// code (or custom line name) → quantity
const qtys = (res) => { const o = {}; res.lines.forEach((l) => { o[/^JT /.test(l.code) ? l.name : l.code] = l.quantity; }); return o; };
const priced = (res) => JSON.stringify([res.lines, res.totals, res.warnings, res.measurements]);
// Optional lines start unticked: tick them all, so every line that follows is on the quote.
const everyLine = (env, id) => env.JT.get(id).items.map((_, index) => ({ index, include: true }));
const quote = (env, id, typed, choices) => env.JT.resolveSelection([{ templateId: id, itemChoices: choices || everyLine(env, id) }],
  { taxOn: false, measurements: typed, measTyped: typed });

(async function () {
  const env = boot();
  const JT = env.JT;
  const all = JT.list();
  const following = all.filter((t) => t.items.some((i) => i.follows));

  section('1 — nothing typed: every template quotes what it always did');
  {
    let same = 0, builds = 0; const off = [];
    all.forEach((t) => {
      const plain = copyOf(t);
      plain.items.forEach((i) => { delete i.follows; });
      ['cash', 'insurance'].forEach((jobMode) => ['economy', 'good', 'better', 'best', 'beyond'].forEach((tier) => {
        // The panel sends every box it holds, typed or not.
        const measurements = Object.assign({ rawSqft: 2000, waste: 1.15, eaveLf: 0, rakeLf: 0, ridgeLf: 0 }, t.measurements);
        const opts = { jobMode, tier, measurements, measTyped: {} };
        builds++;
        const a = JT.resolveSelection([{ templateId: t.id }], opts);
        const b = JT.resolveSelection([{ templateId: t.id }], Object.assign({ draftTemplate: plain }, opts));
        if (priced(a) === priced(b)) same++; else off.push(t.id);
      }));
    });
    ok(all.length + ' templates, ' + builds + ' builds: same lines and totals', same === builds && builds >= 1080, off.slice(0, 5));
    ok('every template that follows a measurement was in there', following.length === 21, following.length);
    ok('a measurement that was not typed moves nothing', qtys(JT.resolveSelection([{ templateId: GUTTERS }], { measurements: { eaveLf: 260 } }))['GTR 5K-AL'] === 150);
  }

  section('2 — typed measurements move the lines that follow them');
  {
    const base = qtys(quote(env, GUTTERS)), g = qtys(quote(env, GUTTERS, { eaveLf: 260 }));
    ok('gutters and apron follow 260 ft of eave', g['GTR 5K-AL'] === 260 && g['RFG GAPR'] === 260, g);
    ok('hangers go one every 18 inches', g['GTR HNG-H'] === 174 && qtys(quote(env, GUTTERS, { eaveLf: 150 }))['GTR HNG-H'] === base['GTR HNG-H'], g['GTR HNG-H']);
    ok('downspouts, end caps, corners and splash blocks stay', ['GTR DSP23-AL', 'GTR EC', 'GTR MITR', 'GTR SPLASH', 'LAB MOB'].every((c) => g[c] === base[c]), g);
    [4000, 800].forEach((sf) => {
      const f = qtys(quote(env, TPO, { rawSqft: sf })), sq = sf * 1.15 / 100;
      ok(sf + ' sq ft flat roof: tear-off, insulation and membrane are the same squares',
        [f['Tear off existing flat roof membrane'], f['Polyiso insulation board 1.5-inch'], f['RFG TPO 60']].every((q) => Math.abs(q - sq) < 0.005), f);
    });
    const c = qtys(quote(env, COMBO, { eaveLf: 180 }));
    ok('eave + rake: the box not typed keeps the template\'s size (180 + 20)', c['Exterior Trim Paint — Soffit & Fascia (2 coats)'] === 200, c);
    const b = qtys(quote(env, 'jt_vt_balance_package', { ridgeLf: 52 }));
    ok('ridge moves the ridge lines only', b['RFG RIDG-VNT'] === 52 && b['RFG RIDG-ARC'] === 52 && b['RFG BFL'] === 52 && b['RFG SFT-C'] === 40, b);
    ok('waste alone is not a roof measurement', qtys(quote(env, TPO, { waste: 1.3 }))['Polyiso insulation board 1.5-inch'] === 20);
    ok('a 20 LF repair stays 20 LF', qtys(quote(env, 'jt_gr_section_replace_20lf', { eaveLf: 200 }))['GTR 5K-AL'] === 20);
    ok('one elevation is not the whole house', qtys(quote(env, 'jt_gi_partial_run_60', { eaveLf: 200 }))['GTR 5K-AL'] === 60);
    const ins = JT.insertIntoV2([{ templateId: GUTTERS }], { measurements: { eaveLf: 260 }, measTyped: { eaveLf: 260 } });
    const inserted = {}; ins.entries.forEach((e) => { inserted[e.code] = e.overrides.qty; });
    ok('Insert into the estimate builder carries the same quantities', inserted['GTR 5K-AL'] === 260 && inserted['GTR HNG-H'] === 174 && inserted['GTR EC'] === 8, inserted);
    const bad = following.filter((t) => t.items.some((i) => i.follows && !(JT.followsOf(i).length && (i.custom ? i.custom.qty : i.qty) > 0)));
    ok('every line that follows names a real measurement and keeps a starting size', bad.length === 0, bad.map((t) => t.id));
  }

  section('3 — a quantity typed on the line wins');
  {
    const e = boot();
    e.start(GUTTERS);
    e.meas('eaveLf', 260);
    ok('the box shows the measured quantity', e.row(GUTTERS, 1).qty === '260', e.row(GUTTERS, 1));
    e.lineQty(GUTTERS, 1, 240);
    ok('typed on the line after the eave: 240', e.row(GUTTERS, 1).qty === '240', e.row(GUTTERS, 1));
    e.meas('eaveLf', 300);
    ok('eave typed again after the line: still 240, hangers follow', e.row(GUTTERS, 1).qty === '240' && e.row(GUTTERS, 3).qty === '200', [e.row(GUTTERS, 1), e.row(GUTTERS, 3)]);
    const s = await e.save();
    const row = (c) => s.rows.find((r) => r.code === c);
    ok('the saved estimate has those quantities, fixed', row('GTR 5K-AL').quantity === 240 && row('GTR HNG-H').quantity === 200 && row('GTR HNG-H').qtyOverride === 200, s.rows.map((r) => [r.code, r.quantity]));
    const f = boot();
    f.start(GUTTERS);
    f.lineQty(GUTTERS, 1, 150); f.meas('eaveLf', 260);
    ok('typing the starting number counts as typed', f.row(GUTTERS, 1).qty === '150' && f.row(GUTTERS, 7).qty === '260', f.row(GUTTERS, 1));
    f.lineQty(GUTTERS, 1, '');
    ok('an emptied line goes back to the measurement', f.row(GUTTERS, 1).qty === '260', f.row(GUTTERS, 1));
    f.lineQty(GUTTERS, 1, 0);
    ok('0 typed on the line stays 0', f.row(GUTTERS, 1).qty === '0', f.row(GUTTERS, 1));
    f.lineQty(GUTTERS, 1, ''); f.meas('eaveLf', '');
    ok('an emptied measurement goes back to the template\'s size', f.row(GUTTERS, 1).qty === '150' && f.row(GUTTERS, 3).qty === '100', f.row(GUTTERS, 1));
  }

  section('4 — the paper says the measured size');
  {
    const e = boot();
    e.start(FASCIA);
    ok('control: untyped says 60', /Fascia Replacement \(60 LF\)/.test(e.paper()) && /about 60 feet/.test(e.paper()), e.paper().slice(0, 300));
    e.click('back-to-preconfirm'); e.start(FASCIA); e.meas('eaveLf', 140);
    const p = e.paper();
    ok('140 ft of eave: name, description and lines all say 140', /Fascia Replacement \(140 LF\)/.test(p) && /about 140 feet/.test(p) && !/\b60\b/.test(p), p.slice(0, 700));
    ok('soffit keeps its area in step with its feet (60 LF = 80 SF)', /~160 SF/.test(quote(env, SOFFIT, { eaveLf: 120 }).printed[SOFFIT].name), quote(env, SOFFIT, { eaveLf: 120 }).printed);
    const changed = all.filter((t) => { const r = quote(env, t.id, { rawSqft: 3000, eaveLf: 200, rakeLf: 70, ridgeLf: 50 }).printed[t.id]; return r && (r.name !== t.name || r.description !== (t.description || '')); }).map((t) => t.id).sort();
    ok('only the six templates that state a size change a word', changed.join() === ['jt_gr_guard_install_50lf', 'jt_sf_alum_fascia_wrap', FASCIA, 'jt_sf_rake_board_replacement', SOFFIT, 'jt_vt_ridge_vent_retrofit'].sort().join(), changed);
  }

  section('5 — what was saved before stays as it was');
  {
    const old = copyOf(JT.get(GUTTERS)); // a copy made before the field existed
    old.items.forEach((i) => { delete i.follows; });
    old.id = 'jt_custom_old_gutters'; old.custom = true; old.updatedAt = '2026-12-01T00:00:00.000Z';
    const e = boot({ nbd_job_templates_v1: JSON.stringify({ _v: 1, items: [old] }) });
    const typed = { eaveLf: 260 };
    ok('an old copy keeps its own quantity when eave is typed', qtys(quote(e, old.id, typed))['GTR 5K-AL'] === 150);
    ok('...and its lines carry no note', (e.start(old.id), e.row(old.id, 1)).note === '');
    const dup = e.JT.duplicate(GUTTERS);
    ok('a copy made now follows, like its original', qtys(quote(e, dup.id, typed))['GTR 5K-AL'] === 260);
    const keysOf = (typed2) => { const x = boot(); following.forEach((t) => quote(x, t.id, typed2)); return Object.keys(x.costKeys).sort().join(); };
    ok('cost and price keys are the same with or without a measurement', keysOf(undefined) === keysOf({ rawSqft: 3000, eaveLf: 200, ridgeLf: 50 }));
    const pkg = quote(env, REROOF, { rawSqft: 3200, eaveLf: 190 });
    ok('a cash roof package still prices per square', pkg.perSq && pkg.lines[0].code === 'JT PKG-BETTER' && !pkg.printed[REROOF], pkg.lines[0].code);
  }

  section('6 — the build screen');
  {
    const e = boot();
    e.start(GUTTERS);
    ok('before: says what the line will follow', e.row(GUTTERS, 1).note === 'Follows Eave once you type it in Measurements.', e.row(GUTTERS, 1));
    e.meas('eaveLf', 260);
    ok('typed: says what it follows', e.row(GUTTERS, 1).note === 'Follows Eave.', e.row(GUTTERS, 1));
    e.lineQty(GUTTERS, 1, 240);
    ok('typed on the line: says so, and how to go back', e.row(GUTTERS, 1).note === 'Your quantity. Clear it to follow Eave.', e.row(GUTTERS, 1));
    ok('a fixed line says nothing', e.row(GUTTERS, 4).note === '', e.row(GUTTERS, 4));
    ok('a gutter job offers Eave only', e.boxes().join() === 'eaveLf', e.boxes());
    e.start(WINDOW);
    ok('a window job offers no box and says why', e.boxes().length === 0 && /No line in this job follows a measurement\./.test(e.body()), e.boxes());
    e.start(BOOT1); e.meas('rawSqft', 900);
    ok('a measurement already typed is never hidden', e.boxes().join() === 'rawSqft', e.boxes());
    e.start(TPO);
    ok('a flat roof offers its roof boxes, no ridge or chimney', e.boxes().indexOf('rawSqft') !== -1 && e.boxes().indexOf('pitch') !== -1 && e.boxes().indexOf('ridgeLf') === -1 && e.boxes().indexOf('chimneys') === -1, e.boxes());
    e.start(REROOF);
    ok('a reroof offers every box its lines and package read', ['rawSqft', 'pitch', 'waste', 'ridgeLf', 'eaveLf', 'rakeLf', 'valleyLf', 'wallLf', 'pipes', 'chimneys', 'skylights', 'stories', 'tearOffLayers', 'cutUpRoof'].every((k) => e.boxes().indexOf(k) !== -1), e.boxes());
    ok('...and a line sized by the engine names its measurement too', e.row(REROOF, 5).note === 'Follows Rake + Eave.', e.row(REROOF, 5));
  }

  console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { console.log('Failures:\n' + fails.map((f) => '  - ' + f).join('\n')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
