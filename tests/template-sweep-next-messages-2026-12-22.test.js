#!/usr/bin/env node
/**
 * Template sweep, second pass on messages (2026-12-22). Each block runs the
 * real client or server code in plain node and reads the text a homeowner
 * would get. Made-up companies and customers, no network, nothing sent.
 *
 * Run: node tests/template-sweep-next-messages-2026-12-22.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const JS = 'docs/pro/js/';
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const FROM_NBD = /No Big Deal|\bNBD\b|\bJoe\b|859.?.?420|nobigdealwithjoedeal\.com\/r\b|cal\.com\/nobigdeal/;

let passed = 0;
let failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500) : '')); }
}
const eq = (label, got, want) => ok(label, got === want, { got, want });
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── A CRM page: a stub DOM and the real modules on top of it ─────────
function anything() {
  const f = function () {};
  return new Proxy(f, {
    get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : k === 'length' ? 0 : k === 'then' ? undefined : anything()),
    set: () => true, apply: () => anything(), construct: () => anything(),
  });
}
const LEADS = [
  { id: 'L1', firstName: 'Margaret', lastName: 'Testworth', address: '1420 Sample Ridge Rd, Testville, OH 45000', phone: '(513) 555-0142', email: 'm@customer.example', customerId: 'C-0042', referralCode: 'MARG-AB12', stage: 'new', estimateAmount: '14235' },
];
async function page(who, files) {
  // company-profile.js reads this device's saved copy first; the server read has no network here.
  const store = who.profile ? { ['nbd_company_profile_v1:' + who.uid]: JSON.stringify(who.profile) } : {};
  const out = { sms: [], email: [], opened: [], toasts: [], docs: {} };
  const W = {
    console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout: (f) => { void f; return 0; }, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    encodeURIComponent, decodeURIComponent, URL, Intl, Promise, Date, Math, JSON,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { userAgent: 'node', onLine: true, clipboard: { writeText: async (t) => { out.copied = t; } } },
    document: { getElementById: (id) => (who.dom && who.dom[id]) || null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: () => anything(), head: anything(), body: anything(), documentElement: anything(), readyState: 'complete' },
    location: { hostname: 'localhost', pathname: '/pro/dashboard', search: '', href: '' }, addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, CustomEvent: function () {}, MutationObserver: function () { return { observe() {}, disconnect() {} }; }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    open: (u) => { out.opened.push(String(u)); },
    showToast: (m) => { out.toasts.push(String(m)); },
    db: {}, doc: (db, c, id) => ({ path: c + '/' + id }),
    getDoc: async (r) => { const d = r.path === 'leads/L1' ? LEADS[0] : out.docs[r.path]; return { exists: () => !!d, data: () => d, metadata: {} }; },
    _leads: LEADS, _leadsLoaded: true, _currentRep: {},
    NBDComms: { sendSMS: async (a, b) => { out.sms.push(typeof a === 'object' ? a.message : b); return { success: false }; }, sendEmail: async (o) => { out.email.push(o); return { success: false }; } },
    NBDPhoneShare: { checkText: async () => ({ ok: true }) },
  };
  if (who.uid) {
    W._user = { uid: who.uid, displayName: who.rep || 'Pat Sample', email: 'rep@company.example' };
    W.auth = { currentUser: W._user };
    W._userClaims = { user_id: who.uid, companyId: who.uid, role: 'company_admin' };
  }
  W.window = W; W.self = W; W.globalThis = W;
  const ctx = vm.createContext(W);
  for (const f of ['company-profile.js', ...files]) vm.runInContext(read(JS + f), ctx, { filename: f });
  if (who.uid) await W._loadCompanyProfile();
  return { W, out, body: () => decodeURIComponent((out.opened.pop() || '').replace(/^.*?body=/, '')) };
}
const NBD_CO = { uid: NBD, profile: null, rep: 'Joe Deal' };
const OAKS = { uid: 'oaks1', profile: { brand: { legalName: 'Sample Oaks Roofing LLC', contact: { phone: '(513) 555-0100' } } } };
const UNNAMED = { uid: 'blank1', profile: { brand: { contact: { phone: '(513) 555-0199' } } } };

// ── 1. A company with no name set ────────────────────────────────────
test('no name set: the shared brand for messages', async () => {
  const u = (await page(UNNAMED, [])).W._msgBrand();
  ok('unnamed: no company name', ![u.legalName, u.displayName, u.smsSignOff, u.dbaName].some(Boolean), u);
  eq('unnamed: its own phone is kept', u.contact.phone, '(513) 555-0199');
  ok('unnamed: nothing else of NBD\'s contact', Object.keys(u.contact).join() === 'phone', u.contact);
  const n = (await page(NBD_CO, [])).W;
  ok('NBD gets the same brand object as before', n._msgBrand() === n._brand());
  const pre = (await page({}, [])).W;
  ok('nobody signed in yet: as before', pre._msgBrand() === pre._brand());
  const o = (await page(OAKS, [])).W;
  eq('a named company keeps its name', o._msgBrand().legalName, 'Sample Oaks Roofing LLC');
  // A rep of NBD whose claims have not loaded must not lose NBD's name.
  const w = (await page(NBD_CO, [])).W; w._userClaims = undefined; w._user.uid = 'nbd-rep-2';
  eq('claims not loaded yet: as before', w._msgBrand().legalName, 'No Big Deal Home Solutions');
});

test('no name set: review ask and referral text', async () => {
  const F = ['review-engine.js'];
  const send = async (who, link) => {
    const p = await page(who, F);
    if (link) p.out.docs['users/' + who.uid] = { googleReviewUrl: link };
    await p.W.ReviewEngine.sendReviewSMS('L1'); await p.W.ReviewEngine.sendReviewEmail('L1'); await p.W.ReviewEngine.sendReferralSMS('L1');
    return p.out;
  };
  const u = await send(UNNAMED, 'https://g.page/r/sample');
  const all = JSON.stringify([u.sms, u.email]).replace(/nobigdealwithjoedeal\.com\/pro\/refer/g, '');
  ok('unnamed: nothing of NBD in any of the three', u.sms.length === 2 && u.email.length === 1 && !FROM_NBD.test(all), all);
  ok('unnamed text reads whole', /^Hi Margaret, thank you for choosing us\. Would you/.test(u.sms[0]) && /Reply STOP to opt out\.$/.test(u.sms[0]), u.sms[0]);
  eq('unnamed email subject', u.email[0].subject, 'How did we do?');
  ok('unnamed referral text', /, thanks for choosing us\. Share your code/.test(u.sms[1]), u.sms[1]);
  const none = await send(UNNAMED);
  ok('unnamed with no review link: nothing goes out, the rep is told', none.sms.length === 1 && none.email.length === 0 && none.toasts.includes('Add your Google review link in Settings first'), none);
  const n = await send(NBD_CO);
  ok('NBD text: who it is from, and the /r review link', /it's Joe with No Big Deal Home Solutions\. Thank you/.test(n.sms[0]) && /nobigdealwithjoedeal\.com\/r /.test(n.sms[0]), n.sms[0]);
  eq('NBD subject unchanged', n.email[0].subject, 'How did we do? — No Big Deal Home Solutions');
});

test('no name set: every stage email', async () => {
  const run = async (who) => {
    const p = await page(who, ['email_system.js']);
    const ES = p.W.emailSystem; const list = [];
    for (const st of [...Object.keys(ES.stageTemplates), 'no-such-stage']) { LEADS[0].stage = st; const r = await ES.buildStageEmail('L1'); list.push(r.subject + '\n' + r.body); }
    LEADS[0].stage = 'new';
    for (const k of Object.keys(ES.templates)) { const r = ES.populateTemplate(k, { customerName: 'Margaret' }); list.push(r.subject + '\n' + r.body); }
    return list;
  };
  const u = await run(UNNAMED);
  ok(`unnamed: NBD in none of ${u.length} emails`, !u.some((t) => FROM_NBD.test(t)), u.find((t) => FROM_NBD.test(t)));
  ok('unnamed: no hole where the name was', !u.some((t) => /(?:from|—|trusting|[Cc]hoosing) *(?:[.!\n]|for\b)/.test(t) || /\{company/.test(t)), u.find((t) => /(?:from|—|trusting|[Cc]hoosing) *(?:[.!\n]|for\b)/.test(t)));
  ok('unnamed: signed by the rep with the company\'s own phone', u.every((t) => /Pat Sample\n\(513\) 555-0199/.test(t)));
  const n = await run(NBD_CO);
  ok('NBD: every email still names it', n.every((t) => /No Big Deal Home Solutions\n\(859\) 420-7382/.test(t)));
  const o = await run(OAKS);
  ok('named company: every email still names it', o.every((t) => /Sample Oaks Roofing LLC\n\(513\) 555-0100/.test(t)) && !o.some((t) => FROM_NBD.test(t)));
});

test('no name set: booking and follow-up texts', async () => {
  const F = ['booking-events.js', 'crm-portal-bridge.js'];
  const u = await page(UNNAMED, F);
  await u.W.sendBookingSMS('L1', '5135550142', 'Margaret');
  ok('unnamed, no calendar: never NBD\'s booking link', u.out.opened.length === 0 && u.W.NBDBooking.options().length === 0, u.out);
  u.W.localStorage.setItem('nbd_cal_settings', '{"username":"sampleroofer"}');
  await u.W.sendBookingSMS('L1', '5135550142', 'Margaret');
  eq('unnamed booking text', u.body(), "Hey Margaret! I'd love to set up a free roof inspection at your convenience. Pick a time that works for you here: https://cal.com/sampleroofer/roof-inspection");
  await u.W.sendFollowUpSMS('L1');
  const f = u.body(); ok('unnamed follow-up text', /^Hi Margaret\. Just following up/.test(f) && !FROM_NBD.test(f), f);
  const n = await page(NBD_CO, F);
  await n.W.sendBookingSMS('L1', '5135550142', 'Margaret');
  eq('NBD booking text says Free Roof Check (J-111)', n.body(), "Hey Margaret, this is Joe with No Big Deal Home Solutions! I'd love to set up a Free Roof Check at your convenience. Pick a time that works for you here: https://cal.com/nobigdeal/roof-inspection");
  ok('NBD keeps its whole calendar', n.W.NBDBooking.options().length === 7);
});

test('no name set: portal texts, reminders, door knocks, on my way', async () => {
  const run = async (who) => {
    const p = await page(who, ['templates-library.js', 'schedule-window.js', 'production-logic.js', 'invoice-reminder.js', 'd2d-tracker-core-2026b.js', 'next-stop.js']);
    const TL = p.W.TemplatesLibrary; const t = {};
    const url = 'https://portal.example/x';
    t.portalSms = TL.smsFooter(TL.apply(TL.list('sms')[0], { lead: LEADS[0], url }).body);
    t.portalEmail = TL.emailFooter(TL.apply(TL.list('email')[0], { lead: LEADS[0], url }).body);
    p.W._D2DState.fillTemplate && (t.knock = p.W._D2DState.fillTemplate('{rep} from {company}', { rep: 'Pat' }));
    return t;
  };
  const u = await run(UNNAMED);
  ok('unnamed: NBD in none of them', !FROM_NBD.test(JSON.stringify(u)), u);
  ok('unnamed portal email: signed by the rep', /— Pat Sample\n\n\(513\) 555-0199$/.test(u.portalEmail), u.portalEmail);
  eq('unnamed door knock', u.knock, 'Pat from our team');
  const n = await run(NBD_CO);
  ok('NBD portal text signed Joe\'s way (J-097), email unchanged', / Joe Deal \/ No Big Deal Home Solutions\. Reply STOP/.test(n.portalSms) && /— No Big Deal Home Solutions\n\nNo Big Deal Home Solutions\n\(859\) 420-7382/.test(n.portalEmail), n);
  eq('NBD door knock unchanged', n.knock, 'Pat from No Big Deal Home Solutions');
  const o = await run(OAKS);
  ok('named company, rep profile not loaded: its own name', /— Sample Oaks Roofing LLC\n/.test(o.portalEmail), o.portalEmail);
});

// The customer page's booking block, run on its own (the page is one ES module).
async function customerBooking(who, lead, kind) {
  const els = {}; ['smsBookingLink', 'smsBookingLabel', 'copyBookingBtn', 'bookingKindSelect'].forEach((id) => { els[id] = { style: {}, addEventListener() {}, appendChild() {} }; });
  const p = await page(Object.assign({ dom: els }, who), ['booking-events.js']);
  if (who !== NBD_CO) p.W._currentRep = { calcomUsername: 'sampleroofer', calcomEventSlugs: { interior: 'drywall', inspection: 'roof' } };
  const src = read(JS + 'customer-bootstrap.module.js');
  const a = src.indexOf("    const stageKey = String(stage || '').toLowerCase();\n    const bookingClosed");
  const b = src.indexOf('    // Populate info\n', a);
  p.W.__lead = lead;
  vm.runInContext('(() => { const lead = window.__lead, stage = lead.stage;\n' + src.slice(a, b).replace('applyBookingKind(initialKind);', "applyBookingKind(window.__kind || initialKind);") + '\n})()', Object.assign(p.W, { __kind: kind }));
  const ui = read(JS + 'customer-tasks-ui.js');
  const c = ui.indexOf('window.copyBookingLink = function');
  vm.runInContext(ui.slice(c, ui.indexOf('\n};\n', c) + 4), p.W);
  p.W.copyBookingLink();
  return { text: decodeURIComponent(String(els.smsBookingLink.href || '').replace(/^.*?body=/, '')), copied: p.out.copied };
}
const LEAD = { firstName: 'Margaret', phone: '5135550142', stage: 'New' };
test('no name set: the customer page booking text', async () => {
  const u = await customerBooking(UNNAMED, LEAD, 'inspection');
  eq('unnamed: text', u.text, "Hey Margaret! I'd love to set up a free roof inspection at your convenience. Pick a time that works for you here: https://cal.com/sampleroofer/roof");
  eq('unnamed: the copied message is the same', u.copied, u.text);
  const n = await customerBooking(NBD_CO, LEAD, 'inspection');
  ok('NBD says Free Roof Check, both ways', /^Hey Margaret, this is Joe with No Big Deal Home Solutions! I'd love to set up a Free Roof Check/.test(n.text) && n.copied === n.text, n);
});

test('no name set: the secure link notice (server)', async () => {
  let profile = {};
  const src = read('functions/estimate-send.js');
  const a = src.indexOf('  // Another tenant\'s customers see THEIR name');
  const b = src.indexOf('  const { token, expiresAt } =', a);
  const run = async (key, prof, claims) => {
    profile = prof; const extra = {};
    await new Function('require', 'db', 'lead', 'uid', 'request', 'extra', 'return (async () => {' + src.slice(a, b) + '})()')(
      (m) => require(path.join(ROOT, 'functions', m)), { doc: () => ({ get: async () => ({ exists: true, data: () => profile }) }) }, { companyId: key }, 'u1', { auth: { token: claims } }, extra);
    return require(path.join(ROOT, 'functions/doc-link-logic.js')).trackingNotice({ brand: extra.noticeBrand, rep: extra.noticeRep, neutral: extra.noticeNeutral === true, expiresAtMs: 1.8e12 });
  };
  const u = await run('blank1', {}, { companyId: 'blank1', name: 'Pat Sample' });
  ok('unnamed: no company name, the rep\'s own first name (Lincoln\'s neutral notice, 2026-12-26)', /private link to your estimate\. It's tracked: Pat can see/.test(u), u);
  ok('NBD wording unchanged', /from No Big Deal\. It's tracked: Joe can see/.test(await run(NBD, {}, { companyId: NBD, name: 'Joe Deal' })));
  ok('an NBD rep on a lead with no company id: unchanged', /from No Big Deal\. /.test(await run('rep-uid', {}, { companyId: NBD, name: 'Sam Rep' })));
  ok('named company unchanged', /from Sample Oaks Roofing LLC\. It's tracked: Pat/.test(await run('oaks1', OAKS.profile, { companyId: 'oaks1', name: 'Pat Sample' })));
});

// ── 2. Storm report email with no storms ─────────────────────────────
test('storm report email: nothing found at the address', async () => {
  const S = require(path.join(ROOT, 'functions/storm-report-email.js'))._test;
  const make = (story) => S.EMAIL_HTML({ firstName: 'Margaret', address: 'ZIP 45000', summary: S.summaryLine(story), gust: null, postalAddress: '', quiet: S.noStorms(story) }).replace(/<style>[\s\S]*?<\/style>/, '');
  const zero = make('ROOF CHECK | 0 events/5yr (0 hail, 0 wind, 0 tornado, max 0″) | roof age: 10 | signs: none');
  ok('no "storms like these", insurance, insurer, adjuster or claim', !/storms like these|insur|adjuster|\bclaim\b/i.test(zero), zero.slice(zero.indexOf('<div class="content">'), 1800));
  ok('says what was found, in the page\'s own words', /No hail, wind or tornado reports found near this address/.test(zero) && /That doesn't rule out damage\./.test(zero) && !/0 events/.test(zero));
  ok('no offer of a storm map with nothing on it', !/event-by-event/.test(zero));
  ok('still offers the free look', /it's free: I'll come out, get on the roof, and document any damage\. You'll get my photos and a written repair estimate\. No obligation\./.test(zero));
  const some = make('ROOF CHECK | 12 events/5yr (4 hail, 8 wind, 0 tornado, max 1.25″) | roof age: 10 | signs: none');
  ok('with storms: the damage may not show from the ground, and nothing about what insurance covers', /12 events\/5yr/.test(some) && /usually isn't visible from the ground/.test(some) && !/meant to cover|homeowners insurance/i.test(some) && /share with your insurer if you decide to file a claim/.test(some) && /event-by-event breakdown/.test(some));
  ok('an unreadable summary is not "no storms"', S.noStorms('something else') === false && S.noStorms('') === false);
});

// ── 3. Door knock with no address ────────────────────────────────────
test('door knock with no address', async () => {
  const p = await page(OAKS, ['d2d-tracker-core-2026b.js']);
  const D = p.W._D2DState;
  const send = (k) => { D.sendFollowUpSMS ? D.sendFollowUpSMS(k, 'not_home') : p.W.D2DCore.sendFollowUpSMS(k, 'not_home'); return p.out.sms.pop(); };
  const none = send({ id: 'k', phone: '5135550142', smsConsent: true });
  ok('"I stopped by today", one space', /I stopped by today but missed you\./.test(none) && !/ {2}/.test(none), none);
  const has = send({ id: 'k', phone: '5135550142', smsConsent: true, address: '1420 Sample Ridge Rd' });
  ok('with an address it is unchanged', /I stopped by 1420 Sample Ridge Rd today but missed you\./.test(has), has);
});

// ── 4. Every visit type asks for itself ──────────────────────────────
test('interior estimate link', async () => {
  const lead = Object.assign({}, LEAD, { damageType: 'Drywall ceiling' });
  const r = await customerBooking(NBD_CO, lead, '');
  eq('interior lead: the text asks for an interior estimate', r.text, "Hey Margaret, this is Joe with No Big Deal Home Solutions! I'd love to get you an interior repair estimate at your convenience. Pick a time that works for you here: https://cal.com/nobigdeal/interior-repair-estimate");
  const p = await page(NBD_CO, ['booking-events.js']);
  for (const k of p.W.NBDBooking.KINDS.filter((x) => !/inspection|lexington/.test(x.kind))) {
    const t = (await customerBooking(NBD_CO, LEAD, k.kind)).text;
    ok(k.kind + ' is not texted as a roof inspection', t.indexOf(k.slug) !== -1 && !/free roof inspection/.test(t), t);
  }
});

// ── 5. "Booked" email names the visit that was booked ────────────────
test('Cal.com booking draft', async () => {
  const P = require(path.join(ROOT, 'functions/portal-moments.js'))._internal;
  const now = Date.UTC(2026, 11, 22, 17);
  const subj = (title) => {
    const m = P.momentFromAppointment({ source: 'calcom', status: 'booked', leadId: 'L1', bookingId: 'b1', title, startTime: { toMillis: () => now + 1e6 } }, now);
    return P.buildMomentEmail(m.moment, { first: 'Margaret', url: 'https://x.example', inspection: m.inspection }).subject;
  };
  eq('a roof visit gets the roof visit subject', subj('Free Roof Inspection between Joe Deal and Margaret'), 'Your Roof Check is booked: here is your project page');
  eq('and so does one named Free Roof Check', subj('Free Roof Check between Joe Deal and Margaret'), 'Your Roof Check is booked: here is your project page');
  for (const t of ['15-Minute Question Call between Joe Deal and Margaret', 'Estimate Walkthrough between Joe Deal and Margaret', 'Interior Repair Estimate between Joe Deal and Margaret', undefined]) {
    eq(String(t).split(' between')[0], subj(t), 'Your appointment is booked: here is your project page');
  }
});

// ── 6. The pipeline report counts every lead ─────────────────────────
test('pipeline report funnel', async () => {
  const p = await page(OAKS, []);
  const W = p.W;
  const S = await import('file://' + path.join(ROOT, JS + 'crm-stages.js'));
  Object.assign(W, { STAGE_META: Object.assign({}, S.STAGE_META, { custom_gate: { label: 'Gate Check' } }), normalizeStage: S.normalizeStage, stageLabel: (k) => (W.STAGE_META[k] || {}).label || k, stageRole: S.stageRole });
  let html = '';
  W.NBDDocViewer = { open: (o) => { html = o.html; } };
  const stages = ['new', 'contacted', 'adjuster_meeting_scheduled', 'scope_received', 'estimate_sent_cash', 'permit_pulled', 'crew_scheduled', 'invoiced', 'contract_signed', 'install_complete', 'closed', 'lost', 'custom_gate', 'Install Complete'];
  const at = new Date(Date.now() - 5 * 864e5);
  W._leads = stages.map((s, i) => ({ id: 'P' + i, firstName: 'C' + i, stage: s, _stageKey: s === 'Install Complete' ? 'install_complete' : s, jobValue: 1000, createdAt: at, updatedAt: at }));
  W._knocks = []; W._estimates = []; W.NBDRevenue = undefined;
  W.collection = () => ({}); W.query = () => ({}); W.where = () => ({}); W.getDocs = async () => ({ empty: true, docs: [], forEach() {} }); W.addDoc = async () => ({ id: 'r' }); W.serverTimestamp = () => new Date();
  vm.runInContext(read(JS + 'rep-report-generator.js'), W);
  await W.NBDReports.generate('pipeline-health', {});
  const bars = [...html.matchAll(/class="funnel-bar"[^>]*>([^<]*)</g)].map((m) => m[1]);
  const total = bars.reduce((n, b) => n + Number(b.split(': ').pop()), 0);
  eq('the bars add up to every lead', total, stages.length);
  eq('rows, in pipeline order', bars.join(' | '), 'New Leads: 1 | Contacted: 1 | Adjuster Mtg: 1 | Scope Received: 1 | Estimate Sent: 1 | Contract Signed: 1 | Permit: 1 | Crew Scheduled: 1 | Invoiced: 1 | Closed Won: 3 | Gate Check: 1 | Lost: 1');
  ok('the headline count agrees', new RegExp('>' + stages.length + ' active leads<').test(html), (html.match(/>\d+ active leads</) || [])[0]);
});

// ── 7. A held Ohio balance is not overdue ────────────────────────────
test('held Ohio balance', async () => {
  const now = new Date('2026-12-22T15:00:00Z');
  const inv = { id: 'i1', leadId: 'L1', status: 'partial', total: 32000, amountPaid: 3200, balanceDue: 28800, depositAmount: 3200, depositPaid: true, milestoneAmount: 12800, ohioHold: true, milestoneReleased: false, dueDate: '2026-11-20' };
  for (const f of ['docs/pro/js/ky-insurance-law.js', 'functions/ky-insurance-law.js']) {
    const K = require(path.join(ROOT, f));
    const o = (x) => { const r = K.invoiceOverdue(Object.assign({}, inv, x), null, now, 'America/New_York'); return r.overdue + ' ' + r.days; };
    eq(f + ': held, deposit in', o({}), 'false 0');
    eq('  deposit still unpaid past its date', o({ depositPaid: false, amountPaid: 0 }), 'true 32');
    eq('  released today', o({ milestoneReleased: true, milestoneReleasedAt: now }), 'false 0');
    eq('  released 10 days ago', o({ milestoneReleased: true, milestoneReleasedAt: new Date('2026-12-12T15:00:00Z') }), 'true 10');
    eq('  an invoice with no hold', o({ ohioHold: false }), 'true 32');
  }
  const p = await page({}, ['ky-insurance-law.js', 'money-dashboard.js']);
  const r = p.W.MoneyDashboard.computePnL({ invoices: [inv], expenses: [], leads: [{ id: 'L1', firstName: 'Margaret', stage: 'crew_scheduled' }], suppliers: [], year: 2026, now, timeZone: 'America/New_York' });
  ok('Collections: listed as not yet due, still counted as owed', r.collectionsQueue.length === 1 && r.collectionsQueue[0].bucket === 'current' && r.agingCents.d31_60 === 0 && r.agingCents.current === 2880000, r.collectionsQueue);
  const d = require(path.join(ROOT, 'functions/invoice-overdue-logic.js')).decideOverdue(inv, { id: 'L1' }, now.getTime(), 'America/New_York');
  ok('the server makes no "Invoice overdue" task', d.due === false && d.reason === 'not_yet', d);
});

// ── 8. Who signs a Quick Quote ───────────────────────────────────────
test('Quick Quote signature line', async () => {
  const profile = (brand) => ({ brand: Object.assign({ name: 'Sample Oaks Roofing LLC', contact: {} }, brand) });
  for (const f of [JS + 'quick-quote-logic.js', 'functions/quick-quote-logic.js']) {
    const Q = require(path.join(ROOT, f));
    const paper = (co) => Q.renderHtml(Q.buildModel({ company: co, lines: [{ text: 'Replace pipe boot', price: '250' }], lead: { firstName: 'Margaret' } }));
    const sig = (h) => (h.match(/Customer signature[\s\S]*?class="sig"><div>([^<]*)</) || [])[1];
    const n = paper(Q.companyFor(NBD));
    eq(f + ': NBD', sig(n), 'by Jonathan Deal, Managing Member, No Big Deal Solutions LLC');
    ok('  no "Owner" anywhere on NBD\'s paper', !/\bOwner\b/.test(n), n.match(/.{30}\bOwner\b.{10}/));
    const set = Q.companyFor('oaks1', profile({ signerName: 'Sam Oak', signerTitle: 'President' }));
    eq('  a company with its own signer', sig(paper(set)), 'by Sam Oak, President, Sample Oaks Roofing LLC');
    eq('  a company with none set', sig(paper(Q.companyFor('oaks1', profile({})))), 'Sample Oaks Roofing LLC');
    ok('  the covering email is unchanged', /\nJoe Deal, Owner\nNo Big Deal Solutions LLC\n/.test(Q.buildEmail(Q.buildModel({ company: Q.companyFor(NBD), lines: [{ text: 'x', price: '250' }] })).text));
  }
});

// ── 9. An unfilled blank never sends ─────────────────────────────────
test('unfilled [brackets]', async () => {
  const p = await page(NBD_CO, []);
  const posts = [];
  p.W.fetch = async (u, o) => { posts.push(o.body); return { ok: true, status: 200, json: async () => ({ success: true, id: 'x' }), text: async () => '{}' }; };
  p.W._user.getIdToken = async () => 't'; p.W.AbortController = AbortController;
  vm.runInContext(read(JS + 'nbd-comms.js'), p.W);
  const C = p.W.NBDComms;
  const mail = (body, html) => C.sendEmail({ to: 'm@customer.example', subject: 'Your claim', body, html, leadId: 'L1' });
  for (const b of ['Your claim number is: [pending]', 'Click here: [link will be sent separately]', 'A homeowner in [their town] with a project like yours']) {
    const r = await mail(b);
    ok('email held: ' + b, r.success === false && r.mode === 'platform' && posts.length === 0 && p.out.opened.length === 0, r);
  }
  const t = await C.sendSMS({ to: '5135550142', message: 'We just finished [what the job was] near you.', leadId: 'L1' });
  ok('text held, and the rep is told', t.success === false && posts.length === 0 && p.out.toasts.pop() === 'Fill in the parts in [brackets] first.', t);
  ok('a filled email goes', (await mail('Your claim number is: 35-123')).success === true && posts.length === 1);
  ok('a product name in brackets goes', (await mail('Shingles: [GAF HDZ], tarp [24x10]')).success === true && posts.length === 2);
});

(async () => {
  for (const [name, fn] of tests) {
    console.log('\n' + name);
    try { await fn(); } catch (e) { ok(name + ' ran', false, e && e.stack); }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
