/**
 * tests/smoke/reports.test.js — admin analytics gating, Push-1 public
 * lead form helper wire-in.
 */

'use strict';

const path = require('path');
const { ROOT, PRO_JS, FUNCTIONS, read, readFunctionsIndex } = require('./_shared');

module.exports.run = function run(ctx) {
  const { assert, section } = ctx;

section('Push-1: public lead forms use submitPublicLead');
{
  const helper = read(path.join(ROOT, 'docs/assets/js/public-lead-submit.js'));
  assert('public-lead-submit helper exposes window.submitPublicLead',
    /window\.submitPublicLead\s*=\s*submitPublicLead/.test(helper));
  // Verify no page still calls addDoc on the four public collections.
  const pages = [
    'docs/index.html',
    'docs/estimate.html',
    'docs/storm-alerts.html',
    'docs/sites/free-guide/index.html'
  ];
  for (const p of pages) {
    const src = read(path.join(ROOT, p));
    assert(p + ' loads public-lead-submit.js',
      /public-lead-submit\.js/.test(src));
    assert(p + ' no longer calls addDoc on public collections',
      !/addDoc\s*\(\s*collection\s*\([^)]*(guide_leads|contact_leads|estimate_leads|storm_alert_subscribers)/.test(src));
  }
}

section('Quick Measure import: modal markup + wiring + V2 apply path');
{
  // The parser (handleQMFile → renderQMPreview → applyQMData) shipped
  // WITHOUT its modal, so the button threw a null-lookup on every click
  // (QA wiring audit). The markup now exists; these pin the full contract.
  const dash = read(path.join(ROOT, 'docs/pro/dashboard.html'));
  const tools = read(path.join(PRO_JS, 'tools.js'));

  // 1. Every id the parser reaches for must exist in the markup.
  for (const id of ['qmImportModal', 'qmDropZone', 'qmFileInput', 'qmStatus',
                    'qmStatusText', 'qmPreview', 'qmPreviewGrid', 'qmApplyBtn']) {
    assert('dashboard.html defines #' + id, new RegExp('id="' + id + '"').test(dash));
  }
  // 2. Modal buttons dispatch CSP-safely and resolve: openQMImportModal is
  //    allowlisted; close/apply are registered on the call registry.
  assert('modal ✕ + Apply dispatch via data-action="call"',
    /data-action="call" data-fn="closeQMImportModal"/.test(dash)
    && /data-action="call" data-fn="applyQMData"/.test(dash));
  assert('close + apply registered on __NBD_CALL_REGISTRY',
    /Object\.assign\(window\.__NBD_CALL_REGISTRY, \{\s*closeQMImportModal: closeQMImportModal,\s*applyQMData: applyQMData\s*\}\)/.test(tools));
  assert('drop zone opens the file picker via the clickProxy delegate',
    /id="qmDropZone" data-action="clickProxy" data-target="qmFileInput"/.test(dash));
  // 3. Drag/drop + file input are bound imperatively (dashboard.html has no
  //    change/dragover delegate) and only once.
  assert('_qmWireDropZone binds drop + change once (idempotent)',
    /function _qmWireDropZone\(\)[\s\S]{0,900}dataset\.qmWired !== '1'[\s\S]{0,900}addEventListener\('drop'[\s\S]{0,600}addEventListener\('change'/.test(tools));
  assert('openQMImportModal wires the zone on open', /_qmWireDropZone\(\);/.test(tools));
  // 4. Guards survive: a page without the modal must not crash (the legacy twin, retired 2026-09-02, was that page).
  assert('openQMImportModal still guards a missing modal with a toast',
    /const modal = document\.getElementById\('qmImportModal'\);\s*if \(!modal\)/.test(tools)
    && /Quick Measure import isn\\?'t available on this page/.test(tools));
  // 5. V2 is the live builder — imports must land there, not only classic.
  assert('applyQMData maps QM fields to V2 measurement state',
    /function _qmToV2Measurements\(d\)[\s\S]{0,700}rawSqft: num\(d\.roofArea\)[\s\S]{0,400}ridgeLf: num\(d\.ridges\)/.test(tools));
  assert('applyQMData pushes into an OPEN V2 builder',
    /EstimateV2UI\.applyImportedMeasurements === 'function'[\s\S]{0,200}applyImportedMeasurements\(v2Meas\)/.test(tools));
  assert('applyQMData opens V2 with the import staged when no builder is open',
    /openEstimateV2Builder\(\{ importMeasurements: v2Meas \}\)/.test(tools));
  const v2 = read(path.join(PRO_JS, 'estimate-v2-ui.js'));
  assert('V2 exposes applyImportedMeasurements + re-renders',
    /applyImportedMeasurements: \(imp\) => \{ applyImportedMeasurements\(imp \|\| \{\}\); render\(\); \}/.test(v2));
}

section('Wave C3: admin analytics');
{
  const idx = readFunctionsIndex();
  assert('getAdminAnalytics exported', /exports\.getAdminAnalytics\s*=/.test(idx));
  assert('returns signatures + measurements + portal + claude + leads',
    /signatures:[\s\S]{0,500}measurements:[\s\S]{0,500}portal:[\s\S]{0,500}claude:[\s\S]{0,500}leads:/.test(idx));
  const adm = read(path.join(PRO_JS, 'admin-manager.js'));
  assert('loadAnalytics renders KPI tiles', /function loadAnalytics/.test(adm));
}

section('Admin AI-usage endpoint: real aggregation replaces SAMPLE DATA');
{
  const src = read(path.join(FUNCTIONS, 'handlers/ai-usage-analytics.js'));
  assert('getAiUsageAnalytics exported', /exports\.getAiUsageAnalytics\s*=/.test(src));
  assert('platform-admin gated with the role === \'admin\' idiom',
    /const isPlatformAdmin = request\.auth\.token\.role === 'admin'/.test(src));
  assert('rate-limited per-uid under its own callable name',
    /callableRateLimit\(request,\s*'getAiUsageAnalytics'/.test(src));
  assert('reads the real api_usage collection, not a mock',
    /db\.collection\('api_usage'\)/.test(src));
  assert('bounds the read with a cap, not an unbounded scan',
    /\.limit\(READ_CAP\)/.test(src));
  assert('errors/rateLimits are reported as untracked, not fabricated',
    /errors:\s*null.*not tracked, not fabricated/.test(src));
  assert('documented in FUNCTIONS_INDEX.md',
    /getAiUsageAnalytics/.test(read(path.join(FUNCTIONS, 'FUNCTIONS_INDEX.md'))));

  const page = read(path.join(ROOT, 'docs/admin/js/pages/analytics.js'));
  assert('SAMPLE DATA mock is gone', !/SAMPLE DATA/.test(page) && !/mockData/.test(page));
  assert('calls the real callable', /callable\('getAiUsageAnalytics'\)/.test(page));

  const gate = read(path.join(ROOT, 'docs/admin/js/pages/analytics-gate.js'));
  assert('App Check is bootstrapped on the admin analytics page (was missing entirely)',
    /initializeAppCheck\(/.test(gate));

  const html = read(path.join(ROOT, 'docs/admin/analytics.html'));
  assert('App Check config script loads before the Firebase init module',
    /dashboard-appcheck-config\.js[\s\S]*?analytics-gate\.js/.test(html));
}

section('Admin: one-tap Run Migrations (client surface for the runMigrations callable)');
{
  const adm = read(path.join(PRO_JS, 'admin-manager.js'));
  // The callable existed with no UI — a deployed migration sat unapplied
  // until the daily tick. The button closes that gap; the server keeps the
  // platform-admin + App Check gate, so exposure adds no new access.
  assert('runMigrationsNow invokes the runMigrations callable',
    /async function runMigrationsNow\(\)[\s\S]{0,700}callable\('runMigrations'\)/.test(adm));
  assert('runMigrationsNow confirms via nbdConfirm first (iOS-PWA-safe)',
    /runMigrationsNow\(\)[\s\S]{0,300}window\.nbdConfirm \|\| \(\(m\) => Promise\.resolve\(window\.confirm\(m\)\)\)/.test(adm));
  assert('runMigrationsNow surfaces lock, error, no-op and success outcomes',
    /skipped === 'locked'/.test(adm) && /d\.lastError/.test(adm)
    && /Nothing pending/.test(adm) && /Ran ' \+ d\.ranCount/.test(adm));
  assert('AdminManager exports runMigrationsNow', /runMigrationsNow,/.test(adm));
  const dash = read(path.join(ROOT, 'docs/pro/dashboard.html'));
  assert('admin view has the Run Migrations button (CSP-safe module action)',
    /data-action="module" data-target="AdminManager\.runMigrationsNow"/.test(dash));
}

section('H-04: getAdminAnalytics admin/company_admin gate + rate limit');
{
  const src = readFunctionsIndex();
  assert('H-04: isSoloOwner reference removed',
    !/isSoloOwner/.test(src));
  // The new gate throws permission-denied unless isPlatformAdmin||isCompanyAdmin.
  assert('H-04: solo-owner escape hatch no longer exists on getAdminAnalytics',
    /if\s*\(!isPlatformAdmin\s*&&\s*!isCompanyAdmin\)\s*\{\s*throw new HttpsError\('permission-denied'/.test(src));
  assert('H-04: getAdminAnalytics now rate-limits per-uid',
    /callableRateLimit\(request,\s*'getAdminAnalytics'/.test(src));
}

section('Rep report: "Revenue per Door" is a true per-UNIQUE-door figure');
{
  const rep = read(path.join(PRO_JS, 'rep-report-generator.js'));
  const fn = rep.slice(rep.indexOf('function computeRevenuePerKnock'),
                       rep.indexOf('function computeRevenuePerKnock') + 1600);
  // Denominator is UNIQUE doors (deduped by address→coords→id), not knock count.
  assert('computeRevenuePerKnock dedupes to unique doors',
    /doorsCount = new Set\(inRangeKnocks\.map\(doorKey\)\)\.size/.test(fn) &&
    /revenuePerDoor: doorsCount > 0 \? \(revenue \/ doorsCount\)/.test(fn));
  assert('doorKey falls back address → coords → id',
    /const a = normAddr\(k\.address\)[\s\S]{0,200}geo:['"] \+ Number\(k\.lat\)\.toFixed\(5\)[\s\S]{0,80}k:['"] \+ \(k\.id/.test(fn));
  // The "Revenue per Door" hero must render the per-DOOR value + door count,
  // not the per-knock number (the old mislabel).
  assert('Revenue per Door hero uses revenuePerDoor + doors (not per-knock)',
    /Revenue per Door<\/div>\s*<div class="hero-value">\$\{fmtMoney\(revenuePerKnock\.revenuePerDoor\)/.test(rep) &&
    /fmtNumber\(revenuePerKnock\.doors\)\} doors/.test(rep));
}

section('CRM API Analytics (2026-09-30, Jo: "the api analytics page seems extremely broken")');
{
  // 1. On a phone the dashboard's AI Usage view (an iframe) was 150px tall:
  //    the blanket mobile `.view.active{display:block}` left its height:100%
  //    nothing to resolve against. The four embedded views get the map's flex fix.
  const css = read(path.join(ROOT, 'docs/pro/css/dashboard-app.css'));
  assert('embedded tool views are flex columns on phones, and the frame fills them',
    /#view-aiusage\.active, #view-aitree\.active, #view-understand\.active, #view-projectcodex\.active\{\s*display:flex!important;/.test(css)
    && /#view-aiusage\.active > iframe[^{]*\{\s*flex:1 1 auto!important;\s*height:auto!important;/.test(css));
  // 2. Embedded, the page drops its own (duplicate) top nav; standalone, the
  //    bar grows with its wrapped links instead of covering the title.
  const page = read(path.join(ROOT, 'docs/pro/analytics.html'));
  const embedMode = read(path.join(PRO_JS, 'pages/pro-embed-mode.js'));
  const chrome = read(path.join(ROOT, 'docs/pro/css/nbd-pro-chrome.css')); // the one bar every tool shares (2026-12-25)
  assert('framed → html.nbd-embedded hides the page nav', /window\.self !== window\.top\) root\.classList\.add\('nbd-embedded'\)/.test(embedMode) && /html\.nbd-embedded \.ntb\{display:none\}/.test(chrome));
  assert('the standalone top bar grows with its links instead of covering the title', /header\.ntb\{[^}]*min-height:58px;height:auto/.test(chrome) && /header\.ntb\{flex-wrap:wrap/.test(chrome));
  // 3. Haiku 4.5 at its published $1/$5 (was Haiku 3.5's $0.80/$4) — page,
  //    pricing card, and the server's vision spend constants.
  const js = read(path.join(PRO_JS, 'pages/pro-analytics.js'));
  assert('page prices Haiku 4.5 at $1 / $5 per 1M', /'claude-haiku-4-5-20251001': \{ input: 1,  output: 5 \}/.test(js) && !/input: 0\.80/.test(js));
  assert('the pricing card shows Haiku 4.5 at $1 / $5, not Haiku 3.5', /Claude Haiku 4\.5<\/div><div class="price-row">Input: <span class="price-val">\$1 \/ 1M tokens/.test(page) && !/Haiku 3\.5/.test(page));
  for (const f of ['photo-vision.js', 'receipt-vision.js']) {
    const src = read(path.join(FUNCTIONS, f));
    assert(f + ' records vision spend at $1 / $5 per 1M', /COST_INPUT_PER_TOKEN\s+= 1\.00 \/ 1_000_000/.test(src) && /COST_OUTPUT_PER_TOKEN = 5\.00 \/ 1_000_000/.test(src));
  }
  // 4. The chart: every bucket in the range, oldest → newest (it ran newest-
  //    first and skipped empty days). Run the real function.
  const vm = require('vm');
  const lf = js.replace(/\r\n/g, '\n');
  const start = lf.indexOf('function chartBuckets(');
  const end = lf.indexOf('\n}\n', start);
  assert('chartBuckets is a top-level function the test can lift', start >= 0 && end > start);
  const ctx2 = { Date, Object };
  vm.createContext(ctx2);
  vm.runInContext(lf.slice(start, end + 3) + '\nthis.__cb = chartBuckets;', ctx2);
  const now = new Date(2026, 8, 30, 15, 30);
  const at = (d, h) => ({ ts: new Date(2026, 8, d, h) });
  const day30 = ctx2.__cb([at(30, 9), at(28, 10), at(28, 11), at(2, 8)], '30d', now);
  assert('30 days → 30 bars, 9/1 … 9/30, empty days kept as 0',
    day30.length === 30 && day30[0][0] === '9/1' && day30[29][0] === '9/30'
    && day30.find((e) => e[0] === '9/28')[1] === 2 && day30.find((e) => e[0] === '9/29')[1] === 0 && day30.find((e) => e[0] === '9/2')[1] === 1);
  const today = ctx2.__cb([at(30, 9), at(30, 9), at(30, 14)], 'today', now);
  assert('today → one bar per hour up to now, in order', today.length === 16 && today[0][0] === '0:00' && today[15][0] === '15:00' && today[9][1] === 2);
}

section('AI tool panes inside the dashboard (2026-10-26 overnight audit: crm-1)');
{
  // The dashboard shows AI Usage, Decision Engine, Understand and Project Codex in iframes. Each page's own
  // "Back to Dashboard" / nav links navigated the FRAME to /pro/dashboard or /pro/login, which firebase.json serves
  // frame-ancestors 'none': a blank pane. One shared marker script now sets html.nbd-embedded when framed and each
  // page hides that chrome under it. (Painted check: tests/layouts-visual-audit/crm-ai-tool-panes.section.js.)
  const embed = read(path.join(PRO_JS, 'pages/pro-embed-mode.js'));
  const gate = read(path.join(PRO_JS, 'pages/pro-analytics-gate.js'));
  assert('pro-embed-mode.js marks a framed page, including when reading window.top throws',
    /try \{ if \(window\.self !== window\.top\) root\.classList\.add\('nbd-embedded'\); \} catch \(_\) \{ root\.classList\.add\('nbd-embedded'\); \}/.test(embed));
  assert('the analytics gate no longer carries its own copy of the detection', !/nbd-embedded/.test(gate.replace(/\/\/.*$/gm, '')));
  const chromeCss = read(path.join(ROOT, 'docs/pro/css/nbd-pro-chrome.css'));
  assert('the shared tool bar hides under html.nbd-embedded', /html\.nbd-embedded \.ntb\{display:none\}/.test(chromeCss));
  for (const p of ['docs/pro/analytics.html', 'docs/pro/understand.html', 'docs/pro/project-codex.html', 'docs/pro/ai-tree.html']) {
    const src = read(path.join(ROOT, p));
    assert(p + ' loads pro-embed-mode.js as an external deferred script (strict CSP: no inline script)',
      /<script src="\/pro\/js\/pages\/pro-embed-mode\.js" defer><\/script>/.test(src));
    assert(p + ' carries only the shared bar, which hides when framed', /<header class="ntb"/.test(src) && /href="\/pro\/css\/nbd-pro-chrome\.css/.test(src) && (src.match(/<header class="ntb"[\s\S]*?<\/header>/) || [''])[0].match(/\/pro\/dashboard/g).length === (src.match(/href="\/pro\/dashboard(?:\.html)?"/g) || []).length);
  }
  assert('Understand keeps its Saved button when framed (it sits by the title, outside the bar)',
    /<div class="hero" id="heroView">\s*<button type="button" class="tb-saved"/.test(read(path.join(ROOT, 'docs/pro/understand.html'))));
}

};
