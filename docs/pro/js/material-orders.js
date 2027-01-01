/**
 * material-orders.js: the steps around a material order (flag materialOrderSteps, off unless it is
 * switched on; 2026-12-29).
 *
 *   1. Check and confirm: before an order is marked ordered, one screen shows every line in whole
 *      units, what changed from the estimate, the supplier, the delivery day and address, and a note.
 *      Choosing "Ordered" in the order form lands here too. "Mark as ordered" only records it: the
 *      person still places the order themselves. Nothing here orders or sends anything.
 *   2. Kits: a named set of lines (pipe boots plus sealant) a company saves once and adds to an order
 *      in one tap, each line counted per job or per square. No kit ships in the code.
 *   3. Deliveries in parts: each one has a day, what came, who received it and a photo; the order says
 *      what is still missing, and becomes "delivered" when nothing is.
 *   4. The badge: "Materials: ordered / part delivered / delivered / late", on the customer page and on
 *      the board cards and lists of jobs still being built.
 *
 * NO PRICES. An order, a delivery and a kit hold names and quantities only. Every line written here is
 * rebuilt from a short list of fields, a dollar amount typed into a name or a note is taken out, and
 * firestore.rules refuses a delivery or a kit that carries any other field. So a viewer's login and the
 * sheet a crew is sent have no price in the data, not only on the screen.
 *
 * Saved: on the order doc (leads/{id}/jobs/{job}/orders/{order}): confirmedAt, confirmedBy,
 * deliveryAddress, deliveries [{ id, date, by, came, note, photoId, at, uid }], where `came` is a list
 * of "quantity|unit|name" so a delivery still reads right after the order's lines are changed.
 * Kits: companies/{tenant}/materialKits/{id} { name, lines: [{ name, code, unit, qty, per }] }.
 * The photo is an ordinary job photo (PhotoEngine.uploadFromFile): it is not shared with the homeowner,
 * and a photo that is shared later goes out as the copy with the location taken off.
 *
 * Loaded by production.js (customer page) and dark-features.js (dashboard), both only with the flag on.
 * The top half is pure and require()-able: tests/material-orders-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'materialOrderSteps';
  const MAX_PARTS = 8, MAX_KIT_LINES = 12;
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  // No dollar amount, and none of the "|" the delivery lines are joined with.
  const plain = (v, n) => str(str(v).replace(/ ?\$\s?\d[\d,]*(\.\d+)?/g, '').replace(/[$|]/g, ' ').replace(/\s+/g, ' ')).slice(0, n);
  const norm = (v) => str(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const num = (v) => { const n = Number(str(v).replace(/,/g, '')); return Number.isFinite(n) && n > 0 ? n : 0; };
  const round2 = (n) => Math.round(n * 100) / 100;
  /** Suppliers sell whole bundles, rolls, pieces and feet. */
  const whole = (v) => Math.ceil(num(v) - 1e-9);
  const isYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(str(v));
  const jobOf = (l) => { const j = str(l && l.activeJobId); return /^[A-Za-z0-9_-]{1,40}$/.test(j) ? j : 'j1'; };
  const PL = () => (root && root.NBDProductionLogic) || (typeof require === 'function' ? require('./production-logic.js') : null);
  const live = (orders) => (orders || []).filter((o) => o && !o.deleted && o.status !== 'cancelled');
  // Signed and not finished: the only time a late order matters on the board.
  const OPEN = ['contract_signed', 'job_created', 'permit_pulled', 'materials_ordered', 'materials_delivered', 'crew_scheduled', 'install_in_progress'];

  /** One order line, rebuilt from the fields an order may hold. Anything else on it is left behind. */
  function line(i) {
    const x = i || {};
    return { name: plain(x.name, 120), code: plain(x.code, 40), qty: whole(x.qty), unit: plain(x.unit, 30), store: plain(x.store, 60) };
  }
  const itemKey = (i) => norm(i.unit) + '|' + norm(i.name);

  /**
   * What the order asks for beside what the estimate says: { lines: [{ line, state, est }], missing }.
   * state: 'same' | 'more' | 'less' | 'added' (not on the estimate) | 'unit' (counted another way).
   * missing: estimate lines on no order of this job. The same product on two lines is one amount.
   */
  function compare(lines, estLines, otherOrders) {
    // By product code; a line typed by hand or out of a kit has none, so by its name.
    const named = {};
    (estLines || []).forEach((i) => { if (i && str(i.code)) named[norm(i.name)] = 'c:' + str(i.code).toUpperCase(); });
    const keyOf = (i) => (str(i.code) ? 'c:' + str(i.code).toUpperCase() : named[norm(i.name)] || 'n:' + norm(i.name));
    const sum = (list) => { const m = {}; (list || []).forEach((i) => { const k = keyOf(i); if (!i || k === 'n:') return; const e = m[k] = m[k] || { name: str(i.name), unit: str(i.unit), qty: 0 }; e.qty = round2(e.qty + num(i.qty)); }); return m; };
    const est = sum((estLines || []).map((i) => Object.assign({}, i, { qty: whole(i.qty) }))), mine = sum(lines);
    const elsewhere = sum([].concat.apply([], live(otherOrders).map((o) => o.items || [])));
    const out = (lines || []).map((l) => {
      const k = keyOf(l), e = est[k];
      if (!e) return { line: l, state: 'added', est: null };
      if (norm(e.unit) !== norm(l.unit)) return { line: l, state: 'unit', est: e };
      // Part of it on another order is not a change.
      const want = Math.max(0, round2(e.qty - (elsewhere[k] ? elsewhere[k].qty : 0))), have = mine[k].qty;
      return { line: l, state: have === e.qty || have === want ? 'same' : have > e.qty ? 'more' : 'less', est: e };
    });
    const missing = Object.keys(est).filter((k) => !(mine[k] && mine[k].qty > 0) && !elsewhere[k]).map((k) => est[k]);
    return { lines: out, missing };
  }
  const amount = (q, unit) => q + (str(unit) ? ' ' + str(unit) : '');
  /** The words beside a line ('' = as the estimate). */
  function changeText(c) {
    if (c.state === 'added') return 'Not on the estimate.';
    if (c.state === 'unit') return 'The estimate counts this as ' + amount(c.est.qty, c.est.unit) + '.';
    if (c.state === 'more' || c.state === 'less') return 'The estimate has ' + amount(c.est.qty, c.est.unit) + '.';
    return '';
  }

  /** The confirm form → { ok, order } ready to save, or { ok: false, message }. */
  function confirmPatch(form, lead, todayYmd, nowIso, uid) {
    const f = form || {}, items = (f.lines || []).map(line).filter((i) => i.name && i.qty > 0);
    if (!items.length) return { ok: false, message: 'There is nothing on this order. Add at least one line.' };
    if (!str(f.store)) return { ok: false, message: 'Type the supplier.' };
    const c = PL().cleanOrder({ store: plain(f.store, 80), orderNumber: plain(f.orderNumber, 40), orderedDate: todayYmd, deliveryDate: f.deliveryDate, status: 'ordered', notes: plain(f.notes, 1000), items }, lead);
    if (!c.ok) return { ok: false, message: /can't be before the order/.test(c.message) ? 'The delivery day has already passed. Pick another day.' : c.message };
    return { ok: true, order: Object.assign(c.order, { deliveryAddress: plain(f.address, 200), confirmedAt: nowIso, confirmedBy: uid || null }) };
  }

  // ═══ kits ════════════════════════════════════════════════════════════
  /** A kit form → { ok, kit } or { ok: false, message }. */
  function cleanKit(input) {
    const i = input || {}, name = plain(i.name, 60);
    if (!name) return { ok: false, message: 'Give the kit a name.' };
    const lines = [];
    for (const l of i.lines || []) {
      const n = plain(l && l.name, 120);
      if (!n) continue;
      const qty = round2(num(l.qty));
      if (!(qty > 0) || qty > 100000) return { ok: false, message: 'Type how many of "' + n + '".' };
      lines.push({ name: n, code: plain(l.code, 40), unit: plain(l.unit, 30) || 'EA', qty, per: l.per === 'square' ? 'square' : 'job' });
    }
    if (!lines.length) return { ok: false, message: 'Add at least one line to the kit.' };
    if (lines.length > MAX_KIT_LINES) return { ok: false, message: 'A kit holds up to ' + MAX_KIT_LINES + ' lines.' };
    return { ok: true, kit: { name, lines } };
  }
  /** Does this kit need the roof's size? */
  const bySquare = (kit) => ((kit && kit.lines) || []).some((l) => l.per === 'square');
  /** A kit onto an order's lines, in whole units. The same product in the same unit adds up on one line. */
  function addKit(items, kit, squares) {
    const out = (items || []).map((i) => Object.assign({}, i));
    ((kit && kit.lines) || []).forEach((l) => {
      const add = line(Object.assign({}, l, { qty: num(l.qty) * (l.per === 'square' ? num(squares) : 1) }));
      if (!add.name || !add.qty) return;
      const hit = out.find((i) => itemKey(i) === itemKey(add));
      if (hit) hit.qty = whole(num(hit.qty) + add.qty); else out.push(add);
    });
    return out;
  }

  // ═══ deliveries ══════════════════════════════════════════════════════
  const parts = (o) => (Array.isArray(o && o.deliveries) ? o.deliveries.filter((p) => p && typeof p === 'object') : []);
  /** "10|BDL|Ridge cap" → { qty, unit, name }. */
  function readCame(s) { const p = str(s).split('|'); return { qty: num(p[0]), unit: str(p[1]), name: str(p.slice(2).join(' ')) }; }
  const writeCame = (i) => round2(num(i.qty)) + '|' + plain(i.unit, 30) + '|' + plain(i.name, 120);

  /**
   * What has come and what has not: { lines: [{ name, unit, qty, came, missing, over }], extra, missing, all }.
   * all: everything is here. An order marked delivered by hand, with no parts written down, is all here.
   */
  function tally(order) {
    const o = order || {}, came = {}, ps = parts(o);
    ps.forEach((p) => (p.came || []).forEach((s) => { const c = readCame(s), k = itemKey(c); (came[k] = came[k] || Object.assign(c, { qty: 0, left: 0 })).left += readCame(s).qty; }));
    const byHand = o.status === 'delivered' && !ps.length;
    const items = (o.items || []).filter((i) => i && num(i.qty) > 0);
    const lines = items.map((i, n) => {
      const qty = whole(i.qty), c = came[itemKey(i)];
      // Two lines of the same product: fill the first one before the second.
      const last = !items.slice(n + 1).some((x) => itemKey(x) === itemKey(i));
      const got = byHand ? qty : c ? round2(last ? c.left : Math.min(qty, c.left)) : 0;
      if (c) c.left = round2(c.left - got);
      return { name: str(i.name), unit: str(i.unit), qty, came: got, missing: Math.max(0, round2(qty - got)), over: Math.max(0, round2(got - qty)) };
    });
    const known = new Set(items.map(itemKey));
    const extra = Object.keys(came).filter((k) => !known.has(k)).map((k) => ({ name: came[k].name, unit: came[k].unit, qty: round2(came[k].left) }));
    const missing = lines.filter((l) => l.missing > 0);
    return { lines, extra, missing, all: byHand || (lines.length ? !missing.length : o.status === 'delivered') };
  }

  /** A delivery form → { ok, part, status } or { ok: false, message }. form.came: [{ name, unit, qty }]. */
  function newPart(order, form, id, todayYmd, nowIso, uid) {
    const f = form || {}, date = str(f.date);
    if (!isYmd(date)) return { ok: false, message: 'Pick the day it came.' };
    if (date > todayYmd) return { ok: false, message: 'That day has not come yet. Pick the day it came.' };
    if (str(f.restDue) && !isYmd(f.restDue)) return { ok: false, message: 'Pick the day the rest is due again.' };
    if (parts(order).length >= MAX_PARTS) return { ok: false, message: 'An order holds up to ' + MAX_PARTS + ' deliveries.' };
    const came = (f.came || []).filter((c) => num(c.qty) > 0 && plain(c.name, 120)).map(writeCame);
    const listed = ((order && order.items) || []).some((i) => i && num(i.qty) > 0);
    if (listed && !came.length) return { ok: false, message: 'Type how much came on at least one line.' };
    const part = { id: str(id), date, by: plain(f.by, 80), came: came.slice(0, 200), note: plain(f.note, 300), photoId: '', at: nowIso, uid: uid || null };
    return { ok: true, part };
  }
  /** The order's fields after its list of deliveries changes. An order with no list is done when someone says so. */
  function afterParts(order, list, o) {
    const x = o || {}, has = ((order && order.items) || []).some((i) => i && num(i.qty) > 0);
    const done = has ? tally(Object.assign({}, order, { status: 'ordered', deliveries: list })).all : !!(list.length && x.all);
    const patch = { deliveries: list, status: done ? 'delivered' : 'ordered' };
    if (!done && isYmd(x.restDue)) patch.deliveryDate = str(x.restDue);
    return patch;
  }

  // ═══ the badge ═══════════════════════════════════════════════════════
  /** One order: 'planned' | 'ordered' | 'part' | 'late' | 'delivered'. */
  function orderState(o, todayYmd) {
    if (!o || o.status === 'planned') return 'planned';
    if (o.status === 'delivered') return 'delivered';   // someone said so, even with a line short
    if (isYmd(o.deliveryDate) && str(o.deliveryDate) < todayYmd) return 'late';
    return parts(o).length ? 'part' : 'ordered';
  }
  const WORDS = { ordered: 'Materials: ordered', part: 'Materials: part delivered', delivered: 'Materials: delivered', late: 'Materials: late' };
  /** Every order of one job → { key, text }, or null when nothing has been ordered. */
  function jobState(orders, todayYmd) {
    const s = live(orders).map((o) => orderState(o, todayYmd)), has = (k) => s.indexOf(k) !== -1;
    const key = has('late') ? 'late' : has('part') || (has('delivered') && (has('ordered') || has('planned'))) ? 'part' : has('ordered') ? 'ordered' : has('delivered') ? 'delivered' : '';
    return key ? { key, text: WORDS[key] } : null;
  }
  /** The badge for a card on the board: only a job that is signed and not finished. */
  function cardState(lead, orders, jobId, todayYmd) {
    const l = lead || {};
    if (l.deleted || (l._stageRole || l.stageRole) === 'lost' || OPEN.indexOf(str(l._stageKey || l.stage).toLowerCase()) === -1) return null;
    const job = str(jobId) || jobOf(l);
    return jobState((orders || []).filter((o) => o && o.leadId === l.id && (o.jobId || 'j1') === job), todayYmd);
  }

  const api = { FLAG, MAX_PARTS, MAX_KIT_LINES, whole, line, compare, changeText, confirmPatch, cleanKit, bySquare, addKit, readCame, writeCame, tally, newPart, afterParts, orderState, jobState, cardState };
  if (typeof module === 'object' && module.exports) module.exports = api;
  const doc = root && root.document;
  if (!doc || root.NBDMaterialOrders) return;

  // ═══ the screen ══════════════════════════════════════════════════════
  const $ = (id) => doc.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };
  const on = () => !!(root.NBDFlags && typeof root.NBDFlags.enabled === 'function' && root.NBDFlags.enabled(FLAG));
  const cp = () => (root.NBDProduction && root.NBDProduction._state) || {};
  const claims = () => root._userClaims || {};
  const uid = () => (root._user && root._user.uid) || null;
  const tenant = () => claims().companyId || uid();
  const canWrite = () => claims().role !== 'viewer';
  // The people firestore.rules lets save a kit: the solo owner, a company admin or a manager.
  const canKits = () => !!uid() && (['company_admin', 'manager'].indexOf(claims().role) !== -1 || tenant() === uid()) && canWrite();
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const now = () => (typeof root.serverTimestamp === 'function' ? root.serverTimestamp() : new Date());
  const day = (ymd) => PL().shortDate(ymd);
  const S = { lead: '', open: '', form: null, base: null, kits: null, kitForm: null, squares: null, said: '', note: '', busy: false, want: null, photos: {} };

  const orders = () => live(cp().orders);
  const orderOf = (id) => orders().find((o) => o.id === id) || null;
  const col = () => root.collection(root.db, 'leads', cp().leadId, 'jobs', jobOf(cp().lead), 'orders');

  /** The estimate this order is checked against, and its lines as they are bought (quantities only). */
  function estimateOf(o) {
    const R = root.NBDCustomerEstimateRows, l = cp().lead || {}, all = (root._customerEstimates || []).filter((e) => e && !e.deleted);
    const est = all.find((e) => e.id === (o.signedEstimateId || l.primaryEstimateId)) || all.find((e) => R && R.hasSignedPrice(e)) || all[0] || null;
    if (!est) return null;
    const signed = !!(R && R.hasSignedPrice(est)), view = signed ? R.signedView(est) || est : est;
    return { est, signed, rows: view.rows || [], squares: signed && R.hasUnsignedChanges(est) ? 0 : num(est.sq) };
  }
  function estimateLines(e) {
    if (!e) return null;
    const SP = root.NBDSignedPaperwork, L = PL();
    return e.signed && SP ? SP.orderLinesFrom(e.est, root.NBDMaterials.buildList, L.orderItemsFromList) : L.orderItemsFromList(root.NBDMaterials.buildList(e.rows));
  }

  const btn = (act, label, cls, extra) => '<button type="button" class="btn ' + (cls || 'btn-ghost pr-small') + '" data-mo-act="' + act + '"' + (extra || '') + (S.busy ? ' disabled' : '') + '>' + label + '</button>';
  const field = (label, name, value, extra, wide) => '<label class="pr-field' + (wide ? ' pr-field-wide' : '') + '">' + label + '<input data-mo="' + name + '" value="' + esc(value) + '" ' + (extra || 'type="text"') + '></label>';
  const badge = (s) => (s ? '<span class="mo-badge mo-' + s.key + '">' + esc(s.text) + '</span>' : '');

  function confirmHtml(o) {
    const f = S.form, c = compare(f.lines, S.base, orders().filter((x) => x.id !== o.id));
    const rows = f.lines.map((l, i) => {
      const said = S.base ? changeText(c.lines[i]) : '', up = l.from ? 'Rounded up from ' + l.from + '.' : '';
      return '<div class="mo-line"><div class="mo-line-name">' + (l.typed ? field('Material', 'line.' + i + '.name', l.name, 'type="text" maxlength="120"') : '<b>' + esc(l.name) + '</b>')
        + '<div class="' + (said ? 'pr-warn' : 'pr-muted') + '" data-mo-said="' + i + '">' + esc([said, up].filter(Boolean).join(' ')) + '</div></div>'
        + field(l.typed ? 'How many' : esc(l.unit || 'How many'), 'line.' + i + '.qty', l.qty, 'type="number" min="0" step="1" inputmode="numeric" aria-label="How many, ' + esc(l.name || 'new line') + '"')
        + (l.typed ? field('Unit', 'line.' + i + '.unit', l.unit, 'type="text" maxlength="30"') : '') + '</div>';
    }).join('');
    return '<div class="pr-edit" data-mo-form="confirm"><div class="pr-h">Check this order</div>'
      + '<div class="pr-muted">Nothing is ordered or sent from here. Place the order with the supplier yourself, then mark it. Set a line to 0 to leave it off.</div>'
      + rows + '<div class="pr-row">' + btn('add-line', '+ Add a line') + '</div>'
      + (S.base ? (c.missing.length ? '<div class="pr-warn mo-wide" data-mo-missing>On the estimate and on no order: ' + esc(c.missing.map((m) => amount(m.qty, m.unit) + ', ' + m.name).join('; ')) + '</div>' : '')
        : '<div class="pr-muted">There is no estimate to check this order against.</div>')
      + field('Supplier', 'store', f.store, 'type="text" maxlength="80" list="moStores"') + '<datalist id="moStores">' + PL().STORES.map((s) => '<option value="' + esc(s) + '"></option>').join('') + '</datalist>'
      + field('Order #, if they gave one', 'orderNumber', f.orderNumber, 'type="text" maxlength="40"')
      + field('Delivery day', 'deliveryDate', f.deliveryDate, 'type="date"')
      + field('Deliver to', 'address', f.address, 'type="text" maxlength="200"', true)
      + '<label class="pr-field pr-field-wide">Note for the supplier or the driver<textarea data-mo="notes" rows="2" maxlength="1000">' + esc(f.notes) + '</textarea></label>'
      + '<div class="pr-warn mo-wide" data-mo-late>' + esc(lateWords()) + '</div>'
      + btn('ordered', 'Mark as ordered', 'btn-orange pr-save') + btn('copy', 'Copy the list, no prices') + btn('close', 'Not yet') + '</div>';
  }
  /** The two things to look at about the delivery day. Neither stops the save. */
  function lateWords() {
    const d = str(S.form && S.form.deliveryDate);
    return d ? PL().deliveryWarning({ deliveryDate: d, status: 'ordered' }, cp().lead) : 'No delivery day yet. Without one, nothing can say the order is late.';
  }

  function deliveryHtml(o) {
    const f = S.form, listed = f.came.length;
    return '<div class="pr-edit" data-mo-form="delivery"><div class="pr-h">What came?</div>'
      + (listed ? '<div class="pr-muted">These start at what is still missing. Change any that came short, or set one to 0.</div>'
        + f.came.map((c, i) => '<div class="mo-line"><div class="mo-line-name"><b>' + esc(c.name) + '</b><div class="pr-muted">Still missing: ' + esc(amount(c.missing, c.unit)) + '</div></div>'
          + field(esc(c.unit || 'How many'), 'came.' + i + '.qty', c.qty, 'type="number" min="0" step="any" inputmode="decimal" aria-label="How many came, ' + esc(c.name) + '"') + '</div>').join('')
        : '<label class="pr-check"><input type="checkbox" data-mo="all"' + (f.all ? ' checked' : '') + '> That was everything on this order</label>')
      + field('Day it came', 'date', f.date, 'type="date" max="' + today() + '"') + field('Who received it', 'by', f.by, 'type="text" maxlength="80"')
      + field('If some is missing, the rest is due', 'restDue', f.restDue, 'type="date"')
      + field('Note', 'note', f.note, 'type="text" maxlength="300"', true)
      + '<label class="pr-field pr-field-wide">Photo of the delivery<input type="file" accept="image/*" data-mo-photo></label>'
      + btn('save-part', 'Save delivery', 'btn-orange pr-save') + btn('close', 'Cancel') + '</div>';
  }

  const photosHere = () => (root._allPhotos || []).filter((p) => p && p.id && (p.thumbUrl || p.url));
  const photoOf = (id) => S.photos[id] || photosHere().find((p) => p.id === id) || null;
  /** A photo the page has not listed (yet): read that one. null = it was deleted. */
  async function fetchPhoto(id) {
    if (!id || id in S.photos || photoOf(id) || !(root.getDoc && root.db)) return;
    S.photos[id] = undefined;
    try { const s = await root.getDoc(root.doc(root.db, 'photos', id)); S.photos[id] = s.exists() ? Object.assign({ id }, s.data()) : null; } catch (_) { delete S.photos[id]; return; }
    render();
  }
  function partHtml(o, p) {
    const came = (p.came || []).map(readCame), photo = p.photoId && photoOf(p.photoId);
    const at = ' data-mo-order="' + esc(o.id) + '" data-mo-part="' + esc(p.id) + '"';
    return '<div class="mo-came">' + (photo ? '<button type="button" class="mo-photo" data-mo-act="view"' + at + ' aria-label="Open the delivery photo"><img loading="lazy" src="' + esc(photo.thumbUrl || photo.url) + '" alt="The delivery"></button>' : '')
      + '<div class="mo-came-main"><b>' + esc(day(p.date) || p.date) + '</b>' + (p.by ? ', received by ' + esc(p.by) : '')
      + (came.length ? '<div>' + esc(came.map((c) => amount(c.qty, c.unit) + ', ' + c.name).join('; ')) + '</div>' : '') + (p.note ? '<div class="pr-muted">' + esc(p.note) + '</div>' : '')
      + (p.photoId && S.photos[p.photoId] === null ? '<div class="pr-muted">The photo was deleted.</div>' : '') + '</div>'
      + (canWrite() ? '<label class="btn btn-ghost pr-small mo-file">' + (p.photoId ? 'Change photo' : 'Add a photo') + '<input type="file" accept="image/*" data-mo-add-photo' + at + (S.busy ? ' disabled' : '') + '></label>' + btn('drop-part', 'Remove', '', at) : '') + '</div>';
  }

  function kitChips(o) {
    if (!S.kits || !S.kits.length) return '';
    const sq = S.squares == null ? ((estimateOf(o) || {}).squares || '') : S.squares;
    return '<div class="pr-row mo-kits"><span class="mo-kits-label">Add a kit</span>' + S.kits.map((k) => btn('add-kit', '+ ' + esc(k.name), '', ' data-mo-order="' + esc(o.id) + '" data-mo-kit="' + esc(k.id) + '"')).join('')
      + (S.kits.some(bySquare) ? field('Squares', 'squares', sq, 'type="number" min="0" step="any" inputmode="decimal" id="moSquares"') : '') + '</div>';
  }
  function orderHtml(o) {
    const st = orderState(o, today()), t = tally(o), said = { planned: 'Not ordered yet', ordered: 'Ordered', part: 'Part delivered', delivered: 'Delivered', late: 'Late' }[st];
    const at = ' data-mo-order="' + esc(o.id) + '"', placed = st !== 'planned' && st !== 'delivered';
    let h = '<div class="mo-order"><div class="mo-order-head"><b>' + esc(o.store || 'Supplier not picked') + '</b>' + (o.orderNumber ? ' #' + esc(o.orderNumber) : '') + '<span class="mo-badge mo-' + st + '">' + said + '</span></div>'
      + '<div class="pr-muted">' + esc([(o.items || []).length ? (o.items || []).length + ((o.items || []).length === 1 ? ' line' : ' lines') : 'No list saved', o.orderedDate ? 'ordered ' + day(o.orderedDate) : '', o.deliveryDate && st !== 'delivered' ? 'due ' + day(o.deliveryDate) : '', o.deliveryAddress ? 'to ' + o.deliveryAddress : ''].filter(Boolean).join(', ')) + '</div>';
    if (placed && parts(o).length && t.missing.length) h += '<div class="pr-warn">Still missing: ' + esc(t.missing.map((m) => amount(m.missing, m.unit) + ', ' + m.name).join('; ')) + '</div>';
    const over = t.lines.filter((l) => l.over).map((l) => amount(l.over, l.unit) + ' more than ordered, ' + l.name).concat(t.extra.map((x) => amount(x.qty, x.unit) + ', ' + x.name + ' (not on this order)'));
    if (over.length) h += '<div class="pr-warn">Came extra: ' + esc(over.join('; ')) + '</div>';
    h += parts(o).map((p) => partHtml(o, p)).join('');
    if (canWrite()) {
      if (S.open === 'confirm:' + o.id && S.form) h += (st === 'planned' ? kitChips(o) : '') + confirmHtml(o);
      else if (S.open === 'delivery:' + o.id && S.form) h += deliveryHtml(o);
      else if (st === 'planned') h += kitChips(o) + '<div class="pr-row">' + btn('confirm', 'Check and confirm', 'btn-orange pr-save', at) + '</div>';
      else if (placed) h += '<div class="pr-row">' + btn('delivery', 'Something came', 'btn-orange pr-save', at) + '</div>';
    }
    return h + '</div>';
  }
  function kitsHtml() {
    if (!canKits()) return '';
    if (S.open !== 'kits') return '<div class="pr-row">' + btn('kits', 'Kits') + '</div>';
    const f = S.kitForm;
    return '<div class="pr-edit" data-mo-form="kits"><div class="pr-h">Kits</div><div class="pr-muted">A kit is a set of lines you order together. Save it once, then add it to a planned order in one tap. No prices go in a kit.</div>'
      + (S.kits || []).map((k) => '<div class="mo-kit"><div class="mo-line-name"><b>' + esc(k.name) + '</b><div class="pr-muted">' + esc(k.lines.map((l) => amount(l.qty, l.unit) + ', ' + l.name + (l.per === 'square' ? ', per square' : '')).join('; ')) + '</div></div>'
        + btn('edit-kit', 'Edit', '', ' data-mo-kit="' + esc(k.id) + '"') + btn('drop-kit', 'Remove', '', ' data-mo-kit="' + esc(k.id) + '"') + '</div>').join('')
      + (f ? '<div class="mo-kit-form"><div class="pr-h">' + (f.id ? 'Edit the kit' : 'New kit') + '</div>' + field('Name of the kit', 'kit.name', f.name, 'type="text" maxlength="60"', true)
        + f.lines.map((l, i) => '<div class="mo-line">' + field('Material', 'kit.' + i + '.name', l.name, 'type="text" maxlength="120"') + field('How many', 'kit.' + i + '.qty', l.qty, 'type="number" min="0" step="any" inputmode="decimal"') + field('Unit', 'kit.' + i + '.unit', l.unit, 'type="text" maxlength="30"')
          + '<label class="pr-field">Counted<select data-mo="kit.' + i + '.per"><option value="job"' + (l.per !== 'square' ? ' selected' : '') + '>For the job</option><option value="square"' + (l.per === 'square' ? ' selected' : '') + '>Per square</option></select></label></div>').join('')
        + '<div class="pr-row">' + (f.lines.length < MAX_KIT_LINES ? btn('kit-line', '+ Add a line') : '') + btn('save-kit', 'Save kit', 'btn-orange pr-save') + btn('kit-cancel', 'Cancel') + '</div></div>'
        : '<div class="pr-row">' + btn('new-kit', '+ New kit', 'btn-orange pr-save') + btn('close', 'Close') + '</div>') + '</div>';
  }

  function render() {
    const host = $('productionPanel'), c = cp();
    let el = $('materialOrders');
    if (!host || !host.parentNode || !c.lead) return;
    if (S.lead !== c.leadId) Object.assign(S, { lead: c.leadId, open: '', form: null, base: null, kitForm: null, squares: null, said: '', note: '', want: null });
    const list = orders();
    if (!on() || host.hidden || (!list.length && S.open !== 'kits')) { if (el) el.hidden = true; return; }
    if (!el) {
      el = doc.createElement('div'); el.className = 'panel'; el.id = 'materialOrders';
      host.parentNode.insertBefore(el, host.nextSibling);
    }
    const at = doc.activeElement, name = at && el.contains(at) ? at.getAttribute('data-mo') : '', picked = el.querySelector('[data-mo-photo]');
    el.hidden = false;
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">Material orders</div>' + badge(jobState(list, today())) + '</div>' + list.map(orderHtml).join('') + kitsHtml()
      + '<div class="pr-msg" data-mo-msg aria-live="polite">' + esc(S.said) + '</div>';
    // A photo that was picked, and the box being typed in, are still there after the page draws again.
    const box = picked && picked.files && picked.files.length && el.querySelector('[data-mo-photo]');
    if (box) box.replaceWith(picked);
    if (name) { const back = el.querySelector('[data-mo="' + name + '"]'); if (back) back.focus(); }
    list.forEach((o) => parts(o).forEach((p) => fetchPhoto(p.photoId)));
    if (S.kits === null && canWrite()) loadKits();
  }

  async function loadKits() {
    S.kits = [];
    try {
      const snap = await root.getDocs(root.collection(root.db, 'companies', tenant(), 'materialKits')), out = [];
      snap.forEach((d) => { const k = cleanKit(d.data()); if (k.ok) out.push(Object.assign({ id: d.id }, k.kit)); });
      S.kits = out.sort((a, b) => a.name.localeCompare(b.name));
    } catch (e) { console.warn('[material-orders] kits not loaded', e && e.code); }
    render();
  }

  async function openConfirm(id) {
    const o = orderOf(id), l = cp().lead || {};
    if (!o || !root.NBDMaterials || !(await root.NBDMaterials.ready())) return;   // the catalog knows how each brand is bought
    if (root.ScriptLoader && !root.NBDSignedPaperwork) await root.ScriptLoader.load('/pro/js/signed-paperwork.js?v=8').catch(() => {});
    const lines = (o.items || []).map((i) => Object.assign(line(i), num(i.qty) === whole(i.qty) ? {} : { from: round2(num(i.qty)) }));
    S.base = estimateLines(estimateOf(o));
    S.form = { lines, store: str(o.store), orderNumber: str(o.orderNumber), deliveryDate: str(o.deliveryDate), address: str(o.deliveryAddress) || str(l.address), notes: str(o.notes) };
    S.open = 'confirm:' + id; S.said = '';
    render();
    const el = $('materialOrders'), form = el && el.querySelector('[data-mo-form="confirm"]');
    if (form && form.scrollIntoView) form.scrollIntoView({ block: 'start' });
  }
  const refresh = async () => { S.open = ''; S.form = null; S.base = null; await root.NBDProduction._refreshCustomer(true); render(); };
  const saveOrder = (id, patch) => root.setDoc(root.doc(col(), id), Object.assign({}, patch, { updatedAt: now() }), { merge: true });
  /** Change an order's deliveries on the newest copy, so two people writing at once both count. */
  function changeParts(id, work) {
    const ref = root.doc(col(), id);
    const step = (snap) => { if (!snap.exists()) throw new Error('this order was removed'); return Object.assign({}, work(snap.data() || {}), { updatedAt: now() }); };
    if (typeof root.runTransaction === 'function') return root.runTransaction(root.db, async (tx) => { tx.set(ref, step(await tx.get(ref)), { merge: true }); });
    return root.getDoc(ref).then((s) => root.setDoc(ref, step(s), { merge: true }));
  }
  /** The job's own photo path: same upload, same rules, on this job. */
  async function upload(lead, file) {
    const engine = () => (root.PhotoEngine && !root.PhotoEngine.__nbdLazyPhotosStub ? root.PhotoEngine : null);   // the stub answers nothing
    if (!engine() && root.ScriptLoader) await root.ScriptLoader.loadBundle('photos');
    if (!engine()) throw new Error('the photo uploader did not load');
    const p = await engine().uploadFromFile(lead, file, ['material_sample'], 'Material delivery');
    if (!p || !p.id) throw new Error('the photo did not upload');
    S.photos[p.id] = p;
    if (typeof root.loadAllCustomerPhotos === 'function') Promise.resolve(root.loadAllCustomerPhotos(lead)).catch(() => {});
    return p.id;
  }
  const setPhoto = (orderId, partId, photoId) => changeParts(orderId, (o) => ({ deliveries: parts(o).map((p) => (p.id === partId ? Object.assign({}, p, { photoId }) : p)) }));

  const ask = (m) => { const q = window.nbdConfirm || ((x) => Promise.resolve(window.confirm(x))); return q(m); };
  const ACTS = {
    confirm: (t) => openConfirm(t.dataset.moOrder),
    close: () => { S.open = ''; S.form = S.kitForm = null; },
    'add-line': () => { S.form.lines.push({ name: '', code: '', qty: 1, unit: 'EA', store: '', typed: true }); },
    async ordered() {
      const id = S.open.slice(8), r = confirmPatch(S.form, cp().lead, today(), new Date().toISOString(), uid());
      if (!r.ok) return r.message;
      await saveOrder(id, r.order);
      toast('Marked as ordered ✓', 'success');
      await refresh();
    },
    async copy() {
      const f = S.form, lines = f.lines.map(line).filter((i) => i.name && i.qty);
      const out = ['Material order' + (f.address ? ' for ' + plain(f.address, 200) : '')].concat(f.deliveryDate ? ['Delivery: ' + PL().longDate(f.deliveryDate)] : [], lines.map((i) => '- ' + i.qty + ' ' + i.unit + ', ' + i.name), f.notes ? ['Note: ' + plain(f.notes, 1000)] : []);
      await root.navigator.clipboard.writeText(out.join('\n'));
      toast('List copied', 'success');
    },
    delivery(t) {
      const o = orderOf(t.dataset.moOrder), u = root._user || {};
      if (!o) return;
      S.open = 'delivery:' + o.id;
      S.form = { came: tally(o).missing.map((m) => ({ name: m.name, unit: m.unit, missing: m.missing, qty: m.missing })), date: today(), by: str(u.displayName), restDue: '', note: '', all: true };
    },
    async 'save-part'() {
      const id = S.open.slice(9), f = S.form, input = doc.querySelector('[data-mo-photo]'), file = input && input.files && input.files[0], lead = cp().leadId;
      const partId = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const check = newPart(orderOf(id), f, partId, today(), new Date().toISOString(), uid());
      if (!check.ok) return check.message;
      await changeParts(id, (o) => afterParts(o, parts(o).concat(check.part), { all: f.all, restDue: f.restDue }));
      let said = '';
      if (file) { try { await setPhoto(id, partId, await upload(lead, file)); } catch (e) { said = 'The delivery is saved. Its photo is not: ' + ((e && e.message) || 'try again') + '. Press Add a photo to try again.'; } }
      toast('Delivery saved ✓', 'success');
      await refresh();
      return said;
    },
    async 'drop-part'(t) {
      if (!(await ask('Remove this delivery from the order? Its photo stays with the job\'s photos.'))) return;
      await changeParts(t.dataset.moOrder, (o) => afterParts(o, parts(o).filter((p) => p.id !== t.dataset.moPart), {}));
      await refresh();
    },
    view(t) { const o = orderOf(t.dataset.moOrder), p = parts(o).find((x) => x.id === t.dataset.moPart), photo = p && photoOf(p.photoId); if (photo) root.open(photo.url || photo.thumbUrl, '_blank', 'noopener'); },
    kits: () => { S.open = 'kits'; S.kitForm = (S.kits || []).length ? null : blankKit(); },
    'new-kit': () => { S.kitForm = blankKit(); },
    'edit-kit': (t) => { const k = S.kits.find((x) => x.id === t.dataset.moKit); if (k) S.kitForm = { id: k.id, name: k.name, lines: k.lines.map((l) => Object.assign({}, l)) }; },
    'kit-line': () => { S.kitForm.lines.push({ name: '', qty: 1, unit: 'EA', per: 'job' }); },
    'kit-cancel': () => { S.kitForm = null; if (!(S.kits || []).length) S.open = ''; },
    async 'save-kit'() {
      const f = S.kitForm, r = cleanKit(f);
      if (!r.ok) return r.message;
      const kits = root.collection(root.db, 'companies', tenant(), 'materialKits'), data = Object.assign(r.kit, { updatedAt: now() });
      if (f.id) await root.setDoc(root.doc(kits, f.id), data); else await root.addDoc(kits, data);
      S.kitForm = null; await loadKits();
      toast('Kit saved ✓', 'success');
    },
    async 'drop-kit'(t) {
      const k = S.kits.find((x) => x.id === t.dataset.moKit);
      if (!k || !(await ask('Remove the kit "' + k.name + '"? Orders that already have its lines keep them.'))) return;
      await root.deleteDoc(root.doc(root.collection(root.db, 'companies', tenant(), 'materialKits'), k.id));
      await loadKits();
    },
    async 'add-kit'(t) {
      const o = orderOf(t.dataset.moOrder), k = S.kits.find((x) => x.id === t.dataset.moKit), box = $('moSquares'), sq = num(box && box.value);
      if (!o || !k) return;
      if (bySquare(k) && !sq) return 'Type the roof\'s squares first. This kit is counted by the square.';
      if (S.open === 'confirm:' + o.id && S.form) S.form.lines = addKit(S.form.lines, k, sq);   // saved with the rest of the form
      else {
        await saveOrder(o.id, { userId: (cp().lead || {}).userId || null, companyId: (cp().lead || {}).companyId || null, items: addKit((o.items || []).map(line), k, sq).slice(0, 200) });
        await refresh();
      }
      toast(k.name + ' added ✓', 'success');
    },
  };
  const blankKit = () => ({ id: '', name: '', lines: [{ name: '', qty: 1, unit: 'EA', per: 'job' }] });

  /** One press at a time. A press that fails says so and leaves what was typed. */
  async function run(work) {
    if (S.busy) return;
    const lead = cp().leadId;
    S.busy = true; S.said = '';
    doc.querySelectorAll('#materialOrders [data-mo-act]').forEach((b) => { b.disabled = true; });
    let said = '';
    try { said = (await work()) || ''; } catch (e) { said = 'Not saved: ' + ((e && e.message) || 'try again') + '.'; }
    S.busy = false;
    if (S.lead === lead) S.said = said;
    render();
  }

  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-mo-act]'), act = t && ACTS[t.dataset.moAct];
    if (act && (canWrite() || t.dataset.moAct === 'view')) run(() => act(t));
  });
  doc.addEventListener('input', (ev) => {
    const t = ev.target, k = t && t.dataset && t.dataset.mo;
    if (!k || !t.closest('#materialOrders')) return;
    const p = k.split('.'), v = t.type === 'checkbox' ? t.checked : t.value;
    if (k === 'squares') S.squares = v;
    else if (p[0] === 'kit') { if (p[1] === 'name') S.kitForm.name = v; else S.kitForm.lines[p[1]][p[2]] = v; }
    else if (p[0] === 'line') { S.form.lines[p[1]][p[2]] = v; delete S.form.lines[p[1]].from; }
    else if (p[0] === 'came') S.form.came[p[1]][p[2]] = v;
    else S.form[k] = v;
    if (k === 'deliveryDate') { const w = doc.querySelector('[data-mo-late]'); if (w) w.textContent = lateWords(); }
    if (p[0] === 'line' && S.base) {
      const c = compare(S.form.lines, S.base, orders().filter((o) => o.id !== S.open.slice(8)));
      c.lines.forEach((x, i) => { const w = doc.querySelector('[data-mo-said="' + i + '"]'); if (w) { w.textContent = changeText(x); w.className = w.textContent ? 'pr-warn' : 'pr-muted'; } });
    }
  });
  doc.addEventListener('change', (ev) => {
    const t = ev.target;
    if (!t || !t.hasAttribute || !t.hasAttribute('data-mo-add-photo') || !t.files || !t.files[0] || !canWrite()) return;
    const file = t.files[0], lead = cp().leadId;
    run(async () => { await setPhoto(t.dataset.moOrder, t.dataset.moPart, await upload(lead, file)); await refresh(); });
  });

  // "Ordered" picked in the order form: it is saved as planned, and the check opens. This runs before
  // production.js reads the form (capture), and finds the saved order when the panel is drawn again.
  doc.addEventListener('click', (ev) => {
    const t = on() && ev.target && ev.target.closest && ev.target.closest('[data-pr-action="save-order"]'), status = $('prOrdStatus');
    S.want = null; S.note = '';
    if (!t || !status) return;
    const form = t.closest('.pr-order-form'), id = (form && form.dataset.prOrder) || '', was = id && (cp().orders || []).find((o) => o.id === id);
    S.note = str(was && was.notes);   // that form has no note box, and would save the note as blank
    if (status.value !== 'ordered') return;
    if (was && (was.status === 'ordered' || was.status === 'delivered')) return;
    status.value = 'planned';
    if ($('prOrdDate')) $('prOrdDate').value = '';
    S.want = { id, had: (cp().orders || []).map((o) => o.id) };
  }, true);

  // production.js draws its strip each time a job's orders or dates change: draw this panel after it.
  const L = PL(), strip = L.stripSteps, clean = L.cleanOrder;
  L.cleanOrder = function (input, lead) { return clean.call(this, on() && S.note && input && input.notes === undefined ? Object.assign({}, input, { notes: S.note }) : input, lead); };
  let queued = false;
  L.stripSteps = function () {
    if (!queued && on()) {
      queued = true;
      root.setTimeout(() => {
        queued = false;
        const w = S.want, o = w && (w.id ? orderOf(w.id) : orders().find((x) => w.had.indexOf(x.id) === -1));
        if (o && o.status === 'planned') { S.want = null; run(() => openConfirm(o.id)); } else if (!S.busy) render();
      }, 0);
    }
    return strip.apply(this, arguments);
  };

  // ═══ the board ═══════════════════════════════════════════════════════
  // Where a badge goes: the card, then the place inside it (the same three places as lead-wait.js).
  const HOSTS = [['.k-card[data-id]', '.kc-tags'], ['tr.crm-list-row[data-id]', 'td.cl-name'], ['.cl-card[data-id]', '.cl-card-meta']];
  let board = null, boardAt = 0;
  function paint() {
    const byId = {};
    if (on() && board) (root._leads || []).forEach((l) => { if (l && l.id) byId[l.id] = l; });
    HOSTS.forEach(([card, place]) => doc.querySelectorAll(card).forEach((c) => {
      const s = cardState(byId[c.dataset.id], board, c.dataset.jobId, today()), spot = c.querySelector(place);
      let b = c.querySelector('.mo-card');
      if (!s || !spot) { if (b) b.remove(); return; }
      if (!b) { b = doc.createElement('span'); spot.appendChild(b); }
      if (b.textContent !== s.text) { b.className = 'mo-card mo-badge mo-' + s.key; b.textContent = s.text; }
    }));
  }
  async function loadBoard(force) {
    const P = root.NBDProduction;
    if (!on() || !P || !root.db || !uid() || !Array.isArray(root._leads) || (!force && board && Date.now() - boardAt < 120000)) { paint(); return; }
    boardAt = Date.now();
    const got = await P.loadTenantOrders();
    board = P.tenantOrdersFailed() ? board : got;   // a list that did not load says nothing, never "delivered"
    paint();
  }
  if (!$('productionPanel') && typeof root.MutationObserver === 'function' && doc.body) {
    let drawing = false;
    new root.MutationObserver(() => {
      if (drawing) return;
      drawing = true;
      (root.requestAnimationFrame || root.setTimeout)(() => { drawing = false; paint(); });
    }).observe(doc.body, { childList: true, subtree: true });
    let tries = 0;
    (function kick() { if (root._leadsLoaded === true) loadBoard(); else if (++tries < 120) root.setTimeout(kick, 500); })();
    root.addEventListener('nbd:data-refreshed', () => loadBoard());
    root.addEventListener('nbd:view-entered', () => loadBoard());
  }
  root.addEventListener('nbd:flags-loaded', () => { if ($('materialOrders')) render(); });

  root.NBDMaterialOrders = Object.assign({ render, paint, loadBoard, _s: S }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('/pro/css/material-orders.css?v=1');
  render();
})(typeof window !== 'undefined' ? window : null);
