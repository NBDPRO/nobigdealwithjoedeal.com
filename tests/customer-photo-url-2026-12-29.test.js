'use strict';
/**
 * A homeowner is handed the stripped copy of a job photo, not the file the
 * phone wrote (2026-12-29).
 *
 * A camera-roll photo can carry the GPS position of the house. The portal drew
 * the pipeline's stripped copies but also sent the original file's link, in the
 * gallery, in the before / after pairs and on the shared estimate; the
 * supplement and estimate photo pickers saved the original's link onto paper.
 *
 * Runs functions/customer-photo-url.js, and the portal's own pairing function
 * lifted out of functions/portal.js.
 *   node tests/customer-photo-url-2026-12-29.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const kit = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const C = require('../functions/customer-photo-url.js');

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
const RAW = 'https://x/original.jpg';
const urls = { thumb: 'https://x/t.webp', med: 'https://x/m.webp', full: 'https://x/f.webp' };

(async () => {
  console.log('\nWhich link');
  ok('the 1600 px copy first', C.safePhotoUrl({ url: RAW, urls }) === urls.full);
  ok('then the smaller ones', C.safePhotoUrl({ url: RAW, urls: { med: urls.med } }) === urls.med && C.safePhotoUrl({ url: RAW, urls: { thumb: urls.thumb } }) === urls.thumb);
  ok('a photo with no copy keeps its own link, so the gallery has no gap', C.safePhotoUrl({ url: RAW }) === RAW && C.safePhotoUrl({ url: RAW, urls: {} }) === RAW);
  ok('nothing at all is null', C.safePhotoUrl({}) === null && C.safePhotoUrl(null) === null);

  console.log('\nPhotos on a shared estimate');
  const store = { a: { leadId: 'L1', url: RAW, urls }, other: { leadId: 'L2', url: RAW, urls: { full: 'https://x/someone-elses.webp' } } };
  const asked = [];
  const readPhotos = async (ids) => { asked.push(...ids); return ids.filter((i) => store[i]).map((id) => ({ id, data: store[id] })); };
  const mine = (p) => p.leadId === 'L1';
  let out = await C.swapEstimatePhotos([{ id: 'a', url: RAW }, { id: null, url: 'https://x/old.jpg' }, { id: 'gone', url: 'https://x/gone.jpg' }], readPhotos, mine);
  ok('the stored link is swapped for the stripped copy', out[0].url === urls.full, JSON.stringify(out));
  ok('a photo with no id, or no record, keeps its link', out[1].url === 'https://x/old.jpg' && out[2].url === 'https://x/gone.jpg');
  ok('only { url } goes out', out.every((p) => Object.keys(p).join() === 'url'));
  out = await C.swapEstimatePhotos([{ id: 'other', url: RAW }], readPhotos, mine);
  ok('another job\'s photo id never resolves to that job\'s picture', out[0].url === RAW);
  asked.length = 0;
  await C.swapEstimatePhotos([{ id: '../leads/x', url: RAW }, { id: 'a/b', url: RAW }], readPhotos, mine);
  ok('an id that is not a plain id is never looked up', asked.length === 0, asked.join());
  out = await C.swapEstimatePhotos([{ id: 'a', url: RAW }], async () => { throw new Error('down'); }, mine);
  ok('a failed lookup still opens the estimate', out.length === 1 && out[0].url === RAW);
  ok('not a list: no photos', (await C.swapEstimatePhotos(null, readPhotos, mine)).length === 0);

  console.log('\nThe portal uses it');
  const src = read('functions/portal.js');
  const box = vm.createContext({ safePhotoUrl: C.safePhotoUrl });
  vm.runInContext(kit.sliceFn(src, '_pairBeforeAfter', { unique: true }) + '\nthis.pair = _pairBeforeAfter;', box);
  const pair = box.pair([{ location: 'Ridge', phase: 'Before', url: RAW, urls, createdAt: { seconds: 1 } }, { location: 'Ridge', phase: 'After', url: RAW, urls, createdAt: { seconds: 2 } }]);
  ok('a before / after pair carries no original link', pair.length === 1 && !JSON.stringify(pair).includes('original.jpg'), JSON.stringify(pair));
  ok('the gallery asks for the safe link', /url:\s+_freshUrls\.get\(d\.id\) \|\| safePhotoUrl\(p\),/.test(src) && !/\|\| p\.url \|\| null/.test(src));
  ok('the shared estimate looks its photos up, inside this job and company', /swapEstimatePhotos\(est\.photos,[\s\S]{0,400}p\.leadId === tok\.leadId && recordInPortalTenant\(p/.test(src));
  ['docs/pro/js/supplement-ui.js', 'docs/pro/js/estimate-v2-ui.js'].forEach((f) => ok(path.basename(f) + ' picks the stripped copy',
    /const link = \(p\.urls && \(p\.urls\.full \|\| p\.urls\.med\)\) \|\| p\.url;/.test(read(f)) && !/list\.push\(\{ id: d\.id, url: p\.url/.test(read(f))));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
