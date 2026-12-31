'use strict';
/**
 * functions/estimate-cover-note-logic.js: the rules of the estimate cover note (switch estimateCoverNote, off;
 * 2026-12-29). Pure; estimate-cover-note.js is the callable.
 *
 *   cleanFacts(raw)         what the note may be written from: a first name, the company, the one-line scope the
 *                           estimate prints, the package names and the work lines. Nothing else is kept, and a line
 *                           holding money, a warranty length or claim talk is left out, so the model never sees one.
 *   problem(text, facts)    '' or, in plain words, why this note may not go on an estimate
 *   defaultNote(facts)      the plain note, no AI
 *   buildRequest(facts)     the /v1/messages body
 *   checkDraft(text, facts) problem() plus "three to five sentences", for what the model wrote
 *
 * The estimate owns every price. A note holds no dollar figure, percent, warranty words, insurance or claim words,
 * time or date, and no number that is not in the facts.
 */
const { hasClaimTalk } = require('./photo-caption-safety');
const { scanText } = require('./claim-wording-filter');
const { FENCE_CLAUSE, fence } = require('./ai-fence');

const MODEL = 'claude-haiku-4-5-20251001';   // ai-models.js 'estimate-cover-note' holds the same one
const MAX_NOTE = 900;
const MAX_LINES = 40;

const tidy = (v, max) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001F\u007F\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || MAX_NOTE);

// What a note never says, and how the person is told. Checked in this order.
const MONTH = '(?:january|february|april|june|july|august|september|october|november|december|(?:march|may)(?= \\d))';
const BANNED = [
  [/[$€£¢]|\b(dollars?|bucks|cents?)\b/i, 'a dollar amount'],
  [/%|\bper ?cent\b|\bpercentages?\b/i, 'a percent'],
  [/\b(discounts?|rebates?|financ\w*|deposits?|interest rate|monthly payments?)\b/i, 'payment or discount words'],
  [/\bfree\b/i, 'the word "free"'],
  [/\b(warrant\w*|guarant\w*|lifetime)\b|\b(leak|worry)[- ]?(free|proof)\b|\bnever (leak|fail)\w*/i, 'warranty words'],
  [/https?:|www\.|\S@\S/i, 'a link or an email address'],
  [new RegExp('\\b(' + MONTH + '|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|today|tonight|tomorrow|overnight|weekends?)\\b', 'i'), 'a day or a date'],
  [/\b(minutes?|hours?|days?|weeks?|months?|years?|yrs?|decades?|spring|summer|autumn|winter|asap|right away|immediately|same[- ]day)\b|\bas soon as\b/i, 'a time or a date'],
];
const NUMBER_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, dozen: 12 };

/** Every number in a text, digits and words, as plain strings. */
function numbersIn(text) {
  const t = String(text || '');
  const out = (t.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => String(Number(n.replace(/,/g, ''))));
  (t.toLowerCase().match(/[a-z]+/g) || []).forEach((w) => { if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, w)) out.push(String(NUMBER_WORDS[w])); });
  return out;
}

/** The first banned thing in a text, or ''. "Feel free to call" is only good manners. */
function banned(text) {
  const t = String(text || '').normalize('NFKC').replace(/\bfeel free\b/gi, 'feel welcome');
  const hit = BANNED.find(([re]) => re.test(t));
  if (hit) return hit[1];
  return hasClaimTalk(t) || scanText(t).length ? 'insurance or claim words' : '';
}

function cleanFacts(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const list = (v, n, max) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => tidy(x, max)).filter((x) => x && !banned(x));
  const one = tidy(r.oneLine, 160);
  return {
    firstName: (tidy(r.firstName, 40).match(/^[\p{L}][\p{L}'’.-]*/u) || [''])[0],
    company: tidy(r.company, 80),
    oneLine: banned(one) ? '' : one,
    packages: list(r.packages, 6, 40),
    lines: list(r.lines, MAX_LINES, 160),
  };
}

function allowedNumbers(facts) {
  const ok = new Set([facts.oneLine, facts.company].concat(facts.packages, facts.lines).reduce((a, s) => a.concat(numbersIn(s)), []));
  if (facts.packages.length > 1) ok.add(String(facts.packages.length));   // "the three packages": counted, not made up
  return ok;
}

function problem(text, facts) {
  const t = tidy(text, MAX_NOTE + 1);
  if (!t) return 'The note is empty.';
  if (t.length > MAX_NOTE) return 'Keep the note under ' + MAX_NOTE + ' characters.';
  const bad = banned(t);
  if (bad) return 'Take out ' + bad + '. The estimate itself says those things.';
  const ok = allowedNumbers(facts), odd = numbersIn(t.normalize('NFKC')).find((n) => !ok.has(n));
  if (odd !== undefined) return 'Take out the number ' + odd + '. It is not on this estimate.';
  return '';
}

const sentences = (t) => t.split(/[.!?]+(?:\s|$)/).filter((s) => /[a-z]/i.test(s)).length;
function checkDraft(text, facts) {
  const t = tidy(text, MAX_NOTE + 1), n = sentences(t);
  return problem(t, facts) || (n < 3 || n > 5 ? 'It has to be three to five sentences.' : '') || (/[*#<>{}[\]]/.test(t) ? 'It has marks in it.' : '');
}

function defaultNote(facts) {
  return (facts.firstName ? 'Hi ' + facts.firstName + ', thank' : 'Thank') + ' you for considering us for this work. '
    + 'This estimate lists the work we recommend and what is included. '
    + (facts.packages.length > 1 ? 'You can compare the packages side by side and pick the one that fits you. ' : '')
    + 'Please read it over, and call or text us with any questions.';
}

function buildRequest(facts) {
  const system = 'You write the short note at the top of a contractor\'s estimate, from the contractor to the homeowner. '
    + 'Write three to five plain, friendly sentences. Say what the work is, name the packages if there are any, and invite questions. '
    + 'Use only the facts given. The estimate itself gives every price and term, so the note never mentions: money, prices, payments, discounts or percents; '
    + 'warranties or guarantees; insurance, claims, coverage or adjusters; any day, date, time or how long the work takes. '
    + 'Use no number that is not in the facts. Do not say the work is easy, promise a result, or say that a visit or inspection happened. No greeting other than the first name, no sign-off, no headings, no lists, no quotation marks. '
    + 'Reply with the note alone. ' + FENCE_CLAUSE;
  const body = ['Homeowner\'s first name: ' + (facts.firstName || 'not given'), 'Company: ' + (facts.company || 'not given'), 'The job: ' + (facts.oneLine || 'not given'),
    'Packages offered: ' + (facts.packages.length ? facts.packages.join(', ') : 'none'), 'Work on the estimate:'].concat(facts.lines.map((l) => '- ' + l)).join('\n');
  return { model: MODEL, max_tokens: 400, system, messages: [{ role: 'user', content: fence('estimate', body) + '\nWrite the note.' }] };
}

module.exports = { MODEL, MAX_NOTE, tidy, numbersIn, banned, cleanFacts, problem, checkDraft, defaultNote, buildRequest };
