/**
 * functions/customer-match-logic.js — THE "is this customer already in the CRM?"
 * rule (Jo, 2026-12-15). Pure: no Firestore, no logger. The I/O half is
 * functions/customer-match.js; every path that adds a customer goes through it
 * (Thumbtack and website forms via lead-bridge.js, Thursday calls, Cal.com
 * bookings, payment backfill, CSV import, Add Lead, the Thumbtack backfill).
 *
 * WHY: since 2026-10-03 the Thumbtack bridge only compared the 10-digit phone,
 * and many stored phones are Thumbtack's masked 669 numbers, so the same
 * homeowner got a second record whenever the number changed. The other paths
 * each had their own partial check (same house number + same first street
 * word, so "Russel" and "Russell" missed; street + name; browser-only).
 *
 * Signals, strongest first:
 *   - email (lower-cased; relay and no-reply addresses ignored);
 *   - a real phone, main or alternate (a Thumbtack 669 proxy number only
 *     corroborates: on its own it is "possible", with a matching first name
 *     it is "strong");
 *   - the street address: house number + street name, punctuation ignored,
 *     St/Street, Ave/Avenue and the other suffixes treated as one, unit and
 *     city/state/ZIP dropped, and a near spelling of the street name allowed
 *     (one letter off, two on long names);
 *   - full name + ZIP, used only when either record has no street.
 *
 * Outcome (decide): 'attach' — one strong match, add the request to it and
 * create nothing; 'review' — a possible match, or more than one strong one
 * (never guess which); 'create' — nothing close.
 */
'use strict';

const STREET_SUFFIX = {
  street: 'st', st: 'st', str: 'st', avenue: 'ave', ave: 'ave', av: 'ave', avn: 'ave',
  road: 'rd', rd: 'rd', drive: 'dr', dr: 'dr', drv: 'dr', lane: 'ln', ln: 'ln',
  court: 'ct', ct: 'ct', crt: 'ct', circle: 'cir', cir: 'cir', boulevard: 'blvd',
  blvd: 'blvd', place: 'pl', pl: 'pl', parkway: 'pkwy', pkwy: 'pkwy', way: 'way',
  terrace: 'ter', ter: 'ter', trail: 'trl', trl: 'trl', tr: 'trl', pike: 'pike',
  highway: 'hwy', hwy: 'hwy', square: 'sq', sq: 'sq', row: 'row', run: 'run',
  point: 'pt', pt: 'pt', cove: 'cv', cv: 'cv', crossing: 'xing', xing: 'xing',
  ridge: 'rdg', rdg: 'rdg', hollow: 'holw', holw: 'holw', loop: 'loop', alley: 'aly',
};
const DIRECTIONS = {
  north: 'n', south: 's', east: 'e', west: 'w', n: 'n', s: 's', e: 'e', w: 'w',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw', ne: 'ne', nw: 'nw', se: 'se', sw: 'sw',
};
const UNIT_WORDS = /^(apt|apartment|unit|suite|ste|lot|bldg|building|fl|floor|rm|room)$/;
// The folded forms (addressWords) of a street suffix or a direction.
const TAIL_WORDS = new Set(Object.values(STREET_SUFFIX).concat(Object.values(DIRECTIONS)));
const US_STATES = new Set('al ak az ar ca co ct dc de fl ga hi ia id il in ks ky la ma md me mi mn mo ms mt nc nd ne nh nj nm nv ny oh ok or pa ri sc sd tn tx ut va vt wa wi wv wy'.split(' '));

// Phone fields a lead can carry. alternatePhones may be an array.
const PHONE_FIELDS = ['phone', 'phoneDigits', 'altPhone', 'altPhoneDigits', 'phone2', 'secondaryPhone', 'mobilePhone', 'cellPhone', 'homePhone', 'workPhone'];

function str(v) { return v == null ? '' : String(v); }

function phone10(v) {
  const d = str(v).replace(/\D/g, '');
  if (d.length === 11 && d.charAt(0) === '1') return d.slice(1);
  return d.length === 10 ? d : '';
}

function isThumbtackRecord(rec) {
  const r = rec || {};
  return /thumbtack/i.test(str(r.source)) || r.publicLeadCollection === 'thumbtack_leads' || r.thumbtack === true;
}

// Thumbtack relays calls through masked 669 numbers. Same rule as
// thursday-logic.js isProxyLead and dup-review.js _isProxy, widened to the
// probe side: a 669 number on a Thumbtack record is not the homeowner's own.
function isProxyPhone(digits, rec) {
  return digits.length === 10 && digits.slice(0, 3) === '669' && isThumbtackRecord(rec);
}

/** Every 10-digit phone on a record → [{ digits, proxy }], de-duplicated. */
function phonesOf(rec) {
  const r = rec || {};
  const seen = new Set();
  const out = [];
  const add = (v) => {
    const d = phone10(v);
    if (!d || seen.has(d)) return;
    seen.add(d);
    out.push({ digits: d, proxy: isProxyPhone(d, r) });
  };
  PHONE_FIELDS.forEach((f) => add(r[f]));
  if (Array.isArray(r.alternatePhones)) r.alternatePhones.forEach(add);
  return out;
}

function normEmail(v) {
  const e = str(v).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e)) return '';
  // Marketplace relay boxes and no-reply senders are shared by many people.
  if (/(^|[.@])(no-?reply|donotreply|do-not-reply)\b/.test(e) || /thumbtack\.com$|angi\.com$|homeadvisor\.com$|example\.(com|org)$/.test(e)) return '';
  return e;
}

function normName(v) {
  return str(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z\s'-]/g, ' ').replace(/['-]/g, '').replace(/\s+/g, ' ').trim();
}

/** { first, last } — last may be one letter (Thumbtack's "Halina N."). */
function nameOf(rec) {
  const r = rec || {};
  let first = normName(r.firstName).split(' ')[0] || '';
  let last = normName(r.lastName).split(' ').filter((p) => !/^(jr|sr|ii|iii|iv)$/.test(p)).pop() || '';
  if (!first && !last) {
    const parts = normName(r.name || r.customerName || r.fullName).split(' ')
      .filter((p) => p && !/^(mr|mrs|ms|miss|dr|jr|sr|ii|iii|iv)$/.test(p));
    first = parts[0] || '';
    last = parts.length > 1 ? parts[parts.length - 1] : '';
  }
  return { first, last };
}

function addressText(rec) {
  const r = rec || {};
  return [r.address, r.street, r.city, r.state, r.zip].map(str).filter(Boolean).join(', ');
}

function zipOf(rec) {
  const r = rec || {};
  const direct = /\b(\d{5})(?:-\d{4})?\b/.exec(str(r.zip));
  if (direct) return direct[1];
  // The LAST 5-digit group: "1234 Main St, Mason, OH 45040" → 45040, and a
  // 5-digit house number at the front never wins over a real ZIP.
  const all = addressText(r).match(/\b\d{5}(?:-\d{4})?\b/g) || [];
  const head = /^\s*(\d{5})\b/.exec(str(r.address || r.street));
  const pick = all.filter((z, i) => !(i === 0 && head && z.slice(0, 5) === head[1] && all.length > 1)).pop();
  if (!pick) return '';
  // A lone 5-digit number that is the house number is not a ZIP.
  if (all.length === 1 && head && pick.slice(0, 5) === head[1]) return '';
  return pick.slice(0, 5);
}

/**
 * '1912 N. Russell Ave., Apt 2, Covington, KY 41011'
 *   → { number:'1912', name:'russell', suffix:'ave', dir:'n', key:'1912 n russell ave' }
 * null when there is no house number + street name (a city/ZIP-only
 * marketplace address is a service area, not a street).
 */
function parseStreet(addressOrRec) {
  const raw = typeof addressOrRec === 'object' && addressOrRec
    ? str(addressOrRec.address || addressOrRec.street)
    : str(addressOrRec);
  const head = raw.split(',')[0];
  const s = head.toLowerCase().replace(/[.#,;:]/g, ' ').replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  const m = /^(\d+)(?:\s*-\s*\d+)?\s*([a-z])?\s+(.+)$/.exec(s);
  if (!m) return null;
  const number = m[1] + (m[2] && !DIRECTIONS[m[2]] ? m[2] : '');
  let words = m[3].split(' ').filter(Boolean);
  if (m[2] && DIRECTIONS[m[2]]) words = [m[2]].concat(words);
  let dir = '';
  if (words.length > 1 && DIRECTIONS[words[0]]) { dir = DIRECTIONS[words[0]]; words = words.slice(1); }
  const nameParts = [];
  let suffix = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (UNIT_WORDS.test(w)) break;
    // A suffix ends the name, but only after at least one name word
    // ("Court St" keeps "court" as the name).
    if (STREET_SUFFIX[w] && nameParts.length) { suffix = STREET_SUFFIX[w]; break; }
    // No comma before the city: stop at a two-letter state + ZIP.
    if (/^\d{5}$/.test(w) || (/^[a-z]{2}$/.test(w) && /^\d{5}/.test(words[i + 1] || ''))) break;
    nameParts.push(w);
    if (nameParts.length >= 4) break;
  }
  if (!nameParts.length) return null;
  const name = nameParts.join(' ');
  return { number, name, suffix, dir, key: [number, dir, name, suffix].filter(Boolean).join(' ') };
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** 'exact' | 'fuzzy' | null. Same house number always required. */
function streetMatch(a, b) {
  if (!a || !b || a.number !== b.number) return null;
  if (a.dir && b.dir && a.dir !== b.dir) return null;
  if (a.suffix && b.suffix && a.suffix !== b.suffix) return null;
  if (a.name === b.name) return 'exact';
  const na = a.name.replace(/\s+/g, '');
  const nb = b.name.replace(/\s+/g, '');
  if (na === nb) return 'exact';
  const len = Math.min(na.length, nb.length);
  if (len < 4) return null;
  const allowed = len >= 8 ? 2 : 1;
  // Same first letter: "Russel"/"Russell" yes, "Main"/"Rain" no.
  if (na.charAt(0) !== nb.charAt(0)) return null;
  return levenshtein(na, nb) <= allowed ? 'fuzzy' : null;
}

/** The comparable form of a record. Cheap to build once per lead. */
function profileOf(rec) {
  const r = rec || {};
  const n = nameOf(r);
  return {
    id: r.id ? String(r.id) : '',
    emails: [normEmail(r.email), normEmail(r.altEmail), normEmail(r.email2)].filter((e, i, a) => e && a.indexOf(e) === i),
    phones: phonesOf(r),
    street: parseStreet(r),
    zip: zipOf(r),
    first: n.first,
    last: n.last,
    // An archived card is out of the board, kanban and search (managers archive
    // instead of delete), so a new request must not be filed on it where no rep
    // would see it: it never matches, like a deleted or merged-away card (Jo,
    // 2026-12-16). Strictly `true`, the way the board splits them.
    deleted: r.deleted === true || !!r.mergedInto || r.archived === true,
    createdMs: millis(r.createdAt),
  };
}

function millis(t) {
  if (!t) return Infinity;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  if (typeof t._seconds === 'number') return t._seconds * 1000;
  if (t instanceof Date) return t.getTime();
  const n = typeof t === 'number' ? t : Date.parse(t);
  return Number.isFinite(n) ? n : Infinity;
}

/**
 * Compare two profiles → { level: 'strong'|'possible'|null, reasons[] }.
 * reasons are short codes, never the values (they go into logs).
 */
function scoreMatch(p, c) {
  const reasons = [];
  if (!p || !c) return { level: null, reasons };

  const emailHit = p.emails.some((e) => c.emails.indexOf(e) !== -1);
  if (emailHit) reasons.push('email');

  let realPhone = false;
  let proxyPhone = false;
  for (const a of p.phones) {
    const b = c.phones.find((x) => x.digits === a.digits);
    if (!b) continue;
    if (a.proxy || b.proxy) proxyPhone = true; else realPhone = true;
  }
  if (realPhone) reasons.push('phone');
  else if (proxyPhone) reasons.push('proxy-phone');

  const firstHit = !!(p.first && c.first && (p.first === c.first ||
    (p.first.length >= 3 && c.first.length >= 3 && (p.first.indexOf(c.first) === 0 || c.first.indexOf(p.first) === 0))));
  const lastFull = p.last.length > 1 && c.last.length > 1;
  const lastHit = lastFull && p.last === c.last;
  const lastInitial = !lastHit && !!(p.last && c.last && (p.last.length === 1 || c.last.length === 1) && p.last.charAt(0) === c.last.charAt(0));
  const fullName = firstHit && lastHit;
  // Names that plainly disagree: both full last names given and different.
  const nameConflict = lastFull && !lastHit;
  if (firstHit) reasons.push('first-name');
  if (lastHit) reasons.push('last-name');
  else if (lastInitial) reasons.push('last-initial');

  const zipHit = !!(p.zip && c.zip && p.zip === c.zip);
  const zipConflict = !!(p.zip && c.zip && p.zip !== c.zip);
  if (zipHit) reasons.push('zip');

  const street = streetMatch(p.street, c.street);
  if (street === 'exact') reasons.push('street');
  else if (street === 'fuzzy') reasons.push('street-near');
  const eitherNoStreet = !p.street || !c.street;

  let level = null;
  if (emailHit || realPhone) level = 'strong';
  else if (proxyPhone && firstHit && !nameConflict) level = 'strong';
  else if (street === 'exact' && !zipConflict && !nameConflict && (zipHit || firstHit || lastHit)) level = 'strong';
  else if (street === 'fuzzy' && zipHit && (firstHit || lastHit) && !nameConflict) level = 'strong';
  else if (fullName && zipHit && eitherNoStreet) level = 'strong';
  else if (proxyPhone) level = 'possible';
  else if (street === 'exact' && !zipConflict) level = 'possible';
  else if (street === 'exact' && (firstHit || lastHit)) level = 'possible';
  else if (street === 'fuzzy' && !zipConflict && !nameConflict) level = 'possible';
  else if (fullName && !zipConflict && eitherNoStreet) level = 'possible';
  else if (firstHit && lastInitial && zipHit && eitherNoStreet) level = 'possible';
  return { level, reasons };
}

/**
 * probe: the new record (raw lead-shaped object). candidates: [{ id, ...lead }].
 * → { decision:'attach'|'review'|'create', leadId, candidateIds, reasons, strong, possible }
 * Deleted / merged-away / archived records never match. The probe's own id is skipped.
 */
function decide(probe, candidates, opts) {
  const o = opts || {};
  const p = profileOf(probe);
  const exclude = new Set([p.id].concat(o.excludeIds || []).filter(Boolean));
  const strong = [];
  const possible = [];
  for (const raw of candidates || []) {
    if (!raw || !raw.id || exclude.has(String(raw.id))) continue;
    const c = raw.__profile || profileOf(raw);
    if (c.deleted) continue;
    const s = scoreMatch(p, c);
    if (s.level === 'strong') strong.push({ id: c.id, reasons: s.reasons, createdMs: c.createdMs });
    else if (s.level === 'possible') possible.push({ id: c.id, reasons: s.reasons, createdMs: c.createdMs });
  }
  const byAge = (a, b) => a.createdMs - b.createdMs;
  strong.sort(byAge);
  possible.sort(byAge);
  const strip = (x) => ({ id: x.id, reasons: x.reasons });
  if (strong.length === 1) {
    return { decision: 'attach', leadId: strong[0].id, candidateIds: [strong[0].id], reasons: strong[0].reasons, strong: strong.map(strip), possible: possible.map(strip) };
  }
  if (strong.length > 1 || possible.length) {
    const all = strong.concat(possible).slice(0, 10);
    const why = [];
    all.forEach((x) => x.reasons.forEach((r) => { if (why.indexOf(r) === -1) why.push(r); }));
    if (strong.length > 1) why.unshift('several-strong');
    return { decision: 'review', leadId: null, candidateIds: all.map((x) => x.id), reasons: why, strong: strong.map(strip), possible: possible.map(strip) };
  }
  return { decision: 'create', leadId: null, candidateIds: [], reasons: [], strong: [], possible: [] };
}

/** An address as comparable words: case, spacing and punctuation ignored, St/Street and N/North folded as parseStreet does. */
function addressWords(v) {
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  return str(v).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean)
    .map((w) => (has(STREET_SUFFIX, w) ? STREET_SUFFIX[w] : has(DIRECTIONS, w) ? DIRECTIONS[w] : w)).join(' ');
}

/**
 * What a typed address says after its street: the tail (a direction, and the
 * suffix of a street whose name holds a suffix word), the unit ("Apt 2", "#2"),
 * the city words and the two-letter state, as comparable text, wherever they sit
 * (commas or not). A card's own `city` and `state` fields stand in when the
 * address text names no city or state. null when
 * there is no house number + street (parseStreet). The unit needs a digit or a
 * single letter after its word, so "2nd Floor, Mason" never reads Mason as a
 * unit and "FL 33101" never reads a ZIP as one.
 */
function placeOf(rec) {
  // "#3" is read as the word "unit 3" for the key AND the word list alike: parseStreet
  // drops a bare "#", so on a street with no suffix word (Broadway) a "#3" would
  // otherwise land in the key and leave the words and the key out of line.
  const text = str(rec.address || rec.street).replace(/#/g, ' unit ');
  const s = parseStreet(text);
  if (!s) return null;
  const flat = addressWords(s.key).replace(/ /g, '');
  const words = addressWords(text).split(' ');
  let used = 0;
  let got = '';
  while (used < words.length && got.length < flat.length) got += words[used++];
  const rest = got === flat ? words.slice(used) : [];
  // What follows the street key and still belongs to the street: a direction ("Main St E")
  // and, when the street name holds a suffix word ("Fox Run Dr": parseStreet ends the name
  // at "run"), the real suffix. Up to two words; the unit, city and state come after.
  let k = 0;
  while (k < 2 && k < rest.length && TAIL_WORDS.has(rest[k])) k++;
  let unit = '';
  let state = '';
  const city = [];
  for (let i = k; i < rest.length; i++) {
    if (UNIT_WORDS.test(rest[i])) {
      if (/^(?:\d{1,4}[a-z]?|[a-z]\d{0,4})$/.test(rest[i + 1] || '')) { if (!unit) unit = rest[i + 1]; i++; }
      else if (rest[i] === 'fl' && city.length) state = 'fl';
    } else if (rest[i].length > 2 && !/^\d+$/.test(rest[i])) { city.push(rest[i]); state = ''; }
    // The state is the last word after the street, and only after a city word:
    // "123 Main St NE" ends in a direction, not in Nebraska.
    else if (/^[a-z]{2}$/.test(rest[i])) state = city.length && US_STATES.has(rest[i]) ? rest[i] : '';
  }
  const field = str(rec.state).trim().toLowerCase();
  return {
    key: s.key, tail: rest.slice(0, k).join(' '), unit,
    city: city.length ? city : addressWords(rec.city).split(' ').filter((w) => w.length > 2),
    state: state || (US_STATES.has(field) ? field : ''),
  };
}

/**
 * Do the card and the request name the same property? Written differently is
 * still the same (case, spacing, punctuation, Street/St, a city or state left
 * off, a unit left off the request, "#2" or "Apt 2"). Another house number,
 * street, direction or suffix after the street (Main St E / Main St W, Fox Run
 * Dr / Fox Run Ct), unit, city, state or ZIP is another property (a state counts
 * only when both sides name one, as two-letter abbreviations; so does a tail).
 * Near spellings are NOT folded together: one Property line too many beats a
 * lost address.
 */
function sameProperty(existing, incoming) {
  if (addressWords(existing.address) === addressWords(incoming.address)) return true;
  const a = placeOf(existing);
  const b = placeOf(incoming);
  if (!a || !b || a.key !== b.key) return false;
  if (a.tail && b.tail && a.tail !== b.tail) return false;
  if (b.unit && b.unit !== a.unit) return false;
  if (a.state && b.state && a.state !== b.state) return false;
  const within = (x, y) => x.every((w) => y.indexOf(w) !== -1);
  if (a.city.length && b.city.length && !within(a.city, b.city) && !within(b.city, a.city)) return false;
  const za = zipOf(existing);
  const zb = zipOf(incoming);
  return !(za && zb && za !== zb);
}

/**
 * The update that adds a new request to the customer it matched. Pure: the
 * caller adds updatedAt. Fills blanks only (never overwrites what Jo typed),
 * keeps the request in the notes and its source id in externalLeadIds, and
 * puts a new real phone in altPhone. When the request is for a street address
 * that is not the card's, the repeat note says so ("Property: <address>", Jo
 * 2026-12-16): the card keeps attaching, and the work site is not lost. →
 * null when this request is already on the record (a re-delivered trigger),
 * so the caller writes nothing.
 */
function attachPatch(existing, incoming, meta) {
  const e = existing || {};
  const n = incoming || {};
  const m = meta || {};
  const sid = str(m.sourceId);
  const ids = Array.isArray(e.externalLeadIds) ? e.externalLeadIds.slice() : [];
  if (sid && (ids.indexOf(sid) !== -1 || e.publicLeadId === sid)) return null;
  if (sid) ids.push(sid);
  const label = str(m.label || n.source || 'New');
  // Where and when each added request came from. The card keeps its own first source, so without this a past
  // customer's Yelp request counts for no channel and no month's average cost (J-100).
  const requests = (Array.isArray(e.externalRequests) ? e.externalRequests.slice(-49) : []).concat({ id: sid, source: label, at: str(m.nowIso) });
  const day = str(m.nowIso).slice(0, 10);
  // Only a real address counts: a street, or an address with no house number (Rural
  // Route 2 Box 15, Highway 42, PO Box 15). A bare ZIP, or a city and state, is the
  // bridge's stand-in when no address was typed and adds nothing. And only against a
  // card that has an address: a blank one is filled in below instead.
  const typed = str(n.address).replace(/[\r\n]+/g, ' ').trim();
  const isAddress = !!parseStreet(typed) || (/[a-z]{2}/i.test(typed) && /\d/.test(typed.replace(/\b\d{5}(?:-\d{4})?\b/g, '')));
  const property = typed && isAddress && str(e.address).trim() && !sameProperty(e, n) ? typed : '';
  const block = 'Repeat ' + label + ' request' + (day ? ' (' + day + ')' : '') + ':' + (property ? '\nProperty: ' + property : '') + (n.notes ? '\n' + str(n.notes) : '');
  const prior = typeof e.notes === 'string' ? e.notes : '';
  const patch = {
    notes: (prior ? prior + '\n\n' : '') + block,
    externalLeadIds: ids,
    externalRequests: requests,
    lastExternalRequestAt: str(m.nowIso),
  };
  if (!str(e.email).trim() && normEmail(n.email)) patch.email = str(n.email).trim();
  const have = phonesOf(e).map((x) => x.digits);
  const newReal = phonesOf(n).filter((x) => !x.proxy && have.indexOf(x.digits) === -1);
  if (newReal.length) {
    if (!phone10(e.phone)) { patch.phone = str(n.phone || newReal[0].digits); patch.phoneDigits = newReal[0].digits; }
    else if (!phone10(e.altPhone) && !phone10(e.altPhoneDigits)) { patch.altPhone = '+1' + newReal[0].digits; patch.altPhoneDigits = newReal[0].digits; }
  }
  if (!str(e.address).trim() && parseStreet(n)) patch.address = str(n.address);
  // Thumbtack bills every lead, repeats included: keep the card's cost whole.
  if (Number(n.leadCost) > 0) {
    patch.leadCost = Math.round(((Number(e.leadCost) || 0) + Number(n.leadCost)) * 100) / 100;
  }
  return patch;
}

/** Fields stamped on a record held for review. IDs and reason codes only. */
function reviewFlag(result, meta) {
  const r = result || {};
  const m = meta || {};
  return {
    dupReview: {
      status: 'pending',
      candidateIds: (r.candidateIds || []).slice(0, 10),
      reasons: (r.reasons || []).slice(0, 12),
      source: str(m.source).slice(0, 40),
      at: str(m.nowIso),
    },
  };
}

/** The decision log row. No names, phones, emails or addresses. */
function decisionLog(result, meta) {
  const r = result || {};
  const m = meta || {};
  return {
    companyId: str(m.companyId),
    source: str(m.source).slice(0, 40),
    sourceRef: str(m.sourceRef).slice(0, 120),
    decision: r.decision || 'create',
    leadId: r.leadId || null,
    newLeadId: m.newLeadId || null,
    candidateIds: (r.candidateIds || []).slice(0, 10),
    reasons: (r.reasons || []).slice(0, 12),
    dryRun: !!m.dryRun,
    error: m.error ? str(m.error).slice(0, 200) : null,
  };
}

/**
 * Groups of likely duplicates among existing records, for the dry-run report
 * and Find duplicates. Pairs are compared through a few blocking keys (phone,
 * email, house number, ZIP + last name) rather than every pair. Strong pairs
 * and possible pairs are kept apart: a group is 'strong' when every link in it
 * is strong.
 * → [{ ids:[...oldest first], level, reasons:[...], links:[{a,b,level,reasons}] }]
 */
function groupDuplicates(leads) {
  const live = (leads || []).filter((l) => l && l.id).map((l) => ({ id: String(l.id), p: profileOf(l) })).filter((x) => !x.p.deleted);
  const buckets = new Map();
  const put = (k, i) => { if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(i); };
  live.forEach((x, i) => {
    x.p.phones.forEach((ph) => put('p:' + ph.digits, i));
    x.p.emails.forEach((e) => put('e:' + e, i));
    if (x.p.street) put('h:' + x.p.street.number, i);
    if (x.p.last && x.p.last.length > 1) put('n:' + x.p.last + ':' + (x.p.zip || ''), i);
    if (x.p.first && x.p.zip) put('f:' + x.p.first + ':' + x.p.zip, i);
  });
  const seen = new Set();
  const links = [];
  for (const idx of buckets.values()) {
    if (idx.length < 2 || idx.length > 200) continue;
    for (let a = 0; a < idx.length; a++) {
      for (let b = a + 1; b < idx.length; b++) {
        const i = Math.min(idx[a], idx[b]);
        const j = Math.max(idx[a], idx[b]);
        const k = i + ':' + j;
        if (i === j || seen.has(k)) continue;
        seen.add(k);
        const s = scoreMatch(live[i].p, live[j].p);
        if (s.level) links.push({ i, j, level: s.level, reasons: s.reasons });
      }
    }
  }
  const parent = live.map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  links.forEach((l) => { const a = find(l.i); const b = find(l.j); if (a !== b) parent[a] = b; });
  const groups = new Map();
  links.forEach((l) => {
    const r = find(l.i);
    if (!groups.has(r)) groups.set(r, { members: new Set(), links: [] });
    const g = groups.get(r);
    g.members.add(l.i); g.members.add(l.j); g.links.push(l);
  });
  const out = [];
  for (const g of groups.values()) {
    const members = [...g.members].sort((a, b) => live[a].p.createdMs - live[b].p.createdMs || (live[a].id < live[b].id ? -1 : 1));
    const reasons = [];
    g.links.forEach((l) => l.reasons.forEach((r) => { if (reasons.indexOf(r) === -1) reasons.push(r); }));
    out.push({
      ids: members.map((i) => live[i].id),
      level: g.links.every((l) => l.level === 'strong') ? 'strong' : 'possible',
      reasons,
      links: g.links.map((l) => ({ a: live[l.i].id, b: live[l.j].id, level: l.level, reasons: l.reasons })),
    });
  }
  out.sort((a, b) => (a.level === b.level ? b.ids.length - a.ids.length : (a.level === 'strong' ? -1 : 1)));
  return out;
}

module.exports = {
  STREET_SUFFIX,
  phone10,
  isProxyPhone,
  phonesOf,
  normEmail,
  nameOf,
  zipOf,
  parseStreet,
  placeOf,
  levenshtein,
  streetMatch,
  profileOf,
  scoreMatch,
  decide,
  attachPatch,
  reviewFlag,
  decisionLog,
  groupDuplicates,
};
