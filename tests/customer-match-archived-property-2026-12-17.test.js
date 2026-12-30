/**
 * customer-match-archived-property-2026-12-17.test.js: a returning customer
 * whose old card is ARCHIVED gets a fresh card, and a request for a different
 * street address leaves the new address in the repeat-request note.
 *
 * Joe (2026-12-16), from the lead-intake sweep:
 *   (a) A returning customer's old card is archived (managers archive instead
 *       of delete) and they send a new web request. The shared customer check
 *       used to attach it to the archived card, which no rep sees: archived
 *       cards are filtered out of the board, kanban and search. Now the check
 *       ignores an archived card exactly like a deleted or merged one, so the
 *       request becomes a FRESH card and the archived card is left alone. If a
 *       live card and an archived card both match, the live card wins.
 *   (b) A matched returning customer sends a request for a DIFFERENT street
 *       address. The request still attaches to their card, and the repeat note
 *       now carries "Property: <address>" when the address differs (case,
 *       spacing and punctuation do not count as a difference).
 *
 * Sections:
 *   1. the rule: profileOf / decide / groupDuplicates with archived cards
 *   2. attachPatch: the Property line
 *   3. the real lead bridge over an in-memory Firestore that HONOURS select()
 *      (so a production query that forgets to select `archived` fails here)
 *   4. the other callers of the one check: Add Lead, CSV import, Cal.com,
 *      Care Plan, and the CSV importer's Customer # rule
 *
 * Synthetic people only (555 numbers, example.test emails): the repo is public.
 *
 * Run: node tests/customer-match-archived-property-2026-12-17.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

// The bridge files a public request under the tenant-zero owner. A made-up uid, set
// before any function file loads, keeps the real one out of this test.
const OWNER = 'owner-test-uid-0001';
process.env.NBD_OWNER_UID = OWNER;

const ROOT = path.join(__dirname, '..');
const M = require('../functions/customer-match-logic');

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
const show = (x) => JSON.stringify(x);

// ─── 1. the rule ────────────────────────────────────────────────────────────
console.log('\n1. the rule: an archived card is not a match');
{
  const LIVE = { id: 'live1', firstName: 'Pat', lastName: 'Doe', phone: '5135550101', address: '123 Russell St, Mason, OH 45040', createdAt: 2000 };
  const ARCH = Object.assign({}, LIVE, { id: 'arch1', archived: true, stage: 'lost', createdAt: 1000 });
  const probe = { firstName: 'Pat', lastName: 'Doe', phone: '(513) 555-0101' };

  ok('profileOf marks an archived card like a deleted one', M.profileOf(ARCH).deleted === true && M.profileOf(LIVE).deleted === false);
  let r = M.decide(probe, [ARCH]);
  ok('the only match is archived → create (a fresh card)', r.decision === 'create' && r.leadId === null && r.candidateIds.length === 0, show(r));
  r = M.decide(probe, [ARCH, LIVE]);
  ok('an archived and a live card both match → the live one wins (attach)', r.decision === 'attach' && r.leadId === 'live1' && r.strong.length === 1, show(r));
  r = M.decide(probe, [LIVE, ARCH]);
  ok('…whichever order they come in', r.decision === 'attach' && r.leadId === 'live1', show(r));
  r = M.decide(probe, [ARCH, Object.assign({}, ARCH, { id: 'arch2' })]);
  ok('several archived cards, no live one → create', r.decision === 'create', show(r));

  // Only a real `archived: true` counts. Everything else behaves as it did.
  [['archived: false', false], ['archived absent', undefined], ['archived: null', null], ['archived: "true" (a string)', 'true'], ['archived: 1', 1]].forEach(([label, v]) => {
    const c = Object.assign({}, ARCH); if (v === undefined) delete c.archived; else c.archived = v;
    const d = M.decide(probe, [c]);
    ok(label + ' → still matched, as before', d.decision === 'attach' && d.leadId === 'arch1', show(d));
  });

  // Review-level (weak) matches follow the same rule.
  const WEAK_LIVE = { id: 'w1', firstName: 'Zed', lastName: 'Q', address: '9 Oak Avenue, Mason, OH 45040', createdAt: 3000 };
  const WEAK_ARCH = Object.assign({}, WEAK_LIVE, { id: 'w2', archived: true, createdAt: 1000 });
  const weakProbe = { address: '9 Oak Ave' };
  ok('control: a live card at the same street is a possible match → review', M.decide(weakProbe, [WEAK_LIVE]).decision === 'review');
  r = M.decide(weakProbe, [WEAK_ARCH]);
  ok('a possible match that is archived → create, not review', r.decision === 'create' && r.candidateIds.length === 0, show(r));
  r = M.decide(weakProbe, [WEAK_ARCH, WEAK_LIVE]);
  ok('possible matches, one archived → review lists only the live card', r.decision === 'review' && r.candidateIds.join() === 'w1', show(r));
  r = M.decide({ firstName: 'Pat', lastName: 'Doe', phone: '5135550101', address: '9 Oak Ave' }, [ARCH, WEAK_LIVE]);
  ok('an archived strong match does not pull a live weak one into attach', r.decision === 'review' && r.candidateIds.join() === 'w1', show(r));

  // groupDuplicates (the dedup report) reads the same profile.
  ok('control: a live pair is a duplicate group', M.groupDuplicates([LIVE, Object.assign({}, LIVE, { id: 'live2' })]).length === 1);
  ok('the dedup report no longer pairs a live card with an archived one', M.groupDuplicates([LIVE, ARCH]).length === 0);
}

// ─── 2. attachPatch ─────────────────────────────────────────────────────────
console.log('\n2. attachPatch: the Property line');
{
  const EX = { id: 'live1', address: '123 Russell St, Mason, OH 45040', notes: 'Old lead', phone: '5135550101', email: 'pat@example.test' };
  const meta = { sourceId: 'c1', label: 'Website — Contact', nowIso: '2026-12-17T15:00:00.000Z' };
  const IN = (address, extra) => Object.assign({ address, notes: 'Service: Roof Replacement', phone: '5135550101' }, extra || {});
  const HEAD = 'Old lead\n\nRepeat Website — Contact request (2026-12-17):\n';
  const PLAIN = HEAD + 'Service: Roof Replacement';

  let p = M.attachPatch(EX, IN('9 New Rd, Lebanon, OH 45036'), meta);
  ok('a different street: the new address is written under the repeat header', p.notes === HEAD + 'Property: 9 New Rd, Lebanon, OH 45036\nService: Roof Replacement', show(p.notes));
  ok('…the card keeps its own address (fill blanks only)', !('address' in p));
  ok('…and nothing else about the patch changed', p.externalLeadIds.join() === 'c1' && p.lastExternalRequestAt === meta.nowIso && Object.keys(p).sort().join() === 'externalLeadIds,externalRequests,lastExternalRequestAt,notes');

  // Same property, written differently: no line, and the note is byte-identical to the old format.
  ['123 russell st, mason, oh 45040', '123 Russell St., Mason OH 45040', '  123   RUSSELL  ST ,  MASON,  OH 45040  ', '123 Russell Street, Mason, OH 45040', '123 Russell St', '123 Russell St, Mason'].forEach((a) => {
    const q = M.attachPatch(EX, IN(a), meta);
    ok('same property, no Property line: ' + show(a), q.notes === PLAIN, show(q.notes));
  });
  // Different property, however close.
  [['another house number', '125 Russell St, Mason, OH 45040'], ['another street', '123 Russel Ct, Mason, OH 45040'], ['the same street in another ZIP', '123 Russell St, Lebanon, OH 45036'], ['another unit', '123 Russell St Apt 2, Mason, OH 45040']].forEach(([label, a]) => {
    const q = M.attachPatch(EX, IN(a), meta);
    ok('different property gets a line (' + label + ')', q.notes === HEAD + 'Property: ' + a + '\nService: Roof Replacement', show(q.notes));
  });

  // Review findings 1 and 2: the test looks at the street (house number, street
  // name), the unit and the city wherever they sit, not at the text before the
  // first comma. Table: [what it shows, card address, request address, line?]
  const NOTE = (a) => HEAD + 'Property: ' + a + '\nService: Roof Replacement';
  [
    ['another unit after a comma (Apt 2 / Apt 3)', '123 Russell St, Apt 2, Mason, OH 45040', '123 Russell St, Apt 3, Mason, OH 45040', true],
    ['another unit written with # (#2 / #3)', '123 Russell St #2, Mason, OH 45040', '123 Russell St #3, Mason, OH 45040', true],
    ['another unit, letter suffix (4B / 4A)', '123 Russell St Unit 4B, Mason', '123 Russell St Unit 4A, Mason', true],
    ['the request names a unit the card does not have', '123 Russell St, Mason, OH 45040', '123 Russell St, Apt 2, Mason, OH 45040', true],
    ['the same street name in another town, no ZIPs', '123 Main St, Mason, OH', '123 Main St, Lebanon, OH', true],
    ['the same street name in another town, no commas', '123 Main St Mason OH', '123 Main St Lebanon OH', true],
    ['a street whose name is a suffix word (Court St), another town', '12 Court St, Mason', '12 Court St, Lebanon', true],
    ['a house-number letter written apart (123 A Main St), another town', '123 A Main St, Mason', '123 A Main St, Lebanon', true],
    ['the same street and town, another ZIP', '123 Russell St, Mason, OH 45040', '123 Russell St, Mason, OH 45041', true],
    ['the card keeps its ZIP in its own field, the request has another', { address: '123 Russell St, Mason', zip: '45040' }, '123 Russell St, Mason, OH 45041', true],
    ['the same ZIP, with its +4', '123 Russell St, Mason, OH 45040', '123 Russell St, Mason, OH 45040-1234', false],
    ['the card keeps its city in its own field, the request is in another town', { address: '123 Main St', city: 'Mason' }, '123 Main St, Lebanon, OH', true],
    ['the same unit written another way (#2 / Apt 2 / unit 2)', '123 Russell St #2, Mason, OH 45040', '123 russell st., APT 2, Mason OH 45040', false],
    ['the same unit, another word (Unit 2 / Apt 2)', '123 Russell St Unit 2', '123 Russell St, Apt 2, Mason', false],
    ['the request leaves off the unit the card has', '123 Russell St, Apt 2, Mason, OH 45040', '123 Russell St, Mason, OH 45040', false],
    ['the card has no commas, the request has a city, state and ZIP', '123 Russell St', '123 Russell St Mason OH 45040', false],
    ['the request has no commas, the card has a city', '123 Russell St Mason OH', '123 Russell St, Mason, OH 45040', false],
    ['a state spelled out', '123 Russell St Mason OH', '123 Russell St Mason Ohio', false],
    ['a city on the card and none on the request', '123 Russell St, Mason, OH', '123 Russell St', false],
    ['the card keeps its city in its own field, the request names the same town', { address: '123 Russell St', city: 'Mason' }, '123 Russell St, Mason, OH 45040', false],
    ['Florida is not unit "FL" (state, then a ZIP on one side only)', '123 Ocean Dr, Miami, FL', '123 Ocean Dr, Miami, FL 33101', false],
    ['a second floor written after the street is not a different property', '5 Elm Ct, 2nd Floor, Mason', '5 Elm Court, 2nd Floor, Mason, OH', false],
    // Review round 3: the state counts when both sides name one (Ohio and Kentucky share town names).
    ['the same street and town name in another state, no ZIPs', '5 Elm Ct, Franklin, OH', '5 Elm Ct, Franklin, KY', true],
    ['…written without commas', '5 Elm Ct Franklin OH', '5 Elm Ct Franklin KY', true],
    ['…the card keeps its state in its own field', { address: '5 Elm Ct, Franklin', state: 'OH' }, '5 Elm Ct, Franklin, KY', true],
    ['…a unit on both sides', '5 Elm Ct Apt 2, Franklin, OH', '5 Elm Ct Apt 2, Franklin, KY', true],
    ['…FL is the state Florida here, not the word floor', '123 Ocean Dr, Miami, FL', '123 Ocean Dr, Miami, OH', true],
    ['the same state in another letter case', '5 Elm Ct, Franklin, oh', '5 Elm Ct, Franklin, OH', false],
    ['the card names a state, the request does not', '5 Elm Ct, Franklin, OH', '5 Elm Ct, Franklin', false],
    ['the request names a state, the card does not', '5 Elm Ct, Franklin', '5 Elm Ct, Franklin, KY', false],
    ['the card keeps its state in its own field, the request names the same one', { address: '5 Elm Ct, Franklin', state: 'KY' }, '5 Elm Ct, Franklin, KY 41011', false],
    ['a town written short on one side (Mt / Mount)', '123 Russell St, Mt Healthy, OH', '123 Russell St, Mount Healthy, OH', false],
    ['a street direction after the street is not a state (NE)', '123 Main St NE', '123 Main St, Mason, OH', false],
    ['…and one after a city is (Lincoln, NE against Lincoln, OH)', '123 Main St, Lincoln, NE', '123 Main St, Lincoln, OH', true],
    // Review round 3b: a "#" unit on a street with no suffix word (Broadway) must not hide the town and state test.
    ['a # unit on a street with no suffix word, another town, no ZIPs', '123 Broadway #3, Mason, OH', '123 Broadway #3, Lebanon, OH', true],
    ['…another state', '123 Broadway #3, Mason, OH', '123 Broadway #3, Mason, KY', true],
    ['…another unit', '123 Broadway #3, Mason, OH', '123 Broadway #4, Mason, OH', true],
    ['…the same unit, town and state', '123 Broadway #3, Mason, OH', '123 Broadway #3, Mason, OH', false],
    ['…the same unit written Apt', '123 Broadway #3, Mason, OH', '123 Broadway Apt 3, Mason, OH', false],
    ['…a town left off the request', '123 Broadway #3, Mason, OH', '123 Broadway #3', false],
    // Review round 4: what follows the street counts too. A direction after the street
    // (Main St E / Main St W), and the real suffix of a street whose name holds a suffix word
    // (Fox Run Dr / Fox Run Ct: the street key ends at "run", so the suffix is read after it).
    ['a direction after the street (E / W), same town', '123 Main St E, Mason', '123 Main St W, Mason', true],
    ['…N / S', '123 Main St N, Mason, OH 45040', '123 Main St S, Mason, OH 45040', true],
    ['…NE / SW', '123 Main St NE, Mason', '123 Main St SW, Mason', true],
    ['…NE / SE, no commas', '123 Main St NE Mason OH', '123 Main St SE Mason OH', true],
    ['…the same direction written out (East / E)', '123 Main Street East, Mason', '123 Main St E, Mason', false],
    ['…the direction on the card only', '123 Main St E, Mason', '123 Main St, Mason', false],
    ['…the direction on the request only', '123 Main St, Mason', '123 Main St W, Mason', false],
    ['…a direction, then another town (still another property)', '123 Main St E, Mason', '123 Main St E, Lebanon', true],
    ['a street name that holds a suffix word: another suffix (Fox Run Dr / Ct)', '123 Fox Run Dr, Mason', '123 Fox Run Ct, Mason', true],
    ['…(Maple Ridge Ave / Rd)', '123 Maple Ridge Ave, Mason', '123 Maple Ridge Rd, Mason', true],
    ['…the same suffix written another way (Drive / Dr)', '123 Fox Run Drive, Mason', '123 Fox Run Dr, Mason', false],
    ['…the suffix on one side only', '123 Fox Run Dr', '123 Fox Run', false],
    ['…a suffix and a direction (Dr NE / Dr SE)', '123 Fox Run Dr NE, Mason', '123 Fox Run Dr SE, Mason', true],
    ['…the same suffix and direction', '123 Fox Run Dr NE, Mason', '123 Fox Run Drive Northeast, Mason', false],
    ['…the same suffix, another unit', '123 Fox Run Dr, Apt 2, Mason', '123 Fox Run Dr, Apt 3, Mason', true],
    ['…the same suffix, a unit the card has and the request leaves off', '123 Fox Run Dr, Apt 2, Mason', '123 Fox Run Dr, Mason', false],
    ['…a suffix on the card only is not read as a town (Ave / a request naming Mason)', '123 Fox Run Ave', '123 Fox Run, Mason', false],
    ['…nor a longer one (Blvd)', '123 Fox Run, Mason', '123 Fox Run Blvd', false],
    // Review round 5, pinned as it is on purpose: the other way round, a suffix or a leading
    // direction that one side leaves off a PLAIN street changes the street key, so it reads as
    // another property and gets one Property line too many, which beats a lost address. (The rows
    // above are the only two places where a left-off word is not a difference: a direction written
    // after the street, and the suffix of a street whose name holds a suffix word.)
    ['a suffix left off a plain street (St / none) reads as another property', '123 Russell St, Mason', '123 Russell, Mason', true],
    ['…the other way round', '123 Russell, Mason', '123 Russell St, Mason', true],
    ['a leading direction left off a plain street (N Russell Ave / Russell Ave)', '1912 N Russell Ave', '1912 Russell Ave', true],
    ['…the other way round', '1912 Russell Ave', '1912 N Russell Ave', true],
    ['a direction written before the street against after it (1 Main St W / 1 W Main St)', '1 Main St W', '1 W Main St', true],
  ].forEach(([label, card, request, line]) => {
    const e = Object.assign({}, EX, typeof card === 'string' ? { address: card } : card);
    const q = M.attachPatch(e, IN(request), meta);
    ok((line ? 'Property line: ' : 'no Property line: ') + label, q.notes === (line ? NOTE(request) : PLAIN), show(q.notes));
  });

  // KNOWN LIMIT (review round 3), left as it is on purpose. A town that is another town plus a
  // leading word ("West Chester" / "Chester") reads as one property when no ZIP tells them apart,
  // because the city test lets one side's words be part of the other's. That same looseness is what
  // lets "Mt Healthy" and "Mount Healthy" (above) read as one town; the other way round, every
  // abbreviated town would get a redundant Property line. A different ZIP still separates them.
  {
    const wc = Object.assign({}, EX, { address: '123 Russell St, West Chester, OH' });
    ok('KNOWN LIMIT: "West Chester" and "Chester" with no ZIPs read as the same property', M.attachPatch(wc, IN('123 Russell St, Chester, OH'), meta).notes === PLAIN);
    ok('…but a ZIP on both sides still tells them apart', M.attachPatch(Object.assign({}, wc, { address: '123 Russell St, West Chester, OH 45069' }), IN('123 Russell St, Chester, OH 45014'), meta).notes === NOTE('123 Russell St, Chester, OH 45014'));
  }

  // KNOWN LIMIT (review round 3b), left as it is on purpose. A hyphenated house-number range
  // ("123-125 Main St") reads as one number, but the comparable words of the address still carry
  // both numbers, so the street key and the words never line up and the town and state are not
  // compared. With no ZIP on either side the same street in another town reads as one property
  // (no Property line). Data-loss direction, rare (a range address, a town differing only by name).
  // The house number itself and a ZIP on both sides still separate properties.
  {
    const rg = Object.assign({}, EX, { address: '123-125 Main St, Mason' });
    ok('KNOWN LIMIT: "123-125 Main St" in two towns with no ZIPs reads as the same property', M.attachPatch(rg, IN('123-125 Main St, Lebanon'), meta).notes === PLAIN);
    ok('…but a ZIP on both sides still tells them apart', M.attachPatch(Object.assign({}, rg, { address: '123-125 Main St, Mason, OH 45040' }), IN('123-125 Main St, Mason, OH 45041'), meta).notes === NOTE('123-125 Main St, Mason, OH 45041'));
    ok('…and another house number is still another property', M.attachPatch(rg, IN('127-129 Main St, Mason'), meta).notes === NOTE('127-129 Main St, Mason'));
  }

  // KNOWN LIMIT (review round 5), left as it is on purpose. The unit test keeps the first unit word
  // and the token after it, and a hyphen turns into a space, so a hyphenated unit ("Apt 2-A") reads
  // as unit "2" and the letter is lost: two units of one building ("Apt 2-A" / "Apt 2-B") read as the
  // same property (no Property line). Rare (a repeat customer writing for another unit of the same
  // building, with a hyphen), and the unit written without the hyphen ("2A" / "2B") IS told apart.
  {
    const hu = Object.assign({}, EX, { address: '123 Russell St Apt 2-A, Mason' });
    ok('KNOWN LIMIT: "Apt 2-A" and "Apt 2-B" read as the same property', M.attachPatch(hu, IN('123 Russell St Apt 2-B, Mason'), meta).notes === PLAIN);
    ok('…but "Apt 2A" and "Apt 2B" are told apart', M.attachPatch(Object.assign({}, hu, { address: '123 Russell St Apt 2A, Mason' }), IN('123 Russell St Apt 2B, Mason'), meta).notes === NOTE('123 Russell St Apt 2B, Mason'));
  }

  // The card has no address yet: it is filled in, no Property line.
  ['', '   ', undefined].forEach((blank) => {
    const e = Object.assign({}, EX); if (blank === undefined) delete e.address; else e.address = blank;
    const q = M.attachPatch(e, IN('9 New Rd, Lebanon, OH 45036'), meta);
    ok('card address ' + show(blank) + ' → filled in, no Property line', q.address === '9 New Rd, Lebanon, OH 45036' && q.notes === PLAIN, show(q));
  });
  // The request has no address (or only a city or ZIP, which the bridge puts there when no street was typed).
  [undefined, '', '   ', '45036', 'Lebanon, OH 45036', '45036-1234', 'OH 45036', 'Lebanon, OH', 'Lebanon', 'n/a'].forEach((a) => {
    const q = M.attachPatch(EX, IN(a), meta);
    ok('request address ' + show(a) + ' → nothing added', q.notes === PLAIN && !('address' in q), show(q));
  });
  // Review round 4: a request for another property at an address with no leading house
  // number (rural route, highway, county road, PO box, unit first) is kept in the note too.
  // Only the stand-ins above (a ZIP, or a city and state) add nothing.
  [
    ['a rural route', 'Rural Route 2 Box 15, Walton, KY'],
    ['a highway', 'Highway 42, Walton, KY 41094'],
    ['a county road, no commas', 'County Road 12 Walton KY'],
    ['a PO box', 'PO Box 15, Walton, KY'],
    ['the unit written first', 'Apt 3, 123 Main St'],
    ['a five-digit house number', '12345 Reading Rd, Mason, OH 45040'],
  ].forEach(([label, a]) => {
    const q = M.attachPatch(EX, IN(a), meta);
    ok('different property gets a line (' + label + ')', q.notes === HEAD + 'Property: ' + a + '\nService: Roof Replacement', show(q.notes));
  });
  {
    const rural = Object.assign({}, EX, { address: 'Rural Route 2 Box 15, Walton, KY' });
    ok('the same rural address again, written differently → no line', M.attachPatch(rural, IN('rural route 2 box 15 walton ky'), meta).notes === PLAIN);
    ok('…another box on the same route is another property', M.attachPatch(rural, IN('Rural Route 2 Box 16, Walton, KY'), meta).notes === HEAD + 'Property: Rural Route 2 Box 16, Walton, KY\nService: Roof Replacement');
    // KNOWN LIMIT (review round 4), the old fill-blank rule, left as it is on purpose: a card with NO
    // address is filled in only from a street with a house number, so a rural address on a blank card
    // is neither filled in nor noted (same as before this change).
    const blank = Object.assign({}, EX, { address: '' });
    const q = M.attachPatch(blank, IN('Rural Route 2 Box 15, Walton, KY'), meta);
    ok('KNOWN LIMIT: a blank card and a rural request → not filled in, no Property line', q.notes === PLAIN && !('address' in q), show(q));
    // …and a house number spelled out reads as no number at all, so nothing is added (no digit to tell it from a city).
    ok('KNOWN LIMIT: "One Main Street, Mason" against a card with another address → no Property line', M.attachPatch(EX, IN('One Main Street, Mason'), meta).notes === PLAIN);
  }
  p = M.attachPatch(Object.assign({}, EX, { address: 'Mason, OH 45040' }), IN('9 New Rd, Lebanon, OH 45036'), meta);
  ok('the card only has a city and the request a street → the street is kept in the note', p.notes === HEAD + 'Property: 9 New Rd, Lebanon, OH 45036\nService: Roof Replacement' && !('address' in p), show(p));

  p = M.attachPatch(EX, IN('  9 New Rd, Lebanon, OH 45036  '), meta);
  ok('the address is written as typed, trimmed', /\nProperty: 9 New Rd, Lebanon, OH 45036\n/.test(p.notes) && p.notes.indexOf('Property:  ') === -1, show(p.notes));
  p = M.attachPatch(EX, IN('9 New Rd\nLebanon, OH 45036'), meta);
  ok('a line break in the address never splits the Property line', /\nProperty: 9 New Rd Lebanon, OH 45036\n/.test(p.notes), show(p.notes));
  p = M.attachPatch(EX, { address: '9 New Rd, Lebanon, OH 45036', phone: '5135550101' }, { sourceId: 'x' });
  ok('no request notes, no day: the header is followed by the Property line only', p.notes === 'Old lead\n\nRepeat New request:\nProperty: 9 New Rd, Lebanon, OH 45036', show(p.notes));
  p = M.attachPatch({ id: 'e' }, { address: '9 New Rd', notes: 'x' }, { sourceId: 'y', label: 'Thumbtack', nowIso: '2026-12-17T15:00:00.000Z' });
  ok('a card with no notes and no address: the first block is still just the old format', p.notes === 'Repeat Thumbtack request (2026-12-17):\nx' && p.address === '9 New Rd', show(p));

  // Several repeat requests stack in order, each with its own address.
  const m = (id, label, day) => ({ sourceId: id, label, nowIso: day + 'T09:00:00.000Z' });
  let card = Object.assign({}, EX);
  const apply = (incoming, meta2) => { const q = M.attachPatch(card, incoming, meta2); card = Object.assign({}, card, q); return q; };
  apply({ address: '9 New Rd, Lebanon, OH 45036', notes: 'Service: Roof Replacement' }, m('a', 'Website — Contact', '2026-12-17'));
  apply({ address: '123 russell st', notes: 'Service: Gutters' }, m('b', 'Thumbtack', '2026-12-18'));
  apply({ address: '77 Pine Ct, Mason, OH 45040', notes: 'Service: Siding' }, m('c', 'Website — Contact', '2026-12-19'));
  ok('three repeat requests append in order, a Property line only where the address differs',
    card.notes === 'Old lead'
      + '\n\nRepeat Website — Contact request (2026-12-17):\nProperty: 9 New Rd, Lebanon, OH 45036\nService: Roof Replacement'
      + '\n\nRepeat Thumbtack request (2026-12-18):\nService: Gutters'
      + '\n\nRepeat Website — Contact request (2026-12-19):\nProperty: 77 Pine Ct, Mason, OH 45040\nService: Siding', show(card.notes));
  ok('…their ids are kept in order', card.externalLeadIds.join() === 'a,b,c');
  ok('a re-delivered request writes nothing', M.attachPatch(card, { address: '9 New Rd, Lebanon, OH 45036', notes: 'again' }, m('a', 'Website — Contact', '2026-12-20')) === null);
  p = M.attachPatch(Object.assign({}, EX, { leadCost: 20 }), IN('9 New Rd, Lebanon, OH 45036', { leadCost: 15.5 }), meta);
  ok('the Thumbtack lead cost is still added up', p.leadCost === 35.5);
}

// ─── 3. the real lead bridge ────────────────────────────────────────────────
// A small in-memory Firestore, with one difference from the fakes elsewhere:
// select() really returns only the named fields, as production does, so the
// customer check sees `archived` only if its query asks for it.
function makeDb() {
  const store = new Map();
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  let autoN = 0;
  const err = (code, msg) => Object.assign(new Error(msg), { code });
  function ref(p) {
    return {
      path: p, id: p.split('/').pop(),
      async get() { const d = store.get(p); return { exists: d !== undefined, id: p.split('/').pop(), data: () => clone(d), ref: ref(p) }; },
      async set(d, o) { store.set(p, o && o.merge ? Object.assign({}, store.get(p) || {}, clone(d)) : clone(d)); },
      async update(d) { if (!store.has(p)) throw err(5, 'NOT_FOUND ' + p); store.set(p, Object.assign({}, store.get(p), clone(d))); },
      async create(d) { if (store.has(p)) throw err(6, '6 ALREADY_EXISTS ' + p); store.set(p, clone(d)); },
      collection(c) { return col(p + '/' + c); },
    };
  }
  function query(c, filters, fields, max) {
    return {
      where(f, op, v) { if (op !== '==') throw new Error('fake db: only =='); return query(c, filters.concat([[f, v]]), fields, max); },
      select(...f) { return query(c, filters, f, max); },
      limit(n) { return query(c, filters, fields, n); },
      async get() {
        const docs = [];
        for (const [k, v] of store) {
          if (!k.startsWith(c + '/') || k.split('/').length !== c.split('/').length + 1) continue;
          if (!filters.every(([f, val]) => v[f] === val)) continue;
          const row = fields ? Object.fromEntries(fields.filter((f) => f in v).map((f) => [f, v[f]])) : v;
          if (max && docs.length >= max) break;
          docs.push({ id: k.split('/').pop(), data: () => clone(row) });
        }
        return { docs, empty: !docs.length };
      },
    };
  }
  function col(c) {
    return Object.assign(query(c, [], null), {
      doc: (id) => ref(c + '/' + (id || ('auto' + (++autoN)))),
      async add(d) { const id = 'auto' + (++autoN); store.set(c + '/' + id, clone(d)); return { id }; },
    });
  }
  return {
    store, collection: col,
    runTransaction: async (fn) => fn({ get: (r) => r.get(), update: (r, d) => r.update(d), set: (r, d, o) => r.set(d, o), create: (r, d) => r.create(d) }),
  };
}

let CURRENT_DB = null;
const stubs = {
  'firebase-functions/v2/firestore': { onDocumentCreated: (o, fn) => fn, onDocumentUpdated: (o, fn) => fn, onDocumentWritten: (o, fn) => fn },
  'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
  'firebase-admin/firestore': { getFirestore: () => CURRENT_DB, FieldValue: { serverTimestamp: () => 'SERVER_TS', arrayUnion: (...a) => ({ arrayUnion: a }) } },
};
function requireStubbed(rel) {
  const orig = Module._load;
  Module._load = function (r) { if (stubs[r]) return stubs[r]; return orig.apply(this, arguments); };
  try { return require(path.join(ROOT, 'functions', rel)); } finally { Module._load = orig; }
}

const leadKeys = (db) => [...db.store.keys()].filter((k) => /^leads\/[^/]+$/.test(k)).sort();
const decisions = (db) => [...db.store.entries()].filter(([k]) => /^dedup_decisions\//.test(k)).map(([, v]) => v);
const oldCard = (extra) => Object.assign({ companyId: OWNER, userId: OWNER, firstName: 'Pat', lastName: 'Doe', phone: '5135550101', phoneDigits: '5135550101', address: '123 Russell St, Mason, OH 45040', stage: 'new', notes: 'Old lead', createdAt: 1000 }, extra || {});
const CONTACT = (extra) => Object.assign({ firstName: 'Pat', lastName: 'Doe', phone: '(513) 555-0101', email: 'pat@example.test', service: 'Roof Replacement', source: '/contact', message: 'Storm damage, please call' }, extra || {});

(async () => {
  const BR = requireStubbed('lead-bridge.js');
  const run = async (db, trigger, sourceId, data) => { CURRENT_DB = db; await BR[trigger]({ data: { data: () => data, ref: { get: async () => ({ exists: true, data: () => data }) } }, params: { leadId: sourceId } }); };
  const contact = (db, id, data) => run(db, 'leadBridgeContact', id, data);
  const noteLines = (db, id) => String((db.store.get('leads/' + id) || {}).notes || '').split('\n');

  console.log('\n3a. the bridge: a returning customer whose old card is archived');
  {
    const db = makeDb();
    db.store.set('leads/arch1', oldCard({ archived: true, stage: 'lost' }));
    const before = show(db.store.get('leads/arch1'));
    await contact(db, 'c1', CONTACT());
    ok('a fresh card is made for the new request', leadKeys(db).join() === 'leads/arch1,leads/contact_leads__c1', leadKeys(db).join());
    const fresh = db.store.get('leads/contact_leads__c1') || {};
    ok('…it is a normal New card the board shows (not archived, stage new, same phone)', fresh.stage === 'new' && fresh.archived !== true && fresh.phoneDigits === '5135550101' && /Storm damage/.test(fresh.notes || ''), show(fresh));
    ok('…and not held for review', !('dupReview' in fresh));
    ok('the archived card is left exactly as it was', show(db.store.get('leads/arch1')) === before, show(db.store.get('leads/arch1')));
    const d = decisions(db);
    ok('the decision log says create, with the new card id', d.length === 1 && d[0].decision === 'create' && d[0].newLeadId === 'contact_leads__c1', show(d));

    await contact(db, 'c2', CONTACT({ message: 'One more thing' }));
    const live = db.store.get('leads/contact_leads__c1') || {};
    ok('a later request from the same customer lands on the fresh card, never on the archived one',
      leadKeys(db).length === 2 && /Repeat Website — Contact form request/.test(live.notes || '') && /One more thing/.test(live.notes || '') && show(db.store.get('leads/arch1')) === before, show(live.notes));
  }
  {
    const db = makeDb();
    db.store.set('leads/arch1', oldCard({ archived: true, stage: 'lost', createdAt: 1000 }));
    db.store.set('leads/live1', oldCard({ id: 'x', createdAt: 5000 }));
    const before = show(db.store.get('leads/arch1'));
    await contact(db, 'c1', CONTACT());
    ok('a live card and an archived card both match: the request goes to the live card', leadKeys(db).join() === 'leads/arch1,leads/live1' && /Repeat Website — Contact form request/.test(db.store.get('leads/live1').notes), leadKeys(db).join());
    ok('…and the archived card is untouched', show(db.store.get('leads/arch1')) === before);
  }
  for (const [label, extra] of [['archived: false', { archived: false }], ['archived absent', {}], ['archived: "true" (a string)', { archived: 'true' }]]) {
    const db = makeDb();
    db.store.set('leads/old1', oldCard(extra));
    await contact(db, 'c1', CONTACT());
    ok('control, ' + label + ': the request is added to the card as before', leadKeys(db).join() === 'leads/old1' && /Repeat Website — Contact form request/.test(db.store.get('leads/old1').notes), leadKeys(db).join());
  }
  {
    // Review-level (weak) match on an archived card: a plain fresh card, no review flag.
    const db = makeDb();
    db.store.set('leads/arch1', oldCard({ archived: true, firstName: 'Zed', lastName: 'Q', phone: '', phoneDigits: '', email: '' }));
    await contact(db, 'c1', CONTACT({ firstName: 'Ann', lastName: 'Lee', phone: '5135550999', address: '123 Russell Street' }));
    const fresh = db.store.get('leads/contact_leads__c1') || {};
    ok('a weak match on an archived card → fresh card, not flagged for review', leadKeys(db).length === 2 && !('dupReview' in fresh), show(fresh.dupReview));
    const db2 = makeDb();
    db2.store.set('leads/live1', oldCard({ firstName: 'Zed', lastName: 'Q', phone: '', phoneDigits: '', email: '' }));
    await contact(db2, 'c1', CONTACT({ firstName: 'Ann', lastName: 'Lee', phone: '5135550999', address: '123 Russell Street' }));
    ok('control: the same weak match on a LIVE card is still held for review', leadKeys(db2).length === 2 && !!(db2.store.get('leads/contact_leads__c1') || {}).dupReview);
  }
  for (const [trigger, id, data, label] of [
    ['leadBridgeThumbtack', 'tt1', { firstName: 'Pat', lastName: 'Doe', phone: '5135550101', phoneDigits: '5135550101', notes: 'Thumbtack — Gutter Cleaning' }, 'Thumbtack'],
    ['leadBridgeEstimate', 'e1', { firstName: 'Pat', lastName: 'Doe', phone: '5135550101', address: '123 Russell St, Mason, OH 45040', service: 'Roof Replacement' }, 'Instant Estimate'],
  ]) {
    const db = makeDb();
    db.store.set('leads/arch1', oldCard({ archived: true }));
    const before = show(db.store.get('leads/arch1'));
    await run(db, trigger, id, data);
    const col = trigger === 'leadBridgeThumbtack' ? 'thumbtack_leads' : 'estimate_leads';
    ok(label + ' request: a fresh card, the archived card untouched', leadKeys(db).join() === 'leads/arch1,leads/' + col + '__' + id && show(db.store.get('leads/arch1')) === before, leadKeys(db).join());
  }

  console.log('\n3b. the bridge: a returning customer at a different address');
  {
    const db = makeDb();
    db.store.set('leads/live1', oldCard());
    await contact(db, 'c1', CONTACT({ address: '9 New Rd, Lebanon, OH 45036', message: 'Rental property roof, tenants home' }));
    const card = db.store.get('leads/live1');
    const lines = noteLines(db, 'live1');
    const at = lines.findIndex((l) => /^Repeat Website — Contact form request \(\d{4}-\d{2}-\d{2}\):$/.test(l));
    ok('the request attaches to the card (no second card)', leadKeys(db).join() === 'leads/live1');
    ok('the new street address is in the repeat note, straight under its header', at > 0 && lines[at + 1] === 'Property: 9 New Rd, Lebanon, OH 45036' && lines[at + 2] === 'Rental property roof, tenants home', show(lines));
    ok('the card keeps its own address, and the old note is still first', card.address === '123 Russell St, Mason, OH 45040' && lines[0] === 'Old lead');

    const before = card.notes;
    await contact(db, 'c1', CONTACT({ address: '9 New Rd, Lebanon, OH 45036', message: 'Rental property roof, tenants home' }));
    ok('the same request delivered twice writes nothing the second time', db.store.get('leads/live1').notes === before);

    await contact(db, 'c2', CONTACT({ address: '77 Pine Ct, Mason, OH 45040', message: 'Garage roof' }));
    const all = noteLines(db, 'live1');
    ok('a second request for another property stacks below, in order', all.indexOf('Property: 9 New Rd, Lebanon, OH 45036') > 0 && all.indexOf('Property: 77 Pine Ct, Mason, OH 45040') > all.indexOf('Property: 9 New Rd, Lebanon, OH 45036'), show(all));
  }
  {
    const db = makeDb();
    db.store.set('leads/live1', oldCard());
    await contact(db, 'c1', CONTACT({ address: '123 russell st., mason oh 45040' }));
    const lines = noteLines(db, 'live1');
    const at = lines.findIndex((l) => /^Repeat Website — Contact form request/.test(l));
    ok('the same street written differently adds no Property line', at > 0 && lines[at + 1] === 'Storm damage, please call' && lines.every((l) => !/^Property:/.test(l)), show(lines));
  }
  {
    // A landlord's request for another unit of the same building (review finding 1).
    const db = makeDb();
    db.store.set('leads/live1', oldCard({ address: '123 Russell St, Apt 2, Mason, OH 45040' }));
    await contact(db, 'c1', CONTACT({ address: '123 Russell St, Apt 3, Mason, OH 45040' }));
    const lines = noteLines(db, 'live1');
    const at = lines.findIndex((l) => /^Repeat Website — Contact form request/.test(l));
    ok('another unit of the same building: attached, with the unit in the Property line', leadKeys(db).join() === 'leads/live1' && at > 0 && lines[at + 1] === 'Property: 123 Russell St, Apt 3, Mason, OH 45040', show(lines));
  }
  {
    // The same property typed without commas on the card (review finding 2).
    const db = makeDb();
    db.store.set('leads/live1', oldCard({ address: '123 Russell St' }));
    await contact(db, 'c1', CONTACT({ address: '123 Russell St Mason OH 45040' }));
    const lines = noteLines(db, 'live1');
    const at = lines.findIndex((l) => /^Repeat Website — Contact form request/.test(l));
    ok('a card typed without commas, the same property with a city: no Property line', at > 0 && lines[at + 1] === 'Storm damage, please call' && lines.every((l) => !/^Property:/.test(l)), show(lines));
  }
  {
    const db = makeDb();
    db.store.set('leads/live1', oldCard({ address: '123 Main St, Mason, OH' }));
    await contact(db, 'c1', CONTACT({ address: '123 Main St, Lebanon, OH' }));
    ok('the same house number and street name in another town (no ZIPs): the new address is in the note', noteLines(db, 'live1').indexOf('Property: 123 Main St, Lebanon, OH') > 0, show(noteLines(db, 'live1')));
  }
  {
    const db = makeDb();
    db.store.set('leads/live1', oldCard({ address: '' }));
    await contact(db, 'c1', CONTACT({ address: '9 New Rd, Lebanon, OH 45036' }));
    ok('a card with no address gets this one, with no Property line', db.store.get('leads/live1').address === '9 New Rd, Lebanon, OH 45036' && noteLines(db, 'live1').every((l) => !/^Property:/.test(l)));
  }
  {
    const db = makeDb();
    db.store.set('leads/live1', oldCard());
    await contact(db, 'c1', CONTACT({ address: '', zip: '45036' }));
    ok('a request with no street (the bridge falls back to the ZIP) adds no Property line', noteLines(db, 'live1').every((l) => !/^Property:/.test(l)) && /Repeat Website — Contact form request/.test(db.store.get('leads/live1').notes));
  }
  for (const [trigger, id, data, label] of [
    ['leadBridgeThumbtack', 'tt2', { firstName: 'Pat', lastName: 'Doe', phone: '5135550101', phoneDigits: '5135550101', address: '9 New Rd, Lebanon, OH 45036', notes: 'Thumbtack — Gutter Cleaning' }, 'Thumbtack'],
    ['leadBridgeEstimate', 'e2', { firstName: 'Pat', lastName: 'Doe', phone: '5135550101', address: '9 New Rd, Lebanon, OH 45036', service: 'Roof Replacement' }, 'Instant Estimate'],
    ['leadBridgeInspect', 'i2', { firstName: 'Pat', lastName: 'Doe', phone: '5135550101', address: '9 New Rd, Lebanon, OH 45036' }, 'Inspection'],
  ]) {
    const db = makeDb();
    db.store.set('leads/live1', oldCard());
    await run(db, trigger, id, data);
    ok(label + ' repeat request: the other property is in the note too', leadKeys(db).join() === 'leads/live1' && noteLines(db, 'live1').indexOf('Property: 9 New Rd, Lebanon, OH 45036') > 0, show(noteLines(db, 'live1')));
  }

  // ─── 4. the other callers of the one check ────────────────────────────────
  console.log('\n4. Add Lead, CSV import and Cal.com ask the same check');
  const CMN = requireStubbed('customer-match.js');
  const F = requireStubbed('customer-match-fns.js');
  const ask = (db, body) => F.handleCheckCustomerMatch({ auth: { uid: OWNER, token: {} }, data: body }, { db });
  {
    const db = makeDb();
    db.store.set('leads/arch1', oldCard({ archived: true, stage: 'lost' }));
    const probe = { firstName: 'Pat', lastName: 'Doe', phone: '513-555-0101' };
    let res = (await ask(db, { probe })).results[0];
    ok('Add Lead for an archived customer: the server says create (a normal new card)', res.decision === 'create' && res.candidateIds.length === 0, show(res));

    // The browser's own list never holds archived cards (the board splits them away). With the
    // server saying create, the Add Lead modal has nothing to show: no "An existing customer" row.
    const win = { console, setTimeout };
    win.window = win;
    win._leads = [];
    win.NBDCustomerMatch = { check: async (rec) => ((await ask(db, { probe: rec })).results[0]) };
    const ctx = vm.createContext(win);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/lead-dedup.js'), 'utf8'), ctx, { filename: 'lead-dedup.js' });
    let verdict = null, threw = '';
    try { verdict = await win.LeadDedup.checkAndPrompt({ firstName: 'Pat', lastName: 'Doe', phone: '513-555-0101' }, win._leads); } catch (e) { threw = String(e && e.message); }
    ok('…and the modal lets the save go ahead with no prompt', verdict && verdict.proceed === true && !verdict.duplicateOf && !threw, threw || show(verdict));

    db.store.set('leads/live1', oldCard({ createdAt: 5000 }));
    res = (await ask(db, { probe })).results[0];
    ok('control: with a live card too, the check still says attach to the live one', res.decision === 'attach' && res.leadId === 'live1', show(res));

    // CSV import: one call for the whole file; a row that matches only an archived customer is a new lead.
    const db2 = makeDb();
    db2.store.set('leads/arch1', oldCard({ archived: true, stage: 'lost' }));
    db2.store.set('leads/live9', oldCard({ firstName: 'Lee', lastName: 'Kim', phone: '5135550333', phoneDigits: '5135550333', address: '1 Elm Ct, Mason, OH 45040' }));
    const out = await ask(db2, { source: 'csv-import', probes: [
      { firstName: 'Pat', lastName: 'Doe', phone: '5135550101' },
      { firstName: 'Lee', lastName: 'Kim', phone: '5135550333' },
      { firstName: 'Neo', lastName: 'Vale', phone: '5135558888' },
      { firstName: 'Neo', lastName: 'Vale', phone: '(513) 555-8888' },
    ] });
    const dec = out.results.map((r) => r.decision).join();
    ok('CSV: the archived customer\'s row is a new lead; a live customer\'s row is still skipped; a repeat inside the file still is', dec === 'create,attach,create,attach' && out.results[1].leadId === 'live9' && out.results[3].leadId === '__row2', dec + ' ' + show(out.results));
  }
  {
    const db = makeDb();
    db.store.set('leads/arch1', oldCard({ archived: true }));
    const booking = { firstName: 'Pat', lastName: 'Doe', phone: '5135550101', address: '9 New Rd, Lebanon, OH 45036', source: 'Cal.com' };
    let m = await CMN.findCustomerMatch(db, { companyId: OWNER, ownerUid: OWNER, probe: Object.assign({ id: 'calcom__b1' }, booking) });
    ok('Cal.com booking from an archived customer: the check says create', m.decision === 'create', show(m));
    db.store.set('leads/live1', oldCard({ createdAt: 5000 }));
    m = await CMN.findCustomerMatch(db, { companyId: OWNER, ownerUid: OWNER, probe: Object.assign({ id: 'calcom__b1' }, booking) });
    ok('…with a live card too: attach to the live card', m.decision === 'attach' && m.leadId === 'live1', show(m));
    let attachErr = '';
    try { await CMN.attachToExisting(db, m.leadId || 'no-match', booking, { sourceId: 'calcom_b1', label: 'Cal.com booking' }); } catch (e) { attachErr = String(e && e.message); }
    const noted = String(db.store.get('leads/live1').notes || '');
    ok('…and the booking at another address is noted on it', !attachErr && /\nProperty: 9 New Rd, Lebanon, OH 45036$/.test(noted) && /Repeat Cal\.com booking request/.test(noted), attachErr || show(noted));
  }

  // Cal.com's own first lookup (the rep's leads by the attendee's email or phone) runs BEFORE the
  // shared check. It must not link a booking to an archived card either.
  console.log('\n4b. Cal.com\'s first lookup and Care Plan\'s own lookup skip an archived card');
  {
    const CAL = require('../functions/integrations/calcom-logic');
    const rows = (...cards) => cards.map((d, i) => ({ id: d.id || ('c' + i), data: d }));
    const byEmail = { email: 'pat@example.test' };
    const byPhone = { phoneDigits: '5135550101' };
    const A = { id: 'arch', email: 'Pat@Example.test', phone: '(513) 555-0101', phoneDigits: '5135550101', archived: true };
    const L = { id: 'live', email: 'pat@example.test', phone: '(513) 555-0101', phoneDigits: '5135550101' };
    ok('a booking by email from an archived customer: no match, so a fresh card is made', CAL.matchExistingLead(rows(A), byEmail) === null);
    ok('…by phone too', CAL.matchExistingLead(rows(A), byPhone) === null);
    ok('…an archived card first and a live one after: the live one', CAL.matchExistingLead(rows(A, L), byEmail) === 'live' && CAL.matchExistingLead(rows(A, L), byPhone) === 'live');
    // Only `archived` changed here (Joe's answer a). A soft-deleted card is matched exactly as it was on main.
    ok('…a soft-deleted card (not archived) is still matched as before', CAL.matchExistingLead(rows(Object.assign({}, L, { id: 'gone', deleted: true })), byEmail) === 'gone' && CAL.matchExistingLead(rows(Object.assign({}, L, { id: 'gone', deleted: true })), byPhone) === 'gone');
    [['archived: false', false], ['archived absent', undefined], ['archived: "true" (a string)', 'true']].forEach(([label, v]) => {
      const c = Object.assign({}, A); if (v === undefined) delete c.archived; else c.archived = v;
      ok('control, ' + label + ': still matched', CAL.matchExistingLead(rows(c), byEmail) === 'arch' && CAL.matchExistingLead(rows(c), byPhone) === 'arch');
    });
  }
  {
    const CP = requireStubbed('care-plan.js')._internal;
    const signup = { firstName: 'Pat', lastName: 'Doe', phone: '(513) 555-0101', phoneDigits: '5135550101', email: 'pat@example.test', address: '123 Russell St, Mason, OH 45040', interval: 'year' };
    for (const [label, key] of [['email', { phoneDigits: '' }], ['phone (no email on the sign-up)', { email: '' }]]) {
      const db = makeDb();
      db.store.set('leads/arch1', oldCard({ archived: true, email: 'pat@example.test' }));
      const before = show(db.store.get('leads/arch1'));
      CURRENT_DB = db;
      const r = await CP.findOrCreateLead(db, Object.assign({}, signup, key), 'cp1');
      ok('Care Plan sign-up from an archived customer, found by ' + label + ': a fresh lead is made', r.created === true && r.leadId === 'careplans__cp1' && leadKeys(db).join() === 'leads/arch1,leads/careplans__cp1', show([r.created, r.leadId, leadKeys(db)]));
      ok('…and the archived card is left as it was', show(db.store.get('leads/arch1')) === before);
    }
    {
      const db = makeDb();
      db.store.set('leads/arch1', oldCard({ archived: true, email: 'pat@example.test', createdAt: 1000 }));
      db.store.set('leads/live1', oldCard({ email: 'pat@example.test', createdAt: 5000 }));
      CURRENT_DB = db;
      const r = await CP.findOrCreateLead(db, signup, 'cp2');
      ok('with a live card too, the sign-up goes to the live card', r.created === false && r.leadId === 'live1' && leadKeys(db).length === 2, show([r.created, r.leadId]));
    }
    {
      const db = makeDb();
      db.store.set('leads/old1', oldCard({ archived: false, email: 'pat@example.test' }));
      CURRENT_DB = db;
      const r = await CP.findOrCreateLead(db, signup, 'cp3');
      ok('control, archived: false: linked to the card as before', r.created === false && r.leadId === 'old1');
    }
  }

  // A Care Plan sign-up from an archived customer gets a fresh card (4b), but the "one membership
  // per customer" guard (409 already_member) reads the plans of the card it lands on. If the
  // archived card holds the membership, skipping it would let the same customer buy twice.
  console.log('\n4b2. Care Plan: an archived card that holds a membership still blocks a second one');
  {
    const CP = requireStubbed('care-plan.js')._internal;
    const stripeFake = () => {
      const s = { sessions: [] };
      s.products = { create: async () => ({ id: 'prod_test' }) };
      s.checkout = { sessions: { create: async (p) => { s.sessions.push(p); return { id: 'cs_test_' + s.sessions.length, url: 'https://checkout.stripe.test/cs_' + s.sessions.length }; } } };
      return s;
    };
    const form = (extra) => Object.assign({ action: 'checkout', interval: 'year', termsAccepted: true, firstName: 'Pat', lastName: 'Doe', email: 'pat@example.test', phone: '513 555 0101', address: '123 Russell St, Mason, OH 45040' }, extra || {});
    const plan = (leadId, status) => ({ companyId: OWNER, leadId, status });
    const plansOf = (db) => [...db.store.keys()].filter((k) => /^careplans\/[^/]+$/.test(k)).sort();
    const seed = (cards, plans) => {
      const db = makeDb();
      Object.entries(cards).forEach(([id, c]) => db.store.set('leads/' + id, c));
      Object.entries(plans).forEach(([id, c]) => db.store.set('careplans/' + id, c));
      CURRENT_DB = db;
      return db;
    };
    const archivedPat = (extra) => oldCard(Object.assign({ archived: true, email: 'pat@example.test' }, extra || {}));

    for (const [label, status] of [['an active', 'active'], ['a past_due', 'past_due']]) {
      const db = seed({ arch1: archivedPat() }, { cpM: plan('arch1', status) });
      const stripe = stripeFake();
      const r = await CP.handleCheckout(db, stripe, form(), 'live');
      ok('archived card with ' + label + ' membership, sign-up by email: 409 already_member', r.status === 409 && r.body.error === 'already_member', show(r));
      ok('…no second plan, no Stripe session, no new card', plansOf(db).join() === 'careplans/cpM' && stripe.sessions.length === 0 && leadKeys(db).join() === 'leads/arch1', show([plansOf(db), stripe.sessions.length, leadKeys(db)]));
    }
    {
      const db = seed({ arch1: archivedPat() }, { cpM: plan('arch1', 'active') });
      const stripe = stripeFake();
      const r = await CP.handleCheckout(db, stripe, form({ email: 'other@example.test' }), 'live');
      ok('…found by phone (a different email on the sign-up): 409 too', r.status === 409 && stripe.sessions.length === 0 && plansOf(db).length === 1, show(r));
    }
    {
      // The customer was archived, then a new web request made them a fresh live card (answer a).
      // The membership stays on the old card; a sign-up by the same email must still be refused.
      const db = seed({ arch1: archivedPat({ createdAt: 1000 }), live1: oldCard({ email: 'pat@example.test', createdAt: 5000 }) }, { cpM: plan('arch1', 'active') });
      const stripe = stripeFake();
      const r = await CP.handleCheckout(db, stripe, form(), 'live');
      ok('a live card AND an archived card with a membership: 409, no second subscription', r.status === 409 && stripe.sessions.length === 0 && plansOf(db).join() === 'careplans/cpM', show([r.status, stripe.sessions.length, plansOf(db)]));
    }
    // Not a member: the fresh card of answer (a) still applies.
    for (const [label, plans] of [['no plan at all', {}], ['a canceled plan', { cpOld: plan('arch1', 'canceled') }], ['an unpaid (pending) plan', { cpOld: plan('arch1', 'pending') }]]) {
      const db = seed({ arch1: archivedPat() }, plans);
      const stripe = stripeFake();
      const r = await CP.handleCheckout(db, stripe, form(), 'live');
      const planKeys = plansOf(db).filter((k) => k !== 'careplans/cpOld');
      const fresh = planKeys.length === 1 ? db.store.get(planKeys[0]) : {};
      ok('archived card with ' + label + ': the sign-up goes ahead on a FRESH card', r.status === 200 && !!r.body.url && stripe.sessions.length === 1 && fresh.leadId === 'careplans__' + planKeys[0].split('/')[1] && leadKeys(db).length === 2, show([r.status, stripe.sessions.length, planKeys, fresh.leadId, leadKeys(db)]));
      ok('…and the archived card is left alone', db.store.get('leads/arch1').archived === true && db.store.get('leads/arch1').notes === 'Old lead');
    }
    {
      // A deleted card with a membership is not a customer's card any more: never found.
      const db = seed({ gone1: archivedPat({ deleted: true }) }, { cpM: plan('gone1', 'active') });
      const stripe = stripeFake();
      const r = await CP.handleCheckout(db, stripe, form(), 'live');
      ok('control: a DELETED archived card with a membership does not block (as before)', r.status === 200 && stripe.sessions.length === 1, show(r));
    }
    {
      // Control, unchanged: a live card with a membership is refused as before.
      const db = seed({ live1: oldCard({ email: 'pat@example.test' }) }, { cpM: plan('live1', 'active') });
      const stripe = stripeFake();
      const r = await CP.handleCheckout(db, stripe, form(), 'live');
      ok('control: a live card with a membership is still refused', r.status === 409 && stripe.sessions.length === 0, show(r));
    }
  }

  // The CSV importer keeps a row's Customer # only when no card has it. An archived card's number is
  // taken too, or the imported copy would share it and the referral link turns ambiguous.
  console.log('\n4c. CSV import: an archived card\'s Customer # is taken');
  {
    const src = fs.readFileSync(path.join(ROOT, 'docs/pro/js/data-import.js'), 'utf8');
    const at = src.indexOf('function prepareImportedLead(');
    let depth = 0, end = at;
    for (let i = src.indexOf('{', at); i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) { end = i + 1; break; }
    }
    const win = {};
    const ctx = vm.createContext({ window: win });
    vm.runInContext(src.slice(at, end) + '\nglobalThis.prep = prepareImportedLead;', ctx);
    const row = (cid) => ({ firstName: 'Pat', lastName: 'Doe', customerId: cid });
    const live = [{ id: 'l1', customerId: 'ACME-0001' }];
    win._archivedLeads = [{ id: 'a1', customerId: ' ACME-0007 ' }];
    ok('a Customer # an archived card has is dropped (a fresh one is minted)', !('customerId' in ctx.prep(row('ACME-0007'), live)));
    ok('a Customer # a live card has is still dropped', !('customerId' in ctx.prep(row('ACME-0001'), live)));
    ok('a Customer # nobody has is kept', ctx.prep(row('ACME-0099'), live).customerId === 'ACME-0099');
    win._archivedLeads = undefined;
    ok('control: before the archived list loads (undefined), the row is judged on the live cards alone', ctx.prep(row('ACME-0007'), live).customerId === 'ACME-0007' && !('customerId' in ctx.prep(row('ACME-0001'), live)));
    win._archivedLeads = [];
    ok('control: an empty archived list changes nothing', ctx.prep(row('ACME-0007'), live).customerId === 'ACME-0007');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
