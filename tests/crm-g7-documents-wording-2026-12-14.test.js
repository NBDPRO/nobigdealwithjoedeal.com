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
 *
 * Fake data only. Run: node tests/crm-g7-documents-wording-2026-12-14.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { renderAll, visibleText } = require('./lib/crm-g7-render.js');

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
  ok('a typed compatibility justification prints under "Why Repair Is Not Enough"', /Why Repair Is Not Enough Compatibility: Replacement shingles are not compatible/.test(T['supplement-request']));
  ok('a typed homeowner statement prints', /Homeowner Statement The leak started after the September storm/.test(T['supplement-request']));
  ok('untyped blocks print nothing', !/Why Repair Is Not Enough|Homeowner Statement|Policy Duties/.test(T['supplement-request-no-photos']));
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
  // NEEDS ATTORNEY: attestation / acceptance / disclaimer sentences.
  /I certify that I have personally inspected[^.]*\./g,
  /I have inspected the finished project/g,
  /This inspection report is based on visual observation only[^.]*\./g,
  /Opinions expressed are those of the inspector[^.]*\./g,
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

console.log('\n' + '─'.repeat(50));
console.log(passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
