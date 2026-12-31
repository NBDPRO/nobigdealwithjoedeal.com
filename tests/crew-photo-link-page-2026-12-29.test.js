/**
 * tests/crew-photo-link-page-2026-12-29.test.js
 *
 * Crew photo link, the two screens (plan item 4.3b): the crew's no-login page (docs/pro/crew-photos.html +
 * js/pages/crew-photos.js) and the office panel (js/crew-photo-link.js). The crew page runs for real on a small stand-in
 * for the browser: opens, sends, retries, gives up, and stops when the link is over. Server half:
 * tests/crew-photo-link-2026-12-29.test.js.
 *
 * Zero deps. Run: node tests/crew-photo-link-page-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' : ' + detail : '')); }
}
const HTML = read('docs/pro/crew-photos.html'), PAGE = read('docs/pro/js/pages/crew-photos.js'), PANEL = read('docs/pro/js/crew-photo-link.js');
const TOKEN = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/** The page on a stand-in browser. answer(body, n) → { status, body } or null for no signal. */
function open(answer) {
  const els = {}, posts = [], waits = [], urls = [];
  const el = (tag) => ({ tag, hidden: false, textContent: '', className: '', value: '', files: [], kids: [], on: {},
    get firstChild() { return this.kids[0]; }, append(...k) { this.kids.push(...k); }, prepend(k) { this.kids.unshift(k); },
    replaceChild(a, b) { this.kids[this.kids.indexOf(b)] = a; }, setAttribute() {}, addEventListener(n, f) { this.on[n] = f; },
    getContext: () => ({ drawImage() {} }), toDataURL() { return 'data:image/jpeg;base64,' + this.width + 'x' + this.height; } });
  (HTML.match(/<[^>]*\sid="[^"]+"[^>]*>/g) || []).forEach((t) => { const e = el(); e.hidden = /\shidden/.test(t); els[t.match(/id="([^"]+)"/)[1]] = e; });
  let phase = 'during';
  const win = {
    location: { hash: '#' + TOKEN, reload() {} }, crypto: require('crypto').webcrypto, addEventListener() {},
    document: { getElementById: (id) => els[id], createElement: el, querySelector: () => ({ value: phase }) },
    URL: { createObjectURL: (f) => { urls.push(f); return f; }, revokeObjectURL: () => { urls.pop(); } },
    setTimeout: (f, ms) => { if (ms < 20000 || ms === 20000 && waits.wantLong) { waits.push(ms); setImmediate(f); } return 1; }, clearTimeout() {},
    fetch: async (url, o) => {
      const b = JSON.parse(o.body); posts.push({ url, o, b });
      const a = answer(b, posts.length);
      if (!a) throw new Error('no signal');
      return { status: a.status, json: async () => a.body };
    },
  };
  class Image { set src(f) { this.naturalWidth = f.w || 0; this.naturalHeight = f.h || 0; setImmediate(() => (f.w ? this.onload() : this.onerror())); } }
  vm.runInNewContext(PAGE, { window: win, Image, AbortController, console });
  const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
  return { els, posts, waits, urls, settle, pick: async (files, p) => { phase = p || 'during'; const input = els.cwFiles; input.files = files; input.on.change({ target: input }); await settle(); } };
}
const GOOD = { status: 200, body: { ok: true, company: 'Test Roofing Co', street: '12 Main St', expiresAt: Date.UTC(2027, 0, 12, 17), left: 100, notice: null } };
const SENT = { status: 200, body: { ok: true, left: 99 } };
const pic = (w, h) => ({ w: w || 4000, h: h || 3000 });

(async () => {
  console.log('the crew page: what it is made of');
  ok('nothing from another site', !/(?:src|href)="(?:https?:)?\/\//.test(HTML));
  ok('noindex and no referrer in the page too', /name="robots" content="noindex/.test(HTML) && /name="referrer" content="no-referrer"/.test(HTML));
  ok('its fonts and tokens load nothing from outside', !/https?:\/\//.test((read('docs/assets/css/nbd-fonts-pro.css') + read('docs/pro/css/nbd-brand.css') + read('docs/pro/css/crew-photos.css')).replace(/\/\*[\s\S]*?\*\//g, '')));
  ok('no company is named in it: any tenant\'s crew reads its own', !/No Big Deal|Joe/i.test(HTML + PAGE));
  ok('everything it shows goes in as text', !/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(PAGE));
  ok('it keeps nothing on the phone and prints nothing', !/localStorage|sessionStorage|indexedDB|cookie|console\./.test(PAGE));

  console.log('the crew page: opening');
  let p = open(() => GOOD); await p.settle();
  ok('shows the company, the street and the form', p.els.cwCompany.textContent === 'Test Roofing Co' && p.els.cwStreet.textContent === '12 Main St' && !p.els.cwForm.hidden && p.els.cwMsg.hidden);
  ok('says when the link runs out', /works until January 12\./.test(p.els.cwFoot.textContent));
  ok('the token goes in the body, to this site, with no cookies', p.posts[0].url === '/api/crew-photos' && p.posts[0].b.token === TOKEN && p.posts[0].o.credentials === 'omit' && p.posts[0].o.referrerPolicy === 'no-referrer');
  p = open(() => ({ status: 410, body: { code: 'off', error: 'This link was turned off.' } })); await p.settle();
  ok('a dead link: the server\'s words, no form, no "try again"', p.els.cwMsg.textContent === 'This link was turned off.' && p.els.cwForm.hidden && p.els.cwReload.hidden);
  p = open(() => null); await p.settle();
  ok('no signal: says so and offers another go', /Check your signal/.test(p.els.cwMsg.textContent) && !p.els.cwReload.hidden && p.els.cwForm.hidden);
  p = open(() => ({ status: 200, body: Object.assign({}, GOOD.body, { left: 0, notice: 'That is all for today.' }) })); await p.settle();
  ok('a full link says so up front', p.els.cwForm.hidden && p.els.cwMsg.textContent === 'That is all for today.');

  console.log('the crew page: sending');
  p = open((b) => (b.action === 'open' ? GOOD : SENT)); await p.settle();
  await p.pick([pic(), pic(800, 600)], 'after');
  let up = p.posts.filter((x) => x.b.action === 'upload');
  ok('each photo once, one at a time, with the phase that was picked', up.length === 2 && up.every((x) => x.b.phase === 'after' && /^[a-f0-9]{32}$/.test(x.b.uploadId)) && up[0].b.uploadId !== up[1].b.uploadId);
  ok('made smaller before it is sent, never bigger', up[0].b.dataUrl.endsWith('2560x1920') && up[1].b.dataUrl.endsWith('800x600'));
  ok('a clear finish', p.els.cwCount.textContent === 'All 2 photos are in. You can add more or close this page.' && /is-done/.test(p.els.cwCount.className) && p.els.cwRetry.hidden && p.els.cwBar.value === 2);
  ok('no picture is left in memory', p.urls.length === 0);

  p = open((b, n) => (b.action === 'open' ? GOOD : n < 4 ? null : SENT)); await p.settle();
  await p.pick([pic()]);
  up = p.posts.filter((x) => x.b.action === 'upload');
  ok('a dropped signal: tries again by itself, as the same photo', up.length === 3 && new Set(up.map((x) => x.b.uploadId)).size === 1 && p.els.cwCount.textContent === 'Your photo is in. You can add more or close this page.' && p.waits.join() === '2000,8000');
  let back = false;
  p = open((b) => (b.action === 'open' ? GOOD : back ? SENT : { status: 500, body: { code: 'retry' } })); await p.settle();
  await p.pick([pic(), pic()]);
  ok('still down: says how many did not send, with a button', /^2 photos did not send\./.test(p.els.cwCount.textContent) && !p.els.cwRetry.hidden);
  back = true; p.els.cwRetry.on.click(); await p.settle();
  ok('the button sends them', /^All 2 photos are in/.test(p.els.cwCount.textContent) && p.els.cwRetry.hidden);
  p = open((b) => (b.action === 'open' ? GOOD : SENT)); await p.settle();
  await p.pick([{ w: 0 }, pic()]);
  ok('a file that is not a photo is named and does not hold up the rest', p.posts.filter((x) => x.b.action === 'upload').length === 1 && p.els.cwGrid.kids.some((k) => k.className === 'is-bad') && /^Your photo is in/.test(p.els.cwCount.textContent));
  p = open((b, n) => (b.action === 'open' ? GOOD : n === 2 ? SENT : { status: 410, body: { code: 'off', error: 'This link was turned off.' } })); await p.settle();
  await p.pick([pic(), pic(), pic()]);
  ok('turned off half way: stops at once, says why and what got in', p.posts.length === 3 && p.els.cwForm.hidden && p.els.cwMsg.textContent === 'This link was turned off.' && p.els.cwCount.textContent === '1 photo sent, 2 not sent.' && p.els.cwRetry.hidden, p.els.cwCount.textContent);

  console.log('the crew page: what to do after a try');
  const { after, waitMs } = require('../docs/pro/js/pages/crew-photos.js');
  ok('answers map to one step each', after(200) === 'sent' && after(400, 'not_photo', 1) === 'bad' && after(413, 'too_big', 1) === 'bad' && after(429, 'today', 1) === 'stop' && after(429, 'full', 1) === 'stop' && after(410, 'ended', 1) === 'stop' && after(404, 'unknown', 1) === 'stop');
  ok('the busy limit waits longer, and nothing is tried for ever', after(429, undefined, 1) === 'again' && waitMs(429, 1) === 20000 && after(0, undefined, 3) === 'failed' && after(500, 'retry', 3) === 'failed');

  console.log('the office panel');
  const O = require('../docs/pro/js/crew-photo-link.js');
  const base = { link: null, url: '', making: false, crew: '', days: 14, subs: [] }, at = Date.UTC(2027, 0, 12, 17);
  const live = { state: 'on', crewName: 'Mike', expiresAt: at, photoCount: 12, lastUploadAt: at };
  let h = O.bodyHtml(base);
  ok('nothing yet: name the crew, 14 days picked, make a link', /id="cplCrew"/.test(h) && /value="14" selected/.test(h) && /Make a link</.test(h) && ['1 day', '7 days', '14 days', '30 days'].every((d) => h.includes('>' + d + '<')));
  h = O.bodyHtml(Object.assign({}, base, { link: live }));
  ok('on: until when, how many photos, turn off or make a new one', /On for Mike until Jan 12, .*\. 12 photos so far/.test(h) && /data-cpl-act="off"/.test(h) && /data-cpl-act="new"/.test(h) && !/cplUrl/.test(h));
  h = O.bodyHtml(Object.assign({}, base, { link: live, url: 'https://x.test/pro/crew-photos#T' }));
  ok('just made: the link and a Copy button, and nothing that sends it', /id="cplUrl" readonly/.test(h) && /data-cpl-act="copy"/.test(h) && !/sms:|mailto:|share/i.test(h.replace(/not shared with/, '')));
  ok('making another says the old one stops', /stops working/.test(O.bodyHtml(Object.assign({}, base, { link: live, making: true }))));
  ok('run out and turned off read plainly', /ran out Jan 12\. It took 1 photo\./.test(O.statusLine({ state: 'expired', crewName: 'Mike', expiresAt: at, photoCount: 1 })) && /is turned off/.test(O.statusLine({ state: 'off', crewName: 'Mike', photoCount: 0 })));
  const evil = '"><img src=x onerror=1>';
  ok('a typed name or a sub\'s name is never markup', !/<img/.test(O.bodyHtml({ link: Object.assign({}, live, { crewName: evil }), url: evil, making: true, crew: evil, subs: [evil] })));
  ok('no texting, mail or share sheet anywhere in it', !/NBDPhoneShare|NBDComms|navigator\.share|sms:|mailto:|sendSMS|sendEmail/.test(PANEL));
  ok('it puts the token after the #', /'\/pro\/crew-photos#' \+ r\.token/.test(PANEL));

  console.log('wired up, and off');
  const prod = read('docs/pro/js/production.js');
  ok('the panel loads only with the switch on, never for a viewer', /canWrite\(\) && window\.NBDFlags\?\.enabled\('crewPhotoLink'\)\) window\.ScriptLoader\.load\('\/pro\/js\/crew-photo-link\.js\?v=\d+'\)/.test(prod));
  ok('both galleries tag a crew photo', ['docs/pro/js/customer-photo-hub.js', 'docs/pro/js/customer-bootstrap.module.js'].every((f) => /source === 'crew_link' \? '<span class="crew-tag"/.test(read(f))) && /\.crew-tag \{/.test(read('docs/pro/css/production.css')));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
