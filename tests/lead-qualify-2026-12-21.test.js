/**
 * tests/lead-qualify-2026-12-21.test.js
 *
 * "Qualify new leads" (J-045, from the J-044 sales process review): four questions asked live
 * on the first call, the lead sort, and the built-in Qualified stage. Pins:
 *   1. the sort for every combination of answers (not a fit / ready now / later / just looking);
 *   2. clean() keeps only listed values, the note is one short line, record() shape;
 *   3. who is listed: New or Contacted, unsorted, not closed, do-not-contact counted not shown;
 *   4. the Qualified stage: role active, in NO default view, folds into Contacted (else New),
 *      a dashboard "working" lead, a server built-in key with role active;
 *   5. the browser file in a vm: flag off = no button and nothing written; flag on = the button,
 *      Save writes only { qualify, updatedAt } on that lead, Move uses moveCard(id, 'qualified'),
 *      a viewer cannot save; no send path anywhere.
 * Synthetic data only (public repo). Run: node tests/lead-qualify-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + String(detail).slice(0, 300) : '')); failed++; }
}
const tick = () => new Promise((r) => setImmediate(r));

const Q = require(path.join(ROOT, 'docs/pro/js/lead-qualify-logic.js'));
const NOW = Date.UTC(2026, 11, 21, 15);
const DAY = 86400000;

(async function main() {
console.log('1. the sort');
{
  const seg = (a) => Q.segment(a).key;
  ok('renter is not a fit, whatever else', seg({ owner: 'no', inArea: 'yes', when: 'asap' }) === 'not_fit' && Q.segment({ owner: 'no' }).why === 'Renter: not the owner');
  ok('out of the area is not a fit', seg({ owner: 'yes', inArea: 'no', when: 'asap' }) === 'not_fit' && Q.segment({ owner: 'yes', inArea: 'no' }).why === 'Outside the service area');
  ok('owner, in area, asap: ready now', seg({ owner: 'yes', inArea: 'yes', when: 'asap' }) === 'ready_now');
  ok('owner, in area, within a month: ready now', seg({ owner: 'yes', inArea: 'yes', when: 'month' }) === 'ready_now');
  ok('area not sure still sorts, with a check-the-address note', seg({ owner: 'yes', inArea: 'unsure', when: 'asap' }) === 'ready_now' && /address/.test(Q.segment({ owner: 'yes', inArea: 'unsure', when: 'asap' }).why));
  ok('1 to 12 months: later', seg({ owner: 'yes', inArea: 'yes', when: 'later' }) === 'later');
  ok('just looking: just looking', seg({ owner: 'yes', inArea: 'yes', when: 'looking' }) === 'just_looking');
  ok('missing owner, area or when: not sorted', ['owner', 'inArea', 'when'].every((k) => { const a = { owner: 'yes', inArea: 'yes', when: 'asap' }; delete a[k]; return seg(a) === ''; }));
  ok('the issue does not change the sort', seg({ owner: 'yes', inArea: 'yes', when: 'asap', issue: 'gutters' }) === 'ready_now');
  ok('ready now says to offer today or tomorrow', /today or tomorrow/.test(Q.SEGMENTS.ready_now));
}

console.log('2. clean and record');
{
  const c = Q.clean({ owner: 'YES', inArea: 'maybe', issue: 'roof', when: '__proto__', issueNote: '  leak by\nthe <chimney>  ', extra: 'x' });
  ok('values off the list are dropped (case, unknown, prototype key)', c.owner === '' && c.inArea === '' && c.when === '' && c.issue === 'roof');
  ok('the note is one line with no markup characters', c.issueNote === 'leak by the chimney', c.issueNote);
  ok('no extra keys', Object.keys(c).sort().join() === 'inArea,issue,issueNote,owner,when');
  ok('a long note is cut to the limit', Q.clean({ issueNote: 'a'.repeat(500) }).issueNote.length === Q.NOTE_MAX);
  ok('non-object input is empty answers', Q.clean(null).owner === '' && Q.clean('x').when === '');
  ok('record is null with nothing answered', Q.record({}, NOW, 'u1') === null);
  const r = Q.record({ owner: 'yes', inArea: 'yes', when: 'later', issue: 'siding' }, NOW, 'u1');
  ok('record carries the answers, the sort, when and who', r && r.segment === 'later' && r.at === NOW && r.by === 'u1' && r.issue === 'siding'
    && Object.keys(r).sort().join() === 'at,by,inArea,issue,issueNote,owner,segment,when', JSON.stringify(r));
  ok('a partial record saves with no sort', Q.record({ issue: 'roof' }, NOW, 'u1').segment === '');
}

console.log('3. who is listed');
{
  const lead = (id, over) => Object.assign({ id, firstName: 'ZZ_QA', lastName: id, stage: 'new', createdAt: NOW - DAY }, over || {});
  const d = Q.list([
    lead('a'), lead('b', { stage: 'contacted', createdAt: NOW }), lead('c', { stage: 'inspected' }),
    lead('d', { qualify: { segment: 'later' } }), lead('e', { doNotContact: true }), lead('f', { stageRole: 'lost', stage: 'lost' }),
    lead('g', { deleted: true }), lead('h', { qualify: { segment: 'bogus', owner: 'yes' } }), lead('i', { stage: '' })
  ], NOW);
  const ids = d.rows.map((r) => r.leadId);
  ok('New and Contacted are listed; Inspected, sorted, lost and deleted are not', ids.indexOf('a') >= 0 && ids.indexOf('b') >= 0 && ['c', 'd', 'f', 'g'].every((x) => ids.indexOf(x) === -1), ids.join());
  ok('a lead with no stage counts as New', ids.indexOf('i') >= 0);
  ok('a junk saved sort is not a sort (still listed, answers kept)', ids.indexOf('h') >= 0 && d.rows.filter((r) => r.leadId === 'h')[0].answers.owner === 'yes');
  ok('do-not-contact is counted, not shown', ids.indexOf('e') === -1 && d.held === 1);
  ok('newest first', ids[0] === 'b');
  ok('Move to Qualified only for ready now / later at New or Contacted', Q.canMoveToQualified({ stage: 'new' }, 'ready_now') && Q.canMoveToQualified({ stage: 'contacted' }, 'later')
    && !Q.canMoveToQualified({ stage: 'new' }, 'not_fit') && !Q.canMoveToQualified({ stage: 'new' }, 'just_looking') && !Q.canMoveToQualified({ stage: 'inspected' }, 'ready_now'));
  ok('the lead open on screen stays listed after its answers are saved', Q.list([lead('d', { qualify: { segment: 'later' } })], NOW, { keepId: 'd' }).rows.length === 1);
  const many = Q.list(Array.from({ length: 60 }, (_, i) => lead('m' + i)), NOW);
  ok('the list is capped, the total is not', many.rows.length === Q.MAX_ROWS && many.total === 60);
}

console.log('4. the Qualified stage');
{
  let src = read('docs/pro/js/crm-stages.js');
  src = src.replace(/export\s+function\s+/g, 'function ').replace(/export\s+const\s+/g, 'const ');
  src += '\nthis.__out = { S, STAGE_META, stageRole, ROLE, KANBAN_VIEWS, resolveColumn, dashboardTileFor, STAGE_ACTIONS };';
  const box = { console, window: {} };
  vm.runInNewContext(src, box, { filename: 'crm-stages.js' });
  const C = box.__out;
  ok('the stage exists, labelled Qualified, a shared lead stage', C.S.QUALIFIED === 'qualified' && C.STAGE_META.qualified && C.STAGE_META.qualified.label === 'Qualified' && C.STAGE_META.qualified.type === 'lead' && C.STAGE_META.qualified.track === 'shared');
  ok('role active (not new, won, lost or job)', C.stageRole('qualified') === C.ROLE.ACTIVE);
  ok('it is in no default board view', Object.keys(C.KANBAN_VIEWS).every((k) => Array.from(C.KANBAN_VIEWS[k].stages).indexOf('qualified') === -1));
  const simple = Array.from(C.KANBAN_VIEWS.simple.stages);
  ok('on a board with Contacted it shows in Contacted', C.resolveColumn('qualified', simple) === 'contacted');
  ok('on a board without Contacted it shows in New', C.resolveColumn('qualified', ['new', 'inspected', 'lost']) === 'new');
  ok('on a board that has the column it shows there', C.resolveColumn('qualified', ['new', 'qualified', 'inspected']) === 'qualified');
  ok('a qualified lead is a "working" lead on the dashboard tiles', C.dashboardTileFor('qualified') === 'working');
  ok('next step at Qualified: schedule the inspection', (C.STAGE_ACTIONS.qualified || []).map((a) => a.id).join() === 'sched_inspect');
  const SR = require(path.join(ROOT, 'functions/stage-roles.js'));
  ok('server: a built-in key with role active', SR.BUILTIN_KEYS.has('qualified') && SR.roleFor({ stage: 'qualified' }) === 'active');
}

console.log('5. the browser file');
{
  const LOGIC = read('docs/pro/js/lead-qualify-logic.js');
  const UI = read('docs/pro/js/lead-qualify.js');
  function boot(o) {
    const listeners = {}, winListeners = {}, nodes = {};
    const writes = [], moves = [];
    function el(tag) {
      const e = { tagName: tag, children: [], attrs: {}, hidden: false, innerHTML: '', textContent: '', parentNode: null, scrollTop: 0,
        setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
        appendChild(c) { c.parentNode = this; this.children.push(c); if (c.id) nodes[c.id] = c; return c; },
        insertBefore(c) { c.parentNode = this; this.children.push(c); if (c.id) nodes[c.id] = c; return c; },
        removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; } };
      return e;
    }
    const bar = el('div'); const anchor = el('button'); anchor.id = 'speedToLeadBtn'; bar.appendChild(anchor);
    const body = el('body');
    const document = {
      readyState: 'complete', body,
      getElementById(id) { if (id === 'qualifyLeadsBadge') return nodes[id] || null; return nodes[id] || null; },
      createElement: el,
      addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); }
    };
    const w = {
      document, NBDFlags: { enabled: (n) => n === 'qualifyLeads' && !!o.flag },
      _userClaims: { role: o.role || 'company_admin', companyId: 'co1' }, _user: { uid: 'u1' },
      _leads: o.leads || [], db: {}, doc: (db, c, id) => ({ c, id }),
      updateDoc: async (ref, patch) => { writes.push({ ref, patch }); }, serverTimestamp: () => 'TS',
      moveCard: async (id, stage) => { moves.push({ id, stage }); },
      addEventListener(t, f) { (winListeners[t] = winListeners[t] || []).push(f); }
    };
    w.window = w;
    const ctx = vm.createContext(w);
    vm.runInContext(LOGIC, ctx, { filename: 'lead-qualify-logic.js' });
    vm.runInContext(UI, ctx, { filename: 'lead-qualify.js' });
    const click = (attrs, id) => {
      const t = { id: id || '', getAttribute: (k) => (attrs && Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null) };
      t.closest = () => t;
      (listeners.click || []).forEach((f) => f({ target: t, preventDefault() {} }));
    };
    return { w, nodes, writes, moves, click, body };
  }
  const leads = () => [{ id: 'L1', firstName: 'ZZ_QA', stage: 'new', createdAt: NOW, userId: 'u1' }];
  {
    const e = boot({ flag: false, leads: leads() });
    ok('flag off: no button is added', !e.nodes.qualifyLeadsBtn);
    e.click({}, 'qualifyLeadsBtn');
    e.click({ 'data-lq-act': 'save', 'data-lq-id': 'L1' });
    await tick();
    ok('flag off: nothing opens and nothing is written', e.body.children.length === 0 && e.writes.length === 0 && e.moves.length === 0);
  }
  {
    const e = boot({ flag: true, leads: leads() });
    ok('flag on: the Qualify button sits next to Speed to lead', e.nodes.qualifyLeadsBtn && e.nodes.qualifyLeadsBtn.hidden === false);
    e.click({}, 'qualifyLeadsBtn');
    ok('the board opens listing the new lead', e.body.children.length === 1 && /ZZ_QA/.test(e.body.children[0].innerHTML) && /Ask the 4 questions/.test(e.body.children[0].innerHTML));
    e.click({ 'data-lq-act': 'open', 'data-lq-id': 'L1' });
    [['owner', 'yes'], ['inArea', 'yes'], ['issue', 'roof'], ['when', 'asap']].forEach(([q, v]) => e.click({ 'data-lq-act': 'pick', 'data-lq-q': q, 'data-lq-v': v }));
    ok('the live sort shows Ready now', /Ready now/.test(e.body.children[0].innerHTML));
    e.click({ 'data-lq-act': 'save', 'data-lq-id': 'L1' });
    for (let i = 0; i < 5; i++) await tick();
    const wr = e.writes[0];
    ok('Save writes one update on that lead with only qualify and updatedAt', e.writes.length === 1 && wr.ref.c === 'leads' && wr.ref.id === 'L1'
      && Object.keys(wr.patch).sort().join() === 'qualify,updatedAt' && wr.patch.qualify.segment === 'ready_now' && wr.patch.qualify.by === 'u1', JSON.stringify(wr));
    ok('Save does not move the stage by itself', e.moves.length === 0);
    ok('then Move to Qualified is offered', /Move to Qualified/.test(e.body.children[0].innerHTML));
    e.click({ 'data-lq-act': 'move', 'data-lq-id': 'L1' });
    for (let i = 0; i < 5; i++) await tick();
    ok('Move goes through moveCard to qualified', e.moves.length === 1 && e.moves[0].id === 'L1' && e.moves[0].stage === 'qualified');
  }
  {
    const e = boot({ flag: true, role: 'viewer', leads: leads() });
    e.click({}, 'qualifyLeadsBtn');
    e.click({ 'data-lq-act': 'open', 'data-lq-id': 'L1' });
    e.click({ 'data-lq-act': 'pick', 'data-lq-q': 'owner', 'data-lq-v': 'yes' });
    e.click({ 'data-lq-act': 'save', 'data-lq-id': 'L1' });
    await tick();
    ok('a viewer sees no Save and nothing is written', !/Save answers/.test(e.body.children[0].innerHTML) && e.writes.length === 0);
  }
  {
    const e = boot({ flag: true, leads: [{ id: 'L2', firstName: '<img src=x>', stage: 'new', createdAt: NOW }] });
    e.click({}, 'qualifyLeadsBtn');
    ok('names are escaped', !/<img/.test(e.body.children[0].innerHTML) && /&lt;img/.test(e.body.children[0].innerHTML));
  }
  const code = strip(UI) + strip(LOGIC);
  ok('no send path in either file', !/sendSms|sms_log|sendEmail|twilio|httpsCallable|fileLeadTextDraft|fetch\(/i.test(code));
  ok('the only lead write is qualify + updatedAt', (code.match(/updateDoc\(/g) || []).length === 1 && /\{ qualify: rec, updatedAt:/.test(code));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
