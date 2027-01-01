/**
 * job-words.js — which trades a job or an estimate covers, and the words the
 * homeowner's page uses for that kind of work (J-127 item 1, 2026-12-30).
 *
 * A gutter customer's page said "Joe will come out and look at your roof" and
 * offered a roof inspection. The CRM already records the trades
 * (docs/pro/js/job-classification.js TRADES); this reads them, falls back to
 * what the estimate's lines are for, and defaults to roofing, which is what
 * every page said before, when nothing says otherwise.
 *
 * One reader for two jobs: the wording (homeowner-progress.js, portal-today.js)
 * and "do these two estimates cover the same work?" (signed-work.js).
 *
 * Pure. NOT a Cloud Function.
 */
'use strict';

const TRADES = Object.freeze(['roofing', 'siding', 'gutters', 'fascia_soffit', 'windows_doors', 'interior', 'fire_water_restoration', 'other']);
const ALIASES = Object.freeze({ roof: 'roofing', fascia: 'fascia_soffit', soffit: 'fascia_soffit', windows: 'windows_doors', doors: 'windows_doors', drywall: 'interior', gutter: 'gutters', paint: 'interior' });

// Read in order; a text can name more than one trade. "Gutter apron" and "drip edge" are roof metal,
// "pipe boot" and "flashing" are roof repairs, and a downspout is gutter work.
const TEXT = Object.freeze([
  ['roofing', /\b(re-?roof\w*|roof\w*|shingle\w*|ridge|underlayment|felt|decking|ice (?:&|and) water|pipe boot\w*|drip edge|gutter apron|starter|flashing|skylight\w*|chimney|valley)\b/i],
  ['gutters', /\b(gutter(?! apron)\w*|down ?spout\w*|leaf guard\w*)\b/i],
  ['siding', /\b(siding|house ?wrap|j-?channel|soffit(?=.*siding))\b/i],
  ['fascia_soffit', /\b(fascia|soffit\w*)\b/i],
  ['windows_doors', /\b(window\w*|door\w*)\b/i],
  ['interior', /\b(drywall|ceiling\w*|interior|plaster|paint(?:ing)?)\b/i],
  ['fire_water_restoration', /\b(fire|water damage|mitigation)\b/i],
]);

const uniq = (a) => a.filter((x, i) => x && a.indexOf(x) === i);
function normalizeTrades(list) {
  return uniq((Array.isArray(list) ? list : []).map((t) => {
    const k = String(t || '').trim().toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '');
    const v = ALIASES[k] || k;
    return TRADES.includes(v) ? v : (k ? 'other' : '');
  }));
}
function tradesInText(text) {
  const s = String(text || '').slice(0, 4000);
  return s ? TEXT.filter(([, re]) => re.test(s)).map(([k]) => k) : [];
}

const rowsOf = (e) => [].concat(Array.isArray(e.rows) ? e.rows : [], Array.isArray(e.lineItems) ? e.lineItems : [], Array.isArray(e.lines) ? e.lines : []).filter((r) => r && typeof r === 'object');

/**
 * The trades an estimate covers, main one first. Its own trades field wins;
 * else each line votes with its money (a $180 gutter apron on a roof does not
 * make a gutter job); else its title. [] = cannot tell.
 */
function tradesOfEstimate(est) {
  const e = est || {};
  const own = normalizeTrades(e.trades && e.trades.length ? e.trades : (e.trade ? [e.trade] : []));
  if (own.length) return own;
  const votes = {};
  let total = 0;
  rowsOf(e).slice(0, 300).forEach((r) => {
    // One line is one trade: its category first, then what it is called.
    const t = normalizeTrades([r.trade || ''])[0]
      || tradesInText(String(r.cat || r.category || '').replace(/_/g, ' '))[0]
      || tradesInText([r.name, r.desc, r.description, r.title].filter(Boolean).join(' '))[0];
    if (!t) return;
    const money = Math.abs(Number(r.retailTotal || r.lineTotal || r.total || r.amount || 0)) || 1;
    votes[t] = (votes[t] || 0) + money; total += money;
  });
  const named = Object.keys(votes).sort((a, b) => votes[b] - votes[a]).filter((t) => votes[t] >= total * 0.1);
  if (named.length) return named;
  // A per-square package is a roof (estimates.js prices: { good, better, ... } per SQ).
  if (e.mode === 'per-sq' || (e.prices && typeof e.prices === 'object') || e.tiers) return ['roofing'];
  return tradesInText([e.title, e.name, e.templateName, e.jobType, e.scope].filter((x) => typeof x === 'string').join(' '));
}

const VISIT_TRADE = Object.freeze({ inspection: 'roofing', lexington: 'roofing', gutters: 'gutters', interior: 'interior' });
/** The job's trades: what the CRM says, else its estimate, else the visit picked for it, else its own words. [] = cannot tell. */
function tradesOfJob(lead, estimate) {
  const l = lead || {};
  const own = normalizeTrades(l.trades);
  if (own.length) return own;
  const est = estimate ? tradesOfEstimate(estimate) : [];
  if (est.length) return est;
  // The visit the rep picked says it too, when nothing else on file does (J-135 A14).
  if (VISIT_TRADE[l.bookingKind]) return [VISIT_TRADE[l.bookingKind]];
  return tradesInText([l.title, l.serviceType, l.service, l.subType, l.damageType].filter((x) => typeof x === 'string').join(' '));
}

const SERVICE_WORK = ['repair', 'maintenance', 'emergency_tarp', 'roof_check', 'warranty_callback'];

/** 'roof' | 'gutters' | 'siding' | 'windows' | 'interior' | 'general'. No trade known = 'roof', as before. */
function workKind(trades) {
  const t = Array.isArray(trades) ? trades : [];
  if (!t.length || t.includes('roofing')) return 'roof';
  if (t[0] === 'gutters' || (t[0] === 'fascia_soffit' && t.includes('gutters'))) return 'gutters';
  if (t[0] === 'siding' || t[0] === 'fascia_soffit') return 'siding';
  if (t[0] === 'windows_doors') return 'windows';
  if (t[0] === 'interior') return 'interior';
  return 'general';
}

const VISIT = Object.freeze({
  roof:     Object.freeze({ label: 'Roof Check',   look: 'your roof',              book: 'Pick your roof check time' }),
  gutters:  Object.freeze({ label: 'Gutter visit', look: 'your gutters',           book: 'Pick your visit time' }),
  siding:   Object.freeze({ label: 'Siding visit', look: 'your siding and trim',   book: 'Pick your visit time' }),
  windows:  Object.freeze({ label: 'First visit',  look: 'your windows and doors', book: 'Pick your visit time' }),
  interior: Object.freeze({ label: 'First visit',  look: 'the inside work',        book: 'Pick your visit time' }),
  general:  Object.freeze({ label: 'First visit',  look: 'the work',               book: 'Pick your visit time' }),
});
// The booking-events.js kinds each sort of job may book, best first.
const BOOKING_KIND = Object.freeze({ roof: 'inspection', gutters: 'gutters', siding: 'gutters', interior: 'interior', windows: 'gutters', general: 'inspection' });

/**
 * The words for one job.
 * build: true for a whole roof or siding job ("build day"); a repair, a gutter
 * job or inside work is a "work day".
 */
function workFor(lead, estimate) {
  const l = lead || {};
  const trades = tradesOfJob(l, estimate);
  const kind = workKind(trades);
  const wt = String(l.workType || '').toLowerCase();
  const jt = String(l.jobType || '').toLowerCase();
  const service = SERVICE_WORK.includes(wt) || (!wt && (jt === 'service' || jt === 'repair'));
  const build = !service && (kind === 'roof' || kind === 'siding');
  return { kind, trades, build, visit: VISIT[kind], bookingKind: BOOKING_KIND[kind], day: build ? 'build day' : 'work day' };
}

module.exports = { TRADES, normalizeTrades, tradesInText, tradesOfEstimate, tradesOfJob, workKind, workFor, VISIT };
