/**
 * tests/photo-numbers-2026-12-30.test.js
 *
 * Photo numbers and the one shared set (J-128 C7, flag photoNumbers, OFF). Every photo, customer and file name here is
 * made up. The two acceptance tests from the job are sections 2 and 3, run on the real server code over the shared
 * portal world (tests/helpers/portal-world.js), whose transactions run again when something they read has changed.
 *
 *  1. the rules of the numbers (photo-numbers-logic.js, the same file in the browser and on the server)
 *  2. "Upload two batches at the same time, move one between phases, delete one, share three": numbers stay unique
 *  3. "Share a set, make the customer page, a photo report and an insurance packet": all three show the same numbers
 *  4. unsharing, sharing again, moving a photo, a merged customer, a homeowner's own photo, another company's photo
 *  5. the switch: off, nothing is numbered, read or changed; an old page can't print with it on
 *  6. the backfill: a dry run writes nothing, a second run changes nothing
 *  7. the customer page in the CRM: badges, search, what went out before a change
 *
 * Run: node tests/photo-numbers-2026-12-30.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PW = require('./helpers/portal-world');     // first: it patches Module._load
const { W, DB, ROOT, fnPath } = PW;
const { ok, done } = (() => { const c = PW.counter(); return { ok: c.ok, done: c.done }; })();
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

const L = require(fnPath('photo-numbers-logic.js'));
const PN = require(fnPath('photo-numbers.js'));
const PORTAL = require(fnPath('portal.js'));
const PDF = require(fnPath('render-pdf.js'));
const PACKET = require(fnPath('job-packet.js'));
const GALLERY = require(fnPath('photo-report-gallery.js'));
const BACKFILL = require('../scripts/backfill-photo-numbers.js');
const PKW = require('./lib/job-packet-world');
const lib = require(fnPath('photo-set.js')), deps = { db: DB };

const B = PKW.BUCKET, HOUR = 3600000, T0 = Date.now() - 30 * 24 * HOUR;
const variant = (id, w) => `https://firebasestorage.googleapis.com/v0/b/${B}/o/photos%2Fboss%2FL1%2F_variants%2F${id}_${{ 200: 'thumb', 600: 'med', 1600: 'full' }[w]}.webp?alt=media&token=t`;
/** A photo as the CRM saves one: an original with the camera's file name in its address, and the stripped copies. */
const photo = (id, more) => Object.assign({
  leadId: 'L1', companyId: 'co', userId: 'boss', filename: 'DJI_' + id + '_GPS.JPG', name: 'DJI_' + id + '_GPS.JPG', phase: 'Before', location: 'Front slope', createdAt: PW.Timestamp.fromMillis(T0),
  url: `https://firebasestorage.googleapis.com/v0/b/${B}/o/photos%2Fboss%2FL1%2FDJI_${id}_GPS.JPG?alt=media&token=o`,
  urls: { thumb: variant(id, 200), med: variant(id, 600), full: variant(id, 1600) },
}, more);
const world = (on, more) => PW.reset(Object.assign({
  'companies/co': { ownerId: 'boss' }, 'leads/L1': { companyId: 'co', userId: 'boss', firstName: 'ZZ', lastName: 'Test', address: '1 Example Street', stage: 'inspected' },
  ['portal_tokens/tok' + 'a'.repeat(28)]: { leadId: 'L1', ownerUid: 'boss', companyId: 'co', expiresAt: PW.Timestamp.fromMillis(Date.now() + 9 * 24 * HOUR), uses: 0 },
}, on ? { 'feature_flags/_default': { photoNumbers: true } } : {}, more));
const set = (lead, job) => W.docs[`leads/${lead || 'L1'}/photoSets/${job || 'j1'}`] || null;
const sets = (lead) => Object.assign({}, ...PW.under(`leads/${lead || 'L1'}/photoSets/`).filter((k) => k.split('/').length === 4).map((k) => ({ [k.split('/').pop()]: W.docs[k] })));
const row = (id, lead, job) => ((set(lead, job) || {}).photos || {})[id] || {};
const event = (id, before, after) => PN.photoNumbersOnWrite({ params: { photoId: id }, time: new Date().toISOString(), data: { before: { exists: !!before, data: () => before }, after: { exists: !!after, data: () => after } } });
/** Write a photo the way a browser does, and run the trigger on it. after null = deleted. */
async function save(id, after) {
  const p = 'photos/' + id, before = W.docs[p];
  if (after) await DB.doc(p).set(after); else await DB.doc(p).delete();
  await event(id, before, after);
}
const patch = (id, x) => save(id, Object.assign({}, W.docs['photos/' + id], x));
const page = async () => (await PW.post(PORTAL.getHomeownerPortalView, { token: 'tok' + 'a'.repeat(28) })).body;
const rep = { auth: { uid: 'boss', token: { companyId: 'co', role: 'company_admin' } } };
/** A photo report's payload as photo-report.js sends it. */
const report = (ids, mode) => ({
  mode: mode || 'homeowner', projectMeta: [{ label: 'Report No.', value: 'R-1' }, { label: 'Total Photos', value: String(ids.length) }], meta: [{ label: 'Photos', value: String(ids.length) }], stats: [{ label: 'Before', value: String(ids.length), sub: '' }],
  coverPhoto: variant(ids[0], 1600), coverCaption: 'Front', coverSub: 'Comprehensive photographic record', summary: { headline: 'Photographic evidence dossier', body: 'b' }, opts: { numbering: 'none' },
  toc: [{ title: 'Before', count: ids.length }], pairs: ids[1] ? [{ location: 'Front slope', before: { url: variant(ids[0], 1600) }, after: { url: variant(ids[1], 1600) } }] : [],
  sections: [{ id: 'before', title: 'Before', photos: ids.map((id, i) => ({ url: variant(id, 1600), caption: 'c' + id, n: i + 1 })) }],
});
const print = (payload, leadId) => PDF._holdToSharedSet({ photoSet: { leadId: leadId || 'L1' } }, payload, rep, 'co');

(async () => {
  console.log('\n1. The rules of the numbers');
  {
    ok('the browser and the server run the same file', read('docs/pro/js/photo-numbers-logic.js') === read('functions/photo-numbers-logic.js'));
    const P = (id, t, more) => Object.assign({ id, createdAt: t, filename: id + '.jpg' }, more), S = { sharedWithHomeowner: true };
    const a = L.plan(null, [P('b', 2), P('a', 1, S), P('c', 3, S)], 100);
    ok('internal numbers follow the upload time; shared numbers count from 1 with no gaps', a.set.photos.a.n === 1 && a.set.photos.b.n === 2 && a.set.photos.c.n === 3 && a.set.photos.a.s === 1 && a.set.photos.c.s === 2 && !a.set.photos.b.s, JSON.stringify(a.set));
    const again = L.plan(a.set, [P('b', 2), P('a', 1, S), P('c', 3, S)], 200);
    ok('worked out twice, nothing changes', !again.changed && again.set.v === a.set.v && JSON.stringify(again.set.photos) === JSON.stringify(a.set.photos));
    const cut = L.plan(a.set, [P('b', 2)], 300), back = L.plan(cut.set, [P('b', 2), P('d', 4, S)], 400);
    ok('a deleted photo’s numbers are never given to another', cut.set.photos.c.gone && !cut.set.photos.c.on && back.set.photos.d.n === 4 && back.set.photos.d.s === 3, JSON.stringify(back.set.photos));
    ok('a file name with a number sorts as a number', (() => { const x = L.plan(null, [P('z', 1, { filename: 'IMG_10.jpg' }), P('y', 1, { filename: 'IMG_9.jpg' })], 1).set.photos; return x.y.n === 1 && x.z.n === 2; })());
    ok('a row with a number but no counter still moves on', L.plan({ photos: { q: { n: 40, s: 12 } } }, [P('q', 1, S), P('r', 2, S)], 1).set.photos.r.n === 41);
    ok('numbers read out plainly', L.say([9, 1, 2, 3, 4, 7]) === '1 to 4, 7 and 9' && L.say([3, 5]) === '3 and 5' && L.say([]) === '');
    const p = L.paperLine([9, 3, 5], Array.from({ length: 33 }, (_, i) => i + 1));
    ok('a paper with part of the set says which part and what the whole set is', p.line === 'Shared photos 3, 5 and 9 of 33.' && p.full === 'The full shared set is photos 1 to 33.', JSON.stringify(p));
    ok('a paper with all of it says so', L.paperLine([1, 2], [1, 2]).line === 'All 2 photos in the shared set.' && L.paperLine([1], [1]).line === 'The one shared photo.');
    const r = { n: 57, s: 7, on: true };
    ok('search finds either number or the file name', L.found('57', r) && L.found('#7', r) && L.found('photo 7', r) && L.found('shared 7', r) && !L.found('internal 7', r) && !L.found('shared 57', r) && L.found('dji_04', r, 'DJI_0412.JPG') && !L.found('8', r, 'a.jpg') && L.found('', r));
    ok('a taken-back photo is not found by its old shared number', !L.found('shared 7', { n: 57, s: 7 }));
  }

  console.log('\n2. Two batches at once, a move, a delete, three shared, a fourth');
  {
    world(true);
    const one = ['a1', 'a2', 'a3', 'a4'], two = ['b1', 'b2', 'b3', 'b4'];
    await Promise.all(one.concat(two).map((id, i) => save(id, photo(id, { createdAt: PW.Timestamp.fromMillis(T0 + i * 1000) }))));
    const ns = one.concat(two).map((id) => row(id).n);
    ok('fixture: the two batches really did collide', W.txRetries > 0, 'retries ' + W.txRetries);
    ok('eight photos, eight different internal numbers', new Set(ns).size === 8 && ns.every((n) => n >= 1 && n <= 8), ns.join());
    const was = Object.assign({}, ...one.concat(two).map((id) => ({ [id]: row(id).n })));
    await patch('a2', { phase: 'After' });
    await save('b1', null);
    await Promise.all(['a1', 'a3', 'b2'].map((id) => patch(id, { sharedWithHomeowner: true })));
    ok('after the move and the delete every photo still has its own number', one.concat('b2', 'b3', 'b4').every((id) => row(id).n === was[id]));
    const s = ['a1', 'a3', 'b2'].map((id) => row(id).s).sort();
    ok('the three shared photos are 1, 2 and 3', s.join() === '1,2,3', s.join());
    let v = await page();
    ok('the customer page shows them as 1, 2, 3 in order', v.photos.map((p) => p.n).join() === '1,2,3', JSON.stringify(v.photos.map((p) => p.n)));
    const keep = JSON.stringify(['a1', 'a3', 'b2'].map((id) => row(id).s));
    await patch('b4', { sharedWithHomeowner: true });
    ok('a fourth becomes 4 and nothing is renumbered', row('b4').s === 4 && JSON.stringify(['a1', 'a3', 'b2'].map((id) => row(id).s)) === keep);
    v = await page();
    const text = JSON.stringify(v), row0 = v.photos[0];
    ok('the page’s answer has no internal number, no count of all photos and no camera file name', v.photos.length === 4 && !/DJI_|GPS|filename|nextNo|photoSets|internal/i.test(text) && Object.keys(row0).filter((k) => /no|num|count|total/i.test(k)).length === 0, Object.keys(row0).join() + ' ' + (text.match(/.{20}(DJI_|GPS|filename).{20}/i) || [''])[0]);
    await save('c1', photo('c1'));
    ok('a new photo takes the next number, not the deleted one’s', row('c1').n === 9 && row('b1').gone === true, row('c1').n);
    const log = PW.under('leads/L1/photoSets/j1/changes/').map((k) => W.docs[k]);
    ok('what was shared, and when, is kept', log.length === set().v && log.every((c) => c.at > 0 && c.changes.length), log.length + ' ' + set().v);
  }

  console.log('\n3. One shared set: the customer page, a photo report and a packet');
  {
    world(true, Object.assign({}, ...['p1', 'p2', 'p3', 'p4', 'p5'].map((id, i) => ({ ['photos/' + id]: photo(id, { createdAt: PW.Timestamp.fromMillis(T0 + i * 1000), sharedWithHomeowner: ['p2', 'p4', 'p5'].includes(id) }) }))));
    const v = await page(), onPage = Object.assign({}, ...v.photos.map((p) => ({ [p.id]: p.n })));
    ok('fixture: three are shared, as 1, 2 and 3', JSON.stringify(onPage) === JSON.stringify({ p2: 1, p4: 2, p5: 3 }), JSON.stringify(onPage));

    const idOf = (u) => (/_variants(?:%2F|\/)(\w+?)_/.exec(u) || [])[1];
    const home = await print(report(['p5', 'p2', 'p4'])), ins = await print(report(['p1', 'p5', 'p2'], 'adjuster'));
    const seen = (out) => Object.assign({}, ...out.payload.sections[0].photos.map((p) => ({ [idOf(p.url)]: p.n })));
    ok('the homeowner report prints the same numbers for the same photos', JSON.stringify(seen(home)) === JSON.stringify(onPage), JSON.stringify(seen(home)));
    ok('the insurance report leaves out the photo that is not shared, and keeps the numbers', JSON.stringify(seen(ins)) === JSON.stringify({ p2: 1, p5: 3 }) && ins.left === 1, JSON.stringify(seen(ins)));
    ok('and says which shared photos it has, and the whole set', ins.payload.sharedSet.line === 'Shared photos 1 and 3 of 3.' && ins.payload.sharedSet.full === 'The full shared set is photos 1 to 3.');
    ok('no wording left that reads as every photo there is', !/comprehensive|dossier/i.test(JSON.stringify([ins.payload.coverSub, ins.payload.summary.headline])) && ins.payload.summary.headline === 'Selected project photos');
    ok('the counts are of the photos on the paper', ins.payload.projectMeta[1].label === 'Photos here' && ins.payload.projectMeta[1].value === '2' && ins.payload.toc[0].count === 2 && ins.payload.stats[0].value === '2');
    ok('a before and after pair with a photo that isn’t shared is dropped, and its cover too', ins.payload.pairs.length === 0 && ins.payload.coverPhoto === null && home.payload.pairs[0].before.n === 3 && home.payload.pairs[0].after.n === 1);
    ok('the browser can’t choose a number or an address', (await print({ mode: 'homeowner', sections: [{ id: 'before', title: 'B', photos: [{ id: 'p2', url: 'https://evil.example/x.jpg', n: 99 }] }] })).payload.sections[0].photos.every((p) => p.n === 1 && p.url === variant('p2', 1600)));
    ok('the original file never prints', !JSON.stringify([home.payload, ins.payload]).includes('DJI_'));
    let e = null; try { await print(report(['p1', 'p3'])); } catch (x) { e = x; }
    ok('a report of photos that aren’t shared is refused in plain words', e && e.code === 'failed-precondition' && /Share the ones to print/.test(e.message), e && e.message);
    e = null; try { await PDF._holdToSharedSet({ photoSet: { leadId: 'L1' } }, report(['p2']), { auth: { uid: 'other', token: { companyId: 'rival', role: 'company_admin' } } }, 'rival'); } catch (x) { e = x; }
    ok('another company can’t print this customer’s photos', !e ? false : e.code === 'permission-denied' || e.code === 'failed-precondition', e && e.code);

    // The paid-job packet, on the packet suite's own made-up customer.
    const w = PKW.world(), lead1 = w.docs.get('leads/lead1');
    PW.reset(Object.assign({}, Object.fromEntries(w.docs), { 'feature_flags/_default': { photoNumbers: true } },
      ...[0, 1, 2].map((i) => ({ ['photos/k' + i]: photo('k' + i, { leadId: 'lead1', companyId: lead1.companyId, userId: lead1.userId, createdAt: PW.Timestamp.fromMillis(T0 + i), sharedWithHomeowner: i !== 1 }) }))));
    const r = PKW.rep(PKW.NBD), ctx = { db: DB, uid: r.uid, token: r.token, companyId: PKW.NBD, company: { isNbd: true, footerName: 'Sample Roofing LLC' }, bucketName: B, mayOpen: async () => true, HttpsError: PW.HttpsError, nowMs: Date.now(),
      sharedOn: async () => true, shelf: (id, l, job) => lib.shelf(deps, id, l, job), held: lib.held };
    const pk = await PACKET.prepare(PKW.ask('lead1', { photos: [0, 1, 2].map((i) => ({ id: 'k' + i, url: variant('k' + i, 1600), phase: 'after', caption: '' })) }), ctx);
    const ph = pk.parts.find((x) => x.key === 'photoReport').payload;
    ok('the packet prints the shared photos only, with their shared numbers', ph.sections[0].photos.map((p) => p.n).join() === '1,2' && ph.nums.join() === '1,2' && ph.sharedSet.line === 'All 2 photos in the shared set.' && ph.summary.headline === 'Selected project photos', JSON.stringify(ph.nums));
    const off = await PACKET.prepare(PKW.ask('lead1', { photos: PKW.photos(3) }), Object.assign({}, ctx, { sharedOn: async () => false, shelf: async () => null }));
    const oph = off.parts.find((x) => x.key === 'photoReport').payload;
    ok('with the switch off the packet is what it was', oph.count === 3 && oph.summary.headline === 'Your project in pictures' && oph.opts.numbering === 'none' && !('sharedSet' in oph) && !('nums' in oph) && !('photoSet' in off) && oph.sections.every((s) => s.photos.every((p) => !('n' in p))));
  }

  console.log('\n4. What went out before a change, taking back, moving, merging');
  {
    world(true, { 'photos/p1': photo('p1', { sharedWithHomeowner: true }), 'photos/p2': photo('p2', { sharedWithHomeowner: true, createdAt: PW.Timestamp.fromMillis(T0 + 1) }), 'photos/p3': photo('p3', { createdAt: PW.Timestamp.fromMillis(T0 + 2) }) });
    const out = await print(report(['p1', 'p2'], 'adjuster'));
    await lib.recordPaper(deps, { leadId: 'L1', shelf: out.shelf, nums: out.nums, kind: 'insurance_report', path: 'pdf-renders/boss/r1.pdf', uid: 'boss' });
    await lib.noteSent(deps, 'L1', 'pdf-renders/boss/r1.pdf', 'adjuster@example.com');
    const papers = () => PW.under('leads/L1/photoPapers/').map((k) => Object.assign({ id: k.split('/').pop() }, W.docs[k]));
    ok('right after it is made, no paper is out of date', L.outOfDate(papers(), sets()).length === 0);
    await patch('p3', { sharedWithHomeowner: true });
    let old = L.outOfDate(papers(), sets());
    ok('one more photo shared, and the paper that went out before it is listed with who has it', old.length === 1 && old[0].added.join() === '3' && old[0].emailedTo.join() === 'adjuster@example.com' && old[0].title === 'Insurance photo report', JSON.stringify(old));
    await patch('p2', { sharedWithHomeowner: false });
    old = L.outOfDate(papers(), sets());
    ok('a taken-back photo that a paper shows is named', old[0].shows.join() === '2');
    ok('it leaves the customer page at once', (await page()).photos.map((p) => p.n).join() === '1,3');
    await save('p4', photo('p4', { sharedWithHomeowner: true }));
    ok('and its number is not given away', row('p4').s === 4 && row('p2').s === 2 && !row('p2').on);
    await patch('p2', { sharedWithHomeowner: true });
    ok('shared again, the same photo gets its own number back', row('p2').s === 2 && row('p2').on === true);

    // A late, repeated event changes nothing.
    const now = JSON.stringify(set().photos), v0 = set().v;
    await event('p2', photo('p2', { sharedWithHomeowner: true }), photo('p2', { sharedWithHomeowner: false }));
    ok('an old event that arrives late changes nothing', JSON.stringify(set().photos) === now && set().v === v0);

    await DB.doc('leads/L2').set({ companyId: 'co', userId: 'boss' });
    await patch('p1', { leadId: 'L2' });
    ok('a photo moved to another customer is numbered there and leaves here', row('p1', 'L2').n === 1 && row('p1', 'L2').s === 1 && row('p1').gone === true && !row('p1').on);
    ok('the sub-records of a merged customer come along', require(fnPath('customer-merge-logic.js')).SUB_COLLECTIONS.includes('photoSets') && require(fnPath('customer-merge-logic.js')).SUB_COLLECTIONS.includes('photoPapers'));

    await save('h1', photo('h1', { source: 'homeowner', sharedWithHomeowner: true }));
    ok('a photo the homeowner sent has an internal number and is not in the shared set', row('h1').n > 0 && !row('h1').s);
    ok('and it isn’t on the customer page either, so nobody outside sees a photo the others don’t', !(await page()).photos.some((p) => p.id === 'h1'));
    ok('and it can’t go on a paper', !(await lib.shelf(deps, 'L1', W.docs['leads/L1'])).find({ id: 'h1' }));
    await patch('h1', { sharedSet: true });
    ok('until someone here shares it', row('h1').on === true && (await page()).photos.some((p) => p.id === 'h1' && p.n === row('h1').s) && L.sharePatch({ source: 'homeowner' }, true).sharedSet === true && !('sharedWithHomeowner' in L.sharePatch({ source: 'homeowner' }, false)));

    await DB.doc('photos/evil').set(photo('evil', { companyId: 'rival', userId: 'rival', sharedWithHomeowner: true }));
    await lib.sync(deps, 'L1', W.docs['leads/L1']);
    ok('another company’s photo pointed at this customer is never numbered', !row('evil').n);

    // A report link's own photo page holds to the same set.
    await DB.doc('photos/p5').set(photo('p5'));
    const base = { gallery: { title: 'T', mode: 'homeowner', sections: [{ title: 'Before', photos: [{ id: 'p3', n: 50 }, { id: 'p5', n: 51 }, { id: 'p2', n: 52 }] }] }, lead: W.docs['leads/L1'], leadId: 'L1', bucketName: B, companyId: 'co', platformId: 'x' };
    const linked = await GALLERY.pin(DB, Object.assign({ shelf: await lib.shelf(deps, 'L1', W.docs['leads/L1']) }, base)), plain = await GALLERY.pin(DB, base);
    ok('a report’s link page lists the shared photos only, under their shared numbers', linked.items.map((i) => i.n).join() === '3,2' && linked.shared === true, JSON.stringify(linked.items.map((i) => i.n)));
    await patch('p3', { sharedWithHomeowner: false });
    const now2 = await lib.trim(deps, 'L1', linked), html = GALLERY.pageHtml('tok', now2);
    ok('a photo taken back leaves a link that was already out', now2.items.map((i) => !!i.off).join() === 'true,false' && /1 selected project photo\./.test(html) && !/Photo 3/.test(html) && /Photo 2/.test(html));
    const res = PW.mkRes(), said = [];
    await GALLERY.serve({ req: { method: 'GET' }, res, token: 'tok', tok: { gallery: now2 }, way: { what: 'photo', i: 0 }, errPage: (c) => said.push(c), logger: console, bucket: PW.bucket });
    ok('and its picture is refused at its own address', said.join() === '404');

    // A photo the homeowner sent has no pipeline copy: the server makes its link, and only for the portal's own file.
    await patch('h1', { path: 'homeowner-uploads/boss/L1/1.jpg', url: 'https://storage.googleapis.com/dead?X-Goog-Expires=1', urls: null });
    const sign = async (p) => 'https://storage.googleapis.com/fresh/' + p, sh = await lib.shelf({ db: DB, sign }, 'L1', W.docs['leads/L1']);
    const own = lib.stampReport({ mode: 'homeowner', details: { location: true }, sections: [{ id: 'before', title: 'B', photos: [{ id: 'h1', url: 'x', caption: 'From them' }] }] }, sh);
    ok('a shared homeowner photo prints from a fresh link, and the last check keeps it', own.nums.length === 1 && GALLERY.applyDetails(own.payload, sh.signed).sections[0].photos[0].url.endsWith('/fresh/homeowner-uploads/boss/L1/1.jpg') && GALLERY.applyDetails(own.payload).sections[0].photos.length === 0);
    await patch('h1', { path: 'homeowner-uploads/boss/L1/../../secret.jpg' });
    ok('a path outside this customer’s folder is never signed', (await lib.shelf({ db: DB, sign }, 'L1', W.docs['leads/L1'])).find({ id: 'h1' }).url === '');
    ok('a report made before the numbers is known by having no record', (await lib.isPaper(deps, 'L1', 'pdf-renders/boss/r1.pdf')) === true && (await lib.isPaper(deps, 'L1', 'pdf-renders/boss/old.pdf')) === false);
    ok('and with the switch off, the report’s own list and numbers', plain.items.map((i) => i.n).join() === '50,51,52' && !('shared' in plain));
  }

  console.log('\n4b. The first order, until anyone outside has seen the numbers');
  {
    const shot = (id, i, more) => ({ ['photos/' + id]: photo(id, Object.assign({ createdAt: PW.Timestamp.fromMillis(T0 + i * 1000), sharedWithHomeowner: true }, more)) });
    const fresh = () => world(true, Object.assign({}, shot('q1', 1), shot('q2', 2), shot('q3', 3), shot('q4', 4), shot('q5', 5, { sharedWithHomeowner: false })));
    const who = (over) => ({ auth: { uid: 'boss', token: Object.assign({ companyId: 'co', role: 'company_admin' }, over) } });
    const put = (ids, more) => PN.setPhotoOrder(Object.assign(who(), { data: Object.assign({ leadId: 'L1', jobId: 'j1', ids }, more) })).then(() => '', (e) => e.code + ' ' + e.message);
    const look = (body) => PW.post(PORTAL.getHomeownerPortalView, Object.assign({ token: 'tok' + 'a'.repeat(28) }, body)).then((r) => r.body);
    fresh(); await lib.sync(deps, 'L1', W.docs['leads/L1']);
    ok('fixture: 1 to 4 by upload time', ['q1', 'q2', 'q3', 'q4'].map((id) => row(id).s).join() === '1,2,3,4');
    await patch('q2', { sharedWithHomeowner: false });
    const said = await put(['q4', 'q1', 'q3']);
    ok('the shared photos take the chosen order, 1 to 3, with no gap from a number nobody saw', said === '' && ['q4', 'q1', 'q3'].map((id) => row(id).s).join() === '1,2,3' && !row('q2').s && set().nextShared === 4, said + JSON.stringify(set().photos));
    const log = PW.under('leads/L1/photoSets/j1/changes/').map((k) => W.docs[k]).find((c) => c.by === 'boss');
    ok('and who set it, and what it is, is kept', !!log && log.changes.map((c) => c.id + c.s).join() === 'q41,q12,q33');
    ok('internal numbers don’t move', ['q1', 'q2', 'q3', 'q4', 'q5'].map((id) => row(id).n).join() === '1,2,3,4,5');
    ok('a list that isn’t the shared photos exactly is refused', /changed while/.test(await put(['q4', 'q1'])) && /changed while/.test(await put(['q4', 'q1', 'q5'])) && /invalid-argument/.test(await put(['q4', 'q4', 'q1'])));
    ok('our own look at the page fixes nothing', (await look({ viewer: 'staff.co.boss' })).photos.map((p) => p.id).join() === 'q4,q1,q3' && !set().usedAt);
    ok('so the order can still be changed', (await put(['q1', 'q3', 'q4'])) === '');
    ok('the customer opens their page', (await look()).photos.map((p) => p.id + p.n).join() === 'q11,q32,q43' && !!set().usedAt);
    ok('and from then on the numbers stay', /fixed/.test(await put(['q4', 'q3', 'q1'])) && row('q1').s === 1);
    await patch('q5', { sharedWithHomeowner: true });
    ok('a photo shared later takes the next number', row('q5').s === 4);

    fresh();
    const out = await print(report(['q1', 'q2']));
    ok('a paper that is only being made fixes nothing', !set().usedAt);
    await put(['q4', 'q3', 'q2', 'q1']);
    const o = { leadId: 'L1', shelf: out.shelf, nums: out.nums, kind: 'insurance_report', path: 'x.pdf', uid: 'boss' };
    ok('a paper made from the old order is never handed over', (await lib.recordPaper(deps, o)) === false && !PW.under('leads/L1/photoPapers/').length);
    const next = await print(report(['q1', 'q2']));
    ok('a paper that is recorded fixes the numbers', (await lib.recordPaper(deps, Object.assign(o, { shelf: next.shelf }))) === true && /fixed/.test(await put(['q1', 'q2', 'q3', 'q4'])));

    fresh();
    const asWho = (t, uid) => PN.setPhotoOrder({ auth: { uid: uid || 'x', token: t }, data: { leadId: 'L1', jobId: 'j1', ids: ['q1', 'q2', 'q3', 'q4'] } }).then(() => 'ok', (e) => e.code);
    ok('another company, a viewer and nobody are refused', (await asWho({ companyId: 'rival', role: 'company_admin' })) === 'permission-denied' && (await PN.setPhotoOrder({ data: {} }).catch((e) => e.code)) === 'unauthenticated' && (await asWho({ companyId: 'co', role: 'viewer' }, 'boss')) === 'permission-denied');
    W.docs['feature_flags/_default'] = {};
    ok('and with the switch off there is nothing to order', /switched off/.test(await put(['q1', 'q2', 'q3', 'q4'])) && !set());

    // The list somebody pastes, such as rows copied from a spreadsheet.
    const P = [{ id: 'a', filename: 'DJI_0001.JPG', n: 11 }, { id: 'b', filename: 'DJI_0002.JPG', n: 12 }, { id: 'c', filename: 'image.jpg', n: 13 }, { id: 'd', filename: 'image.jpg', n: 14 }];
    const a = L.readList('number,file,caption\n1,dji_0002.jpg,"Ridge, finished"\n2,DJI_0001,North\n3,Internal 14\n4,Internal #13\n', P);
    ok('file names, with or without the ending, and internal numbers are read; the headings are passed over', a.ids.join() === 'b,a,d,c' && !a.bad.length && !a.missing.length, JSON.stringify(a));
    const b = L.readList('DJI_0002.JPG\nnope.jpg\nDJI_0002.JPG\nimage.jpg', P);
    ok('a line that names no photo, one twice, or two photos at once is pointed out', b.bad.map((x) => x.line + x.why).join() === '2unknown,3twice,4two' && b.missing.map((p) => p.id).join() === 'a,c,d', JSON.stringify(b));
    ok('a shared number in the first column is not taken for a photo', L.readList('11,DJI_0002.JPG', P).ids.join() === 'b');
  }

  console.log('\n4c. Two jobs for one customer');
  {
    const shot = (id, i, jobId) => ({ ['photos/' + id]: photo(id, Object.assign({ createdAt: PW.Timestamp.fromMillis(T0 + i * 1000), sharedWithHomeowner: true, homeownerCaption: 'Says ' + id }, jobId ? { jobId } : {})) });
    const two = () => world(true, Object.assign({ 'leads/L1/jobs/j1': { title: 'Roof' }, 'leads/L1/jobs/j2': { title: 'Gutters' } }, shot('r1', 1), shot('r2', 2, 'j1'), shot('g1', 3, 'j2'), shot('g2', 4, 'j2')));
    two(); W.docs['leads/L1'].activeJobId = 'j1';
    let v = await page();
    ok('each job counts from 1', row('r1').s === 1 && row('r2').s === 2 && row('g1', 'L1', 'j2').s === 1 && row('g2', 'L1', 'j2').n === 2, JSON.stringify(sets()));
    ok('the customer page names the jobs, the current one first, and says which photo is whose', v.photoJobs.join() === 'Roof,Gutters' && v.photos.map((p) => p.id + p.j + p.n).join() === 'r101,r202,g111,g212', JSON.stringify(v.photos.map((p) => [p.id, p.j, p.n])));
    const g = await print(report(['g2', 'g1'], 'adjuster'));
    ok('a report is for the job its photos are on, and counts that job’s set', g.nums.join() === '1,2' && g.shelf.jobId === 'j2' && g.payload.sharedSet.line === 'All 2 photos in the shared set.');
    const e = await print(report(['r1', 'g1'])).catch((x) => x);
    ok('a report with photos from two jobs is refused in plain words', e.code === 'failed-precondition' && /two jobs/.test(e.message) && e.details.photoSet === true, e && e.message);
    await lib.recordPaper(deps, { leadId: 'L1', shelf: g.shelf, nums: g.nums, kind: 'insurance_report', path: 'g.pdf', uid: 'boss' });
    const papers = () => PW.under('leads/L1/photoPapers/').map((k) => W.docs[k]);
    await save('r3', photo('r3', { jobId: 'j1', sharedWithHomeowner: true }));
    ok('a photo shared on the other job doesn’t make this job’s paper out of date', L.outOfDate(papers(), sets()).length === 0);
    await save('g3', photo('g3', { jobId: 'j2', sharedWithHomeowner: true }));
    ok('one shared on its own job does', L.outOfDate(papers(), sets()).length === 1);
    W.docs['leads/L1'].activeJobId = 'j2';
    await patch('r1', { phase: 'After' }); await lib.sync(deps, 'L1', W.docs['leads/L1']);
    ok('when the current job changes, a photo with no job written on it stays where it is numbered', row('r1').s === 1 && !row('r1').gone && !row('r1', 'L1', 'j2').n);
    await patch('r2', { jobId: 'j2' });
    ok('a photo moved to the other job is numbered there, and its old number is left empty', row('r2').gone === true && row('r2', 'L1', 'j2').s === 4 && row('r1').s === 1);
    await save('z1', photo('z1', { jobId: 'someone-elses-job' }));
    ok('a job id this customer doesn’t have is not believed', !sets()['someone-elses-job'] && row('z1', 'L1', 'j2').n > 0);

    // Two customers merged into one: the copied job brings its numbers with it.
    const M = require(fnPath('customer-merge-logic.js')), map = { j1: M.copiedJobId('L9', 'j1') };
    ok('a merged customer’s sets keep their numbers, under the copied job', M.SUB_COLLECTIONS.includes('photoSets') && M.SUB_COLLECTIONS.includes('photoPapers') && M.copiedDocId('L9', 'j1', { j1: true }, 'photoSets', map) === map.j1 && M.copiedDocId('L9', 'j1', {}, 'photoSets', map) === map.j1 && M.copiedDocId('L9', 'x', {}, 'notes', map) === 'x');
    const old = JSON.parse(JSON.stringify(set('L1', 'j2')));
    world(true, { ['leads/L1/photoSets/' + map.j1]: old, ['leads/L1/jobs/' + map.j1]: { title: 'Gutters' }, 'photos/g1': photo('g1', { sharedWithHomeowner: true }) });
    await lib.sync(deps, 'L1', W.docs['leads/L1']);
    ok('and a photo that came along keeps its number there', row('g1', 'L1', map.j1).s === 1 && !set(), JSON.stringify(sets()));
  }

  console.log('\n4d. Captions, long packets, the supplement packet');
  {
    const long = 'The back slope after the new shingles went on. ' + 'Every plane was walked and photographed from the ridge down. '.repeat(4).trim();
    world(true, { 'photos/c1': photo('c1', { sharedWithHomeowner: true, description: long }), 'photos/c2': photo('c2', { sharedWithHomeowner: true, description: 'Mine', homeownerCaption: 'Theirs', createdAt: PW.Timestamp.fromMillis(T0 + 1) }), 'photos/c3': photo('c3', { sharedWithHomeowner: true, description: 'New ridge. It matches the old one.', createdAt: PW.Timestamp.fromMillis(T0 + 2) }) });
    const v = await page();
    ok('the customer page carries the photo’s whole caption', long.length > 280 && v.photos[0].caption === long && v.photos[1].caption === 'Theirs', v.photos[0].caption);
    ok('through the same claim wording rules as the reports', v.photos[2].caption === 'New ridge.', v.photos[2].caption);
    W.docs['feature_flags/_default'] = {};
    ok('off: only the caption written for the homeowner, as before', (await page()).photos.map((p) => p.caption).sort().join() === ',,Theirs');

    const w = PKW.world(), lead1 = w.docs.get('leads/lead1'), ids = Array.from({ length: 41 }, (_, i) => 'm' + i);
    PW.reset(Object.assign({}, Object.fromEntries(w.docs), { 'feature_flags/_default': { photoNumbers: true } }, ...ids.map((id, i) => ({ ['photos/' + id]: photo(id, { leadId: 'lead1', companyId: lead1.companyId, userId: lead1.userId, createdAt: PW.Timestamp.fromMillis(T0 + i), sharedWithHomeowner: true, description: i ? 'Photo of ' + id : long }) }))));
    const r = PKW.rep(PKW.NBD), ctx = { db: DB, uid: r.uid, token: r.token, companyId: PKW.NBD, company: { isNbd: true, footerName: 'Sample Roofing LLC' }, bucketName: B, mayOpen: async () => true, HttpsError: PW.HttpsError, nowMs: Date.now(), sharedOn: async () => true, shelf: (id, l, job) => lib.shelf(deps, id, l, job), held: lib.held };
    const send = (list) => PACKET.prepare(PKW.ask('lead1', { photos: list.map((id) => ({ id, url: variant(id, 1600), phase: 'after', caption: 'cut short' })) }), ctx).then((x) => ({ p: x.parts.find((y) => y.key === 'photoReport').payload, facts: x.facts }));
    const all = await send(ids), some = await send(ids.slice(0, 30));
    ok('the packet prints all 41 shared photos, not the first 24', all.p.count === 41 && all.facts.maxPhotos === 500 && all.p.sharedSet.line === 'All 41 photos in the shared set.', all.p.count);
    ok('with the whole caption kept on the photo, not what the browser sent', all.p.sections[0].photos[0].caption === long && all.p.sections[0].photos[1].caption === 'Photo of m1', all.p.sections[0].photos[0].caption);
    ok('and says which ones it has when it has some', some.p.sharedSet.line === 'Shared photos 1 to 30 of 41.');

    const PAPER = require(fnPath('job-paper-pdf.js'));
    world(true, { 'photos/s1': photo('s1', { sharedWithHomeowner: true }), 'photos/s2': photo('s2', { createdAt: PW.Timestamp.fromMillis(T0 + 1) }), 'photos/s3': photo('s3', { sharedWithHomeowner: true, createdAt: PW.Timestamp.fromMillis(T0 + 2) }), 'photos/s4': photo('s4', { sharedWithHomeowner: true, createdAt: PW.Timestamp.fromMillis(T0 + 3) }),
      'supplements/sup': { leadId: 'L1', companyId: 'co', userId: 'boss', version: 1, addedItems: [{ name: 'Drip edge', quantity: 10, unit: 'LF', kind: 'missed', lineTotal: 50, photos: ['s4', 's2'] }, { name: 'Ice and water', quantity: 1, unit: 'SQ', kind: 'found', lineTotal: 50, photos: ['s3'] }], modifiedItems: [] } });
    const sctx = (sh) => ({ db: DB, uid: 'boss', token: { companyId: 'co', role: 'company_admin' }, companyId: 'co', company: { isNbd: false, footerName: 'Sample Roofing LLC' }, bucket: Object.assign({}, PW.bucket, { name: B }), HttpsError: PW.HttpsError, mayOpen: async () => true, flagOn: async () => true, reencode: async () => Buffer.from('x'), shelf: sh });
    const sup = await PAPER.prepare('supplement', { leadId: 'L1', supplementId: 'sup' }, sctx((id, l, pick) => lib.shelf(deps, id, l, pick)));
    ok('the supplement packet shows the shared photos only, under their shared numbers', sup.payload.photos.map((p) => p.n).join() === '2,3' && sup.payload.photosTitle === 'Selected project photos' && sup.payload.sharedSet.line === 'Shared photos 2 and 3 of 3.' && sup.photoSet.nums.join() === '2,3', JSON.stringify(sup.payload.sharedSet));
    ok('its lines and its log point at the same numbers', sup.payload.added.map((x) => x.seePhotos).join() === 'See photo 3.,See photo 2.' && sup.payload.photoLog.rows.map((x) => x.n).join() === '2,3', JSON.stringify(sup.payload.added.map((x) => x.seePhotos)));
    ok('and the rep is told what was left out', sup.notes.some((n) => /isn’t in this job’s shared photos/.test(n)), sup.notes.join('|'));
    const was = await PAPER.prepare('supplement', { leadId: 'L1', supplementId: 'sup' }, sctx(async () => null));
    ok('off: the supplement packet is what it was', was.payload.photos.map((p) => p.n).join() === '1,2,3' && was.payload.photosTitle === 'Photos' && was.payload.sharedSet === null && !('photoSet' in was));
  }

  console.log('\n5. The switch');
  {
    world(false, { 'photos/p1': photo('p1', { sharedWithHomeowner: true, createdAt: PW.Timestamp.fromMillis(T0) }), 'photos/p2': photo('p2', { sharedWithHomeowner: true, createdAt: PW.Timestamp.fromMillis(T0 + HOUR) }) });
    await patch('p1', { phase: 'After' });
    await save('p3', photo('p3'));
    const v = await page();
    ok('off: nothing is written', !PW.under('leads/L1/').length, PW.under('leads/L1/').join());
    ok('off: the customer page is newest first with no numbers', v.photos.map((p) => p.id).join() === 'p2,p1' && v.photos.every((p) => !('n' in p)));
    ok('off: a report prints as it was sent', (await print(report(['p3']))) === null && (await PDF._holdToSharedSet({}, report(['p3']), rep, 'co')) === null);
    const many = Object.assign({}, ...Array.from({ length: 60 }, (_, i) => ({ ['photos/m' + i]: photo('m' + i, { sharedWithHomeowner: true, createdAt: PW.Timestamp.fromMillis(T0 + i * 1000) }) })));
    world(false, many);
    const offCount = (await page()).photos.length;
    world(true, many);
    const all = (await page()).photos.map((p) => p.n);
    ok('60 shared photos: the page shows 50 while it is off, and all 60 in number order once it is on', offCount === 50 && all.length === 60 && all.every((n, i) => n === i + 1), offCount + ' ' + all.length);
    world(false);
    ok('off is what it ships as', require(fnPath('flags-registry.js')).FIRESTORE_FLAGS.some((f) => f.name === 'photoNumbers' && f.default === false && f.dark === true));
    await DB.doc('feature_flags/boss').set({ photoNumbers: true });
    ok('it can be on for one company only', (await lib.isOn(deps, { companyId: 'co' })) === true && (await lib.isOn(deps, { companyId: 'rival' })) === false);
    let e = null; try { await PDF._holdToSharedSet({}, report(['p1']), rep, 'co'); } catch (x) { e = x; }
    ok('on: a page left open from before is asked to reload, and prints nothing', e && e.code === 'failed-precondition' && /Reload the page/.test(e.message));
  }

  console.log('\n6. Numbering the photos already there');
  {
    world(false, Object.assign({ 'leads/L2': { companyId: 'rival', userId: 'rival' }, 'photos/r1': photo('r1', { leadId: 'L2', companyId: 'rival', userId: 'rival' }) }, ...[1, 2, 3].map((i) => ({ ['photos/p' + i]: photo('p' + i, { createdAt: PW.Timestamp.fromMillis(T0 - i * HOUR), sharedWithHomeowner: i !== 2 }) }))));
    // The world's startAfter has no cursor, so one page is read and then an empty one.
    let pages = 0;
    const db = Object.assign({}, DB, { collection: (c) => (c !== 'leads' ? DB.collection(c) : Object.assign({}, DB.collection(c), { orderBy: () => { const q = { limit: () => q, startAfter: () => q, get: async () => (pages++ ? { empty: true, docs: [] } : DB.collection('leads').get()) }; return q; } })) });
    const lines = [], go = (o) => { pages = 0; return BACKFILL.run(Object.assign({ db, lib, log: (s) => lines.push(s) }, o)); };
    const before = JSON.stringify(W.docs), dry = await go({});
    ok('a dry run writes nothing and says what would change', JSON.stringify(W.docs) === before && dry.toNumber === 4 && dry.toShare === 2 && dry.changed === 2, JSON.stringify(dry));
    ok('it prints no file name, address or customer name', !/DJI|Example|ZZ/.test(lines.join('\n')));
    const one = await go({ apply: true, company: 'co' });
    ok('one company can be done alone', one.toNumber === 3 && row('p3').n === 1 && row('p2').n === 2 && row('p1').n === 3 && row('p3').s === 1 && row('p1').s === 2 && !set('L2'), JSON.stringify(set()));
    const after = JSON.stringify(W.docs), twice = await go({ apply: true, company: 'co' });
    ok('a second run changes nothing', JSON.stringify(W.docs) === after && twice.changed === 0);
    ok('the script refuses to write without both words', /if \(apply && !args\.includes\('--yes'\)\)/.test(read('scripts/backfill-photo-numbers.js')));
  }

  console.log('\n7. The Photos tab');
  {
    const el = () => ({ style: {}, dataset: {}, className: '', children: [], set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h || ''; }, textContent: '', addEventListener() {}, setAttribute() {}, getAttribute: () => '', querySelector: () => null, insertBefore() {}, appendChild() {}, parentNode: { insertBefore() {} } });
    const els = { photosByPhase: el(), lightbox: el(), lightboxImg: el(), pnQ: el(), pnSay: el(), pnOrder: el(), pnOld: el() }, said = [], asked = [], batches = [];
    const list = [{ id: 'x1', filename: 'DJI_0412.JPG', url: 'u1', sharedWithHomeowner: true }, { id: 'x2', filename: 'IMG_9.HEIC', url: 'u2' }, { id: 'x3', filename: '<b>.jpg', url: 'u3', source: 'homeowner', sharedWithHomeowner: true }];
    let answer = true, snapCb = null;
    const win = { NBDFlags: { enabled: (f) => f === 'photoNumbers' }, _customerId: 'L1', db: {}, _allPhotos: list, _photoById: new Map(list.map((p) => [p.id, p])), __NBD_CALL_REGISTRY: { redrawPhotos() {} }, showToast: (m) => said.push(m), nbdConfirm: async (m) => { asked.push(m); return answer; },
      doc: (_, ...a) => a.join('/'), collection: (_, ...a) => a.join('/'), serverTimestamp: () => 'now', onSnapshot: (r, cb) => { snapCb = cb; return () => {}; },
      getDocs: async () => ({ docs: [{ id: 'P1', data: () => ({ title: 'Insurance photo report', jobId: 'j1', nums: [7], set: [7], at: 5, kind: 'insurance_report' }) }] }),
      writeBatch: () => { const ops = []; return { update: (r, v) => ops.push([r, v]), commit: async () => { batches.push(ops); } }; } };
    const ctx = vm.createContext(Object.assign(win, { window: win, console, Promise, Map, Object, Date, MutationObserver: class { observe() {} }, document: { getElementById: (id) => els[id] || null, createElement: el, querySelector: () => null } }));
    vm.runInContext(read('docs/pro/js/photo-numbers-logic.js'), ctx);
    vm.runInContext(read('docs/pro/js/photo-numbers.js'), ctx);
    await PW.flush();
    const N = win.NBDPhotoNumbers;
    const j1 = { v: 1, photos: { x1: { n: 57, s: 7, on: true }, x2: { n: 58 }, x3: { n: 59 } } };
    snapCb({ docs: [{ id: 'j1', data: () => j1 }] });
    ok('one job: no job name anywhere', !/job/i.test(N.badges(list[0]).replace(/title="[^"]*"/, '')) && N._st.jobs === 1);
    ok('a shared photo shows both numbers', /Internal #57/.test(N.badges(list[0])) && />Shared #7</.test(N.badges(list[0])));
    ok('a photo not shared shows its internal number and a Share button', /Internal #58/.test(N.badges(list[1])) && />Share</.test(N.badges(list[1])));
    ok('the full-size view names the photo, its numbers and its file', N.label(list[0]) === 'Internal #57 · Shared #7 · DJI_0412.JPG');
    ok('a file name can’t write to the page', !N.badges(Object.assign({}, list[2], { id: '"><img>' })).includes('"><img>'));
    N._st.q = '58'; ok('search by number', N.filter(list).map((p) => p.id).join() === 'x2');
    N._st.q = 'dji'; ok('search by file name', N.filter(list).map((p) => p.id).join() === 'x1'); N._st.q = '';
    await N.share(['x2', 'x3'], true);
    ok('sharing writes one batch, and a homeowner’s photo joins the set by its own mark', batches.length === 1 && batches[0].length === 2 && batches[0][0][1].sharedWithHomeowner === true && batches[0][1][1].sharedSet === true && !('sharedWithHomeowner' in batches[0][1][1]));
    answer = false; await N.share(['x1'], false);
    ok('taking one back says how many papers already show it, and stops on no', /1 paper you already made shows it/.test(asked[0]) && batches.length === 1, asked[0]);
    answer = true; list[1].sharedWithHomeowner = false;
    const got = await N.forReport(list, [list[0], list[1]], false);
    ok('a report asked for with a photo that isn’t shared offers to share it first, so there is no second set', /isn’t shared yet/.test(asked[1]) && got.length === 2 && list[1].sharedWithHomeowner === true, asked[1]);
    answer = false; list[1].sharedWithHomeowner = false;
    ok('and makes nothing on no', (await N.forReport(list, [list[1]], false)) === null);
    said.length = 0;
    ok('with nothing shared, a report never offers to share every photo there is', (await N.forReport([{ id: 'q', sharedWithHomeowner: false }], null, false)) === null && /No photos are shared/.test(said[0]) && asked.length === 3, asked.length);
    ok('the automatic report only ever takes what is shared', (await N.forReport(list, null, true)).every((p) => win.NBDPhotoNumbersLogic.isShared(p)));
    ok('it offers the order while nobody outside has seen the numbers', !/pn-order/.test(els.pnOrder.innerHTML));
    snapCb({ docs: [{ id: 'j1', data: () => ({ v: 1, photos: { x1: { n: 57, s: 1, on: true }, x2: { n: 58, s: 2, on: true } } }) }, { id: 'j2', data: () => ({ v: 1, usedAt: 5, photos: { x3: { n: 1, s: 1, on: true } } }) }] });
    ok('two shared, not seen: it offers to set the order, for that job', /data-pn-order="j1"/.test(els.pnOrder.innerHTML) && !/j2/.test(els.pnOrder.innerHTML), els.pnOrder.innerHTML);
    ok('two jobs: the job is named with each number, and each is counted', /Current job: Internal #57/.test(N.badges(list[0])) && /Other job: Internal #1</.test(N.badges(list[2])) && /Current job: 2 of 2 photos shared\. Other job: 1 of 1 photo shared\./.test(els.pnSay.textContent), els.pnSay.textContent);
    said.length = 0;
    ok('a report can’t mix two jobs', (await N.forReport(list, [list[0], list[2]], false)) === null && /two jobs/.test(said[0]));
    snapCb({ docs: [{ id: 'j1', data: () => ({ v: 2, usedAt: 9, photos: { x1: { n: 57, s: 1, on: true }, x2: { n: 58, s: 2, on: true }, x3: { n: 59 } } }) }] });
    ok('once somebody outside has seen them, it doesn’t', els.pnOrder.innerHTML === '');
    const LL = win.NBDPhotoNumbersLogic, three = [{ id: 'a', filename: 'a.jpg', n: 1 }, { id: 'b', filename: 'b.jpg', n: 2 }, { id: 'c', filename: 'c.jpg', n: 3 }], say = (t) => N._listTrouble(LL.readList(t, three), 3);
    ok('a pasted list is used only when it names every shared photo once, and what is wrong is said by line', say('a.jpg\nc.jpg\nb.jpg') === '' && /None of those lines/.test(say('x\ny')) && /^Line 2 doesn’t name/.test(say('a.jpg\nq.jpg\nb.jpg\nc.jpg')) && /2 of the 3 shared photos\. Not on it: c\.jpg\./.test(say('a.jpg\nb.jpg')) && /Line 4 repeats/.test(say('a.jpg\nb.jpg\nc.jpg\na.jpg')), say('a.jpg\nb.jpg'));
    const rp = read('docs/pro/js/photo-report.js');
    ok('with numbers on, the browser’s own copy of the report never stands in for the server’s', /if \(\(PN \|\| \(e && e\.details && e\.details\.photoSet\)\) && !auto\) \{[\s\S]{0,420}return;/.test(rp));
    ok('nothing loads while the switch is off', /if \(window\.NBDFlags\?\.enabled\('photoNumbers'\)\)/.test(read('docs/pro/js/production.js')) && !/photo-numbers/.test(read('docs/pro/customer.html')) && !/photo-numbers/.test(read('docs/pro/portal.html')));
  }
  done();
})().catch((e) => { console.error(e); process.exit(1); });
