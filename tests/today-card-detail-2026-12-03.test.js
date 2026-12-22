/**
 * tests/today-card-detail-2026-12-03.test.js - an opened card on Home's Today list
 * (docs/pro/js/today-card-detail.js, the hook in today-home.js, next-step-actions.js).
 *
 *   - a call card opens to: the next step with its button, the customer (stage, address, last contact,
 *     estimate, money owed, notes), and each call in full (when, way, length, the WHOLE summary, every
 *     promise, Play, Transcript)
 *   - every card kind works (a promised follow-up shows that customer's calls); a card naming no one shows nothing
 *   - text is escaped; a viewer gets no next step; at most 5 calls, the rest are one link away
 *   - the buttons run the shared next-step actions: Start estimate opens the builder; Schedule inspection
 *     asks for a time, writes ONE event and sets the follow-up date; the review ask goes through nbdConfirm
 *   - paint(): a panel already on screen moves into the repainted row (a recording keeps playing)
 *   - wiring: today-home.js registers the lazy bundle, makes each card a keyboard button and repaints the open panel
 *
 * Run: node tests/today-card-detail-2026-12-03.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + String(detail).slice(0, 600) : '')); failed++; fails.push(label); }
}
const NOW = Date.parse('2026-12-03T17:00:00Z');
const H = 3600e3, DAY = 24 * H;

// A tiny DOM: elements that hold attributes, children and a querySelector by attribute.
function el(attrs) {
  const a = Object.assign({}, attrs || {});
  const node = { children: [], innerHTML: '', disabled: false, value: a.value || '', classes: new Set(),
    getAttribute: (k) => (k in a ? a[k] : null), setAttribute: (k, v) => { a[k] = String(v); },
    classList: { add: (c) => node.classes.add(c) },
    appendChild: (c) => { node.children.push(c); return c; },
    insertAdjacentHTML: (_where, h) => { node.innerHTML += h; },
    querySelector: (sel) => node._q ? node._q(sel) : null,
    closest: (sel) => node._closest ? node._closest(sel) : null };
  return node;
}

function boot(o) {
  o = o || {};
  class FakeDate extends Date {
    constructor(...x) { if (x.length) super(...x); else super(NOW); }
    static now() { return NOW; }
  }
  const log = [], listeners = {};
  const document = { addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); }, createElement: () => el() };
  const leads = [
    { id: 'PAT', firstName: 'Pat', lastName: 'Lee', phone: '(513) 555-0201', stage: 'inspected', address: '12 Oak St, Cincinnati, OH', lastContactedAt: NOW - 2 * DAY,
      followUp: '2026-12-09', notes: 'Wants a <b>metal</b> roof quote. ' + 'x'.repeat(400) },
    { id: 'DEE', firstName: 'Dee', lastName: 'Done', phone: '(513) 555-0202', stage: 'install_complete', reviewRequested: false },
  ];
  const call = (id, extra) => Object.assign({ id, userId: 'U', status: 'noted', channel: 'call', direction: 'inbound', startedAtMs: NOW - 3 * H, durationSec: 250, leadId: 'PAT', phoneDigits: '5135550201',
    summary: 'Pat asked for an inspection after the hail. ' + 'Long detail. '.repeat(20) + 'END-OF-SUMMARY', promises: [{ who: 'jo', text: 'Send photos by Friday', due: '2026-12-05' }, { who: 'them', text: 'Leave the gate open', due: null }],
    transcript: 'Pat: Can you come look?\nJo: Sure.', storagePath: 'calls/U/' + id + '.m4a', nextStep: { action: 'schedule_inspection', why: 'Pat asked for an inspection.', by: '2026-12-05' } }, extra || {});
  const calls = [call('c1'), call('c_old', { startedAtMs: NOW - 5 * DAY, handledAtMs: NOW - 4 * DAY, nextStep: null, summary: 'Older call <script>x</script>' }),
    call('d1', { leadId: 'DEE', phoneDigits: '5135550202', storagePath: '', transcript: '', nextStep: { action: 'ask_review', why: 'Job done.', by: null } })];
  for (let i = 0; i < (o.manyCalls || 0); i++) calls.push(call('m' + i, { startedAtMs: NOW - (10 + i) * H, nextStep: null }));
  const plan = {
    appointments: [], promises: [], estimates: [], waitingPeople: [], waiting: [], stalled: [],
    calls: [{ key: 'lead:PAT', leadId: 'PAT', name: 'Pat Lee', phone: '5135550201', callIds: ['c1'], summary: 'Pat asked for an insp' }],
    promised: [{ key: 'prom:DEE', leadId: 'DEE', name: 'Dee Done', tasks: [], promises: [], callIds: [] }],
    money: [{ key: 'inv:1', kind: 'invoice', leadId: 'PAT', cents: 123400, name: 'Pat Lee' }, { key: 'dep:1', kind: 'deposit', leadId: 'PAT', cents: 99900 }],
  };
  plan.calls.push({ key: 'nobody', leadId: null, phone: '5135559999', callIds: [], name: 'Unknown' });
  const win = { document, _leads: leads, _userClaims: o.viewer ? { role: 'viewer' } : {}, NBDHomeAttention: { lastRows: calls },
    STAGE_META: { inspected: { label: 'Inspected' }, install_complete: { label: 'Install complete' } },
    _estimates: [{ id: 'E1', leadId: 'PAT', total: 18450, rows: [{}], updatedAt: NOW - DAY }],
    NBDTodayPlan: { fmtCents: (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }) },
    NBDToday: { last: () => plan },
    openEstimateV2Builder: (a) => log.push(['estimate', a]),
    NBDLeadEvents: { add: async (id, ev) => { log.push(['event', id, ev]); return 'ev1'; } },
    NBDFollowUpDeck: { setFollowUp: async (l, v) => { log.push(['followUp', l.id, v]); return {}; } },
    ReviewEngine: { paidInFullFor: () => true, sendReviewSMS: async (id) => { log.push(['reviewSMS', id]); return true; } },
    confirm: () => { log.push('native-confirm'); return true; },
    nbdConfirm: async () => { log.push('nbdConfirm'); return o.confirm !== false; },
    showToast: (m) => log.push(['toast', m]),
  };
  const sandbox = { window: win, document, console, Promise, Date: FakeDate, Object, Array, String, Number, JSON, Math, RegExp, isFinite, setTimeout };
  vm.createContext(sandbox);
  ['docs/pro/js/next-step-logic.js', 'docs/pro/js/next-step-actions.js', 'docs/pro/js/today-card-detail.js'].forEach((f) => vm.runInContext(read(f), sandbox));
  const D = win.NBDTodayDetail;
  // Build a panel root for a key and a tap on one of its buttons.
  function panel(key) {
    const slots = { status: el(), next: el(), when: el({ value: '' }) };
    const root = el({ 'data-tdd-root': key });
    root._q = (sel) => (/data-tdd-status/.test(sel) ? slots.status : /data-tdd-next/.test(sel) ? slots.next : /data-tdd-when/.test(sel) ? slots.when : null);
    const tap = async (act, arg) => {
      const b = el({ 'data-tdd': act, 'data-arg': arg || '' });
      b._closest = (sel) => (sel === '[data-tdd]' ? b : sel === '[data-tdd-root]' ? root : null);
      await Promise.all((listeners.click || []).map((f) => f({ target: b })));
      for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    };
    return { root, slots, tap };
  }
  return { win, D, plan, log, panel };
}

(async () => {
  console.log('\n1. a call card opens to everything');
  {
    const t = boot();
    const h = t.D.html('lead:PAT', t.plan);
    ok('the next step leads, with its why, due line and button', /tdd-next/.test(h) && /Next step/.test(h) && /Pat asked for an inspection\./.test(h) && /Due Sat/.test(h) && /data-tdd="next" data-arg="schedule_inspection"/.test(h), h.slice(0, 600));
    ok('the customer: stage label, address as a Maps link, phone, last contact, follow-up', />Inspected</.test(h) && /google\.com\/maps\/search\/\?api=1&query=12%20Oak%20St/.test(h) && /href="tel:\+15135550201"/.test(h) && /Last contact<\/dt><dd>Tue, Dec 1/.test(h) && /2026-12-09/.test(h));
    ok('...the newest estimate total and the money owed (a draft deposit is not owed)', /\$18,450\.00/.test(h) && /Owes<\/dt><dd><span class="ui-money">\$1,234\.00</.test(h) && !/\$999\.00/.test(h), (h.match(/<dl[\s\S]*?<\/dl>/) || [''])[0]);
    ok('...their notes, escaped and cut at 280 characters, and a link to their page', /Wants a &lt;b&gt;metal&lt;\/b&gt; roof quote/.test(h) && /…<\/div>/.test(h) && /href="\/pro\/customer\.html\?id=PAT"/.test(h));
    ok('each call in full: way, time, length and the WHOLE summary (the card cut it off)', h.includes('They called · ' + new Date(NOW - 3 * H).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' · 4m 10s') && /END-OF-SUMMARY/.test(h), (h.match(/tdd-call-hd[^<]*</) || [''])[0]);
    ok('...every promise with its date, a Play button and the transcript', /Send photos by Friday <span class="tp-dim">by 2026-12-05/.test(h) && /data-tdd="play" data-id="c1"/.test(h) && /<details class="tdd-tx"><summary>Transcript<\/summary><div class="tdd-tx-body">Pat: Can you come look\?/.test(h));
    // 2026-12-20: the stored key is `due` (sanitizeNotes), and a promise the caller made reads as theirs.
    ok('...the stored `due` shows, and the caller\'s promise is marked as theirs', /Send photos by Friday <span class="tp-dim">by 2026-12-05/.test(h) && /<span class="tp-dim">They said:<\/span> Leave the gate open/.test(h));
    ok('...and the customer\'s older call too, marked handled, its text escaped', /data-tdd-call="c_old"/.test(h) && /tdd-done">handled/.test(h) && /Older call &lt;script&gt;x&lt;\/script&gt;/.test(h) && !/<script>x/.test(h));
    ok('the open call comes first', h.indexOf('data-tdd-call="c1"') < h.indexOf('data-tdd-call="c_old"'));
  }
  {
    const t = boot();
    const h = t.D.html('prom:DEE', t.plan);
    ok('a promised follow-up card opens too: that customer\'s call and step', /data-tdd-call="d1"/.test(h) && /data-arg="ask_review"/.test(h) && />Install complete</.test(h), h.slice(0, 400));
    ok('...no Play or Transcript when the call has neither', !/data-tdd="play"/.test(h) && !/Transcript/.test(h));
    ok('a card that names no customer and has no calls shows nothing', t.D.html('nobody', t.plan) === '');
    ok('an unknown key shows nothing', t.D.html('nope', t.plan) === '');
  }
  {
    const t = boot({ viewer: true });
    ok('a viewer gets no next step (the customer facts still show)', !/class="tdd-next/.test(t.D.html('lead:PAT', t.plan)) && /Inspected/.test(t.D.html('lead:PAT', t.plan)));
  }
  {
    const t = boot({ manyCalls: 8 });
    const h = t.D.html('lead:PAT', t.plan);
    ok('at most 5 calls; the rest are one link away', (h.match(/data-tdd-call=/g) || []).length === 5 && /5 more in the Call Center/.test(h) && /data-tp-act="goto" data-tp-key="calls"/.test(h));
  }

  console.log('\n2. the buttons run the shared next-step actions');
  {
    const t = boot();
    const p = t.panel('lead:PAT');
    await p.tap('next', 'schedule_inspection');
    ok('Schedule inspection asks for a time first and writes nothing yet', /type="datetime-local" data-tdd-when value="2026-12-05T10:00"/.test(p.slots.next.innerHTML) && t.log.length === 0, p.slots.next.innerHTML);
    await p.tap('save', 'schedule_inspection');
    ok('Save with no time says so and writes nothing', /Pick a date and time first/.test(p.slots.status.textContent || '') && !t.log.some((x) => x[0] === 'event'), p.slots.status.textContent);
    p.slots.when.value = '2026-12-05T14:30';
    await p.tap('save', 'schedule_inspection');
    const ev = t.log.filter((x) => x[0] === 'event');
    ok('Save writes ONE event on that customer with the time and the why', ev.length === 1 && ev[0][1] === 'PAT' && ev[0][2].when === '2026-12-05T14:30' && ev[0][2].title === 'Inspection · Pat Lee' && /inspection/.test(ev[0][2].notes), JSON.stringify(ev));
    ok('...sets the follow-up to that day, and says to mark the call Handled', JSON.stringify(t.log.find((x) => x[0] === 'followUp')) === JSON.stringify(['followUp', 'PAT', '2026-12-05']) && /on the calendar\. Tap ✓ Handled when this call is done\./.test(p.slots.status.textContent), p.slots.status.textContent);
  }
  {
    const t = boot();
    const p = t.panel('lead:PAT');
    await p.tap('next', 'send_estimate');
    ok('Start estimate opens the builder for that customer', JSON.stringify(t.log.pop()) === JSON.stringify(['estimate', { leadId: 'PAT' }]));
  }
  {
    const t = boot({ confirm: false });
    const p = t.panel('prom:DEE');
    await p.tap('next', 'ask_review');
    ok('the review ask goes through nbdConfirm (never the auto-YES native confirm); No sends nothing', t.log.includes('nbdConfirm') && !t.log.includes('native-confirm') && !t.log.some((x) => x[0] === 'reviewSMS'), JSON.stringify(t.log));
  }
  {
    const t = boot({ viewer: true });
    const p = t.panel('lead:PAT');
    await p.tap('next', 'send_estimate');
    ok('control: a viewer\'s tap does nothing', t.log.length === 0);
  }

  console.log('\n3. paint: the open panel across a repaint');
  {
    const t = boot();
    const node = el({ 'data-tp-row': 'lead:PAT' }); const main = el();
    node._q = (sel) => (sel === '.tp-main' ? main : null);
    ok('paint builds the panel into the row and marks it expanded', t.D.paint(null, null, 'lead:PAT', node, t.plan) === 'lead:PAT' && /data-tdd-root="lead:PAT"/.test(node.innerHTML) && node.classes.has('tp-open') && main.getAttribute('aria-expanded') === 'true');
    const keep = el({ 'data-tdd-root': 'lead:PAT' });
    const node2 = el({ 'data-tp-row': 'lead:PAT' });
    t.D.paint(null, keep, 'lead:PAT', node2, t.plan);
    ok('a panel already on screen is MOVED into the new row, not rebuilt (a recording keeps playing)', node2.children[0] === keep && node2.innerHTML === '');
    ok('the card is gone after a repaint → closed', t.D.paint(null, keep, 'lead:PAT', null, t.plan) === '');
    const node3 = el({ 'data-tp-row': 'nobody' });
    ok('a card with nothing to show closes and says so', t.D.paint(null, null, 'nobody', node3, t.plan) === '' && t.log.some((x) => x[0] === 'toast' && /Nothing more to show/.test(x[1])));
  }

  console.log('\n4. wiring');
  {
    // Version bumps: asset-version-consistency-2026-11-14. Inline handlers: csp-inline-lint-2026-11-14.
    const K = require('./lib/src-kit.js');
    const th = read('docs/pro/js/today-home.js'), det = read('docs/pro/js/today-card-detail.js'), css = read('docs/pro/css/today-card-detail.css');
    // The hook block of today-home.js, RUN with a fake loader and document (not matched as text).
    const a = th.indexOf('  // Tap a card to open it in place'), b = th.indexOf("  doc.addEventListener('click'", a);
    const loads = [], renders = [], L = {};
    const hk = { w: { ScriptLoader: { bundles: {}, loadBundle: (n) => { loads.push(n); return Promise.resolve(); } } }, doc: { addEventListener: (t, f) => { L[t] = f; } }, render: () => renders.push(1) };
    vm.createContext(hk);
    vm.runInContext(th.slice(a, b) + '\nthis.toggleOpen = toggleOpen; this.state = function () { return openKey; };', hk);
    const B = hk.w.ScriptLoader.bundles.todaydetail || [];
    ok('the lazy bundle is the panel and its CSS only', B.length === 2 && /^css\/today-card-detail\.css\?v=\d+$/.test(B[0]) && /^js\/today-card-detail\.js\?v=\d+$/.test(B[1]), JSON.stringify(B));
    const target = (inControl) => ({ closest: (sel) => (sel === '[data-tp-row]>.tp-main' ? { parentNode: { getAttribute: () => 'lead:PAT' } } : inControl ? {} : null) });
    let prevented = 0;
    L.keydown({ key: 'Enter', target: target(false), preventDefault: () => { prevented++; } });
    ok('Enter on a card opens it: the panel bundle loads (first time) and the key is held', hk.state() === 'lead:PAT' && loads.join() === 'todaydetail' && prevented === 1);
    L.keydown({ key: ' ', target: target(false), preventDefault: () => { prevented++; } });
    ok('Space on the same card closes it', hk.state() === '' && prevented === 2);
    L.keydown({ key: 'Enter', target: target(true), preventDefault: () => { prevented++; } });
    L.keydown({ key: 'a', target: target(false), preventDefault: () => { prevented++; } });
    ok('control: a key on one of the card\'s own buttons or links, or another key, opens nothing', hk.state() === '' && prevented === 2);
    // Two lines inside render() (too entangled to run here): the keyboard-button markup and the carried panel.
    ok('every card renders as a keyboard button, and the open panel is carried across each repaint', /<div class="tp-main" role="button" tabindex="0" aria-expanded="false">/.test(th) && /NBDTodayDetail\.paint\(el, keep, openKey, rowNode\(openKey\), last\)/.test(th));
    const page = K.parseTags(K.read('docs/pro/dashboard.html'));
    const names = page.$$('script[src]').map((s) => s.attrs.src.split('?')[0].split('/').pop());
    ok('no new boot script tag (and the query sees today-home.js)', names.includes('today-home.js') && !names.includes('today-card-detail.js') && !names.includes('next-step-actions.js') && !names.includes('next-step-logic.js'));
    const r1 = K.cssRule(css, '.tdd-call>.tp-btn'), r2 = K.cssRule(css, '.tdd-next .tp-btn');
    ok('44px tap targets on the panel\'s buttons', !!(r1 && r2) && r1['min-height'] === '44px' && r2['min-height'] === '44px', JSON.stringify([r1, r2]));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
