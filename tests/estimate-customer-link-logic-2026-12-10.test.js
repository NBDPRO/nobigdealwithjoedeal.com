#!/usr/bin/env node
/**
 * tests/estimate-customer-link-logic-2026-12-10.test.js — the rules behind
 * "the estimate knows its customer" (docs/pro/js/estimate-customer-link.js).
 *
 * Owner decisions (2026-12-10):
 *   D1  An estimate with no customer is offered the customer with the same
 *       phone, email or address. One tap attaches. Never automatically.
 *   D2  A typed email or phone the customer does not have is saved on the
 *       customer; a different one is asked about, and the old one is kept as
 *       an alternate.
 *
 * Pure functions only, by require: no page, no Firestore, no source pins.
 * Every name and number here is invented.
 *
 * Run: node tests/estimate-customer-link-logic-2026-12-10.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const L = require(path.join(ROOT, 'docs/pro/js/estimate-customer-link.js'));

let passed = 0, failed = 0;
const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else {
    console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : ''));
    failed++; fails.push(label);
  }
}
function section(title, fn) {
  console.log('\n' + title);
  try { fn(); } catch (e) { ok(title + ' — ran', false, e && e.stack); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fn = (name) => (typeof L[name] === 'function' ? L[name] : () => { throw new Error(name + ' is not exported'); });

// The real lead-dedup.js, for parity: the card must call two customers "the
// same address" exactly when the app's own duplicate check does.
function loadLeadDedup() {
  const win = {};
  win.window = win;
  const sandbox = { window: win, document: { getElementById() { return null; }, createElement() { return {}; }, addEventListener() {} }, console, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/lead-dedup.js'), 'utf8'), sandbox, { filename: 'lead-dedup.js' });
  return win.LeadDedup;
}

const PHONES = ['', null, undefined, '555-0101', '(513) 555-0101', '513.555.0101', '+1 513 555 0101', '15135550101', '5135550101',
  '513-555-0101 x22', '1 (513) 555-0101', '05135550101', 'call after 5', '11111111111', '1-513-555-0101'];
const ADDRESSES = ['', null, '1 Elm St', '1 Elm Street', '1 elm st.', '1 Elm St, Dayton, OH 45402', '1 Elm Street Apt 4', '1 Elm St #2, Dayton, OH',
  '  1   Elm   St  ', 'Dayton, OH 45402', 'Elm St', '45402', '12 Oak Ave', '12 Oak Avenue Unit B-2', '12 oak av', '7 Birch Blvd, Kettering',
  '7 Birch Boulevard', '9 Pine Trl', '9 Pine Trail', '9 Pine Tr.', '100 Main Pkwy Suite 300', '3 Hill Ct', '3 Hill Court, Apt 1', '44 Lake Dr, Unit 2'];

section('A. phones', () => {
  const normPhone = fn('normPhone'), phoneDigits = fn('phoneDigits');
  ok('ten digits survive any punctuation', normPhone('(513) 555-0101') === '5135550101');
  ok('a leading 1 or +1 is dropped', normPhone('+1 513 555 0101') === '5135550101' && normPhone('15135550101') === '5135550101');
  ok('fewer than ten digits is no phone at all', normPhone('555-0101') === '' && normPhone('') === '' && normPhone(null) === '');
  const D = loadLeadDedup();
  const off = PHONES.filter((p) => normPhone(p) !== D._normPhone(p));
  ok('normPhone agrees with the app\'s own duplicate check on every row', off.length === 0, off);
  // The value written to phoneDigits is the one _saveLead stamps
  // (dashboard-bootstrap.module.js): inbound texts are matched on it.
  const saveLead = (s) => String(s || '').replace(/\D/g, '').replace(/^1/, '').slice(-10);
  const off2 = PHONES.filter((p) => phoneDigits(p) !== saveLead(p));
  ok('phoneDigits is the expression the customer form stamps', off2.length === 0, off2);
  ok('phoneDigits of a short number is those digits (as the form does), not blank', phoneDigits('555-0101') === '5550101');
});

section('B. emails', () => {
  const normEmail = fn('normEmail');
  ok('trimmed and lower-cased', normEmail('  Wendy.Walkin@Example.TEST ') === 'wendy.walkin@example.test');
  ok('text that is not an email is nothing', ['', null, undefined, 'none', 'wendy@', '@example.test', 'wendy@example', 'wendy walkin@example.test', 'a@b@c.test']
    .every((s) => normEmail(s) === ''));
});

section('C. addresses', () => {
  const normAddress = fn('normAddress');
  ok('St and Street are the same place', normAddress('1 Elm St') === normAddress('1 Elm Street') && normAddress('1 Elm St') !== '');
  ok('the town after the comma does not matter', normAddress('1 Elm St, Dayton, OH 45402') === normAddress('1 elm street'));
  ok('a unit does not make it another house', normAddress('1 Elm Street Apt 4') === normAddress('1 Elm St'));
  ok('a town with no street identifies nobody', normAddress('Dayton, OH 45402') === '' && normAddress('Elm St') === '' && normAddress('45402') === '');
  ok('a shorter address is a different address', normAddress('1 Elm') !== normAddress('1 Elm St'));
  const D = loadLeadDedup();
  const off = ADDRESSES.filter((a) => normAddress(a) !== D._normAddress(a));
  ok('normAddress agrees with the app\'s own duplicate check on every row', off.length === 0, off.map((a) => [a, normAddress(a), D._normAddress(a)]));
});

section('D. every shape a customer record comes in (CS-8)', () => {
  const displayName = fn('displayName'), displayAddress = fn('displayAddress'), splitName = fn('splitName');
  ok('first and last name', displayName({ firstName: 'Wendy', lastName: 'Walkin' }) === 'Wendy Walkin');
  ok('first name only', displayName({ firstName: 'Wendy', lastName: '' }) === 'Wendy');
  ok('a record with only a full name', displayName({ name: 'Wendy Walkin' }) === 'Wendy Walkin');
  ok('a record with customerName', displayName({ customerName: 'Wendy Walkin' }) === 'Wendy Walkin');
  ok('a business', displayName({ businessName: 'Walkin Bakery LLC' }) === 'Walkin Bakery LLC' && displayName({ company: 'Walkin Bakery LLC' }) === 'Walkin Bakery LLC');
  ok('a person wins over their business', displayName({ firstName: 'Wendy', lastName: 'Walkin', businessName: 'Walkin Bakery LLC' }) === 'Wendy Walkin');
  ok('nothing at all is an empty string', displayName({}) === '' && displayName(null) === '');
  ok('one address field', displayAddress({ address: ' 1 Elm St, Dayton, OH 45402 ' }) === '1 Elm St, Dayton, OH 45402');
  ok('split address fields', displayAddress({ street: '1 Elm St', city: 'Dayton', state: 'OH', zip: '45402' }) === '1 Elm St, Dayton, OH 45402');
  ok('split address with parts missing', displayAddress({ street: '1 Elm St', zip: '45402' }) === '1 Elm St, 45402' && displayAddress({ city: 'Dayton', state: 'OH' }) === 'Dayton, OH');
  ok('the one field wins over the parts', displayAddress({ address: '1 Elm St', street: '2 Oak St', city: 'Dayton' }) === '1 Elm St');
  ok('no address is an empty string', displayAddress({}) === '' && displayAddress(null) === '');
  // A3 (2026-12-14): the builder's _savedAddressOf reads address, then propertyAddress, then the parts. Same order here.
  ok('a customer with only a propertyAddress has an address', displayAddress({ propertyAddress: ' 3 Birch Way, Dayton, OH 45402 ' }) === '3 Birch Way, Dayton, OH 45402');
  ok('address wins over propertyAddress; propertyAddress wins over the split parts',
    displayAddress({ address: '1 Elm St', propertyAddress: '3 Birch Way' }) === '1 Elm St'
    && displayAddress({ propertyAddress: '3 Birch Way', street: '2 Oak St', city: 'Dayton' }) === '3 Birch Way'
    && displayAddress({ address: ' ', propertyAddress: '3 Birch Way' }) === '3 Birch Way');
  ok('a propertyAddress that is not text is no address', displayAddress({ propertyAddress: 7 }) === '' && displayAddress({ propertyAddress: null, street: '2 Oak St', city: 'Dayton' }) === '2 Oak St, Dayton');
  ok('a blank or non-text propertyAddress falls through to the split parts, not to an empty address', displayAddress({ propertyAddress: '  ', street: '2 Oak St', city: 'Dayton' }) === '2 Oak St, Dayton'
    && displayAddress({ propertyAddress: 7, street: '2 Oak St', city: 'Dayton' }) === '2 Oak St, Dayton');
  ok('a typed name splits into first word and the rest', same(splitName('  Wendy  Walkin Smith '), { firstName: 'Wendy', lastName: 'Walkin Smith' }));
  ok('one word is a first name', same(splitName('Wendy'), { firstName: 'Wendy', lastName: '' }) && same(splitName(''), { firstName: '', lastName: '' }));
});

const BOOK = [
  { id: 'A', firstName: 'Devon', lastName: 'Price', phone: '(513) 555-0101', email: 'devon@example.test', address: '1 Elm St, Dayton, OH 45402' },
  { id: 'B', firstName: 'Glen', lastName: 'Hartley', phone: '513-555-0102', altPhone: '513-555-0188', email: 'glen@example.test', altEmails: ['Pat.Hartley@example.test'], address: '2 Oak Ave, Dayton, OH 45402' },
  { id: 'C', name: 'Caleb Ross', phoneDigits: '5135550103', phone: '', email: '', street: '9 Pine Trl', city: 'Dayton', state: 'OH', zip: '45402' },
  { id: 'D', firstName: 'Dana', lastName: 'Gone', phone: '5135550104', email: 'dana@example.test', address: '4 Ash Ct', deleted: true },
  { id: 'E', firstName: 'Erin', lastName: 'Shelved', phone: '5135550105', email: 'erin@example.test', address: '5 Fir Ln', archived: true },
  { id: 'F', firstName: 'Fay', lastName: 'Short', phone: '555-0106', email: '', address: 'Dayton, OH 45402' },
];

section('E. who looks like this estimate\'s customer (D1)', () => {
  const findMatches = fn('findMatches');
  const ids = (r) => r.map((m) => m.id);
  const one = (typed) => findMatches(typed, BOOK);
  ok('same phone, written another way', same(ids(one({ phone: '+1 (513) 555-0101' })), ['A']) && same(one({ phone: '5135550101' })[0].reasons, ['phone']));
  ok('the row carries the record', one({ phone: '5135550101' })[0].customer === BOOK[0]);
  ok('same email, any case', same(ids(one({ email: ' DEVON@example.test ' })), ['A']) && same(one({ email: 'devon@example.test' })[0].reasons, ['email']));
  ok('same address, town or no town', same(ids(one({ address: '1 Elm Street' })), ['A']) && same(one({ address: '1 Elm Street' })[0].reasons, ['address']));
  ok('a second number on the record counts', same(ids(one({ phone: '513 555 0188' })), ['B']));
  ok('a second email on the record counts', same(ids(one({ email: 'pat.hartley@example.test' })), ['B']));
  ok('a record that only has phoneDigits and split address fields', same(ids(one({ phone: '513-555-0103' })), ['C']) && same(ids(one({ address: '9 Pine Trail, Dayton' })), ['C']));
  ok('part of a number is not a match', one({ phone: '555-0101' }).length === 0 && one({ phone: '555-0106' }).length === 0);
  ok('the start of an address is not a match', one({ address: '1 Elm' }).length === 0 && one({ address: '1' }).length === 0);
  ok('part of an email is not a match', one({ email: 'devon@example' }).length === 0 && one({ email: 'devon' }).length === 0);
  ok('a town alone matches nobody', one({ address: 'Dayton, OH 45402' }).length === 0);
  ok('a customer whose address is kept as propertyAddress is found by it (A3)', same(ids(findMatches({ address: '3 Birch Way' }, [{ id: 'P', firstName: 'Pia', propertyAddress: '3 Birch Way, Dayton, OH 45402' }])), ['P']));
  // A5 (2026-12-14): the same street number and name in two towns is two houses. When BOTH the typed address and
  // the customer's carry a city or a ZIP it is compared too; a side with no town keeps the street-only match.
  const TWO = [
    { id: 'T1', firstName: 'Tia', lastName: 'Dayton', address: '1 Elm St, Dayton, OH 45402' },
    { id: 'T2', firstName: 'Tom', lastName: 'Kettering', address: '1 Elm Street, Kettering, OH 45429' },
    { id: 'T3', firstName: 'Ted', lastName: 'Streetonly', address: '1 Elm St' },
    { id: 'T4', firstName: 'Tess', lastName: 'Fields', street: '1 Elm St', city: 'Oakwood', state: 'OH', zip: '45419' },
    { id: 'T5', firstName: 'Tara', lastName: 'Parts', address: '1 Elm St', city: 'Xenia', zip: '45385' },
  ];
  const at = (address) => ids(findMatches({ address }, TWO));
  ok('the same street in two towns: the town and ZIP typed pick the right customer (and not the other town\'s)', same(at('1 Elm Street, Dayton, OH 45402'), ['T1', 'T3']) && same(at('1 Elm St, Kettering, OH 45429'), ['T2', 'T3']), [at('1 Elm Street, Dayton, OH 45402'), at('1 Elm St, Kettering, OH 45429')]);
  ok('a city alone, or a ZIP alone, is enough to tell them apart', same(at('1 Elm St, Kettering'), ['T2', 'T3']) && same(at('1 Elm St, 45402'), ['T1', 'T3']) && same(at('1 Elm St, Dayton, OH'), ['T1', 'T3']), [at('1 Elm St, Kettering'), at('1 Elm St, 45402'), at('1 Elm St, Dayton, OH')]);
  ok('control: a typed street with no town still matches every customer on that street', same(at('1 Elm St'), ['T1', 'T2', 'T3', 'T4', 'T5']) && same(at('1 elm street'), ['T1', 'T2', 'T3', 'T4', 'T5']), [at('1 Elm St'), at('1 elm street')]);
  ok('control: a customer whose address has no town still matches a typed one that has one', at('1 Elm St, Dayton, OH 45402').indexOf('T3') !== -1 && at('1 Elm St, Nowhere, ZZ 99999').indexOf('T3') !== -1);
  ok('a record with its own city and ZIP fields counts as having a town, and one with a street-only address string uses its fields', same(at('1 Elm St, Oakwood, OH 45419'), ['T3', 'T4']) && same(at('1 Elm St, Xenia'), ['T3', 'T5']) && same(at('1 Elm St, Dayton, OH 45402').indexOf('T4'), -1) && same(at('1 Elm St, Dayton, OH 45402').indexOf('T5'), -1));
  ok('the same ZIP under another city name is the same place; a different ZIP under the same city is too', same(at('1 Elm St, Dayton, OH 45419'), ['T1', 'T3', 'T4']) && at('1 Elm St, Dayton, OH 45499').indexOf('T1') !== -1 && at('1 Elm St, Dayton, OH 45499').indexOf('T2') === -1, at('1 Elm St, Dayton, OH 45419'));
  const UNIT = [{ id: 'U1', address: '1 Elm St, Apt 4, Springfield, OH 45501' }, { id: 'U2', address: '1 Elm St, Dayton, OH 45402' }];
  ok('a unit after the street does not stand in for the town', same(ids(findMatches({ address: '1 Elm St, Springfield, OH 45501' }, UNIT)), ['U1'])
    && same(ids(findMatches({ address: '1 Elm St, Dayton, OH 45402' }, UNIT)), ['U2']) && same(ids(findMatches({ address: '1 Elm St' }, UNIT)), ['U1', 'U2']));
  // Mutation check (2026-12-14): how the town is read out of an address, one rule at a time. Each of these is the only
  // check that tells the real reading from the near miss, so the town is never compared on the wrong word.
  const ONE = (typed, record) => ids(findMatches({ address: typed }, [Object.assign({ id: 'X' }, record)]));
  ok('a state written after the city in the same part is not part of the city ("Dayton OH" is "Dayton")', same(at('1 Elm St, Dayton OH'), ['T1', 'T3']), at('1 Elm St, Dayton OH'));
  ok('a state alone is no city: it narrows nothing', same(at('1 Elm St, OH'), ['T1', 'T2', 'T3', 'T4', 'T5']), at('1 Elm St, OH'));
  ok('a unit with a number after the street is no city (the town after it is)', same(ONE('1 Elm St, Springfield', { address: '1 Elm St, Apt 4, Springfield' }), ['X']) && same(ONE('1 Elm St, Dayton', { address: '1 Elm St, Apt 4, Springfield' }), []),
    [ONE('1 Elm St, Springfield', { address: '1 Elm St, Apt 4, Springfield' }), ONE('1 Elm St, Dayton', { address: '1 Elm St, Apt 4, Springfield' })]);
  // D6 (review 2026-12-14): a unit part with NO digit ("Apt B", "Suite C", "Rear") after the street was read as the city, so
  // "1 Elm St, Suite C, Dayton" missed a customer saved "1 Elm St, Dayton, OH". A unit part is now skipped like one with a number.
  // Only a unit word ALONE, or with a one- or two-letter label, or a part that is one letter: the first word, as a whole word.
  // A town is never skipped for starting like a unit word (Lot Springs, Upper Arlington, Floral Park), because a town that is
  // not read makes the street match EVERY town, which is looser, not a miss.
  const UNIT_WORDS = ['apt', 'apartment', 'unit', 'suite', 'ste', 'bldg', 'building', 'fl', 'floor', 'lot', 'rear', 'upper', 'lower', 'basement'];
  const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
  UNIT_WORDS.forEach((w) => {
    const forms = [cap(w) + ' B', cap(w) + '. C', w.toUpperCase() + ' #D', cap(w), cap(w) + '.', cap(w) + ' ab'];
    const hit = forms.filter((f) => !same(ONE('1 Elm St, ' + f + ', Dayton', { address: '1 Elm St, Dayton, OH 45402' }), ['X']));
    const hit2 = forms.filter((f) => !same(ONE('1 Elm St, Dayton', { address: '1 Elm St, ' + f + ', Dayton, OH 45402' }), ['X']));
    const wrong = forms.filter((f) => !same(ONE('1 Elm St, ' + f + ', Dayton', { address: '1 Elm St, Kettering, OH 45429' }), []));
    ok('D6: "' + w + '" as a unit part is skipped: the town after it is read (typed side, and record side), and it is still compared', hit.length === 0 && hit2.length === 0 && wrong.length === 0, [w, hit, hit2, wrong]);
  });
  ok('D6: a part that is one letter ("B", "#C") is a unit label too', same(ONE('1 Elm St, B, Dayton', { address: '1 Elm St, Dayton, OH' }), ['X']) && same(ONE('1 Elm St, #C, Dayton', { address: '1 Elm St, Dayton, OH' }), ['X'])
    && same(ONE('1 Elm St, B, Dayton', { address: '1 Elm St, Kettering, OH' }), []));
  ok('D6: the example from the review: "1 Elm St, Suite C, Dayton" finds "1 Elm St, Dayton, OH"', same(ONE('1 Elm St, Suite C, Dayton', { address: '1 Elm St, Dayton, OH' }), ['X']));
  ['Lot Springs', 'Floral Park', 'Upper Arlington', 'Lower Salem', 'Unity', 'Aptos', 'Suitland', 'Floyd Knobs', 'Rearden', 'Lots Landing'].forEach((town) => {
    ok('D6 (control): "' + town + '" is still read as the town: it matches itself and never another town', same(ONE('1 Elm St, ' + town + ', OH', { address: '1 Elm St, ' + town + ', OH 45000' }), ['X'])
      && same(ONE('1 Elm St, ' + town, { address: '1 Elm St, Dayton, OH 45402' }), []) && same(ONE('1 Elm St, Dayton', { address: '1 Elm St, ' + town + ', OH' }), []), [town, ONE('1 Elm St, ' + town, { address: '1 Elm St, Dayton, OH 45402' })]);
  });
  // Mutation check (2026-12-14): the edges of the unit rule, each the only thing that tells the rule from a near miss.
  // (1) a label is one or two letters: a third letter makes the part a town; (2) a unit part is one unit word and a label, never a
  // longer name ("Upper St Clair" is a real town); (3) only the FIRST word makes a unit ("Daytona FL" ends in a state, not a unit word);
  // (4) the ZIP is read from the part before the unit is skipped ("Apt B 45402").
  UNIT_WORDS.forEach((w) => {
    const f = cap(w) + ' abc';
    ok('D6: "' + f + '" (a three-letter label) is a town, not a unit: it matches itself on both sides and never another town',
      same(ONE('1 Elm St, ' + f + ', OH', { address: '1 Elm St, ' + f + ', OH 45000' }), ['X']) && same(ONE('1 Elm St, ' + f, { address: '1 Elm St, Dayton, OH 45402' }), []) && same(ONE('1 Elm St, Dayton', { address: '1 Elm St, ' + f + ', OH' }), []),
      [f, ONE('1 Elm St, ' + f, { address: '1 Elm St, Dayton, OH 45402' }), ONE('1 Elm St, Dayton', { address: '1 Elm St, ' + f + ', OH' })]);
  });
  ok('D6: a town of three words that starts with a unit word and has a short second word ("Upper St Clair") is still a town',
    same(ONE('1 Elm St, Upper St Clair, PA', { address: '1 Elm St, Upper St Clair, PA 15241' }), ['X']) && same(ONE('1 Elm St, Upper St Clair', { address: '1 Elm St, Dayton, OH 45402' }), []) && same(ONE('1 Elm St, Dayton', { address: '1 Elm St, Upper St Clair, PA' }), []),
    [ONE('1 Elm St, Upper St Clair', { address: '1 Elm St, Dayton, OH 45402' }), ONE('1 Elm St, Dayton', { address: '1 Elm St, Upper St Clair, PA' })]);
  ok('D6: a city written with a state that is spelled like a unit word ("Daytona FL": fl is floor) is still that city, not a unit',
    same(ONE('1 Elm St, Daytona FL', { address: '1 Elm St, Daytona, FL 32114' }), ['X']) && same(ONE('1 Elm St, Daytona FL', { address: '1 Elm St, Kettering, OH 45429' }), []) && same(ONE('1 Elm St, Kettering', { address: '1 Elm St, Daytona FL' }), []),
    [ONE('1 Elm St, Daytona FL', { address: '1 Elm St, Kettering, OH 45429' }), ONE('1 Elm St, Kettering', { address: '1 Elm St, Daytona FL' })]);
  ok('D6: a unit and the ZIP in one part ("Apt B 45402") is skipped as a unit but its ZIP is still read: it tells the towns apart',
    same(ONE('1 Elm St, Apt B 45402', { address: '1 Elm St, Dayton, OH 45402' }), ['X']) && same(ONE('1 Elm St, Apt B 45402', { address: '1 Elm St, Kettering, OH 45429' }), []) && same(ONE('1 Elm St, Dayton, OH 45402', { address: '1 Elm St, Apt B 45402' }), ['X']) && same(ONE('1 Elm St, Kettering, OH 45429', { address: '1 Elm St, Apt B 45402' }), []),
    [ONE('1 Elm St, Apt B 45402', { address: '1 Elm St, Kettering, OH 45429' }), ONE('1 Elm St, Kettering, OH 45429', { address: '1 Elm St, Apt B 45402' })]);
  ok('D6 (control): a unit with a number, a state alone and a ZIP alone are still no town', same(ONE('1 Elm St, Apt 4, Dayton', { address: '1 Elm St, Dayton' }), ['X']) && same(ONE('1 Elm St, OH 45402', { address: '1 Elm St, Dayton, OH 45402' }), ['X']) && same(ONE('1 Elm St, Lot 5, Dayton', { address: '1 Elm St, Kettering' }), []));
  ok('a ZIP written in the same part as the city is the ZIP, and the city is the rest ("Dayton 45402")',
    same(ONE('1 Elm St, Dayton 45402', { address: '1 Elm St, Kettering' }), []) && same(ONE('1 Elm St, Dayton 45402', { address: '1 Elm St, Dayton' }), ['X']) && same(ONE('1 Elm St, Dayton 45402-1234', { address: '1 Elm St, Kettering' }), [])
    && same(ONE('1 Elm St, Dayton 45402-1234', { address: '1 Elm St, Dayton' }), ['X']), [ONE('1 Elm St, Dayton 45402', { address: '1 Elm St, Kettering' }), ONE('1 Elm St, Dayton 45402-1234', { address: '1 Elm St, Kettering' })]);
  ok('a street number that looks like a ZIP (five digits) is not the ZIP: the same number in two towns is two houses',
    same(ids(findMatches({ address: '12345 Oak Ave, Dayton, OH 45402' }, [{ id: 'H1', address: '12345 Oak Ave, Dayton, OH 45402' }, { id: 'H2', address: '12345 Oak Avenue, Kettering, OH 45429' }])), ['H1']));
  ok('the first ZIP in an address is its ZIP, and the first city is its city (a later number or a county does not replace them)',
    same(ONE('1 Elm St, Dayton, OH 45402', { address: '1 Elm St, 45402, Kettering, OH 45499' }), ['X']) && same(ONE('1 Elm St, Dayton', { address: '1 Elm St, Dayton, Montgomery County, OH' }), ['X']));
  ok('towns are compared without regard to capital letters', same(at('1 Elm St, DAYTON'), ['T1', 'T3']) && same(at('1 elm st, dayton, oh'), ['T1', 'T3']), [at('1 Elm St, DAYTON'), at('1 elm st, dayton, oh')]);
  ok('the reason is still the address, and a street with a town on neither side still matches', same(findMatches({ address: '1 Elm Street, Dayton' }, TWO)[0].reasons, ['address']) && same(ids(findMatches({ address: '5 Fir Ln' }, [{ id: 'X', address: '5 Fir Lane' }])), ['X']));
  ok('nothing typed matches nobody', one({}).length === 0 && one({ phone: '', email: '', address: '' }).length === 0 && findMatches(null, BOOK).length === 0);
  ok('a deleted customer is never offered', one({ phone: '5135550104', email: 'dana@example.test', address: '4 Ash Ct' }).length === 0);
  ok('an archived customer is offered and flagged', same(ids(one({ email: 'erin@example.test' })), ['E']) && one({ email: 'erin@example.test' })[0].archived === true && one({ phone: '5135550101' })[0].archived === false);
  const both = one({ phone: '5135550102', email: 'devon@example.test', address: '1 Elm St' });
  ok('more reasons come first', same(ids(both), ['A', 'B']) && same(both[0].reasons, ['email', 'address']) && same(both[1].reasons, ['phone']), both.map((m) => [m.id, m.reasons]));
  const many = [];
  for (let i = 0; i < 9; i++) many.push({ id: 'M' + i, phone: '5135550199', archived: i < 3 });
  const five = findMatches({ phone: '5135550199' }, many);
  ok('never more than five rows', five.length === 5);
  ok('live customers before archived ones', five.every((m) => m.archived === false), ids(five));
  ok('no list is no rows', findMatches({ phone: '5135550101' }, null).length === 0);
});

section('F. search the customer book', () => {
  const searchCustomers = fn('searchCustomers');
  const ids = (r) => r.rows.map((c) => c.id);
  ok('by part of a name', same(ids(searchCustomers('hart', BOOK)), ['B']));
  ok('by a name-only record', same(ids(searchCustomers('caleb', BOOK)), ['C']));
  ok('by part of an address', same(ids(searchCustomers('oak', BOOK)), ['B']));
  ok('by part of an email', same(ids(searchCustomers('devon@', BOOK)), ['A']));
  ok('by digits of a phone, however it was typed', same(ids(searchCustomers('555-0102', BOOK)), ['B']));
  ok('deleted customers are not listed', ids(searchCustomers('', BOOK)).indexOf('D') === -1 && searchCustomers('gone', BOOK).total === 0);
  ok('archived customers are listed', same(ids(searchCustomers('shelved', BOOK)), ['E']));
  const many = [];
  for (let i = 0; i < 240; i++) many.push({ id: 'M' + i, firstName: 'Morgan', lastName: 'Row' + i });
  const r = searchCustomers('morgan', many);
  ok('the first hundred, and the full count', r.rows.length === 100 && r.total === 240);
  ok('a smaller limit when asked', searchCustomers('morgan', many, 8).rows.length === 8 && searchCustomers('morgan', many, 8).total === 240);
});

section('G. D2: what happens to a typed email or phone (the whole table)', () => {
  const contactPlan = fn('contactPlan');
  const empty = { take: {}, fill: {}, askFill: {}, askReplace: {}, blocked: {} };
  const plan = (typed, customer, touched) => contactPlan(typed, customer, touched || { email: true, phone: true });
  const C = { id: 'A', email: 'devon@example.test', phone: '(513) 555-0101', altEmails: ['dev.alt@example.test'], altPhone: '513-555-0177' };
  const BARE = { id: 'Z', firstName: 'Zed' };

  ok('nothing typed, customer has both: the estimate takes the customer\'s', same(plan({ email: '', phone: '' }, C), Object.assign({}, empty, { take: { email: 'devon@example.test', phone: '(513) 555-0101' } })));
  ok('nothing typed, customer has nothing: nothing', same(plan({ email: '', phone: '' }, BARE), empty));
  ok('typed equals the record (case, punctuation): nothing', same(plan({ email: 'Devon@Example.test', phone: '513.555.0101' }, C), empty));
  ok('typed is already a second email or number: nothing', same(plan({ email: 'DEV.ALT@example.test', phone: '5135550177' }, C), empty));
  ok('typed this session, customer has none: saved without a question', same(plan({ email: 'zed@example.test', phone: '513-555-0222' }, BARE), Object.assign({}, empty, { fill: { email: 'zed@example.test', phone: '513-555-0222' } })));
  ok('came with the stored estimate, not edited: asked first', same(plan({ email: 'zed@example.test', phone: '513-555-0222' }, BARE, { email: false, phone: false }), Object.assign({}, empty, { askFill: { email: 'zed@example.test', phone: '513-555-0222' } })));
  ok('no touched flags at all counts as not edited', same(contactPlan({ email: 'zed@example.test' }, BARE), Object.assign({}, empty, { askFill: { email: 'zed@example.test' } })));
  ok('each field on its own flag', same(plan({ email: 'zed@example.test', phone: '513-555-0222' }, BARE, { email: true, phone: false }), Object.assign({}, empty, { fill: { email: 'zed@example.test' }, askFill: { phone: '513-555-0222' } })));
  ok('different from the record: asked, with both values', same(plan({ email: 'new@example.test', phone: '513-555-0333' }, C), Object.assign({}, empty, { askReplace: { email: { from: 'devon@example.test', to: 'new@example.test' }, phone: { from: '(513) 555-0101', to: '513-555-0333' } } })));
  ok('different is asked even when it was not edited this session', same(plan({ email: 'new@example.test', phone: '' }, C, { email: false, phone: false }), Object.assign({}, empty, { take: { phone: '(513) 555-0101' }, askReplace: { email: { from: 'devon@example.test', to: 'new@example.test' } } })));
  ok('both second-number places hold other numbers: blocked, not asked', same(plan({ email: '', phone: '513-555-0333' }, Object.assign({}, C, { phone2: '513-555-0166' })).blocked, { phone: { from: '(513) 555-0101', to: '513-555-0333' } })
    && same(plan({ email: '', phone: '513-555-0333' }, Object.assign({}, C, { phone2: '513-555-0166' })).askReplace, {}));
  ok('a second place already holding the old number is not a block', same(plan({ phone: '513-555-0333' }, { phone: '513-555-0101', altPhone: '5135550101', phone2: '513-555-0166' }).askReplace, { phone: { from: '513-555-0101', to: '513-555-0333' } }));
  ok('text that is not an email is never put on a customer', same(plan({ email: 'ask her', phone: '' }, BARE), empty) && same(plan({ email: 'ask her' }, C).askReplace, {}));
  ok('a number with fewer than ten digits is never put on a customer', same(plan({ phone: '555-0222' }, BARE), empty) && same(plan({ phone: '555-0222' }, C).askReplace, {}));
  ok('typed values are trimmed', same(plan({ email: '  zed@example.test ', phone: ' 513-555-0222 ' }, BARE).fill, { email: 'zed@example.test', phone: '513-555-0222' }));
  ok('an address fills a blank one, without a question', same(plan({ address: '8 Yew Rd, Dayton, OH' }, BARE).fill, { address: '8 Yew Rd, Dayton, OH' }));
  ok('an address never replaces one, in either shape', same(plan({ address: '8 Yew Rd' }, { address: '1 Elm St' }), empty) && same(plan({ address: '8 Yew Rd' }, { street: '1 Elm St', city: 'Dayton' }), empty));
  ok('…nor one kept as propertyAddress: no second address key is filled (A3)', same(plan({ address: '8 Yew Rd' }, { propertyAddress: '1 Elm St, Dayton, OH 45402' }), empty)
    && same(fn('leadPatch')({ address: '8 Yew Rd' }, { propertyAddress: '1 Elm St, Dayton, OH 45402' }).set, {}));
  ok('no customer record: nothing', same(contactPlan({ email: 'zed@example.test' }, null, { email: true }), empty));
});

section('H. D2: the one write it becomes', () => {
  const leadPatch = fn('leadPatch');
  const ALLOWED = ['email', 'phone', 'phoneDigits', 'altPhone', 'phone2', 'address'];
  const C = { id: 'A', email: 'devon@example.test', phone: '(513) 555-0101', address: '1 Elm St' };
  const BARE = { id: 'Z', firstName: 'Zed' };

  let p = leadPatch({ email: 'zed@example.test' }, BARE);
  ok('fill an email: one key', same(p.set, { email: 'zed@example.test' }) && same(p.altEmailsAdd, []));
  p = leadPatch({ email: 'new@example.test' }, C);
  ok('replace an email: the old one is kept as a second email', same(p.set, { email: 'new@example.test' }) && same(p.altEmailsAdd, ['devon@example.test']));
  p = leadPatch({ email: 'new@example.test' }, Object.assign({}, C, { altEmails: ['Devon@Example.test', 'x@example.test'] }));
  ok('an old email already kept is not added twice', same(p.altEmailsAdd, []));
  p = leadPatch({ email: 'DEVON@example.test' }, C);
  ok('the same email again writes nothing', same(p.set, {}) && same(p.altEmailsAdd, []));
  // A4 (2026-12-14): the question promises "the old one is kept as a second email". Whatever the old main value
  // is, it is kept, even text that fails the email check; an empty or a repeated one is never added.
  p = leadPatch({ email: 'new@example.test' }, { id: 'X', email: ' ask her ' });
  ok('an old main email that is not a valid email is still kept as a second email', same(p.set, { email: 'new@example.test' }) && same(p.altEmailsAdd, ['ask her']) && same(p.altEmailsAll, ['ask her']), p);
  p = leadPatch({ email: 'new@example.test' }, { id: 'X', email: 'ask her', altEmails: ['x@example.test'] });
  ok('…after the second emails it already has', same(p.altEmailsAll, ['x@example.test', 'ask her']) && same(p.altEmailsAdd, ['ask her']), p);
  p = leadPatch({ email: 'new@example.test' }, { id: 'X', email: 'ask her', altEmails: ['ASK HER'] });
  ok('…not twice when it is already kept, in any case', same(p.altEmailsAdd, []) && same(p.altEmailsAll, ['ASK HER']), p);
  p = leadPatch({ email: 'new@example.test', coEmail: 'pat@example.test' }, { id: 'X', email: 'ask her' });
  ok('…once, next to a co-owner email', same(p.altEmailsAdd, ['ask her', 'pat@example.test']), p);
  ok('an empty old email is never added', same(leadPatch({ email: 'new@example.test' }, { id: 'X', email: '   ' }).altEmailsAdd, [])
    && same(leadPatch({ email: 'new@example.test' }, { id: 'X' }).altEmailsAdd, [])
    && same(leadPatch({ email: 'new@example.test' }, { id: 'X', email: null, altEmails: ['', '  '] }).altEmailsAdd, []));
  ok('the old main email is still not kept when nothing replaces it (a junk typed value changes nothing)', same(leadPatch({ email: 'ask her' }, { id: 'X', email: 'old@example.test' }), { set: {}, altEmailsAdd: [], altEmailsAll: [], blocked: [] }));
  p = leadPatch({ phone: '513-555-0222' }, BARE);
  ok('fill a phone: the number and its match key', same(p.set, { phone: '513-555-0222', phoneDigits: '5135550222' }));
  p = leadPatch({ phone: '513-555-0333' }, C);
  ok('replace a phone: the old one goes to the first free place', same(p.set, { phone: '513-555-0333', phoneDigits: '5135550333', altPhone: '(513) 555-0101' }));
  p = leadPatch({ phone: '513-555-0333' }, Object.assign({}, C, { altPhone: '513-555-0177' }));
  ok('first place taken: the second', same(p.set, { phone: '513-555-0333', phoneDigits: '5135550333', phone2: '(513) 555-0101' }));
  p = leadPatch({ phone: '513-555-0333' }, Object.assign({}, C, { altPhone: '513-555-0177', phone2: '513-555-0166' }));
  ok('both taken: nothing about the phone is written, and it says so', same(p.set, {}) && same(p.blocked, ['phone']), p);
  p = leadPatch({ phone: '513-555-0333' }, Object.assign({}, C, { altPhone: '5135550101', phone2: '513-555-0166' }));
  ok('the old number is already a second number: only the main one changes', same(p.set, { phone: '513-555-0333', phoneDigits: '5135550333' }));
  p = leadPatch({ address: '8 Yew Rd' }, BARE);
  ok('an address onto a blank one', same(p.set, { address: '8 Yew Rd' }));
  ok('an address never over an existing one', same(leadPatch({ address: '8 Yew Rd' }, C).set, {}) && same(leadPatch({ address: '8 Yew Rd' }, { street: '1 Elm St' }).set, {}));
  p = leadPatch({ coEmail: 'Pat@example.test' }, C);
  ok('a co-owner email is added as a second email', same(p.set, {}) && same(p.altEmailsAdd, ['Pat@example.test']));
  ok('a co-owner email already on the record is not added', same(leadPatch({ coEmail: 'DEVON@example.test' }, C).altEmailsAdd, [])
    && same(leadPatch({ coEmail: 'pat@example.test' }, Object.assign({}, C, { altEmails: ['Pat@Example.test'] })).altEmailsAdd, []));
  p = leadPatch({ email: 'new@example.test', coEmail: 'new@example.test' }, C);
  ok('a co-owner email equal to the new main email is not added', same(p.altEmailsAdd, ['devon@example.test']));
  p = leadPatch({ email: 'new@example.test', coEmail: 'devon@example.test' }, C);
  ok('old email kept once even when the co-owner uses it', same(p.altEmailsAdd, ['devon@example.test']));
  p = leadPatch({ email: 'new@example.test', phone: '513-555-0333', address: '8 Yew Rd', coEmail: 'pat@example.test' }, { id: 'Q', email: 'q@example.test', phone: '513-555-0144' });
  ok('the largest write is still only these keys', Object.keys(p.set).every((k) => ALLOWED.indexOf(k) !== -1) && Object.keys(p.set).length === 5 && same(p.altEmailsAdd, ['q@example.test', 'pat@example.test']), p);
  // F9 (final fixes 2026-12-14): leadPatch had a helper function named keep (for second emails) AND a variable named keep (the number
  // to keep) in one scope. It worked only because every call to the function came before the variable was set. A co-owner's email and a
  // new phone number in the same write must both land, and the name must be declared once.
  p = leadPatch({ phone: '513-555-0333', coEmail: 'pat@example.test' }, { id: 'Q', email: 'q@example.test', phone: '513-555-0144' });
  ok('F9: a co-owner email and a new phone number together: the email is added, the phone is the main one, the old number is kept under its own key',
    same(p.altEmailsAdd, ['pat@example.test']) && p.set.phone === '513-555-0333' && p.set.phoneDigits === '5135550333' && Object.keys(p.set).some((k) => k !== 'phone' && k !== 'phoneDigits' && p.set[k] === '513-555-0144') && same(p.blocked, []), p);
  p = leadPatch({ email: 'new@example.test', phone: '513-555-0333', coEmail: 'pat@example.test' }, { id: 'Q', email: 'q@example.test', phone: '513-555-0144' });
  ok('F9: a new main email, a co-owner email and a new phone together: the old email and the co-owner are both added, once each',
    same(p.altEmailsAdd, ['q@example.test', 'pat@example.test']) && p.set.email === 'new@example.test' && p.set.phone === '513-555-0333', p);
  p = leadPatch({ phone: '513-555-0333', coEmail: 'pat@example.test' }, { id: 'K', email: '', phone: '', phoneDigits: '5135550144' });
  ok('F9: a customer whose only number is the match key: the co-owner email is added, the key follows the new number, the old number is kept as text',
    same(p.altEmailsAdd, ['pat@example.test']) && p.set.phoneDigits === '5135550333' && Object.keys(p.set).some((k) => k !== 'phone' && k !== 'phoneDigits' && /555-0144/.test(String(p.set[k]))), p);
  const patchSrc = (() => {
    const src = fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-customer-link.js'), 'utf8');
    const from = src.indexOf('function leadPatch(');
    const to = src.indexOf('\n  function ', from + 10);
    return from === -1 || to === -1 ? '' : src.slice(from, to);
  })();
  const keepBindings = (patchSrc.match(/\b(?:var|let|const|function)\s+keep\b/g) || []);
  ok('F9: leadPatch declares the name "keep" once (the helper), and the number to keep has its own name', patchSrc.length > 500 && keepBindings.length === 1 && /function keep\(/.test(patchSrc) && /\btoKeep\b/.test(patchSrc), [patchSrc.length, keepBindings]);
  ok('junk is never written', same(leadPatch({ email: 'ask her', phone: '555', coEmail: 'nope' }, BARE).set, {}) && same(leadPatch({ email: 'ask her', coEmail: 'nope' }, BARE).altEmailsAdd, []));
  ok('nothing decided is nothing to write', same(leadPatch({}, C).set, {}) && same(leadPatch(null, C).altEmailsAdd, []));
  p = leadPatch({ email: 'new@example.test', coEmail: 'pat@example.test' }, Object.assign({}, C, { altEmails: ['x@example.test'] }));
  ok('the full second-email list, for a page with no arrayUnion', same(p.altEmailsAll, ['x@example.test', 'devon@example.test', 'pat@example.test']));
});

section('I. a new customer from what was typed (SAD-05)', () => {
  const createPayload = fn('createPayload');
  const p = createPayload({ name: ' Wendy Walkin ', address: ' 8 Yew Rd, Dayton, OH 45402 ', phone: ' 513-555-0222 ', email: ' wendy@example.test ' });
  ok('the typed values, trimmed, name split', p.firstName === 'Wendy' && p.lastName === 'Walkin' && p.address === '8 Yew Rd, Dayton, OH 45402' && p.phone === '513-555-0222' && p.email === 'wendy@example.test');
  ok('marked as made from an estimate', p._createdVia === 'estimate');
  ok('a new customer starts in the first stage, with no claim and no value', p.stage === 'new' && p.claimStatus === 'No Claim' && p.jobValue === 0);
  // Quick Add's payload (tools.js saveQuickLead) is the app's smallest create.
  // Same key set, so every default and hook in _saveLead sees what it expects.
  const src = fs.readFileSync(path.join(ROOT, 'docs/pro/js/tools.js'), 'utf8');
  const at = src.indexOf('window._saveLead({');
  const block = src.slice(at, src.indexOf('});', at));
  const quick = (block.match(/^\s{6}([A-Za-z_]\w*):/gm) || []).map((s) => s.trim().replace(':', '')).sort();
  ok('Quick Add\'s payload was found', quick.length >= 14 && quick.indexOf('claimStatus') !== -1, quick);
  ok('same keys as Quick Add', same(Object.keys(p).sort(), quick), [Object.keys(p).sort(), quick]);
  ok('nothing typed still makes the full payload', same(Object.keys(createPayload({})).sort(), quick) && createPayload(null).firstName === '');
});

section('J. what Assign carries onto the estimate (NC-07, SAD-04)', () => {
  const carryContact = fn('carryContact');
  const both = { id: 'L1', email: ' devon@example.test ', phone: '(513) 555-0101' };
  const none = { id: 'L2', email: '', phone: '' };
  const phoneOnly = { id: 'L3', phone: '513-555-0103' };
  // Never attached before: what was typed is not lost when the customer has nothing.
  ok('a customer who has both: the customer\'s, trimmed, over what was typed',
    same(carryContact({ customerEmail: 'typed@example.test', customerPhone: '513-555-0999' }, both), { customerEmail: 'devon@example.test', customerPhone: '(513) 555-0101' }));
  ok('an estimate with no customer keeps what was typed where the customer has nothing',
    same(carryContact({ customerEmail: 'typed@example.test', customerPhone: '513-555-0999' }, none), { customerEmail: 'typed@example.test', customerPhone: '513-555-0999' }));
  ok('it fills only the missing half from the customer',
    same(carryContact({ customerEmail: 'typed@example.test', customerPhone: '' }, phoneOnly), { customerEmail: 'typed@example.test', customerPhone: '513-555-0103' }));
  // Moved from another customer: the first customer's details never ride along (SAD-04).
  ok('moved from another customer to one who has nothing: cleared, not the first customer\'s',
    same(carryContact({ leadId: 'L1', customerEmail: 'devon@example.test', customerPhone: '(513) 555-0101' }, none), { customerEmail: '', customerPhone: '' }));
  ok('moved to a customer with a phone only: the email is cleared and the phone is theirs',
    same(carryContact({ leadId: 'L1', customerEmail: 'devon@example.test', customerPhone: '(513) 555-0101' }, phoneOnly), { customerEmail: '', customerPhone: '513-555-0103' }));
  ok('assigned again to the same customer: what the estimate holds is kept',
    same(carryContact({ leadId: 'L2', customerEmail: 'typed@example.test', customerPhone: '' }, none), { customerEmail: 'typed@example.test', customerPhone: '' }));
  ok('an estimate that has neither field gets nothing from a customer who has nothing',
    same(carryContact({}, none), { customerEmail: '', customerPhone: '' }) && same(carryContact(null, none), { customerEmail: '', customerPhone: '' }));
  ok('no customer record: nothing is invented', same(carryContact({ customerEmail: 'a@example.test' }, null), { customerEmail: 'a@example.test', customerPhone: '' }));
  ok('a record that is not a string is ignored', same(carryContact({}, { id: 'X', email: 7, phone: { a: 1 } }), { customerEmail: '', customerPhone: '' }));
});

section('K. what an estimate keeps when it is copied or leaves its customer (F3, DS-1, DS-2, DS-3)', () => {
  const nameIsTheirs = fn('nameIsTheirs'), blankDetails = fn('blankDetails'), carryDetails = fn('carryDetails');
  const devon = { id: 'L1', owner: 'Devon Price', addr: '1 Elm St, Dayton, OH 45402', customerEmail: 'devon@example.test', customerPhone: '(513) 555-0101',
    claim: { carrier: 'Example Mutual', number: 'CLM-1', deductible: 1000 }, photos: [{ id: 'p1', url: 'https://example.test/p1.jpg' }] };
  // The name the builder gives an estimate is the address, or "<name> estimate".
  ok('a name that is the address is the customer\'s', nameIsTheirs(Object.assign({}, devon, { name: '1 Elm St, Dayton, OH 45402' })) === true);
  ok('and so is that name with a suffix, in any case', nameIsTheirs(Object.assign({}, devon, { name: '1 ELM ST, Dayton, OH 45402 (copy)' })) === true);
  ok('a name with the customer\'s name in it is theirs', nameIsTheirs(Object.assign({}, devon, { name: 'Devon Price estimate' })) === true);
  ok('the street alone is theirs too', nameIsTheirs(Object.assign({}, devon, { name: '1 Elm St' })) === true);
  ok('a name the rep chose is not', nameIsTheirs(Object.assign({}, devon, { name: 'Full tear-off, two layers' })) === false);
  ok('a name with nothing to match, or no name, is not', nameIsTheirs({ name: 'Anything' }) === false && nameIsTheirs(Object.assign({}, devon, { name: '' })) === false && nameIsTheirs(null) === false);
  ok('a very short customer name does not blank every name that happens to contain it', nameIsTheirs({ name: 'Plan B roof', owner: 'B' }) === false);

  // A copy: nothing of the first customer.
  const blank = blankDetails(Object.assign({}, devon, { name: '1 Elm St, Dayton, OH 45402' }));
  ok('a copy loses name, address, email, phone, claim details and photos', same(blank, { owner: '', addr: '', customerEmail: '', customerPhone: '', claim: null, photos: [], name: '' }), blank);
  ok('a name the rep chose stays on the copy', !('name' in blankDetails(Object.assign({}, devon, { name: 'Full tear-off' }))));

  // Moved or unassigned: the same, then the new customer's own.
  const none = { id: 'L9' };
  ok('unassigned: nothing of the old customer is left', same(carryDetails(Object.assign({}, devon, { leadId: 'L1', name: 'Devon Price estimate' }), null), blankDetails(Object.assign({}, devon, { name: 'Devon Price estimate' }))));
  const moved = carryDetails(Object.assign({}, devon, { leadId: 'L1', name: '1 Elm St, Dayton, OH 45402' }), { id: 'L5', firstName: 'Gwen', lastName: 'Park', address: '5 Fir Ln, Dayton, OH 45402', email: 'gwen@example.test', phone: '513-555-0105' });
  ok('moved to another customer: theirs name, address, email and phone; none of the first one\'s claim, photos or name',
    same(moved, { customerEmail: 'gwen@example.test', customerPhone: '513-555-0105', owner: 'Gwen Park', addr: '5 Fir Ln, Dayton, OH 45402', claim: null, photos: [], name: '' }), moved);
  const movedBare = carryDetails(Object.assign({}, devon, { leadId: 'L1', name: 'Full tear-off' }), none);
  ok('moved to a customer with no name, address or contact: nothing of the first one is left, the chosen name stays',
    same(movedBare, { customerEmail: '', customerPhone: '', owner: '', addr: '', claim: null, photos: [] }), movedBare);
  // Never attached: what was typed is the rep's own and stays where the customer has nothing.
  const walk = { owner: 'Wendy Walkin', addr: '77 Other St', customerEmail: 'wendy@example.test', customerPhone: '513-555-0177', name: '77 Other St', claim: { carrier: 'Example Mutual' }, photos: [{ id: 'p', url: 'u' }] };
  const attached = carryDetails(walk, { id: 'L5', firstName: 'Gwen', lastName: 'Park', address: '', email: '', phone: '' });
  ok('an estimate with no customer keeps its typed name, address, contact, claim and photos where the customer has none',
    same(attached, { customerEmail: 'wendy@example.test', customerPhone: '513-555-0177', owner: 'Gwen Park', addr: '77 Other St', claim: { carrier: 'Example Mutual' }, photos: [{ id: 'p', url: 'u' }] }), attached);
  const again = carryDetails(Object.assign({}, devon, { leadId: 'L1' }), { id: 'L1', firstName: 'Devon', lastName: 'Price', address: '1 Elm St, Dayton, OH 45402', email: 'devon@example.test', phone: '(513) 555-0101' });
  ok('assigned again to the same customer: the claim and photos stay', same(again.claim, devon.claim) && same(again.photos, devon.photos) && !('name' in again), again);
  ok('a customer known by one name field only is used as it is', carryDetails({}, { id: 'L6', name: 'Caleb Ross', street: '9 Pine St', city: 'Dayton', state: 'OH', zip: '45402' }).owner === 'Caleb Ross');
  ok('no estimate at all', same(carryDetails(null, null), { customerEmail: '', customerPhone: '', owner: '', addr: '', claim: null, photos: [] }));
});

section('L. a customer whose only number is kept under another key (CS-8, F6)', () => {
  const phoneOf = fn('phoneOf'), carryContact = fn('carryContact'), contactPlan = fn('contactPlan');
  ok('the main number comes first, then the second, the alternate, the mobile, the secondary',
    phoneOf({ phone: '513-555-0101', mobilePhone: '513-555-0107' }) === '513-555-0101'
    && phoneOf({ phone: ' ', phone2: '513-555-0102', altPhone: '513-555-0103' }) === '513-555-0102'
    && phoneOf({ altPhone: '513-555-0103', mobilePhone: '513-555-0107' }) === '513-555-0103'
    && phoneOf({ mobilePhone: '513-555-0107', secondaryPhone: '513-555-0108' }) === '513-555-0107'
    && phoneOf({ secondaryPhone: '513-555-0108' }) === '513-555-0108');
  ok('nothing, or something that is not text, gives an empty string', phoneOf({}) === '' && phoneOf(null) === '' && phoneOf({ phone: 5135550101, mobilePhone: null }) === '');
  const mobileOnly = { id: 'L7', firstName: 'Mara', lastName: 'Lowe', email: 'mara@example.test', phone: '', mobilePhone: '513-555-0107' };
  ok('Assign carries that number onto the estimate', same(carryContact({}, mobileOnly), { customerEmail: 'mara@example.test', customerPhone: '513-555-0107' }));
  ok('a blank phone on the estimate takes it when the estimate is saved', contactPlan({ email: 'mara@example.test', phone: '' }, mobileOnly, {}).take.phone === '513-555-0107');
  ok('the same number typed again is already on the record: no write, no question',
    same(contactPlan({ email: 'mara@example.test', phone: '(513) 555-0107' }, mobileOnly, { phone: true }), { take: {}, fill: {}, askFill: {}, askReplace: {}, blocked: {} }));
  // D2: a customer who has a number, wherever it is kept, has one. A different number typed is ASKED
  // about, never saved as the main one without a question (2026-12-14, repair A2).
  const leadPatch = fn('leadPatch');
  const typedNew = { email: 'mara@example.test', phone: '513-555-0190' };
  const asked = contactPlan(typedNew, mobileOnly, { phone: true });
  ok('a different number typed, the only one under mobilePhone: ASKED with the record\'s number and the typed one, even when it was typed now',
    same(asked.askReplace, { phone: { from: '513-555-0107', to: '513-555-0190' } }) && same(asked.fill, {}) && same(asked.askFill, {}) && same(asked.blocked, {}), asked);
  ok('…the same when it came with the stored estimate (not typed now)', same(contactPlan(typedNew, mobileOnly, { phone: false }).askReplace, { phone: { from: '513-555-0107', to: '513-555-0190' } })
    && same(contactPlan(typedNew, mobileOnly, { phone: false }).askFill, {}));
  [['phone2', '513-555-0102'], ['altPhone', '513-555-0103'], ['secondaryPhone', '513-555-0108']].forEach(([k, v]) => {
    const c = Object.assign({ id: 'L8', firstName: 'Mara', lastName: 'Lowe', email: 'mara@example.test', phone: '' }, { [k]: v });
    const pl = contactPlan(typedNew, c, { phone: true });
    ok('the only number under ' + k + ': asked, not filled', same(pl.askReplace, { phone: { from: v, to: '513-555-0190' } }) && same(pl.fill, {}) && same(pl.askFill, {}), pl);
  });
  ok('a customer with NO number under any key is still just filled (typed now) or asked to save (not typed now)',
    same(contactPlan(typedNew, { id: 'N', firstName: 'Nia', email: 'mara@example.test', phone: ' ', mobilePhone: '' }, { phone: true }).fill, { phone: '513-555-0190' })
    && same(contactPlan(typedNew, { id: 'N', firstName: 'Nia', email: 'mara@example.test' }, { phone: false }).askFill, { phone: '513-555-0190' }));
  // Both second places are full but the main one is empty: the old number stays where it is, so nothing is blocked.
  const twoKept = { id: 'Q', firstName: 'Quin', email: 'quin@example.test', phone: '', phone2: '513-555-0166', altPhone: '513-555-0177' };
  const asked2 = contactPlan({ phone: '513-555-0190' }, twoKept, { phone: true });
  ok('two numbers kept under other keys and an empty main one: asked, not blocked (nothing needs to move)', same(asked2.askReplace, { phone: { from: '513-555-0166', to: '513-555-0190' } }) && same(asked2.blocked, {}), asked2);
  // The write after "Update customer": the typed number is the main one, the old one stays where it is.
  const kept = leadPatch({ phone: '513-555-0190' }, mobileOnly);
  ok('Update customer: the typed number becomes the main one; the number under mobilePhone is not touched, moved or duplicated',
    same(kept.set, { phone: '513-555-0190', phoneDigits: '5135550190' }) && same(kept.blocked, []), kept);
  ok('…also for a customer whose only numbers are under phone2 and altPhone (no key written over them)', same(leadPatch({ phone: '513-555-0190' }, twoKept).set, { phone: '513-555-0190', phoneDigits: '5135550190' })
    && same(leadPatch({ phone: '513-555-0190' }, twoKept).blocked, []));

  // D4 (review 2026-12-14): the email side of the same rule. A2 made a customer whose only email is a second email count as "having an
  // email", but a blank estimate email took only c.email and Assign carried only c.email, so the estimate stayed blank and a send needed it
  // typed again. The phone side above falls back through phoneOf; the email side now falls back through emailOn.
  const altOnly = { id: 'N', firstName: 'Nell', lastName: 'Oak', email: '', altEmails: ['Nell.Work@example.test'], phone: '513-555-0107' };
  ok('D4: a blank email on the estimate takes the customer\'s only email, a second email, as it is stored', contactPlan({ email: '', phone: '' }, altOnly, {}).take.email === 'Nell.Work@example.test', contactPlan({ email: '' }, altOnly, {}));
  ok('D4: Assign carries that second email onto the estimate (and the phone, as before)', same(carryContact({}, altOnly), { customerEmail: 'Nell.Work@example.test', customerPhone: '513-555-0107' }), carryContact({}, altOnly));
  ok('D4: the first usable second email is the one taken (text that is not an email is skipped)', contactPlan({ email: '' }, { id: 'T', email: '', altEmails: ['n/a', 'First.Alt@example.test', 'second.alt@example.test'] }, {}).take.email === 'First.Alt@example.test'
    && carryContact({}, { id: 'T', email: '', altEmails: ['n/a', 'First.Alt@example.test'] }).customerEmail === 'First.Alt@example.test');
  ok('D4: the main email still wins when there is one', contactPlan({ email: '' }, { id: 'T', email: 'Main@example.test', altEmails: ['first.alt@example.test'] }, {}).take.email === 'Main@example.test'
    && carryContact({}, { id: 'T', email: 'Main@example.test', altEmails: ['first.alt@example.test'] }).customerEmail === 'Main@example.test');
  ok('D4: a customer with no email under any key gives nothing to take or carry', same(contactPlan({ email: '' }, { id: 'J', email: '', altEmails: ['n/a'] }, {}).take, {}) && carryContact({}, { id: 'J', email: '', altEmails: ['n/a'] }).customerEmail === '');
  ok('D4: an estimate moved from another customer keeps nothing of the first one\'s email when the new customer has none', carryContact({ leadId: 'L1', customerEmail: 'devon@example.test' }, { id: 'J', email: '', altEmails: [] }).customerEmail === '');

  // D5 (review 2026-12-14): a customer whose only number is the match key. phoneDigits is stamped from the main phone by the customer
  // form, but an import or an old record can hold it with no phone text, and the key is how inbound texts and calls find the customer.
  // phoneOf now falls back to it (formatted for display only), so contactPlan ASKS about a different number; and leadPatch never
  // rewrites phoneDigits while the number it holds stays on the record under another key (the old one is kept as an alternate).
  // E1 (2026-12-14, owner decision: re-stamp): that last rule holds only for a customer who HAS a main phone. While the main phone is
  // EMPTY, phoneDigits is the main number's match key and follows the new main number (inbound calls and texts find the customer by it);
  // the old number is kept as the second number (or is already kept under its own key), and no number is written twice.
  const digitsOnly = { id: 'P', firstName: 'Pia', lastName: 'Marsh', email: 'pia@example.test', phone: '', phoneDigits: '5135550107' };
  ok('D5: a phoneDigits-only customer has a number: phoneOf gives it formatted for display', phoneOf(digitsOnly) === '(513) 555-0107' && phoneOf({ phoneDigits: '15135550107' }) === '(513) 555-0107', [phoneOf(digitsOnly), phoneOf({ phoneDigits: '15135550107' })]);
  ok('D5: any stored text under another key comes first, and the main phone first of all', phoneOf({ phoneDigits: '5135550107', mobilePhone: '513-555-0108' }) === '513-555-0108'
    && phoneOf({ phone: '513-555-0101', phoneDigits: '5135550107' }) === '513-555-0101');
  ok('D5: a phoneDigits that is not a full number is not a number', phoneOf({ phoneDigits: '5550101' }) === '' && phoneOf({ phoneDigits: '' }) === '' && phoneOf({ phoneDigits: null }) === '' && phoneOf({ phoneDigits: 5135550107 }) === '(513) 555-0107');
  ok('D5: a blank phone on the estimate takes it', contactPlan({ email: 'pia@example.test', phone: '' }, digitsOnly, {}).take.phone === '(513) 555-0107');
  const askD = contactPlan({ phone: '513-555-0190' }, digitsOnly, { phone: true });
  ok('D5: a different number typed is ASKED about (even when typed now), with the number on record as shown; never filled in silence',
    same(askD.askReplace, { phone: { from: '(513) 555-0107', to: '513-555-0190' } }) && same(askD.fill, {}) && same(askD.askFill, {}) && same(askD.blocked, {}), askD);
  ok('D5: the same number typed again is already on the record: no write, no question', same(contactPlan({ email: 'pia@example.test', phone: '(513) 555-0107' }, digitsOnly, { phone: true }), { take: {}, fill: {}, askFill: {}, askReplace: {}, blocked: {} }));
  ok('D5: a customer with a short or empty phoneDigits and nothing else is still just filled (typed now) or asked to save',
    same(contactPlan({ phone: '513-555-0190' }, { id: 'N', phone: '', phoneDigits: '5550101' }, { phone: true }).fill, { phone: '513-555-0190' })
    && same(contactPlan({ phone: '513-555-0190' }, { id: 'N', phone: '', phoneDigits: '' }, { phone: false }).askFill, { phone: '513-555-0190' }));
  // Update customer: the typed number is the main one; the old one, which exists only as the key, is kept as an alternate and the key follows the new main number (E1: flipped from "the key is not rewritten").
  const upd = leadPatch({ phone: '513-555-0190' }, digitsOnly);
  ok('D5/E1: Update customer on a phoneDigits-only customer: the old number is kept as altPhone and phoneDigits is RESTAMPED to the new main number', same(upd.set, { phone: '513-555-0190', phoneDigits: '5135550190', altPhone: '(513) 555-0107' }) && same(upd.blocked, []), upd);
  ok('D5/E1: …in the second place when the first is taken', same(leadPatch({ phone: '513-555-0190' }, Object.assign({}, digitsOnly, { altPhone: '513-555-0111' })).set, { phone: '513-555-0190', phoneDigits: '5135550190', phone2: '(513) 555-0107' }));
  const full = Object.assign({}, digitsOnly, { altPhone: '513-555-0111', phone2: '513-555-0122' });
  ok('D5: …and when both places hold other numbers the old one would be lost: blocked, nothing written, and contactPlan says so',
    same(leadPatch({ phone: '513-555-0190' }, full).set, {}) && same(leadPatch({ phone: '513-555-0190' }, full).blocked, ['phone'])
    && same(contactPlan({ phone: '513-555-0190' }, full, { phone: true }).blocked, { phone: { from: '(513) 555-0107', to: '513-555-0190' } }) && same(contactPlan({ phone: '513-555-0190' }, full, { phone: true }).askReplace, {}));
  // The mobile mirror: phone empty, the only number under mobilePhone, phoneDigits mirrors it.
  const mirror = { id: 'Q', firstName: 'Mara', lastName: 'Lowe', phone: '', mobilePhone: '513-555-0107', phoneDigits: '5135550107' };
  ok('D5/E1: a mobile-mirror customer: Update customer writes the new main number and restamps phoneDigits to it; the old number stays under mobilePhone, written once and not copied (E1: flipped from "leaves phoneDigits")', same(leadPatch({ phone: '513-555-0190' }, mirror).set, { phone: '513-555-0190', phoneDigits: '5135550190' }) && same(leadPatch({ phone: '513-555-0190' }, mirror).blocked, []), leadPatch({ phone: '513-555-0190' }, mirror));
  ok('D5: …and a main number that differs from the key\'s number: the old main goes to altPhone, the key (the mobile number) stays', same(leadPatch({ phone: '513-555-0190' }, { id: 'R', phone: '513-555-0101', mobilePhone: '513-555-0107', phoneDigits: '5135550107' }).set, { phone: '513-555-0190', altPhone: '513-555-0101' }));
  // Controls: the ordinary customer (the key mirrors the main number) and a stale key behave as before.
  ok('D5 (control): the ordinary customer: the key follows the new main number and the old one goes to altPhone', same(leadPatch({ phone: '513-555-0190' }, { id: 'S', phone: '(513) 555-0101', phoneDigits: '5135550101' }).set, { phone: '513-555-0190', phoneDigits: '5135550190', altPhone: '(513) 555-0101' }));
  ok('D5 (control): the key mirrors the main number and that number is also a second number: only the main one changes, the key follows', same(leadPatch({ phone: '513-555-0190' }, { id: 'S', phone: '(513) 555-0101', altPhone: '513-555-0101', phoneDigits: '5135550101' }).set, { phone: '513-555-0190', phoneDigits: '5135550190' }));
  ok('D5 (control): a key that matches no number on the record (and a main number exists) is stale: rewritten as before', same(leadPatch({ phone: '513-555-0190' }, { id: 'S', phone: '(513) 555-0101', phoneDigits: '5135559999' }).set, { phone: '513-555-0190', phoneDigits: '5135550190', altPhone: '(513) 555-0101' }));
  ok('D5: Assign carries the phoneDigits-only number onto the estimate, formatted', same(carryContact({}, digitsOnly), { customerEmail: 'pia@example.test', customerPhone: '(513) 555-0107' }), carryContact({}, digitsOnly));
  // E1 (2026-12-14): leadPatch is idempotent. With the main phone empty and the typed number the very number the key holds (or already
  // kept under another key), it must not write that number a second time as altPhone / phone2, in any way the number is written.
  const nd10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);
  const twice = (set) => { const got = ['phone', 'altPhone', 'phone2'].filter((k) => set[k]).map((k) => nd10(set[k])); return got.length !== new Set(got).size; };
  const probe = leadPatch({ phone: '(513) 555-0107' }, { phone: '', phoneDigits: '5135550107' });
  ok('E1: the typed number IS the key of a phone-less customer: phone and its key are written, the number is not also written as altPhone or phone2',
    same(probe.set, { phone: '(513) 555-0107', phoneDigits: '5135550107' }) && !('altPhone' in probe.set) && !('phone2' in probe.set) && same(probe.blocked, []), probe);
  ['513.555.0107', '+1 513 555 0107', '5135550107', '1-513-555-0107'].forEach((typedAs) => {
    const pr = leadPatch({ phone: typedAs }, { phone: '', phoneDigits: '5135550107' });
    ok('E1: …typed as "' + typedAs + '": still once', !twice(pr.set) && !('altPhone' in pr.set) && !('phone2' in pr.set) && pr.set.phoneDigits === '5135550107', pr);
  });
  const keptAlt = leadPatch({ phone: '513-555-0107' }, { phone: '', phoneDigits: '5135550107', altPhone: '(513) 555-0107' });
  ok('E1: …the key\'s number already kept as altPhone: nothing added to a second place', same(keptAlt.set, { phone: '513-555-0107', phoneDigits: '5135550107' }), keptAlt);
  // Mutation check (2026-12-14). Idempotence for a customer who HAS a main number: the typed number is that very number written another
  // way ("compares text" would rewrite the main phone and its key): nothing at all is written, with or without a second number on record.
  ['513.555.0107', '+1 513 555 0107', '5135550107', '1-513-555-0107'].forEach((typedAs) => {
    const own = leadPatch({ phone: typedAs }, { phone: '(513) 555-0107', phoneDigits: '5135550107' });
    const ownAlt = leadPatch({ phone: typedAs }, { phone: '(513) 555-0107', phoneDigits: '5135550107', altPhone: '513-555-0111' });
    ok('E1: the typed number is the main number already on the record, written another way ("' + typedAs + '"): nothing is written', same(own.set, {}) && same(own.blocked, []) && same(ownAlt.set, {}) && same(ownAlt.blocked, []), [own, ownAlt]);
  });
  // Mutation check (2026-12-14). E1 changed only the phone-EMPTY case. A main phone that is not a whole number (an import with no area
  // code) is still the customer's main phone text, the very text numberToKeep keeps as a second number, so the rule for a customer who
  // HAS a main number holds: the key belongs to the mobile number that stays on the record, so it is not rewritten.
  const partMain = leadPatch({ phone: '513-555-0190' }, { phone: '555-0107', mobilePhone: '513-555-0199', phoneDigits: '5135550199' });
  ok('E1: a main phone that is only part of a number still counts as a main phone: kept as a second number, and the key (the mobile number\'s) is not rewritten',
    same(partMain.set, { phone: '513-555-0190', altPhone: '555-0107' }) && same(partMain.blocked, []), partMain);
  // Every typed number against every shape of a phone-less record: no number is ever written under two keys by one patch, the second places
  // never take the new main number, and the key is the new main number's.
  const shapes = [
    { id: 'z1', phone: '', phoneDigits: '5135550107' },
    { id: 'z2', phone: '', phoneDigits: '5135550107', altPhone: '513-555-0111' },
    { id: 'z3', phone: '', phoneDigits: '5135550107', altPhone: '513-555-0107' },
    { id: 'z4', phone: '', phoneDigits: '5135550107', mobilePhone: '513-555-0107' },
    { id: 'z5', phone: '', phoneDigits: '5135550107', phone2: '513-555-0107', altPhone: '513-555-0111' },
    { id: 'z6', phone: '', phoneDigits: '5135550107', secondaryPhone: '513-555-0107', altPhone: '513-555-0111', phone2: '513-555-0122' },
    { id: 'z7', phone: '', mobilePhone: '513-555-0107' },
    { id: 'z8', phone: '', phoneDigits: '5550107' }
  ];
  const typedAll = ['513-555-0107', '513-555-0111', '513-555-0122', '513-555-0190'];
  const idem = [];
  shapes.forEach((sh) => typedAll.forEach((t) => {
    const pr = leadPatch({ phone: t }, sh), s = pr.set;
    if (pr.blocked.length) return;
    if (twice(s)) idem.push([sh.id, t, 'a number twice in one patch', s]);
    ['altPhone', 'phone2'].forEach((k) => { if (k in s && nd10(s[k]) === nd10(t)) idem.push([sh.id, t, k + ' is the new main number', s]); });
    ['altPhone', 'phone2'].forEach((k) => { if (k in s && s[k] === sh[k]) idem.push([sh.id, t, k + ' rewritten with the value it has', s]); });
    if (s.phoneDigits !== nd10(t)) idem.push([sh.id, t, 'the key is not the new main number', s]);
  }));
  ok('E1: sweep (8 phone-less shapes x 4 typed numbers): no number twice in one patch, no second place takes the new main number, no second place rewritten, the key follows', idem.length === 0, idem.slice(0, 3));
  // Four updates in a row on a customer whose only number is the key. The key follows the newest number each time; each old number is
  // kept once (altPhone, then phone2) and then found where it already is; no number is ever written twice.
  let rec = digitsOnly;
  const update = (typedNow) => { const pr = leadPatch({ phone: typedNow }, rec); rec = Object.assign({}, rec, pr.set); return pr; };
  const heldCount = (digits) => ['altPhone', 'phone2'].filter((k) => nd10(rec[k]) === digits).length;
  const u1 = update('(513) 555-0191');
  ok('E1 update 1: the key follows 0191, the old number (it was only the key) is kept as altPhone', same(u1.set, { phone: '(513) 555-0191', phoneDigits: '5135550191', altPhone: '(513) 555-0107' }) && same(u1.blocked, []), u1);
  const u2 = update('513-555-0107');
  ok('E1 update 2: back to 0107: the key follows, the old main 0191 goes to phone2, altPhone is not touched', same(u2.set, { phone: '513-555-0107', phoneDigits: '5135550107', phone2: '(513) 555-0191' }) && same(u2.blocked, []), u2);
  const u3 = update('513-555-0191');
  ok('E1 update 3: 0191 again: the key follows; 0107 is already kept, so nothing is added to a second place', same(u3.set, { phone: '513-555-0191', phoneDigits: '5135550191' }) && same(u3.blocked, []), u3);
  const u4 = update('(513) 555-0107');
  ok('E1 update 4: 0107 again: the key follows; 0191 is already kept, so nothing is added to a second place', same(u4.set, { phone: '(513) 555-0107', phoneDigits: '5135550107' }) && same(u4.blocked, []), u4);
  ok('E1 after four updates: the key is the newest main number and each old number sits in a second place once',
    rec.phoneDigits === nd10(rec.phone) && nd10(rec.phone) === '5135550107' && heldCount('5135550107') === 1 && heldCount('5135550191') === 1 && [u1, u2, u3, u4].every((u) => !twice(u.set)), rec);
  // Two fresh numbers in a row use both second places; a third would drop one, so it is blocked and writes nothing (unchanged rule).
  rec = digitsOnly;
  const f1 = update('513-555-0191'), f2 = update('513-555-0192'), f3 = update('513-555-0193');
  ok('E1: two new numbers in a row: the key follows each, 0107 then 0191 are kept once (altPhone, phone2); the third is blocked and writes nothing',
    same(f1.set, { phone: '513-555-0191', phoneDigits: '5135550191', altPhone: '(513) 555-0107' }) && same(f2.set, { phone: '513-555-0192', phoneDigits: '5135550192', phone2: '513-555-0191' })
    && same(f3.set, {}) && same(f3.blocked, ['phone']) && rec.phoneDigits === '5135550192' && rec.phone === '513-555-0192', [f1, f2, f3]);
  // Mutation check (2026-12-14): the number the key holds may be kept as text under ANY of the four other keys, and under each it is
  // "already kept": Update customer writes the new main number and its key (no second copy of the old number),
  // and with both alternate places full it is NOT blocked, because nothing would be dropped.
  ['phone2', 'altPhone', 'mobilePhone', 'secondaryPhone'].forEach((k) => {
    const held = { id: 'H', firstName: 'Hal', lastName: 'Reed', phone: '', phoneDigits: '5135550107' };
    held[k] = '513-555-0107';
    const hp = leadPatch({ phone: '513-555-0190' }, held);
    const hc = contactPlan({ phone: '513-555-0190' }, held, { phone: true });
    ok('D5/E1: the key\'s number is also kept under ' + k + ': it is asked about as that text, and Update customer writes the new main number and its key (the old number is not copied: it is already kept)', same(hp.set, { phone: '513-555-0190', phoneDigits: '5135550190' }) && same(hp.blocked, [])
      && same(hc.askReplace, { phone: { from: '513-555-0107', to: '513-555-0190' } }) && same(hc.blocked, {}), [hp, hc]);
    if (k === 'mobilePhone' || k === 'secondaryPhone') {
      const crowded = Object.assign({}, held, { altPhone: '513-555-0111', phone2: '513-555-0122' });
      ok('D5/E1: …and with altPhone and phone2 both taken by other numbers, the number under ' + k + ' needs no place: not blocked', same(leadPatch({ phone: '513-555-0190' }, crowded).set, { phone: '513-555-0190', phoneDigits: '5135550190' }) && same(leadPatch({ phone: '513-555-0190' }, crowded).blocked, [])
        && same(contactPlan({ phone: '513-555-0190' }, crowded, { phone: true }).blocked, {}), [leadPatch({ phone: '513-555-0190' }, crowded), contactPlan({ phone: '513-555-0190' }, crowded, { phone: true })]);
    }
  });
});

section('M. a customer whose only email is a second email (A2)', () => {
  const contactPlan = fn('contactPlan'), leadPatch = fn('leadPatch');
  const altOnly = { id: 'N', firstName: 'Nell', lastName: 'Oak', email: '', altEmails: ['Nell.Work@example.test'] };
  const typed = { email: 'nell.home@example.test' };
  const pl = contactPlan(typed, altOnly, { email: true });
  ok('a different email typed, the customer\'s only email a second email: ASKED with that email, even when typed now',
    same(pl.askReplace, { email: { from: 'Nell.Work@example.test', to: 'nell.home@example.test' } }) && same(pl.fill, {}) && same(pl.askFill, {}), pl);
  ok('…the same when it came with the stored estimate', same(contactPlan(typed, altOnly, { email: false }).askReplace, { email: { from: 'Nell.Work@example.test', to: 'nell.home@example.test' } })
    && same(contactPlan(typed, altOnly, { email: false }).askFill, {}));
  ok('the same second email typed again is already on the record: no question', same(contactPlan({ email: 'nell.work@example.test' }, altOnly, { email: true }), { take: {}, fill: {}, askFill: {}, askReplace: {}, blocked: {} }));
  ok('text under altEmails that is not an email does not count as having one: filled, not asked',
    same(contactPlan(typed, { id: 'J', email: '', altEmails: ['n/a'] }, { email: true }).fill, { email: 'nell.home@example.test' }));
  // Mutation check (2026-12-14): the email asked about is the FIRST usable second email, not the last, and text that is not an email is skipped.
  const twoAlt = { id: 'T', firstName: 'Tess', lastName: 'Pine', email: '', altEmails: ['n/a', 'First.Alt@example.test', 'second.alt@example.test'] };
  ok('two second emails (the first is not an email): the one asked about is the first usable one, as typed',
    same(contactPlan(typed, twoAlt, { email: true }).askReplace, { email: { from: 'First.Alt@example.test', to: 'nell.home@example.test' } }) && same(contactPlan(typed, twoAlt, { email: true }).fill, {}), contactPlan(typed, twoAlt, { email: true }));
  ok('a main email on record is the one asked about, even when second emails exist',
    same(contactPlan(typed, { id: 'T', email: 'Main@example.test', altEmails: ['first.alt@example.test'] }, { email: true }).askReplace, { email: { from: 'Main@example.test', to: 'nell.home@example.test' } }));
  // E2 (2026-12-14): the builder fills its Email box through emailOn, as it fills the phone through phoneOf.
  const emailOn = fn('emailOn');
  ok('emailOn: the main email, as stored, wins over any second email', emailOn({ email: ' Main@Example.test ', altEmails: ['alt@example.test'] }) === 'Main@Example.test');
  ok('emailOn: no main email: the first usable second email, as stored (text that is not an email is skipped)', emailOn(altOnly) === 'Nell.Work@example.test' && emailOn({ email: '', altEmails: ['n/a', '', 'First.Alt@example.test', 'second@example.test'] }) === 'First.Alt@example.test');
  // Mutation check (2026-12-14): a blank main email is no main email (the second one is used), and a second email comes back trimmed, as the main one does.
  ok('emailOn: a blank (whitespace-only) main email falls through to the first usable second email', emailOn({ email: '  ', altEmails: ['n/a', 'Ann.Alt@example.test'] }) === 'Ann.Alt@example.test');
  ok('emailOn: a second email stored with spaces around it comes back without them', emailOn({ email: '', altEmails: ['  Pad.Alt@example.test  '] }) === 'Pad.Alt@example.test');
  ok('emailOn: nothing usable under any key is ""', emailOn({}) === '' && emailOn({ email: '  ', altEmails: ['n/a', ' '] }) === '' && emailOn({ email: null, altEmails: 'x@example.test' }) === '' && emailOn({ email: 'x@example.test' }) === 'x@example.test');
  // F8 (final fixes 2026-12-14): a main email that is not an email (a stray "bad@") must not hide a second email that is one, and must not
  // be copied back into the box after the rep clears it (the "fix it or clear it" refusal would then have no way out).
  const rayBoth = { id: 'R', firstName: 'Ray', lastName: 'Twomail', email: 'bad@', altEmails: ['n/a', 'ray.alt@example.test', 'second.alt@example.test'] };
  const rayOnly = { id: 'Q', firstName: 'Quin', lastName: 'Onlybad', email: ' n/a@ ', altEmails: ['x', ''] };
  ok('F8 emailOn: a main email that fails the check gives way to the first second email that passes', emailOn(rayBoth) === 'ray.alt@example.test', emailOn(rayBoth));
  ok('F8 emailOn: a main email that fails is still the answer when no second email passes (the rep sees what is on record), trimmed', emailOn(rayOnly) === 'n/a@' && emailOn({ email: 'bad@', altEmails: [] }) === 'bad@' && emailOn({ email: 'bad@' }) === 'bad@', [emailOn(rayOnly), emailOn({ email: 'bad@', altEmails: [] })]);
  ok('F8 emailOn: a good main email still wins over a good second one, and over a bad one', emailOn({ email: 'main@example.test', altEmails: ['ray.alt@example.test'] }) === 'main@example.test' && emailOn({ email: 'main@example.test', altEmails: ['bad@'] }) === 'main@example.test');
  ok('F8 emailOn: a blank main email and no good second email is still ""', emailOn({ email: '', altEmails: ['bad@'] }) === '' && emailOn({ email: '   ', altEmails: [] }) === '');
  ok('F8 a blank email on the estimate takes the good second email when the main one is malformed', contactPlan({ email: '' }, rayBoth, {}).take.email === 'ray.alt@example.test', contactPlan({ email: '' }, rayBoth, {}).take);
  ok('F8 a blank email on the estimate takes NOTHING when every email on record is malformed (so a cleared box stays cleared)', same(contactPlan({ email: '' }, rayOnly, {}).take, {}) && same(contactPlan({ email: '', phone: '' }, { id: 'Q', email: 'bad@' }, {}).take, {}), [contactPlan({ email: '' }, rayOnly, {}).take]);
  ok('F8 Assign carries the good second email, not the malformed main one', fn('carryContact')({}, rayBoth).customerEmail === 'ray.alt@example.test', fn('carryContact')({}, rayBoth));
  ok('F8 a typed email is compared with the good second email on record: the same one is no question, a different one is asked about against it',
    same(contactPlan({ email: 'Ray.Alt@example.test' }, rayBoth, { email: true }).askReplace, {}) && same(contactPlan({ email: 'ray.home@example.test' }, rayBoth, { email: true }).askReplace, { email: { from: 'ray.alt@example.test', to: 'ray.home@example.test' } }), contactPlan({ email: 'ray.home@example.test' }, rayBoth, { email: true }));
  const kept = leadPatch({ email: 'nell.home@example.test' }, altOnly);
  ok('Update customer: the typed email is the main one, the second email stays where it is and nothing is added twice',
    same(kept.set, { email: 'nell.home@example.test' }) && same(kept.altEmailsAdd, []) && same(kept.altEmailsAll, ['Nell.Work@example.test']), kept);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
