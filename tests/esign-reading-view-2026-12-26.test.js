#!/usr/bin/env node
/**
 * tests/esign-reading-view-2026-12-26.test.js: the estimate contract at reading size on a phone.
 *
 * The signing page can show the contract's words in one column instead of its PDF pages. A homeowner signs from that
 * view, so it may never say more, less or something else than the PDF: this compares every word, in order, for each
 * kind of contract the builder makes. The browser half (how it looks and that it signs) is in esign-signer-flow.test.js.
 */
'use strict';
const path = require('path');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const E = require(path.join(ROOT, 'functions/estimate-esign-pdf.js'));

let passed = 0, failed = 0;
function ok(l, c, d) { if (c) { console.log('  ✓ ' + l); passed++; } else { console.log('  ✗ ' + l + (d ? ' — ' + String(d).slice(0, 300) : '')); failed++; } }

/** Every string the PDF draws, in drawing order. */
function drawn(bytes) {
  const s = Buffer.from(bytes);
  const L = s.toString('latin1');
  const out = [];
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(L))) {
    const st = m.index + m[0].length;
    let t;
    try { t = zlib.inflateSync(s.subarray(st, L.indexOf('endstream', st))).toString('latin1'); } catch (_) { continue; }
    for (const x of t.matchAll(/<([0-9A-Fa-f]*)> Tj/g)) out.push(Buffer.from(x[1], 'hex').toString('latin1'));
  }
  return out;
}
const words = (list) => list.join(' ').split(/\s+/).filter(Boolean);
/** The PDF's words without what paper alone needs: the running footer, and the column headings repeated on page 2. */
function paperWords(r, input) {
  const footer = [input.companyName, 'Estimate #' + input.estimateNumber].join('  ·  ');
  let heads = 0;
  const list = drawn(r.bytes).filter((t) => t !== footer && !/^Page \d+ of \d+$/.test(t));
  const out = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i] === 'Description' && list[i + 1] === 'Qty' && list[i + 2] === 'Amount' && heads++) { i += 2; continue; }
    out.push(list[i]);
  }
  return words(out);
}
/** The reading view's words, a signature block's in the order the PDF draws them (label, Date, name). */
const readWords = (blocks) => words(blocks.flatMap((b) => (
  b.k === 'text' ? [b.t] : b.k === 'rowhead' ? b.cells : b.k === 'row' ? [b.t, b.q, b.a] : b.k === 'sign' ? [b.t, 'Date', b.name] : [])));

const base = {
  companyName: 'Acme Roofing', sellerAddress: 'PO Box 1, Goshen, OH 45122', title: 'Roofing Contract', estimateNumber: 'EST-9',
  preparedDate: 'December 26, 2026', customer: { name: 'Nguyễn Thị <b>Hương</b>', address: '1 Main St', phone: '(513) 555-0142', email: 'pat@example.com' },
  lines: [], totalCents: 1500000, depositPlan: null, signers: [{ id: 'signer', name: 'Pat Homeowner' }],
};
const lines = (n) => Array.from({ length: n }, (_, i) => ({ name: 'Line item ' + (i + 1) + ' with a long description of the work on the roof deck — “as built”', quantity: i ? i + 1 : null, lineTotalCents: i % 3 ? 12345 * (i + 1) : null }));
// No state reads as Kentucky (the buyer's right to cancel prints), so one case names Ohio.
const CASES = {
  'no line items': {},
  '3 line items in Ohio': { state: 'OH', lines: lines(3), tierName: 'Preferred' },
  '45 line items over two pages': { lines: lines(45) },
  'a deposit plan': { depositPlan: { label: 'Due at signing', valueText: '$7,500.00', summary: 'Half now, half when done.', rows: [{ label: 'Deposit', due: 'at signing', amountText: '$7,500.00' }, { label: 'Balance', due: 'on completion', amountText: '$7,500.00' }] } },
  'the roof details': { state: 'OH', lines: lines(3), roofDetails: [{ label: 'Valleys', text: 'Closed-cut. Shingles from one side of the roof run across the valley.' }, { label: 'Pipe boots', text: 'New pipe boots. Color: Black.' }] },
  'two signers in Kentucky': { state: 'KY', signers: [{ id: 'signer', name: 'Pat Homeowner' }, { id: 'cosigner', name: 'Sam Homeowner' }] },
  'the clause set': { clauseSet: { refs: ['A_V1'], missing: [], party: { paragraphs: ['This is between **Acme** and the homeowner.'] }, partyBlock: { nameLine: 'Acme Roofing', byLine: 'By: Al Acme, Managing Member' },
    sections: [{ title: 'Warranty', items: [{ paragraphs: ['**Workmanship.** What we promise.', 'And a second paragraph.'] }, { byRef: true, paragraphs: ['Printed elsewhere.'] }] }] } },
};

(async () => {
  for (const [name, extra] of Object.entries(CASES)) {
    const input = Object.assign({}, base, extra);
    const r = await E.buildEstimateContractPdf(input);
    const a = paperWords(r, input);
    const b = readWords(r.readable);
    const at = a.findIndex((w, i) => w !== b[i]);
    ok(name + ': the reading view says every word of the PDF, in order (' + a.length + ')', a.length > 100 && a.length === b.length && at < 0,
      'pdf ' + a.length + ' / view ' + b.length + ' at ' + at + ': "' + a.slice(at, at + 6).join(' ') + '" vs "' + b.slice(at, at + 6).join(' ') + '"');
    const ids = r.readable.filter((x) => x.k === 'sign').flatMap((x) => [x.sig, x.date]);
    ok(name + ': and has every box the PDF has', JSON.stringify(ids) === JSON.stringify(r.fields.map((f) => f.id)), JSON.stringify(ids));
    // 16 CFR 429.1(a): the cancel statement stays bold and next to the signature; nothing sits between them but the parties' own lines.
    const k = r.readable.findIndex((x) => x.k === 'text' && /may cancel this transaction at any time/.test(x.t));
    ok(name + ': the cancel statement is bold, right above the signature', k > 0 && r.readable[k].b === 1 && r.readable.findIndex((x) => x.k === 'sign') > k
      && r.readable.findIndex((x) => x.k === 'sign') - k <= 7);
    ok(name + ': both notices of cancellation are there', r.readable.filter((x) => x.k === 'text' && x.t === 'NOTICE OF CANCELLATION').length === 2);
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
