/**
 * tests/quick-quote-pdf-whole-2026-12-30.test.js — J-135 A1.
 *
 * The PDF button on a saved Quick Quote printed the lines and the total and
 * dropped the rest: the intro note (the color and the scope), the payment
 * terms, the add-ons and the quote's own date. The preview, the emailed PDF
 * and the customer's page all had them. This draws the button's PDF with the
 * vendored jsPDF, and holds every paper a Quick Quote prints on to the same
 * words. Every name and address here is made up.
 *
 * Zero deps. Run: node tests/quick-quote-pdf-whole-2026-12-30.test.js
 */
'use strict';
const path = require('path');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..');
const t = K.suite('A Quick Quote\'s PDF prints the whole quote (J-135 A1)');
const ok = t.ok;

const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
const PDF = require(path.join(ROOT, 'docs/pro/js/customer-estimate-pdf.js'));
const CR = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
const QQ = require(path.join(ROOT, 'docs/pro/js/quick-quote-logic.js'));
const LAW = require(path.join(ROOT, 'docs/pro/js/ky-insurance-law.js'));

const LEAD = { firstName: 'Pat', lastName: 'Sample', address: '100 Example Street, Dayton, OH 45402', phone: '(555) 010-0199', customerId: 'NBD-0000' };
const NBD = { legalName: 'No Big Deal Home Solutions', entityName: 'No Big Deal Solutions LLC', contact: { phone: '(859) 420-7382', email: 'info@nobigdealwithjoedeal.com' } };
const INTRO = 'Color: Dark gray (final color to be confirmed)\nScope: Remove and haul away existing gutters and downspouts; install new gutters, downspouts and elbows.';
const TERMS = '50% deposit ($3,300.00) to schedule the work. The balance ($3,300.00) is due at completion.';
const LINES = [{ text: '6-inch seamless aluminum gutters, 120 LF', price: '2400' }, { text: '3x4 aluminum downspouts, 80 LF', price: '1600' },
  { text: '3x4 elbows, 10', price: '200' }, { text: 'Wide mesh gutter screens, 120 LF', price: '2400' }];
const saved = (over) => Object.assign({ id: 'abc123def456' }, QQ.toEstimateRecord(QQ.buildModel(Object.assign(
  { lines: LINES, intro: INTRO, lead: LEAD, quoteDate: '2026-12-30', validThrough: '2027-01-29', number: 'NBD-0000-Q261230-ABC1' }, over)), over || {}));

function print(est, opts) {
  const pdf = new jsPDF('p', 'mm', 'letter');
  PDF.draw(pdf, est, Object.assign({ lead: LEAD, brand: NBD, rows: CR, quickQuote: QQ, jurisdiction: LAW, jobs: [] }, opts));
  const raw = Buffer.from(pdf.output('arraybuffer')).toString('latin1');
  const words = [...raw.matchAll(/([\d.]+) ([\d.]+) Td\s*\n?\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), s: m[3].replace(/\\([()\\])/g, '$1') }));
  return { words, all: words.map((w) => w.s).join('\n'), flat: words.map((w) => w.s).join(' ').replace(/\s+/g, ' '), pages: pdf.getNumberOfPages() };
}
const flat = (s) => String(s).replace(/\s+/g, ' ');

{
  const d = print(saved());
  ok('control: the real jsPDF drew text this test can read', d.words.length > 15, d.words.length);
  ok('the intro note prints, both lines, word for word', d.flat.indexOf(flat(INTRO)) !== -1, d.flat);
  ok('…as two lines, not run together', d.words.some((w) => w.s === 'Color: Dark gray (final color to be confirmed)'), d.all);
  ok('the payment terms print word for word', d.flat.indexOf(TERMS) !== -1 && d.words.filter((w) => w.s === 'Payment terms').length === 1, d.flat);
  ok('the total stays $6,600.00', /^Total: \$6,600\.00$/m.test(d.all), d.all);
  ok('no tax line, and no add-on section, when there are none', !/Sales tax|Optional add-ons/.test(d.all));
  ok('each price prints once, with no "1" for a quantity', d.words.filter((w) => w.s === '$1,600.00').length === 1 && !/^(QTY|PRICE|1|1 ea)$/m.test(d.all), d.all);
  ok('the quote\'s own date prints', /^12\/30\/2026$/m.test(d.all));
  ok('it still fits one page', d.pages === 1, d.pages);
  ok('the acceptance words are unchanged', d.flat.indexOf('By signing below, the homeowner accepts the scope, materials, and pricing described in this estimate. Final contract will be issued upon acceptance. Work will begin only after the homeowner and the contractor sign the final contract.') !== -1);
}
{
  const d = print(saved({ intro: '' })), base = print(saved());
  const title = (x) => x.words.find((w) => w.s === 'Payment terms');
  ok('no note: nothing is left where it was, and the terms still print', d.flat.indexOf(TERMS) !== -1 && !/Color:|undefined|null/.test(d.all) && title(d).y > title(base).y, d.all);
  const own = 'Half when the gutters arrive. The rest when you are happy with the job.';
  ok('terms the rep typed print as typed', print(saved({ termsText: own })).flat.indexOf(own) !== -1);
}
{
  // Longer than a page: whole, in order, clear of the footer.
  const long = (n) => Array.from({ length: n }, (_, i) => 'Part ' + (i + 1) + ' of the note says what we take down and what we put back').join('.\n').slice(0, 1990);
  const intro = long(30), terms = long(30).replace(/note/g, 'terms').slice(0, 1990);
  const d = print(saved({ intro, termsText: terms }));
  ok('a long note and long terms run on to more pages, whole', d.pages > 1 && d.flat.indexOf(flat(intro)) !== -1 && d.flat.replace(/ Page \d of \d/g, '').indexOf(flat(terms).slice(0, 200)) !== -1
    && terms.split('\n').every((l) => d.flat.indexOf(l.trim()) !== -1), d.pages);
  const low = Math.min(...d.words.filter((w) => !/Page \d|No Big Deal Solutions/.test(w.s)).map((w) => w.y));
  ok('…and nothing runs into the footer or off the side', low > 45 && Math.max(...d.words.map((w) => w.x)) < 612, low);
}
{
  const d = print(saved({ options: [{ text: 'Add heat cable on the north side', price: '900' }], taxOn: true, taxPct: '7' }));
  ok('tax prints as its own line and the total carries it', /Sales tax \(7%\)/.test(d.all) && /^\$462\.00$/m.test(d.all) && /^Total: \$7,062\.00$/m.test(d.all), d.all);
  ok('an add-on prints apart from the total, with the total it makes', /Optional add-ons/.test(d.all) && /Add heat cable on the north side/.test(d.all) && /^Total with option: \$8,025\.00$/m.test(d.all), d.all);
}
{
  const ky = Object.assign({}, LEAD, { address: '100 Example St, Florence, KY 41042', jobType: 'insurance' });
  const d = print(saved({ termsText: 'All of it up front.' }), { lead: ky });
  ok('a Kentucky insurance job prints its required terms, whatever was typed', /Nothing is due at signing/.test(d.all) && !/up front|card processing/.test(d.all), d.all);
}
{
  const oak = print(saved(), { brand: { legalName: 'Oak Exteriors', contact: { phone: '(555) 010-0100' } }, tenantRules: { depositConfig: () => ({ CASH_DEPOSIT_PCT: 0 }) } });
  ok('another company gets its own deposit rule, and nothing of NBD\'s', /Payment in full \(\$6,600\.00\) is due at completion/.test(oak.flat) && !/50% deposit|card processing|No Big Deal|420-7382/.test(oak.all), oak.all);
}
{
  // A quote built from job templates keeps its own paper: each job with its words.
  const lines = [{ text: 'Gutter replacement', price: '2400' }, { text: 'Downspouts', price: '1600' }], intro = 'New 6-inch gutters.\nNew downspouts.\nSizes are estimated today.';
  const paper = { key: QQ.paperKey({ lines, intro }), jobs: [{ name: 'Gutter replacement', text: 'New 6-inch gutters.' }, { name: 'Downspouts', text: 'New downspouts.' }], note: 'Sizes are estimated today.', tier: '', warranty: '' };
  const rec = saved({ lines, intro, paper });
  rec.quickQuote.paper = paper;
  const d = print(rec);
  ok('a job template quote prints each job\'s words once, and its note', d.words.filter((w) => w.s === 'New 6-inch gutters.').length === 1 && d.words.filter((w) => w.s === 'Sizes are estimated today.').length === 1, d.all);
}
{
  let said = '';
  try { print(saved(), { quickQuote: null }); } catch (e) { said = e.message; }
  ok('if the quote\'s wording did not load, no PDF is drawn without it', /payment terms did not load/.test(said), said);
  const other = print({ id: 'x', title: 'Fascia repair', amount: 640, lineItems: [{ description: 'Fascia', qty: 1, unitPrice: 640, total: 640 }] }, { quickQuote: null });
  ok('control: any other estimate prints as it did', /^QTY$/m.test(other.all) && !/Payment terms/.test(other.all));
}
{
  // The other papers, from the saved record: the preview and the server's PDF
  // share renderHtml; the customer's page reads the same model (portal.js).
  const server = require(path.join(ROOT, 'functions/quick-quote.js'));
  const m = server.modelFor({ quote: saved(), lead: LEAD, tenantKey: QQ.NBD_OWNER_UID, profile: null, kyInsurance: false }, []);
  const html = QQ.renderHtml(m), email = QQ.buildEmail(m, null);
  ok('the server\'s PDF prints the note and the same terms', html.indexOf('Color: Dark gray (final color to be confirmed)<br>Scope: Remove and haul away') !== -1 && html.indexOf(TERMS) !== -1);
  ok('the email carries the same terms', email.text.indexOf(TERMS) !== -1);
  const portal = K.read('functions/portal.js');
  ok('the customer\'s page is given the note, the add-ons and the terms', /safeEstimate\.quote = \{\s+intro: m\.intro,/.test(portal) && /terms: m\.terms\.text,/.test(portal));
}
t.done();
