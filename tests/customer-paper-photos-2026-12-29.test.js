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
['estimates.js', 'maps-routing.js', 'photo-report.js', 'inspection-report-engine.js'].forEach((f) => ok(f + ': its report counts its pages', /@bottom-right\s*\{\s*content:\s*"Page " counter\(page\) " of " counter\(pages\)/.test(js(f))));

console.log('D. insurance photo report');
const pr = js('photo-report.js');
ok('each section starts where the last one ended', /photoGrid\(during, before\.length\)/.test(pr) && /photoGrid\(after, before\.length \+ during\.length\)/.test(pr) && /photoGrid\(other, before\.length \+ during\.length \+ after\.length\)/.test(pr)
  && /const num = \(\(from \|\| 0\) \+ i \+ 1\)/.test(pr));

console.log('E. referral');
const card = text(html('referral_card', { firstName: 'Jane', lastName: 'Smith', referralCode: 'JANE-1' }));
ok('blank amount: the card has the code and no reward words', /JANE-1/.test(card) && !/reward|bonus|\$|Ask Us/i.test(card), card);
const paid = text(html('referral_card', { firstName: 'Jane', lastName: 'Smith', bonusAmount: '50', terms: 'My own terms.' }));
ok('a typed amount and typed terms still print', /Referral Reward \$50\.00/.test(paid) && /My own terms\./.test(paid), paid);
ok('the neighborhood mailer promises no reward', !/reward|referral program/i.test(text(html('neighborhood_mailer', { neighborhoodName: 'Maple Ridge' }))));
ok('no "$100 referral" in the emails or the job-help playbook', !/\$100 referral/.test(js('email_system.js') + js('decision-engine.js')));

console.log('F. adjuster wording');
const OFFER = /[Ii]f you ask (?:us|me) to, (?:we|I) can be at the home to point out the damage (?:we|I) documented/;
const FILES = ['company-profile.js', 'doc-preflight.js', 'document-generator-library.js', 'document-generator-templates.js', 'email_system.js', 'storm-center.js', 'storm-integration.js'];
FILES.forEach((f) => {
  ok(f + ': makes the offer only when asked', OFFER.test(js(f)));
  ok(f + ': no "meet your adjuster" offer', !/(?:can|will|we'll) meet (?:with )?(?:your|the) adjuster|walk the adjuster/i.test(js(f)));
});
const guide = text(html('claim_guide'));
ok('claim guide: no invented 48-72 hours or 30-60 days', guide.length > 400 && !/48-72|30-60 days/.test(guide) && OFFER.test(guide));
ok('no offer of "Insurance Claim Assistance"', !/Insurance Claim Assistance/i.test(js('doc-preflight.js')));

console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
if (fails.length) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
