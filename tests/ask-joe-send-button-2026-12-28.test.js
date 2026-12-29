/**
 * tests/ask-joe-send-button-2026-12-28.test.js — the send button on /pro/ask-joe.
 *
 * Bug: the strict-CSP move (2026-04-11) took onclick="sendMessage()" off
 * #sendBtn and put no listener in its place, so a click or a tap did nothing.
 * Only the Enter key sent a question.
 *
 * Runs the REAL docs/pro/js/pages/ask-joe-main.js in a vm with elements that
 * dispatch events the way a browser does (a disabled button gets no click).
 *
 * Run: node tests/ask-joe-send-button-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SRC = read('docs/pro/js/pages/ask-joe-main.js');
const PAGE = read('docs/pro/ask-joe.html');

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra === undefined ? '' : ' — ' + JSON.stringify(extra))); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));

function makeEl() {
  const listeners = {};
  return {
    style: {}, value: '', className: '', disabled: false, scrollTop: 0, scrollHeight: 0, children: [],
    appendChild(c) { this.children.push(c); return c; },
    querySelector: () => null, remove() {}, focus() {},
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type, props) {
      if (type === 'click' && this.disabled) return;
      const e = Object.assign({ type, preventDefault() {} }, props);
      (listeners[type] || []).forEach((fn) => fn.call(this, e));
    },
  };
}

// callClaude stays pending until answer() so the in-flight state can be checked.
function loadPage() {
  const els = { messages: makeEl(), userInput: makeEl(), sendBtn: makeEl() };
  const asked = [];
  const pending = [];
  const window = {
    callClaude: (p) => { asked.push(p.messages[0].content); return new Promise((r) => pending.push(r)); },
  };
  vm.runInNewContext(SRC, {
    window, console,
    document: { getElementById: (id) => els[id] || null, createElement: makeEl },
  }, { filename: 'ask-joe-main.js' });
  const answer = async (text) => { pending.shift()({ content: [{ type: 'text', text }] }); await tick(); };
  const shown = () => els.messages.children.map((m) => (m.children[1] || {}).textContent).filter(Boolean);
  return { els, asked, answer, shown };
}

(async () => {
  console.log('\nClick or tap');
  {
    const p = loadPage();
    p.els.userInput.value = 'How do I document hail?';
    p.els.sendBtn.fire('click');
    ok('clicking send asks the question once', p.asked.length === 1 && p.asked[0] === 'How do I document hail?', p.asked);
    ok('the box empties and the button is off while Joe answers', p.els.userInput.value === '' && p.els.sendBtn.disabled === true);
    p.els.userInput.value = 'second';
    p.els.sendBtn.fire('click');
    ok('a second click while Joe answers sends nothing', p.asked.length === 1, p.asked);
    if (p.asked.length) await p.answer('Shoot wide, then close.');
    ok('the answer shows and the button works again', p.shown().includes('Shoot wide, then close.') && p.els.sendBtn.disabled === false, p.shown());
  }
  {
    const p = loadPage();
    p.els.userInput.value = '   ';
    p.els.sendBtn.fire('click');
    ok('clicking send with an empty box asks nothing', p.asked.length === 0, p.asked);
  }

  console.log('\nEnter key');
  {
    const p = loadPage();
    p.els.userInput.value = 'What is a cricket?';
    p.els.userInput.fire('keydown', { key: 'Enter', shiftKey: false });
    ok('Enter asks the question once, not twice', p.asked.length === 1 && p.asked[0] === 'What is a cricket?', p.asked);
  }
  {
    const p = loadPage();
    p.els.userInput.value = 'line one';
    p.els.userInput.fire('keydown', { key: 'Enter', shiftKey: true });
    ok('Shift+Enter still makes a new line instead of sending', p.asked.length === 0 && p.els.userInput.value === 'line one');
  }

  console.log('\nPage');
  ok('ask-joe.html has #sendBtn as a plain button with no inline handler', /<button type="button" id="sendBtn"[^>]*>/.test(PAGE) && !/\son\w+=/.test(PAGE));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
