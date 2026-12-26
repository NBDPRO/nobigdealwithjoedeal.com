/**
 * integrations/slack-scope.js — whose data may go to the ops Slack.
 *
 * SLACK_WEBHOOK_URL is one webhook: NBD's own ops channel. The signed-job,
 * hail and storm-briefing alerts read leads, and before 2026-12-25 the
 * signed-job and hail alerts read every company's leads, so another NBD Pro
 * company's customer addresses would have reached NBD's Slack once the
 * webhook was set. These helpers keep those three alerts to NBD's own
 * company. Pure; tests/slack-alerts-nbd-only-2026-12-25.test.js.
 */
'use strict';

const { NBD_OWNER_UID } = require('../tenant-ops-logic');

// A lead is NBD's when its companyId is NBD's. A lead with no companyId is
// NBD's only when NBD's owner created it (older leads predate companyId).
function isNbdLead(lead, ownerUid) {
  if (!lead) return false;
  const owner = String(ownerUid || NBD_OWNER_UID);
  if (lead.companyId) return String(lead.companyId) === owner;
  return !!lead.userId && String(lead.userId) === owner;
}

// An alert or event naming no company is the platform's own (NBD's).
function isNbdCompanyId(companyId, ownerUid) {
  if (!companyId) return true;
  return String(companyId) === String(ownerUid || NBD_OWNER_UID);
}

// The hail matches that may go in the Slack summary: NBD's leads only.
function nbdHailHits(hits, ownerUid) {
  return (hits || []).filter((h) => h && isNbdLead({ companyId: h.companyId, userId: h.ownerUid }, ownerUid));
}

module.exports = { isNbdLead, isNbdCompanyId, nbdHailHits };
