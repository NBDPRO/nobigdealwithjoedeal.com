/**
 * tests/economy-contract-hold-2026-12-30.test.js — J-124.
 *
 * Joe, 2026-12-30: NBD's Economy quotes go out, but nothing for one is signed
 * until its contract and certificate wording is approved. One rule,
 * customer-estimate-rows.js economyPaperHold, asked by every place that makes
 * a contract or a certificate, or takes a signature: the document generator
 * and its form, the certificate wizard, the customer page's certificate, the
 * paid-job packet, Send for Signature, and the deal page.
 * Lifting it is a decision, not a cleanup: these tests change with it.
 *
 * Run: node tests/economy-contract-hold-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const kit = require('./lib/doc-evidence-kit');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail).slice(0, 500) : '')); }
}
const HOLD = 'Economy contracts and certificates are on hold until their wording is approved. The estimate can still go out.';
// A job with no workmanship warranty was already refused a certificate, in these words.
const NONE = 'This estimate carries no workmanship warranty, so there is no warranty to certify.';
const NEW = 'Architectural shingles selected by the contractor; up to 3 colors to pick from, depending on the manufacturer', OLD = 'Economy shingles, three colors to pick from';
const row = (code, desc) => ({ code, desc, qty: '20.00SQ', quantity: 20, unit: 'SQ', rate: '$0.00', total: 9000, retailTotal: 9000 });
const est = (code, desc, o) => Object.assign({ id: 'E1', leadId: 'L1', builder: 'v2', tier: 'economy', selectedTier: 'economy', priceMode: 'line-item', materialMarkupPct: 0.25, grandTotal: 9000, rows: [row(code, desc), row('RFG SYN', 'Synthetic Underlayment')] }, o);
const HELD = { 'the contractor\'s choice': est('RFG 240-ARCH', NEW), 'a named shingle printed as the contractor\'s choice': est('RFG 240-GAF-NS', NEW), 'no shingle named': est('', 'Roofing system'),
  'the contractor\'s choice under another package': est('RFG 240-ARCH', NEW, { tier: 'better', selectedTier: 'better' }) };
const FREE = { 'a saved Economy quote on Heritage': est('RFG 240-TAMKO-HERITAGE', OLD), 'Preferred': est('RFG 240-GAF-HDZ', 'GAF Timberline HDZ', { tier: 'better', selectedTier: 'better' }),
  'Preferred with one package line': est('', 'Roofing system', { tier: 'better', selectedTier: 'better' }), 'a repair': est('', 'Replace shingles', { workKind: 'repair', repairWarranty: true }) };
const two = (a, b, o) => est('', '', Object.assign({ rows: [a, b] }, o)), CUSTOM = 'Complete roof replacement with new architectural shingles';
// Lincoln, 2026-12-30: a gutter line let a whole Economy roof out. Dec 31: other roofing words
// got past each list of words, so nothing exempts an Economy quote now but a named maker or a repair.
HELD['gutters with a custom roof line'] = two(row('GTR 5K-AL', 'Seamless gutters'), row('CUSTOM-1', CUSTOM));
HELD['soffit with a custom roof line'] = two(row('SFT VNL-S', 'Vinyl soffit'), row('CUSTOM-1', CUSTOM));
HELD['gutters with a roof line under an unusual code'] = two(row('GTR 5K-AL', 'Seamless gutters'), row('ZZZ 9', 'New roof'));
HELD['a gutter code that speaks of the roof'] = est('GTR 5K-AL', '', { rows: [row('GTR 5K-AL', 'Gutters, and replace the roof')] });
HELD['builder gutters alone'] = est('', '', { rows: [row('GTR 5K-AL', 'Seamless gutters')] });
HELD['a whole roof at one flat price'] = est('', '', { rows: [row('SVC 1', 'Complete roof replacement')] });
HELD['a gutter template job with a roof added'] = two(row('GTR 5K-AL', 'Seamless gutters'), row('', 'Complete roof replacement'), { builder: 'template', sourceTemplates: ['g'], tierApplies: false, warrantyKind: 'gutter' });
HELD['a roof and gutters from templates, no maker'] = two(row('', 'Roofing system'), row('GTR 5K-AL', 'Seamless gutters'), { builder: 'template', sourceTemplates: ['r', 'g'], tierApplies: true, warrantyKind: 'mixed', warrantyParts: [{ kind: 'roof', name: 'Roof' }, { kind: 'gutter', name: 'Gutters' }] });
const SIDING = { builder: 'template', sourceTemplates: ['jt_ex_siding_whole_house'], tierApplies: false, warrantyKind: 'siding', warrantyParts: [{ kind: 'siding', name: 'Siding' }], warrantyPackage: 'standard' };
['Reroof', 'Tear off and haul away', 'Asphalt, 30 SQ', 'Architectural, 30 SQ', '3-tab', 'Underlayment', 'Decking'].forEach((t) => {
  HELD['one flat price: ' + t] = est('SVC 1', t, { rows: [row('SVC 1', t)] });
  HELD['a gutter template job with ' + t] = two(row('GTR 5K-AL', 'Seamless gutters'), row('', t), { builder: 'template', sourceTemplates: ['g'], tierApplies: false, warrantyKind: 'gutter' });
  HELD['a siding template job with ' + t] = two(row('JT JT-EX-SIDING-WHOLE-HOUSE-4', 'Vinyl starter strip'), row('', t), SIDING);
});
HELD['a siding template job with a catalog shingle line'] = two(row('JT JT-EX-SIDING-WHOLE-HOUSE-4', 'Vinyl starter strip'), row('RFG 240', 'Architectural 30yr'), SIDING);
HELD['a metal roof with custom shingles on the garage'] = two(row('RFG METAL-SS', 'Standing Seam Metal'), row('CUSTOM-1', 'Install architectural shingles on garage'));
HELD['a metal roof picked as Economy in the builder'] = est('RFG METAL-SS', 'Standing Seam Metal');
HELD['an Economy Quick Quote made from a template'] = est('', 'Full roof', { tier: undefined, selectedTier: undefined, type: 'quick_quote', quickQuote: { paper: { tier: 'Economy' } } });
// Lincoln, 2026-12-31: words are not a maker. Only a catalog code is, on every shingle line.
HELD['a description that says "for the duration of the job"'] = est('RFG 240', 'Architectural shingles, 30 SQ. Protect the house for the duration of the job.');
HELD['a typed line that takes GAF shingles off'] = est('', 'Remove existing GAF shingles and install generic architectural shingles.');
HELD['a description that says not TAMKO'] = est('RFG 240', 'Generic architectural shingles (not TAMKO).');
HELD['a typed line that names GAF'] = est('SVC CUSTOM-1', 'GAF Timberline HDZ');
const NS = row('RFG 240-GAF-NS', 'GAF Timberline NS');
HELD['a named shingle beside an unnamed one'] = two(NS, row('RFG 240', 'Architectural shingles - manufacturer not decided'));
HELD['a named shingle beside a 3-tab'] = two(NS, row('RFG 3T25', '3-Tab Shingles 25yr'));
HELD['a named shingle beside a line somebody typed'] = two(NS, row('SVC CUSTOM-1', 'Garage, 30 SQ'));
HELD['a named shingle beside a line with no code'] = two(NS, row('', 'Garage, 30 SQ'));
HELD['a named shingle beside gutters with a roof written in'] = two(NS, row('GTR 5K-AL', 'Gutters, and replace the garage roof'));
HELD['gutters with a roof that names no maker'] = est('', 'Roofing system', { rows: [row('', 'Roofing system'), row('GTR 5K-AL', 'Seamless gutters')] });
HELD['gutters with a tear-off and no roof line'] = est('LAB TO1', 'Tear off', { rows: [row('LAB TO1', 'Tear off'), row('GTR 5K-AL', 'Seamless gutters')] });

// A page, with the document generator, its form and the certificate wizard.
function page(other) {
  const said = [], opened = [], ids = {};
  const el = (id) => ({ id, value: '', style: {}, dataset: {}, options: [], innerHTML: '', appendChild(c) { if (c && c.id) ids[c.id] = c; return c; }, setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, remove() {}, focus() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    classList: { on: false, add(c) { if (c === 'open') this.on = true; }, remove() { this.on = false; }, toggle() {}, contains() { return false; } } });
  const doc = { addEventListener() {}, removeEventListener() {}, getElementById: (id) => (/^wc|warrantyCertModal/.test(id) ? ids[id] || (ids[id] = el(id)) : ids[id] || null), querySelector() { return null; }, querySelectorAll() { return []; }, createElement: el, head: el(), body: el() };
  const win = { _brand: () => ({ legalName: other ? 'Acme Roofing LLC' : 'No Big Deal Home Solutions', notPlatform: !!other, colors: {}, contact: { mailingAddress: '1 Test Pike' } }), _companyProfileLoaded: true, _userClaims: other ? { companyId: 'ACME' } : {}, _customerId: 'L1',
    _leadDoc: { id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '1 Main St, Cincinnati, OH 45202', stage: 'Complete' }, _estimates: [], _customerEstimates: [], NBDDocViewer: { open: (o) => opened.push(String(o.html || '')) }, open: () => null };
  win.window = win; win.showToast = (m) => said.push(m && m.message ? m.message : m);
  const sb = vm.createContext({ window: win, document: doc, showToast: win.showToast, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON, Intl, Promise });
  ['ky-insurance-law.js', 'deposit-rule.js', 'estimate-config.js', 'tenant-rules.js', 'customer-estimate-rows.js', 'document-generator.js', 'document-generator-templates.js', 'document-generator-library.js', 'doc-preflight.js', 'warranty-cert.js']
    .forEach((f) => vm.runInContext(read('docs/pro/js/' + f), sb, { filename: f }));
  if (other) win.NBDTenantRules.isPlatformTenant = () => false;
  const G = win.NBDDocGen, made = [], html = G.getHTML;
  G._tryServerRender = async () => false;
  G.getHTML = function (t, d) { made.push({ t, d }); return html.call(this, t, d); };
  return { win, sb, said, opened, made, ids, G };
}
const lines = (e) => e.rows.map((r) => ({ code: r.code, name: r.desc, description: r.desc, qty: 1, rate: 1, total: 1 }));
const SIGNERS = [{ role: 'homeowner', label: 'Homeowner', required: true }];
const data = (e, o) => Object.assign({ homeownerName: 'Pat Sample', address: '1 Main St, Cincinnati, OH 45202', warrantyTier: e.tier, contractPrice: '9000', totalPrice: '9000', estimateLineItems: lines(e), signers: SIGNERS.slice() }, o);

(async () => {
  console.log('\nThe rule');
  const CER = page().win.NBDCustomerEstimateRows;
  Object.keys(HELD).forEach((k) => ok('held: ' + k, CER.economyPaperHold(HELD[k]) === HOLD, CER.economyPaperHold(HELD[k])));
  // A gutter, siding, metal or flat-roof job from a template never carries a package, so it is never held.
  const jt = page(); ['roof-systems.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js', 'estimate-builder-v2.js', 'job-templates-data.js', 'job-templates.js'].forEach((f) => { try { vm.runInContext(read('docs/pro/js/' + f), jt.sb, { filename: f }); } catch (e) { ok(f + ' loads', false, e.message); } });
  for (const id of ['jt_gi_k5_seamless_full', 'jt_ex_siding_whole_house', 'jt_sp_standing_seam_full', 'jt_sp_modbit_lowslope']) {
    const JT = jt.win.JobTemplates, res = JT.resolveSelection([{ templateId: id }], { tier: 'economy', jobMode: 'cash', measurements: { rawSqft: 2400, pitch: 6, ridgeLf: 40, eaveLf: 120, rakeLf: 60, pipes: 3, stories: 1, tearOffLayers: 1 } });
    const saved = JT.buildEstimatePayload(res, { name: 'T' });
    ok('not held, though Economy was picked before it: template ' + id, res.lines.length > 2 && !saved.tier && CER.economyPaperHold(Object.assign({}, saved)) === '', [saved.tier, saved.selectedTier]);
  }
  // Beside a named shingle, every catalog line goes through but the shingles that name nobody; so do the roof templates' own lines.
  const cat = page(); vm.runInContext(read('docs/pro/js/estimate-catalog-xactimate.js'), cat.sb);
  const stuck = cat.win.NBD_XACT_CATALOG.items.filter((i) => CER.economyPaperHold(two(NS, row(i.code, i.name)))).map((i) => i.code).sort().join();
  ok('beside a named shingle only an unnamed one is held, and Titan XT, which Economy prints unnamed', stuck === 'RFG 240-ARCH,RFG 240-TAMKO-TITAN,RFG 3T20,RFG 3T25', stuck);
  const alone = cat.win.NBD_XACT_CATALOG.items.filter((i) => !CER.economyPaperHold(est(i.code, i.name)));
  ok('alone, only shingles with a maker go through', alone.length > 20 && alone.every((i) => /^shingles-/.test(i.sub) && /GAF|TAMKO|OC|CT|ATL|MAL|IKO/.test(i.code)), alone.map((i) => i.code));
  ok('a measurement fee beside it goes through', CER.economyPaperHold(two(NS, row('SVC MEASURE-RPT', 'Measurement report'))) === '');
  Object.keys(FREE).forEach((k) => ok('not held: ' + k, CER.economyPaperHold(FREE[k]) === '', CER.economyPaperHold(FREE[k])));
  ok('another company is never held', Object.keys(HELD).every((k) => page(true).win.NBDCustomerEstimateRows.economyPaperHold(HELD[k]) === ''));
  ok('the server has the same rule', read('docs/pro/js/customer-estimate-rows.js') === read('functions/customer-estimate-rows.js') && require(path.join(FN, 'customer-estimate-rows.js')).economyPaperHold(HELD['the contractor\'s choice']) === HOLD);

  console.log('\nThe document generator');
  for (const type of ['contract', 'warranty_certificate']) {
    for (const k of Object.keys(HELD).filter((x) => HELD[x].tier)) {   // a Quick Quote's package reaches it from the form
      const p = page(); await p.G.generate(type, data(HELD[k]));
      ok(type + ' is not made: ' + k, p.made.length === 0 && p.opened.length === 0 && p.said.join() === HOLD, [p.made.length, p.said]);
    }
    for (const k of ['a saved Economy quote on Heritage', 'Preferred']) {
      const p = page(); await p.G.generate(type, data(FREE[k]));
      ok(type + ' is made as before: ' + k, p.made.length === 1 && !p.said.includes(HOLD), p.said);
    }
    const o = page(true); await o.G.generate(type, data(HELD['no shingle named']));
    ok(type + ' is made for another company', o.made.length === 1);
    const b = page(); await b.G.generate(type, data(HELD['the contractor\'s choice'], { _isBlankPreview: true }));
    ok('the blank preview of ' + type + ' still opens', b.made.length === 1, b.said);
  }
  for (const type of ['proposal', 'scope_of_work', 'work_authorization']) {
    const p = page(); await p.G.generate(type, data(HELD['the contractor\'s choice']));
    ok(type + ' goes out, with no signature box to tap', p.made.length === 1 && p.made[0].d.signers.length === 0 && /can’t be signed here.*Don’t have it signed on paper either/.test(p.said.join()), p.said);
    const q = page(); await q.G.generate(type, data(FREE.Preferred));
    ok(type + ' on another package keeps its signatures', q.made[0].d.signers.length === 1);
  }

  console.log('\nThe form before it');
  const form = (type, e) => { const p = page(); p.win._customerEstimates = [e]; p.win._leadDoc.primaryEstimateId = 'E1'; try { p.win.DocPreflight.open(type, 'L1'); } catch (x) { p.said.push('threw ' + x.message); } return p; };
  ['contract', 'warranty_certificate'].forEach((type) => {
    ok(type + ': says so before the form opens', Object.keys(HELD).every((k) => { const p = form(type, HELD[k]); return (p.said.join() === HOLD || (type !== 'contract' && p.said.join() === NONE)) && !p.ids['nbd-doc-preflight']; }));
    ok(type + ': no word of it on a quote that names its shingle', !form(type, FREE['a saved Economy quote on Heritage']).said.includes(HOLD));
  });
  ok('a proposal form opens', !form('proposal', HELD['the contractor\'s choice']).said.includes(HOLD));
  // The real form, sent: another package picked in it doesn't lift the hold on the saved estimate; Economy picked in it adds one.
  const sent = async (type, e, tier) => {
    const p = form(type, e), S = p.win.DocPreflight._state;
    S.softAck = true; if (tier) S.values.warrantyTier = tier;
    const g = p.G.generate; p.G.generate = function (t, d) { p.handed = d._economyHold; return g.call(this, t, d); };
    for (let i = 0; i < 2 && p.handed === undefined; i++) await p.win.DocPreflight.submit();
    return p;
  };
  const COVER = est('RFG 240', 'Economy covering'), GAF = est('RFG 240-GAF-HDZ', 'GAF Timberline HDZ', { tier: 'better', selectedTier: 'better' }), LONE = est('', 'Roofing system', { tier: 'better', selectedTier: 'better' });
  for (const t of [null, 'good', 'better', 'best']) { const p = await sent('proposal', COVER, t); ok('a held estimate stays held with ' + (t || 'nothing') + ' picked in the form', p.handed === HOLD && p.made.length === 1 && p.made[0].d.signers.length === 0, [p.handed, p.said]); }
  ok('Preferred stays free', (await sent('proposal', GAF)).handed === '');
  ok('and is held when Economy is picked over a roof that names nobody', (await sent('proposal', LONE, 'economy')).handed === HOLD);
  const a = page(); await a.G.generate('contract', data(FREE['a saved Economy quote on Heritage'], { estimateLineItems: undefined, lineItems: [{ description: OLD, qty: 1, unitPrice: 9000 }], _economyHold: '' }));
  ok('whose lines on the contract carry no code', a.made.length === 1, a.said);

  console.log('\nThe certificate wizard, the packet and the customer page');
  const wizard = (e, lead) => { const p = page(); p.win._estimates = e ? [e] : []; p.sb.__lead = Object.assign({ id: 'L1', firstName: 'Pat', address: '1 Main St' }, lead); vm.runInContext('openWarrantyCertWizard(__lead)', p.sb); return p; };
  ok('it does not open on a held quote', Object.keys(HELD).every((k) => { const p = wizard(HELD[k]); return p.said.join() === HOLD && !p.ids.warrantyCertModal.classList.on; }));
  ok('it opens on the others', Object.keys(FREE).every((k) => { const p = wizard(FREE[k]); return p.ids.warrantyCertModal.classList.on ? !p.said.length : p.said.join() === NONE; }));
  const press = async (p, tier) => { p.ids.wcTier = Object.assign(p.ids.wcTier || {}, { value: tier }); p.said.length = 0; try { await vm.runInContext('generateWarrantyCertPDF()', p.sb); } catch (_) { /* the render past the check needs a browser */ } return p.said; };
  ok('with no estimate, picking Economy in it stops the PDF', (await press(wizard(null, {}), 'economy')).join() === HOLD);
  ok('and picking Standard does not', !(await press(wizard(null, {}), 'standard')).includes(HOLD));
  ok('nor Economy on a siding job', !(await press(wizard(null, { warrantyKind: 'siding' }), 'economy')).includes(HOLD));
  const pk = page(); pk.win._customerEstimates = [HELD['the contractor\'s choice']]; pk.sb.__l = pk.win._leadDoc; pk.sb.__e = HELD['the contractor\'s choice'];
  ok('the packet is told', vm.runInContext('_wcForPacket(__l, __e)', pk.sb).hold === HOLD);
  ok('and leaves it out unless that certificate is already on file', /if \(t\.hold && !f\.same\) return \{ off: t\.hold \};/.test(read('docs/pro/js/job-packet.js')));
  const cb = read('docs/pro/js/customer-bootstrap.module.js'), at = cb.indexOf('window.generateCertFromEstimate = ');
  ok('the customer page\'s certificate asks first', at > 0 && /economyPaperHold\?\.\(est\);\s*if \(_ecoHold\) \{[^\n]*return; \}/.test(cb.slice(at, cb.indexOf('const html = `<!DOCTYPE html>', at))));

  console.log('\nSend for Signature');
  const real = (n) => require(path.join(FN, n));
  const NBD = real('doc-evidence.js').NBD_OWNER_UID_FOR_TESTS;
  const send = async (e, co = NBD) => {
    const db = kit.makeDb({ 'leads/L1': { userId: 'REP', companyId: co, firstName: 'Pat', lastName: 'Smith', address: '5 Vine St, Cincinnati, OH 45202', phone: '513-555-0101', email: 'pat@example.test', jobType: 'retail' },
      'estimates/E1': Object.assign({ userId: 'REP', mode: 'cash', total: 9000, addr: '5 Vine St, Cincinnati, OH 45202' }, e), ['companyProfile/' + co]: { brand: { legalName: 'Test Roofing LLC' }, mailingAddress: '1 Test Pike' }, 'feature_flags/_default': {} });
    const st = kit.makeStorage(), set = { './integrations/heartbeat': { onSchedule: (o, h) => h } };
    ['esign-stamp', 'esign-logic', 'doc-evidence', 'estimate-esign-pdf', 'ky-insurance-law', 'customer-estimate-rows', 'deposit-plan-view', 'cancel-window', 'cancel-notice-pdf'].forEach((n) => { set['./' + n] = real(n + '.js'); });
    const io = kit.loadHandler('esign-io.js', db, st, set, []).fns;
    const L = kit.loadHandler('esign-envelope.js', db, st, Object.assign({ './esign-io': io }, set), ['crypto']);
    try { await L.fns.sendEstimateEnvelope({ auth: { uid: 'REP', token: { role: 'owner' } }, data: { estimateId: 'E1', signers: [{ name: 'Pat Smith', email: 'pat@example.test' }] } }); return 'sent'; } catch (x) { return x.message; }
  };
  ok('a new Economy contract is refused, with the reason', (await send(HELD['the contractor\'s choice'])) === HOLD && (await send(HELD['a named shingle printed as the contractor\'s choice'])) === HOLD);
  // Lincoln, 2026-12-30: older Economy quotes that name no maker went out as a Roofing Contract.
  const items = est('', '', { rows: undefined, lineItems: [{ name: 'Architectural shingles', qty: 20, total: 9000 }, { code: 'LAB TO1', name: 'Tear off', qty: 20, total: 0 }] });
  const OLDER = { '"Roofing system"': est('', 'Roofing system'), '"Architectural shingles" with no code': est('', 'Architectural shingles'), 'line items only': items };
  for (const k of Object.keys(OLDER)) { const m = await send(OLDER[k]); ok('refused, an older quote that names no maker: ' + k, m === HOLD, m); }
  for (const [k, e] of Object.entries(HELD)) { const m = await send(e); ok('refused: ' + k, m === HOLD, m); }
  for (const [k, e] of Object.entries(FREE)) { const m = await send(e); ok('still sent: ' + k, m === 'sent', m); }
  for (const [k, e] of Object.entries(OLDER)) { const m = await send(e, 'ACME'); ok('still sent, another company: ' + k, m === 'sent', m); }

  console.log('\nThe deal page');
  const HTML = (t) => '<html><head></head><body><div class="tier-cards">' + t + '</div></body></html>', PAGE = 'deal_rooms/U1/deal0001.html';
  const deal = async (text, tier, later) => {
    const db = kit.makeDb({ 'leads/L1': { userId: 'U1', companyId: 'U1', firstName: 'Dana', address: '9 Elm St, Milford, OH 45150' }, 'companyProfile/U1': {}, 'deal_rooms/deal0001': { userId: 'U1', companyId: 'U1', leadId: 'L1', status: 'sent', customerName: 'Dana Test', address: '9 Elm St, Milford, OH 45150', tiers: { economy: { price: 9000 }, better: { price: 12000 } } } });
    const st = kit.makeStorage({ [PAGE]: HTML(text) });
    const REAL = ['job-spine-logic', 'deal-packet-logic', 'lead-artifact-paths', 'await-briefly', 'portal-after-signing', 'signed-price', 'customer-estimate-rows', 'doc-send-checks', 'deal-view-logic', 'estimate-send-logic', 'esign-logic', 'cancel-window', 'deposit-rule', 'ky-insurance-law', 'doc-evidence', 'cancel-notice-pdf', 'doc-link-logic', 'deal-accepted-tier'].map((n) => './' + n);
    const { fns } = kit.loadHandler('deal-acceptance.js', db, st, { './thursday-video-gate': { isNbdTenant: () => true, DEAL_ROOM_INJECT: '', DEAL_ROOM_SCRIPT_PATH: '/x.js' }, './attic-gate': {}, './customer-action-push': { pushCustomerAction: async () => {} }, './job-spine': { spineAfterDealAccept: async () => ({}) } }, REAL);
    const res = () => ({ code: 0, body: null, status(n) { this.code = n; return this; }, set() { return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } });
    const out = await fns.createDealAcceptToken({ auth: { uid: 'U1', token: { companyId: 'U1' } }, data: { dealId: 'deal0001' } });
    if (later) st.files.set(PAGE, Buffer.from(HTML(later)));
    const seen = res(); await fns.getDealRoom({ method: 'GET', path: '/deal/' + out.token, get: () => 'Mozilla/5.0 Safari' }, seen);
    const r = res(); await fns.submitDealAcceptance({ method: 'POST', body: { token: out.token, tier, signature: 'data:image/png;base64,' + 'A'.repeat(400), consent: true }, get: () => 'Mozilla/5.0 Safari' }, r);
    return { code: r.code, error: r.body && r.body.error, told: out.economyHold === true, status: db._get('deal_rooms/deal0001').status, read: String(seen.body).includes(later || text) };
  };
  const held = await deal(NEW, 'economy');
  ok('Economy can be read and not signed, and the rep is told when the link is made', held.read && held.code === 400 && /can’t be signed on this page yet/.test(held.error) && held.status !== 'accepted' && held.told, held);
  const pref = await deal(NEW, 'better');
  ok('another package on the same page is signed as before', pref.code === 200 && pref.status === 'accepted', pref);
  const old = await deal(OLD, 'economy');
  ok('a page sent with the earlier wording still takes a signature', old.code === 200 && old.status === 'accepted' && !old.told, old);
  const redrawn = await deal(OLD, 'economy', NEW);
  ok('a page redrawn with the new wording after its link was made does not', redrawn.code === 400, redrawn);
  ok('the Close Board says it to the rep', /res\.data\.economyHold && window\.showToast/.test(read('docs/pro/js/close-board.js')));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL:', e); process.exit(1); });
