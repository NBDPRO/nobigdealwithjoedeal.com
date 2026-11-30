/**
 * tests/ds-past-reviews-2026-11-29.test.js
 *
 * Past Sunday reviews (Daily Success, audit expansion 6). Up to 60 weekly reviews were saved and only the newest was ever read.
 * Now: a "Past reviews" list, the hard-thing follow-through rate, and a count of reviews in a row.
 *
 * Part 1 drives the new review-logic functions with tables (which Sunday a review counts for, what became of each hard thing,
 * the rate, the run). Part 2 runs the real review-ui.js over a fake DOM: the Dashboard card gets the button and the line only once
 * a review exists, the list opens over the page (and over an open review without closing it), and stored text never becomes markup.
 *
 * Run: node tests/ds-past-reviews-2026-11-29.test.js
 */
'use strict';

const path = require('path');
const K = require('./lib/src-kit');
const R = require(path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js', 'review-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const TODAY = '2026-11-29'; // a Sunday
const wk = (o) => Object.assign({ pct: 80, hit: 28, possible: 35, fullDays: 4, missTaxCents: 1500, taxMoved: true, weightChange: -0.7, weightVerdict: 'on-track', streak: 6, lastDone: null, kept: '', bailed: '', scary: '', scaryDue: null, at: 1 }, o || {});
const of = (days) => { const m = {}; days.forEach((d) => { m[d] = wk({}); }); return m; };

// Five saved reviews: a done hard thing, a missed one, an unmarked one, a week with none, and the newest (still open).
const FIVE = {
  '2026-10-25': wk({ scary: 'Call the adjuster', scaryDue: '2026-10-31' }),
  '2026-11-01': wk({ lastDone: true, scary: 'Raise the repair minimum', pct: 60 }),
  '2026-11-08': wk({ lastDone: false, scary: 'Book the dentist', kept: 'Trained three times', bailed: 'Skipped Thursday calls' }),
  '2026-11-16': wk({ lastDone: null, scary: '   ' }),                       // saved on a Monday, no hard thing set
  '2026-11-22': wk({ lastDone: null, scary: 'Send the Miller invoice', missTaxCents: 0, taxMoved: false, weightChange: 0.4 }),
};

console.log('\n1. which Sunday a review counts for (reviewSunday)');
{
  const rows = [
    ['2026-11-29', '2026-11-29', 'Sunday itself'], ['2026-11-30', '2026-11-29', 'Monday catch-up'], ['2026-12-01', '2026-11-29', 'Tuesday'],
    ['2026-12-02', '2026-11-29', 'Wednesday, the last day it is on time'], ['2026-12-03', '2026-12-06', 'Thursday is early for the next one'],
    ['2026-12-04', '2026-12-06', 'Friday'], ['2026-12-05', '2026-12-06', 'Saturday'], ['2026-12-31', '2027-01-03', 'across the new year'],
    ['2026-03-09', '2026-03-08', 'the Monday after the clocks change'],
  ];
  const bad = rows.filter(([dk, want]) => R.reviewSunday(dk) !== want);
  ok(rows.length + ' days map to the nearest Sunday, three days either side', bad.length === 0, JSON.stringify(bad.map(([dk]) => [dk, R.reviewSunday(dk)])));
}

console.log('\n2. the list (pastReviews)');
{
  const list = R.pastReviews(FIVE);
  ok('newest first, one row per saved review', list.map((r) => r.dk).join() === '2026-11-22,2026-11-16,2026-11-08,2026-11-01,2026-10-25');
  const by = (dk) => list.find((r) => r.dk === dk);
  const rows = [
    ['2026-10-25', 'done', '2026-11-01', 'the next review said done'],
    ['2026-11-01', 'missed', '2026-11-08', 'the next review said not done'],
    ['2026-11-08', 'unmarked', '2026-11-16', 'the next review left it blank'],
    ['2026-11-16', null, null, 'no hard thing was set (blank text is not one)'],
    ['2026-11-22', 'open', null, 'no later review yet'],
  ];
  const bad = rows.filter(([dk, outcome, markedOn]) => by(dk).outcome !== outcome || by(dk).markedOn !== markedOn);
  ok('each hard thing gets the verdict the NEXT saved review recorded, and the day it was recorded', bad.length === 0, JSON.stringify(bad.map(([dk]) => [dk, by(dk).outcome, by(dk).markedOn])));
  ok('the week each one reviewed is the 7 finished days before it was saved', by('2026-11-22').from === '2026-11-15' && by('2026-11-22').to === '2026-11-21' && by('2026-11-16').sunday === '2026-11-15');
  ok('stored numbers and text come through as saved', by('2026-11-01').pct === 60 && by('2026-11-08').kept === 'Trained three times' && by('2026-11-08').bailed === 'Skipped Thursday calls' && by('2026-10-25').scaryDue === '2026-10-31' && by('2026-11-22').weightChange === 0.4 && by('2026-11-22').taxMoved === false);
  const thin = R.pastReviews({ '2026-11-22': { scary: 'x' }, 'nope': wk({}), '2026-11-15': null, '2026-11-08': 'junk' })[0];
  ok('a review saved without numbers lists them as unknown (null), never as zero; junk keys and values are skipped', R.pastReviews({ '2026-11-22': { scary: 'x' }, nope: wk({}), '2026-11-15': null, '2026-11-08': 'junk' }).length === 1 && thin.pct === null && thin.fullDays === null && thin.missTaxCents === null && thin.weightChange === null && thin.streak === null);
  ok('nothing saved, or not an object: an empty list', R.pastReviews({}).length === 0 && R.pastReviews(null).length === 0 && R.pastReviews('x').length === 0);
  const before = JSON.stringify(FIVE);
  R.pastReviews(FIVE); R.followThrough(FIVE); R.reviewRun(FIVE, TODAY);
  ok('the store is never changed', JSON.stringify(FIVE) === before);
}

console.log('\n3. hard-thing follow-through (followThrough)');
{
  const f = R.followThrough(FIVE);
  ok('4 set: 1 done, 1 not done, 1 not marked, 1 still open', f.set === 4 && f.done === 1 && f.missed === 1 && f.unmarked === 1 && f.open === 1, JSON.stringify(f));
  ok('the rate is done out of the ones marked either way: 1 of 2 = 50%', f.judged === 2 && f.rate === 50);
  const chain = (verdicts) => { const m = {}; verdicts.forEach((v, i) => { m[R.addDays('2026-06-07', i * 7)] = wk({ scary: 'thing ' + i, lastDone: i === 0 ? null : verdicts[i - 1] }); }); return m; };
  const rows = [
    [[true, true, true, null], 100, 3, 'three done, newest open'],
    [[true, false, false, null], 33, 3, 'one of three'],
    [[true, true, false, null], 67, 3, 'two of three rounds to 67'],
    [[null, null, null], null, 0, 'none ever marked: no rate, not 0%'],
    [[false, null], 0, 1, 'one marked not done: 0%'],
  ];
  const bad = rows.filter(([v, rate, judged]) => { const x = R.followThrough(chain(v)); return x.rate !== rate || x.judged !== judged; });
  ok(rows.length + ' histories give the rate a hand count gives', bad.length === 0, JSON.stringify(bad.map(([v]) => [v, R.followThrough(chain(v))])));
  ok('nothing saved: all zeros and no rate', (() => { const x = R.followThrough({}); return x.set === 0 && x.judged === 0 && x.rate === null; })());
}

console.log('\n4. reviews in a row (reviewRun)');
{
  const rows = [
    [[], '2026-11-29', 0, true, 0, 'nothing saved'],
    [['2026-11-29'], '2026-11-29', 1, false, 1, 'saved today'],
    [['2026-11-08', '2026-11-15', '2026-11-22'], '2026-11-29', 3, true, 3, 'Sunday, this week not saved yet: the run stands'],
    [['2026-11-08', '2026-11-15', '2026-11-22'], '2026-12-02', 3, true, 3, 'Wednesday: last Sunday can still be caught up'],
    [['2026-11-08', '2026-11-15', '2026-11-22'], '2026-12-03', 0, true, 3, 'Thursday: last Sunday was missed, the run is over'],
    [['2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29'], '2026-12-03', 4, true, 4, 'Thursday, last Sunday done: next one still open'],
    [['2026-11-08', '2026-11-22'], '2026-11-22', 1, false, 2, 'a missed week breaks it'],
    [['2026-11-09', '2026-11-15', '2026-11-22'], '2026-11-22', 3, false, 3, 'a Monday catch-up counts for the Sunday before'],
    [['2026-11-12', '2026-11-15', '2026-11-22'], '2026-11-22', 2, false, 3, 'a Thursday review is for the coming Sunday, not the last one'],
    [['2026-11-15', '2026-11-17', '2026-11-22'], '2026-11-22', 2, false, 3, 'two reviews for the same Sunday count once'],
    [['2026-11-22', '2026-12-06'], '2026-11-29', 1, true, 1, 'a review dated after today is ignored'],
    [['2026-11-15', '2026-11-22'], 'nope', 0, false, 2, 'no usable date: no run, the total still counted'],
  ];
  const bad = rows.filter(([days, today, count, open, total]) => { const x = R.reviewRun(of(days), today); return x.count !== count || x.open !== open || x.total !== total; });
  ok(rows.length + ' histories give the run a hand count gives', bad.length === 0, JSON.stringify(bad.map(([days, today]) => [days, today, R.reviewRun(of(days), today)])));
  const x = R.reviewRun(FIVE, TODAY);
  ok('the five-review history: 5 in a row (the Monday one fills its Sunday), this week still open, newest saved 11-22', x.count === 5 && x.open === true && x.total === 5 && x.last === '2026-11-22', JSON.stringify(x));
}

// ── Part 2: the real review-ui.js over a fake DOM ──────────────────────────────────────────
function boot(o) {
  const opt = o || {};
  const dom = K.makeDom();
  // The harness keeps attributes only; review-ui reads data-* through dataset, as a browser gives it.
  Object.defineProperty(dom.El.prototype, 'dataset', { configurable: true, get() { const d = {}; Object.keys(this.attrs).forEach((k) => { if (k.indexOf('data-') === 0) d[k.slice(5).replace(/-([a-z])/g, (_m, c) => c.toUpperCase())] = this.attrs[k]; }); return d; } });
  const main = dom.document.createElement('div'); main.setAttribute('id', 'main'); dom.document.body.appendChild(main);
  const store = Object.assign({}, opt.storage || {});
  const nav = [], writes = [];
  const ctx = K.loadInVm(['docs/pro/daily-success/js/review-logic.js', 'docs/pro/daily-success/js/review-ui.js'], {
    document: dom.document, pages: [], getFloors: () => [], todayKey: () => opt.today || TODAY,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); writes.push(k); } },
    renderDash: function renderDash() {}, toast: () => {}, dsSettingsChanged: () => {},
    NBDNav: { opened: (n) => nav.push('open:' + n), closed: (n) => nav.push('close:' + n) },
    navigator: {}, setTimeout, clearTimeout, Date, JSON, Math,
  });
  return { ctx, dom, doc: dom.document, main, nav, writes, store, ui: ctx.NBDReviewUI };
}
const saved = (weeks) => ({ nbd_ds_reviews: JSON.stringify({ goal: {}, weeks }) });
const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

console.log('\n5. the Dashboard card');
{
  const none = boot({});
  ok('with no saved review the card has no Past reviews button and no line', !none.doc.querySelector('[data-rv-action="past"]') && !none.doc.querySelector('.rv-past-line') && !!none.doc.querySelector('#rvCard'));
  const b = boot({ storage: saved(FIVE) });
  const btn = b.doc.querySelector('#rvCard [data-rv-action="past"]');
  ok('with saved reviews it has the button, with how many', !!btn && /Past reviews \(5\)/.test(text(btn)), text(btn));
  ok('...and one line with the run and the follow-through, numbers and all', text(b.doc.querySelector('.rv-past-line')) === '5 reviews in a row (this week\'s is still open) · hard things 1 of 2 done (50%)', text(b.doc.querySelector('.rv-past-line')));
  const one = boot({ storage: saved({ '2026-11-29': wk({ scary: 'x' }) }) });
  ok('one review, nothing marked yet: "1 review in a row" and no made-up rate', text(one.doc.querySelector('.rv-past-line')) === '1 review in a row', text(one.doc.querySelector('.rv-past-line')));
  ok('the card writes nothing to the reviews store', !b.writes.includes('nbd_ds_reviews'));
}

console.log('\n6. the list');
{
  const b = boot({ storage: saved(FIVE) });
  const btn = b.doc.querySelector('#rvCard [data-rv-action="past"]');
  btn.focus();
  K.click(b.dom, btn);
  const ov = b.doc.getElementById('rvPastOverlay');
  ok('tapping the button opens a dialog over the page and locks the page behind it', !!ov && ov.classList.contains('open') && ov.getAttribute('role') === 'dialog' && ov.getAttribute('aria-label') === 'Past reviews' && b.doc.body.classList.contains('wc-lock'));
  ok('it is a back-swipe step of its own', b.nav.join() === 'open:reviews');
  // Focus in, the Tab trap, the inert page and focus back are a11y-ui.js's job for every .wc-ov sheet; the list must not move focus itself.
  ok('it is a .wc-ov sheet (so the shared dialog layer manages focus) and does not move focus on its own', ov.classList.contains('wc-ov') && b.doc.activeElement === btn);
  const weeks = ov.querySelectorAll('details.rv-pw');
  ok('one fold per saved review, newest first, only the newest open', weeks.length === 5 && /Sun, Nov 22/.test(text(weeks[0].querySelector('.rv-pw-date'))) && /Sun, Oct 25/.test(text(weeks[4].querySelector('.rv-pw-date'))) && weeks[0].hasAttribute('open') && !weeks[1].hasAttribute('open'));
  ok('a review saved on a Monday shows the day it was saved', /Mon, Nov 16/.test(text(weeks[1].querySelector('.rv-pw-date'))));
  const tags = weeks.map((w) => text(w.querySelector('.rv-pw-tag')));
  ok('each fold is tagged with what became of its hard thing, in words (not colour alone)', tags.join('|') === 'Hard thing open|No hard thing set|Hard thing not marked|✗ Hard thing not done|✓ Hard thing done', tags.join('|'));
  const tiles = ov.querySelectorAll('.rv-past-sum div').map(text);
  ok('the two numbers on top: follow-through with its counts, and reviews in a row', /^50%hard things done1 of 2 marked$/.test(tiles[0].replace(/\s/g, '').replace('hardthingsdone', 'hard things done').replace('1of2marked', '1 of 2 marked')) && /^5/.test(tiles[1]) && /reviews in a row/.test(tiles[1]) && /still open/.test(tiles[1]), JSON.stringify(tiles));
  ok('the note spells out every hard thing: 4 set (1 done, 1 not done, 1 not marked, 1 still open)', /Hard things set: 4 \(1 done, 1 not done, 1 not marked, 1 still open\)/.test(text(ov.querySelector('.rv-past-note'))));
  const w3 = text(weeks[2]);
  ok('a fold carries the week, floors, full days, tax, weight, the hard thing and the kept / bailed notes', /Week reviewed.*Nov 1 → Nov 7/.test(w3) && /Floors.*80%.*\(28\/35\)/.test(w3) && /Full days.*4\/7/.test(w3) && /Miss tax.*\$15 · moved to savings/.test(w3) && /Down 0\.7 lb/.test(w3) && /"Book the dentist"/.test(w3) && /Trained three times/.test(w3) && /Skipped Thursday calls/.test(w3), w3);
  ok('a done hard thing says when it was marked; a clean week says nothing owed; a gain reads Up', /Done \(marked Nov 1\)/.test(text(weeks[4])) && /Nothing owed/.test(text(weeks[0])) && /Up 0\.4 lb/.test(text(weeks[0])));
  K.click(b.dom, ov.querySelector('[data-rv-action="past-close"]'));
  ok('Close shuts it, unlocks the page and takes its back-swipe step away', !ov.classList.contains('open') && !b.doc.body.classList.contains('wc-lock') && b.nav.join() === 'open:reviews,close:reviews');
  const writesBefore = b.writes.length;
  b.ui.openPast(); b.ui.closePast();
  ok('opening and closing the list writes nothing, and the reviews store is never written by a read', b.writes.length === writesBefore && !b.writes.includes('nbd_ds_reviews'), b.writes.join());

  const empty = boot({});
  empty.ui.openPast();
  ok('opened with nothing saved (the Go sheet can do that) it says so plainly', /No reviews saved yet/.test(text(empty.doc.getElementById('rvPastOverlay'))) && empty.doc.querySelectorAll('details.rv-pw').length === 0);

  const hostile = boot({ storage: saved({ '2026-11-22': wk({ scary: '<img src=x onerror=1>', kept: '<script>bad()</script>', bailed: '"><b>x', scaryDue: '2026-11-28' }) }) });
  const html = hostile.ui.pastHtml();
  ok('stored text never becomes markup', !/<img|<script|<b>x/.test(html) && /&lt;img src=x onerror=1&gt;/.test(html));
  ok('no inline style or handler in the list or the card', !/\sstyle=|\son[a-z]+=/.test(b.ui.pastHtml()) && !/\sstyle=|\son[a-z]+=/.test(b.ui.cardHtml()));
}

console.log('\n7. over an open review, and Escape');
{
  const b = boot({ storage: saved(FIVE) });
  b.ui.open();
  const sheet = b.doc.getElementById('rvOverlay');
  const inSheet = sheet.querySelector('[data-rv-action="past"]');
  ok('the review sheet has its own way in', !!inSheet && sheet.classList.contains('open'));
  const kept = sheet.querySelector('#rvKept'); kept.value = 'typed and not saved yet';
  K.click(b.dom, inSheet);
  const ov = b.doc.getElementById('rvPastOverlay');
  ok('the list opens on top and the review underneath stays open with what was typed', ov.classList.contains('open') && sheet.classList.contains('open') && sheet.querySelector('#rvKept').value === 'typed and not saved yet');
  K.fire(b.dom, b.doc.body, 'keydown', { key: 'Escape' });
  ok('Escape closes the list only; the page stays locked for the review under it', !ov.classList.contains('open') && sheet.classList.contains('open') && b.doc.body.classList.contains('wc-lock'));
  K.fire(b.dom, b.doc.body, 'keydown', { key: 'Escape' });
  ok('a second Escape closes the review', !sheet.classList.contains('open') && !b.doc.body.classList.contains('wc-lock'));
  const noReviews = boot({});
  noReviews.ui.open();
  ok('with nothing saved the review sheet does not offer the list', !noReviews.doc.getElementById('rvOverlay').querySelector('[data-rv-action="past"]'));
}

console.log('\n8. wired in');
{
  const page = K.parseTags(K.read('docs/pro/daily-success/index.html'));
  const rules = K.cssRules(K.read('docs/pro/daily-success/css/review.css'));
  const mine = rules.filter((r) => r.selectors.some((s) => /rv-p(ast|w)/.test(s)));
  const sizes = mine.map((r) => r.decls['font-size']).filter(Boolean).map(parseFloat);
  ok('the list\'s type is 12px or more and a fold\'s tap row is at least 44px', sizes.length >= 8 && sizes.every((n) => n >= 12) && parseFloat(K.cssRule(rules, '.rv-pw-sum')['min-height']) >= 44, JSON.stringify(sizes));
  ok('a fold shows keyboard focus', /solid/.test(K.cssRule(rules, '.rv-pw-sum:focus-visible').outline));
  ok('review logic still loads before app.js and the review UI after it', (() => { const s = page.$$('script[src]').map((x) => x.attrs.src.split('?')[0].split('/').pop()); return s.indexOf('review-logic.js') > -1 && s.indexOf('review-logic.js') < s.indexOf('app.js') && s.indexOf('review-ui.js') > s.indexOf('app.js'); })());
}

console.log('\n9. the list always stacks above the weekly review');
{
  // Both sheets are .wc-ov with one z-index, so the later one in the body paints on top. The list was only appended when first
  // created: opened from the card first and from inside the review later, it sat UNDER the review while the review went inert.
  const order = (b) => b.doc.body.children.map((c) => c.id || (c.getAttribute ? c.getAttribute('id') : '') || '').filter((id) => /^rv(Past)?Overlay$/.test(id)).join('>');
  const a = boot({ storage: saved(FIVE) });
  a.ui.openPast(); a.ui.closePast();   // the list exists first...
  a.ui.open();                         // ...the review is created after it
  ok('(setup) the review sheet was created after the list', order(a) === 'rvPastOverlay>rvOverlay' && a.doc.getElementById('rvOverlay').classList.contains('open'), order(a));
  K.click(a.dom, a.doc.querySelector('#rvOverlay [data-rv-action="past"]'));
  ok('list made first, then opened from inside the review: the list is moved after the review in the page', order(a) === 'rvOverlay>rvPastOverlay' && a.doc.getElementById('rvPastOverlay').classList.contains('open'), order(a));
  const b = boot({ storage: saved(FIVE) });
  b.ui.open(); b.ui.openPast();
  ok('review made first: the list is after it too', order(b) === 'rvOverlay>rvPastOverlay', order(b));
  const css = K.cssRules(K.read('docs/pro/daily-success/css/review.css')).concat(K.cssRules(K.read('docs/pro/daily-success/css/workout-coach.css')));
  const z = (sel) => css.filter((r) => r.selectors.includes(sel)).map((r) => r.decls['z-index']).filter(Boolean).pop();
  ok('neither sheet has a z-index of its own that would undo the page order', z('#rvOverlay') === undefined && z('#rvPastOverlay') === undefined && z('.wc-ov') === '10000', [z('#rvOverlay'), z('#rvPastOverlay'), z('.wc-ov')].join());
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
