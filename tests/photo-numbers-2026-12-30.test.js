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
const set = (lead) => W.docs[`leads/${lead || 'L1'}/photoSets/${lead || 'L1'}`] || null;
const row = (id, lead) => ((set(lead) || {}).photos || {})[id] || {};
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
    ok('a paper with all of it says so', L.paperLine([1, 2], [1, 2]).line === 'All 2 shared photos.' && L.paperLine([1], [1]).line === 'The one shared photo.');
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
    const log = PW.under('leads/L1/photoSets/L1/changes/').map((k) => W.docs[k]);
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
      shelf: (id, l) => lib.shelf(deps, id, l), held: lib.held };
    const pk = await PACKET.prepare(PKW.ask('lead1', { photos: [0, 1, 2].map((i) => ({ id: 'k' + i, url: variant('k' + i, 1600), phase: 'after', caption: '' })) }), ctx);
    const ph = pk.parts.find((x) => x.key === 'photoReport').payload;
    ok('the packet prints the shared photos only, with their shared numbers', ph.sections[0].photos.map((p) => p.n).join() === '1,2' && ph.nums.join() === '1,2' && ph.sharedSet.line === 'All 2 shared photos.' && ph.summary.headline === 'Selected project photos', JSON.stringify(ph.nums));
    const off = await PACKET.prepare(PKW.ask('lead1', { photos: PKW.photos(3) }), Object.assign({}, ctx, { shelf: async () => null }));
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
    ok('right after it is made, no paper is out of date', L.outOfDate(papers(), set(), 'L1').length === 0);
    await patch('p3', { sharedWithHomeowner: true });
    let old = L.outOfDate(papers(), set(), 'L1');
    ok('one more photo shared, and the paper that went out before it is listed with who has it', old.length === 1 && old[0].added.join() === '3' && old[0].emailedTo.join() === 'adjuster@example.com' && old[0].title === 'Insurance photo report', JSON.stringify(old));
    await patch('p2', { sharedWithHomeowner: false });
    old = L.outOfDate(papers(), set(), 'L1');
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
    const merged = L.outOfDate([{ id: 'x', setOf: 'L9', nums: [1], set: [1], at: 1 }], set(), 'L1');
    ok('a paper from a merged record says its numbers are not the ones used now', merged.length === 1 && merged[0].renumbered === true);

    await save('h1', photo('h1', { source: 'homeowner', sharedWithHomeowner: true }));
    ok('a photo the homeowner sent has an internal number and is not in the shared set', row('h1').n > 0 && !row('h1').s);
    ok('it is on their own page, after the numbered ones, with no number', (await page()).photos.slice(-1)[0].n === undefined);
    ok('and it can’t go on a paper', !(await lib.shelf(deps, 'L1', W.docs['leads/L1'])).find({ id: 'h1' }));
    await patch('h1', { sharedSet: true });
    ok('until someone here shares it', row('h1').on === true && L.sharePatch({ source: 'homeowner' }, true).sharedSet === true && !('sharedWithHomeowner' in L.sharePatch({ source: 'homeowner' }, false)));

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
    const els = { photosByPhase: el(), lightbox: el(), lightboxImg: el(), pnQ: el(), pnSay: el(), pnOld: el() }, said = [], asked = [], batches = [];
    const list = [{ id: 'x1', filename: 'DJI_0412.JPG', url: 'u1', sharedWithHomeowner: true }, { id: 'x2', filename: 'IMG_9.HEIC', url: 'u2' }, { id: 'x3', filename: '<b>.jpg', url: 'u3', source: 'homeowner', sharedWithHomeowner: true }];
    let answer = true, snapCb = null;
    const win = { NBDFlags: { enabled: (f) => f === 'photoNumbers' }, _customerId: 'L1', db: {}, _allPhotos: list, _photoById: new Map(list.map((p) => [p.id, p])), __NBD_CALL_REGISTRY: { redrawPhotos() {} }, showToast: (m) => said.push(m), nbdConfirm: async (m) => { asked.push(m); return answer; },
      doc: (_, ...a) => a.join('/'), collection: (_, ...a) => a.join('/'), serverTimestamp: () => 'now', onSnapshot: (r, cb) => { snapCb = cb; return () => {}; },
      getDocs: async () => ({ docs: [{ id: 'P1', data: () => ({ title: 'Insurance photo report', setOf: 'L1', nums: [7], set: [7], at: 5, kind: 'insurance_report' }) }] }),
      writeBatch: () => { const ops = []; return { update: (r, v) => ops.push([r, v]), commit: async () => { batches.push(ops); } }; } };
    const ctx = vm.createContext(Object.assign(win, { window: win, console, Promise, Map, Object, Date, MutationObserver: class { observe() {} }, document: { getElementById: (id) => els[id] || null, createElement: el, querySelector: () => null } }));
    vm.runInContext(read('docs/pro/js/photo-numbers-logic.js'), ctx);
    vm.runInContext(read('docs/pro/js/photo-numbers.js'), ctx);
    await PW.flush();
    const N = win.NBDPhotoNumbers;
    snapCb({ exists: () => true, data: () => ({ v: 1, photos: { x1: { n: 57, s: 7, on: true }, x2: { n: 58 }, x3: { n: 59 } } }) });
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
    const rp = read('docs/pro/js/photo-report.js');
    ok('with numbers on, the browser’s own copy of the report never stands in for the server’s', /if \(\(PN \|\| \(e && e\.details && e\.details\.photoSet\)\) && !auto\) \{[\s\S]{0,420}return;/.test(rp));
    ok('nothing loads while the switch is off', /if \(window\.NBDFlags\?\.enabled\('photoNumbers'\)\)/.test(read('docs/pro/js/production.js')) && !/photo-numbers/.test(read('docs/pro/customer.html')) && !/photo-numbers/.test(read('docs/pro/portal.html')));
  }
  done();
})().catch((e) => { console.error(e); process.exit(1); });
