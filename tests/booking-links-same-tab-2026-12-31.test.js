/**
 * Booking stays in the tab it started in (Joe, 2026-12-31). Every link to our
 * calendar on a public page, the forms that go on to it, and the customer
 * portal's booking card. A link that opens its own tab leaves a homeowner on a
 * phone with no Back button to the page they came from.
 *
 * Run: node tests/booking-links-same-tab-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
let pass = 0, fail = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (d ? ' — ' + d : '')); } };

function pages(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (path.relative(DOCS, p) !== 'pro') pages(p, out); } else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

(async () => {
  console.log('Public pages');
  let links = 0; const bad = [];
  // The NBD Pro sales pages too: "Book a demo" is a booking link like any other.
  for (const f of pages(DOCS, []).concat(['index.html', 'sandbox.html'].map((n) => path.join(DOCS, 'pro', n)))) {
    for (const tag of fs.readFileSync(f, 'utf8').match(/<a\b[^>]*>/g) || []) {
      if (!/href="https:\/\/cal\.com\/nobigdeal/.test(tag)) continue;
      links++;
      if (/\btarget=/.test(tag)) bad.push(path.relative(DOCS, f));
    }
  }
  ok('calendar links were found (' + links + ')', links > 20);
  ok('none opens another tab', bad.length === 0, bad.slice(0, 5).join(', '));

  console.log('Forms that go on to the calendar');
  async function after(info, upload) {
    const went = [], popups = [];
    const status = { textContent: '', innerHTML: '' };
    const mk = () => ({ setAttribute() {}, innerHTML: '', className: '', kids: [], appendChild(c) { this.kids.push(c); return c; }, querySelector: () => status });
    const window = { open: (u) => { popups.push(u); return null; }, location: { assign: (u) => went.push(u) }, nbdPublicFunctionsBase: () => '' };
    const document = { readyState: 'complete', querySelectorAll: () => [], querySelector: () => null, getElementById: () => null, addEventListener() {}, createElement: mk, head: { appendChild() {} } };
    let uploadsWhenLeaving = null, sent = 0;
    class FileReader { readAsDataURL() { this.result = 'data:image/jpeg;base64,AA'; setImmediate(() => this.onload && this.onload({ target: this })); } }
    vm.runInNewContext(fs.readFileSync(path.join(DOCS, 'assets/js/intake-extras.js'), 'utf8'), {
      window, document, URLSearchParams, console, FileReader,
      createImageBitmap: undefined, Image: class { set src(v) { setImmediate(() => this.onerror && this.onerror(new Error('x'))); } }, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
      setTimeout: (f) => { uploadsWhenLeaving = sent; f(); return 1; }, clearTimeout() {},
      fetch: async () => { sent++; return { ok: upload !== 'fail', json: async () => ({ error: 'too big' }) }; },
    });
    const box = mk();
    await window.NBDIntake.afterSubmit(box, info);
    return { went, popups, uploadsWhenLeaving, html: box.kids[0].innerHTML, status };
  }
  const cal = { scheduling: 'calendar' };
  let r = await after({ firstName: 'Pat', fields: cal, files: [] });
  ok('"pick a time" goes to the calendar in this tab, name filled in', r.went.length === 1 && /^https:\/\/cal\.com\/nobigdeal\/roof-inspection\?name=Pat/.test(r.went[0]) && r.popups.length === 0, JSON.stringify(r));
  ok('the button is there too, in this tab', /nbd-intake-cal/.test(r.html) && !/target=/.test(r.html), r.html);
  r = await after({ fields: cal, files: [], stay: true });
  ok('the estimate page keeps the estimate on screen: button only', r.went.length === 0 && r.popups.length === 0 && /nbd-intake-cal/.test(r.html));
  r = await after({ fields: { scheduling: 'contact_me' }, files: [] });
  ok('"contact me" goes nowhere', r.went.length === 0 && r.popups.length === 0);
  const jpg = { name: 'a.jpg', type: 'image/jpeg', size: 10 };
  r = await after({ fields: cal, files: [jpg], photoToken: null });
  ok('photos that could not be attached: stays, so the message is read', r.went.length === 0 && r.popups.length === 0);
  r = await after({ fields: cal, files: [jpg], photoToken: 't' }, 'fail');
  ok('an upload that failed: stays', r.went.length === 0 && r.popups.length === 0);
  r = await after({ fields: cal, files: [jpg, jpg], photoToken: 't' });
  ok('photos go first, then the calendar', r.went.length === 1 && r.uploadsWhenLeaving === 2, JSON.stringify([r.went, r.uploadsWhenLeaving, r.status]));

  console.log('Customer portal');
  const src = fs.readFileSync(path.join(DOCS, 'pro/js/portal.js'), 'utf8');
  const a = src.indexOf('const bk = view.booking;'), b = src.indexOf('// ── Project photos gallery ──');
  ok('the booking cards are where this test looks', a > 0 && b > a);
  const run = (view) => vm.runInNewContext('(function(){ const parts = [];\n' + src.slice(a, b) + '\nreturn parts.join(""); })()', {
    view, awaitingSign: false, signedNow: false, repName: 'Joe', esc: (s) => String(s == null ? '' : s), safeUrl: (u) => u,
    _bookingOffer: (v) => v.bookingOffer,
    window: { NBDBooking: { options: () => [{ kind: 'inspection', label: 'Roof check', url: 'https://cal.com/x/roof' }, { kind: 'question', label: 'A call', url: 'https://cal.com/x/call' }] } },
  });
  const anchors = (h) => h.match(/<a\b[^>]*>/g) || [];
  const book = run({ bookingUrl: 'https://cal.com/x/roof', bookingOffer: { mode: 'visit', kind: 'inspection' } });
  ok('Book a Time: the booking page and the other visits open in this tab', anchors(book).length === 2 && !/target=/.test(book), anchors(book).join(''));
  const appt = run({ booking: { startMs: Date.UTC(2027, 0, 5, 15), manage: { reschedule: 'https://cal.com/r', cancel: 'https://cal.com/c' } } });
  ok('a booked visit: new time and cancel open in this tab', anchors(appt).length === 2 && !/target=/.test(appt), anchors(appt).join(''));

  console.log('\n  ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
