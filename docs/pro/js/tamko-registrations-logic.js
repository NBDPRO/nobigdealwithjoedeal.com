/**
 * tamko-registrations-logic.js: the rules of the TAMKO registration tracker (flag
 * tamkoRegistrations, J-090, 2026-12-28). Pure: no DOM, no Firestore. Dates are plain
 * 'YYYY-MM-DD' days.
 *
 * The TAMKO rules here come from TAMKO's own public TAMKO Shield warranty document (tamko.com,
 * for products sold on or after 2026-11-01) and its public warranty chart:
 *   - a TAMKO Pro contractor must register it within 90 days after the roof is finished;
 *   - it takes effect only once the contractor has been paid in full;
 *   - the roof needs TAMKO parts from at least three kinds (ice and water, synthetic underlayment,
 *     starter, hip and ridge);
 *   - Heritage, Titan XT and StormFighter FLEX are on its list, HailGuard has its own version.
 * TAMKO does not define "finished". Anything a company gets from its own TAMKO agreement (a yearly
 * goal, the papers to have ready) is typed into that company's settings, never written here.
 *
 * What the tracker never does: guess a date, contact TAMKO, or contact a customer.
 *
 * On a job (per job, like warrantyCertFiledAt), written by the owner's own tap:
 *   warrantyReg: { maker: 'tamko', status: 'tracking' | 'registered' | 'skipped',
 *                  registeredOn: ymd|null, finishedOn: ymd|null, by, at }
 */
(function (root) {
  'use strict';

  var DAYS = 90;
  var SOON_DAYS = 14;
  var PARTS_NEEDED = 3;
  var PART_SLOTS = ['underlayment', 'iceWater', 'starter', 'ridge'];
  var HERITAGE_FROM = '2026-11-01';
  var LINES = {
    'RFG 240-TAMKO-TITAN': 'TAMKO Titan XT',
    'RFG 240-TAMKO-SFFLEX': 'TAMKO StormFighter FLEX',
    'RFG 240-TAMKO-HAIL': 'TAMKO HailGuard',
    'RFG 240-TAMKO-HERITAGE': 'TAMKO Heritage'
  };
  // A roof typed in by hand has no catalog code: read the line's own words.
  var BY_NAME = [
    [/\btitan\s*xt\b/i, 'RFG 240-TAMKO-TITAN'],
    [/\bstorm\s*fighter\b/i, 'RFG 240-TAMKO-SFFLEX'],
    [/\bhail\s*guard\b/i, 'RFG 240-TAMKO-HAIL'],
    [/\btamko\b[^.;,]*\bheritage\b/i, 'RFG 240-TAMKO-HERITAGE']
  ];

  // ── days ──────────────────────────────────────────────────────────────
  function isDay(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s));
    if (!m) return false;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  }
  function utc(s) { var p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function addDays(s, n) { return new Date(utc(s) + n * 86400000).toISOString().slice(0, 10); }
  function daysBetween(a, b) { return Math.round((utc(b) - utc(a)) / 86400000); }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function ms(t) {
    if (!t) return 0;
    if (typeof t.toMillis === 'function') return t.toMillis() || 0;
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    if (t instanceof Date) return t.getTime() || 0;
    if (typeof t === 'number') return isFinite(t) ? t : 0;
    return Date.parse(t) || 0;
  }
  /** A stored moment as the reader's own calendar day; '' when there is none. */
  function dayOf(t) {
    if (isDay(t)) return t;
    var at = ms(t);
    if (!at) return '';
    var d = new Date(at);
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
  }

  // ── the roof ──────────────────────────────────────────────────────────
  function text(v) { return String(v == null ? '' : v); }
  function linesOf(est) {
    var rows = Array.isArray(est && est.rows) ? est.rows : [];
    return rows.length ? rows : (Array.isArray(est && est.lineItems) ? est.lineItems : []);
  }

  /** The estimate this job was sold on: its primary, else the newest signed, else the newest. */
  function estimateFor(card, estimates) {
    var leadId = card && card.id, jobId = card && (card._jobId || card.activeJobId);
    var list = (estimates || []).filter(function (e) {
      if (!e || e.deleted === true || e.deletedAt || (e.leadId !== leadId && e.customerId !== leadId)) return false;
      if (card.primaryEstimateId && e.id === card.primaryEstimateId) return true;
      if (e.jobId && jobId) return e.jobId === jobId;
      return !card._jobId;            // another job of the same customer never borrows the main job's quote
    }).sort(function (a, b) { return ms(b.updatedAt || b.createdAt) - ms(a.updatedAt || a.createdAt); });
    function pick(f) { return list.filter(f)[0]; }
    return pick(function (e) { return !!card.primaryEstimateId && e.id === card.primaryEstimateId; })
      || pick(function (e) { return !!(e.signedPrice || e.signedAt || e.status === 'signed'); }) || list[0] || null;
  }

  /**
   * What the sold estimate says is on the roof.
   * { maker: 'tamko' | 'other' | null, code, name, parts, economy }. maker null = it doesn't say.
   * RS = roof-systems.js.
   */
  function roofOf(est, RS) {
    var none = { maker: null, code: null, name: '', parts: 0, economy: false };
    if (!est) return none;
    var lines = linesOf(est);
    var code = RS.shingleOf(lines);
    if (!code) {
      lines.some(function (l) {
        var words = text(l && (l.desc || l.name));
        var hit = BY_NAME.filter(function (p) { return p[0].test(words); })[0];
        if (hit) code = hit[1];
        return !!hit;
      });
    }
    if (!code) return none;
    if (RS.makerOf(code) !== 'tamko') return { maker: 'other', code: code, name: '', parts: 0, economy: false };
    var parts = PART_SLOTS.filter(function (s) {
      return lines.some(function (l) { return l && RS.makerOf(l.code) === 'tamko' && RS.slotOf(l.code) === s; });
    }).length;
    return { maker: 'tamko', code: code, name: LINES[code] || 'TAMKO shingles', parts: parts,
      economy: text(est.selectedTier || est.tier) === 'economy' };
  }

  /**
   * The day the roof was finished, and where that day comes from. Never today's date, never the sale
   * date: { day: '' } means the owner has to type it.
   */
  function finishOf(card) {
    var c = card || {}, reg = c.warrantyReg || {}, back = !c._jobId && c.completedBackfill;
    if (isDay(reg.finishedOn)) return { day: reg.finishedOn, from: 'typed' };
    // A job loaded from a payment record only knows the day it was paid.
    if ((back && back.reason === 'payment_backfill') || c.paymentBackfill === true) return { day: '', from: 'payment' };
    if (back && isDay(back.date)) return { day: back.date, from: 'typed' };
    var day = dayOf(c.installCompletedAt);
    if (day) return { day: day, from: 'stage' };
    (Array.isArray(c.stageHistory) ? c.stageHistory : []).forEach(function (h) {
      if (!day && h && h.to === 'install_complete') day = isDay(h.completedOn) ? h.completedOn : dayOf(h.timestamp || h.at);
    });
    return day ? { day: day, from: 'stage' } : { day: '', from: '' };
  }

  var NEW_ROOF_WORK = ['full_replacement', 'partial_replacement', 'new_construction'];   // job-classification.js Work Type
  function isRoofJob(card, est) {
    if ((est && (est.selectedTier || est.tier)) || card.subType === 'full_replace') return true;
    var trades = Array.isArray(card.trades) ? card.trades : [];
    return NEW_ROOF_WORK.indexOf(card.workType) !== -1 && (!trades.length || trades.indexOf('roofing') !== -1 || trades.indexOf('roof') !== -1);
  }
  function live(l) {
    return !!l && l.deleted !== true && l.archived !== true && l._test !== true && l.isSample !== true && l.isProspect !== true;
  }

  function baseRow(card) {
    return { leadId: card.id, jobId: card._jobId || null, key: card.id + ':' + (card._jobId || ''),
      name: [card.firstName, card.lastName].map(text).join(' ').trim() || 'No name', jobTitle: card._jobTitle || '', card: card };
  }

  /**
   * One finished job as a tracker row, null when it has nothing to track, or { unknown: true } when it is a
   * finished roof and nothing says whose shingle it is.
   * ctx: { RS, today, isFinished(card), isPaid(card), signedView(est) }
   * state: registered | skipped | no_date | overdue | ready | waiting
   */
  function rowFor(card, estimates, ctx) {
    if (!live(card) || !ctx.isFinished(card)) return null;
    var reg = (card.warrantyReg && card.warrantyReg.maker === 'tamko') ? card.warrantyReg : null;
    var est = estimateFor(card, estimates);
    if (est && ctx.signedView) est = ctx.signedView(est);
    var roof = roofOf(est, ctx.RS);
    var base = baseRow(card);
    if (roof.maker !== 'tamko' && !reg) {
      return roof.maker === null && isRoofJob(card, est) ? Object.assign(base, { unknown: true }) : null;
    }
    if (roof.economy && !reg) return null;       // Economy names no shingle line and carries no TAMKO parts
    var fin = finishOf(card);
    var row = Object.assign(base, {
      shingle: roof.maker === 'tamko' ? roof.name : (reg.status === 'skipped' ? 'Not marked as a TAMKO roof' : 'TAMKO shingles'), parts: roof.maker === 'tamko' ? roof.parts : null,
      partsShort: roof.maker === 'tamko' && roof.parts < PARTS_NEEDED,
      finished: fin.day, finishedFrom: fin.from, deadline: fin.day ? addDays(fin.day, DAYS) : '',
      daysLeft: null, paid: ctx.isPaid(card) === true, registeredOn: '', extra: false });
    if (row.deadline) row.daysLeft = daysBetween(ctx.today, row.deadline);
    if (reg && reg.status === 'registered' && isDay(reg.registeredOn)) { row.state = 'registered'; row.registeredOn = reg.registeredOn; return row; }
    if (reg && reg.status === 'skipped') { row.state = 'skipped'; return row; }
    // Heritage: on TAMKO's list, not promised on the quote. Shown while it can still count, never as late.
    if (roof.code === 'RFG 240-TAMKO-HERITAGE' && !reg) {
      if (row.partsShort || !row.finished || row.finished < HERITAGE_FROM || row.daysLeft < 0) return null;
      row.extra = true;
    }
    row.state = !row.finished ? 'no_date' : row.daysLeft < 0 ? 'overdue' : row.paid ? 'ready' : 'waiting';
    return row;
  }

  var ORDER = { overdue: 0, no_date: 1, ready: 2, waiting: 3, registered: 4, skipped: 5 };
  function needsOwner(r) {
    return r.state === 'overdue' || r.state === 'no_date' || r.state === 'ready' || (r.state === 'waiting' && r.daysLeft <= SOON_DAYS && !r.extra);
  }

  /** The tracking year that holds `today`, starting on the 1st of a month (January unless the company says). */
  function yearOf(today, startMonth) {
    var m = Math.round(Number(startMonth));
    if (!(m >= 1 && m <= 12)) m = 1;
    var y = +today.slice(0, 4), from = y + '-' + two(m) + '-01';
    if (from > today) from = (y - 1) + '-' + two(m) + '-01';
    return { from: from, to: addDays((+from.slice(0, 4) + 1) + from.slice(4), -1) };
  }

  /** The company's own numbers, cleaned: { goal: whole number or null, startMonth: 1..12, papers: [] }. */
  function settingsOf(profile) {
    var s = (profile && profile.tamkoRegistrations) || {};
    var goal = Number(s.goal), month = Math.round(Number(s.startMonth));
    return {
      goal: (Number.isInteger(goal) && goal > 0 && goal <= 999) ? goal : null,
      startMonth: (month >= 1 && month <= 12) ? month : 1,
      papers: (Array.isArray(s.papers) ? s.papers : []).map(function (p) { return text(p).replace(/\s+/g, ' ').trim().slice(0, 120); }).filter(Boolean).slice(0, 15)
    };
  }

  /**
   * Every tracked roof, most pressing first, and the year's count. unknown: finished roofs whose shingle is not on
   * file. others: finished jobs that nothing marks as a roof (older jobs often say nothing), so the owner can add one.
   */
  function build(cards, estimates, ctx) {
    var rows = [], unknown = [], others = [];
    (cards || []).forEach(function (c) {
      var r = rowFor(c, estimates, ctx);
      if (r) (r.unknown ? unknown : rows).push(r);
      else if (live(c) && ctx.isFinished(c) && roofOf(estimateFor(c, estimates), ctx.RS).maker === null) others.push(baseRow(c));
    });
    rows.sort(function (a, b) {
      if (a.state !== b.state) return ORDER[a.state] - ORDER[b.state];
      if (a.state === 'registered') return a.registeredOn < b.registeredOn ? 1 : -1;
      return (a.daysLeft == null ? 0 : a.daysLeft) - (b.daysLeft == null ? 0 : b.daysLeft);
    });
    others.sort(function (a, b) { return a.name.localeCompare(b.name); });
    var set = ctx.settings || settingsOf(null), year = yearOf(ctx.today, set.startMonth);
    year.goal = set.goal;
    year.count = rows.filter(function (r) { return r.state === 'registered' && r.registeredOn >= year.from && r.registeredOn <= year.to; }).length;
    return { rows: rows, unknown: unknown, others: others, year: year, attention: rows.filter(needsOwner).length };
  }

  /**
   * The value to save for one tap, or { error }. The whole map is written, so a job's record is never half changed.
   * act: register (day) | finished (day) | skip | track | undo
   */
  function change(card, act, day, ctx) {
    var was = (card && card.warrantyReg) || {};
    var next = { maker: 'tamko', status: was.status || 'tracking', registeredOn: was.registeredOn || null,
      finishedOn: was.finishedOn || null, by: ctx.uid || null, at: ctx.at };
    if (act === 'register' || act === 'finished') {
      if (!isDay(day)) return { error: 'Pick a date first.' };
      if (day > ctx.today) return { error: 'That date is in the future.' };
      if (day < '2000-01-01') return { error: 'Check the year.' };
    }
    if (act === 'register') {
      var fin = finishOf(card);
      if (fin.day && day < fin.day) return { error: 'That is before the roof was finished.' };
      next.status = 'registered'; next.registeredOn = day;
    } else if (act === 'finished') {
      if (was.status === 'registered' && isDay(was.registeredOn) && day > was.registeredOn) return { error: 'That is after the day it was registered.' };
      next.finishedOn = day;
    } else if (act === 'skip') { next.status = 'skipped'; next.registeredOn = null;
    } else if (act === 'track' || act === 'undo') { next.status = 'tracking'; next.registeredOn = null;
    } else return { error: 'Not saved.' };
    return { value: next };
  }

  var api = { DAYS: DAYS, SOON_DAYS: SOON_DAYS, PARTS_NEEDED: PARTS_NEEDED, isDay: isDay, addDays: addDays, daysBetween: daysBetween, dayOf: dayOf,
    estimateFor: estimateFor, roofOf: roofOf, finishOf: finishOf, rowFor: rowFor, needsOwner: needsOwner, yearOf: yearOf, settingsOf: settingsOf, build: build, change: change };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDTamkoRegLogic = api;
})(typeof window !== 'undefined' ? window : null);
