'use strict';
/**
 * A recording fake of the firebase-admin Firestore surface the read-only CRM
 * scripts use (collection / where / doc / get), for
 * tests/stage-history-actor-2026-12-14.test.js and
 * tests/crm-g1-p0-2026-12-14.test.js. Every write-shaped call (set, update,
 * add, delete, create, batch, runTransaction, bulkWriter) is recorded, so a
 * test can assert a script wrote nothing.
 */
const path = require('path');

function make(data) {
  const writes = [];
  const rec = (what) => (...args) => { writes.push(what); return Promise.resolve({ args }); };
  const snap = (rows) => ({ docs: rows.map((r) => ({ id: r.id, data: () => r.data })), size: rows.length, empty: !rows.length });
  const W = { set: rec('set'), update: rec('update'), add: rec('add'), delete: rec('delete'), create: rec('create') };
  function leadsQuery() {
    const q = Object.assign({ where: () => q, limit: () => q, orderBy: () => q, get: async () => snap(data.leads || []) }, W);
    return q;
  }
  const db = {
    batch: () => { writes.push('batch'); return Object.assign({ commit: rec('commit') }, W); },
    runTransaction: rec('runTransaction'),
    bulkWriter: () => { writes.push('bulkWriter'); return W; },
    collection(name) {
      if (name !== 'leads') return Object.assign({ where: () => this.collection(name), get: async () => snap([]), doc: () => ({ get: async () => ({ exists: false }) }) }, W);
      const q = leadsQuery();
      q.doc = (id) => Object.assign({
        get: async () => ({ exists: true, id, data: () => ((data.leads || []).find((l) => l.id === id) || {}).data }),
        collection: (sub) => Object.assign({ get: async () => snap(((data[sub] || {})[id]) || []), where: function () { return this; } }, W),
      }, W);
      return q;
    },
  };
  return { db, writes };
}

/** Run a script's exported main() against `db`, capturing console.log. */
async function runMain(scriptPath, db, logs, argv) {
  const adminPath = path.join(path.dirname(scriptPath), '_admin.js');
  const prevAdmin = require.cache[adminPath];
  require.cache[adminPath] = { id: adminPath, filename: adminPath, loaded: true, exports: { initAdmin() {}, getFirestore: () => db } };
  delete require.cache[scriptPath];
  const prevArgv = process.argv;
  const prevLog = console.log;
  process.argv = [prevArgv[0], scriptPath].concat(argv || []);
  console.log = (...a) => logs.push(a.join(' '));
  let error = null;
  try { await require(scriptPath).main(); } catch (e) { error = e; }
  finally {
    console.log = prevLog;
    process.argv = prevArgv;
    if (prevAdmin) require.cache[adminPath] = prevAdmin; else delete require.cache[adminPath];
  }
  return { error };
}

module.exports = { make, runMain };
