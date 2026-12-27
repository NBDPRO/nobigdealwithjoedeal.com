'use strict';
/*
 * A made-up customer, job and company for the paid-job packet's tests
 * (tests/job-packet*.test.js). No real customer, price or claim is in here.
 */
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1', BUCKET = 'nobigdeal-pro.firebasestorage.app';
const at = (d) => ({ toMillis: () => Date.parse(d + 'T15:00:00Z') });
const PICTURES = ['projects/algae-streaking-aerial-1.jpg', 'projects/apartment-complex-tearoff-1.jpg', 'projects/active-culdescac-crew.jpg', 'projects/brick-colonial-full-reroof-1.jpg', 'projects/after-brick-completed.jpg', 'projects/apartment-complex-complete-1.jpg', 'projects/after-new-roof.jpg'];
const photoUrl = (i) => `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/photos%2Fsample%2F${i}.jpg?alt=media&token=x`;

const CLAIM = { claimNumber: 'ZX-4477-A', insCarrier: 'Example Mutual', damageType: 'Hail', jobType: 'insurance', dateOfLoss: '2026-05-04' };
const PRIVATE = /ZX-?4477|Example\s*Mutual|\bhail\b|insurance|adjuster|deductible|date\s*of\s*loss/i;

const lead = (more) => Object.assign({ firstName: 'Pat', lastName: 'Sample', address: '123 Example Street, Cincinnati, OH 45202', userId: 'own', companyId: 'co', stage: 'closed', primaryEstimateId: 'e1' }, CLAIM, more);
const ROWS = [{ code: 'RFG 240-GAF-HDZ', name: 'GAF Timberline HDZ' }];
const estimate = (co) => ({ rows: ROWS, leadId: co === NBD ? 'lead1' : 'lead2', companyId: co, tier: 'better', name: 'Roof replacement', grandTotal: 8400, createdAt: at('2026-08-28'), signedAt: at('2026-08-30'), signedPrice: { totalCents: 840000, fields: { tier: 'better', rows: ROWS } } });
/** A paid deposit invoice, then the final one that takes the deposit off. */
const invoices = (co) => {
  const base = { leadId: co === NBD ? 'lead1' : 'lead2', companyId: co, status: 'paid', balanceDue: 0 };
  return {
    ['dep' + co]: Object.assign({}, base, { kind: 'deposit', invoiceNumber: 'INV-101', total: 3000, amountPaid: 3000, createdAt: at('2026-09-01'), paidAt: at('2026-09-03'), payments: [{ amount: 3000, at: at('2026-09-03'), method: 'check', reference: '1182' }] }),
    ['fin' + co]: Object.assign({}, base, { kind: 'final', estimateId: 'e' + (co === NBD ? 1 : 2), invoiceNumber: 'INV-102', total: 5400, amountPaid: 5400, createdAt: at('2026-10-02'), paidAt: at('2026-10-06'),
      items: [{ description: 'Roof replacement', quantity: 1, unitPrice: 8400, total: 8400 }, { description: `Less deposit paid (invoice ${('dep' + co).slice(0, 12)})`, credit: true, quantity: 1, unitPrice: -3000, total: -3000 }],
      payments: [{ amount: 5400, at: at('2026-10-06'), method: 'stripe', paymentIntentId: 'pi_madeup' }] }),
  };
};

function world() {
  const docs = new Map(Object.entries({
    'leads/lead1': lead({ companyId: NBD }), 'leads/lead2': lead({ primaryEstimateId: 'e2' }),
    'estimates/e1': estimate(NBD), 'estimates/e2': estimate('co'),
    'companyProfile/co': { brand: { legalName: 'Sample Roofing LLC', contact: { phone: '555-0100', email: 'office@example.com' }, colors: { primary: '#224466', accent: '#2E7D6B' } } },
  }));
  [NBD, 'co'].forEach((co) => Object.entries(invoices(co)).forEach(([id, v]) => docs.set('invoices/' + id, v)));
  const snap = (k) => ({ id: k.split('/').pop(), exists: docs.has(k), data: () => docs.get(k) });
  const col = (c, rules) => ({
    doc: (id) => ref(c + '/' + id),
    where: (f, _op, v) => col(c, rules.concat([[f, v]])),
    get: async () => ({ docs: [...docs.keys()].filter((k) => k.startsWith(c + '/') && !k.slice(c.length + 1).includes('/') && rules.every(([f, v]) => docs.get(k)[f] === v)).map(snap) }),
  });
  const ref = (k) => ({ get: async () => snap(k), set: async () => {}, collection: (c) => col(k + '/' + c, []) });
  return { docs, db: { doc: ref, collection: (c) => col(c, []) } };
}

const rep = (companyId, role) => ({ uid: companyId === NBD ? NBD : 'mgr', token: { companyId, role: role || 'company_admin' } });
const ask = (leadId, more) => Object.assign({ leadId, prefix: 'NBD' }, more);
const photos = (n) => Array.from({ length: n }, (_, i) => ({ url: photoUrl(i), phase: i < 2 ? 'before' : i < 3 ? 'during' : 'after', date: 'Sep 1' + i + ', 2026',
  caption: ['Old roof before we started', 'Hail damage, claim ZX-4477-A', 'Approved by Example Mutual', 'Finished roof from above', 'New ridge and vents', '', 'Front of the house'][i], location: ['Front slope', 'Back slope', '', '', 'Ridge', '', ''][i] }));
const nbdWarranty = () => ({ installDate: '2026-10-01', work: 'Roof replacement', tier: 'preferred', tierLabel: 'Preferred — NBD Pledge · 10-Year Labor Warranty (Transferable to One Owner)',
  tierTerms: 'NBD will return and correct any labor-related defect at no charge for 10 years from the installation date (written workmanship warranty). Transferable to one subsequent owner within 30 days of sale.',
  isPreferred: true, laborYears: 10, pledgeLine: 'NBD Pledge: Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly on this certificate and in your estimate.',
  workmanshipLine: 'Written workmanship (labor) warranty: 10 years from the installation date', manufacturerLine: 'Manufacturer warranty: per manufacturer — see your estimate' });
const otherWarranty = () => ({ installDate: '2026-10-01', work: 'Roof replacement', tier: 'preferred', tierLabel: 'Preferred', tierTerms: 'We fix any labor defect for 3 years.', workmanshipLine: 'Written workmanship (labor) warranty: We fix any labor defect for 3 years.', manufacturerLine: 'Manufacturer warranty: per manufacturer — see your estimate' });

module.exports = { NBD, BUCKET, PICTURES, PRIVATE, at, photoUrl, world, rep, ask, photos, lead, invoices, estimate, nbdWarranty, otherWarranty };
