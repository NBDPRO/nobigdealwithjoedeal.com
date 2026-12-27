#!/usr/bin/env node
/**
 * scripts/audit-orphaned-lead-requests.js — how many original lead requests
 * outlived the customer they came from (J-058, 2026-12-27). READ ONLY.
 *
 * Until functions/lead-request-erase.js, permanently deleting a customer left
 * the request the card was made from (website form, Thumbtack, Yelp) with the
 * name, phone, email and address. That fix covers deletes from then on; this
 * counts what is already there. It changes nothing and has no write mode:
 * clearing the backlog is a separate step that needs Joe's OK.
 *
 * PRINTS COUNTS ONLY: no id, name, phone, email or address (this repo is
 * public and the output gets pasted). Contact fields are read only to compare
 * a request with the customers still in the CRM, in memory.
 *
 * A request whose card is missing is one of:
 *   deleted   the audit log shows that card being permanently deleted
 *   matched   no such record, but a customer still in that company has the same
 *             phone or email (requests attached before `attachedLeadId` existed)
 *   unknown   neither: deleted before the audit log's window, or never carded
 *
 * RUN (Cloud Shell, or anywhere gcloud is signed in; no installs):
 *   node scripts/audit-orphaned-lead-requests.js --project nobigdeal-pro
 */
'use strict';

const path = require('path');
const FN = path.join(__dirname, '..', 'functions');
const L = require(path.join(FN, 'lead-bridge-logic.js'));
const { aliasOf } = require(path.join(FN, 'lead-bridge-alias.js'));
const E = require(path.join(FN, 'lead-request-erase.js'));

const NBD_OWNER_UID = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';
const REQUEST_FIELDS = ['companyId', 'attachedLeadId', 'type', 'concern', 'isTest', 'erasedAt', 'phone', 'email'];
const LEAD_FIELDS = ['companyId', 'userId', 'deleted', 'phone', 'email'];

const phoneKey = (v) => { const d = String(v == null ? '' : v).replace(/\D/g, '').slice(-10); return d.length === 10 ? d : ''; };
const emailKey = (v) => String(v == null ? '' : v).trim().toLowerCase();

/**
 * Pure. rows: { id, ...fields } everywhere.
 * @param {{requests: Object<string, object[]>, leads: object[], merges: object[], deletedLeadIds: string[]}} inp
 */
function classify(inp, opts) {
  const nbd = (opts && opts.nbdOwnerUid) || NBD_OWNER_UID;
  const leads = new Map((inp.leads || []).map((l) => [l.id, l]));
  const keepers = new Map((inp.merges || []).map((m) => [String(m.dupId || ''), String(m.keepId || '')]));
  const deleted = new Set(inp.deletedLeadIds || []);
  const contacts = new Set();
  for (const l of leads.values()) {
    const t = E.cardTenant(l);
    if (phoneKey(l.phone)) contacts.add(t + '|p|' + phoneKey(l.phone));
    if (emailKey(l.email)) contacts.add(t + '|e|' + emailKey(l.email));
  }
  // The customer, or the one it was merged into, up to 5 merges on.
  const stillThere = (id) => {
    for (let hop = 0, cur = id; cur && hop < 5; hop++, cur = keepers.get(cur)) if (leads.has(cur)) return true;
    return false;
  };
  const out = { byCollection: {}, total: { stored: 0, notLeads: 0, erased: 0, hasCustomer: 0, deleted: 0, matched: 0, unknown: 0 } };
  for (const collection of Object.keys(inp.requests || {})) {
    const c = { stored: 0, notLeads: 0, erased: 0, hasCustomer: 0, deleted: 0, matched: 0, unknown: 0 };
    for (const d of inp.requests[collection]) {
      c.stored++;
      if (E.isErased(d)) { c.erased++; continue; }
      if (d.isTest === true || L.isFollowUpEvent(collection, d)
        || (collection === 'storm_alert_subscribers' && !L.shouldBridgeStorm(d))) { c.notLeads++; continue; }
      const cardId = aliasOf(d) || L.bridgeDocId(collection, d.id);
      if (stillThere(cardId)) { c.hasCustomer++; continue; }
      if (deleted.has(cardId)) { c.deleted++; continue; }
      const t = E.requestTenant(d, nbd);
      const p = phoneKey(d.phone), e = emailKey(d.email);
      if ((p && contacts.has(t + '|p|' + p)) || (e && contacts.has(t + '|e|' + e))) c.matched++;
      else c.unknown++;
    }
    out.byCollection[collection] = c;
    for (const k of Object.keys(c)) out.total[k] += c[k];
  }
  return out;
}

function report(r) {
  const cols = ['stored', 'notLeads', 'erased', 'hasCustomer', 'deleted', 'matched', 'unknown'];
  const lines = ['collection'.padEnd(26) + cols.map((k) => k.padStart(12)).join('')];
  const row = (name, c) => name.padEnd(26) + cols.map((k) => String(c[k]).padStart(12)).join('');
  for (const k of Object.keys(r.byCollection)) lines.push(row(k, r.byCollection[k]));
  lines.push(row('TOTAL', r.total));
  return lines.join('\n');
}

// Firestore REST, runQuery only (a read): cannot write.
function restReader(project, token) {
  const { decode } = require('./_firestore-rest.js');
  const root = 'projects/' + project + '/databases/(default)/documents';
  return async function readAll(collectionId, fields, equals) {
    const out = [];
    let cursor = null;
    for (;;) {
      const filters = Object.entries(equals || {}).map(([k, v]) => ({ fieldFilter: { field: { fieldPath: k }, op: 'EQUAL', value: { stringValue: v } } }));
      const q = {
        from: [{ collectionId }],
        select: { fields: (fields.length ? fields : ['__name__']).map((fieldPath) => ({ fieldPath })) },
        orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
        limit: 1000,
      };
      if (filters.length) q.where = filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters } };
      if (cursor) q.startAt = { values: [{ referenceValue: cursor }], before: false };
      const res = await fetch('https://firestore.googleapis.com/v1/' + root + ':runQuery', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ structuredQuery: q }),
      });
      if (!res.ok) throw new Error(collectionId + ': HTTP ' + res.status);
      const docs = (await res.json()).filter((x) => x.document).map((x) => x.document);
      for (const d of docs) {
        const row = {};
        for (const k of Object.keys(d.fields || {})) row[k] = decode(d.fields[k]);
        row.id = d.name.split('/').pop();
        out.push(row);
      }
      if (docs.length < 1000) return out;
      cursor = docs[docs.length - 1].name;
    }
  };
}

async function main() {
  const i = process.argv.indexOf('--project');
  const project = i > 0 ? process.argv[i + 1] : '';
  if (!project) throw new Error('--project is required');
  const token = require('child_process').execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
  const read = restReader(project, token);
  console.log('Reading ' + project + ' (read only)');
  const requests = {};
  for (const c of E.REQUEST_COLLECTIONS) requests[c] = await read(c, REQUEST_FIELDS);
  // Leads last: a card made while the requests were being read still counts as there.
  const deletions = await read('audit_log', ['ids', 'ts'], { type: 'lead', op: 'delete' });
  const merges = await read('customer_merges', ['dupId', 'keepId']);
  const leads = await read('leads', LEAD_FIELDS);
  const oldest = deletions.map((d) => new Date(d.ts).getTime()).filter(Number.isFinite).sort((a, b) => a - b)[0];
  console.log(report(classify({
    requests, leads, merges, deletedLeadIds: deletions.map((d) => String((d.ids || {}).leadId || '')).filter(Boolean),
  })));
  console.log('customers: ' + leads.length + ' (' + leads.filter((l) => l.deleted === true).length + ' in the Deleted bin)'
    + '; permanent deletes on record: ' + deletions.length + (oldest ? ' since ' + new Date(oldest).toISOString().slice(0, 10) : ''));
}

module.exports = { classify, report };
if (require.main === module) main().catch((e) => { console.error('FAILED: ' + e.message); process.exit(1); });
