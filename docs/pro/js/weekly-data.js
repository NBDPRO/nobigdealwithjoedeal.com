/**
 * weekly-data.js — the Firestore reads/writes only the Weekly tab of the
 * lead-source fixer needs (2026-12-10). It ships in the lazy 'leadsourcefixer'
 * bundle (dark-features.js), before lead-source-fixer.js, so none of it is on
 * the dashboard's start-up path. The owner test and the tenant key come from
 * NBDNumbersData (numbers-data.js, eager): no NBDNumbersData = not the owner.
 *
 *   NBDWeeklyData.cleanAlerts(a)       → { costPerBookedMaxCents, volumeDropPct, zeroLeadSpend } (pure)
 *   NBDWeeklyData.loadWeeklyAlerts()   → cleaned settings | null (not the owner, or the read failed)
 *   NBDWeeklyData.saveWeeklyAlerts(a)  → Promise<bool>
 *   NBDWeeklyData.loadAppointments()   → the owner's Cal.com bookings | []
 *
 * Alert settings live at companies/{companyId}/owner_numbers/weekly_alerts,
 * the OWNER only (firestore.rules). Blank/0 = that alert is off.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  function N() { return window.NBDNumbersData || null; }
  function uid() { return (window._user && window._user.uid) || (window.auth && window.auth.currentUser && window.auth.currentUser.uid) || null; }
  function isOwner() { var D = N(); return !!(D && typeof D.isOwner === 'function' && D.isOwner()); }
  function db() { return window.db || window._db || null; }
  function ready() { return !!(db() && uid() && window.doc && window.getDoc); }
  function alertsDoc() { return window.doc(db(), 'companies', N().companyId(), 'owner_numbers', 'weekly_alerts'); }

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
      var c = cleanAlerts(a);
      await window.setDoc(alertsDoc(), Object.assign(c, {
        updatedAt: typeof window.serverTimestamp === 'function' ? window.serverTimestamp() : new Date(),
        updatedBy: uid(),
      }), { merge: true });
      return true;
    } catch (e) {
      console.warn('[weekly] alerts save failed', e && (e.code || e.message));
      return false;
    }
  }
  /** Cal.com bookings the signed-in owner can read (appointments/{id}: leadId, status booked|rescheduled|cancelled). */
  async function loadAppointments() {
    if (!ready() || !isOwner() || !window.getDocs || !window.query || !window.where || !window.collection) return [];
    try {
      var snap = await window.getDocs(window.query(window.collection(db(), 'appointments'), window.where('userId', '==', uid())));
      return snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    } catch (e) { return []; }
  }

  window.NBDWeeklyData = { cleanAlerts: cleanAlerts, loadWeeklyAlerts: loadWeeklyAlerts, saveWeeklyAlerts: saveWeeklyAlerts, loadAppointments: loadAppointments };
})();
