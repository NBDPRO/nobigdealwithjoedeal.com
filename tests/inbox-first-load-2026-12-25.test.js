/**
 * tests/inbox-first-load-2026-12-25.test.js — docs/pro/js/layouts/inbox.js
 *
 * THE BUG: right after a page load the Triage Inbox could be missing every call
 * and text. The dashboard drops and reopens the Firestore connection once per
 * page load (dashboard-bootstrap.module.js loadLeads, the pre-flight cycle). A
 * getDocs sent in that gap answers at once from the local cache: no error,
 * fromCache=true, zero rows (or yesterday's, on a phone that keeps a cache). The
 * Inbox took that as the final answer and never asked again, so it said "Nothing
 * needs a reply", or showed a customer who had texted only as a new lead, until
 * the page was reloaded. It was also the on-and-off red of inbox-layout.spec.js.
 * The same went for a layout that mounted before sign-in settled: every feed
 * failed at once and stayed failed.
 *
 * Runs the REAL layout (mount, reads, render) in a vm with a fake page, a
 * hand-cranked clock and a fake Firestore whose first N answers come from cache.
 * Break-test: against the file before the fix, 1, 2, 4, 5, 6 and 7 go red.
 *
 * Zero deps. Run: node tests/inbox-first-load-2026-12-25.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'docs/pro/js/layouts/inbox.js'), 'utf8');
const HA = require(path.join(ROOT, 'docs/pro/js/home-attention.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const MIN = 60000, NOW = Date.now();

const call = (id, leadId, minsAgo) => ({ id, leadId, userId: 'u1', startedAtMs: NOW - minsAgo * MIN, status: 'short', direction: 'inbound', phoneDigits: '5135550102' });
const text = (id, leadId, minsAgo) => ({ id, leadId, userId: 'u1', startedAtMs: NOW - minsAgo * MIN, summary: 'Asked about Friday.', messageCount: 2, status: 'noted', phoneDigits: '5135550101', promises: [{ who: 'jo', text: 'Reply today' }] });

/**
 * o: { server: {collection: rows}, cache: {collection: rows}, cachedReads: how many
 *      reads per collection answer from the cache first (Infinity = never online),
 *      signedIn: false to mount before sign-in }
 */
function rig(o) {
  const reads = {}, seen = [];
  const timers = [];
  let clock = 0;
  const state = { cachedReads: o.cachedReads || 0 };
  const rootEl = {
    id: '', className: '', hidden: false, _html: '',
    set innerHTML(v) { this._html = v; seen.push(v); }, get innerHTML() { return this._html; },
    addEventListener() {}, removeEventListener() {}, setAttribute() {}, getAttribute() { return null; },
    querySelector() { return null; }, contains() { return true; }, parentNode: null,
  };
  const leads = [{ id: 'L1', firstName: 'Tina', lastName: 'Text', stage: 'contacted', _stageKey: 'contacted' }, { id: 'L2', firstName: 'Cal', lastName: 'Caller', stage: 'contacted', _stageKey: 'contacted' }];
  let impl = null;
  const W = {
    db: {}, _user: { uid: 'u1' }, _userClaims: { role: 'company_admin', companyId: 'c1' }, _leads: leads, _leadsLoaded: true,
    NBDHomeAttention: HA,
    NBDLayoutKit: { esc: (s) => String(s == null ? '' : s), recordEntry: () => '', syncDot: () => '', setOverlay() {}, clearOverlay() {}, bind: () => () => {},
      menuItems: () => '', fromLead: () => ({}), fmtPhone: () => '', actionBar: () => '', leadName: (l) => l.firstName },
    LayoutEngine: { implement: (id, i) => { impl = i; } },
    collection: (_db, ...p) => ({ name: p[p.length - 1] }), query: (c) => c, where: () => ({}), orderBy: () => ({}), limit: () => ({}),
    getDocs: async (q) => {
      const n = reads[q.name] = (reads[q.name] || 0) + 1;
      const fromCache = n <= state.cachedReads;
      const rows = ((fromCache ? o.cache : o.server) || {})[q.name] || [];
      return { docs: rows.map((r) => ({ id: r.id, data: () => Object.assign({}, r) })), size: rows.length, metadata: { fromCache } };
    },
    addEventListener() {}, removeEventListener() {},
    document: { activeElement: null, body: { appendChild(el) { el.parentNode = { removeChild() {} }; } }, createElement: () => rootEl, getElementById: () => null, querySelector: () => null, addEventListener() {}, removeEventListener() {} },
  };
  if (o.signedIn === false) W._user = null;
  W.window = W;
  const ctx = vm.createContext(Object.assign(W, {
    console, localStorage: { getItem: () => null, setItem() {} },
    MutationObserver: function () { this.observe = this.disconnect = () => {}; },
    setTimeout: (fn, ms) => { timers.push({ fn, at: clock + (ms || 0) }); return timers.length; }, clearTimeout() {},
    setInterval: () => 0, clearInterval() {},
  }));
  vm.runInContext(SRC, ctx);
  return {
    W, reads, state, seen, timers, html: () => rootEl._html, L: W.NBDInboxLogic,
    mount: async () => { impl.mount(); await settle(); }, unmount: () => impl.unmount(),
    reload: async () => { W.NBDInbox.reload(); await settle(); },   // not awaited: it can be waiting on the clock
    // hand-cranked clock: run what falls due in the next `ms`
    pass: async (ms) => {
      const end = clock + ms;
      for (;;) {
        await settle();
        timers.sort((a, b) => a.at - b.at);
        if (!timers.length || timers[0].at > end) break;
        const t = timers.shift(); clock = t.at; t.fn();
      }
      clock = end; await settle();
    },
  };
}
const FULL = { phone_calls: [call('c1', 'L2', 30)], phone_text_days: [text('t1', 'L1', 12)] };
const list = (h) => (h.match(/<section class="ib-list"[\s\S]*?<\/section>/) || [''])[0];

// A promise left waiting on the fake clock would end the process early with exit 0.
let finished = false;
process.on('exit', (code) => { if (!finished && !code) { console.log('FAILED: the run stopped before the end'); process.exitCode = 1; } });
(async () => {
  console.log('\n1. the connection is being reopened when the Inbox first reads');
  {
    const r = rig({ server: FULL, cache: {}, cachedReads: 1 });
    await r.mount();
    ok('an empty cached answer is not "Nothing needs a reply"', !/Nothing needs a reply/.test(r.html()) && /Loading your inbox|Still checking/.test(r.html()));
    ok('the page says it is still checking', /role="status">Still checking for calls and texts/.test(r.html()));
    await r.pass(3000);
    ok('the call and the text are both listed without a reload', /Tina Text/.test(list(r.html())) && /Cal Caller/.test(list(r.html())), list(r.html()).slice(0, 300));
    ok('the all-clear was never shown on the way', !r.seen.some((h) => /Nothing needs a reply/.test(h)));
    ok('the note is gone and nothing failed', !/Still checking|Some feeds did not load/.test(r.html()));
  }

  console.log('\n2. a phone with yesterday\'s copy');
  {
    const r = rig({ server: FULL, cache: { phone_calls: [call('c1', 'L2', 30)] }, cachedReads: 2 });
    await r.mount();
    ok('what the phone already has is shown at once', /Cal Caller/.test(list(r.html())));
    ok('…with a note that more may come', /Still checking for calls and texts/.test(r.html()));
    await r.pass(4000);
    ok('the new text is added when the server answers', /Tina Text/.test(list(r.html())) && /Cal Caller/.test(list(r.html())));
  }

  console.log('\n3. control: a normal load');
  {
    const r = rig({ server: FULL });
    await r.mount();
    ok('both people are listed straight away', /Tina Text/.test(list(r.html())) && /Cal Caller/.test(list(r.html())));
    await r.pass(20000);
    ok('one read each, nothing extra', r.reads.phone_calls === 1 && r.reads.phone_text_days === 1 && r.reads.agent_inbox === 1, JSON.stringify(r.reads));
    ok('the note never showed', !r.seen.some((h) => /Still checking/.test(h)));
    const e = rig({ server: {} });
    await e.mount();
    ok('an empty answer from the SERVER is still the all-clear', /Nothing needs a reply/.test(e.html()));
  }

  console.log('\n4. the server never answers');
  {
    const r = rig({ server: FULL, cache: {}, cachedReads: Infinity });
    await r.mount();
    await r.pass(60000);
    ok('it says the calls and texts did not load, with Try again', /role="alert">Some feeds did not load: calls and texts \(no answer from the server yet\)/.test(r.html()) && /data-ib="reload"/.test(r.html()));
    ok('it never claims an all-clear', !r.seen.some((h) => /Nothing needs a reply/.test(h)));
    const n = r.reads.phone_calls;
    ok('the asking is bounded', n > 1 && n <= 10, 'reads=' + n);
    await r.pass(60000);
    ok('…and stops', r.reads.phone_calls === n);
    r.state.cachedReads = 0;
    await r.reload();
    ok('Try again works once the connection is back', /Tina Text/.test(list(r.html())) && !/Some feeds did not load/.test(r.html()));
  }

  console.log('\n5. a later refresh that lands in the gap');
  {
    const r = rig({ server: FULL, cache: {} });
    await r.mount();
    r.state.cachedReads = r.reads.phone_calls + 1;
    await r.reload();
    ok('the people already listed stay listed', /Tina Text/.test(list(r.html())) && /Cal Caller/.test(list(r.html())));
    await r.pass(3000);
    ok('and still are when the server answers', /Tina Text/.test(list(r.html())) && /Cal Caller/.test(list(r.html())));
  }

  console.log('\n6. mounted before sign-in settled');
  {
    const r = rig({ server: FULL, signedIn: false });
    await r.mount();
    ok('no failure banner while signing in', !/Some feeds did not load/.test(r.html()));
    await r.pass(3000);
    r.W._user = { uid: 'u1' };
    await r.pass(1000);
    ok('the calls and texts load on their own', /Tina Text/.test(list(r.html())) && /Cal Caller/.test(list(r.html())), list(r.html()).slice(0, 300));
    const never = rig({ server: FULL, signedIn: false });
    await never.mount();
    await never.pass(120000);
    ok('never signed in: said out loud, with Try again', /calls and texts \(Not signed in yet\.\)/.test(never.html()));
  }

  console.log('\n7. the other reads on the page');
  {
    const srv = Object.assign({
      ai_drafts: [{ id: 'd1', status: 'pending', draftText: 'Hi Tina, Friday works.', generatedAt: NOW - 5 * MIN }],
      agent_inbox: [{ id: 'a1', leadId: 'L2', kind: 'draft_text', status: 'pending', text: 'Hi Cal', createdAt: NOW - 5 * MIN }],
    }, FULL);
    const r = rig({ server: srv, cache: {}, cachedReads: 1 });
    await r.mount();
    await r.pass(5000);
    ok('a waiting AI draft is found', /A drafted reply is waiting|>Draft</.test(list(r.html())));
    ok('a team bot draft is found', />Agent draft</.test(list(r.html())));
  }
  {
    // the thread: open Tina by the J key's own path (select the first row through the layout's click handler)
    const sms = [{ id: 's1', leadId: 'L1', body: 'Can someone come Friday?', direction: 'inbound', date: NOW - 12 * MIN }];
    const open = async (cachedReads) => {
      const r = rig({ server: Object.assign({ sms_log: sms }, FULL), cache: {}, cachedReads: 0 });
      let click = null;
      const orig = r.W.document.createElement;
      r.W.document.createElement = (t) => { const el = orig(t); el.addEventListener = (n, f) => { if (n === 'click') click = f; }; return el; };
      await r.mount();
      r.state.cachedReads = cachedReads;
      const btn = { getAttribute: (k) => (k === 'data-ib' ? 'select' : 'lead:L1'), contains: () => true };
      click({ target: { closest: (s) => (s === '[data-ib]' ? btn : null) }, preventDefault() {} });
      await settle();
      return r;
    };
    const r = await open(1);
    ok('a thread read in the gap does not say "No messages on file"', !/No messages on file/.test(r.html()) && /Loading messages/.test(r.html()));
    await r.pass(3000);
    ok('the messages show when the server answers', /Can someone come Friday\?/.test(r.html()));
    const off = await open(Infinity);
    await off.pass(60000);
    ok('never answered: the thread says so and offers Try again', /Could not load this thread \(no answer from the server yet\)/.test(off.html()) && /data-ib="retry"/.test(off.html()));
  }

  console.log('\n8. leaving the layout stops the asking');
  {
    const r = rig({ server: FULL, cache: {}, cachedReads: Infinity });
    await r.mount();
    r.unmount();
    await r.pass(60000);
    ok('at most one more read after it is gone', r.reads.phone_calls <= 2, 'reads=' + r.reads.phone_calls);
  }

  finished = true;
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})();
