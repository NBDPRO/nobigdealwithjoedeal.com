/**
 * tests/crm-email-send-2026-12-14.test.js
 *
 * J-021 bug 14 (2026-12-14): the customer page's Email button opened a
 * generic AI lead email. The draft showed a literal "[portal link]" placeholder,
 * the review sheet never said which address the email goes out from, and there
 * was no way to send the customer's quote (PDF attached, card payment link) from it.
 *
 *   1. smart-followup.js splitPortalLink: the draft's link token comes out of
 *      the words, and the sentence it ended still reads.
 *   2. send-confirm.js: the sheet shows From (and Reply-to), offers the newest
 *      Quick Quote (its own send screen attaches the PDF and can add a card
 *      payment link), and asks with a checkbox whether to add the portal link.
 *   3. customer-smart-followup-panel.js: no "[portal link]" or "{portalUrl}" on
 *      the card or the sheet; the link is added (and made) only when the box is
 *      ticked; Open quote / Make a Quick Quote open Quick Quote and send nothing.
 *   4. nbd-comms.js + functions/email-functions.js: a read-only sender peek.
 *
 * Run: node tests/crm-email-send-2026-12-14.test.js
 */
'use strict';

const vm = require('vm');
const { read, sliceFn, spy, suite, makeDom, click, stripJsComments } = require('./lib/src-kit');

const t = suite('\nJ-021 bug 14 — customer Email: From shown, no bracket placeholder, the quote one tap away');
const { ok, section } = t;

function el(init) {
  const e = Object.assign({ value: '', textContent: '', disabled: false, style: {}, listeners: {} }, init || {});
  e.addEventListener = (type, fn) => { (e.listeners[type] = e.listeners[type] || []).push(fn); };
  e.querySelectorAll = () => [];
  return e;
}
const fireEl = async (e, type) => { for (const fn of (e.listeners[type] || []).slice()) await fn({ stopPropagation() {} }); };
const tick = () => new Promise((r) => setTimeout(r, 0));

function loadSF() {
  const win = {
    addEventListener() {}, removeEventListener() {},
    location: { pathname: '/pro/customer.html' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  win.window = win;
  const noop = () => ({ style: {}, appendChild() {}, addEventListener() {}, remove() {}, click() {}, classList: { add() {}, remove() {} }, dataset: {} });
  const sandbox = {
    window: win,
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, createElement: noop, body: noop(), readyState: 'complete' },
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, Date, Math, JSON, Promise,
  };
  vm.runInNewContext(read('docs/pro/js/smart-followup.js'), sandbox, { filename: 'smart-followup.js' });
  return { win, SF: win.SmartFollowup };
}

function loadSheet() {
  const dom = makeDom();
  const win = { document: dom.document };
  win.window = win;
  vm.runInNewContext(read('docs/pro/js/send-confirm.js'), { window: win, document: dom.document, setTimeout, Promise, String }, { filename: 'send-confirm.js' });
  return { dom, win, ask: win.NBDSendConfirm && win.NBDSendConfirm.ask };
}
const sheetText = (dom) => {
  const bg = dom.document.getElementById('sendConfirmModal');
  return bg ? bg.textContent : '';
};

(async () => {
  // ════════════════════════════════════════════════════════════════════
  section('1. splitPortalLink: the token leaves the words');
  {
    const { SF } = loadSF();
    const split = SF && SF.splitPortalLink;
    ok('SmartFollowup.splitPortalLink is exported', typeof split === 'function');
    if (typeof split === 'function') {
      let r = split("Hi Sam, here's your project portal: photos, status, and what's coming next: {portalUrl}");
      ok('a token that ends the sentence goes, with its colon, and the sentence ends',
        r.hadLink === true && r.text === "Hi Sam, here's your project portal: photos, status, and what's coming next.", JSON.stringify(r));
      r = split('Hi Sam, open {portalUrl} to see the photos.');
      ok('a token mid-sentence goes without leaving a double space',
        r.hadLink === true && r.text === 'Hi Sam, open to see the photos.', JSON.stringify(r));
      r = split('Edited words, see [portal link]');
      ok('the old "[portal link]" placeholder goes too', r.hadLink === true && r.text === 'Edited words, see.', JSON.stringify(r));
      r = split('Hi Sam, quick check-in.');
      ok('no token: the words are unchanged and hadLink is false', r.hadLink === false && r.text === 'Hi Sam, quick check-in.', JSON.stringify(r));
      r = split('Line one\nYour portal: {portalUrl}\nThanks!');
      ok('a token at the end of an inner line keeps the lines after it',
        r.text === 'Line one\nYour portal.\nThanks!', JSON.stringify(r));
    }
  }

  // ════════════════════════════════════════════════════════════════════
  section('2. the review sheet: From, the quote, the portal box');
  {
    const { dom, ask } = loadSheet();
    ok('NBDSendConfirm.ask loads', typeof ask === 'function');
    let fromResolve;
    const fromP = new Promise((r) => { fromResolve = r; });
    const p = ask({
      channel: 'email', name: 'Sam Lee', to: 'sam@example.com', draft: 'Hi Sam, quick check-in.', subject: 'Quick note',
      from: fromP, portalLink: true,
      quotes: [{ id: 'q-new', label: 'Quick Quote · $1,250.00' }, { id: 'q-old', label: 'Quick Quote · $900.00' }],
    });
    const bg = dom.document.getElementById('sendConfirmModal');
    ok('the sheet opens', !!bg);
    let txt = sheetText(dom);
    ok('From shows while the address is checked', /From:\s*checking/.test(txt), txt.slice(0, 300));
    fromResolve({ from: 'Roof Co <noreply@example.test>', replyTo: 'office@example.test' });
    await tick(); await tick();
    txt = sheetText(dom);
    ok('From shows the address the email goes out from', txt.includes('From: Roof Co <noreply@example.test>'), txt.slice(0, 300));
    ok('Reply-to shows when the company has one', txt.includes('Replies go to office@example.test'), txt.slice(0, 400));
    ok('the sheet says the mail app opens if the CRM cannot send', /your mail app opens/i.test(txt) && /your own email address/i.test(txt), txt);
    ok('no bracket placeholder anywhere on the sheet', !/\[portal link\]|\{portalUrl\}/.test(txt) && !/\[portal link\]|\{portalUrl\}/.test(bg.querySelector('#scmBody').value));
    const box = bg.querySelector('#scmPortal');
    ok('a portal-link box, ticked by default', !!box && box.checked === true);
    ok('it says the link is made when you send', /portal link/i.test(txt) && /when you tap Send email/.test(txt), txt);
    const qBtns = bg.querySelectorAll('[data-scm="quote"]');
    ok('one quote button: the newest Quick Quote', qBtns.length === 1 && qBtns[0].getAttribute('data-qid') === 'q-new' && qBtns[0].textContent.includes('$1,250.00'),
      qBtns.map((b) => b.getAttribute('data-qid') + ' ' + b.textContent).join());
    ok('the quote offer says the quote email attaches the PDF and can add a card payment link',
      /PDF/.test(txt) && /card payment link/.test(txt), txt);
    ok('one filled orange button (Send email)', bg.querySelectorAll('.btn-orange').length === 1);
    click(dom, qBtns[0]);
    const ans = await p;
    ok('Open quote answers { openQuote: id } and nothing else', ans && ans.openQuote === 'q-new' && !('draft' in ans), JSON.stringify(ans));
  }
  {
    const { dom, ask } = loadSheet();
    const p = ask({ channel: 'email', name: 'Sam', to: 'sam@example.com', draft: 'Hi', subject: 'S', from: Promise.resolve(null), portalLink: false, quotes: [] });
    await tick(); await tick();
    const bg = dom.document.getElementById('sendConfirmModal');
    const txt = sheetText(dom);
    ok('an unknown sender says so plainly (no guess)', /From: could not check the sending address just now/.test(txt), txt.slice(0, 300));
    ok('no portal box when the draft had no link', !bg.querySelector('#scmPortal'));
    const mk = bg.querySelector('[data-scm="newquote"]');
    ok('no saved Quick Quote: a "Make a Quick Quote" button instead', !!mk && mk.textContent === 'Make a Quick Quote');
    click(dom, mk);
    const ans = await p;
    ok('Make a Quick Quote answers { newQuote: true }', ans && ans.newQuote === true && !('draft' in ans), JSON.stringify(ans));
  }
  {
    const { dom, ask } = loadSheet();
    const p = ask({ channel: 'email', name: 'Sam', to: 'sam@example.com', draft: 'Hi Sam', subject: 'S', from: 'noreply@example.test', portalLink: true });
    const bg = dom.document.getElementById('sendConfirmModal');
    ok('a plain string From shows at once', sheetText(dom).includes('From: noreply@example.test'));
    ok('no quote section when the caller passes no quotes', !bg.querySelector('[data-scm="quote"]') && !bg.querySelector('[data-scm="newquote"]'));
    bg.querySelector('#scmPortal').checked = false;
    const subEl = bg.querySelector('#scmSubject');
    if (subEl && subEl.value === undefined) subEl.value = subEl.getAttribute('value'); // the fake DOM keeps value as an attribute
    click(dom, bg.querySelector('[data-scm="send"]'));
    const ans = await p;
    ok('Send answers the words, the subject and the box (unticked = false)',
      ans && ans.draft === 'Hi Sam' && ans.subject === 'S' && ans.addPortalLink === false, JSON.stringify(ans));
  }
  {
    const { dom, ask } = loadSheet();
    const p = ask({ channel: 'sms', name: 'Sam', to: '8595550134', draft: 'Hi Sam', portalLink: true, from: 'x@y.test', quotes: [{ id: 'q', label: 'Q' }] });
    const bg = dom.document.getElementById('sendConfirmModal');
    const txt = sheetText(dom);
    ok('a text shows no From line and no quote offer', !/From:/.test(txt) && !bg.querySelector('[data-scm="quote"]'), txt);
    ok('a text still offers the portal box, worded for a text', !!bg.querySelector('#scmPortal') && /when you tap Send text/.test(txt), txt);
    click(dom, bg.querySelector('[data-scm="send"]'));
    const ans = await p;
    ok('a ticked box answers addPortalLink: true', ans && ans.addPortalLink === true, JSON.stringify(ans));
  }

  // ════════════════════════════════════════════════════════════════════
  section('3. the Smart follow-up card and its Email button');
  {
    const PANEL = read('docs/pro/js/customer-smart-followup-panel.js');
    const names = ['escapeHtml', 'matchesApproved', 'wireActions', '_renderSuggestion'];
    const parts = names.map((n) => sliceFn(PANEL, n, { unique: true }));
    ok('panel functions found (positive control)', parts.every(Boolean), names.filter((n, i) => !parts[i]).join());
    const factory = new Function('window', '_dismissedThisSession', 'update',
      parts.join('\n') + '\nreturn { renderSuggestion: _renderSuggestion };');
    ok('the panel no longer swaps the token for a "[portal link]" placeholder', !/join\(\s*'\[portal link\]'\s*\)/.test(stripJsComments(PANEL)));

    const lead = { id: 'L7', firstName: 'Sam', lastName: 'Lee', email: 'sam@example.com', phone: '8595550134', stage: 'quoted' };
    const sug = { action: 'email', channel: 'email', draft: 'Hi Sam, your portal: {portalUrl}', priority: 'today', confidence: 70, headline: 'h', reasoning: 'r' };
    const { win, SF } = loadSF();
    const sentEmail = spy(async () => ({ success: true, mode: 'platform' }));
    const peek = spy(async () => ({ from: 'Roof Co <noreply@example.test>', replyTo: null }));
    win.NBDComms = { sendEmail: sentEmail, sendSMS: spy(async () => ({ success: true })), peekEmailSender: peek };
    const resolveUrl = spy(async () => 'https://x.test/p?token=Z');
    win.PortalLinkHelpers = { resolveUrl, smsForLead: spy(), emailForLead: spy() };
    win.ScriptLoader = { load: async () => {} };
    win.openQuickQuote = spy();
    win._customerEstimates = [
      { id: 'b1', type: 'builder', grandTotal: 5000 },
      { id: 'q2', type: 'quick_quote', grandTotal: 1250, title: 'Roof repair' },
      { id: 'q1', type: 'quick_quote', grandTotal: 900 },
      { id: 'qd', type: 'quick_quote', grandTotal: 10, deleted: true },
    ];
    let answer = null;
    const asked = [];
    win.NBDSendConfirm = { ask: async (o) => { asked.push(o); return typeof answer === 'function' ? answer(o) : answer; } };
    const P = factory(win, new Set(), () => {});

    let btn = null;
    const host = {
      style: {}, html: '',
      set innerHTML(v) { this.html = v; }, get innerHTML() { return this.html; },
      querySelectorAll(sel) { if (sel !== '[data-csf-action]') return []; btn = el({ getAttribute: () => 'email' }); return [btn]; },
      querySelector: () => null,
    };
    P.renderSuggestion(host, lead, sug);
    ok('the card shows neither "[portal link]" nor the raw token',
      !host.html.includes('[portal link]') && !host.html.includes('{portalUrl}') && host.html.includes('Hi Sam, your portal.'), host.html.slice(0, 600));
    ok('the card says the portal link is added when it sends', /portal link is added when it sends/i.test(host.html), host.html.slice(0, 900));

    await fireEl(btn, 'click');
    const a = asked[0] || {};
    ok('Email opens the sheet with clean words and the portal box ticked',
      asked.length === 1 && a.draft === 'Hi Sam, your portal.' && a.portalLink === true, JSON.stringify(a));
    const from = await Promise.resolve(a.from);
    ok('the sheet gets the From the server will use', peek.calls.length === 1 && from && from.from === 'Roof Co <noreply@example.test>', JSON.stringify(from));
    ok('the sheet gets the saved Quick Quotes, newest first, no builder or deleted ones',
      Array.isArray(a.quotes) && a.quotes.map((q) => q.id).join() === 'q2,q1' && /\$1,250\.00/.test(a.quotes[0].label), JSON.stringify(a.quotes));
    ok('a Cancel sends nothing and makes no link', sentEmail.calls.length === 0 && resolveUrl.calls.length === 0);

    answer = () => ({ openQuote: 'q2' });
    await fireEl(btn, 'click');
    ok('Open quote opens that Quick Quote (its send screen attaches the PDF and the card link)',
      win.openQuickQuote.calls.length === 1 && win.openQuickQuote.calls[0][0] && win.openQuickQuote.calls[0][0].id === 'q2', JSON.stringify(win.openQuickQuote.calls));
    ok('...and sends nothing, makes no link', sentEmail.calls.length === 0 && resolveUrl.calls.length === 0);

    answer = () => ({ newQuote: true });
    await fireEl(btn, 'click');
    ok('Make a Quick Quote opens a new Quick Quote', win.openQuickQuote.calls.length === 2 && win.openQuickQuote.calls[1].length === 0, JSON.stringify(win.openQuickQuote.calls));
    ok('...and sends nothing', sentEmail.calls.length === 0);

    answer = (o) => ({ draft: o.draft, subject: o.subject, addPortalLink: true });
    await fireEl(btn, 'click');
    const b1 = sentEmail.calls[0] && sentEmail.calls[0][0];
    ok('ticked: sends once with the real link on its own line, no bracket or token',
      sentEmail.calls.length === 1 && b1.body === 'Hi Sam, your portal.\n\nhttps://x.test/p?token=Z', JSON.stringify(b1));

    answer = (o) => ({ draft: 'Edited words, see [portal link] and {portalUrl}', subject: 'Edited', addPortalLink: false });
    const madeBefore = resolveUrl.calls.length;
    await fireEl(btn, 'click');
    const b2 = sentEmail.calls[1] && sentEmail.calls[1][0];
    ok('unticked: no link is made, and typed placeholders never go out',
      sentEmail.calls.length === 2 && resolveUrl.calls.length === madeBefore
        && !/\[portal link\]|\{portalUrl\}|https:/.test(b2.body), JSON.stringify(b2));
    void SF;
  }
  {
    // A send-portal suggestion with the box unticked: no portal_link kind claimed.
    const PANEL = read('docs/pro/js/customer-smart-followup-panel.js');
    const parts = ['escapeHtml', 'matchesApproved', 'wireActions', '_renderSuggestion'].map((n) => sliceFn(PANEL, n, { unique: true }));
    const factory = new Function('window', '_dismissedThisSession', 'update', parts.join('\n') + '\nreturn { renderSuggestion: _renderSuggestion };');
    const lead = { id: 'L8', firstName: 'Sam', lastName: 'Lee', email: 'sam@example.com', phone: '8595550134', stage: 'quoted' };
    const sug = { action: 'send-portal', channel: 'email', draft: 'Hi Sam, your portal: {portalUrl}', priority: 'today', confidence: 70, headline: 'h', reasoning: 'r' };
    const { win } = loadSF();
    const sentEmail = spy(async () => ({ success: true, mode: 'platform' }));
    win.NBDComms = { sendEmail: sentEmail };
    win.PortalLinkHelpers = { resolveUrl: async () => 'https://x.test/p?token=Z' };
    win.ScriptLoader = { load: async () => {} };
    win.NBDSendConfirm = { ask: async (o) => ({ draft: o.draft, subject: o.subject, addPortalLink: false }) };
    let btn = null;
    const host = {
      style: {}, html: '', set innerHTML(v) { this.html = v; }, get innerHTML() { return this.html; },
      querySelectorAll(sel) { if (sel !== '[data-csf-action]') return []; btn = el({ getAttribute: () => 'email' }); return [btn]; },
      querySelector: () => null,
    };
    // computeSuggestion is the panel's live suggestion; make it the send-portal one.
    win.SmartFollowup.computeSuggestion = () => sug;
    factory(win, new Set(), () => {}).renderSuggestion(host, lead, sug);
    await fireEl(btn, 'click');
    const c = sentEmail.calls[0] && sentEmail.calls[0][0];
    ok('a portal suggestion sent without the link is not claimed as a portal_link email',
      sentEmail.calls.length === 1 && c.kind !== 'portal_link', JSON.stringify(c));
  }

  // ════════════════════════════════════════════════════════════════════
  section('4. the sender peek: read-only, on the server and the client');
  {
    const COMMS = stripJsComments(read('docs/pro/js/nbd-comms.js'));
    const peekSrc = sliceFn(COMMS, 'peekEmailSender', { unique: true }) || '';
    ok('NBDComms.peekEmailSender exists', !!peekSrc);
    ok('...asks sendEmail for the sender only', /_platformPost\('sendEmail',\s*\{\s*peek:\s*'sender'\s*\}\)/.test(peekSrc), peekSrc.slice(0, 400));
    ok('...answers null when the server gives no sender (an older server answers 400)', /return null/.test(peekSrc));

    const EF = stripJsComments(read('functions/email-functions.js'));
    const verified = EF.indexOf("decoded.email_verified !== true");
    const peekAt = EF.indexOf("req.body.peek === 'sender'");
    const draftAt = EF.indexOf('req.body.draftId !== undefined');
    ok('the server peek sits after the sign-in, role and verified-email checks, before any send path',
      verified > 0 && peekAt > verified && draftAt > peekAt, [verified, peekAt, draftAt].join());
    const block = peekAt > 0 ? EF.slice(peekAt, EF.indexOf('return;', peekAt) + 7) : '';
    ok('...reads the same sender the send uses (tenantSenderFor) and returns at once',
      /tenantSenderFor\(/.test(block) && /res\.status\(200\)\.json\(\{\s*ok:\s*true,\s*from:/.test(block), block);
    ok('...sends nothing and writes nothing', block && !/resend|\.add\(|\.set\(|\.update\(|logEmailToFirestore|enforceRateLimit/.test(block), block);
  }

  t.done();
})().catch((e) => { console.error(e); process.exitCode = 1; });
