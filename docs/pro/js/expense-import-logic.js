/**
 * expense-import-logic.js: the rules of the one-file expense import (flag bulkExpenseImport,
 * J-085, 2026-12-27). Pure, no I/O. docs/pro/js/expense-import-logic.js and
 * functions/expense-import-logic.js are the SAME file byte for byte
 * (tests/bulk-expense-import-2026-12-27.test.js): the browser uses it for the preview, the
 * server runs it again on the live ledger inside the write, so the two can never disagree.
 *
 *   parse(text, cfg)      CSV text -> rows, or one { error }
 *   classify(rows, ctx)   each row -> ready | repeat | possible | duplicate | review | rejected
 *   totals(rows, results) counts and net cents, split job costs / overhead / refunds
 *
 * The rules that matter:
 *  - A job name that is not found is NEVER overhead. It waits for an answer.
 *  - A blank job is overhead only when the category is an overhead category, or the row says
 *    overhead. Blank job + materials, crew or a lead fee waits for an answer.
 *  - Only `ready` rows can be saved. Everything else is outside every total.
 *  - Money is integer cents, always positive; entryType says the direction (expense-config.js).
 */
(function (root) {
  'use strict';

  var FLAG = 'bulkExpenseImport';
  var MAX_ROWS = 500, MAX_BYTES = 1024 * 1024;
  var DAY = 86400000;
  var NEAR_DAYS = 5;             // a bank posts a card charge up to this many days after the receipt
  var NEAR_MIN_CENTS = 2000;     // small round amounts repeat too often to call close dates a match

  // Category -> cost type. Pinned equal to ExpenseConfig.CATEGORIES by the test.
  var CATEGORY_TYPE = {
    materials: 'direct', subcontractor: 'direct', direct_labor: 'direct', equipment_dumpster: 'direct', permits_fees: 'direct',
    disposal: 'direct', other_direct: 'direct', lead_acquisition: 'direct',
    vehicle_fuel: 'overhead', insurance: 'overhead', marketing: 'overhead', software: 'overhead', phone_internet: 'overhead',
    office_supplies: 'overhead', tools_small_equipment: 'overhead', professional_admin: 'overhead', mileage: 'overhead'
  };
  var PAID_FROM = ['business_credit_card', 'business_debit_card', 'personal_card', 'cash', 'atm', 'check', 'other'];
  var ENTRY_TYPES = ['cost', 'credit', 'adjustment'];
  var LIMIT = { vendor: 120, note: 500, receiptUrl: 500, creditRef: 80, reason: 500, ref: 80, relatedExpenseId: 128 };

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function str(v) { return String(v == null ? '' : v).trim(); }
  function norm(s) { return str(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function money(cents) {
    var c = Math.abs(cents), d = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (cents < 0 ? '-' : '') + '$' + d + '.' + pad(c % 100);
  }

  // ExpenseConfig.normVendor, then the two spellings bank lines get wrong: "Lowe's" / "Lowes", "The Home Depot".
  function vendorKey(s) {
    return str(s).toLowerCase().replace(/['\u2019]/g, '').replace(/[.,#&]/g, ' ')
      .replace(/\b(inc|llc|l\.l\.c|co|corp|company|ltd)\b/g, ' ').replace(/^\s*the\s+/, '').replace(/\s+/g, ' ').trim();
  }

  // -- reading the file ------------------------------------------------------
  function parseCsv(text) {
    var s = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    var rows = [], row = [], cell = '', q = false, i, ch;
    for (i = 0; i < s.length; i++) {
      ch = s.charAt(i);
      if (q) {
        if (ch === '"') { if (s.charAt(i + 1) === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
      } else if (ch === '"' && cell === '') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && s.charAt(i + 1) === '\n') i++;
        row.push(cell); cell = ''; rows.push(row); row = [];
      } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  // Header (letters only, any "(...)" dropped) -> field. Two columns may feed one field: the
  // first non-blank one wins, and a "... Key" column goes ahead of the readable one.
  var HEADERS = {
    job: 'job', customer: 'job', customername: 'job', jobname: 'job', leadid: 'job', jobid: 'job',
    vendor: 'vendor', supplier: 'vendor', payee: 'vendor',
    date: 'date', amount: 'amount', total: 'amount', salestax: 'tax', tax: 'tax',
    crmcategorykey: 'categoryKey', category: 'category', costtype: 'costType',
    crmpaidfromkey: 'paidFromKey', paidfrom: 'paidFrom', paidwith: 'paidFrom', paymentsource: 'paidFrom',
    receipturl: 'receiptUrl', receiptlink: 'receiptUrl', receipt: 'receiptUrl', note: 'note', notes: 'note',
    entrytype: 'entryType', type: 'entryType',
    relatedexpenseid: 'relatedExpenseId', relatedid: 'relatedExpenseId', related: 'relatedExpenseId',
    relatedexternalref: 'relatedRef', relatedref: 'relatedRef',
    creditref: 'creditRef', creditmemo: 'creditRef', creditmemonumber: 'creditRef', memonumber: 'creditRef', reason: 'reason',
    externalref: 'ref', externalreference: 'ref', bankreference: 'bankRef', bankref: 'bankRef',
    suggestedjob: 'suggestedJob', reviewreason: 'reviewReason', estimated: 'estimated'
  };
  var REQUIRED = [['date'], ['amount'], ['category', 'categoryKey'], ['paidFrom', 'paidFromKey']];

  function parseDate(v) {
    var s = str(v), m, y, mo, d;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) { mo = +m[1]; d = +m[2]; y = +m[3]; }
    else return '';
    var t = new Date(Date.UTC(y, mo - 1, d));
    if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d || y < 2000 || y > 2100) return '';
    return y + '-' + pad(mo) + '-' + pad(d);
  }
  // '$1,234.50' '-25.00' '-$25.00' '($25.00)' -> { cents, negative }; anything else -> null.
  function parseMoney(v) {
    var s = str(v), neg = false, m;
    if ((m = /^\((.*)\)$/.exec(s))) { neg = true; s = m[1].trim(); }
    else if (/^-/.test(s)) { neg = true; s = s.slice(1).trim(); }
    s = s.replace(/^\$/, '');
    if (!neg && /^-/.test(s)) { neg = true; s = s.slice(1); }
    if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(s)) return null;
    var p = s.replace(/,/g, '').split('.');
    var cents = Number(p[0]) * 100 + Number(((p[1] || '') + '00').slice(0, 2));
    return cents < 1000000000 ? { cents: cents, negative: neg } : null;
  }
  function httpsOk(v) { return v === '' || (v.length <= LIMIT.receiptUrl && /^https:\/\/[^\s\/$.?#][^\s]*$/i.test(v)); }
  // A full card number must never be stored. 13 to 19 digits that pass the card checksum.
  function cardNumberIn(v) {
    return (str(v).match(/\d(?:[ -]?\d){12,18}/g) || []).some(function (x) {
      var d = x.replace(/\D/g, ''), sum = 0, i, n;
      if (!/^[3-6]/.test(d)) return false;
      for (i = 0; i < d.length; i++) { n = +d.charAt(d.length - 1 - i); if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
      return sum % 10 === 0;
    });
  }

  /**
   * cfg: { categoryKey(text) -> key|'', paidFromKey(text) -> key|'', entryTypeKey(text) -> key|'' } from ExpenseConfig.
   * Row: { line, job, vendor, date, cents, taxCents, category, categoryText, costType, paidFrom, entryType, receiptUrl,
   *        note, creditRef, reason, relatedExpenseId, relatedRef, ref, flagged, hint, flipped, errors[] }
   */
  function parse(text, cfg) {
    var table = parseCsv(text), col = {}, head = table[0] || [];
    var filled = function (r) { return r.some(function (x) { return str(x) !== ''; }); };
    head.forEach(function (h, i) {
      var k = String(h).replace(/\([^)]*\)/g, '').toLowerCase().replace(/[^a-z]/g, '');
      if (has(HEADERS, k) && col[HEADERS[k]] == null) col[HEADERS[k]] = i;
    });
    var body = table.slice(1).map(function (r, i) { return { r: r, line: i + 2 }; }).filter(function (x) { return filled(x.r); });
    if (!body.length) return { error: 'No rows found. The first line must be the column names.' };
    var missing = REQUIRED.filter(function (a) { return a.every(function (k) { return col[k] == null; }); }).map(function (a) { return a[0]; });
    if (missing.length) return { error: 'Missing column: ' + missing.join(', ') + '. The file needs date, amount, category and paidFrom. job, vendor and the rest are optional.' };
    if (body.length > MAX_ROWS) return { error: 'This file has ' + body.length + ' rows. The limit is ' + MAX_ROWS + ' in one file.' };

    var rows = body.map(function (x) {
      var get = function (k) { return col[k] == null ? '' : str(x.r[col[k]]); };
      var err = [], typed = get('entryType');
      var type = typed ? cfg.entryTypeKey(typed.replace(/\s*\/\s*/g, ' ')) : 'cost';
      if (!type) { err.push('"' + typed.slice(0, 40) + '" is not an entry type (cost, credit or adjustment)'); type = 'cost'; }
      var amt = parseMoney(get('amount')), flipped = false;
      if (!amt || !amt.cents) err.push('"' + get('amount').slice(0, 40) + '" is not an amount');
      else if (amt.negative) {
        if (!typed) { type = 'credit'; flipped = true; }
        else if (type !== 'credit') err.push('The amount is negative but the row says ' + type);
      }
      var tax = get('tax') === '' ? { cents: 0, negative: false } : parseMoney(get('tax'));
      if (!tax) { err.push('"' + get('tax').slice(0, 40) + '" is not a sales tax amount'); tax = { cents: 0 }; }
      else if (tax.cents && amt && !!tax.negative !== !!amt.negative) err.push('Sales tax and amount point in different directions');
      var ymd = parseDate(get('date'));
      if (!ymd) err.push('"' + get('date').slice(0, 40) + '" is not a date (use 2026-03-15 or 3/15/2026)');
      var paidText = get('paidFromKey') || get('paidFrom'), paid = cfg.paidFromKey(paidText);
      if (!paid && (paidText || type === 'cost')) err.push(paidText ? '"' + paidText.slice(0, 40) + '" is not a way to pay' : 'Paid from is blank');
      var catText = get('categoryKey') || get('category');
      if (/^(yes|true)$/i.test(get('estimated'))) err.push('This row is an estimate, not a real cost');
      var ct = get('costType').toLowerCase();
      if (ct && ct !== 'direct' && ct !== 'overhead') { err.push('"' + ct.slice(0, 40) + '" is not a cost type (direct or overhead)'); ct = ''; }
      var hint = [];
      if (get('suggestedJob')) hint.push('Suggested job, not confirmed: ' + get('suggestedJob').slice(0, 160));
      if (get('reviewReason')) hint.push(get('reviewReason').slice(0, 240)); // shown on a row that needs an answer; see step 0 of classify()
      return {
        line: x.line, job: get('job').slice(0, 200), vendor: get('vendor'), date: ymd, cents: amt ? amt.cents : 0, taxCents: tax.cents,
        category: cfg.categoryKey(catText), categoryText: catText.slice(0, 60), costType: ct, paidFrom: paid, entryType: type,
        receiptUrl: get('receiptUrl'), note: get('note'), creditRef: get('creditRef'), reason: get('reason'),
        relatedExpenseId: get('relatedExpenseId'), relatedRef: get('relatedRef'), ref: get('ref') || get('bankRef'),
        flagged: get('reviewReason').slice(0, 240), hint: hint.join('. '), flipped: flipped, errors: err
      };
    });
    return { rows: rows };
  }

  // -- the ledger and the customers, in one small shape for both sides -----------
  /** One saved expense. ymdOf turns its stored date into 'YYYY-MM-DD' in the company's zone.
   *  was = the payee, day, amount and card it was first saved with, once Edit has changed one of them
   *  (expense-edit.js firstSaved, J-094): the file still says the old values, and it is still that cost. */
  function ledgerRow(id, e, ymdOf) {
    var f = e.firstSaved && typeof e.firstSaved === 'object' ? e.firstSaved : null, type = e.entryType === 'credit' || e.entryType === 'adjustment' ? e.entryType : 'cost';
    return { id: id, vendor: vendorKey(e.supplier), date: ymdOf(e.date) || '', cents: parseInt(e.amountCents, 10) || 0, taxCents: parseInt(e.taxCents, 10) || 0,
      whole: parseInt(e.splitCents, 10) || 0, // one payment over several jobs: the bank shows the whole amount
      entryType: type, paidFrom: e.paidFrom || '', category: e.category || '',
      was: f ? { vendor: vendorKey(f.supplier), date: str(f.date), cents: parseInt(f.amountCents, 10) || 0, taxCents: parseInt(f.taxCents, 10) || 0, entryType: type, paidFrom: str(f.paidFrom) } : null,
      ref: e.source === 'import' && e.externalRef ? refKey(e.externalRef) : '', imported: e.source === 'import' && !!e.importBatchId,
      related: e.relatedExpenseId || '', deleted: e.deleted === true };
  }
  function leadName(l) { return str(l.name) || str((l.firstName || '') + ' ' + (l.lastName || '')) || str(l.address) || 'Unnamed job'; }
  function leadRow(id, l, ymdOf) {
    var fee = Math.round((parseFloat(l.leadCost) || 0) * 100);
    return { id: id, name: leadName(l), number: str(l.customerId), names: [leadName(l), str(l.name)].map(norm).filter(Boolean),
      jobId: typeof l.activeJobId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(l.activeJobId) ? l.activeJobId : null,
      feeCents: fee > 0 ? fee : 0, source: vendorKey(l.source), created: ymdOf(l.createdAt) || '', deleted: !!l.deleted, prospect: !!l.isProspect };
  }
  function refKey(v) { return str(v).toLowerCase(); }

  var OVERHEAD_WORD = /^(general )?overhead$/;
  function findJob(cell, leads) {
    var raw = str(cell), n = norm(raw);
    if (!raw) return { blank: true };
    if (OVERHEAD_WORD.test(n)) return { overhead: true };
    var live = leads.filter(function (l) { return !l.deleted; });
    var hit = live.filter(function (l) { return l.id === raw; });
    if (!hit.length) hit = live.filter(function (l) { return l.number && l.number.toLowerCase() === raw.toLowerCase(); });
    if (!hit.length && n) hit = live.filter(function (l) { return l.names.indexOf(n) !== -1; });
    if (hit.length === 1) return { lead: hit[0] };
    return { error: hit.length ? '"' + raw.slice(0, 60) + '" matches ' + hit.length + ' customers. Pick one by customer number' : 'No customer named "' + raw.slice(0, 60) + '"' };
  }

  function dayNo(ymd) { return Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / DAY; }
  function total(r) { return r.cents + (r.taxCents || 0); }
  var UNKNOWN_PAYEE = /\b(payee unknown|unknown payee|unidentified|cash withdrawal|atm withdrawal)\b/i;
  var LEAD_CATS = { lead_acquisition: 1, marketing: 1 };

  /** What a row must pass before anything else. The server runs it on what the browser sent. */
  function rowErrors(r) {
    var bad = [];
    if (!Number.isInteger(r.cents) || r.cents <= 0 || r.cents >= 1000000000) bad.push('The amount is not usable');
    if (!Number.isInteger(r.taxCents) || r.taxCents < 0 || r.taxCents >= 1000000000) bad.push('The sales tax is not usable');
    if (parseDate(r.date) !== r.date) bad.push('The date is not usable');
    if (ENTRY_TYPES.indexOf(r.entryType) === -1) bad.push('The entry type is not usable');
    if (r.paidFrom ? PAID_FROM.indexOf(r.paidFrom) === -1 : r.entryType === 'cost') bad.push('Paid from is not usable');
    if (r.category && !has(CATEGORY_TYPE, r.category)) bad.push('The category is not usable');
    if (r.category === 'mileage') bad.push('Mileage is worked out from miles. Log it with the form');
    if (['', 'direct', 'overhead'].indexOf(r.costType) === -1) bad.push('The cost type is not usable');
    if (!httpsOk(r.receiptUrl)) bad.push('The receipt link must start with https://');
    Object.keys(LIMIT).forEach(function (k) { if (k !== 'receiptUrl' && r[k].length > LIMIT[k]) bad.push('The ' + k + ' is over ' + LIMIT[k] + ' characters'); });
    if (r.relatedExpenseId && (r.entryType === 'cost' || /\//.test(r.relatedExpenseId))) bad.push('A related cost only goes with a credit or adjustment');
    if ([r.vendor, r.note, r.ref, r.reason, r.creditRef].some(cardNumberIn)) bad.push('This row holds what looks like a full card number. Take it out of the file');
    return bad;
  }

  /**
   * ctx: { leads: leadRow[], ledger: ledgerRow[], creditsOn, confirm: { line: [codes] }, relatedKnown(id) -> bool }
   * Result per row: { line, status, reasons[], notes[], lead|null, costType, forced, needs{job,vendor,category}, group, final, ask[] }
   * ask = the codes of the open questions on the row. A yes answers those codes only, so a new question that
   * turns up later (someone logged the same cost meanwhile) is asked and never assumed.
   *   ready      can be saved (confirmed: true when the owner said so)
   *   repeat     same payee, day and amount as another charge, but with its own bank reference: one yes covers the group
   *   possible   may already be logged
   *   duplicate  already logged, or twice in this file. final = the same reference, so no yes can add it
   *   review     needs a job, payee or category
   *   rejected   the row itself is wrong
   */
  function classify(rows, ctx) {
    var leads = ctx.leads || [], confirm = ctx.confirm || {};
    var ledger = (ctx.ledger || []).filter(function (l) { return !l.deleted; });
    var used = {}, refs = {}, seenRef = {}, seenKey = {};
    ledger.forEach(function (l) { if (l.ref) refs[l.ref] = l; });
    var fileRefs = {};
    rows.forEach(function (r) { if (r.ref) fileRefs[refKey(r.ref)] = r; });

    var out = rows.map(function (r) {
      var o = { line: r.line, status: 'ready', reasons: [], notes: [], lead: null, costType: '', forced: false, needs: {}, group: '', final: false, ask: [] };
      var bad = (r.errors || []).concat((r.errors || []).length ? [] : rowErrors(r));
      if (r.entryType !== 'cost' && !ctx.creditsOn) bad.push('Refunds and credits are not turned on yet');
      if (r.relatedExpenseId && ctx.relatedKnown && !ctx.relatedKnown(r.relatedExpenseId)) bad.push('The related cost was not found');
      if (bad.length) { o.status = 'rejected'; o.reasons = bad; return o; }

      var need = function (k, why) { o.needs[k] = true; o.reasons.push(why); o.status = 'review'; };
      var catType = r.category ? CATEGORY_TYPE[r.category] : '';
      if (!catType) need('category', r.categoryText ? 'No category called "' + r.categoryText + '"' : 'Pick a category');
      if (UNKNOWN_PAYEE.test(r.vendor)) need('vendor', 'Say who was paid');
      else if (!r.vendor && r.category === 'subcontractor') need('vendor', 'Say which sub was paid');
      var j = findJob(r.job, leads);
      if (j.error) need('job', j.error);
      else if (j.lead) {
        o.lead = j.lead;
        if (r.costType === 'overhead') need('job', 'The row says overhead but names a job');
        o.costType = catType;
      } else if (j.overhead || r.costType === 'overhead') {
        if (r.costType === 'direct') need('job', 'The row says job cost but the job says overhead');
        o.costType = 'overhead'; o.forced = catType === 'direct';
      } else if (r.costType === 'direct' || catType === 'direct') need('job', 'Which job was this for?');
      else o.costType = catType;

      if (r.flipped) o.notes.push('Negative amount, read as a refund');
      if (r.relatedRef && r.entryType !== 'cost') {
        var t = refKey(r.relatedRef), to = refs[t] || fileRefs[t];
        if (!to || to === r) o.notes.push('The purchase it refunds was not found, so it is saved on its own and marked for review');
      }
      return o;
    });

    var live = function (i) { return out[i].status !== 'rejected'; };
    var hold = function (i, status, code, why, final) {
      var o = out[i];
      if (final) { o.status = 'duplicate'; o.final = true; o.reasons = [why]; o.ask = []; return; }
      if ((confirm[o.line] || []).indexOf(code) !== -1) { o.confirmed = true; o.notes.push('You said to save it. ' + why); return; }
      o.reasons.push(why); o.ask.push(code);
      // A row that still needs an answer keeps asking for it; the warning is shown with it.
      if (o.status === 'ready') o.status = status;
    };
    var sameMoney = function (r, l) { return l.entryType === r.entryType && (l.cents === total(r) || l.cents + l.taxCents === total(r) || (l.whole > 0 && l.whole === total(r))); };
    // The saved cost as it reads now, or as it read before somebody corrected it. null = neither is this row.
    var asSaved = function (r, x, v, near) {
      return [x, x.was].filter(function (s) { return s && s.date && s.vendor === v && sameMoney(r, s) && (near ? Math.abs(dayNo(s.date) - dayNo(r.date)) <= NEAR_DAYS : s.date === r.date); })[0] || null;
    };
    var on = function (l) { return ' on ' + (+l.date.slice(5, 7)) + '/' + (+l.date.slice(8, 10)); };

    // 0. The file itself marks the row for a check and nobody has named a job since.
    rows.forEach(function (r, i) { if (out[i].status === 'ready' && r.flagged && !str(r.job)) hold(i, 'possible', 'flag', 'The file says to check this one: ' + r.flagged); });
    // 1. The same reference: never twice, whatever else changed.
    rows.forEach(function (r, i) {
      if (!live(i) || !r.ref) return;
      var k = refKey(r.ref);
      if (refs[k]) { used[refs[k].id] = true; hold(i, 'duplicate', 'ref', 'Already imported', true); }
      else if (seenRef[k]) hold(i, 'duplicate', 'ref', 'Same reference as row ' + seenRef[k] + ' in this file', true);
      else seenRef[k] = r.line;
    });
    // 2. Same payee, day and amount as a saved expense. Each saved expense explains one row.
    var open = function (i) { return live(i) && !out[i].final && !out[i].matched; };
    rows.forEach(function (r, i) {
      if (!open(i)) return;
      var v = vendorKey(r.vendor);
      var hit = ledger.filter(function (x) { return !used[x.id]; }).map(function (x) { return { x: x, s: asSaved(r, x, v) }; }).filter(function (h) { return h.s; })
        .sort(function (a, b) { return (b.s === b.x) - (a.s === a.x) || (b.s.paidFrom === r.paidFrom) - (a.s.paidFrom === r.paidFrom); })[0];
      if (!hit) return;
      var ref = hit.x.ref, l = hit.s, since = l === hit.x ? '' : ', and corrected since';
      used[hit.x.id] = true; out[i].matched = true;
      if (ref && r.ref) hold(i, 'repeat', 'match', 'An identical charge that day was imported before, with a different reference');
      else if (l.paidFrom && l.paidFrom === r.paidFrom) hold(i, 'duplicate', 'match', 'Already logged' + on(l) + since);
      else hold(i, 'possible', 'match', 'Looks like one already logged' + on(l) + (l.paidFrom ? ', paid another way' : '') + since);
    });
    // 3. Same payee and amount a few days apart: the receipt was logged by hand, the bank posted it later.
    rows.forEach(function (r, i) {
      if (!open(i) || total(r) < NEAR_MIN_CENTS) return;
      var v = vendorKey(r.vendor), d = dayNo(r.date);
      var hit = ledger.filter(function (x) { return !used[x.id] && !x.imported; }).map(function (x) { return { x: x, s: asSaved(r, x, v, true) }; }).filter(function (h) { return h.s; })
        .sort(function (a, b) { return Math.abs(dayNo(a.s.date) - d) - Math.abs(dayNo(b.s.date) - d); })[0];
      if (!hit) return;
      var l = hit.s;
      used[hit.x.id] = true; out[i].matched = true;
      hold(i, 'possible', 'near', 'Same payee and amount already logged' + on(l) + '. Banks can post a few days late');
    });
    // 4. Lead fees and ads: a monthly total logged by hand, or fees already on customer cards.
    rows.forEach(function (r, i) {
      if (!open(i) || !LEAD_CATS[r.category] || r.entryType !== 'cost') return;
      var v = vendorKey(r.vendor), month = r.date.slice(0, 7);
      if (!v) return;
      var bill = ledger.filter(function (x) { return !x.imported && x.vendor === v && LEAD_CATS[x.category] && x.entryType === 'cost' && x.date.slice(0, 7) === month && x.cents + x.taxCents > total(r); })[0];
      if (bill) { hold(i, 'possible', 'bill', 'A larger ' + r.vendor + ' cost (' + money(bill.cents + bill.taxCents) + ') is already logged for that month'); return; }
      var cards = leads.filter(function (l) { return !l.deleted && !l.prospect && l.feeCents && l.source && l.created.slice(0, 7) === month && (l.source.indexOf(v) === 0 || v.indexOf(l.source) === 0); });
      if (!cards.length) return;
      var exact = cards.filter(function (l) { return !used['lead:' + l.id] && l.feeCents === total(r) && Math.abs(dayNo(l.created) - dayNo(r.date)) <= NEAR_DAYS; })[0];
      if (exact) used['lead:' + exact.id] = true;
      hold(i, 'possible', 'cards', exact ? 'This fee looks like the one already on ' + exact.name + "'s card"
        : 'Customer cards already carry ' + money(cards.reduce(function (s, l) { return s + l.feeCents; }, 0)) + ' of ' + r.vendor + ' fees for that month');
    });
    // 5. The same charge twice in this file.
    rows.forEach(function (r, i) {
      if (!live(i) || out[i].final) return;
      var k = [r.entryType, vendorKey(r.vendor), r.date, total(r), r.paidFrom].join('|'), first = seenKey[k];
      if (!first) { seenKey[k] = { line: r.line, ref: r.ref, i: i }; return; }
      out[i].group = out[first.i].group = k;
      if (out[i].matched) return;
      if (r.ref && first.ref) hold(i, 'repeat', 'twin', 'Same payee, day and amount as row ' + first.line + ', with its own bank reference');
      else hold(i, 'duplicate', 'twin', 'Same payee, day and amount as row ' + first.line + ' in this file');
    });
    // Refunds bigger than what they refund: said, not blocked.
    var byTarget = {};
    rows.forEach(function (r, i) {
      if (!live(i) || r.entryType !== 'credit') return;
      var t = r.relatedRef && refKey(r.relatedRef), src = t && (refs[t] || fileRefs[t]), id = r.relatedExpenseId || (src && src.id) || (t && 'file:' + t);
      var from = r.relatedExpenseId ? ledger.filter(function (l) { return l.id === r.relatedExpenseId; })[0] : src;
      if (!id || !from) return;
      if (byTarget[id] == null) byTarget[id] = ledger.reduce(function (s, l) { return s + (l.entryType === 'credit' && l.related === id ? l.cents + l.taxCents : 0); }, 0);
      byTarget[id] += total(r);
      if (byTarget[id] > total(from)) out[i].notes.push('Refunds now add up to more than the purchase (' + money(total(from)) + ')');
    });
    return out;
  }

  /** Counts and money. `pick(line)` limits the ready figures to the rows chosen. Net = costs + adjustments - credits, tax in. */
  function totals(rows, results, pick) {
    var t = { rows: rows.length, ready: 0, netCents: 0, jobCents: 0, overheadCents: 0, creditCents: 0, jobRows: 0, overheadRows: 0, creditRows: 0, by: {}, centsBy: {} };
    rows.forEach(function (r, i) {
      var o = results[i], c = total(r) * (r.entryType === 'credit' ? -1 : 1);
      t.by[o.status] = (t.by[o.status] || 0) + 1;
      if (o.status !== 'rejected') t.centsBy[o.status] = (t.centsBy[o.status] || 0) + c;
      if (o.status !== 'ready' || (pick && !pick(r.line))) return;
      t.ready++; t.netCents += c;
      if (r.entryType === 'credit') { t.creditRows++; t.creditCents += -c; }
      else if (o.costType === 'direct') { t.jobRows++; t.jobCents += c; } else { t.overheadRows++; t.overheadCents += c; }
    });
    return t;
  }

  var API = { FLAG: FLAG, MAX_ROWS: MAX_ROWS, MAX_BYTES: MAX_BYTES, NEAR_DAYS: NEAR_DAYS, CATEGORY_TYPE: CATEGORY_TYPE, PAID_FROM: PAID_FROM, LIMIT: LIMIT,
    parseCsv: parseCsv, parse: parse, parseDate: parseDate, parseMoney: parseMoney, vendorKey: vendorKey, refKey: refKey, cardNumberIn: cardNumberIn,
    ledgerRow: ledgerRow, leadRow: leadRow, rowErrors: rowErrors, classify: classify, totals: totals, total: total, money: money };
  if (root && typeof root === 'object') root.NBDExpenseImportLogic = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
