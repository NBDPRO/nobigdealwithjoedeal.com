'use strict';
/**
 * owner-weekly-digest-logic.js — pure rules for the Monday owner digest
 * (2026-10-22). One Agent-inbox `report` per company per week, for the OWNER:
 *   - collected last week (payments by the date received, refunds subtracted)
 *   - estimates awaiting signature (a sent proposal not yet signed; PROJECTED)
 *   - calls to return (the Call Center "you said you'd" list; NBD only today)
 *   - new leads and booked inspections last week, by confirmed source (2026-12-10; counted
 *     like the Weekly tab; no ad spend or alerts: those are owner-only and agent_inbox is not)
 *   - jobs on the calendar this week
 * No cost, margin or profit figure: that is the weekly job-margin note's job.
 * Nothing here sends anything; owner-weekly-digest.js files the report.
 * Money in cents. Reuses agent-mcp-logic (collectedRevenue, estimatesStatus,
 * activeLeads) so the numbers match what the bots and Home already show.
 */
const L = require('./agent-mcp-logic');
const stageRoles = require('./stage-roles');
const WL = require('./weekly-logic');

// The owner-confirmed lead sources and the names the Weekly tab shows for them: a copy of
// docs/pro/js/lead-source-fixer.js SOURCES (pinned equal by tests/owner-weekly-digest-weekly-2026-12-10.test.js).
// Only these keys are sources; anything else (a typo, "__proto__") counts as not confirmed, as on the tab.
const SOURCES = [
  { key: 'yelp', label: 'Yelp' },
  { key: 'thumbtack_paid', label: 'Thumbtack (paid lead)' },
  { key: 'thumbtack_direct', label: 'Thumbtack (hired me directly)' },
  { key: 'referral', label: 'Referral' },
  { key: 'repeat', label: 'Repeat customer' },
  { key: 'door_knock', label: 'Door knock' },
  { key: 'google', label: 'Google' },
  { key: 'manufacturer_locator', label: 'Manufacturer locator' },
  { key: 'angi_homeadvisor', label: 'Angi / HomeAdvisor' },
  { key: 'meta_ads', label: 'Facebook / Instagram' },
  { key: 'nextdoor', label: 'Nextdoor' },
  { key: 'google_lsa', label: 'Google Local Services' },
  { key: 'google_business', label: 'Google Business Profile' },
  { key: 'yard_sign', label: 'Yard sign / truck' },
  { key: 'storm_canvass', label: 'Storm canvassing' },
  { key: 'insurance_partner', label: 'Insurance agent / adjuster' },
  { key: 'direct_mail', label: 'Direct mail' },
  { key: 'other', label: 'Other' },
];
const SOURCE_LABEL = new Map(SOURCES.map((s) => [s.key, s.label]));
const isSourceKey = (k) => typeof k === 'string' && SOURCE_LABEL.has(k);
// LEGACY, read-only: a retired answer key -> the source it counts as, the same map as
// lead-source-fixer.js LEGACY_SOURCE (pinned equal by the same test). Empty since 2026-12-16
// (Yelp is a source again; 2026-12-12 to 2026-12-16 it held { yelp: 'other' }).
const LEGACY_SOURCE = {};
const sourceOf = (k) => (typeof k === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_SOURCE, k) ? LEGACY_SOURCE[k] : k);
const sourceLabel = (k) => SOURCE_LABEL.get(k) || 'Not confirmed yet';

const MAX_LINES = 8; // per section; the rest is a "+N more" line
const SIGNED = /^(accepted|signed|declined|expired|void|cancel)/i;

/** Mon..Sun ymd for the week that CONTAINS `ymd`. */
function weekBounds(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const t = Date.UTC(y, m - 1, d);
  const dow = new Date(t).getUTCDay();            // 0 = Sun
  const back = (dow + 6) % 7;                     // days since Monday
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(t - back * 86400000), to: iso(t + (6 - back) * 86400000) };
}

/** The week that just ended (Mon..Sun) when the digest runs on `todayYmd`. */
function lastWeek(todayYmd) {
  const cur = weekBounds(todayYmd);
  const [y, m, d] = cur.from.split('-').map(Number);
  const prevSun = new Date(Date.UTC(y, m - 1, d) - 86400000).toISOString().slice(0, 10);
  return weekBounds(prevSun);
}

function leadOut(l) {
  const r = stageRoles.roleFor(l);
  return stageRoles.isSale(l) || r === stageRoles.ROLE.LOST || r === stageRoles.ROLE.WON;
}

const cents = (dollars) => Math.round((Number(dollars) || 0) * 100);
function money(c) {
  const neg = c < 0;
  const s = String(Math.abs(Math.round(c / 100))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-$' : '$') + s;
}

function jobsThisWeek(leads, jobsByLead, bounds) {
  const out = [];
  const inWeek = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && v >= bounds.from && v <= bounds.to;
  const name = (l) => L.minimalLead(l).name || 'Customer';
  L.activeLeads(leads).forEach((l) => {
    const rows = [l].concat(((jobsByLead && jobsByLead[l.id]) || []).filter((j) => j && j.deleted !== true && j.id !== l.activeJobId));
    rows.forEach((r) => {
      // A lost job keeps its scheduledDate but is off the calendar (2026-12-16): the job's own
      // stage decides, so a lost customer card does not hide that customer's open other job.
      if (inWeek(r.scheduledDate) && !stageRoles.isLost(r)) out.push({ leadId: l.id, name: name(l), day: r.scheduledDate });
    });
  });
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));
}

/**
 * inputs: { leads, jobsByLead, invoices, estimates, deals, callItems (collectSweepItems rows, or null when
 *           the company has no Call Center), todayYmd, tz, weekly ({ appointments }), weeklyUnavailable
 *           (the bookings read failed), jobsUnavailable (the jobs read failed) }
 */
function buildDigest(inp) {
  const tz = inp.tz || 'America/New_York';
  const week = lastWeek(inp.todayYmd);
  const thisWeek = weekBounds(inp.todayYmd);
  const leads = inp.leads || [];
  const rev = L.collectedRevenue(inp.invoices || [], leads, week.from, week.to, tz);

  const byId = {};
  L.activeLeads(leads).forEach((l) => { byId[l.id] = l; });
  const awaiting = L.estimatesStatus(inp.estimates || [], inp.deals || [], leads, { limit: 50 }, Date.parse(inp.todayYmd + 'T12:00:00Z'), tz)
    .filter((r) => r.proposal && !SIGNED.test(r.proposal.status) && byId[r.lead_id] && !leadOut(byId[r.lead_id]))
    .map((r) => ({ leadId: r.lead_id, name: r.name || 'Customer', totalCents: cents(r.total_customer_facing), sent: r.proposal.sent, views: r.proposal.views }))
    .sort((a, b) => b.totalCents - a.totalCents);

  // Last week's new leads and booked inspections (Mon-Sun in the company's zone), the same counting as the
  // Weekly tab (weekly-logic.js). New leads and booked only: ad spend, cost per lead and the owner's alerts
  // stay in the owner-only Weekly tab, because every company_admin can read agent_inbox.
  // A throw here loses only this section (weeklyError), never the digest.
  let weekly = null, weeklyError = null;
  if (inp.weekly) {
    try {
      weekly = { report: WL.weekReport({ leads, appointments: inp.weekly.appointments || [], jobsByLead: inp.jobsByLead || {}, isSourceKey, sourceOf, nowMs: Date.parse(inp.todayYmd + 'T12:00:00Z'), tz, weekStart: week.from }) };
    } catch (e) {
      weeklyError = String((e && e.message) || e).slice(0, 300);
    }
  }

  const calls = inp.callItems == null ? null : inp.callItems.map((c) => ({ who: c.who, kind: c.kind, due: c.due }));
  return {
    week, thisWeek,
    collectedCents: cents(rev.collected), refundCents: cents(rev.refunds_subtracted), payments: rev.payments,
    awaiting, awaitingCents: awaiting.reduce((s, a) => s + a.totalCents, 0),
    calls, weekly, weeklyError,
    weeklyUnavailable: inp.weeklyUnavailable === true, // the bookings read failed: said, never "0 booked"
    jobs: jobsThisWeek(leads, inp.jobsByLead, thisWeek),
    jobsUnavailable: inp.jobsUnavailable === true, // the jobs read failed: not the same as "no jobs"
  };
}

function section(title, lines) {
  if (!lines.length) return [];
  const shown = lines.slice(0, MAX_LINES);
  if (lines.length > MAX_LINES) shown.push('+ ' + (lines.length - MAX_LINES) + ' more');
  return [title].concat(shown.map((s) => '- ' + s));
}

const WEEKLY_POINTER = 'Ad spend and lead alerts: open Where customers came from, then Weekly (owner only).';
/**
 * The text with the new-lead section between head and tail, trimmed to fit MAX_TEXT. The lead section came
 * after the others (2026-12-09), so it gives way first: fewer source lines, then one short line, then nothing.
 */
function fitLeads(head, d, tail) {
  const join = (mid) => head.concat(mid, tail).join('\n').trim();
  if (d.weeklyError) return join(['New-lead numbers could not be worked out this week.', '']);
  if (d.weeklyUnavailable) return join(['New-lead numbers unavailable this week (could not read bookings).', '']);
  if (!d.weekly) return join([]);
  const w = d.weekly.report, t = w.total;
  // Repeat customers' new jobs are new leads too: when the jobs read failed the count is low, and says so.
  const top = 'New leads ' + w.week.from + ' to ' + w.week.to + ': ' + t.leads + ', ' + t.booked + ' with an inspection booked.'
    + (d.jobsUnavailable ? '\nRepeat-customer jobs could not be read, so the count may be low.' : '');
  const rows = w.rows.filter((r) => r.leads > 0).map((r) => '- ' + sourceLabel(r.source) + ': ' + r.leads + ' lead' + (r.leads === 1 ? '' : 's') + ', ' + r.booked + ' booked');
  for (let n = Math.min(rows.length, MAX_LINES); n >= 0; n--) {
    const more = rows.length - n;
    const text = join([top].concat(n ? ['By source:'].concat(rows.slice(0, n)) : [], more ? ['- + ' + more + ' more sources in Weekly'] : [], [WEEKLY_POINTER, '']));
    if (text.length <= L.MAX_TEXT) return text;
  }
  const short = join(['New leads left out to fit; see Weekly.', '']);
  return short.length <= L.MAX_TEXT ? short : join([]);
}

/** { title, text } for an agent_inbox report (text <= MAX_TEXT). */
function render(d) {
  const out = [];
  out.push('Collected ' + d.week.from + ' to ' + d.week.to + ': ' + money(d.collectedCents) + ' in ' + d.payments + ' payment' + (d.payments === 1 ? '' : 's')
    + (d.refundCents ? ' (refunds of ' + money(d.refundCents) + ' already subtracted)' : '') + '. Money received only.');
  out.push('');
  out.push.apply(out, section('Estimates awaiting signature (' + d.awaiting.length + ', ' + money(d.awaitingCents) + ' PROJECTED, not collected):',
    d.awaiting.map((a) => a.name + ' ' + money(a.totalCents) + (a.sent ? ', sent ' + a.sent : '') + (a.views ? ', opened ' + a.views + 'x' : ', not opened'))));
  if (!d.awaiting.length) out.push('Estimates awaiting signature: none.');
  out.push('');
  if (d.calls == null) {
    // no Call Center for this company: say nothing rather than "0 calls"
  } else if (!d.calls.length) out.push('Calls to return: none.');
  else out.push.apply(out, section('Calls to return (' + d.calls.length + '):', d.calls.map((c) => c.who + (c.kind === 'urgent' ? ' (urgent)' : ''))));
  if (d.calls != null) out.push('');
  const head = out.splice(0);
  out.push.apply(out, section('Jobs on the calendar ' + d.thisWeek.from + ' to ' + d.thisWeek.to + ' (' + d.jobs.length + '):',
    d.jobs.map((j) => j.day + ' ' + j.name)));
  if (d.jobsUnavailable) out.push('Calendar jobs unavailable this week (could not read the calendar)' + (d.jobs.length ? '; the list above may be incomplete.' : '.'));
  else if (!d.jobs.length) out.push('Jobs on the calendar this week: none.');
  let text = fitLeads(head, d, out);
  if (text.length > L.MAX_TEXT) { // never cut silently: the last section (jobs) is what goes first
    const note = '\n[Digest cut off at ' + L.MAX_TEXT + ' characters; later lines not shown.]';
    text = text.slice(0, L.MAX_TEXT - note.length) + note;
  }
  return { title: ('Monday digest, week of ' + d.thisWeek.from).slice(0, 140), text };
}

module.exports = { SOURCES, LEGACY_SOURCE, sourceOf, weekBounds, lastWeek, buildDigest, render, money, jobsThisWeek };
