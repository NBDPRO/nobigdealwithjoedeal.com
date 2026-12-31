#!/usr/bin/env node
/*
 * customer-file-explorer-2026-12-30.test.js: File Explorer on the customer page (J-132, flag customerFileExplorer, off):
 * the rules that need no browser. Who gets which look, that every block of the real page has a section of its own, and
 * what the address and the counts say. The screen itself is walked by customer-file-explorer-ui-2026-12-30.test.js.
 * Run: node tests/customer-file-explorer-2026-12-30.test.js
 */
'use strict';
const { read, suite, parseTags, blankComments, stripCssComments } = require('./lib/src-kit');
const { ok, section, done } = suite('Customer File Explorer, the rules');
const V = require('../docs/pro/js/customer-view-switch.js'), X = require('../docs/pro/js/customer-explorer.js'), F = require('../docs/pro/js/customer-explorer-files.js');
const POLICY = require('../functions/portal-doc-policy.js'), { sharedReportRows, REPORT_URL_BASE } = require('../functions/portal-booking.js');
const by = (id) => X.SECTIONS.find((s) => s.id === id);

section('Who gets which look');
ok('Classic for everyone without a saved choice, and for anything that is not the one known word', [undefined, null, '', 'classic', 'Explorer', true, 1, {}].every((v) => V.modeFrom(v) === 'classic'));
ok('File Explorer only when it was chosen', V.modeFrom('explorer') === 'explorer');
ok('the device hint is an nbd_ key, so signing out wipes it', /^nbd_/.test(V.HINT));
const host = blankComments(read('docs/pro/js/customer-phone-order.js'));
ok('the page fetches it only with the flag on, or on a device that was last using it', /if \(\(last \|\| \(F && F\.enabled\('customerFileExplorer'\)\)\) && window\.ScriptLoader\)/.test(host) && V.FLAG === 'customerFileExplorer');

section('Every block of the page has a section');
const page = parseTags(read('docs/pro/customer.html'));
ok('customer.html loads none of it by itself', !page.all.some((e) => /customer-(explorer|view-switch)/.test((e.attrs.src || '') + (e.attrs.href || ''))));
/** Enough of matches() for this map: a list of #id and .class. */
const like = (el) => ({ matches: (sel) => sel.split(',').map((s) => s.trim()).some((s) => (s[0] === '#' ? el.attrs.id === s.slice(1) : (el.attrs.class || '').split(/\s+/).includes(s.slice(1)))) });
const box = page.all.find((e) => (e.attrs.class || '') === 'container'), tabs = box.children.filter((e) => /\btab-content\b/.test(e.attrs.class || ''));
const homes = tabs.filter((t) => t.attrs.id !== 'overviewTab').map((t) => X.homeOf(like(t)).id);
ok('the seven sections after Overview each open on their own', homes.length === 7 && new Set(homes).size === 7 && !homes.includes('overview'), homes.join());
const grid = page.byId('overviewTab').children[0].children.find((e) => /\bcontent-grid\b/.test(e.attrs.class || ''));
const panels = grid.children.flatMap((c) => c.children).map((p) => Object.assign({ name: p.attrs.id || p.attrs.class }, X.homeOf(like(p))));
const at = (id) => panels.filter((p) => p.id === id && !p.dup).map((p) => p.name).join();
ok('Overview\'s panels are split: tasks, notes, estimates, money, insurance, production and numbers', ['tasks', 'notes', 'estimates', 'invoices', 'insurance', 'production', 'numbers'].every((id) => at(id)), JSON.stringify(panels));
ok('what is left in Overview is the customer\'s own details and where it stands', at('overview') === 'panel cpo-info,dispositionFold', at('overview'));
ok('its short copies of Photos and Files are the only panels never shown', panels.filter((p) => p.dup).map((p) => p.id).sort().join() === 'documents,photos');
ok('a block nobody has mapped yet turns up in Overview, not nowhere', X.homeOf({ matches: () => false }).id === 'overview');
const real = (sel) => sel.split(',').map((s) => s.trim()).filter((s) => s !== '#conversationTab').every((s) => page.all.some((e) => like(e).matches(s)));
ok('every selector in the map is on the page', X.SECTIONS.every((s) => ['tab', 'sel', 'dup', 'count'].every((k) => !s[k] || real(s[k]))), X.SECTIONS.filter((s) => ['tab', 'sel', 'dup', 'count'].some((k) => s[k] && !real(s[k]))).map((s) => s.id).join());
ok('calls and recordings have a section and no share control of any kind here', by('calls') && by('recordings') && !/share/i.test(JSON.stringify([by('calls'), by('recordings')])));

ok('the timeline with its filters shows in Activity Timeline too, and nothing else is in two places', panels.length > 5 && grid.children.flatMap((c) => c.children).map((p) => X.alsoIn(like(p))).filter(Boolean).join() === 'timeline');

section('The address');
ok('only a known section counts', X.sectionFrom('?id=a&folder=photos') === 'photos' && X.sectionFrom('?folder=docs-reports') === 'docs-reports' && X.sectionFrom('?folder=nope') === null && X.sectionFrom('?id=a') === null && X.sectionFrom('') === null && X.sectionFrom('?myfolder=photos') === null);
ok('the customer and everything else in it stay as they were', X.searchWith('?id=a%20b&pay=1', 'calls') === '?id=a%20b&pay=1&folder=calls' && X.searchWith('?folder=calls&id=a', 'photos') === '?id=a&folder=photos');
ok('leaving takes the section back out', X.searchWith('?id=a&folder=calls', null) === '?id=a' && X.searchWith('?folder=calls', null) === '');

section('What the file lists say');
const NOW = Date.UTC(2026, 11, 30), DAY = 864e5;
/** A row the way customer-documents.js normalize() hands it over. */
const paper = (o) => F.docItem(Object.assign({ id: 'a', name: 'Paper.pdf', date: new Date(NOW), url: 'https://x.test/a.pdf', homeownerShareable: true, sharedWithHomeowner: false, legacy: false, signed: false, link: null }, o), NOW);
const lists = (x) => ['all', 'portal', 'action', 'documents', 'docs-internal', 'docs-shared', 'docs-reports', 'docs-notes', 'photos', 'photos-shared', 'calls', 'recordings', 'transcripts'].filter((id) => F.inList(x, id)).join();
ok('a new file is internal', !paper({}).shared && lists(paper({})) === 'all,documents,docs-internal');
ok('a shared one is in Shared and on the portal, not in Internal', lists(paper({ sharedWithHomeowner: true })) === 'all,portal,documents,docs-shared');
ok('a kind the portal never shows stays internal whatever its switch says, and says why', (() => { const x = paper({ docType: 'supplement_request', homeownerShareable: false, sharedWithHomeowner: true }); return !x.shared && !x.can && /always stays internal/.test(x.why) && lists(x) === 'all,documents,docs-reports' && !POLICY.isDocVisibleToHomeowner({ type: 'supplement_request', htmlPath: 'documents/a', sharedWithHomeowner: true }); })());
ok('a report is in Reports, shared or not', lists(paper({ docType: 'inspection_report' })) === 'all,documents,docs-reports' && lists(paper({ source: 'photo_report', sharedWithHomeowner: true })) === 'all,portal,documents,docs-shared,docs-reports');
const live = { shareUrl: REPORT_URL_BASE + 'ABCDEFGHIJ1234567890', shareEnds: new Date(NOW + DAY) };
ok('a report whose link is on counts as shared, exactly when the portal lists it', [live, Object.assign({}, live, { shareEnds: new Date(NOW - DAY) }), { shareUrl: 'https://x.test/other', shareEnds: live.shareEnds }, {}]
  .every((l) => paper(Object.assign({ source: 'photo_report' }, l)).shared === (sharedReportRows([{ id: 'a', shareUrl: l.shareUrl, shareExpiresAt: l.shareEnds }], new Set(), NOW).length === 1)));
ok('what a paper waits for, in words', paper({ status: 'sent' }).needs === 'Waiting for the customer to sign' && paper({ companyNext: true, signed: true }).needs === 'Your signature is next' && paper({ link: { state: 'out', expiresAtMs: NOW - 1 } }).needs === 'Signing link ran out' && !paper({ signed: true }).needs && !paper({}).needs && lists(paper({ status: 'sent' })).includes('action'));
ok('a paper signed by link is on the portal by itself, with no switch', (() => { const x = F.envItem({ id: 'e', status: 'completed', signedPath: 'esign/a', title: 'Change order' }), y = F.envItem({ id: 'f', status: 'sent' }); return x.shared && !x.can && !y.shared && y.needs !== ''; })());
const phone = (o) => F.callItem(Object.assign({ _kind: 'phone', _id: 'c1', contactName: 'Pat Sample', direction: 'inbound', startedAtMs: NOW, durationSec: 125, storagePath: 'calls/u/cube-acr/a.m4a', summary: 'Wants a quote', transcript: 'Hello there', promises: [{ who: 'jo', text: 'Send it', due: '2026-12-31' }] }, o));
const answered = (o) => F.callItem(Object.assign({ _kind: 'thursday', _id: 'bland_calls__t1', extraction: { caller_name: 'Pat' }, issue: 'Leak', call: { transcript: 'Hi' }, recordingPath: 'x' }, o));
const rec = (o) => F.recItem(Object.assign({ id: 'r', status: 'complete', audioPath: 'audio/u/l/r.webm', recordedAt: new Date(NOW), summary: { overview: 'Walked the roof', commitments: [{ who: 'Joe', what: 'Call Friday' }] }, segments: [{ speaker: 'A', text: 'One' }, { speaker: 'B', text: 'Two' }] }, o));
const visit = (o) => F.visitItem(Object.assign({ id: 'v', status: 'uploaded', pipelineStatus: 'ready', audioPath: 'audio/u/_inbox/v.webm', startedAtMs: NOW, transcript: 'Hello', notes: { summary: 'Looked at the roof', promises: [] } }, o));
ok('calls and recordings sit in Calls, with their audio and words in the two under it, and in All Files', [phone({}), answered({}), rec({}), visit({})].every((x) => lists(x) === 'all,calls,recordings,transcripts') && lists(phone({ storagePath: '', transcript: '' })) === 'all,calls');
ok('nothing can share one, even a record that says it is shared', [phone, answered, rec, visit].every((f) => { const x = f({ sharedWithHomeowner: true, shared: true }); return !x.shared && !x.can && !x.via && !lists(x).includes('portal') && /can’t be shared/.test(x.why); }));
ok('a call reads who, what, how long and what was promised', phone({}).name === 'Pat Sample' && phone({}).what === 'Incoming call' && F.long(phone({}).secs) === '2 min 5 sec' && phone({}).promises[0].who === 'You' && answered({}).id === 't1' && answered({}).said === 'Leak' && rec({}).text === 'A: One\nB: Two');
ok('a call nobody handled waits in Needs Action until it is', phone({ followUpDate: '2020-12-31' }).needs === 'Follow up Dec 31, 2020' && !phone({ followUpDate: '2026-12-31', handledAtMs: NOW }).needs && answered({ route: { action: 'possible_match' } }).needs !== '');
ok('a recording held back over consent gives no words and no audio', [rec({ status: 'quarantined_consent' }), visit({ pipelineStatus: 'consent_pending' })].every((x) => !x.text && !x.said && !x.audio) && visit({ binnedAtMs: NOW }) === null && visit({ pipelineStatus: 'quarantined_consent' }) === null);
const hit = (x, q) => { const m = F.match(x, q); return m && m.where + ':' + m.hit; };
const roof = F.photoItem({ id: 'p', description: 'Chalk on the ridge', location: 'North slope', tags: ['Hail'], damageType: 'Wind' });
ok('search reads names, captions, places, tags, notes, summaries, promises and transcripts, and says where', hit(paper({}), 'PAPER') === 'name:Paper' && hit(roof, 'ridge') === 'name:ridge' && hit(roof, 'north') === 'kind:North' && hit(roof, 'hail') === 'tags:Hail' && hit(F.noteItem({ id: 'n', text: 'x '.repeat(200) + 'Permit number' }), 'permit') === 'note:Permit' && hit(phone({}), 'quote') === 'summary:quote' && hit(phone({}), 'send it') === 'promises:Send it' && hit(phone({}), 'hello') === 'transcript:Hello', [hit(roof, 'ridge'), hit(roof, 'north'), hit(phone({}), 'send it')].join());
ok('every word has to be there, in any order and any field', hit(phone({}), 'hello pat') !== null && hit(phone({}), 'hello siding') === null && hit(phone({}), '  ') === null && hit(paper({ name: 'Joe\u2019s list.pdf' }), "joe's") === 'name:Joe\u2019s');
ok('the piece shown is short and keeps the words around it', (() => { const m = F.match(phone({ transcript: 'a '.repeat(500) + 'before eight ' + 'b '.repeat(500) }), 'before eight'); return m.pre.startsWith('…') && m.post.endsWith('…') && (m.pre + m.hit + m.post).length < 130; })());
ok('a recording held back over consent can\u2019t be found by what was said', F.match(rec({ status: 'quarantined_consent' }), 'walked') === null);
ok('notes and saved reports are internal with no way to share them', [F.noteItem({ id: 'n', text: 'Call back' }), F.reportItem({ id: 'r', title: 'Report', sharedWithHomeowner: true })].every((x) => !x.shared && !x.can) && lists(F.noteItem({ id: 'n', text: 'x' })) === 'all,docs-notes');
ok('an estimate is shared when it was sent, never while it is a draft', F.estimateItem({ id: 'q', sentAt: 1 }).shared && F.estimateItem({ id: 'q', signatureStatus: 'viewed' }).shared && !F.estimateItem({ id: 'q', status: 'draft' }).shared);

section('The customer\'s own folders');
const placed = (o) => Object.assign(paper(o || {}), { place: 'abc' }), own = (x) => lists(x) + (F.inList(x, 'f-abc') ? ',f-abc' : '') + (F.inList(x, 'f-xyz') ? ',f-xyz' : '');
ok('a file put in one leaves Internal or Reports and is still in Documents and All Files', own(placed()) === 'all,documents,f-abc' && own(placed({ docType: 'inspection_report' })) === 'all,documents,f-abc');
ok('being in one says nothing about sharing', !placed().shared && own(placed({ sharedWithHomeowner: true })) === 'all,portal,documents,docs-shared,f-abc');
ok('only papers go in one: no note, photo or estimate', F.placeKey(paper({})) === 'doc_a' && F.placeKey(F.envItem({ id: 'e' })) === 'env_e' && [F.noteItem({ id: 'n' }), F.photoItem({ id: 'p' }), F.estimateItem({ id: 'q' })].every((x) => F.placeKey(x) === ''));
const have = [{ id: 'a', name: 'Permits' }];
ok('a name must be there, fit, and not be a standard folder or a double', !F.nameProblem(' HOA ', have) && [' ', 'x'.repeat(41), 'internal', 'SHARED', 'Reports', 'permits '].every((n) => F.nameProblem(n, have)) && !F.nameProblem('Permits', have, 'a'));
ok('the address knows them', X.sectionFrom('?folder=f-Ab12') === 'f-Ab12' && X.sectionFrom('?folder=f-../x') === null && X.sectionFrom('?folder=f-') === null);

section('Photos');
const pic = (o) => F.photoItem(Object.assign({ id: 'p', url: 'https://x.test/p.jpg', phase: 'Before', location: 'North slope', tags: ['Hail', 'Ridge'], damageType: 'Hail' }, o || {}));
ok('internal until shared, and the shared set holds only the shared', lists(pic()) === 'all,photos' && lists(pic({ sharedWithHomeowner: true })) === 'all,portal,photos,photos-shared' && pic().can);
ok('filters: when, where, damage and tag, together', F.passes(pic().src, {}) && F.passes(pic().src, { phase: 'Before', tags: 'Ridge' }) && !F.passes(pic().src, { phase: 'Before', tags: 'Valley' }) && !F.passes(pic({ location: '' }).src, { location: 'North slope' }));
ok('a photo is sorted by the same rule as Review & Sort', F.photoSorted({ phase: 'Before' }) && !F.photoSorted({}) && !F.photoSorted({ phase: 'During', phaseSource: 'stage' }) && F.photoSorted({ phase: 'During', phaseSource: 'stage', location: 'Ridge' }));
ok('the unsorted ones are one line in Needs Action, and no file anywhere', lists(F.sortItem(12, 0)) === 'action' && F.sortItem(12, 0).name === '12 photos to sort' && F.sortItem(1, 0).name === '1 photo to sort');

section('The counts');
ok('they are the page\'s own numbers', X.countText('16') === '16' && X.countText(' 99+ ') === '99+' && X.countText('Notes (4)', true) === '4' && X.countText('Invoices & Payments (12)', true) === '12');
ok('nothing instead of a zero or a word', ['', '0', 'Photos', null].every((t) => X.countText(t) === '') && X.countText('Notes', true) === '' && X.countText('Files (0)', true) === '');
ok('a date reads the way people say it, and other words are left alone', X.dayText('2020-03-05') === 'Mar 5, 2020' && X.dayText(new Date().getFullYear() + '-12-31') === 'Dec 31' && X.dayText('Tomorrow') === 'Tomorrow' && X.dayText('') === '');

const cutShort = F.match(F.noteItem({ id: 'n', text: 'On Tuesday the crew lead asked twice whether the gutter guards are part of the job' }), 'gutter');
ok('the text around a match starts on a whole word', /^…(\S+ )*$/.test(cutShort.pre) && 'On Tuesday the crew lead asked twice whether the '.split(' ').includes(cutShort.pre.slice(1).split(' ')[0]), cutShort.pre);

section('It shows the page and changes no record');
const code = ['customer-explorer', 'customer-explorer-files', 'customer-view-switch'].map((f) => blankComments(read('docs/pro/js/' + f + '.js'))).join('\n');
ok('the looks write the person\'s own setting, and the lists only folder names and places', (code.match(/\b(setDoc|updateDoc|addDoc|deleteDoc|writeBatch|runTransaction|uploadBytes)\b/g) || []).sort().join() === 'addDoc,deleteDoc,setDoc,setDoc,setDoc,updateDoc');
const css = stripCssComments(read('docs/pro/css/customer-explorer.css'));
ok('colour from the theme only', !/#[0-9a-f]{3,8}\b/i.test(css));
ok('both reduced-motion switches are respected', /prefers-reduced-motion: reduce/.test(css) && /data-motion="reduce"/.test(css));
done();
