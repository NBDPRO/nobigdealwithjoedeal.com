/**
 * weight-import-ui.js - the "Bring in weights" sheet (audit 2026-11-29, expansion 8). Rules: weight-import-logic.js.
 *
 * Opened from the ⚖️ Weight card (tracker-history-ui.js draws the link). Paste the scale app's CSV or pick the file; "Check it"
 * runs the dry run and shows what it found (date column, weight column, unit), how many weigh-ins it would add or update,
 * and every skipped row with the reason. Two toggles correct a wrong guess: pounds / kilograms, and month-first / day-first
 * when the dates read both ways. Nothing is stored until "Import".
 *
 * Imported weights go to localStorage nbd_ds_weights ({ 'YYYY-MM-DD': lbs }), never onto a day page, so a weight typed on
 * a page is never overwritten; the trend reads both and the typed one wins (tracker-history-logic.js weightSeries).
 * The file is read on the device; nothing is uploaded.
 *
 * Classic script, deferred. Delegated listeners; every value that reaches innerHTML goes through esc().
 */
(function () {
  'use strict';
  if (window.NBDWeightImportUI) return;
  /* global pages */
  const W = () => window.NBDWeightImport;
  const H = () => window.NBDTrackerHistory;
  const KEY = 'nbd_ds_weights';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m) => { if (typeof window.toast === 'function') window.toast(m); };
  const toastErr = (m) => { if (typeof window.toastErr === 'function') window.toastErr(m); else toast(m); };
  const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } };
  const allPages = () => { try { return Array.isArray(pages) ? pages : []; } catch (_) { return []; } };
  const today = () => (typeof window.todayKey === 'function' ? window.todayKey() : '');
  const el = (id) => document.getElementById(id);
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function longDay(dk) { const [y, m, d] = String(dk).split('-').map(Number); const t = new Date(y, m - 1, d); return isNaN(t) ? String(dk) : DOW[t.getDay()] + ' ' + MON[t.getMonth()] + ' ' + d + ', ' + y; }
  const ERR = {
    empty: 'Nothing to read yet. Paste the export or pick the file first.',
    'no-date': 'Could not find a column of dates. Each row needs a date with its year, like 2026-11-01 or 11/1/2026.',
    'no-weight': 'Found the dates, but no column of weights next to them.',
  };

  let _st = null;   // { text, name, unit, order, plan, armed }
  function load() { return W().normalizeStore(readJson(KEY, null)); }
  function write(store) {
    try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (_) { toastErr('Could not save on this device'); return false; }
    if (typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(KEY);
    return true;
  }
  // The weights typed on day pages (never the imported ones): the days an import must leave alone, and the owner's usual weight.
  function typedSeries() { try { return H() ? H().weightSeries(allPages(), null) : []; } catch (_) { return []; } }
  function run() {
    const typed = typedSeries(), vals = typed.map((r) => r.lbs).sort((a, b) => a - b);
    _st.plan = W().plan({ text: _st.text, todayDk: today(), typed: typed.map((r) => r.dk), imported: load(), unit: _st.unit, order: _st.order, typedMedianLb: vals.length ? vals[Math.floor(vals.length / 2)] : 0 });
  }

  const seg = (group, value, label, on) => '<button type="button" class="wi-seg' + (on ? ' on' : '') + '" data-wi-action="' + group + '" data-v="' + value + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + label + '</button>';
  function outHtml() {
    const p = _st.plan;
    if (!p) return '';
    if (!p.ok) return '<div class="wi-err" role="alert">' + esc(ERR[p.error] || ERR['no-date']) + '</div>';
    const d = p.detect, total = p.add.length + p.update.length, word = d.unit === 'kg' ? 'kilograms' : 'pounds';
    const unitNote = _st.unit ? 'Reading the numbers as ' + word + ', as you chose.'
      : d.unitSure ? 'Reading the numbers as ' + word + ' (from ' + esc(d.unitFrom) + ').'
        : 'The file does not say the unit. Read as ' + word + ': check the rows below and switch if they look wrong.';
    const shown = p.add.concat(p.update).sort((a, b) => (a.dk < b.dk ? -1 : 1));
    const pick = shown.length > 4 ? shown.slice(0, 3).concat([null, shown[shown.length - 1]]) : shown;
    const rows = pick.map((r) => (r ? '<div class="rv-row"><span>' + esc(longDay(r.dk)) + '</span><b>' + esc(r.lbs.toFixed(1)) + ' lb' + (r.was != null ? ' <small>was ' + esc(r.was.toFixed(1)) + '</small>' : '') + '</b></div>'
      : '<div class="wc-meta wi-gap">… ' + (shown.length - 4) + ' more …</div>')).join('');
    const skipped = p.skipped.map((g) => '<div class="wi-sk"><div class="wi-sk-h"><span>' + esc(g.label) + '</span><b>' + g.count + '</b></div>' + g.samples.map((s) => '<div class="wi-sk-s">' + esc(s) + '</div>').join('') + '</div>').join('');
    return '<div class="wc-lbl">What it found</div>' +
      '<div class="wc-meta">Date: <b>' + esc(d.dateName) + '</b> · Weight: <b>' + esc(d.weightName) + '</b> · ' + p.rowsRead + ' row' + (p.rowsRead === 1 ? '' : 's') + '</div>' +
      '<div class="wi-segs" role="group" aria-label="Unit of the weights in the file">' + seg('unit', 'lb', 'Pounds (lb)', d.unit === 'lb') + seg('unit', 'kg', 'Kilograms (kg)', d.unit === 'kg') + '</div>' +
      '<div class="wc-meta' + (d.unitSure || _st.unit ? '' : ' wi-warn') + '">' + unitNote + '</div>' +
      (d.orderSure ? '' : '<div class="wi-segs" role="group" aria-label="Order of the dates in the file">' + seg('order', 'mdy', 'Month first (11/3)', d.order === 'mdy') + seg('order', 'dmy', 'Day first (3/11)', d.order === 'dmy') + '</div>' +
        '<div class="wc-meta' + (_st.order ? '' : ' wi-warn') + '">' + (_st.order ? 'Reading the dates ' + (d.order === 'dmy' ? 'day' : 'month') + ' first, as you chose.' : 'These dates read both ways. Read month first: switch if your app writes the day first.') + '</div>') +
      '<div class="wc-sum"><div><b>' + p.add.length + '</b>to add</div><div><b>' + p.update.length + '</b>to update</div><div><b>' + p.skippedCount + '</b>skipped</div></div>' +
      (p.range ? '<div class="wc-meta">' + esc(longDay(p.range.from)) + (p.range.to !== p.range.from ? ' → ' + esc(longDay(p.range.to)) : '') + '</div>' : '') +
      rows +
      (skipped ? '<div class="wc-lbl">Skipped, and why</div>' + skipped : '') +
      '<div class="wc-foot"><button type="button" class="btn wc-finish" data-wi-action="import"' + (total ? '' : ' disabled') + '>' + (total ? 'Import ' + total + ' weight' + (total === 1 ? '' : 's') : 'Nothing new to import') + '</button>' +
      '<button type="button" class="btn btn-ghost" data-wi-action="close">Cancel</button></div>';
  }
  function removeHtml() {
    const n = Object.keys(load()).length;
    if (!n) return '';
    return '<div class="wi-remove">' + n + ' imported weigh-in' + (n === 1 ? ' is' : 's are') + ' on this phone. Weights you typed on a day are separate and stay.' +
      '<button type="button" class="btn btn-ghost" data-wi-action="remove">' + (_st.armed ? 'Tap again to remove ' + (n === 1 ? 'it' : 'all ' + n) : 'Remove imported weights') + '</button></div>';
  }
  function html() {
    return '<div class="wc-box"><div class="wc-top"><button type="button" class="wc-x" data-wi-action="close" aria-label="Close">✕</button><div class="wc-title">Bring in weights</div><span></span></div>' +
      '<div class="wc-hint wi-hint">Export your weigh-ins from your scale&#39;s app as a CSV, then paste the text or pick the file. It is read on this phone; nothing is uploaded. A weight you typed on a day is never replaced.</div>' +
      '<label class="wc-lbl" for="wiText">Paste the export</label>' +
      '<textarea class="wc-in wi-ta" id="wiText" rows="5" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="Date,Weight&#10;2026-11-01,212.4&#10;2026-11-02,211.8">' + esc(_st.text) + '</textarea>' +
      '<div class="wi-row"><label class="btn btn-ghost wi-pick"><input type="file" id="wiFile" class="wi-file" accept=".csv,.tsv,.txt,text/csv,text/plain" aria-label="Pick the export file"><span>Pick a file</span></label>' +
      '<button type="button" class="btn wc-finish" data-wi-action="check">Check it</button></div>' +
      '<div class="wc-meta" id="wiName">' + esc(_st.name) + '</div>' +
      '<div id="wiOut" aria-live="polite">' + outHtml() + '</div>' +
      '<div id="wiRemove">' + removeHtml() + '</div></div>';
  }
  function sheet() {
    let ov = el('wiOverlay');
    if (!ov) { ov = document.createElement('div'); ov.id = 'wiOverlay'; ov.className = 'wc-ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Bring in weights'); document.body.appendChild(ov); }
    return ov;
  }
  const paintOut = () => { const o = el('wiOut'); if (o) o.innerHTML = outHtml(); const r = el('wiRemove'); if (r) r.innerHTML = removeHtml(); };
  function open() {
    if (!W()) return;
    _st = { text: '', name: '', unit: '', order: '', plan: null, armed: false };
    const ov = sheet();
    ov.innerHTML = html();
    ov.classList.add('open'); ov.scrollTop = 0; document.body.classList.add('wc-lock');
    if (window.NBDNav) window.NBDNav.opened('weights', close);
  }
  function close() {
    if (window.NBDNav) window.NBDNav.closed('weights');
    const ov = el('wiOverlay'); if (ov) ov.classList.remove('open');
    document.body.classList.remove('wc-lock'); _st = null;
  }
  // The data under every weight card changed: collect what is being typed, then redraw the view that is showing.
  function refreshView() { try { if (typeof window.flushDirty === 'function') window.flushDirty(); if (typeof window.dsRefreshView === 'function') window.dsRefreshView(); } catch (_) { /* the next render shows it */ } }

  function check() {
    if (!_st) return;
    const t = el('wiText');
    if (t) _st.text = t.value;
    _st.unit = ''; _st.order = ''; _st.armed = false;   // a fresh text is read fresh
    run(); paintOut();
  }
  function choose(group, v) {
    if (!_st || !_st.plan) return;
    if (group === 'unit') _st.unit = v === 'kg' ? 'kg' : 'lb'; else _st.order = v === 'dmy' ? 'dmy' : 'mdy';
    run(); paintOut();
  }
  function doImport() {
    if (!_st || !_st.plan || !_st.plan.ok) return;
    run();   // against what is stored right now, not what was stored when the preview was drawn
    const p = _st.plan, n = p.add.length + p.update.length;
    if (!p.ok || !n) { paintOut(); return; }
    if (!write(W().apply(load(), p))) return;
    close();
    toast('Imported ' + n + ' weight' + (n === 1 ? '' : 's') + (p.skippedCount ? ' (' + p.skippedCount + ' skipped)' : ''));
    refreshView();
  }
  function doRemove() {
    if (!_st) return;
    if (!_st.armed) { _st.armed = true; paintOut(); return; }
    const n = Object.keys(load()).length;
    // an empty map, not a removed key: once this store syncs, "removed" has to travel to the other devices too
    if (!write({})) return;
    _st.armed = false;
    if (_st.plan) run();
    paintOut();
    toast('Removed ' + n + ' imported weigh-in' + (n === 1 ? '' : 's'));
    refreshView();
  }
  function picked(input) {
    const f = input && input.files && input.files[0];
    if (!f || !_st) return;
    const done = (text) => {
      if (!_st) return;
      _st.text = String(text || '').slice(0, 2000000);
      _st.name = f.name + ' · ' + Math.max(1, Math.round(f.size / 1024)) + ' KB';
      _st.unit = ''; _st.order = ''; _st.armed = false;
      const t = el('wiText'); if (t) t.value = _st.text;
      const nm = el('wiName'); if (nm) nm.textContent = _st.name;
      run(); paintOut();
    };
    const fail = () => toastErr('Could not read that file');
    if (typeof f.text === 'function') f.text().then(done, fail);
    else { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = fail; r.readAsText(f); }
  }

  document.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest ? ev.target.closest('[data-wi-action]') : null;
    if (!t) return;
    const a = t.dataset.wiAction;
    if (a === 'open') open();
    else if (a === 'close') close();
    else if (a === 'check') check();
    else if (a === 'unit' || a === 'order') choose(a, t.dataset.v);
    else if (a === 'import') doImport();
    else if (a === 'remove') doRemove();
  });
  document.addEventListener('change', (ev) => { if (ev.target && ev.target.id === 'wiFile') picked(ev.target); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && document.querySelector('#wiOverlay.open')) close(); });

  window.NBDWeightImportUI = { open, close, _state: () => _st };
})();
