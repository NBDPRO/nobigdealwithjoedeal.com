/**
 * tests/quick-quote-quantities-2026-12-30.test.js — J-135 A7.
 *
 * A Quick Quote line can carry a quantity, a unit and a price for each unit.
 * The customer reads "120 LF" and the line's price. The price for each foot is
 * the company's own: this holds every paper, the email, the customer's page
 * and the lines a contract or an invoice is made from to that. A line saved as
 * one flat price stays what it was. All names and prices here are made up.
 *
 * Zero deps. Run: node tests/quick-quote-quantities-2026-12-30.test.js
 */
'use strict';
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..');
const t = K.suite('Quick Quote quantities, and no per-foot price on paper (J-135 A7)');
const ok = t.ok;

const QQ = require(path.join(ROOT, 'docs/pro/js/quick-quote-logic.js'));
const PDF = require(path.join(ROOT, 'docs/pro/js/customer-estimate-pdf.js'));
const CR = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
const LAW = require(path.join(ROOT, 'docs/pro/js/ky-insurance-law.js'));
const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
const LEAD = { firstName: 'Pat', lastName: 'Sample', address: '100 Example Street, Dayton, OH 45402', customerId: 'NBD-0000' };
// The test quote: $6,600.00. Unit prices are odd on purpose, so none can be mistaken for a total.
const LINES = [{ text: '6-inch seamless aluminum gutters', qty: '120', unit: 'LF', unitPrice: '20.07' }, { text: '3x4 aluminum downspouts', qty: '80', unit: 'LF', unitPrice: '19.93' },
  { text: '3x4 elbows', qty: '10', unit: 'EA', unitPrice: '19.72' }, { text: 'Wide mesh gutter screens', qty: '120', unit: 'LF', unitPrice: '$20.00' }];
const RATES = /\b(20\.07|19\.93|19\.72|20\.00)\b|per (foot|LF)|\/ ?(LF|ft)/i;
const model = (over) => QQ.buildModel(Object.assign({ lines: LINES, lead: LEAD, quoteDate: '2026-12-30', validThrough: '2027-01-29', number: 'NBD-0000-Q261230-ABC1' }, over));
const saved = (over) => JSON.parse(JSON.stringify(Object.assign({ id: 'abc123def456' }, QQ.toEstimateRecord(model(over)))));
const draw = (est) => {
  const pdf = new jsPDF('p', 'mm', 'letter');
  PDF.draw(pdf, est, { lead: LEAD, brand: { legalName: 'No Big Deal Home Solutions', entityName: 'No Big Deal Solutions LLC' }, rows: CR, quickQuote: QQ, jurisdiction: LAW, jobs: [] });
  return [...Buffer.from(pdf.output('arraybuffer')).toString('latin1').matchAll(/([\d.]+) ([\d.]+) Td\s*\n?\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[3].replace(/\\([()\\])/g, '$1'));
};
const text = (html) => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

// ── The math ───────────────────────────────────────────────────────────────
{
  const m = model();
  ok('the four lines are quantity x unit price, and the total is $6,600.00', m.totals.lines.map((l) => l.cents).join() === '240840,159440,19720,240000' && m.totals.baseTotalCents === 660000, m.totals);
  ok('12.5 squares at $410.10 is $5,126.25', QQ.normalizeLines([{ text: 'x', qty: '12.5', unit: 'SQ', unitPrice: '410.10' }])[0].cents === 512625);
  ok('a quantity with no unit price keeps the flat price typed', JSON.stringify(QQ.normalizeLines([{ text: 'Elbows', qty: '10', unit: 'EA', price: '200' }])) === '[{"text":"Elbows","cents":20000,"qty":10,"unit":"EA"}]');
  const err = (l) => QQ.validate({ lines: [Object.assign({ text: 'Gutters' }, l)] });
  ok('0, -5, "ten" and 1.234 are not quantities', ['0', '-5', 'ten', '1.234'].every((q) => /needs a quantity above zero/.test(err({ qty: q, price: '5' })[0])), err({ qty: '0', price: '5' }));
  ok('a unit price with no quantity is stopped', /no quantity/.test(err({ unitPrice: '20', price: '5' })[0]), err({ unitPrice: '20', price: '5' }));
  ok('a unit price of zero or nonsense is stopped', ['0', 'abc'].every((u) => /unit price above zero/.test(err({ qty: '3', unitPrice: u, price: '9' })[0])));
  ok('a row with only a quantity is not dropped in silence', err({ text: '', qty: '4' }).length > 0 && QQ.normalizeLines([{ text: '', price: '', qty: '4' }]).length === 1);
  ok('a good quote has no problems', QQ.validate({ lines: LINES }).length === 0, QQ.validate({ lines: LINES }));
  ok('1,250 reads with its comma, 12.5 with its half', QQ.qtyText({ qty: 1250, unit: 'LF' }) === '1,250 LF' && QQ.qtyText({ qty: 12.5, unit: 'SQ' }) === '12.5 SQ' && QQ.qtyText({ text: 'flat' }) === '');
}

// ── What the customer reads ────────────────────────────────────────────────
{
  const est = saved({ options: [{ text: 'Heat cable', qty: '40', unit: 'LF', unitPrice: '20.07' }] });
  const said = draw(est), all = said.join('\n');
  ok('the PDF button\'s paper: each quantity, each line\'s price, $6,600.00', ['120 LF', '80 LF', '10 EA', '40 LF', '$2,408.40', 'Total: $6,600.00', 'QTY'].every((s) => said.indexOf(s) !== -1), all);
  ok('…with no unit price and no PRICE column', !RATES.test(all) && said.indexOf('PRICE') === -1, all);
  const back = QQ.buildModel(Object.assign(QQ.inputFromRecord(est), { lead: LEAD }));
  const html = text(QQ.renderHtml(back)), mail = QQ.buildEmail(back, null).text;
  ok('the emailed PDF and the preview: the same', /\|Quantity\|/.test(html) && /\|120 LF\|\$2,408\.40\|/.test(html) && /\|40 LF\|/.test(html) && /\$6,600\.00/.test(html) && !RATES.test(html), html);
  ok('the email shows no unit price', !RATES.test(mail), mail);
  // A contract, an invoice and the doc templates are all made from lineItems.
  const doc = JSON.stringify([est.lineItems, CR.buildDocLineItems(est)]);
  ok('the lines a contract or an invoice reads say the quantity and one flat price', /gutters \(120 LF\)/.test(doc) && !/20\.07|19\.93|19\.72|unitCents/.test(doc) && est.lineItems.every((l) => l.qty === 1 && l.rate === l.total), doc);
  ok('they still add up to $6,600.00', CR.buildDocLineItems(est).reduce((s, l) => s + Math.round(l.total * 100), 0) === 660000);
  // The customer's page, from the server's own lines.
  const src = K.read('functions/portal.js');
  const from = src.indexOf("const line = (name, cents, l)"), to = src.indexOf('safeEstimate.grandTotal = safeEstimate.total', from);
  ok('control: the server\'s block is found', from > 0 && to > from);
  const box = { QQ, t: back.totals, safeEstimate: {} };
  vm.runInNewContext(src.slice(from, to) + '; safeEstimate.options = t.options.map(l => line(QQ.lineWords(l), l.cents));', box);
  const page = JSON.stringify(box.safeEstimate);
  ok('the customer\'s page gets the quantity and never the unit price', /"quantity":"120 LF"/.test(page) && /Heat cable \(40 LF\)/.test(page) && !/unitCents|20\.07|2007/.test(page) && src.indexOf('options: t.options.map(l => line(QQ.lineWords(l), l.cents))') > to, page);
  ok('the quote record keeps the unit price for the company', est.quickQuote.lines[0].unitCents === 2007);
}
{
  const mixed = saved({ lines: [LINES[0], { text: 'Haul away the old gutters', price: '150' }] });
  ok('a flat line beside quantities says 1 lot', draw(mixed).indexOf('1 lot') !== -1 && /\|1 lot\|\$150\.00\|/.test(text(QQ.renderHtml(model({ lines: [LINES[0], { text: 'Haul away', price: '150' }] })))));
}

// ── Color and scope ────────────────────────────────────────────────────────
{
  const over = { intro: 'Thanks for having us out.', color: 'Dark gray (final color to be confirmed)', scope: 'Remove and haul away the old gutters' };
  const est = saved(over), again = QQ.buildModel(Object.assign(QQ.inputFromRecord(est), { lead: LEAD }));
  ok('they print under the note, each named, on every paper', again.intro === 'Thanks for having us out.\nColor: Dark gray (final color to be confirmed)\nScope: Remove and haul away the old gutters' && draw(est).indexOf('Color: ' + over.color) !== -1, again.intro);
  ok('saved and opened again, they are not doubled', est.quickQuote.intro === over.intro && QQ.toEstimateRecord(again).quickQuote.intro === over.intro && QQ.toEstimateRecord(again).quickQuote.scope === over.scope);
  ok('empty, neither prints', !/Color:|Scope:/.test(draw(saved()).join('\n')));
  ok('the wording check reads them', QQ.scanForbidden(QQ.customerText(model({ scope: 'fix storm damage' }))).length === 1);
}

// ── Quotes saved before this ───────────────────────────────────────────────
{
  const flat = [{ text: 'Gutters, 120 LF', price: '2400' }, { text: 'Elbows', price: '200' }];
  const m = model({ lines: flat });
  ok('a flat line is saved exactly as it was: words and one price', JSON.stringify(m.totals.lines) === '[{"text":"Gutters, 120 LF","cents":240000},{"text":"Elbows","cents":20000}]');
  ok('no quantity is guessed from its words, and no quantity column prints', !/Quantity|1 lot/.test(text(QQ.renderHtml(m))) && draw(saved({ lines: flat })).indexOf('QTY') === -1);
  const old = saved({ lines: flat });
  delete old.quickQuote.color; delete old.quickQuote.scope;
  ok('a record from before opens and prints the same total', QQ.buildModel(QQ.inputFromRecord(old)).totals.baseTotalCents === 260000 && draw(old).indexOf('Total: $2,600.00') !== -1);
}

// ── The editor's switch ────────────────────────────────────────────────────
{
  const ui = K.read('docs/pro/js/quick-quote.js');
  const a = ui.indexOf('  function blankRows('), b = ui.indexOf('  function inputForModel()');
  const box = { window: {}, QQ };
  vm.runInNewContext(ui.slice(a, b) + '; this.detailOn = detailOn; this.fromRecord = fromRecord;', box);
  const blank = { color: '', scope: '', lines: [{ text: '', price: '' }], options: [] };
  ok('the boxes are off until quickQuoteQty is on', box.detailOn(blank) === false);
  box.window.NBDFlags = { enabled: (f) => f === 'quickQuoteQty' };
  ok('…and on with it', box.detailOn(blank) === true);
  box.window.NBDFlags = null;
  const s = box.fromRecord(saved());
  ok('a quote that has quantities opens with them, switch or no switch', box.detailOn(s) === true && s.lines[0].qty === '120' && s.lines[0].unit === 'LF' && s.lines[0].unitPrice === '20.07' && s.lines[0].price === '2408.40', s.lines[0]);
  ok('opened and saved again, the total does not move', QQ.computeTotals({ lines: s.lines }).baseTotalCents === 660000);
}
t.done();
