#!/usr/bin/env node
/**
 * tests/roof-details-on-contract-2026-12-28.test.js
 *
 * The valley, pipe boot and drip edge picks saved on an estimate also print on the contract the homeowner signs, in
 * the same words as the quote. Three papers carry them, each through its real code:
 *   1. the contract built from the estimate (functions/estimate-esign-pdf.js), its PDF and its phone reading view
 *   2. the contract made from the customer's Documents (document-generator.js, through doc-preflight.js)
 *   3. the same contract drawn on the server when nobody signs on screen (functions/print/templates/contract.hbs)
 * With a pipe boot or drip edge color picked, the same block ends with one more line: the colors can still change, by a
 * written change order (Joe, 2026-12-28; the words are Lincoln's). A valley alone does not print it.
 * Nothing picked, nothing added. The recorded contracts in tests/fixtures/clause-set-v1-golden.json guard that byte for
 * byte; here each paper is compared with and without an empty pick.
 *
 * Run: node tests/roof-details-on-contract-2026-12-28.test.js   (needs functions/node_modules: pdf-lib, handlebars)
 */
'use strict';
const path = require('path');
const { createRequire } = require('module');
const H = require('./helpers/clause-v1-harness');
const S = require('../functions/estimate-scope-standard.js');
const Handlebars = createRequire(path.join(H.ROOT, 'functions/package.json'))('handlebars');
let passed = 0, failed = 0;
const ok = (name, cond, detail) => { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + String(detail).slice(0, 600) : '')); } };
const section = (s) => console.log('\n' + s);
const strip = (html) => String(html).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const PICKED = { valley: 'closed', boot: 'Black', drip: 'White' };
const LINES = S.roofDetailLines(PICKED).map((l) => l.label + ': ' + l.text);
const COLOR_LINE = 'Pipe boot and drip edge colors are subject to confirmation. A change to either is documented as a written change order.';
const WORDS = /ROOF DETAILS|Roof Details|Closed-cut|Color: |subject to confirmation/;
const VALLEY_ONLY = { valley: 'closed', boot: '', drip: '' }, ONE_COLOR = [{ valley: '', boot: 'Black', drip: '' }, { valley: 'none', boot: '', drip: 'White' }];

(async () => {
  section('0. one wording');
  ok('the server\'s copy of the wording file is the browser\'s, byte for byte', H.read('functions/estimate-scope-standard.js') === H.read('docs/pro/js/estimate-scope-standard.js'),
    'copy docs/pro/js/estimate-scope-standard.js over functions/estimate-scope-standard.js');
  ok('gate: three lines to look for', LINES.length === 3 && /^Valleys: Closed-cut\./.test(LINES[0]) && LINES[1] === 'Pipe boots: New pipe boots. Color: Black.' && LINES[2] === 'Drip edge: New drip edge. Color: White.', LINES.join(' | '));

  ok('the color line: Lincoln\'s words, when either color is picked', [PICKED].concat(ONE_COLOR).every((d) => S.contractColorLine(d) === COLOR_LINE));
  ok('...and nothing for a valley alone, an empty pick, no pick or junk', [VALLEY_ONLY, { valley: '', boot: ' . ', drip: '' }, {}, null, undefined, 'Black', { boot: 9 }].every((d) => S.contractColorLine(d) === ''));

  section('1. the contract built from the estimate');
  {
    const texts = (r) => r.readable.filter((b) => b.k === 'text').map((b) => b.t);
    const bare = await H.esignPdf('OH');
    const none = await H.esignPdf('OH', { roofDetails: { valley: 'none', boot: '', drip: '' } });
    ok('nothing picked: the same file, byte for byte', Buffer.compare(Buffer.from(bare.bytes), Buffer.from(none.bytes)) === 0 && !WORDS.test(texts(bare).join(' ')));
    const r = await H.esignPdf('OH', { roofDetails: PICKED }), t = texts(r);
    const at = t.indexOf('ROOF DETAILS');
    ok('picked: a Roof Details heading and the three lines, in order', at > 0 && JSON.stringify(t.slice(at + 1, at + 4)) === JSON.stringify(LINES), t.slice(at, at + 5).join(' | '));
    ok('then the color line, once, right under them', t[at + 4] === COLOR_LINE && t.filter((x) => x === COLOR_LINE).length === 1, t[at + 4]);
    const v = texts(await H.esignPdf('OH', { roofDetails: VALLEY_ONLY }));
    ok('a valley alone: its line, and no color line', v.includes(LINES[0]) && !v.includes(COLOR_LINE));
    ok('inside the scope, above the contract price and the signature', at > t.indexOf('SCOPE OF WORK') && at < t.findIndex((x) => /^Contract price: /.test(x)) && at < t.indexOf('ACCEPTANCE'));
    ok('the price is the same', t.find((x) => /^Contract price: /.test(x)) === texts(bare).find((x) => /^Contract price: /.test(x)));
    const src = H.read('functions/esign-envelope.js');
    ok('the sender hands over the picks saved on the estimate', src.includes('roofDetails: est.roofDetails || null,'));
    const junk = await H.esignPdf('OH', { roofDetails: { valley: '__proto__', boot: { x: 1 }, drip: 9, text: 'Free upgrade' } });
    ok('a saved value nobody could pick prints nothing', Buffer.compare(Buffer.from(bare.bytes), Buffer.from(junk.bytes)) === 0);
  }

  section('2. the contract made from the customer\'s Documents');
  const env = H.docs({});
  H.load(env, 'docs/pro/js/estimate-scope-standard.js');
  {
    const v = H.VARIANTS.oh_cash, html = (rd) => H.render(env, 'renderContract', v, rd === undefined ? {} : { roofDetails: rd });
    ok('nothing picked: the same page, byte for byte', html() === html(null) && html() === html({ valley: 'none', boot: '', drip: '' }) && !WORDS.test(strip(html())));
    const t = strip(html(PICKED));
    ok('picked: the three lines, above the contract price', t.includes('Roof Details: ' + LINES.join(' ')) && t.indexOf('Roof Details:') < t.indexOf('Contract Price:'), t.slice(t.indexOf('Project Details'), t.indexOf('Project Details') + 600));
    ok('then the color line, once, above the price', t.includes(LINES[2] + ' ' + COLOR_LINE) && t.split(COLOR_LINE).length === 2);
    const one = ONE_COLOR.map((d) => strip(html(d))), v0 = strip(html(VALLEY_ONLY));
    ok('one color is enough; a valley alone prints none', one.every((x) => x.includes(COLOR_LINE)) && v0.includes(LINES[0]) && !v0.includes(COLOR_LINE));
    const evil = html({ valley: '', boot: '<img src=x onerror=1>', drip: '{{totalPrice}}' });
    ok('a typed color is escaped, and never read as a blank to fill', !/<img src=x/.test(evil) && !/Color: \$18,500/.test(strip(evil)));
    ok('a Kentucky insurance contract carries them too', strip(H.render(env, 'renderContract', H.VARIANTS.ky_insurance, { roofDetails: PICKED })).includes(LINES[0]));
  }
  {
    // The form hands the generator the picks saved on the estimate it was opened with.
    const W = env.win, st = W.DocPreflight._state, sent = [];
    const was = W.NBDDocGen.generate;
    W.NBDDocGen.generate = (type, data) => { sent.push({ type, data }); };
    const send = async (type, estimate) => {
      Object.assign(st, { open: true, type, customerId: null, schema: { sections: [] }, values: { address: H.OH_ADDR, totalPrice: '18500' }, fieldIndex: { address: { label: 'Address' }, totalPrice: { label: 'Price' } }, estimate, deposit: null, signers: [], softAck: true, legalNotes: [] });
      const n = sent.length;
      await W.DocPreflight.submit();
      return sent.length === n + 1 ? sent[n].data : null;
    };
    const a = await send('contract', { roofDetails: PICKED }), b = await send('contract', { roofDetails: null }), c = await send('contract', null), d = await send('work_authorization', { roofDetails: PICKED });
    ok('gate: the form sends', !!(a && b && c && d));
    ok('the contract form passes the picks on; an estimate with none, or no estimate, passes nothing', a && a.roofDetails === PICKED && b && !('roofDetails' in b) && c && !('roofDetails' in c));
    ok('only the contract gets them', d && !('roofDetails' in d));
    const S0 = W.NBDEstimateScope, asked = [];
    W.NBDEstimateScope = undefined;
    W.ScriptLoader = { load: async (u) => { asked.push(u); } };
    const lost = await send('contract', { roofDetails: PICKED }), plain = await send('contract', { roofDetails: null });
    ok('the wording cannot load: no contract without them, and one with nothing picked still goes', lost === null && !!plain && asked.length === 1);
    W.ScriptLoader = { load: async (u) => { asked.push(u); W.NBDEstimateScope = S0; } };
    ok('it loads on demand', !!(await send('contract', { roofDetails: PICKED })) && asked.length === 2);
    const key = (H.read('docs/pro/js/script-loader.js').match(/js\/estimate-scope-standard\.js\?v=\d+/g) || []);
    ok('under the same key as the estimates bundle, so it is never fetched twice', key.length === 1 && asked.every((u) => u === key[0]), key + ' vs ' + asked);
    W.NBDEstimateScope = S0; delete W.ScriptLoader;
    W.NBDDocGen.generate = was;
  }

  section('3. the contract drawn on the server');
  {
    const G = env.win.NBDDocGen;
    ['money', 'json', 'eq'].forEach((h) => { if (!Handlebars.helpers[h]) Handlebars.registerHelper(h, (x) => String(x)); });
    const src = H.read('functions/print/templates/contract.hbs');
    const block = /\{\{#if roofDetails\.length\}\}[\s\S]*?\n {2}\{\{\/if\}\}/.exec(src);
    ok('gate: the template has the block, right after the scope', !!block && src.indexOf(block[0]) > src.indexOf('1 · Scope of Work') && src.indexOf(block[0]) < src.indexOf('2 · Payment Schedule'));
    const draw = (rd) => strip(Handlebars.compile(block[0])(G._buildServerPayload('contract', H.contractData(env.win, H.VARIANTS.oh_cash, { roofDetails: rd })))).trim();
    ok('nothing picked prints nothing', draw(undefined) === '' && draw(null) === '');
    ok('picked prints the three lines', LINES.every((l) => draw(PICKED).includes(l)), draw(PICKED));
    ok('...and the color line under them, only when a color is picked', draw(PICKED).endsWith(COLOR_LINE) && draw(ONE_COLOR[0]).endsWith(COLOR_LINE) && draw(VALLEY_ONLY).includes(LINES[0]) && !draw(VALLEY_ONLY).includes(COLOR_LINE), draw(PICKED));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
