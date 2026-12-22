/**
 * "Before we meet" videos on the lead confirmation screens (Stronger Summit
 * row 38, 2026-12-17).
 *
 * WHAT THIS SUITE PINS
 * 1. The data file ships EMPTY, and may only ever hold '' or a valid YouTube
 *    playlist link, so nothing changes on the live site until Joe fills it.
 * 2. The URL rule matches the CRM's booking-playlist rule (PR #3496): the same
 *    accept/reject answers, the same rebuilt link (tracking text dropped).
 *    When docs/pro/js/booking-playlist-settings.js is on disk, both copies are
 *    run over the same inputs and must agree.
 * 3. Empty / missing / malformed data → every slot stays hidden and empty.
 *    Valid data → the slot shows a note and ONE link out: https, target=_blank,
 *    rel=noopener, href rebuilt from the ids. Fetch failure → stays hidden.
 * 4. Both pages carry the slot hidden, inside the post-submit screen, and load
 *    the file as an external deferred script (no inline script, no on*=).
 * 5. No embed: no iframe, no youtube host added to the CSP's frame-src.
 * 6. The customer-facing strings avoid the banned words.
 *
 * Pure Node, zero deps. Run: node tests/homeowner-videos-2026-12-17.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const kit = require('./lib/src-kit');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0;
let failed = 0;
function ok(label, cond, hint) {
  if (cond) { passed++; console.log('  \u2713 ' + label); }
  else { failed++; console.log('  \u2717 ' + label + (hint ? '\n      ' + hint : '')); }
}
function section(t) { console.log('\n' + t); }

const JS = 'docs/assets/js/homeowner-videos.js';
const DATA = 'docs/assets/data/homeowner-videos.json';
const mod = require(path.join(ROOT, JS));

// ── tiny fake DOM ─────────────────────────────────────────────────────────
function makeEl(tag) {
  const el = {
    tagName: String(tag).toUpperCase(), className: '', textContent: '', children: [], attrs: {},
    hidden: false, parent: null,
    get firstChild() { return this.children[0] || null; },
    appendChild(c) { c.parent = this; this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; },
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'hidden') this.hidden = true; },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); },
    removeAttribute(k) { delete this.attrs[k]; if (k === 'hidden') this.hidden = false; },
  };
  Object.defineProperty(el, 'innerHTML', { set() { throw new Error('innerHTML used'); }, get() { return ''; } });
  return el;
}
function makeSlot(extra) {
  const s = makeEl('div');
  s.setAttribute('data-nbd-videos', '');
  s.setAttribute('hidden', '');
  Object.keys(extra || {}).forEach((k) => s.setAttribute(k, extra[k]));
  return s;
}
const fakeDoc = { createElement: makeEl };
function allText(el) { return [el.textContent].concat(el.children.map(allText)).join(''); }
function find(el, tag) {
  if (el.tagName === tag) return el;
  for (const c of el.children) { const f = find(c, tag); if (f) return f; }
  return null;
}

// ── 1. shipped data file ───────────────────────────────────────────────────
section('1. Data file ships empty (nothing changes live until Joe fills it)');
let data = null;
try { data = JSON.parse(read(DATA)); } catch (e) { data = e; }
ok('data file parses as a JSON object', data && typeof data === 'object' && !(data instanceof Error) && !Array.isArray(data));
ok('it has a playlistUrl field', data && Object.prototype.hasOwnProperty.call(data, 'playlistUrl'));
ok('playlistUrl is empty by default', data && data.playlistUrl === '',
  'If Joe has filled it, change this pin in the PR that fills it.');
ok('playlistUrl is only ever "" or a canonical playlist link',
  data && (data.playlistUrl === '' || mod.playlistUrl(data.playlistUrl) === data.playlistUrl));
ok('fromManifest(shipped file) is "" → slots stay hidden', mod.fromManifest(data) === '');

// ── 2. URL rule (same as #3496) ────────────────────────────────────────────
section('2. URL rule matches the CRM booking-playlist rule');
const ID = 'PLabcdefghij_KLMN-1234';
const good = [
  ['https://www.youtube.com/playlist?list=' + ID, 'https://www.youtube.com/playlist?list=' + ID],
  ['https://youtube.com/playlist?list=' + ID, 'https://www.youtube.com/playlist?list=' + ID],
  ['https://m.youtube.com/playlist?list=' + ID, 'https://www.youtube.com/playlist?list=' + ID],
  ['  https://www.youtube.com/playlist?list=' + ID + '&si=track123  ', 'https://www.youtube.com/playlist?list=' + ID],
  ['https://www.youtube.com/playlist?si=x&list=' + ID + '#top', 'https://www.youtube.com/playlist?list=' + ID],
  ['https://youtu.be/dQw4w9WgXcQ?list=' + ID + '&si=abc', 'https://youtu.be/dQw4w9WgXcQ?list=' + ID],
];
const bad = [
  '', '   ', null, undefined, 42, {}, [],
  'http://www.youtube.com/playlist?list=' + ID,
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com/playlist',
  'https://www.youtube.com/playlist?list=short',
  'https://www.youtube.com/playlist?list=' + ID + '"><script>',
  'https://www.youtube.com/playlist?list=' + ID + ' onmouseover=x',
  'https://evil.example/playlist?list=' + ID,
  'https://www.youtube.com.evil.example/playlist?list=' + ID,
  'https://youtu.be/short?list=' + ID,
  'https://youtu.be/dQw4w9WgXcQ',
  'javascript:alert(1)//https://www.youtube.com/playlist?list=' + ID,
  'https://www.youtube.com/playlist?list=' + 'a'.repeat(65),
  'https://www.youtube.com/playlist?list=' + ID + '&x=' + 'y'.repeat(300),
  'HTTPS://WWW.YOUTUBE.COM/playlist?list=' + ID,
];
good.forEach(([inp, out]) => ok('accepts and rebuilds ' + JSON.stringify(inp).slice(0, 70), mod.playlistUrl(inp) === out,
  'got ' + JSON.stringify(mod.playlistUrl(inp))));
bad.forEach((inp) => ok('rejects ' + JSON.stringify(inp === undefined ? 'undefined' : inp).slice(0, 70), mod.playlistUrl(inp) === ''));

const CRM = path.join(ROOT, 'docs/pro/js/booking-playlist-settings.js');
if (fs.existsSync(CRM)) {
  const crm = require(CRM);
  const all = good.map((g) => g[0]).concat(bad);
  ok('agrees with booking-playlist-settings.js on every input',
    all.every((x) => crm.playlistUrl(x) === mod.playlistUrl(x)));
} else {
  console.log('  (booking-playlist-settings.js not on this branch yet: PR #3496. The rule above is its copy.)');
}

// ── 3. slot fill ───────────────────────────────────────────────────────────
section('3. Slot stays hidden when empty; shows one link out when set');
['', null, 'https://example.com/x', 'not a url'].forEach((u) => {
  const s = makeSlot();
  const r = mod.fill(s, u, fakeDoc);
  ok('fill(' + JSON.stringify(u) + ') leaves the slot hidden and empty', r === false && s.hidden === true && s.hasAttribute('hidden') && s.children.length === 0);
});
['{}', '[]', 'null', '{"playlistUrl":5}', '{"playlistUrl":"https://evil.example/?list=' + ID + '"}', '{"other":"x"}']
  .forEach((j) => ok('fromManifest(' + j.slice(0, 50) + ') is ""', mod.fromManifest(JSON.parse(j)) === ''));
ok('fromManifest(valid) gives the canonical link',
  mod.fromManifest({ playlistUrl: 'https://youtube.com/playlist?list=' + ID + '&si=q' }) === 'https://www.youtube.com/playlist?list=' + ID);

const slot = makeSlot();
const shown = mod.fill(slot, 'https://youtube.com/playlist?list=' + ID + '&si=track', fakeDoc);
const link = find(slot, 'A');
ok('fill(valid) shows the slot', shown === true && slot.hidden === false && !slot.hasAttribute('hidden'));
ok('exactly one link', slot.children.filter((c) => c.tagName === 'A').length === 1 && !!link);
ok('link href is the rebuilt https playlist link (tracking dropped)', link && link.getAttribute('href') === 'https://www.youtube.com/playlist?list=' + ID);
ok('link opens in a new tab', link && link.getAttribute('target') === '_blank');
ok('link carries rel=noopener', link && /\bnoopener\b/.test(link.getAttribute('rel') || ''));
ok('no iframe built', !find(slot, 'IFRAME'));
ok('heading defaults to h4', slot.children[0] && slot.children[0].tagName === 'H4');
ok('text reads "Before we meet" + note + "Watch the videos"',
  /Before we meet/.test(allText(slot)) && /Watch the videos/.test(allText(slot)) && /opens YouTube in a new tab/.test(allText(slot)));
const s3 = makeSlot({ 'data-nbd-videos-heading': 'h3' });
mod.fill(s3, 'https://www.youtube.com/playlist?list=' + ID, fakeDoc);
ok('data-nbd-videos-heading="h3" gives an h3', s3.children[0] && s3.children[0].tagName === 'H3');
const twice = makeSlot();
mod.fill(twice, 'https://www.youtube.com/playlist?list=' + ID, fakeDoc);
mod.fill(twice, 'https://www.youtube.com/playlist?list=' + ID, fakeDoc);
ok('filling twice does not duplicate', twice.children.length === 3);

// ── 3b. browser boot (fetch → slots) ───────────────────────────────────────
section('3b. Browser boot: fetch the data file, fill every slot or none');
const SRC = read(JS);
function boot(fetchImpl) {
  const slots = [makeSlot(), makeSlot()];
  const calls = [];
  const document = {
    readyState: 'complete', createElement: makeEl,
    querySelectorAll(sel) { return sel === '[data-nbd-videos]' ? slots : []; },
    addEventListener() {},
  };
  const win = { document, fetch(u, o) { calls.push([u, o]); return fetchImpl(u, o); } };
  win.window = win;
  vm.runInNewContext(SRC, { window: win, document, Promise });
  return new Promise((r) => setTimeout(() => r({ slots, calls, win }), 20));
}
const json = (body) => () => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

(async () => {
  let r = await boot(json({ playlistUrl: '' }));
  ok('fetches /assets/data/homeowner-videos.json', r.calls.length === 1 && r.calls[0][0] === '/assets/data/homeowner-videos.json');
  ok('empty data file → both slots stay hidden and empty', r.slots.every((s) => s.hidden && s.children.length === 0));
  r = await boot(json({ playlistUrl: 'https://www.youtube.com/playlist?list=' + ID }));
  ok('valid data file → both slots shown with the link', r.slots.every((s) => !s.hidden && find(s, 'A') && find(s, 'A').getAttribute('href') === 'https://www.youtube.com/playlist?list=' + ID));
  r = await boot(json({ playlistUrl: 'https://evil.example/playlist?list=' + ID }));
  ok('non-YouTube link in data file → slots stay hidden', r.slots.every((s) => s.hidden && s.children.length === 0));
  r = await boot(() => Promise.reject(new Error('offline')));
  ok('fetch failure → slots stay hidden', r.slots.every((s) => s.hidden && s.children.length === 0));
  r = await boot(() => Promise.resolve({ ok: false, json: () => Promise.resolve({ playlistUrl: 'https://www.youtube.com/playlist?list=' + ID }) }));
  ok('404 → slots stay hidden', r.slots.every((s) => s.hidden && s.children.length === 0));
  r = await boot(() => Promise.resolve({ ok: true, json: () => Promise.reject(new SyntaxError('bad json')) }));
  ok('malformed JSON → slots stay hidden', r.slots.every((s) => s.hidden && s.children.length === 0));

  // ── 4. pages ───────────────────────────────────────────────────────────
  section('4. Pages: hidden slot inside the post-submit screen, external deferred script');
  function page(rel) {
    const dom = kit.parseTags(kit.read(rel));
    const css = dom.$$('style').map((el) => el.text).join('\n');
    return { dom, css };
  }
  function scriptTag(dom) {
    return dom.$$('script').filter((el) => (el.attr('src') || '').split('?')[0] === '/assets/js/homeowner-videos.js');
  }
  const ins = page('docs/roof-health-report.html');
  const insSlots = ins.dom.$$('[data-nbd-videos]');
  const insOk = ins.dom.$('#inspectSuccess');
  const insDetails = ins.dom.$('#insDetails');
  ok('/inspect has exactly one slot, hidden and empty', insSlots.length === 1 && insSlots[0].has('hidden') && insSlots[0].children.length === 0);
  ok('/inspect slot sits inside the thank-you screen (#inspectSuccess)', !!insOk && insSlots.length === 1 && insOk.contains(insSlots[0]));
  ok('/inspect slot comes before the optional details step', !!insDetails && insSlots.length === 1 && insSlots[0].start < insDetails.start);
  const insJs = scriptTag(ins.dom);
  ok('/inspect loads homeowner-videos.js once, external, with defer', insJs.length === 1 && insJs[0].has('defer') && insJs[0].text.trim() === '');
  const rc = page('docs/roof-check.html');
  const rcSlots = rc.dom.$$('[data-nbd-videos]');
  const rcRes = rc.dom.$('#rc-result');
  ok('/roof-check has exactly one slot, hidden and empty', rcSlots.length === 1 && rcSlots[0].has('hidden') && rcSlots[0].children.length === 0);
  ok('/roof-check slot sits inside the result step (#rc-result)', !!rcRes && rcSlots.length === 1 && rcRes.contains(rcSlots[0]));
  ok('/roof-check slot asks for an h3 (its siblings are h3 sections)', rcSlots.length === 1 && rcSlots[0].attr('data-nbd-videos-heading') === 'h3');
  const rcJs = scriptTag(rc.dom);
  ok('/roof-check loads homeowner-videos.js once, external, with defer', rcJs.length === 1 && rcJs[0].has('defer') && rcJs[0].text.trim() === '');
  [['/inspect', ins.css], ['/roof-check', rc.css]].forEach(([name, css]) => {
    const r = kit.cssRule(css, '.nbd-videos[hidden]');
    ok(name + ': .nbd-videos[hidden] stays display:none', !!r && r.display === 'none');
  });

  // ── 5. no embed, CSP not loosened ──────────────────────────────────────
  section('5. Link out only: no iframe, CSP frame-src not loosened');
  const fb = kit.read('firebase.json');
  const frameSrcs = fb.match(/frame-src[^;"]*/g) || [];
  ok('firebase.json frame-src never lists YouTube', frameSrcs.length > 0 && frameSrcs.every((f) => !/youtube|youtu\.be/i.test(f)));
  ok('homeowner-videos.js builds no iframe and uses no innerHTML/style attribute',
    ((code) => !/iframe/i.test(code) && !/innerHTML/.test(code) && !/\.style\b|'style'/.test(code))(kit.stripJsComments(SRC)));
  ok('no iframe on either page points at YouTube',
    ins.dom.$$('iframe').concat(rc.dom.$$('iframe')).every((f) => !/youtu/i.test(f.attr('src') || '')));

  // ── 6. wording ─────────────────────────────────────────────────────────
  section('6. Customer-facing strings avoid the banned words');
  const words = Object.keys(mod.TEXT).map((k) => mod.TEXT[k]).join(' ');
  ['inspection', 'assessment', 'matching', 'licensed', 'guarantee', 'warranty'].forEach((w) =>
    ok('no "' + w + '"', !new RegExp(w, 'i').test(words)));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
