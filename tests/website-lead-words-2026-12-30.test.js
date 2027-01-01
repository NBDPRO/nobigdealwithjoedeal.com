/**
 * tests/website-lead-words-2026-12-30.test.js
 *
 * J-135 A4 and A10 (Grok's CRM test, 2026-12-30). A gutter lead from the
 * website got a suggested text that said "[Your Company] roofing": the AI was
 * never told the company's name or what the customer asked for, and the send
 * guard did not know that blank. The same card's dates went to the AI as raw
 * milliseconds, so a two-day-old lead was called today's. The card said
 * nothing about an address with no city, state or ZIP, and the lien clock said
 * "State not supported" for it. Every name here is made up.
 *
 * Run: node tests/website-lead-words-2026-12-30.test.js
 */
'use strict';
const path = require('path');
const vm = require('vm');
const { read, suite, makeDom, click, loadInVm } = require('./lib/src-kit');
const { ok, section, done } = suite('\nWebsite leads: the suggested text, the dates, the address');
const fn = (f) => require(path.join(__dirname, '..', 'functions', f));

const DAY = 86400000;
const GUTTER = { id: 'G1', firstName: 'sAM', lastName: 'sample', phone: '5135550142', email: 'sam@example.test', address: '12 test st',
  stage: 'new', createdAt: Date.now() - 2 * DAY, notes: 'They are pulling away from the house\nService: Gutters\n⚠ Address looks incomplete.' };

function loadSF(over) {
  const store = Object.assign({}, (over || {}).local);
  const win = Object.assign({ addEventListener() {}, removeEventListener() {}, location: { pathname: '/pro/customer' },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem() {} } }, (over || {}).win);
  win.window = win;
  vm.runInNewContext(read('docs/pro/js/smart-followup.js'), { window: win, console, setTimeout, clearTimeout, Date, Math, JSON, Promise,
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, document: { addEventListener() {}, getElementById: () => null, readyState: 'complete' } });
  return { win, SF: win.SmartFollowup, store };
}
const says = (win, draft, more) => { const seen = []; win.callClaude = async (q) => { seen.push(q); return { content: [{ text: JSON.stringify(Object.assign({ headline: 'Text Sam', reasoning: 'New lead.', draft }, more)) }] }; }; return seen; };

(async () => {
  section('1. The AI is told the company, the work and plain dates');
  {
    let loads = 0;
    const { win, SF } = loadSF({ win: { _loadCompanyProfile: async () => { loads++; win2()._companyProfile = { businessName: 'Sample Exteriors' }; win2()._companyProfileLoaded = true; } } });
    function win2() { return win; }
    const seen = says(win, 'Hi Sam, thanks for asking about your gutters. When can I stop by?');
    const r = await SF.enrichSuggestionAI(GUTTER);
    const c = JSON.parse(seen[0].messages[0].content.split('CONTEXT:\n')[1].split('\n\n')[0]);
    ok('the company name, read first if the page had not yet', c.company === 'Sample Exteriors' && loads === 1, c);
    ok('gutters, and nothing else from their note', JSON.stringify(c.lead.askedFor) === '["gutter"]', c.lead.askedFor);
    const long = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
    ok('the day it came in and today, as dates', c.lead.createdOn === long(GUTTER.createdAt) && c.today === long(Date.now()), c);
    ok('no raw milliseconds are left', !/\b1[6-9]\d{11}\b/.test(seen[0].messages[0].content));
    ok('it is told never to leave a blank', /Never leave a blank to fill in/.test(seen[0].system));
    ok('a good draft is shown as written', r.draft === 'Hi Sam, thanks for asking about your gutters. When can I stop by?', r.draft);
    ok('the email subject names gutters, not a roof', SF.projectWords(GUTTER) === 'your gutter project' && SF.projectWords({ damageType: 'Roof - Hail' }) === 'your roof project'
      && SF.projectWords({}) === 'your project' && SF.projectWords({ damageType: 'Roof & Gutters' }) === 'your project');
    const none = loadSF({ win: { _companyProfileLoaded: true, _companyProfile: { businessName: '' } } });
    const s2 = says(none.win, 'Hi Sam, when can I stop by?');
    await none.SF.enrichSuggestionAI(GUTTER);
    ok('no company name saved: null, not a guess', /"company": null/.test(s2[0].messages[0].content));
  }

  section('2. A bad draft never reaches the card');
  for (const [why, bad] of [['a blank', 'Hi Sam, this is Joe with [Your Company] roofing. When can I stop by?'], ['a token', 'Hi {firstName}, when can I stop by?'], ['a roof, for a gutter lead', 'Hi Sam, thanks for reaching out about your roof.']]) {
    const { win, SF } = loadSF();
    says(win, bad, why === 'a blank' ? { headline: 'Text Sam from [Your Company]' } : {});
    const plain = SF.computeSuggestion(GUTTER);
    const r = await SF.enrichSuggestionAI(GUTTER);
    ok(why + ': our own words are shown instead', r.draft === plain.draft && !/\[Your|\{first|roof/i.test(r.draft + r.headline), r);
  }
  {
    const { win, SF } = loadSF();
    says(win, 'Hi Sam, here is your page: {portalUrl}');
    ok('the portal link token is ours and stays', (await SF.enrichSuggestionAI(GUTTER)).draft === 'Hi Sam, here is your page: {portalUrl}');
    const roof = Object.assign({}, GUTTER, { id: 'R1', notes: 'Service: Roof Replacement' });
    says(win, 'Hi Sam, thanks for reaching out about your roof.');
    ok('a roof lead may hear about the roof', /your roof/.test((await SF.enrichSuggestionAI(roof)).draft));
    // One saved on this device before the fix.
    const a = loadSF(); says(a.win, 'Hi Sam, good to meet you.');
    await a.SF.enrichSuggestionAI(GUTTER);
    const key = Object.keys(a.store).find((k) => /sf_ai_cache/.test(k));
    const old = JSON.parse(a.store[key]); old.G1.result.draft = 'This is [Your Company] roofing';
    const b = loadSF({ local: { [key]: JSON.stringify(old) } }); const seen = says(b.win, 'Hi Sam, good to meet you.');
    ok('an old saved draft with a blank in it is dropped', (await b.SF.enrichSuggestionAI(GUTTER)).draft === 'Hi Sam, good to meet you.' && seen.length === 1);
  }

  section('3. A message with the blank still in it cannot be sent');
  {
    const posts = [], toasts = [];
    const win = { console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, AbortController, URL, encodeURIComponent, decodeURIComponent, Promise,
      _user: { uid: 'u1', getIdToken: async () => 't' }, showToast: (m) => toasts.push(m), location: { hostname: 'example.test', assign() {} }, navigator: { onLine: true, userAgent: 'node' },
      fetch: async (u, o) => { posts.push(o); return { ok: true, status: 200, json: async () => ({ success: true }) }; }, addEventListener() {}, removeEventListener() {},
      document: { addEventListener() {}, removeEventListener() {}, body: { appendChild() {} }, createElement: () => ({ style: {}, click() {}, remove() {} }), querySelectorAll: () => [], querySelector: () => null, getElementById: () => null } };
    win.window = win;
    const C = loadInVm(['docs/pro/js/nbd-comms.js'], win).window.NBDComms;
    for (const b of ['[Your Company] roofing', 'It is [YOUR COMPANY]', 'Joe from [Business]', 'Call [Your Phone Number]', 'See you in [City]', 'We come at [Time]']) {
      const r = [await C.sendSMS({ to: '5135550142', message: 'Hi Sam. ' + b, leadId: 'G1' }), await C.sendEmail({ to: 'sam@example.test', subject: 'Hi', body: b, leadId: 'G1' })];
      ok('"' + b + '" goes nowhere', r.every((x) => x.success === false && x.error === 'unfilled') && posts.length === 0, r);
    }
    for (const b of ['Color: [Weathered Wood]', 'Shingles: [GAF HDZ], tarp [24x10]', 'Gutters [6 inch, white]']) {
      const n = posts.length;
      ok('"' + b + '" is not a blank and goes', (await C.sendSMS({ to: '5135550142', message: b, leadId: 'G1' })).success === true && posts.length === n + 1);
    }
    // The review sheet stays open, with what was typed still in it.
    const dom = makeDom(), w = { document: dom.document, NBDComms: C }; w.window = w;
    vm.runInNewContext(read('docs/pro/js/send-confirm.js'), { window: w, document: dom.document, setTimeout, Promise, String });
    let answer = 'waiting';
    w.NBDSendConfirm.ask({ channel: 'sms', name: 'Sam Sample', to: '5135550142', draft: 'This is [Your Company] roofing' }).then((v) => { answer = v; });
    const bg = dom.document.getElementById('sendConfirmModal'), send = bg.querySelector('[data-scm="send"]'), box = bg.querySelector('#scmBody');
    toasts.length = 0;
    click(dom, send); await new Promise((r) => setTimeout(r, 5));
    ok('Send keeps the review sheet open and says why', answer === 'waiting' && !!dom.document.getElementById('sendConfirmModal') && toasts[0] === 'Fill in the parts in [brackets] first.', [answer, toasts]);
    box.value = 'This is Joe with Sample Exteriors';
    click(dom, send); await new Promise((r) => setTimeout(r, 5));
    ok('fixed, it goes on', answer && answer.draft === 'This is Joe with Sample Exteriors', answer);
  }

  section('4. "Brief me" knows the day the lead came in');
  {
    const B = fn('lead-brief-logic.js');
    const at = Date.parse('2026-12-28T15:00:00Z'), now = Date.parse('2026-12-30T21:00:00Z');
    const facts = B.buildFacts({ lead: Object.assign({}, GUTTER, { createdAt: { toMillis: () => at } }), nowMs: now });
    const q = B.buildRequest(facts);
    ok('the prompt has both dates', /"cameIn":"Dec 28, 2026"/.test(q.messages[0].content) && /"today":"Dec 30, 2026"/.test(q.messages[0].content), q.messages[0].content.slice(0, 300));
    ok('and is told to use that date', /Never call it new today/.test(q.system));
    ok('without the AI it is on the list too', B.fallbackBrief(facts).bullets.includes('Lead came in Dec 28, 2026'));
    ok('no date on file: nothing is said', !/came in/.test(JSON.stringify(B.fallbackBrief(B.buildFacts({ lead: { firstName: 'Sam' }, nowMs: now })))));
  }

  section('5. The website lead: kept as typed, and the missing parts flagged');
  {
    const L = fn('lead-bridge-logic.js');
    const map = (data) => L.mapPublicLeadToLead({ collection: 'contact_leads', sourceId: 's', ownerUid: 'u', companyId: 'u', data: Object.assign({ firstName: 'sAM', lastName: 'mcSample', phone: '5135550142', service: 'Gutters' }, data) });
    const a = map({ address: '12 tEST st' });
    ok('the name and the street are saved exactly as they were typed', a.firstName === 'sAM' && a.lastName === 'mcSample' && a.address === '12 tEST st', a);
    ok('the card asks for the city, state and ZIP', /⚠ Address looks incomplete\. Ask for the city, state and ZIP$/m.test(a.notes), a.notes);
    ok('only what is missing is asked for', /Ask for the ZIP$/m.test(map({ address: '12 Test St, Dayton, OH' }).notes) && /Ask for the state and ZIP$/m.test(map({ address: '12 Test St, Dayton' }).notes));
    ok('a house number is not a ZIP', /city, state and ZIP/.test(map({ address: '12345 Test St' }).notes));
    for (const full of ['12 Test St, Dayton, OH 45402', '12 Test St Dayton 45402', '12 Test St, Covington, KY 41011-1234', '12 Test St, Dayton, OH 45402, USA', '12 Test St, Dayton, OH 45402.', '12 Test St, Dayton, OH 45402 U.S.A.']) ok('nothing is flagged on "' + full + '"', !/incomplete/.test(map({ address: full }).notes));
    const z = map({ address: '12 Test St', zip: '45402' });
    ok('a ZIP given in its own box is kept', z.address === '12 Test St, 45402' && !/incomplete/.test(z.notes), z.address);
    ok('two different ZIPs: the card asks which one is right', /⚠ Two ZIP codes given\. Ask which one is right$/m.test(map({ address: '12 Test St, Florence, KY 41042', zip: '45202' }).notes));
    ok('...also when the first one is followed by USA', /Two ZIP codes given/.test(map({ address: '12 Test St, Florence, KY 41042, USA', zip: '45202' }).notes));
    // Lincoln, 2026-12-31: any country spelling, not a list of them.
    for (const c of ['United States of America', 'U.S. of A.', 'America', 'EE. UU.']) {
      ok('...or by "' + c + '"', /Two ZIP codes given/.test(map({ address: '12 Test St, Florence, KY 41042, ' + c, zip: '45202' }).notes));
      ok('"45402, ' + c + '" has its ZIP', !/incomplete|Two ZIP/.test(map({ address: '12 Test St, Dayton, OH 45402, ' + c }).notes));
    }
    ok('a five-digit house number after a unit is not a ZIP, alone or beside one', /Ask for the ZIP$/m.test(map({ address: 'Apt 2, 10491 Test Rd, Dayton, OH' }).notes) && !/Two ZIP|incomplete/.test(map({ address: 'Apt 2, 10491 Test Rd, Dayton, OH', zip: '45402' }).notes) && !/Two ZIP|incomplete/.test(map({ address: '10491 Test Rd, Dayton, OH 45402' }).notes));
    ok('...and not added twice', map({ address: '12 Test St, Dayton, OH 45402', zip: '45402' }).address === '12 Test St, Dayton, OH 45402');
    const none = map({ missingAddress: true });
    ok('no address at all keeps its own line', /No address given/.test(none.notes) && !/incomplete/.test(none.notes));
  }

  section('6. The lien clock reads the state, or asks for it');
  {
    const J = fn('ky-insurance-law.js');
    const win = { NBDJurisdiction: J, document: { addEventListener() {}, readyState: 'loading' }, addEventListener() {} }; win.window = win;
    const api = {};
    for (const f of ['lien-clock', 'customer-lien-clock']) { const m = { exports: {} }; vm.runInNewContext(read('docs/pro/js/' + f + '.js'), { window: win, document: win.document, module: m, console, setTimeout, Date, Math }); api[f] = m.exports; }
    const C = api['customer-lien-clock'];
    const why = (lead) => { const m = C.buildModel(lead, { flagOn: true, LienClock: api['lien-clock'] }); return m.clock.supported ? m.state : m.clock.reason; };
    ok('no state on file: it asks for one', why({ address: '12 test st' }) === 'Add the state (OH or KY) to the property address to use this clock.', why({ address: '12 test st' }));
    ok('no comma, or only a ZIP: it works it out', why({ address: '12 Test St Goshen OH' }) === 'OH' && why({ address: '12 Test St, 41011' }) === 'KY');
    ok('a house number is not a ZIP', /^Add the state/.test(why({ address: '45202 Test St' })));
    // Lincoln, 2026-12-30: a wrong state gives a wrong lien date, so a disagreement gives none.
    const BAD = 'The state and ZIP on this property do not agree. Check the property address before using this clock.';
    const show = (lead) => { const m = C.buildModel(Object.assign({ lienLastWorkDate: '2026-12-01' }, lead), { flagOn: true, LienClock: api['lien-clock'], now: new Date(2026, 11, 30) }); return { m, h: C.html(m).replace(/<[^>]+>/g, ' ') }; };
    for (const lead of [{ address: '12 Test Street Florence OH 41042' }, { address: '12 Test Street Goshen KY 45122' }, { address: '12 Test St, Florence, OH 41042' }, { state: 'OH', address: '12 Test St, Florence, KY 41042' },
      { state: 'Ohio', address: '12 Test St', zip: '41042' }, { address: '12 Test St, Florence, KY 41042, 45202' }, { state: 'KY', address: '12 Test St, Dayton, OH' }, { address: '12 Test St, Dayton, OH 10001' },
      { address: '12 Test Street Florence OH 41042, USA' }, { address: '12 Test Street Florence, OH 41042.' }, { address: '12 Test St, Florence, OH 41042;' }, { address: '12 Test St, Florence, OH 41042-1234 U.S.A.' }, { address: '12 Test St, Florence, OH 41042, United States' }, { address: '12 Test St, Florence, OH 41042 US' },
      { address: '12 Test St, Florence, OH 41042, 45202' }, { address: '12 Test St, Florence, OH 41042, USA, 45202' },
      { address: '12 Test Street Florence OH 41042, United States of America' }, { address: '12 Test St, Florence, OH 41042 United States Of America.' }, { address: '12 Test St, Florence, OH 41042, America' }, { address: '12 Test St, Florence, OH 41042, EE. UU.' }, { address: '12 Test St, Florence, OH 41042, United States of America, 45202' }]) {
      const r = show(lead);
      ok('no date when they disagree: ' + JSON.stringify(lead), r.m.clock.steps.length === 0 && r.m.clock.supported === false && r.h.includes(BAD) && !/State used/.test(r.h), r.h);
    }
    // Lincoln, 2026-12-31: the shared reader (ky-insurance-law.js) dropped a state written before these endings.
    for (const c of ['USA', 'U.S.A.', 'US', 'U.S.', 'United States', 'United States of America', 'America']) {
      const r = show({ address: '12 Test Street Dayton OH, ' + c, zip: '41042' });
      ok('Ohio before "' + c + '" and a Kentucky ZIP in its own box: no date', r.m.clock.steps.length === 0 && r.h.includes(BAD), r.h);
      ok('...and Ohio is still read when they agree', J.stateFromAddress('12 Test Street Dayton OH, ' + c) === 'OH' && show({ address: '12 Test Street Dayton OH, ' + c, zip: '45402' }).m.clock.steps.length > 0);
    }
    // ...and before stray punctuation, with or without a country, or between the state and its ZIP.
    const ENDS = [',', ';', '!', '..', ' -', '"', ', USA', 'USA,', ', USA;', ', U.S.A.,', ' (USA)', ', (United States).', ', United States of America,', ' - United States', '; America!', ', U. S. A.'].map((e) => (/^[A-Z]/.test(e) ? ' ' + e : e));
    for (const end of ENDS) {
      ok('Ohio before ' + JSON.stringify(end) + ' and a Kentucky ZIP in its own box: no date', show({ address: '12 Test Street Dayton OH' + end, zip: '41042' }).m.clock.steps.length === 0
        && ['12 Test St, Dayton OH', '12 Test St, Dayton, Ohio', '12 Test St, Dayton, Ohio 45402', '12 Test St, Dayton, OH 45402-1234'].every((a) => J.stateFromAddress(a + end) === 'OH'));
    }
    ok('a state set off from its ZIP is read', ['Kentucky, 41042', 'KY, 41042', 'Kentucky - 41042', 'KY-41042', 'Kentucky; 41042, United States', 'Kentucky\n41042,'].every((a) => J.stateFromAddress('12 Test St, Florence, ' + a) === 'KY'));
    ok('a street or a town is still not a state', ['12 Oak Ct, 45202', '12 Oak Ct 45202;', '7 Ohio Pike, Covington,', '41042 US Highway 42', '12 Main St, Columbus', '8 America Ln,'].every((a) => J.stateFromAddress(a) === ''));
    ok('when they agree the date is as before, and the state is named', show({ state: 'Ohio', address: '12 Test St, Dayton, OH 45402', zip: '45402-1234' }).m.clock.steps[0].deadline === '2027-01-30' && /State used: Ohio /.test(show({ address: '12 Test St, Dayton, OH 45402' }).h));
    for (const end of [', USA', '.', ';', ' U.S.A.', ', United States', '-1234, US.', ', United States of America', ', America']) ok('"45402' + end + '" is read, and agrees', show({ address: '12 Test St, Dayton, OH 45402' + end }).m.clock.steps[0].deadline === '2027-01-30' && /Kentucky \(from ZIP\)/.test(show({ address: '12 Test St 41011' + end }).h));
    ok('a house number is still not a ZIP', show({ address: '41042 Test St, Dayton, OH' }).m.state === 'OH' && show({ address: '41042 US Highway 42, Dayton, OH 45402' }).m.state === 'OH');
    ok('...nor after a unit number, nor beside a ZIP', ['Apt 2, 41042 Test Rd, Dayton, OH', 'Apt 2, 41042 Test Rd, Dayton, OH 45402', '41042 Test, Dayton, OH 45402', '41042 Test'].map((address) => show({ address }).m.state).join() === 'OH,OH,OH,');
    ok('a state read from the ZIP says so', /State used: Kentucky \(from ZIP\)/.test(show({ address: '12 Test St, 41011' }).h) && !/from ZIP/.test(show({ address: '12 Test St, Covington, KY 41011' }).h));
    ok('it is named before a date is entered, and on a Kentucky insurance job', /State used: Ohio/.test(show({ state: 'OH', lienLastWorkDate: '' }).h) && /State used: Kentucky/.test(show({ state: 'KY', jobType: 'insurance' }).h));
    ok('another state is named, not called unsupported', why({ address: '5 Test Ln, Lawrenceburg, IN 47025' }) === 'This clock covers Ohio and Kentucky only. The property is in IN.');
  }
  done();
})().catch((e) => { console.log('  ✗ crashed: ' + (e && e.stack)); process.exit(1); });
