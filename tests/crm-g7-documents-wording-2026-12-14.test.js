/**
 * tests/crm-g7-documents-wording-2026-12-14.test.js — CRM master fix, group 7
 * (CRM-048..069): document output and customer-facing wording.
 *
 *   1  Photos print as numbered, dated, captioned figures; empty sections drop
 *      out; no helper text or "Click to add photo" boxes (CRM-048/049/050/052)
 *   2  Page X of Y on the docgen, engine, photo fallback, estimate export and
 *      measurement report print paths (CRM-051/053/056/058)
 *   3  Legal entity name on money and claim paper when set, brand otherwise;
 *      NBD stays byte-identical with the field blank (CRM-060)
 *   4  Signer labels: no made-up "Certified" titles (CRM-065)
 *   5  Optional claim blocks are empty by default and print only what is typed
 *      (CRM-057); engine Unit/Code columns and Price wording (CRM-056/059)
 *   6  Banned-word scan of every rendered document's visible text, with an
 *      explicit allowlist (pending counsel / attorney / Joe), plus the
 *      customer-print catalog and job-template strings (CRM-062/063/067)
 *   7  The committed rendered "after" files pass the same scan
 *   8  Lincoln's Dec 14 review: the 8 wording fixes, "timelines vary by
 *      insurer", no "5-Star Service", and the job-template rep notes
 *      (scopeNotes: "GAF Certified" / "TAMKO Team certified") never reach
 *      customer output
 *   9  Joe's Dec 14 15:19 decisions: the intro tagline "We handle the roofing
 *      work …", and info@ as NBD's contact on customer documents, PDFs and
 *      customer email (Zelle, From: senders and internal alerts stay jd@ and
 *      are not pinned here)
 *  10  Lincoln's second look (Dec 14): the cash-estimate email sentence, the
 *      Company Profile services / value props (no storm-claim wording), and
 *      the referral card with no reward lines
 *
 * Fake data only. Run: node tests/crm-g7-documents-wording-2026-12-14.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { renderAll, visibleText, docGenWindow } = require('./lib/crm-g7-render.js');
const K = require('./lib/src-kit.js');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + String(detail).slice(0, 400) : '')); }
}
function section(t) { console.log('\n' + t); }

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const R = renderAll(ROOT);
const T = {}; Object.keys(R).forEach((k) => { T[k] = visibleText(R[k]); });

section('0. Every document renders (positive control)');
Object.keys(R).forEach((k) => ok(k + ' renders', R[k].length > 800 && !/RENDER_ERROR/.test(R[k]), R[k].slice(0, 160)));

section('1. Photos: numbered, dated, captioned; empty sections drop out');
{
  const s = T['supplement-request'];
  ok('supplement request prints Photo 1 with its capture date and caption', /Photo 1 · Taken Oct 4, 2026 Supplement slope, creased shingles/.test(s), s.slice(-900));
  ok('an upload-only photo says "Uploaded", not a capture date (CRM-052)', /Photo 2 · Uploaded Oct 6, 2026/.test(s));
  ok('the supplement request embeds the real image', /<img src="data:image\/svg\+xml/.test(R['supplement-request']));
  ok('no photos → no Photo Evidence section on the supplement request', !/Photo Evidence/.test(T['supplement-request-no-photos']));
  const ba = T['before-after-report'];
  ok('before/after numbers continuously: after photos start at 3', /Photo 1 · Taken/.test(ba) && /Photo 3 · Taken/.test(ba) && /Photo 4 · Uploaded/.test(ba), ba.slice(0, 1200));
  ok('before/after carries no rep helper text', !/Add captions/i.test(ba) && !/Click to add photo/i.test(R['before-after-report']));
  ok('empty before/after says so instead of drawing empty boxes', /No before photos were included/.test(T['before-after-report-empty']) && !/Click to add photo/.test(R['before-after-report-empty']));
  const ho = T['inspection-homeowner'];
  ok('homeowner report photos carry number, date and caption', /Photo 1 · Taken Oct 4, 2026 Roof slope, creased shingles/.test(ho), ho.slice(0, 600));
  ok('insurance report prints Photographic Evidence with numbered photos', /Photographic Evidence Photo 1 · Taken/.test(T['inspection-insurance']));
  ok('no photos → no Photographic Evidence section', !/Photographic Evidence/.test(T['inspection-insurance-legal-name']));
  ok('no empty "Photo" placeholder boxes in any docgen report', !/class="photo-zone">Photo</.test(R['inspection-insurance-legal-name'] + R['inspection-homeowner']));
  ok('certificate of completion without photos has no photo section', !/Walk-Through Photos|Final Inspection Photos/.test(T['certificate-of-completion']));
}

section('2. Page X of Y on the print paths');
{
  ok('docgen print CSS numbers pages', /@bottom-right\s*\{\s*content:\s*"Page " counter\(page\) " of " counter\(pages\)/.test(R['inspection-homeowner']));
  ok('engine report stamps Page 1 of N on every page', /Page 1 of 5/.test(T['engine-full-report']) && /Page 5 of 5/.test(T['engine-full-report']), T['engine-full-report'].slice(0, 200));
  // photo report fallback, estimate export, measurement report: print CSS lives in a DOM-bound builder
  for (const [what, rel] of [['photo report fallback', 'docs/pro/js/photo-report.js'], ['estimate export', 'docs/pro/js/estimates.js'], ['measurement report', 'docs/pro/js/maps-routing.js']]) {
    ok(what + ' numbers pages', /counter\(pages\)/.test(read(rel)));
  }
}

section('3. Legal entity name on money and claim paper (CRM-060)');
{
  const footerBrand = (h) => { const m = String(h).match(/<span class="footer-brand">([^<]*)<\/span>/); return m ? m[1] : ''; };
  ok('blank entity name → invoice footer keeps the brand name (NBD byte-identical)', footerBrand(R['invoice']) === 'No Big Deal Home Solutions', footerBrand(R['invoice']));
  ok('entity name set → invoice footer prints it', footerBrand(R['invoice-legal-name']) === 'No Big Deal Solutions LLC', footerBrand(R['invoice-legal-name']));
  ok('entity name set → checks are payable to it', /payable to <strong>No Big Deal Solutions LLC<\/strong>/.test(R['invoice-legal-name']));
  ok('entity name set → supplement request footer prints it', footerBrand(R['supplement-request-legal-name']) === 'No Big Deal Solutions LLC');
  ok('blank entity name → supplement request footer keeps the brand', footerBrand(R['supplement-request']) === 'No Big Deal Home Solutions');
  ok('the letterhead (sign-off identity) stays the brand', /letterhead-name">No Big Deal Home Solutions</.test(R['invoice-legal-name']));
  ok('lien waiver footer asks for the legal name', /T\.footer\('Lien Waiver No\. ' \+ docNumber, true\)/.test(read('docs/pro/js/document-generator-library.js')));
}

section('4. Signer labels (CRM-065)');
{
  const all = Object.keys(T).map((k) => T[k]).join(' ');
  ok('no "Certified NBD" signer anywhere in the rendered documents', !/Certified NBD/i.test(all));
  ok('homeowner report signer is "Checked by"', /Checked by/.test(T['inspection-homeowner']));
  ok('insurance report signer is "Prepared by"', /Prepared by/.test(T['inspection-insurance']));
  const src = read('docs/pro/js/document-generator.js');
  ok('the made-up Certified labels map to Authorized NBD Representative', /'Certified NBD Inspector' \|\| s0 === 'Certified NBD Damage Assessor'\) \? 'Authorized NBD Representative'/.test(src));
}

section('5. Optional claim blocks; engine Unit/Code/Price');
{
  ok('a typed compatibility note prints under "Compatibility, Availability and Repairability"', /Compatibility, Availability and Repairability Compatibility: Replacement shingles are not compatible/.test(T['supplement-request']));
  ok('no "Why Repair Is Not Enough" heading (spec v2 CRM-057)', !/Why Repair Is Not Enough/.test(Object.values(T).join(' ')));
  ok('a typed homeowner statement prints', /Homeowner Statement The leak started after the September storm/.test(T['supplement-request']));
  ok('untyped blocks print nothing', !/Compatibility, Availability and Repairability|Homeowner Statement|Policy Duties/.test(T['supplement-request-no-photos']));
  ok('insurance report prints the availability justification it was given', /Availability: The existing shingle line is discontinued/.test(T['inspection-insurance']));
  ok('engine scope table has Unit and Code columns when rows carry them', /Unit Code Qty Price Replace ridge cap LF RFG RIDG 30 \$450/.test(T['engine-full-report']), T['engine-full-report'].slice(900, 1300));
  ok('engine says "Estimated total price", not "scope value" / "Cost"', /Estimated total price/.test(T['engine-full-report']) && !/scope value|\bCost\b/.test(T['engine-full-report']));
  ok('engine supplement has Code and Unit columns', /Description Code Unit Reason Qty/.test(T['engine-supplement']));
  const pf = read('docs/pro/js/doc-preflight.js');
  ok('pre-flight optional fields start empty (no pre-filled policy text)', /key: 'justCompatibility'[^}]*source: 'literal:'/.test(pf) && /key: 'policyDuties'[^}]*source: 'literal:'/.test(pf));
}

section('6. Banned-word scan of the rendered documents');
// Text that may still print, each for a stated reason. Removed before the
// scan so anything else trips it.
const ALLOW = [
  // Pending counsel (CRM-067: list the "insured" phrase only).
  /Fully Insured/g, /\bqualified, insured roofer\b/g,
  // (2026-12-14, Lincoln's review: the attestation / acceptance / disclaimer
  // sentences that were allowlisted here now use roof-check wording, so they
  // are scanned like everything else; section 8 pins the new text.)
  // Pending Joe (CRM-065): exact manufacturer program names.
  /GAF Certified/g, /Certified by American Operator/g,
];
const BANNED = [
  ['inspection wording', /\binspect(?:ion|ions|or|ors|ed|ing)?\b/i],
  ['assessment wording', /\bassess(?:ment|ments|or|ors)\b/i],
  ['matching wording', /\bmatch(?:ing|ed|es)?\b|color[- ]match/i],
  ['"Licensed"', /\blicensed\b/i],
  ['"Certified"', /\bcertified\b/i],
  ['d/b/a', /d\/b\/a|doing business as/i],
  ['$X/mo', /\$\s?[\d,]+(?:\.\d+)?\s*\/\s*mo\b/i],
];
const MARKETING = ['company-intro', 'door-hanger', 'neighborhood-mailer'];
const MARKETING_BANNED = /\b(storms?|insurance|insurer|claims?|adjusters?|hail)\b/i;
function scan(name, text) {
  let t = text;
  ALLOW.forEach((rx) => { t = t.replace(rx, ' '); });
  const hits = [];
  BANNED.forEach(([label, rx]) => { const m = t.match(rx); if (m) hits.push(label + ': "' + t.slice(Math.max(0, m.index - 40), m.index + 40) + '"'); });
  if (MARKETING.indexOf(name) >= 0) { const m = t.match(MARKETING_BANNED); if (m) hits.push('storm/claim wording in marketing: "' + t.slice(Math.max(0, m.index - 40), m.index + 40) + '"'); }
  return hits;
}
Object.keys(T).forEach((k) => { const h = scan(k, T[k]); ok(k + ': no banned wording', h.length === 0, h.join(' || ')); });
ok('the scan can fail (negative control)', scan('door-hanger', 'Free roof inspection after the storm').length === 2);

section('6b. Customer-print catalog and job-template strings');
{
  const w = {}; w.window = w;
  const sb = { window: w, console: { log() {}, warn() {} } };
  vm.createContext(sb);
  vm.runInContext(read('docs/pro/js/estimate-catalog-xactimate.js'), sb);
  vm.runInContext(read('docs/pro/js/job-templates-data.js'), sb);
  // Interior texture, paint and mortar colour matching is the service itself, not a roofing claim.
  const NON_ROOF = /texture|drywall|ceiling|paint|tint|mortar|sealant and touch-up/i;
  const RX = /\bmatch(?:ing|ed|es)?\b|color[- ]match/i;
  const bad = [];
  (w.NBD_XACT_CATALOG.items || []).forEach((i) => { if (i.reason && RX.test(i.reason) && !NON_ROOF.test(i.reason)) bad.push(i.code + ' reason: ' + i.reason); });
  (w.NBD_JOB_TEMPLATES || []).forEach((t) => { if (t.description && RX.test(t.description) && !NON_ROOF.test(t.description)) bad.push(t.id + ' description: ' + t.description.slice(0, 120)); });
  ok('no catalog reason or job-template description says matching', bad.length === 0, bad.join(' || '));
  ok('catalog positive control: reasons loaded', (w.NBD_XACT_CATALOG.items || []).filter((i) => i.reason).length > 100);
}

section('7. The committed rendered "after" files pass the same scan');
{
  const dir = path.join(ROOT, 'documentation/qa/crm-master-fix-2026-12-14/rendered');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.after\.html$/.test(f)) : [];
  ok('rendered after files are committed', files.length >= 10, String(files.length));
  files.forEach((f) => {
    const name = f.replace(/\.after\.html$/, '');
    const h = scan(name, visibleText(fs.readFileSync(path.join(dir, f), 'utf8')));
    ok('rendered/' + f + ': no banned wording', h.length === 0, h.join(' || '));
  });
}

section('8. Lincoln\'s Dec 14 review: wording fixes, timelines, rep notes');
{
  const all = Object.keys(T).map((k) => T[k]).join(' ');
  // 1. engine disclaimer
  const eng = T['engine-full-report'];
  ok('#1 engine disclaimer says "This roof condition report"', /This roof condition report is based on visual observation only/.test(eng), eng.slice(-700));
  ok('#1 engine disclaimer says "those of the preparer"', /Opinions expressed are those of the preparer/.test(eng));
  ok('#1 no "This inspection report" / "those of the inspector" anywhere', !/This inspection report|those of the inspector/i.test(all));
  // 2. insurance report certification (pending counsel review)
  ok('#2 insurance report certification is Joe\'s sentence, word for word',
    T['inspection-insurance'].includes('I certify that I personally checked the roof and documented the conditions in this report, and that the measurements and repair estimates are accurate to the best of my knowledge and belief.'));
  ok('#2 the old "personally inspected the subject property" sentence is gone', !/personally inspected/i.test(all));
  // 3. certificate of completion
  ok('#3 certificate of completion says "I have walked through the finished project"', /I have walked through the finished project/.test(T['certificate-of-completion']));
  ok('#3 no "I have inspected the finished project"', !/I have inspected/i.test(all));
  // 4 + "5-Star Service": value props, both the docgen fallback and the Company Profile defaults NBD prints
  const WARRANTY = "Written labor warranty by package, plus the shingle manufacturer's limited warranty for the package you choose. Terms are on your estimate.";
  const intro = T['company-intro'];
  ok('#4 company intro (docgen fallback) prints the new warranty sentence', intro.includes(WARRANTY), intro.slice(0, 1500));
  {
    const w = {}; w.window = w;
    const sb = { window: w, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON,
      document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; } },
      localStorage: { getItem() { return null; }, setItem() {} } };
    vm.createContext(sb);
    vm.runInContext(read('docs/pro/js/company-profile.js'), sb, { filename: 'company-profile.js' });
    const vp = ((w.NBD_COMPANY_PROFILE_DEFAULTS || {}).valueProps) || [];
    const vpText = JSON.stringify(vp);
    ok('#4 Company Profile default value props carry the new warranty sentence', vp.some((v) => v.desc === WARRANTY), vpText);
    ok('#4 Company Profile default value props: no NBD Pledge, no "up to 20 years", no 5-Star Service', vp.length >= 2 && !/NBD Pledge|up to 20 years|5-Star/i.test(vpText), vpText);
    // NBD's real intro reads this Company Profile copy (tenantCp), not the docgen fallback.
  }
  ok('#4 no "NBD Pledge" or "labor warranty up to 20 years" in any rendered document', !/NBD Pledge|labor warranty up to 20 years/i.test(all));
  ok('"5-Star Service" is gone from every rendered document', !/5-Star Service/i.test(all));
  // 5. claim guide
  const cg = T['claim-guide'];
  const AT_HOME = 'If you ask us to, we can be at the home to point out the damage we documented.';
  // Lincoln J-049 (2026-12-22): step 4 now opens "After you have filed, if you ask us to, ..."
  ok('#5 claim guide "What to Expect" says "' + AT_HOME + '" and step 4 says it after "After you have filed,"', cg.split(AT_HOME).length - 1 === 1 && cg.includes('After you have filed, if you ask us to, we can be at the home to point out the damage we documented.'), cg.slice(0, 1800));
  ok('#5 step 4 says the adjuster will "look at the damage"', /send an adjuster to look at the damage/.test(cg));
  ok('#5 no "meet the adjuster on-site", "walk the adjuster through" or "assess the damage"', !/meet the adjuster on-site|walk the adjuster|assess the damage/i.test(all));
  // timelines
  ok('timelines: the claim guide says "timelines vary by insurer" (timeline box, notes and FAQ)', (cg.match(/timelines vary by insurer/gi) || []).length === 3, (cg.match(/.{0,60}timelines vary by insurer.{0,20}/gi) || []).join(' || '));
  ok('timelines: no 48-72 hrs / 30-60 days / 1-2 weeks in any rendered document', !/48\s*[-–]\s*72|30\s*[-–]\s*60 days|1\s*[-–]\s*2 weeks/i.test(all));
  {
    // The claim guide pre-flight fields, read off the live DocPreflight schema.
    const pw = docGenWindow(ROOT);
    const fields = [];
    ((pw.DocPreflight.DOC_SCHEMAS.claim_guide || {}).sections || []).forEach((sec) => (sec.fields || []).forEach((f) => fields.push(f)));
    const src = (k) => { const f = fields.find((x) => x.key === k); return f ? f.source : null; };
    ok('timelines: the pre-flight defaults match the claim guide fallbacks',
      src('timeline') === 'literal:Timelines vary by insurer'
      && src('guideNotes') === 'literal:Adjuster will contact you after you file; timelines vary by insurer. ' + AT_HOME, JSON.stringify([src('timeline'), src('guideNotes')]));
  }
  // 6. referral rewards line
  ok('#6 neighborhood mailer and referral card: no "Earn rewards for every referral"', !/Earn rewards/i.test(T['neighborhood-mailer'] + T['referral-card']) && /neighbor referral program/.test(T['neighborhood-mailer']));
  // 7. classic estimate export badge
  {
    // The real exportEstimate, sliced out and run; the viewer stub catches the HTML.
    let opened = null;
    const ctx = { console: { log() {}, warn() {}, error() {} }, Date, Math, JSON, Promise,
      estData: { grandTotal: 1234.5, addr: '1 Test St', rows: [{ code: 'RFG 240', desc: 'Shingles', qty: '18 SQ', rate: '$300.00', total: 5400 }] },
      getLineItems: () => [], tierLabel: () => 'Better', selectedTier: 'better', showToast() {} };
    ctx.window = ctx; ctx._leads = []; ctx.NBDDocViewer = { open: (o) => { opened = o; } };
    vm.createContext(ctx);
    vm.runInContext(K.sliceFn(K.read('docs/pro/js/estimates.js'), 'exportEstimate') + '\n;exportEstimate();', ctx);
    const html = opened ? opened.html : '';
    const badge = K.parseTags(html).$('.badge');
    const badgeText = badge ? visibleText(html.slice(badge.start, html.indexOf('</div>', badge.start))).trim() : '';
    ok('#7 classic estimate export badge reads "Roofing & Exteriors"', badgeText === 'Roofing & Exteriors', badgeText);
    ok('#7 the export prints no "Insurance Restoration"', html.length > 500 && !/Insurance Restoration/i.test(visibleText(html)));
  }
  // 8. GAF System Plus catalog line
  {
    const w = {}; w.window = w;
    const sb = { window: w, console: { log() {}, warn() {} } };
    vm.createContext(sb);
    vm.runInContext(read('docs/pro/js/estimate-catalog-xactimate.js'), sb);
    const txt = JSON.stringify((w.NBD_XACT_CATALOG.items || []).map((i) => [i.desc, i.reason]));
    // Joe 2026-12-14 ("Keep GAF Certified", spec v2 Rule 10): the protected
    // GAF Certified wording stays; this overrides Lincoln's fix 8.
    ok('#8 catalog keeps "GAF Certified contractor" (desc and reason)', (txt.match(/GAF Certified contractor/g) || []).length >= 2);
    ok('#8 no catalog desc or reason says "GAF-registered contractor"', !/GAF-registered contractor/.test(txt));
  }
  // Rep notes: job-template scopeNotes ("we are GAF Certified", "We are TAMKO
  // Team certified") are rep-internal. Their only readers are the rep build
  // screen and the template editor in job-templates-ui.js. Below, the real
  // customer proposal preview and the real estimate payload (what Create
  // estimate saves) run with a sentinel in scopeNotes.
  {
    const SENT = 'REP-ONLY-NOTE-7731';
    const ui = K.read('docs/pro/js/job-templates-ui.js');
    const tpl = { id: 'T1', name: 'Test template', category: 'roof_replacement', description: 'Customer scope text.', scopeNotes: SENT + ' we are GAF Certified', items: [], durationHint: '1 day' };
    const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const ctx = { console: { log() {}, warn() {}, error() {} }, Date, Math, JSON, esc,
      state: { selected: ['T1'], choices: {}, collapsed: {}, upg: { picks: {}, declined: {} }, tier: 'better', jobMode: 'retail', leadId: null, creating: false, createErr: '' },
      getTpl: (id) => (id === 'T1' ? tpl : null), catColor: () => '#000', catIcon: () => '', renderItemRow: () => '',
      readTotals: () => null, readLines: () => [], lineQty: () => 0, lineRetailTotal: () => 0, lineRetailPerUnit: () => 0, isCostUnset: () => false,
      memberDiscountPreview: () => null, money: (n) => '$' + n, signedMoney: (n) => '$' + n, totalsAdjustmentRow: () => '', warrantySentence: () => '',
      brandColors: () => ({ primary: '#000', accent: '#000' }), brandLogo: () => '', companyName: () => 'Test Co', paperLogo: () => '', ensurePaperFonts: () => {}, tiersApplyNow: () => false, TIER_LABELS: {}, defaultEstimateName: () => 'Test' };
    vm.createContext(ctx);
    // main's renderPreview also calls the helpers sliced below. Their two file-level
    // regexes only touch line units and warranty text, and this preview has no lines
    // and no warranty sentence, so plain stand-ins are enough here.
    ctx.HOURLY_UNIT_RE = /^(hr|hrs|hour|hours)$/i; ctx.WARRANTY_YEARS_RE = /$^/g; ctx.window = {}; ctx.engine = () => null;
    vm.runInContext(['renderTplSection', 'renderPreview', 'paperRows', 'isHourlyLine', 'customerLineName', 'warrantyNoYears', 'tiedLead', 'leadDisplayName'].map((n) => K.sliceFn(ui, n)).join('\n'), ctx);
    const build = visibleText(ctx.renderTplSection('T1'));
    const preview = visibleText(ctx.renderPreview(null, null));
    ok('rep notes: positive control: the rep build screen shows the template\'s scopeNotes', build.includes(SENT), build.slice(0, 200));
    ok('rep notes: the customer proposal preview prints the description, never scopeNotes', preview.includes('Customer scope text.') && !preview.includes(SENT), preview.slice(0, 300));

    // The estimate payload, from the real engine stack (as tests/job-templates.test.js boots it).
    const w = {}; w.window = w;
    const ls = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
    w.localStorage = ls;
    const sb = { window: w, localStorage: ls, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
      document: { createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, addEventListener() {}, setAttribute() {} }),
        addEventListener() {}, removeEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
      navigator: {}, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON };
    vm.createContext(sb);
    const STACK = ['estimate-config.js', 'product-data.js', 'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js',
      'estimate-catalog-xactimate.js', 'estimate-logic-engine.js', 'job-templates-data.js', 'job-templates.js'];
    const withNotes = [];
    STACK.forEach((f) => {
      if (f === 'job-templates.js') {
        (w.NBD_JOB_TEMPLATES || []).forEach((t) => {
          if (/GAF Certified|TAMKO Team certified/.test(t.scopeNotes || '')) { withNotes.push(t.id); t.scopeNotes = SENT + ' ' + t.scopeNotes; }
        });
      }
      vm.runInContext(read('docs/pro/js/' + f), sb, { filename: f });
    });
    ok('rep notes: positive control: three or more templates carry the "GAF Certified" / "TAMKO Team certified" notes', withNotes.length >= 3, withNotes.join(', '));
    const JT = w.JobTemplates;
    const leaks = [];
    let rows = 0;
    withNotes.forEach((id) => {
      const res = JT.resolveSelection([{ templateId: id }], { tier: 'better' });
      const payload = JT.buildEstimatePayload(res, { name: 'Harness', customer: { name: 'Test Customer', address: '1 Test St' } });
      rows += ((payload && (payload.rows || payload.lineItems)) || []).length;
      const txt = JSON.stringify(payload);
      if (txt.indexOf(SENT) >= 0 || /TAMKO Team certified|we are GAF Certified/i.test(txt)) leaks.push(id);
    });
    ok('rep notes: the estimate payload Create estimate saves carries none of them', withNotes.length > 0 && rows > 0 && leaks.length === 0, 'rows=' + rows + ' leaks=' + leaks.join(', '));
    ok('rep notes: no customer-facing template description says "certified"', !(w.NBD_JOB_TEMPLATES || []).some((t) => /certified/i.test(t.description || '')));
    ok('rep notes: none of them appear in any rendered document', !/TAMKO Team certified|we are GAF Certified/i.test(all));
  }
}

section('9. Joe\'s Dec 14 15:19 decisions: intro tagline; info@ is NBD\'s contact on customer paper');
{
  const intro = T['company-intro'];
  ok('tagline: the company intro says "We handle the roofing work from the first roof check to the final nail"',
    intro.includes("We handle the roofing work from the first roof check to the final nail — so you don't have to stress."), intro.slice(0, 900));
  ok('tagline: no "We handle everything" in any rendered document', !/We handle everything/i.test(Object.keys(T).map((k) => T[k]).join(' ')));
  // Every rendered docgen / engine document: NBD's contact is info@, never jd@.
  // (Zelle lines are deliberately out of scope and are not pinned either way.)
  const shown = Object.keys(R).filter((k) => /info@nobigdealwithjoedeal\.com/.test(R[k]));
  ok('contact: the rendered NBD documents show info@ (positive control: 15+ of them)', shown.length >= 15, shown.join(', '));
  ok('contact: no rendered NBD document shows jd@', !Object.keys(R).some((k) => /jd@nobigdealwithjoedeal\.com/.test(R[k])));

  // Server PDF chrome (functions/render-pdf.js NBD_DOC_COMPANY), evaluated from source:
  // render-pdf.js needs firebase-admin, which this sandbox does not install.
  const rp = read('functions/render-pdf.js');
  const at = rp.indexOf('const NBD_DOC_COMPANY = {');
  const open = rp.indexOf('{', at);
  const lit = rp.slice(open, K.matchBrace(rp, open) + 1);
  const co = vm.runInNewContext('(' + lit + ')', {});
  ok('render-pdf NBD chrome: brandContact / footerContact / email are info@',
    co.isNbd === true && co.brandContact === '(859) 420-7382 · info@nobigdealwithjoedeal.com'
    && co.footerContact === '(859) 420-7382 · info@nobigdealwithjoedeal.com · Greater Cincinnati, OH'
    && co.email === 'info@nobigdealwithjoedeal.com', JSON.stringify([co.brandContact, co.footerContact, co.email]));

  // Money paper (invoice / receipt PDFs): the real payload builder.
  const MP = require('../functions/money-paper-logic.js');
  const inv = { invoiceNumber: 'INV-9', total: 100, lineItems: [{ description: 'Gutter repair', qty: 1, unitPrice: 100 }] };
  const ip = MP.invoicePayload(inv, { id: 'L1', name: 'Test Homeowner', address: '1 Test St' }, 'i1', Date.UTC(2026, 11, 14), null);
  ok('money paper: the invoice PDF payload is prepared by Joe at info@', ip && ip.preparedBy && ip.preparedBy.email === 'info@nobigdealwithjoedeal.com', JSON.stringify(ip && ip.preparedBy));

  // CRM email templates (email_system.js): NBD's {companyEmail} is info@; a tenant keeps its own.
  const es = (brand) => {
    const win = { _brand: () => brand, _user: { displayName: 'Riley Rep' } }; win.window = win;
    const sb = { window: win, document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
      console: { log() {}, warn() {}, error() {} }, setTimeout, Date, Promise, JSON };
    vm.createContext(sb);
    vm.runInContext(read('docs/pro/js/email_system.js'), sb, { filename: 'email_system.js' });
    return win.emailSystem.populateTemplate('estimateReady', { customerName: 'Pat' });
  };
  const nbdMail = es(null);
  const oaksMail = es({ legalName: 'Oaks Roofing', contact: { email: 'office@oaks.example', phone: '(513) 555-0100' } });
  ok('email templates: NBD signs with info@, not jd@', /info@nobigdealwithjoedeal\.com/.test(nbdMail.body) && !/jd@/.test(nbdMail.body), nbdMail.body.slice(-160));
  ok('email templates: another company keeps its own email (tenant behaviour unchanged)', /office@oaks\.example/.test(oaksMail.body) && !/nobigdealwithjoedeal/.test(oaksMail.body), oaksMail.body.slice(-160));

  // The prepared-by / letterhead email the client sends to the server PDFs.
  // Each file's real `email:` expression (in its `const preparedBy` block) is
  // cut out and evaluated for NBD and for another tenant: NBD gets info@,
  // the tenant keeps its own brand.contact.email.
  const emailExpr = (f, marker) => {
    const srcEm = read(f);
    const posEm = srcEm.indexOf('email:', srcEm.indexOf(marker));
    return srcEm.slice(posEm + 'email:'.length, srcEm.indexOf('\n', posEm)).trim().replace(/,$/, '');
  };
  const TEN = { email: 'office@oaks.example' };
  [['docs/pro/js/document-generator.js', 'const preparedBy', { _pbNbd: true }, { _pbNbd: false, _pbCo: TEN }],
    ['docs/pro/js/warranty-cert.js', 'const preparedBy', { isNbd: true }, { isNbd: false, _bc: TEN }],
    ['docs/pro/js/photo-report.js', 'const preparedBy', { isNbd: true }, { isNbd: false, _bc: TEN }],
    ['docs/pro/js/inspection-report-engine.js', 'const preparedBy', { isNbd: true }, { isNbd: false, _bc: TEN }],
    ['docs/pro/js/estimate-v2-ui.js', 'const preparedBy', {}, null],
  ].forEach(([f, marker, nbdCtx, tenCtx]) => {
    const exprEm = emailExpr(f, marker);
    const nbdVal = vm.runInNewContext('(' + exprEm + ')', nbdCtx);
    const tenVal = tenCtx ? vm.runInNewContext('(' + exprEm + ')', tenCtx) : 'office@oaks.example';
    ok(f.replace('docs/pro/js/', '') + ': NBD prepared-by email is info@; a tenant keeps its own',
      nbdVal === 'info@nobigdealwithjoedeal.com' && tenVal === 'office@oaks.example', JSON.stringify([nbdVal, tenVal]));
  });
  {
    // warranty-cert.js letterhead line under the brand: the real ${…} expression, evaluated.
    const srcWc = read('docs/pro/js/warranty-cert.js');
    const posWc = srcWc.indexOf("${isNbd ? '(859) 420-7382");
    const exprWc = srcWc.slice(posWc + 2, K.matchBrace(srcWc, posWc + 1));
    const esc = (v) => String(v);
    const nbdLine = vm.runInNewContext('(' + exprWc + ')', { isNbd: true, escCert: esc, _bc: {} });
    const tenLine = vm.runInNewContext('(' + exprWc + ')', { isNbd: false, escCert: esc, _bc: { phone: '(513) 555-0100', email: 'office@oaks.example' } });
    ok('warranty-cert.js letterhead: NBD shows info@; a tenant its own phone and email',
      nbdLine === '(859) 420-7382 · info@nobigdealwithjoedeal.com' && tenLine === '(513) 555-0100 · office@oaks.example', JSON.stringify([nbdLine, tenLine]));
  }

  // Customer / lead email: replies go to info@ (From stays jd@: sender verification).
  const ST = require('../functions/storm-tips-logic.js');
  const GC = require('../functions/guide-copy-logic.js');
  ok('storm tips: reply-to info@, From still jd@', ST.REPLY_TO === 'info@nobigdealwithjoedeal.com' && /jd@nobigdealwithjoedeal\.com/.test(ST.FROM));
  const gHtml = GC.emailHtml({ slug: GC.GUIDE_SLUGS[0], postalAddress: '' }) || '';
  ok('guide copy: reply-to info@, and the visible footer shows it', GC.REPLY_TO === 'info@nobigdealwithjoedeal.com'
    && /info@nobigdealwithjoedeal\.com/.test(gHtml) && !/jd@/.test(gHtml), gHtml.slice(-300));
  // These need firebase deps to require(), so the constant / template is cut
  // out of each file and evaluated.
  const constVal = (f, name) => {
    const srcRt = read(f);
    const posRt = srcRt.indexOf('const ' + name + ' = ');
    return vm.runInNewContext('(' + srcRt.slice(posRt + ('const ' + name + ' = ').length, srcRt.indexOf(';\n', posRt)) + ')', {});
  };
  ['functions/estimate-email.js', 'functions/storm-report-email.js', 'functions/review-ask-auto.js', 'functions/funnel-recovery.js']
    .forEach((f) => { const replyTo = constVal(f, 'REPLY_TO'); ok(f.replace('functions/', '') + ': customer reply-to is info@', replyTo === 'info@nobigdealwithjoedeal.com', replyTo); });
  {
    const srcLf = read('functions/lead-followup.js');
    const posLf = srcLf.indexOf('reply_to:', srcLf.indexOf('MessagingControls.guardEmail(db, {'));
    const lfReplyTo = vm.runInNewContext('(' + srcLf.slice(posLf + 'reply_to:'.length, srcLf.indexOf('\n', posLf)).trim().replace(/,$/, '') + ')', {});
    ok('lead-followup.js: reply-to on the lead follow-up email is info@', lfReplyTo === 'info@nobigdealwithjoedeal.com', lfReplyTo);
    const srcEf = read('functions/email-functions.js');
    const posEf = srcEf.indexOf('const BRANDED_EMAIL_TEMPLATE = ');
    const tplFn = vm.runInNewContext('(' + srcEf.slice(posEf + 'const BRANDED_EMAIL_TEMPLATE = '.length, srcEf.indexOf('`;\n', posEf) + 1) + ')', { TEMPLATE_STYLES: '' });
    const footer = visibleText(tplFn('Your estimate', '<p>Hi</p>'));
    ok('email-functions.js: the branded customer email footer shows info@, not jd@',
      footer.includes('No Big Deal Home Solutions | (859) 420-7382 | info@nobigdealwithjoedeal.com') && !/jd@/.test(footer), footer.slice(-200));
  }
}

section('10. Lincoln\'s second look (Dec 14): cash email, Company Profile copy, referral card');
{
  // estimate_sent_cash: the new sentence once, the old one gone; another company
  // still gets the neutral sentence (the _NBD_ONLY swap matches).
  const CASH = "This includes all materials and labor. Written labor warranty by package, plus the shingle manufacturer's limited warranty for the package you choose. Terms are on your estimate. We offer Standard, Preferred, and Elite options to fit your budget.";
  const cash = (brand) => {
    const win = { _brand: () => brand, _user: { displayName: 'Riley Rep' } }; win.window = win;
    const sb = { window: win, document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
      console: { log() {}, warn() {}, error() {} }, setTimeout, Date, Promise, JSON };
    vm.createContext(sb);
    vm.runInContext(read('docs/pro/js/email_system.js'), sb, { filename: 'email_system.js' });
    const t = win.emailSystem.stageTemplates.estimate_sent_cash.body;
    const swapped = brand ? win.emailSystem._NBD_ONLY.reduce((b, [nbd, neutral]) => b.split(nbd).join(neutral), t) : t;
    return { t, swapped, pairs: win.emailSystem._NBD_ONLY };
  };
  const nbdC = cash(null);
  ok('cash email: NBD prints Lincoln\'s sentence exactly once', nbdC.t.split(CASH).length - 1 === 1, nbdC.t);
  ok('cash email: "This includes all materials and labor" and the package sentence are not duplicated',
    (nbdC.t.match(/This includes all materials and labor/g) || []).length === 1 && (nbdC.t.match(/We offer Standard, Preferred, and Elite/g) || []).length === 1);
  ok('cash email: no NBD Pledge, "up to 20 years" or "make it right"', !/NBD Pledge|up to 20 years|make it right/i.test(nbdC.t), nbdC.t);
  ok('cash email: the other-company swap still matches NBD\'s sentence', nbdC.pairs.some(([nbd]) => nbd === CASH));
  const oakC = cash({ legalName: 'Oaks Roofing' });
  ok('cash email: another company gets the neutral sentence, no NBD package names',
    oakC.swapped.includes('This includes all materials and labor. Your estimate lists the warranty and package options.') && !/Standard, Preferred, and Elite|Written labor warranty by package/.test(oakC.swapped), oakC.swapped);

  // Company Profile defaults (what NBD's intro and services pages print).
  const w = {}; w.window = w;
  const sb = { window: w, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON,
    document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; } },
    localStorage: { getItem() { return null; }, setItem() {} } };
  vm.createContext(sb);
  vm.runInContext(read('docs/pro/js/company-profile.js'), sb, { filename: 'company-profile.js' });
  const cpd = w.NBD_COMPANY_PROFILE_DEFAULTS || {};
  const svc = cpd.services || [], vps = cpd.valueProps || [];
  const byName = (n) => svc.find((s) => s.name === n) || {};
  ok('Company Profile: Roofing service is "Full replacements and repairs"', byName('Roofing').desc === 'Full replacements and repairs', JSON.stringify(byName('Roofing')));
  // Sweep (Joe 2026-12-14): the "Storm Damage" service is now "Roof Checks".
  ok('Company Profile: Roof Checks service is "Roof check, photo documentation and a detailed repair estimate"',
    byName('Roof Checks').desc === 'Roof check, photo documentation and a detailed repair estimate', JSON.stringify(byName('Roof Checks')));
  ok('Company Profile: no "Storm Damage" service and no "storm damage replacement"',
    !byName('Storm Damage').name && byName('Windows & Doors').desc === 'Energy-efficient upgrades and replacements', JSON.stringify(svc));
  const rc = vps.find((v) => v.title === 'Photo-Documented Roof Checks') || {};
  ok('Company Profile: value prop "Photo-Documented Roof Checks" with Lincoln\'s text',
    rc.desc === 'We check your roof, photograph what we find and give you a detailed written repair estimate.', JSON.stringify(vps));
  const cpText = JSON.stringify([svc, vps, cpd.tagline]);
  ok('Company Profile: no "storm damage restoration", "Storm Damage Documentation", claim or adjuster wording, no "inspection"',
    !/storm damage restoration|Storm Damage Documentation|claim|adjuster|inspection/i.test(cpText), cpText);

  // Referral card: no reward lines, two steps, and a rep's own terms still print.
  const ref = T['referral-card'];
  ok('referral card: no "Get rewarded" and no "Referral reward is paid"', !/Get rewarded|Referral reward is paid/i.test(ref), ref);
  ok('referral card: "How It Works" keeps steps 1 and 2 only', /Share our number/.test(ref) && /mention your name/.test(ref) && !/ref-step-num">3</.test(R['referral-card']));
  ok('referral card: no empty terms paragraph when no terms are entered', !/margin-top:20px;">\s*<\/p>/.test(R['referral-card']));
  {
    const pw = docGenWindow(ROOT);
    const withTerms = pw.NBDDocGen && pw.NBDDocGen.renderReferralCard ? pw.NBDDocGen.renderReferralCard({ terms: 'Rep typed terms here.' }) : '';
    ok('referral card: a rep\'s own terms still print', /Rep typed terms here\./.test(withTerms), String(withTerms).slice(-300));
    // Sweep (Joe 2026-12-14): no "Referral Reward / Ask Us For Details!" box unless the rep enters an amount.
    const bare = pw.NBDDocGen && pw.NBDDocGen.renderReferralCard ? pw.NBDDocGen.renderReferralCard({}) : '';
    ok('referral card: no reward box and no "Ask Us For Details" when no amount is entered', !/Referral Reward|Ask Us For Details|ref-reward"/.test(bare), String(bare).slice(0, 400));
    const withAmt = pw.NBDDocGen.renderReferralCard({ bonusAmount: 50, referralCode: 'CODE7' });
    ok('referral card: a rep-entered amount and code still print', /Referral Reward/.test(withAmt) && /CODE7/.test(withAmt), String(withAmt).slice(0, 600));
  }
  // Sweep wording checks (referral email, adjuster lines) live in crm-wording-sweep-2026-12-14.test.js.
}

// Drawing measurement report (2026-12-18): the typed address and the line
// names / colours go into the page escaped. Runs the real exportDrawReport.
{
  const vm = require('vm');
  const src = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/maps-routing.js'), 'utf8');
  // Top-level functions end at the first "\n}\n" after their start.
  const grab = (name) => {
    const at = src.indexOf('function ' + name + '(');
    const start = src.lastIndexOf('\n', at) + 1;
    return src.slice(start, src.indexOf('\n}\n', at) + 2);
  };
  let shown = '';
  const ctx = vm.createContext({
    console, Date, Array, Object, String, Number, Math, JSON,
    document: { getElementById: (id) => (id === 'drawSearch' ? { value: '12 Elm <img src=x onerror=alert(1)>' } : { textContent: '0' }) },
    drawnLines: [{ name: 'Ridge <b>x</b>', color: 'red" onmouseover="alert(1)', dist: 10 }],
    facets: [],
    _mrDocBrand: async () => ({ isNbd: true }), _mrBrandHtml: () => 'NBD', _mrFootShort: () => '',
    window: { NBDDocViewer: { open: (o) => { shown = o.html; } } },
  });
  vm.runInContext(grab('_esc') + '\n' + grab('exportDrawReport') + '\n;this.__run = exportDrawReport;', ctx);
  ctx.__run().then(() => {
    ok('measurement report: the typed address prints escaped', shown.includes('12 Elm &lt;img') && !shown.includes('<img src=x'), shown.slice(0, 80));
    ok('measurement report: line names and colours print escaped', shown.includes('Ridge &lt;b&gt;x&lt;/b&gt;') && !shown.includes('onmouseover="alert'), '');
    console.log('\n' + passed + ' passed, ' + failed + ' failed (with the report check)');
    if (failed) process.exit(1);
  }).catch((e) => { ok('measurement report renders', false, e.message); process.exit(1); });
}

// Lincoln's J-049 recheck fixes for this PR (2026-12-22), checked on the real renders.
{
  const CH = require('./helpers/clause-v1-harness.js');
  const env = CH.docs({}); CH.load(env, 'docs/pro/js/document-generator-library.js'); CH.load(env, 'docs/pro/js/doc-preflight.js'); CH.load(env, 'docs/pro/js/form-numbers.js');
  const W = env.win; W._leadDoc = { id: 'L1', address: CH.OH_ADDR, jobType: 'insurance' };
  const data = { homeownerName: 'Jane Smith', address: CH.OH_ADDR, companyProfile: CH.profileFor(W, CH.BIZ_ADDR), leadId: 'L1', issueDate: '2026-11-18' };
  const htmlOf = (t, extra) => String(W.NBDDocGen.getHTML(t, Object.assign({}, data, extra || {})));
  const plain = (rendered) => rendered.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  // (a) X3: an NBD rep line signs as the Managing Member, never "Authorized NBD Representative".
  const rep = [{ role: 'homeowner', label: 'Homeowner', required: true }, { role: 'rep', label: 'Authorized NBD Representative', required: true }];
  const signed = ['lien_waiver', 'supplement_request', 'inspectionHomeowner'].map((t) => plain(htmlOf(t, { signers: rep }))).join(' | ');
  ok('J-049 (a): NBD rep lines print the Managing Member signer', /Jonathan Deal, Managing Member, No Big Deal Solutions LLC/.test(signed) && !/Authorized NBD Representative/.test(signed), signed.slice(0, 200));
  // (b) claim guide step 4.
  const guide = plain(htmlOf('claim_guide'));
  ok('J-049 (b): claim guide step 4 says "After you have filed, if you ask us to, ..."', guide.includes('After you have filed, if you ask us to, we can be at the home to point out the damage we documented.'), guide.slice(0, 200));
  // Lincoln 2026-12-22: Insurance Next Steps step 2 offers the adjuster visit only after filing.
  const nextSteps = plain(htmlOf('insurance_next_steps', { scopeOfWork: 'Roof replacement' }));
  ok('J-049: Insurance Next Steps step 2 says "After you have filed, tell us the date ..."', nextSteps.includes('After you have filed, tell us the date if you would like us there too.') && !nextSteps.includes('damage. Tell us the date'), nextSteps.slice(0, 200));
  // (c) the pre-flight field and the insurance report name no "Damage Assessor".
  const fields = []; (W.DocPreflight.schemaFor('inspectionInsurance').sections || []).forEach((sec) => (sec.fields || []).forEach((x) => fields.push(x)));
  const ins = fields.find((x) => x.key === 'inspectorName') || {};
  ok('J-049 (c): the pre-flight field reads "Prepared by", defaulting to "NBD Representative"', ins.label === 'Prepared by' && ins.source === 'literal:NBD Representative', JSON.stringify(ins));
  ok('J-049 (c): the insurance report prints no "Damage Assessor"', !/Damage Assessor/.test(plain(htmlOf('inspectionInsurance'))));
  // (d) X4: the form-number registry's two report names.
  const names = {}; W.NBDFormNumbers.list().forEach((r) => { names[r.type] = r.name; });
  ok('J-049 (d): form names are Roof Condition Report / Roof Damage Report', names.inspectionHomeowner === 'Roof Condition Report (Homeowner)' && names.inspectionInsurance === 'Roof Damage Report (Insurance)', JSON.stringify([names.inspectionHomeowner, names.inspectionInsurance]));
}

console.log('\n' + '─'.repeat(50));
console.log(passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
