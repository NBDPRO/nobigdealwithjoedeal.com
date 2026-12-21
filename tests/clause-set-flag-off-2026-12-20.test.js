/**
 * tests/clause-set-flag-off-2026-12-20.test.js — scripts/clause-set-flag-off.js
 * (J-036): a dry run never writes; --write sets ONLY docClauseSetV1 to false on
 * the one account's feature_flags doc (merge), and reads it back; an account
 * that is already off is left alone; _default and paths are refused.
 *
 * Run: node tests/clause-set-flag-off-2026-12-20.test.js
 */
'use strict';

const path = require('path');
const S = require(path.join(__dirname, '..', 'scripts', 'clause-set-flag-off.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

function fakeDb(initial) {
  const store = Object.assign({}, initial);
  const writes = [];
  return {
    store, writes,
    doc(p) {
      return {
        async get() { return { exists: store[p] !== undefined, data: () => store[p] }; },
        async set(v, opts) { writes.push({ p, v, opts }); store[p] = (opts && opts.merge) ? Object.assign({}, store[p], v) : v; }
      };
    }
  };
}
const quiet = () => {};
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const ON = { docEvidenceFoundation: true, docClauseSetV1: true, docAtticAckV1: true, docSignPanelV1: true, docCardFeeV1: true };

(async () => {
  console.log('\nclause-set-flag-off script');
  ok('defaults to NBD\'s account, dry run', S.parseArgs([]).uid === NBD && S.parseArgs([]).write === false);
  ok('--write and --uid parse', S.parseArgs(['--uid=abc', '--write']).uid === 'abc' && S.parseArgs(['--write']).write === true);
  let threw = false; try { S.parseArgs(['--uid=_default']); } catch (_) { threw = true; }
  ok('refuses _default (would switch every account)', threw);
  threw = false; try { S.parseArgs(['--uid=a/b']); } catch (_) { threw = true; }
  ok('refuses a path', threw);

  let db = fakeDb({ ['feature_flags/' + NBD]: Object.assign({}, ON) });
  let r = await S.run({ db, uid: NBD, write: false, log: quiet });
  ok('dry run on an ON account writes nothing', r.wrote === false && db.writes.length === 0 && r.plan.isOn === true);

  r = await S.run({ db, uid: NBD, write: true, log: quiet });
  const after = db.store['feature_flags/' + NBD];
  ok('--write sets docClauseSetV1 false with merge', r.wrote === true && db.writes.length === 1 && db.writes[0].opts && db.writes[0].opts.merge === true && after.docClauseSetV1 === false);
  ok('...and writes no other field', Object.keys(db.writes[0].v).join() === 'docClauseSetV1');
  ok('...every other flag is left as it was', after.docEvidenceFoundation === true && after.docAtticAckV1 === true && after.docSignPanelV1 === true && after.docCardFeeV1 === true);
  ok('...and reads it back', r.readBack === false);

  db = fakeDb({ ['feature_flags/' + NBD]: { docClauseSetV1: false } });
  r = await S.run({ db, uid: NBD, write: true, log: quiet });
  ok('already off → nothing written, even with --write', r.wrote === false && db.writes.length === 0);
  db = fakeDb({});
  r = await S.run({ db, uid: 'someone', write: true, log: quiet });
  ok('no flag doc → nothing written', r.wrote === false && db.writes.length === 0);
  db = fakeDb({ 'feature_flags/x': { docClauseSetV1: 'true' } });
  r = await S.run({ db, uid: 'x', write: true, log: quiet });
  ok('a string "true" already reads off (only boolean true is on) → nothing written', r.wrote === false && db.writes.length === 0);

  db = fakeDb({ 'feature_flags/_default': { docClauseSetV1: true }, ['feature_flags/' + NBD]: { docClauseSetV1: true } });
  const lines = [];
  r = await S.run({ db, uid: NBD, write: false, log: (m) => lines.push(m) });
  ok('a platform-wide ON in _default is shown, never written', lines.some((l) => /_default\.docClauseSetV1: true/.test(l)) && db.writes.length === 0);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})();
