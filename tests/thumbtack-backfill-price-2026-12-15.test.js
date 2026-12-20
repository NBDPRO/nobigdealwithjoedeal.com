/**
 * tests/thumbtack-backfill-price-2026-12-15.test.js
 *
 * Joe, 2026-12-14 (J-021): "Every backfilled lead must pull its price (my
 * quote or bid amount). Flag any lead where no price is found instead of
 * leaving it blank."
 *
 * scripts/_thumbtack-backfill-price.js picks that price for one CRM lead:
 *   1. the lead's own job value, when it has one;
 *   2. else the lead's primary estimate, else its newest priced estimate
 *      (a Quick Quote is an estimate too);
 *   3. else NO PRICE FOUND.
 * What Thumbtack charged for the lead is NOT Joe's price; it is reported
 * beside it as the lead cost and never used as the price.
 */
'use strict';
const path = require('path');
const fs = require('fs');
let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
}
const ROOT = path.join(__dirname, '..');
const P = require(path.join(ROOT, 'scripts/_thumbtack-backfill-price.js'));

console.log('\nPRICE PICK');
{
  let r = P.pickPrice({ jobValue: 4200 }, []);
  ok('the lead job value wins', r.cents === 420000 && r.source === 'lead job value', r);
  r = P.pickPrice({ jobValue: '$4,200.50' }, []);
  ok('a text job value like $4,200.50 reads right', r.cents === 420050, r);
  r = P.pickPrice({ jobValue: 0, primaryEstimateId: 'E2' }, [
    { id: 'E1', grandTotal: 900, createdAtMs: 3 },
    { id: 'E2', grandTotal: 1500, createdAtMs: 1 },
  ]);
  ok('a blank job value falls back to the primary estimate', r.cents === 150000 && r.source === 'estimate' && r.estimateId === 'E2', r);
  r = P.pickPrice({}, [
    { id: 'E1', grandTotal: 900, createdAtMs: 1 },
    { id: 'E3', total: 1250, createdAtMs: 5 },
    { id: 'E4', grandTotal: 0, createdAtMs: 9 },
  ]);
  ok('with no primary, the newest priced estimate is used', r.cents === 125000 && r.estimateId === 'E3', r);
  r = P.pickPrice({}, [{ id: 'Q1', quickQuote: { totalCents: 61500 }, createdAtMs: 2 }]);
  ok('a Quick Quote total counts as the price', r.cents === 61500 && r.estimateId === 'Q1', r);
  r = P.pickPrice({ jobValue: '' }, []);
  ok('nothing priced → NO PRICE FOUND, never blank', r.cents === 0 && r.source === 'none' && P.priceLabel(r) === 'NO PRICE FOUND', r);
  r = P.pickPrice({ jobValue: 'TBD', leadPrice: '$32.50' }, [], { leadPrice: '$32.50' });
  ok('the Thumbtack lead cost is never used as the price', r.cents === 0 && r.source === 'none', r);
}

console.log('\nREPORT LINE');
{
  const line = P.reportLine('L123', { cents: 420000, source: 'lead job value' }, { email: 'would fill', leadCost: '$32.50' });
  ok('one line per CRM ID with the price and its source', /^L123 \| price \$4,200\.00 \(lead job value\)/.test(line), line);
  ok('the lead cost is labelled as Thumbtack\'s charge', /Thumbtack lead cost \$32\.50/.test(line), line);
  const none = P.reportLine('L9', { cents: 0, source: 'none' }, {});
  ok('a lead with no price is flagged', /NO PRICE FOUND/.test(none), none);
}

console.log('\nSCRIPT');
{
  const src = fs.readFileSync(path.join(ROOT, 'scripts/backfill-thumbtack-lead-email.js'), 'utf8');
  ok('the backfill script uses the price pick', /_thumbtack-backfill-price/.test(src) && /pickPrice\(/.test(src));
  ok('the price fills a blank job value only', /jobValueSource/.test(src));
}

console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
