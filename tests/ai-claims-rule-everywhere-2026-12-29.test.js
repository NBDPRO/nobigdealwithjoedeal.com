#!/usr/bin/env node
/**
 * Every AI helper that talks about jobs carries the same claims rules
 * (2026-12-29): never argue "matching"; argue whether a compatible shingle is
 * available and whether the area can be repaired; the homeowner owns the claim.
 *
 * Before this, Ask Joe had the claim rules but nothing on matching, and
 * Understand, the decision tree and Project Codex had none of them. Each page's
 * real code runs here in a vm; the system prompt it would send is read back.
 *
 * Run: node tests/ai-claims-rule-everywhere-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PRO = path.join(__dirname, '..', 'docs', 'pro');
const read = (p) => fs.readFileSync(path.join(PRO, p), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + String(detail).slice(0, 300) : '')); }
}

// A page element that accepts anything a page does to it.
function el(value) {
  const base = { value: value || '', style: {}, dataset: {}, textContent: '', innerHTML: '', scrollHeight: 0, disabled: false, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } };
  return new Proxy(base, { get: (t, k) => (k in t ? t[k] : (k === 'querySelector' ? () => null : k === 'querySelectorAll' ? () => [] : () => el())), set: (t, k, v) => { t[k] = v; return true; } });
}
function page(file, opts) {
  const sent = [];
  const els = {};
  const w = {
    console: { log() {}, warn() {}, error() {} }, setTimeout: () => 0, clearTimeout() {}, Date, Math, JSON, Intl, Number, String, Promise,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {}, location: { search: '', href: '' }, scrollTo() {}, addEventListener() {}, showToast() {},
    document: { readyState: 'loading', addEventListener() {}, getElementById: (id) => (els[id] = els[id] || el('What about a denied roof?')), querySelector: () => null, querySelectorAll: () => [], createElement: () => el(), body: el() },
    callClaude: async (req) => { sent.push(req); return { content: [{ text: 'DECISION: ok' }] }; },
  };
  w.window = w; w.globalThis = w;
  vm.createContext(w);
  if (!opts || !opts.noRules) for (const f of ['js/deposit-rule.js', 'js/ask-joe-rules.js']) vm.runInContext(read(f), w, { filename: f });
  vm.runInContext(read(file), w, { filename: file });
  return { w, sent, run: (code) => vm.runInContext(code, w) };
}
const NO_MATCH = /Never argue, draft or suggest that the insurer owes a match or a uniform look/;
const YES = /whether a compatible shingle is available, and whether the damaged area can be repaired/;
const OWNER = /The insurance claim belongs to the homeowner/;

const RUNS = {
  'Understand (every topic)': ['js/pages/understand.js', async (p) => { for (const d of p.run('Object.keys(DOMAINS)')) { p.run("currentDomain = '" + d + "'; document.getElementById('chatInput').value = 'Is it denied?'"); await p.run('sendMessage()'); } }, 3],
  'Decision tree (every category)': ['js/pages/ai-tree.js', async (p) => { for (const c of p.run('Object.keys(TREE)')) { p.run("currentCat = '" + c + "'"); await p.run('runAI()'); } }, 3],
  'Project Codex chat': ['js/project-codex-page.js', async (p) => { p.run("currentProject = { name: 'T', tasks: [], notes: [] }; document.getElementById('aiInput').value = 'What next?'"); await p.run('sendAiMessage()'); }, 1],
  'Project Codex quick actions': ['js/project-codex-page.js', async (p) => { p.run("currentProject = { name: 'T', tasks: [], notes: [] }"); for (const t of ['scope', 'supplement', 'followup']) await p.run("runAction('" + t + "')"); }, 3],
  'Ask Joe page': ['js/pages/ask-joe-main.js', async (p) => { await p.run('sendMessage()'); }, 1],
};

(async () => {
  for (const [name, [file, go, min]] of Object.entries(RUNS)) {
    console.log('\n' + name);
    const p = page(file);
    await go(p);
    ok('it asks the AI (positive control)', p.sent.length >= min, p.sent.length);
    ok('no matching argument, on every request', p.sent.length > 0 && p.sent.every((r) => NO_MATCH.test(r.system)));
    ok('compatibility, availability and repairability, on every request', p.sent.length > 0 && p.sent.every((r) => YES.test(r.system)));
    ok('the homeowner owns the claim, on every request', p.sent.length > 0 && p.sent.every((r) => OWNER.test(r.system)));
    ok('the rules sit inside the 12,000 characters the server keeps', p.sent.every((r) => { const s = r.system.slice(0, 12000); return NO_MATCH.test(s) && OWNER.test(s); }));
  }

  console.log('\nwithout the rules file');
  for (const name of ['Understand (every topic)', 'Decision tree (every category)', 'Project Codex chat', 'Project Codex quick actions']) {
    const [file, go] = RUNS[name];
    const p = page(file, { noRules: true });
    await go(p);
    ok(name + ' sends nothing', p.sent.length === 0, p.sent.length);
  }
  const bare = page('js/pages/ask-joe-main.js', { noRules: true });
  await bare.run('sendMessage()');
  ok('Ask Joe falls back to a short rule that still bars matching', bare.sent.length === 1 && /Never argue that the insurer owes a match/.test(bare.sent[0].system));
  ok('so does the CRM\'s Ask Joe', /Never argue that the insurer owes a match/.test(read('js/ai.js')));

  const lone = page('js/pages/ask-joe-main.js', { noRules: true });
  vm.runInContext(read('js/ask-joe-rules.js'), lone.w);
  await lone.run('sendMessage()');
  ok('no deposit rule loaded: it is told to quote no deposit', lone.sent.length === 1 && /Do not quote a deposit/.test(lone.sent[0].system) && !/50%/.test(lone.sent[0].system));
  console.log('\npages and prompts');
  for (const [html, js] of [['understand.html', 'js/pages/understand.js'], ['ai-tree.html', 'js/pages/ai-tree.js'], ['project-codex.html', 'js/project-codex-page.js']]) {
    const h = read(html);
    ok(html + ' loads the deposit rule, then the rules, then its own code', h.indexOf('js/deposit-rule.js') > 0 && h.indexOf('js/ask-joe-rules.js') > h.indexOf('js/deposit-rule.js') && h.indexOf(js) > h.indexOf('js/ask-joe-rules.js'));
  }
  const all = read('js/pages/understand.js') + read('js/pages/ai-tree.js');
  ok('nothing offers claim appeals, carrier strategies or fighting for approval', !/claim appeals|claims consultant|insurance law and regulations|claim strategies|carrier-specific strateg|fighting for approval|meeting tactics/i.test(all));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
