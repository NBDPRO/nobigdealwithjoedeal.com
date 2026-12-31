/**
 * job-crew-pay-logic.js: the pure rules behind "Who's going?" and "Who went, and what did you pay?" (flag jobCrewPay,
 * off unless it is switched on, 2026-12-31). No DOM, no Firestore, no clock: the caller passes "today".
 *
 * One record per job, companies/{id}/jobCrewPay/{lead or lead__job}, holds the plan and what happened: who, how each is
 * paid and what that comes to. The money itself is NOT here. A payment is an /expenses row like every other cost, so
 * nothing is counted twice, and "still owed" is what someone earned minus the live payments to them on this job.
 *
 * Money is integer cents. Pay is cost data: nothing here builds customer-facing text. Whether someone is crew or a 1099
 * sub is the owner's own label: this file decides nothing from it.
 *
 * window.NBDJobCrewPayLogic + module.exports. Tests: tests/job-crew-pay-2026-12-31.test.js.
 */
(function (root) {
  'use strict';

  const MAX_PEOPLE = 12, MAX_LOG = 80, MAX_CENTS = 99999999, DUP_DAYS = 5, EVENING = 17;
  const BASES = [['full', 'Full day'], ['half', 'Half day'], ['job', 'Set price'], ['sq', 'Per square'], ['ft', 'Per foot'], ['other', 'Other']];
  const ADJUST = [['', 'Nothing'], ['extra', 'Extra work'], ['materials', 'Materials they bought'], ['off', 'Take off']];
  // rule word for paymentMethod (firestore.rules validExpenseMoney); a card keeps which card in paidFrom.
  const HOW = [['cash', 'Cash'], ['check', 'Check'], ['zelle', 'Zelle'], ['card', 'Card'], ['other', 'Other']];
  const CARDS = [['business_credit_card', 'Business credit card'], ['business_debit_card', 'Business debit card'], ['personal_card', 'Personal card']];
  const LABELS = [['crew', 'My crew'], ['sub', '1099 sub'], ['', 'Not sure yet']];
  const FINISHED = ['install_complete', 'final_photos', 'deductible_collected', 'invoiced', 'final_payment', 'collections', 'closed', 'warranty_repaired'];
  // The words Lincoln cleared for the ended-insurance stop (#3971).
  const LAPSED = 'Sub insurance has ended. This sub can\'t work until a current certificate is on file.';
  const ENDS_FIRST = 'Sub insurance ends before this job is finished. Put a current certificate on file or pick another sub before scheduling.';

  const SP = () => (root && root.NBDSubPaymentsLogic) || (typeof require === 'function' ? require('./sub-payments-logic.js') : null);
  const str = (v) => String(v == null ? '' : v).trim();
  const has = (pairs, k) => pairs.some((p) => p[0] === k);
  const labelIn = (pairs, k) => (pairs.find((p) => p[0] === k) || ['', ''])[1];
  const usd = (c) => (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const count = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  const cents = (v) => SP().parseCents(v);
  // Quantities keep two decimals (24.33 squares).
  const qtyOf = (v) => { const s = str(v).replace(/,/g, ''); return /^\d{1,5}(\.\d{1,2})?$/.test(s) ? Math.round(parseFloat(s) * 100) / 100 : 0; };

  /** One record per job. The lead's own record when the customer has no job ids. */
  function docIdFor(leadId, jobId) { return str(leadId) + (str(jobId) ? '__' + str(jobId) : ''); }

  /**
   * Which of the customer's jobs (ids, oldest first) a saved thing belongs to: its own, or the FIRST one when it has no
   * job or names a job they no longer have. The same rule as customer-jobs.js costsByJob, so two panels never disagree.
   */
  const jobOf = (x, ids) => { const j = (x && x.jobId) || null, list = ids || []; return !list.length ? j : list.indexOf(j) !== -1 ? j : list[0]; };
  /** The saved record that is this job's. */
  function pick(records, jobId, ids) {
    const list = records || [], j = str(jobId) || null;
    return list.find((r) => (r.jobId || null) === j) || list.find((r) => jobOf(r, ids) === j) || null;
  }

  // ── one person's pay ──
  function payOf(l) {
    const base = l.basis === 'day' ? l.full * l.fullCents + l.half * l.halfCents
      : l.basis === 'sq' || l.basis === 'ft' ? Math.round(l.qty * l.rateCents) : l.rateCents;
    return base + (l.adjKind === 'off' ? -1 : l.adjKind ? 1 : 0) * l.adjCents;
  }
  function sayLine(l) {
    const main = l.basis === 'day' ? [l.full ? count(l.full, 'full day') : '', l.half ? count(l.half, 'half day') : ''].filter(Boolean).join(' and ')
      : l.basis === 'sq' ? count(l.qty, 'square') + ' at ' + usd(l.rateCents)
        : l.basis === 'ft' ? l.qty + ' ft at ' + usd(l.rateCents)
          : l.basis === 'job' ? 'Set price' : 'Other' + (l.note ? ', ' + l.note : '');
    return main + (l.adjKind && l.adjCents ? ', ' + { extra: 'extra work ', materials: 'materials they bought ', off: 'taken off ' }[l.adjKind] + usd(l.adjCents) : '');
  }

  // A Social Security or employer ID number never goes in a note here (same patterns as firestore.rules _subTextOk).
  const TAX_ID = /(^|[^0-9])(\d{3}[- .]\d{2}[- .]\d{4}|\d{2}[ -]\d{7}|\d{9})([^0-9]|$)/;
  /** What was typed for one person -> a clean line, or { error }. */
  function cleanLine(f) {
    const i = f || {}, name = str(i.name).slice(0, 80);
    if (!str(i.subId) || !name) return { error: 'Pick who it is again.' };
    const l = { subId: str(i.subId).slice(0, 128), name: name, basis: str(i.basis), full: 0, half: 0, fullCents: 0, halfCents: 0, qty: 0, rateCents: 0, adjKind: '', adjCents: 0, note: str(i.note).slice(0, 200), payCents: 0 };
    if (['day', 'job', 'sq', 'ft', 'other'].indexOf(l.basis) === -1) return { error: 'Say how ' + name + ' is paid.' };
    if (l.basis === 'day') {
      l.full = Math.max(0, Math.min(60, parseInt(i.full, 10) || 0)); l.half = Math.max(0, Math.min(60, parseInt(i.half, 10) || 0));
      if (!l.full && !l.half) return { error: 'Say how many full or half days for ' + name + '.' };
      l.fullCents = l.full ? cents(i.fullRate) : 0; l.halfCents = l.half ? cents(i.halfRate) : 0;
      if ((l.full && !l.fullCents) || (l.half && !l.halfCents)) return { error: 'Put in the day pay for ' + name + '.' };
    } else {
      l.rateCents = cents(i.rate);
      if (!l.rateCents) return { error: 'Put in the pay for ' + name + '.' };
      if (l.basis === 'sq' || l.basis === 'ft') { l.qty = qtyOf(i.qty); if (!l.qty) return { error: 'Put in how many ' + (l.basis === 'sq' ? 'squares' : 'feet') + ' for ' + name + '.' }; }
      if (l.basis === 'other' && !l.note) return { error: 'Say in a few words how ' + name + ' is paid.' };
    }
    if (str(i.adjKind)) {
      if (!has(ADJUST, str(i.adjKind))) return { error: 'Pick why the pay changes for ' + name + '.' };
      l.adjKind = str(i.adjKind); l.adjCents = cents(i.adj);
      if (!l.adjCents) return { error: 'Put in how much to add or take off for ' + name + '.' };
    }
    if (TAX_ID.test(l.note)) return { error: 'Leave tax ID numbers out of the note for ' + name + '.' };
    l.payCents = payOf(l);
    if (l.payCents <= 0) return { error: 'The pay for ' + name + ' comes to nothing. Check the amounts.' };
    if (l.payCents > MAX_CENTS) return { error: 'The pay for ' + name + ' is too large. Check the amounts.' };
    return { line: l };
  }
  function cleanLines(forms) {
    const out = [], seen = {};
    if ((forms || []).length > MAX_PEOPLE) return { error: 'That is more than ' + MAX_PEOPLE + ' people. Take someone off.' };
    for (const f of forms || []) {
      const c = cleanLine(f);
      if (c.error) return c;
      if (seen[c.line.subId]) return { error: c.line.name + ' is on the list twice.' };
      seen[c.line.subId] = true; out.push(c.line);
    }
    return { lines: out };
  }

  const money = (c) => (c ? (c / 100).toFixed(c % 100 ? 2 : 0) : '');
  /** A saved line -> the form, for a change. */
  function formOf(l) {
    return { subId: l.subId, name: l.name, basis: l.basis, full: l.full, half: l.half, fullRate: money(l.fullCents), halfRate: money(l.halfCents), qty: l.qty || '', rate: money(l.rateCents), adjKind: l.adjKind || '', adj: money(l.adjCents), note: l.note || '' };
  }
  /** A person just tapped: last time's way of being paid, else a full day at the company's own day rates. */
  function blankForm(person, known, rates, squares) {
    const k = known || {}, basis = has([['day'], ['job'], ['sq'], ['ft'], ['other']], k.basis) ? k.basis : 'day';
    return {
      subId: person.id, name: str(person.name), basis: basis, full: basis === 'day' ? 1 : 0, half: 0,
      fullRate: money(k.fullCents || (rates && rates.fullCents)), halfRate: money(k.halfCents || (rates && rates.halfCents)),
      qty: basis === 'sq' && squares ? squares : '', rate: basis === 'sq' || basis === 'ft' ? money(k.rateCents) : '', adjKind: '', adj: '', note: '',
    };
  }
  /** What to remember about a person for next time (their own way of being paid, never a set price for one job). */
  function rememberOf(l, known) {
    const k = known || {}, o = { basis: l.basis, fullCents: l.fullCents || k.fullCents || 0, halfCents: l.halfCents || k.halfCents || 0, rateCents: (l.basis === 'sq' || l.basis === 'ft') ? l.rateCents : k.rateCents || 0, label: str(k.label) };
    const same = ['basis', 'fullCents', 'halfCents', 'rateCents'].every((x) => (k[x] || (x === 'basis' ? '' : 0)) === o[x]);
    return same ? null : o;
  }

  // ── payments ──
  const dayNum = (v) => SP().dayNum(v);
  /** A live labor payment (sub or crew). An estimate is not money paid. */
  function isLaborPayment(e) { return !!e && e.deleted !== true && e.estimated !== true && e.costType !== 'overhead' && (e.category === 'subcontractor' || e.category === 'direct_labor') && SP().centsOf(e) !== 0; }
  /** Direct costs on this job that are not labor and not a lead fee (the auditor's own exclusion). */
  function isOtherCost(e) { return !!e && e.deleted !== true && e.costType === 'direct' && ['subcontractor', 'direct_labor', 'lead_acquisition'].indexOf(e.category) === -1; }
  /** The customer's cost rows that belong to this job (all of them while the customer has one job or none listed). */
  function rowsForJob(rows, jobId, ids) {
    const j = str(jobId) || null;
    return (rows || []).filter((e) => !j || (ids || []).length < 2 || jobOf(e, ids) === j);
  }
  /** The roster entry someone is on now: an entry merged into another (set aside, its name an alias there) is that other one. */
  function rosterOf(name, subId, roster) {
    const s = SP().resolveSub(name, subId, roster);
    return (!s || s.active === false ? SP().resolveSub(s ? s.name : name, null, (roster || []).filter((x) => x.active !== false)) : null) || s;
  }
  function whoIs(e, roster) { const s = rosterOf(e.supplier, e.subId, roster); return s ? s.id : ''; }

  /**
   * The job in money. rec = the record or null, rows = this job's /expenses rows.
   * -> { people: [{ subId, name, plan, did, planCents, earnedCents, paidCents, owedCents, costCents, payments[] }],
   *      others[] (labor payments to nobody on the list), planCents, laborCents, paidCents, owedCents, otherCents,
   *      answered, leftCents|null }
   * Labor is what each person EARNED or was PAID, whichever is more, so pay still owed counts before it is paid. Money they
   * gave back (a credit) comes off it: it is not pay they are owed again.
   * leftCents stays null until the "who went" question is answered: labor that is missing never reads as profit.
   */
  function standing(rec, rows, roster, priceCents) {
    const r = rec || {}, plan = r.plan || [], did = r.did || [], answered = r.didState === 'people' || r.didState === 'none';
    const pays = (rows || []).filter(isLaborPayment), by = {}, order = [];
    const at = (id, name) => { if (!by[id]) { by[id] = { subId: id, name: name, plan: null, did: null, planCents: 0, earnedCents: 0, paidCents: 0, backCents: 0, payments: [] }; order.push(id); } return by[id]; };
    const idOf = (l) => (rosterOf(l.name, l.subId, roster) || { id: l.subId }).id;
    plan.forEach((l) => { const p = at(idOf(l), l.name); p.plan = l; p.planCents += l.payCents; });
    did.forEach((l) => { const p = at(idOf(l), l.name); p.did = l; p.earnedCents += l.payCents; });
    const others = [];
    pays.forEach((e) => {
      const id = whoIs(e, roster), hit = id && (roster || []).find((s) => s.id === id);
      if (!id) { others.push(e); return; }
      const p = at(id, hit ? hit.name : str(e.supplier)); p.payments.push(e); p.paidCents += SP().centsOf(e); p.backCents += Math.max(0, -SP().centsOf(e));
    });
    const people = order.map((id) => Object.assign(by[id], { owedCents: Math.max(0, by[id].earnedCents - by[id].paidCents - by[id].backCents), costCents: Math.max(by[id].earnedCents, by[id].paidCents + by[id].backCents) - by[id].backCents }));
    const sum = (list, f) => list.reduce((n, x) => n + f(x), 0), otherPaid = sum(others, SP().centsOf);
    const labor = sum(people, (p) => p.costCents) + otherPaid, other = sum((rows || []).filter(isOtherCost), SP().centsOf);
    return {
      people: people, others: others, answered: answered,
      planCents: sum(people, (p) => p.planCents), laborCents: labor, paidCents: sum(people, (p) => p.paidCents) + otherPaid,
      owedCents: sum(people, (p) => p.owedCents), otherCents: other,
      leftCents: answered && priceCents > 0 ? priceCents - labor - other : null,
    };
  }
  /**
   * What the other profit screens add to the costs they read, so a job never looks better than it is before the crew is
   * paid. Never saved and never an expense: a total of money spent, a 1099 total or a bank match must not see these.
   *   crewPay 'owed'  what one person earned and hasn't been paid yet, as a direct labor cost
   *   crewPay 'none'  just the owner went, on every one of the customer's jobs: no labor is missing
   *   crewPay 'open'  people were planned and nobody has said who went: labor is still missing, whatever is logged
   * rows, ids = this customer's /expenses rows and their job ids, oldest first. With no ids (none, or they couldn't be read)
   * the ones named on the answers and the costs stand in, so one job's payment never settles another's.
   * An estimated labor cost on the same job stands in for part of what is owed: only what is over it is added.
   */
  function crewRows(leadId, records, rows, roster, known) {
    const recs = (records || []).filter((r) => r && r.leadId === leadId), out = [];
    const ids = known && known.length ? known : recs.concat(rows || []).map((x) => x.jobId || null).filter((j, i, a) => j && a.indexOf(j) === i), jobs = ids.length ? ids : [null];
    const guess = (e) => !!e && e.deleted !== true && e.estimated === true && e.costType === 'direct' && (e.category === 'subcontractor' || e.category === 'direct_labor');
    const mine = jobs.map((j) => pick(recs, j, ids)), saved = mine.filter(Boolean);
    const add = (kind, jobId, more) => out.push(Object.assign({ crewPay: kind, leadId: leadId, jobId: jobId || null, category: 'subcontractor', costType: 'direct', auditKind: 'sub', amountCents: 0, taxCents: 0 }, more));
    mine.forEach((r, i) => {
      if (!r || r.didState !== 'people') return;
      const own = rowsForJob(rows, jobs[i], ids);
      let counted = own.filter(guess).reduce((n, e) => n + SP().centsOf(e), 0);
      standing(r, own, roster, 0).people.forEach((p) => {
        const off = Math.max(0, Math.min(counted, p.owedCents)), left = p.owedCents - off;
        counted -= off;
        if (left) add('owed', jobs[i], { supplier: p.name, subId: p.subId, amountCents: left });
      });
    });
    if (saved.some((r) => r.planState === 'people' && !r.didState)) add('open', null);
    else if (saved.length && saved.length === mine.length && saved.every((r) => r.didState === 'none')) add('none', null);
    return out;
  }
  /** Every customer with a saved answer: { leadId: rows } -> the same with crewRows added. Customers with none are untouched. */
  function withCrewRows(byLead, records, roster, idsOf) {
    const out = Object.assign({}, byLead);
    (records || []).map((r) => r.leadId).filter((x, i, a) => x && a.indexOf(x) === i).forEach((id) => {
      const extra = crewRows(id, records, out[id] || [], roster, (idsOf && idsOf(id)) || []);
      if (extra.length) out[id] = (out[id] || []).concat(extra);
    });
    return out;
  }
  const pctOf = (part, whole) => (whole > 0 ? Math.round(part / whole * 100) : null);

  /**
   * A payment that may already be on the books: the same person, the same amount, within five days, on ANY job.
   * A name close to theirs counts too ("Marco R" typed on another screen). Quiet when this job still owes them at least
   * that much, unless the other one has no job yet (it may be this one). owedCents has to come from the same fresh rows.
   */
  function alreadyThere(o) {
    const d = dayNum(o.date), mine = whoIs({ supplier: o.name, subId: o.subId }, o.roster) || o.subId, key = SP().payeeKey(o.name);
    return (o.rows || []).find((e) => {
      // One payment over several jobs is several rows: the whole amount counts as well as this part of it.
      if (!isLaborPayment(e) || (SP().centsOf(e) !== o.cents && e.splitCents !== o.cents)) return false;
      const id = whoIs(e, o.roster), close = !id && SP().similarKeys(SP().payeeKey(e.supplier), key);
      if (id !== mine && !close) return false;
      const x = dayNum(e.date);
      if (x == null || d == null || Math.abs(x - d) > DUP_DAYS) return false;
      // The whole of a payment over several jobs, again: pay still owed on this one job doesn't explain that.
      return SP().needsJob(e) || close || e.splitCents === o.cents || o.owedCents < o.cents;
    }) || null;
  }

  /** One payment to one person -> the /expenses fields, or { error }. */
  function paymentFields(o) {
    if (!has(HOW, o.how)) return { error: 'Say how you paid ' + o.name + '.' };
    if (o.how === 'card' && !has(CARDS, o.card)) return { error: 'Which card did you use for ' + o.name + '?' };
    const no = o.how === 'check' ? str(o.checkNo).replace(/[^0-9A-Za-z-]/g, '').slice(0, 20) : '';
    const b = SP().buildPayment({ who: o.name, subId: o.subId, amount: o.amount, method: o.how === 'card' ? 'other' : o.how, date: o.date, note: o.note, leadId: o.leadId, proofPaths: o.proofPaths || [] }, { roster: o.roster, jobIdFor: () => str(o.jobId) || null });
    if (b.error) return { error: o.name + ': ' + b.error };
    if (o.today && str(o.date) > o.today) return { error: o.name + ': the day it was paid can’t be in the future.' };
    if (no) b.fields.checkNumber = no;
    if (o.how === 'card') b.fields.paidFrom = o.card;
    return b;
  }

  /**
   * One payment over several jobs. total = what was typed, others = [{ leadId, jobId, name, amount }].
   * -> { here (cents left for this job), parts: [{ leadId, jobId, cents }] } or { error }. The parts always add up to the payment.
   */
  function splitOf(total, others) {
    const whole = cents(total), parts = [];
    for (const o of others || []) {
      const c = cents(o.amount);
      if (!str(o.leadId)) return { error: 'Pick the other job this payment covers.' };
      if (!(c > 0)) return { error: 'How much of it was for ' + o.name + '?' };
      parts.push({ leadId: str(o.leadId), jobId: str(o.jobId) || null, cents: c });
    }
    const here = whole - parts.reduce((n, p) => n + p.cents, 0);
    return parts.length && !(here > 0) ? { error: 'The other jobs add up to the whole payment or more, so nothing is left for this one.' } : { here: here, parts: parts };
  }

  /**
   * Why this person can't be picked for work that hasn't happened yet, or ''. Same rule as production-logic.js
   * insuranceStop (#3971): a certificate on file that has ended, or ends before the job does. None on file is not a stop,
   * and "who went" never asks: a finished job may still say who did it.
   */
  function insuranceStop(sub, endYmd, today) {
    const s = sub || {}, dates = [str(s.insuranceExpiry) || str(s.glExpiry), s.wcExempt === true ? '' : str(s.wcExpiry)].filter((d) => /^\d{4}-\d\d-\d\d$/.test(d));
    return dates.some((d) => d < today) ? LAPSED : endYmd && dates.some((d) => d < endYmd) ? ENDS_FIRST : '';
  }

  // ── when it asks ──
  /**
   * job = { stage, lost, start, end } ('YYYY-MM-DD' or ''), now = { today, hour }.
   * 'before' = work is on the calendar and nobody is picked; 'after' = the work days are over (or the job reads finished)
   * and nobody said who went. '' = nothing to ask. `later` = they tapped "Ask me later" and the day hasn't come yet.
   */
  function dueOf(rec, job, now) {
    const r = rec || {}, j = job || {}, stage = str(j.stage).toLowerCase();
    if (r.didState || j.lost) return { ask: '', later: false };
    const over = FINISHED.indexOf(stage) !== -1 || (!!j.end && (j.end < now.today || (j.end === now.today && now.hour >= EVENING)));
    const ask = over ? 'after' : j.end && !r.planState ? 'before' : '';
    return { ask: ask, later: !!ask && r.askOn > now.today };
  }

  const plusDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  /**
   * What Home asks about. jobs = [{ leadId, jobId, name, stage, lost, start, end, doneYmd }], idsOf(leadId) = their job ids.
   * Before: work starts today or tomorrow and nobody is picked. After: the work ended in the last HOME_DAYS days, or a plan
   * was saved for it. An older job is never asked about here, so switching this on doesn't bring up every finished job.
   */
  const HOME_DAYS = 14;
  function homeAsks(jobs, records, idsOf, now) {
    const from = plusDays(now.today, -HOME_DAYS), soon = plusDays(now.today, 1), out = [];
    (jobs || []).forEach((j) => {
      const rec = pick((records || []).filter((r) => r.leadId === j.leadId), j.jobId, (idsOf && idsOf(j.leadId)) || []), d = dueOf(rec, j, now), last = j.end || j.doneYmd || '';
      if (!d.ask || d.later || !(d.ask === 'before' ? j.start <= soon : (rec && rec.planState) || last >= from)) return;
      out.push({ ask: d.ask, leadId: j.leadId, jobId: j.jobId || null, name: j.name, day: d.ask === 'before' ? j.start : last, started: j.start < now.today, skips: (rec && rec.skips) || 0 });
    });
    return out.sort((a, b) => (a.ask === b.ask ? (a.day < b.day ? -1 : a.day > b.day ? 1 : 0) : a.ask === 'after' ? -1 : 1));
  }

  /** Is there anything to show? Not on a lead that isn't work yet: no dates, not sold, nothing saved and nobody paid. */
  function shows(rec, rows, job, committed, now) {
    const stage = str(job && job.stage).toLowerCase();
    return !!rec || !(job && job.current) || !!dueOf(rec, job, now).ask || (rows || []).some(isLaborPayment) || FINISHED.indexOf(stage) !== -1 || (committed || []).indexOf(stage) !== -1;
  }

  // ── changes to the record ──
  function diff(before, after, word) {
    const out = [], was = before || [], now = after || [];
    now.forEach((l) => {
      const o = was.find((x) => x.subId === l.subId);
      if (!o) out.push('added ' + l.name + ' to ' + word + ', ' + sayLine(l) + ', ' + usd(l.payCents));
      else if (sayLine(o) !== sayLine(l) || o.payCents !== l.payCents || o.note !== l.note) out.push(l.name + ' changed from ' + sayLine(o) + ' (' + usd(o.payCents) + ') to ' + sayLine(l) + ' (' + usd(l.payCents) + ')');
    });
    was.forEach((o) => { if (!now.some((l) => l.subId === o.subId)) out.push('took ' + o.name + ' off ' + word + ', ' + sayLine(o) + ', ' + usd(o.payCents)); });
    return out;
  }
  /**
   * The next version of the record. what = { plan: lines | 'none' } or { did: lines | 'none' } or { askOn }.
   * Old values stay in `log`; the first answer is not a change, so it logs nothing. rev goes up by one each save, so
   * two phones can't quietly write over each other (firestore.rules checks it).
   */
  function next(rec, what, who) {
    const r = rec || {}, log = (r.log || []).slice(), at = who.now, say = (t) => log.push({ at: at, by: who.uid, what: t.slice(0, 300) });
    const d = { leadId: who.leadId, jobId: str(who.jobId) || null, planState: r.planState || '', plan: r.plan || [], didState: r.didState || '', did: r.did || [], skips: r.skips || 0, askOn: r.askOn || '', log: log, rev: (r.rev || 0) + 1 };
    ['plan', 'did'].forEach((k) => {
      if (!(k in what)) return;
      const none = what[k] === 'none', lines = none ? [] : what[k], was = d[k + 'State'], word = k === 'plan' ? 'the plan' : 'who went';
      if (was) { diff(d[k], lines, word).forEach(say); if ((was === 'none') !== none) say(none ? word + ' set to just me, no crew' : word + ' is no longer just me'); }
      d[k + 'State'] = none ? 'none' : 'people'; d[k] = lines; d.askOn = '';
    });
    if (what.askOn) { d.askOn = what.askOn; d.skips += 1; }
    d.log = log.slice(-MAX_LOG);
    return d;
  }

  const api = {
    MAX_PEOPLE, MAX_LOG, BASES, ADJUST, HOW, CARDS, LABELS, usd, count, labelIn, docIdFor, jobOf, pick, payOf, sayLine, cleanLine, cleanLines, formOf, blankForm,
    rememberOf, isLaborPayment, rowsForJob, rosterOf, whoIs, standing, pctOf, alreadyThere, paymentFields, splitOf, insuranceStop, dueOf, crewRows, withCrewRows, homeAsks, FINISHED, shows, diff, next, money, cents,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDJobCrewPayLogic = api;
})(typeof window !== 'undefined' ? window : null);
