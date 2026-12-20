/**
 * tests/speed-to-lead-target-2026-12-16.test.js
 *
 * Speed to lead, 2026-12-16 (docs/pro/js/speed-to-lead.js, flag speedToLead; functions/lead-bridge-logic.js):
 *   1. Yelp is a reply channel again: offered, guessed for a Yelp lead, stamped as 'yelp', undone as 'yelp',
 *      and a Yelp source is listed as "Yelp" in the by-source summary;
 *   2. the response target: companyProfile.responseTargetMinutes, a whole number 1..1440, default 5; what the
 *      box accepts; the one write it makes;
 *   3. the waiting timer: how long each lead has waited, "late" only when it waited LONGER than the target,
 *      measured from one received time (receivedAt, else createdAt, never a guess), imports never timed;
 *   4. unstamped leads stay "not recorded" and are never counted as slow, whatever the target;
 *   5. the in-app alert: one folded line on the first check, one line per lead after, never twice;
 *   6. the REAL module in a vm: the red badge and the toast with the flag on, nothing with the flag off or for a
 *      viewer; the Save target button writes only { responseTargetMinutes } through the company profile save,
 *      and only for an owner or company admin; nothing is sent to anyone (no stamp, no save, no network);
 *   7. the bridge stores the source record's own received time (Thumbtack's webhook arrival, the form's
 *      server time) and never makes one up;
 *   8. item 11: the flag stays a Firestore client flag (no repo env / flags-registry entry).
 *
 * Synthetic data only (public repo): ZZ_QA ids.
 * Run: node tests/speed-to-lead-target-2026-12-16.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SRC_PATH = path.join(ROOT, 'docs/pro/js/speed-to-lead.js');
const SRC = fs.readFileSync(SRC_PATH, 'utf8');
const P = require(SRC_PATH);
const LB = require(path.join(ROOT, 'functions/lead-bridge-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const tick = () => new Promise((r) => setImmediate(r));

const MIN = 60000, DAY = 86400000;
const NOW = Date.UTC(2026, 11, 16, 15, 0, 0);
const ago = (ms) => NOW - ms;
const mk = (id, over) => Object.assign({
  id, firstName: 'ZZ_QA', lastName: id, source: 'Thumbtack', stage: 'new', _stageKey: 'new',
  createdAt: ago(60 * MIN), phone: '(555) 010-0001', userId: 'u1',
}, over || {});
const ts = (ms) => ({ toMillis: () => ms });

// ── 1. Yelp ──────────────────────────────────────────────────────────────
console.log('Yelp channel');
{
  ok('Yelp is one of the reply channels, labelled Yelp', P.CHANNELS.indexOf('yelp') >= 0 && P.CHANNEL_LABEL.yelp === 'Yelp');
  ok('a Yelp lead defaults to the Yelp channel', P.guessChannel({ source: 'Yelp' }) === 'yelp' && P.guessChannel({ source: 'yelp' }) === 'yelp');
  ok('a Yelp stamp is written as yelp, not folded into other', P.stampPatch('yelp', 'TS').firstRespondedChannel === 'yelp');
  ok('Undo of a manual Yelp stamp clears it', P.undoPatch({ firstRespondedAt: 5, firstRespondedSource: 'manual', firstRespondedChannel: 'yelp' }, 'yelp').firstRespondedChannel === null);
  ok('Undo does not treat a Yelp stamp as Other', P.undoPatch({ firstRespondedAt: 5, firstRespondedSource: 'manual', firstRespondedChannel: 'yelp' }, 'other') === null);
  const base = ago(2 * DAY);
  const s = P.summarize([
    mk('y1', { source: 'Yelp', createdAt: base, firstRespondedAt: base + 4 * MIN }),
    mk('y2', { source: 'yelp', createdAt: base, firstRespondedAt: base + 20 * MIN }),
    mk('y3', { source: 'YELP', createdAt: base }),
  ], { now: NOW });
  const yr = s.rows.find((r) => r.source === 'Yelp');
  ok('Yelp leads are listed as one "Yelp" source in the summary', s.rows.length === 1 && yr && yr.total === 3 && yr.stamped === 2 && yr.unstamped === 1, JSON.stringify(s.rows));
}

// ── 2. the target setting ────────────────────────────────────────────────
console.log('response target setting');
{
  ok('the field is responseTargetMinutes and the default is 5', P.TARGET_FIELD === 'responseTargetMinutes' && P.DEFAULT_TARGET_MIN === 5);
  ok('no profile, no field: 5', P.targetMinutes(null) === 5 && P.targetMinutes(undefined) === 5 && P.targetMinutes({}) === 5);
  ok('a saved whole number in 1..1440 is the target', P.targetMinutes({ responseTargetMinutes: 1 }) === 1 && P.targetMinutes({ responseTargetMinutes: 10 }) === 10 && P.targetMinutes({ responseTargetMinutes: 1440 }) === 1440);
  const bad = [0, -5, 1441, 2.5, '10', NaN, Infinity, null, true, [10], { m: 10 }];
  ok('anything else reads as 5 (0, negative, over 1440, fractions, strings, NaN, objects)', bad.every((v) => P.targetMinutes({ responseTargetMinutes: v }) === 5), bad.map((v) => P.targetMinutes({ responseTargetMinutes: v })).join());
  ok('another tenant field of the same profile does not change it', P.targetMinutes({ leadWait: { slaMinutes: 15 } }) === 5);
  ok('the box accepts 1, 7 and 1440 (spaces trimmed)', P.parseTarget('1').minutes === 1 && P.parseTarget(' 7 ').minutes === 7 && P.parseTarget('1440').minutes === 1440);
  ok('the box refuses 0, 1441, decimals, words and blanks with a message', ['0', '1441', '2.5', 'five', '', null, '-3', '12345'].every((v) => !!P.parseTarget(v).bad && P.parseTarget(v).minutes === undefined));
  const patch = P.targetPatch(7);
  ok('the save writes one key, the number of minutes', Object.keys(patch).join() === 'responseTargetMinutes' && patch.responseTargetMinutes === 7);
}

// ── 3. the waiting timer ─────────────────────────────────────────────────
console.log('waiting timer and received time');
{
  ok('receivedAt wins over createdAt', P.receivedMs({ receivedAt: ago(30 * MIN), createdAt: ago(10 * MIN) }) === ago(30 * MIN));
  ok('a Firestore Timestamp receivedAt is read', P.receivedMs({ receivedAt: ts(ago(9 * MIN)), createdAt: ago(1 * MIN) }) === ago(9 * MIN));
  ok('no receivedAt: createdAt', P.receivedMs({ createdAt: ago(10 * MIN) }) === ago(10 * MIN));
  ok('an unreadable receivedAt falls back to createdAt', P.receivedMs({ receivedAt: 'not a date', createdAt: ago(10 * MIN) }) === ago(10 * MIN) && P.receivedMs({ receivedAt: null, createdAt: ago(10 * MIN) }) === ago(10 * MIN));
  ok('neither: 0 (no time is guessed)', P.receivedMs({}) === 0 && P.receivedMs(null) === 0);

  const rows = P.waitingLeads([
    mk('exact', { createdAt: ago(5 * MIN) }),
    mk('over', { createdAt: ago(5 * MIN + 1) }),
    mk('fresh', { createdAt: ago(1 * MIN) }),
    mk('tt', { createdAt: ago(2 * MIN), receivedAt: ago(12 * MIN) }),     // Thumbtack arrival before the card was made
    mk('nodate', { createdAt: undefined }),
    mk('imp', { createdAt: ago(30 * MIN), importedAt: ago(30 * MIN) }),
    mk('imp2', { createdAt: ago(30 * MIN), meter: 'import' }),
  ], { now: NOW, targetMin: 5 });
  const by = {}; rows.forEach((r) => { by[r.id] = r; });
  ok('exactly at the target is not late; one millisecond past it is', by.exact.late === false && by.over.late === true);
  ok('a fresh lead is not late', by.fresh.late === false && by.fresh.ageMin === 1);
  ok('a Thumbtack lead is timed from its receivedAt (12 min), not when the card was made (2 min)', by.tt.ageMin === 12 && by.tt.late === true && by.tt.receivedMs === ago(12 * MIN));
  ok('a lead with no received time and imported leads get no timer', !by.nodate && !by.imp && !by.imp2, Object.keys(by).join());
  ok('the target follows the setting: 15 min makes the 12-minute lead on time', P.waitingLeads([mk('tt', { createdAt: ago(2 * MIN), receivedAt: ago(12 * MIN) })], { now: NOW, targetMin: 15 })[0].late === false);
  ok('no target given: the default 5 applies', P.waitingLeads([mk('d', { createdAt: ago(6 * MIN) })], { now: NOW })[0].late === true);
  ok('a stamped lead is never waiting or late', P.waitingLeads([mk('s', { createdAt: ago(60 * MIN), firstRespondedAt: ago(50 * MIN) })], { now: NOW }).length === 0);
}

// ── 4. not recorded, never slow ──────────────────────────────────────────
console.log('unstamped leads are "not recorded", never slow');
{
  const base = ago(3 * DAY);
  const leads = [
    mk('a', { createdAt: base, firstRespondedAt: base + 3 * MIN }),
    mk('b', { createdAt: base, firstRespondedAt: base + 5 * MIN }),
    mk('c', { createdAt: base, firstRespondedAt: base + 30 * MIN }),
    mk('u1', { createdAt: base }), mk('u2', { createdAt: base }),
  ];
  const s5 = P.summarize(leads, { now: NOW, targetMin: 5 });
  const s60 = P.summarize(leads, { now: NOW, targetMin: 60 });
  ok('within target counts recorded replies at or under the target only', s5.all.withinTarget === 2 && s60.all.withinTarget === 3, s5.all.withinTarget + '/' + s60.all.withinTarget);
  ok('unstamped leads stay in "not recorded", whatever the target', s5.all.unstamped === 2 && s60.all.unstamped === 2 && s5.all.stamped === 3);
  ok('the median and p90 ignore unstamped leads and the target', s5.all.medianMin === 5 && s60.all.medianMin === 5 && s5.all.p90Min === 30);
  const only = P.summarize([mk('x', { createdAt: base })], { now: NOW, targetMin: 1 });
  ok('a source with only unstamped leads has no median, no p90, and 0 within target, never "slow"', only.all.medianMin === null && only.all.p90Min === null && only.all.withinTarget === 0 && only.all.unstamped === 1);
  const tt = P.summarize([mk('r', { createdAt: base + 10 * MIN, receivedAt: base, firstRespondedAt: base + 12 * MIN })], { now: NOW });
  ok('the summary times a reply from the received time too (12 min, not 2)', tt.all.medianMin === 12);
}

// ── 5. the alert plan ────────────────────────────────────────────────────
console.log('alert plan');
{
  const r = (id, late, over) => Object.assign({ id, late, name: 'ZZ_QA ' + id, source: 'Thumbtack', ageMin: 7 }, over || {});
  ok('nothing late: no alert', P.alertPlan([r('a', false)], {}, { targetMin: 5 }) === null && P.alertPlan([], {}, {}) === null);
  const first = P.alertPlan([r('a', true), r('b', true), r('c', false)], {}, { targetMin: 5, first: true });
  ok('the first check folds every late lead into one line', first.ids.join() === 'a,b' && /^2 new leads have waited longer than your 5 min response target/.test(first.message), first.message);
  const firstOne = P.alertPlan([r('a', true)], {}, { targetMin: 5, first: true });
  ok('one late lead on the first check is still the folded line, no name', /^1 new lead has waited longer than your 5 min response target/.test(firstOne.message) && !/ZZ_QA/.test(firstOne.message), firstOne.message);
  const one = P.alertPlan([r('a', true), r('b', true, { name: 'ZZ_QA B', ageMin: 6 })], { a: true }, { targetMin: 5 });
  ok('after that, a lead that has just gone late gets its own line with name, source, wait and target', one.ids.join() === 'b' && one.message === 'ZZ_QA B (Thumbtack) has waited 6 min for a reply. Your response target is 5 min.', one && one.message);
  ok('a lead already alerted is not alerted again', P.alertPlan([r('a', true)], { a: true }, { targetMin: 5 }) === null);
  ok('the alert says the company target', /your 10 min response target/.test(P.alertPlan([r('a', true), r('b', true)], {}, { targetMin: 10 }).message));
}

// ── 6. the real module in a sandbox ──────────────────────────────────────
function boot(opts) {
  opts = opts || {};
  const handlers = {};
  const created = [];
  const toasts = [], saves = [], txWrites = [], net = [];
  const body = { children: [], appendChild(n) { n.parentNode = body; body.children.push(n); }, removeChild(n) { body.children = body.children.filter((c) => c !== n); n.parentNode = null; } };
  const attrs = {};
  const btn = { id: 'speedToLeadBtn', hidden: true, getAttribute() { return null; }, setAttribute(k, v) { attrs[k] = v; } };
  btn.closest = () => btn;
  const cls = new Set();
  const badge = { id: 'speedToLeadBadge', hidden: true, textContent: '', classList: { toggle(c, on) { if (on) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) } };
  const box = { value: opts.boxValue == null ? '' : opts.boxValue };
  const document = {
    readyState: 'complete', body,
    getElementById: (id) => (id === 'speedToLeadBtn' ? btn : id === 'speedToLeadBadge' ? badge : null),
    createElement() { const n = { className: '', innerHTML: '', scrollTop: 0, setAttribute() {}, remove() { body.removeChild(n); }, querySelector: (q) => (q === '[data-stl-target]' ? box : null) }; created.push(n); return n; },
    addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
  };
  const stored = {};
  (opts.leads || []).forEach((l) => { stored[l.id] = Object.assign({}, l); });
  const win = {
    document, _leads: opts.leads || [], _leadsLoaded: true, _userClaims: opts.claims || { role: 'owner' }, _user: { uid: 'u1' },
    _companyProfileLoaded: opts.profile !== undefined, _companyProfile: opts.profile,
    _saveCompanyProfile: async (patch) => {
      saves.push(patch);
      if (opts.saveError) { const e = new Error('denied'); e.code = opts.saveError; throw e; }
      win._companyProfile = Object.assign({}, win._companyProfile, patch);
    },
    NBDFlags: { enabled: (n) => !!opts.flag && n === 'speedToLead', load: () => Promise.resolve() },
    addEventListener() {}, dispatchEvent() {}, showToast: (m, t) => toasts.push({ m, t }),
    db: {}, doc: (db, c, id) => ({ c, id }), collection: (db, c) => ({ c }),
    query: (c) => c, where: () => ({}), orderBy: () => ({}), limit: () => ({}),
    getDocs: async () => ({ docs: [] }),
    serverTimestamp: () => new Date(NOW),
    runTransaction: async (db, fn) => fn({
      get: async (ref) => ({ exists: () => !!stored[ref.id], data: () => stored[ref.id] }),
      update: (ref, patch) => { txWrites.push({ id: ref.id, patch }); Object.assign(stored[ref.id], patch); },
    }),
    fetch: (...a) => { net.push(a); return Promise.resolve(); },
  };
  const ctx = { window: win, document, setTimeout: () => 0, setInterval: () => 0, console, Date, Promise, Set, Math, JSON, parseInt, String, Object, Array, isFinite, CustomEvent: function () {} };
  win.window = win; win.CustomEvent = ctx.CustomEvent;
  vm.runInNewContext(SRC, ctx, { filename: 'speed-to-lead.js' });
  const fire = (type, ev) => (handlers[type] || []).forEach((fn) => fn(ev));
  const clickAct = (act, id) => { const t = { id: '', getAttribute: (n) => (n === 'data-stl-act' ? act : n === 'data-stl-id' ? id : null) }; t.closest = () => t; fire('click', { target: t, preventDefault() {} }); };
  const clickBtn = () => fire('click', { target: btn, preventDefault() {} });
  const pickChannel = (id, value) => fire('change', { target: { value, getAttribute: (n) => (n === 'data-stl-ch' ? id : null) } });
  return { win, created, badge, btn, attrs, cls, box, toasts, saves, txWrites, net, stored, clickAct, clickBtn, pickChannel, overlay: () => created[0] };
}

(async () => {
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    console.log('module: alert, badge and timer');
    {
      const leads = [mk('ZZ_QA_1', { createdAt: ago(12 * MIN) }), mk('ZZ_QA_2', { createdAt: ago(8 * MIN), source: 'Yelp' }), mk('ZZ_QA_3', { createdAt: ago(2 * MIN), source: 'Google' })];
      const e = boot({ flag: true, leads, profile: { responseTargetMinutes: 10 } });
      e.win.NBDSpeedToLead.sync();
      ok('the company target is read from the profile', e.win.NBDSpeedToLead.target() === 10);
      ok('badge counts all 3 waiting leads and turns red for the one past 10 min', e.badge.textContent === '3' && e.cls.has('stl-late'));
      ok('the button title says how many are past the target', e.attrs.title === '1 new lead past your 10 min response target', e.attrs.title);
      ok('one in-app toast on the first check, folded', e.toasts.length === 1 && e.toasts[0].t === 'warning' && /^1 new lead has waited longer than your 10 min response target/.test(e.toasts[0].m), JSON.stringify(e.toasts));
      e.win.NBDSpeedToLead.sync();
      ok('the next check says nothing new', e.toasts.length === 1);
      Date.now = () => NOW + 3 * MIN;            // ZZ_QA_2 is now 11 minutes old
      e.win.NBDSpeedToLead.sync();
      ok('flag on, nothing late: the badge is not red and the button keeps its own title', (() => { const q = boot({ flag: true, leads: [mk('ZZ_QA_9', { createdAt: ago(1 * MIN) })], profile: {} }); q.win.NBDSpeedToLead.sync(); return !q.cls.has('stl-late') && q.attrs.title === 'Mark new leads as replied, and see how fast you answer by source' && q.toasts.length === 0; })());
      ok('a lead that crosses the target later gets its own toast, once', e.toasts.length === 2 && /^ZZ_QA ZZ_QA_2 \(Yelp\) has waited 11 min for a reply\. Your response target is 10 min\.$/.test(e.toasts[1].m), e.toasts[1] && e.toasts[1].m);
      e.win.NBDSpeedToLead.sync();
      ok('and not again', e.toasts.length === 2);
      Date.now = () => NOW;
      e.clickBtn();
      const h = e.overlay().innerHTML;
      ok('the panel shows each lead\'s wait and marks the late one', /waiting 12 min · <span class="stl-late-txt">past the 10 min target<\/span>/.test(h) && /waiting 2 min<\/span>/.test(h) && (h.match(/stl-item-late/g) || []).length === 1);
      ok('the panel heading counts the late leads', /\(3, 1 past the 10 min target\)/.test(h));
      ok('the Yelp lead defaults to the Yelp channel', /data-stl-ch="ZZ_QA_2"[^>]*>(?:(?!<\/select>).)*<option value="yelp" selected>Yelp<\/option>/.test(h));
      ok('the summary has a "Within 10 min" column', /<th>Within 10 min<\/th>/.test(h));
      ok('the owner sees the target box with the saved value, not marked default', /data-stl-target value="10"/.test(h) && /Response target: 10 min\. /.test(h) && /Nothing is sent to the customer\./.test(h));
      ok('the alert, the badge and the panel wrote nothing and sent nothing', e.txWrites.length === 0 && e.saves.length === 0 && e.net.length === 0);
      e.pickChannel('ZZ_QA_2', 'yelp');
      e.clickAct('replied', 'ZZ_QA_2');
      await tick(); await tick();
      ok('Replied by Yelp stamps yelp', e.txWrites.length === 1 && e.txWrites[0].patch.firstRespondedChannel === 'yelp' && /Marked replied by Yelp\./.test(e.overlay().innerHTML));
    }
    {
      const e = boot({ flag: true, leads: [mk('ZZ_QA_1', { createdAt: ago(6 * MIN) })] });
      e.win.NBDSpeedToLead.sync();
      ok('no profile loaded: the default 5 min target, marked as the default', e.win.NBDSpeedToLead.target() === 5 && e.cls.has('stl-late') && e.toasts.length === 1);
      e.clickBtn();
      ok('the panel says (default)', /Response target: 5 min \(default\)\./.test(e.overlay().innerHTML));
    }
    {
      const e = boot({ flag: false, leads: [mk('ZZ_QA_1', { createdAt: ago(60 * MIN) })], profile: {} });
      e.win.NBDSpeedToLead.sync();
      ok('flag off: no badge, no red, no toast', e.btn.hidden === true && e.badge.hidden === true && !e.cls.has('stl-late') && e.toasts.length === 0);
    }
    {
      const e = boot({ flag: true, claims: { role: 'viewer' }, leads: [mk('ZZ_QA_1', { createdAt: ago(60 * MIN) })], profile: {} });
      e.win.NBDSpeedToLead.sync();
      ok('a viewer: no toast', e.toasts.length === 0);
    }
    console.log('module: saving the target');
    {
      const e = boot({ flag: true, leads: [], profile: {}, boxValue: '7' });
      e.clickBtn();
      e.clickAct('savetarget');
      await tick(); await tick();
      ok('Save target writes exactly { responseTargetMinutes: 7 } through the company profile save', e.saves.length === 1 && JSON.stringify(e.saves[0]) === '{"responseTargetMinutes":7}', JSON.stringify(e.saves));
      ok('it says saved and the new target is used', /Response target saved: 7 min\./.test(e.overlay().innerHTML) && e.win.NBDSpeedToLead.target() === 7);
      ok('no lead is touched by a target save', e.txWrites.length === 0 && e.net.length === 0);
    }
    {
      const e = boot({ flag: true, leads: [], profile: {}, boxValue: '0' });
      e.clickBtn(); e.clickAct('savetarget'); await tick();
      ok('an out-of-range box saves nothing and says why', e.saves.length === 0 && /whole number of minutes from 1 to 1440/.test(e.overlay().innerHTML));
    }
    {
      const e = boot({ flag: true, leads: [], profile: {}, boxValue: '7', saveError: 'permission-denied' });
      e.clickBtn(); e.clickAct('savetarget'); await tick(); await tick();
      ok('a refused save says only an owner or company admin can change it', /Only an owner or company admin can change the response target\./.test(e.overlay().innerHTML) && e.win.NBDSpeedToLead.target() === 5);
    }
    {
      const e = boot({ flag: true, claims: { role: 'sales_rep', companyId: 'co1' }, leads: [], profile: {}, boxValue: '7' });
      e.clickBtn();
      const h = e.overlay().innerHTML;
      ok('a sales rep sees the target but no box', /Response target: 5 min/.test(h) && !/data-stl-target/.test(h));
      e.clickAct('savetarget'); await tick();
      ok('and cannot save it', e.saves.length === 0);
    }
    {
      const e = boot({ flag: true, claims: { role: 'company_admin', companyId: 'co1' }, leads: [], profile: {}, boxValue: '9' });
      e.clickBtn(); e.clickAct('savetarget'); await tick(); await tick();
      ok('a company admin can save it', e.saves.length === 1 && e.saves[0].responseTargetMinutes === 9);
    }
    {
      const e = boot({ flag: true, leads: [], boxValue: '7' });
      e.clickBtn(); e.clickAct('savetarget'); await tick();
      ok('company settings not loaded yet: nothing saved, it says so', e.saves.length === 0 && /still loading/.test(e.overlay().innerHTML));
    }
  } finally { Date.now = realNow; }

  // ── 7. the bridge records the received time ────────────────────────────
  console.log('bridge: lead-received time');
  {
    const a = ts(Date.UTC(2026, 11, 16, 14, 0, 0)), b = ts(Date.UTC(2026, 11, 16, 14, 5, 0));
    ok('Thumbtack: the webhook arrival (receivedAt)', LB.bridgeReceivedAt('thumbtack_leads', { receivedAt: a, createdAt: b }) === a);
    ok('a website form: its server time (createdAt)', LB.bridgeReceivedAt('contact_leads', { createdAt: b }) === b && LB.bridgeReceivedAt('estimate_leads', { createdAt: a, receivedAt: b }) === a);
    const d = new Date(Date.UTC(2026, 11, 16, 14, 0, 0));
    ok('a Date is accepted', LB.bridgeReceivedAt('inspect_leads', { createdAt: d }) === d);
    const junk = [undefined, null, '2026-12-16T14:00:00Z', 1765893600000, { seconds: 1765893600 }, {}, ts(0), ts(NaN), { toMillis: () => { throw new Error('x'); } }, new Date(NaN)];
    ok('anything that is not a real moment gives null (no time is made up)', junk.every((v) => LB.bridgeReceivedAt('thumbtack_leads', { receivedAt: v, createdAt: v }) === null));
    ok('no data at all: null', LB.bridgeReceivedAt('thumbtack_leads', null) === null && LB.bridgeReceivedAt('contact_leads', undefined) === null);
  }

  // ── 8. item 11: the flag is a Firestore client flag only ───────────────
  console.log('flag');
  {
    ok('flag name is speedToLead', P.FLAG === 'speedToLead');
    const reg = fs.readFileSync(path.join(ROOT, 'functions/flags-registry.js'), 'utf8');
    ok('functions/flags-registry.js has no speedToLead entry', !/speedToLead|SPEED_TO_LEAD/i.test(reg));
    const env = fs.readFileSync(path.join(ROOT, 'functions/.env.nobigdeal-pro'), 'utf8');
    ok('functions/.env.nobigdeal-pro has no speed-to-lead switch', !/SPEED_?TO_?LEAD/i.test(env));
    ok('the browser module reads no process env and sends nothing (no fetch)', !/process\.env|\bfetch\s*\(/.test(SRC));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
