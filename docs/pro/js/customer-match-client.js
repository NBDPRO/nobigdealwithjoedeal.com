/**
 * customer-match-client.js — the browser side of the one duplicate-customer
 * check (Jo, 2026-12-15). Add Lead, CSV import and payment backfill ask the
 * server (checkCustomerMatch in functions/customer-match-fns.js, rule in
 * functions/customer-match-logic.js) before they create a customer, so no
 * browser path decides on its own.
 *
 *   NBDCustomerMatch.check(probe, { source, excludeId })   → result | null
 *   NBDCustomerMatch.checkMany(probes, { source })          → [result] | null
 *
 * result = { decision: 'attach'|'review'|'create', leadId, candidateIds, reasons }
 * null   = the server could not be asked (offline, App Check, an old deploy):
 *          the caller falls back to its local check, as before.
 *
 * Exposes: window.NBDCustomerMatch
 */
(function () {
  'use strict';
  if (window.NBDCustomerMatch && window.NBDCustomerMatch.__v === 1) return;

  const PROBE_KEYS = ['firstName', 'lastName', 'name', 'address', 'street', 'city', 'state', 'zip', 'phone', 'altPhone', 'email', 'source'];
  const MAX_BATCH = 300;

  function probeOf(rec) {
    const out = {};
    if (!rec || typeof rec !== 'object') return out;
    PROBE_KEYS.forEach((k) => {
      const v = rec[k];
      if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 200);
      else if (typeof v === 'number') out[k] = String(v);
    });
    return out;
  }

  async function callable() {
    if (!window._functions || !window._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      window._functions = window._functions || mod.getFunctions();
      window._httpsCallable = window._httpsCallable || mod.httpsCallable;
    }
    return window._httpsCallable(window._functions, 'checkCustomerMatch');
  }

  async function ask(payload) {
    try {
      const call = await callable();
      const res = ((await call(payload)) || {}).data || {};
      return res.ok === true && Array.isArray(res.results) ? res.results : null;
    } catch (e) {
      console.warn('[customer-match] server check unavailable; using the local check:', e && (e.code || e.message));
      return null;
    }
  }

  async function check(rec, opts) {
    const o = opts || {};
    const results = await ask({ probe: probeOf(rec), source: o.source || 'add-lead', excludeId: o.excludeId || '' });
    return results && results[0] ? results[0] : null;
  }

  async function checkMany(recs, opts) {
    const o = opts || {};
    const list = (recs || []).map(probeOf);
    const out = [];
    for (let i = 0; i < list.length; i += MAX_BATCH) {
      const part = await ask({ probes: list.slice(i, i + MAX_BATCH), source: o.source || 'csv-import' });
      if (!part) return null;
      out.push.apply(out, part);
    }
    return out;
  }

  window.NBDCustomerMatch = { __v: 1, check, checkMany, probeOf };
})();
