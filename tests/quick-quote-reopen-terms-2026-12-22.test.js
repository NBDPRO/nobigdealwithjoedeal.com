/**
 * tests/quick-quote-reopen-terms-2026-12-22.test.js — a saved Quick Quote whose
 * price changes prints payment terms for the NEW price.
 *
 * The default terms carry the quote's own dollar figures and are saved with it.
 * They must be rebuilt from the current total in the editor and on the server's
 * send path; terms someone typed themselves are kept word for word.
 *
 * Runs the real logic module and the real editor's fromRecord. Zero deps.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const QQ = require(path.join(ROOT, 'functions', 'quick-quote-logic.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

// The editor's own record → state step, cut from quick-quote.js.
const ed = fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'js', 'quick-quote.js'), 'utf8');
const a = ed.indexOf('  function blankRows('), b = ed.indexOf('  function inputForModel()');
ok('control: the editor block is found', a > 0 && b > a);
const fromRecord = new Function('QQ', ed.slice(a, b) + '\nreturn fromRecord;')(QQ);

const quote = (dollars, extra) => QQ.toEstimateRecord(QQ.buildModel(Object.assign({ lines: [{ text: 'Repair', cents: dollars * 100 }] }, extra)));
/** Reopen `rec` in the editor, set a new price, and build what is saved / printed. */
function reprice(rec, dollars, extra) {
  const s = fromRecord(rec);
  return QQ.buildModel(Object.assign({
    lines: [{ text: 'Repair', cents: dollars * 100 }], options: s.options, termsText: s.termsEdited ? s.termsText : '',
  }, extra)).terms.text;
}
const fresh = (dollars, extra) => QQ.buildModel(Object.assign({ lines: [{ text: 'Repair', cents: dollars * 100 }] }, extra)).terms.text;

console.log('\nReopened and re-priced in the editor');
ok('$3,000 raised to $5,000: deposit and balance are for $5,000', reprice(quote(3000), 5000) === fresh(5000), reprice(quote(3000), 5000));
ok('$1,500 (pay at completion) raised to $5,000: now a deposit', reprice(quote(1500), 5000) === fresh(5000), reprice(quote(1500), 5000));
ok('$5,000 cut to $1,500: pay at completion for $1,500', reprice(quote(5000), 1500) === fresh(1500), reprice(quote(5000), 1500));
const opt = { options: [{ text: 'Add gutters', cents: 90000 }] };
ok('a quote with an option is rebuilt the same way', reprice(quote(3000, opt), 5000, opt) === fresh(5000, opt), reprice(quote(3000, opt), 5000, opt));
ok('unchanged price: the wording is unchanged', reprice(quote(3000), 3000) === quote(3000).quickQuote.termsText);

console.log('\nThe send path (the server rebuilds the quote from the saved record)');
{
  const stale = quote(5000);
  stale.quickQuote.termsText = quote(3000).quickQuote.termsText;   // saved before this fix
  ok('a quote already saved with an earlier price\'s terms goes out right', QQ.buildModel(QQ.inputFromRecord(stale)).terms.text === fresh(5000));
}

console.log('\nTyped terms are kept');
for (const mine of ['Half down, half when done.', '50% deposit ($2,000.00) to schedule the work, then $500.00 a week.', 'Net 30.']) {
  const rec = quote(3000, { termsText: mine });
  ok('kept after a price change: ' + mine, reprice(rec, 5000) === mine, reprice(rec, 5000));
  ok('kept on send: ' + mine, QQ.buildModel(QQ.inputFromRecord(rec)).terms.text === mine);
}
ok('no saved terms (a job template hand-off) starts on the default', fromRecord({ quickQuote: { lines: [] } }).termsEdited === false);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
