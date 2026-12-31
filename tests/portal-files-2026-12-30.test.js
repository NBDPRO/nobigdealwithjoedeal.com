/**
 * tests/portal-files-2026-12-30.test.js — every photo and file a customer
 * opens (J-127 item 5, J-128 C6). The real page view, estimate view, file
 * route and image pipeline over tests/helpers/portal-world.js.
 *
 * The re-encoder is a stand-in here (it marks what it was given); the real one
 * is driven with real sharp by deal-packet-2026-10-04.test.js.
 *
 * Run: node tests/portal-files-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const PW = require('./helpers/portal-world');
const { W, Timestamp, post, counter } = PW;
PW.FILE_STUBS[PW.fnPath('photo-reencode.js')] = { reencodePhoto: async (b, f, o) => {
  if (String(b).startsWith('HEIC')) throw new Error('unsupported');
  return Buffer.from('CLEAN' + o.maxEdge);
} };
const PORTAL = require(PW.fnPath('portal.js'));
const PF = require(PW.fnPath('portal-files.js'));
const PIPE = require(PW.fnPath('image-pipeline.js'));
const { effectiveHeader } = require('./lib/hosting-headers');
const t = counter(); const ok = t.ok;

const DAY = 86400000, LEAD = 'lead-1', REP = 'rep1', CO = 'co1', TOK = 'REALTOKEN0000000000000AB', B = PW.bucket.name;
const ts = (d) => Timestamp.fromMillis(Date.now() + d);
const own = { leadId: LEAD, userId: REP, companyId: CO };
const dl = (p, tok) => `https://firebasestorage.googleapis.com/v0/b/${B}/o/${encodeURIComponent(p)}?alt=media&token=${tok}`;
const put = (p, body, type, tok) => { W.objects[p] = { body: Buffer.from(body), meta: { contentType: type, metadata: tok ? { firebaseStorageDownloadTokens: tok } : {} } }; };
const get = async (p, h) => { const r = await PW.get(PF.getPortalFile, p, h ? { headers: h } : {}); return r; };
const text = (r) => String(r.bytes());

function world(more) {
  PW.reset(Object.assign({
    [`leads/${LEAD}`]: { userId: REP, companyId: CO, firstName: 'Zed', stage: 'invoiced', address: '1 Test St' },
    [`users/${REP}`]: { displayName: 'Joe Rep' },
    [`portal_tokens/${TOK}`]: { leadId: LEAD, ownerUid: REP, companyId: CO, expiresAt: ts(20 * DAY), uses: 0, maxUses: 100 },
    'photos/p1': Object.assign({ sharedWithHomeowner: true, storagePath: `photos/${REP}/${LEAD}/a.jpg`, url: dl(`photos/${REP}/${LEAD}/a.jpg`, 'tka'), phase: 'Before', location: 'Front', createdAt: ts(-DAY) }, own),
    'photos/p2': Object.assign({ sharedWithHomeowner: true, storagePath: `photos/${REP}/${LEAD}/b.jpg`, url: dl(`photos/${REP}/${LEAD}/b.jpg`, 'tkb'), urls: { full: dl('v', 'x') }, phase: 'After', location: 'Front', createdAt: ts(-DAY) }, own),
    [`leads/${LEAD}/documents/d1`]: { name: 'permit.pdf', type: 'application/pdf', url: dl(`docs/${REP}/${LEAD}/1_permit.pdf`, 'tkd'), sharedWithHomeowner: true },
    'estimates/e1': Object.assign({ sharedWithHomeowner: true, grandTotal: 1000, photos: [{ id: 'p1', url: dl(`photos/${REP}/${LEAD}/a.jpg`, 'tka') }, { url: dl(`photos/${REP}/${LEAD}/old.jpg`, 'tko') }], createdAt: ts(-DAY) }, own),
    'esign_envelopes/v1': { leadId: LEAD, ownerUid: REP, companyId: CO, status: 'completed', title: 'Zed_Roofing_Agreement_v2', signedPath: `esign/${REP}/${LEAD}/v1/signed.pdf`, signedAt: ts(-DAY) },
  }, more || {}));
  put(`photos/${REP}/${LEAD}/a.jpg`, 'RAW-GPS', 'image/jpeg', 'tka');
  put(`photos/${REP}/${LEAD}/b.jpg`, 'RAW-GPS', 'image/jpeg', 'tkb');
  put(`photos/${REP}/${LEAD}/old.jpg`, 'RAW-GPS', 'image/jpeg', 'tko');
  for (const v of ['thumb', 'med', 'full']) put(`photos/${REP}/${LEAD}/_variants/b_${v}.webp`, 'COPY-' + v, 'image/webp', 'tv');
  put(`docs/${REP}/${LEAD}/1_permit.pdf`, 'PDF', 'application/pdf', 'tkd');
  put(`esign/${REP}/${LEAD}/v1/signed.pdf`, 'SIGNED', 'application/pdf');
  put('photos/victim/x.jpg', 'VICTIM', 'image/jpeg', 'secret');
}
const at = (s) => `/portal-file/${TOK}/${s}`;

(async () => {
  console.log('\n1. what the page is given');
  world();
  const v = (await post(PORTAL.getHomeownerPortalView, { token: TOK })).body;
  const all = JSON.stringify(v);
  ok('no Storage address anywhere in the page’s data', !/firebasestorage|storage\.googleapis|storage\.example|token=/.test(all), all.match(/.{40}(firebasestorage|storage\.)[^"]{0,60}/));
  ok('each photo has our three addresses, with or without a clean copy', v.photos.length === 2 && v.photos.every((p) => p.urls.thumb === at(`photo/${p.id}/t`) && p.url === at(`photo/${p.id}/f`)));
  ok('before / after too', v.photoPairs.length === 1 && v.photoPairs[0].before.urls.med === at('photo/p1/m') && v.photoPairs[0].after.url === at('photo/p2/f'), v.photoPairs);
  ok('documents and the signed agreement', v.documents.map((d) => d.url).sort().join() === [at('doc/d1'), at('paper/v1')].sort().join(), v.documents);
  const ev = (await post(PORTAL.getEstimateForView, { token: TOK, estimateId: 'e1' })).body;
  ok('the estimate page', ev.estimate.photos.map((p) => p.url).join() === at('est/e1/0/f') && !/firebasestorage/.test(JSON.stringify(ev)), ev.estimate && ev.estimate.photos);

  console.log('\n2. what the addresses serve');
  let r = await get(at('photo/p1/f'));
  ok('a photo with no clean copy is re-encoded, never the original', r.statusCode === 200 && text(r) === 'CLEAN1600' && r.headers['content-type'] === 'image/jpeg', [r.statusCode, text(r)]);
  r = await get(at('photo/p2/t'));
  ok('one with a clean copy sends that copy', text(r) === 'COPY-thumb' && r.headers['content-type'] === 'image/webp');
  r = await get(at('est/e1/0/m'));
  ok('an estimate photo, re-encoded', text(r) === 'CLEAN600', [r.statusCode, text(r)]);
  r = await get(at('est/e1/1/m'));
  ok('one with no photo record is not in the shared set: neither listed nor served', r.statusCode === 404, r.statusCode);
  world(); W.docs['photos/p1'].sharedWithHomeowner = false;
  const ev2 = (await post(PORTAL.getEstimateForView, { token: TOK, estimateId: 'e1' })).body;
  ok('a pick the rep did not share stays off the estimate, on the page and at its address', ev2.estimate.photos.length === 0 && (await get(at('est/e1/0/f'))).statusCode === 404, ev2.estimate.photos);
  world({ 'photos/p1': { leadId: 'lead-2', userId: REP, companyId: CO, sharedWithHomeowner: true, storagePath: `photos/${REP}/${LEAD}/a.jpg` } });
  ok('nor does another customer’s photo picked onto it', (await post(PORTAL.getEstimateForView, { token: TOK, estimateId: 'e1' })).body.estimate.photos.length === 0 && (await get(at('est/e1/0/f'))).statusCode === 404);
  world();
  r = await get(at('doc/d1'));
  ok('a PDF opens in the page, under its own name', text(r) === 'PDF' && r.headers['content-type'] === 'application/pdf' && /^inline; filename="permit\.pdf"$/.test(r.headers['content-disposition']), r.headers);
  r = await get(at('paper/v1'));
  ok('the signed agreement, without the file’s own name', text(r) === 'SIGNED' && /Signed agreement\.pdf/.test(r.headers['content-disposition']), r.headers['content-disposition']);
  ok('private, checked again before every use, no address passed on', r.headers['cache-control'] === 'private, no-cache' && r.headers['referrer-policy'] === 'no-referrer' && r.headers['x-content-type-options'] === 'nosniff');
  const again = await get(at('photo/p1/f'), { 'if-none-match': (await get(at('photo/p1/f'))).headers.etag });
  ok('an unchanged picture is a 304', again.statusCode === 304);
  world({ 'photos/p1': Object.assign({ sharedWithHomeowner: true, storagePath: `photos/${REP}/${LEAD}/a.jpg` }, own) });
  put(`photos/${REP}/${LEAD}/a.jpg`, 'HEIC-RAW', 'image/heic', 'tka');
  r = await get(at('photo/p1/f'));
  ok('one that can’t be converted is not sent at all', r.statusCode === 404 && !/HEIC/.test(text(r)));
  world(); put(`docs/${REP}/${LEAD}/1_permit.pdf`, '<script>1</script>', 'text/html', 'tkd');
  r = await get(at('doc/d1'));
  ok('an HTML upload is downloaded, never run as our page', /^attachment/.test(r.headers['content-disposition']) && r.headers['content-type'] === 'application/octet-stream' && /sandbox/.test(r.headers['content-security-policy']));

  console.log('\n3. it stops when sharing stops');
  const every = ['photo/p1/f', 'est/e1/0/f', 'doc/d1', 'paper/v1'];
  const codes = async () => { const out = []; for (const p of every) out.push((await get(at(p))).statusCode); return out.join(); };
  world(); ok('control: all four open', await codes() === '200,200,200,200', await codes());
  world(); W.docs[`portal_tokens/${TOK}`].revokedAt = ts(-1); ok('link turned off: none', await codes() === '404,404,404,404');
  world(); W.docs[`portal_tokens/${TOK}`].expiresAt = ts(-1); ok('link expired: none', await codes() === '404,404,404,404');
  world(); W.docs[`leads/${LEAD}`].deleted = true; ok('customer in the Trash: none', await codes() === '404,404,404,404');
  world(); W.docs['photos/p1'].sharedWithHomeowner = false; W.docs['estimates/e1'].customerHidden = true; W.docs[`leads/${LEAD}/documents/d1`].sharedWithHomeowner = false; W.docs['esign_envelopes/v1'].customerHidden = true;
  ok('photo unshared, estimate and papers hidden: none', await codes() === '404,404,404,404', await codes());
  const v2 = (await post(PORTAL.getHomeownerPortalView, { token: TOK })).body;
  ok('... and the page lists none of them', !v2.photos.some((p) => p.id === 'p1') && !v2.estimate && !v2.documents.length, v2.documents);

  console.log('\n4. it opens nothing else');
  world({
    'photos/other': { leadId: 'lead-2', userId: REP, companyId: CO, sharedWithHomeowner: true, storagePath: `photos/${REP}/${LEAD}/a.jpg` },
    'photos/rival': { leadId: LEAD, userId: 'rival', companyId: 'co2', sharedWithHomeowner: true, storagePath: 'photos/rival/x.jpg' },
    'photos/aimed': Object.assign({ sharedWithHomeowner: true, storagePath: 'photos/victim/x.jpg', url: dl('photos/victim/x.jpg', 'guess') }, own),
    'photos/dots': Object.assign({ sharedWithHomeowner: true, storagePath: `photos/${REP}/../victim/x.jpg` }, own),
    'photos/home': Object.assign({ sharedWithHomeowner: true, source: 'homeowner', path: 'photos/victim/x.jpg' }, own),
    [`leads/${LEAD}/documents/aimed`]: { name: 'x', url: dl('photos/victim/x.jpg', 'guess'), sharedWithHomeowner: true },
    [`leads/${LEAD}/documents/pdf`]: { name: 'x', source: 'nbd_invoice', pdfPath: 'documents/victim/lead-9/x.pdf', sharedWithHomeowner: true },
    [`leads/${LEAD}/documents/lien`]: { name: 'x', type: 'lien_waiver', url: dl(`docs/${REP}/${LEAD}/1_permit.pdf`, 'tkd'), sharedWithHomeowner: true },
    'esign_envelopes/draft': { leadId: LEAD, ownerUid: REP, companyId: CO, status: 'sent', signedPath: 'x/y.pdf' },
  });
  for (const [what, p] of [['another customer’s photo', 'photo/other/f'], ['another company’s photo', 'photo/rival/f'], ['a record aimed at someone else’s file', 'photo/aimed/f'], ['a path that climbs out', 'photo/dots/f'], ['a planted customer upload', 'photo/home/f'],
    ['a document aimed at someone else’s file', 'doc/aimed'], ['a filed PDF outside this customer', 'doc/pdf'], ['a kind of paper customers are never given', 'doc/lien'], ['an unsigned agreement', 'paper/draft'], ['a photo number the estimate doesn’t have', 'est/e1/9/f'], ['no such thing', 'photo/nope/f'], ['a size that isn’t one', 'photo/p1/x']]) {
    r = await get(at(p)); ok('404: ' + what, r.statusCode === 404 && !/VICTIM/.test(text(r)), [r.statusCode, text(r)]);
  }
  ok('404: a made-up link', (await get('/portal-file/NOTAREALTOKEN00000/photo/p1/f')).statusCode === 404);

  console.log('\n4b. a photo the customer sent themselves, before and after two customers are merged');
  // The merge re-points the record and leaves the file in the duplicate's folder (path-owner.js).
  const sent = (o) => Object.assign({ sharedWithHomeowner: true, source: 'homeowner', path: `homeowner-uploads/${REP}/${LEAD}/9.jpg` }, own, o);
  const trail = (dupId, keepId, companyId) => ({ dupId, keepId, companyId: companyId || CO });
  const home = async (photo, more) => {
    world(Object.assign({ 'photos/h': photo }, more || {}));
    for (const o of [`${REP}/${LEAD}`, `${REP}/dup-1`, `${REP}/dup-0`, `rep2/dup-1`, `rep2/${LEAD}`, 'rival/dup-1']) put(`homeowner-uploads/${o}/9.jpg`, 'RAW-GPS', 'image/jpeg');
    const x = await get(at('photo/h/f')); return [x.statusCode, x.statusCode === 200 ? text(x) : ''].join(' ').trim();
  };
  const T1 = { 'customer_merges/m1': trail('dup-1', LEAD) }, TEAM = { 'users/rep2': { companyId: CO }, 'users/rival': { companyId: 'co2' } };
  const from = (p) => ({ path: `homeowner-uploads/${p}/9.jpg`, mergedFromLeadId: 'dup-1' });
  ok('control: their own folder opens, re-encoded', await home(sent()) === '200 CLEAN1600', await home(sent()));
  ok('sent to the merged-away customer: still opens', await home(sent(from(REP + '/dup-1')), T1) === '200 CLEAN1600');
  ok('through two merges', await home(sent(from(REP + '/dup-0')), Object.assign({ 'customer_merges/m0': trail('dup-0', 'dup-1') }, T1)) === '200 CLEAN1600');
  ok('the other customer was another rep’s', await home(sent(Object.assign(from('rep2/dup-1'), { userId: 'rep2' })), Object.assign({}, T1, TEAM)) === '200 CLEAN1600');
  ok('sent after the merge on the old rep’s link: filed under the kept rep, stored under the link’s', await home(sent({ path: `homeowner-uploads/rep2/${LEAD}/9.jpg` }), TEAM) === '200 CLEAN1600');
  ok('404: the record says merged, the server’s trail does not', await home(sent(from(REP + '/dup-1'))) === '404');
  ok('404: merged into someone else', await home(sent(from(REP + '/dup-1')), { 'customer_merges/m1': trail('dup-1', 'lead-9') }) === '404');
  ok('404: merged in another company', await home(sent(from(REP + '/dup-1')), { 'customer_merges/m1': trail('dup-1', LEAD, 'co2') }) === '404');
  ok('404: the folder of somebody in another company', await home(sent(from('rival/dup-1')), Object.assign({}, T1, TEAM)) === '404');
  ok('404: a folder nobody can vouch for', await home(sent(from('rep2/dup-1')), T1) === '404');

  console.log('\n4c. a walkthrough video (flag jobClips)');
  const CLIP = 'AbCdEfGhJkLmNpQrStUv', DIR = `photos/${REP}/${LEAD}/clips/${CLIP}/`;
  const clip = (more) => Object.assign({ status: 'ready', customerVisible: true, companyId: CO, userId: REP, sharedBy: REP, durationSec: 60, createdAtMs: 1, uploadPath: DIR + 'original', playPath: DIR + 'play.mp4', customer: { videoPath: DIR + 'customer-1.mp4', posterPath: DIR + 'customer-1.jpg' } }, more || {});
  const film = (more, flag) => {
    world({ [`leads/${LEAD}/clips/${CLIP}`]: clip(more), [`feature_flags/${REP}`]: { jobClips: flag !== false } });
    W.docs[`leads/${LEAD}`].clipsShared = true;
    put(DIR + 'customer-1.jpg', 'RAW-GPS', 'image/jpeg');
  };
  const V = at(`clip/${CLIP}/v`), P = at(`clip/${CLIP}/p`);
  film();
  const cv = (await post(PORTAL.getHomeownerPortalView, { token: TOK })).body;
  ok('the page is given our two addresses, and no Storage one', cv.clips.length === 1 && cv.clips[0].url === V && cv.clips[0].posterUrl === P && !/firebasestorage|storage\.(googleapis|example)/.test(JSON.stringify(cv)), cv.clips);
  r = await get(V);
  ok('the video: sent on to the customer\u2019s own silent copy, and the reply is not kept', r.statusCode === 302 && r.headers.location.endsWith('/' + DIR + 'customer-1.mp4') && r.headers['cache-control'] === 'no-store' && r.headers['referrer-policy'] === 'no-referrer', r.headers);
  r = await get(P);
  ok('its picture, as a clean photo', r.statusCode === 200 && /^CLEAN/.test(text(r)), [r.statusCode, text(r)]);
  // A merge copies the record onto the kept customer and leaves the files where they were.
  const OLD = `photos/rep2/dup-1/clips/${CLIP}/`;
  film({ uploadPath: OLD + 'original', playPath: OLD + 'play.mp4', customer: { videoPath: OLD + 'customer-1.mp4', posterPath: OLD + 'customer-1.jpg' } });
  put(OLD + 'customer-1.jpg', 'RAW-GPS', 'image/jpeg');
  r = await get(V);
  ok('one a merge brought over from another rep\u2019s customer still opens, with its picture', r.statusCode === 302 && r.headers.location.endsWith('/' + OLD + 'customer-1.mp4') && (await get(P)).statusCode === 200, [r.statusCode, r.headers]);
  const shut = async (what, more, then, flag) => { film(more, flag); if (then) then(); const c = [(await get(V)).statusCode, (await get(P)).statusCode].join(); ok('404: ' + what, c === '404,404', c); };
  await shut('a video taken back', { customerVisible: false });
  await shut('one in the Trash', { deletedAtMs: 5 });
  await shut('another company\u2019s', { companyId: 'co2', userId: 'rival' });
  await shut('one aimed at another file', { customer: { videoPath: 'photos/victim/x.jpg', posterPath: 'photos/victim/x.jpg' } });
  await shut('the switch off for the person who showed it', {}, null, false);
  await shut('a link turned off', {}, () => { W.docs[`portal_tokens/${TOK}`].revokedAt = ts(-1); });
  await shut('a customer in the Trash', {}, () => { W.docs[`leads/${LEAD}`].deleted = true; });

  console.log('\n5. a photo record that arrives after its copies (J-128 C6)');
  const created = async (id) => PIPE.onPhotoRecordCreated({ params: { photoId: id }, data: { data: () => W.docs['photos/' + id], ref: PW.DB.doc('photos/' + id) } });
  world({ 'photos/late': Object.assign({ storagePath: `photos/${REP}/${LEAD}/b.jpg` }, own), 'photos/early': Object.assign({ storagePath: `photos/${REP}/${LEAD}/a.jpg` }, own), 'photos/planted': Object.assign({ storagePath: 'photos/victim/x.jpg' }, own) });
  for (const x of ['late', 'early', 'planted']) await created(x);
  ok('it gets them', W.docs['photos/late'].urls && /b_full\.webp/.test(decodeURIComponent(W.docs['photos/late'].urls.full)) && !!W.docs['photos/late'].variantsGeneratedAt, W.docs['photos/late']);
  ok('no copies yet: left for the pipeline', !W.docs['photos/early'].urls);
  ok('someone else’s folder: left alone', !W.docs['photos/planted'].urls);

  console.log('\n6. the address never leaves with the reader (5a)');
  const fb = JSON.parse(fs.readFileSync(path.join(PW.ROOT, 'firebase.json'), 'utf8'));
  const ref = (p) => effectiveHeader(fb.hosting, p, 'Referrer-Policy');
  ok('no-referrer on the customer’s pages', ['/pro/portal', '/pro/estimate-view', '/pro/sign', '/pro/esign'].every((p) => ref(p) === 'no-referrer'), ref('/pro/portal'));
  ok('the rest of the site is as it was', ref('/pro/dashboard') === 'strict-origin-when-cross-origin');
  const rw = fb.hosting.rewrites.find((x) => x.source === '/portal-file/**');
  ok('the route is served', rw && rw.function.functionId === 'getPortalFile');
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
