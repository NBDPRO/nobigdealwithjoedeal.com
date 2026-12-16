#!/usr/bin/env node
/**
 * tests/review-qr-closeout-2026-12-16.test.js — reviews: the QR on the
 * invoice PDF, printable thank-you cards, and "Review received" on close-out.
 *
 *   A. invoice-review-qr.js: the company's link (NBD's for NBD, a tenant's own
 *      Google review / Maps link, never NBD's for a tenant), no customer input,
 *      no block without a link or without a good QR image
 *   B. render-pdf.js: the block is set for the invoice only, from the resolved
 *      company, never from the payload
 *   C. invoice.hbs: guarded block, one honest ask, no gating / incentive words,
 *      pay QR untouched, no hardcoded NBD identity
 *   D. review-handoff.js thank-you cards: four identical cards, the same for
 *      every customer, escaped, no script, colors validated, only with a QR;
 *      the button opens them in the document viewer and sends nothing
 *   E. job-closeout.js: "Review received" next to "Review asked", never holds
 *      the job open, reads the fields catchup.js writes, a manual tick that
 *      writes reviewReceived + reviewReceivedAt and nothing else
 *   F. one ask everywhere: hand-off card, cards and invoice say the same words
 *
 * Run: node tests/review-qr-closeout-2026-12-16.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const IRQ = require(path.join(ROOT, 'functions/invoice-review-qr.js'));
const RA = require(path.join(ROOT, 'functions/review-ask-auto-logic.js'));
const Q = require(path.join(ROOT, 'docs/pro/js/qr-code.js'));
const H = require(path.join(ROOT, 'docs/pro/js/review-handoff.js'));
const C = require(path.join(ROOT, 'docs/pro/js/job-closeout.js'));

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

const ASK = 'Would you leave us a Google review? Honest feedback, whatever it is, helps your neighbors pick a contractor.';
// Gating, incentive and banned customer words (16 CFR 465, Google policy, Joe's word list).
const GATING = /\b(rate us|rating|stars?|happy|satisfied|if you (were|are) (happy|pleased)|5[- ]star|five[- ]star|discount|gift|reward|incentive|in return|coupon|free|entry|raffle|inspection|assessment)\b/i;
const NBD_URL = RA.NBD_REVIEW_URL;
const TENANT_URL = 'https://g.page/r/AbCdEfGh123/review';
const FAKE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const fakeQr = async () => FAKE_PNG;

(async function main() {
  console.log('A. invoice-review-qr.js');
  {
    ok('NBD gets NBD\'s own link (R12)', IRQ.reviewUrlForCompany({ isNbd: true, reviewUrl: TENANT_URL }) === NBD_URL);
    ok('a tenant gets its own Google review link', IRQ.reviewUrlForCompany({ isNbd: false, reviewUrl: TENANT_URL }) === TENANT_URL);
    ok('a tenant with no link gets none (never NBD\'s)', IRQ.reviewUrlForCompany({ isNbd: false }) === '' && IRQ.reviewUrlForCompany({ isNbd: false, reviewUrl: '' }) === '');
    ok('a non-Google link gets none', ['https://evil.example/review', 'https://www.google.com/url?q=https://x', 'javascript:alert(1)', 'https://www.google.com/maps/search/NBD'].every((u) => IRQ.reviewUrlForCompany({ isNbd: false, reviewUrl: u }) === ''));
    ok('no company → no link', IRQ.reviewUrlForCompany(null) === '' && IRQ.reviewUrlForCompany(undefined) === '');
    ok('the rule takes the company only: no lead, no customer (same code for every customer)', IRQ.reviewUrlForCompany.length === 1 && IRQ.reviewBlockFor.length === 2);

    const b = await IRQ.reviewBlockFor({ isNbd: true }, fakeQr);
    ok('block = { url, qr } with the PNG', b && b.url === NBD_URL && b.qr === FAKE_PNG);
    let asked = null;
    await IRQ.reviewBlockFor({ isNbd: false, reviewUrl: TENANT_URL }, async (u) => { asked = u; return FAKE_PNG; });
    ok('the QR is made of the company link itself', asked === TENANT_URL);
    ok('no link → null (no broken code)', (await IRQ.reviewBlockFor({ isNbd: false }, fakeQr)) === null);
    ok('no QR maker → null', (await IRQ.reviewBlockFor({ isNbd: true }, null)) === null);
    ok('a QR failure → null, never throws', (await IRQ.reviewBlockFor({ isNbd: true }, async () => { throw new Error('x'); })) === null);
    ok('a QR that is not a PNG data URI → null', (await Promise.all(['', null, 'https://x/y.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,"><script>'].map((v) => IRQ.reviewBlockFor({ isNbd: true }, async () => v)))).every((r) => r === null));
    const src = read('functions/invoice-review-qr.js');
    ok('pure: no Firestore, no send, no network', !/firebase|getFirestore|sendMail|sendSMS|fetch\(|https\.request/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')));
  }

  console.log('\nB. render-pdf.js wiring');
  {
    const src = read('functions/render-pdf.js');
    ok('requires invoice-review-qr.js', /const InvoiceReviewQr = require\('\.\/invoice-review-qr'\);/.test(src));
    ok('invoice only, from the resolved company (never the payload)', /const review = templateKey === 'invoice' \? \{ review: await InvoiceReviewQr\.reviewBlockFor\(company, reviewQrDataUri\) \} : \{\};/.test(src));
    ok('set AFTER the payload so a caller cannot supply its own', /bodyCompiled\(Object\.assign\(\{\}, payload, \{ company \}, statutory \? \{ statutory \} : \{\}, review\)\)/.test(src));
    ok('the QR is the qrcode package, same settings as the pay QR', /async function reviewQrDataUri\(url\)[\s\S]{0,300}QRCode\.toDataURL\(String\(url\), \{ errorCorrectionLevel: 'M', margin: 1, width: 360 \}\)/.test(src));
    ok('a tenant\'s own brand link reaches the company object', /reviewUrl: \(b\.integrations && typeof b\.integrations\.reviewUrl === 'string'\) \? b\.integrations\.reviewUrl : '',/.test(src));
    ok('the money-paper invoice renders through the same buildDocHtml', /R\.buildDocHtml\(templateKey, payload, companyId\)/.test(read('functions/money-paper.js')));
  }

  console.log('\nC. invoice.hbs');
  {
    const tpl = read('functions/print/templates/invoice.hbs');
    const m = tpl.match(/\{\{#if review\.qr\}\}([\s\S]*?)\{\{\/if\}\}/);
    ok('one guarded block: {{#if review.qr}} … {{/if}}', !!m && (tpl.match(/\{\{#if review\.qr\}\}/g) || []).length === 1);
    const block = m ? m[1] : '';
    ok('prints the QR image from review.qr', /<img src="\{\{review\.qr\}\}" alt="QR code: our Google review page"/.test(block));
    ok('the one honest ask, word for word', block.indexOf(ASK) !== -1);
    ok('labelled as the review page, not the pay code', /Scan to open our Google review page/.test(block) && !/pay/i.test(block));
    ok('no gating, incentive or banned words in the block', !GATING.test(block.replace(/<[^>]+>/g, ' ')), (block.match(GATING) || [])[0]);
    ok('the pay QR block is unchanged (money-paper test regex)', /\{\{#if payQr\}\}[\s\S]*<img src="\{\{payQr\}\}"[\s\S]*Scan to pay/.test(tpl));
    ok('the review block sits outside the pay section', tpl.indexOf('{{#if review.qr}}') > tpl.indexOf('Scan to pay'));
    ok('no hardcoded NBD identity or link in the template', !/No Big Deal|nobigdealwithjoedeal|g\.page|859/.test(tpl));
    ok('no inline script or handler', !/<script|\son\w+=/i.test(tpl));
  }

  console.log('\nD. thank-you cards (review-handoff.js)');
  {
    const svg = Q.svg(NBD_URL, { ecl: 'M', border: 4, label: 'QR code for the Google review page' });
    const html = H._thankYouCardsHtml({ company: 'No Big Deal Solutions LLC', url: NBD_URL, qrSvg: svg });
    ok('a whole printable document', /^<!DOCTYPE html><html>/.test(html) && /@page \{ size: letter;/.test(html) && /<\/html>$/.test(html));
    ok('four identical cards', (html.match(/<div class="ty-card">/g) || []).length === 4 && (html.split(ASK).length - 1) === 4 && (html.split(svg).length - 1) === 4);
    ok('the company name on the card', /<div class="ty-co">No Big Deal Solutions LLC<\/div>/.test(html));
    ok('the one honest ask, the QR and the plain link', html.indexOf(ASK) !== -1 && /Point your phone camera at the code\./.test(html) && html.indexOf('<p class="ty-url">' + NBD_URL + '</p>') !== -1);
    ok('no gating, incentive or banned words', !GATING.test(html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ')), (html.replace(/<style>[\s\S]*?<\/style>/, '').match(GATING) || [])[0]);
    ok('no script, no handler, nothing fetched', !/<script|\son\w+=|src="http|url\(/i.test(html));
    ok('no QR → no cards (no broken code)', H._thankYouCardsHtml({ company: 'X', url: NBD_URL, qrSvg: '' }) === '' && H._thankYouCardsHtml({ company: 'X', url: 'javascript:alert(1)', qrSvg: svg }) === '' && H._thankYouCardsHtml() === '');
    const bad = H._thankYouCardsHtml({ company: '<img src=x onerror=1>', url: NBD_URL + '?a=1&b=2', qrSvg: svg, colors: { primary: 'red;} body{display:none', accent: '#123456' } });
    ok('company and link escaped', !/<img src=x/.test(bad) && /&lt;img src=x onerror=1&gt;/.test(bad) && /\?a=1&amp;b=2<\/p>/.test(bad));
    ok('a link that could break out of the markup → no cards at all', H._thankYouCardsHtml({ company: 'X', url: NBD_URL + '"><b>', qrSvg: svg }) === '');
    ok('only real #rrggbb brand colors are used; the rest fall back to the Document Standard', /border-top: 6px solid #123456/.test(bad) && !/display:none/.test(bad) && /color: #1A3057/.test(bad));
    ok('NBD Document Standard by default (navy, orange, Montserrat / Lato stacks)', /#1A3057/.test(html) && /#BD5728/.test(html) && /'Montserrat','Segoe UI',Helvetica,Arial,sans-serif/.test(html) && /'Lato','Segoe UI',Helvetica,Arial,sans-serif/.test(html));
    ok('no customer name or field can reach it: the card takes no lead', !/lead/.test(H._thankYouCardsHtml.toString()));

    // The hand-off card's button.
    const card = (o) => H._cardHtml(Object.assign({ lead: { firstName: 'Pat' }, word: 'roof', company: 'NBD', pick: null }, o));
    ok('the print button shows with a QR and a viewer', /data-rh-print>Print thank-you cards<\/button>/.test(card({ url: NBD_URL, qrSvg: svg, canPrint: true })));
    ok('no viewer → no button', !/data-rh-print/.test(card({ url: NBD_URL, qrSvg: svg, canPrint: false })));
    ok('no link → no button (tenant with nothing set)', !/data-rh-print/.test(card({ url: '', qrSvg: '', canPrint: true })));

    // Browser path: open the hand-off, press Print, the cards open in the viewer.
    const sb = browserSandbox();
    vm.runInNewContext(read('docs/pro/js/qr-code.js'), sb.win);
    vm.runInNewContext(read('docs/pro/js/review-handoff.js'), sb.win);
    sb.win.NBDReviewHandoff.open('L1');
    await new Promise((r) => setTimeout(r, 20));
    ok('the card shows the button once the link loads', /data-rh-print/.test(sb.overlay().innerHTML));
    sb.click('data-rh-print');
    ok('press → the viewer opens the cards', sb.opened.length === 1 && /Thank-you cards/.test(sb.opened[0].title) && (sb.opened[0].html.match(/<div class="ty-card">/g) || []).length === 4);
    ok('the cards carry the company link, not the customer', sb.opened[0].html.indexOf(NBD_URL) !== -1 && !/Pat\b/.test(sb.opened[0].html));
    ok('the cards use the legal entity name', /No Big Deal Solutions LLC/.test(sb.opened[0].html));
    ok('the hand-off closes behind it', sb.win.document.body.children.length === 0);
    ok('nothing written or sent', sb.writes.length === 0);
    const src = read('docs/pro/js/review-handoff.js');
    ok('still no write, send or stamp in the module', !/addDoc|setDoc|updateDoc|httpsCallable|reviewRequested\s*[:=]|sendReview|sendSMS/.test(src));
  }

  console.log('\nE. close-out: Review received');
  {
    const st = (r, k) => r.rows.filter((x) => x.key === k)[0];
    const none = C.evaluate({}, {});
    ok('a "Review received" row right after "Review asked"', none.rows.map((r) => r.key).join() === 'photos,invoice,paid,warranty,review,reviewReceived');
    ok('it is a todo until a review is on file', st(none, 'reviewReceived').state === 'todo' && st(none, 'reviewReceived').label === 'Review received');
    ok('catchup.js reviewReceived counts', st(C.evaluate({ reviewReceived: true }, {}), 'reviewReceived').state === 'done');
    ok('a 1-5 reviewRating counts', st(C.evaluate({ reviewRating: 4 }, {}), 'reviewReceived').state === 'done' && st(C.evaluate({ reviewRating: 0 }, {}), 'reviewReceived').state === 'todo');
    ok('the tick (reviewReceivedAt) counts', st(C.evaluate({ reviewReceivedAt: 5 }, {}), 'reviewReceived').state === 'done');
    ok('reviewReceived: false is not a review', st(C.evaluate({ reviewReceived: false }, {}), 'reviewReceived').state === 'todo');
    const all = C.evaluate({ warrantyCertFiledAt: 1, reviewRequested: true }, { photos: [{ phase: 'after' }], invoices: [{ status: 'sent' }], paidInFull: true });
    ok('never holds the job open: still 5 of 5 and All done without a review', all.complete && all.done === 5 && all.total === 5 && all.next === null);
    ok('the review asked row is unchanged', st(C.evaluate({ reviewRequestedAt: 5 }, {}), 'review').state === 'done');
    ok('patch = the catchup.js field plus when, nothing else', JSON.stringify(C.reviewReceivedPatch('T')) === JSON.stringify({ reviewReceived: true, reviewReceivedAt: 'T' }));

    // Render + tick in a sandbox.
    let s = closeoutSandbox({ id: 'L1', stage: 'closed', reviewRequested: true });
    s.win.JobCloseout.render();
    ok('the tick shows while no review is on file', /data-jco-review-got>Mark review received<\/button>/.test(s.panel.innerHTML));
    ok('the counter ignores it', /4 of 5|5 of 5|All done/.test(s.panel.innerHTML) && !/of 6/.test(s.panel.innerHTML));
    await s.click();
    ok('the tick writes reviewReceived + reviewReceivedAt (+ updatedAt) on this lead only', s.writes.length === 1 && s.writes[0].path === 'leads/L1'
      && JSON.stringify(Object.keys(s.writes[0].data).sort()) === JSON.stringify(['reviewReceived', 'reviewReceivedAt', 'updatedAt'])
      && s.writes[0].data.reviewReceived === true && s.writes[0].data.reviewReceivedAt === 'SERVER_TS');
    ok('the row turns done and the button goes', !/data-jco-review-got/.test(s.panel.innerHTML) && /Done: <\/span>Review received/.test(s.panel.innerHTML));
    ok('the toast says nothing was sent', /Nothing was sent/.test(s.toasts.join(' ')));
    await s.click();
    ok('a second tick writes nothing', s.writes.length === 1);
    s = closeoutSandbox({ id: 'L1', stage: 'closed', reviewReceived: true });
    s.win.JobCloseout.render();
    ok('already received → no button', !/data-jco-review-got/.test(s.panel.innerHTML));
    s = closeoutSandbox({ id: 'L1', stage: 'closed' }, { NBDRole: { guard: () => false } });
    s.win.JobCloseout.render();
    ok('read-only role → no button', !/data-jco-review-got/.test(s.panel.innerHTML));
    s = closeoutSandbox({ id: 'L1', stage: 'closed' }, { updateDoc: async () => { throw Object.assign(new Error('denied'), { code: 'permission-denied' }); } });
    s.win.JobCloseout.render();
    await s.click();
    ok('a failed save says so and the row stays a todo', /Could not save: permission-denied/.test(s.toasts.join(' ')) && /data-jco-review-got/.test(s.panel.innerHTML));
    const src = read('docs/pro/js/job-closeout.js').replace(/\/\*[\s\S]*?\*\//g, '');
    ok('nothing sent from close-out (no SMS / email / callable)', !/sendSMS|sendReview|httpsCallable|sendMail/.test(src));
  }

  console.log('\nF. one ask everywhere');
  {
    const svg = Q.svg(NBD_URL, { ecl: 'M' });
    const hand = H._cardHtml({ lead: {}, word: 'roof', company: 'us', pick: null, url: NBD_URL, qrSvg: svg });
    ok('the hand-off card asks the same words', hand.indexOf(ASK) !== -1);
    ok('the cards ask the same words', H._thankYouCardsHtml({ url: NBD_URL, qrSvg: svg }).indexOf(ASK) !== -1);
    ok('the invoice asks the same words', read('functions/print/templates/invoice.hbs').indexOf(ASK) !== -1);
  }

  console.log('\nG. registration and cache keys');
  {
    const man = JSON.parse(read('tests/ci-manifest.json'));
    ok('this suite is in the node bucket', man.node.indexOf('review-qr-closeout-2026-12-16.test.js') !== -1);
    const cust = read('docs/pro/customer.html');
    ok('customer.html loads job-closeout.js?v=4 and review-handoff-lazy.js?v=3', /js\/job-closeout\.js\?v=4"/.test(cust) && /js\/review-handoff-lazy\.js\?v=3"/.test(cust) && /css\/review-handoff\.css\?v=2"/.test(cust));
    ok('the lazy loader and Field load review-handoff.js?v=3', /'js\/review-handoff\.js\?v=3'/.test(read('docs/pro/js/review-handoff-lazy.js')) && /'js\/review-handoff\.js\?v=3'/.test(read('docs/pro/js/layout-system.js')));
    ok('dashboard.html loads layout-system.js?v=12', /js\/layout-system\.js\?v=12"/.test(read('docs/pro/dashboard.html')));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) console.log('FAILED: ' + fails.join(' | '));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

// ── sandboxes ─────────────────────────────────────────────────────────
function el(tag) {
  const e = {
    tagName: tag, children: [], attrs: {}, className: '', id: '', innerHTML: '', parentNode: null,
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] || null; },
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; },
    querySelector() { return { focus() {} }; }, querySelectorAll() { return []; }, focus() {},
    classList: { add() {}, remove() {} },
  };
  return e;
}
function browserSandbox() {
  const listeners = {};
  const body = el('body');
  const opened = [], writes = [];
  const document = {
    body, documentElement: el('html'), activeElement: null,
    createElement: el, getElementById: () => null,
    addEventListener(n, f) { (listeners[n] = listeners[n] || []).push(f); }, removeEventListener() {},
  };
  const win = {
    document, setInterval() {}, setTimeout, Promise, Object, Array, String, Number, Math, JSON, RegExp, Date,
    _currentLead: { id: 'L1', firstName: 'Pat', stage: 'closed', userId: 'u1' }, _customerId: 'L1',
    _isNbdPlatformTenant: () => true,
    _brand: () => ({ legalName: 'No Big Deal Home Solutions', entityName: 'No Big Deal Solutions LLC', colors: { primary: '#1A3057', accent: '#BD5728' } }),
    NBDDocViewer: { open: (o) => { opened.push(o); } },
    addDoc: () => writes.push('add'), setDoc: () => writes.push('set'), updateDoc: () => writes.push('update'),
  };
  win.window = win;
  function overlay() { return body.children[0] || { innerHTML: '' }; }
  function click(attr) {
    const target = el('button'); target.attrs[attr] = '';
    target.closest = (sel) => (sel.indexOf('[' + attr + ']') !== -1 ? target : null);
    (listeners.click || []).forEach((f) => f({ target, preventDefault() {} }));
  }
  return { win, opened, writes, overlay, click };
}
function closeoutSandbox(lead, extra) {
  const panel = { innerHTML: '', hidden: true, handlers: {}, addEventListener(n, f) { this.handlers[n] = f; } };
  const writes = [], toasts = [];
  const win = Object.assign({
    document: { getElementById: (id) => (id === 'closeoutPanel' ? panel : null) },
    _currentLead: lead, _customerId: lead.id,
    _customerPhotos: [{ phase: 'after' }],
    NBDRevenue: { cached: () => [{ leadId: 'L1', status: 'sent', balanceDue: 0 }] },
    ReviewEngine: { paidInFullFor: () => true },
    db: {}, doc: (db, col, id) => col + '/' + id, serverTimestamp: () => 'SERVER_TS',
    updateDoc: async (ref, data) => { writes.push({ path: ref, data }); },
    showToast: (m) => toasts.push(m),
  }, extra || {});
  win.window = win;
  vm.runInNewContext(read('docs/pro/js/job-closeout.js'), win);
  async function click() {
    const m = panel.innerHTML.match(/data-jco-review-got/);
    const btn = { disabled: false, hasAttribute: (k) => k === 'data-jco-review-got', getAttribute: () => null };
    btn.closest = () => (m ? btn : null);
    const p = panel.handlers.click && panel.handlers.click({ target: btn });
    await Promise.resolve(p);
    await new Promise((r) => setTimeout(r, 5));
  }
  return { win, panel, writes, toasts, click };
}
