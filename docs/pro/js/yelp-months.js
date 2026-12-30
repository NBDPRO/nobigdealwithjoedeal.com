/**
 * yelp-months.js — "Yelp by month" in the Weekly tab of the lead-source fixer (2026-12-29, J-100).
 *
 * Yelp sends no price with a lead, so each month's bill is averaged over that month's leads. The math is
 * lead-cost-average.js; this file shows it and takes the three numbers only the owner has: the bill, the free
 * Boost credit used, and Yelp's own lead count (it sees phone calls that NBD Pro can't).
 *
 * Owner only, like the rest of the tab: lead-source-fixer.js draws it only for the owner, and every number
 * lives in the owner-only owner_numbers/lead_spend doc (NBDWeeklyData.loadSpendDoc / saveSpendFields).
 * Shown only when the company has a Yelp lead or a Yelp bill. Ships in the lazy 'leadsourcefixer' bundle.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  var w = window, doc = document, KEY = 'yelp', SHOWN = 4, MAX_CENTS = 100000000, MAX_LEADS = 100000;
  var FIELDS = [
    { k: 'months', label: 'Bill ($)', money: true, of: 'billCents', aria: 'Yelp bill, dollars, for ' },
    { k: 'credits', label: 'Boost credit used ($)', money: true, of: 'creditCents', aria: 'Boost credit used, dollars, for ' },
    { k: 'leadCounts', label: 'Leads Yelp shows', money: false, of: 'typedLeads', aria: 'Leads Yelp shows for ' },
  ];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var st = { state: '', spend: null, typed: {}, last: null, saving: '' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(c) { return w.NBDWeeklyLogic.fmtDollars(c); }
  function name(ym) { return MONTHS[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4); }
  function toast(m, t) { if (typeof w.showToast === 'function') w.showToast(m, t); }
  function ready() { var D = w.NBDWeeklyData; return !!(w.NBDLeadCostAverage && w.NBDWeeklyLogic && D && typeof D.loadSpendDoc === 'function' && typeof D.saveSpendFields === 'function'); }

  /** One month's cost per lead in words. Never $0. */
  function costText(r) {
    if (r.status === 'final') return money(r.perLeadCents);
    if (r.status === 'provisional') return money(r.perLeadCents) + ' so far (provisional)';
    if (r.status === 'carried') return 'About ' + money(r.perLeadCents) + ' (provisional, from ' + name(r.from) + ')';
    return r.noLeads ? 'No leads yet' : 'Enter the bill';
  }
  function leadsText(r) { return r.leads > r.counted ? r.leads + ' (' + r.counted + ' in NBD Pro)' : String(r.leads); }
  function savedText(r, f) { return r[f.of] == null ? '' : String(f.money ? r[f.of] / 100 : r[f.of]); }

  function inner() {
    var o = st.last;
    if (!o || !ready()) return '';
    if (st.state === 'failed') return '<h3 class="lsf-q">Yelp by month</h3><p class="lsf-empty" role="alert">Could not load your Yelp numbers. Close this window and open it to try again.</p>';
    if (st.state !== 'ok') return '';
    var rows = w.NBDLeadCostAverage.months({ leads: o.leads, spend: st.spend, key: KEY, nowMs: o.nowMs, tz: o.tz });
    if (!rows.some(function (r) { return r.leads || r.billCents != null || r.creditCents != null; })) return '';
    return '<h3 class="lsf-q">Yelp by month</h3><table class="lsf-table"><thead><tr><th>Month</th><th>Leads</th><th>Cost per lead</th>' +
      FIELDS.map(function (f) { return '<th>' + f.label + '</th>'; }).join('') + '<th></th></tr></thead><tbody>' +
      rows.slice(-SHOWN).reverse().map(function (r) {
        return '<tr class="lsf-row"><td class="lsf-c-name" data-label="Month">' + name(r.month) + '</td><td data-label="Leads">' + leadsText(r) + '</td><td data-label="Cost per lead">' + esc(costText(r)) + '</td>' +
          FIELDS.map(function (f) {
            var id = r.month + '|' + f.k, v = Object.prototype.hasOwnProperty.call(st.typed, id) ? st.typed[id] : savedText(r, f);
            return '<td data-label="' + f.label + '"><input type="number" min="0" step="' + (f.money ? '0.01' : '1') + '" inputmode="decimal" class="lsf-note lsf-ym-in" aria-label="' + esc(f.aria + name(r.month)) + '" data-ym="' + id + '" value="' + esc(v) + '"></td>';
          }).join('') +
          '<td><button type="button" class="lsf-btn" data-ym-save="' + r.month + '"' + (st.saving ? ' disabled' : '') + ' aria-label="Save Yelp numbers for ' + name(r.month) + '">Save</button></td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="lsf-foot-note">Cost per lead is the month\'s bill split evenly over its leads, and it changes as bills and leads come in. Enter the whole month\'s bill: a month still running counts only its days so far. ' +
      'Boost credit is free, so it is kept out of the cost. If Yelp shows more leads than NBD Pro, phone calls included, enter Yelp\'s number.</p>';
  }
  function repaint() { var el = doc.querySelector('[data-ym-slot]'); if (el) el.innerHTML = inner(); }
  async function load() {
    if (st.state === 'loading' || !ready()) return;
    st.state = 'loading';
    var d = null;
    try { d = await w.NBDWeeklyData.loadSpendDoc(); } catch (e) { d = null; }
    if (d) { st.spend = d; st.state = 'ok'; } else st.state = 'failed';
    repaint();
  }
  /** The slot's HTML for the Weekly tab. o: { leads, nowMs, tz }. */
  function html(o) {
    st.last = o;
    if (!st.state) load();
    return '<div data-ym-slot="1">' + inner() + '</div>';
  }
  function reset() { st.state = ''; st.spend = null; st.typed = {}; }

  async function save(ym) {
    if (st.saving || st.state !== 'ok' || !ready()) return;
    var row = w.NBDLeadCostAverage.months({ leads: st.last.leads, spend: st.spend, key: KEY, nowMs: st.last.nowMs, tz: st.last.tz }).filter(function (r) { return r.month === ym; })[0];
    if (!row) return;
    var out = {}, bad = false;
    FIELDS.forEach(function (f) {
      var id = ym + '|' + f.k;
      if (!Object.prototype.hasOwnProperty.call(st.typed, id)) return;      // not touched
      var raw = String(st.typed[id]).trim(), n = Number(raw), v = raw === '' ? 0 : Math.round(f.money ? n * 100 : n);
      if (!isFinite(v) || v < 0 || v > (f.money ? MAX_CENTS : MAX_LEADS)) { bad = true; return; }
      if (v !== (row[f.of] || 0)) out[f.k] = v;                             // an emptied box clears that number
    });
    if (bad) { toast('Enter numbers of 0 or more.', 'error'); return; }
    if (!Object.keys(out).length) { toast('Nothing changed for ' + name(ym), 'info'); return; }
    st.saving = ym; repaint();
    var ok = false;
    try { ok = await w.NBDWeeklyData.saveSpendFields(ym, KEY, out); } catch (e) { ok = false; }
    st.saving = '';
    if (!ok) { repaint(); toast('Could not save. Only the owner can enter these.', 'error'); return; }
    Object.keys(out).forEach(function (k) {
      var map = Object.assign({}, st.spend[k]); map[ym] = Object.assign({}, map[ym]); map[ym][KEY] = out[k];
      st.spend = Object.assign({}, st.spend); st.spend[k] = map;
    });
    FIELDS.forEach(function (f) { delete st.typed[ym + '|' + f.k]; });
    toast('Saved Yelp for ' + name(ym), 'success');
    repaint();
    // The table above shows the same bill.
    if (Object.prototype.hasOwnProperty.call(out, 'months') && typeof w.CustomEvent === 'function' && w.dispatchEvent) w.dispatchEvent(new w.CustomEvent('nbd:lead-spend-saved', { detail: { month: ym, key: KEY, cents: out.months } }));
  }

  doc.addEventListener('input', function (ev) {
    var el = ev.target, id = el && el.getAttribute && el.getAttribute('data-ym');
    if (id && /^\d{4}-\d{2}\|[a-zA-Z]+$/.test(id)) st.typed[id] = String(el.value == null ? '' : el.value).slice(0, 12);
  });
  doc.addEventListener('click', function (ev) {
    var b = ev.target && ev.target.closest && ev.target.closest('[data-ym-save]');
    if (b) save(b.getAttribute('data-ym-save'));
  });

  w.NBDYelpMonths = { html: html, reset: reset, costText: costText };
})();
