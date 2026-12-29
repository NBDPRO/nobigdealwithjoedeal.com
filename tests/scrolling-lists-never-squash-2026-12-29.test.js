/**
 * scrolling-lists-never-squash-2026-12-29.test.js: text printing over text.
 *
 * Joe, Dec 29 2026, on Settings > Bots & API: "look at this text its unreadable
 * we need to fix it everywhere". Every tool row there was squashed to 44px and
 * its description printed over the next row.
 *
 * The cause is a flexbox rule, not a typo: a column flex box with a height limit
 * squeezes its rows BEFORE it scrolls. A row normally refuses to go below its
 * own text, but any `min-height` (even the 44px touch size) or `overflow:hidden`
 * on the row switches that refusal off. The Kanban cards hit the same thing
 * earlier (css/kanban-force.css). The cure is `flex-shrink: 0` on the rows.
 *
 * So: every scrolling column list in the CRM's stylesheets either carries
 * `<list> > * { flex-shrink: 0; }` or sits in REVIEWED below with the reason it
 * can't squash. A new list fails here until someone picks one.
 *
 * Also pinned: the phone and window fixes from the same sweep, and a plain name
 * for every tool a bot can be given.
 *
 * Pure node, no DOM. Run: node tests/scrolling-lists-never-squash-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CSS_DIR = path.join(ROOT, 'docs/pro/css');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let pass = 0; const fails = [];
const ok = (c, m) => { if (c) pass++; else fails.push(m); };

// Lists read through on Dec 29 2026 whose rows keep their text.
const OWN_ROWS = 'its rows set no min-height or overflow, so they stop at their own text';
const ROW_GUARD = 'its row rule carries flex-shrink:0 itself';
const PAGE = 'a whole screen or menu, not a list of rows with their own height';
const REVIEWED = {
  '.cmdr-ed': 'its only fixed-height row (.cmdr-check, 44px) is one short line',
  '.cb-scroll': OWN_ROWS, '.joe-messages': OWN_ROWS, '.line-list': OWN_ROWS,
  '.facet-list': OWN_ROWS, '.task-list': OWN_ROWS, '.cw-d-body': OWN_ROWS, '.ib-msgs': OWN_ROWS,
  '.lk-switch-list': OWN_ROWS, '.pt-thread': OWN_ROWS, '.tc-list': OWN_ROWS, '.npm-fonts': OWN_ROWS,
  '.npm-custom': OWN_ROWS, '.dim-fx1-oveauto-p22px': OWN_ROWS, '.qix-fx1-oveauto-dflex': OWN_ROWS,
  '.qix-max300px-oveauto-dflex': OWN_ROWS, '.qcx-fx1-oveauto-dflex': OWN_ROWS, '.prosp-col-body': OWN_ROWS,
  '.box': OWN_ROWS,
  '.kcol-body': ROW_GUARD, '.ib-rail': ROW_GUARD, '.task-lead-results': ROW_GUARD,
  '.sidebar': PAGE, '.view.active': PAGE, '.view.os-in-win': PAGE, '#mobile-more-menu': PAGE,
  '.m-create-popover': PAGE, '#nbd-nav-drawer': PAGE, '.os-pocket': PAGE, '.nbd-toolbar': PAGE,
};
// The row rule each ROW_GUARD entry relies on.
const ROWS = { '.kcol-body': /\.k-card\b/, '.ib-rail': /\.ib-folder$/, '.task-lead-results': /\.task-lead-row$/ };

const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(path.join(d, e.name));
    else if (e.name.endsWith('.css')) files.push(path.join(d, e.name));
  }
})(CSS_DIR);

const rules = [];
for (const f of files) {
  const css = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const sel of m[1].split(',')) rules.push({ f: path.relative(ROOT, f), sel: sel.replace(/\s+/g, ' ').trim(), body: m[2] });
  }
}
const guards = (r) => /flex-shrink:\s*0\b/.test(r.body) || /(?:^|[;\s])flex:\s*(?:none|0 0\b|\d+ 0\b)/.test(r.body);
const last = (sel) => sel.split(/[\s>]+/).pop();
const guarded = new Set(rules.filter((r) => /> \*$/.test(r.sel) && guards(r)).map((r) => last(r.sel.replace(/\s*> \*$/, ''))));
const lists = rules.filter((r) => /flex-(?:direction|flow):\s*column/.test(r.body) && /overflow(?:-y)?:\s*(?:auto|scroll)/.test(r.body));

ok(lists.length >= 25, `found the CRM's scrolling lists (got ${lists.length})`);
const seen = new Set();
for (const r of lists) {
  const name = last(r.sel).replace(/^(\.[\w-]+)(?:\1)+$/, '$1');
  seen.add(name);
  ok(guarded.has(name) || REVIEWED[name],
    `${r.f}: "${r.sel}" scrolls in a column but its rows can be squashed onto each other. Add "${r.sel} > * { flex-shrink: 0; }", or list it in REVIEWED with the reason.`);
}
for (const name of Object.keys(REVIEWED)) ok(seen.has(name), `REVIEWED names ${name}, which is no longer a scrolling list; drop it`);
for (const [name, rx] of Object.entries(ROWS)) ok(rules.some((r) => rx.test(r.sel) && /flex-shrink:\s*0\b/.test(r.body)), `${name}: its rows (${rx}) lost flex-shrink:0`);

// The lists that did squash, or would have with one long row.
for (const name of ['.ab-tools', '.rv-opts', '.tb-custs', '.deck-card', '.d2d-followups-list']) {
  ok(guarded.has(name), `${name} > * needs flex-shrink: 0`);
}

// A desktop window is a <section>, and the public site's phone sheet pads every
// <section> 5% a side with !important. Left alone it takes a tenth of the window.
const has = (sel, rx) => rules.some((r) => r.sel.endsWith(sel) && rx.test(r.body));
ok(has('.os-win', /(?:^|[;\s])padding:\s*0 !important/), 'desktop windows cancel the site-wide section padding');
ok(has('.os-hw', /padding-left:[^;]+!important/) && has('.os-hw', /padding-right:[^;]+!important/), 'desktop widgets cancel the site-wide section padding');

// Phone width: these ran off the side of a 390px screen.
ok(has('.exx-dflex-gap8px', /flex-wrap:\s*wrap/), 'the Expenses buttons wrap, so Log Expense stays on screen');
ok(has('.ec-day-head', /flex-wrap:\s*wrap/), 'a calendar day name and its date wrap instead of colliding');
ok(/id="kanbanDensityGroup"[^>]*flex-wrap:\s*wrap/.test(read('docs/pro/dashboard.html')), 'the Card Density choices wrap');

// Every tool a bot can be given shows as words, never as withdraw_item.
const vm = require('vm');
const L = require('../functions/agent-mcp-logic.js');
const win = { location: { search: '' } }; win.window = win;
vm.runInContext(read('docs/pro/js/agent-bots-settings.js'), vm.createContext({ window: win, document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } }, console, setTimeout, setInterval() {}, clearInterval() {}, URLSearchParams }));
const names = Object.keys(L.TOOLS);
ok(names.length > 20, `read the tool list (got ${names.length})`);
const html = win.NBDAgentBots.pageHtml({ url: 'https://example.com/mcp', canManage: true, enabled: true, planOk: true, plan: 'team', timezone: 'UTC', timezoneSet: true, houseRules: '', keys: [], bots: [],
  toolCatalog: names.map((n) => ({ name: n, description: 'x', files: false })), customBots: [{ botId: 'c_a', name: 'A', role: '', tools: names, routeTo: 'owner' }] });
const shown = [...html.matchAll(/<b>([^<]+)<\/b>|ab-chip">([^<]+)</g)].map((m) => m[1] || m[2]);
ok(shown.length >= names.length * 2, `every tool shows in the list and on a bot card (got ${shown.length})`);
for (const s of shown) ok(!/_/.test(s) && /^[A-Z]/.test(s), `Bots & API shows a tool as "${s}"`);
ok(shown.includes('Take back a waiting item'), 'withdraw_item has a plain name');

if (fails.length) { console.error(`FAIL ${fails.length} (${pass} passed)\n - ` + fails.join('\n - ')); process.exit(1); }
console.log(`scrolling lists never squash: ${pass} passed`);
