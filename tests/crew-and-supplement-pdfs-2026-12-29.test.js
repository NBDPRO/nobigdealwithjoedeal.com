/**
 * tests/crew-and-supplement-pdfs-2026-12-29.test.js: the crew sheet and the supplement packet as server PDFs (ADD-50).
 *
 *   A. The server's copies are the browser's files, and the catalog copy holds no price or cost
 *   B. The crew sheet says what the browser's build scope says, for every package and maker
 *   C. What is taken off the crew sheet: money, contacts, claim details, office lines, and fields nobody named
 *   D. The packet says what the supplement letter says: same sentences, same amounts, photos by number
 *   E. Who may make one, the switch, and where it is filed
 *   F. renderPdf end to end: a payload the caller sends never prints, and the PDF is kept on the job
 *   G. The panel: hidden when off, sends only ids, says why when refused, opens the browser's page when the server fails
 *
 * No network, no Chromium: a small stand-in reads the real .hbs files. Run: node tests/crew-and-supplement-pdfs-2026-12-29.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');
const ROOT = path.resolve(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const j = (v) => JSON.stringify(v);

let passed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + String(detail).slice(0, 600) : ''));
}

// ── a stand-in for Handlebars: {{x.y}}, {{{x}}}, {{#each}}, {{#if}}, {{> partial}}, comments ──
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"'=`]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;', '=': '&#x3D;', '`': '&#x60;' }[c]));
const missing = new Set(), partials = {};
function compile(src) {
  const parts = src.replace(/\{\{!--[\s\S]*?--\}\}/g, '').split(/(\{\{\{?[^}]+\}\}\}?)/);
  let i = 0;
  const parse = (end) => {
    const out = [];
    while (i < parts.length) {
      const t = parts[i++], m = /^\{\{(\{?)\s*([\s\S]*?)\s*\}?\}\}$/.exec(t);
      if (!m) { out.push({ text: t }); continue; }
      const b = m[2];
      if (b[0] === '/') { if (b.slice(1) !== end) throw new Error('closed ' + b + ' inside ' + end); return out; }
      const open = /^#(each|if)\s+(\S+)$/.exec(b);
      if (open) out.push({ block: open[1], key: open[2], body: parse(open[1]) });
      else if (b[0] === '>') out.push({ partial: b.slice(1).trim().split(/\s/)[0] });
      else out.push({ key: b, raw: !!m[1] });
    }
    if (end) throw new Error('never closed: ' + end);
    return out;
  };
  const tree = parse('');
  const get = (key, self) => {
    if (key === 'this') return self;
    let v = self;
    for (const k of key.replace(/^this\./, '').split('.')) { if (v == null) return undefined; if (typeof v === 'object' && !(k in v)) { missing.add(key); return undefined; } v = v[k]; }
    return v;
  };
  const draw = (nodes, self) => nodes.map((n) => {
    if (n.text !== undefined) return n.text;
    if (n.partial) return partials[n.partial] ? compile(partials[n.partial])(self) : '';
    const v = get(n.key, self);
    if (n.block === 'each') return (v || []).map((x) => draw(n.body, x)).join('');
    if (n.block === 'if') return v && !(Array.isArray(v) && !v.length) ? draw(n.body, self) : '';
    return n.raw ? String(v == null ? '' : v) : esc(v);
  }).join('');
  return (data) => draw(tree, data);
}

// ── the server modules, with every package stubbed ──
let W = null;   // the fake world: docs, files saved, pages drawn
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const FieldValue = { serverTimestamp: () => 'SERVER_TIME', increment: (n) => n };
function db() {
  const snap = (k) => ({ id: k.split('/').pop(), exists: k in W.docs, data: () => W.docs[k] });
  const ref = (k) => ({ id: k.split('/').pop(), get: async () => snap(k), set: async (v, o) => { W.docs[k] = o && o.merge ? Object.assign({}, W.docs[k], v) : v; }, collection: (c) => col(k + '/' + c, []) });
  const col = (c, rules) => ({ doc: (id) => ref(c + '/' + id), where: (f, _o, v) => col(c, rules.concat([[f, v]])),
    get: async () => ({ docs: Object.keys(W.docs).filter((k) => k.startsWith(c + '/') && !k.slice(c.length + 1).includes('/') && rules.every(([f, v]) => W.docs[k][f] === v)).map(snap) }) });
  return { doc: ref, collection: (c) => col(c, []) };
}
const BUCKET = 'sample.appspot.com';
const bucket = { name: BUCKET, file: (p) => ({
  save: async (b, o) => { W.files[p] = { bytes: b, meta: o.metadata }; }, getSignedUrl: async () => ['https://signed.example/' + p],
  getMetadata: async () => { if (!W.originals[p]) throw new Error('404'); return [{ size: 10 }]; }, download: async () => [Buffer.from(W.originals[p])],
}) };
const page = { setContent: async (h) => { if (W.browserDown) throw new Error('no browser'); W.html = h; }, evaluate: async () => {}, evaluateHandle: async () => {}, pdf: async () => Buffer.from('%PDF-sample'), close: async () => {} };
const pass = (a, b) => b || a, quiet = { info() {}, warn() {}, error() {} };
const stubs = {
  handlebars: { helpers: {}, partials, registerHelper(n, f) { this.helpers[n] = f; }, registerPartial: (n, s) => { partials[n] = s; }, compile, SafeString: String },
  'firebase-functions/v2/https': { onCall: pass, onRequest: pass, HttpsError }, 'firebase-functions/v2': { logger: quiet }, 'firebase-functions': { logger: quiet },
  'firebase-functions/params': { defineSecret: () => ({ value: () => '' }), defineString: () => ({ value: () => '' }) },
  'firebase-admin/firestore': { getFirestore: db, FieldValue, Timestamp: {} }, 'firebase-admin/storage': { getStorage: () => ({ bucket: () => bucket }) }, 'firebase-admin/auth': { getAuth: () => ({}) },
  '@sparticuz/chromium': { executablePath: async () => 'x', args: [] }, 'puppeteer-core': { launch: async () => ({ connected: true, newPage: async () => page }) },
  sharp: () => { const s = { rotate: () => s, resize: () => s, jpeg: () => s, toBuffer: async () => Buffer.from('CLEAN') }; return s; },
};
const realLoad = Module._load;
Module._load = function (q, parent) {
  if (Object.prototype.hasOwnProperty.call(stubs, q)) return stubs[q];
  if (q === './shared' && parent && parent.filename.startsWith(FN)) return { callableRateLimit: async () => {}, assertNotViewer: (t) => { if (t && t.role === 'viewer') throw new HttpsError('permission-denied', 'View-only'); } };
  if (q === './integrations/sentry') return { withSentry: (_n, f) => f };
  return realLoad.apply(this, arguments);
};
global.fetch = async () => { throw new Error('no network in this suite'); };

const Sync = require('../scripts/sync-crew-sheet.js');
const Crew = require(path.join(FN, 'crew-sheet-pdf.js'));
const Supp = require(path.join(FN, 'supplement-packet.js'));
const Paper = require(path.join(FN, 'job-paper-pdf.js'));
const { fmtDate } = require(path.join(FN, 'money-paper-logic.js'));
const { renderPdf } = require(path.join(FN, 'render-pdf.js'));
const Policy = require(path.join(FN, 'portal-doc-policy.js'));

const browser = (nbd) => {
  const vm = require('vm'), w = require('./lib/estimate-world')(nbd);
  const box = vm.createContext({ window: w, console: { log() {}, warn() {}, error() {} }, Date, Math, JSON, Intl });
  ['ky-insurance-law', 'jurisdiction', 'claim-wording-filter', 'plain-scope', 'build-scope', 'estimate-supplement'].filter((f) => fs.existsSync(path.join(ROOT, 'docs/pro/js/' + f + '.js'))).forEach((f) => vm.runInContext(read('docs/pro/js/' + f + '.js'), box, { filename: f }));
  w.NBDJurisdiction = w.NBDJurisdiction || require(path.join(FN, 'ky-insurance-law.js'));
  return w;
};
const B = browser(true), EL = B.EstimateLogic, CAT = B.NBD_XACT_CATALOG, RS = B.NBDRoofSystems, R = B.NBDCustomerEstimateRows;

// 24 squares, made-up prices, signed.
const M = { rawSqft: 2400, waste: 1.17, pitch: 6, stories: 2, tearOffLayers: 1, eaveLf: 100, eaveOverhangIn: 12, rakeLf: 80, ridgeLf: 40, hipLf: 30, valleyLf: 62, pipes: 3, chimneys: 1, skylights: 1 };
const saved = (codes, tier, more, m) => {
  const e = EL.resolveEstimate(codes.map((c) => Object.assign({}, CAT.find(c), { materialCost: 1000, laborCost: 100 })), Object.assign({}, M, m), { tier, mode: 'insurance', county: '', countyTax: {}, fallbackTaxRate: 0 });
  const rows = e.lines.map((l) => ({ code: l.code, desc: l.name, quantity: l.quantity, unit: l.unit, category: l.category, materialTotal: l.materialTotal, laborTotal: l.laborTotal, materialCostPerUnit: l.materialCostPerUnit, laborCostPerUnit: l.laborCostPerUnit, retailTotal: l.retailTotal }));
  const est = Object.assign({ id: 'e1', leadId: 'L1', userId: 'rep', companyId: 'co', mode: 'insurance', tier, grandTotal: 20000, rows, addr: '100 Test St, Cincinnati, OH 45202',
    raw: 2400, wf: 1.17, pl: '6/12', stories: 2, tearOffLayers: 1, eave: 100, eaveOverhangIn: 12, rakeLf: 80, ridge: 40, hip: 30, valleyLf: 62, pipes: 3, chimneys: 1, skylights: 1, qtyRules: EL.QTY_RULES }, more);
  est.signedPrice = { at: Date.UTC(2026, 11, 27, 15), totalCents: 2000000, fields: JSON.parse(j(R.signedPriceSnapshot(est))) };
  return est;
};
const roofCodes = (tier, brand) => ['PRM RES-OH', 'LAB TO1', 'LAB ADR-2S'].concat(['shingle', 'underlayment', 'iceWater', 'starter', 'ridge', 'nails'].map((s) => RS.codeFor(s, tier, brand)), ['RFG DRPE-AL', 'RFG PIPE-STD', 'RFG CHIM-STD', 'RFG KICK', 'RFG VLY-W', 'DSP 30YD', 'LAB CLN-M']);
const crew = (est, lead, more) => Crew.build(Object.assign({ est, lead: lead || {}, orders: [], sub: null, profile: {}, isPlatform: true, fmtDate, nowMs: Date.UTC(2026, 11, 29, 17) }, more));
// The browser's page for the same signed estimate (estimate-v2-ui.js _buildScopeSource + _measurementsOf).
const browserSays = (w, est, lead) => {
  const v = R.signedView(est), l = lead || {};
  return w.NBDBuildScope.describe({ mode: v.mode, tier: v.tier, priceMode: v.priceMode, lines: v.rows.map((r) => ({ code: r.code, name: r.desc, category: r.category, unit: r.unit, quantity: Number(r.quantity), upgrade: false, repNote: r.note || '', codeRefs: (CAT.byCode[r.code] || {}).codeRefs || {} })) },
    { customer: { address: est.addr }, measurements: Object.assign({}, M, { qtyRules: est.qtyRules, waste: est.wf }), build: { estimateId: est.id, signedAt: est.signedPrice.at, changed: false, crewSheet: l.crewSheet || null, color: l.shingleColor || '', access: l.accessNotes || '', notes: '', roofDetails: v.roofDetails || null, garage: '' } });
};

(async () => {
  console.log('\nA. The server’s copies');
  ok('every copy is the browser’s file (run node scripts/sync-crew-sheet.js after changing one)', !Sync.stale().length, Sync.stale().map((x) => x.file).join(', '));
  {
    const cat = JSON.parse(read('functions/data/crew-catalog.json')), subs = new Set(CAT.items.map((i) => i.sub || ''));
    ok('the catalog copy holds each code’s kind and code sections, and no number that could be a price', Object.keys(cat).length > 200 && Object.values(cat).every((v) => v.length === 3 && v.every((x) => typeof x === 'string') && subs.has(v[0])) && !/\$|cost|price/i.test(j(cat)));
    let off = [];
    [[1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [5, 12], [5, 24], [undefined, 12]].forEach(([qtyRules, eaveOverhangIn]) => [0, 4, 6, 12].forEach((pitch) => {
      const m = Object.assign({}, M, { qtyRules, eaveOverhangIn, pitch }), a = EL.buildContext(m), b = Crew.buildContext(m);
      Object.keys(b).forEach((k) => { if (Math.abs(a[k] - b[k]) > 1e-9) off.push([qtyRules, eaveOverhangIn, pitch, k, a[k], b[k]]); });
    }));
    ok('the roof counts are the estimate engine’s', !off.length, j(off));
  }

  console.log('\nB. The crew sheet says what the build scope says');
  {
    const bad = [];
    for (const [w, nbd] of [[B, true], [browser(false), false]]) for (const tier of ['economy', 'good', 'better', 'best', 'beyond']) for (const brand of ['gaf', 'tamko']) {
      const est = saved(roofCodes(tier, brand), tier, { roofDetails: { valley: 'california', boot: 'Black', drip: 'White' } }), lead = { shingleColor: 'Rustic Black', accessNotes: 'Dog in back' };
      const want = browserSays(w, est, lead), got = crew(est, lead, { isPlatform: nbd }).payload;
      const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
      const a = want.stages.map((s) => [s.name, s.rows.map((r) => [r.name, r.product, r.where, r.how, r.photos, r.codeRef].map((x) => (Array.isArray(x) ? x.map(flat) : flat(x))))]);
      const b = got.stages.map((s) => [s.name, s.rows.map((r) => [r.name, r.product, r.where, r.how, r.photos, r.codeRef])]);
      if (j(a) !== j(b) || j(want.facts.map((x) => x.map(flat))) !== j(got.facts.map((x) => [x.label, x.value])) || j(want.warnings) !== j(got.warnings) || flat(want.quantityNote) !== got.quantityNote) {
        const at = a.findIndex((x, i) => j(x) !== j(b[i])); bad.push([nbd, tier, brand, at >= 0 ? [a[at], b[at]] : [want.facts, got.facts, want.warnings, got.warnings]]);
      }
    }
    ok('same stages, order, products, places, steps, photos, facts and warnings: five packages, two makers, NBD and another company', !bad.length, j(bad[0]));
    const all = CAT.items.map((i) => ({ code: i.code, desc: i.name, quantity: 2, unit: i.unit, category: i.category })), est = Object.assign(saved(['LAB TO1'], 'good'), { rows: all });
    delete est.signedPrice.fields; est.signedPrice.fields = { rows: all, tier: 'good', mode: 'cash' };
    const said = new Set([].concat(...crew(est).payload.stages.map((s) => s.rows.map((r) => r.product)))), lost = all.filter((r) => !B.NBDBuildScope.OFFICE.test(r.code) && !said.has(r.desc.replace(/\s+/g, ' ').trim()));
    ok('no catalog work line is lost to the office-word check', !lost.length, j(lost.map((r) => r.desc)));
    const g = crew(saved(roofCodes('good', 'gaf'), 'good', { garageRoof: { sq: 6, pitch: 4 } })).payload;
    ok('a garage quoted with the house is on it', g.garage === 'Garage roof too: 6 SQ with waste, 4/12 pitch.', g.garage);
    const est2 = saved(roofCodes('good', 'gaf'), 'good'); est2.rows = est2.rows.map((r) => (r.code === 'RFG 240-GAF-NS' ? Object.assign({}, r, { code: 'RFG 240-GAF-HDZ', desc: 'GAF Timberline HDZ' }) : r));
    const c = crew(est2).payload;
    ok('changed after signing: it prints what was signed, says so, and leaves the roof size off', /Timberline NS/.test(j(c)) && !/HDZ/.test(j(c)) && /has not signed/.test(c.warnings.join()) && !/squares measured/.test(j(c.facts)), j(c.warnings));
    const es = require(path.join(FN, 'crew-spanish.js')), sub = { spanish: true }, read2 = { crewSpanish: { version: es.VERSION, by: 'A reader' } };
    const line = (p) => p.stages.find((s) => s.name === 'Tear-off').rows[0].spanish;
    ok('Spanish prints for a crew with it on, once the words are read', /^Quitar 1 capa/.test(line(crew(saved(roofCodes('good', 'gaf'), 'good'), {}, { sub, profile: read2 }).payload)) && !line(crew(saved(roofCodes('good', 'gaf'), 'good'), {}, { sub }).payload) && !line(crew(saved(roofCodes('good', 'gaf'), 'good'), {}, { profile: read2 }).payload));
  }

  console.log('\nC. What never reaches the crew');
  const BAD = /3187\.43|1296\.71|4448|555-?0100|5135550100|pat@example|CLM-77|deductible|Example Mutual|secret|\$/i;
  const LEAD = { id: 'L1', userId: 'rep', companyId: 'co', firstName: 'Pat', lastName: 'Sample', address: '100 Test St, Cincinnati, OH 45202', phone: '(513) 555-0100', email: 'pat@example.test', claimNumber: 'CLM-77', insCarrier: 'Example Mutual', primaryEstimateId: 'e1',
    accessNotes: 'Gate code 4417. Call 513-555-0100 first. Dog in back. The deductible is $1,000. Email pat@example.test', shingleColor: 'Rustic Black $40 extra', internalNotes: 'secret office note', notes: 'secret', jobCosts: { material: 3187.43 }, margin: 4448, officeNotes: 'secret' };
  LEAD.crewSheet = { estimateId: 'e1', jobId: 'j1', signedAt: 1, work: 'Rebuild the porch valley\nInsurance discount', notes: 'Protect the roses. Our cost is 1296.71. Claim CLM-77 is open. Magnets twice.', pay: 4448 };
  const DIRTY = saved(roofCodes('good', 'gaf'), 'good', { internalNotes: 'secret', margin: 4448, claim: { number: 'CLM-77', carrier: 'Example Mutual', deductible: 4448 } });
  DIRTY.signedPrice.fields.rows = DIRTY.signedPrice.fields.rows.map((r) => Object.assign({}, r, { cost: 3187.43, buyPrice: 1296.71, secret: 'secret', note: 'Costs 1296.71 to buy. Use the long ones.' }));
  const ORDERS = [{ status: 'planned', store: 'secret supplier', total: 4448, notes: 'secret', items: [{ name: 'Starter $88 a bundle', qty: 4, unit: 'bundles', price: 3187.43, cost: 1296.71 }, { name: 'Return credit, price adjust', qty: 1, unit: 'EA' }] }, { status: 'cancelled', items: [{ name: 'Old order', qty: 1, unit: 'EA' }] }];
  {
    const out = crew(DIRTY, LEAD, { orders: ORDERS }), p = out.payload, t = j(p);
    ok('no price, cost, margin, phone, email, claim detail, supplier or office note, whatever field holds it', !BAD.test(t), (t.match(BAD) || [])[0] + ' … ' + t.slice(Math.max(0, t.search(BAD) - 80), t.search(BAD) + 60));
    ok('what the crew needs from the same notes stays', p.facts.find((f) => f.label === 'Access').value === 'Gate code 4417. Call first. Dog in back. Email' && p.notes === 'Protect the roses. Magnets twice.' && /Use the long ones\./.test(t), j([p.facts.find((f) => f.label === 'Access'), p.notes]));
    ok('address, quantities, materials, order and photos are there', p.address === LEAD.address && p.stages[0].name === 'Tear-off' && p.stages[0].rows[0].photos.length > 0 && /SQ/.test(j(p.stages)) && j(p.materials) === j([{ name: 'Starter a bundle', quantity: '4 bundles', spanish: '' }]), j(p.materials));
    ok('a hand-written crew line is called out, a money one is not', p.warnings.includes('Only on the crew sheet: Rebuild the porch valley') && !/discount/i.test(t), j(p.warnings));
    ok('the office’s own lines are left out', !/permit|two-story/i.test(t) && B.NBDBuildScope.OFFICE.test('PRM RES-OH'));
    ok('it counts what it took out, so the rep can be told', out.taken >= 5, out.taken);
    const KEYS = { payload: ['docNumber', 'address', 'signed', 'made', 'facts', 'warnings', 'agrees', 'quantityNote', 'stages', 'materials', 'garage', 'notes', 'spanishFollow'], row: ['name', 'quantity', 'codeRef', 'product', 'spanish', 'where', 'how', 'note', 'photos'] };
    ok('the payload holds the named fields and no others', j(Object.keys(p)) === j(KEYS.payload) && p.stages.every((s) => j(Object.keys(s)) === j(['name', 'rows']) && s.rows.every((r) => j(Object.keys(r)) === j(KEYS.row))), j(Object.keys(p)));
    ok('a street with an office word in it keeps its name', crew(Object.assign(saved(roofCodes('good', 'gaf'), 'good'), { addr: '12 Price Ave, Cincinnati, OH 45205' })).payload.address === '12 Price Ave, Cincinnati, OH 45205');
  }

  console.log('\nD. The packet says what the letter says');
  const ES = B.EstimateSupplement;
  const parent = { grandTotal: 20000, materialMarkupPct: 0.25, overheadPct: 0.1, profitPct: 0.1, roundTo: 25, rows: [{ code: 'RFG DRPE-AL', desc: 'Drip Edge Aluminum (F-Style)', unit: 'LF', quantity: 100, materialCostPerUnit: 1.37, laborCostPerUnit: 0.83 }] };
  const sup = ES.createSupplement(parent, { leadId: 'L1', parentEstimateId: 'e1', version: 2, reason: 'Ridge cap was left off. We will negotiate the claim for you.' });
  const pics = (...ids) => ids.map((id) => ({ id, url: 'https://firebasestorage.googleapis.com/v0/b/' + BUCKET + '/o/photos%2Frep%2F' + id + '.jpg?alt=media&token=ORIGINAL' }));
  ES.addItem(sup, { code: 'RFG RIDG', name: 'Hip and ridge cap', unit: 'LF', quantity: 47.5, materialCost: 3.19, laborCost: 1.71, kind: 'missed', justification: 'Every hip has it today.', photos: pics('p1', 'p2') });
  ES.addItem(sup, { code: 'CUP DCK-R', name: 'Roof decking', unit: 'SF', quantity: 320, materialCost: 1.11, laborCost: 0.77, kind: 'found', justification: 'Rotted under the old felt. New shingles must match the old color.', photos: pics('p3', 'p1', 'gone') });
  ES.addItem(sup, { code: 'CUP FNR', name: 'Six nails in each shingle', unit: 'SQ', quantity: 24, materialCost: 2.05, laborCost: 6.4, kind: 'code', codeRefs: { oh: 'RCO R905.2.6', ky: 'KRC R905.2.6' } });
  ES.modifyItemQuantity(sup, 'RFG DRPE-AL', 183, 'Measured at the house.', pics('p4')); sup.modifiedItems[0].kind = 'quantity';
  ES.calculateDelta(sup);
  Object.assign(sup, { userId: 'rep', companyId: 'co', internalNotes: 'secret', submission: { responseNotes: 'secret' }, margin: 4448 });
  const letter = ES.formatSupplementLetter(sup, { customer: { name: 'Pat Sample', address: LEAD.address }, claim: { carrier: 'Example Mutual', number: 'CLM-77', adjuster: 'Lee Desk', dateOfLoss: '2026-05-01' }, estimate: {}, company: { name: 'Sample Roofing LLC', phone: '', email: '' } }).html
    .replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const EST = { insurance: { carrier: 'Example Mutual', claimNumber: 'CLM-77', adjuster: 'Lee Desk', dateOfLoss: '2026-05-01' }, addr: LEAD.address };
  const photos = new Map([['p1', 'data:1'], ['p2', 'data:2'], ['p3', 'data:3'], ['p4', 'data:4']]);
  const pack = (s, more) => Supp.build(Object.assign({ sup: s, est: EST, lead: LEAD, photos, fmtQty: Crew.fmtQty, fmtDate, nowMs: 0, preparedBy: 'Joe Deal', company: 'Sample Roofing LLC' }, more));
  {
    const out = pack(sup), p = out.payload, t = j(p), lines = p.added.concat(p.adjusted);
    ok('every line’s amount is the letter’s, to the cent', lines.length === 4 && lines.every((l) => letter.includes(l.amount)), j(lines.map((l) => l.amount)));
    ok('and so are overhead, profit, rounding, the supplement total and the new total', p.summary.every((r) => r.label === 'Lines on this supplement' || letter.includes(r.value.replace(/\.00$/, ''))), j(p.summary));
    const add = (l) => l.reduce((s, r) => s + Math.round(Number(r.replace(/[$,]/g, '')) * 100), 0);
    ok('the lines add up to their row, and the rows to the total', add(lines.map((l) => l.amount)) === add([p.summary[1].value]) && add(p.summary.slice(1, -2).map((r) => r.value)) === add([p.summary[p.summary.length - 2].value]), j(p.summary));
    ok('the same reasons in the same words', lines.every((l) => l.why && letter.includes(l.why)) && Object.keys(Supp.REASONS).every((k) => Supp.REASONS[k] === ES.KINDS[k].says) && Object.keys(ES.KINDS).length === Object.keys(Supp.REASONS).length);
    ok('the same letter: greeting, what it asks, how many were found, the request and the terms', letter.includes(p.letter[0]) && letter.includes(p.letter[1]) && /1 of the 4 was found during the work/.test(p.letter[1]) && letter.includes(p.letter[2].split(' Each line names')[0]) && letter.includes(p.terms), j(p.letter));
    ok('the same claim facts', p.facts.every((f) => letter.toLowerCase().includes(f.value.toLowerCase().replace(/\.00$/, ''))), j(p.facts));
    ok('an Ohio house cites the Ohio code section on the code line only', p.added[2].codeRef === 'RCO R905.2.6' && !p.added[0].codeRef);
    ok('photos are numbered once, in line order, and each line names its own', p.added[0].seePhotos === 'See photos 1 and 2.' && p.added[1].seePhotos === 'See photos 1 and 3.' && p.adjusted[0].seePhotos === 'See photo 4.' && !p.added[2].seePhotos && j(p.photos.map((x) => x.n)) === '[1,2,3,4]' && p.photos[0].lines === 'Hip and ridge cap; Roof decking', j(lines.map((l) => l.seePhotos)));
    ok('three read as a list', Supp.seePhotos([7, 4, 1]) === 'See photos 1, 4 and 7.' && Supp.seePhotos([]) === '');
    ok('claim wording and the word "match" are taken out, and the rep is told where', !/negotiat|match/i.test(t) && /Rotted under the old felt\./.test(t) && j(out.removed) === j(['Added item 2 justification', 'Supplement reason']), j(out.removed));
    ok('no unit cost, markup, setting, note or original photo address', !/token=ORIGINAL|secret|4448|0\.25|CostPerUnit|markup|margin|settings/i.test(t) && !/\b(3\.19|1\.71|1\.11|0\.77|2\.05|6\.40?|1\.37|0\.83|3\.99)\b/.test(t), (t.match(/token=ORIGINAL|secret|4448|markup|margin/i) || [])[0]);
    ok('a photo carries its number, its picture, the lines it backs and its place as a heading, nothing else', p.photos.every((x) => j(Object.keys(x)) === j(['n', 'src', 'lines', 'heading'])) && p.photos[0].heading === 'Place not recorded' && p.storm === null);
    const old = Object.assign({}, sup, { settingsSnapshot: null });
    ok('saved with no settings: the rate its own totals show, so the amounts hold', j(pack(old).payload.added.map((l) => l.amount)) === j(p.added.map((l) => l.amount)));
    ok('a code reason with no section on file claims none', pack(Object.assign({}, sup, { addedItems: [Object.assign({}, sup.addedItems[2], { codeRefs: {} })] })).payload.added[0].why === '');
  }

  console.log('\nE. Who, the switch, and the filing');
  const world = (more) => ({ docs: Object.assign({
    'feature_flags/_default': {}, 'feature_flags/rep': { crewSupplementPdfs: true }, 'feature_flags/mgr': { crewSupplementPdfs: true }, 'feature_flags/own': { crewSupplementPdfs: true }, 'feature_flags/other': { crewSupplementPdfs: true }, 'feature_flags/view': { crewSupplementPdfs: true }, 'feature_flags/rep2': { crewSupplementPdfs: true }, 'feature_flags/plat': { crewSupplementPdfs: true },
    'companyProfile/co': { brand: { legalName: 'Sample Roofing LLC', contact: { phone: '555-0199', email: 'office@example.test' } } },
    'leads/L1': LEAD, 'estimates/e1': DIRTY, 'supplements/s1': sup, 'leads/L1/jobs/j1/orders/o1': ORDERS[0],
    'leads/L1/storm_proofs/w1': { companyId: 'co', userId: 'rep', provider: 'noaa', lat: 39.1, lng: -84.5, radiusMi: 3, daysBack: 365, hitCount: 2, address: LEAD.address, verifiedAt: Date.UTC(2026, 11, 29), strongestHit: { at: '2026-05-01T22:10:00Z', sizeInches: 1.25, lat: 39.12, lng: -84.5, source: 'Trained Spotter' }, wind: null },
    'users/rep': { displayName: 'Rae Rep', email: 'rae@example.test' },
    'photos/p1': { leadId: 'L1', companyId: 'co', userId: 'rep', location: 'Ridge', capturedAt: Date.UTC(2026, 4, 2, 18, 14), capturedAtSource: 'exif', lat: 39.1, lng: -84.5, url: pics('p1')[0].url, urls: { full: 'https://firebasestorage.googleapis.com/v0/b/' + BUCKET + '/o/photos%2Frep%2F_variants%2Fp1_full.webp?alt=media&token=CLEANCOPY' } },
    'photos/p2': { leadId: 'L1', companyId: 'co', userId: 'rep', url: pics('p2')[0].url, urls: { full: pics('p2')[0].url }, storagePath: 'photos/rep/p2.jpg', gps: { lat: 39.1 } },
    'photos/p3': { leadId: 'L9', companyId: 'co', userId: 'rep', url: pics('p3')[0].url, urls: { full: 'https://firebasestorage.googleapis.com/v0/b/' + BUCKET + '/o/photos%2Frep%2F_variants%2Fp3_full.webp' } },
    'photos/p4': { leadId: 'L1', companyId: 'elsewhere', userId: 'x', url: pics('p4')[0].url, storagePath: 'photos/x/p4.jpg' },
  }, more), files: {}, originals: { 'photos/rep/p2.jpg': 'ORIGINALBYTES', 'photos/x/p4.jpg': 'X' }, html: '' });
  const token = { rep: { companyId: 'co', role: 'sales_rep' }, rep2: { companyId: 'co', role: 'sales_rep' }, mgr: { companyId: 'co', role: 'manager' }, own: { companyId: 'co', role: 'company_admin' }, other: { companyId: 'else', role: 'company_admin' }, view: { companyId: 'co', role: 'viewer' }, plat: { companyId: 'else', role: 'admin' }, noflag: { companyId: 'co', role: 'company_admin' } };
  const run = async (uid, template, job, more) => {
    try { return { value: await renderPdf({ auth: { uid, token: token[uid] }, data: Object.assign({ template, job, filename: 'x.pdf' }, more) }) }; } catch (e) { return { code: e.code, message: e.message, err: e }; }
  };
  const CREW = { leadId: 'L1', estimateId: 'e1' }, SUP = { leadId: 'L1', supplementId: 's1' };
  for (const uid of ['rep', 'mgr', 'own']) { W = world(); const a = await run(uid, 'crewSheet', CREW), b = await run(uid, 'supplement', SUP); ok(uid + ' can make both', !!(a.value && a.value.ok && b.value && b.value.ok), j([a, b])); }
  for (const uid of ['view', 'other', 'rep2', 'plat']) { W = world(); const a = await run(uid, 'crewSheet', CREW), b = await run(uid, 'supplement', SUP); ok(({ view: 'a viewer', other: 'another company’s owner', rep2: 'a rep it isn’t assigned to', plat: 'a platform admin signed in to another company' })[uid] + ' can’t, and nothing is written', a.code === 'permission-denied' && b.code === 'permission-denied' && !Object.keys(W.files).length, j([a, b])); }
  W = world({ 'leads/L1': Object.assign({}, LEAD, { userId: 'view' }) });
  ok('a viewer can’t even on a customer they own, by either check', (await run('view', 'crewSheet', CREW)).code === 'permission-denied' && /role[\s\S]{0,40}viewer/.test(read('functions/job-paper-pdf.js')));
  W = world(); const offFlag = await run('noflag', 'crewSheet', CREW);
  ok('switched off for this login: refused on the server', offFlag.code === 'failed-precondition' && /switched off/.test(offFlag.message) && !Object.keys(W.files).length, j(offFlag));
  const no = async (docs, kind, job) => { W = world(docs); return run('rep', kind, job); };
  ok('another customer’s estimate, an unsigned one and a deleted customer are refused', (await no({}, 'crewSheet', { leadId: 'L1', estimateId: 'e7' })).code === 'failed-precondition' && (await no({ 'estimates/e1': Object.assign({}, DIRTY, { signedPrice: null }) }, 'crewSheet', CREW)).code === 'failed-precondition' && (await no({ 'leads/L1': Object.assign({}, LEAD, { deleted: true }) }, 'crewSheet', CREW)).code === 'not-found' && (await no({ 'estimates/e1': Object.assign({}, DIRTY, { companyId: 'else' }) }, 'crewSheet', CREW)).code === 'failed-precondition');
  ok('a supplement of another customer, another company, or a deleted one is refused', (await no({ 'supplements/s1': Object.assign({}, sup, { leadId: 'L2' }) }, 'supplement', SUP)).code === 'not-found' && (await no({ 'supplements/s1': Object.assign({}, sup, { companyId: 'else' }) }, 'supplement', SUP)).code === 'not-found' && (await no({ 'supplements/s1': Object.assign({}, sup, { deleted: true }) }, 'supplement', SUP)).code === 'not-found');

  console.log('\nF. renderPdf, end to end');
  {
    missing.clear();
    W = world();
    const r = (await run('rep', 'crewSheet', CREW, { payload: { address: 'FORGED', notes: 'FORGED $99', stages: [] } })).value, h = W.html.replace(/<style[\s\S]*?<\/style>/g, '');
    const row = Object.entries(W.docs).find(([k]) => k.startsWith('leads/L1/documents/'));
    ok('what the caller sent to print is thrown away', !/FORGED/.test(h) && /100 Test St/.test(h));
    ok('the page carries the build, and none of what must stay in the office', /The build, in order/.test(h) && /GAF Timberline NS/.test(h) && /Check before the crew starts/.test(h) && !BAD.test(h), (h.match(BAD) || [])[0]);
    ok('kept in the customer’s Documents, locked, with a row that opens it', !!row && row[1].source === 'crew_sheet_pdf' && /^documents\/rep\/L1\/crew-sheet-[a-z0-9]+\.pdf$/.test(row[1].pdfPath) && W.files[row[1].pdfPath].meta.metadata.signed === 'true' && row[1].uploadedBy === 'rep' && r.filedId === row[0].split('/').pop(), j(row));
    ok('the rep is told that something was left off', r.notes.length === 1 && /left off/.test(r.notes[0]), j(r.notes));
    W = world();
    const s = (await run('rep', 'supplement', SUP)).value, hs = W.html.replace(/<style[\s\S]*?<\/style>/g, '');
    const srow = Object.values(W.docs).find((d) => d && d.source === 'supplement_packet_pdf');
    ok('the packet draws its lines, reasons, total and photos', /Hip and ridge cap/.test(hs) && /See photos 1 and 2\./.test(hs) && /Supplement total/.test(hs) && (hs.match(/<img src=/g) || []).length >= 2);
    ok('a photo prints from the copy with its place taken out, or is made again without it, never from the file as shot', /CLEANCOPY/.test(hs) && hs.includes(esc('data:image/jpeg;base64,' + Buffer.from('CLEAN').toString('base64'))) && !/token&#x3D;ORIGINAL|39\.1/.test(hs));
    ok('the packet draws the photos by place, the photo log and the saved storm record, with no position on the page', /<h3 class="sp-place">Ridge<\/h3>/.test(hs) && /Photo Log/.test(hs) && /May 2, 2026, 2:14 PM/.test(hs) && /Rae Rep/.test(hs) && /Date not recorded/.test(hs) && /Storm Record/.test(hs) && /reported at 1\.25 inches/.test(hs) && !/39\.1|84\.5|rae@/.test(hs), hs.slice(hs.indexOf('Photo Log'), hs.indexOf('Photo Log') + 900));
    ok('a photo from another customer or company is left out, and the rep is told', /3 photos couldn’t be read/.test(s.notes.join(' ')) && !/p3_full|photos\/x/.test(hs), j(s.notes));
    ok('and it is kept on the job as supplement 2', !!srow && /^Supplement #2 packet, /.test(srow.name) && srow.supplementId === 's1');
    ok('a homeowner can’t be shown either one, even if someone turns sharing on', [row[1], srow].every((d) => !Policy.isDocVisibleToHomeowner(Object.assign({}, d, { sharedWithHomeowner: true }))));
    ok('every name the two templates use is in the payload', !missing.size, [...missing].join(', '));
    W = world(); W.browserDown = true;
    const down = await run('rep', 'crewSheet', CREW);
    ok('Chromium down: an internal error the page falls back on, nothing filed', down.code === 'internal' && !Object.keys(W.docs).some((k) => k.includes('/documents/')), j(down));
  }

  console.log('\nG. The panel');
  {
    const els = {}, heard = {}, opened = [], calls = [], browserOpened = [];
    const mk = () => ({ id: '', innerHTML: '', className: '', hidden: false });
    els.productionPanel = Object.assign(mk(), { id: 'productionPanel', nextSibling: null, parentNode: { insertBefore: (n) => { els[n.id] = n; } } });
    let on = false, answer = null;
    const root = { document: { getElementById: (id) => els[id] || null, createElement: mk, addEventListener: (t, f) => { heard[t] = f; } }, _customerId: 'L1', _leadDoc: LEAD, _user: { uid: 'rep' }, _userClaims: token.rep, _customerEstimates: [DIRTY], NBDCustomerEstimateRows: R,
      NBDFlags: { enabled: (n) => on && n === 'crewSupplementPdfs' }, showToast() {}, db: {}, collection: (_d, c) => c, where: (...a) => a, query: (...a) => a, getDocs: async (q) => { calls.push(q); return { docs: [{ id: 's1', data: () => sup }, { id: 's0', data: () => Object.assign({}, sup, { deleted: true }) }] }; },
      _functions: {}, _httpsCallable: () => async (d) => { calls.push(d); if (answer instanceof Error) throw answer; return { data: answer }; }, NBDDocViewer: { open: (o) => opened.push(o) }, NBDCustomerDocs: { refresh() {} },
      NBDMaterials: { ready: async () => true }, EstimateV2UI: { openBuildScope: async (e, l, o) => { browserOpened.push([e.id, o]); return ''; } }, EstimateSupplement: ES, EstimateFinalization: B.EstimateFinalization, NBDClaimWording: B.NBDClaimWording };
    new Function('window', read('docs/pro/js/job-pdfs.js'))(root);
    await root.NBDJobPdfs.render();
    ok('switched off: no panel', !els.jobPdfs && !calls.length);
    on = true; await root.NBDJobPdfs.render();
    const panel = () => els.jobPdfs.innerHTML;
    ok('switched on: the crew sheet and one packet for each saved supplement', /Crew sheet PDF/.test(panel()) && /Supplement #2 packet PDF/.test(panel()) && (panel().match(/data-jp="supplement"/g) || []).length === 1);
    ok('a rep reads only their own supplements, the office the company’s', j(calls[0]).includes('["userId","==","rep"]'));
    const press = (kind, id) => root.NBDJobPdfs.make(kind, id);
    calls.length = 0; answer = { ok: true, url: 'https://signed.example/x', filename: 'x.pdf', filedId: 'crew-1', notes: ['Two typed lines left off.'] };
    await press('crewSheet', 'e1');
    ok('it sends which customer and which estimate, and no words to print', j(calls[0]) === j({ template: 'crewSheet', job: { leadId: 'L1', estimateId: 'e1' }, filename: 'Crew-Sheet-100-Test-St-Cincinnati-OH-45202.pdf' }), j(calls[0]));
    ok('the PDF opens and what was left off is said', opened.length === 1 && opened[0].url === answer.url && /Two typed lines left off/.test(panel()));
    answer = Object.assign(new Error('There’s no signed estimate.'), { code: 'functions/failed-precondition' });
    await press('crewSheet', 'e1');
    ok('refused: the reason shows and nothing else opens', /There’s no signed estimate\./.test(panel()) && opened.length === 1 && !browserOpened.length);
    answer = Object.assign(new Error('boom'), { code: 'functions/internal' });
    await press('crewSheet', 'e1'); await press('supplement', 's1');
    ok('the server fails: the browser’s own page opens for each, and the panel says so', browserOpened.length === 1 && browserOpened[0][1].fallback === true && opened.length === 2 && /Supplement Request/.test(opened[1].html) && /page your browser prints/.test(panel()), panel());
    root._userClaims = token.view; await root.NBDJobPdfs.render();
    ok('a viewer sees no panel', els.jobPdfs.hidden === true);
    const prod = read('docs/pro/js/production.js'), v2 = read('docs/pro/js/estimate-v2-ui.js');
    ok('production.js fetches it only with the switch on', /enabled\('crewSupplementPdfs'\)\) window\.ScriptLoader\.load\('\/pro\/js\/job-pdfs\.js\?v=\d+'\)/.test(prod));
    ok('the build scope keeps its own switch for its own button', /if \(!\(opts && opts\.fallback\) && !_scopePageOn\(page\)\) return/.test(v2) && /openBuildScope\(est, leadOf\(\)\) :/.test(read('docs/pro/js/signed-paperwork.js')));
  }

  console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) console.log('FAILED:\n  - ' + fails.join('\n  - '));
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
