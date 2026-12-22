#!/usr/bin/env node
/**
 * tests/call-customer-words-2026-12-17.test.js — "Customer words" in the Call Center (game plan row 40).
 *
 * The owner sees the words and short phrases callers use, grouped by theme (leak, storm, insurance, price,
 * timing, gutters, siding, trust), counted from the transcripts the Call Center already loaded, with 2-3
 * short example snippets per theme. Client-side only: no AI call, no server change, no writes. Phone
 * numbers, emails, street addresses and known customer names are stripped from every snippet and from
 * the copied text. Dark behind the client flag callCustomerWords (default off), owner / admin only.
 *
 *   1. tokenize / contentWords / phrases
 *   2. callerText: caller side only when the transcript labels speakers, otherwise "mixed"
 *   3. redact: phones (digits and spoken), emails, addresses, ZIPs, long numbers, known names
 *   4. analyze: theme grouping, counts, snippets, top words / phrases, period, skipped calls
 *   5. exportText: the plain list Joe pastes into a doc, redacted
 *   6. the panel markup (escaped, copy button, period chips, no inline handlers / styles)
 *   7. the real view in a vm: no button with the flag off, for a viewer or a manager; the owner's
 *      button loads the panel on demand and draws it; never at boot
 *
 * Run: node tests/call-customer-words-2026-12-17.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');

let failed = 0;
function ok(name, cond, detail) { console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && detail !== undefined ? ' :: ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : '')); if (!cond) failed++; }

const W = require('../docs/pro/js/call-words-logic.js');
const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 17, 17, 0, 0);

// ── 1. tokenizing ──────────────────────────────────────────────────────
console.log('tokenize');
{
  const t = W.tokenize('Hi, I’ve got a LEAK in the ceiling... it\'s dripping!! 2 buckets, 45 minutes.');
  ok('lowercases and splits on punctuation', t.indexOf('leak') !== -1 && t.indexOf('ceiling') !== -1 && t.indexOf('dripping') !== -1, t);
  ok('keeps contractions whole, curly apostrophes too', t.indexOf("i've") !== -1 && t.indexOf("it's") !== -1, t);
  ok('drops bare numbers', t.indexOf('2') === -1 && t.indexOf('45') === -1, t);
  ok('drops one-letter tokens', t.indexOf('a') === -1, t);
  ok('drops redaction placeholders (never counts "phone" for a [phone])', W.tokenize('call me at [phone] or [email] at [address], [name]').join(' ') === 'call me at or at', W.tokenize('call me at [phone] or [email] at [address], [name]'));
  ok('empty / null input is []', W.tokenize('').length === 0 && W.tokenize(null).length === 0);
  const c = W.contentWords(W.tokenize('Um yeah so I just wanted to know how much the gutters would cost, okay?'));
  ok('contentWords drops stop words and fillers', c.join(' ') === 'gutters cost', c);
  const p = W.phrases(W.tokenize('how much would it cost to fix the gutter guards'));
  ok('phrases are 2-3 word runs', p.indexOf('how much') !== -1 && p.indexOf('gutter guards') !== -1, p);
  ok('phrases never start or end on a stop word (theme phrases like "how much" are kept whole)', p.every((x) => { const w = x.split(' '); return W.THEME_PHRASES[x] || (!W.STOP[w[0]] && !W.STOP[w[w.length - 1]]); }), p);
}

// ── 2. caller side ─────────────────────────────────────────────────────
console.log('caller side');
{
  const bland = 'assistant: Thanks for calling, how can I help?\nuser: My roof is leaking after the storm.\nassistant: Sorry to hear that. What is the address?\nuser: It is on the north side, water in the kitchen.';
  const r = W.callerText(bland);
  ok('user/assistant labels: separated, caller lines only', r.separated === true && /leaking after the storm/.test(r.text) && /water in the kitchen/.test(r.text) && !/Thanks for calling/.test(r.text), r);
  ok('the label itself is dropped from the caller text', !/\buser:/i.test(r.text), r.text);
  const two = W.callerText('Joe: No Big Deal, this is Joe.\nPM: Hi, it is about the invoice, still unpaid.\nJoe: I will resend it today.', { ownerLabels: ['Joe'] });
  ok('owner label given + one other label: the other is the caller', two.separated === true && /invoice, still unpaid/.test(two.text) && !/resend/.test(two.text), two);
  const unk = W.callerText('Speaker 1: hello there\nSpeaker 2: hi, about my gutters');
  ok('two unknown labels: mixed (cannot tell who spoke)', unk.separated === false && /gutters/.test(unk.text) && /hello there/.test(unk.text), unk);
  const plain = W.callerText('hello this is about my gutters they are overflowing yeah we can come out today');
  ok('no labels at all: mixed, whole transcript', plain.separated === false && /overflowing/.test(plain.text) && /come out today/.test(plain.text), plain);
  const note = W.callerText('Note: one stray label line in a long plain transcript\nwe talked about the roof and the gutters\nand the siding on the back\nand the price of it all');
  ok('one stray "Word:" line is not speaker labels', note.separated === false, note);
  const cont = W.callerText('caller: first line about hail\nand it keeps going on the next line\nagent: ok noted');
  ok('an unlabelled line belongs to the speaker above it', cont.separated === true && /keeps going/.test(cont.text) && !/noted/.test(cont.text), cont);
}

// ── 3. redaction ───────────────────────────────────────────────────────
console.log('redact');
{
  const phones = ['(859) 555-0142', '859-555-0142', '859.555.0142', '+1 859 555 0142', '8595550142', '555-0142', '1-800-555-0199'];
  phones.forEach((p) => {
    const out = W.redact('call me back at ' + p + ' tonight');
    ok('phone ' + p + ' becomes [phone]', out === 'call me back at [phone] tonight', out);
  });
  const spoken = W.redact('my number is eight five nine five five five oh one four two thanks');
  ok('a spoken-out number (7+ digit words) becomes [phone]', /\[phone\]/.test(spoken) && !/eight five nine/.test(spoken), spoken);
  ok('emails become [email]', W.redact('send it to pat.example+roof@mail.example.com please') === 'send it to [email] please', W.redact('send it to pat.example+roof@mail.example.com please'));
  const addrs = ['1234 Maple Ave', '6955 Example Ct', '10393 Some Long Road', '22 N Main St.', '4813 KY 715 S', '7 Oak Hill Lane', '500 State Route 32', '12 Elm Street'];
  addrs.forEach((a) => {
    const out = W.redact('the house at ' + a + ' has a leak');
    ok('address "' + a + '" becomes [address]', /\[address\]/.test(out) && !/\d/.test(out) && /has a leak$/.test(out), out);
  });
  ok('a ZIP after a city / state goes', !/45207/.test(W.redact('Cincinnati, OH 45207')) && !/41011/.test(W.redact('covington kentucky 41011')), W.redact('Cincinnati, OH 45207'));
  ok('a PO box goes', !/\d/.test(W.redact('mail it to PO Box 1234')), W.redact('mail it to PO Box 1234'));
  ok('a long claim / policy number goes', !/\d{6}/.test(W.redact('claim number 0012345678901')), W.redact('claim number 0012345678901'));
  ok('"2 of them that way" is not an address (street names need a real word)', W.redact('2 of them that way') === '2 of them that way', W.redact('2 of them that way'));
  ok('prices, counts and dates stay', W.redact('they quoted $12,600 and said 2 more weeks, maybe 3 days') === 'they quoted $12,600 and said 2 more weeks, maybe 3 days', W.redact('they quoted $12,600 and said 2 more weeks, maybe 3 days'));
  ok('known names become [name] (whole words, any case)', W.redact('hi this is Pat Example, PAT here', { names: ['Pat', 'Example'] }) === 'hi this is [name] [name], [name] here', W.redact('hi this is Pat Example, PAT here', { names: ['Pat', 'Example'] }));
  ok('a name never eats part of another word', W.redact('Patio is fine', { names: ['Pat'] }) === 'Patio is fine');
  ok('names under 3 letters or that are theme words are left alone', W.redact('Al said the storm hit', { names: ['Al', 'Storm'] }) === 'Al said the storm hit');
  ok('a name with regex characters is escaped', W.redact('ask (Jo) about it', { names: ['(Jo)', 'Jo.Ann*'] }) === 'ask (Jo) about it');
  const once = W.redact('at 1234 Maple Ave, (859) 555-0142, pat@example.com');
  ok('redact is idempotent', W.redact(once) === once, once);
  ok('null in, empty string out', W.redact(null) === '' && W.redact(undefined) === '');
}

// ── 4. analyze: themes, counts, snippets, period ───────────────────────
console.log('analyze');
const CALLS = [
  { id: 'c1', startedAtMs: NOW - 1 * DAY, status: 'noted', direction: 'inbound', leadId: 'L1',
    transcript: 'assistant: No Big Deal, how can I help?\nuser: Hi this is Pat Example, my roof is leaking into the ceiling after the hail storm. Water is dripping. Can you come out today? My number is (859) 555-0142 and I am at 1234 Maple Ave.\nassistant: Sure.' },
  { id: 'c2', startedAtMs: NOW - 2 * DAY, status: 'noted', direction: 'inbound',
    transcript: 'Hey yeah so the gutters are overflowing and pulling off the fascia. How much would new gutters cost? We saw your reviews on Google and a neighbor recommended you. Email me at sam@example.com.' },
  { id: 'c3', startedAtMs: NOW - 3 * DAY, status: 'noted', direction: 'outbound',
    transcript: 'user: The insurance adjuster came out about the wind damage. State Farm said the claim is open.\nassistant: Okay.\nuser: How much is the deductible part going to cost, and how soon can you start?' },
  { id: 'c4', startedAtMs: NOW - 4 * DAY, status: 'noted', transcript: 'The siding blew off in the wind storm, some vinyl siding panels are missing. How soon can you get here?' },
  { id: 'old', startedAtMs: NOW - 40 * DAY, status: 'noted', transcript: 'Old call about a leak and a leak and another leak.' },
  { id: 'personal', startedAtMs: NOW - 1 * DAY, status: 'noted', callType: 'personal', transcript: 'leak leak leak leak' },
  { id: 'spam', startedAtMs: NOW - 1 * DAY, status: 'noted', callType: 'spam', transcript: 'storm storm storm' },
  { id: 'text', startedAtMs: NOW - 1 * DAY, channel: 'text', transcript: 'gutters gutters gutters' },
  { id: 'empty', startedAtMs: NOW - 1 * DAY, status: 'stored', transcript: null },
];
{
  const r = W.analyze(CALLS, { days: 30, nowMs: NOW, names: ['Pat', 'Example'] });
  ok('uses only transcribed customer calls in the period (4)', r.calls === 4, r.calls);
  ok('counts how many were caller side only (2) and mixed (2)', r.separated === 2 && r.mixed === 2, { s: r.separated, m: r.mixed });
  ok('every theme in the map is reported, in the built-in order of ids', W.THEMES.map((t) => t.id).every((id) => r.themes.some((t) => t.id === id)) && r.themes.length === W.THEMES.length, r.themes.map((t) => t.id));
  ok('the brief\'s eight themes exist', ['leak', 'storm', 'insurance', 'price', 'timing', 'gutters', 'siding', 'trust'].every((id) => W.THEMES.some((t) => t.id === id)), W.THEMES.map((t) => t.id));
  const th = (id) => r.themes.filter((t) => t.id === id)[0];
  ok('leak: mentions from c1 only (leaking, ceiling, water, dripping), 1 call', th('leak').calls === 1 && th('leak').mentions >= 4, th('leak'));
  ok('storm: hail + storm + wind + blew across c1, c3, c4', th('storm').calls === 3 && th('storm').mentions >= 5, th('storm'));
  ok('insurance: insurance, adjuster, claim, deductible, State Farm phrase in c3', th('insurance').calls === 1 && th('insurance').terms.some((x) => x.term === 'state farm') && th('insurance').terms.some((x) => x.term === 'adjuster'), th('insurance'));
  ok('price: "how much" and "cost" in c2 and c3', th('price').calls === 2 && th('price').terms.some((x) => x.term === 'how much' && x.count === 2), th('price'));
  ok('timing: today, how soon', th('timing').calls === 3 && th('timing').terms.some((x) => x.term === 'how soon'), th('timing'));
  ok('gutters: gutters x2 + fascia + overflowing', th('gutters').calls === 1 && th('gutters').terms[0].term === 'gutters' && th('gutters').terms[0].count === 2, th('gutters'));
  ok('siding: siding x2, vinyl, panels', th('siding').calls === 1 && th('siding').terms[0].term === 'siding', th('siding'));
  ok('trust: reviews, google, neighbor, recommended', th('trust').calls === 1 && th('trust').mentions >= 4, th('trust'));
  ok('a theme\'s terms are sorted by count, most first', r.themes.every((t) => t.terms.every((x, i, a) => !i || a[i - 1].count >= x.count)));
  ok('themes are sorted by mentions, most first', r.themes.every((t, i, a) => !i || a[i - 1].mentions >= t.mentions), r.themes.map((t) => t.id + ':' + t.mentions));
  ok('a theme\'s mentions add up its terms', r.themes.every((t) => t.mentions === t.terms.reduce((n, x) => n + x.count, 0)));
  ok('at most 3 snippets per theme, each from a different call', r.themes.every((t) => t.snippets.length <= 3 && new Set(t.snippets.map((s) => s.callId)).size === t.snippets.length));
  ok('a theme with mentions has 2-3 snippets when 2+ calls said it', th('storm').snippets.length >= 2 && th('timing').snippets.length >= 2, th('storm').snippets);
  ok('snippets are short (<= 160 chars)', r.themes.every((t) => t.snippets.every((s) => s.text.length <= 160)), r.themes.map((t) => t.snippets.map((s) => s.text.length)));
  const all = JSON.stringify(r);
  ok('no phone number, email, address or known name anywhere in the result', !/555-0142|859|sam@example|Maple|1234|\bPat\b|Example/.test(all), all.match(/555-0142|859|sam@example|Maple|1234|\bPat\b|Example/));
  ok('caller side only: the agent\'s words never count', !/No Big Deal|how can I help/i.test(all) && !r.words.some((w) => w.term === 'okay' || w.term === 'sure'));
  ok('personal, spam, text and untranscribed calls never count', !r.themes.some((t) => t.snippets.some((s) => ['personal', 'spam', 'text', 'empty'].indexOf(s.callId) !== -1)) && th('leak').mentions < 8);
  ok('top words: content words only, with a count and a calls count', r.words.length > 0 && r.words.every((w) => !W.STOP[w.term] && w.count >= 2 && w.calls >= 1), r.words);
  ok('top words sorted by count', r.words.every((w, i, a) => !i || a[i - 1].count >= w.count));
  ok('"siding" (said twice in one call) and "cost" (two calls) are top words', r.words.some((w) => w.term === 'siding' && w.count === 2) && r.words.some((w) => w.term === 'cost' && w.calls === 2), r.words);
  ok('top phrases need 2+ calls ("how much", "how soon")', r.phrases.some((p) => p.term === 'how much') && r.phrases.some((p) => p.term === 'how soon') && r.phrases.every((p) => p.calls >= 2), r.phrases);
  const r7 = W.analyze(CALLS, { days: 7, nowMs: NOW });
  const rAll = W.analyze(CALLS, { days: 0, nowMs: NOW });
  ok('days 0 = every loaded call (the 40-day-old one too)', rAll.calls === 5 && r7.calls === 4, { all: rAll.calls, d7: r7.calls });
  const r1 = W.analyze(CALLS, { days: 1, nowMs: NOW });
  ok('a short period narrows the calls (1 day → c1 only)', r1.calls === 1, r1.calls);
  ok('no calls → zero counts, no throw', W.analyze([], { days: 30, nowMs: NOW }).calls === 0 && W.analyze(null, {}).themes.length === W.THEMES.length);
  ok('a call with no startedAtMs is left out of a dated period, kept in "all"', W.analyze([{ id: 'x', status: 'noted', transcript: 'leak' }], { days: 30, nowMs: NOW }).calls === 0 && W.analyze([{ id: 'x', status: 'noted', transcript: 'leak' }], { days: 0, nowMs: NOW }).calls === 1);
  ok('ownerLabels reach callerText (owner lines dropped)', W.analyze([{ id: 'y', startedAtMs: NOW, status: 'noted', transcript: 'Joe: we fix leaks\nKim: my gutters overflow\nJoe: ok leak leak leak' }], { days: 0, nowMs: NOW, ownerLabels: ['Joe'] }).themes.filter((t) => t.id === 'leak')[0].mentions === 0);
}

// ── 5. export text ─────────────────────────────────────────────────────
console.log('exportText');
{
  const r = W.analyze(CALLS, { days: 30, nowMs: NOW, names: ['Pat', 'Example'] });
  const txt = W.exportText(r, { days: 30 });
  ok('starts with a heading that names the period and the call counts', /^Customer words: last 30 days \(4 calls; 2 caller side only, 2 both sides mixed\)/.test(txt), txt.split('\n')[0]);
  ok('one line per heard theme with mentions, calls and terms', /Storm damage: \d+ mentions in 3 calls \(/.test(txt) && /Price: \d+ mentions in 2 calls \(.*how much 2/.test(txt), txt);
  ok('snippets are indented quoted lines', /\n  - "/.test(txt), txt);
  ok('themes nobody mentioned are listed once at the end', /Not heard: /.test(txt) || r.themes.every((t) => t.mentions), txt);
  ok('lists the most common words and phrases', /\nMost common words: /.test(txt) && /\nMost common phrases: /.test(txt), txt);
  ok('plain text: no HTML', !/[<>]/.test(txt));
  ok('redacted: no phone, email, address or name', !/555-0142|sam@example|Maple|\bPat\b/.test(txt), txt);
  ok('"all loaded calls" heading for days 0', /^Customer words: all loaded calls/.test(W.exportText(W.analyze(CALLS, { days: 0, nowMs: NOW }), { days: 0 })));
  ok('says when the list may be missing older calls', /older calls were not loaded/.test(W.exportText(r, { days: 30, capped: true })));
  ok('nothing loaded: says so', /No transcribed calls in this period\./.test(W.exportText(W.analyze([], { days: 7, nowMs: NOW }), { days: 7 })));
}

// ── 6. the panel markup ────────────────────────────────────────────────
console.log('panel markup');
const PANEL_SRC = read('docs/pro/js/call-words-panel.js');
function panelSandbox(extra) {
  const listeners = {};
  const mount = { innerHTML: '' };
  const document = { addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); }, getElementById: (id) => (id === 'ccWordsMount' ? mount : null), querySelector: () => null };
  const win = Object.assign({ document, NBDCallWords: W }, extra || {});
  const sb = { window: win, document, console, Date, Object, Array, String, Number, JSON, Math, RegExp, Promise };
  vm.createContext(sb);
  vm.runInContext(PANEL_SRC, sb);
  return { P: win.NBDCallWordsPanel, mount, win, fire(type, target) { (listeners[type] || []).forEach((f) => f({ target, preventDefault() {} })); } };
}
{
  const s = panelSandbox();
  const evil = [{ id: 'e1', startedAtMs: NOW, status: 'noted', transcript: 'my <img src=x> roof leak & the ceiling leak is "bad"' }];
  const h = s.P.html({ calls: evil, nowMs: NOW, leads: [] });
  ok('the panel is labelled Customer words', /aria-label="Customer words"/.test(h) && />Customer words</.test(h));
  ok('caller text is escaped', h.indexOf('<img') === -1 && h.indexOf('&lt;img src=x&gt;') !== -1, h);
  ok('no inline handlers or style attributes', !/\son\w+=/.test(h) && !/\sstyle=/.test(h), h.match(/\s(on\w+|style)=/));
  ok('period chips 7 / 30 / 90 days / All loaded, 30 pressed by default', /data-ccw="period" data-arg="7"/.test(h) && /aria-pressed="true" data-ccw="period" data-arg="30"/.test(h) && /data-arg="0"[^>]*>All loaded</.test(h), h);
  ok('a Copy as text button', /data-ccw="copy"[^>]*>Copy as text</.test(h), h);
  ok('says it is counted on this device, no AI', /Counted on this device from the transcripts already loaded\. No AI/.test(h), h);
  ok('mixed transcripts are called out', /1 call mixes both sides/.test(h), h);
  ok('the panel lists the theme with its count', /Leaks<\/strong> · 3 mentions in 1 call/.test(h), h);
  const s2 = panelSandbox();
  s2.P.html({ calls: CALLS, nowMs: NOW, leads: [{ id: 'L1', firstName: 'Pat', lastName: 'Example' }] });
  const h2 = s2.P.html({ calls: CALLS, nowMs: NOW, leads: [{ id: 'L1', firstName: 'Pat', lastName: 'Example' }] });
  ok('lead names on the loaded calls are redacted in the panel', !/\bPat\b|Example/.test(h2), (h2.match(/.{30}(Pat|Example).{30}/) || [''])[0]);
  const btn = (attrs) => ({ closest: (sel) => (sel === '[data-ccw]' ? { getAttribute: (a) => (a in attrs ? attrs[a] : null), closest: (q) => (q === '#ccWordsMount' ? s2.mount : null) } : null) });
  s2.fire('click', btn({ 'data-ccw': 'period', 'data-arg': '7' }));
  ok('a period chip redraws the mount with that period', /aria-pressed="true" data-ccw="period" data-arg="7"/.test(s2.mount.innerHTML), s2.mount.innerHTML.slice(0, 300));
  // Copy: the clipboard gets the redacted plain text; no clipboard → the text shows in a read-only box.
  let copied = null;
  const s3 = panelSandbox({ navigator: { clipboard: { writeText: (t) => { copied = t; return Promise.resolve(); } } } });
  s3.P.html({ calls: CALLS, nowMs: NOW, leads: [{ id: 'L1', firstName: 'Pat', lastName: 'Example' }] });
  const b3 = (attrs) => ({ closest: (sel) => (sel === '[data-ccw]' ? { getAttribute: (a) => (a in attrs ? attrs[a] : null), closest: (q) => (q === '#ccWordsMount' ? s3.mount : null) } : null) });
  s3.fire('click', b3({ 'data-ccw': 'copy' }));
  setTimeout(() => {
    ok('Copy as text writes the plain, redacted list to the clipboard', typeof copied === 'string' && /^Customer words: last 30 days/.test(copied) && !/555-0142|Maple|\bPat\b/.test(copied), copied && copied.slice(0, 200));
    ok('...and says Copied', /Copied/.test(s3.mount.innerHTML), s3.mount.innerHTML.slice(-300));
    const s4 = panelSandbox({});
    s4.P.html({ calls: CALLS, nowMs: NOW, leads: [] });
    const b4 = (attrs) => ({ closest: (sel) => (sel === '[data-ccw]' ? { getAttribute: (a) => (a in attrs ? attrs[a] : null), closest: (q) => (q === '#ccWordsMount' ? s4.mount : null) } : null) });
    s4.fire('click', b4({ 'data-ccw': 'copy' }));
    setTimeout(() => {
      ok('no clipboard: the list shows in a read-only box to copy by hand', /<textarea[^>]*readonly[^>]*>Customer words: last 30 days/.test(s4.mount.innerHTML), s4.mount.innerHTML.slice(-400));
      viewTests().then(done, (e) => { console.error(e); process.exit(1); });
    }, 0);
  }, 0);
}

// ── 7. the real view ───────────────────────────────────────────────────
async function viewTests() {
  console.log('view gate');
  const ownCall = { id: 'own1', startedAtMs: Date.now() - 3600e3, status: 'noted', transcript: 'Joe: we fix every leak we see.\nKim: my gutters overflow when it rains.' };
  const rows = { phone_calls: CALLS.concat([ownCall]).map((c) => Object.assign({ userId: 'U', bucket: 'unknown', phoneDigits: '5135550100' }, c)), phone_text_days: [] };
  function boot(o) {
    const listeners = {};
    const view = { innerHTML: '' };
    const badge = { textContent: '', classList: { toggle() {} } };
    const mem = {};
    const loaded = [];
    const document = { readyState: 'complete', addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); }, querySelector: (sel) => (sel === '#view-calls .view-scroll' ? view : null), getElementById: (id) => (id === 'callsNavBadge' ? badge : null), activeElement: null };
    const flags = { callCenterCompact: false, callCustomerWords: !!o.flag };
    const win = { document, NBDTriageDeck: { open() {} }, _userClaims: o.claims || {}, _user: { uid: 'U', displayName: 'Joe Example' }, auth: { currentUser: { uid: 'U' } }, _leads: [], db: {}, collection: (d, n) => n, where: () => null, orderBy: () => null, limit: () => null, query: (c) => c,
      getDocs: async (c) => ({ docs: (rows[c] || []).map((r) => ({ id: r.id, data: () => Object.assign({}, r) })) }), location: { search: '', pathname: '/pro/dashboard.html', hash: '#/calls' }, _functions: {}, _httpsCallable: () => async () => ({ data: { items: [] } }),
      addEventListener: () => {}, NBDFlags: { get: (n) => flags[n], enabled: (n) => !!flags[n] },
      localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } } };
    const sandbox = { window: win, document, console, setTimeout, Promise, URLSearchParams, Date, Object, Array, String, Number, JSON, Math, RegExp, CSS: { escape: (s) => String(s) }, history: { replaceState() {} } };
    win.history = sandbox.history;
    win.ScriptLoader = { load: async (url) => { loaded.push(url); const f = String(url).replace(/^\/pro\//, 'docs/pro/').replace(/\?.*$/, ''); vm.runInContext(read(f), sandbox); } };
    vm.createContext(sandbox);
    vm.runInContext(read('docs/pro/js/call-center-filters-logic.js'), sandbox);
    vm.runInContext(read('docs/pro/js/call-center-view.js'), sandbox);
    const clickEl = (attrs) => ({ closest: (sel) => (sel === '[data-cc]' ? { getAttribute: (a) => (a in attrs ? attrs[a] : null), closest: () => true } : null) });
    return { CC: win.NBDCallCenter, view, loaded, win, click(attrs) { (listeners.click || []).forEach((f) => f({ target: clickEl(attrs) })); } };
  }
  const BTN = /data-cc="words"/;
  const off = boot({ flag: false });
  await off.CC.reload();
  ok('flag off: no Customer words button', !BTN.test(off.view.innerHTML));
  ok('flag off: nothing of it is fetched', off.loaded.every((u) => !/call-words/.test(u)), off.loaded);
  const viewer = boot({ flag: true, claims: { role: 'viewer', companyId: 'U' } });
  await viewer.CC.reload();
  ok('flag on, viewer: no button', !BTN.test(viewer.view.innerHTML));
  const mgr = boot({ flag: true, claims: { role: 'manager', companyId: 'OWNER' } });
  await mgr.CC.reload();
  ok('flag on, manager of another owner\'s company: no button', !BTN.test(mgr.view.innerHTML));
  const own = boot({ flag: true, claims: {} });
  await own.CC.reload();
  ok('flag on, solo owner: the button shows', BTN.test(own.view.innerHTML) && />Customer words</.test(own.view.innerHTML), own.view.innerHTML.slice(0, 600));
  ok('...and nothing of the panel was fetched before the tap', own.loaded.every((u) => !/call-words/.test(u)), own.loaded);
  own.click({ 'data-cc': 'words' });
  await new Promise((r) => setTimeout(r, 20));
  ok('the tap fetches the logic and the panel (versioned urls)', own.loaded.indexOf('/pro/js/call-words-logic.js?v=1') !== -1 && own.loaded.indexOf('/pro/js/call-words-panel.js?v=1') !== -1, own.loaded);
  ok('the panel is drawn in its mount above the list', /<div id="ccWordsMount"[^>]*>[\s\S]*aria-label="Customer words"/.test(own.view.innerHTML) && own.view.innerHTML.indexOf('ccWordsMount') < own.view.innerHTML.indexOf('class="cc-list"'), own.view.innerHTML.slice(0, 900));
  ok('the button says it is open', /data-cc="words"[^>]*aria-expanded="true"|aria-expanded="true"[^>]*data-cc="words"/.test(own.view.innerHTML));
  ok('the owner\'s first name (displayName) is the owner side of a labelled transcript', /my gutters overflow/.test(own.view.innerHTML) && !/we fix every leak/.test(own.view.innerHTML), (own.view.innerHTML.match(/.{40}(gutters overflow|fix every).{40}/) || [''])[0]);
  own.click({ 'data-cc': 'words' });
  ok('a second tap closes it', !/ccWordsMount/.test(own.view.innerHTML));
  const adm = boot({ flag: true, claims: { role: 'company_admin', companyId: 'OWNER' } });
  await adm.CC.reload();
  ok('flag on, company_admin: the button shows', BTN.test(adm.view.innerHTML));

  console.log('wiring');
  const sl = read('docs/pro/js/script-loader.js');
  ok('call-words files are not in any boot bundle or eager tag', !/call-words/.test(sl) && !/call-words/.test(read('docs/pro/dashboard.html')));
  const vsrc = read('docs/pro/js/call-center-view.js');
  ok('the view reads the client flag callCustomerWords', /'callCustomerWords'/.test(vsrc));
  const logic = read('docs/pro/js/call-words-logic.js') + PANEL_SRC;
  ok('no network, no writes, no AI in the new files', !/fetch\(|httpsCallable|setDoc|addDoc|updateDoc|claudeProxy|XMLHttpRequest/.test(logic));
  ok('the flag is not in the server flags registry', !/callCustomerWords/.test(read('functions/flags-registry.js')));
}

function done() {
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
}
