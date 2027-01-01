/**
 * signed-paperwork.js — the crew sheet and the material order, filled in from
 * the estimate the customer signed (J-060, 2026-12-25; Joe: "Build both").
 *
 * On the customer page, once an estimate is signed (estimates/{id}.signedPrice,
 * stamped by functions/signed-price.js), a panel under Production opens two
 * forms that are already filled in:
 *   - the crew sheet: roof, shingle, color, roof details, the work by line, access, notes;
 *   - the material order: every material line as it is bought (materials-list.js,
 *     brand by brand), one supplier for the order, and any line can name its own.
 * The roof details are the signed estimate's valley, pipe boot and drip edge picks,
 * in the words of estimate-scope-standard.js: on the sheet, and on the order as
 * colors on their own lines and a note. They add no line, quantity or cost.
 * With flag buildScope on, "Build scope" opens the crew sheet's detail page
 * beside it: the same signed lines, with where, how and photos (J-092).
 * Every box can be changed. Nothing is saved, ordered or sent until someone
 * presses a button, and Save only saves.
 *
 * Reads the estimate AS SIGNED (NBDCustomerEstimateRows.signedView), never the
 * changes made since. No price, margin, crew pay or customer payment detail is
 * read into either form.
 *
 * The supplier starts as the company's own (Settings, companyProfile
 * .materialSupplier, material-supplier-settings.js) and is blank until they set
 * one. A line its supplier may not carry stops the save until someone answers it.
 *
 * Jobs signed before SINCE keep their screen as it was.
 *
 * Saved: leads/{id}.crewSheet + accessNotes (production-logic.js jobSheet reads
 * crewSheet.text as the scope), and one planned order per supplier under
 * leads/{id}/jobs/{job}/orders, marked signedEstimateId. Loaded by production.js
 * on first use, customer page only. Pure half is require()-able:
 * tests/signed-paperwork-2026-12-25.test.js.
 */
(function (root) {
  'use strict';

  const SINCE = Date.UTC(2026, 11, 26, 5);   // Dec 26 2026, midnight in New York
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const noMoney = (v) => str(v).replace(/ ?\$\s?\d[\d,]*(\.\d+)?/g, '').trim();
  const jobOf = (lead) => { const j = str(lead && lead.activeJobId); return /^[A-Za-z0-9_-]{1,40}$/.test(j) ? j : 'j1'; };
  const CER = () => (root && root.NBDCustomerEstimateRows) || (typeof require === 'function' ? require('./customer-estimate-rows.js') : null);
  // Office lines and pay adders: not work a crew does, not goods a supplier ships.
  const OFFICE = /^(PRM|INS|ADM|OH)\b|^MAT DEL|^LAB (MOB|DEMOB|PHOTO|WALK|ADR)/;

  /** The signed estimate this job's paperwork is filled from, or null. */
  function pick(estimates, lead) {
    const R = CER();
    const signed = (estimates || []).filter((e) => e && !e.deleted && R && R.hasSignedPrice(e) && Number(e.signedPrice.at) >= SINCE);
    return signed.find((e) => lead && e.id === lead.primaryEstimateId)
      || signed.sort((a, b) => Number(b.signedPrice.at) - Number(a.signedPrice.at))[0] || null;
  }

  const rowsOf = (est) => { const v = CER().signedView(est); return Array.isArray(v && v.rows) ? v.rows : []; };
  const nameOf = (r, find) => { const m = find(str(r.code)) || {}; return noMoney(m.orderName || (!/^(Economy sh|Architectural shingles selected by the contractor;)/.test(str(r.desc)) && r.desc) || m.name || r.code); };

  // The valley, pipe boot and drip edge picks as signed: [{ key, text }]. words = estimate-scope-standard.js.
  const WORDS = () => (root && root.NBDEstimateScope) || (typeof require === 'function' ? require('./estimate-scope-standard.js') : null);
  const signedDetails = (est) => (CER().signedView(est) || {}).roofDetails || null;
  const detailsOf = (est) => { const d = signedDetails(est), W = d && WORDS(); return W ? W.roofDetailsForCrew(d) : []; };
  // The order lines a color belongs on, and the metal an open valley needs.
  const GOODS = [{ key: 'boot', is: /^RFG PIPE/, gap: 'A pipe boot color is picked, but no pipe boot is on this order.' },
    { key: 'drip', is: /^(RFG|CUP) DRPE/, gap: 'A drip edge color is picked, but no drip edge is on this order.' },
    { key: 'open', is: /^RFG VLY-(W|OPN)/, gap: 'Open metal valleys are picked, but no valley metal is on this order.' }];

  /** Where the order and the picks disagree, in words. Nothing is added or taken off for them. */
  function orderGaps(est, lines) {
    const d = signedDetails(est) || {}, live = (lines || []).filter((x) => str(x.name));
    if (!live.length) return [];
    const has = { boot: !!str(d.boot), drip: !!str(d.drip), open: d.valley === 'open' };
    const on = (g) => live.some((x) => g.is.test(str(x.code)));
    const out = GOODS.filter((g) => has[g.key] && !on(g)).map((g) => g.gap);
    if (d.valley && d.valley !== 'open' && on(GOODS[2])) out.push('Valley metal is on this order, but open metal valleys are not picked. Remove it if this roof does not need it.');
    return out;
  }
  /** The picks as the order's note, for whoever calls it in. */
  const orderNote = (est) => { const t = detailsOf(est).map((x) => x.text); return t.length ? 'Roof details. ' + t.join('. ') + '.' : ''; };

  /** The crew sheet's boxes, from the signed estimate. find(code) → the catalog line. */
  function crewSheetFrom(est, lead, find) {
    const f = find || (() => ({}));
    const l = lead || {};
    // The roof's measurements are not part of what was signed. Changed since? Leave them for a person.
    const moved = CER().hasUnsignedChanges(est);
    const n = (v) => (!moved && Number(v) > 0 ? String(Math.round(Number(v) * 100) / 100) : '');
    const work = [];
    let shingle = '';
    rowsOf(est).forEach((r) => {
      const qty = Number(r && r.quantity);
      if (!r || OFFICE.test(str(r.code)) || !(qty > 0)) return;
      const name = nameOf(r, f);
      if (!name) return;
      if (!shingle && /^shingles/.test(str((f(str(r.code)) || {}).sub))) shingle = name;
      const unit = str(r.unit).toUpperCase();
      work.push(name + (unit && unit !== 'JOB' ? ', ' + Math.round(qty * 100) / 100 + ' ' + unit : ''));
    });
    const g = est.garageRoof && n(est.garageRoof.sq) ? est.garageRoof : null;
    return {
      sq: n(est.sq), pitch: moved ? '' : str(est.pl), stories: n(est.stories), layers: n(est.tearOffLayers),
      shingle, color: noMoney(l.jobColorChoice || l.shingleColor), work: work.join('\n'), access: str(l.accessNotes),
      details: noMoney(detailsOf(est).map((x) => x.text).join('\n')),
      // The squares above are the house's: a garage quoted with it is its own roof.
      notes: g ? 'Garage roof too: ' + n(g.sq) + ' SQ with waste, ' + Number(g.pitch) + '/12 pitch.' : '',
    };
  }

  /** The sheet's words, as the crew reads them (the job sheet adds address, dates, materials and access). */
  function sheetText(s) {
    const roof = [s.sq && s.sq + ' SQ with waste', s.pitch && s.pitch + ' pitch', s.stories && s.stories + (s.stories === '1' ? ' story' : ' stories'),
      s.layers && s.layers + (s.layers === '1' ? ' layer' : ' layers') + ' to tear off'].filter(Boolean).join(', ');
    const out = [];
    if (roof) out.push('Roof: ' + roof);
    if (s.shingle) out.push('Shingle: ' + s.shingle);
    if (s.color) out.push('Color: ' + s.color);
    if (s.details) out.push('Roof details:\n' + s.details.split('\n').map(str).filter(Boolean).map((x) => '- ' + x).join('\n'));
    if (s.work) out.push('Work:\n' + s.work.split('\n').map(str).filter(Boolean).map((x) => '- ' + x).join('\n'));
    if (s.notes) out.push('Notes: ' + s.notes);
    return noMoney(out.join('\n')).slice(0, 6000);
  }

  /** The order's lines from the signed estimate, as bought: [{ name, code, qty, unit, store }]. store '' = the order's supplier. */
  function orderLinesFrom(est, buildList, fromList) {
    const d = signedDetails(est) && WORDS() ? WORDS().cleanRoofDetails(signedDetails(est)) || {} : {};
    // "Drip Edge Aluminum (F-Style), White": the color the customer signed, on the line the supplier reads.
    const colored = (i) => {
      const g = GOODS.find((x) => x.is.test(str(i.code))), c = g && str(d[g.key]), name = noMoney(i.name);
      return c && name.toLowerCase().indexOf(c.toLowerCase()) === -1 ? name.slice(0, 120 - c.length - 2) + ', ' + c : name;
    };
    return fromList(buildList(rowsOf(est).filter((r) => r && !OFFICE.test(str(r.code)))))
      .map((i) => Object.assign({}, i, { name: colored(i), store: /^roofivent/i.test(i.store) ? 'Roofivent' : '' }));
  }

  // Goods not every supplier sells. HailGuard: ABC Supply was its one national
  // distributor when we last checked (Aug 2026), so any other name gets asked about.
  const LIMITED = [{ is: /hailguard/i, sells: /\babc\b/i, name: 'TAMKO HailGuard' }];
  function mayNotCarry(supplier, item) {
    const hit = str(supplier) && LIMITED.find((x) => x.is.test(str(item)) && !x.sells.test(supplier));
    return hit ? hit.name : '';
  }

  /** What stops this order from saving, in words, or ''. */
  function orderProblem(supplier, lines) {
    const live = lines.filter((x) => str(x.name));
    if (!live.length) return 'Add at least one line.';
    const main = str(supplier);
    if (!main && live.some((x) => !str(x.store))) return 'Type the supplier.';
    const ask = live.find((x) => !str(x.store) && mayNotCarry(main, x.name));
    return ask ? main + ' may not carry ' + mayNotCarry(main, ask.name) + '. Type a supplier on that line: another one, or ' + main + ' again to keep it.' : '';
  }

  // A signed Economy roof says only "architectural shingles" (roof-systems.js CHOICE), so the order is where the real one is picked.
  const CHOICE = 'RFG 240-ARCH';
  const NOT_FIELD = /ridge|\bcaps?\b|\bhip\b|starter/i;
  const NOT_ECONOMY = /\b(heritage|titan(\s*xt)?|storm\s*fighter|hail\s*guard)\b|tamko.*(shingle|architectural)|^tamko$|\b(3|three)[\s-]?tab\b|^RFG\s*(240-TAMKO|3T)/i;
  // Words that name no shingle, and words that show a line with no code is one.
  const UNPICKED = /^(architectural|economy) shingles?\b|^(tbd|tba|to be (picked|determined)|shingles?|architecturals?|RFG\s*240-ARCH)\.?$|not picked/i;
  const A_SHINGLE = /shingle|architectural|timberline|oakridge|duration|landmark|cambridge|pinnacle|vista|dynasty|nordic/i;
  const roofSystems = () => (root && root.NBDRoofSystems) || (typeof module === 'object' && module.exports ? require('./roof-systems.js') : null);
  const isChoice = (est) => rowsOf(est).some((r) => r && str(r.code) === CHOICE);
  /** What stops a signed Economy roof's order from saving, in words, or ''. An older estimate names its shingle and is left alone. */
  function economyOrderProblem(est, lines) {
    if (!isChoice(est)) return '';
    const RS = roofSystems();
    let picked = false, bad = false;
    (lines || []).forEach((x) => {
      const n = str(x.name), c = str(x.code), coded = c === CHOICE || !!(RS && RS.isShingleCode(c));
      if (!n || (!coded && NOT_FIELD.test(n))) return;   // a line with no name is not saved
      if (UNPICKED.test(n) || NOT_ECONOMY.test(n) || (coded && /tamko/i.test(n))) bad = true;
      else if (coded || (!c && A_SHINGLE.test(n) && !/underlay|vent|nail/i.test(n))) picked = true;
    });
    return bad || !picked ? 'Pick an architectural shingle for Economy (not TAMKO, no 3-tab).' : '';
  }

  /** Lines → { supplier: [items] }, one order each. */
  function bySupplier(supplier, lines) {
    const out = {};
    lines.forEach((x) => {
      const name = noMoney(x.name).slice(0, 120);
      if (!name) return;
      const s = (str(x.store) || str(supplier)).slice(0, 80);
      (out[s] = out[s] || []).push({ name, code: str(x.code).slice(0, 40), qty: Math.max(0, Number(x.qty) || 0), unit: str(x.unit).slice(0, 30), store: s });
    });
    return out;
  }

  /** The order as words to paste to a supplier. No prices, no customer name. */
  function orderText(supplier, lines, address) {
    const g = bySupplier(supplier, lines);
    return ['Material order' + (address ? ' for ' + address : '')].concat(Object.keys(g).map((s) => '\n' + (s || 'Supplier not picked') + ':\n'
      + g[s].map((i) => '- ' + i.qty + ' ' + i.unit + ', ' + i.name).join('\n'))).join('\n');
  }

  const api = { SINCE, pick, crewSheetFrom, sheetText, orderLinesFrom, mayNotCarry, orderProblem, bySupplier, orderText, orderGaps, orderNote, economyOrderProblem };
  if (typeof module === 'object' && module.exports) module.exports = api;
  const doc = root && root.document;
  if (!doc || root.NBDSignedPaperwork) return;

  // ── the panel ────────────────────────────────────────────────────────────
  const $ = (id) => doc.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };
  const P = () => root.NBDProductionLogic;
  const cp = () => (root.NBDProduction && root.NBDProduction._state) || {};
  const S = { key: '', open: '', sheet: null, supplier: '', lines: null, notes: '', busy: false };

  const leadOf = () => cp().lead || {};
  const estOf = () => pick(root._customerEstimates, leadOf());
  const liveOrders = () => (cp().orders || []).filter((o) => o && o.status !== 'cancelled');
  const mine = (est) => liveOrders().filter((o) => o.signedEstimateId === est.id);
  const savedSheet = (est, l) => (l.crewSheet && l.crewSheet.estimateId === est.id && (l.crewSheet.jobId || 'j1') === jobOf(l) ? l.crewSheet : null);

  function fill(est, l, what, fresh) {
    const find = (c) => (root.NBD_XACT_CATALOG && root.NBD_XACT_CATALOG.find(c)) || {};
    if (what === 'sheet') {
      const s = !fresh && savedSheet(est, l);
      S.sheet = s ? Object.assign({}, s, { access: str(l.accessNotes) }) : crewSheetFrom(est, l, find);
      return;
    }
    const orders = fresh ? [] : mine(est).slice().sort((a, b) => (b.items || []).length - (a.items || []).length);
    if (orders.length) {
      S.supplier = orders[0].store; S.notes = str(orders[0].notes);
      S.lines = [].concat.apply([], orders.map((o) => (o.items || []).map((i) => Object.assign({}, i, { store: o.store === orders[0].store && !mayNotCarry(o.store, i.name) ? '' : o.store }))));
    } else {
      S.supplier = str((root._companyProfile || {}).materialSupplier); S.notes = orderNote(est);
      S.lines = orderLinesFrom(est, root.NBDMaterials.buildList, P().orderItemsFromList);
    }
  }

  const field = (label, name, value, extra, wide) => '<label class="pr-field' + (wide ? ' pr-field-wide' : '') + '">' + label + '<input type="text" data-pw="' + name + '" value="' + esc(value) + '" ' + (extra || '') + '></label>';
  const area = (label, name, value, rows) => '<label class="pr-field">' + label + '<textarea data-pw="' + name + '" rows="' + rows + '" maxlength="4000">' + esc(value) + '</textarea></label>';
  const btn = (act, label, cls, extra) => '<button type="button" class="btn ' + (cls || 'btn-ghost pr-small') + '" data-pw-act="' + act + '" ' + (extra || '') + '>' + label + '</button>';

  function sheetHtml() {
    const s = S.sheet;
    return '<div class="pr-edit">' + field('Squares with waste', 'sheet.sq', s.sq, 'inputmode="decimal"') + field('Pitch', 'sheet.pitch', s.pitch)
      + field('Stories', 'sheet.stories', s.stories, 'inputmode="numeric"') + field('Layers to tear off', 'sheet.layers', s.layers, 'inputmode="numeric"')
      + field('Shingle', 'sheet.shingle', s.shingle) + field('Color', 'sheet.color', s.color)
      + '<div class="pr-row">' + area('Roof details, one line each', 'sheet.details', s.details, 3) + '</div>'
      + '<div class="pr-row">' + area('Work, one line each', 'sheet.work', s.work, 10) + '</div>'
      + '<div class="pr-row">' + area('Access (gate code, dog, parking, power)', 'sheet.access', s.access, 2) + area('Notes for the crew', 'sheet.notes', s.notes, 2) + '</div>'
      + btn('save-sheet', 'Save crew sheet', 'btn-orange pr-save') + btn('refill-sheet', 'Fill in again')
      + '<div class="pr-muted">Saved work shows on the job sheet under Send to sub. No prices go on it.</div></div>';
  }
  function lineHtml(x, i) {
    const f = (label, k, v, extra) => field(label, 'line.' + i + '.' + k, v, extra, k === 'name');
    return '<div class="pr-order">' + f('Material', 'name', x.name, 'maxlength="120"' + (economyLine(x) ? ' list="pwShingles"' : '')) + f('Quantity', 'qty', x.qty, 'inputmode="decimal"') + f('Unit', 'unit', x.unit, 'maxlength="30"')
      + f('Supplier, if not the order\'s', 'store', x.store, 'list="pwSuppliers" maxlength="80"') + btn('drop', 'Remove', '', 'data-pw-i="' + i + '" aria-label="Remove ' + esc(x.name || 'this line') + '"')
      + '<div class="pr-warn" data-pw-warn="' + i + '">' + esc(warnOf(x)) + '</div></div>';
  }
  const economyLine = (x) => str(x.code) === CHOICE || (isChoice(estOf()) && economyShingles().some((i) => i.code === str(x.code)));
  /** The shingles an Economy order can name: what NBD sells, less TAMKO and 3-tabs. */
  function economyShingles() {
    const RS = root.NBDRoofSystems, all = root.NBD_XACT_CATALOG && root.NBD_XACT_CATALOG.items;
    return RS && RS.economyProblem ? (all || []).filter((i) => i.sub === 'shingles-arch' && i.code !== CHOICE && RS.offered(i.code) && !RS.economyProblem(i.code)) : [];
  }
  function warnOf(x) {
    const s = str(x.store) || S.supplier, name = mayNotCarry(s, x.name);
    return name ? s + ' may not carry ' + name + '. Ask them first, or send this line to another supplier.' : '';
  }
  function orderHtml(est) {
    const others = liveOrders().filter((o) => o.signedEstimateId !== est.id);
    return '<div class="pr-edit">' + (others.length ? '<div class="pr-warn">This job already has ' + (others.length === 1 ? 'a material order' : others.length + ' material orders') + ' under Ordered. Saving adds this one too.</div>' : '')
      + field('Supplier for this order', 'supplier', S.supplier, 'list="pwSuppliers" maxlength="80" placeholder="Not picked"')
      + (isChoice(est) ? '<datalist id="pwShingles">' + economyShingles().map((i) => '<option value="' + esc(i.name) + '"></option>').join('') + '</datalist>' : '')
      + '<datalist id="pwSuppliers">' + P().STORES.map((s) => '<option value="' + esc(s) + '"></option>').join('') + '</datalist>'
      + (S.lines.length ? S.lines.map(lineHtml).join('') : '<div class="pr-muted">The signed estimate has no material lines. Add what the job needs.</div>')
      + orderGaps(est, S.lines).map((g) => '<div class="pr-warn">' + esc(g) + '</div>').join('')
      + '<div class="pr-row">' + btn('add', '+ Add a line') + btn('copy', 'Copy the list, no prices') + btn('refill-order', 'Fill in again') + '</div>'
      + '<div class="pr-row">' + area('Notes for this order', 'notes', S.notes, 2) + '</div>'
      + btn('save-order', 'Save material order', 'btn-orange pr-save')
      + '<div class="pr-muted">Saves as planned, one order for each supplier. Nothing is ordered until you call it in.</div></div>';
  }

  const detailsMoved = (est) => ['valley', 'boot', 'drip'].some((k) => str((signedDetails(est) || {})[k]) !== str(est.roofDetails[k]));

  function render() {
    const host = $('productionPanel'), l = leadOf(), est = estOf();
    let el = $('signedPaperwork');
    if (!host || !est || !host.parentNode) { if (el) el.hidden = true; return; }
    if (!el) {
      el = doc.createElement('div'); el.className = 'panel'; el.id = 'signedPaperwork';
      host.parentNode.insertBefore(el, host.nextSibling);
    }
    // A form that is open keeps what was typed when the page refreshes under it.
    const key = est.id + '|' + est.signedPrice.at + '|' + jobOf(l);
    if (S.key !== key) { S.key = key; S.open = ''; S.sheet = S.lines = null; } else if (S.open && el.innerHTML) return;
    paint();
  }
  // The crew sheet's detail page (build-scope.js, J-092), from the same signed estimate. Off unless flag buildScope is on.
  const buildScopeOn = () => !!(root.NBDFlags && typeof root.NBDFlags.enabled === 'function' && root.NBDFlags.enabled('buildScope'));
  async function openBuildScope() {
    const est = estOf();
    if (!est || !root.NBDMaterials || !(await root.NBDMaterials.ready())) return '';   // loads the estimate files and says so when it can't
    const V = root.EstimateV2UI;
    return V && V.openBuildScope ? V.openBuildScope(est, leadOf()) : 'The build scope did not load. Refresh the page and try again.';
  }
  function paint(message) {
    const el = $('signedPaperwork'), l = leadOf(), est = estOf();
    if (!el || !est) return;
    const s = savedSheet(est, l), ord = mine(est), at = Number(est.signedPrice.at);
    const older = (s && Number(s.signedAt) !== at) || ord.some((o) => Number(o.signedAt) !== at);
    const tab = (k, label, saved) => btn('open', label + (saved ? ' ✓' : ''), S.open === k ? 'btn-orange pr-small' : 'btn-ghost pr-small', 'data-pw-k="' + k + '" aria-expanded="' + (S.open === k) + '"');
    el.hidden = false;
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">From the signed estimate</div></div>'
      + '<div class="pr-muted">Signed ' + esc(new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) + '. The crew sheet and the material order are filled in from what the customer signed. Check them, change anything, then save. Nothing is ordered or sent by itself.</div>'
      + (CER().hasUnsignedChanges(est) ? '<div class="pr-warn">The estimate has changes the customer has not signed. These use the signed version, so the roof size is left blank.</div>' : '')
      + (est.roofDetails && !CER().hasUnsignedChanges(est) && detailsMoved(est) ? '<div class="pr-warn">The valley, pipe boot or drip edge pick was changed after signing. These use the signed one.</div>' : '')
      + (older ? '<div class="pr-warn">The customer has signed a newer version since this was saved. Open each one and press Fill in again.</div>' : '')
      + '<div class="pr-row">' + tab('sheet', 'Crew sheet', s)
      + (buildScopeOn() ? btn('build-scope', 'Build scope', 'btn-ghost pr-small', 'title="The same job line by line: exact products, where they go, how they go on and the photos to take"') : '')
      + tab('order', 'Material order', ord.length) + '</div>'
      + (S.open === 'sheet' && S.sheet ? sheetHtml() : S.open === 'order' && S.lines ? orderHtml(est) : '')
      + '<div class="pr-msg" data-pw-msg aria-live="polite">' + esc(message || '') + '</div>';
  }

  // Same key as script-loader.js's estimates bundle and doc-preflight.js.
  const SCOPE_JS = '/pro/js/estimate-scope-standard.js?v=14';
  async function open(what, fresh) {
    const est = estOf();
    // The catalog says how each brand is bought and what an unnamed shingle is.
    if (!est || !root.NBDMaterials || !(await root.NBDMaterials.ready())) return;
    if (signedDetails(est) && !root.NBDEstimateScope) {
      if (root.ScriptLoader) await root.ScriptLoader.load(SCOPE_JS);
      if (!root.NBDEstimateScope) { paint('The roof details did not load. Check your connection and try again.'); return; }
    }
    fill(est, leadOf(), what, fresh); S.open = what; paint();
  }

  const now = () => (typeof root.serverTimestamp === 'function' ? root.serverTimestamp() : new Date());
  async function saveSheet() {
    const est = estOf(), l = leadOf(), id = cp().leadId, s = S.sheet;
    const crewSheet = { estimateId: est.id, signedAt: Number(est.signedPrice.at), jobId: jobOf(l), text: sheetText(s) };
    ['sq', 'pitch', 'stories', 'layers', 'shingle', 'color', 'details', 'work', 'notes'].forEach((k) => { crewSheet[k] = noMoney(s[k]).slice(0, 4000); });
    const patch = { crewSheet, accessNotes: str(s.access).slice(0, 1000) };
    await root.updateDoc(root.doc(root.db, 'leads', id), Object.assign({}, patch, { updatedAt: now() }));
    Object.assign(l, patch); if (root._leadDoc) Object.assign(root._leadDoc, patch);
    toast('Crew sheet saved ✓', 'success');
  }
  async function saveOrder() {
    const est = estOf(), l = leadOf(), id = cp().leadId;
    const problem = orderProblem(S.supplier, S.lines) || economyOrderProblem(est, S.lines);
    if (problem) return problem;
    const col = root.collection(root.db, 'leads', id, 'jobs', jobOf(l), 'orders');
    // A shingle picked from the list saves under its own code.
    const picks = isChoice(est) ? economyShingles() : [];
    const lines = S.lines.map((x) => { const was = str(x.code), n = str(x.name); if (!picks.length || !(was === CHOICE || picks.some((i) => i.code === was))) return x; const hit = picks.filter((i) => n === i.name || /^[\s,(-]/.test(n.slice(i.name.length)) && n.indexOf(i.name) === 0).sort((a, b) => b.name.length - a.name.length)[0]; return Object.assign({}, x, { code: hit ? hit.code : CHOICE }); });
    const groups = bySupplier(S.supplier, lines), had = mine(est);
    const base = { userId: l.userId || null, companyId: l.companyId || null, signedEstimateId: est.id, signedAt: Number(est.signedPrice.at), updatedAt: now() };
    for (const store of Object.keys(groups)) {
      const prev = had.find((o) => o.store === store);
      const data = Object.assign({}, base, { store, items: groups[store].slice(0, 200), notes: str(S.notes).slice(0, 1000) });
      if (prev) await root.setDoc(root.doc(col, prev.id), data, { merge: true });
      else await root.addDoc(col, Object.assign(data, { status: 'planned', orderNumber: null, orderedDate: '', deliveryDate: '', createdAt: now() }));
    }
    // A supplier with no lines left: its planned order closes. One already placed is only emptied.
    for (const o of had) if (!groups[o.store]) await root.setDoc(root.doc(col, o.id), Object.assign({}, base, { items: [] }, o.status === 'planned' ? { status: 'cancelled' } : {}), { merge: true });
    const n = Object.keys(groups).length;
    toast(n === 1 ? 'Material order saved as planned ✓' : n + ' material orders saved as planned ✓', 'success');
    return '';
  }

  doc.addEventListener('input', (ev) => {
    const t = ev.target, k = t && t.dataset && t.dataset.pw;
    if (!k) return;
    const p = k.split('.');
    if (p[0] === 'sheet') S.sheet[p[1]] = t.value;
    else if (p[0] === 'line') S.lines[p[1]][p[2]] = t.value;
    else S[p[0]] = t.value;
    if (k === 'supplier' || /\.(store|name)$/.test(k)) S.lines.forEach((x, i) => { const w = doc.querySelector('[data-pw-warn="' + i + '"]'); if (w) w.textContent = warnOf(x); });
  });
  doc.addEventListener('click', async (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-pw-act]');
    if (!t || S.busy) return;
    const act = t.dataset.pwAct;
    S.busy = true;
    try {
      if (act === 'open') { if (S.open === t.dataset.pwK) { S.open = ''; paint(); } else await open(t.dataset.pwK); }
      else if (act === 'refill-sheet') await open('sheet', true);
      else if (act === 'refill-order') await open('order', true);
      else if (act === 'add') { S.lines.push({ name: '', code: '', qty: 1, unit: 'EA', store: '' }); paint(); }
      else if (act === 'drop') { S.lines.splice(Number(t.dataset.pwI), 1); paint(); }
      else if (act === 'build-scope') { const m = doc.querySelector('[data-pw-msg]'), said = await openBuildScope(); if (m) m.textContent = said; }
      else if (act === 'copy') { await root.navigator.clipboard.writeText(orderText(S.supplier, S.lines, str(leadOf().address))); toast('List copied', 'success'); }
      else {
        const problem = act === 'save-sheet' ? await saveSheet() : await saveOrder();
        if (problem) { const m = doc.querySelector('[data-pw-msg]'); if (m) m.textContent = problem; return; }
        S.open = '';
        await root.NBDProduction._refreshCustomer(true);
        paint();
      }
    } catch (e) {
      const m = doc.querySelector('[data-pw-msg]');
      if (m) m.textContent = 'That did not work: ' + ((e && e.message) || 'try again') + '.';
    } finally { S.busy = false; }
  });

  // The flags can arrive after the panel is drawn.
  if (typeof root.addEventListener === 'function') root.addEventListener('nbd:flags-loaded', () => { if (S.key) render(); });

  root.NBDSignedPaperwork = Object.assign({ render, _s: S }, api);
})(typeof window !== 'undefined' ? window : null);
