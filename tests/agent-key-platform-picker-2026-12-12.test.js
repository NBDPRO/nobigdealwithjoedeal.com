/**
 * agent-key-platform-picker-2026-12-12.test.js
 *
 * Joe, 2026-12-12: a key made on Settings → Bots & API was always tagged
 * 'other', because the page never sent a platform to createAgentKey. A
 * per-platform pause (agent_settings.pausedPlatforms ['grok']) matches that
 * tag literally, so Marcus's Grok key kept running through a Grok pause.
 * The page now asks where the key runs and sends it.
 *
 *   A. every bot card that can mint shows a "Runs on" picker with exactly
 *      the server's KEY_PLATFORMS; no card shows it when minting is off
 *   B. the mint click sends the picked platform (source check)
 *   C. a key row shows its platform tag
 *   D. the server side it relies on: 'grok' is stored, and a Grok pause stops
 *      a 'grok' key but not an 'other' one (why the tag matters)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

const L = require(path.join(ROOT, 'functions/agent-mcp-logic.js'));
const ui = read('docs/pro/js/agent-bots-settings.js');
const win = { location: { search: '' } };
win.window = win;
vm.runInContext(ui, vm.createContext({ window: win, document: { readyState: 'complete', addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } }, console, setTimeout, setInterval, clearInterval, JSON, Math, String, Intl, Date }));
const B = win.NBDAgentBots;

const base = { url: 'https://nobigdealwithjoedeal.com/api/mcp', canManage: true, canHouse: true, isNbd: true, enabled: true, planOk: true, plan: 'team', timezone: 'America/New_York', timezoneSet: true, houseRules: '',
  toolCatalog: [], customBots: [],
  bots: [{ botId: 'marcus', name: 'Marcus · NBD Ops', tools: ['list_leads'], personal: false }],
  keys: [{ id: 'k1', botId: 'marcus', active: true, prefix: 'nbdk_test', createdAt: 1, lastUsedAt: null, platform: 'grok' }] };

console.log('A. the picker');
ok('the page module loads', !!B && typeof B.pageHtml === 'function');
const html = B ? B.pageHtml(base) : '';
const sel = (html.match(/<select class="ab-input" aria-label="Runs on" id="abPlat-marcus">([\s\S]*?)<\/select>/) || [])[1] || '';
const values = (sel.match(/value="([a-z]+)"/g) || []).map((m) => m.slice(7, -1));
ok('Marcus\'s card has a "Runs on" picker labelled for it', !!sel, html.slice(0, 200));
ok('its options are exactly the server\'s mintable platforms', JSON.stringify(values.slice().sort()) === JSON.stringify(L.KEY_PLATFORMS.slice().sort()) && JSON.stringify(Object.keys(B.PLATS).sort()) === JSON.stringify(L.KEY_PLATFORMS.slice().sort()), values.join(','));
ok('Grok is offered and named plainly', /<option value="grok">Runs on Grok<\/option>/.test(sel));
ok('"other" stays the default, as before (first option)', values[0] === 'other');
const off = B ? B.pageHtml(Object.assign({}, base, { enabled: false })) : '';
ok('bots switched off: no picker (no key can be made)', !/id="abPlat-/.test(off));
const free = B ? B.pageHtml(Object.assign({}, base, { planOk: false, plan: 'free' })) : '';
ok('free plan: no picker', !/id="abPlat-/.test(free));

console.log('B. the mint sends the pick');
const code = ui.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
ok('createAgentKey is called with platform from the bot\'s picker', /callable\('createAgentKey', \{ botId: id, platform: \(document\.getElementById\('abPlat-' \+ id\) \|\| \{\}\)\.value \|\| 'other' \}\)/.test(code));
ok('no other createAgentKey call drops the platform', (code.match(/callable\('createAgentKey'/g) || []).length === 1);

console.log('C. the key row');
ok('a key row says where it runs', /nbdk_test…<\/span><span class="ab-meta">Grok · made /.test(html), html.match(/ab-key-row[\s\S]{0,200}/));
const old = B ? B.pageHtml(Object.assign({}, base, { keys: [{ id: 'k2', botId: 'marcus', active: true, prefix: 'nbdk_old0', platform: 'unknown' }] })) : '';
ok('an older key reads "Untagged"', /nbdk_old0…<\/span><span class="ab-meta">Untagged · /.test(old));

console.log('D. what the tag does on the server');
const g = L.keyProvenanceInput({ platform: 'grok' });
ok('the server stores grok as picked', g.platform === 'grok' && !g.error);
const settings = { pausedPlatforms: ['grok'] };
const pg = L.pauseDecision({ settings, flags: {}, platform: 'grok', botId: 'marcus' });
const po = L.pauseDecision({ settings, flags: {}, platform: 'other', botId: 'marcus' });
ok('a Grok pause stops a grok-tagged Marcus key', !!pg, String(pg));
ok('…and not an other-tagged one (the bug this closes)', !po, String(po));

console.log('E. cache bust');
ok('the dashboard loads the new page script version', /<script defer src="js\/agent-bots-settings\.js\?v=10"><\/script>/.test(read('docs/pro/dashboard.html')));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
