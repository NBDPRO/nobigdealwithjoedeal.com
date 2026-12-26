/**
 * price-sweep-ui.js: the preview and save steps for a price file that covers several
 * suppliers (Product Library Phase 1B, J-073, 2026-12-26; flag supplierPricing).
 *
 * "Import prices" (price-import.js) opens the sheet and reads the CSV. When the file has
 * the multi-supplier columns it hands over here: check the suppliers and answer the tax
 * question, look at what would change, tick what to keep, then save. Nothing is written
 * before Save. The file stays on the device: its rows, name and fingerprint are saved.
 *
 * What the file means is worked out in price-sweep.js; saving and undoing go through
 * NBDPriceLedger. Every cell goes through esc(); clicks and changes delegate on data-prw-*.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;
  const w = window;
  const LG = () => w.NBDPriceLogic;
  const PL = () => w.NBDPriceLedger;
  const SW = () => w.NBDPriceSweep;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof w.showToast === 'function') w.showToast(m, k || 'info'); };
  const PAGE = 50;
  const money = (m) => LG().microsToText(m);
  const n = (v) => Number(v || 0).toLocaleString('en-US');

  const NO_PRICE = { call_branch: 'No price: call the branch', price_at_invoicing: 'No price: set at invoicing', price_not_shown: 'No price shown' };
  const UNITS = { BDL: 'bundle', RL: 'roll', BX: 'box', PC: 'piece', EA: 'each', SHT: 'sheet', SQ: 'square', LF: 'linear foot', SF: 'square foot', GAL: 'gallon', PAIL: 'pail', TUBE: 'tube', BAG: 'bag', CTN: 'carton', PLT: 'pallet', LB: 'pound', KIT: 'kit', PNL: 'panel', BDNL: 'bundle' };
  const FLAGS = {
    conflict: 'Two different prices for the same day: pick one', unit_changed: 'Sold by a different unit than last time', unit_suspect: 'May be the price of a different unit',
    unit_unclear: 'Unit not recognized', generic_name: 'Name is only a color or size', brand_unclear: 'Brand not clear', category_unclear: 'Category not clear', no_sku: 'No item number', mixed_colors: 'Notes mention more than one supplier: colors may differ',
  };
  const ERRORS = {
    bad_supplier: 'no supplier', no_name: 'no name or item number', bad_item_number: 'item number too long', bad_status: 'price status not recognized', bad_price: 'price is not a number above zero', no_price: 'marked as checked, but no price',
    price_and_status: 'has a price, but the status says there is none', bad_date: 'date is missing or not like 2026-01-31', future_date: 'date is in the future',
  };
  const TABS = [
    ['new_product', 'New products', (l) => l.bucket === 'new_product'], ['new_offer', 'New from a supplier', (l) => l.bucket === 'new_offer' || l.bucket === 'first_price'],
    ['up', 'Price up', (l) => l.bucket === 'up'], ['down', 'Price down', (l) => l.bucket === 'down'], ['same', 'No change', (l) => l.bucket === 'same'],
    ['now_unpriced', 'Now no price', (l) => l.bucket === 'now_unpriced'], ['older', 'Older than you have', (l) => l.bucket === 'older'],
    ['duplicates', 'Listed twice', (l) => l.duplicate], ['review', 'Needs a look', (l) => l.flags.length > 0 || !!l.suggestion],
  ];

  let S = null;
  const body = () => document.getElementById('priBody');
  const opt = (value, label, on) => '<option value="' + esc(value) + '"' + (on ? ' selected' : '') + '>' + esc(label) + '</option>';
  const field = (label, control, hint) => '<label class="prl-field"><span class="prl-label">' + esc(label) + '</span>' + control + (hint ? '<span class="prl-hint">' + esc(hint) + '</span>' : '') + '</label>';
  const day = (ymd) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '')); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : ''; };
  const choices = () => ({ excluded: S.excluded, confirmPacks: S.confirmPacks, same: S.same, taxIncluded: S.tax === 'yes' });

  async function fingerprint(text) {
    const bytes = new TextEncoder().encode(text);
    const hash = await w.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash)).map((b) => ('0' + b.toString(16)).slice(-2)).join('');
  }

  /** price-import.js hands over a file whose columns are the multi-supplier ones. onBack goes back to its form. */
  async function start(input) {
    S = { file: input.name, table: input.table, headerRow: input.headerRow, onBack: input.onBack, step: 'setup', loading: true, tax: '', error: '', suppliers: {}, units: {}, picks: {}, excluded: {}, same: {}, confirmPacks: false, tab: '', shown: PAGE, sha: '' };
    const mine = S;
    paint();
    const [sha, accounts, offers, catalog] = await Promise.all([fingerprint(input.text), PL().suppliers(), PL().allOffers(5000), PL().catalogProducts()]);
    if (S !== mine) return;
    const lib = w._productLib && typeof w._productLib.getProducts === 'function' ? w._productLib.getProducts() : [];
    S.sha = sha;
    S.known = { accounts, offers, catalog, products: lib };
    S.loading = false;
    replan();
    paint();
  }
  function stop() { S = null; }

  function replan() {
    const nowMs = Date.now(), r = SW().readRows(S.table, S.headerRow, { accounts: S.known.accounts, nowMs, suppliers: S.suppliers, units: S.units });
    if (!r.ok) { S.error = 'That file has more than 5,000 rows. Split it into smaller files.'; S.plan = null; return; }
    if (!r.rows.length) { S.error = 'That file has no rows under its column names.'; S.plan = null; return; }
    const set = PL().compareSettings();
    S.plan = SW().plan(r.rows, S.known, { nowMs, alertBps: set && set.alertBps, picks: S.picks });
  }

  // ---- step 1: who the suppliers are, and the tax question ----

  function setupHtml() {
    const p = S.plan;
    if (!p) return '<div class="prl-error" role="alert">' + esc(S.error) + '</div>' + backRow('back');
    const mine = S.known.accounts.filter((a) => a.active !== false).map((a) => [a.supplierId || a.id, a.label || a.supplierId]);
    const reg = LG().SUPPLIERS;
    const known = Object.keys(reg).filter((id) => id !== 'other' && !mine.some((m) => m[0] === id)).map((id) => [id, reg[id].label]);
    const rows = p.suppliers.map((s) => {
      const name = s.names[0], key = name.toLowerCase();
      const has = mine.concat(known).some((m) => m[0] === s.supplierId);
      const branches = s.added.length ? 'New here: ' + s.added.map((b) => b.label).join(', ') + '.' : '';
      return field(name + ' (' + n(s.rows) + (s.rows === 1 ? ' row)' : ' rows)'), '<select class="prl-input" data-prw-change="supplier" data-prw-id="' + esc(key) + '">' +
        (has ? '' : opt(s.supplierId, name + ' (add as a new supplier)', true)) +
        mine.map((m) => opt(m[0], m[1], m[0] === s.supplierId)).join('') + known.map((m) => opt(m[0], m[1] + ' (add to my suppliers)', m[0] === s.supplierId)).join('') + '</select>', branches);
    }).join('');
    const units = p.unknownUnits.concat(Object.keys(S.units)).filter((u, i, a) => a.indexOf(u) === i).map((u) => field('What does the unit "' + u + '" mean?',
      '<select class="prl-input" data-prw-change="unit" data-prw-id="' + esc(u.toUpperCase()) + '">' + opt('', 'Not sure, keep it as printed', !S.units[u.toUpperCase()]) +
      LG().UNITS.map((x) => opt(x, UNITS[x] || x, S.units[u.toUpperCase()] === x)).join('') + '</select>')).join('');
    return '<div class="prl-form"><h3 class="prl-h3">' + esc(S.file) + '</h3>' +
      '<p class="prl-sub">' + n(p.counts.rows) + (p.counts.rows === 1 ? ' row' : ' rows') + ' from ' + n(p.suppliers.length) + (p.suppliers.length === 1 ? ' supplier' : ' suppliers') + '. Nothing is saved until you have looked at the changes.</p>' +
      rows + units +
      field('Is sales tax in these prices?', '<select class="prl-input" data-prw-change="tax">' + opt('', 'Choose…', !S.tax) + opt('no', 'No, before tax', S.tax === 'no') + opt('yes', 'Yes, tax included', S.tax === 'yes') + '</select>', 'Asked once for the whole file.') +
      (S.error ? '<div class="prl-error" role="alert">' + esc(S.error) + '</div>' : '') +
      '<div class="prl-actions"><button type="button" class="btn btn-orange prl-btn" data-prw-action="preview">See the changes</button>' +
      '<button type="button" class="ui-btn-quiet prl-btn" data-prw-action="back">Back</button></div></div>';
  }
  const backRow = (action) => '<div class="prl-actions"><button type="button" class="ui-btn-quiet prl-btn" data-prw-action="' + action + '">Back</button></div>';

  // ---- step 2: the changes ----

  const unitText = (r) => (r.unit ? ' per ' + (r.per > 1 ? r.per + ' ' : '') + (UNITS[r.unit] || r.unit) : (r.uomRaw ? ' per ' + r.uomRaw : ''));
  function packText(k) {
    const one = UNITS[k.purchaseUnit] || k.purchaseUnit, cat = UNITS[k.catalogUnit] || k.catalogUnit, many = (q, u) => q + ' ' + u + (Number(q) === 1 || /(foot|each)$/.test(u) ? '' : (/x$/.test(u) ? 'es' : 's'));
    return k.den > 1 && k.num === 1 ? many(k.den, one) + ' = 1 ' + cat : '1 ' + one + ' = ' + many(LG().ratioText(k), cat).replace(/ linear foot$/, ' linear feet');
  }

  function lineHtml(l) {
    const r = l.row, on = SW().isIncluded(l, choices()), id = esc(l.key);
    const price = l.conflict ? '<div class="prw-now is-none">Pick a price</div>' : r.priceMicros === null ? '<div class="prw-now is-none">' + esc(NO_PRICE[r.priceStatus]) + '</div>' : '<div class="prw-now">' + esc(money(r.priceMicros)) + '<span class="prl-dim">' + esc(unitText(r)) + '</span></div>';
    const old = l.oldPrice ? '<div class="prl-dim">Was ' + esc(money(l.oldPrice.micros)) + (l.oldPrice.on ? ' on ' + esc(day(l.oldPrice.on)) : '') + '</div>' : '';
    const move = l.delta ? '<div class="prw-move ' + (l.delta > 0 ? 'is-up' : 'is-down') + (l.big ? ' is-big' : '') + '">' + (l.delta > 0 ? 'Up ' : 'Down ') + esc(money(Math.abs(l.delta))) + ' (' + esc(LG().tenthsText(Math.abs(l.tenths)).replace('.0%', '%')) + ')' + (l.big ? ', a big change' : '') + '</div>' : '';
    const notes = [];
    l.flags.forEach((f) => notes.push(esc(FLAGS[f] || f)));
    if (l.duplicate) notes.push('Rows ' + esc(l.fileLines.join(' and ')) + ' of the file say the same thing and are saved once');
    if (l.older.length) notes.push(n(l.older.length) + (l.older.length === 1 ? ' older price goes' : ' older prices go') + ' into the history');
    if (l.bucket === 'older') notes.push('You already have a newer look at this one, so it only goes into the history');
    if (!l.offer && l.pack && l.pack.printed) notes.push('File says ' + esc(packText(l.pack)));
    const pick = l.conflict ? '<fieldset class="prl-ticks"><legend class="prl-label">Which one is right?</legend>' + l.conflict.map((c) => '<label class="prl-tick"><input type="radio" name="prw_' + id + '" data-prw-change="pick" data-prw-id="' + id + '" value="' + esc(c.line) + '">' +
      esc((c.priceMicros === null ? NO_PRICE[c.priceStatus] : money(c.priceMicros)) + unitText(c)) + '</label>').join('') + '</fieldset>' : '';
    const same = l.suggestion ? '<label class="prl-tick"><input type="checkbox" data-prw-change="same" data-prw-id="' + esc(l.groupKey) + '"' + (S.same[l.groupKey] ? ' checked' : '') + '>Same product as ' + esc(l.suggestion.name) + '</label>' : '';
    return '<div class="prw-line' + (on ? '' : ' is-out') + '"><label class="prw-pick"><input type="checkbox" data-prw-change="line" data-prw-id="' + id + '"' + (on ? ' checked' : '') + (l.conflict ? ' disabled' : '') + ' aria-label="Include ' + esc(r.title) + '"></label>' +
      '<div class="prw-what"><div class="prw-name">' + esc(r.title) + '</div>' +
      '<div class="prl-dim">' + esc([r.supplierLabel, r.loc && r.loc.label, r.skuRaw || 'no item number', day(r.on)].filter(Boolean).join(' · ')) + '</div>' +
      (l.bucket === 'new_offer' && l.productName && l.productName !== r.title ? '<div class="prl-dim">Goes with ' + esc(l.productName) + '</div>' : '') +
      notes.map((t) => '<div class="prw-flag">' + t + '</div>').join('') + pick + same + '</div><div class="prw-price">' + price + old + move + '</div></div>';
  }

  function tabList() { return TABS.map(([id, label, f]) => ({ id, label, lines: S.plan.lines.filter(f) })).filter((t) => t.lines.length).concat(S.plan.errors.length ? [{ id: 'errors', label: "Can't be read", errors: S.plan.errors, lines: S.plan.errors }] : []); }

  function previewHtml() {
    const p = S.plan, c = p.counts, tabs = tabList(), cur = tabs.find((t) => t.id === S.tab) || tabs[0];
    S.tab = cur ? cur.id : '';
    const send = SW().payload(p, choices());
    S.send = send;
    const left = p.lines.filter((l) => !SW().isIncluded(l, choices())).length;
    const list = !cur ? '' : cur.errors ? cur.errors.slice(0, S.shown).map((e) => '<div class="prw-line"><div class="prw-what"><div class="prw-name">Row ' + esc(e.line) + ': ' + esc(ERRORS[e.error] || e.error) + '</div><div class="prl-dim">' + esc([e.title, e.sku, e.supplierLabel].filter(Boolean).join(' · ')) + '</div></div></div>').join('') : cur.lines.slice(0, S.shown).map(lineHtml).join('');
    return '<div class="pri-counts"><div><strong>' + n(c.rows) + '</strong> rows</div><div><strong>' + n(c.newProducts) + '</strong> new products</div><div><strong>' + n(c.up) + '</strong> up</div><div><strong>' + n(c.down) + '</strong> down</div>' +
      '<div><strong>' + n(c.noPrice) + '</strong> with no price</div><div><strong>' + n(c.errors) + '</strong> can\'t be read</div></div>' +
      (c.waiting ? '<div class="prl-note">' + n(c.waiting) + (c.waiting === 1 ? ' item waits' : ' items wait') + ' for you under "Needs a look" and ' + (c.waiting === 1 ? 'is' : 'are') + ' left out until you tick ' + (c.waiting === 1 ? 'it' : 'them') + '.</div>' : '') +
      (c.packs ? '<label class="prl-tick"><input type="checkbox" data-prw-change="packs"' + (S.confirmPacks ? ' checked' : '') + '>Use the ' + n(c.packs) + ' pack sizes printed in the file</label><p class="prl-dim">Like 3 bundles = 1 square. Without it, those items keep their price but can\'t be compared until you set a pack size.</p>' : '') +
      '<div class="prw-tabs" role="group" aria-label="Changes">' + tabs.map((t) => '<button type="button" class="ui-btn-quiet prw-tab" data-prw-action="tab" data-prw-id="' + esc(t.id) + '" aria-pressed="' + (t === cur) + '">' + esc(t.label) + ' <strong>' + n(t.lines.length) + '</strong></button>').join('') + '</div>' +
      '<div class="prw-list">' + list + '</div>' +
      (cur && cur.lines.length > S.shown ? '<div class="prl-actions"><button type="button" class="ui-btn-quiet prl-btn" data-prw-action="more">Show ' + n(Math.min(PAGE, cur.lines.length - S.shown)) + ' more of ' + n(cur.lines.length) + '</button></div>' : '') +
      (S.error ? '<div class="prl-error" role="alert">' + esc(S.error) + '</div>' : '') +
      '<div class="prl-actions prw-foot">' + (send.rows ? '<button type="button" class="btn btn-orange prl-btn" data-prw-action="save"' + (S.busy ? ' disabled' : '') + '>' + (S.retry ? 'Try the rest again' : 'Save ' + n(send.rows) + (send.rows === 1 ? ' row' : ' rows')) + '</button>' : '') +
      '<button type="button" class="ui-btn-quiet prl-btn" data-prw-action="setup"' + (S.busy ? ' disabled' : '') + '>Back</button></div>' +
      '<div class="prl-dim" role="status">' + (S.progress ? esc(S.progress) : (left ? n(left) + (left === 1 ? ' item is' : ' items are') + ' left out.' : '')) + '</div>';
  }

  function resultHtml() {
    const r = S.result, bits = [];
    if (r.prices) bits.push(n(r.prices) + (r.prices === 1 ? ' price' : ' prices'));
    if (r.checks) bits.push(n(r.checks) + (r.checks === 1 ? ' check' : ' checks') + ' with no price');
    return '<div class="prl-empty" role="status"><strong>Saved.</strong> ' + (r.written ? n(r.written) + ' new' : 'Nothing new') + (r.duplicates ? ', ' + n(r.duplicates) + ' you already had' : '') + (r.rejected ? ', ' + n(r.rejected) + ' refused' : '') + '.' +
      (bits.length ? '<br>This file now holds ' + bits.join(' and ') + '.' : '') + '</div>' +
      '<p class="prl-dim">Your costs, sell prices and estimates did not change.</p>' +
      '<div class="prl-actions"><button type="button" class="btn btn-ghost prl-btn" data-pri-action="close">Done</button>' +
      '<button type="button" class="ui-btn-quiet prl-btn" data-prw-action="undo" data-prw-id="' + esc(r.importId) + '">Undo this import</button></div>';
  }

  function paint(focusSel) {
    const el = body();
    if (!el || !S) return;
    el.innerHTML = S.loading ? '<div class="prl-empty">Reading the file…</div>' : S.result ? resultHtml() : S.step === 'preview' ? previewHtml() : setupHtml();
    const f = focusSel && el.querySelector(focusSel);
    if (f) f.focus();
  }

  /** The imports so far, each with Undo: shown under the Import prices form. */
  function historyHtml(list) {
    const rows = (list || []).slice().sort((a, b) => (b.startedAtMs || 0) - (a.startedAtMs || 0)).slice(0, 20);
    if (!rows.length) return '';
    return '<h3 class="prl-h3">Files imported from several suppliers</h3>' + rows.map((d) => {
      const c = d.counts || {}, undone = d.state === 'undone';
      return '<div class="prl-hrow' + (undone ? ' is-void' : '') + '"><div class="prl-hmain">' + esc(d.fileName || 'prices.csv') + '</div><div class="prl-src">' + esc(d.startedAtMs ? new Date(d.startedAtMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '') +
        (undone ? ' · Undone' : d.state === 'complete' ? ' · ' + n(c.prices) + ' prices, ' + n(c.checks) + ' with no price' : d.state === 'undoing' ? ' · Undo not finished' : ' · Not finished: choose the same file again to finish it') + '</div>' +
        (undone ? '' : '<div class="prl-actions"><button type="button" class="ui-btn-quiet prl-btn" data-prw-action="undo" data-prw-id="' + esc(d.id) + '">' + (d.state === 'undoing' ? 'Finish undoing' : 'Undo this import') + '</button></div>') + '</div>';
    }).join('');
  }

  const confirmAsk = (m) => (w.nbdConfirm ? w.nbdConfirm(m) : Promise.resolve(w.confirm(m)));

  const actions = {
    back() { const go = S.onBack; stop(); if (typeof go === 'function') go(); },
    setup() { S.step = 'setup'; S.error = ''; paint(); },
    preview() {
      if (!S.tax) { S.error = 'Say whether sales tax is in these prices.'; paint('[data-prw-change="tax"]'); return; }
      S.error = ''; S.step = 'preview'; S.tab = ''; S.shown = PAGE; paint('.prw-tab');
    },
    tab(t) { S.tab = t.dataset.prwId; S.shown = PAGE; paint('.prw-tab[aria-pressed="true"]'); },
    more() { S.shown += PAGE; paint('[data-prw-action="more"]'); },
    async save() {
      if (S.busy) return;
      const mine = S;
      S.busy = true; S.error = ''; S.progress = 'Saving…'; paint();
      const out = await PL().sweepSave({ sha256: S.sha, fileName: S.file, rows: S.plan.counts.rows, taxIncluded: S.tax === 'yes' }, S.send, (done, total) => { if (S === mine) { S.progress = 'Saved ' + n(done) + ' of ' + n(total) + ' items…'; const s = body() && body().querySelector('[role="status"]'); if (s) s.textContent = S.progress; } });
      if (S !== mine) return;
      S.busy = false; S.progress = '';
      if (!out.ok) { S.retry = true; S.error = (out.message || 'That did not go through.') + ' What was saved is safe: trying again carries on from there.'; paint(); return; }
      S.result = out; paint('[data-pri-action="close"]');
      toast('Prices imported.', 'success');
    },
    async undo(t) {
      const id = t.dataset.prwId;
      if (!(await confirmAsk('Undo this import? Its prices are crossed out, the prices you had before come back, and items only this file added are put away. The suppliers and branches it added stay.'))) return;
      t.disabled = true;
      const word = t.textContent;
      t.textContent = 'Undoing…';
      let r = await PL().sweepUndo(id, false);
      if (!r.ok && r.reason === 'later_import' && await confirmAsk(r.message + ' Undo it anyway?')) r = await PL().sweepUndo(id, true);
      if (!r.ok) { t.disabled = false; t.textContent = word; if (r.reason !== 'later_import') toast(r.message, 'error'); return; }
      toast('Import undone.', 'success');
      stop();
      if (document.getElementById('priOverlay') && w.NBDPriceImportUI) w.NBDPriceImportUI.open();
    },
  };

  const changes = {
    supplier(el) { S.suppliers[el.dataset.prwId] = el.value; S.excluded = {}; S.picks = {}; replan(); paint('[data-prw-change="supplier"][data-prw-id="' + CSS.escape(el.dataset.prwId) + '"]'); },
    unit(el) { if (el.value) S.units[el.dataset.prwId] = el.value; else delete S.units[el.dataset.prwId]; replan(); paint('[data-prw-change="unit"][data-prw-id="' + CSS.escape(el.dataset.prwId) + '"]'); },
    tax(el) { S.tax = el.value; S.error = ''; },
    packs(el) { S.confirmPacks = el.checked; paint('[data-prw-change="packs"]'); },
    line(el) { S.excluded[el.dataset.prwId] = !el.checked; paint('[data-prw-change="line"][data-prw-id="' + CSS.escape(el.dataset.prwId) + '"]'); },
    same(el) { S.same[el.dataset.prwId] = el.checked; paint('[data-prw-change="same"][data-prw-id="' + CSS.escape(el.dataset.prwId) + '"]'); },
    pick(el) { S.picks[el.dataset.prwId] = Number(el.value); replan(); paint('[data-prw-change="line"][data-prw-id="' + CSS.escape(el.dataset.prwId) + '"]'); },
  };

  if (!w._NBD_PRW_DELEGATE) {
    w._NBD_PRW_DELEGATE = true;
    document.addEventListener('click', function (ev) {
      const t = ev.target.closest && ev.target.closest('[data-prw-action]');
      if (!t) return;
      const fn = actions[t.dataset.prwAction];
      if (typeof fn !== 'function' || (t.dataset.prwAction !== 'undo' && !S)) return;
      Promise.resolve().then(() => fn(t)).catch((e) => console.error('[price-sweep] ' + t.dataset.prwAction + ' failed:', e));
    });
    document.addEventListener('change', function (ev) {
      const el = ev.target;
      if (!S || S.busy || !el || !el.dataset || !el.dataset.prwChange) return;
      const fn = changes[el.dataset.prwChange];
      if (typeof fn === 'function') fn(el);
    });
  }

  w.NBDPriceSweepUI = { start, stop, historyHtml };
})();
