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
const V = require('../docs/pro/js/customer-view-switch.js'), X = require('../docs/pro/js/customer-explorer.js');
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

section('The address');
ok('only a known section counts', X.sectionFrom('?id=a&folder=photos') === 'photos' && X.sectionFrom('?folder=nope') === null && X.sectionFrom('?id=a') === null && X.sectionFrom('') === null && X.sectionFrom('?myfolder=photos') === null);
ok('the customer and everything else in it stay as they were', X.searchWith('?id=a%20b&pay=1', 'calls') === '?id=a%20b&pay=1&folder=calls' && X.searchWith('?folder=calls&id=a', 'photos') === '?id=a&folder=photos');
ok('leaving takes the section back out', X.searchWith('?id=a&folder=calls', null) === '?id=a' && X.searchWith('?folder=calls', null) === '');

section('The counts');
ok('they are the page\'s own numbers', X.countText('16') === '16' && X.countText(' 99+ ') === '99+' && X.countText('Notes (4)', true) === '4' && X.countText('Invoices & Payments (12)', true) === '12');
ok('nothing instead of a zero or a word', ['', '0', 'Photos', null].every((t) => X.countText(t) === '') && X.countText('Notes', true) === '' && X.countText('Files (0)', true) === '');
ok('a date reads the way people say it, and other words are left alone', X.dayText('2020-03-05') === 'Mar 5, 2020' && X.dayText(new Date().getFullYear() + '-12-31') === 'Dec 31' && X.dayText('Tomorrow') === 'Tomorrow' && X.dayText('') === '');

section('It shows the page and changes no record');
const code = ['customer-explorer', 'customer-view-switch'].map((f) => blankComments(read('docs/pro/js/' + f + '.js'))).join('\n');
ok('the one write is the person\'s own setting', (code.match(/\b(setDoc|updateDoc|addDoc|deleteDoc|writeBatch|runTransaction|uploadBytes)\b/g) || []).join() === 'setDoc,setDoc');
const css = stripCssComments(read('docs/pro/css/customer-explorer.css'));
ok('colour from the theme only', !/#[0-9a-f]{3,8}\b/i.test(css));
ok('both reduced-motion switches are respected', /prefers-reduced-motion: reduce/.test(css) && /data-motion="reduce"/.test(css));
done();
