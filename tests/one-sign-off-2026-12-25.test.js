/**
 * tests/one-sign-off-2026-12-25.test.js
 *
 * WHY: NBD's messages went out under five names: "Joe from No Big Deal
 * Roofing", "Joe from No Big Deal Home Solutions", "Joe & the NBD team",
 * "The NBD Team" and "Owner & Operator" (template sweep, J-056). Now:
 *   texts   "Joe with No Big Deal Home Solutions" (the name the texts are
 *           registered under)
 *   emails  "Joe Deal" over "No Big Deal Home Solutions" ("Owner" came out on
 *           2026-12-30: Joe, "Take Owner out". Customer emails only: contracts,
 *           reports and the website keep their own titles.)
 * Another company's messages carry only what that company set.
 *
 * Run: node tests/one-sign-off-2026-12-25.test.js
 */
'use strict';
const path = require('path');
const { loadInVm, suite } = require('./lib/src-kit');
const { ok, section, done } = suite('ONE SIGN-OFF');
const FN = path.join(__dirname, '..', 'functions');
const TEXT = 'Joe with No Big Deal Home Solutions', NBD_UID = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const OLD = /Joe from No Big|the NBD team|The NBD Team|Owner (&|&amp;) Operator|(—|&mdash;) Joe(?=['<\\])/;
const lines = (h) => String(h).replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
const EMAIL = /Joe Deal\s*\n\s*No Big Deal Home Solutions/;

function page(uid, companyId, displayName) {
  const el = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false }, appendChild() {}, setAttribute() {}, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null });
  const out = { opened: [], sent: [], copied: [] };
  const win = { console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, encodeURIComponent, decodeURIComponent, URL, URLSearchParams, Promise,
    _user: { uid, displayName, email: 'someone@example.test' }, auth: { currentUser: { uid, displayName, email: 'someone@example.test' } }, _userClaims: { user_id: uid, companyId },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, location: { search: '', hostname: 'x', origin: 'https://x' }, navigator: { clipboard: { writeText: async (t) => { out.copied.push(t); } } },
    addEventListener() {}, removeEventListener() {}, showToast() {}, CustomEvent: function () {}, dispatchEvent() {},
    document: { addEventListener() {}, removeEventListener() {}, readyState: 'complete', createElement: el, head: el(), body: el(), documentElement: el(), getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    _leads: [{ id: 'L1', firstName: 'Jane', phone: '5135550100', email: 'a@example.com', referralCode: 'NBD-JANE1', customerId: 'NBD-0123' }], _googleReviewUrl: 'https://g.page/r/x/review',
    NBDComms: { sendSMS: async (m) => { out.sent.push(m.message); return { success: true }; }, sendEmail: async (m) => { out.sent.push(m.html); return { success: true }; } },
    setDoc() {}, doc() {}, addDoc: async () => ({}), collection() {}, updateDoc: async () => {}, serverTimestamp() {} };
  win.window = win;
  loadInVm(['docs/pro/js/company-profile.js', 'docs/pro/js/review-engine.js', 'docs/pro/js/email_system.js', 'docs/pro/js/estimate-followups.js'], win);
  return { W: win, out };
}

(async () => {
  section('NBD, in the CRM');
  const nbd = page(NBD_UID, NBD_UID, 'jonathandeal');
  ok('the company default is the text sign-off', nbd.W._brand().smsSignOff === TEXT, nbd.W._brand().smsSignOff);
  await nbd.W.ReviewEngine.sendReviewSMS('L1'); await nbd.W.ReviewEngine.sendReviewEmail('L1');
  ok('the review text', nbd.out.sent[0].includes("it's " + TEXT + '. Thank you'), nbd.out.sent[0]);
  ok('the review email', EMAIL.test(lines(nbd.out.sent[1])), lines(nbd.out.sent[1]).slice(-160));
  ok('stage emails, whatever name the login carries', nbd.W.emailSystem._repName() === 'Joe Deal', nbd.W.emailSystem._repName());
  ok('an estimate text', nbd.W.NBDEstimateFollowups.fromLine({ displayName: 'Joe Deal' }, 'No Big Deal') === TEXT);

  section('NBD\'s other rep, and other companies');
  ok('another NBD rep signs their own name', page('rep2', NBD_UID, 'Pat Rep').W.emailSystem._repName() === 'Pat Rep');
  const anon = page('rep3', NBD_UID, '').W.emailSystem._repName();
  ok('a login with no name never signs with its email address', anon === 'Joe Deal', anon);
  const oaks = page('oaks1', 'oaks1', 'Sam Oak');
  oaks.W._brand = oaks.W._msgBrand = () => ({ legalName: 'Oaks Roofing LLC', smsSignOff: '', contact: {} });
  await oaks.W.ReviewEngine.sendReviewSMS('L1'); await oaks.W.ReviewEngine.sendReviewEmail('L1');
  ok('another company\'s review text and email carry no Joe and no NBD', oaks.out.sent.length === 2 && !/Joe|No Big Deal(?! *\.)|NBD (?!-)/.test(oaks.out.sent.map(lines).join(' ').replace(/https:\S+/g, '')), oaks.out.sent.join('\n'));
  ok('its stage emails sign the rep, or the company', oaks.W.emailSystem._repName() === 'Sam Oak');

  const blank = page('blank1', 'blank1', '').W.emailSystem;
  ok('a company with no name typed and no rep name never signs as Joe (Lincoln, G-1)', blank._repName() === 'Your project team', blank._repName());
  const named = page('oaks1', 'oaks1', '');
  named.W._brand = named.W._msgBrand = () => ({ legalName: 'Oaks Roofing LLC', contact: {} });
  ok('a named company with no rep name signs its own', named.W.emailSystem._repName() === 'Oaks Roofing LLC Team', named.W.emailSystem._repName());

  section('The supplement letter');
  const maps = require('fs').readFileSync(path.join(__dirname, '..', 'docs/pro/js/maps-routing.js'), 'utf8');
  ok('says we reviewed our measurements, not that we took them on site (Lincoln, G-2)', maps.includes('After reviewing our own detailed measurements of the above property,') && !/conducting our own detailed field/.test(maps));

  section('What the server sends for NBD');
  const FR = require(path.join(FN, 'review-ask-auto-logic.js'));
  const m = FR.emailContent({ firstName: 'Jane' }, 'https://g.page/r/x/review');
  ok('automatic review email, both forms', EMAIL.test(m.text) && EMAIL.test(lines(m.html)));
  ok('automatic review text', FR.textBody({ firstName: 'Jane' }, 'https://g.page/r/x/review').includes("it's " + TEXT));
  const fs = require('fs');
  const files = ['lead-alert.js', 'lead-followup.js', 'estimate-email.js', 'funnel-recovery.js', 'storm-report-email.js', 'storm-tips-logic.js', 'guide-copy-logic.js', 'email-functions.js', 'review-ask-v2-logic.js'];
  const code = files.map((f) => [f, fs.readFileSync(path.join(FN, f), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '')]);
  ok('no old sign-off is left in any of them', code.every(([, s]) => !OLD.test(s)), code.filter(([, s]) => OLD.test(s)).map(([f, s]) => f + ': ' + OLD.exec(s)[0]).join(', '));
  const SIGN = /Joe Deal(<br>|\\n|',\s*')(<span[^>]*>)?No Big Deal Home Solutions/;
  ok('and each signs "Joe Deal" over the company name', code.every(([, s]) => SIGN.test(s)), code.filter(([, s]) => !SIGN.test(s)).map(([f]) => f).join(', '));
  // Every shipped script, not a list: a new email that brings "Owner" back fails here.
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : /\.js$/.test(e.name) ? [path.join(d, e.name)] : []));
  const back = [FN, path.join(__dirname, '..', 'docs/pro/js')].flatMap(walk).filter((f) => /Joe Deal\s*(,|—|–|-|·|<br>|\\n)\s*Owner\b/.test(fs.readFileSync(f, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, ''))).map((f) => path.basename(f));
  ok('no message in the server code or the CRM signs him as "Owner"', back.length === 0, back.join(', '));
  done();
})().catch((e) => { console.log('  ✗ crashed: ' + (e && e.stack)); process.exit(1); });
