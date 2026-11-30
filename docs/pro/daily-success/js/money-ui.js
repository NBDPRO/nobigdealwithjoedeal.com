/**
 * money-ui.js — the 💵 Money card + "Plan my paycheck" sheet (Jo's
 * operating system, Build 2, 2026-10-02). Rules: money-logic.js.
 *
 * Card (program dashboard, under the floor streak): emergency fund bar,
 * total card debt and the debt-free estimate, "Plan my paycheck".
 * Sheet: paycheck + frequency, bills, cards (nickname, balance, APR,
 * minimum), emergency fund, subscriptions (keep / cut), weekly spending
 * buffer, auto-saves — and the zero-based plan, recomputed as he types.
 * Stored in nbd_ds_money → userSettings.dsMoney (survives sign-out), where
 * the Finance Board's personal key reads it (my_money). Nicknames only:
 * a name with 6+ digits (an account number) is refused.
 *
 * 2026-11-29 (audit expansion 5):
 *   - A saved balance change is kept with its date (money-logic stampHistory),
 *     so the card and the "Payday & balances" sheet can say whether the debt
 *     is really falling, next to the plan's own estimate.
 *   - Bills and cards take an optional due day; what is due in the next 7
 *     days shows on the card and in the sheet.
 *   - The plan's lines are a payday tick list (one list per paycheck).
 *
 * Classic script after review-ui.js. Delegated listeners; every value that
 * reaches innerHTML is escaped.
 */
(function () {
  'use strict';
  if (window.NBDMoneyUI) return;
  const M = () => window.NBDMoney;
  const KEY = 'nbd_ds_money';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m) => { if (typeof window.toast === 'function') window.toast(m); };
  const toastErr = (m) => { if (typeof window.toastErr === 'function') window.toastErr(m); else toast(m); };
  const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } };
  const dollars = (c) => (c ? (Math.round(c) / 100).toFixed(2).replace(/\.00$/, '') : '');
  const pad = (n) => String(n).padStart(2, '0');
  const dkOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const today = () => (typeof window.todayKey === 'function' ? window.todayKey() : dkOf(new Date()));
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dateOf = (dk) => { const [y, m, d] = String(dk).split('-').map(Number); return new Date(y, m - 1, d); };
  // "Oct 12" (the year only when it is not this one); "Tue Dec 1"
  const shortDay = (dk) => { const t = dateOf(dk); return isNaN(t) ? String(dk) : MON[t.getMonth()] + ' ' + t.getDate() + (String(dk).slice(0, 4) === today().slice(0, 4) ? '' : ', ' + t.getFullYear()); };
  const dowDay = (dk) => { const t = dateOf(dk); return isNaN(t) ? String(dk) : DOW[t.getDay()] + ' ' + MON[t.getMonth()] + ' ' + t.getDate(); };
  const inDays = (n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : 'in ' + n + ' days');
  // The day the stored plan was last saved (its sync stamp): the date an undated balance is known from.
  function savedDk() { let at = 0; try { at = Number(localStorage.getItem(KEY + '_at')); } catch (_) { at = 0; } const d = new Date(at); return at > 0 && !isNaN(d) ? dkOf(d) : ''; }

  let _draft = null;
  function load() { return M().normalize(readJson(KEY, {})); }
  // The plan with the balances it already holds dated the day it was last saved (the first history points). Every write
  // starts from this, a payday tick included: the write moves the stamp to now, and a seed made after that would land on
  // today and be replaced by today's own save, losing the starting balance.
  function loadSeeded() { return M().seedHistory(load(), savedDk(), today()); }
  function hasData(m) { return m.pay.amountCents > 0 || m.cards.length || m.bills.length; }
  function store(m) {
    try { localStorage.setItem(KEY, JSON.stringify(m)); } catch (_) { toastErr('Could not save on this device'); return false; }
    if (typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(KEY);
    return true;
  }

  // "▼ $350 since Oct 12": down is good for a debt, up is good for the fund. '' until there are two points.
  function trendHtml(t, downIsGood) {
    if (!t || t.points < 2) return '';
    const d = t.deltaCents;
    if (!d) return '<span class="mn-flat">no change since ' + esc(shortDay(t.startDk)) + '</span>';
    return '<span class="' + ((downIsGood ? d < 0 : d > 0) ? 'mn-good' : 'mn-warn') + '">' + (d < 0 ? '▼ ' : '▲ ') + esc(M().fmt(Math.abs(d))) + ' since ' + esc(shortDay(t.startDk)) + '</span>';
  }
  const dueName = (d) => esc(d.name) + (d.kind === 'card' ? ' minimum' : '');

  // ── dashboard card ─────────────────────────────────────────────────────
  function cardHtml() {
    if (!M()) return '';
    const m = load();
    if (!hasData(m)) {
      return '<div class="wc-card mn-card" id="mnCard"><div class="wc-card-h">💵 Money</div>' +
        '<div class="wc-meta">Put in your paycheck, bills and cards once — every dollar gets a job, and you see your debt-free date.</div>' +
        '<button type="button" class="btn mn-start" data-mn-action="open">Plan my paycheck</button></div>';
    }
    const p = M().plan(m);
    const pay = p.debt.payoff;
    const fund = p.fund.targetCents ? '<div class="mn-bar"><i class="mn-fill" data-pct="' + Math.round((p.fund.pct || 0) * 100) + '"></i></div>' +
      '<div class="wc-meta">Emergency fund ' + esc(M().fmt(p.fund.balanceCents)) + ' of ' + esc(M().fmt(p.fund.targetCents)) + '</div>' : '';
    const debt = p.debt.totalCents ? '<div class="wc-meta">Cards ' + esc(M().fmt(p.debt.totalCents)) + ' · ' +
      (pay.capped ? 'not paid off at this pace' : 'debt-free in ~' + esc(pay.months) + ' month' + (pay.months === 1 ? '' : 's')) + '</div>' : '<div class="wc-meta">No card debt. 🔒</div>';
    const moved = trendHtml(M().trend(m.hist.debt), true);
    const short = p.shortCents ? '<div class="wc-meta mn-short">Short ' + esc(M().fmt(p.shortCents)) + ' per paycheck — cut something.</div>' : '';
    const due = M().dueSoon(m, today(), 7).filter((d) => !d.paid);   // a payment marked paid is no longer a heads-up
    const dueHtml = due.length ? '<div class="mn-due"><div class="mn-due-h">Due in the next 7 days</div>' +
      due.slice(0, 3).map((d) => '<div class="mn-due-row"><span>' + dueName(d) + ' <small>' + esc(d.inDays < 2 ? inDays(d.inDays) : dowDay(d.dk)) + '</small></span><b>' + (d.cents ? esc(M().fmt(d.cents)) : '') + '</b></div>').join('') +
      (due.length > 3 ? '<div class="wc-meta">+' + (due.length - 3) + ' more</div>' : '') + '</div>' : '';
    const pd = M().payday(m, today());
    return '<div class="wc-card mn-card" id="mnCard"><div class="wc-card-h">💵 Money</div>' + fund + debt + (moved ? '<div class="wc-meta mn-moved">' + moved + '</div>' : '') + short + dueHtml +
      '<div class="mn-btns"><button type="button" class="btn btn-ghost mn-open" data-mn-action="track">Payday &amp; balances' + (pd.dk && pd.of ? ' · ' + pd.done + '/' + pd.of : '') + '</button>' +
      '<button type="button" class="btn btn-ghost mn-open" data-mn-action="open">Plan my paycheck</button></div></div>';
  }

  // ── sheet ──────────────────────────────────────────────────────────────
  function sheet() {
    let el = document.getElementById('mnOverlay');
    if (!el) { el = document.createElement('div'); el.id = 'mnOverlay'; el.className = 'wc-ov'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Money plan'); document.body.appendChild(el); }
    return el;
  }
  const money = (field, idx, val, ph) => '<input class="wc-in mn-in" inputmode="decimal" data-mn-field="' + field + '"' + (idx != null ? ' data-mn-i="' + idx + '"' : '') + ' value="' + esc(val) + '" placeholder="' + esc(ph || '0') + '">';
  const text = (field, idx, val, ph) => '<input class="wc-in mn-in mn-name" data-mn-field="' + field + '" data-mn-i="' + idx + '" maxlength="40" value="' + esc(val) + '" placeholder="' + esc(ph) + '">';
  const day = (field, idx, val, label) => '<input class="wc-in mn-in mn-day" inputmode="numeric" maxlength="2" data-mn-field="' + field + '" data-mn-i="' + idx + '" value="' + esc(val || '') + '" placeholder="Day" aria-label="' + esc(label) + '">';
  const rm = (list, i) => '<button type="button" class="mn-x" data-mn-action="rm" data-mn-list="' + list + '" data-mn-i="' + i + '" aria-label="Remove">✕</button>';
  // The last dated balance of a card, shown under its fields while the balance is being changed.
  function onRecord(c) { const h = c.hist && c.hist[c.hist.length - 1]; return h ? '<div class="mn-was">On record: ' + esc(M().fmt(h.c)) + ' on ' + esc(shortDay(h.d)) + '. A new balance is saved with today&#39;s date.</div>' : ''; }

  function formHtml(d) {
    const freqs = Object.keys(M().PERIODS).map((k) => '<option value="' + k + '"' + (d.pay.freq === k ? ' selected' : '') + '>' + esc(M().FREQ_LABEL[k]) + '</option>').join('');
    const rows = (list, f) => d[list].map(f).join('');
    return '<div class="wc-lbl">Paycheck (take-home)</div><div class="mn-row2">' + money('pay', null, dollars(d.pay.amountCents), '1500') +
      '<select class="wc-in mn-in" data-mn-field="freq">' + freqs + '</select></div>' +
      '<div class="wc-lbl">Bills <small>(monthly, and the day of the month it is due if you want a heads-up)</small></div>' + rows('bills', (b, i) => '<div class="mn-row">' + text('bills.name', i, b.name, 'Rent') + money('bills.monthly', i, dollars(b.monthlyCents)) + day('bills.due', i, b.dueDay, 'Day of the month this bill is due, 1 to 31') + rm('bills', i) + '</div>') +
      '<button type="button" class="mn-add" data-mn-action="add" data-mn-list="bills">+ Bill</button>' +
      '<div class="wc-lbl">Credit cards <small>(nickname, balance, APR %, monthly minimum — never the card number)</small></div>' +
      rows('cards', (c, i) => '<div class="mn-card-row">' + text('cards.name', i, c.name, 'Chase Freedom') + rm('cards', i) +
        '<div class="mn-row3">' + money('cards.balance', i, dollars(c.balanceCents), 'Balance') +
        '<input class="wc-in mn-in" inputmode="decimal" data-mn-field="cards.apr" data-mn-i="' + i + '" value="' + esc(c.aprPct || '') + '" placeholder="APR %">' +
        money('cards.min', i, dollars(c.minCents), 'Minimum') + '</div>' +
        '<label class="mn-due-l">Minimum due on day ' + day('cards.due', i, c.dueDay, 'Day of the month this card&#39;s minimum is due, 1 to 31') + ' of the month</label>' + onRecord(c) + '</div>') +
      '<button type="button" class="mn-add" data-mn-action="add" data-mn-list="cards">+ Card</button>' +
      '<div class="wc-lbl">Emergency fund</div><div class="mn-row2">' + money('fund.balance', null, dollars(d.fund.balanceCents), 'Have now') + money('fund.target', null, dollars(d.fund.targetCents), 'Target') + '</div>' +
      '<div class="wc-lbl">Subscriptions <small>(monthly — tick to keep)</small></div>' + rows('subs', (s, i) => '<div class="mn-row"><label class="mn-keep"><input type="checkbox" data-mn-field="subs.keep" data-mn-i="' + i + '"' + (s.keep ? ' checked' : '') + '></label>' +
        text('subs.name', i, s.name, 'Netflix') + money('subs.monthly', i, dollars(s.monthlyCents)) + rm('subs', i) + '</div>') +
      '<button type="button" class="mn-add" data-mn-action="add" data-mn-list="subs">+ Subscription</button>' +
      '<div class="wc-lbl">Auto-saves <small>(monthly: Roth IRA, HSA…)</small></div>' + rows('saves', (s, i) => '<div class="mn-row">' + text('saves.name', i, s.name, 'Roth IRA') + money('saves.monthly', i, dollars(s.monthlyCents)) + rm('saves', i) + '</div>') +
      '<button type="button" class="mn-add" data-mn-action="add" data-mn-list="saves">+ Auto-save</button>' +
      '<div class="wc-lbl">Weekly spending buffer</div>' + money('buffer', null, dollars(d.bufferWeeklyCents), '75');
  }
  function planHtml(d) {
    const p = M().plan(d);
    if (!p.payCents) return '<div class="wc-meta">Put in your paycheck to see the plan.</div>';
    const lines = p.lines.map((l) => '<div class="rv-row mn-' + esc(l.kind) + '"><span>' + esc(l.label) + '</span><b>' + esc(M().fmt(l.cents)) + '</b></div>').join('');
    const pay = p.debt.payoff;
    return '<div class="wc-sum"><div><b>' + esc(M().fmt(p.payCents)) + '</b>' + esc(p.freqLabel) + '</div><div><b>' + (p.shortCents ? '−' + esc(M().fmt(p.shortCents)) : '$0') + '</b>left unassigned</div></div>' + lines +
      (p.shortCents ? '<div class="mn-short">Your fixed costs are ' + esc(M().fmt(p.shortCents)) + ' more than this paycheck. Cut a subscription or a bill before anything else.</div>' : '') +
      (p.debt.totalCents ? '<div class="wc-meta">Payoff order (highest APR first): ' + esc(p.debt.order.join(' → ')) + '. ' +
        (pay.capped ? 'At this pace the cards are never paid off — raise the payment.' : 'Debt-free in ~' + esc(pay.months) + ' months; ' + esc(M().fmt(pay.interestCents)) + ' in interest.') + '</div>' : '') +
      (p.fund.targetCents && p.fund.paychecksToTarget ? '<div class="wc-meta">Emergency fund full in ~' + esc(p.fund.paychecksToTarget) + ' paycheck' + (p.fund.paychecksToTarget === 1 ? '' : 's') + '.</div>' : '') +
      (p.cutSavedMonthlyCents ? '<div class="wc-meta">Cutting subscriptions frees ' + esc(M().fmt(p.cutSavedMonthlyCents)) + ' a month.</div>' : '') +
      '<div class="wc-hint">A pressure-test, not financial advice — check big moves (closing cards, retirement) with a professional.</div>';
  }
  function paintPlan() { const el = document.getElementById('mnPlan'); if (el && _draft) el.innerHTML = planHtml(_draft); }
  function paint() {
    const el = sheet();
    el.innerHTML = '<div class="wc-box"><div class="wc-top"><button class="wc-x" data-mn-action="close" aria-label="Close">✕</button>' +
      '<div class="wc-title">Plan my paycheck</div><span></span></div>' +
      '<div class="wc-hint">Every dollar gets a job: bills and minimums first, then the emergency fund, then extra on the highest-APR card.</div>' +
      '<div id="mnForm">' + formHtml(_draft) + '</div>' +
      '<div class="wc-lbl">Your plan</div><div id="mnPlan">' + planHtml(_draft) + '</div>' +
      '<div class="wc-foot"><button class="btn wc-finish" data-mn-action="save">Save</button><button class="btn btn-ghost" data-mn-action="close">Cancel</button></div></div>';
  }
  // The balances the plan already holds become the first dated points (the day it was last saved) before anything is changed.
  function open() { if (!M()) return; _draft = loadSeeded(); paint(); const el = sheet(); el.classList.add('open'); document.body.classList.add('wc-lock'); if (window.NBDNav) window.NBDNav.opened('money', close); }
  function close() { if (window.NBDNav) window.NBDNav.closed('money'); const el = document.getElementById('mnOverlay'); if (el) el.classList.remove('open'); document.body.classList.remove('wc-lock'); _draft = null; }

  function setField(field, i, el) {
    const d = _draft; if (!d) return;
    const v = el.type === 'checkbox' ? el.checked : el.value;
    const [list, prop] = field.split('.');
    if (field === 'pay') d.pay.amountCents = M().toCents(v);
    else if (field === 'freq') d.pay.freq = v;
    else if (field === 'buffer') d.bufferWeeklyCents = M().toCents(v);
    else if (list === 'fund') d.fund[prop === 'balance' ? 'balanceCents' : 'targetCents'] = M().toCents(v);
    else if (d[list] && d[list][i]) {
      const row = d[list][i];
      if (prop === 'name') {
        row.name = String(v).slice(0, 40);
        el.classList.toggle('mn-bad', M().badName(v));
        if (M().badName(v)) toast('Nickname only — never an account or card number');
      } else if (prop === 'monthly') row.monthlyCents = M().toCents(v);
      else if (prop === 'balance') row.balanceCents = M().toCents(v);
      else if (prop === 'min') row.minCents = M().toCents(v);
      else if (prop === 'apr') row.aprPct = Math.max(0, Math.min(99, parseFloat(v) || 0));
      else if (prop === 'keep') row.keep = !!v;
      else if (prop === 'due') { row.dueDay = M().dueDay(v); el.classList.toggle('mn-bad', String(v).trim() !== '' && !row.dueDay); }
    }
    paintPlan();
  }
  function save() {
    if (!_draft) return;
    const raw = _draft;
    if (['bills', 'cards', 'subs', 'saves'].some((l) => raw[l].some((r) => M().badName(r.name)))) { toast('Remove the account / card number from a name first'); return; }
    // A balance that changed since its last dated point gets a point for today, instead of only overwriting the number.
    // The stored plan goes with it, so a card taken out in this save is known with its own history.
    const clean = M().stampHistory(M().normalize(raw), today(), loadSeeded());
    if (!store(clean)) return;
    close();
    toast('Money plan saved');
    refresh();
    // Hand the Finance Board the new plan right away (review-ui publishes it in the snapshot).
    try { if (window.NBDReviewUI && typeof window.NBDReviewUI.publish === 'function') window.NBDReviewUI.publish(); } catch (_) {}
  }

  // ── "Payday & balances": what is due, the payday tick list, the dated balances ──
  let _armed = false;   // "Start the next paycheck" was tapped once while ticks would be cleared
  function trackSheet() {
    let el = document.getElementById('mnTrackOverlay');
    if (!el) { el = document.createElement('div'); el.id = 'mnTrackOverlay'; el.className = 'wc-ov'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Payday and balances'); document.body.appendChild(el); }
    return el;
  }
  const spark = (hist) => { const pts = M().sparkPoints(hist, 120, 32); return pts ? '<svg class="mn-spark" viewBox="0 0 120 32" width="120" height="32" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="2" points="' + esc(pts) + '"/></svg>' : ''; };
  function payHint(pd) {
    if (!pd.payCents) return 'Put in your paycheck under Plan my paycheck and its lines become a tick list here.';
    return (pd.dk ? 'Started ' + dowDay(pd.dk) + '.' + (pd.stale ? ' That paycheck is behind you: start the next one.' : '') : 'Tick a line as you do it. The first tick starts this paycheck&#39;s list.') +
      (pd.last ? ' Last paycheck (' + esc(shortDay(pd.last.d)) + '): ' + pd.last.n + ' of ' + pd.last.of + ' done.' : '');
  }
  function trackHtml() {
    const m = load(), tk = today(), p = M().plan(m), pd = M().payday(m, tk), due = M().dueSoon(m, tk, 7);
    const anyDueDay = m.bills.some((b) => b.dueDay) || m.cards.some((c) => c.dueDay);
    // Tick a payment once it is paid: it stops being a reminder (here, on the card, in Next-Up) until its next due date.
    const dueRows = due.map((d) => '<label class="mn-tick' + (d.paid ? ' done' : '') + '"><input type="checkbox" data-mn-paid="' + esc(d.key) + '"' + (d.paid ? ' checked' : '') + ' aria-label="Paid: ' + dueName(d) + ', due ' + esc(dowDay(d.dk)) + '"><span><b class="mn-n">' + dueName(d) + '</b><small class="mn-when">' + esc(dowDay(d.dk)) + ' · ' + esc(inDays(d.inDays)) + (d.paid ? ' · paid' : '') + '</small></span><b>' + (d.cents ? esc(M().fmt(d.cents)) : '') + '</b></label>').join('');
    const ticks = pd.items.map((i) => '<label class="mn-tick' + (i.done ? ' done' : '') + '"><input type="checkbox" data-mn-tick="' + esc(i.key) + '"' + (i.done ? ' checked' : '') + '><span>' + esc(i.label) + '</span><b>' + esc(M().fmt(i.cents)) + '</b></label>').join('');
    const debtT = M().trend(m.hist.debt), fundT = M().trend(m.hist.fund);
    const cards = m.cards.filter((c) => c.hist.length).map((c) => { const t = M().trend(c.hist); return '<div class="rv-row"><span><b class="mn-n">' + esc(c.name) + '</b><small class="mn-when">' + (t.points > 1 ? esc(M().fmt(t.startCents)) + ' → ' + esc(M().fmt(t.nowCents)) : 'since ' + esc(shortDay(t.startDk))) + '</small></span><span class="mn-delta">' + (trendHtml(t, true) || esc(M().fmt(t.nowCents))) + '</span></div>'; }).join('');
    const dated = debtT || fundT || cards;
    return '<div class="wc-box"><div class="wc-top"><button type="button" class="wc-x" data-mn-action="track-close" aria-label="Close">✕</button><div class="wc-title">Payday &amp; balances</div><span></span></div>' +
      '<div class="wc-lbl">Due in the next 7 days' + (due.length ? ' <small>tick it once it is paid</small>' : '') + '</div>' +
      (dueRows || '<div class="wc-meta">' + (anyDueDay ? 'Nothing due in the next 7 days.' : 'Give a bill or a card a due day under Plan my paycheck and it shows up here a week ahead.') + '</div>') +
      '<div class="wc-lbl">Payday checklist' + (pd.payCents ? ' <small>' + esc(M().fmt(pd.payCents)) + ' ' + esc(pd.freqLabel) + '</small>' : '') + ' <span class="mn-count" id="mnCount">' + (pd.of ? pd.done + ' of ' + pd.of : '') + '</span></div>' +
      '<div class="wc-meta" id="mnPayHint">' + payHint(pd) + '</div>' +
      (pd.shortCents ? '<div class="mn-short">These lines are ' + esc(M().fmt(pd.shortCents)) + ' more than the paycheck.</div>' : '') +
      ticks +
      (pd.of ? '<button type="button" class="btn btn-ghost mn-new" data-mn-action="pay-new">' + (_armed ? 'Tap again to clear the ticks' : 'Start the next paycheck') + '</button>' : '') +
      '<div class="wc-lbl">Balances over time</div>' +
      (dated ? (debtT ? '<div class="mn-total"><div><div class="mn-big">' + esc(M().fmt(p.debt.totalCents)) + ' <small>card debt</small></div><div class="wc-meta">' + (trendHtml(debtT, true) || 'since ' + esc(shortDay(debtT.startDk))) + '</div></div><div class="mn-chart">' + spark(m.hist.debt) + '</div></div>' +
          '<div class="wc-meta">' + esc(M().paceLine(p, M().pace(m.hist.debt))) + '</div>' : '') + cards +
        (fundT ? '<div class="rv-row"><span><b class="mn-n">Emergency fund</b><small class="mn-when">' + (fundT.points > 1 ? esc(M().fmt(fundT.startCents)) + ' → ' + esc(M().fmt(fundT.nowCents)) : 'since ' + esc(shortDay(fundT.startDk))) + '</small></span><span class="mn-delta">' + (trendHtml(fundT, false) || esc(M().fmt(fundT.nowCents))) + '</span></div>' : '')
        : '<div class="wc-meta">No dated balances yet. Change a balance under Plan my paycheck and save: from then on every change is kept with its date.</div>') +
      '<div class="wc-hint mn-foot-hint">Balances are what you typed, on the day you saved them. A pressure-test, not financial advice.</div>' +
      '<div class="wc-foot"><button type="button" class="btn wc-finish" data-mn-action="track-plan">Update balances</button><button type="button" class="btn btn-ghost" data-mn-action="track-close">Close</button></div></div>';
  }
  function openTrack() { if (!M()) return; _armed = false; const el = trackSheet(); el.innerHTML = trackHtml(); el.classList.add('open'); el.scrollTop = 0; document.body.classList.add('wc-lock'); if (window.NBDNav) window.NBDNav.opened('money-track', closeTrack); }
  function closeTrack() { if (window.NBDNav) window.NBDNav.closed('money-track'); const el = document.getElementById('mnTrackOverlay'); if (el) el.classList.remove('open'); document.body.classList.remove('wc-lock'); _armed = false; refresh(); }
  // One tick: saved at once; only the count and the hint are redrawn, so the checkbox keeps the focus.
  function tick(box) {
    const next = M().paydayTick(loadSeeded(), box.dataset.mnTick, box.checked, today());
    if (!store(next)) { box.checked = !box.checked; return; }
    const row = box.closest('.mn-tick'); if (row) row.classList.toggle('done', box.checked);
    const pd = M().payday(next, today());
    const count = document.getElementById('mnCount'), hint = document.getElementById('mnPayHint');
    if (count) count.textContent = pd.of ? pd.done + ' of ' + pd.of : '';
    if (hint) hint.innerHTML = payHint(pd);
    if (pd.of && pd.done === pd.of) toast('Every dollar of this paycheck has its job');
  }
  // A due payment marked paid (or not): saved at once; only the row is restyled, so the checkbox keeps the focus.
  function paid(box) {
    const next = M().markPaid(loadSeeded(), box.dataset.mnPaid, box.checked, today());
    if (!store(next)) { box.checked = !box.checked; return; }
    const row = box.closest('.mn-tick'); if (row) row.classList.toggle('done', box.checked);
    if (box.checked) toast('Marked paid');
  }
  function payNew() {
    const m = loadSeeded(), pd = M().payday(m, today());
    if (pd.done > 0 && !pd.stale && !_armed) { _armed = true; trackSheet().innerHTML = trackHtml(); return; }   // ticks of a paycheck still in progress: ask once more
    _armed = false;
    if (!store(M().paydayStart(m, today()))) return;
    trackSheet().innerHTML = trackHtml();
    toast('New paycheck: the list is clear');
  }

  document.addEventListener('input', (ev) => { const t = ev.target; if (t && t.dataset && t.dataset.mnField && t.type !== 'checkbox') setField(t.dataset.mnField, Number(t.dataset.mnI), t); });
  document.addEventListener('change', (ev) => {
    const t = ev.target; if (!t || !t.dataset) return;
    if (t.dataset.mnTick != null) tick(t);
    else if (t.dataset.mnPaid != null) paid(t);
    else if (t.dataset.mnField && (t.type === 'checkbox' || t.tagName === 'SELECT')) setField(t.dataset.mnField, Number(t.dataset.mnI), t);
  });
  document.addEventListener('click', (ev) => {
    const t = ev.target.closest && ev.target.closest('[data-mn-action]');
    if (!t) { if (ev.target && ev.target.id === 'mnOverlay') close(); else if (ev.target && ev.target.id === 'mnTrackOverlay') closeTrack(); return; }
    const a = t.dataset.mnAction;
    if (a === 'open') open();
    else if (a === 'close') close();
    else if (a === 'save') save();
    else if (a === 'track') openTrack();
    else if (a === 'track-close') closeTrack();
    else if (a === 'track-plan') { closeTrack(); open(); }
    else if (a === 'pay-new') payNew();
    else if (a === 'add' && _draft) {
      const l = t.dataset.mnList;
      const blank = { bills: { name: '', monthlyCents: 0, dueDay: 0 }, cards: { name: '', balanceCents: 0, aprPct: 0, minCents: 0, dueDay: 0, hist: [] }, subs: { name: '', monthlyCents: 0, keep: true }, saves: { name: '', monthlyCents: 0 } }[l];
      if (blank && _draft[l].length < 40) { _draft[l].push(blank); document.getElementById('mnForm').innerHTML = formHtml(_draft); }
    } else if (a === 'rm' && _draft) {
      const l = t.dataset.mnList, i = Number(t.dataset.mnI);
      if (_draft[l]) { _draft[l].splice(i, 1); document.getElementById('mnForm').innerHTML = formHtml(_draft); paintPlan(); }
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (document.querySelector('#mnOverlay.open')) close(); else if (document.querySelector('#mnTrackOverlay.open')) closeTrack();
  });

  // ── hooks ──────────────────────────────────────────────────────────────
  function paintBars(root) { (root || document).querySelectorAll('.mn-fill[data-pct]').forEach((el) => { el.style.width = Math.max(0, Math.min(100, Number(el.dataset.pct) || 0)) + '%'; }); }
  function mountDash() {
    const main = document.getElementById('main');
    if (!main || document.getElementById('fit-pb') || document.getElementById('mnCard')) return;
    const box = document.createElement('div');
    box.className = 'mn-dash';
    box.innerHTML = cardHtml();
    const after = document.querySelector('.rv-dash');
    if (after && after.parentNode === main) main.insertBefore(box, after.nextSibling); else main.insertBefore(box, main.firstChild);
    paintBars(box);
  }
  // The Dashboard card registry's mount (dash-registry.js, order 90): the same box mountDash() inserts, returned instead.
  function dashCard() { const box = document.createElement('div'); box.className = 'mn-dash'; box.innerHTML = cardHtml(); paintBars(box); return box; }
  function refresh() {
    if (window.NBDDash && window.NBDDash.refresh('money')) return;
    const old = document.querySelector('.mn-dash'); if (old) old.remove(); try { mountDash(); } catch (_) {}
  }
  function hook() {
    const orig = window.renderDash;
    if (typeof orig === 'function' && !orig.__money) {
      const wrapped = function () { const r = orig.apply(this, arguments); try { mountDash(); } catch (_) {} return r; };
      Object.keys(orig).forEach((k) => { wrapped[k] = orig[k]; });
      wrapped.__money = true;
      window.renderDash = wrapped;
    }
  }
  function boot() {
    if (!M()) return;
    // With the registry the card is one register() line; the renderDash wrap below is only for a page where dash-registry.js did not load.
    if (window.NBDDash) { window.NBDDash.register('money', 90, dashCard, { label: 'Money' }); return; }
    hook();
    try { if (typeof window.renderDash === 'function' && document.getElementById('main') && !document.getElementById('fit-pb')) mountDash(); } catch (_) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.NBDMoneyUI = { cardHtml, open, close, refresh, openTrack, closeTrack, trackHtml };
})();
