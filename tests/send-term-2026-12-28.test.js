/**
 * tests/send-term-2026-12-28.test.js
 *
 * "Good through" (Joe, 2026-12-28): when something is sent for signature the rep
 * types any number of days or picks a date, 30 days unless they change it. Runs
 * docs/pro/js/send-term.js on a small stand-in page, and checks that every place
 * that sends for signature asks. Its server side: quote-link-last-day-2026-12-28.
 *
 * Run: node tests/send-term-2026-12-28.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail === undefined ? '' : '\n      got: ' + JSON.stringify(detail))); }
}
const pad = (n) => String(n).padStart(2, '0');
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };

function page(docs) {
  const make = (tag) => {
    const on = {};
    return {
      tag, kids: [], attrs: {}, value: '', textContent: '', className: '', disabled: false,
      appendChild(k) { this.kids.push(k); return k; }, setAttribute(k, v) { this.attrs[k] = v; }, focus() {},
      addEventListener(t, f) { (on[t] = on[t] || []).push(f); }, fire(t) { (on[t] || []).forEach((f) => f()); },
      remove() { body.kids.splice(body.kids.indexOf(this), 1); }, showModal() { this.open = true; }, close() { this.open = false; this.fire('close'); },
    };
  };
  const body = make('body');
  const window = { document: { createElement: make, getElementById: () => null, head: make('head'), body }, db: {},
    doc: (db, col, id) => col + '/' + id,
    getDoc: async (ref) => { if (docs === 'offline') throw new Error('offline'); return { exists: () => ref in docs, data: () => docs[ref] }; } };
  vm.runInNewContext(read('docs/pro/js/send-term.js'), { window });
  const all = (n, tag, out = []) => { if (n.tag === tag) out.push(n); n.kids.forEach((k) => all(k, tag, out)); return out; };
  return { T: window.NBDSendTerm, body, head: window.document.head, all, win: () => body.kids[0] };
}
const type = (box, v) => { box.value = v; box.fire('input'); };
const words = (p, n) => p.all(n, 'p').map((x) => x.textContent).join(' ');
const btn = (p, n, t) => p.all(n, 'button').find((b) => b.textContent === t);

(async () => {
  console.log('\nA. the two boxes');
  {
    const p = page({});
    let f = p.T.field({}); let [days, date] = p.all(f.el, 'input');
    ok('starts at 30 days, with that date', days.value === '30' && date.value === inDays(30) && f.ok(), [days.value, date.value]);
    ok('left alone, it sends no day of its own', f.value() === '');
    type(days, '45');
    ok('any number of days moves the date', date.value === inDays(45) && f.value() === inDays(45), date.value);
    type(date, inDays(9));
    ok('a date moves the number of days', days.value === '9' && f.value() === inDays(9), days.value);
    btn(p, f.el, '90 days').fire('click');
    ok('one tap for 90 days', days.value === '90' && date.value === inDays(90) && btn(p, f.el, '90 days').attrs['aria-pressed'] === 'true' && btn(p, f.el, '30 days').attrs['aria-pressed'] === 'false');
    ok('says what it does, with the day', /^The signing link ends \w+, \w+ \d+, \d{4}\.$/.test(words(p, f.el)), words(p, f.el));
    for (const bad of ['0', '-3', '1.5', '', '366', '9999']) { type(days, bad); ok('refused: ' + JSON.stringify(bad) + ' days', !f.ok() && /from tomorrow up to a year/.test(words(p, f.el))); }
    type(date, inDays(-1)); ok('refused: yesterday', !f.ok());
    type(date, inDays(1)); ok('tomorrow is fine', f.ok() && days.value === '1');
    f = p.T.field({ days: 14 });
    ok('a company that starts its links at 14 days', p.all(f.el, 'input')[0].value === '14' && f.value() === '');
  }

  console.log('\nB. a quote');
  {
    const p = page({});
    let f = p.T.field({ lastDay: inDays(12), quote: true });
    ok('starts at the quote\'s own last day', p.all(f.el, 'input')[0].value === '12' && f.value() === '' && /^The quote and its signing link both end /.test(words(p, f.el)), words(p, f.el));
    type(p.all(f.el, 'input')[0], '20');
    ok('a new day: told the date on the quote changes too', f.value() === inDays(20) && /The date on the quote changes to match\./.test(words(p, f.el)), words(p, f.el));
    f = p.T.field({ lastDay: inDays(0), quote: true });
    ok('its last day is today: it can still go out today', f.ok() && f.value() === '');
    f = p.T.field({ lastDay: inDays(-3), quote: true });
    ok('it has run out: says so, and never extends it without a word', /This quote was good through .*Send an updated quote, or pick a new last day/.test(words(p, f.el)) && f.value() === inDays(30), [words(p, f.el), f.value()]);
    f = p.T.field({ lastDay: inDays(400), quote: true });
    ok('saved with a day over a year away: says so, starts at 30 days, and sends the new day', /good through .*Pick a last day no more than a year from now\./.test(words(p, f.el)) && f.ok() && f.value() === inDays(30), [words(p, f.el), f.value()]);
    type(p.all(f.el, 'input')[1], inDays(400));
    ok('... and will not take the old one back', !f.ok());
    ok('the same rule as the server for a quote with no saved day, and a signed one',
      p.T.quoteDay({ createdAt: new Date(2027, 0, 5, 20) }) === '2027-02-04' && p.T.quoteDay({ validThrough: '2027-01-01', signatureStatus: 'signed' }) === ''
      && p.T.quoteDay({ validThrough: '2027-02-31', createdAt: { seconds: new Date(2027, 0, 5).getTime() / 1000 } }) === '2027-02-04' && p.T.quoteDay(null) === '');
  }

  console.log('\nC. the window');
  {
    const p = page({ 'estimates/E1': { validThrough: inDays(7) }, 'leads/L1': { primaryEstimateId: 'E1' } });
    const tick = () => new Promise((r) => setTimeout(r, 5));
    let got = p.T.askForEstimate('E1', { send: 'Make the link' }); await tick();
    ok('opens on the quote\'s own day', p.win().open && p.all(p.win(), 'input')[0].value === '7');
    ok('opens in the middle of the screen: every page zeroes the margin that centers a dialog', /\.stm-win\{[^}]*margin:auto/.test(p.head.kids.map((k) => k.textContent).join('')));
    type(p.all(p.win(), 'input')[0], '0');
    ok('cannot send a bad day', btn(p, p.win(), 'Make the link').disabled === true);
    type(p.all(p.win(), 'input')[0], '60'); btn(p, p.win(), 'Make the link').fire('click');
    ok('sends the picked day', (await got).validThrough === inDays(60) && !p.body.kids.length);
    got = p.T.askForDocument({ leadId: 'L1', type: 'contract' }); await tick();
    ok('a contract follows the customer\'s quote', /How long is this quote good for/.test(p.all(p.win(), 'h2')[0].textContent) && p.all(p.win(), 'input')[0].value === '7');
    btn(p, p.win(), 'Cancel').fire('click');
    ok('Cancel sends nothing', (await got) === null && !p.body.kids.length);
    got = p.T.askForDocument({ leadId: 'L1', type: 'work_authorization' }); await tick();
    ok('any other document has only its link', /How long should the link last/.test(p.all(p.win(), 'h2')[0].textContent) && p.all(p.win(), 'input')[0].value === '30');
    p.win().close(); await got;
    ok('a proposal prints its own day, so nothing is asked', (await p.T.askForDocument({ leadId: 'L1', type: 'proposal' })).validThrough === '' && !p.body.kids.length);
    let err = null; try { await page('offline').T.askForEstimate('E1'); } catch (e) { err = e; }
    ok('the quote cannot be read: an error, never a guessed date', !!err);
  }

  console.log('\nD. every way to send asks');
  {
    const has = (f, re) => re.test(read(f));
    ok('the builder and the deal page load the window before the first question, and stop if it does not load', ['estimate-v2-ui.js', 'close-board.js'].every((f) => has('docs/pro/js/' + f, /if \(!window\.NBDSendTerm && window\.ScriptLoader\) \{\s*await window\.ScriptLoader\.load\('js\/send-term\.js\?v=\d+'\);\s*if \(!window\.NBDSendTerm\)[\s\S]{0,500}NBDSendTerm\.ask/)));
    ok('the estimate builder, both ways, and the day goes on the quote before it is saved', has('docs/pro/js/estimate-v2-ui.js', /state\.validThrough = pick\.validThrough;[\s\S]*?_askLastDay\(say, !inPerson\)[\s\S]*?estimateId = await save\([\s\S]*?_askLastDay\(say, sending\)[\s\S]*?estimateId = await save\([\s\S]*?_prepareDealLink\(say, true\)/));
    const cb = read('docs/pro/js/close-board.js');
    ok('the Close Board: text, email and copy', (cb.match(/const term = await _askLastDay\(/g) || []).length === 3 && (cb.match(/getDealAcceptLink\(deal, term\.validThrough\)/g) || []).length === 3);
    ok('a contract sent as a document, by email or on the panel', has('docs/pro/js/nbd-doc-viewer.js', /askForDocument\(/) && has('docs/pro/js/sign-link-panel.js', /askForDocument\(/) && has('docs/pro/js/document-generator.js', /payload\.validThrough = sendOpts\.validThrough/));
    ok('an uploaded PDF, and a filled PDF form', has('docs/pro/js/esign-setup.js', /validThrough: term\.value\(\)/) && has('docs/pro/js/pdf-templates.js', /validThrough: term\.validThrough/));
    ok('a fresh link for a quote that has run out', has('docs/pro/js/estimate-followups.js', /quoteEnded[\s\S]{0,500}validThrough: term\.validThrough/));
    const refs = ['docs/pro/js/estimate-v2-ui.js', 'docs/pro/js/close-board.js', 'docs/pro/js/nbd-doc-viewer.js', 'docs/pro/js/sign-link-panel.js', 'docs/pro/js/estimate-followups.js', 'docs/pro/esign-setup.html', 'docs/pro/pdf-templates.html']
      .map((f) => (read(f).match(/js\/send-term\.js\?v=\d+/g) || []));
    ok('loaded on each page, one version everywhere', refs.every((r) => r.length) && new Set([].concat(...refs)).size === 1, refs);
    ok('the same limit as the server', has('docs/pro/js/send-term.js', /MAX_DAYS = 365, QUOTE_DAYS = 30/) && has('functions/esign-logic.js', /const QUOTE_DAYS = 30;\nconst MAX_TERM_DAYS = 365;/));
  }

  console.log('\nE. a year at most, wherever a day is typed (Joe, 2026-12-29)');
  {
    const T = require('./lib/estimate-world')(true).EstimateV2UI._test;
    ok('the builder: a year is taken, a day more is not, and the box says so', T.typedDay(inDays(365)).day === inDays(365) && T.typedDay(inDays(366)).day === '' && /no more than a year from now/.test(T.typedDay(inDays(366)).hint) && T.typedDay('').day === '', T.typedDay(inDays(366)));
    ok('... nor is it printed for a customer', /no more than a year from now/.test(T.termProblem(T.validThrough(inDays(366)))) && T.termProblem(T.validThrough(inDays(365))) === '' && /has passed/.test(T.termProblem(T.validThrough(inDays(0)))));
    const QQ = require('../docs/pro/js/quick-quote-logic.js');
    const q = (d) => QQ.validate({ lines: [{ text: 'Work', price: '100' }], validThrough: d });
    ok('a Quick Proposal: a year is fine, a day more stops it, and its date box ends there', !q(inDays(365)).length && q(inDays(366)).join() === 'Pick a valid through date no more than a year from now.' && !q('').length && QQ.lastDayMax() === inDays(365), q(inDays(366)));
    const pre = read('docs/pro/js/doc-preflight.js');
    const pw = { addEventListener() {}, document: { addEventListener() {}, getElementById: () => null } };
    pw.window = pw;
    vm.runInNewContext(pre, { window: pw, document: pw.document, console, Date, Intl, setTimeout, CSS: { escape: String } });
    const first = (day) => pw.DocPreflight._resolveFieldValue({ key: 'validThrough', source: 'computed.quoteLastDay' }, { lead: {}, estimate: { validThrough: day } });
    ok('a proposal starts blank when the quote says a day over a year away', first(inDays(100)) === inDays(100) && first(inDays(400)) === '', [first(inDays(100)), first(inDays(400))]);
    ok('a proposal is not made with one', pw.DocPreflight._dayTooFar({ validThrough: { yearMax: true, label: 'Good through' }, date: {} }, { validThrough: inDays(366), date: '2050-01-01' }) === 'Good through'
      && pw.DocPreflight._dayTooFar({ validThrough: { yearMax: true, label: 'Good through' } }, { validThrough: inDays(365) }) === '');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
