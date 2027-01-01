/**
 * tamko-load.js: fetches the TAMKO registration tracker (flag tamkoRegistrations, J-090, 2026-12-28).
 *
 * Two places ask for this file, both only with the flag on: dark-features.js on the dashboard, and
 * job-closeout.js on the customer page, whose Finished-job check is drawn again once the tracker is in.
 * It is its own file so each page's boot scripts carry one short hook and nothing more
 * (tests/dashboard-boot-budget-2026-10-03.test.js). tamko-registrations.js decides who may see anything.
 */
(function (w) {
  'use strict';
  var FLAG = 'tamkoRegistrations';
  // The order matters: the screen reads the roof lineup, the finished-job rule and its own logic.
  var FILES = ['css/tamko-registrations.css?v=1', 'js/roof-systems.js?v=3', 'js/job-closeout.js?v=11', 'js/tamko-registrations-logic.js?v=1', 'js/tamko-registrations.js?v=2'];
  var tries = 0;
  function go() {
    var SL = w.ScriptLoader, F = w.NBDFlags;
    if (w.NBDTamkoReg || !SL || !(F && F.enabled(FLAG))) return;
    tries++;
    FILES.reduce(function (p, f) {
      return p.then(function () { return w.JobCloseout && /job-closeout/.test(f) ? null : SL.load(f); });
    }, Promise.resolve()).then(function () {
      if (w._currentLead && w.JobCloseout) w.JobCloseout.render(w._currentLead);
    }, function () { if (tries < 3) w.setTimeout(go, 10000); });
  }
  go();
})(window);
