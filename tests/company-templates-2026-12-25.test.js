/**
 * tests/company-templates-2026-12-25.test.js — the company's shared job templates
 * (J-060, plan idea 6; docs/pro/js/job-templates-shared.js).
 *
 *   1. share: only the owner can, the team gets it, a draft stays the owner's;
 *   2. undo and stop: back to the version before, and nothing of the owner's is lost;
 *   3. two devices: a stale screen cannot overwrite a newer version;
 *   4. saved estimates: a template changed, shared or taken away later moves none;
 *   5. the screen: who sees which buttons.
 *
 * The real files run in two windows (owner and rep) over one made-up Firestore.
 * Every name and price is made up. Run: node tests/company-templates-2026-12-25.test.js
 */
'use strict';
const world = require('./lib/estimate-world');

let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : ''));
}
const plain = (x) => JSON.parse(JSON.stringify(x));

const db = {};   // path → data
const denied = [];
function login(uid, claims) {
  const w = world(true);
  w._user = { uid }; w._db = {}; w._userClaims = Object.assign({ companyId: 'owner1' }, claims);
  w.toasts = []; w.showToast = (m) => w.toasts.push(String(m)); w.nbdConfirm = async () => true;
  w._resolveCompanyKey = async () => 'owner1';
  w.doc = (d, ...p) => p.join('/'); w.collection = w.doc; w.serverTimestamp = () => 'now';
  const snap = (p) => ({ id: p.split('/').pop(), exists: () => p in db, data: () => plain(db[p]) });
  w.getDoc = async (p) => snap(p);
  w.getDocs = async (c) => ({ forEach: (f) => Object.keys(db).filter((k) => k.indexOf(c + '/') === 0).forEach((k) => f(snap(k))) });
  w.setDoc = async (p, d) => {
    if (/^companies\//.test(p) && uid !== 'owner1') { denied.push(uid); throw new Error('Missing or insufficient permissions.'); }
    db[p] = plain(d);
  };
  w.writeBatch = () => ({ set: (p, d) => { db[p] = plain(d); }, commit: async () => {} });
  return w;
}
const M = { rawSqft: 2000, pitch: 6, waste: 1.15, ridgeLf: 40, eaveLf: 120, rakeLf: 60, pipes: 3, chimneys: 1, stories: 1 };
const PATH = 'companies/owner1/jobTemplates/';

(async () => {
  const owner = login('owner1', { role: 'company_admin' }), rep = login('rep1', { role: 'sales_rep' }), adm = login('adm1', { role: 'company_admin' });
  const names = (w, id) => (w.JobTemplates.get(id) || {}).name;
  const BUILT = owner.NBD_JOB_TEMPLATES.find((t) => (t.items || []).some((i) => i.custom) && !t.tierPriced);
  for (const w of [owner, rep, adm]) await w.NBDSharedTemplates.refresh(true);

  console.log('\n1. Share');
  ok('the owner is the owner; a rep and a company admin are not', owner.NBDSharedTemplates.isOwner() && !rep.NBDSharedTemplates.isOwner() && !adm.NBDSharedTemplates.isOwner());
  const edited = Object.assign(plain(owner.JobTemplates.get(BUILT.id)), { name: 'Our way, version 1' });
  edited.items = edited.items.concat([{ custom: { name: 'Team line', unit: 'EA', qty: 2, category: 'custom', fixedRetail: 111, materialCost: 11, laborCost: 22 } }]);
  owner.JobTemplates.saveCustom(edited);
  await rep.NBDSharedTemplates.refresh(true);
  ok('an edit is the owner\'s own until it is shared', names(owner, BUILT.id) === 'Our way, version 1' && names(rep, BUILT.id) === BUILT.name);
  await owner.NBDSharedTemplates.share(BUILT.id);
  const saved = db[PATH + BUILT.id];
  ok('sharing writes version 1, with nothing before it', saved.version === 1 && saved.prev === null && saved.updatedBy === 'owner1' && saved.id === BUILT.id, saved);
  ok('no cost goes with it', !/materialCost|laborCost|useCount/.test(JSON.stringify(saved)));
  ok('the owner\'s copy is let go, and the shared one shows', !owner.JobTemplates.mine(BUILT.id) && names(owner, BUILT.id) === 'Our way, version 1');
  await rep.NBDSharedTemplates.refresh(true);
  ok('a teammate gets it, once, in the same place', names(rep, BUILT.id) === 'Our way, version 1' && rep.JobTemplates.list().filter((t) => t.id === BUILT.id).length === 1);
  ok('and quotes with it', rep.JobTemplates.resolveSelection([{ templateId: BUILT.id }], { jobMode: 'cash', measurements: M }).totals.lines.some((l) => l.name === 'Team line'));
  ok('a teammate cannot edit it, but can make a copy', rep.JobTemplates.saveCustom(Object.assign(plain(rep.JobTemplates.get(BUILT.id)), { name: 'x' })) === null && names(rep, BUILT.id) === 'Our way, version 1'
    && /\(copy\)/.test(rep.JobTemplates.duplicate(BUILT.id).name));
  for (const w of [rep, adm]) await w.NBDSharedTemplates.stop(BUILT.id).then(() => ok('must refuse', false), (e) => ok('nobody but the owner can take it down: ' + w._user.uid, /Only the company owner/.test(e.message)));
  adm.NBDSharedTemplates.isOwner = () => true;
  ok('those refusals happen before the database is asked', denied.length === 0);

  console.log('\n2. Undo and stop');
  owner.JobTemplates.saveCustom(Object.assign(plain(owner.JobTemplates.get(BUILT.id)), { name: 'Our way, version 2' }));
  await rep.NBDSharedTemplates.refresh(true);
  ok('changes to a shared template are a draft too', names(owner, BUILT.id) === 'Our way, version 2' && names(rep, BUILT.id) === 'Our way, version 1');
  await owner.NBDSharedTemplates.share(BUILT.id); await rep.NBDSharedTemplates.refresh(true);
  ok('sharing again replaces it and keeps the one before', names(rep, BUILT.id) === 'Our way, version 2' && db[PATH + BUILT.id].prev.name === 'Our way, version 1' && db[PATH + BUILT.id].version === 2);
  await owner.NBDSharedTemplates.undo(BUILT.id); await rep.NBDSharedTemplates.refresh(true);
  ok('undo puts the one before back, for everyone', names(rep, BUILT.id) === 'Our way, version 1' && names(owner, BUILT.id) === 'Our way, version 1');
  await owner.NBDSharedTemplates.undo(BUILT.id); await rep.NBDSharedTemplates.refresh(true);
  ok('undo again brings the newer one back', names(rep, BUILT.id) === 'Our way, version 2');
  await owner.NBDSharedTemplates.stop(BUILT.id); await rep.NBDSharedTemplates.refresh(true);
  ok('stop sharing: the team is back on the built-in one, the owner keeps the copy', names(rep, BUILT.id) === BUILT.name && names(owner, BUILT.id) === 'Our way, version 2' && !!owner.JobTemplates.mine(BUILT.id) && db[PATH + BUILT.id].tpl === null);
  await owner.NBDSharedTemplates.undo(BUILT.id); await rep.NBDSharedTemplates.refresh(true);
  ok('and it can be shared again in one step', names(rep, BUILT.id) === 'Our way, version 2' && !owner.JobTemplates.mine(BUILT.id));
  const own = owner.JobTemplates.saveCustom({ name: 'Porch roof', category: 'roof_repair', jobType: 'repair', items: [{ custom: { name: 'Porch line', unit: 'EA', qty: 1, fixedRetail: 222 } }] });
  await owner.NBDSharedTemplates.share(own.id); await owner.NBDSharedTemplates.undo(own.id);
  ok('undoing the first share of a brand new template never loses it', names(owner, own.id) === 'Porch roof' && !!owner.JobTemplates.mine(own.id));

  console.log('\n3. Two devices');
  const phone = login('owner1', { role: 'company_admin' });
  await phone.NBDSharedTemplates.refresh(true);
  owner.JobTemplates.saveCustom(Object.assign(plain(owner.JobTemplates.get(BUILT.id)), { name: 'From the desk' }));
  await owner.NBDSharedTemplates.share(BUILT.id);
  phone.JobTemplates.saveCustom(Object.assign(plain(phone.JobTemplates.get(BUILT.id)), { name: 'From the phone' }));
  let said = ''; await phone.NBDSharedTemplates.share(BUILT.id).catch((e) => { said = e.message; });
  ok('an out-of-date screen is told, and overwrites nothing', /changed on another device/.test(said) && db[PATH + BUILT.id].tpl.name === 'From the desk', said);
  ok('its own draft is still there', phone.JobTemplates.mine(BUILT.id).name === 'From the phone');
  await phone.NBDSharedTemplates.share(BUILT.id);
  ok('and shares on the next try', db[PATH + BUILT.id].tpl.name === 'From the phone' && db[PATH + BUILT.id].prev.name === 'From the desk');

  console.log('\n4. Saved estimates');
  {
    await rep.NBDSharedTemplates.refresh(true);
    const est = plain(rep.JobTemplates.buildEstimatePayload(rep.JobTemplates.resolveSelection([{ templateId: BUILT.id }], { jobMode: 'cash', measurements: M }), {}));
    est.id = 'e1'; const total = est.grandTotal, line = est.rows.find((r) => r.desc === 'Team line');
    const reopen = (w) => { w._estimates = [plain(est)]; const T = w.EstimateV2UI._test; T.rehydrateFromSaved('e1'); T.getState()._reopenedClean = false; const e = T.effectiveEstimate(); return { total: e.grandTotal === undefined ? e.total : e.grandTotal, line: e.lines.find((l) => l.code === line.code) }; };
    ok('the shared line is on the estimate at its price', !!line && line.fixedRetail === 111 && line.quantity === 2, line);
    const before = reopen(rep);
    ok('reopened and touched, the total holds', Math.abs(before.total - total) < 0.005, [before.total, total]);
    // The owner renames, reprices and then drops that very line, and shares it.
    const t2 = plain(owner.JobTemplates.get(BUILT.id)); const at = t2.items.findIndex((i) => i.custom && i.custom.name === 'Team line');
    t2.items[at].custom.name = 'Renamed'; t2.items[at].custom.fixedRetail = 999;
    await owner.NBDSharedTemplates.refresh(true); owner.JobTemplates.saveCustom(t2); await owner.NBDSharedTemplates.share(BUILT.id); await rep.NBDSharedTemplates.refresh(true);
    const after = reopen(rep);
    ok('a renamed, repriced line changes nothing already saved', Math.abs(after.total - total) < 0.005 && after.line.name === 'Team line', [after.total, total, after.line && after.line.name]);
    const fresh = login('rep2', { role: 'sales_rep' });
    const gone = reopen(fresh);   // this login never had the template at all
    ok('a line whose template is gone stays on the estimate', !!gone.line && gone.line.name === 'Team line' && Math.abs(gone.total - total) < 0.005, [gone.total, total]);
  }

  console.log('\n5. The screen');
  {
    const cards = (w) => { w.JobTemplatesUI.openPicker({}); return w.document.getElementById('jtModalBody').innerHTML.split(/<div class="jt-card(?: sel)?"/).find((c) => c.indexOf('data-id="' + BUILT.id + '"') >= 0 && /duplicate-template/.test(c)) || ''; };
    const o = cards(owner), r = cards(rep);
    ok('the owner sees it is shared, with Edit, Undo and Stop', /Shared with your team/.test(o) && /edit-template/.test(o) && /undo-template/.test(o) && /stop-template/.test(o) && !/delete-template/.test(o), o.slice(0, 300));
    ok('a rep sees whose it is, with Use and Duplicate only', /Your company's template/.test(r) && /quick-use/.test(r) && /duplicate-template/.test(r) && !/edit-template|share-template|undo-template|stop-template|delete-template/.test(r), r.slice(0, 300));
    rep.click('edit-template', BUILT.id);
    ok('an old button press by a rep says why, and opens nothing', rep.toasts.some((t) => /Only the company owner can edit/.test(t)));
    owner.JobTemplates.saveCustom(Object.assign(plain(owner.JobTemplates.get(BUILT.id)), { name: 'Next' }));
    const d = cards(owner);
    ok('an unshared change says so, and offers to share or drop it', /changes only you see/.test(d) && /Share changes/.test(d) && /Drop my changes/.test(d));
    owner.click('share-template', BUILT.id); await new Promise((f) => setImmediate(f)); await new Promise((f) => setImmediate(f));
    ok('the button shares it', db[PATH + BUILT.id].tpl.name === 'Next' && owner.toasts.some((t) => /^Shared\./.test(t)), owner.toasts);
  }

  console.log('\n6. The first tap after a search, and a first read that fails');
  {
    // Leaving the search box fires "change" between the press and the release. A redraw
    // then takes the pressed button away, and the browser drops the tap.
    owner.JobTemplatesUI.openPicker({});
    const cards2 = { innerHTML: '' }, host = { id: 'jtModalBody', querySelector: (q) => (q === '.jt-results' ? cards2 : null) };
    const box = { id: 'jtSearch', value: 'gutter', dataset: { jtAction: 'search' }, closest: (q) => (q === '#jtModalBody' ? host : null) };
    owner.fire('input', { type: 'input', target: box }); const drew = cards2.innerHTML; cards2.innerHTML = 'same cards';
    owner.fire('change', { type: 'change', target: box });
    ok('leaving the search box redraws nothing', /jt-card/.test(drew) && cards2.innerHTML === 'same cards', cards2.innerHTML.slice(0, 60));
    box.value = 'ridge'; owner.fire('change', { type: 'change', target: box });
    ok('words that arrive with the change still search', cards2.innerHTML !== 'same cards');

    const late = login('rep3', { role: 'sales_rep' }), read = late.getDocs; let tries = 0;
    const waits = []; late.setTimeout = (f, ms) => { waits.push(ms); setImmediate(f); return 1; };
    const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((f) => setImmediate(f)); };
    late.getDocs = async (c) => { if (++tries === 1) throw new Error('client is offline'); if (tries === 2) return { metadata: { fromCache: true }, forEach: () => {} }; return read(c); };
    await late.NBDSharedTemplates.refresh(true); await settle();
    ok('a failed read, then an empty one from the device, are tried again', !!late.NBDSharedTemplates.get(BUILT.id) && tries === 3, tries);
    late.getDocs = async () => { tries++; throw new Error('client is offline'); }; tries = 0;
    await late.NBDSharedTemplates.refresh(true); await settle();
    ok('it stops after a few tries, and keeps what it had', tries === 4 && !!late.NBDSharedTemplates.get(BUILT.id), tries);
  }

  console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
  if (fails.length) { fails.forEach((f) => console.log('  FAIL ' + f)); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
