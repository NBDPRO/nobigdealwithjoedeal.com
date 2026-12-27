/**
 * tests/shorter-texts-2026-12-25.test.js
 *
 * WHY: the review text was 569 characters with a long dash in it, and one such
 * character makes the carrier bill in 70-character pieces instead of 160: it
 * went out as 9 texts (template sweep, J-056). The review and referral texts
 * are short now, and every text the server sends carries plain characters.
 *
 *   1. WORDS   what the review and referral texts say, and their billed length
 *   2. SENDER  guardTwilio (every customer text) sends plain characters
 *   3. LOOKUP  "did it go?" still finds a text whose record has the plain form
 *
 * Run: node tests/shorter-texts-2026-12-25.test.js
 */
'use strict';
const path = require('path');
const { loadInVm, read, sliceFn, suite } = require('./lib/src-kit');
const { ok, section, done } = suite('SHORTER TEXTS');

// Billed parts: plain (GSM-7) 160 for one, 153 each for more; anything else 70 / 67.
const GSM = new Set('@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà');
const EXT = new Set('^{}\\[~]|€');
function parts(t) {
  let n = 0;
  for (const c of t) { if (GSM.has(c)) n++; else if (EXT.has(c)) n += 2; else return t.length <= 70 ? 1 : Math.ceil(t.length / 67); }
  return n <= 160 ? 1 : Math.ceil(n / 153);
}
const LINK = 'https://g.page/r/CabcdefghijklmnEBM/review';
const NBD = { legalName: 'No Big Deal Home Solutions', smsSignOff: 'Joe with No Big Deal Home Solutions', contact: { phone: '(859) 420-7382' }, integrations: { reviewUrl: LINK } };
const OAKS = { legalName: 'Oaks Roofing LLC', smsSignOff: '', notPlatform: true, contact: { phone: '(513) 555-0100' }, integrations: { reviewUrl: LINK } };
const BLANK = { legalName: '', smsSignOff: '', notPlatform: true, contact: {}, integrations: { reviewUrl: LINK } };

function engine(brand) {
  const sent = [];
  const win = { _leads: [{ id: 'L1', firstName: 'Jane', lastName: 'Doe', phone: '5135550100', email: 'a@example.com', referralCode: 'NBD-JANE1', customerId: 'NBD-0123' }],
    _googleReviewUrl: LINK, _brand: () => brand, showToast() {}, addEventListener() {}, setDoc() {}, doc() {}, addDoc: async () => ({}), collection() {}, updateDoc: async () => {}, serverTimestamp() {},
    NBDComms: { sendSMS: async (m) => { sent.push(m); return { success: true }; }, sendEmail: async (m) => { sent.push(m); return { success: true }; } } };
  const ctx = loadInVm('docs/pro/js/review-engine.js', { window: win, document: { addEventListener() {}, readyState: 'loading' }, localStorage: { getItem: () => null, setItem() {} }, setTimeout: () => 0, setInterval: () => 0 });
  return { R: (ctx.window || win).ReviewEngine, sent };
}

(async () => {
  section('1. The words');
  const say = async (brand, fn) => { const e = engine(brand); await e.R[fn]('L1'); return (e.sent[0] || {}).message || ''; };
  const rv = await say(NBD, 'sendReviewSMS'), ref = await say(NBD, 'sendReferralSMS');
  ok('the review text names the sender, carries the review link once, their referral link and the opt-out', /refer\.html\?ref=NBD-0123&code=NBD-JANE1 /.test(rv) && rv.startsWith('Hi Jane, it\'s Joe') && rv.split(LINK).length === 2 && rv.endsWith('Reply STOP to opt out.') && !/town/.test(rv), rv);
  ok('it is billed as 2 texts at most', parts(rv) <= 2, parts(rv) + ' ' + rv);
  ok('the referral text keeps the code and the opt-out, and is 1 text', /NBD-JANE1/.test(ref) && ref.endsWith('Reply STOP to opt out.') && parts(ref) === 1, parts(ref) + ' ' + ref);
  const o = await say(OAKS, 'sendReviewSMS'), b = await say(BLANK, 'sendReviewSMS');
  ok('another company\'s texts name that company, never NBD or Joe', /it's Oaks Roofing LLC\. Thank you/.test(o) && !/Joe|No Big Deal/.test(o + (await say(OAKS, 'sendReferralSMS'))) && parts(o) <= 2, o);
  ok('a company with no name set reads as a sentence', b.startsWith('Hi Jane, thank you for choosing us.') && !/Joe|No Big Deal/.test(b), b);
  const e = engine(NBD); await e.R.sendReviewEmail('L1');
  ok('the review email keeps the town tip and the customer\'s own referral link', /mention your town/.test(e.sent[0].html) && /refer\.html\?ref=/.test(e.sent[0].html), e.sent[0].html);

  section('2. Every text the server sends');
  const MC = require(path.join(__dirname, '..', 'functions/messaging-controls.js'));
  const OLD = 'Hi Jane — it’s Joe. “Thanks” for the work… See you 8–10, José 👍';
  ok('dashes, curly quotes and dots become plain; accents and emoji stay', MC.plainSms(OLD) === 'Hi Jane - it\'s Joe. "Thanks" for the work... See you 8-10, José 👍', MC.plainSms(OLD));
  ok('plain words are untouched, and nothing is not "null"', MC.plainSms(rv) === rv && MC.plainSms(null) === '');
  const out = [];
  const snap = (d) => ({ exists: !!d, data: () => d, get: (k) => (d || {})[k] });
  const db = { doc: () => ({ get: async () => snap({ customerSendsEnabled: true, smsEnabled: true, canary: false }) }), collection: () => ({ doc: () => ({ get: async () => snap(null) }) }) };
  await MC.guardTwilio(db, { messages: { create: async (m) => { out.push(m); return { sid: 'SM1' }; } } }, { sendWindow: 'exempt:manual', companyProfile: null })
    .messages.create({ to: '+15135550100', from: '+18590000000', body: 'We start tomorrow — it’s a go' }).catch((err) => out.push({ err: err.message }));
  await MC.guardTwilio(db, { messages: { create: async (m) => { out.push(m); return { sid: 'SM2' }; } } }, { sendWindow: 'exempt:transactional', companyProfile: null, exactText: true })
    .messages.create({ to: '+15135550100', from: '+18590000000', body: 'Jane — got your request' }).catch((err) => out.push({ err: err.message }));
  ok('a text registered word for word with the carrier goes as written', out.length === 2 && out[1].body === 'Jane — got your request', JSON.stringify(out));
  ok('what reaches the carrier is the plain form', out.length === 2 && out[0].body === 'We start tomorrow - it\'s a go', JSON.stringify(out));

  section('3. "Did it go?" after a lost answer');
  const find = new Function('MessagingControls', 'return (' + sliceFn(read('functions/sms-functions.js'), 'findTwilioMessage') + ')')(MC);
  const client = (body) => ({ messages: { list: async () => [{ sid: 'SM9', status: 'sent', body, dateCreated: new Date() }] } });
  const q = { to: 'x', from: 'y', sinceMs: Date.now() - 60000, body: 'We start tomorrow — it’s a go' };
  ok('the carrier\'s plain copy matches the draft with dashes in it', ((await find(client('We start tomorrow - it\'s a go'), q)) || {}).sid === 'SM9');
  ok('a different text does not match', (await find(client('Something else'), q)) === null);
  done();
})().catch((e) => { console.log('  ✗ crashed: ' + (e && e.stack)); process.exit(1); });
