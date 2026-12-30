/**
 * tests/template-sweep-jt-2026-12-22.test.js
 *
 * Job Templates sweep, 2026-12-22. Behaviour of the real engine + the real
 * build screen (job-templates.js, job-templates-ui.js) in a fake DOM:
 *   1  a finished quote never rides into the next customer's; unsaved work
 *      comes back when the SAME customer reopens
 *   2  moving or removing a line in the editor keeps each item on its own cost
 *      and company price; templates and prices saved before stay as they were
 *   4  "Deck replace %" is a percent
 *   5  the full-roof templates with no roof size ask for measurements
 *   6  adding a second template keeps the measurements the rep typed
 *   13 a deleted template stays deleted on every device
 *   16 Send holds to the crew floor and carries quantities and included lines
 *   17 a duplicate keeps the company's own prices
 *   18 the preview names a line with no price, and Send stops on it
 *   19 the permit answer is asked again once the picked templates are gone
 *
 * Every cost and price here is made up. Run:
 *   node tests/template-sweep-jt-2026-12-22.test.js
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
function section(name) { console.log('\n' + name); }
const tick = () => new Promise((r) => setTimeout(r, 5));
const near = (a, b) => Math.abs(a - b) < 0.005; // a line's price is shown before the 10 + 10 overhead & profit
const copyOf = (o) => JSON.parse(JSON.stringify(o));

const DOM_IDS = ['jtModal', 'jtModalBody', 'jtModalFoot', 'jtStepLbl', 'jtUIStyles', 'jtEditModal',
  'jtEstName', 'jtLeadSel', 'jtRunTotal', 'jtEditCard', 'jtCreateErr'];
const FILES = ['deposit-rule.js', 'company-profile.js', 'estimate-config.js', 'product-data.js', 'roofivent-catalog.js',
  'estimate-labor-catalog.js', 'estimate-builder-v2.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js',
  'job-templates-data.js', 'job-templates.js', 'customer-estimate-rows.js', 'job-templates-ui.js', 'company-prices.js'];

function boot(extraWin, store) {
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
  const env = { win, byId, saved, data, JT: win.JobTemplates, UI: win.JobTemplatesUI };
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
const slug = (id) => id.replace(/[^a-z0-9-]/g, '');
const key = (id, i) => 'jt-' + slug(id) + '-' + i;
const flatBook = (crew) => { const b = book({}, {}, crew); b.jobItem = () => pair(10); return b; };

const WINDOW = 'jt_ex_window_replace_1', RESEAL = 'jt_gr_reseal', BATHFAN = 'jt_vt_bath_fan_termination',
  BOOT1 = 'jt_rr_pipe_boot_1', CLEAN = 'jt_gr_clean_1story', REROOF = 'jt_fr_asphalt_better', GUTTERS = 'jt_gi_k5_seamless_full',
  REDECK = 'jt_fr_full_redeck', TREE = 'jt_se_tree_impact';

(async function () {
  section('1 — one customer\'s job never rides into the next quote');
  {
    const env = boot({ NBDCatalogCosts: flatBook() });
    const setUpFirst = () => {
      env.UI.openPicker({ leadId: 'L1' });
      env.click('quick-use', BOOT1);
      env.type({ jtAction: 'item-qty', tid: BOOT1, idx: '1' }, 4);
      env.type({ jtAction: 'item-price', tid: BOOT1, idx: '1' }, 199);
      env.meas('rawSqft', 3200);
      env.click('set-jobmode', 'insurance');
    };
    setUpFirst();
    await env.create('L1');
    ok('the first quote saved', env.saved.length === 1 && env.saved[0].leadId === 'L1' && env.saved[0].mode === 'insurance', env.saved.length);
    env.click('done');
    env.UI.openPicker({ leadId: 'L2' });
    env.click('quick-use', CLEAN);
    ok('the next customer starts at Cash', /class="on" data-jt-action="set-jobmode" data-id="cash"/.test(env.body()));
    env.click('go-preview');
    ok('...and their paper holds only their own job', /Gutter Cleaning/.test(paper(env)) && !/Pipe Boot/.test(paper(env)), paper(env).slice(0, 160));
    env.click('close-modal');

    env.UI.openPicker({ leadId: 'L1' });
    env.click('quick-use', BOOT1);
    ok('the same customer after a saved quote starts clean too (template default qty, not 4)', !/value="199"/.test(env.body()));
    // No line in this repair reads the roof size, so once it is not typed the box is not offered.
    ok('...and the typed roof size is gone', env.shown('rawSqft') === '', env.shown('rawSqft'));
    env.click('close-modal');

    // Unsaved work
    const b = boot({ NBDCatalogCosts: flatBook() });
    b.UI.openPicker({ leadId: 'L1' });
    b.click('quick-use', BOOT1);
    b.type({ jtAction: 'item-price', tid: BOOT1, idx: '1' }, 199);
    b.meas('rawSqft', 3200);
    b.click('set-jobmode', 'insurance');
    b.click('close-modal');
    b.UI.openPicker({ leadId: 'L2' });
    b.UI.openPreconfirm();
    ok('unsaved work for one customer does not open for another', !/value="199"/.test(b.body()) && !/class="jt-card sel"/.test(b.body()), text(b.body()).slice(0, 120));
    b.click('close-modal');
    b.UI.openPicker({ leadId: 'L1' });
    b.UI.openPreconfirm();
    ok('the same customer reopens with the unsaved work: template, price, mode', /value="199"/.test(b.body())
      && /class="on" data-jt-action="set-jobmode" data-id="insurance"/.test(b.body()));
    ok('...and measurements', b.shown('rawSqft') === '3200', b.shown('rawSqft'));

    // Started with no customer, one picked on the preview, closed unsaved
    const c = boot({ NBDCatalogCosts: flatBook(), EntityResolver: { mountLeadPicker(root, o) { c.pick = o.onSelect; } } });
    c.byId.jtLeadPickerRoot = {};
    c.click('quick-use', BOOT1);
    c.click('go-preview');
    c.pick({ id: 'L1' });
    c.click('close-modal');
    c.UI.openPicker({ leadId: 'L2' });
    c.click('quick-use', CLEAN); c.click('go-preview');
    ok('work aimed at one customer on the preview does not open for another', !/Pipe Boot/.test(paper(c)));
    c.click('close-modal');
    c.UI.openPicker({ leadId: 'L1' });
    c.UI.openPreconfirm();
    ok('...and comes back for the one it was aimed at', /Pipe Boot/.test(c.body()));

    // Open in Estimate Builder / Send / insert into a builder also finish the job
    const d = boot({ NBDCatalogCosts: flatBook(), openEstimateV2Builder() {} });
    d.UI.openPicker({ leadId: 'L1' }); d.click('quick-use', BOOT1); await d.create('L1'); d.click('open-in-v2');
    d.UI.openPicker({ leadId: 'L2' }); d.click('quick-use', CLEAN); d.click('go-preview');
    ok('after Open in Estimate Builder the next quote is clean', !/Pipe Boot/.test(paper(d)));
    d.lead('L2'); d.click('send-quick-quote');
    d.UI.openPicker({ leadId: 'L2' }); d.click('quick-use', BOOT1); d.click('go-preview');
    ok('after Send the next quote is clean', !/Gutter Cleaning/.test(paper(d)));
    d.click('close-modal');

    const v2 = { leadId: 'L1' };
    const e = boot({ NBDCatalogCosts: flatBook(), EstimateV2UI: { getState: () => v2, addScopeEntries: () => ({ added: 1, skipped: 0 }) } });
    e.UI.openPickerForScope(); e.click('quick-use', BOOT1); e.click('insert-into-v2');
    e.UI.openPickerForScope(); e.click('quick-use', CLEAN);
    ok('after an insert the builder\'s picker is clean', !/Pipe Boot/.test(e.body()));
    e.click('close-modal'); v2.leadId = 'L2';
    e.UI.openPickerForScope(); e.click('quick-use', BOOT1);
    ok('a pick left in one estimate\'s picker does not show in another customer\'s estimate', !/Gutter Cleaning/.test(e.body()));

    // Clear is a fresh start
    const f = boot({ NBDCatalogCosts: flatBook() });
    f.UI.openPicker(); f.click('quick-use', REROOF); f.meas('rawSqft', 3200); f.click('set-jobmode', 'insurance');
    f.click('back-to-library'); f.click('clear-selection'); f.click('quick-use', REROOF);
    ok('Clear also clears the typed measurements and mode', f.shown('rawSqft') === '2000'
      && /class="on" data-jt-action="set-jobmode" data-id="cash"/.test(f.body()), f.shown('rawSqft'));

    // The owner's yes to one customer's low margin is not a yes to the next one's.
    const prevs = [];
    const g = boot({ NBDCatalogCosts: flatBook(), NBDMarginFloor: { settingsNow: () => null, canSeeCosts: () => false,
      view: () => ({ state: 'under' }), confirmUnder: async (v, o) => { prevs.push(o.prev); return { ok: true, note: { marginPct: 1 } }; } } });
    for (const id of ['L1', 'L2']) { g.UI.openPicker({ leadId: id }); g.click('quick-use', BOOT1); await g.create(id); g.click('send-to-customer'); await tick(); g.click('done'); }
    ok('a margin yes given for one estimate is asked again for the next', prevs.length === 2 && prevs[1] === null, prevs);
  }

  section('2 — a price follows its item when lines move or go');
  {
    const costs = {}; const retail = {};
    [1, 2, 3].forEach((i) => { costs[key(WINDOW, i)] = pair(100 * i); });
    retail[key(WINDOW, 3)] = 77;
    const env = boot({ NBDCatalogCosts: book(costs, retail) });
    const byName = (id) => { const o = {}; env.JT.resolveSelection([{ templateId: id }], { taxOn: false }).lines.forEach((l) => { o[l.name] = l.retailTotal; }); return o; };
    const names = env.JT.get(WINDOW).items.map((it) => it.custom && it.custom.name);
    const before = byName(WINDOW); const costsBefore = copyOf(costs); const retailBefore = copyOf(retail);

    env.click('edit-template', WINDOW); env.click('ed-move-down', undefined, 1); env.click('ed-save'); await tick();
    ok('control: the row really moved', env.JT.get(WINDOW).items[2].custom.name === names[1]);
    ok('moved down one: every item keeps its price', JSON.stringify(byName(WINDOW)) !== '{}' && Object.keys(before).every((n) => byName(WINDOW)[n] === before[n]), { before, after: byName(WINDOW) });
    env.click('edit-template', WINDOW); env.click('ed-remove-item', undefined, 0); env.click('ed-save'); await tick();
    const after = byName(WINDOW);
    ok('first row removed: the rest keep their prices', Object.keys(after).length === Object.keys(before).length - 1 && Object.keys(after).every((n) => after[n] === before[n]), { before, after });
    ok('the company\'s cost book and prices were not rewritten', JSON.stringify(costs) === JSON.stringify(costsBefore) && JSON.stringify(retail) === JSON.stringify(retailBefore));

    // A cost typed on a moved row lands on that item
    const at = env.JT.get(WINDOW).items.findIndex((it) => it.custom && it.custom.name === names[1]);
    env.win._userClaims = { admin: true };
    env.click('edit-template', WINDOW); env.type({ jtEdi: 'materialCost', idx: String(at) }, 500); env.click('ed-save'); await tick();
    ok('a cost typed on a moved row is saved to that item', costs[key(WINDOW, 1)].materialCost === 500 && costs[key(WINDOW, 1)].laborCost === costsBefore[key(WINDOW, 1)].laborCost
      && JSON.stringify(costs[key(WINDOW, 2)]) === JSON.stringify(costsBefore[key(WINDOW, 2)]), costs);

    const row = env.win.NBDCompanyPrices.linesFrom([env.JT.get(WINDOW)]).filter((l) => l.name === names[3])[0];
    ok('Company prices edits that same item\'s price', row && row.key === key(WINDOW, 3), row);
    const server = require(path.join(ROOT, 'functions', 'job-template-cost-logic.js'));
    const priced = copyOf(env.JT.get(WINDOW)); priced.items.forEach((it) => { if (it.custom && it.custom.name === names[1]) Object.assign(it.custom, pair(3)); });
    ok('the server cost logic uses the same key', Object.keys(server.extractJtCosts(priced) || {}).join() === key(WINDOW, 1), server.extractJtCosts(priced));

    const code = (n) => env.JT.resolveSelection([{ templateId: WINDOW }], {}).lines.find((l) => l.name === n).code;
    ok('saved estimates keep pointing at the same item (code unchanged)', code(names[1]) === 'JT ' + slug(WINDOW).toUpperCase() + '-1', code(names[1]));
    const dup = env.JT.duplicate(WINDOW); await tick();
    const d = byName(dup.id); const now = byName(WINDOW);
    ok('a copy of the moved template prices the same', Object.keys(now).every((n) => d[n] === now[n]), { now, d });

    // Saved before this change: no stable number on the items, keyed by position.
    const old = { id: 'jt_custom_old', name: 'Old', custom: true, jobType: 'repair', updatedAt: '2026-10-01T00:00:00.000Z',
      items: [{ code: 'LAB MOB', qty: 1 }, { custom: { name: 'A', unit: 'EA', qty: 1 } }, { custom: { name: 'B', unit: 'EA', qty: 1 } }] };
    const c2 = {}; c2[key(old.id, 1)] = pair(5); const r2 = {}; r2[key(old.id, 2)] = 44;
    const o = boot({ NBDCatalogCosts: book(c2, r2) }, { nbd_job_templates_v1: JSON.stringify({ _v: 1, items: [old] }) });
    const ol = o.JT.resolveSelection([{ templateId: old.id }], { taxOn: false }).lines;
    ok('a template saved before the change still finds its cost and price by position',
      !ol.find((l) => l.name === 'A').costUnset && near(ol.find((l) => l.name === 'B').retailTotal, 44 / 1.2));
    ok('...and is not rewritten on load', JSON.stringify(JSON.parse(o.data.nbd_job_templates_v1).items[0]) === JSON.stringify(old));
    o.click('edit-template', old.id); o.click('ed-move-up', undefined, 2); o.click('ed-save'); await tick();
    const mv = o.JT.resolveSelection([{ templateId: old.id }], { taxOn: false }).lines;
    ok('...and keeps them when its lines are moved now', near(mv.find((l) => l.name === 'B').retailTotal, 44 / 1.2) && !mv.find((l) => l.name === 'A').costUnset);
  }

  section('4 — "Deck replace %" is a percent');
  {
    const env = boot({ NBDCatalogCosts: flatBook() });
    const osb = (r) => r.lines.find((l) => /OSB/.test(l.code));
    env.click('quick-use', REDECK);
    ok('the full redeck shows 100, not 1', env.shown('deckReplacePct') === '100', env.shown('deckReplacePct'));
    const deckAfter = async (v) => { env.meas('deckReplacePct', v); await env.create(''); const e = env.saved[env.saved.length - 1]; env.click('done'); env.click('quick-use', REDECK); return e; };
    const q = (e) => e.rows.find((r) => /OSB/.test(r.code)).quantity;
    const full = await deckAfter(100); const some = await deckAfter(15);
    ok('typed 100: the whole deck once (2,300 SF on 2,000 sq ft), not 100 decks', Math.round(q(full)) === 2300 && full.deckReplacePct === 1, q(full));
    ok('typed 15: 15% of it (345 SF)', Math.round(q(some)) === 345, q(some));
    ok('typed .15 still means 15%', Math.round(q(await deckAfter('.15'))) === 345);
    ok('nobody replaces more than the whole deck', Math.round(q(await deckAfter(400))) === 2300);
    const tree = env.JT.get(TREE);
    ok('the tree template carries 30% (0.3)', tree.measurements.deckReplacePct === 0.3, tree.measurements.deckReplacePct);
    const fork = copyOf(tree); fork.id = 'jt_custom_tree_old'; fork.measurements.deckReplacePct = 30; env.JT.saveCustom(fork);
    const both = env.JT.resolveSelection([{ templateId: REDECK }, { templateId: fork.id }], { taxOn: false });
    ok('a saved copy that still says 30 reads as 30%', Math.round(both.lines.filter((l) => /OSB/.test(l.code)).map((l) => l.quantity).sort((a, b) => b - a)[0]) === 99, both.lines.filter((l) => /OSB/.test(l.code)).map((l) => l.quantity));
    ok('control: the engine alone is unchanged for a fraction', Math.round(osb(env.JT.resolveSelection([{ templateId: REDECK }], { measurements: { rawSqft: 2000, waste: 1.15, deckReplacePct: 0.5 } })).quantity) === 1150);
  }

  section('5 — a full-roof template with no roof size asks for it');
  {
    const env = boot({ NBDCatalogCosts: flatBook() });
    [REDECK, 'jt_fr_two_layer_tearoff', 'jt_fr_steep_cutup', REROOF].forEach((id) => {
      env.click('clear-selection'); env.click('quick-use', id);
      ok(id + ' opens the measurements and says they are required', /data-jt-meas="rawSqft"/.test(env.body()) && /— required:/.test(env.body()));
    });
    env.click('clear-selection'); env.click('quick-use', BOOT1);
    ok('control: a fixed-size repair does not', !/data-jt-meas="rawSqft"/.test(env.body()));
  }

  section('6 — adding a second template keeps what the rep typed');
  {
    const env = boot({ NBDCatalogCosts: flatBook() });
    env.click('quick-use', REROOF); env.meas('rawSqft', 3200); env.meas('eaveLf', 190);
    env.click('back-to-library'); env.click('quick-use', GUTTERS);
    ok('roof area and eave stay as typed', env.shown('rawSqft') === '3200' && env.shown('eaveLf') === '190', [env.shown('rawSqft'), env.shown('eaveLf')]);
    ok('...while a box nobody typed in takes the added template\'s figure', env.shown('rakeLf') === '40', env.shown('rakeLf'));
  }

  section('13 — a deleted template stays deleted');
  {
    const cloud = {};
    const device = () => ({
      _user: { uid: 'u1' }, _db: {},
      doc: (db, ...p) => ({ id: p[p.length - 1] }), collection: () => ({}),
      setDoc: async (r, d) => { cloud[r.id] = copyOf(d); }, deleteDoc: async (r) => { delete cloud[r.id]; },
      writeBatch: () => { const ops = []; return { set: (r, d, o) => ops.push([r.id, copyOf(d), o]), commit: async () => ops.forEach(([id, d, o]) => { cloud[id] = Object.assign(o && o.merge ? (cloud[id] || {}) : {}, d); }) }; },
      getDocs: async () => ({ docs: Object.keys(cloud).map((id) => ({ id, data: () => copyOf(cloud[id]) })) }),
    });
    const phone = {}; const laptop = {}; const tablet = {};
    const open = async (store) => { const e = boot(device(), store); await tick(); return e; };
    const mine = { id: 'jt_custom_mine', name: 'Porch special', items: [{ code: 'LAB MOB', qty: 1 }] };
    let p = await open(phone); p.JT.saveCustom(copyOf(mine)); await tick();
    let l = await open(laptop);
    ok('control: the laptop has the phone\'s template', !!l.JT.get(mine.id));
    p.JT.remove(mine.id); await tick();
    l = await open(laptop);
    ok('deleted on the phone: gone from the laptop when it opens', !l.JT.get(mine.id), Object.keys(cloud));
    p = await open(phone);
    ok('...and still gone on the phone', !p.JT.get(mine.id));
    const t = await open(tablet);
    ok('...and a new device lists no ghost of it', t.JT.list().every((x) => x.name && Array.isArray(x.items)) && !t.JT.get(mine.id));
    ok('the deleted template\'s contents do not stay in the cloud', !/Porch special/.test(JSON.stringify(cloud)));

    // An edited built-in: delete restores the original everywhere; editing it again later sticks.
    const edit = (e, name) => { const x = copyOf(e.JT.get(BOOT1)); x.name = name; e.JT.saveCustom(x); };
    edit(p, 'My boot'); await tick(); l = await open(laptop);
    ok('control: the edit reached the laptop', l.JT.get(BOOT1).name === 'My boot');
    p.JT.remove(BOOT1); await tick(); l = await open(laptop);
    ok('the original is back on the laptop', !/My boot/.test(l.JT.get(BOOT1).name));
    await tick(); edit(l, 'My second boot'); await tick();
    p = await open(phone); l = await open(laptop);
    ok('a template edited again after the delete stays, on both', p.JT.get(BOOT1).name === 'My second boot' && l.JT.get(BOOT1).name === 'My second boot');
  }

  section('16 — Send keeps to the crew floor and says what is in the price');
  {
    const crew = {}; ['one', 'two', 'oneShort', 'twoShort'].forEach((k) => { crew[k] = 9000; });
    const run = (rate, role, answer) => {
      const asked = []; let opened = null;
      const env = boot({ NBDCatalogCosts: flatBook(rate), _customerId: 'L1', openQuickQuote: (r) => { opened = r; },
        nbdConfirm: async (m) => { asked.push(m); return answer; },
        NBDMarginFloor: { settingsNow: () => null, callerRole: () => role, canFinalizeUnder: (r) => r === 'owner', canSeeCosts: () => role === 'owner' } });
      env.UI.openPicker({ leadId: 'L1' });
      return { env, asked, opened: () => opened };
    };
    let r = run(crew, 'sales_rep', true);
    r.env.click('quick-use', GUTTERS); r.env.click('go-preview'); r.env.lead('L1'); r.env.click('send-quick-quote'); await tick();
    ok('a rep\'s Send under the floor is refused, as Create is', !r.opened() && /Not sent — This job is under your 50% margin floor/.test(r.env.body()) && !r.asked.length, text(r.env.body()).slice(-300));
    r = run(crew, 'owner', false);
    r.env.click('quick-use', GUTTERS); r.env.click('go-preview'); r.env.lead('L1'); r.env.click('send-quick-quote'); await tick();
    ok('the owner is asked, and a no sends nothing', !r.opened() && r.asked.length === 1 && /Send it at this price anyway\?/.test(r.asked[0]), r.asked);
    r = run(crew, 'owner', true);
    r.env.click('quick-use', GUTTERS); r.env.click('go-preview'); r.env.lead('L1'); r.env.click('send-quick-quote'); await tick();
    ok('...a yes opens Quick Quote', !!r.opened() && r.asked.length === 1);

    r = run(null, 'sales_rep', true);
    r.env.click('quick-use', GUTTERS); r.env.click('go-preview'); r.env.lead('L1');
    const total = Math.round(parseFloat(paper(r.env).match(/ Total \$([\d,.]+)/)[1].replace(/,/g, '')) * 100);
    r.env.click('send-quick-quote');
    let qq = r.opened().quickQuote;
    ok('with no crew rates set Send is not held up', !r.asked.length);
    ok('each line says how much of it there is', qq.lines.some((l) => /Gutter.*, 150 LF$/.test(l.text)), qq.lines.map((l) => l.text));
    ok('the lines still foot to the paper\'s total', qq.lines.reduce((s, l) => s + l.cents, 0) === total, total);

    r = run(null, 'sales_rep', true);
    r.env.click('quick-use', REROOF); r.env.click('go-preview'); r.env.lead('L1');
    const inc = (r.env.body().match(/>Included</g) || []).length;
    r.env.click('send-quick-quote');
    qq = r.opened().quickQuote;
    const list = (qq.intro.split('Included:\n')[1] || '').split('\n');
    ok('a roof quote lists the scope its price includes', inc > 5 && list.length === inc && list.some((x) => /^• .*, \d+(\.\d)? SQ$/.test(x)), { inc, list });
    ok('...without a $0.00 line', qq.lines.every((l) => l.cents > 0));
    ok('...and keeps the description', qq.intro.indexOf(r.env.JT.get(REROOF).description) === 0);

    // Every template's handed-off words pass the wording check that would otherwise stop the email.
    const QQ = require(path.join(PRO, 'quick-quote-logic.js'));
    const env = boot({ NBDCatalogCosts: flatBook(), _customerId: 'L1' }); const bad = [];
    env.JT.list().forEach((t) => {
      let got = null; env.win.openQuickQuote = (x) => { got = x; };
      env.UI.openPicker({ leadId: 'L1' }); env.click('quick-use', t.id); env.click('go-preview'); env.lead('L1'); env.click('send-quick-quote');
      if (!got) { bad.push(t.id + ': nothing sent'); return; }
      const m = QQ.buildModel(got.quickQuote);
      const hits = QQ.scanForbidden(QQ.customerText(m));
      if (hits.length) bad.push(t.id + ': ' + hits.map((h) => h.word));
      if (m.intro !== got.quickQuote.intro) bad.push(t.id + ': intro cut at ' + got.quickQuote.intro.length);
      if (got.quickQuote.lines.length > QQ.MAX_LINES) bad.push(t.id + ': too many lines');
    });
    ok('all 108 templates hand off clean, uncut text', bad.length === 0, bad.slice(0, 5));
  }

  section('17 — a duplicate keeps the company\'s own prices');
  {
    const retail = {}; retail[key(RESEAL, 1)] = 95; retail[key(BATHFAN, 1)] = 210; retail[key(BATHFAN, 2)] = 140;
    const b = book({}, retail); b.recordJobItems = async () => false; b.recordJobRetails = async () => false; // a rep: the company book refuses writes
    const env = boot({ NBDCatalogCosts: b });
    const tot = (id) => env.JT.resolveSelection([{ templateId: id }], { taxOn: false }).totals.total;
    const d = env.JT.duplicate(RESEAL);
    ok('the copy costs what the original does', tot(d.id) === tot(RESEAL), [tot(RESEAL), tot(d.id)]);
    const f = env.JT.duplicate(BATHFAN);
    const un = env.JT.resolveSelection([{ templateId: f.id }], {}).lines.filter(env.JT.isUnpriced).length;
    ok('a template priced only by company prices copies fully priced', un === 0, un);
    retail[key(d.id, 1)] = 60;
    ok('the copy can still be given its own company price', tot(d.id) !== tot(RESEAL));
  }

  section('18 — a line with no price is on the preview, and stops Send');
  {
    // Found on the live sample account, 2026-12-27: LP siding with no company
    // price previewed as an $825 dumpster and nothing else, with no warning.
    const LP = 'jt_ex_siding_lp_smartside';
    let opened = null;
    const env = boot({ NBDCatalogCosts: book({}, {}), _customerId: 'L1', openQuickQuote: (r) => { opened = r; } });
    env.UI.openPicker({ leadId: 'L1' });
    env.click('quick-use', LP); env.click('go-preview');
    const p = paper(env);
    ok('the siding is on the preview, marked as having no price', /LP SmartSide lap siding, installed Cost not set/.test(p), p.slice(0, 400));
    ok('the note under the total counts what is left out', /3 of \d+ items have no cost set and are excluded from this total/.test(p), p.slice(-400));
    ok('a job with no measured line does not say measurements are required', (env.click('back-to-preconfirm'), !/required: a selected template/.test(env.body())), text(env.body()).slice(0, 200));
    env.click('go-preview');
    ok('no $0.00 on the paper', !/\$0\.00/.test(p));
    env.lead('L1'); env.click('send-quick-quote'); await tick();
    const said = env.body() + env.byId.jtCreateErr.textContent + env.byId.jtCreateErr.innerHTML;
    ok('Send is refused, and says why', !opened && /Not sent — 3 items have no price/.test(said), [!!opened, said.slice(-200)]);

    const priced = boot({ NBDCatalogCosts: flatBook(), _customerId: 'L1' });
    priced.UI.openPicker({ leadId: 'L1' }); priced.click('quick-use', LP); priced.click('go-preview');
    ok('control: priced, there is no warning', !/Cost not set|excluded from this total/.test(paper(priced)));
  }

  section('19 — a permit answer is for one job');
  {
    const env = boot({ NBDCatalogCosts: flatBook() });
    const answer = () => (env.byId.jtPermit ? env.byId.jtPermit.innerHTML : env.body());
    const pressed = (h) => (h.match(/aria-pressed="true" data-jt-action="set-permit" data-id="(\w+)"/) || [])[1] || null;
    env.byId.jtPermit = env.byId.jtPermit || { innerHTML: '', querySelector() { return null; } };
    env.UI.openPicker({}); env.click('quick-use', REROOF); env.click('set-permit', 'no');
    ok('control: No is picked', pressed(answer()) === 'no', answer().slice(0, 300));
    env.click('close-modal');
    env.type({ jtAction: 'toggle-select', id: REROOF }, '', { checked: false });
    env.click('quick-use', REDECK);
    ok('another job, after the first was unticked, asks again', pressed(answer()) === null && /Pick one before you go on/.test(answer()), answer().slice(0, 300));
    env.click('set-permit', 'no'); env.click('close-modal'); env.click('quick-use', REROOF);
    ok('adding a template to the same job keeps the answer', pressed(answer()) === 'no');
  }

  section('20 — the preview\'s small print');
  {
    const env = boot({ NBDCatalogCosts: flatBook() });
    env.win._brand = () => ({ displayName: 'Sample Roofing Co.' });
    env.UI.openPicker({}); env.click('quick-use', CLEAN); env.click('go-preview');
    const p = paper(env);
    ok('control: the company is named', /Sample Roofing Co/.test(p), p.slice(0, 200));
    ok('a name ending in a period is not given a second one', !/Co\.\./.test(p), p.slice(-250));
  }

  console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { console.log('Failures:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
