/**
 * rep-email-branded-2026-12-26.test.js (J-056, Joe "Build all four")
 *
 * An email a rep sends from the CRM went out as one plain <p>: small type, no
 * company name, links that could not be tapped. functions/rep-email-html.js
 * lays the same words out for a phone, with the company's own name and colors.
 *
 * Run: node tests/rep-email-branded-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const R = require('../functions/rep-email-html');
const SG = require('../functions/email-send-guard');
const SUP = require('../functions/email-suppression');
const { NBD_OWNER_UID } = require('../functions/tenant-ops-logic');
let pass = 0; let fail = 0;
function ok(name, cond, got) {
  if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (got === undefined ? '' : '\n      got: ' + JSON.stringify(got).slice(0, 600))); }
}
const words = (h) => h.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<br\s*\/?>|<\/p>|<\/td>/g, '\n').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const nbd = R.brandOf(NBD_OWNER_UID, null);
const MSG = "Hi Jane,\n\nYour project page is ready:\n\nhttps://nobigdealwithjoedeal.com/pro/portal.html?token=abc123\n\nBookmark it. Questions? Call (859) 420-7382 or write info@nobigdealwithjoedeal.com.\n\nJoe Deal, Owner\nNo Big Deal Home Solutions";
const h = R.render(MSG, nbd);

console.log('\n1. The words');
const kept = MSG.split(/\s+/).every((w) => words(h).indexOf(w) !== -1);
ok('every word the rep wrote is there', kept);
ok('nothing is added but the company name and the button label', words(h).replace(/\s+/g, ' ').trim() === ('No Big Deal Home Solutions ' + MSG.replace('https://', 'Open your project page https://')).replace(/\s+/g, ' ').trim(), words(h));
ok('line breaks and paragraphs hold', /Joe Deal, Owner<br>No Big Deal Home Solutions/.test(h) && (h.match(/<p /g) || []).length === 5, (h.match(/<p /g) || []).length);

console.log('\n2. Tappable');
ok('a link on its own line is a button, with the address under it', (h.match(/href="https:\/\/nobigdealwithjoedeal\.com\/pro\/portal\.html\?token=abc123"/g) || []).length === 2 && /padding:14px 24px/.test(h));
ok('a phone number dials', /href="tel:\+18594207382"[^>]*>\(859\) 420-7382</.test(h));
ok('an email address opens a new message', /href="mailto:info@nobigdealwithjoedeal\.com"/.test(h));
const inl = R.render('See https://example.com/a?b=1&c=2. Thanks (https://example.com/x).', nbd);
ok('a link inside a sentence keeps the full stop and bracket out', /href="https:\/\/example\.com\/a\?b=1&amp;c=2"/.test(inl) && /href="https:\/\/example\.com\/x"/.test(inl) && /<\/a>\. Thanks \(/.test(inl), inl.slice(-500));
ok('digits inside a link or a longer number are not dialled', !/tel:/.test(R.render('https://example.com/859-420-7382 and claim 12-859-420-7382-9', nbd)));
ok('button labels say what they open', [['https://g.page/r/x/review', 'Leave a Google review'], ['https://buy.stripe.com/x', 'Pay online'], ['https://a.com/pro/sign.html?t=1', 'Review and sign'], ['https://a.com/pro/estimate-view.html?t=1', 'View your quote'], ['https://a.com/z', 'Open the link']].every((x) => R.labelFor(x[0]) === x[1]));

console.log('\n3. On a phone');
ok('it scales to the screen, 16px type, no fixed width', /width=device-width/.test(h) && /max-width:600px/.test(h) && !/width="6\d\d"/.test(h) && /font-size:16px;line-height:24px/.test(h));
ok('a long link wraps', /word-break:break-all/.test(h));

console.log('\n4. Each company\'s own name and colors');
ok('NBD: its name on navy with the orange line', /background:#1A3057;border-bottom:4px solid #BD5728/.test(h));
const t = R.brandOf('co_2', { brand: { legalName: 'Ridge & Sons <Roofing>', colors: { charcoal: '#222', accent: '#FFD400' } } });
const th = R.render('Hi\n\nhttps://ridge.example/z', t);
ok('another company: its own name, escaped, and colors', /Ridge &amp; Sons &lt;Roofing&gt;/.test(th) && /#222222/.test(th) && !/No Big Deal|#BD5728|#1A3057/.test(th), th);
ok('dark text on a light button', /background:#FFD400;color:#14181F/.test(th));
ok('a color that is not a color is ignored', R.brandOf('co_2', { brand: { displayName: 'X', colors: { charcoal: 'red;}</style>', accent: 'url(x)' } } }).bar === '#1F2937');
ok('no profile: no name on top, and never NBD\'s', !/No Big Deal|border-bottom:4px/.test(R.render('Hi', R.brandOf('co_3', null))));

console.log('\n5. Safe');
const bad = R.render('<script>alert(1)</script> <img src=x onerror=1>\n\nhttps://a.com/"onmouseover="x\n\njavascript:alert(1)', nbd);
ok('typed HTML stays text', !/<script|<img|onmouseover="/.test(bad) && !/href="javascript/i.test(bad), bad.slice(-700));
ok('the sender\'s own cleaner has nothing to remove', SG.sanitizeEmailHtml(h) === h.replace(/<meta name="viewport"[^>]*>/, ''));

console.log('\n6. Which emails');
ok('the review, win-back and reminder emails are plain messages in a <p>', R.textFromHtml('<p>Hi &amp; bye<br>It&#39;s Joe</p>') === "Hi & bye\nIt's Joe");
ok('a designed email is left alone', R.textFromHtml('<p>Hi <b>x</b></p>') === null && R.textFromHtml('<table><tr><td>x</td></tr></table>') === null && R.textFromHtml('<p>a</p><p>b</p>') === null);
const gate = { suppressed: false, footerHtml: '<p id="unsub">Unsubscribe</p>', footerText: '\nUnsubscribe: x' };
const f = SUP.applyFooter(gate, h, MSG);
ok('the unsubscribe footer still goes in, once, in both copies', f.html.split('id="unsub"').length === 2 && f.html.indexOf('id="unsub"') < f.html.indexOf('</body>') && /Unsubscribe: x$/.test(f.text));
const src = fs.readFileSync(path.join(__dirname, '../functions/email-functions.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '../functions/quick-quote.js'), 'utf8');
ok('no sender still uses the bare layout', !/plainTextToHtml\(/.test(src) && (src.match(/RepEmail\.render\(/g) || []).length === 3);

(async () => {
  const db = (d) => ({ doc: () => ({ get: async () => { if (d instanceof Error) throw d; return { exists: !!d, data: () => d }; } }) });
  ok('the profile is read for another company', (await R.brandFor(db({ businessName: 'Ridge' }), 'co_2')).name === 'Ridge');
  ok('an unreadable profile never stops the email', (await R.brandFor(db(new Error('x')), 'co_2')).name === '');
  ok('NBD needs no read', (await R.brandFor(null, NBD_OWNER_UID)).name === 'No Big Deal Home Solutions');
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
