/**
 * tests/crm-master-fix-g4-2026-12-14.test.js — CRM master fix list, group 4,
 * CRM-028: "any SMS/email needs a preview and confirm step; nothing sends
 * automatically".
 *
 * PortalLinkHelpers.smsForLead / emailForLead send the portal link through
 * NBDComms (Twilio / Resend) at once. With 0 or 1 templates the rep never saw
 * the words, so the Smart follow-up briefing's SMS / Email buttons and the
 * command palette sent on one tap. They now show who it goes to and the exact
 * words first, and send only on an explicit yes. The sms: / mailto: handoff
 * opens the rep's own app, so it asks nothing.
 *
 * Runs the real docs/pro/js/portal-link-helpers.js in a vm (fake numbers and
 * addresses only). Run: node tests/crm-master-fix-g4-2026-12-14.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('CRM MASTER FIX G4 — portal link texts and emails ask first (CRM-028, 2026-12-14)');
const { ok, section } = T;

const PLH = K.read('docs/pro/js/portal-link-helpers.js');
const LEAD = { id: 'lead-1', firstName: 'Sam', lastName: 'Rivera', phone: '(513) 555-0100', email: 'sam@example.test', stage: 'estimate' };

function load(opts) {
  const o = opts || {};
  const sms = [], email = [], toasts = [], asked = [];
  const win = {
    console: { log() {}, warn() {}, error() {}, info() {} },
    URL, Date, JSON, Math, Promise, Object, Array, String, Set, Map, Error, encodeURIComponent, setTimeout,
    _leads: [Object.assign({}, LEAD)],
    _mintPortalUrl: async () => 'https://example.test/pro/portal.html?token=TOK',
    showToast: (m, k) => { toasts.push([k, String(m)]); },
    db: null, doc: () => ({}), updateDoc: async () => {},
    addEventListener() {}, dispatchEvent: () => true,
    location: { href: '' },
    document: { getElementById: () => null, querySelector: () => null, addEventListener() {}, createElement: () => ({ style: {} }) },
    navigator: {},
  };
  if (o.comms !== false) {
    win.NBDComms = {
      sendSMS: async (a) => { sms.push(a); return { success: true, mode: 'platform' }; },
      sendEmail: async (a) => { email.push(a); return { success: true, mode: 'platform' }; },
    };
  }
  if (o.nbdConfirm) win.nbdConfirm = (m) => { asked.push(m); return o.nbdConfirm(m); };
  if (o.confirm) win.confirm = (m) => { asked.push(m); return o.confirm(m); };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(PLH, win, { filename: 'portal-link-helpers.js' });
  return { win, sms, email, toasts, asked, H: win.PortalLinkHelpers };
}

(async () => {
  section('1. text: No on the confirm sends nothing');
  {
    const h = load({ nbdConfirm: async () => false });
    await h.H.smsForLead(LEAD);
    ok('the rep was asked once', h.asked.length === 1, h.asked.length);
    ok('no text went out', h.sms.length === 0);
    ok('the rep is told it was not sent', h.toasts.some(([, m]) => m === 'Not sent'), JSON.stringify(h.toasts));
  }

  section('2. text: Yes sends exactly the words that were shown');
  {
    const h = load({ nbdConfirm: async () => true });
    await h.H.smsForLead(LEAD);
    ok('one text went out', h.sms.length === 1, h.sms.length);
    const msg = h.asked[0] || '';
    ok('the confirm names the customer and the number', msg.indexOf('Sam Rivera') !== -1 && msg.indexOf('(513) 555-0100') !== -1, msg);
    ok('the confirm shows the exact message that was sent', h.sms[0] && msg.endsWith(h.sms[0].message), msg);
    ok('…which carries the portal link', h.sms[0] && h.sms[0].message.indexOf('https://example.test/') !== -1);
  }

  section('3. email: the confirm shows subject and body; No sends nothing');
  {
    const no = load({ nbdConfirm: async () => false });
    await no.H.emailForLead(LEAD);
    ok('No: no email went out', no.email.length === 0 && no.asked.length === 1);
    const yes = load({ nbdConfirm: async () => true });
    await yes.H.emailForLead(LEAD);
    const msg = yes.asked[0] || '';
    ok('Yes: one email went out', yes.email.length === 1);
    ok('the confirm names the address, the subject and the body',
      yes.email[0] && msg.indexOf('sam@example.test') !== -1
      && msg.indexOf('Subject: ' + yes.email[0].subject) !== -1 && msg.endsWith(yes.email[0].body), msg);
  }

  section('4. it fails closed');
  {
    const none = load({});
    await none.H.smsForLead(LEAD);
    await none.H.emailForLead(LEAD);
    ok('no confirm available: nothing is sent', none.sms.length === 0 && none.email.length === 0);
    const rejects = load({ nbdConfirm: () => Promise.reject(new Error('dialog gone')) });
    await rejects.H.smsForLead(LEAD);
    ok('a confirm that errors: nothing is sent', rejects.sms.length === 0);
    const truthy = load({ nbdConfirm: async () => 'yes' });
    await truthy.H.smsForLead(LEAD);
    ok('only a real true counts as yes', truthy.sms.length === 0);
    const native = load({ confirm: () => true });
    await native.H.smsForLead(LEAD);
    ok('the native confirm() fallback sends on yes', native.sms.length === 1 && native.asked.length === 1);
  }

  section('5. the rep\'s own app (sms: / mailto:) asks nothing extra');
  {
    const h = load({ comms: false, nbdConfirm: async () => false });
    await h.H.smsForLead(LEAD);
    ok('no confirm before handing off to the messaging app', h.asked.length === 0);
    ok('…and the handoff opens sms:', /^sms:/.test(h.win.location.href), h.win.location.href);
  }

  section('6. the pages load the new file');
  for (const page of ['docs/pro/dashboard.html', 'docs/pro/customer.html', 'docs/pro/photo-review.html']) {
    const tag = K.parseTags(K.read(page)).$$('script').find((s) => /portal-link-helpers\.js/.test(s.attrs.src || ''));
    const v = tag ? Number((tag.attrs.src.split('?v=')[1] || '0')) : 0;
    ok(page + ' cache-busts portal-link-helpers.js past main (v=4) and the open PRs (v=6)', v >= 10, tag && tag.attrs.src);
  }

  T.done();
})().catch((e) => { console.error('suite crashed:', e); process.exitCode = 1; });
