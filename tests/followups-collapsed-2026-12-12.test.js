/**
 * tests/followups-collapsed-2026-12-12.test.js — the "Follow-ups Due" strip
 * above the pipeline opens as one line (Joe's live test, 2026-12-12).
 *
 * Up to five follow-up rows (three on a phone) rendered above the board and
 * pushed the list below the fold. The strip is now a one-line summary,
 * "N Follow-ups Due · Show · Dismiss"; Show opens the rows and the choice is
 * kept for the rest of the day (in memory too, when storage is blocked).
 *
 * Runs the shipped toggle helpers from crm-pipeline.js over the tests/lib fake
 * DOM. Run: node tests/followups-collapsed-2026-12-12.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('FOLLOW-UPS — collapsed to one line, Show opens it for the day');
const { ok, section } = T;

const PIPE = K.read('docs/pro/js/crm-pipeline.js');
const a = PIPE.indexOf("const _FU_OPEN_KEY = 'nbd_crm_followup_open';");
const HELPERS = a >= 0 ? PIPE.slice(a, PIPE.indexOf('function _renderFollowUpRows(box, overdue) {', a)) : '';

function load(storage) {
  const dom = K.makeDom();
  const toggle = dom.document.createElement('button');
  toggle.setAttribute('id', 'followUpAlertsToggle');
  const box = dom.document.createElement('div');
  box.setAttribute('id', 'followUpAlerts');
  dom.document.body.appendChild(toggle); dom.document.body.appendChild(box);
  const ctx = vm.createContext({ document: dom.document, localStorage: storage, Date });
  vm.runInContext(HELPERS + '\nthis.sync = _syncFollowUpToggle;', ctx);
  return { dom, ctx, toggle, box };
}
const memStore = () => { const s = {}; return { s, getItem: (k) => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: (k) => { delete s[k]; } }; };
const today = new Date().toLocaleDateString('en-CA');

section('the strip');
ok('the helpers were found (positive control)', HELPERS.length > 200);
{
  const st = memStore();
  const h = load(st);
  h.ctx.sync(h.box);
  ok('opens collapsed: rows hidden, the button reads Show', h.box.style.display === 'none' && h.toggle.textContent === 'Show' && h.toggle.getAttribute('aria-expanded') === 'false');
  K.click(h.dom, h.toggle);
  ok('Show opens the rows and becomes Hide', h.box.style.display === '' && h.toggle.textContent === 'Hide' && h.toggle.getAttribute('aria-expanded') === 'true');
  ok('…and remembers it for today', st.s.nbd_crm_followup_open === today);
  h.ctx.sync(h.box); h.ctx.sync(h.box);
  ok('a data refresh (renderLeads re-runs) keeps it open and binds no second listener', h.box.style.display === '' && (h.toggle.listeners.click || []).length === 1);
  K.click(h.dom, h.toggle);
  ok('Hide collapses it again and forgets the open choice', h.box.style.display === 'none' && !('nbd_crm_followup_open' in st.s));
}
{
  const st = memStore(); st.s.nbd_crm_followup_open = '2026-01-01';
  const h = load(st);
  h.ctx.sync(h.box);
  ok('opened on an earlier day: collapsed again today', h.box.style.display === 'none');
}
{
  const blocked = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} };
  const h = load(blocked);
  h.ctx.sync(h.box);
  K.click(h.dom, h.toggle);
  h.ctx.sync(h.box);
  ok('blocked storage: Show still opens it, and a refresh keeps it open', h.box.style.display === '' && h.toggle.textContent === 'Hide');
}

section('wiring');
{
  const r = PIPE.indexOf('_renderFollowUpRows(alertBox, overdue);');
  ok('renderLeads applies the open/closed state after it renders the rows', r > 0 && PIPE.indexOf('_syncFollowUpToggle(alertBox);', r) > r && PIPE.indexOf('_syncFollowUpToggle(alertBox);', r) - r < 120);
  const HTML = K.read('docs/pro/dashboard.html');
  const m = HTML.match(/<button[^>]*id="followUpAlertsToggle"[^>]*>/);
  ok('dashboard.html has the Show button beside Dismiss, tied to the rows for screen readers', !!m && /aria-controls="followUpAlerts"/.test(m[0]) && /aria-expanded="false"/.test(m[0]) && /type="button"/.test(m[0]));
  ok('…with no inline handler (CSP)', !!m && !/\son[a-z]+=/.test(m[0]));
}

T.done();
