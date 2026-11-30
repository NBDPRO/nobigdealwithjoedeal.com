/**
 * workout-export.js - "Export workouts" in the standalone Workout app (/pro/workout). Loaded with defer, after export-logic.js.
 *
 * Why it is here: on iPhone every home-screen app has its own storage. Signed out, the workouts logged in this app exist only in
 * this app: Daily Success cannot see them, so its "Download my data" card cannot export them either. This gives the Workout app
 * its own way to get a copy out.
 *
 * Two files, both read by the Daily Success export rules (daily-success/js/export-logic.js, window.NBDExport), so the parsing
 * and the CSV safety rules (BOM, quoting, formula defusing) are the same ones:
 *   - Workouts (CSV): one row per set, opens in Excel or Numbers
 *   - Full backup (JSON): workouts plus the coach settings, routines, own lifts, check-ins, notes and a workout still in progress
 *
 * Workout data ONLY. This file gets handed to a training partner. Signed in (or opened in the same browser as Daily Success) this
 * app's storage also holds the day journal, the money plan, weekly reviews, food and measurements; none of that may ride along,
 * so the backup is built from BACKUP_FIELDS below and the other stores are never read.
 *
 * Everything happens on the phone: the stores are read from localStorage, wrapped in a Blob and saved or handed to the share
 * sheet. Nothing is sent anywhere. Each file is its own tap (iOS blocks a burst of automatic downloads). Where the browser can
 * share files (iPhone), "Save or share" comes first: in an installed app the share sheet's "Save to Files" is the dependable route.
 *
 * CSP: external script, delegated listener, textContent only.
 */
(function () {
  'use strict';
  if (window.NBDWorkoutExport) return;
  const X = () => window.NBDExport;
  const $ = (id) => document.getElementById(id);
  const toast = (m) => { if (typeof window.toast === 'function') window.toast(m); };
  const toastErr = (m) => { if (typeof window.toastErr === 'function') window.toastErr(m); else toast(m); };
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

  /** The whole backup: NBDExport.KEYS name -> the field it fills in NBDExport.buildExport (same names, so a later restore reads either file). */
  const BACKUP_FIELDS = { sessions: 'sessions', coach: 'coachSettings', routines: 'routines', customLifts: 'customLifts',
    checkins: 'checkins', exerciseNotes: 'exerciseNotes', liveWorkout: 'liveWorkout' };

  /**
   * The two files, from the raw storage strings ({ [storage key]: string | null }, keys per NBDExport.KEYS).
   * Only the BACKUP_FIELDS stores are used, whatever else `raw` holds.
   * -> [{ id, name, mime, text, label, count }]  (pure: no DOM, no storage; the tests call it directly)
   */
  function files(raw, now) {
    const E = X();
    const only = {};
    // each store and its sync stamp (<key>_at): a restore compares the stamps, so settings from this file are not read as unstamped (2026-11-30)
    Object.keys(BACKUP_FIELDS).forEach((k) => { const key = E.KEYS[k]; only[key] = raw ? raw[key] : null; only[E.stampKey(key)] = raw ? raw[E.stampKey(key)] : null; });
    const built = E.buildFiles(only, now);
    const data = E.buildExport(only, now);
    const backup = { app: 'No Big Deal Workout', format: data.format, exportedAt: data.exportedAt, counts: { sessions: data.sessions.length } };
    Object.keys(BACKUP_FIELDS).forEach((k) => { backup[BACKUP_FIELDS[k]] = data[BACKUP_FIELDS[k]]; });
    backup.stamps = data.stamps || {};
    const workouts = data.sessions.filter((s) => s && !s.deleted).length;
    const sets = E.setRows(data.sessions).length;
    const day = E.ymd(now);
    const csv = built.find((f) => f.id === 'sessions');
    return [
      { id: 'sessions', name: 'workouts-' + day + '.csv', mime: csv.mime, text: csv.text, label: 'Workouts (spreadsheet)',
        count: plural(workouts, 'workout') + ' · ' + plural(sets, 'set') + '. Opens in Excel or Numbers.' },
      { id: 'json', name: 'workout-backup-' + day + '.json', mime: 'application/json', text: JSON.stringify(backup, null, 2), label: 'Full backup',
        count: 'Workouts, routines, your own lifts, notes and coach settings in one file.' },
    ];
  }

  function readStores() {
    const raw = {};
    Object.keys(BACKUP_FIELDS).forEach((k) => {   // the workout stores only: the journal and money keys are never read here
      const key = X().KEYS[k], at = X().stampKey(key);
      try { raw[key] = localStorage.getItem(key); raw[at] = localStorage.getItem(at); } catch (_) { raw[key] = null; raw[at] = null; }
    });
    return raw;
  }
  function canShareFiles() {
    try { return !!(navigator.canShare && typeof File === 'function' && navigator.canShare({ files: [new File(['x'], 'x.txt', { type: 'text/plain' })] })); } catch (_) { return false; }
  }

  let _files = null;
  function node(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function button(text, action, i, primary) {
    const b = node('button', primary ? 'primary' : '', text);
    b.type = 'button'; b.dataset.wxAction = action; b.dataset.wxI = String(i);
    return b;
  }
  function open() {
    const panel = $('waExportPanel');
    if (!X() || !panel) { toastErr('Export did not load. Check your connection and reopen the app.'); return; }
    try { _files = files(readStores(), Date.now()); } catch (_) { toastErr('Could not read your workouts'); return; }
    const share = canShareFiles();
    panel.textContent = '';
    _files.forEach((f, i) => {
      const row = node('div', 'wa-export-row');
      const info = node('div', 'wa-export-info');
      info.appendChild(node('b', '', f.label)); info.appendChild(node('small', '', f.count));
      row.appendChild(info);
      if (share) row.appendChild(button('Save or share', 'share', i, true));
      row.appendChild(button('Download', 'download', i, !share));
      panel.appendChild(row);
    });
    const b = $('waExportBtn');
    if (b) b.textContent = 'Refresh the files';
  }
  function download(i) {
    const f = _files && _files[i];
    if (!f) return;
    try {
      const url = URL.createObjectURL(new Blob([f.text], { type: f.mime }));
      const a = document.createElement('a');
      a.href = url; a.download = f.name; a.rel = 'noopener'; a.hidden = true;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);   // iOS reads the blob late
      toast('Saving ' + f.name);
    } catch (_) { toastErr('Download did not start. Try Save or share.'); }
  }
  async function share(i) {
    const f = _files && _files[i];
    if (!f) return;
    try { await navigator.share({ files: [new File([f.text], f.name, { type: f.mime.split(';')[0] })], title: f.label }); }
    catch (e) { if (!e || e.name !== 'AbortError') toastErr('Could not open the share sheet. Try Download.'); }
  }

  document.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest ? ev.target.closest('[data-wx-action]') : null;
    if (!t) return;
    const a = t.dataset.wxAction;
    if (a === 'open') open();
    else if (a === 'download') download(Number(t.dataset.wxI));
    else if (a === 'share') share(Number(t.dataset.wxI));
  });

  window.NBDWorkoutExport = { files, open };
})();
