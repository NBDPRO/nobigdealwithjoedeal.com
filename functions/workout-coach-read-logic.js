'use strict';

/**
 * functions/workout-coach-read-logic.js — the Workout Coach's AI read, pure half
 * (2026-12-02, coach-9; design: documentation/projects/SESSION-2026-12-02-coach-power-session.md §4).
 *
 * The Daily Success workout coach sends COUNTED facts from the lifter's own history: workouts, streak, a few lifts
 * (name, sessions, best and latest estimated max in whole pounds, sessions flat) and hard sets per muscle group.
 * This file
 *   cleanFacts(data)       keeps only known keys, whole numbers, and lift names made of plain characters
 *   buildRequest(facts)    the Haiku request; the system prompt is written HERE, lift names ride inside an
 *                          <untrusted_lifts> fence (ai-fence.js) so a name can never act as an instruction
 *   parseRead(resp)        the model's two or three short sentences, or null
 *   checkRead(text, facts) the post-check, shared with the OS Coach's focus line (coach-line-logic.js): every digit
 *                          run and number word must be a number the facts hold, else no read is shown
 * No I/O, no clock: functions/workout-coach-read.js does the gate, the caps and the call.
 */

const { numbersIn, checkLine } = require('./coach-line-logic');
const { FENCE_CLAUSE, fence } = require('./ai-fence');

const MODEL = 'claude-haiku-4-5-20251001';   // in handlers/_shared.js ALLOWED_CLAUDE_MODELS
const MAX_TOKENS = 260;
const TEMPERATURE = 0.3;
const MAX_LIFTS = 6;
const MAX_COUNT = 100000;
const MAX_READ = 480;
const BAND = Object.freeze({ min: 10, max: 20 });   // the coach's own weekly hard-set band (workout-coach-logic.js VOLUME_BAND)

// Server-side labels: the browser sends these ids, never text for the groups.
const MUSCLES = Object.freeze({
  chest: 'Chest', shoulders: 'Shoulders', back: 'Back', biceps: 'Biceps', triceps: 'Triceps',
  quads: 'Quads', hams: 'Hamstrings and glutes', calves: 'Calves', core: 'Core',
});

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const count = (v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_COUNT ? v : null);
// A lift name is plain: letters, digits, spaces and a few marks, 2 to 40 characters. Anything else drops the lift.
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ()'&/.\-]{1,39}$/;

/**
 * The browser's facts → { facts, numbers:Set } or null (no workouts counted, or nothing to read).
 * facts = { workouts, thisWeek, goal, streak, idle|null, lifts:[{ name, sessions, best, latest, flat }], muscles:[{ id, label, now, prev }] }
 */
function cleanFacts(data) {
  if (!isObj(data)) return null;
  const workouts = count(data.workouts);
  if (!workouts) return null;
  const facts = { workouts, thisWeek: count(data.thisWeek) || 0, goal: count(data.goal) || 0, streak: count(data.streak) || 0,
    idle: count(data.idle), lifts: [], muscles: [] };
  const seen = new Set();
  for (const l of (Array.isArray(data.lifts) ? data.lifts : []).slice(0, MAX_LIFTS * 2)) {
    if (!isObj(l) || typeof l.name !== 'string' || /[\r\n\t]/.test(l.name)) continue;   // a catalog name is one line
    const name = l.name.trim().replace(/ {2,}/g, ' ');
    if (!NAME.test(name) || seen.has(name.toLowerCase())) continue;
    const sessions = count(l.sessions);
    if (!sessions) continue;
    seen.add(name.toLowerCase());
    facts.lifts.push({ name, sessions, best: count(l.best), latest: count(l.latest), flat: count(l.flat) || 0 });
    if (facts.lifts.length >= MAX_LIFTS) break;
  }
  for (const m of (Array.isArray(data.muscles) ? data.muscles : [])) {
    if (!isObj(m) || typeof m.id !== 'string' || !Object.prototype.hasOwnProperty.call(MUSCLES, m.id)) continue;
    if (facts.muscles.some((x) => x.id === m.id)) continue;
    const now = count(m.now), prev = count(m.prev);
    if (now == null || prev == null) continue;
    facts.muscles.push({ id: m.id, label: MUSCLES[m.id], now, prev });
  }
  if (!facts.lifts.length && !facts.muscles.length) return null;
  const numbers = new Set([BAND.min, BAND.max]);
  const add = (n) => { if (typeof n === 'number') numbers.add(n); };
  [facts.workouts, facts.thisWeek, facts.goal, facts.streak, facts.idle].forEach(add);
  facts.lifts.forEach((l) => [l.sessions, l.best, l.latest, l.flat].forEach(add));
  facts.muscles.forEach((m) => [m.now, m.prev].forEach(add));
  return { facts, numbers };
}

const SYSTEM = [
  'You are a straight-talking strength coach reading one lifter\'s training log. Write TWO or THREE short sentences: what is going well, then the single most useful thing to change next.',
  'Use ONLY the facts listed. Say "estimated max", never "1RM". Weights are pounds. Weekly hard sets of ' + BAND.min + ' to ' + BAND.max + ' per muscle group is the working range.',
  'Only write a number that appears in the facts; do not add, subtract or round them, and never use number words (one, two, three, half, twice and so on).',
  'Never invent lifts, dates, injuries or numbers. No medical advice. No greeting, no quotes, no emoji, no lists, no markdown.',
  'At most 60 words in all.',
  FENCE_CLAUSE,
].join(' ');

function buildPrompt(cf) {
  const f = cf.facts, out = ['Training facts the app counted:'];
  out.push('- Finished workouts in the last 12 weeks: ' + f.workouts);
  out.push('- Workouts this week: ' + f.thisWeek + (f.goal ? ' (goal ' + f.goal + ' a week)' : ''));
  if (f.streak) out.push('- Weeks in a row on goal: ' + f.streak);
  if (f.idle != null) out.push('- Days since the last workout: ' + f.idle);
  if (f.lifts.length) {
    out.push('- Lifts, most trained first (name, workouts, best estimated max, latest estimated max, workouts in a row with no progress):');
    out.push(fence('lifts', f.lifts.map((l) => l.name + ' | workouts ' + l.sessions
      + (l.best != null ? ' | best ' + l.best : '') + (l.latest != null ? ' | latest ' + l.latest : '')
      + (l.flat ? ' | no progress for ' + l.flat : '')).join('\n')));
  }
  if (f.muscles.length) {
    out.push('- Hard sets per muscle group, last 7 days (and the 7 days before):');
    f.muscles.forEach((m) => out.push('  ' + m.label + ': ' + m.now + ' (before ' + m.prev + ')'));
  }
  out.push('', 'Write the read.');
  return out.join('\n');
}

function buildRequest(cf) {
  return { model: MODEL, max_tokens: MAX_TOKENS, temperature: TEMPERATURE, system: SYSTEM, messages: [{ role: 'user', content: buildPrompt(cf) }] };
}

/** The model's text as one short paragraph, or null (refusal, empty, a list, too long, a link, markup). */
function parseRead(resp) {
  if (!isObj(resp) || resp.stop_reason === 'refusal' || !Array.isArray(resp.content)) return null;
  const text = resp.content.filter((b) => isObj(b) && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('').trim();
  if (!text) return null;
  if (/\n\s*([-*•]|\d+[.)])\s/.test(text)) return null;            // a list
  const read = text.replace(/\s+/g, ' ').replace(/^["'“‘]+|["'”’]+$/g, '').trim();
  if (read.length < 20 || read.length > MAX_READ) return null;
  if (/https?:|www\.|[<>@#{}[\]`*_|\\]/i.test(read)) return null;
  if ((read.match(/[.!?](\s|$)/g) || []).length > 4) return null;   // two or three sentences, with a little slack
  return read;
}

/** { ok, bad }: ok only when every number the text states is one the facts hold. */
function checkRead(read, cf) { return checkLine(read, { numbers: cf && cf.numbers }); }

module.exports = { MODEL, MAX_TOKENS, TEMPERATURE, MAX_LIFTS, MAX_READ, BAND, MUSCLES, SYSTEM, cleanFacts, buildPrompt, buildRequest, parseRead, checkRead, numbersIn };
