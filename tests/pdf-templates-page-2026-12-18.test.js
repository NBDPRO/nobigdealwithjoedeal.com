#!/usr/bin/env node
/*
 * pdf-templates-page-2026-12-18.test.js
 *
 * The client side of uploaded PDF templates:
 *   - the Template Library's Roofing Contract row opens the uploaded template
 *     that stands in for it, and falls back to the built-in contract when
 *     none does or the lookup fails (document-generator.js fillAndGenerate);
 *   - /pro/pdf-templates mints the signing link with sendEmail:false, so
 *     nothing is ever emailed or texted to the customer from it.
 *
 * Run: node tests/pdf-templates-page-2026-12-18.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { parseTags, sliceFn, makeDom } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(name, cond) {
  if (cond) { passed++; console.log('  \u2713 ' + name); }
  else { failed++; console.log('  \u2717 ' + name); }
}

// ── document-generator.js: fillAndGenerate + _pdfTemplateFor ────────────
const gen = fs.readFileSync(path.join(ROOT, 'docs/pro/js/document-generator.js'), 'utf8').replace(/\r\n/g, '\n');
const start = gen.indexOf('  fillAndGenerate(type) {');
const end = gen.indexOf('  /**\n   * Generate a blank copy', start);
const methods = gen.slice(start, end);

function makeGen(listImpl) {
  const loc = { href: '' };
  const calls = [];
  const win = {
    _functions: {},
    _httpsCallable: (_f, name) => (data) => { calls.push(name); return listImpl(data); },
  };
  const ctx = { window: win, location: loc, encodeURIComponent };
  vm.createContext(ctx);
  const obj = vm.runInContext('({\n' + methods + '\n})', ctx);
  const rendered = [];
  obj.renderFillFormModal = (t) => rendered.push(t);
  return { obj, loc, rendered, calls };
}

(async () => {
  {
    const g = makeGen(async () => ({ data: { templates: [{ id: 'tplA', replaces: null }, { id: 'tplB', replaces: 'contract' }] } }));
    await g.obj.fillAndGenerate('contract');
    ok('a template that replaces the contract opens /pro/pdf-templates?use=<id>', g.loc.href === '/pro/pdf-templates?use=tplB' && g.rendered.length === 0);
    g.loc.href = '';
    await g.obj.fillAndGenerate('contract');
    ok('…and a second click goes there without asking the server again', g.loc.href === '/pro/pdf-templates?use=tplB' && g.calls.length === 1);
  }
  {
    const g = makeGen(async () => ({ data: { templates: [{ id: 'tplA', replaces: null }] } }));
    await g.obj.fillAndGenerate('contract');
    ok('no replacing template → the built-in Roofing Contract opens', g.rendered.join() === 'contract' && g.loc.href === '');
  }
  {
    const g = makeGen(async () => { throw new Error('offline'); });
    await g.obj.fillAndGenerate('contract');
    ok('lookup failure → the built-in Roofing Contract still opens', g.rendered.join() === 'contract' && g.loc.href === '');
  }
  {
    const g = makeGen(async () => ({ data: { templates: [{ id: 'tplB', replaces: 'contract' }] } }));
    g.obj.fillAndGenerate('work_authorization');
    ok('other built-ins are untouched and never look up templates', g.rendered.join() === 'work_authorization' && g.calls.length === 0);
  }

  // ── /pro/pdf-templates (source checks, kept few) ──────────────────────
  const page = fs.readFileSync(path.join(ROOT, 'docs/pro/js/pdf-templates.js'), 'utf8');
  ok('the signing link is minted with sendEmail:false (nothing is sent)', /call\('sendEsignEnvelope',\s*\{[^}]*sendEmail:\s*false/.test(page));
  ok('the page builds rows with textContent, never innerHTML', !/innerHTML/.test(page));
  ok('the fill sends what the rep typed', /call\('fillPdfTemplate',\s*\{[^}]*entries/.test(page));
  ok('the homeowner box is only filled by the "Use the customer record\'s name" button', (page.match(/ENTRY_INPUTS\.homeownerName\.value\s*=\s*leadName/g) || []).length === 1);
  const form = parseTags(fs.readFileSync(path.join(ROOT, 'docs/pro/pdf-templates.html'), 'utf8'));
  ok('the fill form has the typed boxes', ['ptHomeowner', 'ptAddress', 'ptSignerName', 'ptSignerRole', 'ptPrice', 'ptDown', 'ptBalance', 'ptSupplements', 'ptUseRecordName'].every((id) => form.byId(id)));
  // The Template Library row is built by document-generator.js (the lazy docgen bundle; dashboard.html and the boot scripts are at their size ceilings).
  {
    const { document } = makeDom();
    document.body.innerHTML = '<div class="tl-cat"><div class="tl-cat-header"><span class="tl-cat-count">5 docs</span></div><div class="tl-cat-body">'
      + '<div class="tl-doc-row" data-action="docgen" data-target="contract"><div class="tl-doc-arrow">x</div></div>'
      + '<div class="tl-doc-row" data-action="docgen" data-target="work_authorization"></div></div></div>';
    const dg = fs.readFileSync(path.join(ROOT, 'docs/pro/js/document-generator.js'), 'utf8');
    const ctx = { document, Array }; ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(sliceFn(dg, '_injectPdfTemplatesRow') + ';window._injectPdfTemplatesRow();window._injectPdfTemplatesRow();', ctx);
    const rows = document.querySelectorAll('.tl-doc-row');
    const link = rows[1];
    ok('the Template Library gets one "Your PDF Templates" row, right under the Roofing Contract',
      rows.length === 3 && link.tagName === 'A' && link.getAttribute('href') === '/pro/pdf-templates' && rows[2].getAttribute('data-target') === 'work_authorization'
      && link.querySelector('.tl-doc-name').textContent === 'Your PDF Templates');
    ok('…and the category count counts it', document.querySelector('.tl-cat-count').textContent === '3 docs');
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
