/**
 * crew-pay-owed.js: pay the owner still owes the crew, as rows the server's profit figures can add up (2026-12-31).
 *
 * What someone earned on a job is on companies/{id}/jobCrewPay (the crew and pay screen, flag jobCrewPay); what they were
 * paid is an /expenses row. Until they are paid, the difference is a cost no expense shows, so a job read too well. The rules
 * are job-crew-pay-logic.js and sub-payments-logic.js, copied here byte for byte from docs/pro/js.
 *
 * The rows are for the math only: never saved, never a payment, never in a 1099 total or the year-end package. With nothing
 * saved on that screen this gives back the expenses it was given after one small read. A failed read throws.
 */
'use strict';
const C = require('./job-crew-pay-logic');

/**
 * expenses = the live /expenses rows, all of the company's or (with leadId) one customer's.
 * get(refOrQuery) = a transaction's read, or none for a plain one. jobsByLead() = { leadId: [jobs, oldest first] } | null.
 */
async function withPayOwed({ db, get, companyId, leadId, expenses, jobsByLead }) {
  const read = get || ((q) => q.get()), rows = (s) => (s.docs || []).map((d) => Object.assign({}, d.data(), { id: d.id }));
  const all = db.collection('companies/' + companyId + '/jobCrewPay'), records = rows(await read(leadId ? all.where('leadId', '==', leadId) : all));
  if (!records.length) return expenses;
  const roster = rows(await read(db.collection('companies/' + companyId + '/subs'))), jobs = (await jobsByLead()) || {}, by = {};
  const at = (j) => (j.createdAt && j.createdAt.toMillis ? j.createdAt.toMillis() : +new Date(j.createdAt || 0) || 0);
  (expenses || []).forEach((e) => { if (e && e.leadId) (by[e.leadId] = by[e.leadId] || []).push(e); });
  const got = C.withCrewRows(by, records, roster, (id) => (jobs[id] || []).slice().sort((a, b) => at(a) - at(b)).map((j) => j.id));
  return (expenses || []).concat(...Object.keys(got).map((id) => got[id].filter((e) => e.crewPay)));
}

module.exports = { withPayOwed };
