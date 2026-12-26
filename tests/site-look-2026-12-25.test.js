/**
 * tests/site-look-2026-12-25.test.js
 *
 * Joe, 2026-12-25: every page has to look like the same careful company. Runs scripts/check-site-look.js over the
 * committed pages (one header, one footer, the logo alone, drawn icons, brand fonts, no placeholders, info@), and
 * proves the check can fail by handing it pages with each mistake planted.
 *
 * Pure Node, no dependencies. Run: node tests/site-look-2026-12-25.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const L = require('../scripts/check-site-look.js');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); } else { failed++; console.log('  ✗ ' + label + (detail ? ': ' + detail : '')); }
}

console.log('\nThe committed pages');
const r = L.run();
ok('reads every homeowner page (' + r.pages + ')', r.pages > 340);
for (const k of ['header', 'footer', 'logo', 'icons', 'fonts', 'placeholder', 'links', 'contact']) {
  const l = r.problems.filter((p) => p.kind === k);
  ok(k + ': nothing to fix', l.length === 0, l.slice(0, 5).map((p) => p.page + ' (' + p.what + ')').join('; '));
}
ok('it sees the outside links (' + r.outside.size + ')', r.outside.size > 300);

console.log('\nControls: a planted mistake is caught');
const good = read('docs/about.html');
const body = L.footBody(/<footer\b[\s\S]*?<\/footer>/.exec(good)[0]);
const kinds = (html) => L.checkPage('about.html', html, body).map((p) => p.kind);
ok('control: the untouched page is clean', kinds(good).length === 0, kinds(good).join());
const plant = (label, kind, from, to) => {
  const bad = good.replace(from, () => to);
  ok('caught: ' + label, bad !== good && kinds(bad).includes(kind), kinds(bad).join() || 'nothing');
};
plant('typed name beside the logo', 'logo', '</picture>\n  </a>', '</picture>\n  <span>NO BIG DEAL</span></a>');
plant('a different logo file', 'logo', 'src="/assets/images/nbd-logo.png"', 'src="/assets/images/old-logo.png"');
plant('a second footer', 'footer', '</footer>', '</footer><footer><p>© 2026</p></footer>');
plant('one footer link changed on one page', 'footer', '<li><a href="/credentials">Credentials</a></li>', '<li><a href="/credentials">Our credentials</a></li>');
plant('a box under the footer', 'footer', '</footer>', '</footer><div style="margin:36px">Ready for a Free Estimate?</div>');
plant('a hand-made menu', 'header', /<!-- nbd:partial nav-standard[^>]*-->/, '');
plant('an emoji icon', 'icons', '<main', '<p>📞 Call</p><main');
plant('an emoji written as a code', 'icons', '<main', '<p>&#128222; Call</p><main');
plant('a font that is not ours', 'fonts', '</head>', '<style>.x{font-family:Barlow,sans-serif}</style></head>');
plant('an unfinished photo box', 'placeholder', '<main', '<h4>Stock Photos In Progress</h4><main');
plant('a blank left in', 'placeholder', '<main', '<p>Hi [name],</p><main');
plant('a link that goes nowhere', 'links', '<main', '<a href="">Read more</a><main');
plant('the old email', 'contact', '<main', '<p>jd@nobigdealwithjoedeal.com</p><main');
ok('a plain ✓ is not an emoji', !kinds(good.replace('<main', '<p>✓ Insured</p><main')).includes('icons'));

console.log('\nNBD Pro pages: one name, one menu, one footer');
{
  const good = read('docs/pro/pricing.html');
  const kinds = (h, role) => L.checkProPage('pro/x.html', h, role).map((p) => p.kind).sort().join();
  ok('the real pricing page is clean', kinds(good, 'public') === '', kinds(good, 'public'));
  ok('an old NBD tile is caught', kinds(good.replace('<main', '<div class="logo-mark">NBD</div><main'), 'public') === 'logo');
  ok('a different name mark is caught', kinds(good.replace('NBD <b>PRO</b>', 'NBDPRO'), 'public') === 'logo');
  ok('a page with its own menu is caught', kinds(good.replace(/nbd:partial nav-pro /, 'x '), 'public') === 'header');
  const dash = read('docs/pro/dashboard.html');
  ok('the dashboard carries the name mark', kinds(dash, 'app') === '', kinds(dash, 'app'));
  ok('the old orange tile coming back to the dashboard is caught', kinds(dash.replace('<div class="brand-wrap">', '<div class="brand-wrap"><div class="logo-mark">NBD</div>'), 'app') === 'logo');
  ok('a second footer is caught', kinds(good.replace('</body>', '<footer>x</footer></body>'), 'public') === 'footer');
}

console.log('\nThe blog opens on posts a visitor can read');
{
  const grid = { innerHTML: '', querySelector: () => null };
  const ctx = { document: { readyState: 'complete', addEventListener() {}, getElementById: (id) => (id === 'blog-posts-grid' ? grid : null) }, setTimeout() {}, location: {}, Date, Math, console };
  vm.runInNewContext(read('docs/assets/js/inline/c00f1acac9.js'), ctx);
  const cards = grid.innerHTML.split('<article').slice(1);
  const soon = cards.map((c, i) => (/coming-soon/.test(c.slice(0, 60)) ? i : -1)).filter((i) => i >= 0);
  ok('readable posts come first (' + cards.length + ' cards)', cards.length > 20 && !/coming-soon/.test(cards[0].slice(0, 60)));
  ok('at most one queued post shows, and it is last', soon.length <= 1 && (!soon.length || soon[0] === cards.length - 1), soon.join());
}

console.log('\nOutside links: only a real dead end is called dead');
(async () => {
  const real = global.fetch;
  const answer = { 'https://a/ok': 200, 'https://a/gone': 404, 'https://a/robot': 403 };
  global.fetch = async (u) => { if (!(u in answer)) { const e = new Error('x'); e.cause = { code: 'ECONNRESET' }; throw e; } return { ok: answer[u] < 400, status: answer[u], body: null }; };
  const c = await L.checkOutside(new Map([['https://a/ok', 'p'], ['https://a/gone', 'p'], ['https://a/robot', 'p'], ['https://a/slow', 'p']]));
  ok('404 is dead; 403 and a dropped connection are "could not confirm"', c.dead.map((d) => d.url).join() === 'https://a/gone' && c.unsure.map((d) => d.url).sort().join() === 'https://a/robot,https://a/slow', JSON.stringify(c));
  global.fetch = async () => { const e = new Error('x'); e.cause = { code: 'ENOTFOUND' }; throw e; };
  const o = await L.checkOutside(new Map([['https://a/1', 'p'], ['https://a/2', 'p']]));
  ok('with no internet it says so instead of calling every link dead', o.offline === true && o.dead.length === 0);
  global.fetch = real;
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
