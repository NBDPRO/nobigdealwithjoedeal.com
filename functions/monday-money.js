'use strict';
/**
 * monday-money.js — mondayMoneyEmail (2026-12-27, J-058): Monday 07:45 Eastern,
 * ONE email to the platform owner (NBD_OWNER_UID, the address on their user
 * doc, nobody else): last week's lead spend and jobs won by source, the margins
 * of the jobs finished last week, and unpaid balances. It runs on the server, so
 * it needs no computer of Joe's. Rules and wording: monday-money-logic.js.
 *
 * Why an email and not the Agent inbox: every company_admin can read agent_inbox,
 * and spend, cost and margin are owner-only (owner-weekly-digest.js leaves them
 * out for that reason).
 *
 * Reads the owner's company only. Writes nothing. NOTHING goes to a customer, a
 * rep or another company. A read that fails is said in the email, never shown as
 * $0; if the customers themselves cannot be read, the run throws (the heartbeat
 * reports it) instead of mailing empty numbers.
 *
 * Gate: MONDAY_MONEY_ENABLED=true. Anything else computes and LOGS counts only.
 */
const { onSchedule } = require('./integrations/heartbeat'); // heartbeat-wrapped drop-in for firebase-functions/v2/scheduler
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { Resend } = require('resend');
const { resendRejected, resendErrorMessage } = require('./resend-guard');
const SystemMail = require('./system-mail'); // [NBD Pro System] label for the owner's own digests
const AM = require('./agent-mcp-logic');
const M = require('./monday-money-logic');

const { withPayOwed } = require('./crew-pay-owed');

const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const EMAIL_FROM = defineSecret('EMAIL_FROM');
const OWNER = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const enabled = () => process.env.MONDAY_MONEY_ENABLED === 'true';
const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || ''));

// The company's docs under any of its owner fields, de-duplicated (solo accounts own by uid, team accounts by companyId).
async function docsOf(db, collection, companyId, fields) {
  const snaps = await Promise.all(fields.map((f) => db.collection(collection).where(f, '==', companyId).get()));
  const byId = {};
  snaps.forEach((s) => s.docs.forEach((d) => { byId[d.id] = Object.assign({ id: d.id }, d.data()); }));
  return Object.values(byId);
}
async function jobsByLead(db, companyId) {
  const snaps = await Promise.all(['companyId', 'userId'].map((f) => db.collectionGroup('jobs').where(f, '==', companyId).get()));
  return require('./jobs-logic').jobsByLeadFromDocs(snaps.reduce((all, s) => all.concat(s.docs), []));
}
/** The owner's monthly ad spend, credits and platform lead counts: {} = none typed yet, a throw = could not read (never "none"). */
async function spendDoc(db, companyId) {
  const s = await db.doc('companies/' + companyId + '/owner_numbers/lead_spend').get();
  const d = (s.exists && s.data()) || {}, map = (m) => (m && typeof m === 'object' ? m : {});
  return { months: map(d.months), credits: map(d.credits), leadCounts: map(d.leadCounts) };
}
/**
 * The rows written when a marketplace lead did not get through (marketplace-alert-logic.js, lead-alert-watchdog.js).
 * No companyId on one means it is the platform owner's own, the rule both writers follow; another company's is never read.
 */
async function deliveryAlerts(db, companyId) {
  const kinds = ['delivery-failure', 'lead-alert-watchdog'];
  const snaps = await Promise.all([companyId, null].flatMap((c) => kinds.map((k) => db.collection('alert_outbox').where('companyId', '==', c).where('kind', '==', k).get())));
  return snaps.reduce((all, s) => all.concat(s.docs.map((d) => d.data() || {})), []);
}

async function gather(db, companyId, nowMs, log) {
  const soft = (what, p) => p.catch((e) => { log.warn('monday_money_read_failed', { what, err: e && e.message }); return null; });
  const leads = await docsOf(db, 'leads', companyId, ['companyId', 'userId']);
  const [jobs, invoices, expenses, spend, alerts, profile] = await Promise.all([
    soft('jobs', jobsByLead(db, companyId)),
    soft('invoices', docsOf(db, 'invoices', companyId, ['companyId', 'createdBy'])),
    // Pay still owed to the crew counts as labor (crew-pay-owed.js): unreadable = the margins say so, never "nothing owed".
    soft('expenses', docsOf(db, 'expenses', companyId, ['companyId', 'userId']).then((e) => withPayOwed({ db, companyId, expenses: e, jobsByLead: () => jobsByLead(db, companyId) }))),
    soft('spend', spendDoc(db, companyId)),
    soft('deliveryAlerts', deliveryAlerts(db, companyId)),
    soft('profile', db.doc('companyProfile/' + companyId).get().then((s) => (s.exists ? s.data() || {} : {}))),
  ]);
  const p = profile || {};
  const tz = [p.timezone, p.timeZone].find((z) => typeof z === 'string' && z && z.length <= 64 && AM.validTimeZone(z)) || 'America/New_York';
  return { leads, jobsByLead: jobs, invoices, expenses, spendMonths: spend && spend.months, spendDoc: spend, deliveryAlerts: alerts, nowMs, tz };
}

/** One run. Every dependency is injected so the test drives it with fakes. */
async function runMondayMoney({ db, nowMs, live, apiKey, from, makeResend, log = logger, owner = OWNER }) {
  const user = await db.doc('users/' + owner).get();
  const to = user.exists ? (user.data() || {}).email : '';
  if (!isEmail(to)) { log.warn('monday_money_no_owner_email', { owner }); return { status: 'no-email' }; }

  const d = M.build(await gather(db, owner, nowMs, log));
  // Counts only: no name, no amount in a log line.
  const counts = {
    week: d.week.from, leads: d.sources.leads, won: d.sources.won, spendComplete: d.sources.spendComplete,
    finished: d.margins ? d.margins.recent.length : null, withMargin: d.margins ? d.margins.counted : null,
    costsMissing: d.margins ? d.margins.missing.length : null, owing: d.owed ? d.owed.rows.length : null,
  };
  if (!live) return Object.assign({ status: 'dry-run' }, counts);
  if (!apiKey) { log.warn('monday_money_no_resend_key', { owner }); return Object.assign({ status: 'no-key' }, counts); }

  const mail = M.render(d);
  const response = await makeResend(apiKey).emails.send({
    from: SystemMail.systemFrom(from || 'Joe Deal <jd@nobigdealwithjoedeal.com>', process.env),
    to, subject: SystemMail.systemSubject(mail.subject), html: mail.html, text: mail.text,
  });
  // Throw: the heartbeat reports the failed run, so a missing Monday email is noticed.
  if (resendRejected(response)) throw new Error('mondayMoneyEmail: ' + resendErrorMessage(response));
  return Object.assign({ status: 'sent' }, counts);
}

exports.mondayMoneyEmail = onSchedule(
  { schedule: '45 7 * * 1', timeZone: 'America/New_York', secrets: [RESEND_API_KEY, EMAIL_FROM], maxInstances: 1, timeoutSeconds: 300, memory: '512MiB' },
  async () => {
    const r = await runMondayMoney({ db: getFirestore(), nowMs: Date.now(), live: enabled(),
      apiKey: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM, makeResend: (key) => new Resend(key) });
    logger.info('monday_money_run', r);
  },
);
exports._test = { runMondayMoney, gather, OWNER };
