/**
 * tests/production-panel-keeps-form-2026-12-31.test.js
 *
 * The customer page's Production panel redraws when new data comes in (nbd:data-refreshed, nbd:subs-changed).
 * On a slow phone that landed while a form was open: "Not required" went back to "To do", the city went blank,
 * and Save wrote the wrong permit. What is typed now stays; what nobody touched still follows the new data.
 * The real production.js runs here on a small stand-in page. Zero deps.
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
let passed = 0, failed = 0;
const ok = (n, c, d) => { if (c) { passed++; console.log('  ✓ ' + n); } else { failed++; console.log('  ✗ ' + n + (d === undefined ? '' : ': ' + JSON.stringify(d))); } };
const tick = () => new Promise((r) => setTimeout(r, 15));

/** The form fields a browser would make from the panel's HTML. */
function fieldsOf(html) {
  const tree = K.parseTags(html);
  return tree.all.filter((e) => ['input', 'select', 'textarea'].includes(e.tag)).map((e) => {
    const type = e.tag === 'input' ? e.attrs.type || 'text' : e.tag;
    const f = { id: e.attrs.id || '', name: e.attrs.name || '', type, closest: (s) => (/#productionPanel \.pr-edit/.test(s) ? f : null) };
    f.value = e.attrs.value || '';
    f.checked = 'checked' in e.attrs;
    return f;
  });
}

function page(lead) {
  const W = {}, L = {}, els = {};
  const strip = { set outerHTML(h) { panel.strips.push(h); } };
  const panel = { hidden: false, fields: [], strips: [], set innerHTML(h) { panel.fields = fieldsOf(h); }, querySelector: (s) => (s === '.pr-strip' && panel.fields.length ? strip : null) };
  els.productionPanel = panel;
  const sb = { console, setTimeout, clearTimeout, Date, Event: function (t) { this.type = t; }, CustomEvent: function (t) { this.type = t; }, location: { hash: '' }, navigator: {},
    document: { readyState: 'complete', activeElement: null, getElementById: (id) => els[id] || panel.fields.find((f) => f.id === id) || null, querySelector: (s) => (/prPermit.*:checked/.test(s) ? panel.fields.find((f) => f.name === 'prPermit' && f.checked) : null) || null, querySelectorAll: () => [], addEventListener: (t, f) => { (L[t] = L[t] || []).push(f); } },
    _customerId: 'job1', _leadDoc: lead, _leads: [], _userClaims: { companyId: 'co-1', role: 'company_admin' }, _user: { uid: 'co-1' }, db: {}, showToast() {}, saved: [],
    doc: (d, ...p) => p.join('/'), collection: (d, ...p) => p.join('/'), query: (c) => c, where: () => null, orderBy: () => null, limit: () => null, getDocs: async () => ({ docs: [], forEach() {} }), serverTimestamp: () => 'ts' };
  sb.updateDoc = async (p, d) => { sb.saved.push(d); };
  sb.window = sb; sb.addEventListener = (t, f) => { (W[t] = W[t] || []).push(f); }; sb.dispatchEvent = () => true;
  vm.createContext(sb);
  for (const f of ['schedule-window.js', 'production-logic.js', 'production.js']) vm.runInContext(K.read('docs/pro/js/' + f), sb, { filename: f });
  const press = async (dataset) => { const b = { dataset, disabled: false, closest: (s) => (s === '[data-pr-action]' ? b : s === '#productionPanel' ? panel : null) }; (L.click || []).forEach((f) => f({ target: b, preventDefault() {} })); await tick(); };
  const news = async (t) => { (W[t] || []).forEach((f) => f({ type: t })); await tick(); };
  const f = (id) => panel.fields.find((x) => x.id === id), radio = (v) => panel.fields.find((x) => x.name === 'prPermit' && x.value === v);
  const pick = (v) => panel.fields.filter((x) => x.name === 'prPermit').forEach((x) => { x.checked = x.value === v; });
  const typed = (x) => (L.input || []).forEach((g) => g({ target: x }));   // what a browser sends as someone types or picks
  return { sb, panel, press, news, f, radio, pick, typed };
}

(async () => {
  for (const event of ['nbd:data-refreshed', 'nbd:subs-changed']) {
    const lead = { userId: 'co-1', companyId: 'co-1', stage: 'job_created', permitCity: '' };
    const p = page(lead);
    await tick(); await p.news('nbd:data-refreshed');
    await p.press({ prAction: 'open', prStep: 'permit' });
    ok(event + ': the permit form is open on "To do"', p.radio('none') && !p.radio('none').checked && p.f('prPermitCity').value === '', p.panel.fields.length);
    p.pick('none'); p.typed(p.radio('none')); p.f('prPermitCity').value = 'Mason'; p.typed(p.f('prPermitCity'));
    const old = p.f('prPermitCity'), strips = p.panel.strips.length;
    await p.news(event);
    ok(event + ': the five steps above the form did redraw (control)', p.panel.strips.length > strips);
    ok(event + ': the form is the same one, with the pick and the typed city', p.f('prPermitCity') === old && old.value === 'Mason' && p.radio('none').checked, p.panel.fields.map((x) => [x.id || x.value, x.value, x.checked]));
    p.panel.fields.filter((x) => x.name === 'prPermit' && x.value !== 'none').forEach((x) => { x.checked = false; });   // a browser's radio group
    await p.press({ prAction: 'save-permit' });
    ok(event + ': Save writes what is on screen', p.sb.saved.length === 1 && p.sb.saved[0].permitNotRequired === true && p.sb.saved[0].permitCity === 'Mason', p.sb.saved);
  }
  {
    const p = page({ userId: 'co-1', companyId: 'co-1', stage: 'job_created', permitCity: 'Mason' });
    await tick(); await p.news('nbd:data-refreshed');
    await p.press({ prAction: 'open', prStep: 'permit' });
    p.sb._leadDoc = Object.assign({}, p.sb._leadDoc, { permitCity: 'Loveland' });
    await p.news('nbd:data-refreshed');
    ok('a form nobody touched shows the new data', p.f('prPermitCity').value === 'Loveland', p.f('prPermitCity').value);
    p.f('prPermitCity').value = 'Mason'; p.typed(p.f('prPermitCity'));
    await p.press({ prAction: 'save-permit' }); await p.press({ prAction: 'open', prStep: 'permit' });
    p.sb._leadDoc = Object.assign({}, p.sb._leadDoc, { permitCity: 'Milford' });
    await p.news('nbd:data-refreshed');
    ok('after a save, a form opened again follows the new data', p.f('prPermitCity').value === 'Milford', p.f('prPermitCity').value);
  }
  {
    // The Schedule page's 7-day strip: a first look that answers late must not wipe the newer one's busy times.
    const p = page({ userId: 'co-1', companyId: 'co-1', stage: 'job_created' });
    await tick();
    const strip = p.sb.document.getElementById, host = { hidden: true, innerHTML: '' };
    p.sb.document.getElementById = (id) => (id === 'schedBusyStrip' ? host : strip(id));
    const nine = p.sb.NBDScheduleWindow.localToUtcMs(new Date(Date.now() + 86400000).toISOString().slice(0, 10), '09:00');
    let late; const answers = [new Promise((r) => { late = r; }), Promise.resolve({ configured: true, blocks: [{ startMs: nine, endMs: nine + 7200000, calendars: ['a'], titles: [] }] })];
    p.sb.NBDGoogleCalendarUI = { busyBetween: () => answers.shift() };
    const first = p.sb.NBDProduction.renderSchedExtras(true);
    await p.sb.NBDProduction.renderSchedExtras(true);
    const busy = () => (host.innerHTML.split('</div>').slice(2).join('').match(/bs-busy/g) || []).length;
    const before = busy(); late({ configured: true, blocks: [] }); await first; await tick();
    ok('a slower, older look at Google busy times does not wipe the newer one', before > 0 && busy() === before, [before, busy()]);
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();
