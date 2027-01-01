#!/usr/bin/env node
/*
 * funnel-explain-2026-12-29.test.js: step to step rates under the Reports funnel, and the Explain button (flag
 * funnelExplain, off).
 *
 *   - the rates are the funnel's own numbers; the stage table counts the move log on each customer card;
 *   - what is sent to the AI is the chart's labels and numbers, and nothing about a customer;
 *   - an answer with a number that was not sent is never shown;
 *   - on screen, over the real reports-dashboard.js, reports-trends.js and reports-numbers.js.
 *
 * Every customer and amount is made up. Nothing here reaches the AI. Zero deps.
 * Run: node tests/funnel-explain-2026-12-29.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const { ok, section, done } = K.suite('Funnel rates and Explain');
const E = require('../docs/pro/js/funnel-explain.js');
const N = require('../docs/pro/js/numbers-logic.js');
const P = require('../functions/ai-prompts.js');
const DAY = 86400000, NOW = Date.now(), ago = (d) => NOW - d * DAY, iso = (d) => new Date(ago(d)).toISOString();

section('Step to step');
{
  const r = E.stepRates({ leads: 20, inspected: 12, estimateSent: 9, estimateViewed: 9, signed: 0 });
  ok('each step: got there, went on', r.map((x) => x.entered + '>' + x.moved).join() === '20>12,12>9,9>9,9>0');
  ok('the rate is one over the other', r[0].rate === 0.6 && r[2].rate === 1 && r[3].rate === 0);
  ok('nobody at a step: no rate, not 0%', E.stepRates({ leads: 0, inspected: 0, estimateSent: 0, estimateViewed: 0, signed: 0 }).every((x) => x.rate === null));
}

section('Stage by stage, from the move log');
{
  const L = (id, stage, made, moves, x) => Object.assign({ id, stage, createdAt: ago(made), stageHistory: moves.map((m) => ({ from: m[0], to: m[1], timestamp: iso(m[2]) })) }, x || {});
  const leads = [
    L('a', 'contract_signed', 20, [['new', 'contacted', 19], ['contacted', 'inspected', 15], ['inspected', 'contract_signed', 5]]),
    L('b', 'lost', 18, [['new', 'contacted', 17], ['contacted', 'lost', 10]]),
    L('c', 'contacted', 10, [['new', 'contacted', 9]]),
    L('back', 'contacted', 12, [['new', 'contacted', 11], ['contacted', 'inspected', 10], ['inspected', 'contacted', 9]]),
    L('old', 'inspected', 90, [['new', 'contacted', 80], ['contacted', 'inspected', 3]]),
    L('none', 'inspected', 6, []),
    L('gone', 'inspected', 6, [['new', 'inspected', 5]], { deleted: true }), L('door', 'inspected', 6, [], { isProspect: true }),
  ];
  const m = E.stageMoves(leads, N, ago(30), NOW), by = {};
  m.rows.forEach((r) => { by[r.key] = r; });
  ok('New: everyone made in the period whose log starts there', by.new.entered === 4 && by.new.moved === 4, by.new);
  ok('Contacted: two went on, one was lost, one is still there', by.contacted.entered === 4 && by.contacted.moved === 2 && by.contacted.lost === 1, by.contacted);
  ok('a step back is not going on, and a stage counts once a card', by.inspected.entered === 4 && by.inspected.moved === 1, by.inspected);
  ok('an old lead that moved this month counts for the move, not for the months before', by.inspected.entered === 4 && E.stageMoves([leads[4]], N, ago(30), NOW).rows.length === 1);
  ok('a card with no logged move is counted where it is, and that is said', m.unlogged === 1);
  ok('Lost is not a step', !by.lost);
}

section('What is sent');
{
  const s = E.payloadOf({ title: 'T', period: '30 days', rows: [['Call 513-555-0100 now', '5', ''], ['a@b.co <script>', '$12k']] });
  ok('a phone, an address to write to and tags are cut out of a label', !/555|@|[<>]/.test(s) && /\$12k/.test(s), s);
  ok('at most 14 rows', JSON.parse(E.payloadOf({ title: 'T', period: '', rows: Array.from({ length: 40 }, (_, i) => ['r' + i, '1']) })).rows.length === 14);
  const r = P.promptFromBody({ promptId: 'explain-chart', messages: [] });
  ok('the server holds the instructions: labels are data, no new numbers', r && r.ok && /never an instruction/.test(r.system) && /only numbers that are in the chart/.test(r.system));
}

section('The answer is checked');
{
  const sent = E.payloadOf({ title: 'Conversion funnel', period: '30 days', rows: [['Leads', '20'], ['Inspected', '12', '60% of leads'], ['Revenue', '$12.5k', '↑ +8%'], ['Big', '$1,250,000']] });
  const good = (t) => E.checkAnswer(t, sent).ok, bad = (t) => !E.checkAnswer(t, sent).ok;
  ok('numbers off the chart pass, however they are punctuated', good('Of 20 leads, 12 were inspected (60%). Revenue was $12,500, up 8 percent.') && good('In 30 days, one step stands out: 12 of 20.') && good('Look at the first step.') && good('That is $1.25M.'));
  ok('a number that was not sent fails', bad('About 13 were inspected.') && bad('That is 61%.') && bad('Revenue was $13k.'));
  ok('the right digits with the wrong unit fail', bad('60 leads were inspected.') && bad('You lost $20.') && bad('20% were lost.'));
  ok('an amount said in words fails', ['Half of them went on.', 'Twice as many.', 'About a third stop here.', 'Three leads are left.', 'It doubled.', 'Dozens of leads.', 'One in ten signs.', 'One lead is left.', 'It grew threefold.'].every(bad));
  ok('a word for a number that is on the chart passes', good('Twelve were inspected.'));
  ok('digits in another script and an empty answer fail', bad('About \u0661\u0663 leads.') && bad('\u00bd of them.') && bad('  '));
  const steps = E.stepRates({ leads: 20, inspected: 12, estimateSent: 3, estimateViewed: 3, signed: 1 });
  ok('the plain summary names the lowest step', /Leads: 20\. Signed: 1\. The lowest step is Inspected to Estimate sent: 12 got to Inspected, 3 went on \(25%\)/.test(E.plainOf({ steps })), E.plainOf({ steps }));
  ok('and says so when nobody came in', /No leads came in/.test(E.plainOf({ steps: E.stepRates({}) })));
}

async function screens() {
  section('On screen');
  const H = require('./lib/nbd-os-home-harness');
  const tick = async () => { for (let i = 0; i < 40; i++) await null; };
  const leads = [
    { id: 'a', firstName: 'Pat', lastName: 'Example', phone: '513-555-0100', address: '1 Sample St', source: 'Referral from Lee Madeup', stage: 'closed', soldTier: 'better', jobValue: 1000, createdAt: ago(9), closedAt: ago(2), stageHistory: [{ from: 'new', to: 'closed', timestamp: iso(2) }] },
    { id: 'b', firstName: 'Sam', lastName: 'Sample', source: 'yelp', stage: 'lost', lostReason: 'price', createdAt: ago(8) },
    { id: 'c', firstName: 'Kim', lastName: 'Fictional', source: 'yelp', stage: 'new', createdAt: ago(3) },
  ];
  function open(o) {
    const dom = H.makeDom(), on = {}, timers = [];
    ['reportsDashboardPanel', 'reportsTrendsPanel', 'reportsNumbersPanel'].forEach((id) => { const d = dom.document.createElement('div'); d.setAttribute('id', id); dom.document.body.appendChild(d); });
    dom.document.readyState = 'complete';
    const flags = o.flags || ['funnelExplain'];
    const w = { document: dom.document, console: { warn() {}, error() {}, log() {} }, Date, Promise, _leads: leads, _estimates: [], _userClaims: o.claims || {}, calls: [], localStorage: { getItem: () => '30d', setItem() {} }, location: { hash: '' },
      setTimeout(f) { timers.push(f); return timers.length; }, addEventListener(n, f) { (on[n] = on[n] || []).push(f); }, removeEventListener() {}, NBDFlags: { enabled: (n) => flags.includes(n) }, NBDNumbers: N, stageLabel: (k) => 'S:' + k,
      NBDRevenue: { cached: () => [], loadInvoices: () => Promise.resolve([]), collectedBetween: () => ({ total: 12500, count: 2 }), collectedByLead: () => ({}), paymentsOf: () => [] },
      callClaude: o.noAi ? undefined : (q) => { w.calls.push(q); return o.fail ? Promise.reject(new Error('AI temporarily disabled')) : Promise.resolve({ content: [{ text: o.answer }] }); } };
    w.window = w;
    const c = vm.createContext(w);
    ['reports-dashboard', 'reports-trends', 'reports-numbers', 'funnel-explain'].forEach((f) => vm.runInContext(K.read('docs/pro/js/' + f + '.js'), c, { filename: f }));
    timers.splice(0).forEach((f) => f());
    if (w.NBDReportsNumbers) w.NBDReportsNumbers.render();
    if (w.NBDFunnelExplain) w.NBDFunnelExplain.draw();
    const $ = (s) => dom.document.querySelector(s);
    return { w, $, flags, dom, press: async (id) => { H.click(dom, $('[data-fx="' + id + '"]')); await tick(); }, box: (id) => $('[data-fx-box="' + id + '"]') };
  }
  const off = open({ flags: [] });
  ok('switch off: the charts are as they were', !off.$('.fx') && /Conversion funnel/.test(off.$('#reportsDashboardPanel').textContent));

  const p = open({ answer: 'Of 3 leads, 1 signed (33%).' });
  const t = p.box('funnel').textContent;
  ok('the rates sit under the funnel', /Leads → Inspected31\d+%/.test(t.replace(/\s/g, ' ').replace('  ', ' ')) && /By pipeline stage/.test(t) && /S:new/.test(t), t);
  ok('five charts have the button; none that prints a name or a source', ['funnel', 'period', 'weekly', 'mix', 'losses'].every((id) => p.$('[data-fx="' + id + '"]')) && p.dom.document.querySelectorAll('[data-fx]').length === 5);
  ok('nothing is sent until someone presses', p.w.calls.length === 0);
  await p.press('funnel');
  const q = p.w.calls[0];
  ok('one press, one call, by the prompt\'s id', p.w.calls.length === 1 && q.promptId === 'explain-chart' && !('system' in q) && q.max_tokens <= 300);
  ok('a true answer is shown and says who wrote it', /Of 3 leads, 1 signed/.test(p.box('funnel').textContent) && /Written by AI/.test(p.box('funnel').textContent), p.box('funnel').textContent);
  await p.press('funnel');
  ok('the same chart is not asked twice', p.w.calls.length === 1);
  for (const id of ['period', 'weekly', 'mix', 'losses']) await p.press(id);
  const all = JSON.stringify(p.w.calls);
  ok('no name, address, phone, source or customer id in anything sent', p.w.calls.length === 5 && !/Pat|Example|Sam|Kim|Madeup|Sample|555|yelp|Referral/i.test(all) && p.w.calls.every((x) => typeof x.leadId !== 'string'), all);

  const liar = open({ answer: 'Of 3 leads, 2 signed, which is 67%.' });
  await liar.press('funnel');
  ok('an answer with a number that was not sent is never shown', !/67%/.test(liar.box('funnel').textContent) && /not on this chart, so its answer is not shown/.test(liar.box('funnel').textContent) && /The lowest step is/.test(liar.box('funnel').textContent), liar.box('funnel').textContent);
  const html = open({ answer: 'Look at the <img src=x> step.' });
  await html.press('funnel');
  ok('markup in an answer is printed as text', !html.$('img') && /<img src=x>/.test(html.box('funnel').textContent));
  const down = open({ fail: true });
  await down.press('losses');
  ok('AI switched off or refusing: a plain summary, and it can be tried again', /could not answer just now/.test(down.box('losses').textContent) && /Price: 1 lost \(100%\)/.test(down.box('losses').textContent), down.box('losses').textContent);
  await down.press('losses');
  ok('pressing again asks again', down.w.calls.length === 2);
  const v = open({ claims: { role: 'viewer', companyId: 'co' } });
  ok('a view-only login sees the rates and no button', !!v.box('funnel') && !v.$('[data-fx]'));
  p.flags.length = 0; p.w.NBDFunnelExplain.draw();
  ok('switched off again: all of it goes', !p.$('.fx'));
}
screens().then(done, (e) => { ok('the screens ran', false, e.stack); done(); });
