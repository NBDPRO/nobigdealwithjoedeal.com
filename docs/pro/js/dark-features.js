/**
 * dark-features.js — loads the flag-gated toolbar features only when their
 * flag is on (boot-weight lane, 2026-11-08).
 *
 * Six features ship dark behind a feature flag (feature_flags/_default or
 * feature_flags/{uid}): each used to be its own deferred <script> on every
 * dashboard boot, about 117 KB of shipped code that mostly did nothing but
 * poll its flag every minute. This file registers them as ScriptLoader
 * bundles (at runtime, like today-home.js's `promise` bundle, so the blocking
 * script-loader.js does not grow) and fetches a bundle the first time
 * NBDFlags reports its flag on:
 *
 *   bulkCloseStaleLeads → staleleads          (js/stale-leads-cleanup.js)
 *   photoSoftMetal      → softmetal           (js/photo-soft-metal.js: which metal part a photo shows and a
 *                                              test square counted by hand, on the photo itself, 2026-12-29; the
 *                                              photo editor and the photo report load it on the customer page)
 *   tapRoofLines        → estimatekeep        (js/estimate-keep.js: the estimate builder's own files stay on the phone, so
 *                                              it opens with no signal, 2026-12-29; the drawing itself is ScriptLoader's
 *                                              `taproof` bundle, asked for by estimate-v2-ui.js)
 *   leadSourceFixer     → leadsourcefixer     (js/lead-source-fixer.js)
 *   speedToLead         → speedtolead         (js/speed-to-lead.js)
 *   jobClips            → jobclips            (js/job-clip-store.js, js/job-clips.js: walkthrough videos on a job's
 *                                              Photos tab, 2026-12-29)
 *   reputationLoop      → reputation          (js/reputation.js)
 *   customerConversation → conversation       (js/conversation-inbox.js: customers whose last message is from
 *                                              them, 2026-12-29; the customer page's Conversation section is
 *                                              loaded by customer-calls.js)
 *   estimateFollowBoard → estimatefollowboard (js/estimate-follow-board.js)
 *   callOutcomes        → calloutcomes        (js/call-outcomes.js: one tap on a call says how it went, 2026-12-29;
 *                                              the customer page loads it from customer-calls.js)
 *   reportsPage         → reportspage         (js/reports-page.js: tabs over the Reports page, which fetches
 *                                              js/report-views-logic.js and js/report-views.js for My views, 2026-12-29)
 *   jobCommissions      → commissions         (js/commissions.js: commissions on an approved job profit sheet, and each
 *                                              person's own statement, on Settings > Profile, 2026-12-29)
 *   funnelExplain       → funnelexplain       (js/funnel-explain.js: step to step rates under the Reports funnel, and an
 *                                              Explain button on the charts, 2026-12-29)
 *   followUpBoard       → followupboard       (estimate board, logic, screen,
 *                                              Thumbtack opportunities cards,
 *                                              touch cadence: flag leadCadence)
 *   jobBoardMonth       → jobboard30          (js/job-board-30.js: the next 30 days of jobs in lanes on the
 *                                              Schedule, and the deposit and delivery badges on the job card,
 *                                              2026-12-29)
 *   askJoeDocuments     → askjoedocs          (css/ask-joe-docs.css, js/ask-joe-docs.js: the company's own
 *                                              documents Ask Joe can answer from, 2026-12-29)
 *   reviewReplies       → reviewreplies       (js/review-replies.js: a drafted reply for each Google review, and asks
 *                                              against reviews by month, on the Reputation screen; it also needs
 *                                              reputationLoop, 2026-12-29)
 *   materialOrderSteps  → materialorders      (js/material-orders.js: the "Materials: ordered / part delivered / late"
 *                                              badge on the board, 2026-12-29; the customer page loads it from
 *                                              production.js for the check before ordering, kits and deliveries)
 *   supplierPricing     → supplierpricing     (js/price-materials.js: the materials
 *                                              list at the company's suppliers, 2026-11-18;
 *                                              js/item-photos*.js: item pictures, 2026-12-26)
 *   yardSignCodes       → signcodes           (js/qr-code.js, js/yard-sign-codes.js: a code and a printable QR per
 *                                              yard sign in the Yard Signs view, 2026-12-29)
 *   productLibraryQxo   → productcatalog      (css/product-catalog.css, js/product-catalog-logic.js,
 *                                              js/product-catalog.js: the Product Library as a catalog
 *                                              with supplier prices side by side, 2026-12-26; it also
 *                                              needs supplierPricing)
 *   shareToCrm          → sharephotos         (js/share-photos.js: photos shared from the phone's gallery, and a
 *                                              folder of drone photos onto a job, 2026-12-29). Also fetched with
 *                                              the flag OFF when a share is waiting (sw.js): the phone's share
 *                                              list cannot see the flag, so the screen says it is not turned on.
 *   followUpGuard       → followupguard       (js/follow-up-guard-logic.js, js/follow-up-guard.js: hold the next
 *                                              follow-up when the customer answered or already got this week's
 *                                              most; js/follow-up-approve.js: every waiting follow-up in one
 *                                              list on the Follow-up board, 2026-12-29; the customer page loads
 *                                              the first two from customer-smart-followup-panel.js)
 *   dailyStreaks        → dailystreak         (js/daily-streak.js: how many work days in a row every follow-up was
 *                                              done the day it was due, one line under Today's headline, 2026-12-29)
 *   nearJobsList        → nearjobs            (js/near-jobs-logic.js, js/near-jobs.js:
 *                                              old leads and past customers near a job
 *                                              in production, 2026-12-17)
 *   weeklyStartUpdate   → startupdate         (js/weekly-start-update.js: a drafted note for each signed
 *                                              customer waiting to start, under Tomorrow's installs on the
 *                                              Schedule, 2026-12-28)
 *   apptReminders       → apptreminders       (js/appt-reminders-logic.js, js/appt-reminders.js:
 *                                              the Reminders due section of the Follow-up
 *                                              board, 2026-12-17)
 *   qualifyLeads        → qualifyleads        (js/lead-qualify-logic.js, js/lead-qualify.js:
 *                                              the four first-call questions and the lead
 *                                              sort, J-045, 2026-12-21)
 *   rehashRecap         → rehashrecap         (js/unsold-rehash-logic.js, js/unsold-rehash.js:
 *                                              Rehash and visit recap sections of the
 *                                              Follow-up board, 2026-12-17)
 *   roofCheckPhotos     → roofcheck           (js/photo-lists-data.js, js/roof-check-photos.js: the photos a
 *                                              roof check needs, by slope and part, on the job's Photos tab,
 *                                              2026-12-28)
 *   jobPhotoLists       → photolists          (the same two files, and js/photo-lists-settings.js: six photo
 *                                              lists, the right one on each job, and the company's own
 *                                              version of each in Settings > Company, 2026-12-29)
 *   guidedHouseWalk     → housewalk           (js/photo-lists-data.js, js/house-walk.js,
 *                                              js/roof-check-photos.js: a guided walk around the outside of the
 *                                              house, stop by stop, over the camera, 2026-12-29)
 *   quickProposal       → quickproposal       (js/quick-proposal-logic.js, js/quick-proposal.js: what's
 *                                              wrong to the job template proposal in the
 *                                              customer's email, J-075, 2026-12-26)
 *   tamkoRegistrations  → tamko               (js/tamko-load.js, which fetches js/tamko-registrations.js: days
 *                                              left to register each TAMKO warranty and the year's count,
 *                                              platform company's owner only, J-090, 2026-12-28)
 *   supplierBillCheck   → supplierbills       (js/supplier-rebates.js: the company's own rebate list on the Expenses
 *                                              page and a line on Today, 2026-12-29; the customer page loads the bill
 *                                              check from production.js, product-library.js the nicknames)
 *   shingleColorCheck   → shinglecheck        (js/shingle-color-check.js: "Tomorrow's installs" says whether the
 *                                              shingle wrapper photo is in, 2026-12-28; the customer page
 *                                              loads it from production.js)
 *   subCoverage         → subcoverage         (js/sub-coverage.js: where a sub's insurance falls short of what the
 *                                              company asks, beside the sub picker and in Sub paperwork,
 *                                              2026-12-28; the customer page loads it from production.js)
 *   serviceAreaAndWindows → servicearea       (js/service-area.js: "about N miles away" on online leads outside the
 *                                              service area, and its settings, 2026-12-29; the customer page loads it,
 *                                              and js/arrival-window.js, from customer-tasks-ui.js)
 *
 *   estimateRecord      → estimaterecord      (js/change-order-paper.js, js/estimate-record-logic.js, js/estimate-record.js:
 *                                              a signed estimate opens locked, estimates keep a change log, and
 *                                              Catch up lists change orders on no invoice, 2026-12-29; the
 *                                              customer page loads them from production.js)
 *   fasterPhotos        → photofast           (js/photo-fast.js: picks that stay from shot to shot, a GPS pill, the
 *                                              job near you, and picked photos sorted by where they were taken,
 *                                              2026-12-29; the customer page loads it from its photo picker)
 *
 *   savedSignature      → savedsignature      (css/saved-signature.css, js/saved-signature.js: your own signature and
 *                                              initials in Settings > Profile, 2026-12-30; the customer page loads the
 *                                              script from customer-doc-open.js)
 *
 * Each feature keeps its own flag check, role check and button sync, so with
 * the flag off nothing changes: the toolbar button stays hidden and no code
 * for it is fetched. NBDFlags fires `nbd:flags-loaded` on every load, so a
 * flag turned on later (per-uid override, the prod flags panel) loads its
 * bundle on the next flags read without a reload. ScriptLoader dedupes, so a
 * bundle is never fetched twice and its files run in bundle order.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;
  if (window.NBDDarkFeatures && window.NBDDarkFeatures.__sentinel === 'nbd-dark-features-v1') return;

  // Order inside followupboard is load-bearing: the Follow-ups screen reads
  // NBDEstimateFollowBoard._pure and NBDFollowUpLogic, and the Thumbtack
  // opportunities cards extend it. estimate-followups.js (the Home card both
  // boards read) stays an eager tag in dashboard.html.
  var BUNDLES = {
    softmetal: ['js/photo-soft-metal.js?v=1'],
    estimatekeep: ['js/estimate-keep.js?v=1'],
    staleleads: ['js/stale-leads-cleanup.js?v=2'],
    leadsourcefixer: ['js/weekly-logic.js?v=8', 'js/weekly-data.js?v=4', 'js/lead-cost-average.js?v=1', 'js/yelp-months.js?v=1', 'js/lead-source-fixer.js?v=17'],
    jobclips: ['js/job-clip-store.js?v=1', 'js/job-clips.js?v=1'],
    speedtolead: ['js/speed-to-lead.js?v=3'],
    conversation: ['css/conversation.css?v=1', 'js/conversation-logic.js?v=1', 'js/conversation-inbox.js?v=1'],
    reputation: ['js/reputation.js?v=3'],
    calloutcomes: ['css/call-outcomes.css?v=1', 'js/call-outcomes.js?v=1'],
    reportspage: ['css/reports-page.css?v=1', 'js/reports-page.js?v=1'],
    commissions: ['js/commissions.js?v=1'],
    funnelexplain: ['css/funnel-explain.css?v=1', 'js/funnel-explain.js?v=1'],
    estimatefollowboard: ['js/estimate-follow-board.js?v=3'],
    jobboard30: ['js/job-board-30.js?v=1'],
    askjoedocs: ['css/ask-joe-docs.css?v=1', 'js/ask-joe-docs.js?v=1'],
    reviewreplies: ['js/review-replies.js?v=1'],
    materialorders: ['js/material-orders.js?v=1'],
    followupboard: [
      'js/estimate-follow-board.js?v=3',
      'js/follow-up-board-logic.js?v=3',
      'js/follow-up-board.js?v=6',
      'js/opp-approval-logic.js?v=1',
      'js/opp-approval.js?v=1',
      'js/lead-cadence-logic.js?v=1',
      'js/lead-cadence.js?v=1'
    ],
    signcodes: ['js/qr-code.js?v=1', 'js/yard-sign-codes.js?v=1'],
    supplierpricing: ['js/price-materials.js?v=5', 'css/item-photos.css?v=1', 'js/item-photos.js?v=2', 'js/item-photos-bulk.js?v=2'],
    sharephotos: ['js/share-photos.js?v=1'],
    followupguard: ['js/follow-up-guard-logic.js?v=1', 'js/follow-up-guard.js?v=1', 'js/follow-up-approve.js?v=1'],
    dailystreak: ['js/daily-streak.js?v=1'],
    productcatalog: ['css/product-catalog.css?v=1', 'js/product-catalog-logic.js?v=1', 'js/product-catalog.js?v=3'],
    recordvisittab: ['js/visit-recorder-tab.js?v=2'],
    nearjobs: ['js/near-jobs-logic.js?v=1', 'js/near-jobs.js?v=1'],
    startupdate: ['js/weekly-start-update.js?v=1'],
    apptreminders: ['js/estimate-follow-board.js?v=3', 'js/appt-reminders-logic.js?v=1', 'js/appt-reminders.js?v=1'],
    qualifyleads: ['js/lead-qualify-logic.js?v=1', 'js/lead-qualify.js?v=1'],
    rehashrecap: ['js/unsold-rehash-logic.js?v=1', 'js/unsold-rehash.js?v=1'],
    roofcheck: ['js/photo-lists-data.js?v=1', 'js/roof-check-photos.js?v=1'],
    photolists: ['js/photo-lists-data.js?v=1', 'js/photo-lists-settings.js?v=1', 'js/roof-check-photos.js?v=1'],
    housewalk: ['js/photo-lists-data.js?v=1', 'js/house-walk.js?v=1', 'js/roof-check-photos.js?v=1'],
    quickproposal: ['css/quick-proposal.css?v=2', 'js/quick-proposal-logic.js?v=4', 'js/quick-proposal.js?v=4'],
    tamko: ['js/tamko-load.js?v=2'],
    supplierbills: ['js/supplier-rebates.js?v=1'],
    shinglecheck: ['js/shingle-color-check.js?v=1'],
    subcoverage: ['js/sub-coverage.js?v=2'],
    estimaterecord: ['css/estimate-record.css?v=1', 'js/change-order-paper.js?v=1', 'js/estimate-record-logic.js?v=1', 'js/estimate-record.js?v=1'],
    servicearea: ['css/service-area.css?v=1', 'js/service-area.js?v=1'],
    photofast: ['js/photo-fast.js?v=1'],
    savedsignature: ['css/saved-signature.css?v=1', 'js/saved-signature.js?v=1']
  };
  var FLAG_BUNDLES = {
    photoSoftMetal: 'softmetal',
    tapRoofLines: 'estimatekeep',
    bulkCloseStaleLeads: 'staleleads',
    leadSourceFixer: 'leadsourcefixer',
    jobClips: 'jobclips',
    speedToLead: 'speedtolead',
    customerConversation: 'conversation',
    reputationLoop: 'reputation',
    callOutcomes: 'calloutcomes',
    reportsPage: 'reportspage',
    jobCommissions: 'commissions',
    funnelExplain: 'funnelexplain',
    estimateFollowBoard: 'estimatefollowboard',
    jobBoardMonth: 'jobboard30',
    askJoeDocuments: 'askjoedocs',
    reviewReplies: 'reviewreplies',
    materialOrderSteps: 'materialorders',
    followUpBoard: 'followupboard',
    yardSignCodes: 'signcodes',
    supplierPricing: 'supplierpricing',
    shareToCrm: 'sharephotos',
    followUpGuard: 'followupguard',
    dailyStreaks: 'dailystreak',
    productLibraryQxo: 'productcatalog',
    recordVisitTab: 'recordvisittab',
    nearJobsList: 'nearjobs',
    weeklyStartUpdate: 'startupdate',
    apptReminders: 'apptreminders',
    qualifyLeads: 'qualifyleads',
    rehashRecap: 'rehashrecap',
    roofCheckPhotos: 'roofcheck',
    jobPhotoLists: 'photolists',
    guidedHouseWalk: 'housewalk',
    quickProposal: 'quickproposal',
    tamkoRegistrations: 'tamko',
    supplierBillCheck: 'supplierbills',
    shingleColorCheck: 'shinglecheck',
    subCoverage: 'subcoverage',
    estimateRecord: 'estimaterecord',
    serviceAreaAndWindows: 'servicearea',
    fasterPhotos: 'photofast',
    savedSignature: 'savedsignature'
  };
  var requested = {};

  function loader() {
    var sl = window.ScriptLoader;
    if (!sl || typeof sl.loadBundle !== 'function') return null;
    if (sl.bundles) {
      Object.keys(BUNDLES).forEach(function (name) { if (!sl.bundles[name]) sl.bundles[name] = BUNDLES[name]; });
    }
    return sl;
  }
  function flagOn(name) {
    var f = window.NBDFlags;
    return !!(f && typeof f.enabled === 'function' && f.enabled(name));
  }

  /** Load every enabled flag's bundle that has not been requested yet. Returns the flag names loaded this call. */
  function sync() {
    var sl = loader();
    var started = [];
    if (!sl) return started;
    Object.keys(FLAG_BUNDLES).forEach(function (flag) {
      if (requested[flag] || !flagOn(flag)) return;
      requested[flag] = true;
      started.push(flag);
      try { sl.loadBundle(FLAG_BUNDLES[flag]); } catch (e) { requested[flag] = false; }
    });
    return started;
  }

  /** Photos shared from the phone's gallery are waiting (or the share failed): fetch their screen whatever the flag says. */
  function sharedIn() {
    var asked = /[?&]shared=/.test((window.location || {}).search || '');
    Promise.resolve(asked || (window.caches && window.caches.has('nbd-shared-v1'))).then(function (yes) {
      var sl = yes && loader();
      return sl && sl.loadBundle('sharephotos').then(function () {
        if (asked && !window.NBDSharePhotos && window.showToast) window.showToast('The photos you shared are waiting on this phone. Open NBD Pro again with signal to put them on a job.', 'warning');
      });
    }).catch(function () {});
  }

  loader();
  sharedIn();
  window.addEventListener('nbd:flags-loaded', sync);
  if (window.NBDFlags && typeof window.NBDFlags.isLoaded === 'function' && window.NBDFlags.isLoaded()) sync();

  window.NBDDarkFeatures = { __sentinel: 'nbd-dark-features-v1', sync: sync, flags: FLAG_BUNDLES, bundles: BUNDLES };
})();
