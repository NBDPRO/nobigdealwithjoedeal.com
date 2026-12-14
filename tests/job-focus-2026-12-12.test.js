/**
 * tests/job-focus-2026-12-12.test.js — "show the job you opened" (Jo's pick,
 * CRM live test 2026-12-12, item P1-2).
 *
 *   - Board: a second job's card opens the snapshot on THAT job (its stage
 *     and value), and the snapshot's links to the customer page carry
 *     ?job=<id>. The current job's card opens the lead as before.
 *   - Customer page: ?job=<id> of another job puts that job's stage in the
 *     header, names the job the customer's card is on, links back, sets the
 *     "Move to" button and the badge shortcut aside (both change the current
 *     job), and marks the job's row. ?job= of the current job, an unknown id
 *     or a bad id changes nothing.
 *
 * Runs the real jobs-store.js and customer-jobs.js in a vm, and the two
 * dashboard helpers lifted out of dashboard-widgets.js / dashboard-actions.js.
 *
 * Run: node tests/job-focus-2026-12-12.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '  -- ' + String(detail).slice(0, 300) : '')); }
}
function lift(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start === -1) return '';
  let depth = 0, i = src.indexOf('{', src.indexOf(')', start));
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) { i++; break; }
  }
  return src.slice(start, i);
}

// ── a tiny DOM, enough for customer-jobs.js ──
function el(id, tag) {
  const e = {
    id: id || '', tagName: tag || 'div', children: [], dataset: {}, attrs: {}, className: '', textContent: '', href: '',
    parentNode: null, _listeners: {},
    classList: { _s: new Set(), add(c) { this._s.add(c); }, contains(c) { return this._s.has(c); } },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    appendChild(c) { c.parentNode = e; e.children.push(c); return c; },
    insertBefore(c, ref) { c.parentNode = e; const i = e.children.indexOf(ref); e.children.splice(i === -1 ? e.children.length : i, 0, c); return c; },
    addEventListener(t, f) { e._listeners[t] = f; },
    get innerText() { return e.textContent + e.children.map((c) => c.textContent || '').join(''); },
  };
  return e;
}
function makeDoc() {
  const ids = {};
  const header = el('hdr');
  const badge = el('customerStage', 'span'); badge.textContent = 'Closed'; badge.className = 'stage-badge stage-closed';
  header.appendChild(badge);
  const btn = el('stageProgressBtn', 'button');
  const anchor = el('checklistPanel'); const parent = el('main'); parent.appendChild(anchor);
  [badge, btn, anchor].forEach((x) => { ids[x.id] = x; });
  const doc = {
    _ids: ids,
    getElementById(id) {
      if (ids[id]) return ids[id];
      // created elements are found by id once inserted
      const all = [];
      const walk = (n) => { all.push(n); (n.children || []).forEach(walk); };
      walk(header); walk(parent);
      return all.find((n) => n.id === id) || null;
    },
    createElement(tag) { return el('', tag); },
    createTextNode(t) { return { textContent: String(t) }; },
  };
  return doc;
}

const jobsSrc = read('docs/pro/js/jobs-store.js').replace('typeof window !== \'undefined\' ? window : null', 'window');
function loadCustomerJobs(search, lead) {
  const document = makeDoc();
  const win = {
    document, location: { search, hash: '' }, URLSearchParams,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0,
    serverTimestamp: () => 'TS', db: {}, doc: () => '', setDoc: async () => {},
    _currentLead: lead, _userClaims: { role: 'company_admin' },
    stageLabel: (s) => ({ closed: 'Closed', contacted: 'Contacted', new: 'New Lead' })[s] || s,
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(jobsSrc, win);
  vm.runInContext(read('docs/pro/js/customer-jobs.js'), win);
  return win;
}

const LEAD = { id: 'L1', activeJobId: 'jNew', stage: 'new', jobValue: 900 };
const JOBS = [
  { id: 'jOld', title: 'Gutter repair', stage: 'closed', stageRole: 'won', paidInFull: true, jobValue: 450, createdAt: 1 },
  { id: 'jNew', title: 'Roof replacement', stage: 'new', jobValue: 900, createdAt: 2 },
];

console.log('\nCustomer page: ?job= shows that job');
{
  const w = loadCustomerJobs('?id=L1&job=jOld', LEAD);
  const C = w.NBDCustomerJobs;
  ok('the pure pick: another job is shown', C._focusJob(LEAD, JOBS, 'jOld') && C._focusJob(LEAD, JOBS, 'jOld').id === 'jOld');
  ok('…the current job, an unknown id or none is not', C._focusJob(LEAD, JOBS, 'jNew') === null && C._focusJob(LEAD, JOBS, 'nope') === null && C._focusJob(LEAD, JOBS, null) === null);
  const j = C._applyFocus(LEAD, JOBS);
  const badge = w.document.getElementById('customerStage');
  const note = w.document.getElementById('jobFocusNote');
  ok('the header shows the opened job\'s stage', j && badge.textContent === 'Closed' && badge.className === 'stage-badge stage-closed', badge.textContent);
  ok('a note names the opened job and the job the card is on', !!note && /Gutter repair/.test(note.innerText) && /Roof replacement/.test(note.innerText), note && note.innerText);
  const back = note && note.children.find((c) => c.tagName === 'a');
  ok('…with a link back to the current job (no ?job=)', !!back && back.href === '/pro/customer.html?id=L1', back && back.href);
  ok('the "Move to" button is set aside (it moves the current job)', w.document.getElementById('stageProgressBtn').classList.contains('cj-hidden'));
  ok('the badge shortcut stands aside (data-job-focus set)', badge.dataset.jobFocus === '1');
  ok('the page remembers the opened job', w._focusJobId === 'jOld');
  C._render(LEAD, JOBS);
  const panel = w.document.getElementById('jobsPanel');
  ok('the opened job\'s row is marked', !!panel && /class="cj-row cj-row-focus" data-cj-job="jOld"/.test(panel.innerHTML) && /class="cj-row" data-cj-job="jNew"/.test(panel.innerHTML));
  ok('a second note is not added on a second pass', (C._applyFocus(LEAD, JOBS), w.document._ids.customerStage.parentNode.children.filter((c) => c.id === 'jobFocusNote').length === 1));
}
{
  const w = loadCustomerJobs('?id=L1&job=jNew', LEAD);
  w.NBDCustomerJobs._applyFocus(LEAD, JOBS);
  const badge = w.document.getElementById('customerStage');
  ok('?job= of the current job: header untouched, no note, button kept', badge.textContent === 'Closed' && !badge.dataset.jobFocus
    && !w.document.getElementById('jobFocusNote') && !w.document.getElementById('stageProgressBtn').classList.contains('cj-hidden') && w._focusJobId === null);
}
{
  const w = loadCustomerJobs('?id=L1&job=../x', LEAD);
  ok('a malformed job id is ignored', w.NBDCustomerJobs._applyFocus(LEAD, JOBS) === null && !w.document.getElementById('jobFocusNote'));
  w.NBDCustomerJobs._render(LEAD, JOBS);
  const html = w.document.getElementById('jobsPanel').innerHTML;
  ok('the Jobs panel links each other job to its own view', html.indexOf('href="/pro/customer.html?id=L1&amp;job=jOld"') !== -1 && html.indexOf('job=jNew') === -1, html.slice(0, 400));
}

console.log('\nBoard: a second job\'s card opens that job');
{
  const win = { serverTimestamp: () => 'TS', db: {}, doc: () => '', setDoc: async () => {} };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(jobsSrc, win);
  win.NBDJobs.forLead = () => JOBS;
  vm.runInContext(lift(read('docs/pro/js/dashboard-widgets.js'), '_cardDetailJobCard') + '\nwindow._cardDetailJobCard = _cardDetailJobCard;', win);
  vm.runInContext(lift(read('docs/pro/js/dashboard-actions.js'), '_customerHref') + '\nwindow._customerHref = _customerHref;', win);
  const card = win._cardDetailJobCard(LEAD, 'jOld');
  ok('the old job\'s card: its own stage and value', !!card && card.stage === 'closed' && card.jobValue === 450 && card._jobId === 'jOld');
  ok('the current job (no job id on its card) or an unknown id: the lead itself', win._cardDetailJobCard(LEAD, 'jNew') === null && win._cardDetailJobCard(LEAD, undefined) === null && win._cardDetailJobCard(LEAD, 'nope') === null);
  win._cardDetailLeadId = 'L1'; win._cardDetailJobId = 'jOld';
  ok('the snapshot\'s customer link carries the job', win._customerHref('L1', '#photosTab') === '/pro/customer.html?id=L1&job=jOld#photosTab', win._customerHref('L1', '#photosTab'));
  win._cardDetailJobId = null;
  ok('…and no job, no ?job=', win._customerHref('L1') === '/pro/customer.html?id=L1');
  win._cardDetailJobId = 'jOld'; win._cardDetailLeadId = 'OTHER';
  ok('…a job id left from another customer is never added', win._customerHref('L1') === '/pro/customer.html?id=L1');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
