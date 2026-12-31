/**
 * photo-caption-safety.js — AI photo captions must not talk about the claim.
 *
 * WHY (2026-10-04)
 * Claude Vision writes a one-sentence `caption` onto every photo
 * (photo-vision.js). Those captions flow into the inspection report and the
 * photo report — documents on the contractor's letterhead that go to the
 * homeowner. Kentucky's KRS 367.628 (eff. 2026-07-15) bars a residential
 * contractor from representing or advising the insured on a claim, and a
 * model can write "Recommend filing a claim — insurance should cover a full
 * replacement" without being asked.
 *
 * A photo caption describes what is visible in a photo. There is no caption
 * that legitimately needs the words insurance, claim, adjuster, deductible,
 * coverage or payout, so this filter is deliberately blunter than the
 * public-site rule set: it DROPS any sentence that touches that vocabulary
 * and keeps the rest byte for byte. Dropping, not rewriting — a rewritten
 * sentence would put words in the model's mouth.
 *
 * DEPENDENCY: PR #2142 adds docs/pro/js/claim-wording-filter.js, the full KY
 * rule set (claims-specialist framing, "we handle the claim", deductible
 * games …) as a client runtime filter over every report string. That file
 * lives under docs/ and is not part of the functions deploy, so it cannot be
 * required here. When it merges, the report engines run it over captions as
 * well (their `_claimSafe`), and this server-side filter stays as the first
 * line: a caption never reaches Firestore with claim talk in it.
 *
 * COUNTS (2026-12-29): a second filter, withoutHitCounts, drops any sentence
 * where the AI counts hits, dents or marks ("12 hail hits on the north slope").
 * A count of hits is evidence an adjuster can challenge, so only a person who
 * counted them may write one (docs/pro/js/photo-soft-metal.js). Always on.
 *
 * Pure; its only dependency is claim-wording-filter.js (the shared rules). Used by photo-vision.js on fresh AND cached suggestions, and
 * the count filter by handlers/photo.js on the deep analysis.
 */
'use strict';

// Matching arguments (Joe: claims work never argues "matching") come from the
// one shared rule set, so the caption gate and the papers cannot drift apart.
const { scanText, PAPER_RULES } = require('./claim-wording-filter');
const arguesMatching = (s) => scanText(s, PAPER_RULES).some((h) => /^matching-/.test(h.rule));

// Any of these in a caption sentence means the sentence is about the claim,
// not the photo.
const CLAIM_VOCAB = /\b(insur\w*|claims?|claimants?|adjust(?:er|ers|or|ors)|carriers?|underwriters?|deductibles?|covered|coverage|policy|policies|policyholders?|pay(?:out|outs)|reimburs\w*|depreciation|acv|rcv|replacement cost|actual cash value|supplements?|xactimate|free roof|no out[- ]of[- ]pocket|act of god)\b/i;

// Contractor-on-the-claim phrasings that can appear without the vocabulary
// above ("we'll handle everything with them").
const REPRESENT = /\b(we|i|our team|the contractor)( will|'ll| can)? (handle|negotiate|fight|deal with|take care of)\b/i;

/** Split into sentences, keeping each sentence's own terminator. */
function sentences(text) {
  const out = [];
  const re = /[^.!?]+(?:[.!?]+|$)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0].trim()) out.push(m[0]);
    if (m.index === re.lastIndex) re.lastIndex++;
  }
  return out;
}

/**
 * Returns the caption with every claim-talk sentence removed. A caption with
 * no hit comes back unchanged. Non-strings become ''.
 */
function safeCaption(text) {
  if (typeof text !== 'string') return '';
  if (!CLAIM_VOCAB.test(text) && !REPRESENT.test(text) && !arguesMatching(text)) return text;
  const kept = sentences(text).filter((s) => !CLAIM_VOCAB.test(s) && !REPRESENT.test(s) && !arguesMatching(s));
  return kept.join('').trim();
}

/** True when the text contains claim talk (for tests and audits). */
function hasClaimTalk(text) {
  return typeof text === 'string' && (CLAIM_VOCAB.test(text) || REPRESENT.test(text) || arguesMatching(text));
}

// ── Counts of hits ─────────────────────────────────────────────────────
const NUM = '(?:\\d[\\d,]*(?![\\d,]*[- ]?tab\\b)|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?'
  + '|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen'
  + '|single|(?:a )?(?:couple|dozen|hundred)|dozens|hundreds)';
const HIT = '(?:hits?|strikes?|impacts?|marks?|dents?|dings?|dimples?|bruis(?:es?|ing)|spatters?|splatters?|divots?|pock ?marks?|indentations?|craters?|(?:bruised|dented|pitted) spots?|(?:spots?|points?) of (?:hail|impact|bruising))';
// Words that end "number + adjectives + hit": past them the number counted something else
// ("2 vents with dents"), or it is a length ("10 ft of gutter dents").
const NOT_ADJ = "(?:with|without|on|in|at|near|by|from|along|across|around|under|where|that|which|is|are|was|were|has|have|had|shows?|showing|no|inch(?:es)?|in|ft|foot|feet|mm|cm|years?|percent)";
const COUNT_RES = [
  // "12 hail hits", "8 to 10 small, round impact marks", "10+ hits", "a dozen dents", "3 of the hits"
  new RegExp('\\b' + NUM + '\\+?(?:[\\s,/–—-]+(?!' + NOT_ADJ + '\\b)[\\w\'’+]+){0,5}?[\\s,/–—-]+' + HIT + '\\b', 'i'),
  // "hits: 12", "marks (12)", "impacts = 12"
  new RegExp('\\b' + HIT + '\\s*[:=(]\\s*(?:about |approximately |approx\\.? |~)?' + NUM + '\\b', 'i'),
  // "hits total 12", "hit count is 12", "marks counted at 12"
  new RegExp('\\b' + HIT + '\\b[^.!?]{0,25}\\b(?:total(?:s|ing|ling|ed)?|count(?:s|ed)?|number(?:s|ing|ed)?|tally)\\b[^.!?]{0,20}\\b' + NUM + '\\b', 'i'),
  // "counted 12", "a count of 12", "12 counted"
  new RegExp('\\bcount(?:ed|s)?(?: is| of| at| about| around| approximately|:)*\\s+' + NUM + '\\b', 'i'),
  new RegExp('\\b' + NUM + '\\+?(?: were| was)? counted\\b', 'i'),
  // "8 per square", "10 per test square", "9 in the test square"
  new RegExp('\\b' + NUM + '\\+?(?: or more)? (?:per|in (?:the|a|each|this)) (?:marked |chalked )?(?:test |10 ?(?:x|by|×) ?10 ?(?:ft |foot |\')?)?squares?\\b', 'i'),
];

// A full stop ends a sentence only before a space, and not after "approx." or a unit,
// so "approx. 12 hits." and "1.5 in. dent" stay in one piece.
function wholeSentences(text) {
  const out = [];
  let cur = '';
  for (const part of text.split(/(?<=[.!?])(?=\s)/)) {
    cur += part;
    if (/\b(?:approx|est|no|ft|in|sq|vs)\.$/i.test(part)) continue;
    out.push(cur); cur = '';
  }
  if (cur) out.push(cur);
  return out;
}

/** True when the text says how many hits, dents or marks there are. */
function hasHitCount(text) {
  return typeof text === 'string' && COUNT_RES.some((re) => re.test(text));
}

/** The text with every sentence that counts hits removed; no count = unchanged. Non-strings become ''. */
function withoutHitCounts(text) {
  if (typeof text !== 'string') return '';
  if (!hasHitCount(text)) return text;
  return wholeSentences(text).filter((s) => !hasHitCount(s)).join('').trim();
}

module.exports = { safeCaption, hasClaimTalk, withoutHitCounts, hasHitCount, CLAIM_VOCAB, REPRESENT };
