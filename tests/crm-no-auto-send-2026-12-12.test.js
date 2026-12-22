/**
 * tests/crm-no-auto-send-2026-12-12.test.js
 *
 * Joe's live test, 2026-12-12, P2 "safety and UX": nothing may go to a
 * homeowner on one tap, and nothing on screen may read as if it already went.
 * Each item drives the REAL shipped file in a vm (no browser):
 *
 *   1. customer-realtime.module.js: the "Reply to the homeowner" box posted to
 *      the portal on the first click. It now asks first (nbdConfirm); Cancel
 *      sends nothing and keeps the text.
 *   2. nbd-comms.js: a stage move toasted "Stage email ready" (nothing was
 *      ready, nothing sent); EmailDrip.sendStageEmail posted straight through
 *      NBDComms.sendEmail for every stage but Crew Scheduled.
 *   3. photo-report.js: "Building the Before & After report…" showed on every
 *      move to Install Complete, before it knew there were photos, and never
 *      said the report stays private.
 *   4. smart-followup.js + customer-smart-followup-panel.js: the Suggested
 *      email card showed a raw {portalUrl}, the email send mailed it raw, the
 *      SMS / Email buttons sent on one tap, and the AI text changed between
 *      loads (a 10-minute cache).
 *
 * Run: node tests/crm-no-auto-send-2026-12-12.test.js
 */
'use strict';

const vm = require('vm');
const { read, sliceFn, loadInVm, spy, suite } = require('./lib/src-kit');

const t = suite('\nCRM live test 2026-12-12 — nothing sends without a yes');
const { ok, section } = t;

// ── small fake element (only what these files touch) ────────────────────
function el(init) {
  const e = Object.assign({ value: '', textContent: '', disabled: false, style: {}, listeners: {} }, init || {});
  e.addEventListener = (type, fn) => { (e.listeners[type] = e.listeners[type] || []).push(fn); };
  e.removeEventListener = (type, fn) => { e.listeners[type] = (e.listeners[type] || []).filter((f) => f !== fn); };
  e.querySelectorAll = () => [];
  return e;
}
const fire = async (e, type) => { for (const fn of (e.listeners[type] || []).slice()) await fn({ stopPropagation() {} }); };

(async () => {
  // ════════════════════════════════════════════════════════════════════
  section('1. portal reply asks before it posts');
  {
    function mount(opts) {
      const els = {
        repMsgThread: el(), repMsgEmpty: el(), repMsgText: el(), repMsgSend: el({ textContent: 'Send to homeowner…' }), repMsgStatus: el(),
      };
      const calls = [];
      const asked = [];
      let answer = opts.answer;
      const g = {
        document: { getElementById: (id) => els[id] || null },
        collection: () => ({}), query: () => ({}), where: () => ({}), orderBy: () => ({}), limit: () => ({}),
        onSnapshot: () => () => {},
        getFunctions: () => ({}),
        httpsCallable: (_f, name) => async (payload) => { calls.push({ name, payload }); return { data: { success: true } }; },
        setTimeout: () => 0,
        _currentLead: opts.currentLead,
        _leads: opts.leads,
      };
      if (opts.withDialog !== false) {
        g.nbdConfirm = (msg) => { asked.push(msg); return typeof answer === 'function' ? answer() : Promise.resolve(answer); };
      }
      const ctx = loadInVm('docs/pro/js/customer-realtime.module.js', g, { esm: true });
      const inst = ctx.mountMessages({ leadId: 'L1', db: {} });
      return { ctx, els, calls, asked, inst, setAnswer: (a) => { answer = a; } };
    }

    let m = mount({ answer: false, currentLead: { id: 'L1', firstName: 'Dana', lastName: 'Ruiz' } });
    m.els.repMsgText.value = 'We can come Thursday at 9.';
    await fire(m.els.repMsgText, 'input');
    await fire(m.els.repMsgSend, 'click');
    ok('Send asks once before anything is posted', m.asked.length === 1, m.asked.length);
    ok('the question names the homeowner, says it goes to their portal, and shows the words',
      /Dana Ruiz's portal/.test(m.asked[0]) && /They'll see it/.test(m.asked[0]) && m.asked[0].includes('We can come Thursday at 9.'), m.asked[0]);
    ok('Cancel posts nothing', m.calls.length === 0, JSON.stringify(m.calls));
    ok('Cancel leaves the text in the box', m.els.repMsgText.value === 'We can come Thursday at 9.');
    ok('Cancel says it was not sent', m.els.repMsgStatus.textContent === 'Not sent.', m.els.repMsgStatus.textContent);

    m.setAnswer(true);
    await fire(m.els.repMsgSend, 'click');
    ok('a yes posts once, with the lead and the typed words',
      m.calls.length === 1 && m.calls[0].name === 'replyToPortalMessage' && m.calls[0].payload.leadId === 'L1'
        && m.calls[0].payload.text === 'We can come Thursday at 9.', JSON.stringify(m.calls));
    ok('...and clears the box after it went', m.els.repMsgText.value === '');

    // A double-click while the question is up opens one question, not two.
    let release;
    m = mount({ answer: () => new Promise((r) => { release = r; }), currentLead: { id: 'L1', firstName: 'Dana' } });
    m.els.repMsgText.value = 'hi';
    const first = fire(m.els.repMsgSend, 'click');
    await fire(m.els.repMsgSend, 'click');
    release(true);
    await first;
    ok('a double-click asks once and posts once', m.asked.length === 1 && m.calls.length === 1, m.asked.length + '/' + m.calls.length);

    // The dashboard's job sheet: no _currentLead, the lead comes from _leads.
    m = mount({ answer: false, leads: [{ id: 'L1', firstName: 'Pat', lastName: 'Q' }] });
    m.els.repMsgText.value = 'x';
    await fire(m.els.repMsgSend, 'click');
    ok('on the dashboard the name comes from _leads', /Pat Q's portal/.test(m.asked[0] || ''), m.asked[0]);

    // No dialog helper and no native confirm: nothing goes.
    m = mount({ withDialog: false });
    m.els.repMsgText.value = 'x';
    await fire(m.els.repMsgSend, 'click');
    ok('with no way to ask, nothing is posted', m.calls.length === 0);
  }

  // ════════════════════════════════════════════════════════════════════
  section('2. stage moves: an honest toast, and sendStageEmail only drafts');
  {
    function comms(extra, sandboxExtra) {
      const toasts = [];
      const sends = [];
      const drafts = [];
      const win = Object.assign({
        _leads: [{ id: 'L1', firstName: 'Bob', lastName: '& Sons', email: 'bob@example.com' }],
        showToast: (msg, type) => toasts.push({ msg, type }),
        location: { href: '' },
        NBDComms: null,
      }, extra || {});
      const sandbox = {
        window: win, console: { log() {}, warn() {}, error() {} },
        document: { addEventListener() {}, createElement: () => ({ style: {}, remove() {} }), body: { appendChild() {} } },
        location: { hostname: 'x' }, setTimeout, clearTimeout, AbortController,
        CustomEvent: function () {},
      };
      Object.assign(sandbox, sandboxExtra || {});
      win.window = win;
      vm.createContext(sandbox);
      vm.runInContext(read('docs/pro/js/nbd-comms.js'), sandbox, { filename: 'nbd-comms.js' });
      // Spy on the real platform sender after load.
      if (win.NBDComms) win.NBDComms.sendEmail = async (o) => { sends.push(o); return { success: true }; };
      win.emailByStage = async (id) => { drafts.push(id); };
      return { win, toasts, sends, drafts };
    }

    // Dashboard: email_system.js is not loaded, so whether a template exists is unknown.
    let c = comms();
    await c.win.EmailDrip.onStageChange('L1', 'contacted', 'inspected');
    const msg = (c.toasts[0] || {}).msg || '';
    ok('the stage toast says nothing was sent', /Nothing was sent/.test(msg), msg);
    ok('...never "ready", and offers a draft by name', !/ready/i.test(msg) && /draft a stage email for Bob & Sons/.test(msg), msg);
    ok('...as info, not success', c.toasts[0] && c.toasts[0].type === 'info');

    // Customer page: email_system.js loaded, this stage has no template → no toast.
    c = comms({ emailSystem: { stageTemplates: { contacted: {} } } });
    await c.win.EmailDrip.onStageChange('L1', 'contacted', 'some_custom_stage');
    ok('a stage with no stage email of its own gets no toast', c.toasts.length === 0, JSON.stringify(c.toasts));
    await c.win.EmailDrip.onStageChange('L1', 'new', 'contacted');
    ok('a stage that has one still gets the honest toast', c.toasts.length === 1 && /Nothing was sent/.test(c.toasts[0].msg));

    // C6 (replay 2026-12-14): a contract just sent for signature from the estimate builder moves a New
    // customer to Contacted as a side effect of the save. "Nothing was sent" beside "Contract sent for
    // signature" reads as a contradiction, so the send path holds this toast for its own save only.
    c = comms();
    ok('EmailDrip.hold exists (the send path calls it)', typeof c.win.EmailDrip.hold === 'function');
    c.win.EmailDrip.hold(true);
    await c.win.EmailDrip.onStageChange('L1', 'new', 'contacted');
    ok('held: the stage move raises no toast', c.toasts.length === 0, JSON.stringify(c.toasts));
    c.win.EmailDrip.hold(false);
    await c.win.EmailDrip.onStageChange('L1', 'new', 'contacted');
    ok('released: the same move toasts again (nothing else changed)', c.toasts.length === 1 && /Nothing was sent/.test(c.toasts[0].msg), JSON.stringify(c.toasts));
    // A hold the sender never released lapses by itself.
    let now = 1000000;
    const RealDate = Date;
    const FakeDate = function () { return new RealDate(now); };
    FakeDate.now = () => now;
    c = comms(null, { Date: FakeDate });
    c.win.EmailDrip.hold(true);
    now += 29000;
    await c.win.EmailDrip.onStageChange('L1', 'new', 'contacted');
    ok('29 s into a hold: still quiet', c.toasts.length === 0, JSON.stringify(c.toasts));
    now += 2000;
    await c.win.EmailDrip.onStageChange('L1', 'new', 'contacted');
    ok('31 s in: the hold has lapsed, the toast is back', c.toasts.length === 1, JSON.stringify(c.toasts));
    // The check is made when the move happens, before anything is awaited: a lead the page must fetch first.
    c = comms({ _leads: [], db: {}, doc: (_d, ...s) => s.join('/'), getDoc: async () => ({ exists: () => true, data: () => ({ firstName: 'Bob', email: 'bob@example.com' }) }) });
    c.win.EmailDrip.hold(true);
    const slow = c.win.EmailDrip.onStageChange('L1', 'new', 'contacted');
    c.win.EmailDrip.hold(false);
    await slow;
    ok('a move made while held stays quiet even if the hold ends before its lead has loaded', c.toasts.length === 0, JSON.stringify(c.toasts));

    // sendStageEmail: every stage opens the review modal; nothing posts.
    c = comms({ emailSystem: { stageTemplates: {}, buildStageEmail: async () => ({ to: 'bob@example.com', subject: 's', body: 'b', stage: 'contract_signed' }) } });
    const r = await c.win.EmailDrip.sendStageEmail('L1');
    ok('sendStageEmail opens the draft for review (contract_signed, a stage that used to send)',
      c.drafts.length === 1 && c.drafts[0] === 'L1' && r.mode === 'review', JSON.stringify(r));
    ok('...and never posts through NBDComms.sendEmail', c.sends.length === 0, JSON.stringify(c.sends));
  }

  // ════════════════════════════════════════════════════════════════════
  section('3. the automatic Before & After report: says so only when it builds, and that it stays private');
  {
    let photos = [{ id: 'p1', phase: 'Before', url: 'https://x/1.jpg', location: 'Ridge' }];
    const toasts = [];
    const w = {
      console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Promise, JSON, Math, Date, Object, Array, Set, Map, Error, URL,
      _user: { uid: 'u1' }, _leads: [{ id: 'L5', firstName: 'Pat', lastName: 'Q', address: '1 Main St', stage: 'install_complete' }],
      db: {}, _db: {},
      collection: (...a) => ({ path: a.slice(1).join('/') }),
      query: (q) => q, where: () => ({}),
      doc: (_d, ...segs) => ({ path: segs.join('/') }),
      updateDoc: async () => {}, addDoc: async () => ({ id: 'doc1' }), serverTimestamp: () => ({}),
      _functions: {},
      _httpsCallable: () => async () => ({ data: { ok: true, url: 'https://render.example/r.pdf', path: 'p', filename: 'r.pdf' } }),
      NBDDocViewer: { open() {} },
      showToast: (m) => toasts.push(m),
      document: { getElementById: () => null, createElement: () => ({ style: {} }), body: { appendChild() {} } },
      addEventListener() {},
    };
    w.getDocs = async (q) => (q && /documents/.test(q.path || ''))
      ? { forEach() {}, docs: [] }
      : { docs: photos.map((p) => ({ id: p.id, data: () => p })), forEach() {} };
    w.window = w;
    vm.createContext(w);
    vm.runInContext(read('docs/pro/js/photo-report.js'), w, { filename: 'photo-report.js' });

    const r1 = await w.NBDAutoBeforeAfter.onInstallComplete('L5');
    ok('no After photo: no "Building" toast (it is not building)', r1 === 'needs-after' && !toasts.some((m) => /Building/.test(m)), JSON.stringify(toasts));

    photos = photos.concat([{ id: 'p2', phase: 'After', url: 'https://x/2.jpg', location: 'Ridge' }]);
    toasts.length = 0;
    const r2 = await w.NBDAutoBeforeAfter.onInstallComplete('L5');
    ok('with both halves it builds and files', r2 === 'filed', r2);
    ok('the building toast says it saves to Documents and is not shared',
      toasts.some((m) => /Building the Before & After report/.test(m) && /not shared with the homeowner/.test(m)), JSON.stringify(toasts));
    ok('the done toast says the same', toasts.some((m) => /saved to Documents/.test(m) && /Not shared with the homeowner/.test(m)), JSON.stringify(toasts));
    ok('no stray "Rendering photo report…" toast on the automatic run', !toasts.some((m) => /Rendering photo report/.test(m)));
  }

  // ════════════════════════════════════════════════════════════════════
  section('4. Suggested email / text: real link, a yes before it goes, the same words on every open');
  function loadSF(seed) {
    const local = Object.assign({}, (seed && seed.local) || {});
    const sess = Object.assign({}, (seed && seed.sess) || {});
    const win = {
      addEventListener() {}, removeEventListener() {},
      location: { pathname: '/pro/customer.html' },
      localStorage: { getItem: (k) => (k in local ? local[k] : null), setItem: (k, v) => { local[k] = String(v); }, removeItem: (k) => { delete local[k]; } },
    };
    win.window = win;
    const noop = () => ({ style: {}, appendChild() {}, addEventListener() {}, remove() {}, click() {}, classList: { add() {}, remove() {} }, dataset: {} });
    const sandbox = {
      window: win,
      sessionStorage: { getItem: (k) => (k in sess ? sess[k] : null), setItem: (k, v) => { sess[k] = String(v); }, removeItem: (k) => { delete sess[k]; } },
      document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, createElement: noop, body: noop(), readyState: 'complete' },
      console: { log() {}, warn() {}, error() {} },
      setTimeout, clearTimeout, Date, Math, JSON, Promise,
    };
    vm.runInNewContext(read('docs/pro/js/smart-followup.js'), sandbox, { filename: 'smart-followup.js' });
    return { win, SF: win.SmartFollowup, local, sess };
  }
  const lead = { id: 'L7', firstName: 'Sam', lastName: 'Lee', email: 'sam@example.com', phone: '8595550134', stage: 'quoted' };
  const emailSug = { action: 'email', channel: 'email', draft: 'Hi Sam, your portal: {portalUrl}' };
  {
    const { win, SF } = loadSF();
    const sentEmail = spy(async () => ({ success: true, mode: 'platform' }));
    const sentSms = spy(async () => ({ success: true, mode: 'platform' }));
    win.NBDComms = { sendEmail: sentEmail, sendSMS: sentSms };

    // No link can be made → no send, on either channel.
    let r = await SF.executeSuggestion(lead, emailSug, { channel: 'email', confirm: async () => true });
    ok('email: a {portalUrl} that cannot be filled blocks the send (it used to mail the raw token)',
      r.success === false && r.error === 'portal-link-unavailable' && sentEmail.calls.length === 0, JSON.stringify(r));
    r = await SF.executeSuggestion(lead, { action: 'text', channel: 'sms', draft: 'Hi Sam {portalUrl}' }, { channel: 'sms', confirm: async () => true });
    ok('SMS: the same block (it used to text the raw token when the link failed)',
      r.success === false && r.error === 'portal-link-unavailable' && sentSms.calls.length === 0, JSON.stringify(r));

    win.PortalLinkHelpers = { resolveUrl: async (id) => 'https://x.test/pro/portal.html?token=T-' + id };
    // No confirm step given → nothing goes.
    r = await SF.executeSuggestion(lead, emailSug, { channel: 'email' });
    ok('with no confirm step nothing is sent', r.error === 'cancelled' && sentEmail.calls.length === 0, JSON.stringify(r));

    const asked = [];
    r = await SF.executeSuggestion(lead, emailSug, { channel: 'email', confirm: async (w) => { asked.push(w); return false; } });
    ok('the confirm step gets the final words, link filled in, plus who it goes to',
      asked.length === 1 && asked[0].to === 'sam@example.com' && asked[0].channel === 'email'
        && asked[0].text === 'Hi Sam, your portal: https://x.test/pro/portal.html?token=T-L7' && !!asked[0].subject, JSON.stringify(asked));
    ok('a No sends nothing', r.error === 'cancelled' && sentEmail.calls.length === 0);

    r = await SF.executeSuggestion(lead, emailSug, { channel: 'email', confirm: async () => true });
    ok('a yes sends once, with the link filled in',
      r.success === true && sentEmail.calls.length === 1 && sentEmail.calls[0][0].body.includes('token=T-L7')
        && !sentEmail.calls[0][0].body.includes('{portalUrl}'), JSON.stringify(sentEmail.calls));
  }

  {
    // The panel: display, the question, and the end-to-end chain.
    const PANEL = read('docs/pro/js/customer-smart-followup-panel.js');
    const names = ['escapeHtml', 'matchesApproved', 'wireActions', '_renderSuggestion'];
    const parts = names.map((n) => sliceFn(PANEL, n, { unique: true }));
    ok('panel functions found (positive control)', parts.every(Boolean), names.filter((n, i) => !parts[i]).join());
    const factory = new Function('window', '_dismissedThisSession', 'update',
      parts.join('\n') + '\nreturn { renderSuggestion: _renderSuggestion, wireActions };');

    const { win, SF } = loadSF();
    const sentEmail = spy(async () => ({ success: true, mode: 'platform' }));
    win.NBDComms = { sendEmail: sentEmail, sendSMS: spy(async () => ({ success: true })) };
    win.PortalLinkHelpers = { resolveUrl: async () => 'https://x.test/p?token=Z', smsForLead: spy(), emailForLead: spy() };
    // One yes per send: the review sheet (js/send-confirm.js). Its answer is the
    // rep's yes; a stray nbdConfirm must never be asked as a second step.
    let answer = null;
    const asked = [];
    const nbdAsked = [];
    win.ScriptLoader = { load: async () => {} };
    win.NBDSendConfirm = { ask: async (o) => { asked.push(o); return typeof answer === 'function' ? answer(o) : answer; } };
    win.nbdConfirm = async (m) => { nbdAsked.push(m); return true; };
    const P = factory(win, new Set(), () => {});

    let btn = null;
    const host = {
      style: {}, html: '',
      set innerHTML(v) { this.html = v; }, get innerHTML() { return this.html; },
      querySelectorAll(sel) {
        if (sel !== '[data-csf-action]') return [];
        btn = el({ getAttribute: () => 'email' });
        return [btn];
      },
      querySelector: () => null,
    };
    P.renderSuggestion(host, lead, Object.assign({ priority: 'today', confidence: 70, headline: 'h', reasoning: 'r' }, emailSug));
    // J-021 bug 14 (2026-12-14): no "[portal link]" placeholder either; the
    // card shows the words and says the link is added when it sends.
    ok('the card shows the words without the raw token or a "[portal link]" placeholder',
      host.html.includes('Hi Sam, your portal.') && !host.html.includes('[portal link]') && !host.html.includes('{portalUrl}'), host.html.slice(0, 400));
    ok('...while the send keeps the token to fill in', host.__csfDraft === emailSug.draft);

    await fire(btn, 'click');
    ok('Email opens the review sheet first, naming the customer and the address, with the add-the-portal-link box',
      asked.length === 1 && asked[0].name === 'Sam Lee' && asked[0].to === 'sam@example.com' && asked[0].portalLink === true
        && !asked[0].draft.includes('[portal link]') && !asked[0].draft.includes('{portalUrl}'), JSON.stringify(asked[0]));
    ok('a Cancel on the sheet sends nothing, and no different message goes instead',
      sentEmail.calls.length === 0 && win.PortalLinkHelpers.emailForLead.calls.length === 0);

    answer = (o) => ({ draft: o.draft, subject: o.subject, addPortalLink: true });
    await fire(btn, 'click');
    ok('a Send on the sheet sends exactly once, with the real link filled in',
      sentEmail.calls.length === 1 && sentEmail.calls[0][0].to === 'sam@example.com'
        && sentEmail.calls[0][0].body.includes('https://x.test/p?token=Z') && !sentEmail.calls[0][0].body.includes('{portalUrl}')
        && !sentEmail.calls[0][0].body.includes('[portal link]'), JSON.stringify(sentEmail.calls[0] && sentEmail.calls[0][0]));
    ok('...and the sheet is the only ask (no second confirm)', nbdAsked.length === 0, nbdAsked.length);

    answer = (o) => ({ draft: 'Edited words, see below.', subject: 'Edited subject', addPortalLink: true });
    await fire(btn, 'click');
    ok('words the rep edits on the sheet are the words that go',
      sentEmail.calls.length === 2 && sentEmail.calls[1][0].body === 'Edited words, see below.\n\nhttps://x.test/p?token=Z'
        && sentEmail.calls[1][0].subject === 'Edited subject', JSON.stringify(sentEmail.calls[1] && sentEmail.calls[1][0]));

    const M = new Function(sliceFn(PANEL, 'matchesApproved', { unique: true }) + '\nreturn matchesApproved;')();
    ok('the final-words check refuses words, subject or recipient the rep did not approve',
      M('Hi {portalUrl}', 'S', 'a@x.test', { channel: 'email', to: 'a@x.test', subject: 'S', text: 'Hi https://l.test/p' }) === true
        && M('Hi {portalUrl}', 'S', 'a@x.test', { channel: 'email', to: 'a@x.test', subject: 'S', text: 'Bye https://l.test/p' }) === false
        && M('Hi {portalUrl}', 'S', 'a@x.test', { channel: 'email', to: 'a@x.test', subject: 'T', text: 'Hi https://l.test/p' }) === false
        && M('Hi {portalUrl}', 'S', 'a@x.test', { channel: 'email', to: 'b@x.test', subject: 'S', text: 'Hi https://l.test/p' }) === false
        && M('Hi there', '', '555', { channel: 'sms', to: '555', subject: '', text: 'Hi there' }) === true);
  }

  {
    // Stable text: the AI take is kept on this device for a day.
    const fakeClaude = (win) => {
      const s = { calls: 0 };
      win.callClaude = async () => { s.calls++; return { content: [{ text: JSON.stringify({ headline: 'H' + s.calls, reasoning: 'R', draft: 'Draft #' + s.calls }) }] }; };
      return s;
    };
    const quoted = { id: 'L8', stage: 'quoted', phone: '5550108', email: 'q@example.com', firstName: 'Q' };
    const est = [{ leadId: 'L8', respondedAt: Date.now() - 3600e3 }];
    const a = loadSF();
    a.win._estimates = est;
    const sa = fakeClaude(a.win);
    const first = await a.SF.enrichSuggestionAI(quoted);
    // A new tab: empty sessionStorage, same device storage.
    const b = loadSF({ local: a.local });
    b.win._estimates = est;
    const sb = fakeClaude(b.win);
    const again = await b.SF.enrichSuggestionAI(quoted);
    ok('a new tab shows the same AI draft with no new AI call',
      sa.calls === 1 && sb.calls === 0 && first && again && again.draft === first.draft && first.draft === 'Draft #1',
      sa.calls + '/' + sb.calls + ' ' + (again && again.draft));

    // Two hours later it is still the same words (the old cache lived 10 minutes).
    const aged = JSON.parse(a.local.nbd_sf_ai_cache_v2 || '{}');
    Object.keys(aged).forEach((k) => { aged[k].stamp -= 2 * 3600e3; });
    const c = loadSF({ local: { nbd_sf_ai_cache_v2: JSON.stringify(aged) } });
    c.win._estimates = est;
    const sc = fakeClaude(c.win);
    const later = await c.SF.enrichSuggestionAI(quoted);
    ok('two hours on: still the same words, no new AI call', sc.calls === 0 && later && later.draft === 'Draft #1', sc.calls);

    // After a day it is asked again.
    Object.keys(aged).forEach((k) => { aged[k].stamp -= 23 * 3600e3; });
    const d = loadSF({ local: { nbd_sf_ai_cache_v2: JSON.stringify(aged) } });
    d.win._estimates = est;
    const sd = fakeClaude(d.win);
    await d.SF.enrichSuggestionAI(quoted);
    ok('after a day the AI is asked again', sd.calls === 1, sd.calls);
  }

  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
