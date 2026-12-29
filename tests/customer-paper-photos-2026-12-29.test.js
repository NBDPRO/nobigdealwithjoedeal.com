/**
 * tests/customer-paper-photos-2026-12-29.test.js
 *
 * Customer paperwork, split out of draft #3474 (and the last of #3477):
 *   A. no paper prints an empty "Click to add photo" / "Photo" box: with no
 *      photo picked the section is left out
 *   B. a picked photo prints its number, its date and the rep's own caption;
 *      an AI caption never prints, and a claim promise is taken out
 *   C. "Page X of Y" is the printer's own count, not a typed "Page 1"
 *   D. the insurance photo report numbers its photos in one run
 *   E. no referral amount or reward unless the rep types one (Joe, 2026-12-14)
 *   F. adjuster wording: "If you ask us to, we can be at the home to point out
 *      the damage we documented" (Joe, 2026-12-21)
 *
 * Runs the shipped code. Made-up people and places.
 * Run: node tests/customer-paper-photos-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./helpers/clause-v1-harness');

const JS = path.join(__dirname, '..', 'docs', 'pro', 'js');
const js = (f) => fs.readFileSync(path.join(JS, f), 'utf8');
let passed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail === undefined ? '' : '\n      got: ' + String(detail).slice(0, 300)));
}
const body = (h) => String(h || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
const text = (h) => body(h).replace(/<[^>]+>/g, ' ').replace(/&middot;/g, '·').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

function env(withFilter) {
  const e = H.docs({});
  H.load(e, 'docs/pro/js/document-generator-library.js');
  if (withFilter !== false) H.load(e, 'docs/pro/js/claim-wording-filter.js');
  e.win._leadDoc = { id: 'L1', address: H.OH_ADDR, jobType: 'cash' };
  return e;
}
const e = env();
const D = e.win.NBDDocGen;
const base = () => ({ homeownerName: 'Jane Smith', address: H.OH_ADDR, claimNumber: 'CLM-8', insuranceCompany: 'State Farm',
  companyProfile: H.profileFor(e.win, H.BIZ_ADDR), leadId: 'L1', completionDate: '2026-11-10', supplementItems: [], workDescription: 'Roof replacement' });
const html = (type, extra, dg) => String((dg || D).getHTML(type, Object.assign(base(), extra || {})));

// noon UTC, so the day is the same in every US time zone
const TAKEN = Date.UTC(2026, 9, 4, 16), UP = Date.UTC(2026, 9, 9, 16);
const P1 = { id: 'a', url: 'https://x.test/a.jpg?t=1&u="2', description: 'Lifted shingle on the north slope', exif: { takenAt: TAKEN }, aiSuggestion: { caption: 'AISAYSHAIL' } };
const P2 = { id: 'b', url: 'https://x.test/b.jpg', createdAt: { seconds: UP / 1000 }, aiSuggestion: { caption: 'AISAYSHAIL' } };
const P3 = { id: 'c', url: 'https://x.test/c.jpg', caption: 'New ridge vent' };

console.log('A. no photos, no boxes');
const PAPERS = { proposal: 'photos', supplement_request: 'photos', certificate_of_completion: 'afterPhotos', company_intro: 'photos', before_after_report: 'beforePhotos', inspectionHomeowner: 'photos', inspectionInsurance: 'photos' };
Object.keys(PAPERS).forEach((t) => {
  const none = html(t);
  ok(t + ': renders', text(none).length > 200 && none.indexOf('RENDER_ERROR') !== 0);
  ok(t + ': no empty photo box and no "add" helper line', !/class="photo-zone"/.test(body(none)) && !/Click to add photo|Add captions/.test(none));
  const one = {}; one[PAPERS[t]] = [P1, P2];
  const h = html(t, one);
  ok(t + ': picked photos print, numbered, dated and captioned', /<img src="https:\/\/x\.test\/a\.jpg\?t=1&amp;u=&quot;2"/.test(h)
    && /Photo 1 · Taken Oct 4, 2026 Lifted shingle on the north slope/.test(text(h)) && /Photo 2 · Uploaded Oct 9, 2026/.test(text(h)), text(h).slice(0, 300));
  ok(t + ': the AI caption never prints', !/AISAYSHAIL/.test(h));
});
ok('supplement: the Photo Evidence heading goes with the photos', !/Photo Evidence/.test(text(html('supplement_request'))) && /Photo Evidence/.test(text(html('supplement_request', { photos: [P1] }))));
ok('before and after: one run of numbers', /Photo 1 ·.*Photo 2 ·.*Photo 3 New ridge vent/.test(text(html('before_after_report', { beforePhotos: [P1, P2], afterPhotos: [P3] }))));
ok('before and after: an empty side says so', /No before photos were included\./.test(text(html('before_after_report', { afterPhotos: [P3] }))));

console.log('B. captions');
const PROMISE = { id: 'z', url: 'https://x.test/z.jpg', description: 'Dented gutter. Your insurance will pay for all of this.' };
ok('a claim promise in a caption is taken out, the rest stays', D._photoCaption(PROMISE) === 'Dented gutter.', D._photoCaption(PROMISE));
const bare = env(false).win.NBDDocGen;
ok('the resized copy prints when there is one, not the original upload', ['proposal', 'supplement_request'].every((t) => { const h = html(t, { photos: [{ url: 'https://x.test/orig.jpg', urls: { full: 'https://cdn.test/full.webp' } }] }); return h.indexOf('https://cdn.test/full.webp') > 0 && h.indexOf('orig.jpg') < 0; }));
ok('a picked file dated only by the upload clock says Uploaded, a camera shot says Taken', D._photoDateLine({ filename: 'a.jpg', capturedAtSource: 'device', capturedAt: UP }) === 'Uploaded Oct 9, 2026' && D._photoDateLine({ capturedAtSource: 'device', capturedAt: TAKEN }) === 'Taken Oct 4, 2026');
ok('no claim filter loaded: the number and date print, the caption does not', bare._photoCaption(P1) === '' && /Photo 1 · Taken Oct 4, 2026/.test(text(html('proposal', { photos: [P1] }, bare))));
ok('the paperwork bundle loads the claim filter before the generator', /docgen: \[[\s\S]{0,300}claim-wording-filter\.js\?v=\d+'[\s\S]{0,120}document-generator\.js\?v=/.test(js('script-loader.js')));
ok('photo pickers start empty on a supplement request', (() => {
  H.load(e, 'docs/pro/js/doc-preflight.js');
  const f = [].concat(...e.win.DocPreflight.DOC_SCHEMAS.supplement_request.sections.map((s) => s.fields)).find((x) => x.key === 'photos');
  return !!f && f.type === 'photo-selector' && f.source === 'literal:' && !f.required;
})());

console.log('C. page numbers');
['contract', 'proposal', 'inspectionHomeowner', 'inspectionInsurance'].forEach((t) => {
  const h = html(t);
  ok(t + ': the printed page counts itself, and no typed "Page 1"', /@bottom-right \{\s*content: "Page " counter\(page\) " of " counter\(pages\)/.test(h) && !/Page 1/.test(text(h)));
});
['estimates.js', 'maps-routing.js', 'inspection-report-engine.js'].forEach((f) => ok(f + ': its report counts its pages', /@bottom-right\s*\{\s*content:\s*"Page " counter\(page\) " of " counter\(pages\)/.test(js(f))));

console.log('E. referral');
const card = text(html('referral_card', { firstName: 'Jane', lastName: 'Smith', referralCode: 'JANE-1' }));
ok('blank amount: the card has the code and no reward words', /JANE-1/.test(card) && !/reward|bonus|\$|Ask Us/i.test(card), card);
const paid = text(html('referral_card', { firstName: 'Jane', lastName: 'Smith', bonusAmount: '50', terms: 'My own terms.' }));
ok('a typed amount and typed terms still print', /Referral Reward \$50\.00/.test(paid) && /My own terms\./.test(paid), paid);
ok('the neighborhood mailer promises no reward', !/reward|referral program/i.test(text(html('neighborhood_mailer', { neighborhoodName: 'Maple Ridge' }))));

console.log('F. adjuster wording');
const OFFER = /[Ii]f you ask (?:us|me) to, (?:we|I) can be at the home to point out the damage (?:we|I) documented/;
const profile = JSON.stringify(e.win.NBD_COMPANY_PROFILE_DEFAULTS), letter = text(html('insurance_next_steps'));
ok('company profile: the offer is made only when asked', OFFER.test(profile));
ok('insurance next-steps letter: the offer is made only when asked', OFFER.test(letter), letter.slice(0, 300));
// Words that are gone from every CRM file this draft swept, wherever they sat.
const SWEPT = ['company-profile.js', 'decision-engine.js', 'doc-preflight.js', 'document-generator-library.js', 'document-generator-templates.js', 'email_system.js', 'storm-center.js', 'storm-integration.js'];
const GONE = { 'meet your adjuster': /(?:can|will|we'll) meet (?:with )?(?:your|the) adjuster|walk the adjuster/i, 'a $100 referral': /\$100 referral/, 'Insurance Claim Assistance': /Insurance Claim Assistance/i };
Object.keys(GONE).forEach((w) => SWEPT.forEach((f) => ok(f + ': no offer of ' + w, !GONE[w].test(js(f)))));
const guide = text(html('claim_guide'));
ok('claim guide: no invented 48-72 hours or 30-60 days', guide.length > 400 && !/48-72|30-60 days/.test(guide) && OFFER.test(guide));
ok('claim guide: step 4 is the adjuster’s visit, not a promise to meet them', /The Adjuster’s Visit/.test(guide) && !/meet the adjuster/i.test(guide));

// D. the photo report, run end to end with the PDF server down, so it builds the page itself
(async () => {
  console.log('D. insurance photo report');
  const shot = (id, phase) => ({ id, phase, capturedAt: TAKEN, urls: { full: 'https://cdn.test/' + id + '.webp' } });
  const docs = [shot('a', 'before'), shot('b', 'before'), shot('c', 'during'), shot('d', 'after')].map((p) => ({ id: p.id, data: () => p }));
  let page = '';
  const win = { _user: { uid: 'u1' }, _leads: [{ id: 'L1', firstName: 'Jane', address: '1 Test St' }], db: {}, where: () => ({}), query: () => ({}), collection: () => ({}), getDocs: async () => ({ docs }),
    NBDDocViewer: { open: (o) => { page = o.html || ''; } }, open: () => null, _functions: {}, _httpsCallable: () => async () => { throw new Error('server down'); } };
  const sb = { window: win, console: { log() {}, warn() {}, error() {} }, showToast() {}, setTimeout, clearTimeout };
  vm.createContext(sb);
  ['photo-damage-types.js', 'claim-wording-filter.js', 'photo-report.js'].forEach((f) => vm.runInContext(js(f), sb, { filename: f }));
  await win.generatePhotoReport('L1', 'adjuster', {});
  const nums = (page.match(/<div class="ph-num">#\d+/g) || []).map((x) => x.slice(-2)).join();
  ok('one run of numbers through before, during and after', nums === '01,02,03,04', nums);
  ok('its printed page counts itself', /@bottom-right\{ content:"Page " counter\(page\) " of " counter\(pages\)/.test(page));

  console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((err) => { console.log(err); process.exit(1); });
