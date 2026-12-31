/**
 * Firestore rules - /photos create with the EXIF capture fields (2026-11-09).
 *
 * Every upload path now writes capturedAt (epoch ms), capturedAtSource,
 * deviceCapturedAt and geoLocation ({lat, lng, accuracy: null, at, source:
 * 'exif'}) from the photo's own EXIF (docs/pro/js/photo-exif.js). The /photos
 * create rule has no field allowlist, so no rule change: this suite proves the
 * three real doc shapes (PhotoEngine setDoc, customer-page addDoc, dashboard
 * modal addDoc) still create for the writers who could create them before,
 * and that the rule's own checks still bite with the new fields present
 * (viewer, another uid, a foreign object path, a lead in another tenant).
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-photoexif-test \
 *     'node firestore-rules.photo-exif-fields.test.js'
 */
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-photoexif-test';
{
  const rc = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../.firebaserc'), 'utf8'));
  if (Object.values(rc.projects || {}).includes(PROJECT_ID)) {
    throw new Error('refusing to load test rules into the app project "' + PROJECT_ID + '"');
  }
}

const results = [];
async function check(label, expect, promise) {
  try {
    if (expect === 'deny') await assertFails(promise); else await assertSucceeds(promise);
    results.push({ label, ok: true });
  } catch (e) {
    results.push({ label, ok: false, note: expect === 'deny' ? 'WAS ALLOWED' : 'was denied: ' + String((e && e.message) || e).slice(0, 160) });
  }
}

async function run() {
  const hostPort = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080');
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8'),
      host: hostPort.split(':')[0], port: Number(hostPort.split(':')[1]) || 8080 },
  });
  const ctx = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
  const solo = ctx('co-a', {});
  const mike = ctx('mike', { role: 'manager', companyId: 'co-a' });
  const rep = ctx('rep1', { role: 'sales_rep', companyId: 'co-a' });
  const vera = ctx('vera', { role: 'viewer', companyId: 'co-a' });
  const eve = ctx('eve', { role: 'company_admin', companyId: 'co-b' });
  const { setDoc, addDoc, updateDoc, collection, doc, serverTimestamp, Timestamp } = require('firebase/firestore');

  await env.withSecurityRulesDisabled(async (c) => {
    const f = c.firestore();
    await setDoc(doc(f, 'leads/L1'), { companyId: 'co-a', userId: 'co-a', stage: 'install_complete' });
    await setDoc(doc(f, 'leads/LR'), { companyId: 'co-a', userId: 'rep1', stage: 'install_complete' });
  });

  const TAKEN = Date.UTC(2026, 4, 13, 13, 24, 30);
  const exif = { capturedAt: TAKEN, capturedAtSource: 'exif', deviceCapturedAt: TAKEN + 86400000,
    geoLocation: { lat: 39.1, lng: -84.5, accuracy: null, at: TAKEN, source: 'exif' } };
  // PhotoEngine.uploadPhotoToFirebase's setDoc (doc id = uploadId).
  const engineDoc = (uid, leadId, extra) => Object.assign({
    id: 'P', leadId, userId: uid, companyId: 'co-a', url: 'https://dl.example/x',
    storagePath: 'photos/' + uid + '/' + leadId + '/u_standard.jpg', thumbStoragePath: 'photos/' + uid + '/' + leadId + '/thumbs/u_thumb.jpg',
    thumbUrl: 'https://dl.example/t', tags: [], phase: 'After', phaseSource: 'stage', description: '', location: '', quality: 'standard',
    width: 'auto', height: 'auto', fileSize: 10, createdAt: serverTimestamp(), uploadedAt: serverTimestamp(), reportSections: [], onSite: true,
  }, exif, extra || {});
  // customer-bootstrap.module.js uploadSinglePhoto's addDoc.
  const customerDoc = (uid, leadId) => Object.assign({
    leadId, userId: uid, companyId: 'co-a', url: 'https://dl.example/x', storagePath: 'photos/' + uid + '/' + leadId + '_1_x.jpg',
    filename: 'IMG.JPG', size: 10, type: 'image/jpeg', createdAt: serverTimestamp(), date: serverTimestamp(), uploadedAt: serverTimestamp(),
    phase: null, category: 'Property', damageType: '', severity: '', location: '',
  }, exif);
  // dashboard-bootstrap.module.js _uploadPhoto's addDoc.
  const dashDoc = (uid, leadId) => Object.assign({
    leadId, url: 'https://dl.example/x', name: 'IMG.JPG', userId: uid, createdAt: serverTimestamp(), uploadedAt: serverTimestamp(),
    storagePath: 'photos/' + uid + '/' + leadId + '/1_IMG.JPG', companyId: 'co-a',
  }, exif);

  await check('PhotoEngine doc with the EXIF fields: solo owner CAN create', 'allow', setDoc(doc(solo, 'photos/P1'), engineDoc('co-a', 'L1')));
  await check('customer-page doc with the EXIF fields: solo owner CAN create', 'allow', addDoc(collection(solo, 'photos'), customerDoc('co-a', 'L1')));
  await check('dashboard-modal doc with the EXIF fields: solo owner CAN create', 'allow', addDoc(collection(solo, 'photos'), dashDoc('co-a', 'L1')));
  await check('device-clock answer (no EXIF): manager CAN create on a tenant lead', 'allow',
    setDoc(doc(mike, 'photos/P2'), engineDoc('mike', 'L1', { capturedAt: TAKEN, capturedAtSource: 'device', deviceCapturedAt: null, geoLocation: null })));
  await check('rep CAN create on their own lead', 'allow', addDoc(collection(rep, 'photos'), customerDoc('rep1', 'LR')));

  await check('viewer still CANNOT create', 'deny', addDoc(collection(vera, 'photos'), customerDoc('vera', 'L1')));
  await check('a doc claiming another uid still CANNOT be created', 'deny', addDoc(collection(rep, 'photos'), dashDoc('co-a', 'LR')));
  await check('a foreign object path still CANNOT be named', 'deny',
    setDoc(doc(solo, 'photos/P3'), engineDoc('co-a', 'L1', { storagePath: 'photos/someone-else/L1/x.jpg' })));
  await check("another tenant's admin still CANNOT attach to this tenant's lead", 'deny', addDoc(collection(eve, 'photos'), Object.assign(customerDoc('eve', 'L1'), { companyId: 'co-b' })));

  // Soft metal and test square on a photo (2026-12-29, flag photoSoftMetal): the browser may write only the
  // signed-in person's own uid and the server's time, and a whole number.
  await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'photos/SM1'), { userId: 'rep1', companyId: 'co-a', leadId: 'LR', url: 'https://dl.example/x' }); });
  const M1 = (db) => doc(db, 'photos/SM1');
  const metal = (extra) => ({ softMetal: Object.assign({ part: 'gutter', seen: ['dents', 'scrapes'], by: 'rep1', byName: 'Sam Rep', at: serverTimestamp() }, extra || {}) });
  const square = (extra) => ({ testSquare: Object.assign({ marks: 7, slope: 'Front', widthFt: 10, heightFt: 10, by: 'rep1', byName: 'Sam Rep', at: serverTimestamp() }, extra || {}) });
  await check('soft metal: the photo\'s owner CAN save it', 'allow', updateDoc(M1(rep), metal()));
  await check('test square: the photo\'s owner CAN save a count', 'allow', updateDoc(M1(rep), square()));
  await check('another edit leaves a saved count alone and still saves', 'allow', updateDoc(M1(rep), { location: 'Ridge' }));
  await check('a count of zero is a count', 'allow', updateDoc(M1(rep), square({ marks: 0 })));
  await check('a count in somebody else\'s uid', 'deny', updateDoc(M1(rep), square({ by: 'mike' })));
  await check('soft metal in somebody else\'s uid', 'deny', updateDoc(M1(rep), metal({ by: 'mike' })));
  await check('a backdated count', 'deny', updateDoc(M1(rep), square({ at: Timestamp.fromMillis(TAKEN) })));
  await check('changing only the number keeps neither the old who nor the old when', 'deny', updateDoc(M1(rep), { 'testSquare.marks': 30 }));
  await check('a count that is not a whole number', 'deny', updateDoc(M1(rep), square({ marks: 7.5 })));
  await check('a count typed as text', 'deny', updateDoc(M1(rep), square({ marks: '7' })));
  await check('a count with an extra field', 'deny', updateDoc(M1(rep), square({ source: 'ai' })));
  await check('a count with no name', 'deny', updateDoc(M1(rep), square({ byName: '' })));
  await check('a metal part not on the list', 'deny', updateDoc(M1(rep), metal({ part: 'roof' })));
  await check('a cause in place of what is seen', 'deny', updateDoc(M1(rep), metal({ seen: ['hail'] })));
  await check('a viewer CANNOT save a count', 'deny', updateDoc(M1(vera), square({ by: 'vera' })));
  await check('clearing a count CAN save', 'allow', updateDoc(M1(rep), { testSquare: null, softMetal: null }));
  await check('a new photo CANNOT carry a count in somebody else\'s uid', 'deny', addDoc(collection(rep, 'photos'), Object.assign(customerDoc('rep1', 'LR'), square({ by: 'mike' }))));

  // ── The first file under a marked-up photo (2026-12-29) ──
  const seed = (id, extra) => env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'photos/' + id), Object.assign(engineDoc('co-a', 'L1'), extra || {})));
  const markup = (n) => ({ url: 'https://dl.example/m' + n, storagePath: 'photos/co-a/L1/photo_' + n + '.jpg', isAnnotated: true });
  const first = { originalUrl: 'https://dl.example/x', originalStoragePath: 'photos/co-a/L1/u_standard.jpg' };
  await seed('M1', { originalSha256: 'a'.repeat(64), originalBytes: 10, jobId: 'j1' });
  await check('first markup CAN name the clean original', 'allow', updateDoc(doc(solo, 'photos/M1'), Object.assign(markup(1), first)));
  await check('a later markup CAN save when it leaves the original alone', 'allow', updateDoc(doc(solo, 'photos/M1'), markup(2)));
  await check('a later markup CANNOT replace the original', 'deny',
    updateDoc(doc(solo, 'photos/M1'), Object.assign(markup(3), { originalUrl: 'https://dl.example/m2', originalStoragePath: 'photos/co-a/L1/photo_2.jpg' })));
  await check('the owner CANNOT change the fingerprint', 'deny', updateDoc(doc(solo, 'photos/M1'), { originalSha256: 'b'.repeat(64) }));
  await check('the owner CAN move a photo to another of the customer\'s jobs', 'allow', updateDoc(doc(solo, 'photos/M1'), { jobId: 'j2' }));
  await check('an ordinary edit on a photo with none of these fields still saves', 'allow', updateDoc(doc(solo, 'photos/P1'), { description: 'north slope' }));
  await check('a new photo CANNOT arrive with its own fingerprint', 'deny', setDoc(doc(solo, 'photos/P9'), engineDoc('co-a', 'L1', { originalSha256: 'c'.repeat(64) })));

  // ── A crew photo link's photo (2026-12-29): only the server files one ──
  await check('a browser CANNOT file a photo as a crew\'s', 'deny', setDoc(doc(solo, 'photos/P10'), engineDoc('co-a', 'L1', { source: 'crew_link', crewName: 'Mike' })));
  await check('nor turn an ordinary photo into one', 'deny', updateDoc(doc(solo, 'photos/P1'), { source: 'crew_link' }));
  await seed('C1', { source: 'crew_link', crewName: 'Mike', crewLinkId: 'abc', sharedWithHomeowner: false });
  await check('the owner CANNOT rename the crew on it', 'deny', updateDoc(doc(solo, 'photos/C1'), { crewName: 'Someone else' }));
  await check('the owner CAN edit it and share it like any photo', 'allow', updateDoc(doc(solo, 'photos/C1'), { description: 'ridge', sharedWithHomeowner: true }));
  await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'crew_photo_links/h1'), { leadId: 'L1', companyId: 'co-a', createdBy: 'co-a' }));
  const { getDoc } = require('firebase/firestore');
  await check('nobody reads a link record, its maker included', 'deny', getDoc(doc(solo, 'crew_photo_links/h1')));
  await check('nor writes one', 'deny', setDoc(doc(solo, 'crew_photo_links/h2'), { leadId: 'L1', companyId: 'co-a' }));

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.ok ? '' : '  >>> ' + r.note)));
  console.log('\nphoto EXIF, soft metal and test square rules: ' + (results.length - bad.length) + '/' + results.length + ' passed');
  if (bad.length) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
