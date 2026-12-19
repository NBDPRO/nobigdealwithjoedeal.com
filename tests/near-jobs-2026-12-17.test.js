/**
 * tests/near-jobs-2026-12-17.test.js — "Near my jobs" (Stronger Summit row 15 / Q6,
 * geo-reactivation list, flag nearJobsList).
 *
 * While a job is in production, list the open leads and lost leads that have been
 * quiet 30+ days, and past customers, within 1-3 miles of that job's address,
 * newest first, so Joe can choose to draft a "we have a job near you" text. Pins:
 *   - the distance filter (the same haversine the storm tools use; 1 / 2 / 3 miles;
 *     the edge of the radius is in, just past it is out);
 *   - who is listed (open + lost quiet 30+ days, past customers; never the job
 *     itself, another job in production, a signed contract, a customer who owes
 *     money, a recent lead, a deleted / archived / test / sample / prospect lead);
 *   - Do Not Contact / STOP / opted-out / lost as "do not contact" are left out and
 *     counted; a lead with no map location is counted, never placed;
 *   - newest first; a job with no location gives no list;
 *   - the draft template exists on the server, says nothing banned, and only files
 *     while the nearJobsList flag is on; the client sends that key and nothing else;
 *   - the screen ships dark: dark-features.js loads it only with the flag on, the
 *     toolbar button is hidden, and nothing is fetched or drawn with the flag off.
 *
 * Run: node tests/near-jobs-2026-12-17.test.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const N = require(path.join(ROOT, 'docs/pro/js/near-jobs-logic.js'));
const AML = require(path.join(ROOT, 'functions/agent-mcp-logic.js'));
const PD = require(path.join(ROOT, 'functions/pixel-draft-logic.js'));
const NJT = require(path.join(ROOT, 'functions/near-job-templates.js'));

let n = 0;
const queue = [];
// Suites run in order; a test may be async.
function t(name, fn) { queue.push(() => Promise.resolve().then(fn).then(() => { n++; console.log('  ok  ' + name); })); }
function section(title) { queue.push(() => { console.log('\n' + title); }); }

const DAY = 86400000;
const NOW = Date.parse('2026-12-17T15:00:00Z');
const ago = (d) => NOW - d * DAY;
// A job in Cincinnati, and points due north of it: 1 mile of latitude is 1/69.09 degrees.
const JOB = { id: 'job1', firstName: 'Jay', lastName: 'Job', address: '1 Job St', stage: 'install_in_progress', lat: 39.1, lng: -84.5, createdAt: ago(40) };
const north = (mi) => 39.1 + mi / 69.093;
function lead(id, o) {
  return Object.assign({ id: id, firstName: 'L' + id, lastName: 'X', address: id + ' Elm St', stage: 'contacted', lat: north(0.5), lng: -84.5, createdAt: ago(90) }, o || {});
}
const opts = (o) => Object.assign({ nowMs: NOW, miles: 3 }, o);

section('NEAR MY JOBS: distance');
t('haversine is the same one the storm tools use (functions/agent-mcp-logic.js)', () => {
  [[39.1, -84.5, 39.2, -84.6], [38.9, -84.3, 39.3, -84.7], [39.1, -84.5, 39.1, -84.5]].forEach((p) => {
    assert.ok(Math.abs(N.haversineMi(p[0], p[1], p[2], p[3]) - AML.haversineMi(p[0], p[1], p[2], p[3])) < 1e-9);
  });
});
t('radius choices are 1, 2 and 3 miles; anything else reads as 3', () => {
  assert.deepStrictEqual(N.RADII, [1, 2, 3]);
  assert.strictEqual(N.milesOf(1), 1);
  assert.strictEqual(N.milesOf('2'), 2);
  [0, 5, -1, 'x', null, undefined, 2.5].forEach((v) => assert.strictEqual(N.milesOf(v), 3, String(v)));
});
t('inside the radius is listed, just past it is not', () => {
  const leads = [JOB, lead('a', { lat: north(0.9) }), lead('b', { lat: north(1.1) }), lead('c', { lat: north(2.95) }), lead('d', { lat: north(3.1) })];
  const ids = (m) => N.nearby(JOB, leads, opts({ miles: m })).rows.map((r) => r.id).sort();
  assert.deepStrictEqual(ids(1), ['a']);
  assert.deepStrictEqual(ids(2), ['a', 'b']);
  assert.deepStrictEqual(ids(3), ['a', 'b', 'c']);
});
t('miles are shown to one decimal and sorting never changes the membership', () => {
  const r = N.nearby(JOB, [JOB, lead('a', { lat: north(1.26) })], opts()).rows[0];
  assert.strictEqual(r.miles, 1.3);
});
t('a job with no map location gives no list (never guessed)', () => {
  const out = N.nearby(Object.assign({}, JOB, { lat: null, lng: null }), [JOB, lead('a')], opts());
  assert.strictEqual(out.jobLocated, false);
  assert.strictEqual(out.rows.length, 0);
});

section('NEAR MY JOBS: who is listed');
t('open lead quiet 30+ days, lost lead quiet 30+ days and a past customer are listed with their kind', () => {
  const out = N.nearby(JOB, [JOB,
    lead('open', { stage: 'contacted', createdAt: ago(45) }),
    lead('lost', { stage: 'lost', lostReasonKey: 'price', createdAt: ago(200), stageStartedAt: ago(60) }),
    lead('won', { stage: 'closed', createdAt: ago(300), stageStartedAt: ago(100) }),
  ], opts());
  const kinds = {};
  out.rows.forEach((r) => { kinds[r.id] = r.kind; });
  assert.deepStrictEqual(kinds, { open: 'open_lead', lost: 'lost_lead', won: 'past_customer' });
  assert.deepStrictEqual(out.counts, { open_lead: 1, lost_lead: 1, past_customer: 1 });
});
t('a lead touched in the last 30 days is not listed (it is being worked); a past customer has no 30-day rule', () => {
  const out = N.nearby(JOB, [JOB,
    lead('fresh', { createdAt: ago(10) }),
    lead('touched', { createdAt: ago(90), lastContactedAt: ago(5) }),
    lead('lostNew', { stage: 'lost', createdAt: ago(90), stageStartedAt: ago(3) }),
    lead('wonNew', { stage: 'closed', createdAt: ago(60), stageStartedAt: ago(2) }),
  ], opts());
  assert.deepStrictEqual(out.rows.map((r) => r.id), ['wonNew']);
});
t('updatedAt is never read as activity (a sync bump must not hide a quiet lead)', () => {
  const out = N.nearby(JOB, [JOB, lead('q', { createdAt: ago(90), updatedAt: ago(1) })], opts());
  assert.deepStrictEqual(out.rows.map((r) => r.id), ['q']);
});
t('never listed: the job itself, other jobs in production, a signed contract, a customer who owes money', () => {
  const out = N.nearby(JOB, [JOB,
    lead('job2', { stage: 'crew_scheduled' }),
    lead('signed', { stage: 'contract_signed' }),
    lead('owes', { stage: 'collections' }),
    lead('inv', { stage: 'invoiced' }),
  ], opts());
  assert.deepStrictEqual(out.rows, []);
  assert.strictEqual(out.excluded, 0);
});
t('never listed and never counted: deleted, archived, test, sample, prospect, no id', () => {
  const out = N.nearby(JOB, [JOB,
    lead('del', { deleted: true }), lead('arc', { archived: true }), lead('tst', { e2eTestData: true }),
    lead('smp', { isSample: true }), lead('pro', { isProspect: true }), lead('', {}), null,
  ], opts());
  assert.deepStrictEqual(out.rows, []);
  assert.strictEqual(out.excluded + out.noLocation, 0);
});
t('the tenant stage role decides when the caller passes one (a custom stage name)', () => {
  const roleOf = (s) => (s === 'Our Done Stage' ? 'won' : s === 'On The Roof' ? 'job' : 'active');
  const job = Object.assign({}, JOB, { stage: 'On The Roof' });
  assert.strictEqual(N.isActiveJob(job, { roleOf }), true);
  const out = N.nearby(job, [job, lead('w', { stage: 'Our Done Stage', createdAt: ago(5) })], opts({ roleOf }));
  assert.deepStrictEqual(out.rows.map((r) => [r.id, r.kind]), [['w', 'past_customer']]);
});

section('NEAR MY JOBS: Do Not Contact and no location');
t('Do Not Contact, STOP and opt-out markers are left out and counted', () => {
  const marks = [{ doNotContact: true }, { dnc: 'yes' }, { doNotText: true }, { smsOptOut: true }, { smsOptedOut: true },
    { stopRequested: true }, { emailOptOut: true }, { unsubscribed: true }, { emailUnsubscribed: true },
    { tags: ['DNC'] }, { tags: ['Do not contact'] }];
  const leads = [JOB].concat(marks.map((m, i) => lead('m' + i, m)), [lead('ok')]);
  const out = N.nearby(JOB, leads, opts());
  assert.deepStrictEqual(out.rows.map((r) => r.id), ['ok']);
  assert.strictEqual(out.excluded, marks.length);
});
t('a lost lead whose reason is "do not contact" (or STOP) is left out and counted', () => {
  const out = N.nearby(JOB, [JOB,
    lead('l1', { stage: 'lost', lostReason: 'Do not contact', stageStartedAt: ago(90) }),
    lead('l2', { stage: 'lost', lostReason: 'Other — texted STOP', stageStartedAt: ago(90) }),
    lead('l3', { stage: 'lost', lostReasonKey: 'do_not_contact', stageStartedAt: ago(90) }),
    lead('l4', { stage: 'lost', lostReason: 'Price', stageStartedAt: ago(90) }),
  ], opts());
  assert.deepStrictEqual(out.rows.map((r) => r.id), ['l4']);
  assert.strictEqual(out.excluded, 3);
});
t('a stored "no" is not a Do Not Contact mark', () => {
  const out = N.nearby(JOB, [JOB, lead('a', { doNotContact: false, dnc: 'no', smsOptOut: 0 })], opts());
  assert.deepStrictEqual(out.rows.map((r) => r.id), ['a']);
});
t('a lead with no map location is counted as "no location", never placed', () => {
  const out = N.nearby(JOB, [JOB, lead('x', { lat: null, lng: null }), lead('y', { lat: 0, lng: 0 }), lead('z', { lat: 'abc', lng: -84.5 }),
    lead('far', { lat: 95, lng: -84.5 }), lead('ok')], opts());
  assert.deepStrictEqual(out.rows.map((r) => r.id), ['ok']);
  assert.strictEqual(out.noLocation, 4);
});
t('a do-not-contact lead without a location is not offered as "no location" either', () => {
  const out = N.nearby(JOB, [JOB, lead('x', { lat: null, lng: null, doNotContact: true })], opts());
  assert.strictEqual(out.noLocation, 0);
});
t('excluded counts only leads inside the radius (a far-away DNC lead is not this job\'s)', () => {
  const out = N.nearby(JOB, [JOB, lead('far', { lat: north(8), doNotContact: true })], opts());
  assert.strictEqual(out.excluded, 0);
});
t('lat / lng stored as numeric strings are read', () => {
  const out = N.nearby(JOB, [JOB, lead('s', { lat: String(north(1)), lng: '-84.5' })], opts());
  assert.deepStrictEqual(out.rows.map((r) => r.id), ['s']);
});

section('NEAR MY JOBS: order and the job picker');
t('newest first (the latest activity), then nearest', () => {
  const out = N.nearby(JOB, [JOB,
    lead('old', { createdAt: ago(400) }),
    lead('mid', { createdAt: ago(100) }),
    lead('new', { createdAt: ago(35) }),
    lead('newFar', { createdAt: ago(35), lat: north(2) }),
  ], opts());
  assert.deepStrictEqual(out.rows.map((r) => r.id), ['new', 'newFar', 'mid', 'old']);
});
t('a future-dated stamp is ignored (a bad clock does not jump the list)', () => {
  const out = N.nearby(JOB, [JOB, lead('a', { createdAt: ago(90), lastContactedAt: NOW + 30 * DAY })], opts());
  assert.deepStrictEqual(out.rows.map((r) => r.id), ['a']);
});
t('the list is capped and says how many more there are', () => {
  const many = [JOB];
  for (let i = 0; i < N.MAX_ROWS + 7; i++) many.push(lead('p' + i));
  const out = N.nearby(JOB, many, opts());
  assert.strictEqual(out.rows.length, N.MAX_ROWS);
  assert.strictEqual(out.more, 7);
  assert.strictEqual(out.counts.open_lead, N.MAX_ROWS + 7);
});
t('rows carry no phone or email', () => {
  const r = N.nearby(JOB, [JOB, lead('a', { phone: '5135550100', email: 'a@example.com' })], opts()).rows[0];
  assert.deepStrictEqual(Object.keys(r).sort(), ['address', 'id', 'kind', 'lastMs', 'miles', 'name']);
});
t('active jobs: production stages only, installing first, a job with no location marked', () => {
  const jobs = N.activeJobs([
    lead('a', { stage: 'permit_pulled' }), lead('b', { stage: 'install_in_progress' }), lead('c', { stage: 'crew_scheduled', lat: null }),
    lead('d', { stage: 'closed' }), lead('e', { stage: 'contacted' }), lead('f', { stage: 'job_created', deleted: true }),
  ], {});
  assert.deepStrictEqual(jobs.map((j) => j.id), ['b', 'c', 'a']);
  assert.strictEqual(jobs[1].located, false);
});

section('NEAR MY JOBS: the draft (server)');
t('one fixed template, accepted by the existing fileLeadTextDraft callable', () => {
  assert.deepStrictEqual(NJT.TEMPLATE_KEYS, [N.TEMPLATE_KEY]);
  assert.ok(PD.isTemplateKey(N.TEMPLATE_KEY));
  assert.strictEqual(PD.TEMPLATE_KEYS.length, 4, 'Pixel World keeps its own four');
});
t('its line says nothing banned (no claim, price, free, inspection, assessment, guarantee) and passes the wording gate', () => {
  const line = NJT.TEMPLATES[N.TEMPLATE_KEY].line;
  assert.ok(!PD.FORBIDDEN_IN_TEMPLATE.test(line), line);
  assert.ok(!/inspect|assess|matching|licensed|warrant|lifetime|today|this week|right now/i.test(line), line);
  const d = PD.buildLeadTextDraft(N.TEMPLATE_KEY, { firstName: 'Pat' }, ['Acme Roofing']);
  assert.ok(!d.error, d.error);
  assert.ok(/^Hi Pat, this is Acme Roofing\. /.test(d.body));
  assert.ok(/Reply STOP to opt out\.?$/.test(d.body), d.body);
});
t('the callable files it only while nearJobsList is on (checked like the board flags)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'functions/pixel-draft.js'), 'utf8');
  assert.match(src, /NearJobs\.TEMPLATE_KEYS\.indexOf\(template\)\s*!==\s*-1[\s\S]{0,600}\.nearJobsList\)[\s\S]{0,200}notAllowed\('feature_off'\)/);
});

section('NEAR MY JOBS: ships dark');
const SRC = fs.readFileSync(path.join(ROOT, 'docs/pro/js/dark-features.js'), 'utf8');
function darkWindow(flags) {
  const loads = [], listeners = {};
  const w = {
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    dispatch(type) { (listeners[type] || []).forEach((fn) => fn({ type })); },
    ScriptLoader: { bundles: {}, loadBundle(name) { loads.push(name); return Promise.resolve(); } },
    NBDFlags: { enabled: (k) => !!flags[k], isLoaded: () => true },
    loads,
  };
  vm.runInContext(SRC, vm.createContext({ window: w, console }), { filename: 'dark-features.js' });
  return w;
}
t('flag off (absent): the bundle is never fetched', () => {
  const w = darkWindow({});
  w.dispatch('nbd:flags-loaded');
  assert.deepStrictEqual(w.loads, []);
});
t('flag on: dark-features.js loads the nearjobs bundle (logic first, then the screen)', () => {
  const w = darkWindow({ nearJobsList: true });
  assert.deepStrictEqual(w.loads, ['nearjobs']);
  const list = Array.from(w.ScriptLoader.bundles.nearjobs, (s) => s.split('?')[0]);
  assert.deepStrictEqual(list, ['js/near-jobs-logic.js', 'js/near-jobs.js']);
  assert.strictEqual(N.FLAG, 'nearJobsList');
});
t('the screen file draws nothing without the flag (its own check, no button, no overlay)', () => {
  const made = [];
  const doc = {
    readyState: 'complete', body: { appendChild(x) { made.push(x); } }, head: { appendChild(x) { made.push(x); } },
    getElementById: () => null, addEventListener() {}, createElement(tag) { const e = { tag, setAttribute() {} }; made.push(e); return e; },
  };
  const w = { document: doc, NBDFlags: { enabled: () => false }, addEventListener() {}, setTimeout() {}, setInterval() {} };
  const ctx = vm.createContext({ window: w, document: doc, console });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/near-jobs.js'), 'utf8'), ctx, { filename: 'near-jobs.js' });
  assert.strictEqual(w.NBDNearJobs, undefined);
  assert.deepStrictEqual(made, []);
});
t('flag on: the screen lists the nearby rows with the counts, and Draft text sends only the lead id and the fixed key', async () => {
  const handlers = { click: [], change: [], keydown: [] };
  const btn = { id: 'nearJobsBtn', hidden: true };
  const made = [];
  const doc = {
    readyState: 'complete',
    body: { appendChild(x) { x.parentNode = doc.body; made.push(x); }, removeChild() {} },
    head: { appendChild(x) { made.push(x); } },
    getElementById: (id) => (id === 'nearJobsBtn' ? btn : null),
    addEventListener(type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    createElement(tag) { return { tag, setAttribute() {}, contains: () => true, innerHTML: '' }; },
  };
  const calls = [];
  const w = {
    document: doc, NBDFlags: { enabled: (k) => k === 'nearJobsList' }, NBDNearJobsLogic: N, _userClaims: { role: 'company_admin' },
    _leads: [JOB, lead('a', { createdAt: Date.now() - 60 * DAY }), lead('b', { doNotContact: true }), lead('c', { lat: null, lng: null })],
    NBDEstimateFollowups: { callable: (name, data) => { calls.push([name, data]); return Promise.resolve({ status: 'filed', message: 'Draft filed.' }); } },
    addEventListener() {}, setInterval() {},
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/near-jobs.js'), 'utf8'), vm.createContext({ window: w, document: doc, console, setInterval() {} }), { filename: 'near-jobs.js' });
  assert.strictEqual(btn.hidden, false);
  assert.strictEqual(w.NBDNearJobs.open(), true);
  const box = made.filter((x) => x.className === 'nj-overlay')[0];
  assert.ok(box && /data-nj-id="a"/.test(box.innerHTML), 'row a listed');
  assert.ok(!/data-nj-id="b"/.test(box.innerHTML) && !/data-nj-id="c"/.test(box.innerHTML));
  assert.ok(/1 left out as Do Not Contact/.test(box.innerHTML) && /1 lead or customer has no map location/.test(box.innerHTML), box.innerHTML);
  const target = { getAttribute: (k) => ({ 'data-nj-act': 'draft', 'data-nj-id': 'a' })[k], closest() { return this; } };
  handlers.click.forEach((fn) => fn({ target, preventDefault() {} }));
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0][0], 'fileLeadTextDraft');
  assert.deepStrictEqual(Object.keys(calls[0][1]).sort(), ['leadId', 'template']);
  assert.strictEqual(calls[0][1].template, N.TEMPLATE_KEY);
  assert.ok(/Draft filed\./.test(box.innerHTML));
  w._userClaims = { role: 'viewer' };
  w.NBDNearJobs.sync();
  assert.strictEqual(btn.hidden, true, 'a viewer never sees the button');
});
t('dashboard.html carries no button markup (near-jobs.js builds it) and no eager tag for the screen', () => {
  const dash = fs.readFileSync(path.join(ROOT, 'docs/pro/dashboard.html'), 'utf8');
  assert.doesNotMatch(dash, /id="nearJobsBtn"/);
  assert.match(dash, /<button[^>]*id="speedToLeadBtn"/, 'the neighbour it is built after is on the page');
  assert.doesNotMatch(dash, /<script[^>]*src="js\/near-jobs(?:-logic)?\.js/);
});
t('near-jobs.js builds the button once, right after Speed to lead, and hides it from a viewer', () => {
  const mk = (tag) => ({ tag, children: [], parentNode: null, hidden: false, id: '', className: '', type: '', title: '', textContent: '',
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    insertBefore(c, ref) { c.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c; },
    get nextSibling() { const p = this.parentNode; if (!p) return null; return p.children[p.children.indexOf(this) + 1] || null; } });
  const bar = mk('div'), stl = bar.appendChild(mk('button')), efb = bar.appendChild(mk('button'));
  stl.id = 'speedToLeadBtn'; efb.id = 'estimateFollowBoardBtn';
  const find = (id) => bar.children.filter((c) => c.id === id)[0] || null;
  const doc = { readyState: 'complete', body: { appendChild() {}, removeChild() {} }, head: { appendChild() {} },
    getElementById: find, addEventListener() {}, createElement: mk, createTextNode: (t) => ({ tag: '#text', textContent: t }) };
  const w = { document: doc, NBDFlags: { enabled: (k) => k === 'nearJobsList' }, NBDNearJobsLogic: N, _userClaims: { role: 'company_admin' }, _leads: [], addEventListener() {}, setInterval() {} };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/near-jobs.js'), 'utf8'), vm.createContext({ window: w, document: doc, console, setInterval() {} }), { filename: 'near-jobs.js' });
  const b = find('nearJobsBtn');
  assert.ok(b, 'built');
  assert.strictEqual(bar.children.indexOf(b), 1, 'right after Speed to lead');
  assert.strictEqual(b.hidden, false, 'shown with the flag on, for an admin');
  assert.strictEqual(b.className, 'btn btn-ghost crm-hdr-btn');
  assert.strictEqual(b.type, 'button');
  assert.strictEqual(b.children[1].textContent, 'Near my jobs');
  assert.ok(/draft text for you to send/.test(b.title));
  w._userClaims = { role: 'viewer' };
  w.NBDNearJobs.sync();
  assert.strictEqual(b.hidden, true, 'a viewer never sees it');
  assert.strictEqual(bar.children.length, 3, 'built once');
});
t('this suite is registered in the node bucket', () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/ci-manifest.json'), 'utf8'));
  assert.ok(m.node.indexOf('near-jobs-2026-12-17.test.js') >= 0);
});

(async () => {
  for (const step of queue) await step();
  console.log('\n' + n + ' passed');
})().catch((e) => { console.error(e); process.exit(1); });
