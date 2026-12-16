/**
 * Firestore rules - the leads/{id} UPDATE rule's expression budget (2026-12-10).
 *
 * Firestore refuses a write once its rules have evaluated 1000 expressions
 * ("maximum of 1000 expressions to evaluate has been reached"), whatever the
 * rules would have decided. By December 2026 the lead update rule cost 890 to
 * 964 (owner to manager) for a plain {notes} edit of a fully worked customer
 * record and over 1000 for the Lead Source Fixer answer, the project-page consent tick and a
 * manager's customer id mint: valid writes, denied, with no rule at fault.
 * The write-up is documentation/audit/LEAD-RULE-EXPRESSION-LIMIT-2026-12-10.md.
 *
 * This suite replays every client writer of a lead (tests/lib/lead-update-world.js:
 * the write shape each one sends, by every kind of account) and holds five lines:
 *
 *   A. the valid writes the limit used to deny are allowed;
 *   B. HEADROOM: on the two costliest records (fully worked; fully worked with
 *      its time fields cleared to ''), every writer shape still passes for
 *      every account that may send it after HEADROOM_FLOOR more expressions
 *      are added to the rule (the variant rules are built here, at test time).
 *      If this fails after a rules change, the change ate the margin: make the
 *      new check cheaper or run it only when its own fields change (see the
 *      write-up). Do not lower the floor;
 *   C. every writer shape is allowed on a six-field record as well;
 *   D. every write that must be denied is denied, by the rule and not by the
 *      limit, and (the control) the same account's plain edit of the same
 *      record is allowed, so the deny is the write's own doing;
 *   E. an account that may not send a write is denied it, by the rule and not
 *      by the limit.
 *
 * RUN (throwaway emulator):
 *   cd tests
 *   firebase emulators:exec --only firestore --project nbd-leadbudget-test \
 *     'node firestore-rules.lead-update-budget.test.js'
 * RULES_PATH=<file> points it at another rules file (red-before evidence).
 */
const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const { setDoc, updateDoc, doc, setLogLevel } = require('firebase/firestore');
const fs = require('fs');
const path = require('path');
const World = require('./lib/lead-update-world');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-leadbudget-test';
{
  const rc = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../.firebaserc'), 'utf8'));
  if (Object.values(rc.projects || {}).includes(PROJECT_ID)) {
    throw new Error('refusing to load test rules into the app project "' + PROJECT_ID + '"');
  }
}

// The margin every valid write must leave, in expressions (the unit the limit counts; one more
// `&& someBool` on the rule is 3 of them, one more field in a "did not change" list is 1).
const HEADROOM_FLOOR = 250;
const COSTLIEST = 'full';
// Which record costs most depends on the rule: 'full' on the old one, 'fullBlank' (see the fixture) on the
// restructured one. The headroom line holds on both.
const COSTLIEST_RECORDS = ['full', 'fullBlank'];
const SMALLEST = 'minimal';

// The valid writes the limit denies on main at bb6d977e443 (2026-12-15): every cell (write shape x account x record) that
// main's rule refuses with "maximum of 1000 expressions" on this fixture, unpadded. 78 cells: 62 on the fully worked record
// and 16 on the same record with its time fields cleared, 19 write shapes, measured exactly (the filler method in the audit
// note) with the emulator the repo's tests/ tooling installs. Line A names them all, so the suite is red on main for every
// one of them, and line B (padded) fails on main for these and for every cell near them. [write shape (the start of its id in
// the fixture), { record: [accounts] }]
const LIMIT_BUG = [
  ['Lead Source Fixer answer with note {confirmedSource, confirmedSourceNote, confirmedSourceBy, confirmedSourceAt}', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'], fullBlank: ['solo', 'soloDoc', 'soloClaim'] }],
  ['Lead Source Fixer answer, no note', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'] }],
  ['Lead Source Fixer clear {confirmedSource:null, ..}', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'] }],
  ['(PR 3427) catch-up source answer {confirmedSource.., updatedAt}', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'] }],
  ['Lead Source Fixer answer, Referral with a 300 character note and a 100 character referrer {…, confirmedSourceReferrer}', { full: ['solo', 'soloDoc', 'soloClaim', 'adminOwn', 'adminRep', 'adminNullCoOwn'], fullBlank: ['solo', 'soloDoc', 'soloClaim', 'adminRep'] }],
  ['Lead Source Fixer answer, Door knock with a referrer, no note', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'], fullBlank: ['solo', 'soloDoc', 'soloClaim'] }],
  ['Lead Source Fixer answer, one of the nine added sources with a note, referrer key absent', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'], fullBlank: ['solo', 'soloDoc', 'soloClaim'] }],
  ['Lead Source Fixer answer over a stored referrer: the referrer is cleared {…, confirmedSourceReferrer:null}', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'] }],
  ['Lead Source Fixer answer, Referral with a new referrer over a stored one', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'], fullBlank: ['solo', 'soloDoc', 'soloClaim'] }],
  ['Lead Source Fixer Undo over a stored referrer, all five keys {confirmedSource:null, …, confirmedSourceReferrer:null}', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'] }],
  ['(PR 3427) catch-up source Undo {confirmedSource:null, ..., updatedAt}', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'] }],
  ['PIN: a stored "yelp" answered again with a current source', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'] }],
  ['PIN: a stored "yelp" cleared', { full: ['solo', 'soloDoc', 'soloClaim', 'adminRep'] }],
  ['customer id mint, own reserved prefix {customerId}', { full: ['manager'] }],
  ['project page consent {projectConsent:{on, by, at}, updatedAt}', { full: ['solo', 'soloDoc', 'soloClaim'] }],
  ['attic record, scope raised {atticCheck, scope:reroof}', { full: ['manager'] }],
  ['PIN: scope changed within a rank {scope: gutters} (stored siding)', { full: ['manager'] }],
  ['PIN: scope raised one rank {scope: repair} (stored gutters)', { full: ['manager'] }],
  ['PIN: scope first set on a lead that has none {scope: repair}', { full: ['manager'] }],
];

// A deny lists every matching allow statement once per evaluation pass:
//   "<reason> for 'update' @ L977, <reason> for 'update' @ L5265, <reason> for 'update' @ L977, ..."
// The emulator evaluates twice and the LAST pass decides, so a deny is "by the limit" only when an entry of the
// last pass is the limit. If the message cannot be split into passes, any mention of the limit counts.
const LIMIT_TEXT = 'maximum of 1000 expressions';
function denyReason(e) {
  const flat = String((e && e.message) || e).split(/\s+/).join(' ');
  const body = (flat.split('PERMISSION_DENIED:')[1] || flat).trim();
  const entries = [];
  const re = /(.*?) for '\w+' @ L(\d+)(?:, |$)/g;
  let m;
  while ((m = re.exec(body))) entries.push({ reason: m[1].trim(), line: m[2] });
  if (!entries.length) return { byLimit: body.indexOf(LIMIT_TEXT) >= 0, why: body.slice(0, 140) };
  const passes = entries.filter((en) => en.line === entries[0].line).length;
  const last = entries.slice(entries.length - entries.length / passes);
  const byLimit = last.some((en) => en.reason.indexOf(LIMIT_TEXT) >= 0);
  return { byLimit, why: byLimit ? 'the 1000-expression limit' : (last.find((en) => en.reason !== 'false') || last[0]).reason.slice(0, 140) };
}

const results = [];
const tally = {};
function record(section, label, ok, note) {
  results.push({ section, label, ok, note });
  const t = tally[section] || (tally[section] = { pass: 0, fail: 0 });
  if (ok) t.pass++; else t.fail++;
}

async function run() {
  setLogLevel('silent');
  const rulesText = fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8');
  const emu = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  const hostCfg = { host: emu[0], port: Number(emu[1]) || 8080 };
  const real = await initializeTestEnvironment({ projectId: PROJECT_ID, firestore: Object.assign({ rules: rulesText }, hostCfg) });
  const padded = await initializeTestEnvironment({ projectId: PROJECT_ID + '-pad', firestore: Object.assign({ rules: World.withExtraExpressions(rulesText, HEADROOM_FLOOR) }, hostCfg) });

  const actorOf = (id) => World.ACTORS.find((a) => a.id === id);
  const writeOf = (start) => {
    const hit = World.WRITES.filter((w) => w.id.startsWith(start));
    if (hit.length !== 1) throw new Error('"' + start + '" names ' + hit.length + ' writer shapes');
    return hit[0];
  };
  const PLAIN = writeOf('notes edit');

  // One attempt: seed the lead (admin), send the write as the actor, report allowed / denied and why.
  let seq = 0;
  function attempter(env, adb) {
    const dbs = {};
    const dbOf = (a) => dbs[a.id] || (dbs[a.id] = (a.uid ? env.authenticatedContext(a.uid, a.claims || {}) : env.unauthenticatedContext()).firestore());
    return async (actor, fullness, spec, opts) => {
      const rec = World.record(fullness, actor.leadOwner, actor.companyId);
      const c = World.contextFor(actor, rec);
      const prep = opts && 'prep' in opts ? opts.prep : spec.prep;
      if (prep) prep(rec, c);
      const id = 'L' + (++seq);
      await setDoc(doc(adb, 'leads/' + id), rec);
      try { await updateDoc(doc(dbOf(actor), 'leads/' + id), spec.patch(c)); return { allowed: true }; }
      catch (e) {
        if (!e || e.code !== 'permission-denied') throw e;
        return Object.assign({ allowed: false }, denyReason(e));
      }
    };
  }
  async function inEnv(env, jobs) {
    await env.withSecurityRulesDisabled(async (admin) => {
      const adb = admin.firestore();
      const seed = World.tenantDocs();
      for (const p of Object.keys(seed)) await setDoc(doc(adb, p), seed[p]);
      const attempt = attempter(env, adb);
      let next = 0;
      const worker = async () => { while (next < jobs.length) await jobs[next++](attempt); };
      await Promise.all(Array.from({ length: 6 }, worker));
    });
  }
  const expectAllowed = (section, label, out) => record(section, label, out.allowed, out.allowed ? '' : 'was denied: ' + out.why);
  const expectRuleDeny = (section, label, out) => record(section, label, !out.allowed && !out.byLimit,
    out.allowed ? 'WAS ALLOWED' : 'denied only by the 1000-expression limit, not by the rule');

  const realJobs = [];
  const paddedJobs = [];

  // A. the valid writes the limit used to deny
  for (const [start, byRecord] of LIMIT_BUG) {
    const spec = writeOf(start);
    for (const fullness of Object.keys(byRecord)) {
      for (const actor of byRecord[fullness].map(actorOf)) {
        realJobs.push(async (attempt) => expectAllowed('A', spec.id + ' | ' + actor.label + ' | ' + fullness + ' record', await attempt(actor, fullness, spec)));
      }
    }
  }
  // B. headroom on the costliest records, and C. the same shapes on the smallest one
  for (const spec of World.WRITES) {
    for (const actor of World.ACTORS.filter((a) => World.expectAllow(spec.audience, a.cls))) {
      for (const fullness of COSTLIEST_RECORDS) {
        paddedJobs.push(async (attempt) => expectAllowed('B', spec.id + ' | ' + actor.label + ' | ' + fullness + ' record + ' + HEADROOM_FLOOR + ' expressions', await attempt(actor, fullness, spec)));
      }
      realJobs.push(async (attempt) => expectAllowed('C', spec.id + ' | ' + actor.label + ' | ' + SMALLEST + ' record', await attempt(actor, SMALLEST, spec)));
    }
  }
  // D. must-deny, with its control
  for (const spec of World.MUST_DENY) {
    for (const actor of spec.actors.map(actorOf)) {
      for (const fullness of [SMALLEST, COSTLIEST]) {
        const where = ' | ' + actor.label + ' | ' + fullness + ' record';
        realJobs.push(async (attempt) => expectRuleDeny('D', 'DENY ' + spec.id + where, await attempt(actor, fullness, spec)));
        if (spec.control === 'plain') realJobs.push(async (attempt) => expectAllowed('D', 'control (plain edit of the same record) for: ' + spec.id + where, await attempt(actor, fullness, PLAIN, { prep: spec.prep })));
        if (spec.control === 'record') realJobs.push(async (attempt) => expectAllowed('D', 'control (same write, record not prepared) for: ' + spec.id + where, await attempt(actor, fullness, spec, { prep: null })));
      }
    }
  }
  // E. the wrong account for a writer shape
  for (const spec of World.WRITES) {
    for (const actor of World.ACTORS.filter((a) => !World.expectAllow(spec.audience, a.cls))) {
      realJobs.push(async (attempt) => expectRuleDeny('E', 'DENY ' + spec.id + ' | ' + actor.label + ' | ' + COSTLIEST + ' record', await attempt(actor, COSTLIEST, spec)));
    }
  }

  await inEnv(real, realJobs);
  await inEnv(padded, paddedJobs);
  await real.cleanup();
  await padded.cleanup();

  const TITLE = {
    A: 'A. valid writes the limit used to deny are allowed',
    B: 'B. headroom: every writer shape, every account that may send it, the two costliest records, + ' + HEADROOM_FLOOR + ' expressions',
    C: 'C. every writer shape on a six-field record',
    D: 'D. must-deny writes: denied by the rule (not the limit), each with a positive control',
    E: 'E. the wrong account for a writer shape: denied by the rule (not the limit)',
  };
  const bad = results.filter((r) => !r.ok);
  for (const s of Object.keys(TITLE)) {
    const t = tally[s] || { pass: 0, fail: 0 };
    console.log((t.fail ? '  ✗ ' : '  ✓ ') + TITLE[s] + ': ' + t.pass + '/' + (t.pass + t.fail));
    bad.filter((r) => r.section === s).slice(0, 40).forEach((r) => console.log('      ✗ ' + r.label + '  >>> ' + r.note));
    if (t.fail > 40) console.log('      ... and ' + (t.fail - 40) + ' more');
  }
  console.log('\nlead update budget rules: ' + (results.length - bad.length) + '/' + results.length + ' passed');
  if (bad.length) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
