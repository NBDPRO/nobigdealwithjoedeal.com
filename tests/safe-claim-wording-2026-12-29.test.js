/**
 * tests/safe-claim-wording-2026-12-29.test.js - J-120: what a rep says and hands
 * over about insurance never says what an insurer will pay, never says the
 * homeowner only owes a deductible, and never pushes a claim.
 *
 * Four lines are SET WORDING, used word for word:
 *   PRE    before the homeowner has a claim
 *   PRICE  when they ask what they will pay
 *   SHORT  when the insurer pays less than our price
 *   SUPP   opens a supplement, only after the homeowner submitted a claim
 * SUPP carries the tenant's own company name (NBD Pro is multi-tenant).
 *
 * It reads the content the pages run and the documents they print, not the
 * source text. Every phrase rule has a control that trips it.
 *
 * Run: node tests/safe-claim-wording-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const { parseTags, sliceFn } = require('./lib/src-kit');
const JS = path.join(ROOT, 'docs', 'pro', 'js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail ? '\n      ' + detail : '')); }
}

const PRE = "Here is our estimate for the work and what it costs. You may have insurance that can handle this, but it's up to you whether to submit it, and coverage depends on your policy.";
const PRICE = "Our price for this work is the amount in your estimate. I can't tell you what your insurance will pay. Your agreement for the work is with us.";
const SHORT = 'We can document and submit our scope and costs for the work. Any decision or dispute about the settlement of your claim is between you and your insurer.';
const supp = (co) => 'This supplement documents the additional work and ' + co + (/s$/i.test(co) ? "'" : "'s") + " cost to perform it, including our overhead.";

// ── What nobody says to a homeowner ─────────────────────────────────────
const BAD = [
  ['only owe the deductible', /\b(only|just|all you|all they)\b[^.?!]{0,30}\b(owe|pay|out of pocket)\b[^.?!]{0,20}\bdeductible/i, 'You only owe your deductible.'],
  ['insurance pays the rest', /insur(ance|er)( company)? (pays|covers|will pay|will cover)\b|before insurance covers/i, 'Homeowner pays $5k, insurance pays $15k.'],
  ['damage is covered', /(hail|wind|storm) damage[^.?!]{0,12}\bcovered\b|cover(s)? (hail|wind|storm) damage/i, 'Most policies cover hail damage 100%.'],
  ['meant to cover', /insurance is (meant|supposed) to cover|insurance (may|might|often) (cover|pay)/i, 'Exactly what homeowners insurance is meant to cover.'],
  ['approval promised', /(usually|will (be|get)|gets?) approved|supplement approved|carrier owes/i, 'Photos + explanation = supplement approved.'],
  ['filing deadline or push', /file (a |the |your )?claim within|file sooner|1-year window|encourage you to file|help you file/i, 'File a claim within 30 days.'],
  ['matching argued', /\bmatching (law|rule|statute|requirement)/i, 'Ohio has a matching rule.'],
];
// "I can't tell you what your insurance will pay", "whether the insurer pays for it is
// the insurer's call" and "When the insurer pays less" promise nothing: that clause is
// taken out before the scan, and the control below shows a real promise still trips.
const NEUTRAL = /\b(what|whether|when|if)\s+(the |your |an |their )?(insurance|insurer)( company)?( will)? (pays?|covers?)( less)?/gi;
const hits = (t) => { const u = t.replace(NEUTRAL, ' '); return BAD.filter(([, re]) => re.test(u)).map(([n, re]) => n + ': "' + u.match(re)[0] + '"'); };
ok('control: a promise next to a neutral clause still trips', hits("I can't tell you what your insurance will pay, but insurance covers hail.").length === 1);
for (const [name, re, sample] of BAD) ok('control: the scan catches "' + name + '"', re.test(sample));
for (const [n, t] of [['PRE', PRE], ['PRICE', PRICE], ['SHORT', SHORT], ['SUPP', supp('Acme')]]) ok('control: the ' + n + ' line passes the scan', hits(t).length === 0, hits(t).join());

function load(file) {
  const window = {};
  vm.runInNewContext(read(file), { window, console: { log() {}, warn() {}, error() {} } });
  return window;
}
const strip = (h) => String(h).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&#39;|&rsquo;|’/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ');

// ── 1. Academy ──────────────────────────────────────────────────────────
console.log('\nAcademy');
{
  // What a lesson teaches: its text and its RIGHT answers. A wrong option may quote the bad line.
  const courses = load('academy-courses.js')._academyCourses;
  const lessons = [];
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    if (typeof o.content === 'string' && o.id) lessons.push(o);
    Object.values(o).forEach(walk);
  })(courses);
  ok('the courses load', lessons.length > 20, String(lessons.length));
  const bad = [];
  let quizOk = true;
  for (const l of lessons) {
    const qs = (l.quiz && l.quiz.questions) || [];
    const taught = [l.title, l.content].concat(qs.map((q) => q.options[q.correct] + ' ' + q.explanation)).map(strip);
    taught.forEach((t) => hits(t).forEach((h) => bad.push(l.id + ' ' + h)));
    qs.forEach((q) => { if (!(q.options.length >= 2 && q.correct >= 0 && q.correct < q.options.length && q.explanation)) quizOk = false; });
  }
  ok('no lesson teaches a payout, coverage or filing promise', bad.length === 0, bad.join('\n      '));
  ok('every quiz still has a right answer', quizOk);
  const all = strip(lessons.map((l) => l.content).join(' '));
  ok('the lessons teach the four lines word for word', [PRE, PRICE, SHORT, supp('[company]')].every((t) => all.includes(t)));

  const tree = load('academy-insurance-tree-data.js');
  const raw = JSON.stringify(tree);
  const nodes = [];
  (function walk(o) { if (!o || typeof o !== 'object') return; if (typeof o.content === 'string') nodes.push(o); Object.values(o).forEach(walk); })(tree);
  ok('the claim path loads', nodes.length > 30, String(nodes.length));
  const tbad = [];
  for (const n of nodes) {
    // commonMistakes name the bad line on purpose, as does a sentence that says never.
    const taught = [n.title, n.content].concat(n.checklist || [], n.proTips || []).map((x) => strip(typeof x === 'string' ? x : JSON.stringify(x)));
    taught.forEach((t) => t.split(/(?<=[.?!])\s+/).filter((s) => !/\b(never|don't|do not|not your job|can't)\b/i.test(s))
      .forEach((s) => hits(s).forEach((h) => tbad.push((n.id || n.title) + ' ' + h))));
  }
  ok('no step on the claim path teaches one either', tbad.length === 0, tbad.join('\n      '));
  const t = strip(JSON.parse('"' + raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"')).replace(/\\"/g, '"');
  ok('the claim path uses the four lines word for word', [PRE, PRICE, SHORT, supp('[company]')].every((x) => t.includes(x)),
    [PRE, PRICE, SHORT, supp('[company]')].filter((x) => !t.includes(x)).join(' | '));
}

// ── 2. Door scripts, call replies, job notes, email ─────────────────────
console.log('\nScripts and notes');
{
  const fn = sliceFn(read('storm-center.js'), 'generateTalkingPoints');
  const say = (zone) => vm.runInNewContext('function _stormCompany(){return "Acme Roofing";}\n' + fn + '\ngenerateTalkingPoints(' + JSON.stringify(zone) + ')', {});
  const pts = say({ hailSize: 1.5 }).concat(say({ windSpeed: 70 }), say({}));
  ok('door scripts promise nothing about insurance', pts.every((p) => hits(p.text).length === 0), JSON.stringify(pts.map((p) => hits(p.text))));
  ok('the insurance line at the door is the set wording', pts.filter((p) => p.type === 'insurance').length === 3 && pts.filter((p) => p.type === 'insurance').every((p) => p.text === PRE));

  const win = { ScriptLoader: {}, auth: {} };
  vm.runInNewContext(read('call-brief-ui.js'), { window: win, document: { addEventListener() {}, createElement: () => ({}) }, console, setTimeout, Date });
  const CB = Object.values(win).find((v) => v && v.PLAYBOOK);
  ok('the call reply about insurance is the set wording', !!CB && CB.PLAYBOOK.insurance === PRICE, CB && CB.PLAYBOOK.insurance);

  const jw = load('job-templates-data.js');
  const jobs = Object.values(jw).find(Array.isArray) || [];
  const jbad = jobs.filter((x) => hits(x.description + ' ' + x.scopeNotes).length || /insurance (often|usually|always|claims almost)|carrier owes|become insurance claims/i.test(x.scopeNotes)).map((x) => x.id);
  ok('job notes promise nothing about insurance', jobs.length > 100 && jbad.length === 0, jobs.length + ' ' + jbad.join());
  ok('the storm email does not say what insurance is for', !/meant to cover|homeowners insurance/i.test(fs.readFileSync(path.join(ROOT, 'functions', 'storm-report-email.js'), 'utf8')));
  ok('the customer portal does not offer to say what insurance covers', !/what insurance covers/i.test(read('portal.js')));
  ok('an estimate export does not say the adjuster covers the tax', !/covered by adjuster/i.test(read('estimates.js')));
}

// ── 3. Paper ────────────────────────────────────────────────────────────
console.log('\nPaper');
{
  function env(legalName) {
    const win = { _brand: () => ({ legalName, colors: {}, contact: { mailingAddress: '1 Test Rd, Cincinnati, OH 45202' } }), _userClaims: {} };
    win.window = win;
    const el = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} } });
    const sb = { window: win, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON, Intl,
      document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: el, head: el(), body: el() } };
    vm.createContext(sb);
    ['ky-insurance-law.js', 'deposit-rule.js', 'estimate-config.js', 'tenant-rules.js', 'document-generator.js',
      'document-generator-templates.js', 'document-generator-library.js', 'doc-preflight.js'].forEach((f) => vm.runInContext(read(f), sb, { filename: f }));
    return win;
  }
  const win = env('No Big Deal Home Solutions');
  const DG = win.NBDDocGen;
  const lead = { homeownerName: 'Dana Whitfield', firstName: 'Dana', address: '902 Ridge Rd, Cincinnati, OH 45230', jobType: 'insurance', scopeOfWork: 'Replace the roof.' };
  const FILE = /call your insurance|report the damage|contact your insurance company to file|file your claim|file a claim/i;

  const pre = strip(DG.renderInsuranceNextSteps(Object.assign({}, lead)));
  ok('next-steps letter, no claim yet: the set wording', pre.includes(PRE), pre.slice(0, 900));
  ok('…and nothing asks for a claim to be filed', !FILE.test(pre) && !/adjuster/i.test(pre.replace(/public adjuster/g, '')), (pre.match(FILE) || [''])[0]);
  ok('…still not a public adjuster, and the deductible is the homeowner\'s', /not a public adjuster/.test(pre) && /never offer to pay, waive or rebate/.test(pre));
  const post = strip(DG.renderInsuranceNextSteps(Object.assign({ claimNumber: 'C-1', insCarrier: 'Erie' }, lead)));
  ok('next-steps letter, claim submitted: the claim version, no filing push', /adjuster/.test(post) && !post.includes(PRE) && !FILE.test(post));

  const guide = strip(DG.renderClaimGuide({ insCarrier: 'Erie', claimNumber: 'C-778' }));
  ok('claim guide says it is for after a claim, prints the claim number', /after you have submitted a claim/.test(guide) && guide.includes('C-778'));
  ok('…does not tell anyone to file or what insurance pays', !FILE.test(guide) && hits(guide).length === 0, hits(guide).join());
  ok('…answers a low insurer estimate with the set wording, and the homeowner decides what goes to the insurer', guide.includes(SHORT + ' You decide what to send your insurer.'));

  const s = { homeownerName: 'Dana Whitfield', address: 'x', claimNumber: 'C-1', supplementItems: [], originalApproved: '100' };
  ok('supplement request opens with the set line', strip(DG.renderSupplementRequest(s)).includes(supp('No Big Deal Home Solutions')));
  const EST = {};
  const sup = vm.createContext({ window: EST, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout });
  ['claim-wording-filter.js', 'estimate-supplement.js'].forEach((f) => vm.runInContext(read(f), sup, { filename: f }));
  const letter = strip(EST.EstimateSupplement.formatSupplementLetter({
    id: 's1', version: 1, createdAt: '2026-10-18T12:00:00.000Z', parentEstimateId: 'e1', reason: 'Rotted decking.', originalTotal: 14000, supplementTotal: 320, newGrandTotal: 14320, deltaPct: 2,
    supplementMaterial: 200, supplementLabor: 120, supplementOverhead: 0, supplementProfit: 0,
    addedItems: [{ code: 'RFG-DECK', name: 'Replace rotted decking', quantity: 4, unit: 'SH', materialCostPerUnit: 50, laborCostPerUnit: 30, lineTotal: 320, justification: 'Soft underfoot.' }], modifiedItems: [],
  }, { company: { name: 'Acme Roofing' }, customer: { name: 'Pat', address: '1 Main St' }, claim: { carrier: 'Erie', number: 'C-1' } }).html);
  ok('the supplement letter opens with the set line, in the tenant\'s own name', letter.includes(supp('Acme Roofing')), letter.slice(0, 900));
  ok('…and asks for no approval', !/request approval/i.test(letter));

  const fields = win.DocPreflight.schemaFor('claim_guide').sections.reduce((a, x) => a.concat(x.fields || []), []);
  const cn = fields.find((f) => f.key === 'claimNumber');
  ok('the claim guide cannot be made without the homeowner\'s claim number', !!cn && cn.required === true, JSON.stringify(cn));
  ok('…and the job page asks for the claim first', /claim_guide:\s+\{ needs: \['claim'\]/.test(read('customer-tasks-ui.js')));

  const dash = parseTags(fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'dashboard.html'), 'utf8'));
  const cat = (n) => dash.$('.tl-category[data-cat="' + n + '"]');
  const kinds = (n) => cat(n).$$('.tl-doc-row').map((x) => x.attr('data-target'));
  ok('no leave-behind packet holds a claim paper', kinds('leave_behind').length > 0 && !kinds('leave_behind').some((k) => /claim|insurance_next/.test(k)), kinds('leave_behind').join());
  ok('the claim guide sits with the insurance papers', kinds('insurance').includes('claim_guide'));
  ['insurance', 'leave_behind'].forEach((n) => {
    const head = parseInt(cat(n).$('.tl-cat-count').text, 10);
    const chip = Number(dash.$('.tl-filter-btn[data-arg="' + n + '"]').$('.tl-filter-count').text);
    ok(n + ': the counts agree with the rows', head === kinds(n).length && chip === head, head + '/' + chip + '/' + kinds(n).length);
  });
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
