/**
 * tests/tap-roof-2026-12-29.test.js: "Tap the roof" in the estimate builder (flag tapRoofLines, off), and the
 * builder's own files staying on the phone (js/estimate-keep.js).
 *
 * The real catalog, engine and builder run (tests/lib/estimate-world.js). The screen half runs the real tap-roof.js
 * over a small stand-in page, because this suite has no browser. Measurements are made up. Zero deps.
 * Run: node tests/tap-roof-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const world = require('./lib/estimate-world');
const T = require('../docs/pro/js/tap-roof.js'), K = require('../docs/pro/js/estimate-keep.js');
const SRC = read('docs/pro/js/tap-roof.js'), V2 = read('docs/pro/js/estimate-v2-ui.js'), CSS = read('docs/pro/css/tap-roof.css');
let passed = 0, failed = 0;
function ok(name, cond, got) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (got === undefined ? '' : ' — ' + JSON.stringify(got).slice(0, 600))); } }

const w = world(true), cat = w.NBD_XACT_CATALOG, UI = w.EstimateV2UI, st = UI.getState();
const M = { rawSqft: 2000, waste: 1.15, pitch: 6, stories: 2, eaveLf: 120, rakeLf: 60, ridgeLf: 40, hipLf: 20, valleyLf: 30, wallLf: 15, pipes: 3, chimneys: 1, skylights: 2, guttersLf: 90, tearOffLayers: 1 };
const start = (o) => { UI.clearScope(); st.roofBrand = null; Object.assign(st, { mode: 'line-item', jobMode: 'insurance', tier: 'better', workKind: null }, o); Object.assign(st.measurements, M); };
const ids = T.PARTS.map((p) => p.id), on = () => st.scope.map((s) => s.code).join();

console.log('\n1. Lines and parts');
ok('all fourteen parts, once each', new Set(ids).size === 14 && ['ridge', 'hip', 'valley', 'eave', 'rake', 'field', 'pipe', 'chimney', 'skylight', 'wall', 'vent', 'gutter', 'downspout', 'soffit'].every((i) => ids.includes(i)), ids);
const roofCats = cat.picks('', true).filter((i) => ['roofing', 'gutters', 'exterior'].includes(i.category));
ok('every roofing, gutter and exterior line a rep can pick is on a part', roofCats.length > 120 && roofCats.every((i) => T.PARTS.some((p) => p.has(i))), roofCats.filter((i) => !T.PARTS.some((p) => p.has(i))).map((i) => i.code));
ok('a permit, a dumpster, paint and the walk-through are on none', ['PRM RES-OH', 'DSP 10YD', 'INT PNT-C2', 'LAB WALK', 'EQP HRN'].every((c) => cat.byCode[c] && !T.PARTS.some((p) => p.has(cat.byCode[c]))));
const has = (id, c) => T.partOf(id).has(cat.byCode[c]);
ok('ice and water is at the eaves and the valleys; the whole-deck one is only the field’s', has('eave', 'RFG IWS') && has('valley', 'RFG IWS') && has('field', 'RFG IWS') && !has('eave', 'RFG IWS-FC') && !has('valley', 'RFG IWS-TAMKO-FC') && has('field', 'RFG IWS-FC'));
ok('ridge cap covers the hips too, as the engine counts it', has('ridge', 'RFG RIDG') && has('hip', 'RFG RIDG') && has('hip', 'RFG HIPC') && !has('ridge', 'RFG HIPC'));

console.log('\n2. The list is the builder’s, the count is the engine’s');
for (const o of [{}, { jobMode: 'cash', workKind: 'repair' }, { tier: 'economy' }, { tier: 'beyond' }, { measurements: Object.assign({}, st.measurements, { qtyRules: 2 }) }]) {
  start(o);
  const pickable = cat.picks('', true).map((i) => i.code), bad = [];
  let n = 0;
  for (const id of ids) for (const l of T.view(w, id, true).add) {
    n++;
    if (!pickable.includes(l.code)) bad.push([id, l.code, 'not a line a rep can pick']);
    start(o); UI.addToScope(l.code);
    const got = UI.tapRoof.lines()[0];
    // A shingle the package does not allow is refused or moved to its own, as from the search list.
    const shingle = w.NBDRoofSystems.slotOf(l.code) === 'shingle';
    if (!got ? !shingle : ((got.code !== l.code && !shingle) || got.count !== l.count)) bad.push([id, l.code, l.count, got]);
  }
  ok(JSON.stringify(o).slice(0, 50) + ': ' + n + ' lines, each lands with the count it showed', n > 100 && !bad.length, bad.slice(0, 5));
}
start(); delete st.measurements.qtyRules;
{
  const own = cat.picks('', true, { tier: 'better', brand: 'gaf' }).map((i) => i.code), short = T.view(w, 'field'), every = T.view(w, 'field', true);
  ok('it opens on the builder’s short list; the rest is one tap away', short.add.every((l) => own.includes(l.code)) && short.more > 20 && every.add.length === short.add.length + short.more && every.more === 0, [short.add.length, short.more, every.add.length]);
}
start(); ['RFG HIPC', 'RFG IWS', 'GTR 5K-AL', 'RFG 240-GAF-HDZ'].forEach(UI.addToScope); st.scope[1].overrides = { qty: 4 };
{
  const before = JSON.stringify(st);
  const v = T.view(w, 'ridge', true);
  ok('hip cap on its own line: ridge cap would count the ridge alone', v.add.find((l) => l.code === 'RFG RIDG-GAF').count === '40.0 LF', v.add);
  ids.forEach((i) => T.view(w, i, true));
  ok('looking changes nothing on the estimate', JSON.stringify(st) === before);
  const e = T.view(w, 'eave', true), i = e.add.find((l) => l.code === 'RFG IWS-TAMKO');
  ok('another line for a part that has one says what it takes the place of, and keeps the typed count', i && i.swaps === cat.byCode[st.scope[1].code].name && /Takes the place of /.test(T.panel(e)) && i.count === '4.0 SQ', i);
  UI.addToScope('RFG IWS-TAMKO');
  ok('…and that is what the tap does', on() === 'RFG HIPC,RFG IWS-TAMKO,GTR 5K-AL,RFG 240-GAF-HDZ' && UI.tapRoof.lines()[1].count === '4.0 SQ' && UI.tapRoof.lines()[1].typed, on());
}
start(); UI.addToScope('LAB TO1'); st.measurements.tearOffLayers = 2;
ok('two layers: tear-off reads as on, whichever size the builder made it', T.view(w, 'field').counts.field === 1 && UI._test.effectiveEstimate().lines[0].code === 'LAB TO2' && !T.view(w, 'field').add.some((l) => /^LAB TO1$/.test(l.code)), on());
start(); Object.assign(st.measurements, { valleyLf: 0 });
ok('no valley measured: it adds 0 and says to type it', T.view(w, 'valley').add.find((l) => l.code === 'RFG VLY-W').zero && /Adds 0\.0 LF\. Type how many after you add it\./.test(T.panel(T.view(w, 'valley'))));
start(); st.scope = [{ code: 'RFG PIPE-STD' }, { code: 'RFG PIPE-STD' }, { code: 'LAB MOB' }];
{
  const v = T.view(w, 'pipe');
  ok('a line that is on twice counts twice, each with its own key', v.counts.pipe === 2 && v.on.map((l) => l.key).join() === 'RFG PIPE-STD,RFG PIPE-STD~2' && v.loose === 1 && v.total === 3, v);
  UI.removeFromScope(v.on[1].key);
  ok('…so taking off the second leaves the first', on() === 'RFG PIPE-STD,LAB MOB');
}
{
  const o = world(false);
  Object.assign(o.EstimateV2UI.getState(), { mode: 'line-item', jobMode: 'insurance', tier: 'better' });
  const v = T.view(o, 'field');
  ok('another company sees its whole list at once', v.more === 0 && v.add.length > 60, [v.more, v.add.length]);
}
ok('a part with nothing in the catalog says so, and makes nothing up', (() => {
  const v = T.view({ NBD_XACT_CATALOG: Object.assign({}, cat, { picks: () => [] }), EstimateV2UI: UI }, 'hip');
  return v.add.length === 0 && /No line in the catalog for this part\./.test(T.panel(v)) && !/add-to-scope/.test(T.panel(v));
})());
ok('names are escaped, and no price or cost is shown', !/<img/.test(T.panel({ part: T.partOf('hip'), on: [], add: [{ code: '"><img>', name: '<img>', count: '1 EA' }], more: 0, loose: 0 })) && !ids.some((i) => /\$/.test(T.panel(T.view(w, i, true)))) && !/cost(PerUnit)?\b|unitCost|retail/i.test(SRC.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')));

console.log('\n3. The drawing');
const svg = T.drawing(), pins = T.pins();
ok('every part has a shape, a name, a line to it (the field needs none) and a place', ids.every((i) => svg.includes('data-tr-part="' + i + '"') && pins.includes('data-tr-pin="' + i + '"') && (i === 'field' || svg.includes('tr-lead-' + i)) && CSS.includes('.tr-at-' + i + ' {')));
ok('it is our own shapes: no picture, link, brand or maker’s name', !/<image|href|url\(|gaf|tamko|nbd/i.test(svg + pins) && !/url\(/.test(CSS));
ok('the picture is for the eye only; the names are real buttons', /<svg [^>]*aria-hidden="true"/.test(svg) && (pins.match(/<button type="button"/g) || []).length === 14);
{
  // Barlow 600 at 12px, measured from docs/assets/fonts: the pill is the word and 16px. 326px is the drawing on a 360px phone.
  const text = { Ridge: 30.2, Vent: 23.6, 'Pipe boot': 50.2, Skylight: 42.8, Chimney: 45.4, Hip: 17.4, Field: 24.9, Valley: 30.2, Rake: 24.9, Downspout: 59.7, Gutter: 33.6, Soffit: 29.7, Eave: 25, Wall: 21.3 };
  for (const W of [326, 460]) {
    const H = W * 346 / 360, box = T.PARTS.map((p) => {
      const at = new RegExp('\\.tr-at-' + p.id + ' \\{ left: ([\\d.]+)%; top: ([\\d.]+)%').exec(CSS), half = Math.max(44, text[p.short] + 16) / 2;
      return { id: p.id, l: at[1] / 100 * W - half, r: at[1] / 100 * W + half, t: at[2] / 100 * H - 22, b: at[2] / 100 * H + 22 };
    });
    const hit = []; box.forEach((a, i) => box.slice(i + 1).forEach((b) => { if (a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b) hit.push(a.id + '/' + b.id); }));
    ok(W + 'px wide: no two 44px targets overlap and none is cut off', !hit.length && box.every((b) => b.l >= 0 && b.r <= W && b.t >= -0.5 && b.b <= H + 0.5), [hit, box.filter((b) => b.l < 0 || b.r > W || b.t < -0.5 || b.b > H + 0.5)]);
  }
}
ok('the names are 44px tall and at least 44px wide', /\.tr-pin \{[^}]*min-width: 44px; height: 44px/.test(CSS));
ok('theme tokens, so it follows a light or a dark theme', (CSS.replace(/\/\*[\s\S]*?\*\//g, '').match(/#[0-9a-f]{3,6}\b/gi) || []).every((h) => /^#(1a3057|fff)$/i.test(h)) && !/style=/.test(SRC));

console.log('\n4. On the page');
// A stand-in page: enough of a DOM to run the real code. Selectors: tag, #id, .class, [attr], [attr="v"], commas.
function page() {
  const doc = { activeElement: null };
  const parse = (s) => { const m = []; s.replace(/([#.])([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]|^([a-z]+\d?)/g, (_, k, n, a, v, t) => m.push(t ? (e) => e.tag === t : k ? (k === '#' ? (e) => e.at.id === n : (e) => e.classList.contains(n)) : (e) => a in e.at && (v === undefined || e.at[a] === v))); return (e) => m.length > 0 && m.every((f) => f(e)); };
  const match = (e, sel) => sel.split(',').some((s) => parse(s.trim())(e));
  class El {
    constructor(tag, at) { this.tag = tag; this.at = at || {}; this.kids = []; this.parentNode = null; this.on = {}; }
    get hidden() { return 'hidden' in this.at; } set hidden(v) { if (v) this.at.hidden = ''; else delete this.at.hidden; }
    get className() { return this.at.class || ''; } set className(v) { this.at.class = v; }
    get classList() { const e = this, list = () => e.className.split(/\s+/).filter(Boolean); return { contains: (c) => list().includes(c), toggle(c, on) { const l = list().filter((x) => x !== c); if (on) l.push(c); e.className = l.join(' '); } }; }
    getAttribute(n) { return n in this.at ? this.at[n] : null; } setAttribute(n, v) { this.at[n] = String(v); }
    get textContent() { return this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(''); } set textContent(v) { this.kids = v === '' ? [] : [String(v)]; }
    set innerHTML(h) {
      this.kids = []; const stack = [this], txt = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
      h.replace(/<(\/?)([a-z]+\d?)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/gi, (_, end, tag, at, self, t) => {
        const top = stack[stack.length - 1];
        if (t) top.kids.push(txt(t)); else if (end) { if (top.tag !== tag) throw new Error('</' + tag + '> closes <' + top.tag + '>'); stack.pop(); }
        else { const e = new El(tag); (at || '').replace(/([\w-]+)(?:="([^"]*)")?/g, (__, n, v) => { e.at[n] = txt(v || ''); }); e.parentNode = top; top.kids.push(e); if (!self) stack.push(e); }
      });
      if (stack.length !== 1) throw new Error('left open: ' + stack.map((e) => e.tag));
    }
    all() { return this.kids.filter((k) => k instanceof El).reduce((a, k) => a.concat(k, k.all()), []); }
    querySelectorAll(s) { return this.all().filter((e) => match(e, s)); } querySelector(s) { return this.querySelectorAll(s)[0] || null; }
    closest(s) { let e = this; while (e && !match(e, s)) e = e.parentNode; return e; } contains(e) { while (e && e !== this) e = e.parentNode; return !!e; }
    insertBefore(n, ref) { n.parentNode = this; this.kids.splice(this.kids.indexOf(ref), 0, n); }
    addEventListener(t, f) { (this.on[t] = this.on[t] || []).push(f); } focus() { doc.activeElement = this; } scrollIntoView() { doc.scrolled = this; }
    click() { let e = this; while (e) { (e.on.click || []).forEach((f) => f({ target: this })); e = e.parentNode; } }
  }
  doc.body = new El('body'); doc.createElement = (t) => new El(t); doc.getElementById = (id) => doc.body.querySelector('#' + id);
  doc.body.innerHTML = '<div class="pane-items"><input id="v2search" data-v3="scope items"/></div>';
  return doc;
}
start();
const doc = page(), flags = {}, win = { document: doc, NBDFlags: { enabled: (n) => !!flags[n] }, NBD_XACT_CATALOG: cat, EstimateV2UI: UI };
win.window = win;
vm.runInContext(SRC, vm.createContext({ window: win, console }), { filename: 'tap-roof.js' });
w.NBDTapRoof = win.NBDTapRoof;   // the builder's render() calls it from here on
// The builder's own click handler, as its switch has it (pinned below).
doc.body.addEventListener('click', (ev) => { const t = ev.target.closest('[data-action]'); if (!t) return; if (t.at['data-action'] === 'add-to-scope') UI.addToScope(t.at['data-code']); if (t.at['data-action'] === 'remove-selected') UI.removeFromScope(t.at['data-code']); });
ok('Add and Take off are the builder’s own actions', /case 'add-to-scope': \{\s*const code = target\.dataset\.code;\s*if \(code\) addToScope\(code\);/.test(V2) && /case 'remove-selected': \{[\s\S]{0,300}?if \(code\) removeFromScope\(code\);/.test(V2));
UI.setSearch(''); UI.updateMeasurement('pipes', 3);
ok('flag off: nothing is on the page', !doc.body.querySelector('.tr-box'));
flags.tapRoofLines = true; UI.updateMeasurement('pipes', 3);
const box = doc.body.querySelector('.tr-box'), $ = (s) => doc.body.querySelector(s), pin = (id) => $('[data-tr-pin="' + id + '"]');
ok('flag on: a closed button above the search, on the same steps as the search', box && box.parentNode.kids.indexOf(box) < box.parentNode.kids.indexOf($('#v2search')) && box.at['data-v3'] === 'scope items' && $('#trBody').hidden && $('.tr-toggle').at['aria-expanded'] === 'false');
UI.updateMeasurement('pipes', 3);
ok('drawn again: still one', doc.body.querySelectorAll('.tr-box').length === 1);
$('.tr-toggle').click();
ok('open: it says what to do, and no part is picked', !$('#trBody').hidden && $('.tr-toggle').at['aria-expanded'] === 'true' && /Tap a part of the roof/.test($('#trPanel').textContent) && pin('ridge').at['aria-label'] === 'Ridge, no lines on this estimate');
$('.tr-p[data-tr-part="pipe"]').click();
ok('tapping the picture picks the part, as its name does', pin('pipe').at['aria-pressed'] === 'true' && $('#trHead').textContent === 'Pipe boots' && $('.tr-lead-pipe').classList.contains('is-picked') && /Adds 3 EA/.test($('#trPanel').textContent));
const add = $('[data-tr-key="add:RFG PIPE-LD"]'); add.focus(); add.click();
ok('one tap adds the line, through the builder', on() === 'RFG PIPE-LD' && UI._test.effectiveEstimate().lines[0].quantity === 3);
ok('the part now shows 1, and a screen reader hears it', pin('pipe').querySelector('.tr-pin-n').textContent === '1' && !pin('pipe').querySelector('.tr-pin-n').hidden && /1 line on this estimate/.test(pin('pipe').at['aria-label']) && $('.tr-say').textContent === 'Pipe boots: 1 line on this estimate');
ok('the keyboard stays on that line: its Add is now Take off', doc.activeElement && doc.activeElement.at['data-tr-key'] === 'off:RFG PIPE-LD' && $('#trPanel').contains(doc.activeElement));
doc.activeElement.click();
ok('Take off takes it off, and the keyboard is back on Add', on() === '' && doc.activeElement.at['data-tr-key'] === 'add:RFG PIPE-LD' && pin('pipe').querySelector('.tr-pin-n').hidden);
UI.addToScope('GTR 5K-AL');
ok('a line added from the search shows on its part too', pin('gutter').querySelector('.tr-pin-n').textContent === '1');
pin('ridge').click(); const n = doc.body.querySelectorAll('.tr-add').length; $('[data-tr-act="more"]').click();
ok('Show more shows the rest, and picking another part starts short again', doc.body.querySelectorAll('.tr-add').length > n && !$('[data-tr-act="more"]') && (pin('hip').click(), pin('ridge').click(), doc.body.querySelectorAll('.tr-add').length === n));
flags.tapRoofLines = false; UI.updateMeasurement('pipes', 3);
ok('flag turned off: it goes away', box.hidden === true);
flags.tapRoofLines = true;

console.log('\n5. Loaded only when asked for');
{
  const o = world(true), asked = [];
  o.ScriptLoader = { loadBundle: (b) => { asked.push(b); return Promise.resolve(); } };
  o.NBDFlags = { enabled: () => false }; o.EstimateV2UI.addToScope('LAB MOB');
  ok('flag off: the builder does not fetch it', asked.length === 0);
  o.NBDFlags = { enabled: (f) => f === 'tapRoofLines' }; o.EstimateV2UI.addToScope('LAB WALK'); o.EstimateV2UI.addToScope('LAB CLN-M');
  ok('flag on: asked for once per open, not on every redraw', asked.join() === 'estimatekeep', asked);
}
// estimate-keep.js, started for real on a page whose loader has no such bundle yet
const named = (() => { const w = { ScriptLoader: { bundles: {} }, addEventListener() {}, setTimeout() {} }; K.start(w); return (w.ScriptLoader.bundles.taproof || []).map((f) => f.replace(/\?v=\d+$/, '')); })();
const LOADER = read('docs/pro/js/script-loader.js'), DARK = read('docs/pro/js/dark-features.js');
ok('it is a bundle of its own, in no page’s start-up scripts', named.join() === 'css/tap-roof.css,js/tap-roof.js' && !/taproof/.test(LOADER) && /loadBundle\('estimatekeep'\)\.then\(\(\) => SL\.loadBundle\('taproof'\)\)/.test(read('docs/pro/js/estimate-v2-ui.js')) && !['dashboard', 'customer'].some((p) => /tap-roof|estimate-keep/.test(read('docs/pro/' + p + '.html'))));

(async () => {
  console.log('\n6. The builder’s files stay on the phone');
  const phone = (o) => {
    o = o || {}; const store = {}, kept = new Set(o.kept || []), asked = [];
    return { asked, store, kept, _userClaims: { companyId: 'co-1' }, _user: { uid: 'u1' }, document: { baseURI: 'https://x.test/pro/dashboard' },
      NBDFlags: { enabled: (f) => f === 'tapRoofLines' && o.flag !== false }, NBDCatalogCosts: { isLoaded: () => o.costs !== false },
      localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
      navigator: { onLine: o.online !== false, connection: { saveData: !!o.saver }, serviceWorker: { controller: o.worker === false ? null : {} } },
      ScriptLoader: { bundles: { estimates: ['js/a.js?v=2', 'js/b.js?v=1'], taproof: ['css/t.css?v=1', 'js/a.js?v=2'] } }, __NBD_JOINED_BUNDLES: o.joined,
      caches: { match: async (u) => (kept.has(u) ? {} : undefined) },
      fetch: async (u) => { asked.push(u); if (o.dies === asked.length) throw new Error('no signal'); return { ok: o.status !== 404 }; } };
  };
  const run = async (o) => { const p = phone(o); if (!o || o.marked !== false) p.store['nbd_est_on_phone:co-1'] = '1'; p.got = await K.keep(p); return p; };
  const U = (s) => 'https://x.test/pro/' + s;
  let p = await run({ kept: [U('js/b.js?v=1'), U('js/a.js?v=1')] });
  ok('only the files it has no copy of are asked for, by their exact address', p.asked.join() === [U('js/a.js?v=2'), U('css/t.css?v=1')].join() && p.got === 2, p.asked);
  p = await run({ joined: { estimates: { steps: ['js/_joined.js', 'js/b.js?v=1'], parts: {} } } });
  ok('on the live site it asks for the joined files the page would load', p.asked[0] === U('js/_joined.js') && p.asked.length === 4, p.asked);
  for (const [why, o] of [['flag off', { flag: false }], ['no signal', { online: false }], ['Data Saver on', { saver: true }], ['no worker to store them', { worker: false }], ['this company has not opened the builder here', { marked: false }]]) ok(why + ': nothing is fetched', (await run(o)).asked.length === 0);
  p = phone(); p.store['nbd_est_on_phone:co-2'] = '1'; await K.keep(p);
  ok('another company’s mark does not count', p.asked.length === 0);
  ok('signal drops half way: it stops quietly', (await run({ dies: 2 })).asked.length === 2 && (await run({ status: 404 })).asked.length === 1);
  p = phone({ costs: false });
  ok('the mark waits for the company’s cost book, so the builder never opens offline on the starter costs', K.mark(p) === false && !Object.keys(p.store).length);
  p = phone(); K.mark(p);
  ok('it is one word under the company, and holds nothing else', JSON.stringify(p.store) === '{"nbd_est_on_phone:co-1":"1"}');
  ok('signed out: no mark is written', K.mark(Object.assign(phone(), { _userClaims: null, _user: null })) === false);
  const AUTH = read('docs/pro/js/nbd-auth.js'), purge = AUTH.slice(AUTH.indexOf('purgeAccountStorage() {'), AUTH.indexOf('clearFirestoreCache() {'));
  ok('signing out clears it with every other nbd_ key', /startsWith\('nbd_'\)|\^nbd\[_-\]|\^nbd_/.test(purge) && !/nbd_est_on_phone/.test(purge));
  win.NBDEstimateKeep = { mark: (x) => { win.marked = x === win; } }; UI.updateMeasurement('pipes', 3);
  ok('opening the builder is what writes the mark', win.marked === true);
  ok('it keeps code, never figures', !/setItem\((?!key, '1')/.test(read('docs/pro/js/estimate-keep.js')) && /estimatekeep: \['js\/estimate-keep\.js\?v=\d+'\]/.test(DARK) && /tapRoofLines: 'estimatekeep'/.test(DARK));
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();
