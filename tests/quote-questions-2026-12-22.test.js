/**
 * tests/quote-questions-2026-12-22.test.js — a customer asks a question or
 * asks for a change from the page that shows their quote.
 *
 *   A. it lands in the customer's one message thread, marked with what it is
 *      and which quote, on the timeline, in the bell and on the phone, once.
 *   B. the quote is never touched, and Accept still works after it.
 *   C. the link is checked like Accept / the estimate page; a refusal writes
 *      nothing.
 *   D. sent twice = recorded once; the daily limit is the message's own.
 *   E. the shared quote page carries the form, only where it can be filed.
 *   F. the form: both choices, a double tap, a lost answer, a refusal.
 *   G. the CRM shows it as a question or change request with the quote's name.
 *
 * Real handlers over tests/lib/doc-link-world.js; the real page script over a
 * few fake elements. Made-up data, no network.
 * Run: node tests/quote-questions-2026-12-22.test.js
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const H = require('./lib/doc-link-world');
const { loadInVm } = require('./lib/src-kit');

const { W, fnPath, mkReq, mkRes, flush, Timestamp, pushStub, ROOT } = H;
const read = (p) => (fs.existsSync(path.join(ROOT, p)) ? fs.readFileSync(path.join(ROOT, p), 'utf8') : '');

let passed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : '')); }
}

const worldLoad = Module._load;
const EXTRA = {
  './job-spine': { spineAfterDealAccept: async () => ({}), recordJobEvent: async () => ({}) },
  './photo-reencode': { reencodePhoto: async (b) => b },
  './deal-accepted-tier': Object.assign({}, require(fnPath('deal-accepted-tier.js')), { applyAcceptedTier: async () => {} }),
};
Module._load = function (request) {
  return Object.prototype.hasOwnProperty.call(EXTRA, request) ? EXTRA[request] : worldLoad.apply(this, arguments);
};
let pushFails = false;
pushStub.sendCustomNotification = async (uid, title, body, data) => { if (pushFails) throw new Error('down'); W.pushes.push({ uid, title, body, data }); return { sent: 1 }; };
pushStub.isNotificationEnabled = async () => true;

const PORTAL = require(fnPath('portal.js'));
const DEAL = require(fnPath('deal-acceptance.js'));

// ── fixtures ─────────────────────────────────────────────────────────────
const DAY = 86400000;
const DEALTOK = 'DEALTOKEN0000000000AB'; const PTOK = 'PORTALTOKEN00000000AB';
const at = (ms) => Timestamp.fromMillis(Date.now() + ms);
const PAGE = 'deal_rooms/own1/deal0001.html';
function world(patch) {
  pushFails = false;
  const docs = {
    'leads/lead-1': { userId: 'own1', companyId: 'co1', firstName: 'Tess', lastName: 'Harlow' },
    'estimates/est1': { userId: 'own1', companyId: 'co1', leadId: 'lead-1', name: 'Back roof & gutters', grandTotal: 1000, sentAt: 1, status: 'sent' },
    'deal_rooms/deal0001': { userId: 'own1', companyId: 'co1', leadId: 'lead-1', estimateId: 'est1', status: 'viewed', customerName: 'Tess Harlow', tiers: { better: { price: 1000 } } },
    ['deal_accept_tokens/' + DEALTOK]: { dealId: 'deal0001', ownerUid: 'own1', companyId: 'co1', leadId: 'lead-1', customerName: 'Tess Harlow', status: 'pending', htmlPath: PAGE, tierPrices: { better: 1000 }, estimateId: 'est1', expiresAt: at(5 * DAY) },
    ['portal_tokens/' + PTOK]: { leadId: 'lead-1', ownerUid: 'own1', companyId: 'co1', expiresAt: at(30 * DAY), uses: 1, maxUses: 100 },
    'companyProfile/co1': { brand: { legalName: 'Acme Roofing LLC' } },
    'users/own1': { companyId: 'co1' },
  };
  Object.keys(patch || {}).forEach((k) => { if (patch[k] === null) delete docs[k]; else docs[k] = Object.assign({}, docs[k], patch[k]); });
  H.resetWorld(docs);
  W.objects[PAGE] = { meta: {}, body: '<html><head></head><body><button id="submitBtn">ACCEPT</button></body></html>' };
}
const ask = async (body) => { const res = mkRes(); await PORTAL.sendPortalMessage(mkReq({ method: 'POST', body }), res); await flush(); return res; };
const RID = 'aaaaaaaaaaaaaaaaaaaa';
const onDeal = (more) => Object.assign({ dealToken: DEALTOK, kind: 'question', text: 'Is the porch included?', requestId: RID }, more || {});
const onEst = (more) => Object.assign({ token: PTOK, estimateId: 'est1', kind: 'change_request', text: 'Please leave the\nshed out <b>', requestId: RID }, more || {});
const under = (p) => Object.keys(W.docs).filter((k) => k.startsWith(p)).map((k) => W.docs[k]);
const written = () => under('leads/lead-1/').length + under('notifications/').length;
const frozen = () => JSON.stringify([W.docs['estimates/est1'], W.docs['deal_rooms/deal0001'], Object.assign({}, W.docs['deal_accept_tokens/' + DEALTOK], { messagesByDay: 0, lastMessageAt: 0 })]);

// ── a few fake elements for the page script ───────────────────────────────
function page(answers, metas) {
  const all = [];
  let active = null;
  const el = (tag) => {
    const e = { tag, id: '', className: '', style: {}, attrs: {}, on: {}, kids: [], textContent: '', value: '', hidden: false, disabled: false,
      setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(k, f) { this.on[k] = f; }, append(...k) { this.kids.push(...k); },
      insertAdjacentElement(where, x) { this.after = x; }, focus() { active = this; } };
    all.push(e); return e;
  };
  const accept = el('button'); accept.id = 'submitBtn';
  const sent = [];
  const M = metas || { 'nbd-quote-question': '/api/quote-question', 'nbd-deal-token': DEALTOK };
  const c = {
    document: { createElement: el, getElementById: (id) => all.find((e) => e.id === id) || null, querySelector: (s) => { const m = /name="([^"]+)"/.exec(s); return m && M[m[1]] ? { content: M[m[1]] } : null; } },
    crypto: require('crypto').webcrypto, setTimeout: (f, ms) => (ms === 20000 ? 0 : setImmediate(f)), clearTimeout() {},
    fetch: async (u, o) => { sent.push({ u, body: JSON.parse(o.body), raw: o.body }); const a = answers.shift(); if (!a) throw new TypeError('Failed to fetch'); return { status: a[0], json: async () => a[1] || {} }; },
  };
  c.window = c;
  vm.runInNewContext(read('docs/pro/js/quote-question.js') || '0', c);
  const by = (t) => all.find((e) => e.textContent === t) || el('none');
  const click = async (e) => { if (e.on.click && !e.disabled) e.on.click(); for (let i = 0; i < 20; i++) await H.tick(); };
  const g = (id) => c.document.getElementById(id) || el('none');
  return { c, accept, sent, answers, by, click, g, get active() { return active; }, type(t) { g('qqText').value = t; if (g('qqText').on.input) g('qqText').on.input(); }, msg: () => g('qqMsg').textContent };
}

(async () => {
  console.log('\nA. it reaches the contractor where they already answer');
  world();
  let r = await ask(onDeal());
  const row = under('leads/lead-1/portal_messages/')[0] || {};
  ok('the customer gets a yes with the company’s own name', r.statusCode === 200 && r.body.ok === true && r.body.company === 'Acme Roofing LLC', r.body);
  ok('one row in the customer’s thread, unread, from the customer, in their company', under('leads/lead-1/portal_messages/').length === 1 && row.source === 'homeowner' && row.text === 'Is the porch included?' && row.readByRecipient === false && row.companyId === 'co1' && row.ownerUid === 'own1', row);
  ok('marked a question, about that quote', row.kind === 'question' && row.estimateId === 'est1' && row.dealId === 'deal0001' && row.label === 'Question about quote: Back roof & gutters', row);
  ok('one bell row, one timeline row, the lead shows an unread message', under('notifications/').length === 1 && under('notifications/')[0].type === 'portal_message' && /^Question about/.test(under('notifications/')[0].title) && under('leads/lead-1/activity/').length === 1 && W.docs['leads/lead-1'].unreadHomeownerMessages === 1, under('notifications/'));
  ok('one phone alert, with no words of theirs in it', W.pushes.length === 1 && W.pushes[0].uid === 'own1' && /question/i.test(W.pushes[0].title) && !/porch|gutters/i.test(JSON.stringify(W.pushes)), W.pushes);
  ok('they hold a project page link, and the answer says so', r.body.projectPage === true && row.projectPage === true);
  world({ ['portal_tokens/' + PTOK]: null });
  r = await ask(onDeal());
  ok('with no project page link it says so to nobody but the contractor', r.body.projectPage === false && (under('leads/lead-1/portal_messages/')[0] || {}).projectPage === false, r.body);
  world({ ['portal_tokens/' + PTOK]: { revokedAt: at(-1) } });
  r = await ask(onDeal());
  ok('a turned-off project page link does not count', r.body.projectPage === false, r.body);
  world();
  r = await ask(onEst());
  const ch = under('leads/lead-1/portal_messages/')[0] || {};
  ok('the estimate page: a change request, words kept as written', r.statusCode === 200 && ch.kind === 'change_request' && /^Change request about quote: Back roof/.test(ch.label) && ch.text === 'Please leave the\nshed out <b>', ch);
  ok('…with its own phone alert', /change/i.test((W.pushes[0] || {}).title || ''), W.pushes);
  world({ 'leads/lead-1': { userId: 'boss', companyId: 'co1' } });
  await ask(onDeal());
  ok('it goes to the person who can answer that customer', (under('notifications/')[0] || {}).userId === 'boss');
  world(); pushFails = true;
  r = await ask(onDeal());
  ok('a push that fails does not fail the message', r.statusCode === 200 && written() === 3, r.body);
  world({ 'companyProfile/co1': null });
  ok('a company with no name set: none is made up', (await ask(onDeal())).body.company === '');

  console.log('\nB. the quote is untouched and can still be accepted');
  world();
  const before = frozen();
  await ask(onDeal()); await ask(onDeal({ kind: 'change_request', requestId: 'b'.repeat(20) })); await ask(onEst({ requestId: 'c'.repeat(20) }));
  ok('three messages, and not one field of the quote, deal or link moved', under('leads/lead-1/portal_messages/').length === 3 && frozen() === before);
  const acc = mkRes();
  await DEAL.submitDealAcceptance(mkReq({ method: 'POST', body: { token: DEALTOK, tier: 'better', signature: 'data:image/png;base64,' + 'A'.repeat(400), consent: true } }), acc);
  ok('Accept works after a question', acc.statusCode === 200 && acc.body.ok === true && W.docs['deal_rooms/deal0001'].status === 'accepted', acc.body);

  console.log('\nC. the link is checked; a refusal writes nothing');
  const T = 'deal_accept_tokens/' + DEALTOK; const P = 'portal_tokens/' + PTOK;
  const refused = async (name, patch, body, code) => {
    world(patch);
    const x = await ask(body);
    ok(name, x.statusCode === code && typeof (x.body || {}).error === 'string' && written() === 0 && W.pushes.length === 0, { code: x.statusCode, body: x.body, written: written() });
  };
  await refused('quote page: expired or replaced', { [T]: { expiresAt: at(-1000), revokedAt: at(-1000) } }, onDeal(), 410);
  await refused('quote page: already accepted', { [T]: { status: 'accepted' } }, onDeal(), 409);
  await refused('quote page: accepted on another link', { 'deal_rooms/deal0001': { status: 'accepted' } }, onDeal(), 409);
  await refused('quote page: signed another way', { 'estimates/est1': { signatureStatus: 'signed' } }, onDeal(), 409);
  await refused('quote page: the deal was removed', { 'deal_rooms/deal0001': null }, onDeal(), 410);
  await refused('quote page: a customer of another company', { 'leads/lead-1': { userId: 'x', companyId: 'co-other' } }, onDeal(), 403);
  await refused('quote page: no customer to file it on', { [T]: { leadId: null } }, onDeal(), 410);
  await refused('quote page: unknown link', {}, onDeal({ dealToken: 'NOSUCHTOKEN000000' }), 404);
  await refused('estimate page: expired', { [P]: { expiresAt: at(-1000) } }, onEst(), 410);
  await refused('estimate page: a rep’s own preview', { [P]: { purpose: 'preview' } }, onEst(), 403);
  await refused('estimate page: another customer’s estimate', { 'estimates/est1': { leadId: 'lead-2' } }, onEst(), 403);
  await refused('estimate page: another company’s estimate', { 'estimates/est1': { companyId: 'co-other' } }, onEst(), 403);
  await refused('estimate page: not shared with them', { 'estimates/est1': { sentAt: null } }, onEst(), 403);
  await refused('estimate page: another company holds the customer now', { 'leads/lead-1': { companyId: 'co-other' } }, onEst(), 404);
  await refused('nothing written', {}, onDeal({ text: '   ' }), 400);
  await refused('too long is refused, never cut short', {}, onDeal({ text: 'x'.repeat(2001) }), 400);
  await refused('an unknown kind', {}, onDeal({ kind: 'constructor' }), 400);
  await refused('a link that is not a link', {}, onDeal({ dealToken: '../leads/x' }), 400);

  console.log('\nD. once, and not without end');
  world();
  await ask(onDeal());
  r = await ask(onDeal());
  ok('the same request again: yes, and nothing twice', r.statusCode === 200 && r.body.repeat === true && written() === 3 && W.docs['leads/lead-1'].unreadHomeownerMessages === 1 && W.pushes.length === 1, { b: r.body, w: written() });
  W.docs[T] = Object.assign({}, W.docs[T], { expiresAt: at(-1) });
  ok('…even when the link ran out between the two tries', (await ask(onDeal())).statusCode === 200);
  world({ [T]: { messagesByDay: { [new Date().toISOString().slice(0, 10)]: 30 } } });
  r = await ask(onDeal());
  ok('the 31st message of the day is refused, in words', r.statusCode === 429 && /limit/i.test(r.body.error) && written() === 0, r.body);
  world();
  const plain = await ask({ token: PTOK, text: 'hello' });
  ok('the project page’s own message is as it was', plain.statusCode === 200 && !('kind' in under('leads/lead-1/portal_messages/')[0]) && under('notifications/')[0].title === 'New message from homeowner');

  console.log('\nE. the shared quote page');
  const open = async () => { const res = mkRes(); await DEAL.getDealRoom(mkReq({ path: '/deal/' + DEALTOK }), res); return res; };
  world();
  r = await open();
  ok('the page loads the form and says where it posts', /name="nbd-quote-question" content="\/api\/quote-question"/.test(r.body) && /src="\/pro\/js\/quote-question\.js\?v=\d+" defer/.test(r.body));
  ok('…and its policy allows that one file', /\/pro\/js\/quote-question\.js/.test(r.headers['Content-Security-Policy']) && !/script-src [^;]*'self'/.test(r.headers['Content-Security-Policy']));
  world({ [T]: { leadId: null } });
  ok('no customer on the deal: no form', !/quote-question/.test((await open()).body));
  ok('hosting sends it to the message endpoint', JSON.parse(read('firebase.json')).hosting.rewrites.some((x) => x.source === '/api/quote-question' && x.function.functionId === 'sendPortalMessage'));

  console.log('\nF. the form');
  {
    let p = page([[200, { ok: true, company: 'Acme Roofing LLC', projectPage: true }]]);
    ok('two choices under Accept, the form closed', !!p.accept.after && p.g('qqForm').hidden === true && p.by('Ask a question').attrs['aria-expanded'] === 'false');
    await p.click(p.by('Request a change'));
    ok('a choice opens the one form with its own label, ready to type', p.g('qqForm').hidden === false && !!p.by('What would you like changed?').htmlFor && p.active === p.g('qqText') && p.by('Request a change').attrs['aria-expanded'] === 'true');
    p.type('Leave the shed out');
    await p.click(p.by('Ask a question'));
    ok('switching keeps the words', p.g('qqText').value === 'Leave the shed out' && !!p.by('Your question').htmlFor);
    await p.click(p.by('Request a change'));
    const s = p.by('Send');
    s.on.click(); s.on.click(); await p.click(p.by('nothing'));
    ok('a double tap sends once', p.sent.length === 1 && p.sent[0].u === '/api/quote-question' && p.sent[0].body.kind === 'change_request' && p.sent[0].body.dealToken === DEALTOK && p.sent[0].body.requestId.length === 32, p.sent);
    ok('it says who will answer, and no time or way', p.msg() === 'Sent. Acme Roofing LLC will get back to you. Your message is also on your project page.' && p.g('qqForm').hidden === true && p.g('qqText').value === '' && p.active === p.g('qqMsg'), p.msg());
    p = page([[200, { ok: true, company: '', projectPage: false }]]);
    await p.click(p.by('Ask a question')); p.type('Hi'); await p.click(p.by('Send'));
    ok('no name, no project page: neither is claimed', p.msg() === 'Sent. Your contractor will get back to you.', p.msg());
    p = page([null, [200, { ok: true, company: 'A' }]]);
    await p.click(p.by('Ask a question')); p.type('Hi'); await p.click(p.by('Send'));
    ok('a lost answer: asked again with the same request', p.sent.length === 2 && p.sent[0].raw === p.sent[1].raw && /^Sent\./.test(p.msg()));
    p = page([null, [503]]);
    await p.click(p.by('Ask a question')); p.type('Hi'); await p.click(p.by('Send'));
    ok('still no answer: it says it could not confirm, never that it failed', /could not confirm/.test(p.msg()) && p.g('qqMsg').attrs.role === 'alert' && p.g('qqText').value === 'Hi' && p.by('Check again').disabled === false, p.msg());
    p.answers.push([200, { ok: true, repeat: true, company: 'A' }]);
    await p.click(p.by('Check again'));
    ok('…and Check again sends that very request', p.sent[2].raw === p.sent[0].raw && /^Sent\./.test(p.msg()));
    p = page([null, null, [200, { ok: true }]]);
    await p.click(p.by('Ask a question')); p.type('Hi'); await p.click(p.by('Send')); p.type('Hi there'); await p.click(p.by('Send'));
    ok('new words after that are a new message', p.sent[2].body.requestId !== p.sent[0].body.requestId && p.sent[2].body.text === 'Hi there');
    p = page([[410, { error: 'This link has expired.', code: 'expired' }]]);
    await p.click(p.by('Ask a question')); p.type('Hi'); await p.click(p.by('Send'));
    ok('a refusal is said and the words are kept', p.msg() === 'This link has expired.' && p.g('qqText').value === 'Hi' && p.sent.length === 1);
    p = page([[429, { error: 'Too many requests' }]]);
    await p.click(p.by('Ask a question')); p.type('  '); await p.click(p.by('Send'));
    ok('nothing written: nothing sent', p.sent.length === 0 && /Write your message/.test(p.msg()));
    p.type('Hi'); await p.click(p.by('Send'));
    ok('too fast: told to wait', /Wait a minute/.test(p.msg()));
    await p.click(p.by('Cancel'));
    ok('Cancel closes it and goes back to the choice', p.g('qqForm').hidden === true && p.msg() === '' && p.active === p.by('Ask a question'));
    ok('a rep’s preview of the page has no form', !page([], {}).accept.after);
    ok('the estimate page puts the same form in, and prints without it', /NBDQuoteQuestion/.test(read('docs/pro/js/estimate-view.js')) && /js\/quote-question\.js\?v=\d+" defer><\/script>\s*<script src="js\/estimate-view\.js/.test(read('docs/pro/estimate-view.html')) && /@media print[^\n]*\.ev-ask \{ display: none/.test(read('docs/pro/estimate-view.html')));
  }

  console.log('\nG. in the CRM');
  {
    world({ ['portal_tokens/' + PTOK]: null });
    await ask(onDeal({ kind: 'change_request', text: 'No <img src=x> shed\nplease' }));
    const id = Object.keys(W.docs).find((k) => k.startsWith('leads/lead-1/activity/')) || 'x';
    const tl = require(path.join(ROOT, 'docs/pro/js/call-timeline.js')).fromActivity(id.split('/').pop(), W.docs[id]);
    ok('the timeline names it and the quote', !!tl && tl.title === 'Change request about quote: Back roof & gutters' && /shed/.test(tl.desc) && tl.type === 'communication' && !isNaN(tl.time), tl);
    const node = () => ({ style: {}, className: '', innerHTML: '', kids: [], on: {}, value: '', textContent: '', querySelectorAll: () => [], appendChild(x) { this.kids.push(x); }, addEventListener(k, f) { this.on[k] = f; }, removeEventListener() {} });
    const els = { repMsgThread: node(), repMsgText: node(), repMsgSend: node() };
    let snapCb = null; const asked = [];
    const ctx = loadInVm('docs/pro/js/customer-realtime.module.js', {
      document: { getElementById: (i) => els[i] || null, createElement: node }, collection: () => ({}), query: () => ({}), where: () => ({}), orderBy: () => ({}), limit: () => ({}),
      onSnapshot: (q, cb) => { snapCb = cb; return () => {}; }, getFunctions: () => ({}), httpsCallable: () => async () => ({ data: { success: true } }), setTimeout: () => 0,
      nbdConfirm: async (m) => { asked.push(m); return false; },
    }, { esm: true });
    ctx.mountMessages({ leadId: 'lead-1', db: {} });
    const rows = [{ source: 'homeowner', text: 'hello', createdAt: at(-5000) }].concat(under('leads/lead-1/portal_messages/'));
    snapCb({ forEach: (cb) => rows.forEach((d, i) => cb({ id: 'm' + i, data: () => d })) });
    const [a, b] = els.repMsgThread.kids.map((k) => k.innerHTML);
    ok('the thread shows which quote it is about', /Change request about quote: Back roof &amp; gutters/.test(b) && !/about quote/.test(a), b);
    ok('…with the customer’s words escaped', /No &lt;img src=x&gt; shed/.test(b) && !/<img/.test(b));
    ok('…and says when a reply there would not reach them', /no project page link/.test(b) && !/no project page link/.test(a));
    els.repMsgText.value = 'Sure'; await els.repMsgSend.on.click();
    ok('the send question says it too', asked.length === 1 && /no project page link/.test(asked[0]), asked);
  }

  console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { fails.forEach((f) => console.log('  FAILED: ' + f)); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
