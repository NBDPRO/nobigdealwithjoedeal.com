/**
 * price-sweep.js: reads a price file that covers several suppliers (Product Library
 * Phase 1B, J-073, 2026-12-26; flag supplierPricing). Pure logic: no page, no network,
 * no clock but the one passed in. The screen is price-sweep-ui.js.
 *
 * The file is the monthly check of suppliers' sites, one row per item and branch:
 *   category, item_name, supplier, branch, sku, brand, unit, live_price, price_status,
 *   last_verified_date, notes
 *
 *   isSweepHeader(row)            is this that file?
 *   readRows(table, headerRow, ctx)   each row checked and tidied, or the reason it can't be used
 *   plan(rows, known, ctx)        what an import would change, against what the company has
 *   payload(plan, choices)        what to send, after the person's ticks
 *
 * Rules this file keeps:
 *   - every row of the file is accounted for: a line in the plan, merged into one, or an error
 *   - a price is read by digits and dated by the file, never by today; no price is never zero
 *   - an item number is text: leading zeros stay
 *   - a guess is never applied by itself. A name like "White" never joins two products, and a
 *     look-alike, a pack size and an unknown unit each wait for a person's tick
 *   - no company's suppliers, branches or prices are built in
 */
(function (root) {
  'use strict';
  let logic = null;
  const LG = () => logic || root.NBDPriceLogic;

  const COLUMNS = ['category', 'item_name', 'supplier', 'branch', 'sku', 'brand', 'unit', 'live_price', 'price_status', 'last_verified_date', 'notes'];
  const NEEDED = ['item_name', 'supplier', 'sku', 'live_price', 'price_status', 'last_verified_date'];
  const MAX_ROWS = 5000;
  const DAY_MS = 86400000;
  const BIG_CHANGE_BPS = 1000;
  // Reasons a line waits for a person before it is saved.
  const BLOCKING = ['conflict', 'unit_changed', 'unit_suspect'];

  const text = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  const lower = (v) => text(v).toLowerCase();
  const headWord = (v) => lower(v).replace(/^\uFEFF/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const slug = (v, max) => lower(v).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/, '');
  const uniq = (list) => { const seen = {}; return list.filter((x) => { const k = '$' + lower(x); if (!x || seen[k]) return false; seen[k] = true; return true; }); };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  function columnsOf(row) {
    const at = {};
    (row || []).forEach((h, i) => { const w = headWord(h); if (COLUMNS.indexOf(w) !== -1 && !own(at, w)) at[w] = i; });
    return at;
  }
  const isSweepHeader = (row) => { const at = columnsOf(row); return NEEDED.every((c) => own(at, c)); };
  /** The header's row number in the first 20 rows, or -1 when this is some other file. */
  function findHeader(table) {
    for (let i = 0; i < Math.min(20, (table || []).length); i++) if (isSweepHeader(table[i])) return i;
    return -1;
  }

  // ---- one row ----

  const SUPPLIER_WORDS = [[/\b(qxo|beacon)\b/, 'qxo'], [/\b(srs|roof ?hub)\b/, 'srs'], [/^abc\b/, 'abc'], [/\bgulf ?eagle\b/, 'gulfeagle'], [/\bmodern builders\b/, 'mbs'],
    [/\bhome depot\b/, 'homedepot'], [/\blowe'?s\b/, 'lowes'], [/\bmenards\b/, 'menards']];
  /** The supplier a name in the file means: the company's own supplier of that name, a known one, else a new one. */
  function supplierIdFor(name, accounts, answers) {
    const key = lower(name);
    if (!key) return null;
    if (own(answers, key)) return answers[key];
    const hit = (accounts || []).find((a) => a && lower(a.label) === key);
    if (hit) return hit.supplierId || hit.id;
    const known = SUPPLIER_WORDS.find(([re]) => re.test(key));
    if (known) return known[1];
    const s = key.replace(/[^a-z0-9]+/g, '').slice(0, 24);
    return s.length >= 2 ? 'other_' + s : null;
  }

  const COLORS = ('white black clear gray grey brown bronze almond clay sand tan beige cream ivory red blue green silver gold copper charcoal slate pewter wood weathered natural mill dark light '
    + 'royal musket wicker linen pebble desert khaki buff stone autumn harvest galvanized matte gloss smooth').split(' ');
  // Words that say nothing about what an item is: units, and the labels a site puts by a picker.
  const PLAIN_WORDS = 'finish color colour size standard universal assorted inch inches foot feet gauge roll rolls box piece pieces each pack bundle square squares gallon gallons gal lbs mil'.split(' ');
  const wordsOf = (v) => lower(v).replace(/[^a-z0-9]+/g, ' ').split(' ').filter((t) => /^[a-z]{3,}$/.test(t));
  /** A name that is only a color or a size ("White", 6" x 30'): it does not say what the item is. */
  const isGeneric = (name) => !wordsOf(name).some((t) => COLORS.indexOf(t) === -1 && PLAIN_WORDS.indexOf(t) === -1);
  const isColorOnly = (v) => { const w = wordsOf(v); return w.length > 0 && !/\d/.test(v) && w.every((t) => COLORS.indexOf(t) !== -1); };

  const CATEGORY_WORDS = [[/shingle|starter|ridge/, 'roofing_shingles'], [/underlayment|ice.?water|ice and water|felt/, 'roofing_underlayment'], [/gutter|downspout|drainage/, 'gutters'],
    [/siding|soffit|fascia|housewrap/, 'siding'], [/ventilation|\bvent/, 'roofing_ventilation'], [/decking|lumber|plywood|\bosb\b/, 'roofing_decking'],
    [/flashing|metal|fastener|nail|sealant|adhesive/, 'roofing_flashing'], [/window|door|skylight/, 'windows_doors'], [/insulation/, 'insulation'], [/paint/, 'painting'],
    [/low.?slope|flat roof|membrane|commercial/, 'specialty']];
  // The file's "Ventilation & Accessories" is not a hip and ridge row: match its first words first.
  function categoryFor(v) {
    const t = lower(v);
    if (!t) return null;
    const first = t.split(/[,&/]/)[0];
    const hit = CATEGORY_WORDS.find(([re]) => re.test(first)) || CATEGORY_WORDS.find(([re]) => re.test(t));
    return hit ? hit[1] : null;
  }

  const num = (s) => Number(s);
  /** What the notes state in so many words: stock, discontinued, a color, a pack size, the site's category path. */
  function readNotes(notes) {
    const parts = uniq(text(notes).split(/\s*;\s*/));
    const out = { parts, availability: 'unknown', discontinued: false, coverage: {}, printedFor: {}, pcPerSq: null, color: null, path: null, suppliersNamed: 0 };
    parts.forEach((p) => {
      const t = p.toLowerCase();
      if (t === 'in stock') out.availability = 'in_stock';
      else if (/^(availability:\s*)?call (the )?branch$/.test(t)) out.availability = 'call_branch';
      else if (/^(availability:\s*)?out of stock$/.test(t)) out.availability = 'out_of_stock';
      if (/^(disc|discontinued)\.?$/.test(t)) out.discontinued = true;
      if (/^[A-Za-z][A-Za-z &-]*(\/[A-Za-z][A-Za-z &-]*)+$/.test(p) && wordsOf(p).length > 1) out.path = p.split('/').map(text);
      else if (!out.color && isColorOnly(p)) out.color = p;
      let m;
      if ((m = /(\d{1,2}) ?(?:BD|BDL)\/SQ\b/i.exec(p))) { out.coverage.bundlesPerSq = num(m[1]); }
      if ((m = /(\d{1,3}(?:\.\d+)?) ?SQ\/(?:RL|ROLL)\b/i.exec(p))) { out.coverage.sqPerRoll = num(m[1]); }
      if ((m = /(\d{1,4}(?:\.\d+)?) ?LF\/(BD|BDL|RL|PC|BX|CTN)\b/i.exec(p))) { out.coverage.lfPerUnit = num(m[1]); out.printedFor.lfPerUnit = m[2]; }
      if ((m = /(\d{1,5}) ?PC\/(BD|BDL|BX|CTN|BG)\b/i.exec(p))) { out.coverage.piecesPerPack = num(m[1]); out.printedFor.piecesPerPack = m[2]; }
      if ((m = /(\d{1,3}) ?PC\/SQ\b/i.exec(p))) out.pcPerSq = num(m[1]);
    });
    const named = {};
    SUPPLIER_WORDS.forEach(([re, id]) => { if (re.test(lower(notes)) || (id === 'abc' && /\babc\b/.test(lower(notes)))) named[id] = true; });
    out.suppliersNamed = Object.keys(named).length;
    return out;
  }

  /** "111 / TESTPART" is the supplier's number and the maker's part; anything else is one number, kept as text. */
  function splitSku(raw) {
    const t = text(raw), m = /^(\S+)\s+\/\s+(\S.*)$/.exec(t);
    return m ? { sku: m[1], mfrPart: text(m[2]).slice(0, 40) } : { sku: t, mfrPart: null };
  }

  /**
   * The brands the file itself vouches for: a cell that is a real word or name, not a label
   * ("Color:"), a placeholder or a piece of an item number. { <lower case>: <as written most> }
   */
  function brandsIn(raws) {
    const tally = {}, names = raws.map((r) => ' ' + lower(r.item_name).replace(/[^a-z0-9&-]+/g, ' ') + ' ');
    const inNames = (k) => names.some((n) => n.indexOf(' ' + k + ' ') !== -1);
    raws.forEach((r) => {
      const b = text(r.brand), k = b.toLowerCase();
      if (!b || /:$/.test(b) || /^(manufacturer varies|generic|n\/?a|none|unknown|various)\b/i.test(b) || /\d/.test(b)) return;
      const parts = splitSku(r.sku);
      if (k === lower(parts.sku) || k === lower(parts.mfrPart)) return;
      if (b === b.toUpperCase() && !/\s/.test(b) && !inNames(k)) return;
      tally[k] = tally[k] || {};
      tally[k][b] = (tally[k][b] || 0) + 1;
    });
    const out = {};
    Object.keys(tally).forEach((k) => { out[k] = Object.keys(tally[k]).sort((a, b) => tally[k][b] - tally[k][a] || (a < b ? -1 : 1))[0]; });
    return out;
  }
  function brandFor(raw, name, brands) {
    const k = lower(raw);
    if (own(brands, k)) return brands[k];
    const n = ' ' + lower(name) + ' ';
    const hit = Object.keys(brands).sort((a, b) => b.length - a.length).find((b) => n.indexOf(' ' + b + ' ') === 0);
    return hit ? brands[hit] : null;
  }

  const STATUS = { verified_live: 1, call_branch: 1, price_at_invoicing: 1, price_not_shown: 1 };
  const dateMs = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3]), d = new Date(ms);
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? ms : null;
  };

  /**
   * Every row of the file: { line, error } or a tidied row. ctx: { accounts, nowMs,
   * suppliers: { <name in the file, lower case>: supplierId }, units: { <unit text>: unit } }.
   */
  function readRows(table, headerRow, ctx) {
    const at = columnsOf(table[headerRow]);
    const raws = [];
    for (let i = headerRow + 1; i < table.length; i++) {
      const r = { line: i + 1 };
      COLUMNS.forEach((c) => { r[c] = own(at, c) ? text(table[i][at[c]]) : ''; });
      raws.push(r);
    }
    if (raws.length > MAX_ROWS) return { ok: false, reason: 'too_many_rows', rows: [] };
    const brands = brandsIn(raws);
    return { ok: true, rows: raws.map((r) => readRow(r, brands, ctx || {})) };
  }

  function readRow(r, brands, ctx) {
    const L = LG();
    const bad = (error) => ({ line: r.line, error, sku: r.sku, title: r.item_name, supplierLabel: r.supplier });
    const supplierId = supplierIdFor(r.supplier, ctx.accounts, ctx.suppliers);
    if (!supplierId) return bad('bad_supplier');
    if (!r.item_name && !r.sku) return bad('no_name');
    const { sku, mfrPart } = splitSku(r.sku);
    if (sku.length > 40) return bad('bad_item_number');
    const status = lower(r.price_status).replace(/[\s-]+/g, '_');
    if (!own(STATUS, status)) return bad('bad_status');
    const live = status === 'verified_live';
    const micros = r.live_price ? L.moneyTextToMicros(r.live_price) : null;
    if (live && !(micros > 0)) return bad(r.live_price ? 'bad_price' : 'no_price');
    if (!live && r.live_price) return bad('price_and_status');
    const on = dateMs(r.last_verified_date);
    if (on === null || on < Date.UTC(2000, 0, 1)) return bad('bad_date');
    if (typeof ctx.nowMs === 'number' && on > ctx.nowMs + DAY_MS) return bad('future_date');

    const notes = readNotes(r.notes), flags = [];
    // A site's picker label in the brand cell ("Color:", "Size:") means the name is the pick, not the item.
    const label = /^(color|colour|size|style|finish)\s*:$/i.exec(r.brand), generic = !!label || isGeneric(r.item_name);
    let title = r.item_name;
    if (generic) {
      flags.push('generic_name');
      const what = notes.path ? notes.path[notes.path.length - 1] : (r.category || '');
      title = text((what ? what + ', ' : '') + r.item_name) || r.sku;
    }
    if (!sku) flags.push('no_sku');
    const brand = brandFor(r.brand, r.item_name, brands);
    if (!brand) flags.push('brand_unclear');
    const category = categoryFor(r.category);
    if (!category) flags.push('category_unclear');
    if (notes.suppliersNamed > 1) flags.push('mixed_colors');

    const unitText = r.unit.toUpperCase();
    let uom = r.unit ? L.normaliseUom(own(ctx.units, unitText) ? ctx.units[unitText] : r.unit) : null;
    if (r.unit && (!uom || !uom.unit)) { flags.push('unit_unclear'); uom = null; }
    const coverage = Object.assign({}, notes.coverage);
    const gallons = L.uomGallons(r.unit);
    if (gallons > 1) coverage.galPerUnit = gallons;
    const color = generic && (isColorOnly(r.item_name) || (label && /^colou?r$/i.test(label[1]))) ? r.item_name : notes.color;
    return {
      line: r.line, supplierId, supplierLabel: r.supplier, branch: r.branch, sku, mfrPart, skuRaw: r.sku,
      title: title.slice(0, 160), rawTitle: r.item_name, generic, brand, category, sourceCategory: r.category.slice(0, 80), color: color ? color.slice(0, 60) : null,
      unit: uom ? uom.unit : null, per: uom ? uom.per : 1, uomRaw: r.unit.slice(0, 20), priceMicros: live ? micros : null, priceStatus: status,
      on: r.last_verified_date, onMs: on, availability: notes.availability, discontinued: notes.discontinued,
      coverage, printedFor: notes.printedFor, pcPerSq: notes.pcPerSq, note: notes.parts.join('; ').slice(0, 500), flags,
    };
  }

  // ---- the whole file against what the company has ----

  /** The company's branch this text means, or a new one to add with the supplier. */
  function branchFor(name, account, added) {
    if (!name) return null;
    const locs = ((account && account.locations) || []).concat(added);
    const key = lower(name), m = /#?\b(\d{2,5})\b/.exec(name), n = m ? m[1] : null;
    const hit = locs.find((l) => lower(l.label) === key) || (n && locs.find((l) => l.branchNumber === n || l.storeNumber === n));
    if (hit) return hit;
    let id = slug(name, 24) || 'branch', k = 2;
    while (locs.some((l) => l.id === id)) { const tail = '-' + k++; id = slug(name, 24 - tail.length) + tail; }
    const loc = { id, label: text(name).slice(0, 60), storeNumber: null, branchNumber: n, zip: null, preferred: false };
    added.push(loc);
    return loc;
  }

  const partKey = (v) => { const k = String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, ''); return k.length >= 5 ? k : null; };
  const nameKey = (v) => lower(v).replace(/[^a-z0-9]+/g, ' ').trim();

  /** The company's item this row is, matched inside its own supplier only. */
  function offerFor(row, index) {
    const L = LG(), id = L.offerIdFor(row.supplierId, row.sku, row.title, row.unit);
    if (index.byId[id]) return { id, offer: index.byId[id] };
    const mine = index.bySupplier[row.supplierId] || [];
    const same = (a, b) => !!a && !!b && String(a).toUpperCase() === String(b).toUpperCase();
    const hit = row.sku && mine.find((o) => {
      const alt = o.altIds || {};
      return same(o.sku, row.sku) || same(o.sku, row.skuRaw) || (row.mfrPart && (same(o.sku, row.mfrPart) || same(alt.mfrPart, row.mfrPart)));
    });
    return hit ? { id: hit.id, offer: hit } : { id, offer: null };
  }

  const samePrice = (a, b) => a.priceMicros === b.priceMicros && a.unit === b.unit && a.per === b.per && a.uomRaw === b.uomRaw && a.priceStatus === b.priceStatus;

  /** Rows that say the same thing become one: the clearest name and brand, the other names kept, the notes joined. */
  function mergeRows(rows) {
    const best = rows.slice().sort((a, b) => (a.generic - b.generic) || ((b.brand ? 1 : 0) - (a.brand ? 1 : 0)) || (b.title.length - a.title.length) || (a.line - b.line))[0];
    const out = Object.assign({}, best, { mergedLines: rows.map((r) => r.line).sort((a, b) => a - b) });
    out.aliases = uniq(rows.map((r) => r.title).filter((t) => lower(t) !== lower(best.title)));
    out.note = uniq([].concat(...rows.map((r) => r.note.split('; ')))).join('; ').slice(0, 500);
    out.coverage = Object.assign({}, ...rows.map((r) => r.coverage), best.coverage);
    out.brand = best.brand || (rows.find((r) => r.brand) || {}).brand || null;
    out.color = best.color || (rows.find((r) => r.color) || {}).color || null;
    out.discontinued = rows.some((r) => r.discontinued);
    out.availability = (rows.find((r) => r.availability !== 'unknown') || best).availability;
    return out;
  }

  const coverageClash = (a, b) => Object.keys(a).some((k) => own(b, k) && a[k] !== b[k]);

  /**
   * What the import would do. known: { accounts, offers (with latest), products (the
   * Product Library: id, name, unit), catalog (this company's supplier-only products) }.
   * ctx: { nowMs, alertBps, picks: { <line key>: <file line to use> } }.
   */
  function plan(rows, known, ctx) {
    const L = LG();
    known = known || {}; ctx = ctx || {};
    const errors = rows.filter((r) => r.error), good = rows.filter((r) => !r.error);
    const accounts = {};
    (known.accounts || []).forEach((a) => { accounts[a.supplierId || a.id] = a; });
    const index = { byId: {}, bySupplier: {} };
    (known.offers || []).forEach((o) => { index.byId[o.id] = o; (index.bySupplier[o.supplierId] = index.bySupplier[o.supplierId] || []).push(o); });

    // 1. Suppliers and branches the file names.
    const suppliers = {};
    good.forEach((r) => {
      const s = suppliers[r.supplierId] = suppliers[r.supplierId] || { supplierId: r.supplierId, names: [], account: accounts[r.supplierId] || null, isNew: !accounts[r.supplierId], added: [], rows: 0 };
      s.names = uniq(s.names.concat(r.supplierLabel)); s.rows++;
      r.loc = branchFor(r.branch, s.account, s.added);
    });

    // 2. One line per item and branch. The same fact twice is one; two different facts on one day wait for a pick.
    const byKey = {}, order = [];
    good.forEach((r) => {
      const m = offerFor(r, index);
      const key = m.id + '|' + (r.loc ? r.loc.id : '');
      if (!byKey[key]) { byKey[key] = { key, offerId: m.id, offer: m.offer, rows: [] }; order.push(key); }
      byKey[key].rows.push(r);
    });
    const lines = order.map((key) => buildLine(byKey[key], ctx));

    // 3. Products: what is already linked, then the maker's part number or the same exact name.
    groupProducts(lines, known);
    lines.forEach((l) => { l.bucket = bucketOf(l); });
    suggestSame(lines, known);

    const count = (f) => lines.filter(f).length;
    return {
      lines, errors, suppliers: Object.keys(suppliers).map((k) => suppliers[k]),
      unknownUnits: uniq(good.filter((r) => r.flags.indexOf('unit_unclear') !== -1).map((r) => r.uomRaw)),
      counts: {
        rows: rows.length, lines: lines.length, merged: good.length - lines.reduce((n, l) => n + l.facts, 0), errors: errors.length,
        newProducts: Object.keys(lines.reduce((s, l) => { if (l.newProduct) s[l.groupKey] = 1; return s; }, {})).length,
        newOffers: Object.keys(lines.reduce((s, l) => { if (!l.offer) s[l.offerId] = 1; return s; }, {})).length,
        up: count((l) => l.bucket === 'up'), down: count((l) => l.bucket === 'down'), same: count((l) => l.bucket === 'same'),
        nowUnpriced: count((l) => l.bucket === 'now_unpriced'), noPrice: count((l) => l.row.priceMicros === null), older: count((l) => l.bucket === 'older'),
        duplicates: count((l) => l.duplicate), review: count((l) => l.flags.length > 0 || !!l.suggestion), waiting: count((l) => l.blocked),
        packs: count((l) => l.pack && l.pack.printed && !(l.offer && LG().validPack(l.offer.pack))),
      },
    };
  }

  function buildLine(g, ctx) {
    const L = LG();
    // Group the item's rows by date, newest first; each date is one fact.
    const byDate = {};
    g.rows.forEach((r) => { (byDate[r.on] = byDate[r.on] || []).push(r); });
    const dates = Object.keys(byDate).sort().reverse();
    let conflict = null, facts = 0;      // facts: how many different things the rows say
    const perDate = dates.map((d) => {
      const rows = byDate[d];
      const kinds = [];
      rows.forEach((r) => { if (!kinds.some((k) => samePrice(k, r))) kinds.push(r); });
      facts += kinds.length;
      if (kinds.length > 1) {
        const pick = kinds.find((k) => k.line === ((ctx.picks || {})[g.key]));
        if (pick) return mergeRows(rows.filter((r) => samePrice(r, pick)));
        conflict = kinds;
      }
      return mergeRows(conflict ? rows.filter((r) => samePrice(r, kinds[0])) : rows);
    });
    const row = perDate[0], flags = uniq([].concat(...g.rows.map((r) => r.flags)).filter((f) => f !== 'generic_name' && f !== 'brand_unclear'));
    if (g.rows.every((r) => r.generic)) flags.push('generic_name');
    if (!row.brand) flags.push('brand_unclear');
    const line = {
      key: g.key, offerId: g.offerId, offer: g.offer, row, older: perDate.slice(1), facts, fileLines: [].concat(...g.rows.map((r) => r.line)).sort((a, b) => a - b),
      duplicate: g.rows.length > facts, conflict, flags, oldState: null, oldPrice: null, delta: null, tenths: null, big: false,
    };
    const latest = g.offer && g.offer.latest;
    const st = latest && latest.branches && latest.branches[row.loc ? row.loc.id : '_none'];
    if (st) {
      line.oldState = st;
      line.oldPrice = st.priceMicros !== null ? { micros: st.priceMicros, on: st.verifiedOn, unit: st.statedUnit, per: st.per, uomRaw: st.uomRaw } : (st.lastPrice ? { micros: st.lastPrice.priceMicros, on: st.lastPrice.observedOn, unit: st.lastPrice.statedUnit, per: st.lastPrice.per, uomRaw: null } : null);
    }
    const old = line.oldPrice;
    if (!conflict && old && row.priceMicros !== null && !(st.checkedOn && row.on < st.checkedOn)) {
      if (old.unit !== row.unit || old.per !== row.per) line.flags.push('unit_changed');
      else {
        line.delta = row.priceMicros - old.micros;
        line.tenths = L.changeTenths(old.micros, row.priceMicros);
        line.big = Math.abs(line.tenths) * 10 >= (ctx.alertBps > 0 ? ctx.alertBps : BIG_CHANGE_BPS);
        const pack = g.offer.pack;
        if (line.delta && L.validPack(pack) && L.suspectUnitSwap(row.priceMicros, old.micros, pack, null)) line.flags.push('unit_suspect');
      }
    }
    if (conflict) line.flags.push('conflict');
    line.blocked = line.flags.some((f) => BLOCKING.indexOf(f) !== -1);
    return line;
  }

  function bucketOf(l) {
    const st = l.oldState, r = l.row;
    if (l.conflict) return 'review';
    if (!l.offer) return l.newProduct ? 'new_product' : 'new_offer';
    if (!st) return 'first_price';
    if (st.checkedOn && r.on < st.checkedOn) return 'older';
    if (r.priceMicros === null) return st.priceMicros !== null ? 'now_unpriced' : 'same';
    if (!l.oldPrice) return 'first_price';
    if (l.delta === null) return 'review';
    return l.delta > 0 ? 'up' : (l.delta < 0 ? 'down' : 'same');
  }

  function groupProducts(lines, known) {
    const L = LG(), groups = [], byPart = {}, byName = {};
    const catalog = (known.catalog || []).filter((p) => p && p.status !== 'archived');
    const catalogByName = {};
    catalog.forEach((p) => [p.name].concat(p.aliases || []).forEach((n) => { const k = nameKey(n) + '|' + lower(p.brand); if (n && !own(catalogByName, k)) catalogByName[k] = p; }));
    // One item is one product, whatever branch it was seen at.
    const byOffer = {};
    lines.forEach((l) => { (byOffer[l.offerId] = byOffer[l.offerId] || []).push(l); });
    Object.keys(byOffer).sort().forEach((offerId) => {
      const ls = byOffer[offerId], l = ls[0], r = l.row;
      const linked = l.offer && l.offer.productId;
      const names = r.generic ? [] : uniq([r.title].concat(r.aliases || [])).map((n) => nameKey(n) + '|' + lower(r.brand));
      let g = linked ? groups.find((x) => x.productId === l.offer.productId) : null;
      if (!g && !linked) {
        const part = partKey(r.mfrPart) || (l.offer && partKey((l.offer.altIds || {}).mfrPart)) || partKey(r.sku);
        g = (part && byPart[part]) || names.map((n) => byName[n]).find(Boolean) || null;
        if (g && coverageClash(g.coverage, r.coverage)) g = null;
        if (!g) {
          const hit = names.map((n) => catalogByName[n]).find(Boolean);
          if (hit) g = groups.find((x) => x.productId === hit.id) || null;
          if (hit && !g) { g = newGroup(offerId); g.productId = hit.id; g.unit = hit.catalogUnit || null; g.name = hit.name; groups.push(g); }
        }
      }
      if (!g) { g = newGroup(offerId); if (linked) g.productId = l.offer.productId; groups.push(g); }
      g.members.push(offerId);
      ls.forEach((x) => { g.lines.push(x); x.groupKey = g.key; });
      Object.keys(r.coverage).forEach((k) => { if (!own(g.coverage, k)) g.coverage[k] = r.coverage[k]; });
      [partKey(r.mfrPart), partKey(r.sku)].forEach((p) => { if (p && !byPart[p]) byPart[p] = g; });
      names.forEach((n) => { if (!byName[n]) byName[n] = g; });
    });
    const libUnit = {}, libName = {};
    (known.products || []).forEach((p) => { if (p && p.id) { libUnit[p.id] = p.unit || null; libName[p.id] = p.name; } });
    catalog.forEach((p) => { libUnit[p.id] = p.catalogUnit || null; libName[p.id] = p.name; });
    groups.forEach((g) => {
      const isNew = !g.productId;
      if (isNew) g.productId = L.catalogProductIdFor(g.members[0]);
      const rows = g.lines.map((l) => l.row);
      const named = rows.filter((r) => !r.generic);
      const lead = (named.length ? named : rows).slice().sort((a, b) => (b.brand ? 1 : 0) - (a.brand ? 1 : 0) || b.title.length - a.title.length || (a.title < b.title ? -1 : 1))[0];
      g.unit = isNew ? groupUnit(rows) : (libUnit[g.productId] || g.unit || null);
      g.lines.forEach((l) => {
        l.productId = g.productId; l.newProduct = isNew; l.productName = isNew ? lead.title : (libName[g.productId] || lead.title);
        l.match = l.offerId === g.members[0] || !isNew && l.offer && l.offer.productId ? 'exact' : 'equivalent';
        l.pack = packFor(l.row, g.unit, g.coverage);
      });
      if (isNew) {
        const all = (f) => uniq([].concat(...rows.map(f)).filter(Boolean));
        const product = {
          anchor: g.members[0], name: lead.title, aliases: all((r) => [r.title].concat(r.aliases || [])).filter((n) => lower(n) !== lower(lead.title)).slice(0, 20),
          brand: lead.brand || (rows.find((r) => r.brand) || {}).brand || null, category: (rows.find((r) => r.category) || {}).category || null, sourceCategory: lead.sourceCategory || null,
          catalogUnit: g.unit, coverage: g.coverage, colors: all((r) => r.color).slice(0, 60),
          needsReview: uniq([].concat(...g.lines.map((l) => l.flags))).filter((f) => L.CATALOG_REVIEW.indexOf(f) !== -1),
        };
        g.lines.forEach((l) => { l.product = product; });
      }
    });
  }
  const newGroup = (offerId) => ({ key: offerId, members: [], lines: [], coverage: {}, productId: null, unit: null });

  /** The unit a new product is compared in: a pack size the file prints decides, else the unit it is sold by. */
  function groupUnit(rows) {
    const printed = rows.map(printedPack).find(Boolean);
    if (printed) return printed.catalogUnit;
    const u = (rows.find((r) => r.unit) || {}).unit;
    return u ? (LG().CATALOG_UNIT_OF[u] || u) : null;
  }
  /** "3 BD/SQ" on an item sold by the bundle: 1 bundle = 1/3 square. Null when the notes state no size for its unit. */
  function printedPack(r) {
    const c = r.coverage, u = r.unit, of = (k) => { const x = LG().normaliseUom(r.printedFor[k]); return !!x && x.unit === u; };
    if (u === 'BDL' && c.bundlesPerSq > 0) return { catalogUnit: 'SQ', num: 1, den: c.bundlesPerSq };
    if (u === 'RL' && c.sqPerRoll > 0) return Object.assign({ catalogUnit: 'SQ' }, LG().parseRatioText(c.sqPerRoll));
    if (c.lfPerUnit > 0 && of('lfPerUnit')) return Object.assign({ catalogUnit: 'LF' }, LG().parseRatioText(c.lfPerUnit));
    if (c.piecesPerPack > 0 && of('piecesPerPack')) return { catalogUnit: 'PC', num: c.piecesPerPack, den: 1 };
    if (u === 'PC' && r.pcPerSq > 0) return { catalogUnit: 'SQ', num: 1, den: r.pcPerSq };
    if (u === 'PAIL' && c.galPerUnit > 0) return { catalogUnit: 'GAL', num: c.galPerUnit, den: 1 };
    return null;
  }
  function packFor(r, unit, coverage) {
    const L = LG(), u = r.unit;
    if (!u) return null;
    if (unit && (L.sameUnit(u, unit) || u === unit)) return { purchaseUnit: u, catalogUnit: unit, num: 1, den: 1, basis: 'same_unit', printed: false };
    const p = printedPack(r);
    if (p && p.catalogUnit === unit) return Object.assign({ purchaseUnit: u, basis: 'supplier_doc', printed: true }, p);
    const s = unit ? L.suggestPack(u, unit, coverage) : null;
    if (s) return { purchaseUnit: u, catalogUnit: unit, num: s.num, den: s.den, basis: 'supplier_doc', printed: true };
    return { purchaseUnit: u, catalogUnit: unit, num: null, den: null, basis: null, printed: false };
  }

  /**
   * "Looks like the same product": a new product whose name is close to one from another
   * supplier in the file, or to one the company has. Shown for a tick, never applied.
   */
  function suggestSame(lines, known) {
    const L = LG(), firsts = {};
    lines.forEach((l) => { if (l.newProduct && !l.row.generic && !firsts[l.groupKey]) firsts[l.groupKey] = l; });
    const keys = Object.keys(firsts);
    const suppliersOf = {};
    lines.forEach((l) => { (suppliersOf[l.groupKey] = suppliersOf[l.groupKey] || {})[l.row.supplierId] = true; });
    // "750 vent" and "135 vent" are two models however alike the words are.
    const codes = (v) => lower(v).split(/[^a-z0-9.]+/).filter((t) => /\d/.test(t));
    const modelClash = (a, b) => { const x = codes(a), y = codes(b); return x.length > 0 && y.length > 0 && !x.some((t) => y.indexOf(t) !== -1); };
    const taken = {};
    keys.forEach((k) => {
      const l = firsts[k], r = l.row;
      const others = keys.filter((o) => o < k && !taken[o] && !Object.keys(suppliersOf[k]).some((s) => suppliersOf[o][s]) && firsts[o].row.category === r.category
        && !(r.brand && firsts[o].row.brand && lower(r.brand) !== lower(firsts[o].row.brand)) && !coverageClash(r.coverage, firsts[o].row.coverage) && !modelClash(l.productName, firsts[o].productName));
      const near = L.suggestLink({ title: l.productName }, others.map((o) => ({ id: o, name: firsts[o].productName })));
      if (near && near.score >= 0.6) { l.suggestion = { groupKey: near.productId, productId: firsts[near.productId].productId, name: firsts[near.productId].productName }; taken[k] = true; return; }
      const lib = L.suggestLink({ sku: r.sku, altIds: { mfrPart: r.mfrPart }, title: l.productName }, (known.products || []).filter((p) => p && !modelClash(l.productName, p.name)));
      if (lib && (lib.kind === 'sku' || lib.score >= 0.6)) l.suggestion = { groupKey: null, productId: lib.productId, name: ((known.products || []).find((p) => p.id === lib.productId) || {}).name || '' };
    });
  }

  // ---- what to send ----

  /**
   * choices: { excluded: { <line key>: true | false }, confirmPacks, same: { <group key>: true }, taxIncluded }.
   * A blocked line is left out unless it is ticked (excluded[key] === false).
   */
  const isIncluded = (l, choices) => { const x = ((choices || {}).excluded || {})[l.key]; return l.conflict ? false : (x === undefined ? !l.blocked : !x); };

  function payload(p, choices) {
    choices = choices || {};
    const lines = p.lines.filter((l) => isIncluded(l, choices));
    // A ticked look-alike joins its target; a target that was itself moved is followed once more.
    const moved = {};
    p.lines.forEach((l) => { if (l.suggestion && (choices.same || {})[l.groupKey]) moved[l.groupKey] = l.suggestion; });
    const targetOf = (l) => { const m = moved[l.groupKey]; if (!m) return null; const again = m.groupKey && moved[m.groupKey]; return again || m; };
    const productOfGroup = {}, unitOfProduct = {};
    p.lines.forEach((l) => { if (l.product) productOfGroup[l.groupKey] = l.product; });
    p.lines.forEach((l) => { if (l.pack) unitOfProduct[l.productId] = l.pack.catalogUnit; });

    const used = {};
    lines.forEach((l) => { (used[l.row.supplierId] = used[l.row.supplierId] || {})[l.row.loc ? l.row.loc.id : ''] = true; });
    const accounts = p.suppliers.filter((s) => used[s.supplierId]).map((s) => {
      const add = s.added.filter((loc) => used[s.supplierId][loc.id]);
      if (!s.isNew && !add.length) return null;
      const a = s.account || {}, locs = (a.locations || []).concat(add).map((x) => Object.assign({}, x));
      if (locs.length && !locs.some((x) => x.preferred)) locs[0].preferred = true;
      const custom = /^other/.test(s.supplierId);
      return {
        supplierId: s.supplierId, label: a.label || (custom ? s.names[0] : null), type: a.type || (custom ? 'distributor' : null), active: a.active !== false, locations: locs,
        accountRef: a.accountRef || null, rep: a.rep || null, terms: a.terms || null, preferredFor: a.preferredFor || [],
      };
    }).filter(Boolean);

    const byOffer = {}, items = [];
    lines.forEach((l) => {
      let it = byOffer[l.offerId];
      if (!it) {
        const r = l.row, to = targetOf(l);
        const productId = to ? to.productId : l.productId;
        const product = to ? (to.groupKey ? productOfGroup[to.groupKey] : null) : (l.product || null);
        const pk = to ? packFor(r, unitOfProduct[productId] !== undefined ? unitOfProduct[productId] : (l.pack && l.pack.catalogUnit), Object.assign({}, (product || {}).coverage, r.coverage)) : l.pack;
        const known = !!pk && pk.num !== null && (!pk.printed || choices.confirmPacks === true);
        it = byOffer[l.offerId] = {
          offer: { existing: !!l.offer, offerId: l.offerId, supplierId: r.supplierId, sku: r.sku, title: r.title, brand: r.brand, mfrPart: r.mfrPart, color: r.color, match: to ? 'equivalent' : l.match },
          pack: pk ? { purchaseUnit: pk.purchaseUnit, catalogUnit: pk.catalogUnit, num: known ? pk.num : null, den: known ? pk.den : null, basis: known ? pk.basis : null } : null,
          packConfirmed: known && pk.printed === true, productId, product, rows: [],
        };
        items.push(it);
      }
      [l.row].concat(l.older).forEach((r) => it.rows.push(observationOf(r, l, choices)));
    });
    return { accounts, items, rows: items.reduce((n, i) => n + i.rows.length, 0) };
  }

  function observationOf(r, l, choices) {
    const priced = r.priceMicros !== null;
    return {
      offerId: l.offerId, kind: priced ? 'portal_read' : 'portal_check', priceMicros: r.priceMicros, statedUnit: r.unit, per: r.per, uomRaw: r.uomRaw,
      priceType: priced ? 'account' : null, taxIncluded: priced ? choices.taxIncluded === true : null, observedOn: r.on, locationId: l.row.loc ? l.row.loc.id : null,
      // The same look at the same branch is one fact whatever the file is called, so reading it twice adds nothing.
      doc: { type: 'portal', ref: 'site check ' + r.supplierId + (l.row.loc ? ' ' + l.row.loc.id : '') },
      note: r.note, priceStatus: r.priceStatus, availability: r.availability, discontinued: r.discontinued,
    };
  }

  const api = { COLUMNS, isSweepHeader, findHeader, readRows, plan, payload, isIncluded, supplierIdFor, useLogic(l) { logic = l; } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NBDPriceSweep = api;
})(typeof window !== 'undefined' ? window : globalThis);
