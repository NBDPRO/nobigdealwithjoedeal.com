/**
 * tests/roof-health-photos-2026-12-16.test.js — the Roof Health Report built
 * from the job's own photos (docs/pro/js/roof-report.js,
 * buildRoofHealthPhotoReportHtml + buildFromJobPhotos), J-024.
 *
 * Acceptance (Joe, Dec 16):
 *   1  It renders from a realistic job's photos: a one-page condition summary
 *      and recommended next step, then every photo numbered, dated and
 *      captioned. (Rendered here in node from a fixture; the rendered HTML is
 *      written to the OS temp dir. A Firebase-emulator render is NOT done.)
 *   2  Dates come from each photo's stored taken / uploaded time; a photo
 *      with none prints "date not recorded" — never an invented date.
 *   3  No cost, price or margin anywhere in the output.
 *   4  No banned customer wording ("inspection", "assessment" and forms),
 *      including in rep captions and AI captions; AI claim wording is dropped.
 *   5  Share pipeline unchanged: the same reports/{id} save and the same
 *      createReportShareToken call; nothing goes to the homeowner unless the
 *      rep says yes.
 *   6  The customer page's Photo Report picker offers it.
 *
 * Fake data only. Zero deps. Run: node tests/roof-health-photos-2026-12-16.test.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const RR = require(path.join(ROOT, 'docs', 'pro', 'js', 'roof-report.js'));
const CW = require(path.join(ROOT, 'docs', 'pro', 'js', 'claim-wording-filter.js'));

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + String(detail).slice(0, 400) : '')); }
}
function section(t) { console.log('\n' + t); }
function visibleText(html) {
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ').trim();
}

// Noon UTC so the day is the same in every US zone.
const T = (iso) => Date.parse(iso + 'T16:00:00Z');
const IMG = (n) => 'https://img.example.test/job-demo/photo-' + n + '.jpg';

// A realistic job: the timestamp shapes /photos really holds (Timestamp with
// toMillis, plain {seconds}, epoch capturedAt, EXIF string), the three caption
// fields, AI suggestions, severities, a gallery order, and money fields that
// must never reach the page.
const FIXTURE_JOB = {
  id: 'lead_demo_1', address: '100 Example Ave, Testville, OH 45000',
  estimateTotal: 1842000, price: '$18,420', cost: 9150, margin: 0.47, marginPct: '47%',
};
const FIXTURE_PHOTOS = [
  { id: 'p1', order: 0, urls: { full: IMG('1-full'), med: IMG('1-med') }, url: IMG('1'),
    exif: { takenAt: '2026-12-02T15:10:00Z' }, createdAt: { toMillis: () => T('2026-12-03') },
    location: 'Front slope', damageType: 'hail_bruise', severity: 'moderate',
    description: 'Roof inspection: bruised shingles on the front slope.', cost: 450 },
  { id: 'p2', order: 1, urls: { full: IMG('2-full') },
    capturedAt: T('2026-12-02'), location: 'Ridge', damageType: 'lifted_shingles', severity: 'severe',
    description: 'Lifted ridge caps. Repair price is $1,250 and margin is fine.' },
  { id: 'p3', order: 2, url: IMG('3'),
    createdAt: { seconds: Math.floor(T('2026-12-04') / 1000), nanoseconds: 0 },
    location: 'Chimney', aiSuggestion: { caption: 'Flashing gap at the chimney. We recommend filing a claim; insurance will cover a new roof.', damageType: 'flashing', severity: 'minor' } },
  { id: 'p4', order: 3, url: IMG('4'),
    location: 'Back slope', homeownerCaption: 'Back slope after the storm, assessed from the ladder.' },
  { id: 'p5', order: 4, url: IMG('5'), uploadedAt: T('2026-12-05'), onSite: true,
    inferredLocation: { label: 'Gutters' }, description: 'Gutters full of granules.' },
  { id: 'p6-no-image', order: 5, location: 'Garage', description: 'No image stored.' },
];
const BRAND = { name: 'Demo Roofing LLC', accent: '#0047ab', navy: '#102040',
  logoUrl: 'https://img.example.test/logo.png', phone: '(555) 010-0000', email: 'office@demo.example.test' };
const OPTS = { dateStr: 'Dec 16, 2026', timeZone: 'America/New_York', cleanText: (s) => CW.cleanText(s) };

const html = RR.buildRoofHealthPhotoReportHtml(FIXTURE_JOB, FIXTURE_PHOTOS, BRAND, OPTS);
const text = visibleText(html);
const outFile = path.join(os.tmpdir(), 'roof-health-photos-2026-12-16.html');
try { fs.writeFileSync(outFile, html); } catch (_) { /* capture is a convenience */ }

section('1. Renders from the job\'s photos: summary page, next step, every photo');
{
  ok('a self-contained HTML document', /^<!doctype html>/i.test(html) && html.includes('</html>'));
  ok('titled Roof Health Report, with the brand and the address', /Roof Health Report/.test(text) && text.includes('Demo Roofing LLC') && text.includes('100 Example Ave'));
  ok('the summary is its own printed page (page break after it)', /class="rh-page rh-summary"/.test(html) && /\.rh-summary\{page-break-after:always/.test(html));
  ok('summary counts the 5 usable photos and their date range', /From 5 photos, dated Dec 2, 2026 to Dec 5, 2026 \(1 with no date recorded\)/.test(text), text.slice(0, 500));
  ok('worst severity drives the condition band (severe → Needs attention soon)', /Needs attention soon/.test(text));
  ok('areas photographed are listed', /Areas photographed: Front slope, Ridge, Chimney, Back slope, Gutters/.test(text));
  ok('findings are grouped, worst first', /Lifted shingles\s*: 1 photo \(Ridge\)/.test(text) && text.indexOf('Lifted shingles') < text.indexOf('Hail bruise'), text);
  ok('recommended next step is printed (standard line for severe)', /Recommended next step Set up a repair visit soon/.test(text));
  const figs = html.match(/<figure class="rh-fig">/g) || [];
  ok('one figure per usable photo (the photo with no image is left out)', figs.length === 5, String(figs.length));
  ok('photos are numbered 1..5 in the rep\'s gallery order', /Photo 1 · Taken Dec 2, 2026/.test(text) && /Photo 2 · Taken Dec 2, 2026 Ridge/.test(text) && /Photo 5 · Uploaded Dec 5, 2026 · On-site Gutters/.test(text), text);
  ok('the full-size CRM variant is the image source', html.includes('src="' + IMG('1-full') + '"') && html.includes('src="' + IMG('3') + '"'));
  ok('captions print with the photo', /bruised shingles on the front slope/.test(text) && /Gutters full of granules/.test(text));
  ok('the rendered HTML was captured for review', fs.existsSync(outFile), outFile);
  console.log('      (rendered HTML: ' + outFile + ')');
}

section('2. Dates: stored taken / uploaded time, else "date not recorded"');
{
  ok('EXIF taken time wins over the write time', RR.photoDate(FIXTURE_PHOTOS[0], 'America/New_York').label === 'Taken Dec 2, 2026');
  ok('capturedAt epoch counts as taken', RR.photoDate(FIXTURE_PHOTOS[1], 'America/New_York').label === 'Taken Dec 2, 2026');
  ok('a {seconds} createdAt prints as Uploaded', RR.photoDate(FIXTURE_PHOTOS[2], 'America/New_York').label === 'Uploaded Dec 4, 2026');
  ok('no stored time → "date not recorded"', RR.photoDate(FIXTURE_PHOTOS[3]).label === 'date not recorded');
  ok('...and the report prints exactly that for the photo', /Photo 4 · date not recorded Back slope/.test(text), text);
  ok('garbage timestamps are not turned into a date', RR.photoDate({ createdAt: 'not a date', capturedAt: -5 }).label === 'date not recorded');
  const undatedOnly = visibleText(RR.buildRoofHealthPhotoReportHtml({}, [{ id: 'x', url: IMG('x') }], {}, {}));
  ok('an all-undated job says so in the summary line', /From 1 photo, date not recorded/.test(undatedOnly), undatedOnly);
}

section('3. No cost, price or margin anywhere');
{
  ok('no dollar figure', !/\$\s?\d/.test(html));
  ok('no price / cost / margin / profit / estimate wording in visible text', !/\b(price|pricing|cost|costs|margin|profit|estimate)\b/i.test(text), text.match(/\b(price|pricing|cost|costs|margin|profit|estimate)\b/i));
  ok('job money fields never reach the page', !html.includes('18,420') && !html.includes('1842000') && !html.includes('9150') && !html.includes('47%') && !html.includes('0.47'));
  ok('the money sentence is dropped, the rest of the caption kept', /Lifted ridge caps\./.test(text) && !/Repair price/.test(text));
  ok('customerText drops a money sentence and keeps the rest', RR.customerText('Two tabs lifted. Cost is $300.') === 'Two tabs lifted.');
}

section('4. No banned customer wording; AI claim wording dropped');
{
  ok('no "inspect…" in visible text', !/inspect/i.test(text), text.match(/.{30}inspect.{30}/i));
  ok('no "assess…" in visible text', !/assess/i.test(text), text.match(/.{30}assess.{30}/i));
  ok('no "matching" in visible text', !/matching/i.test(text));
  ok('no "inspect"/"assess" anywhere in the HTML, title and alt text included', !/inspect|assess/i.test(html));
  ok('a rep caption is reworded, not dropped ("Roof check: bruised shingles")', /Roof check: bruised shingles/.test(text));
  ok('a homeowner caption is reworded ("reviewed from the ladder")', /reviewed from the ladder/.test(text));
  ok('the AI caption keeps its observation and loses the claim sentence', /Flashing gap at the chimney\./.test(text) && !/filing a claim|insurance will cover/i.test(text));
  ok('the article follows the swap ("an inspection" → "a roof check")', RR.customerText('An inspection is due.') === 'A roof check is due.');
  ok('customerText swaps every form', RR.customerText('Inspection, inspections, inspected, inspector, assessment, assessed.') === 'Roof check, roof checks, checked, roofer, review, reviewed.', RR.customerText('Inspection, inspections, inspected, inspector, assessment, assessed.'));
  ok('"roof inspection" becomes "roof check", not "roof roof check"', RR.customerText('Full roof inspection done.') === 'Full roof check done.');
  // Fail closed: no claim filter loaded → the AI caption is left out entirely.
  const noFilter = visibleText(RR.buildRoofHealthPhotoReportHtml(FIXTURE_JOB, FIXTURE_PHOTOS, BRAND, { timeZone: 'America/New_York' }));
  ok('without the claim filter, AI captions are left out (fail closed)', !/Flashing gap/.test(noFilter) && !/filing a claim/i.test(noFilter) && /bruised shingles/.test(noFilter));
  ok('a rep-typed next step replaces the standard one and is cleaned', RR.recommendedNextStep({ level: 'severe' }, 'Book an inspection. Price $900.') === 'Book a roof check.');
  for (const level of ['severe', 'moderate', 'minor', 'none']) {
    const line = RR.recommendedNextStep({ level }, '');
    ok('standard next step for ' + level + ' is clean wording', line && !/inspect|assess|\$|price|cost|claim|insurance|guarantee|free/i.test(line), line);
  }
  const noneText = visibleText(RR.buildRoofHealthPhotoReportHtml({ address: 'x' }, [{ id: 'a', url: IMG('a'), description: 'Looks good.' }], {}, {}));
  ok('nothing flagged → "No problems flagged" band and the no-work next step', /No problems flagged/.test(noneText) && /No work needed right now/.test(noneText));
}

section('5. Escaping and image-source safety');
{
  const evil = RR.buildRoofHealthPhotoReportHtml(
    { address: '<script>alert(1)</script>' },
    [{ id: 'e1', url: 'javascript:alert(2)' },
     { id: 'e2', url: IMG('e2') + '"><img src=x onerror=alert(3)>', description: '<b>bold</b>', location: '"><svg onload=alert(4)>' }],
    { name: '<i>Evil</i>', accent: 'red;}body{display:none', logoUrl: 'javascript:alert(5)' }, {});
  ok('address script tag escaped', !/<script>/.test(evil) && evil.includes('&lt;script&gt;'));
  ok('javascript: image url is never rendered (that photo is left out)', !/javascript:/i.test(evil) && (evil.match(/<figure/g) || []).length === 1);
  ok('attribute breakout in a url / caption / area is escaped', !/<img src=x/i.test(evil) && !/onerror=alert\(3\)>"/.test(evil) && !/<svg/i.test(evil) && evil.includes('&quot;&gt;&lt;img') && evil.includes('&lt;b&gt;bold'));
  ok('malicious accent rejected → brand orange', evil.includes('#BD5728') && !evil.includes('red;}body'));
  let threw = false;
  try { RR.buildRoofHealthPhotoReportHtml(); RR.buildRoofHealthPhotoReportHtml(null, null, null, null); } catch (e) { threw = e; }
  ok('null / missing args never throw', !threw, threw && threw.message);
}

section('6. Photo selection: homeowner curation and order');
{
  const sel = RR.selectReportPhotos([
    { id: 'b', url: IMG('b'), capturedAt: T('2026-12-03') },
    { id: 'a', url: IMG('a'), capturedAt: T('2026-12-01') },
    { id: 'c', url: IMG('c') },
  ]);
  ok('no gallery order → oldest first, undated last', sel.map((p) => p.id).join() === 'a,b,c');
  const cur = RR.selectReportPhotos([
    { id: 'x', url: IMG('x'), sharedWithHomeowner: true }, { id: 'y', url: IMG('y') }, { id: 'z', url: IMG('z'), sharedWithHomeowner: false },
  ]);
  ok('when the rep marked any photo shared, only those print', cur.map((p) => p.id).join() === 'x');
}

section('7. Share pipeline unchanged; nothing sent unless the rep says yes');
{
  const ENG = read('docs/pro/js/inspection-report-engine.js');
  const share = ENG.slice(ENG.indexOf('async _shareReport(reportId)'));
  ok('_shareReport still calls createReportShareToken with { reportId } only', /httpsCallable\(window\._functions, 'createReportShareToken'\)[\s\S]{0,80}await fn\(\{ reportId \}\)/.test(share.slice(0, 1200)));
  ok('saveReport still writes reports/{id} with userId + companyId', /setDoc\(doc\(window\._db, REPORTS_COLLECTION, reportId\), reportDoc\)/.test(ENG) && /userId: window\._user\.uid/.test(ENG));
  ok('saveReport takes the caller\'s type when there is no engine template', /type: this\.getTemplate\(templateId\)\?\.name \|\| reportData\.type \|\| null/.test(ENG));
  ok('saveReport never writes an undefined metadata field', /inspectorName: reportData\.inspectorName === undefined \? null : reportData\.inspectorName/.test(ENG));
  const PI = read('docs/pro/js/property-intel.js');
  ok('the public-records Roof Report names its type too (share email reads "Roof Health Report")', /saveReport\(leadId, 'roof-health', \{[\s\S]{0,200}type: 'Roof Health Report'/.test(PI));
}

// Behavioural: run the browser glue against a fake window.
async function runGlue(confirmAnswer) {
  const calls = { save: [], share: [], viewer: [], toasts: [], asked: [] };
  const win = {
    _user: { uid: 'u1' }, _customerId: 'lead_demo_1',
    _leads: [FIXTURE_JOB],
    _photoCache: { lead_demo_1: FIXTURE_PHOTOS },
    _brand: () => ({ legalName: 'Demo Home Roofing', entityName: 'Demo Roofing LLC', contact: { phone: '(555) 010-0000', email: 'office@demo.example.test' }, colors: { accent: '#BD5728', primary: '#1A3057' } }),
    NBDClaimWording: CW,
    InspectionReportEngine: {
      saveReport: async (leadId, templateId, data) => { calls.save.push({ leadId, templateId, data }); return 'report_123'; },
      _shareReport: async (id) => { calls.share.push(id); },
    },
    NBDDocViewer: { open: (o) => calls.viewer.push(o) },
    nbdConfirm: async (m) => { calls.asked.push(m); return confirmAnswer; },
    showToast: (m, t) => calls.toasts.push([m, t]),
  };
  const ctx = vm.createContext({ window: win, console, Promise, Date, Object, Array, String, Number, Math, JSON, RegExp, isFinite });
  vm.runInContext(read('docs/pro/js/roof-report.js'), ctx);
  const id = await win.RoofReport.buildFromJobPhotos('lead_demo_1', { summary: 'Overall the roof is in fair shape.', nextStep: '' });
  return { id, calls };
}
async function glueChecks() {
  const no = await runGlue(false);
  ok('glue saves through Engine.saveReport as a roof-health report', no.id === 'report_123' && no.calls.save.length === 1 && no.calls.save[0].templateId === 'roof-health' && no.calls.save[0].leadId === 'lead_demo_1');
  const saved = no.calls.save[0] && no.calls.save[0].data;
  ok('saved with type "Roof Health Report" and no undefined field', saved && saved.type === 'Roof Health Report' && Object.keys(saved).every((k) => saved[k] !== undefined));
  ok('saved data carries no customer contact or money (photo count only)', saved && JSON.stringify(saved.data) === '{"source":"job-photos","photoCount":5}');
  ok('photoIds are the 5 usable photos', saved && saved.photoIds.join() === 'p1,p2,p3,p4,p5');
  ok('the saved HTML uses the legal entity name and has no banned words or money', saved && saved.html.includes('Demo Roofing LLC') && !/inspect|assess|\$\s?\d/i.test(saved.html));
  ok('the rep sees a preview first', no.calls.viewer.length === 1 && no.calls.viewer[0].title === 'Roof Health Report');
  ok('the rep is asked before anything is sent', no.calls.asked.length === 1 && /Send the homeowner a link/.test(no.calls.asked[0]));
  ok('rep says no → no share link, no email', no.calls.share.length === 0 && no.calls.toasts.some((t) => /Nothing was sent/.test(t[0])));
  const yes = await runGlue(true);
  ok('rep says yes → the existing _shareReport runs once for that report', yes.calls.share.length === 1 && yes.calls.share[0] === 'report_123');
}

function pickerChecks() {
  section('8. The customer page\'s Photo Report picker offers it');
  const HTML = read('docs/pro/customer.html');
  const PICK = read('docs/pro/js/customer-photo-report-picker.js');
  const DASH = read('docs/pro/dashboard.html');
  ok('picker has a Roof Health card (data-prp-preset="roofhealth")', /data-prp-preset="roofhealth"/.test(HTML) && /Roof Health/.test(HTML));
  ok('Generate on the Roof Health preset runs RoofReport.buildFromJobPhotos for the open customer', /state\.mode === 'roofhealth'[\s\S]{0,200}runRoofHealth\(rh\)/.test(PICK) && /RR\.buildFromJobPhotos\(leadId, input\)/.test(PICK) && /var leadId = window\._customerId/.test(PICK));
  ok('roof-report.js is loaded on demand when the page lacks it', /ScriptLoader\.load\(ROOF_REPORT_SRC\)/.test(PICK));
  const want = (DASH.match(/js\/roof-report\.js\?v=(\d+)/) || [])[1];
  const got = (PICK.match(/ROOF_REPORT_SRC = 'js\/roof-report\.js\?v=(\d+)'/) || [])[1];
  ok('the on-demand src carries the same ?v= as dashboard.html', want && want === got, want + ' vs ' + got);
  ok('the rep\'s optional summary / next step fields are bound', /data-rh="/.test(PICK) && /state\.rh\[t\.getAttribute\('data-rh'\)\] = t\.value/.test(PICK));
  ok('no inline handlers or scripts added to the card', !/data-prp-preset="roofhealth"[^>]*\son[a-z]+=/i.test(HTML));
  const card = HTML.slice(HTML.indexOf('data-prp-preset="roofhealth"'), HTML.indexOf('data-prp-preset="roofhealth"') + 600);
  ok('the card copy carries no banned wording', !/inspect|assess/i.test(card));
}

(async () => {
  try { await glueChecks(); } catch (e) { ok('glue ran without throwing', false, e && e.stack); }
  pickerChecks();
  console.log('\n──────────────────────────────');
  console.log(`${passed} passed, ${failed} failed`);
  if (failed) {
    console.log('\nFailures:');
    fails.forEach((f) => console.log('  - ' + f));
    process.exit(1);
  }
})();
