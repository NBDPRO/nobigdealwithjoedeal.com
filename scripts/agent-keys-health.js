#!/usr/bin/env node
/**
 * scripts/agent-keys-health.js — READ-ONLY health check of the house bots'
 * CRM keys (Joe's live test 2026-12-12: six connectors failed with
 * "MCP error -32000: Connection closed" after OAuth discovery; see
 * documentation/qa/crm-live-test-2026-12-12/BUG-LOG.md, "Bot connectors").
 *
 * For each house bot it lists every agent_keys doc in NBD's company and says
 * whether /api/mcp would let that key in today, using the server's own rules:
 *   active, createdBy (shortened uid), keyCreatorAllowed (enabled creator,
 *   platform admin or same company), platform / label, createdAt, lastUsedAt,
 *   revokedAt; then the company switch (agent_settings.enabled), the runtime
 *   pauses (agent_settings paused / pausedPlatforms / pausedBots) and
 *   feature_flags/global.agentMcpDisabled.
 *
 * It WRITES NOTHING: there is no --apply. It never prints a key, a key
 * prefix or a full hash (the doc id is cut to 8 hex characters, as the audit
 * rows cut it to 12). A key can't be recovered from what it prints.
 *
 *   node scripts/agent-keys-health.js            # NBD's company, all 8 house bots
 *   node scripts/agent-keys-health.js --json     # same, as JSON
 *
 * Env: Application Default Credentials (gcloud auth application-default login)
 * with read access to Firestore; NBD_PROJECT overrides the project id.
 */
'use strict';
const path = require('path');
const { initAdmin, getFirestore, getAuth } = require('./_admin');

const PROJECT = process.env.NBD_PROJECT || 'nobigdeal-pro';
const NBD = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const L = require(path.join(__dirname, '..', 'functions', 'agent-mcp-logic.js'));
const { keyCreatorAllowed } = require(path.join(__dirname, '..', 'functions', 'member-offboarding.js'));

const HOUSE = Object.keys(L.BOTS).filter((id) => !L.isPersonalBot(id));
const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (t instanceof Date ? t.getTime() : null));
const day = (t) => { const v = ms(t); return v ? new Date(v).toISOString().slice(0, 16).replace('T', ' ') + 'Z' : '-'; };

async function main() {
  initAdmin({ projectId: PROJECT });
  const db = getFirestore();
  const [snap, settingsSnap, flagsSnap] = await Promise.all([
    db.collection('agent_keys').where('companyId', '==', NBD).get(),
    db.doc('agent_settings/' + NBD).get(),
    db.doc('feature_flags/global').get(),
  ]);
  const settings = settingsSnap.exists ? settingsSnap.data() : {};
  const flags = flagsSnap.exists ? flagsSnap.data() : {};
  const creators = new Map();
  async function creator(uid) {
    if (!uid) return null;
    if (!creators.has(uid)) {
      let u = null;
      try { u = await getAuth().getUser(uid); } catch (e) { if (!(e && e.code === 'auth/user-not-found')) throw e; }
      creators.set(uid, u);
    }
    return creators.get(uid);
  }
  const rows = [];
  for (const d of snap.docs) {
    const k = d.data();
    if (HOUSE.indexOf(k.botId) === -1) continue;
    const allowed = keyCreatorAllowed(k, await creator(k.createdBy));
    const paused = L.pauseDecision({ settings, flags, platform: L.keyPlatform(k), botId: k.botId });
    rows.push({
      bot: k.botId, key: d.id.slice(0, 8), active: k.active === true, platform: L.keyPlatform(k), label: k.label || '',
      createdBy: k.createdBy ? String(k.createdBy).slice(0, 6) + '…' : '(server)', keyCreatorAllowed: allowed,
      createdAt: day(k.createdAt), lastUsedAt: day(k.lastUsedAt), revokedAt: day(k.revokedAt),
      wouldConnect: k.active === true && allowed && settings.enabled !== false, toolCallsPaused: paused ? true : false,
    });
  }
  const report = {
    project: PROJECT,
    companySwitchOn: settings.enabled !== false,
    paused: settings.paused === true, pausedPlatforms: settings.pausedPlatforms || [], pausedBots: settings.pausedBots || [],
    agentMcpDisabled: flags.agentMcpDisabled === true,
    bots: HOUSE.map((b) => ({ bot: b, keys: rows.filter((r) => r.bot === b), anyKeyWouldConnect: rows.some((r) => r.bot === b && r.wouldConnect) })),
  };
  if (process.argv.includes('--json')) { console.log(JSON.stringify(report, null, 2)); return; }
  console.log('Project ' + report.project + ' · company switch ' + (report.companySwitchOn ? 'on' : 'OFF') + ' · paused ' + report.paused
    + ' · pausedPlatforms [' + report.pausedPlatforms.join(', ') + '] · pausedBots [' + report.pausedBots.join(', ') + '] · agentMcpDisabled ' + report.agentMcpDisabled);
  report.bots.forEach((b) => {
    console.log('\n' + b.bot + (b.anyKeyWouldConnect ? '  (at least one key would connect)' : '  (NO key would connect: every call gets a 401)'));
    if (!b.keys.length) console.log('  no keys');
    b.keys.forEach((r) => console.log('  ' + r.key + '  active=' + r.active + '  creatorAllowed=' + r.keyCreatorAllowed + '  platform=' + r.platform
      + (r.label ? ' (' + r.label + ')' : '') + '  createdBy=' + r.createdBy + '  created ' + r.createdAt + '  lastUsed ' + r.lastUsedAt
      + (r.active ? '' : '  revoked ' + r.revokedAt) + (r.toolCallsPaused ? '  TOOL CALLS PAUSED' : '')));
  });
}

main().catch((e) => { console.error('agent-keys-health failed:', e && e.message); process.exit(1); });
