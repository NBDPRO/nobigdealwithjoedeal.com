/**
 * crm-fix-followups-2026-12-18.test.js — two leftovers from JFK's CRM fix
 * list (J-019), each EXECUTED against the real source:
 *
 *   A. A lead whose claim status is "Claim Filed" (the value the dashboard's
 *      dropdown stores) reads as an insurance job. The check only knew the
 *      older "Filed", in crm-stages.js inferJobType and its server mirror
 *      functions/job-spine-logic.js jobTypeOf.
 *   B. One open copy per reminder (CRM-007) for the three task creators the
 *      first pass left unguarded: Ask Joe's add_reminder, the dashboard's
 *      + Add (tasks.js addTask) and voicemail action items. Each asks
 *      lead-events.js findOpenDuplicate first; when lead-events can't load,
 *      the task is added as before.
 *
 * Run: node tests/crm-fix-followups-2026-12-18.test.js   (no deps, no DOM)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// The function `name` in `src`, by brace counting (the bodies here hold no
// braces inside strings or regexes that would confuse it).
function extractFunction(src, name) {
  const m = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(').exec(src);
  if (!m) throw new Error('function ' + name + ' not found');
  let i = src.indexOf('{', src.indexOf(')', m.index)), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(m.index, i + 1);
  }
  throw new Error('unbalanced ' + name);
}

// A stand-in lead-events: `open` lists the open task texts on L1.
function leadEvents(open) {
  const calls = [];
  return {
    calls,
    findOpenDuplicate: async (leadId, cand) => {
      calls.push([leadId, cand.text]);
      return open.includes(cand.text) ? { id: 'T-open' } : null;
    },
  };
}

(async () => {
  console.log('A. "Claim Filed" reads as an insurance job');
  {
    let cs = read('docs/pro/js/crm-stages.js');
    cs = cs.replace(/export\s+function\s+/g, 'function ').replace(/export\s+const\s+/g, 'const ');
    cs += '\nthis.__out = { inferJobType };';
    const sb = { console, window: {} };
    vm.runInNewContext(cs, sb, { filename: 'crm-stages.js' });
    const C = sb.__out;
    const L = require(path.join(ROOT, 'functions/job-spine-logic.js'));
    const lead = (claimStatus) => ({ stage: 'new', claimStatus });
    ok('client: "Claim Filed" alone → insurance', C.inferJobType(lead('Claim Filed')) === 'insurance', C.inferJobType(lead('Claim Filed')));
    ok('server: "Claim Filed" alone → insurance', L.jobTypeOf(lead('Claim Filed')) === 'insurance', L.jobTypeOf(lead('Claim Filed')));
    ok('the older "Filed" still reads as insurance on both', C.inferJobType(lead('Filed')) === 'insurance' && L.jobTypeOf(lead('Filed')) === 'insurance');
    ok('"No Claim" is not insurance on either', C.inferJobType(lead('No Claim')) !== 'insurance' && L.jobTypeOf(lead('No Claim')) !== 'insurance');
    ok('a stored job type still wins over the claim status', C.inferJobType({ jobType: 'cash', claimStatus: 'Claim Filed' }) === 'cash' && L.jobTypeOf({ jobType: 'cash', claimStatus: 'Claim Filed' }) === 'cash');
  }

  console.log('\nB1. Ask Joe add_reminder');
  {
    const run = async (LE) => {
      const writes = [];
      const win = {
        _leads: [{ id: 'L1', firstName: 'Pat', lastName: 'Q', stage: 'new', userId: 'u1' }],
        _user: { uid: 'u1', email: 'rep@example.test' }, _userClaims: {},
        db: {}, collection: (...a) => a.slice(1).join('/'),
        addDoc: async (col, data) => { writes.push({ col, data }); return { id: 'n1' }; },
        serverTimestamp: () => 'TS',
      };
      if (LE) win.NBDLeadEvents = LE;
      win.window = win;
      vm.runInContext(read('docs/pro/js/ask-joe-actions.js'), vm.createContext({ window: win, console, JSON, Date, Math, Promise, Set }));
      const r = await win.NBDJoeActions.execute({ id: 'c1', name: 'add_reminder', input: { lead_id: 'L1', due_date: '2026-12-20', note: 'Call about gutters' } });
      return { r, writes };
    };
    let x = await run(leadEvents(['Call about gutters']));
    ok('the same reminder already open → nothing written, and it says so', x.writes.length === 0 && x.r.ok && /already open/.test(x.r.text), JSON.stringify(x));
    x = await run(leadEvents(['Something else']));
    ok('a different open reminder → this one is written', x.writes.length === 1 && x.writes[0].col === 'leads/L1/tasks' && x.writes[0].data.text === 'Call about gutters');
    x = await run(null);
    ok('lead-events unavailable → written as before', x.writes.length === 1 && x.r.ok);
  }

  console.log('\nB2. dashboard + Add (tasks.js addTask)');
  {
    const src = read('docs/pro/js/tasks.js');
    const code = extractFunction(src, '_leadEventsApi') + '\n' + extractFunction(src, 'addTask') + '\n;this.__add = addTask;';
    const run = async (LE, text) => {
      const saved = [], toasts = [];
      const inp = { value: text, focus() {} }, due = { value: '2026-12-21' };
      const win = { NBDRole: null };
      if (LE) win.NBDLeadEvents = LE;
      const ctx = vm.createContext({
        window: win, console,
        document: { getElementById: (id) => (id === 'taskInput' ? inp : id === 'taskDue' ? due : null) },
        _taskModalLeadId: 'L1',
        _saveTask: async (leadId, t, d) => { saved.push([leadId, t, d]); return 'T-new'; },
        _loadTasks: async () => [], renderTaskList: () => {},
        showToast: (m, k) => toasts.push([m, k]),
      });
      vm.runInContext(code, ctx);
      await ctx.__add();
      return { saved, toasts, inp };
    };
    let x = await run(leadEvents(['Order the drip edge']), 'Order the drip edge');
    ok('the same open task → not saved, a warning says why, the text stays typed', x.saved.length === 0 && /already on this customer/.test((x.toasts[0] || [])[0] || '') && x.inp.value === 'Order the drip edge', JSON.stringify(x));
    x = await run(leadEvents([]), 'Order the drip edge');
    ok('no open match → saved with its due date', x.saved.length === 1 && x.saved[0][1] === 'Order the drip edge' && x.saved[0][2] === '2026-12-21');
    x = await run(null, 'Order the drip edge');
    ok('lead-events unavailable → saved as before', x.saved.length === 1);
  }

  console.log('\nB3. voicemail action items');
  {
    const fn = extractFunction(read('docs/pro/js/voicemail.js'), 'writeActionItemTasks');
    const run = async (LE) => {
      const writes = [];
      const win = {
        _db: {}, _user: { uid: 'u1' }, _userClaims: { companyId: 'c1' },
        collection: (_db, ...segs) => ({ __path: segs.join('/') }),
        addDoc: async (ref, data) => { writes.push({ path: ref.__path, data }); return { id: 'id' + writes.length }; },
        serverTimestamp: () => 'TS',
      };
      if (LE) win.NBDLeadEvents = LE;
      win.window = win;
      const ctx = vm.createContext({ window: win, console });
      vm.runInContext(fn + '\n;this.__fn = writeActionItemTasks;', ctx);
      const ids = await ctx.__fn({ leadId: 'L1', actionItems: ['Call back about the leak', 'Send the estimate'] });
      return { writes, ids };
    };
    let x = await run(leadEvents(['Call back about the leak']));
    ok('an item already open is skipped; the new one is written', x.writes.length === 1 && x.writes[0].data.text === 'Send the estimate' && x.ids.length === 1, JSON.stringify(x.writes.map((w) => w.data.text)));
    x = await run(null);
    ok('lead-events unavailable → every item written as before', x.writes.length === 2);
  }

  console.log('\nC. cache-busts');
  {
    const dash = read('docs/pro/dashboard.html');
    ok('dashboard loads tasks.js v=14 and voicemail.js v=7', /js\/tasks\.js\?v=14"/.test(dash) && /js\/voicemail\.js\?v=7"/.test(dash));
    ok('dashboard loads ai.js v=13, which lazy-loads ask-joe-actions.js v=3', /js\/ai\.js\?v=13"/.test(dash) && /ask-joe-actions\.js\?v=3'/.test(read('docs/pro/js/ai.js')));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
