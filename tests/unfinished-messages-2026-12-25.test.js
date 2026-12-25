/**
 * tests/unfinished-messages-2026-12-25.test.js
 *
 * WHY: stage emails fill a missing claim number with "[pending]", and a rep
 * could press Send with it still there (template sweep, J-056). A message
 * with a blank in it now goes nowhere: not through the server, not to
 * Messages or Mail, not through the share sheet. The blank is selected in
 * the box it was typed in.
 *
 * Run: node tests/unfinished-messages-2026-12-25.test.js
 */
'use strict';
const { loadInVm, suite } = require('./lib/src-kit');
const { ok, section, done } = suite('UNFINISHED MESSAGES');

function boot() {
  const out = { posts: [], toasts: [], opened: [], shared: [], clicks: [] };
  const box = { value: '', offsetParent: {}, focus() { this.focused = true; }, setSelectionRange(a, b) { this.sel = this.value.slice(a, b); } };
  const listeners = [];
  const win = {
    console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout, clearTimeout, AbortController, URL, encodeURIComponent, decodeURIComponent, Promise,
    _user: { uid: 'u1', getIdToken: async () => 't' }, showToast: (m) => out.toasts.push(m),
    location: { hostname: 'example.test', assign: (h) => out.opened.push(h) },
    navigator: { onLine: true, userAgent: 'node', share: async (o) => { out.shared.push(o.text); } },
    fetch: async (u, o) => { out.posts.push(JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ success: true, id: 'x' }) }; },
    addEventListener() {}, removeEventListener() {},
    document: { addEventListener: (t, fn, cap) => { if (t === 'click') listeners.push({ fn, cap }); }, removeEventListener() {}, body: { appendChild() {} },
      createElement: () => ({ style: {}, click() { out.opened.push(this.href); }, remove() {} }), querySelectorAll: () => [box], querySelector: () => null, getElementById: () => null },
  };
  win.window = win;
  const ctx = loadInVm(['docs/pro/js/phone-share.js', 'docs/pro/js/nbd-comms.js'], win);
  // a tap on a link, through every capture listener in order
  const tap = async (href, attrs) => {
    let stopped = false, prevented = false;
    const a = { dataset: {}, classList: { contains: () => false }, getAttribute: (k) => (k === 'href' ? href : (attrs || {})[k] || null), closest: (sel) => (/data-ps-check/.test(sel) ? (attrs ? a : null) : /href/.test(sel) ? a : null) };
    for (const l of listeners) { if (stopped) break; await l.fn({ target: a, preventDefault() { prevented = true; }, stopImmediatePropagation() { stopped = true; } }); }
    return !prevented;
  };
  return { C: ctx.window.NBDComms, PS: ctx.window.NBDPhoneShare, out, box, tap };
}

(async () => {
  const { C, PS, out, box, tap } = boot();
  const sent = () => out.posts.length + out.opened.length + out.shared.length;
  const mail = (body, o) => C.sendEmail(Object.assign({ to: 'm@customer.example', subject: 'Your claim', body, leadId: 'L1' }, o));

  section('Held');
  const BLANKS = ['Your claim number is: [pending]', 'Hi [Homeowner Name], it\'s Joe', 'We start on [install date].', 'Hi {firstName}, thanks', 'Hi {{name}}, thanks',
    'Your total is $NaN.', 'Hi undefined, thanks for your time', 'We come on Invalid Date.'];
  for (const b of BLANKS) {
    const r = [await mail(b), await C.sendSMS({ to: '5135550142', message: b, leadId: 'L1' }), await C.sendDraftEmail({ leadId: 'L1', draftId: 'D1', subject: 'Hello', body: b })];
    ok('"' + b + '" does not send as an email, a text or a saved draft', r.every((x) => x.success === false && x.mode === 'platform' && x.error === 'unfilled') && sent() === 0, JSON.stringify(r));
  }
  ok('a blank in the subject holds it too', (await mail('All set.', { subject: 'Claim [pending]' })).error === 'unfilled' && sent() === 0);
  out.toasts.length = 0;
  box.value = 'Hello. Your claim number is: [pending]. Thanks';
  await mail(box.value);
  ok('the rep is told once, and the blank is selected in the box', out.toasts.length === 1 && out.toasts[0] === 'Fill in the parts in [brackets] first.' && box.focused && box.sel === '[pending]', JSON.stringify([out.toasts, box.sel]));

  section('Held on the way to Messages, Mail and the share sheet');
  const q = encodeURIComponent('We just finished [what the job was] near you.');
  ok('a Text link', (await tap('sms:5135550142?&body=' + q)) === false && sent() === 0);
  ok('an Email link, and one with the blank in its subject', (await tap('mailto:m@customer.example?subject=Hi&body=' + q)) === false && (await tap('mailto:m@customer.example?subject=Claim%20%5Bpending%5D&body=Hi')) === false);
  ok('a text link that is checked first (Home cards)', (await tap('sms:5135550142?&body=' + q, { 'data-ps-check': '1', 'data-ps-lead': 'L1' })) === false && sent() === 0);
  const sh = await PS.share({ text: 'Hi {firstName}, here is your page', url: 'https://example.test/p', title: 'x' });
  ok('the share sheet does not open', sh.shared === false && sh.blocked === true && sent() === 0, JSON.stringify(sh));

  section('Not held');
  for (const b of ['Your claim number is: 35-123', 'Shingles: [GAF HDZ], tarp [24x10]', 'Hi, it\'s Joe. See you at 3 (rain or shine).', 'Nan said yes to the color [Weathered Wood].']) {
    const n = out.posts.length;
    ok('"' + b + '" goes', (await mail(b)).success === true && out.posts.length === n + 1);
  }
  ok('plain Text, Text with words and Email links open', (await tap('sms:5135550142')) && (await tap('sms:5135550142?&body=On%20my%20way')) && (await tap('mailto:m@customer.example')) && (await tap('mailto:m@customer.example?subject=100%&body=ok')));
  const n = out.posts.length;
  ok('a built email with a rep\'s own bracketed line goes; style rules are not read as blanks',
    (await mail('', { html: '<style>.a{color:red} .b{margin}</style><p>Shingles [client supplied]</p>' })).success === true && out.posts.length === n + 1);
  ok('a built email with a leftover token or "[pending]" does not', (await mail('', { html: '<p>Hi {{name}}</p>' })).error === 'unfilled' && (await mail('', { html: '<p>Claim [pending]</p>' })).error === 'unfilled' && out.posts.length === n + 1);
  ok('a finished message shares', (await PS.share({ text: 'Hi Sam, here is your page', url: 'https://example.test/p' })).shared === true);
  done();
})().catch((e) => { console.log('  ✗ crashed: ' + (e && e.stack)); process.exit(1); });
