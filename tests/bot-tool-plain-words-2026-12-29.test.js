/**
 * bot-tool-plain-words-2026-12-29.test.js: Settings > Bots & API shows people a
 * short, plain line per tool; bots keep their own long instructions.
 *
 * Joe, Dec 29 2026, OK'd drafting them after the overlap fix (#3849): the page
 * was printing what bots read (cursor paging, dedupe keys, id shapes).
 *
 * Run: node tests/bot-tool-plain-words-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const L = require('../functions/agent-mcp-logic.js');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
let pass = 0; const fails = [];
const ok = (m, c) => { if (c) pass++; else fails.push(m); };

const about = L.TOOL_ABOUT || {};
for (const n of L.CUSTOM_TOOLS) {
  const t = about[n] || '';
  ok(`${n} needs a plain line in TOOL_ABOUT`, t.length > 20);
  ok(`${n}: ${t.length} characters, keep it to ${L.ABOUT_MAX}`, t.length <= L.ABOUT_MAX);
  ok(`${n}: no code words, id shapes or slashes: "${t}"`, !/[_<>{}"|=/]|\b(?:null|cursor|dedupe|YYYY|read.only|param)\b/i.test(t));
  // Wording on these goes past the fact checker first (Joe, Dec 25 2026), so the page stays off them.
  ok(`${n}: names warranty, claims, licences or contracts`, !/warrant|insur|claim|adjuster|licen[cs]e|certif|contract|deposit/i.test(t));
}
ok('no line for a tool that is gone', Object.keys(about).every((n) => L.CUSTOM_TOOLS.includes(n)));

// What a bot is given never changes because of the page's wording.
const toBots = JSON.stringify(Object.keys(L.BOTS).map((b) => L.toolsForBot(b)).concat(L.toolsForBot({ tools: L.CUSTOM_TOOLS })));
ok('bots never receive the short lines', Object.values(about).every((t) => !toBots.includes(JSON.stringify(t).slice(1, -1))) && !/"about":/.test(toBots));
ok('bots still get their full instructions', L.CUSTOM_TOOLS.every((n) => toBots.includes(JSON.stringify(L.TOOLS[n].description))));

ok('the page data carries both', /about: L\.TOOL_ABOUT\[n\] \|\| '', description: L\.TOOLS\[n\]\.description/.test(read('functions/agent-mcp.js')));

const win = { location: { search: '' } }; win.window = win;
vm.runInContext(read('docs/pro/js/agent-bots-settings.js'), vm.createContext({ window: win, document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } }, console, setTimeout, setInterval() {}, clearInterval() {}, JSON, Math, String, Intl, Date, URLSearchParams }));
const page = (tool) => win.NBDAgentBots.pageHtml({ url: 'https://example.com/mcp', canManage: true, enabled: true, planOk: true, plan: 'team', timezone: 'UTC', timezoneSet: true, houseRules: '', toolCatalog: [tool], bots: [], customBots: [], keys: [] });
const both = page({ name: 'list_leads', about: 'Plain <b> words.', description: 'BOT TEXT', files: false });
ok('the page shows the plain line, escaped, not the bot text', both.includes('Plain &lt;b&gt; words.') && !both.includes('BOT TEXT'));
ok('an older server without the plain line still shows something', page({ name: 'list_leads', description: 'BOT TEXT', files: false }).includes('BOT TEXT'));

if (fails.length) { console.error(`FAIL ${fails.length} (${pass} passed)\n - ` + fails.join('\n - ')); process.exit(1); }
console.log(`bot tool plain words: ${pass} passed, 0 failed`);
