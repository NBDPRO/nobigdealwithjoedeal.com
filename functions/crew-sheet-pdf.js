/**
 * functions/crew-sheet-pdf.js: what the crew sheet PDF says (ADD-50, 2026-12-29).
 *
 * The browser's build scope (docs/pro/js/build-scope.js) as a server PDF. The words come from the same file: its
 * describe() runs here from a byte-identical copy, over what this module reads for it. Pure: job-paper-pdf.js does the
 * reading and the permission check, print/templates/crewSheet.hbs does the drawing.
 *
 * What is trusted: only the records read on the server. The browser sends which customer and which estimate, nothing
 * that prints. payload() copies the fields named in it and no others, so a field added to an estimate, a customer or a
 * material order later stays off this paper until someone puts it there.
 *
 * Never on it: a price, a cost, a margin, the homeowner's phone or email, a claim number, a deductible, or the
 * office's lines and notes. Typed words (access, notes, line notes, hand-written lines) can hold any of those, so
 * scrubber() takes them out and says how many it took.
 *
 * Copies kept the same by scripts/sync-crew-sheet.js: plain-scope.js, build-scope.js, roof-systems.js,
 * crew-spanish.js and data/crew-catalog.json (each code's kind and code sections; no names, costs or prices).
 */
'use strict';

const CER = require('./customer-estimate-rows');
const KyLaw = require('./ky-insurance-law');
const Scope = require('./estimate-scope-standard');
const RoofSystems = require('./roof-systems');
const Spanish = require('./crew-spanish');
const PLAIN = require('./plain-scope');   // each exports the `window` it reads from
const BUILD = require('./build-scope');
const CATALOG = require('./data/crew-catalog.json');

const MAX_MATERIALS = 200;
const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const flat = (v, max) => str(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 400);
const pos = (v) => Math.max(0, Number(v) || 0);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// ── the pieces build-scope.js reads from the page, as this server has them ──────────────────
const byCode = {};
Object.keys(CATALOG).forEach((c) => { byCode[c] = { sub: CATALOG[c][0], codeRefs: { oh: CATALOG[c][1], ky: CATALOG[c][2] } }; });

// estimate-finalization.js fmtQty / fmtCodeRefs / isZeroLine, for the rows a crew reads.
function fmtQty(qty, unit) {
  const v = round2(qty), area = unit === 'SQ' || unit === 'LF' || unit === 'SF';
  const places = area ? 2 : (Number.isInteger(v) ? 0 : (Math.round(v * 10) / 10 === v ? 1 : 2));
  return v.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places });
}
const fmtCodeRefs = (refs, state) => [refs && refs.oh && state === 'OH' ? 'OH ' + refs.oh : '', refs && refs.ky && state === 'KY' ? 'KY ' + refs.ky : ''].filter(Boolean).join(' · ');
const isZeroLine = (l) => !!l && l.quantity != null && l.quantity !== '' && Number(l.quantity) === 0;

// estimate-logic-engine.js buildContext, only what the two scope files read. The test runs both on the same roofs.
const QTY_RULES = 5, ICE_AT = { pipe: 4, chimney: 55, skylight: 22 };
function buildContext(m) {
  const waste = Number(m.waste) || 1.17, pitch = Number(m.pitch) >= 0 ? Number(m.pitch) : 8, ratio = pitch / 12;
  const over = Number(m.eaveOverhangIn), rules = Number(m.qtyRules);
  const qtyRules = rules >= 1 && rules < QTY_RULES && rules % 1 === 0 ? rules : QTY_RULES;
  return {
    sq: (Number(m.rawSqft) || 0) * waste / 100, qtyRules,
    iceCourses: over > 0 && Number.isFinite(over) ? Math.ceil(((over + 24) * Math.sqrt(1 + ratio * ratio) - 0.5) / 36) : 1,
    iceOpenSf: qtyRules < 4 ? 0 : pos(m.pipes) * ICE_AT.pipe + pos(m.chimneys) * ICE_AT.chimney + pos(m.skylights) * ICE_AT.skylight,
    eaveLf: Number(m.eaveLf) || 0, rakeLf: Number(m.rakeLf) || 0, ridgeLf: Number(m.ridgeLf) || 0, hipLf: Number(m.hipLf) || 0, valleyLf: Number(m.valleyLf) || 0,
    pipes: Number(m.pipes) || 0, chimneys: Number(m.chimneys) || 0, skylights: Number(m.skylights) || 0,
  };
}

/** The roof as saved on the estimate (estimate-v2-ui.js _measurementsOf), only what the crew sheet reads. */
function measurementsOf(est) {
  const rise = /^(\d+(?:\.\d+)?)/.exec(str(est.pl));
  return {
    rawSqft: Number(est.raw) || 0, reportSqft: Number(est.reportSqft) || 0, waste: Number(est.wf) || 1.15, pitch: rise ? Number(rise[1]) : 6,
    ridgeLf: Number(est.ridge) || 0, eaveLf: Number(est.eave) || 0, hipLf: Number(est.hip) || 0, rakeLf: Number(est.rakeLf) || 0, valleyLf: Number(est.valleyLf) || 0,
    eaveOverhangIn: Number(est.eaveOverhangIn) || 0, pipes: Number(est.pipes) || 0, chimneys: Number(est.chimneys) || 0, skylights: Number(est.skylights) || 0,
    stories: Number(est.stories) || 1, tearOffLayers: Number(est.tearOffLayers) || 1, qtyRules: Number(est.qtyRules) || 1,
  };
}

const TIER_NAMES = { economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' };
const PLAIN_TIER_NAMES = { economy: 'Economy', good: 'Good', better: 'Better', best: 'Best', beyond: 'Premium' };   // tenant-rules.js NEUTRAL
function tierLabel(tier, profile, isPlatform) {
  const rules = (profile && profile.businessRules) || {}, own = str(((rules.tiers || {}).labels || {})[tier]).slice(0, 40);
  return own || (isPlatform ? TIER_NAMES : PLAIN_TIER_NAMES)[tier] || '';
}

/** build-scope.js describe() for one company. Set and read in one go: nothing awaits in between. */
function describe(estimate, meta, profile, isPlatform) {
  const page = {
    NBD_XACT_CATALOG: { byCode }, NBDEstimateScope: Scope, NBDJurisdiction: KyLaw, EstimateLogic: { buildContext },
    NBDRoofSystems: Object.assign({}, RoofSystems, { isPlatform: () => isPlatform === true }),
    NBD_ESTIMATE_CONFIG: { tierLabel: (t) => tierLabel(t, profile, isPlatform) },
    EstimateFinalization: { fmtQty, fmtCodeRefs, isZeroLine, scopeData: () => ({ included: Scope.resolveScopeLines(profile || {}, {}) }),
      docParts: { isInsuranceJob: (e) => str(e && e.mode).toLowerCase() === 'insurance' } },
  };
  Object.assign(PLAIN, page);
  Object.assign(BUILD, page, { NBDPlainScope: PLAIN.NBDPlainScope });
  return BUILD.NBDBuildScope.describe(estimate, meta);
}

// ── what may not leave the office ───────────────────────────────────────────────────────────
const MONEY = / ?\$\s?\d[\d,]*(\.\d+)?(?:\s?[kK]\b)?|\b\d[\d,]*(\.\d+)?\s?(dollars|bucks|usd)\b/gi;
const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi;
const PHONE = /(?:\+?1[\s.-]*)?(?:\(\d{3}\)|\b\d{3})[\s.-]*\d{3}[\s.-]*\d{4}\b|\b\d{3}[-.]\d{4}\b/g;
const OFFICE_WORDS = /\b(deductibles?|margins?|mark-?ups?|profits?|commissions?|costs?|prices?|priced|pricing|paid|payments?|invoices?|discounts?|budgets?|claims?|adjusters?|insur\w*|carriers?|policy)\b/i;
const digits = (v) => str(v).replace(/\D/g, '');

/** Reads typed words for one job. `taken` counts what it took out. */
function scrubber(records) {
  const phones = [], words = [];
  (records || []).filter(Boolean).forEach((r) => Object.keys(r).forEach((k) => {
    const v = r[k];
    if (/phone|mobile|\bcell/i.test(k) && digits(v).length >= 7) phones.push(digits(v).slice(-10));
    if (/^(claimNumber|claimNo|policyNumber|insClaimNumber)$/.test(k) && typeof v !== 'object' && str(v).length > 3) words.push(str(v).toLowerCase());
  }));
  const s = { taken: 0 };
  /** Money, contacts and claim numbers out, the rest as typed. */
  const plain = s.plain = (v, max) => {
    const was = flat(v, max);
    let t = was.replace(EMAIL, '').replace(PHONE, '').replace(MONEY, '');
    words.forEach((w) => { for (let i = t.toLowerCase().indexOf(w); i !== -1; i = t.toLowerCase().indexOf(w)) t = t.slice(0, i) + t.slice(i + w.length); });
    if (phones.length) t = t.replace(/\d(?:[\s().-]*\d){6,}/g, (n) => (phones.some((p) => p.endsWith(digits(n).slice(-7))) ? '' : n));
    t = flat(t, max);
    if (t !== was) s.taken++;
    return t;
  };
  /** A name or a short label: money and contacts come out of it. '' when it is an office line. */
  s.name = (v, max) => { if (OFFICE_WORDS.test(str(v))) { s.taken++; return ''; } return plain(v, max || 200); };
  /** Sentences: one that speaks of money, the claim or the insurer goes, the rest stay. */
  s.free = (v, max) => str(v).split(/(?<=[.!?])\s+|[\r\n]+/).map((x) => {
    if (!OFFICE_WORDS.test(x)) return plain(x, max || 1000);
    s.taken++; return '';
  }).filter(Boolean).join(' ').slice(0, max || 1000);
  return s;
}

/** The signed estimate this job's crew works from: the one asked for, else the primary, else the newest signed. */
function pickEstimate(estimates, lead, askedId) {
  const signed = (estimates || []).filter((e) => e && e.deleted !== true && !e.deletedAt && CER.hasSignedPrice(e));
  if (askedId) return signed.find((e) => e.id === askedId) || null;
  return signed.find((e) => lead && e.id === lead.primaryEstimateId) || signed.sort((a, b) => Number(b.signedPrice.at) - Number(a.signedPrice.at))[0] || null;
}

/** { est, lead, orders, sub, profile, isPlatform, fmtDate } → { payload, taken }. Throws an Error in plain words when there is nothing to print. */
function build(d) {
  const { est, lead, profile } = d;
  const say = scrubber([lead, est, est.claim, est.insurance].concat([est.claim, est.insurance].map((c) => (c && typeof c === 'object' ? { claimNumber: c.number } : null))));
  const view = CER.signedView(est), changed = CER.hasUnsignedChanges(est);
  const lines = (Array.isArray(view.rows) ? view.rows : []).filter((r) => r && r.code).map((r) => ({
    code: str(r.code), name: str(r.desc) || str(r.code), category: str(r.category), unit: str(r.unit), quantity: Number(r.quantity),
    upgrade: r.upgrade === true || /^UPG /.test(str(r.code).toUpperCase()), repNote: str(r.note), codeRefs: (byCode[str(r.code)] || {}).codeRefs || {},
  }));
  if (!lines.length) throw new Error('The signed estimate has no lines to put on a crew sheet.');
  const job = str(lead.activeJobId) || 'j1';
  const cs = lead.crewSheet && lead.crewSheet.estimateId === est.id && (lead.crewSheet.jobId || 'j1') === job ? lead.crewSheet : null;
  const address = flat(est.addr || lead.address, 200);
  const g = est.garageRoof && Number(est.garageRoof.sq) > 0 ? est.garageRoof : null;
  const D = describe({ mode: view.mode, tier: view.tier, priceMode: view.priceMode, lines }, {
    customer: { address }, measurements: changed ? null : measurementsOf(est),
    build: { estimateId: est.id, signedAt: Number(est.signedPrice.at) || null, changed,
      crewSheet: cs ? { estimateId: cs.estimateId, signedAt: cs.signedAt, work: str(cs.work) } : null,
      color: say.name((cs && cs.color) || lead.jobColorChoice || lead.shingleColor), access: say.free(lead.accessNotes), notes: say.free(cs && cs.notes),
      roofDetails: view.roofDetails || null, garage: g ? 'Garage roof too: ' + Number(g.sq) + ' SQ with waste, ' + Number(g.pitch) + '/12 pitch.' : '' },
  }, profile, d.isPlatform);

  // Spanish only where it goes today: a crew with it switched on, once a fluent speaker has read the words.
  const spanish = !!(d.sub && d.sub.spanish === true && Spanish.isChecked(profile));
  const es = (name, qty, unit) => (spanish ? str(Spanish.read('- ' + name + (unit && unit !== 'JOB' ? ', ' + round2(qty) + ' ' + unit : '')).es) : '');
  const DIFF = /^((?:Not|Only) on the crew sheet: )([\s\S]*)$/;
  const warnings = D.warnings.map((w) => { const m = DIFF.exec(w); if (!m) return say.plain(w, 400); const t = say.name(m[2]); return t ? m[1] + t : ''; }).filter(Boolean);
  const row = (r) => {
    const product = say.name(r.product);
    return !product ? null : { name: say.name(r.name) || product, quantity: (fmtQty(r.quantity, r.unit) + ' ' + flat(r.unit, 20)).trim(), codeRef: flat(r.codeRef, 80), product, spanish: es(product, r.quantity, r.unit),
      where: flat(r.where, 200), how: r.how.map((x) => flat(x, 300)), note: say.free(r.note, 400), photos: r.photos.map((x) => flat(x, 120)) };
  };
  const materials = [];
  (d.orders || []).filter((o) => o && o.status !== 'cancelled' && o.deleted !== true).forEach((o) => (Array.isArray(o.items) ? o.items : []).forEach((i) => {
    const name = say.name(i && i.name);
    if (name && materials.length < MAX_MATERIALS) materials.push({ name, quantity: (Number(i.qty) > 0 ? round2(i.qty) + ' ' : '') + flat(i.unit, 30), spanish: spanish ? str(Spanish.read('- ' + round2(i.qty) + ' ' + flat(i.unit, 30) + ' — ' + name).es) : '' });
  }));
  const stages = D.stages.map((s) => ({ name: s.name, rows: s.rows.map(row).filter(Boolean) })).filter((s) => s.rows.length);
  if (!stages.length) throw new Error('The signed estimate has no work lines to put on a crew sheet.');

  return {
    taken: say.taken,
    payload: {
      docNumber: '', address, signed: D.signedAt ? d.fmtDate(Number(D.signedAt)) : '', made: d.fmtDate(d.nowMs),
      facts: D.facts.map((x) => ({ label: flat(x[0], 60), value: flat(x[1], 1000) })).filter((x) => x.value),
      warnings, agrees: D.agrees === true, quantityNote: flat(D.quantityNote, 800),
      stages, materials, garage: flat(D.garage, 200), notes: flat(D.notes, 1000), spanishFollow: spanish ? Spanish.withSpanish('', true).trim() : '',
    },
  };
}

module.exports = { build, pickEstimate, describe, buildContext, measurementsOf, scrubber, fmtQty, fmtCodeRefs, isZeroLine };
