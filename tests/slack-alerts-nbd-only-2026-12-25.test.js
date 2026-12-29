/**
 * tests/slack-alerts-nbd-only-2026-12-25.test.js
 *
 * SLACK_WEBHOOK_URL is NBD's own ops channel. The signed-job alert fired for
 * any company's lead and the hail summary listed every company's lead
 * addresses, so once the webhook was set another NBD Pro company's customer
 * data would have reached NBD's Slack. The storm briefing already looked up
 * one company's leads, but would brief an alert another company owned.
 * All three now post only NBD's own data (functions/integrations/slack-scope.js).
 * Synthetic data; no network (fetch is stubbed).
 *
 * Run: node tests/slack-alerts-nbd-only-2026-12-25.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
process.env.NBD_OWNER_UID = 'OWNER';
process.env.SLACK_WEBHOOK_URL = 'https://hooks.example.test/T000/B000/xyz';

const posts = [];
global.fetch = async (url, opts) => { posts.push({ url, body: opts && opts.body }); return { ok: true, status: 200 }; };

const FN = path.join(__dirname, '..', 'functions', 'integrations');
const Scope = require(path.join(FN, 'slack-scope.js'));
const Slack = require(path.join(FN, 'slack.js'));
const Briefing = require(path.join(FN, 'storm-briefing.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}

function written(before, after) {
  const snap = (d) => (d ? { exists: true, data: () => Object.assign({}, d) } : { exists: false, data: () => undefined });
  return { data: { before: snap(before), after: snap(after) }, params: { leadId: 'L1' } };
}

(async () => {
  console.log('\nwhose lead is NBD\'s');
  ok('companyId is NBD\'s → NBD', Scope.isNbdLead({ companyId: 'OWNER' }) === true);
  ok('another companyId → not NBD, even if NBD\'s owner created it', Scope.isNbdLead({ companyId: 'co-other', userId: 'OWNER' }) === false);
  ok('no companyId, created by NBD\'s owner → NBD', Scope.isNbdLead({ userId: 'OWNER' }) === true);
  ok('no companyId, created by someone else → not NBD', Scope.isNbdLead({ userId: 'rep-elsewhere' }) === false);
  ok('no companyId and no creator → not NBD', Scope.isNbdLead({}) === false);
  ok('an alert naming no company is the platform\'s own', Scope.isNbdCompanyId(undefined) === true && Scope.isNbdCompanyId('OWNER') === true);
  ok('an alert naming another company is not', Scope.isNbdCompanyId('co-other') === false);

  console.log('\nsigned-job alert');
  posts.length = 0;
  await Slack.slack_onLeadWon.run(written(
    { companyId: 'co-other', userId: 'rep2', stage: 'inspected', address: '9 Their St' },
    { companyId: 'co-other', userId: 'rep2', stage: 'contract_signed', address: '9 Their St', jobValue: 12000 }));
  ok('another company\'s signed job posts nothing', posts.length === 0, posts.length + ' post(s)');
  await Slack.slack_onLeadWon.run(written(
    { userId: 'rep2', stage: 'inspected', address: '8 Legacy Rd' },
    { userId: 'rep2', stage: 'won', address: '8 Legacy Rd' }));
  ok('an old lead with no companyId from another creator posts nothing', posts.length === 0, posts.length + ' post(s)');
  await Slack.slack_onLeadWon.run(written(
    { companyId: 'OWNER', userId: 'OWNER', stage: 'inspected', address: '1 Our St' },
    { companyId: 'OWNER', userId: 'OWNER', stage: 'contract_signed', address: '1 Our St', jobValue: 9000 }));
  ok('NBD\'s own signed job still posts once', posts.length === 1, posts.length + ' post(s)');
  ok('and it carries NBD\'s address, nobody else\'s', posts[0] && /1 Our St/.test(posts[0].body) && !/Their St/.test(posts[0].body));

  console.log('\nhail summary');
  const hits = [
    { leadId: 'a', address: '1 Our St', sizeInches: 1.5, companyId: 'OWNER', ownerUid: 'OWNER' },
    { leadId: 'b', address: '9 Their St', sizeInches: 2.0, companyId: 'co-other', ownerUid: 'rep2' },
    { leadId: 'c', address: '8 Legacy Rd', sizeInches: 1.2, companyId: null, ownerUid: 'OWNER' },
    { leadId: 'd', address: '7 Unknown Ln', sizeInches: 1.1, companyId: null, ownerUid: 'rep3' },
  ];
  const kept = Scope.nbdHailHits(hits).map((h) => h.leadId).join(',');
  ok('only NBD\'s hail matches go to Slack', kept === 'a,c', kept);
  const hailSrc = fs.readFileSync(path.join(FN, 'hail-cron.js'), 'utf8');
  ok('the hail summary is built from the NBD-only list', /const slackHits = nbdHailHits\(newHits\)/.test(hailSrc) && /companyId: lead\.companyId \|\| null/.test(hailSrc));

  console.log('\nstorm briefing');
  posts.length = 0;
  let threw = null;
  try {
    await Briefing.stormBriefing_onAlertSent.run({ data: { data: () => ({ alertId: 'A1', companyId: 'co-other', zip: '45202' }) }, params: { id: 'x' } });
  } catch (e) { threw = e; }
  ok('an alert another company owns is not briefed (and touches nothing)', !threw && posts.length === 0, threw ? threw.message : posts.length + ' post(s)');

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
