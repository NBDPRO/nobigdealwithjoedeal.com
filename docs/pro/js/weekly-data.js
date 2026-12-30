/**
 * weekly-data.js — the Firestore reads/writes only the Weekly tab of the
 * lead-source fixer needs (2026-12-10). It ships in the lazy 'leadsourcefixer'
 * bundle (dark-features.js), before lead-source-fixer.js, so none of it is on
 * the dashboard's start-up path. The owner test and the tenant key come from
 * NBDNumbersData (numbers-data.js, eager): no NBDNumbersData = not the owner.
 *
 *   NBDWeeklyData.cleanAlerts(a)       → { costPerBookedMaxCents, volumeDropPct, zeroLeadSpend } (pure)
 *   NBDWeeklyData.loadWeeklyAlerts()   → cleaned settings | null (not the owner, or the read failed)
 *   NBDWeeklyData.saveWeeklyAlerts(a)  → Promise<bool>; writes only the fields present in `a`
 *   NBDWeeklyData.loadAppointments(fromMs) → the owner's Cal.com bookings starting at or after fromMs |
 *                                        [] (not the owner) | null (the read failed: never shown as 0 booked)
 *   NBDWeeklyData.loadMonthlySpend()   →{ 'YYYY-MM': { spendKey: cents } } | null (not the owner, or the read
 *                                        failed: never shown as "Not connected"; NBDNumbersData.loadSpend says {})
 *   NBDWeeklyData.loadSpendDoc()       → { months, credits, leadCounts } | null (the same doc, whole)
 *   NBDWeeklyData.saveSpendFields(ym, key, f) → Promise<bool>; writes only the maps present in `f` (yelp-months.js)
 *
 * Alert settings live at companies/{companyId}/owner_numbers/weekly_alerts,
 * the OWNER only (firestore.rules). Blank/0 = that alert is off.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  // Billed cash, free ad credit used, and the platform's own lead count: { 'YYYY-MM': { spendKey: number } } each.
  var SPEND_MAPS = ['months', 'credits', 'leadCounts'];
  function N() { return window.NBDNumbersData || null; }
  function uid() { return (window._user && window._user.uid) || (window.auth && window.auth.currentUser && window.auth.currentUser.uid) || null; }
  function isOwner() { var D = N(); return !!(D && typeof D.isOwner === 'function' && D.isOwner()); }
  function db() { return window.db || window._db || null; }
  function ready() { return !!(db() && uid() && window.doc && window.getDoc); }
  function ownerDoc(id) { return window.doc(db(), 'companies', N().companyId(), 'owner_numbers', id); }
  function alertsDoc() { return ownerDoc('weekly_alerts'); }

  function cleanAlerts(a) {
    a = a || {};
    var cap = Math.round(Number(a.costPerBookedMaxCents));
    var drop = Math.round(Number(a.volumeDropPct));
    return {
      costPerBookedMaxCents: cap > 0 && cap <= 100000000 ? cap : null,
      volumeDropPct: drop > 0 && drop <= 100 ? drop : null,
      zeroLeadSpend: a.zeroLeadSpend === true,
    };
  }
  async function loadWeeklyAlerts() {
    if (!ready() || !isOwner()) return null;
    try {
      var snap = await window.getDoc(alertsDoc());
      return cleanAlerts(snap && snap.exists() ? snap.data() : {});
    } catch (e) { return null; }
  }
  async function saveWeeklyAlerts(a) {
    if (!ready() || !isOwner() || !window.setDoc) return false;
    try {
      var c = cleanAlerts(a), out = {};
      // Only the fields the owner changed: a blank form (say after a failed read) never overwrites the others.
      ['costPerBookedMaxCents', 'volumeDropPct', 'zeroLeadSpend'].forEach(function (k) { if (a && Object.prototype.hasOwnProperty.call(a, k)) out[k] = c[k]; });
      if (!Object.keys(out).length) return false;
      await window.setDoc(alertsDoc(), Object.assign(out, {
        updatedAt: typeof window.serverTimestamp === 'function' ? window.serverTimestamp() : new Date(),
        updatedBy: uid(),
      }), { merge: true });
      return true;
    } catch (e) {
      console.warn('[weekly] alerts save failed', e && (e.code || e.message));
      return false;
    }
  }
  /** owner_numbers/lead_spend (the doc NBDNumbersData.loadSpend reads): { months, credits, leadCounts }, each {} when blank. */
  async function loadSpendDoc() {
    if (!ready() || !isOwner()) return null;
    try {
      var snap = await window.getDoc(ownerDoc('lead_spend'));
      var d = snap && snap.exists() ? (snap.data() || {}) : {}, out = {};
      SPEND_MAPS.forEach(function (k) { out[k] = d[k] && typeof d[k] === 'object' ? d[k] : {}; });
      return out;
    } catch (e) {
      console.warn('[weekly] spend read failed', e && (e.code || e.message));
      return null;
    }
  }
  async function loadMonthlySpend() { var d = await loadSpendDoc(); return d && d.months; }
  /** One month, one source: { months|credits: cents, leadCounts: n }, only the maps present in `f`. 0 clears a number. */
  async function saveSpendFields(month, key, f) {
    if (!ready() || !isOwner() || !window.setDoc) return false;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month)) || !/^[a-z0-9_]{1,40}$/.test(String(key))) return false;
    var out = {};
    SPEND_MAPS.forEach(function (k) {
      if (!f || !Object.prototype.hasOwnProperty.call(f, k)) return;
      out[k] = {}; out[k][month] = {}; out[k][month][key] = Math.max(0, Math.round(Number(f[k]) || 0));
    });
    if (!Object.keys(out).length) return false;
    try {
      await window.setDoc(ownerDoc('lead_spend'), Object.assign(out, {
        updatedAt: typeof window.serverTimestamp === 'function' ? window.serverTimestamp() : new Date(),
        updatedBy: uid(),
      }), { merge: true });
      return true;
    } catch (e) {
      console.warn('[weekly] spend save failed', e && (e.code || e.message));
      return false;
    }
  }
  /**
   * Cal.com bookings the signed-in owner can read (appointments/{id}: leadId, startTime, status
   * booked|rescheduled|cancelled) that start at or after fromMs: the tab passes the look-back of the
   * earliest week it shows (weekly-logic bookingsFromMs), because a door-knock prospect can be booked
   * before it is promoted to a new lead. Served by the (userId, startTime) index.
   */
  async function loadAppointments(fromMs) {
    if (!ready() || !isOwner()) return [];
    if (typeof fromMs !== 'number' || !isFinite(fromMs) || !window.getDocs || !window.query || !window.where || !window.collection) return null;
    try {
      var snap = await window.getDocs(window.query(window.collection(db(), 'appointments'),
        window.where('userId', '==', uid()), window.where('startTime', '>=', new Date(fromMs))));
      return snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    } catch (e) {
      console.warn('[weekly] bookings read failed', e && (e.code || e.message));
      return null;
    }
  }

  window.NBDWeeklyData = { cleanAlerts: cleanAlerts, loadWeeklyAlerts: loadWeeklyAlerts, saveWeeklyAlerts: saveWeeklyAlerts, loadAppointments: loadAppointments, loadMonthlySpend: loadMonthlySpend, loadSpendDoc: loadSpendDoc, saveSpendFields: saveSpendFields };
})();
