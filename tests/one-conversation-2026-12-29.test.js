/**
 * tests/one-conversation-2026-12-29.test.js: one conversation per customer (flag customerConversation, off).
 *
 *   A. rows: every source becomes a row with a kind, a direction and a time
 *   B. one list: time order, no doubles, no gap hidden while older pages wait
 *   C. who owes a reply
 *   D. urgent is a word list
 *   E. the inbox: whose last message is from them, urgent first
 *   F. the customer page section, run for real on a small fake page: same queries and roles as today, one failing
 *      source is named, customer text is escaped, nothing is written
 *   G. the dashboard list, the same way: nothing sends
 *   H. it is off, and costs nothing while off
 *
 * Made-up people and numbers. Run: node tests/one-conversation-2026-12-29.test.js
 */
'use strict';
process.env.TZ = 'America/New_York';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const X = require(path.join(ROOT, 'docs/pro/js/conversation-logic.js'));
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
const NOW = Date.parse('2026-12-29T15:00:00-05:00'), H = 3600000, D = 24 * H;
const ts = (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) });

(async () => {
  console.log('\nA. rows');
  ok('a text sent from here', (({ kind, dir, ms, unsent }) => kind === 'text' && dir === 'out' && ms === NOW && !unsent)(X.fromSmsLog('1', { date: ts(NOW), body: 'Hi', status: 'sent' })));
  ok('a text that never left says so', X.fromSmsLog('1', { date: ts(NOW), refused: true, status: 'failed' }).status === 'Not sent, no texting consent' && X.fromSmsLog('1', { date: ts(NOW), status: 'undelivered' }).unsent === true);
  ok('a text they sent; any other note is not a message', X.fromLeadNote('n', { type: 'sms', direction: 'incoming', body: 'Hello', createdAt: ts(NOW) }).dir === 'in' && X.fromLeadNote('n', { text: 'gate code' }) === null);
  ok('phone texts go both ways', X.fromPhoneText('p', { direction: 'inbound', sentAtMs: NOW, body: 'x' }).dir === 'in' && X.fromPhoneText('p', { direction: 'outbound', sentAtMs: NOW, body: 'x' }).dir === 'out');
  ok('an email shows its subject', X.fromEmail('e', { subject: 'Your quote', date: ts(NOW) }).text === 'Your quote');
  ok('portal: theirs and ours', X.fromPortal('m', { source: 'homeowner', text: 'Q', createdAt: ts(NOW) }).dir === 'in' && X.fromPortal('m', { source: 'rep', text: 'A', createdAt: ts(NOW) }).dir === 'out');
  const call = (o) => X.fromCall(Object.assign({ _id: 'c', _kind: 'phone', startedAtMs: NOW, direction: 'inbound', status: 'noted' }, o));
  ok('calls: answered, missed, made', call({}).missed === false && call({ status: 'short' }).title === 'Missed call' && call({ direction: 'outbound' }).dir === 'out');
  ok('a personal or spam call is not in the conversation', call({ callType: 'personal' }) === null && call({ callType: 'spam' }) === null);
  ok('a call opens its own card', call({}).jump === 'call:phone:c' && X.fromCall({ _id: 'bland_calls__9', _kind: 'thursday', startedAt: ts(NOW), issue: 'Leak' }).jump === 'call:9');
  ok('a pressed button is a start, not a sent message', X.fromTap('t', { type: 'sms', timestamp: ts(NOW) }).title === 'Text started from here' && X.fromTap('t', { type: 'note' }) === null);

  const L0 = require(path.join(ROOT, 'functions/lead-bridge-logic.js'));
  const card = Object.assign(L0.mapPublicLeadToLead({ collection: 'contact_leads', sourceId: 's1', ownerUid: 'o', companyId: 'o', data: { firstName: 'Pat', phone: '5135550142', message: 'He said “fine”.\nIt is leaking', source: 'message-box:/about' } }), { createdAt: ts(NOW - 5 * D) });
  card.notes += '\n\nCalled him, water in the attic';
  const r1 = X.leadRows(card);
  ok('a website message is read back whole, without the rep\'s note under it', r1.length === 1 && r1[0].kind === 'site' && r1[0].text === 'He said “fine”.\nIt is leaking', r1);
  const CM = require(path.join(ROOT, 'functions/customer-match-logic.js'));
  const again = L0.mapPublicLeadToLead({ collection: 'contact_leads', sourceId: 's2', ownerUid: 'o', companyId: 'o', data: { firstName: 'Pat', phone: '5135550142', message: 'Any news?', source: 'message-box:/' } });
  const nowIso = new Date(NOW - H).toISOString();
  Object.assign(card, CM.attachPatch(card, again, { nowIso, sourceId: 's2', label: again.source }));
  const r2 = X.leadRows(card);
  ok('a second message from the same person joins with its own time', r2.length === 2 && r2[1].text === 'Any news?' && r2[1].ms === Date.parse(nowIso) && r2[1].dayOnly === false, r2);
  const other = X.leadRows({ publicLeadId: 'x', createdAt: ts(NOW), source: 'Website — Contact form', sourcePage: 'page-form:/', notes: 'Service: Roof' });
  ok('any other request says what it was and quotes nobody', other[0].kind === 'request' && other[0].title === 'Website — Contact form' && other[0].text === '');

  console.log('\nB. one list');
  const row = (id, ms, o) => Object.assign({ id, kind: 'text', dir: 'in', ms, text: 't' + id, title: '' }, o);
  ok('oldest first, each once, undated ones dropped', X.merge([row('sms:2', 200), row('sms:1', 100), row('sms:1', 100), row('sms:3', 0)]).map((r) => r.id).join() === 'sms:1,sms:2');
  ok('the same text kept in two places is one row', X.merge([row('note:1', NOW, { text: 'Hello there!' }), row('sms:9', NOW + 60000, { text: 'hello there' })]).length === 1);
  ok('the same words an hour apart, or twice in one place, are two', X.merge([row('note:1', NOW, { text: 'ok' }), row('sms:9', NOW + H, { text: 'ok' })]).length === 2 && X.merge([row('sms:1', NOW, { text: 'ok' }), row('sms:2', NOW + 1000, { text: 'ok' })]).length === 2);
  const tap = row('tap:1', NOW, { kind: 'call', dir: 'out', tap: true, text: '' });
  ok('a tap gives way to the call it started, and stays when there is none', X.merge([tap, row('call:1', NOW + 60000, { kind: 'call', dir: 'out' })]).length === 1 && X.merge([tap]).length === 1);
  const s = X.shown([row('a', 10), row('b', 50), row('c', 90)], [{ oldestMs: 40, more: true }, { oldestMs: 5, more: false }]);
  ok('nothing is shown below a gap; it waits for the next page', s.rows.map((r) => r.id).join() === 'b,c' && s.more === true);
  ok('all read: everything shows', X.shown([row('a', 10)], [{ oldestMs: 40, more: false }]).rows.length === 1);

  console.log('\nC. who owes a reply');
  const inn = row('note:1', NOW - 2 * H), out = row('sms:1', NOW - H, { dir: 'out' });
  ok('they wrote last: you', X.owes([inn], {}).who === 'us');
  ok('you wrote last: them', X.owes([inn, out], {}).who === 'them');
  ok('a text that never left is not an answer', X.owes([inn, Object.assign({}, out, { unsent: true })], {}).who === 'us');
  ok('a call somebody answered settles it; a missed one does not', X.owes([inn, row('call:1', NOW, { kind: 'call' })], {}).who === 'nobody' && X.owes([row('call:1', NOW, { kind: 'call', missed: true })], {}).who === 'us');
  ok('the lead\'s own stamps count too', X.owes([], { lastInboundAt: ts(NOW) }).who === 'us' && X.owes([], { lastInboundAt: ts(NOW - H), lastContactedAt: ts(NOW) }).who === 'nobody');

  console.log('\nD. urgent words');
  for (const [t, want] of [['The roof is LEAKING', 'leaking'], ['water coming in, can you come today?', 'water,today'], ['It’s an emergency', 'emergency'], ['no leaks so far', ''], ['It isn’t urgent', ''], ['the leak stopped', 'leak'], ['ice and water shield question', ''], ['When can you start?', ''], ['watertight', ''], ['', '']]) {
    ok(JSON.stringify(t) + ' → ' + (want || 'none'), X.urgentWords(t).join() === want, X.urgentWords(t));
  }

  console.log('\nE. the inbox');
  const leads = [
    { id: 'asked', firstName: 'Ann', lastInboundAt: ts(NOW - 5 * H), lastInboundVia: 'sms', phone: '5135550101' },
    { id: 'answered', firstName: 'Bob', lastInboundAt: ts(NOW - 5 * H), lastContactedAt: ts(NOW - H) },
    { id: 'portal', firstName: 'Cy', lastHomeownerMessageAt: ts(NOW - H), lastRepMessageAt: ts(NOW - D) },
    { id: 'newlead', firstName: 'Di', publicLeadId: 'z', createdAt: ts(NOW), source: 'Thumbtack' },
    { id: 'gone', deleted: true, lastInboundAt: ts(NOW) }, { id: 'arch', archived: true, lastInboundAt: ts(NOW) },
    { id: 'lost', stage: 'lost', stageStartedAt: ts(NOW), lastInboundAt: ts(NOW - H) },
    { id: 'phone', firstName: 'Ed' }, { id: 'phoneAnswered', firstName: 'Flo' },
    Object.assign({ id: 'site', firstName: 'Gus' }, card, { firstName: 'Gus' })
  ];
  const texts = [{ leadId: 'phone', direction: 'inbound', sentAtMs: NOW - 3 * H, body: 'Water is pouring in' }, { leadId: 'phoneAnswered', direction: 'outbound', sentAtMs: NOW, body: 'ok' }, { leadId: 'phoneAnswered', direction: 'inbound', sentAtMs: NOW - H, body: 'hi' }];
  const box = X.inbox(leads, texts, NOW);
  ok('only customers whose last message is from them, newest first', box.map((r) => r.leadId).join() === 'portal,site,phone,asked', box.map((r) => r.leadId));
  ok('the words already known are there; the rest are read later', box.find((r) => r.leadId === 'phone').text === 'Water is pouring in' && box.find((r) => r.leadId === 'site').text === 'Any news?' && box.find((r) => r.leadId === 'asked').text === null);
  ok('urgent first, then newest', X.rank(box, NOW).map((r) => r.leadId).join() === 'phone,portal,site,asked');
  ok('an old "today" is not urgent', X.rank([{ ms: NOW - 30 * D, text: 'come today' }], NOW)[0].words.length === 0);

  // ── F. the section, on a small fake page ─────────────────────────────────
  console.log('\nF. the customer page section');
  function page(o) {
    const els = {}, queries = [], writes = [], scrolled = [];
    const mk = (id) => ({ id, style: {}, dataset: {}, attrs: {}, listeners: {}, childElementCount: 0, hidden: false, innerHTML: '', textContent: '', clicked: 0,
      classList: { add() {}, remove() {}, contains: () => false }, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] || null; },
      addEventListener(t, f) { this.listeners[t] = f; }, querySelector: () => null, contains: () => false, scrollIntoView() { scrolled.push(id); }, focus() { this.focused = true; }, click() { this.clicked++; },
      insertBefore(n) { els[n.id || 'link'] = n; if (n.id === 'conversationTab') els.conversationBody = mk('conversationBody'); } });
    const parent = mk('main');
    ['messagesTab', 'repMsgText', 'emailLink', 'callsTab', 'commsPanelTitle'].forEach((id) => { els[id] = mk(id); els[id].parentNode = parent; });
    els.emailLink.attrs.href = 'mailto:pat@example.com';
    const textBtn = mk('textBtn'), link = mk('tabLink'); link.parentNode = parent;
    const document = { activeElement: null, getElementById: (id) => els[id] || null, createElement: () => mk(''), querySelectorAll: () => [],
      querySelector: (q) => (/roof="text"/.test(q) ? textBtn : (/messagesTab/.test(q) ? link : null)) };
    const snap = (rows) => ({ docs: rows.map((d) => ({ id: d.id, data: () => d })) });
    const window = {
      document, console: { warn() {}, log() {} }, setTimeout, clearTimeout, Promise, Date, location: { hash: '' }, NBDConversationLogic: X,
      ScriptLoader: { load: async () => {} }, auth: { currentUser: { uid: 'u1' } }, db: {}, _customerId: 'L1', _userClaims: o.claims || {},
      _leadDoc: Object.assign({ stage: 'negotiating', scheduledDate: '2099-05-01' }, o.lead), stageLabel: () => 'Negotiating', _nbdInvoicePanel: o.invoice, _nbdCalls: { leadId: 'L1', calls: o.calls || [], failed: o.callsFailed || [] },
      where: (f, op, v) => f + '=' + v, orderBy: (f, d) => 'by ' + f + ' ' + d, limit: (n) => 'limit ' + n, collection: (db, ...p) => p.join('/'), query: (c, ...p) => ({ c, p }),
      getDocs: async (q) => { queries.push(q.c + ' | ' + q.p.join(' | ')); const v = (o.data || {})[q.c.replace('leads/L1/', '')]; if (v === 'deny') { const e = new Error('no'); e.code = 'permission-denied'; throw e; } return snap(v || []); },
      updateDoc: (...a) => writes.push(a), addDoc: (...a) => writes.push(a)
    };
    window.window = window;
    vm.runInNewContext(read('docs/pro/js/conversation-panel.js'), window, { filename: 'conversation-panel.js' });
    return { window, els, queries, writes, scrolled, textBtn, html: () => (els.conversationBody || {}).innerHTML || '', click: (d) => els.conversationTab.listeners.click({ target: { closest: () => ({ dataset: d }) } }) };
  }
  const bad = '<img src=x onerror=alert(1)>';
  const data = {
    sms_log: [{ id: 's1', date: ts(NOW - H), body: 'On my way', status: 'sent' }], email_log: 'deny',
    notes: [{ id: 'n1', type: 'sms', direction: 'incoming', body: bad, createdAt: ts(NOW - 2 * H) }, { id: 'n2', text: 'gate code 1234', createdAt: ts(NOW) }],
    portal_messages: [{ id: 'p1', source: 'homeowner', text: 'What color?', label: bad, createdAt: ts(NOW - 3 * H) }],
    phone_texts: [{ id: 't1', direction: 'inbound', sentAtMs: NOW - 4 * H, body: 'From my phone' }],
    communications: [{ id: 'c1', type: 'email', timestamp: ts(NOW - 5 * H) }]
  };
  {
    const p = page({ data, invoice: { leadId: 'L1', owedCents: 125000 }, calls: [{ _id: 'c', _kind: 'phone', direction: 'inbound', startedAtMs: NOW - 6 * H, status: 'noted', summary: 'Asked about gutters', durationSec: 65 }] });
    await settle();
    const h = p.html();
    const order = ['Asked about gutters', 'Email started from here', 'From my phone', 'What color?', '&lt;img src=x onerror=alert(1)&gt;</div>', 'On my way'].map((t) => h.lastIndexOf(t));
    ok('texts, calls, emails, portal messages and taps in one list, in time order', order.every((x, i) => x > 0 && (!i || x > order[i - 1])), order);
    ok('customer text is escaped everywhere', !h.includes('<img') && h.includes('&lt;img src=x'));
    ok('one source failing is named, and the rest still shows', /Could not load: emails\. The rest is here\./.test(h) && /On my way/.test(h));
    ok('a rep\'s note is not a message', !/gate code/.test(h));
    ok('the facts are on top: stage, next, owed, last contact, reply owed', /<dt>Stage<\/dt><dd>Negotiating/.test(h) && /<dt>Next<\/dt><dd>Job: 2099-05-01/.test(h) && /<dt>Owed<\/dt><dd>\$1,250</.test(h) && /<dt>Last contact<\/dt><dd>Text, from you/.test(h) && /<dt>Reply owed<\/dt><dd>Them/.test(h), h.slice(0, 700));
    ok('nothing is written', p.writes.length === 0);
    const q = p.queries.join('\n');
    ok('own scope, the queries the page already makes', /sms_log \| leadId=L1 \| uid=u1 \| by date desc \| limit 25/.test(q) && /phone_texts \| leadId=L1 \| userId=u1 \| by sentAtMs desc \| limit 25/.test(q) && /communications \| leadId=L1 \| userId=u1/.test(q), p.queries);
    p.click({ cnvReply: 'text' }); p.click({ cnvReply: 'email' });
    ok('Text and Email press the page\'s own buttons', p.textBtn.clicked === 1 && p.els.emailLink.clicked === 1);
    p.click({ cnvReply: 'portal' });
    ok('Project page goes to its box', p.els.repMsgText.focused === true && p.scrolled.includes('messagesTab'));
    p.click({ cnvOpen: 'commsPanelTitle' });
    ok('Open goes to the original', p.scrolled.includes('commsPanelTitle'));
  }
  {
    const p = page({ data: { sms_log: data.sms_log }, claims: { role: 'viewer', companyId: 'co' } });
    await settle();
    ok('a viewer: no phone texts read, no reply buttons, and told so', !p.queries.some((q) => /^phone_texts/.test(q)) && !/data-cnv-reply/.test(p.html()) && /not shown to a viewer/.test(p.html()));
    ok('a team role reads the company\'s log, as Recent Communications does', p.queries.some((q) => /^sms_log \| leadId=L1 \| companyId=co/.test(q)));
    ok('no invoices for this role: no Owed fact', !/<dt>Owed/.test(p.html()));
  }
  {
    const many = Array.from({ length: 25 }, (_, i) => ({ id: 'm' + i, date: ts(NOW - i * H), body: 'msg ' + i, status: 'sent' }));
    const p = page({ data: { sms_log: many, portal_messages: [{ id: 'old', source: 'homeowner', text: 'very old one', createdAt: ts(NOW - 90 * D) }] } });
    await settle();
    ok('a full page means there is more: older rows wait behind Show older', /Show older/.test(p.html()) && !/very old one/.test(p.html()) && /msg 24/.test(p.html()));
  }
  {
    const p = page({ data: Object.fromEntries(Object.keys(data).map((k) => [k, 'deny'])), callsFailed: ['recorded calls'] });
    await settle();
    ok('every source failing still paints, and names them', /Could not load: /.test(p.html()) && /recorded calls/.test(p.html()) && /No messages or calls/.test(p.html()));
  }

  // ── G. the dashboard list ────────────────────────────────────────────────
  console.log('\nG. the dashboard list');
  {
    const calls = [], updates = [], reads = []; let overlay = null; let btn = null;
    const mk = (tag) => { const kids = {}; return { tag, dataset: {}, listeners: {}, innerHTML: '', textContent: '', addEventListener(t, f) { this.listeners[t] = f; }, remove() { this.removed = true; }, insertAdjacentElement(_, e) { btn = e; }, querySelector(q) { return (kids[q] = kids[q] || mk(q)); }, focus() {} }; };
    const flag = { on: true };
    const window = {
      document: { activeElement: null, getElementById: (id) => (id === 'followUpBoardBtn' ? mk('x') : (id === 'conversationInboxBtn' ? btn : null)), createElement: mk, body: { appendChild: (e) => { overlay = e; } } },
      console: { warn() {} }, Date: class extends Date { static now() { return NOW; } }, addEventListener() {}, NBDConversationLogic: X, NBDFlags: { enabled: (n) => n === 'customerConversation' && flag.on }, _user: { uid: 'u1' }, _userClaims: {}, db: {},
      _leads: [{ id: 'asked', firstName: bad, lastInboundAt: ts(NOW - 5 * H), lastInboundVia: 'sms', phone: '5135550101' }, { id: 'portal', firstName: 'Cy', lastHomeownerMessageAt: ts(NOW - H) }, { id: 'quiet', firstName: 'Zed', lastContactedAt: ts(NOW) }],
      where: (f, op, v) => f + '=' + v, orderBy: (f) => 'by ' + f, limit: (n) => 'limit ' + n, collection: (db, ...p) => p.join('/'), query: (c, ...p) => ({ c, p }), doc: (db, ...p) => p.join('/'), serverTimestamp: () => 'TS',
      getDocs: async (q) => { reads.push(q.c); if (q.c === 'leads/portal/portal_messages') throw new Error('offline'); return { docs: q.c === 'leads/asked/notes' ? [{ id: 'n', data: () => ({ type: 'sms', direction: 'incoming', body: 'Emergency! ' + bad, createdAt: ts(NOW) }) }] : [] }; },
      updateDoc: async (ref, patch) => { updates.push([ref, patch]); }, NBDEstimateFollowups: { callable: async (n, d) => { calls.push([n, d]); return { status: 'filed', message: 'Draft filed.' }; } }
    };
    window.window = window;
    vm.runInNewContext(read('docs/pro/js/conversation-inbox.js'), window, { filename: 'conversation-inbox.js' });
    ok('a button with the count, beside Follow-ups', btn && btn.id === 'conversationInboxBtn' && btn.querySelector('.cnv-btn-n').textContent === '2');
    btn.listeners.click(); await settle();
    const html = () => overlay.querySelector('.cnv-inbox').innerHTML;
    ok('urgent first, with the words that made it urgent', html().indexOf('Says emergency') > 0 && html().indexOf('Says emergency') < html().indexOf('Cy'), html().slice(0, 300));
    ok('names and messages are escaped', !html().includes('<img') && html().includes('&lt;img'));
    ok('a message that could not be read keeps its row and says so', /Could not load the message/.test(html()));
    ok('only the customers on the list are read', !reads.some((r) => /quiet/.test(r)));
    const press = async (cni, id) => { overlay.listeners.click({ target: { closest: () => ({ dataset: { cni, id } }) } }); await settle(); };
    await press('draft', 'asked');
    ok('Draft text files a draft through the existing callable, by template name, no words of the customer\'s', JSON.stringify(calls) === JSON.stringify([['fileLeadTextDraft', { leadId: 'asked', template: 'fu_reply_ack' }]]) && /Draft waiting/.test(html()), calls);
    await press('replied', 'portal');
    ok('I replied stamps one field and the row leaves', updates.length === 1 && updates[0][0] === 'leads/portal' && JSON.stringify(updates[0][1]) === '{"lastOutboundAt":"TS"}' && !/>Cy</.test(html()));
    flag.on = false; window.NBDConversationInbox.sync();
    ok('flag off: the button goes', btn.removed === true);
  }

  console.log('\nH. off, and free while off');
  const callsFile = read('docs/pro/js/customer-calls.js');
  ok('the customer page asks the flag before it loads anything', /enabled\('customerConversation'\)\) return;\s*\n\s*window\.ScriptLoader\.load\('js\/conversation-panel\.js\?v=1'\)/.test(callsFile));
  for (const f of ['docs/pro/customer.html', 'docs/pro/dashboard.html']) ok(f + ' carries no tag or markup for it', !/conversation-(logic|panel|inbox)|conversationTab|conversation\.css/.test(read(f)));
  const code = ['conversation-logic', 'conversation-panel', 'conversation-inbox'].map((f) => read('docs/pro/js/' + f + '.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')).join('\n');
  ok('no AI and no send in any of the three', !/claudeProxy|callClaude|sendSMS|sendEmail|sendSms|replyToPortalMessage|fetch\(/.test(code));
  ok('the only write is the one stamp', (code.match(/\b(updateDoc|addDoc|setDoc|deleteDoc)\(/g) || []).length === 1);
  ok('no inline style or handler (CSP)', !/ style=\\?"| on(click|error|load)=/.test(code));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})();
