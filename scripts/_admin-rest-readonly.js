/**
 * scripts/_admin-rest-readonly.js: a read-only stand-in for scripts/_admin.js
 * where firebase-admin isn't installed (Google Cloud Shell). It can only read:
 * Firestore runQuery with one == filter, one document GET, one Storage GET,
 * with the signed-in gcloud account. Save it as _admin.js next to the script.
 */
'use strict';
const T = process.env.TK || require('child_process').execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const H = { Authorization: 'Bearer ' + T, 'Content-Type': 'application/json' };
const ROOT = 'https://firestore.googleapis.com/v1/projects/nobigdeal-pro/databases/(default)/documents';
const val = (v) => {
  if ('timestampValue' in v) { const m = Date.parse(v.timestampValue); return { toMillis: () => m }; }
  if ('integerValue' in v) return Number(v.integerValue);
  if ('nullValue' in v) return null;
  if ('mapValue' in v) return obj(v.mapValue.fields);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(val);
  return Object.values(v)[0];
};
const obj = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, val(v)]));
const snap = (d) => ({ id: d.name.split('/').pop(), exists: true, data: () => obj(d.fields) });
const bad = async (r) => { throw new Error(r.status + ' ' + (await r.text()).slice(0, 200)); };
const db = {
  collection: (c) => ({ where: (f, op, v) => ({ get: async () => {
    if (op !== '==') throw new Error('only ==');
    const r = await fetch(ROOT + ':runQuery', { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: c }], where: { fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: { stringValue: v } } } } }) });
    if (!r.ok) await bad(r);
    const rows = (await r.json()).filter((x) => x.document).map((x) => snap(x.document));
    console.log('read ' + c + ' by ' + f + ': ' + rows.length);
    return rows;
  } }) }),
  doc: (p) => ({ get: async () => { const r = await fetch(ROOT + '/' + p, { headers: H }); if (r.status === 404) return { exists: false }; if (!r.ok) await bad(r); return snap(await r.json()); } }),
};
let B = '';
module.exports = {
  initAdmin: (o) => { B = o.storageBucket; },
  getFirestore: () => db,
  getStorage: () => ({ bucket: () => ({ file: (p) => ({ download: async () => { const r = await fetch('https://storage.googleapis.com/storage/v1/b/' + B + '/o/' + encodeURIComponent(p) + '?alt=media', { headers: H }); if (!r.ok) await bad(r); return [Buffer.from(await r.arrayBuffer())]; } }) }) }),
};
