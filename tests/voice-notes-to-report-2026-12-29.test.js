#!/usr/bin/env node
/*
 * voice-notes-to-report-2026-12-29.test.js: "Use my visit notes" in the photo report screen (flag photoReportBuilder;
 * plan 4.7c). The real files run: the server's own buildAttachment makes the filed visit row, and the picker,
 * photo-report-builder.js, photo-report-visit-notes.js and photo-report.js run in a vm over a small DOM. Every name,
 * number and sentence is made up. Run: node tests/voice-notes-to-report-2026-12-29.test.js
 */
'use strict';
const vm = require('vm');
const { read, suite, makeDom, fire, click } = require('./lib/src-kit');
const { ok, section, done } = suite('Visit notes to photo report');
const LG = require('../functions/visit-capture-logic.js');
const JS = 'docs/pro/js/', tick = async (n) => { for (let i = 0; i < (n || 10); i++) await new Promise((r) => setImmediate(r)); };
const js = (v) => JSON.stringify(v);

const DAY = 86400000, T0 = Date.UTC(2026, 7, 14, 16);
const store = (p) => 'https://firebasestorage.googleapis.com/v0/b/made-up.appspot.com/o/' + encodeURIComponent(p) + '?alt=media&token=t';
const photo = (id, x) => Object.assign({ id, leadId: 'L', userId: 'rep', url: store('photos/rep/L/' + id + '.jpg'), createdAt: { seconds: T0 / 1000 },
  urls: { thumb: store(`photos/rep/L/_variants/${id}_thumb.webp`), med: store(`photos/rep/L/_variants/${id}_med.webp`), full: store(`photos/rep/L/_variants/${id}_full.webp`) } }, x);
const PHOTOS = [photo('b1', { phase: 'Before', location: 'Chimney', description: 'Old words on the photo' }), photo('b2', { phase: 'Before', location: 'North slope' }), photo('a1', { phase: 'After', tags: ['pipe_boots', 'After'] })];

/** The row the server files for a visit, by the server's own code. */
const row = (id, notes, startedAtMs, x) => LG.buildAttachment(Object.assign({ capture: { startedAtMs, durationSec: 600, audioPath: 'audio/rep/_inbox/x.webm', transcript: 'RAW-TRANSCRIPT' }, notes: notes && LG.sanitizeVisitNotes(notes), visitId: id, leadId: 'L', lead: { userId: 'rep', companyId: 'co' }, uid: 'rep', todayYmd: '2026-08-14', nowMs: startedAtMs + 1000 }, x)).activity;
const NOTES = {
  visit_type: 'estimate',
  summary: 'The flashing on the chimney has pulled away. Pat said the roof leaks over the family room. Their husband lost his job in March. The north slope is missing 2.5 squares of shingles. Matching shingles are gone.',
  promises: [{ who: 'jo', text: 'Replace the cracked pipe boot' }, { who: 'them', text: 'Move the cars' }],
  scope_facts: ['two layers, about 28 squares', 'they can do 9 thousand', 'call 859-555-0100'],
  insurance: { carrier: 'Made Up Mutual', claim_number: '1234567', deductible: '$1,000' },
};

function browser(o) {
  const dom = makeDom(), w = { document: dom.document, console: { warn() {}, log() {}, error() {} }, Date, Promise, JSON, Map, Set, Math, toasts: [], rows: [], sent: [], loads: [], reads: [], calls: [], activity: o.activity || {} };
  w.window = w; w.setTimeout = () => 0; w.clearTimeout = () => {}; w.addEventListener = () => {}; w.location = { hash: '' };
  w._user = { uid: 'rep', displayName: 'Sam Rep' }; w._userClaims = { companyId: 'co', role: 'manager' }; w.db = {}; w._customerId = 'L';
  w._leads = [{ id: 'L', firstName: 'Pat', lastName: 'Example', address: '1 Example Ln' }]; w._allPhotos = o.photos || PHOTOS;
  w.showToast = (m) => w.toasts.push(m); w.nbdModal = { open() {}, close() {} };
  w.NBDFlags = { enabled: (n) => o.flag !== false && n === 'photoReportBuilder' };
  const snap = (id, d) => ({ id, exists: () => !!d, data: () => d });
  w.doc = (db, ...p) => p.join('/'); w.collection = w.doc; w.where = (...a) => a; w.query = (c, ...wh) => ({ c, wh }); w.serverTimestamp = () => 7;
  w.getDocs = async (q) => {
    const c = q.c || q, wh = q.wh || []; w.reads.push(c + (wh.length ? '?' + wh.map((x) => x.join('')).join('&') : ''));
    if (/activity$/.test(c)) { if (w.offline) throw new Error('offline'); const l = Object.keys(w.activity).filter((k) => wh.every(([f, , v]) => w.activity[k][f] === v)).map((k) => snap(k, w.activity[k])); return { docs: l, forEach: (f) => l.forEach(f) }; }
    const l = c === 'photos' ? w._allPhotos.map((p) => snap(p.id, p)) : []; return { docs: l, forEach: (f) => l.forEach(f) };
  };
  w.getDoc = async (r) => snap(r, null); w.addDoc = async (c, d) => { w.rows.push(JSON.parse(js(d))); }; w.updateDoc = w.setDoc = async (r) => { w.wrote = r; };
  w._functions = {}; w._httpsCallable = (f, name) => async (d) => { w.calls.push(name); w.sent.push(JSON.parse(js(d)).payload); if (o.noServer) throw new Error('down'); return { data: { ok: true, url: 'https://x.example/r.pdf', path: 'p' } }; };
  w.NBDDocViewer = { open: (x) => { w.view = x; } };
  vm.createContext(w);
  const run = (f) => vm.runInContext(read(JS + f), w, { filename: f });
  w.ScriptLoader = { load: async (f) => { w.loads.push(f); const m = /js\/(photo-report-(?:builder|visit-notes)\.js)/.exec(f); if (m) run(m[1]); }, loadBundle: async () => {} };
  ['photo-damage-types.js', 'claim-wording-filter.js', 'photo-report.js'].forEach(run);
  w.q = (x) => dom.document.querySelector(x); w.all = (x) => dom.document.querySelectorAll(x);
  const d = dom.document, wrap = d.createElement('div'); wrap.setAttribute('id', 'photoReportPicker');
  wrap.innerHTML = '<div><div><button data-prp-preset="homeowner"></button><button data-prp-preset="adjuster"></button></div><div id="prpBuilder" hidden></div><button id="prpToggle"></button><button id="prpGenerate"></button></div>';
  d.body.appendChild(wrap); run('customer-photo-report-picker.js');
  w.press = async (sel) => { const e = typeof sel === 'string' ? w.q(sel) : sel; if (!e) throw new Error('nothing to press: ' + sel); click(dom, e); await tick(); };
  w.set = async (sel, v, type) => { const e = typeof sel === 'string' ? w.q(sel) : sel; if (!e) throw new Error('nothing to set: ' + sel); e.value = v; fire(dom, e, type || 'input'); await tick(); };
  /** Tick the line that holds these words. Answers its key. */
  w.tickLine = async (words, on) => { const l = w.all('.prx-vn').find((e) => e.textContent.includes(words)); if (!l) throw new Error('no line: ' + words); const b = l.querySelector('input'); b.type = 'checkbox'; b.checked = on !== false; fire(dom, b, 'change'); await tick(); return b.getAttribute('data-prx-id'); };
  w.of = (key, sel) => { const l = w.all('.prx-vn').find((e) => e.querySelector('input').getAttribute('data-prx-id') === key); return l.querySelector(sel); };
  w.shown = () => w.q('#prpBuilder').textContent;
  return w;
}
const open = async (o) => { const w = browser(o); w.openPhotoReportPicker(); await tick(); return w; };

(async () => {
  const ACT = { 'visit-one': row('one', NOTES, T0), 'visit-two': row('two', { visit_type: 'job_site', summary: 'The ridge vent is on.' }, T0 + 3 * DAY),
    'visit-mine': row('mine', { visit_type: 'personal', summary: 'x' }, T0 + DAY), 'visit-wait': row('wait', null, T0 + 2 * DAY), 'visit-bad': row('bad', null, T0 + 2 * DAY, { notesFailed: true }),
    memo1: { type: 'voice_memo', userId: 'rep', transcript: 'Skylight curb is rotten. She has cancer.', createdAt: { seconds: (T0 + DAY) / 1000 } }, n1: { type: 'note', source: 'rep', text: 'A typed note' }, 'cube-1': { source: 'thursday', type: 'call', summary: 'A phone call' } };

  section('The drafted notes, as lines');
  let w = await open({ activity: ACT });
  const V = w.NBDReportVisitNotes, rows = ['visit-one', 'visit-two', 'visit-mine', 'visit-wait', 'visit-bad'].map((id) => ({ id, data: ACT[id] }));
  let got = V.lines(rows, 'homeowner'), text = got.lines.map((l) => l.text);
  ok('newest visit first, each in the order it was drafted', js(text) === js(['The ridge vent is on.', 'The flashing on the chimney has pulled away.', 'Pat said the roof leaks over the family room.', 'The north slope is missing 2.5 squares of shingles.', 'Replace the cracked pipe boot', 'two layers, about 28 squares']), js(text));
  ok('each says where it came from', /^Visit, Aug 17, 2026$/.test(got.lines[0].from) && /Aug 14, 2026 · You said you would/.test(got.lines[4].from) && /Said \(not measured\)/.test(got.lines[5].from));
  ok('family, matching, their promise, money, a phone number and the insurance part are left out, and counted', got.cut === 6 && !/husband|job|Matching|cars|thousand|555|Mutual|1234567|deductible/i.test(js(got.lines)), got.cut + js(text));
  ok('a personal visit, one still being written and one that failed give no line and no count', !V.lines(rows.slice(2), 'homeowner').lines.length && V.lines(rows.slice(2), 'homeowner').cut === 0);
  const long = row('long', { visit_type: 'estimate', summary: 'A. ', scope_facts: Array.from({ length: 8 }, (_, i) => 'fact ' + i + ' ' + 'layer '.repeat(24)), promises: Array.from({ length: 6 }, (_, i) => ({ who: 'jo', text: 'step ' + i + ' ' + 'nail '.repeat(28) })) }, T0);
  got = V.lines([{ id: 'x', data: long }], 'homeowner');
  ok('a line the server cut off in the middle is not offered', /…$/.test(long.summary) && long.summary.length === 1500 && got.cut === 1 && !got.lines.some((l) => long.summary.endsWith(l.text)), got.cut);

  section('What never goes in');
  const no = { 'a phone number or an email': ['Call (859) 555-0100', 'Call 859 555 0100 first', 'Text 555-0100', 'five five five oh one zero zero is the cell', 'Write pat@made.example', 'pat at made dot com'],
    money: ['The roof was $400', 'He wants it under 9k', 'Under 12,000 if we can', 'about twelve thousand', 'It cost too much', 'They can’t afford it', 'Paid cash last time', 'She is on a fixed income', 'three hundred bucks', 'She owes on the house'],
    private: ['The claim was denied', 'The adjuster came by', 'State Farm sent a letter', 'His deductible is high', 'She had surgery', 'He is sick', 'Pat’s wife is home', 'The kids play there', 'They are getting divorced', 'His mother passed away', 'The neighbor’s tree did it', 'The people next door had theirs done', 'The gate code is 1234', 'They are out of town until Friday', 'She lives alone', 'Their lawyer called'],
    'words a report': ['Matching shingles are gone', 'The shingles do not match'] };
  Object.keys(no).forEach((why) => { const bad = no[why].filter((t) => V.trouble(t, 'adjuster').indexOf(why) === -1); ok(why + ': ' + no[why].length + ' ways of saying it', !bad.length, bad.join(' | ')); });
  const yes = ['The north slope is missing 2.5 squares.', 'about 2,800 square feet', 'two thousand square feet of decking', 'The leak is over the family room', 'Stain in the kids’ bedroom ceiling', '6/12 pitch, two layers', 'Hip and ridge caps are cracked', 'The dead valley holds leaves', 'Knee wall flashing is loose', 'Shingles separated at the rake', 'Put on in 2009', '3-4 inches of granules in the gutter', 'Pat picked the gray color'];
  ok('ordinary roof talk stays', !yes.filter((t) => V.trouble(t, 'homeowner')).length, yes.filter((t) => V.trouble(t, 'homeowner')).join(' | '));
  ok('inspection: not to a homeowner, fine on an insurance report', !!V.trouble('Done at the inspection', 'homeowner') && !V.trouble('Done at the inspection', 'adjuster'));

  section('A photo for a line');
  ok('only when the line names a part the photo is tagged with', js(V.suggest('The flashing on the chimney has pulled away.', PHOTOS)) === js([{ id: 'b1', parts: ['chimney'] }]) && js(V.suggest('Replace the cracked pipe boot', PHOTOS)) === js([{ id: 'a1', parts: ['pipe boot'] }]) && js(V.suggest('North slope is bad', PHOTOS)) === js([{ id: 'b2', parts: ['north side'] }]));
  ok('a different side, a photo’s own caption or no part at all suggests nothing', !V.suggest('The south slope is bad', PHOTOS).length && !V.suggest('Old words on the photo', PHOTOS).length && !V.suggest('two layers', PHOTOS).length);

  section('The screen');
  ok('a button, and nothing is read until it is tapped', !!w.q('[data-prx="vn-open"]') && w.q('[data-prx="vn-open"]').textContent === 'Use my visit notes' && !w.reads.some((r) => /activity/.test(r)));
  await w.press('[data-prx="vn-open"]');
  ok('it reads this customer’s filed visit rows and nothing else: no transcript, no recording, no server call', js(w.reads.filter((r) => !/docFormats/.test(r))) === js(['leads/L/activity?source==visit-capture']) && !w.calls.length && !/visit_captures|call_briefs|transcribeVoiceMemo/.test(read(JS + 'photo-report-visit-notes.js').replace(/\/\*[\s\S]*?\*\//, '')));
  ok('the lines show, none ticked, with how many were left out', w.all('.prx-vn').length === 6 && !w.all('.prx-vn input').some((b) => b.hasAttribute('checked')) && /6 lines were left out/.test(w.shown()) && !/husband|Mutual|555|RAW-TRANSCRIPT|cancer/.test(w.shown()));
  ok('looking changes nothing in the report', js(w._prpCollect().notes) === '{}' && js(w._prpCollect().captions) === '{}');
  let k = await w.tickLine('flashing on the chimney');
  ok('ticked: the words can be edited, a place must be picked, and a photo is suggested, not used', w.of(k, 'textarea').textContent === 'The flashing on the chimney has pulled away.' && /Suggested, tagged chimney/.test(w.shown()) && js(w._prpCollect().captions) === '{}');
  ok('the places: the opening text, each section that has photos, a photo’s caption', js(w.of(k, 'select').children.map((x) => x.textContent)) === js(['Pick a place', 'The opening text', 'A note under “Before”', 'A note under “After”', 'A photo’s caption']), js(w.of(k, 'select').children.map((x) => x.textContent)));
  await w.press('[data-prx="vn-add"]');
  ok('no place picked: nothing is added, and it says which', js(w._prpCollect().notes) === '{}' && /Not added: pick where “The flashing/.test(w.toasts.slice(-1)[0]), w.toasts.join(' | '));
  await w.set(w.of(k, 'textarea'), 'The chimney flashing has pulled away from the brick.');
  await w.press(w.of(k, '[data-prx-id="b1"]'));
  ok('the suggested photo is used on a tap, and the edit is kept', /takes the place of the photo’s own caption/.test(w.shown()) && w.of(k, 'textarea').textContent === 'The chimney flashing has pulled away from the brick.' && js(w._prpCollect().captions) === '{}');
  const k2 = await w.tickLine('north slope is missing'), sel = (key, v) => { const s = w.of(key, 'select'); s.tagName = 'SELECT'; return w.set(s, v, 'change'); };
  await sel(k2, 'before');
  const k3 = await w.tickLine('family room'); await sel(k3, 'open');
  await w.set(w.of(k3, 'textarea'), 'The roof leaks over the family room. Call 859-555-0100.');
  await w.press('[data-prx="vn-add"]');
  ok('a phone number typed into a line stops the add, whole', /Not added: .*a phone number/.test(w.toasts.slice(-1)[0]) && js(w._prpCollect().notes) === '{}' && js(w._prpCollect().captions) === '{}', w.toasts.slice(-1)[0]);
  await w.set(w.of(k3, 'textarea'), 'The roof leaks over the family room.');
  await w.press('[data-prx="vn-add"]');
  let c = w._prpCollect();
  ok('each line went where it was sent, in the words on the screen', c.notes.coverLetter === 'The roof leaks over the family room.' && c.notes.sections.before === 'The north slope is missing 2.5 squares of shingles.' && c.captions.b1 === 'The chimney flashing has pulled away from the brick.', js(c));
  ok('and shows in boxes the rep can still edit', w.q('[data-note="coverLetter"]').textContent === 'The roof leaks over the family room.' && w.q('[data-sec-note="before"]').textContent === c.notes.sections.before && w.q('[data-prx-in="vn-cap"]').textContent === c.captions.b1 && w.all('.prx-vn').filter((e) => /· Added/.test(e.textContent)).length === 3);
  await w.tickLine('family room'); await sel(k3, 'open'); await w.press('[data-prx="vn-add"]');
  ok('adding a line twice does not print it twice', w._prpCollect().notes.coverLetter.match(/family room/g).length === 1);

  section('The report');
  await w.set('[data-prx-in="vn-cap"]', 'The flashing has pulled away.');
  await w.press('#prpGenerate'); await tick(20);
  const before = js(w.sent[0]), filed = js(w.rows[0]), sec = w.sent[0].sections.find((s) => s.id === 'before');
  ok('it prints the words, the caption on that photo only', w.sent[0].notes.coverLetter === 'The roof leaks over the family room.' && sec.note === 'The north slope is missing 2.5 squares of shingles.' && sec.photos.map((p) => p.caption).join('|') === 'The flashing has pulled away.|', js(sec.photos.map((p) => p.caption)));
  ok('the photo keeps its own caption', PHOTOS[0].description === 'Old words on the photo' && !w.wrote);
  ok('the filed report holds the words and no tie to a visit', /The flashing has pulled away\./.test(filed) && !/visit-one|visit-capture|activity/.test(filed + before));
  w.activity['visit-one'].summary = 'Something else. Entirely.';
  await w.press('#prpGenerate'); await tick(20);
  ok('changing the visit notes later changes no report, filed or half made', js(w.rows[0]) === filed && js(w.sent[1].notes) === js(w.sent[0].notes));
  ACT['visit-one'] = w.activity['visit-one'] = row('one', NOTES, T0);

  w = await open({ activity: ACT, noServer: true });
  await w.generatePhotoReport('L', 'adjuster', { captions: { b1: 'The flashing pulled away.' } }); await tick(20);
  ok('an insurance report, and the one made in the browser, use it too', /The flashing pulled away\./.test(w.view.html) && !/Old words on the photo/.test(w.view.html));
  ok('with no opening text there is nothing to warn about', !w.toasts.some((t) => /leaves out your opening text/.test(t)));
  await w.generatePhotoReport('L', 'homeowner', { notes: { sections: { before: 'Two layers.' } } }); await tick(20);
  ok('the browser’s own copy cannot hold the opening text or notes, and the rep is told', w.toasts.some((t) => /leaves out your opening text and notes/.test(t)));
  await w.generatePhotoReport('L', 'homeowner', { captions: { b1: 'Matching flashing.', gone: 'x' } }); await tick(20);
  ok('the report checks a caption again: words it refuses print nowhere and the rep is told', w.sent[2].sections[0].photos[0].caption === 'Old words on the photo' && w.toasts.some((t) => /left out: “Matching flashing/.test(t)));
  ok('a caption for a photo that is not in the report is not lost quietly', w.toasts.some((t) => /1 note or caption did not print/.test(t)), w.toasts.join(' | '));

  section('Voice memos, an empty list, a failed read');
  w = await open({ activity: ACT });
  await w.press('[data-prx="vn-open"]');
  ok('a voice memo is word for word, so it is not shown at first', !/Skylight/.test(w.shown()));
  await w.press('[data-prx="vn-memos"]');
  ok('a second tap shows them, through the same check', /Skylight curb is rotten\./.test(w.shown()) && /Voice memo, Aug 15, 2026/.test(w.shown()) && !/cancer/.test(w.shown()) && /7 lines were left out/.test(w.shown()) && /word for word/.test(w.shown()));
  await w.press('[data-prp-preset="adjuster"]');
  ok('changing the kind of report starts clean', !!w.q('[data-prx="vn-open"]') && js(w._prpCollect().captions) === '{}');
  w = await open({ activity: {} });
  await w.press('[data-prx="vn-open"]');
  ok('none yet: it says so', /No visit notes on this customer yet/.test(w.shown()) && !w.q('[data-prx="vn-add"]'));
  w = await open({ activity: ACT }); w.offline = true;
  await w.press('[data-prx="vn-open"]');
  ok('a read that failed is not “none”', /did not load/.test(w.shown()) && !/No visit notes/.test(w.shown()));
  w.offline = false; await w.press('[data-prx="vn-again"]');
  ok('and can be tried again', w.all('.prx-vn').length === 6);
  w = await open({ activity: { 'visit-h': row('h', { visit_type: 'other', summary: 'The <img src=x> vent is loose.' }, T0) } });
  await w.press('[data-prx="vn-open"]');
  ok('what was said is text, never markup', w.all('.prx-vn img').length === 0 && /<img src=x> vent/.test(w.shown()));
  w = await open({ activity: ACT, photos: [photo('s1', { phase: 'Before', location: 'Chimney', sharedWithHomeowner: true }), photo('b1', { phase: 'After', location: 'Chimney' })] });
  await w.press('[data-prx="vn-open"]'); k = await w.tickLine('flashing on the chimney');
  ok('a photo the homeowner’s report will not print is not offered', !!w.of(k, '[data-prx-id="s1"]') && !w.of(k, '[data-prx-id="b1"]') && !/After/.test(w.of(k, 'select').textContent));

  section('The switch, and who can read it');
  w = await open({ activity: ACT, flag: false });
  ok('off: no button, no file, no read, and the report asked for is what it was', !w.q('[data-prx]') && !w.loads.length && !w.reads.length && !('captions' in w._prpCollect()));
  await w.generatePhotoReport('L', 'homeowner', { captions: { b1: 'x' } }); await tick(20);
  ok('off: a caption sent along is ignored', w.sent[0].sections[0].photos[0].caption === 'Old words on the photo');
  const rules = read('firestore.rules');
  ok('visit rows are readable by the customer’s own people; the transcript only by who recorded it', /match \/activity\/\{activityId\}[\s\S]{0,400}notViewer\(\) \|\| resource\.data\.source in \['rep', 'visit-capture'\]/.test(rules) && /OWNER-only read and write/.test(rules));
  done();
})().catch((e) => { console.error(e); process.exit(1); });
