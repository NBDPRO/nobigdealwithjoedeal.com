/**
 * tests/deal-page-2026-12-22.test.js — the deal page a customer opens to pick a
 * package and accept, its Fresh link in the CRM, and saving a Quick Quote again.
 *
 *   A. a preferred date is a request: the alert and the timeline name it, the
 *      customer's schedule fields are untouched.
 *   B. Fresh link runs the first send's checks; a refusal keeps the old link.
 *   C. the page prints the open link's own last day.
 *   D. another company's page carries nothing of NBD's; the contact shown is
 *      the company's email.
 *   E. the same acceptance sent twice is recorded once and answered yes; the
 *      page checks before it says anything about a lost answer.
 *   F. "See what's included" lists names on a per-square estimate, and a
 *      Quick Quote's page matches its PDF.
 *   G. saving a Quick Quote again keeps its status and payment.
 *
 * Runs the real handlers over tests/lib/doc-evidence-kit.js and the real page
 * scripts. Zero deps, zero network.
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const kit = require('./lib/doc-evidence-kit');
const KyLaw = require(path.join(FN, 'ky-insurance-law.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : '')); }
}

const DAY = 86400000;
const PAGE = 'deal_rooms/U1/deal0001.html';
const SIG = 'data:image/png;base64,' + 'A'.repeat(400);
const stamp = (ms) => ({ toMillis: () => ms });
const day = (ms, tz) => new Date(ms).toLocaleDateString('en-US', { timeZone: tz || 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
const GOOD = '<html><head></head><body><div class="footer">This estimate is valid until Jan 2, 2020</div></body></html>';
const REAL = ['./job-spine-logic', './deal-packet-logic', './lead-artifact-paths', './await-briefly', './portal-after-signing', './signed-price',
  './customer-estimate-rows', './doc-send-checks', './deal-view-logic', './estimate-send-logic', './esign-logic', './deal-date-request', './cancel-window',
  './ky-insurance-law', './doc-evidence', './cancel-notice-pdf', './doc-link-logic'];

function load(db, st, opts) {
  const o = opts || {};
  const deal = kit.loadHandler('deal-acceptance.js', db, st, {
    './thursday-video-gate': { isNbdTenant: () => o.nbd === true, DEAL_ROOM_INJECT: '', DEAL_ROOM_SCRIPT_PATH: '/x.js' },
    './deal-accepted-tier': { applyAcceptedTier: async () => {}, dealTierPrices: (p) => p, tierOffered: () => true },
    './deal-install-date': { fillLeadInstallDate: async (dbx, info, date) => dbx.doc('leads/' + info.leadId).update({ scheduledDate: date }) },
  }, REAL);
  const send = kit.loadHandler('estimate-send.js', db, st, { './deal-acceptance': deal.fns, './job-spine': {} }, REAL);
  return { deal: deal.fns, send: send.fns };
}
function world(more) {
  return Object.assign({
    'leads/L1': { userId: 'U1', companyId: 'U1', firstName: 'Dana', address: '9 Elm St, Milford, OH 45150' },
    'deal_rooms/deal0001': { userId: 'U1', companyId: 'U1', leadId: 'L1', status: 'sent', customerName: 'Dana Test', address: '9 Elm St, Milford, OH 45150', tiers: { better: { price: 1000 } }, updatedAt: '2026-01-01T00:00:00Z' },
    'companyProfile/U1': { brand: { legalName: 'Acme Roofing LLC', entityName: 'Acme Roofing LLC', contact: { mailingAddress: '1 Main St, Cincinnati, OH 45202' } } },
    'deal_accept_tokens/OLDLINKAAAAAAAAAAAAAAAAA': { dealId: 'deal0001', ownerUid: 'U1', companyId: 'U1', leadId: 'L1', customerName: 'Dana Test', status: 'pending', htmlPath: PAGE, tierPrices: { better: 1000, best: 2000 }, expiresAt: stamp(Date.now() + 3 * DAY) },
  }, more || {});
}
const OWNER = { uid: 'U1', token: { companyId: 'U1' } };
const mkRes = () => ({ code: 0, body: null, status(n) { this.code = n; return this; }, set() { return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } });
const accept = async (fns, body) => {
  const res = mkRes();
  await fns.submitDealAcceptance({ method: 'POST', body: Object.assign({ token: 'OLDLINKAAAAAAAAAAAAAAAAA', tier: 'better', signature: SIG, consent: true }, body), get: () => 'Mozilla/5.0 Safari' }, res);
  return res;
};
const openDeal = async (fns, token) => {
  const res = mkRes();
  await fns.getDealRoom({ method: 'GET', path: '/deal/' + token, get: () => 'Mozilla/5.0 Safari' }, res);
  return res;
};

(async () => {
  console.log('\nA. a preferred date is a request');
  {
    const db = kit.makeDb(world());
    const { deal } = load(db, kit.makeStorage({ [PAGE]: GOOD }));
    const r = await accept(deal, { scheduledDate: '2027-01-12' });
    const lead = db._get('leads/L1');
    ok('accepted', r.code === 200, r.body);
    ok('the crew date on the customer is not set by the pick', !lead.scheduledDate, lead);
    ok('the deal keeps the pick', db._get('deal_rooms/deal0001').scheduledInstallDate === '2027-01-12');
    const note = db._all('notifications')[0] || {};
    ok('the owner\'s alert names the day they asked for', /They asked for January 12, 2027\./.test(note.message || ''), note.message);
    const row = db._get('leads/L1/activity/install-date-deal0001') || {};
    ok('…and it is on the customer\'s timeline as a request', /January 12, 2027/.test(row.message || '') && /request/.test(row.message || ''), row);
  }
  {
    const db = kit.makeDb(world());
    const { deal } = load(db, kit.makeStorage({ [PAGE]: GOOD }));
    await accept(deal, {});
    ok('no pick: the alert says nothing about a date', !/asked for/.test((db._all('notifications')[0] || {}).message || ''));
  }

  console.log('\nB. Fresh link runs the first send\'s checks');
  {
    const flag = { 'feature_flags/_default': { docEvidenceFoundation: true } };
    const bad = GOOD.replace('<div', '<p>For [Customer Name]</p><div');
    const db = kit.makeDb(world(flag));
    const { deal, send } = load(db, kit.makeStorage({ [PAGE]: bad }));
    let e1 = null, e2 = null;
    try { await deal.createDealAcceptToken({ auth: OWNER, data: { dealId: 'deal0001' } }); } catch (e) { e1 = e; }
    try { await send.freshEstimateLink({ auth: OWNER, data: { leadId: 'L1' } }); } catch (e) { e2 = e; }
    ok('control: the first send refuses a page with a blank left in it', !!e1 && e1.code === 'failed-precondition', e1 && e1.message);
    ok('Fresh link refuses it too, in the same words', !!e2 && !!e1 && e2.message === e1.message, e2 && e2.message);
    const old = db._get('deal_accept_tokens/OLDLINKAAAAAAAAAAAAAAAAA');
    ok('…and the link already out still works', !old.revokedAt && old.expiresAt.toMillis() > Date.now() && db._all('deal_accept_tokens').length === 1);
  }
  {
    const db = kit.makeDb(world({ 'estimates/E1': { userId: 'U1', companyId: 'U1', leadId: 'L1', grandTotal: 1000 } }));
    db._store.get('deal_rooms/deal0001').estimateId = 'E1';
    const { send } = load(db, kit.makeStorage({ [PAGE]: GOOD }));
    const out = await send.freshEstimateLink({ auth: OWNER, data: { leadId: 'L1' } });
    const tok = db._get('deal_accept_tokens/' + out.url.split('/').pop()) || {};
    ok('a good page: one live link, the old one closed', out.kind === 'deal' && out.revoked === 1 && tok.status === 'pending' && !!db._get('deal_accept_tokens/OLDLINKAAAAAAAAAAAAAAAAA').revokedAt, out);
    ok('the new link carries what the first send records (the estimate and the page digest)', tok.estimateId === 'E1' && !!tok.estimateFingerprint && /^[a-f0-9]{64}$/.test(tok.pageSha256 || ''), tok);
    ok('…and who refreshed it', tok.freshLink === true && tok.mintedBy === 'U1');
  }
  {
    const w = world();
    Object.assign(w['deal_rooms/deal0001'], { userId: 'OTHER', companyId: 'OTHER' });
    const db = kit.makeDb(w);
    const { send } = load(db, kit.makeStorage({ [PAGE]: GOOD }));
    let err = null;
    try { await send.freshEstimateLink({ auth: OWNER, data: { leadId: 'L1', dealId: 'deal0001' } }); } catch (e) { err = e; }
    ok('another company\'s deal that names this customer is not found', !!err && err.code === 'not-found', err && err.message);
  }

  console.log('\nC. the page prints the open link\'s own last day');
  {
    const db = kit.makeDb(world({ 'companyProfile/U1': { timezone: 'America/Los_Angeles', brand: { legalName: 'Acme Roofing LLC' }, salesLinks: { dealLinkDays: 30 } } }));
    const st = kit.makeStorage({ [PAGE]: GOOD });
    const { deal, send } = load(db, st);
    const out = await send.freshEstimateLink({ auth: OWNER, data: { leadId: 'L1' } });
    const token = out.url.split('/').pop();
    const page = await openDeal(deal, token);
    ok('a refreshed link shows its new day, not the passed one', String(page.body).includes('valid until ' + day(out.expiresAt, 'America/Los_Angeles') + '<') && !/2020/.test(page.body), String(page.body).match(/valid until[^<]*/));
  }
  {
    const db = kit.makeDb(world());
    const { deal } = load(db, kit.makeStorage({ [PAGE]: GOOD }));
    const until = db._get('deal_accept_tokens/OLDLINKAAAAAAAAAAAAAAAAA').expiresAt.toMillis();
    ok('so does a link made before this change (default time zone)', String((await openDeal(deal, 'OLDLINKAAAAAAAAAAAAAAAAA')).body).includes('valid until ' + day(until) + '<'));
  }

  console.log('\nD. another company\'s page');
  function closeBoard(brand, platform, user) {
    const els = {};
    const doc = { getElementById: (id) => els[id] || null, addEventListener() {}, querySelector: () => null };
    const store = new Map();
    const c = { document: doc, console: { log() {}, warn() {}, error() {} }, localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }, setTimeout, clearTimeout, navigator: {}, addEventListener() {} };
    c.window = c;
    vm.createContext(c);
    vm.runInContext(read('docs/pro/js/estimate-config.js'), c);
    vm.runInContext(read('docs/assets/js/financing-band.js'), c);
    c._brand = () => brand;
    c._isNbdPlatformTenant = () => platform;
    c._user = user || { uid: 'U1', email: 'login@personal.example' };
    vm.runInContext(read('docs/pro/js/close-board.js'), c);
    return c.CloseBoard;
  }
  const NBD = { legalName: 'No Big Deal Home Solutions', contact: { phone: '(859) 555-0100', email: 'info@nbd.example' } };
  const ACME = { legalName: 'Acme Roofing LLC', contact: { phone: '(513) 555-0100', email: 'office@acme.example' }, colors: { accent: '#101040' } };
  const est = { prices: { good: 100, better: 200 } };
  const lead = { id: 'L1', firstName: 'Dana', lastName: 'Test', address: '9 Elm St, Milford, OH 45150' };
  const pageFor = (brand, platform) => { const CB = closeBoard(brand, platform); return CB.generatePageHTML(CB.createFromEstimate(est, lead)); };
  const acme = pageFor(ACME, false);
  ok('no financing link that is not theirs', !/acorn/i.test(acme) && !/Check my rate/.test(acme));
  ok('…and no "Financing Options" title over nothing', !/Financing Options/.test(acme) && />Payment<\/div>/.test(acme));
  ok('no "Your NBD Rep"', !/NBD Rep/.test(acme) && /<div class="rep-name">Acme Roofing LLC<\/div>/.test(acme), acme.match(/rep-name">[^<]*/));
  ok('the contact is the company\'s email, not the sign-in one', /rep-contact">office@acme\.example</.test(acme) && !/login@personal/.test(acme));
  const nbd = pageFor(NBD, true);
  ok('NBD\'s own page keeps its financing link and rep label', /acornfinance\.com/.test(nbd) && /Your NBD Rep/.test(nbd));
  ok('…and shows the company email from the profile', /rep-contact">info@nbd\.example</.test(nbd) && !/login@personal/.test(nbd));
  const unnamed = pageFor(NBD, false);   // a company that set no brand of its own resolves to NBD's defaults
  ok('a company with no profile of its own: no NBD financing link, phone or email', !/acorn/i.test(unnamed) && !/555-0100/.test(unnamed) && !/info@nbd/.test(unnamed));
  {
    const CB = closeBoard(ACME, false);
    const d = Object.assign(CB.createFromEstimate(est, lead), { repName: 'Your NBD Rep', repEmail: 'login@personal.example' });
    const old = CB.generatePageHTML(d);
    ok('a deal saved before this change is put right when its page is made again', !/NBD Rep|login@personal/.test(old));
    const stored = GOOD.replace('<div', '<div class="rep-name">Your NBD Rep</div><p>Your rep Your NBD Rep will be in touch.</p><div class="section-title">Financing Options</div>'
      + '<div class="finance-disc">Financing is through Acorn.</div>\n<a class="check-rate-btn" href="https://www.acornfinance.com/x" data-deal-action="checkRate">Check my rate</a>\n<div class="check-rate-note">Soft check.</div><div');
    for (const isNbd of [false, true]) {
      const db = kit.makeDb(world());
      const { deal } = load(db, kit.makeStorage({ [PAGE]: stored }), { nbd: isNbd });
      const html = String((await openDeal(deal, 'OLDLINKAAAAAAAAAAAAAAAAA')).body);
      if (isNbd) ok('control: NBD\'s own stored page is served as it is', /acornfinance/.test(html) && /Your NBD Rep/.test(html));
      else ok('a page already sent for another company is cleaned as it is served', !/acorn|NBD Rep/i.test(html) && /Your rep will be in touch/.test(html), html);
    }
  }
  ok('the date label says it is a request', /Preferred installation date/.test(nbd) && /This is a request/.test(nbd) && !/ACCEPT &(amp;)? SCHEDULE/.test(nbd));

  console.log('\nE. Accept with a dropped connection');
  {
    const db = kit.makeDb(world());
    const { deal } = load(db, kit.makeStorage({ [PAGE]: GOOD }));
    const one = await accept(deal, {});
    const at = JSON.stringify(db._get('deal_rooms/deal0001').acceptedEvidence);
    db._store.get('deal_accept_tokens/OLDLINKAAAAAAAAAAAAAAAAA').expiresAt = stamp(Date.now() - 1);
    const two = await accept(deal, {});
    ok('the same acceptance again is a plain yes, even after the link ran out', one.code === 200 && two.code === 200 && two.body.ok === true, two.body);
    ok('…recorded once: one alert, the first record untouched', db._all('notifications').length === 1 && JSON.stringify(db._get('deal_rooms/deal0001').acceptedEvidence) === at);
    const other = await accept(deal, { signature: SIG.replace('AAAA', 'BBBB') });
    ok('a different signature is told it is already accepted', other.code === 409 && other.body.code === 'already_accepted', other.body);
    const tier = await accept(deal, { tier: 'best' });
    ok('…and so is a different package', tier.code === 409 && tier.body.code === 'already_accepted' && db._get('deal_rooms/deal0001').acceptedTier === 'better');
  }
  // The page's own script over a small stand-in document.
  function dealPage(answers) {
    const all = [];
    const mk = (tag) => {
      const e = { tag, id: '', textContent: '', style: { cssText: '' }, dataset: {}, attrs: {}, on: {}, cls: new Set(), children: [], disabled: false, checked: false, value: '', parentNode: null,
        setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; },
        addEventListener(k, fn) { this.on[k] = fn; }, appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
        insertBefore(c) { c.parentNode = this; this.children.push(c); return c; }, focus() { doc.activeElement = this; }, scrollIntoView() {} };
      e.classList = { add: (c) => e.cls.add(c), remove: (c) => e.cls.delete(c), contains: (c) => e.cls.has(c) };
      all.push(e);
      return e;
    };
    const body = mk('div');
    const named = (id, tag) => { const e = mk(tag || 'div'); e.id = id; e.parentNode = body; return e; };
    const btn = named('submitBtn', 'button'); btn.textContent = 'ACCEPT'; btn.disabled = true;
    const overlay = named('successOverlay');
    named('financeOpts');
    const group = mk('div');
    const cards = ['good', 'better'].map((t) => { const e = named('tier-' + t); e.dataset.dealTier = t; e.parentNode = group; return e; });
    const canvas = named('sigCanvas', 'canvas');
    Object.assign(canvas, { offsetWidth: 300, offsetHeight: 120, toDataURL: () => 'data:image/png;base64,SIG', getBoundingClientRect: () => ({ left: 0, top: 0 }), getContext: () => ({ scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, clearRect() {} }) });
    const data = mk('script'); data.id = 'nbd-deal-data'; data.textContent = JSON.stringify({ prices: { good: 100, better: 200 } });
    const docOn = {};
    const metas = { 'nbd-deal-token': 'TOKENTOKENTOKEN', 'nbd-deal-submit': '/api/deal-accept' };
    const doc = { activeElement: null, visibilityState: 'visible', createElement: mk, addEventListener: (k, fn) => { docOn[k] = fn; },
      getElementById: (id) => all.find((e) => e.id === id) || null,
      querySelector: (s) => { const m = /meta\[name="([^"]+)"\]/.exec(s); return m && metas[m[1]] ? { content: metas[m[1]] } : null; },
      querySelectorAll: (s) => (s === '[data-deal-tier]' || s === '.tier' ? cards : []) };
    const sent = [], alerts = [];
    const c = { document: doc, navigator: {}, alert: (m) => alerts.push(m), addEventListener() {}, setTimeout: (fn, ms) => (ms === 30000 ? 0 : setImmediate(fn)), clearTimeout() {},
      fetch: async (u, o) => { sent.push(o.body); const a = answers.shift(); if (!a) throw new TypeError('Failed to fetch'); return { ok: a.status < 400, status: a.status, json: async () => a.json || {} }; } };
    c.window = c;
    vm.createContext(c);
    vm.runInContext(read('docs/pro/deal-room.js'), c);
    const click = (sel, data2) => docOn.click({ target: { closest: (s) => (s === sel ? { dataset: data2 } : null) } });
    const draw = () => { canvas.on.mousedown({ clientX: 1, clientY: 1 }); canvas.on.mousemove({ clientX: 9, clientY: 9 }); canvas.on.mouseup({}); };
    const ready = () => { click('[data-deal-tier]', { dealTier: 'better' }); draw(); const box = doc.getElementById('dealConsent'); if (box) { box.checked = true; box.on.change(); } };
    const submit = async () => { click('[data-deal-action]', { dealAction: 'submit' }); for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
    const text = (id) => (doc.getElementById(id) || {}).textContent || '';
    return { doc, btn, overlay, cards, group, sent, alerts, answers, click, draw, ready, submit, text };
  }
  {
    let p = dealPage([null, { status: 200, json: { ok: true } }]);
    p.ready(); await p.submit();
    ok('one lost answer: the page asks again and shows the acceptance', p.overlay.cls.has('show') && p.sent.length === 2 && p.sent[0] === p.sent[1], { sent: p.sent.length, alerts: p.alerts });
    p = dealPage([null, null]);
    p.ready(); await p.submit();
    ok('still no answer: it says it could not confirm, never that it failed', /could not confirm/i.test(p.text('dealMsg')) && !/fail|error/i.test(p.text('dealMsg')) && !p.overlay.cls.has('show'), p.text('dealMsg') || p.alerts);
    ok('…with a button that checks', p.btn.textContent === 'Check again' && p.btn.disabled === false, p.btn.textContent);
    p.answers.push({ status: 200, json: { ok: true, repeat: true } });
    await p.submit();
    ok('…which sends exactly the same acceptance and then shows it', p.overlay.cls.has('show') && p.sent[2] === p.sent[0]);
    p = dealPage([{ status: 500 }, { status: 503 }]);
    p.ready(); await p.submit();
    ok('a server error is treated the same way', /could not confirm/i.test(p.text('dealMsg')));
    p.click('[data-deal-tier]', { dealTier: 'good' });
    ok('a change of mind after that is a new request, not a check of the old one', p.btn.textContent === 'ACCEPT' && p.text('dealMsg') === '');
    p.answers.push({ status: 409, json: { error: 'This deal has already been accepted.', code: 'already_accepted' } });
    await p.submit();
    ok('…and if the first one did land, the page says so and stops', JSON.parse(p.sent[2]).tier === 'good' && /already been accepted/.test(p.text('dealMsg')) && p.btn.disabled === true && p.alerts.length === 0, p.text('dealMsg'));
    p = dealPage([{ status: 400, json: { error: 'A signature is required' } }]);
    p.ready(); await p.submit();
    ok('a refusal is shown on the page and not sent again', p.text('dealMsg') === 'A signature is required' && p.sent.length === 1 && (p.doc.getElementById('dealMsg').attrs.role === 'alert'));
  }
  {
    const p = dealPage([]);
    ok('what is still to do is said beside the button', /choose a package/.test(p.text('dealTodo')) && /sign/.test(p.text('dealTodo')) && p.doc.getElementById('dealTodo').attrs.role === 'status', p.text('dealTodo'));
    ok('packages are a group of choices, one of them reachable by Tab', p.group.attrs.role === 'radiogroup' && p.cards.map((c) => c.attrs.role + c.attrs.tabindex).join() === 'radio0,radio-1', p.cards.map((c) => c.attrs));
    p.cards[0].focus();
    let stopped = 0;
    p.group.on.keydown({ key: 'ArrowDown', preventDefault() { stopped++; } });
    ok('an arrow key moves and picks', stopped === 1 && p.cards[1].attrs['aria-checked'] === 'true' && p.doc.activeElement === p.cards[1]);
    p.draw(); const box = p.doc.getElementById('dealConsent'); box.checked = true; box.on.change();
    ok('nothing left to do: the line is empty and the button is on', p.text('dealTodo') === '' && p.btn.disabled === false);
  }

  console.log('\nF. the estimate page');
  const portalSrc = read('functions/portal.js');
  const s0 = portalSrc.indexOf('    const priced = portalPriced(est);', portalSrc.indexOf('exports.getEstimateForView'));
  const s1 = portalSrc.indexOf('res.status(200).json({ estimate: safeEstimate, company })', s0);
  const CER = require(path.join(FN, 'customer-estimate-rows.js'));
  const freq = (id) => require(id.charAt(0) === '.' ? path.join(FN, id) : id);
  const helper = (n) => new RegExp('function ' + n + '\\([^)]*\\) \\{[^\\n]*\\n').exec(portalSrc)[0];
  const view = (e, tokLead) => {
    const none = { get: async () => ({ exists: false, data: () => null }), collection: () => ({ get: async () => ({ docs: [] }) }) };
    const db = { doc: () => none, collection: () => ({ doc: () => none }) };
    return vm.runInNewContext('(async () => {\n' + helper('evLeadText') + portalSrc.slice(s0, s1) + '\nreturn { estimate: safeEstimate, company };\n})()', {
      db, token: 'T', tok: { leadId: 'L1', ownerUid: 'U1' }, tokLead: Object.assign({ companyId: 'co-x' }, tokLead), est: e, estSnap: { id: 'est1' }, PORTAL_NBD_OWNER_UID: require(path.join(FN, 'quick-quote-logic.js')).NBD_OWNER_UID, PORTAL_TIERS: ['economy', 'good', 'better', 'best', 'beyond'],
      logger: { warn() {} }, portalPriced: (x) => x, buildDisplayRows: CER.buildDisplayRows, buildDocLineItems: CER.buildDocLineItems, tierApplies: CER.tierApplies, minRoofNote: CER.minRoofNote, taxNote: CER.taxNote, packageAddOns: CER.packageAddOns, hasSignedPrice: CER.hasSignedPrice, KyLaw, JOBS: require(path.join(FN, 'jobs-logic.js')),
      safeDepositPlan: () => null, estimatePricePending: async () => false, estimatePageNextStep: async () => null, PF: { estimatePhotos: () => [] }, String, RegExp, Number, Array, Object, Set, require: freq });
  };
  const render = async (payload) => {
    const root = { _h: '', set innerHTML(v) { this._h = String(v); }, get innerHTML() { return this._h; }, addEventListener() {}, querySelector() { return null; } };
    const c = { document: { getElementById: (id) => (id === 'evRoot' ? root : null), title: '', documentElement: { style: { setProperty() {} } }, body: null, referrer: '' },
      location: { hostname: 'example.test', search: '?token=abcdefghij1234&estimateId=est1', origin: 'https://example.test' }, history: { length: 1, back() {} }, URLSearchParams, URL,
      setTimeout: () => 0, clearTimeout() {}, fetch: async () => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(payload)) }) };
    c.window = c;
    vm.runInNewContext(read('docs/pro/js/estimate-view.js'), c);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    return root.innerHTML;
  };
  {
    const perSq = { priceMode: 'per-sq', tier: 'better', grandTotal: 200, prices: { good: 100, better: 200 },
      rows: [{ desc: 'Tear off the old shingles', qty: '20 SQ', rate: '$55.00', total: 777 }, { desc: 'Drip edge', total: 88 }, { desc: 'Drip edge', total: 88 }, { desc: 'Base $12/SQ', total: 5 }] };
    const v = await view(perSq);
    const html = await render(v);
    ok('a per-square estimate lists what is included, by name', /What&#39;s included/.test(html) && /Tear off the old shingles/.test(html) && html.split('Drip edge').length === 2, html.slice(0, 1500));
    ok('…with no internal figure in the page or the answer', !/777|55\.00|\$12|20 SQ/.test(html + JSON.stringify(v)), v.estimate.included);
  }
  const QQ = require(path.join(FN, 'quick-quote-logic.js'));
  const quoteInput = { lines: [{ text: 'Replace the valley', cents: 300000 }], options: [{ text: 'Gutter guard', cents: 20000 }], taxOn: true, taxPct: 5, quoteDate: '2026-03-04', validThrough: '2026-03-20', intro: 'Thanks for having us out.' };
  {
    const rec = QQ.toEstimateRecord(QQ.buildModel(quoteInput));
    const pdf = QQ.renderHtml(QQ.buildModel(Object.assign(QQ.inputFromRecord(rec), {})));
    const html = await render(await view(rec, { companyId: QQ.NBD_OWNER_UID, address: '9 Elm St, Milford, OH 45150' }));
    const plain = html.replace(/&#39;/g, "'");
    for (const words of ['March 20, 2026', 'March 4, 2026', 'Thanks for having us out.', 'Sales tax (5%)', 'Gutter guard', 'Total with option', QQ.buildModel(quoteInput).terms.text]) {
      ok('the page and the PDF both say: ' + words.slice(0, 40), plain.includes(words) && pdf.includes(words), plain.slice(-900));
    }
    ok('same totals', plain.includes('$3,150') && pdf.includes('$3,150.00') && plain.includes('$3,360') && pdf.includes('$3,360.00'));
  }

  console.log('\nG. saving a Quick Quote again');
  {
    const src = read('docs/pro/js/quick-quote.js');
    const run = async (server, change) => {
      const db = kit.makeDb({ 'estimates/Q1': server });
      const toasts = [];
      const node = () => { const e = { style: {}, classList: { add() {} }, appendChild() {}, setAttribute() {}, addEventListener(k, f) { (this.on = this.on || {})[k] = f; }, set textContent(v) { this._t = v; }, get textContent() { return this._t; } }; made.push(e); return e; };
      const made = [];
      const ids = {};
      const c = { document: { createElement: node, getElementById: (id) => made.find((m) => m.id === id) || (ids[id] = ids[id] || null), body: { appendChild() {} }, activeElement: null }, location: { hostname: 'x' }, console,
        NBDQuickQuote: QQ, NBDTenantRules: { depositConfig: () => ({ CASH_DEPOSIT_PCT: 50 }) }, nbdModal: { open() {}, close() {} }, showToast: (m) => toasts.push(m), auth: { currentUser: { uid: 'U1' } }, db: {}, _customerId: 'L1', _currentLead: { firstName: 'Dana' }, _userClaims: { companyId: 'U1' },
        doc: (d, coll, id) => db.doc(coll + '/' + id), updateDoc: (ref, patch) => ref.update(patch), setDoc: (ref, d) => ref.set(d), serverTimestamp: () => 'now',
        setTimeout, NBDJurisdiction: KyLaw, collection: () => 'jobs', getDocs: async () => ({ forEach() {} }) };
      c.window = c;
      vm.runInNewContext(src, c);
      const atOpen = JSON.parse(JSON.stringify(Object.assign({ id: 'Q1' }, server)));
      await c.openQuickQuote(atOpen);
      if (change.whileOpen) await db.doc('estimates/Q1').set(change.whileOpen, { merge: true });
      if (change.price) { const p = made.find((m) => m.className === 'ui-input qq-price'); p.value = change.price; p.on.input(); }
      made.find((m) => m.id === 'qqSave').on.click();
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      return { doc: db._get('estimates/Q1'), toasts };
    };
    const base = QQ.toEstimateRecord(QQ.buildModel(quoteInput));
    const link = { url: 'https://buy.stripe.com/test', choice: 'deposit', amountCents: 157500, totalCents: 157500 };
    const paidDoc = Object.assign({}, base, { status: 'Deposit paid', leadId: 'L1', quickQuote: Object.assign({}, base.quickQuote, { paid: { paymentIntentId: 'pi_1', amountCents: 157500 }, paymentLink: link, sentTo: 'dana@example.test' }) });
    let r = await run(paidDoc, {});
    ok('a paid quote stays paid', r.doc.status === 'Deposit paid' && r.doc.quickQuote.paid && r.doc.quickQuote.paid.paymentIntentId === 'pi_1', r.toasts.concat(r.doc.status));
    ok('…with its send record and its card link', r.doc.quickQuote.sentTo === 'dana@example.test' && !!r.doc.quickQuote.paymentLink);
    r = await run(paidDoc, { price: '4000' });
    ok('a new price is saved, the payment kept, and the link for the old price goes', r.doc.quickQuote.baseTotalCents === 420000 && !!r.doc.quickQuote.paid && r.doc.quickQuote.paymentLink === null, r.doc.quickQuote);
    ok('…and the rep is told what was already paid', r.toasts.some((t) => /already paid \$1,575\.00/.test(t)), r.toasts);
    r = await run(Object.assign({}, base, { status: 'Sent', leadId: 'L1' }), { whileOpen: { status: 'Paid', quickQuote: { paid: { paymentIntentId: 'pi_2' } } } });
    ok('a payment that lands while the quote is open is not written over', r.doc.status === 'Paid' && r.doc.quickQuote.paid && r.doc.quickQuote.paid.paymentIntentId === 'pi_2', r.doc.status);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
