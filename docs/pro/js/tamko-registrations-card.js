/**
 * tamko-registrations-card.js: fetches the TAMKO registration tracker for the Finished-job check on the
 * customer page (flag tamkoRegistrations, J-090, 2026-12-28), then draws that check again.
 *
 * job-closeout.js asks for this file only with the flag on and only for the platform company. It is its own
 * file so the customer page's boot scripts carry the hook and nothing more
 * (tests/dashboard-boot-budget-2026-10-03.test.js). tamko-registrations.js decides who may see the block.
 */
(function (w) {
  'use strict';
  var FILES = ['css/tamko-registrations.css?v=1', 'js/roof-systems.js?v=2', 'js/tamko-registrations-logic.js?v=1', 'js/tamko-registrations.js?v=1'];
  var tries = 0;
  function go() {
    var SL = w.ScriptLoader;
    if (w.NBDTamkoReg || !SL) return;
    tries++;
    FILES.reduce(function (p, f) { return p.then(function () { return SL.load(f); }); }, Promise.resolve()).then(function () {
      if (w._currentLead && w.JobCloseout) w.JobCloseout.render(w._currentLead);
    }, function () { if (tries < 3) w.setTimeout(go, 10000); });
  }
  go();
})(window);
