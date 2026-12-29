'use strict';
/**
 * search-numbers.js: Google search numbers for the monthly marketing email (2026-12-29).
 *
 * Clicks and times shown on Google last month against the month before, with the top searches and top pages,
 * from the Search Console API. marketing-report.js adds the section to the email that already ties site pages
 * to money. Read-only: one scope (webmasters.readonly), search analytics queries only.
 *
 * Off unless BOTH: SEARCH_NUMBERS_ENABLED === 'true' (flags-registry.js), and the company's own
 * companyProfile.searchConsoleProperty holds a property ('sc-domain:example.com' or 'https://example.com/').
 * Off or no property = null, and the email reads exactly as before. Google refusing, failing or having nothing
 * = one plain line, never a guess and never zeros.
 *
 * Sign-in: the functions' own service account through google-auth-library, the way text-inbox.js reads
 * Drive. No key in the repo. The site's owner adds that account as a reader in Search Console
 * (documentation/projects/SEARCH-NUMBERS-MONTHLY-EMAIL-2026-12-29.md).
 *
 * Searches are words typed by strangers. Each is trimmed, capped and escaped, at most TOP are shown, and any
 * that looks like a phone number, an email, a web address or a street address is dropped (looksPersonal).
 *
 * Google finishes a day's numbers two or three days late and the email goes out on the 1st, so the month is
 * compared over the days that ARE finished, the same days of both months, and the section says which.
 */
const { logger } = require('firebase-functions/v2');

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const API = 'https://www.googleapis.com/webmasters/v3/sites/';
const SETTING = 'searchConsoleProperty';
const TOP = 10;
const QUERY_MAX = 80;
const PAGE_MAX = 120;
const DAY_MS = 86400000;

// Not a cron gate (cron-gates.js): the monthly email goes out either way, this only adds a section to it.
const flagOn = (env) => !!env && env.SEARCH_NUMBERS_ENABLED === 'true';

let _testRequest = null;
async function request(opts) {
  if (_testRequest) return _testRequest(opts);
  const { GoogleAuth } = require('google-auth-library');
  const client = await new GoogleAuth({ scopes: [SCOPE] }).getClient();
  return client.request(opts);
}

/** A property exactly as Search Console names it, or ''. */
function cleanProperty(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length > 200) return '';
  return /^sc-domain:[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s) || /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+\/([^\s?#"'<>]*\/)?$/i.test(s) ? s : '';
}

const STREET = 'st|str|street|ave|av|avenue|rd|road|dr|drive|ln|lane|ct|court|blvd|boulevard|way|pl|place|cir|circle|ter|terrace|trl|trail|pike|pkwy|parkway|hwy|highway|loop|run|ridge|sq|xing|crossing|cv|cove|aly|alley|row|path|pt|point|hl|hill|hollow|holw';
const ADDRESS = new RegExp('\\b\\d{1,6}[a-z]?\\s+(?:[a-z0-9\'.-]+\\s+){1,5}(?:' + STREET + ')\\b', 'i');
const ROUTE = /\b\d{1,6}\s+(?:us|ky|oh|in|sr|cr|state route|county road|route|rte?|hwy|highway)\.?[\s-]*\d+\b|\b(?:p\.?\s*o\.?\s*box|apt|unit|lot)\s*#?\s*\d+/i;
// "1234 elm" or "1234 elm grove": a house number and a name with no Street on the end. Sizes and ages are not one.
const HOUSE = /^\d{2,6}\s+([a-z']+)(?:\s+[a-z']+)?$/i;
const MEASURE = /^(?:years?|yrs?|sq|sqft|square|squares|sf|ft|foot|feet|inch|inches|in|gauge|ga|mph|lb|lbs|pound|pitch|degrees?|percent|gallon|oz|amp|watt|kw|roof|roofs|roofing|roofers?|shingles?|gutters?|best|top|tips|ways|reasons|signs|by|x|and|or|to|vs)$/i;

/** Words that could point at a person: a phone number, an email, a web address or a street address. */
function looksPersonal(text) {
  const s = String(text == null ? '' : text).normalize('NFKC');
  if ((s.match(/\d/g) || []).length >= 7) return true;
  if (/@|\(at\)|\[at\]|\bat\b.+\bdot\b/i.test(s)) return true;
  if (/:\/\/|\bwww\./i.test(s)) return true;
  if (ADDRESS.test(s) || ROUTE.test(s)) return true;
  const h = HOUSE.exec(s.trim());
  return !!h && !MEASURE.test(h[1]);
}
// eslint-disable-next-line no-control-regex
const oneLine = (v, max) => { const t = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t; };
function pathOf(url) {
  try { return oneLine(decodeURI(new URL(String(url)).pathname) || '/', PAGE_MAX); } catch (_) { return ''; }
}

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);

/** Rows by key, one line per key, clicks and times shown summed. */
function fold(rows, keyOf) {
  const by = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const k = keyOf(r && Array.isArray(r.keys) ? r.keys[0] : '');
    if (!k) continue;
    const x = by.get(k) || { key: k, clicks: 0, shown: 0 };
    x.clicks += num(r.clicks); x.shown += num(r.impressions);
    by.set(k, x);
  }
  return by;
}
function top(now, before) {
  return [...now.values()].sort((a, b) => b.clicks - a.clicks || b.shown - a.shown || (a.key < b.key ? -1 : 1)).slice(0, TOP)
    .map((r) => Object.assign({}, r, { clicksBefore: before.has(r.key) ? before.get(r.key).clicks : null }));
}
const queryKey = (q) => { const t = oneLine(q, 400).toLowerCase(); return t && !looksPersonal(t) ? oneLine(t, QUERY_MAX) : ''; };

async function ask(property, body) {
  const r = await request({
    url: API + encodeURIComponent(property) + '/searchAnalytics/query', method: 'POST', timeout: 20000,
    data: Object.assign({ type: 'web', dataState: 'final' }, body),
  });
  return (r && r.data && r.data.rows) || [];
}

/**
 * The numbers for the calendar month that starts at monthStartMs (UTC).
 * → null (switched off, or no property set) | { state: 'none' } | { state: 'unavailable' }
 *   | { state: 'ok', from, to, beforeFrom, beforeTo, clicks, shown, clicksBefore, shownBefore, queries, pages }
 */
async function gather(db, companyId, monthStartMs) {
  if (!flagOn(process.env)) return null;
  let property = '';
  try {
    const s = await db.doc('companyProfile/' + companyId).get();
    const raw = s.exists ? (s.data() || {})[SETTING] : '';
    if (!raw) return null;
    property = cleanProperty(raw);
    if (!property) { logger.warn('searchNumbers: the saved property is not one Search Console uses'); return { state: 'unavailable' }; }
    const d = new Date(monthStartMs);
    const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    const prev = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1);
    const days = await ask(property, { startDate: ymd(prev), endDate: ymd(end - DAY_MS), dimensions: ['date'], rowLimit: 100 });
    const key = (r) => String((r && r.keys && r.keys[0]) || '');
    const last = days.map(key).filter((k) => k >= ymd(start) && k < ymd(end)).sort().pop();
    if (!last) return { state: 'none' };
    const n = Math.round((Date.parse(last) - start) / DAY_MS) + 1;
    const now = { startDate: ymd(start), endDate: last };
    const before = { startDate: ymd(prev), endDate: ymd(Math.min(prev + (n - 1) * DAY_MS, start - DAY_MS)) };
    const sum = (w, f) => days.filter((r) => key(r) >= w.startDate && key(r) <= w.endDate).reduce((t, r) => t + num(r[f]), 0);
    const by = (w, dim) => ask(property, Object.assign({ dimensions: [dim], rowLimit: 1000 }, w));
    const [q1, q0, p1, p0] = await Promise.all([by(now, 'query'), by(before, 'query'), by(now, 'page'), by(before, 'page')]);
    return {
      state: 'ok', from: now.startDate, to: now.endDate, beforeFrom: before.startDate, beforeTo: before.endDate,
      clicks: sum(now, 'clicks'), shown: sum(now, 'impressions'), clicksBefore: sum(before, 'clicks'), shownBefore: sum(before, 'impressions'),
      queries: top(fold(q1, queryKey), fold(q0, queryKey)), pages: top(fold(p1, pathOf), fold(p0, pathOf)),
    };
  } catch (e) {
    // The status only: Google's message can carry the property and the account.
    logger.error('searchNumbers: could not read Search Console', { status: (e && e.response && e.response.status) || (e && e.code) || 'error' });
    return { state: 'unavailable' };
  }
}

// ── the email section ──
const say = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const dayName = (s) => new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const span = (a, b) => dayName(a) + ' to ' + dayName(b);
function change(n, was) {
  if (!was) return '';
  const p = Math.round(((n - was) / was) * 100);
  return p === 0 ? 'about the same' : (p > 0 ? 'up ' : 'down ') + Math.abs(p) + '%';
}
/** esc: marketing-report.js's own escaper. '' for null, so the email is unchanged when this is off. */
function html(s, esc) {
  if (!s) return '';
  const h3 = (t) => '<h3 style="margin:22px 0 8px;color:#12223d">' + esc(t) + '</h3>';
  if (s.state !== 'ok') {
    return '<p style="font-size:13px;color:#6b7280;margin:22px 0 0">' + (s.state === 'none' ? 'Google had no search numbers for the website last month.' : 'Google search numbers could not be read this month.') + '</p>';
  }
  const td = 'padding:6px 8px;border-bottom:1px solid #eee';
  const right = td + ';text-align:right';
  const row = (cells, bold) => '<tr' + (bold ? ' style="font-weight:700"' : '') + '>' + cells.map((c, i) => '<td style="' + (i ? right : td + ';word-break:break-word') + '">' + c + '</td>').join('') + '</tr>';
  const head = (cells) => '<tr style="color:#6b7280;font-size:12px;text-transform:uppercase">' + cells.map((c, i) => '<td style="padding:6px 8px' + (i ? ';text-align:right' : '') + '">' + c + '</td>').join('') + '</tr>';
  const table = (body) => '<table style="width:100%;border-collapse:collapse;font-size:13px">' + body + '</table>';
  // A zero-width space after each dot, so a mail app does not turn a stranger's words into a link.
  const words = (t) => esc(t).replace(/\./g, '.&#8203;');
  const list = (title, what, rows, show) => h3(title) + table(head([what, 'Clicks', 'Shown', 'Clicks before']) + (rows.length
    ? rows.map((r) => row([show(r.key), say(r.clicks), say(r.shown), r.clicksBefore == null ? 'not listed' : say(r.clicksBefore)])).join('')
    : '<tr><td style="padding:6px 8px;color:#9ca3af" colspan="4">none</td></tr>'));
  return h3('Google search, ' + span(s.from, s.to))
    + table(head(['', 'Last month', 'Month before', 'Change'])
      + row(['Clicks to the website', say(s.clicks), say(s.clicksBefore), change(s.clicks, s.clicksBefore)], true)
      + row(['Times shown on Google', say(s.shown), say(s.shownBefore), change(s.shown, s.shownBefore)], true))
    + list('Top searches', 'Search', s.queries, words)
    + list('Top pages from Google', 'Page', s.pages, words)
    + '<p style="font-size:12px;color:#6b7280;margin:8px 0 0">Compared with ' + esc(span(s.beforeFrom, s.beforeTo)) + '. Google finishes its numbers a few days late, so only finished days are counted, the same days in both months. '
    + 'Google leaves out rare searches, so the list does not add up to the total. Searches that look like a phone number, an email or an address are left out here.</p>';
}

module.exports = { gather, html, cleanProperty, looksPersonal, pathOf, SETTING, SCOPE, TOP, QUERY_MAX, _setRequest: (fn) => { _testRequest = fn; } };
