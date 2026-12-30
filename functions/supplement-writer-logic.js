/**
 * functions/supplement-writer-logic.js: the prompt for the supplement writer, and the checks on what comes back
 * (plan item 4.18c, 2026-12-29). Pure: supplement-writer.js is the callable.
 *
 * The model turns what the person already put on each line (the item, the quantity, the reason they picked, their own
 * note, the code section on file, the places their photos show) into one or two plain sentences, and a short opening.
 * It is told the limits, and nothing it writes is trusted: every sentence is checked here in code and one that fails is
 * dropped. A sentence stays only when
 *   - every figure in it, in digits or in words, is already on that line, with the same unit where it has one;
 *   - it names no cause, place, maker, code or photo the line does not have;
 *   - it says nothing about the policy, coverage, payment, approval or the claim (Ohio R.C. 3951, KY KRS 367.628),
 *     passes the shared claim wording filter, and does not use the word "match".
 * No price, cost, homeowner name, address, claim number or carrier is ever sent to the model.
 */
'use strict';

const { fence, FENCE_CLAUSE } = require('./ai-fence');
const { cleanText } = require('./claim-wording-filter');
const { REASONS, MATCHING, lineCode } = require('./supplement-packet');
const { fmtQty } = require('./crew-sheet-pdf');

const ROUTE = 'supplement-draft';
const MAX_LINES = 40;
const MAX_SENTENCE = 260;

const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const flat = (v, max) => str(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 400);
const sentences = (s) => flat(s, 1200).split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
// Money, an email or a phone number someone typed in a note is not the model's business.
const PRIVATE = /\$\s?\d|\S@\S|\b\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b|\b(cost|costs|paid|margin|markup)\b/i;
/** The person's own words as the letter would print them, so nothing it would take out is copied from them. */
const safe = (v, max) => sentences(cleanText(flat(v, max))).filter((x) => !MATCHING.test(x) && !PRIVATE.test(x)).join(' ');

const SYSTEM = [
  'You help a roofing contractor in Ohio or Kentucky put plain words on a supplement: a list of repair items that go to a property insurer beside the original scope of work.',
  'A person reads and changes every word before it is used. ' + FENCE_CLAUSE,
  '',
  'For each line, write one or two short, plain sentences that say what the item is and why it is on the list. Then write an opening of one or two short sentences that says what work the lines cover.',
  '',
  'What you may talk about: the work, the measurement, and the reason the contractor picked for the line.',
  'Rules:',
  '1. Use only the facts given for that line. Never add a number, size, date, unit, code section, maker, permit or warranty rule, cause of damage, place on the house or photo that is not given for that line.',
  '2. Write a figure in digits, exactly as given, with its unit. Do not write numbers in words. Give no dollar amount, cost or total. Say that a price changed only on a line whose reason is a price change.',
  '3. Do not say what caused any damage unless the contractor\'s note on that line says it.',
  '4. Do not give photo numbers. The letter prints them. You may name a place the photos show if it is listed.',
  '5. Name a code section only if one is listed on that line, exactly as written there.',
  '6. Never interpret the insurance policy, say what is covered, argue coverage, negotiate, speak for the homeowner, or say what the insurer, carrier or adjuster must, should or will do, approve or pay. Do not mention the claim or the policy at all.',
  '7. Never use the word "match" in any form. When a line is about shingles that no longer fit together, the only subjects allowed are whether shingles are compatible, available and repairable, and only if the contractor\'s note says so.',
  '8. Do not say an item was found, hidden or discovered during the work unless its reason says so.',
  '9. No praise, no pressure, no greeting, no sign-off. If a line gives too little to say, return an empty string for it.',
  '',
  'Return only JSON: {"opening": "...", "lines": [{"line": 1, "text": "..."}]}',
].join('\n');

/** One line of the supplement as the browser holds it, in named fields only: no price or cost is read. places: from the photos' own records. */
function cleanLine(it, n, address, places, photoCount) {
  const x = it && typeof it === 'object' ? it : {}, modified = x.newQuantity !== undefined, kind = Object.prototype.hasOwnProperty.call(REASONS, x.kind) ? x.kind : '';
  const q = (v) => { const k = Number(v); return Number.isFinite(k) && k > 0 ? fmtQty(k, x.unit).replace(/\.00$/, '') : ''; };
  const unit = flat(x.unit, 20), code = modified ? '' : safe(lineCode(x, address), 200);
  return {
    n, unit, name: safe(x.name, 200), note: safe(x.justification || x.reason, 600), codeRef: code,
    quantity: modified ? [q(x.originalQuantity), q(x.newQuantity)].every(Boolean) ? `${q(x.originalQuantity)} ${unit} on the original scope, ${q(x.newQuantity)} ${unit} measured, ${q(x.deltaQuantity)} ${unit} more` : '' : q(x.quantity) ? `${q(x.quantity)} ${unit}`.trim() : '',
    why: kind === 'code' && !code ? '' : (REASONS[kind] || ''),
    places: [...new Set((places || []).map((p) => safe(p, 80)).filter(Boolean))].slice(0, 6), hasPhotos: photoCount > 0,
  };
}

const lineText = (l) => ['Line ' + l.n, 'Item: ' + (l.name || 'not named'), l.quantity && 'Quantity: ' + l.quantity, l.why && 'Reason the contractor picked: ' + l.why, l.codeRef && 'Code section: ' + l.codeRef,
  l.note && 'Contractor\'s note: ' + l.note, l.hasPhotos ? 'Photos: yes' + (l.places.length ? ', showing: ' + l.places.join('; ') : '') : 'Photos: none'].filter(Boolean).join('\n');
/** { system, messages } for ai-client.js. */
function buildRequest(lines, reason) {
  return { system: SYSTEM, messages: [{ role: 'user', content: fence('supplement', (reason ? 'What the supplement is for, in the contractor\'s words: ' + reason + '\n\n' : '') + lines.map(lineText).join('\n\n')) }] };
}

// ── the checks ──

const WORDS = { one: 1, single: 1, two: 2, both: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000 };
const LOOSE = /\b(dozens?|half|halves|quarters?|thirds?|twice|doubled?|triple|couple|several|percent(age)?|second|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b|[%½¼¾⅓⅔⅛⅜⅝⅞$€£#]/gi;
const UNITS = [['lf', /^(lf|lin\w*\.? ?(feet|foot|ft)|feet|foot|ft)\b/i], ['sf', /^(sf|sq(uare)?\.? ?(feet|foot|ft))\b/i], ['sq', /^(sq|squares?)\b/i], ['ea', /^(ea|each|pieces?)\b/i], ['in', /^(in|inch(es)?)\b/i], ['hr', /^(hrs?|hours?)\b/i], ['day', /^days?\b/i],
  ['layer', /^layers?\b/i], ['sheet', /^sheets?\b/i], ['roll', /^rolls?\b/i], ['bundle', /^bundles?\b/i]];
/** Every figure in a text: { value, unit }. "R905.2.6" is 905.2.6; "1,200" is 1200; "6/12" is 6 and 12. */
function figures(text) {
  const out = [], re = /\d+(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)*/g;
  let m;
  while ((m = re.exec(text))) {
    const raw = m[0].replace(/,/g, ''), value = (raw.match(/\./g) || []).length > 1 ? raw : String(+raw);
    const after = text.slice(re.lastIndex).replace(/^[\s-]+/, ''), u = UNITS.find((x) => x[1].test(after));
    out.push({ value, unit: u ? u[0] : '' });
  }
  return out;
}
function badFigure(s, facts) {
  const have = figures(facts), values = new Set(have.map((f) => f.value));
  (facts.toLowerCase().match(/\b[a-z]+\b/g) || []).forEach((w) => { if (Object.prototype.hasOwnProperty.call(WORDS, w)) values.add(String(WORDS[w])); });
  for (const f of figures(s)) if (!values.has(f.value) || (f.unit && !have.some((h) => h.value === f.value && h.unit === f.unit))) return true;
  const low = s.toLowerCase(), known = facts.toLowerCase(), said = (w) => new RegExp('\\b' + w + '\\b').test(known);
  for (const w of low.match(/\b[a-z]+\b/g) || []) if (Object.prototype.hasOwnProperty.call(WORDS, w) && !said(w) && !values.has(String(WORDS[w]))) return true;
  return (low.match(LOOSE) || []).some((w) => !known.includes(w));
}

// A contractor may not say any of this to an insurer for a homeowner. Not one of these words has a place on a line.
const LAW = /\b(polic(y|ies)|coverages?|covered|insur\w*|carriers?|adjusters?|claim\w*|entitle\w*|ow(e|ed|es|ing)|obligat\w*|liab\w*|deductibles?|depreciat\w*|reimburs\w*|negotiat\w*|approv\w*|den(y|ied|ies|ial|ials)|pay\w*|paid|settle\w*|apprais\w*|lawsuit\w*|legal\w*|law|attorney\w*|statute\w*|demand\w*|homeowners?|insureds?|like kind|good faith|bad faith|should (be|have|include)|costs?|dollars?)\b/i;
// Said only when the line's own facts say it too.
const ONLY_IF_GIVEN = [
  /\b(hail\w*)\b/i, /\b(wind\w*|gust\w*|blown|blew)\b/i, /\b(storm\w*|tornado\w*|weather\w*|lightning)\b/i, /\b(trees?|limbs?|branch\w*)\b/i, /\b(rot|rots|rotted|rotten|rotting|decay\w*|deteriorat\w*)\b/i,
  /\b(leak\w*|water\w*|moisture|wet|rain\w*|mold\w*|stain\w*)\b/i, /\b(ice|snow\w*|freez\w*|froz\w*)\b/i, /\b(wear|worn|aged?|aging|old|older|brittle)\b/i, /\b(impact\w*|struck|hit|bruis\w*|dent\w*)\b/i, /\b(fire|burn\w*)\b/i,
  /\b(damag\w*|broke\w*|crack\w*|torn|missing|loose|lift\w*|creas\w*|rust\w*|corro\w*|bent)\b/i, /\b(improper\w*|incorrect\w*|defect\w*|fail\w*|poor\w*|negligen\w*|installer\w*|workmanship)\b/i,
  /\b(pric\w*)\b/i, /\b(requir\w*|must|necessary)\b/i,
  /\b(caus\w*|because|due to|result\w*|led to|from the)\b/i, /\b(hidden|conceal\w*|discover\w*|uncover\w*|expos\w*|not visible|seen|found)\b/i,
  /\b(manufacturer\w*|warrant\w*|maker\w*|permit\w*|inspector\w*|osha)\b/i, /\b(compatib\w*|availab\w*|discontinu\w*|repairab\w*)\b/i, /\b(safe\w*|hazard\w*|danger\w*)\b/i,
  // places on the house
  /\b(front)\b/i, /\b(back|rear)\b/i, /\b(left)(?! off| out)\b/i, /\b(right)\b/i, /\b(north\w*)\b/i, /\b(south\w*)\b/i, /\b(east\w*)\b/i, /\b(west\w*)\b/i, /\b(ridges?)\b/i, /\b(hips?)\b/i, /\b(valleys?)\b/i, /\b(eaves?)\b/i, /\b(rakes?)\b/i, /\b(chimneys?)\b/i,
  /\b(skylights?)\b/i, /\b(gutters?|downspouts?)\b/i, /\b(soffits?|fascias?)\b/i, /\b(garages?|sheds?)\b/i, /\b(porch\w*)\b/i, /\b(attics?)\b/i, /\b(ceilings?|interior\w*|inside)\b/i, /\b(dormers?)\b/i, /\b(vents?|boots?|pipes?)\b/i, /\b(walls?|siding)\b/i, /\b(decks?|decking|sheathing)\b/i,
];
const CODE = /\b(codes?|mandat\w*|compl(y|ies|iance)|IRC|IBC|RCO|KRC|KBC|OBC)\b/i;
const PHOTO = /\b(photos?|photographs?|pictures?|images?)\b/i;
const factsOf = (l) => [l.name, l.quantity, l.why, l.note, l.codeRef, l.places.join('. ')].join('. ');

/** Why this sentence can't stay ('' = it can). facts: everything the line, or the supplement for the opening, says. */
function problem(s, facts, o) {
  if (s.length > MAX_SENTENCE || /https?:|www\.|@|[<>{}[\]`*_|]/i.test(s)) return 'form';
  if (!/^[A-Z0-9]/.test(s) || !/[.!?]$/.test(s)) return 'form';
  if (MATCHING.test(s) || LAW.test(s) || cleanText(s) !== s) return 'limits';
  if (badFigure(s, facts)) return 'figure';
  if (CODE.test(s) && !o.code && !CODE.test(facts)) return 'code';
  if ((s.match(/\b(IRC|IBC|RCO|KRC|KBC|OBC)\b/g) || []).some((c) => !facts.includes(c))) return 'code';
  if (o.code) facts += '. Required.';   // a code section is a requirement
  if (PHOTO.test(s) && (!o.photos || /\b(photos?|photographs?|pictures?|images?)\s*(no\.?|numbers?|#)?\s*\d/i.test(s))) return 'photo';
  return ONLY_IF_GIVEN.some((re) => re.test(s) && !re.test(facts)) ? 'fact' : '';
}
function keep(text, facts, o, dropped) {
  const all = sentences(text), kept = all.filter((s) => { const p = problem(s, facts, o); if (p) dropped.push(p); return !p; }).slice(0, 2);
  const out = kept.join(' ');
  if (cleanText(out) === out) return out;
  dropped.push('limits');
  return '';
}

/** The model's answer → { opening, lines: [{ n, text }], dropped: [why, one per sentence] }, or null when it isn't an answer. */
function readAnswer(text, lines, reason) {
  const m = /\{[\s\S]*\}/.exec(str(text));
  let raw = null;
  try { raw = m && JSON.parse(m[0]); } catch (_) { raw = null; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.lines)) return null;
  const dropped = [], byLine = new Map();
  raw.lines.forEach((x) => { const n = Number(x && x.line); if (typeof (x && x.text) === 'string' && !byLine.has(n)) byLine.set(n, x.text); });
  const out = lines.map((l) => ({ n: l.n, text: byLine.has(l.n) ? keep(byLine.get(l.n), factsOf(l), { code: !!l.codeRef, photos: l.hasPhotos }, dropped) : '' }));
  const all = lines.map(factsOf).concat(reason || '').join('. ');
  const opening = typeof raw.opening === 'string' ? keep(raw.opening, all, { code: lines.some((l) => l.codeRef), photos: lines.some((l) => l.hasPhotos) }, dropped) : '';
  return { opening, lines: out, dropped };
}

module.exports = { ROUTE, MAX_LINES, SYSTEM, cleanLine, buildRequest, readAnswer, problem, figures, factsOf, safe };
