/**
 * functions/supplement-packet.js: what the supplement packet PDF says (ADD-50, 2026-12-29).
 *
 * One PDF for the insurer's adjuster: the supplement letter, its line table and its photos, numbered, so a line says
 * "See photos 4 and 7." Pure: job-paper-pdf.js reads the saved supplement and its photos, and
 * print/templates/supplement.hbs draws it.
 *
 * It says what the supplement letter says (docs/pro/js/estimate-supplement.js formatSupplementLetter): the same
 * sentences, the same reason for each line, the same amount for each line and the same totals. The test prints one
 * supplement both ways and compares them. The rep's own words pass the claim wording filter; a sentence it takes out is
 * named in `removed` so the rep is told.
 *
 * payload() copies the fields named in it and no others. The saved supplement holds our unit costs, the markup and the
 * settings it was priced with: none of them leaves here. A line shows its amount, not a material and labor split,
 * because the labor half of that split is what labor costs the company. Photos are grouped by the place saved with each
 * one and numbered straight through; the log at the back (supplement-evidence.js) gives each number its place, date,
 * who added it and whether the first file is kept. No caption, no GPS position and no address of a file. A storm record
 * prints only when the server saved one on the job.
 */
'use strict';

const { cleanText } = require('./claim-wording-filter');
const Ev = require('./supplement-evidence');
const { paperLine } = require('./photo-numbers-logic');

// The word itself stays off a claim paper, whatever it is about (Joe's rule). The shared filter holds the same rule
// once claims wording ships; until then this keeps it here.
const MATCHING = /\b(mis-?)?match(es|ed|ing)?\b/i;
const MAX_PHOTOS = 40, MAX_SHARED = 200;

const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const flat = (v, max) => str(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 1000);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const cents = (v) => Math.round(num(v) * 100);
const money = (c) => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// estimate-supplement.js KINDS, the sentence the adjuster reads.
const REASONS = {
  missed: 'This is part of the repair and is not on the original scope.',
  found: 'Found during the work. It could not be seen at the first inspection.',
  quantity: 'The measured quantity is more than the original scope has.',
  code: 'The building code section cited here calls for it.',
  price: 'The price changed after the original scope was written.',
};
const kindOf = (it) => (it && Object.prototype.hasOwnProperty.call(REASONS, it.kind) ? it.kind : '');

function codeRefFor(it, address) {
  if (it.codeRef) return str(it.codeRef);
  const refs = it.codeRefs || {}, st = (str(address).match(/\b(OH|Ohio|KY|Kentucky)\b/gi) || []).pop();
  if (!st) return ['oh', 'ky'].map((k) => str(refs[k])).filter(Boolean).join(' · ');
  return str(refs[/^o/i.test(st) ? 'oh' : 'ky']);
}

/** The rate material was priced at: the supplement's own settings, else what its saved totals show, else the engine's default. */
function materialRate(sup) {
  const s = sup.settingsSnapshot || {};
  if (s.materialMarkupPct != null && Number.isFinite(Number(s.materialMarkupPct))) return 1 + Number(s.materialMarkupPct);
  return num(sup.supplementMaterial) > 0 && num(sup.supplementMatRetail) > 0 ? sup.supplementMatRetail / sup.supplementMaterial : 1.25;
}
/** One line's amount in cents, as the letter prints it (estimate-supplement.js lineRetailCents). */
function lineCents(sup, it) {
  const qty = num(it.deltaQuantity != null ? it.deltaQuantity : it.quantity);
  const both = Math.round(qty * (num(it.materialCostPerUnit) * materialRate(sup)) * 100) + Math.round(qty * num(it.laborCostPerUnit) * 100);
  return both || cents(it.deltaLineTotal != null ? it.deltaLineTotal : it.lineTotal);
}

const photoIds = (it) => (Array.isArray(it && it.photos) ? it.photos : []).map((p) => str(p && typeof p === 'object' ? p.id : p)).filter((id) => /^[A-Za-z0-9_-]{1,128}$/.test(id));
const linesOf = (sup) => [].concat(Array.isArray(sup.addedItems) ? sup.addedItems : [], Array.isArray(sup.modifiedItems) ? sup.modifiedItems : []).filter((x) => x && typeof x === 'object');
/** The code section a line prints: a code line's own, or one that was typed. */
const lineCode = (it, address) => (kindOf(it) === 'code' ? codeRefFor(it, address) : str(it && it.codeRef));
/** Every photo on the supplement, once, in the order its lines name them. */
const photoOrder = (sup) => [...new Set([].concat(...linesOf(sup).map(photoIds)))];

/** [4, 7] → "See photos 4 and 7." */
function seePhotos(ns) {
  const l = [...ns].sort((a, b) => a - b);
  return !l.length ? '' : l.length === 1 ? `See photo ${l[0]}.` : `See photos ${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}.`;
}

/**
 * { sup, est, lead, photos: Map id → src, photoFacts: Map id → { place, taken, by, kept, marked }, storms: [saved storm
 *   records], fmtQty, fmtDate, nowMs, preparedBy, company } → { payload, removed, stormSay }.
 * photos holds only pictures that are safe to print (job-paper-pdf.js photoSources).
 * shelf: the job's one shared set (photo-set.js). Each photo then prints under its shared number, lowest first, and a line
 * says which shared photos these are. null = switched off, and the photos are numbered here, 1 on, by place.
 */
function build(d) {
  const { sup, fmtQty, fmtDate } = d, est = d.est || {}, lead = d.lead || {}, removed = [];
  const say = (field, v, max) => {
    const was = flat(v, max);
    let t = cleanText(was);
    if (MATCHING.test(t)) t = t.split(/(?<=[.!?])\s+/).filter((x) => !MATCHING.test(x)).join(' ').trim();
    if (t !== was) removed.push(field);
    return t;
  };
  const address = flat(est.customerAddress || est.address || est.addr || lead.address, 200);
  const numbers = new Map(), about = new Map();
  photoOrder(sup).filter((id) => d.photos && d.photos.has(id)).slice(0, d.shelf ? MAX_SHARED : MAX_PHOTOS).forEach((id) => {
    const f = (d.photoFacts && d.photoFacts.get(id)) || {};
    about.set(id, { place: say('Photo place', f.place, 80), taken: flat(f.taken, 80), by: say('Photo added by', f.by, 60), kept: f.kept === true, marked: f.marked === true });
  });
  if (d.shelf) [...about.keys()].map((id) => [id, d.shelf.find({ id }).n]).sort((a, b) => a[1] - b[1]).forEach(([id, n]) => numbers.set(id, n));
  else Ev.orderByPlace([...about.keys()], (id) => about.get(id).place).forEach((id) => numbers.set(id, numbers.size + 1));
  const usedBy = new Map();

  const line = (it, i, added) => {
    const what = (added ? 'Added item ' : 'Quantity adjustment ') + (i + 1), code = flat(added ? it.code : it.originalCode, 40);
    const unit = flat(it.unit, 20), kind = kindOf(it);
    const name = say(what + ' name', it.name, 200) || code || what;
    const ref = added ? say(what + ' code reference', lineCode(it, address), 200) : '';
    const ns = [...new Set(photoIds(it).map((id) => numbers.get(id)).filter(Boolean))];
    ns.forEach((n) => usedBy.set(n, (usedBy.get(n) || []).concat(name)));
    return {
      n: i + 1, code, name,
      why: kind === 'code' && !ref ? '' : (REASONS[kind] || ''),
      note: say(what + ' justification', added ? (it.justification || it.reason) : it.justification),
      codeRef: ref, seePhotos: seePhotos(ns),
      quantity: added ? `${fmtQty(it.quantity, it.unit)} ${unit}`.trim() : `${fmtQty(it.originalQuantity, it.unit)} to ${fmtQty(it.newQuantity, it.unit)} ${unit}`.trim(),
      change: added ? '' : `+${fmtQty(it.deltaQuantity, it.unit)} ${unit}`.trim(),
      amount: money(lineCents(sup, it)),
    };
  };
  const list = (v) => (Array.isArray(v) ? v : []).filter((x) => x && typeof x === 'object');
  const added = list(sup.addedItems).map((it, i) => line(it, i, true)), adjusted = list(sup.modifiedItems).map((it, i) => line(it, i, false));

  const all = linesOf(sup), found = all.filter((it) => it.kind === 'found').length;
  const linesC = all.reduce((s, it) => s + lineCents(sup, it), 0), ovh = cents(sup.supplementOverhead), pro = cents(sup.supplementProfit), total = cents(sup.supplementTotal);
  const rounding = total - linesC - ovh - pro, origC = cents(sup.originalTotal);
  const summary = [['Original estimate total', origC], ['Lines on this supplement', linesC], ['Overhead', ovh], ['Profit', pro]].concat(rounding ? [['Rounding', rounding]] : [])
    .map((r) => ({ label: r[0], value: money(r[1]), strong: false })).concat([{ label: 'Supplement total', value: money(total), strong: true }, { label: 'New grand total', value: money(origC + total), strong: true }]);

  const claim = Object.assign({}, est.insurance || {}), c = est.claim || {};
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(claim.dateOfLoss || est.dateOfLoss || c.dateOfLoss || lead.dateOfLoss));
  const adjuster = flat(claim.adjuster || est.adjuster || c.adjuster || lead.adjusterName, 100);
  const carrier = flat(claim.carrier || est.insCarrier || est.carrier || c.carrier || lead.insCarrier || lead.insuranceCarrier, 100);
  const facts = [
    ['Insured', flat(est.customerName || [lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.name, 120)],
    ['Property address', address], ['Carrier', carrier],
    ['Claim number', flat(claim.claimNumber || est.claimNumber || c.number || lead.claimNumber, 60)], ['Adjuster', adjuster],
    ['Date of loss', day ? fmtDate(Date.UTC(+day[1], +day[2] - 1, +day[3], 17)) : flat(claim.dateOfLoss || est.dateOfLoss || c.dateOfLoss, 40)],
    ['Original est. amount', money(origC)], ['Supplement reason', say('Supplement reason', sup.reason) || 'Additional work required'],
  ].map((x) => ({ label: x[0], value: x[1] || '—' }));

  const foundText = !found ? '' : found === all.length
    ? ` ${found === 1 ? 'It was' : 'They were'} found during the work and could not be seen at the first inspection.`
    : ` ${found} of the ${all.length} ${found === 1 ? 'was' : 'were'} found during the work and could not be seen at the first inspection.`;
  let last = null;
  const photos = [...numbers.entries()].map(([id, n]) => {
    const g = Ev.groupOf(about.get(id).place) || Ev.NO_PLACE, heading = d.shelf || (last !== null && g.toLowerCase() === last) ? '' : g;   // in number order, the log gives the place
    last = g.toLowerCase();
    return { n, src: d.photos.get(id), lines: [...new Set(usedBy.get(n) || [])].join('; '), heading };
  });
  const log = [...numbers.entries()].map(([id, n]) => Ev.logRow(n, about.get(id)));
  const { storm, say: stormSay } = Ev.stormRecord(d.storms, day ? day[0] : '');
  if (storm) storm.facts.forEach((f) => { f.value = say('Storm record', f.value, 300) || '—'; });
  const opening = say('Opening words', sup.opening, 600);
  const co = flat(d.company, 120) || 'the contractor', owner = co + (/s$/i.test(co) ? "'" : "'s");
  const made = sup.createdAt && typeof sup.createdAt.toMillis === 'function' ? sup.createdAt.toMillis() : Date.parse(str(sup.createdAt));
  const date = fmtDate(Number.isFinite(made) ? made : d.nowMs);

  return {
    removed: [...new Set(removed)], stormSay,
    payload: {
      docNumber: 'Supplement #' + (Math.round(num(sup.version)) || 1), date, facts, total: money(total),
      letter: [
        `Dear ${adjuster || 'Adjuster'},`,
        ...(opening ? [opening] : []),
        `This supplement documents the additional work and ${owner} cost to perform it, including our overhead. The lines below are for the repair of the above property. Each line says why it is needed.${foundText} Pricing follows the same method as the original scope.`,
        'The itemized supplement is below.' + (photos.length ? ' Each line names the photos that support it by number. The photos follow the lines.' : ''),
      ],
      added, adjusted, summary, photos, photosTitle: d.shelf ? 'Selected project photos' : 'Photos', sharedSet: d.shelf && photos.length ? paperLine(photos.map((p) => p.n), d.shelf.all) : null, photoLog: { rows: log, note: Ev.logNote(log) }, storm, delta: origC > 0 ? `Delta from original: ${(total / origC * 100).toFixed(1)}% increase` : '',
      sign: { contractor: flat(d.preparedBy, 100), company: flat(d.company, 120), date, adjuster, carrier },
      terms: 'This supplement is submitted in good faith. Pricing is consistent with the original estimate methodology and reflects current market rates.',
    },
  };
}

module.exports = { build, photoOrder, seePhotos, lineCents, lineCode, REASONS, MATCHING, MAX_PHOTOS, MAX_SHARED };
