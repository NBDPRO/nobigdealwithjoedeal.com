/**
 * tests/layout-present-2026-12-27.test.js — L17 Kitchen-Table Presentation (J-078).
 *
 * A homeowner looks at this screen, so the question here is what can get onto it.
 *
 *   1. nothing leaks: every field of the estimate, its rows, the customer, the
 *      photos, the deal and the brand that is not on the short list is filled
 *      with a marker, and no marker reaches the view or the page
 *   2. what it does show is what the homeowner's own estimate page shows
 *   3. the screen, run for real in a small page: the cover and search name nobody
 *      until asked; loading, a failed load, a crash and somebody else signing in
 *      show no name and no price; leaving takes a hold; another layout waits
 *   4. the lock is on before first paint after a reload
 *   5. nothing is sent or saved; registration, stylesheet scope, picker
 *
 * Run: node tests/layout-present-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..');
const read = K.read;
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + String(detail).slice(0, 900) : '')); }
}
const NOW = new Date(2026, 11, 28, 18, 30).getTime();

// ── the real files the screen reads, in one page ──
function node() {
  const attrs = {}, cls = new Set();
  return { _h: '', hidden: false, on: {}, style: { setProperty() {} }, classList: { add: (...c) => c.forEach((x) => cls.add(x)), remove: (c) => cls.delete(c), toggle: (c, f) => { if (f) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) },
    set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; }, setAttribute(k, v) { attrs[k] = v; }, getAttribute: (k) => (k in attrs ? attrs[k] : null), removeAttribute(k) { delete attrs[k]; },
    appendChild(c) { c.parentNode = this; return c; }, removeChild(c) { c.parentNode = null; }, addEventListener(n, f) { this.on[n] = f; }, removeEventListener() {}, focus() {}, contains: () => false, querySelector: () => null, querySelectorAll: () => [], closest: () => null };
}
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
const BRAND = { legalName: 'No Big Deal Home Solutions', colors: { accent: '#BD5728' }, contact: { phone: '(859) 555-0100' } };
const PRODUCT_FILES = ['js/estimate-config.js', 'js/tenant-rules.js', 'js/deposit-rule.js', 'js/customer-estimate-rows.js', 'js/accepted-tier-chip.js', 'js/roof-systems.js', 'js/deal-packet.js'];
async function page(o) {
  o = o || {};
  let impl = null, now = NOW, shell = null;
  class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } }
  const body = node(), html = node(), winOn = {}, every = [], later = [], went = [], loads = [], session = Object.assign({}, o.session), local = {};
  body.appendChild = (c) => { shell = c; c.parentNode = body; return c; };
  const store = (s) => ({ getItem: (k) => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: (k) => { delete s[k]; } });
  const w = {
    document: Object.assign(node(), { body, documentElement: html, title: 'Hart, Maria | NBD Pro', createElement: node, getElementById: () => null, readyState: 'complete' }),
    console: { log() {}, warn() {}, error() {} }, Date: Clock, navigator: { onLine: true, userAgent: 'iPad' }, sessionStorage: store(session), localStorage: store(local),
    addEventListener: (n, f) => { (winOn[n] = winOn[n] || []).push(f); }, removeEventListener: (n, f) => { winOn[n] = (winOn[n] || []).filter((x) => x !== f); }, dispatchEvent() {}, CustomEvent: class {},
    MutationObserver: class { observe() {} disconnect() {} }, setInterval: (f) => { every.push(f); return every.length; }, clearInterval: (i) => { every[i - 1] = () => {}; }, setTimeout: (f, ms) => { later.push({ f, ms }); return later.length; }, clearTimeout: (i) => { if (later[i - 1]) later[i - 1].f = null; },
    LayoutEngine: { implement: (id, x) => { impl = x; }, refresh: () => { went.push('refresh'); return Promise.resolve(); } },
    ScriptLoader: { loadBundle: (n) => { loads.push(n); if (!o.noCloseBoard && !w.CloseBoard) vm.runInContext(read('docs/pro/js/close-board.js'), w); if (w.CloseBoard) { w.CloseBoard.init = () => {}; w.CloseBoard.findOpenDealForEstimate = (id) => (o.deals || []).find((d) => d.estimateId === id) || null; } return Promise.resolve(); } },
    NBDPhotoCache: { ensure: (ids) => { if (o.photosFail) return Promise.reject(new Error('photo read failed for ' + ids)); w._photoCache = { [ids[0]]: o.photos || [] }; return Promise.resolve(); } },
    _brand: () => o.brand || BRAND, _isNbdPlatformTenant: () => true, _companyProfile: null, __NBD_OWNER_UID: 'u1',
    _estimates: o.estimates, _leads: o.leads || [], _leadsLoaded: o.leads ? true : undefined, _user: o.user === null ? null : (o.user || { uid: 'u1', displayName: 'Sam Rep' }), _userClaims: {}, goTo: (v) => went.push(v),
  };
  w.window = w;
  vm.createContext(w);
  PRODUCT_FILES.forEach((f) => vm.runInContext(read('docs/pro/' + f), w));
  if (o.locked) html.classList.add('pz-lock');
  ['kit', 'present-logic', 'present'].forEach((f) => vm.runInContext(read('docs/pro/js/layouts/' + f + '.js'), w));
  const hits = node();
  const p = { w, impl, html, session, local, went, loads, winOn, body, shell: () => shell, page: () => (shell ? shell.innerHTML : ''), hits,
    async tick(ms, n) { for (let i = 0; i < (n || 1); i++) { now += ms || 1000; every.slice().forEach((f) => f()); await settle(); } },
    async click(a, id, detail) { const t = Object.assign(node(), { getAttribute: (x) => (x === 'data-pz' ? a : x === 'data-id' ? id : null) }); t.closest = () => t; shell.on.click({ target: t, detail: detail === undefined ? 1 : detail, preventDefault() {} }); await settle(); return t; },
    async type(q) { shell.querySelector = (s) => (s === '#pzHits' ? hits : null); shell.on.input({ target: { id: 'pzFind', value: q } }); await settle(); },
    async hold(ms) { const t = node(); t.closest = (s) => (s === '[data-pz="exit"]' ? t : null); const at = later.length; shell.on.pointerdown({ target: t }); const it = later[at]; if (ms >= it.ms) { it.f(); } else (winOn.pointerup || []).forEach((f) => f({})); await settle(); return it; },
    async key(k, x) { let stop = 0, prev = 0; (winOn.keydown || []).slice().forEach((f) => f(Object.assign({ type: 'keydown', key: k, stopImmediatePropagation() { stop++; }, preventDefault() { prev++; } }, x))); await settle(); return { stop, prev }; } };
  if (o.mount !== false) { impl.mount(); await settle(); }
  return p;
}

// ── made-up customers ──
const row = (code, desc, cost, retail) => ({ code, desc, qty: '19 SQ', unit: 'SQ', retailTotal: retail, materialTotal: cost, laborTotal: cost, rate: '$' + cost, total: cost });
const perSq = (o) => Object.assign({ id: 'est-1', leadId: 'lead-1', userId: 'u1', companyId: 'u1', owner: 'Maria Hart', addr: '12 Sample Oak Ct, Mason, OH 45040', selectedTier: 'better', tier: 'better', priceMode: 'per-sq', mode: 'cash',
  prices: { good: 13100, better: 14900, best: 18350 }, grandTotal: 14900, status: 'draft',
  rows: [row('RFG RMV', 'Remove old shingles to the deck', 1111.11, 2000), row('RFG 240-GAF-HDZ', 'GAF Timberline HDZ shingles', 2222.22, 6000), row('RFG DRIP', 'New drip edge', 333.33, 900)] }, o);
const LEAD = { id: 'lead-1', firstName: 'Maria', lastName: 'Hart', address: '12 Sample Oak Ct, Mason, OH 45040', phone: '5135550101' };
const OTHER = { id: 'lead-2', firstName: 'Otto', lastName: 'Neighborly', address: '99 Other Rd, Loveland, OH' };
const PHOTOS = [{ id: 'photo-0001', leadId: 'lead-1', userId: 'u1', url: 'https://x.example/a.jpg', phase: 'Before', createdAt: { seconds: 2 } }, { id: 'photo-0002', leadId: 'lead-1', userId: 'u1', url: 'https://x.example/b.jpg', createdAt: { seconds: 1 } }];
const DEAL = { id: 'deal-0001', estimateId: 'est-1', status: 'sent', acceptUrl: 'https://nobigdealwithjoedeal.com/deal/tok_ABCDEFGH12345678', expiresAt: '2027-01-10T00:00:00Z', tiers: { good: { price: 13100 }, better: { price: 14900 }, best: { price: 18350 } } };
const visible = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

(async () => {
  const base = await page({ mount: false });
  base.w.ScriptLoader.loadBundle('closeboard');
  const L = base.w.NBDPresentLogic, w = base.w;
  const D = { CB: w.CloseBoard, AT: w.NBDAcceptedTier, CER: w.NBDCustomerEstimateRows, DR: w.NBDDepositRule, RS: w.NBDRoofSystems, DP: w.NBDDealPacket };
  const view = (x) => L.homeownerView(Object.assign({ est: perSq(), lead: LEAD, photos: PHOTOS, brand: BRAND, phone: '(859) 555-0100', rep: 'Sam Rep', now: NOW }, x), D);

  console.log('\n1. nothing leaks');
  {
    // Every key any of our writers uses, and some nobody has thought of yet, all holding a marker.
    const words = new Set(['somethingNew', 'x9']);
    ['estimate-v2-ui.js', 'estimates.js', 'close-board.js', 'job-templates.js', 'crew-plan.js', 'photo-engine.js', 'margin-floor.js'].forEach((f) => { if (fs.existsSync(path.join(ROOT, 'docs/pro/js', f))) (read('docs/pro/js/' + f).match(/\b[a-z][A-Za-z0-9]{2,30}(?=\s*:)/g) || []).forEach((k) => words.add(k)); });
    const fill = (obj, keep) => { let i = 0; words.forEach((k) => { if (!(k in obj) && !keep.has(k)) { i++; obj[k] = i % 3 === 0 ? 98765.43 : i % 3 === 1 ? 'LEAK ' + k : { note: 'LEAK ' + k, cost: 98765.43, list: ['LEAK'] }; } }); return obj; };
    // On the short list: read by the code that prices, words or picks (each is checked in part 2 instead).
    const EST = new Set(['id', 'deleted', 'status', 'signatureStatus', 'signedAt', 'acceptedTier', 'signedPrice', 'grandTotal', 'total', 'prices', 'priceMode', 'mode', 'jobMode', 'insurance', 'tier', 'selectedTier', 'workKind', 'tierApplies', 'tierRows', 'rows', 'lineItems', 'addr', 'address', 'propertyAddress', 'owner', 'leadId', 'roofBrand',
      'builder', 'sourceTemplates', 'warrantyKind', 'warrantyParts', 'repairWarranty', 'warrantyPackage', 'claim', 'depositPlan', 'depositPctOverride', 'depositOverridePct', 'specialOrderAmount', 'specialOrder', 'constructionLoan']);
    const est = fill(perSq(), EST), lead = fill(Object.assign({}, LEAD), new Set(['deductible', 'deductibleOrOwedByHO', 'zip', 'state']));
    est.rows = est.rows.map((r) => fill(r, new Set(['desc', 'description', 'name', 'code'])));
    est.rows.push({ code: 'X', desc: 'Crew cost $98765.43' }, { code: 'Y', desc: 'Margin LEAK' }, { code: 'Z', desc: 'Overhead LEAK' });
    const photos = PHOTOS.map((p) => fill(Object.assign({}, p), new Set(['urls', 'url', 'phase', 'internal', 'deleted'])));
    photos.push({ id: 'photo-0003', leadId: 'lead-2', url: 'https://x.example/LEAK-other-customer.jpg' }, { id: 'photo-0004', url: 'https://x.example/LEAK-nobody.jpg' }, { id: 'photo-0005', leadId: 'lead-1', url: 'javascript:LEAK' }, { id: 'photo-0006', leadId: 'lead-1', url: 'https://x.example/LEAK.jpg"onerror="x' });
    const deal = fill(JSON.parse(JSON.stringify(DEAL)), new Set(['choices', 'linkedAddOns', 'acceptUrl', 'expiresAt', 'tiers']));
    deal.choices = { addOns: [{ name: 'LEAK picked after the link was made', cents: 5 }] };
    deal.linkedAddOns = { acceptUrl: deal.acceptUrl, items: [{ id: 'a', name: 'Gutter guards', cents: 120000, unitCents: 9876543, detail: 'LEAK', installer: 'LEAK' }, { name: 'LEAK markup', cents: 5 }] };
    const brand = fill(JSON.parse(JSON.stringify(BRAND)), new Set(['logoUrl', 'displayName']));
    ok('the markers are really there (' + words.size + ' field names)', words.size > 400 && JSON.stringify(est).split('LEAK').length > 300 && JSON.stringify(photos).split('LEAK').length > 100);
    const v = view({ est, lead, photos, deal, brand }), h = L.showHtml(v, { ask: true, big: 'photo-0001' });
    ok('no marker reaches the view', v && !/LEAK|98,?765/.test(JSON.stringify(v)), (JSON.stringify(v).match(/.{60}(LEAK|98,?765).{40}/) || [])[0]);
    ok('nor the page', !/LEAK|98,?765/.test(h), (h.match(/.{60}(LEAK|98,?765).{40}/) || [])[0]);
    ok('no cost of any line, no quantity, no rate', !/1,?111\.11|2,?222\.22|333\.33|19 SQ/.test(h + JSON.stringify(v)));
    ok('the view holds these fields and no others', Object.keys(v).sort().join() === 'addOns,cards,company,photos,pick,place,rep,sign,who' && v.cards.every((c) => Object.keys(c).sort().join() === 'cents,id,label,pay,scope,text,warranty')
      && v.photos.every((p) => Object.keys(p).sort().join() === 'id,label,src') && v.addOns.every((a) => Object.keys(a).sort().join() === 'cents,name') && Object.keys(v.company).sort().join() === 'accent,ink,logo,name,phone', JSON.stringify(Object.keys(v)));
    ok('another customer\'s photo, one that belongs to nobody, and an address that is not a picture are left out', v.photos.map((p) => p.id).join() === 'photo-0001,photo-0002');
    ok('the customer\'s phone and email are not on it', !/5550101/.test(h));
    ok('no monthly payment', !/\/mo\b|per month|a month|financ/i.test(visible(h)));
    const mean = view({ est: perSq({ owner: '<img src=x>', addr: '"><script>' }), lead: { firstName: '<b>', lastName: 'x' } });
    ok('names and addresses are escaped', !/<b>x|<script|<img src=x/.test(L.showHtml(mean, {})));
    // live, 2026-12-27: this page is light, and the brand's own logo has "NO BIG" in white, so only "DEAL" showed
    const site = 'https://nobigdealwithjoedeal.com/assets/images/', logoOf = (u) => L.company({ logoUrl: u }).logo;
    ok('our logo is the one made for a light page, and that file is there', logoOf(site + 'nbd-logo.png') === site + 'nbd-logo-light-bg.png' && logoOf(site + 'nbd-logo.png?v=2') === site + 'nbd-logo-light-bg.png' && fs.existsSync(path.join(ROOT, 'docs/assets/images/nbd-logo-light-bg.png')), logoOf(site + 'nbd-logo.png'));
    ok('any other company keeps the logo it uploaded', logoOf('https://x.example/assets/images/nbd-logo.png') === 'https://x.example/assets/images/nbd-logo.png' && logoOf('https://x.example/logo.png') === 'https://x.example/logo.png' && logoOf('javascript:1') === '');
  }

  console.log('\n2. it says what their estimate page says');
  {
    const v = view({ deal: DEAL });
    ok('each package: its name, its price, its order', v.cards.map((c) => c.label + ' ' + c.cents).join() === 'Standard 1310000,Preferred 1490000,Elite 1835000' && v.pick === 'better', JSON.stringify(v.cards.map((c) => [c.label, c.cents])));
    const CBC = w.CloseBoard.homeownerCards({ prices: { better: 14900 }, jobType: {}, roofMaker: 'gaf' })[0];
    ok('its words and its warranty sentence come from the deal page\'s own code', v.cards[1].text === CBC.text && v.cards[1].warranty === CBC.warranty.replace('warranty included', 'warranty included when the job meets GAF\'s requirements') && /written workmanship/.test(CBC.warranty) && w.CloseBoard.generatePageHTML({ id: 'd', tiers: { better: { price: 14900 } }, roofMaker: 'gaf', address: 'Mason, OH' }).indexOf(CBC.text) !== -1);
    ok('half down at signing, from the one deposit rule', /50%|\$7,450/.test(JSON.stringify(v.cards[1].pay)) && v.cards[1].pay.value === w.NBDDepositRule.fromEstimate(perSq(), { totalCents: 1490000, lead: LEAD, address: perSq().addr }).valueText, JSON.stringify(v.cards[1].pay));
    ok('line names on the package they were priced for; another package leaves out the parts it swaps', v.cards[1].scope.join() === 'Remove old shingles to the deck,GAF Timberline HDZ shingles,New drip edge' && v.cards[0].scope.join() === 'Remove old shingles to the deck,New drip edge', JSON.stringify(v.cards.map((c) => c.scope)));
    const tamko = view({ est: perSq({ rows: [row('RFG 240-TAMKO-TITAN', 'TAMKO Titan XT', 1, 2)] }) }), blind = L.homeownerView({ est: perSq(), lead: LEAD, brand: BRAND }, Object.assign({}, D, { RS: null }));
    ok('a TAMKO roof is never promised GAF\'s warranty, and neither is a roof whose maker isn\'t known', !/GAF/.test(tamko.cards.map((c) => c.warranty).join()) && !/GAF/.test(blind.cards.map((c) => c.warranty).join()));
    const line = perSq({ priceMode: 'line-item', prices: null, materialMarkupPct: 0.5 });
    ok('a line-by-line estimate with no other package built: one price', view({ est: line }).cards.length === 1 && view({ est: line }).cards[0].cents === 1490000);
    const key = w.NBDAcceptedTier.rowsKey(line.rows), built = Object.assign({}, line, { tierRows: { v: 1, basis: { tier: 'better', totalCents: 1490000, rowsKey: key }, tiers: { best: { grandTotal: 18000, rows: [row('RFG 240-GAF-UHDZ', 'GAF Timberline UHDZ shingles', 5, 9000)] } } } });
    ok('with one built, both, each with its own lines', view({ est: built }).cards.map((c) => c.id + ':' + c.scope.join('/')).join(' ') === 'better:Remove old shingles to the deck/GAF Timberline HDZ shingles/New drip edge best:GAF Timberline UHDZ shingles', JSON.stringify(view({ est: built }).cards.map((c) => c.scope)));
    const rep = view({ est: perSq({ prices: null, priceMode: 'line-item', workKind: 'repair', grandTotal: 725, materialMarkupPct: 0.5 }) });
    ok('a repair is one price with no package name and no roof warranty', rep.cards.length === 1 && rep.cards[0].label === 'Your Project' && rep.cards[0].warranty === '' && !/role="radio"/.test(L.showHtml(rep, {})), JSON.stringify(rep.cards[0]));
    ok('an insurance job shows its one price', view({ est: perSq({ mode: 'insurance' }) }).cards.length === 1);
    ok('signed, deleted and unpriced estimates can\'t be presented', L.blocked(perSq({ signatureStatus: 'signed' }), D) === 'signed' && L.blocked(perSq({ deleted: true }), D) === 'deleted' && L.blocked(perSq({ prices: null, priceMode: 'line-item', grandTotal: 0 }), D) === 'no-price' && view({ est: perSq({ signedPrice: { fields: {} } }) }) === null);

    ok('Review and sign opens the signing page made for this estimate', v.sign === DEAL.acceptUrl && /target="_blank" rel="noopener noreferrer">Review and sign/.test(L.showHtml(v, {})));
    const st = (x) => L.signing(Object.assign({}, DEAL, x), perSq().prices, NOW).state;
    ok('never one with other prices, one that ran out, or an address that is not a signing page', st({}) === 'ready' && st({ tiers: { good: { price: 1 } } }) === 'old' && st({ expiresAt: '2026-12-01T00:00:00Z' }) === 'old' && st({ acceptUrl: 'https://evil.example/x' }) === 'old' && L.signing(null, {}, NOW).state === 'none');
    ok('nor one that offers a package this screen does not', st({ tiers: Object.assign({ beyond: { price: 21000 } }, DEAL.tiers) }) === 'old' && st({ tiers: Object.assign({ beyond: { price: 0 } }, DEAL.tiers) }) === 'ready');

    // Lincoln's wording fixes, 2026-12-27
    const guards = [{ name: 'Gutter guards', cents: 120000 }], linked = (x) => Object.assign({}, DEAL, { linkedAddOns: { acceptUrl: DEAL.acceptUrl, items: guards } }, x);
    const adds = (x) => view(Object.assign({ deal: linked() }, x)).addOns.length;
    ok('add-ons: the ones frozen on this signing page', adds() === 1 && /Choose any available add-ons on the signing page before you sign\./.test(L.showHtml(view({ deal: linked() }), {})));
    ok('...not ones picked after it was made, and not another page\'s', adds({ deal: Object.assign({}, DEAL, { choices: { addOns: guards } }) }) === 0 && adds({ deal: linked({ acceptUrl: DEAL.acceptUrl + 'x' }) }) === 0);
    ok('...and none on an insurance job, whichever record says it is one', [{ jobType: 'Insurance' }, { claimNumber: 'C1' }, { insCarrier: 'Acme' }, { insuranceCarrier: 'Acme' }].every((q) => adds({ lead: Object.assign({}, LEAD, q) }) === 0)
      && adds({ est: perSq({ insurance: true }) }) === 0 && adds({ deal: linked({ insuranceClaim: true }) }) === 0);
    const on = (report) => w.CloseBoard.addOnsOnLink({ choices: { addOns: [{ id: 'a', name: 'Gutter guards', cents: 120000, unitCents: 9 }, { id: 'b', name: 'Fan', cents: 4500 }] } }, 'u', report).items;
    ok('a new link lists what the server put on it; if it kept fewer, or none, no add-on is shown', JSON.stringify(on({ addOns: 2, blocked: null })) === '[{"name":"Gutter guards","cents":120000},{"name":"Fan","cents":4500}]' && on({ addOns: 1, blocked: null }).length === 0 && on({ addOns: 0, blocked: 'insurance' }).length === 0 && on(undefined).length === 0);
    ok('no company phone: no number is promised, and never "any time"', !/call or text|any time/.test(L.showHtml(view({ phone: '' }), { ask: true })) && /Questions\? Ask now\./.test(L.showHtml(view({ phone: '' }), { ask: true })));
    const five = (rows) => view({ est: perSq({ rows, prices: { economy: 11000, good: 13100, better: 14900, best: 18350, beyond: 21000 } }) }).cards, gaf = five(perSq().rows), tam = five([row('RFG 240-TAMKO-TITAN', 'TAMKO Titan XT', 1, 2)]);
    const said = gaf.concat(tam).map((c) => c.text + ' ' + c.warranty).join(' | ');
    ok('a maker\'s system warranty is always "when the job meets" their requirements', gaf.length === 5 && /System Plus warranty included when the job meets GAF's requirements/.test(said) && /TAMKO Shield enhanced system warranty included when the job meets TAMKO's requirements/.test(said) && !/warranty included(?! when)/.test(said), said);
    ok('a yearly courtesy Roof Check, never an inspection', /annual courtesy Roof Check included/.test(said) && !/inspection/i.test(said));
    ok('HailGuard: what TAMKO says of it, not "the only shingle"', /TAMKO describes it as the only asphalt shingle system backed by a hail warranty/.test(said) && !/the only shingle/.test(said));
    ok('the signing page says Roof Check too (J-111)', /annual courtesy Roof Check included/.test(w.CloseBoard.homeownerCards({ prices: { best: 1 }, jobType: {}, roofMaker: 'gaf' })[0].warranty));
    const kp = await page({ mount: false }); vm.runInContext(read('docs/pro/js/ky-insurance-law.js'), kp.w); kp.w.ScriptLoader.loadBundle('closeboard');
    const ky = (o2, addr) => kp.w.NBDPresentLogic.homeownerView({ est: perSq(Object.assign({ addr }, o2)), lead: Object.assign({}, LEAD, { address: addr, deductible: 1000 }), brand: BRAND, now: NOW }, { CB: kp.w.CloseBoard, AT: kp.w.NBDAcceptedTier, CER: kp.w.NBDCustomerEstimateRows, DR: kp.w.NBDDepositRule, RS: kp.w.NBDRoofSystems }).cards[0].pay;
    const kpay = ky({ mode: 'insurance' }, '12 Sample Oak Ct, Covington, KY 41011');
    ok('a Kentucky insurance job: nothing is due at signing', /\$0\b/.test(kpay.value) && !/1,?000/.test(kpay.value), JSON.stringify(kpay));

    ok('with none, there is no such button', !/Review and sign/.test(L.showHtml(view({}), {})));
  }

  console.log('\n3. the screen');
  const many = { estimates: [perSq(), perSq({ id: 'est-2', leadId: 'lead-2', owner: 'Otto Neighborly', addr: OTHER.address }), perSq({ id: 'est-3', leadId: 'lead-1', signatureStatus: 'signed' })], leads: [LEAD, OTHER], photos: PHOTOS, deals: [DEAL] };
  const NAMES = /Hart|Maria|Otto|Neighborly|Oak Ct|Other Rd/;
  const start = async (o) => { const p = await page(Object.assign({}, many, o)); await p.click('find'); await p.click('choose', 'est-1'); await p.click('start'); return p; };
  {
    const p = await page(many);
    ok('the first screen names nobody', !NAMES.test(p.page()) && /Choose an estimate/.test(p.page()));
    await p.click('find');
    ok('the search names nobody until two letters are in', !NAMES.test(p.page()));
    await p.type('h'); ok('one letter: nothing', !NAMES.test(p.hits.innerHTML));
    await p.type('hart'); ok('a name: that customer\'s open estimate only', /Maria Hart/.test(p.hits.innerHTML) && !/Otto/.test(p.hits.innerHTML) && p.hits.innerHTML.split('data-pz="choose"').length === 2 && !/est-3/.test(p.hits.innerHTML), p.hits.innerHTML);
    await p.click('choose', 'est-1');
    ok('setup: what they\'ll see, the photos, the signing page, and Do Not Disturb', /Preferred<\/span><b>\$14,900/.test(p.page()) && /aria-pressed="true"/.test(p.page()) && /signing page is ready/.test(p.page()) && /Do Not Disturb/.test(p.page()), p.page().slice(0, 1500));
    ok('setup is not the homeowner\'s screen yet: nothing is locked', !p.html.classList.contains('pz-lock') && !p.session.nbd_presenting);
    await p.click('photo', 'photo-0002');
    await p.click('start');
    const h = p.page();
    ok('presenting: their name, the packages, the total, the photo that was left on', /Maria Hart/.test(h) && /Choose your package/.test(h) && /<b>\$14,900<\/b>/.test(h) && h.split('class="pz-photo"').length === 2);
    ok('nobody else is in it', !/Otto|Neighborly|Other Rd/.test(h));
    ok('the page is locked, and the tab\'s title no longer names anyone', p.html.classList.contains('pz-lock') && p.w.document.title === 'No Big Deal Home Solutions');
    const kept = JSON.parse(p.session.nbd_presenting);
    ok('what is remembered for a reload is ids, no name, address or price', Object.keys(kept).sort().join() === 'at,id,off,pick,uid' && !NAMES.test(p.session.nbd_presenting) && !/14900|1490000/.test(p.session.nbd_presenting));
    await p.click('pick', 'best');
    ok('tapping a package changes the total and the payment', /aria-checked="true" data-pz="pick" data-id="best"/.test(p.page()) && /<span>Elite<\/span><b>\$18,350<\/b>/.test(p.page()));
    await p.click('ask'); ok('Ask a question', /Questions\? Ask now, or call or text Sam Rep: <b>\(859\) 555-0100<\/b>/.test(p.page()));
    for (const a of ['menu', 'goto', 'find', 'cover', 'choose', 'start', 'again', 'photo']) await p.click(a, 'est-2');
    ok('none of the rep\'s buttons do anything from here', /Maria Hart/.test(p.page()) && !/Otto/.test(p.page()) && p.went.length === 0);
    const k = await p.key('k', { ctrlKey: true });
    ok('the CRM\'s keys are off: search and the browser\'s own save or print don\'t open', k.stop === 1 && k.prev === 1);
    p.w._estimates = []; p.w._leads = [OTHER]; await p.tick(1000, 3);
    ok('data changing behind it changes nothing on it', /Maria Hart/.test(p.page()) && !/Otto/.test(p.page()));
    p.impl.unmount();
    ok('another layout is asked for: the homeowner\'s page stays', p.shell().parentNode && p.html.classList.contains('pz-lock'));
    await p.click('exit'); const t = await p.hold(300);
    ok('a tap, or a short press, does not leave', t.ms >= 1000 && p.html.classList.contains('pz-lock'));
    await p.hold(5000);
    ok('a hold leaves, and the layout that waited goes up', !p.html.classList.contains('pz-lock') && !p.session.nbd_presenting && p.went.join() === 'refresh' && p.shell().parentNode === null && p.w.document.title === 'Hart, Maria | NBD Pro', p.went.join());
  }
  {
    const p = await start();
    await p.click('pick', 'best'); await p.hold(5000);
    ok('leaving lands on this customer\'s setup, with what they last picked', /Last picked on screen: <b>Elite, \$18,350/.test(p.page()) && !/Otto/.test(p.page()));
    const q = await start();
    await q.click('exit', null, 0); const still = q.html.classList.contains('pz-lock');
    ok('a screen reader\'s press asks once more', still);
    p.impl.unmount();
    ok('taking the layout off removes the screen and every listener', p.shell().parentNode === null && ['pointerup', 'pointercancel', 'blur', 'keydown', 'keyup'].every((n) => p.winOn[n].length === 0), JSON.stringify(Object.keys(p.winOn).map((n) => n + p.winOn[n].length)));
  }
  {
    const session = { nbd_presenting: JSON.stringify({ uid: 'u1', id: 'est-1', off: ['photo-0002'], pick: 'best', at: NOW - 60000 }) };
    const p = await page({ locked: true, session, photos: PHOTOS, deals: [DEAL] });   // nothing has loaded
    ok('a reload before the data is in: "One moment", no name, no price', /One moment/.test(p.page()) && !NAMES.test(p.page()) && !/\$/.test(p.page()) && p.html.classList.contains('pz-lock'));
    await p.tick(5000, 5);
    ok('still nothing after a while: a plain line, no reason and no name', /hasn&#39;t loaded yet|hasn't loaded yet/.test(p.page()) && !NAMES.test(p.page()) && !/error|estimate/i.test(visible(p.page())), visible(p.page()));
    p.w._estimates = many.estimates; p.w._leads = many.leads; await p.tick(1000);
    ok('then it comes back where it was: the same package, the same photos left out', /aria-checked="true" data-pz="pick" data-id="best"/.test(p.page()) && p.page().split('class="pz-photo"').length === 2 && !/Otto/.test(p.page()), p.page().slice(0, 600));

    const f = await page(Object.assign({}, many, { locked: true, session: Object.assign({}, session), noCloseBoard: true }));
    await f.tick(1000, 30);
    ok('the page\'s words won\'t load: the waiting page, never a half one', !NAMES.test(f.page()) && !/\$/.test(f.page()) && f.html.classList.contains('pz-lock'));
    ok('and it keeps asking', f.loads.length > 2);
    const g = await page(Object.assign({}, many, { locked: true, session: Object.assign({}, session), photosFail: true }));
    await g.tick(1000, 2);
    ok('photos won\'t load: the page without them', /Maria Hart/.test(g.page()) && !/pz-photo"/.test(g.page()));

    const c = await start();
    c.w.NBDPresentLogic.showHtml = () => { throw new Error('Otto Neighborly $14,900'); };
    await c.click('ask');
    ok('a crash while drawing: the waiting page, with nothing of the error on it', /One moment|hasn/.test(c.page()) && !NAMES.test(c.page()) && !/\$/.test(c.page()));

    const s = await page(Object.assign({}, many, { locked: true, session: Object.assign({}, session), user: { uid: 'u9' }, estimates: undefined, leads: undefined }));
    await s.tick(1000, 2);
    ok('somebody else signs in on this tab: the lock ends and nothing of the last account shows', !s.html.classList.contains('pz-lock') && !s.session.nbd_presenting && !NAMES.test(s.page()));
    const old = await page({ locked: true, session: { nbd_presenting: JSON.stringify({ uid: 'u1', id: 'est-1', at: NOW - 13 * 3600000 }) } });
    ok('one left from yesterday is forgotten', !old.html.classList.contains('pz-lock') && /Choose an estimate/.test(old.page()));
  }

  console.log('\n4. the lock is on before anything paints');
  {
    const boot = (session, local) => { const de = node(), out = []; const store = (s) => ({ getItem: (k) => (k in s ? s[k] : null) }); const ctx = { document: { documentElement: de, readyState: 'loading', write: (x) => out.push(x) }, sessionStorage: store(session), localStorage: store(local || {}), innerWidth: 820, matchMedia: () => ({ matches: true }), JSON };
      ctx.window = ctx; vm.createContext(ctx); vm.runInContext(read('docs/pro/js/shape-preboot.js'), ctx); return { de, out: out.join('') }; };
    const cached = { nbd_layout_resolved: JSON.stringify({ uid: 'u1', byDevice: { tablet: 'focus' } }) };
    const on = boot({ nbd_presenting: '{}' }, cached), off = boot({}, cached);
    ok('a tab that was presenting starts locked, whichever layout is saved', on.de.classList.contains('pz-lock') && on.de.getAttribute('data-layout') === 'present' && /layouts\/present\.css/.test(on.out) && !/focus/.test(on.out));
    ok('any other tab starts as before', !off.de.classList.contains('pz-lock') && off.de.getAttribute('data-layout') === 'focus');
    const lock = K.cssRules(read('docs/pro/css/layout-system.css')).find((r) => r.selectors.join().replace(/ /g, '') === 'html.pz-lockbody>:not(#nbdPresentRoot)');
    ok('the lock hides everything else in the page, from a stylesheet every page load has', lock && /none !important/.test(lock.decls.display) && K.parseTags(read('docs/pro/dashboard.html')).$$('link[rel=stylesheet]').some((t) => /css\/layout-system\.css/.test(t.attr('href'))), JSON.stringify(lock));
  }

  console.log('\n5. nothing is sent or saved; registration, css, picker');
  {
    const code = K.stripJsComments(read('docs/pro/js/layouts/present.js') + read('docs/pro/js/layouts/present-logic.js'));
    ok('no send, no callable, no CRM write, and it never makes a signing page', !/\b(sendSms|sendText|sendEmail|httpsCallable|setDoc|updateDoc|addDoc|deleteDoc|_saveLead|fetch|getAcceptLink|createFromEstimate|updateDeal|markShared)\b/.test(code));
    const p = await start(); await p.click('pick', 'best'); await p.hold(5000);
    ok('a whole visit keeps nothing on the device', Object.keys(p.local).length === 0 && Object.keys(p.session).length === 0, JSON.stringify([p.local, p.session]));
    ok('no inline handlers, scripts or styles in what it draws', !/\son[a-z]+=|style="|<script/.test(p.page() + L.showHtml(view({ deal: DEAL }), { ask: true, big: 'photo-0001' })));
    const R = require(path.join(ROOT, 'docs/pro/js/layout-system.js')), d = R.get('present');
    ok('registered for every screen size, loaded only when picked, and nobody is moved to it', d && d.surfaces.length === 3 && ['phone', 'tablet', 'desktop'].every((s) => R.resolve({ surface: s }).id === 'classic') && !K.parseTags(read('docs/pro/dashboard.html')).$$('script[src]').some((t) => /layouts\/present/.test(t.attr('src'))));
    ok('its files are there', [d.script, d.css].concat(d.needs.script, d.needs.css).every((f) => fs.existsSync(path.join(ROOT, 'docs/pro', f.split('?')[0]))));
    const rules = K.cssRules(read('docs/pro/css/layouts/present.css')), loose = rules.reduce((a, r) => a.concat(r.selectors), []).filter((s) => !/^#nbdPresentRoot|^html(\[data-layout="present"\]|\.pz-lock):not\(\.pz-up\)/.test(s) && s !== 'to');
    ok('every rule is scoped to it', rules.length > 50 && loose.length === 0, loose.join(' | '));
    ok('Settings > Layouts has its picture and its words', (read('docs/pro/js/layouts/picker.js').split('\n    present: ').length - 1) === 2);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
