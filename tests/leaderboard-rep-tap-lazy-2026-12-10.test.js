/**
 * tests/leaderboard-rep-tap-lazy-2026-12-10.test.js — a Leaderboard rep-row tap works before analytics-kpi.js is in.
 *
 * analytics-kpi.js is a lazy ScriptLoader bundle ('analytics') since 2026-12-10. The Leaderboard paints its rep
 * rows without it, so a tap on a row has to load the bundle before it opens that rep's list of won jobs.
 *
 * Runs the real docs/pro/js/dashboard-api.js in a vm with a fake page and a fake ScriptLoader whose download
 * finishes only when the test says so:
 *   - not loaded yet: loadBundle('analytics') is asked once, and the list opens after it arrives;
 *   - already loaded: the list opens at once, no download asked for;
 *   - the download fails (resolves with no file, or rejects): nothing throws and the person is told;
 *   - a second tap while it loads opens one list, not two;
 *   - Enter on a focused row works the same as a tap;
 *   - the person left the Leaderboard before the file arrived: no list opens over the other page.
 * And what a row is (review findings on PR #3430, owner decision D6, 2026-12-10):
 *   - a row with no list behind it (the viewer's door-knocks-only row, a rep with no won job) is not a button;
 *   - a screen reader hears the row's name, its figures and that it opens a list (the label used to replace
 *     the figures with "Name: show won jobs");
 *   - other reps' won jobs open for the owner and managers only; a sales rep or a viewer opens their own row.
 * Made-up names and amounts only.
 *
 * Zero deps. Run: node tests/leaderboard-rep-tap-lazy-2026-12-10.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const T = K.suite('LEADERBOARD REP TAP: loads the analytics file first when it is not there yet');
const { ok, section } = T;

const escaped = [];
process.on('unhandledRejection', (e) => { escaped.push(String((e && e.message) || e)); });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

const LEADS = [
  { id: 'a1', userId: 'rep-1', repName: 'Pat Sample', name: 'Casey Testcase', address: '1 Example St', stage: 'closed', jobValue: 12000 },
  { id: 'a2', userId: 'rep-1', repName: 'Pat Sample', name: 'Open Lead', stage: 'new', jobValue: 0 },
  { id: 'b1', userId: 'rep-2', repName: 'Sam Demo', name: 'Drew Placeholder', address: '2 Sample Ave', stage: 'closed', jobValue: 8000 },
];

// mode: 'loaded' (the file is already in), 'late' (arrives when the test calls arrive()),
// 'nofile' (the download "finishes" with no file — ScriptLoader.load never rejects), 'reject'.
function makePage(mode, opts) {
  const o = opts || {};
  const listeners = {};
  const rows = {};
  const lbEl = {
    id: 'lbRows', _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) {
      this._html = String(v);
      (this._html.match(/data-lb-rep="[^"]*"/g) || []).forEach((m) => {
        const owner = m.slice(13, -1);
        const attrs = { 'data-lb-rep': owner };
        rows[owner] = {
          style: {},
          getAttribute: (n) => (n in attrs ? attrs[n] : null),
          setAttribute: (n, v2) => { attrs[n] = String(v2); },
          removeAttribute: (n) => { delete attrs[n]; },
          attrs,
        };
      });
    },
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    querySelectorAll: () => [],
  };
  const opened = [];
  const toasts = [];
  const asked = [];
  let arrive = null;
  const AK = { openDrillData: (k, d) => { opened.push({ k, d }); } };
  // #view-board, the view the Leaderboard lives in; the test makes it inactive to stand for Back or another tab.
  const board = { active: true, classList: { contains: (c) => c === 'active' && board.active } };
  const g = {
    _leads: LEADS,
    _user: { uid: 'rep-1', displayName: 'Pat Sample' },
    _userClaims: o.claims,
    document: { getElementById: (id) => (id === 'lbRows' ? lbEl : id === 'view-board' ? board : null) },
    showToast: (msg, type) => { toasts.push({ msg: String(msg), type }); },
    ScriptLoader: {
      loadBundle: (name) => {
        asked.push(name);
        if (mode === 'reject') return Promise.reject(new Error('offline'));
        if (mode === 'nofile') return Promise.resolve();
        return new Promise((res) => { arrive = () => { ctx.AnalyticsKPI = AK; res(); }; });
      },
    },
  };
  if (mode === 'loaded') g.AnalyticsKPI = AK;
  if (o.knocks) {
    g._db = {};
    g.collection = () => ({}); g.where = () => ({}); g.query = () => ({});
    g.getDocs = async () => ({ size: o.knocks });
  }
  // loadInVm copies g into the page's global, so later changes go to ctx.
  const ctx = K.loadInVm('docs/pro/js/dashboard-api.js', g);
  const fire = (type, owner, extra) => {
    const row = rows[owner];
    let prevented = false;
    const ev = Object.assign({
      type, currentTarget: lbEl,
      target: { closest: (sel) => (sel === '[data-lb-rep]' ? row || null : null) },
      preventDefault: () => { prevented = true; },
    }, extra || {});
    (listeners[type] || []).forEach((fn) => fn(ev));
    return { prevented };
  };
  return {
    ctx, lbEl, rows, opened, toasts, asked, board,
    render: () => ctx.renderLeaderboard(),
    tap: (owner) => fire('click', owner),
    key: (owner, key) => fire('keydown', owner, { key }),
    arrive: () => { if (arrive) arrive(); },
  };
}

(async () => {
  section('Not loaded yet: one download, then the list opens');
  {
    const p = makePage('late');
    await p.render();
    ok('the Leaderboard paints a row per rep', !!p.rows['rep-1'] && !!p.rows['rep-2'], Object.keys(p.rows));
    const r = p.tap('rep-1');
    ok('the tap is taken (default prevented) before the file is in', r.prevented === true);
    ok('loadBundle(\'analytics\') is asked once', p.asked.length === 1 && p.asked[0] === 'analytics', JSON.stringify(p.asked));
    ok('no list yet while the file is on its way', p.opened.length === 0);
    ok('the row shows it is busy while it loads', p.rows['rep-1'].attrs['aria-busy'] === 'true', JSON.stringify(p.rows['rep-1'].attrs));
    const r2 = p.tap('rep-1');
    p.tap('rep-2');
    ok('a second tap while it loads asks for no second download', p.asked.length === 1, JSON.stringify(p.asked));
    ok('the second tap is still taken (no stray default action)', r2.prevented === true);
    p.arrive();
    await settle();
    ok('one list opens when the file arrives', p.opened.length === 1, JSON.stringify(p.opened.map((x) => x.k)));
    ok('it is the first-tapped rep\'s list', p.opened[0] && p.opened[0].k === 'rep:rep-1');
    const d = p.opened[0] && p.opened[0].d;
    ok('the list carries that rep\'s won jobs: name, address, amount',
      !!d && Array.isArray(d.rows) && d.rows.length === 1 && d.rows[0].t === 'Casey Testcase' && d.rows[0].s === '1 Example St' && d.rows[0].a === 12000,
      JSON.stringify(d));
    ok('the list is titled with the rep and opens the CRM', !!d && d.title === 'Pat Sample · won jobs' && d.go === 'crm');
    ok('the row is no longer busy', !('aria-busy' in p.rows['rep-1'].attrs) && !p.rows['rep-1'].style.opacity, JSON.stringify(p.rows['rep-1'].attrs));
    ok('nobody is told anything went wrong', p.toasts.length === 0, JSON.stringify(p.toasts));
    p.tap('rep-2');
    ok('after it is in, a tap opens at once with no new download', p.opened.length === 2 && p.opened[1].k === 'rep:rep-2' && p.asked.length === 1);
  }

  section('Back (or another tab) while the file loads: no list opens over the page the person went to');
  {
    const p = makePage('late');
    await p.render();
    p.tap('rep-1');
    p.board.active = false;
    p.arrive();
    await settle();
    ok('no list opens when the file arrives after the person left the Leaderboard', p.opened.length === 0, JSON.stringify(p.opened.map((x) => x.k)));
    ok('the row is not left busy', !('aria-busy' in p.rows['rep-1'].attrs) && !p.rows['rep-1'].style.opacity, JSON.stringify(p.rows['rep-1'].attrs));
    ok('nobody is told anything went wrong', p.toasts.length === 0, JSON.stringify(p.toasts));
    p.board.active = true;
    p.tap('rep-1');
    ok('back on the Leaderboard, a tap opens the list at once', p.opened.length === 1 && p.opened[0].k === 'rep:rep-1' && p.asked.length === 1);
  }
  {
    const p = makePage('reject');
    await p.render();
    p.tap('rep-1');
    p.board.active = false;
    await settle();
    ok('a failed download after the person left says nothing and leaves the row free', p.toasts.length === 0 && p.opened.length === 0 && !('aria-busy' in p.rows['rep-1'].attrs), JSON.stringify(p.toasts));
  }
  {
    const p = makePage('late');
    await p.render();
    p.tap('rep-1');
    p.board.active = false;
    p.board.active = true;
    p.arrive();
    await settle();
    ok('left and came back before the file arrived: the list opens then', p.opened.length === 1 && p.opened[0].k === 'rep:rep-1', JSON.stringify(p.opened.map((x) => x.k)));
  }

  section('Already loaded: opens at once');
  {
    const p = makePage('loaded');
    await p.render();
    const r = p.tap('rep-2');
    ok('the list opens in the same tick', p.opened.length === 1 && p.opened[0].k === 'rep:rep-2');
    ok('no download is asked for', p.asked.length === 0);
    ok('the default is prevented', r.prevented === true);
    const r3 = p.key('rep-1', 'Enter');
    ok('Enter on a focused row opens that rep\'s list', p.opened.length === 2 && p.opened[1].k === 'rep:rep-1' && r3.prevented === true);
    const r4 = p.key('rep-1', 'Tab');
    ok('other keys do nothing', p.opened.length === 2 && r4.prevented === false);
    const r5 = p.tap('nobody');
    ok('a tap outside a rep row does nothing', p.opened.length === 2 && r5.prevented === false);
  }

  section('Drawn twice (leave and come back, or a leads refresh): one tap still opens one list');
  {
    const p = makePage('loaded');
    await p.render();
    await p.render();
    await p.render();
    p.tap('rep-2');
    ok('the row\'s tap handler is bound once, so one tap opens the list once', p.opened.length === 1, String(p.opened.length));
  }

  section('The download fails: nothing throws, the person is told');
  for (const mode of ['nofile', 'reject']) {
    const p = makePage(mode);
    await p.render();
    let threw = null;
    try { p.tap('rep-1'); } catch (e) { threw = e; }
    await settle();
    ok(mode + ': the tap does not throw', threw === null, threw && threw.message);
    ok(mode + ': no list opens', p.opened.length === 0);
    ok(mode + ': one plain message tells the person', p.toasts.length === 1 && /try again/i.test(p.toasts[0].msg) && p.toasts[0].type === 'error', JSON.stringify(p.toasts));
    ok(mode + ': the row is not left busy', !('aria-busy' in p.rows['rep-1'].attrs) && !p.rows['rep-1'].style.opacity);
    p.tap('rep-1');
    await settle();
    ok(mode + ': a later tap asks again', p.asked.length === 2, JSON.stringify(p.asked));
  }

  // The rows as a browser would parse them.
  const rowEls = (p) => {
    const out = {};
    K.parseTags('<div>' + p.lbEl.innerHTML + '</div>').$$('[data-lb-rep]').forEach((e) => { out[e.attr('data-lb-rep')] = e; });
    return out;
  };
  const isButton = (e) => !!e && (e.attr('role') === 'button' || e.has('tabindex'));
  // What a screen reader announces for the row: its label when it has one, else its text.
  const spoken = (e) => (e.has('aria-label') ? e.attr('aria-label') : e.text).replace(/\s+/g, ' ');

  section('The viewer\'s door-knocks-only row, and a rep with no won job');
  {
    const p = makePage('loaded', { knocks: 3 });
    const LEADS_NONE = [];
    p.ctx._leads = LEADS_NONE;
    let threw = null;
    try { await p.render(); } catch (e) { threw = e; }
    ok('a row with knocks and no won jobs paints without an error', threw === null && !!p.rows['rep-1'], threw && threw.message);
    const r = rowEls(p)['rep-1'];
    ok('it shows its door count', !!r && /3 doors/.test(r.text), r && r.text);
    ok('it is not a button: no button role, no tab stop, no pointer cursor', !!r && !isButton(r) && !/cursor:\s*pointer/.test(r.attr('style') || ''), r && JSON.stringify(r.attrs));
    const t = p.tap('rep-1');
    ok('a tap on it opens nothing and takes nothing', p.opened.length === 0 && t.prevented === false, JSON.stringify(p.opened));
  }
  {
    const p = makePage('loaded');
    p.ctx._leads = LEADS.concat([{ id: 'c1', userId: 'rep-3', repName: 'Lee Nowin', name: 'Still Open', stage: 'new', jobValue: 0 }]);
    await p.render();
    const r = rowEls(p)['rep-3'];
    ok('a rep with leads and no won job is not a button either', !!r && !isButton(r), r && JSON.stringify(r.attrs));
    p.tap('rep-3');
    ok('...and a tap on it opens nothing', p.opened.length === 0);
  }

  section('What a screen reader hears on a row that opens a list');
  {
    const p = makePage('loaded');
    await p.render();
    const r = rowEls(p)['rep-1'];
    const said = r ? spoken(r) : '';
    ok('(the row is a button with a tab stop)', !!r && r.attr('role') === 'button' && r.attr('tabindex') === '0');
    ok('the rep\'s name', /Pat Sample/.test(said), said);
    ok('the figures: leads, won, close rate and booked', /2 leads/.test(said) && /1 won/.test(said) && /50% close rate/.test(said) && /\$12\.0K booked/.test(said), said);
    ok('that it opens a list of won jobs', /opens/i.test(said) && /won jobs/i.test(said), said);
  }

  section('Who may open another rep\'s won jobs (D6)');
  for (const R of [
    { name: 'solo owner (no claims)', claims: undefined, other: true },
    { name: 'company owner', claims: { owner: true, companyId: 'c1' }, other: true },
    { name: 'company_admin', claims: { role: 'company_admin', companyId: 'c1' }, other: true },
    { name: 'manager', claims: { role: 'manager', companyId: 'c1' }, other: true },
    { name: 'sales_rep', claims: { role: 'sales_rep', companyId: 'c1' }, other: false },
    { name: 'viewer', claims: { role: 'viewer', companyId: 'c1' }, other: false },
    // No role is the owner only on a solo account (the canvasser rule): companyId missing or the person's own uid.
    { name: 'solo owner (companyId is their uid)', claims: { companyId: 'rep-1' }, other: true },
    { name: 'team member whose role reads empty', claims: { role: '', companyId: 'c1' }, other: false },
    { name: 'team member whose role reads null', claims: { role: null, companyId: 'c1' }, other: false },
  ]) {
    const p = makePage('loaded', { claims: R.claims });
    await p.render();
    const rows = rowEls(p);
    ok(R.name + ': their own row opens their won jobs', isButton(rows['rep-1']) && (p.tap('rep-1'), p.opened.length === 1 && p.opened[0].k === 'rep:rep-1'));
    const otherList = !!(p.ctx._lbDrill && p.ctx._lbDrill['rep:rep-2']);
    p.tap('rep-2');
    if (R.other) ok(R.name + ': another rep\'s row opens theirs', isButton(rows['rep-2']) && otherList && p.opened.length === 2 && p.opened[1].k === 'rep:rep-2');
    else ok(R.name + ': another rep\'s row shows its figures but is not a button, and its list is never built',
      !!rows['rep-2'] && /1 won/.test(rows['rep-2'].text) && !isButton(rows['rep-2']) && !otherList && p.opened.length === 1, JSON.stringify(rows['rep-2'] && rows['rep-2'].attrs));
  }

  ok('no promise rejection escaped', escaped.length === 0, escaped.join(' | '));
  T.done();
})();
