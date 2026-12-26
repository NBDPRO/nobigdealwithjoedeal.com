/**
 * product-catalog-logic.js: what the browse-and-compare Product Library shows and in what
 * order (Product Library Phase 2, J-073, 2026-12-26; flags supplierPricing and
 * productLibraryQxo). Pure logic: no page, no network, no clock but the day passed in.
 * The screen is product-catalog.js.
 *
 *   build(input)            one row per product: its facts, and one line per supplier branch
 *   freshness(line, …)      Fresh, Aging, Stale or Needs a branch call, in calendar days
 *   winner(lines, …)        the lowest price that can fairly be called lowest, or why there is none
 *   search / exactMatches   names, brands, item numbers and barcodes; an exact number first
 *   facets / filter / sort  the counts beside each filter, and the list
 *
 * Rules this file keeps:
 *   - a price is dated by the day it was verified, never by today
 *   - no price is never zero, never a winner, and says why there is none
 *   - prices compare only in the product's own unit, on one tax basis, for the same or an
 *     equivalent item. Anything else is shown and left out of the comparison
 *   - supplier, branch and freshness filters must all be true of ONE price
 *   - without `staff` no supplier, price or item number of a supplier is on a row at all
 */
(function (root) {
  'use strict';
  let logic = null;
  const LG = () => logic || root.NBDPriceLogic;
  const DAY_MS = 86400000;
  const PAPER = ['paid', 'quote', 'contract', 'price_sheet', 'api_account'];
  const SITE = ['portal_read', 'portal_check'];
  const FRESH_DAYS = 30, AGING_DAYS = 60;

  const low = (v) => String(v == null ? '' : v).toLowerCase();
  const codeKey = (v) => String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const words = (v) => low(v).split(/[^a-z0-9.]+/).filter(Boolean);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
  // A library row may hold a list, one text, or nothing (older rows and people's own products do).
  const listOf = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : []).map((x) => String(x == null ? '' : x)).filter(Boolean);
  const uniq = (list) => list.filter((x, i) => x && list.indexOf(x) === i);

  // ---- how old a price is ----

  /** The company's day counts (companyProfile.pricing.supplierCompare freshDays / agingDays), 30 and 60 unless set. */
  function policy(profile) {
    const s = (profile && profile.pricing && profile.pricing.supplierCompare) || {};
    const day = (v, d) => (Number.isInteger(v) && v >= 1 && v <= 365 ? v : d);
    const fresh = day(s.freshDays, FRESH_DAYS);
    return { freshDays: fresh, agingDays: Math.max(fresh, day(s.agingDays, AGING_DAYS)) };
  }
  function dayMs(day) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day == null ? '' : day));
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  }
  const dayOf = (ms) => (typeof ms === 'number' && isFinite(ms) && ms > 0 ? new Date(ms).toISOString().slice(0, 10) : null);
  /** Calendar days between two 'YYYY-MM-DD' days, or null. A price dated tomorrow counts as today. */
  function ageDays(day, today) {
    const a = dayMs(day), b = dayMs(today);
    return a === null || b === null ? null : Math.max(0, Math.round((b - a) / DAY_MS));
  }
  // Why a line has no price: each says its own thing.
  const NO_PRICE = { call_branch: 'Call the branch', price_at_invoicing: 'Priced at invoicing', price_not_shown: 'No price shown', none: 'No price yet' };
  /** { state: 'fresh' | 'aging' | 'stale' | 'call', days, label } for one line. */
  function freshness(line, today, pol) {
    const p = pol || policy(null);
    if (!(line.priceMicros > 0)) return { state: 'call', days: null, label: NO_PRICE[line.status] || NO_PRICE.none };
    const days = ageDays(line.day, today);
    if (days === null) return { state: 'stale', days: null, label: 'Stale' };
    if (line.throughDay && line.throughDay < today) return { state: 'stale', days, label: 'Quote ended' };
    if (days <= p.freshDays) return { state: 'fresh', days, label: 'Fresh' };
    if (days <= p.agingDays) return { state: 'aging', days, label: 'Aging' };
    return { state: 'stale', days, label: 'Stale' };
  }

  // ---- one line per supplier branch ----

  /** A pack that prices this product: 'ok', 'needs' (no pack size) or 'changed' (it is for another unit). */
  function packState(offer, unit) {
    if (!LG().validPack(offer.pack)) return 'needs';
    return unit && offer.pack.catalogUnit !== unit ? 'changed' : 'ok';
  }

  /** Is this item flagged for a new look? Over once a price verified since the flag has come in. */
  function recheckOpen(offer) {
    const f = offer && offer.recheck;
    if (!f || f.flagged !== true) return false;
    const seen = Array.isArray(f.seen) ? f.seen : [], since = String(f.on || ''), lt = offer.latest || {}, br = lt.branches || {};
    const news = (id, day, micros) => micros > 0 && !!id && seen.indexOf(id) === -1 && !!day && day >= since;
    if (Object.keys(br).some((k) => br[k] && news(br[k].obsId, br[k].verifiedOn, br[k].priceMicros))) return false;
    return !(lt.best && news(lt.best.obsId, dayOf(lt.best.observedAtMs), lt.best.priceMicros));
  }

  /** Tenths of a percent since the look before at the same branch; null when there was none, or it was in another unit or tax basis. */
  function moved(s) {
    const p = s.previous, L = LG();
    if (!p || !(s.priceMicros > 0) || !(p.priceMicros > 0) || p.statedUnit !== s.statedUnit || p.per !== s.per || p.taxIncluded !== s.taxIncluded || p.priceMicros === s.priceMicros) return null;
    return L.changeTenths(L.microsToCents(p.priceMicros), L.microsToCents(s.priceMicros)) || null;
  }
  function linesOf(offer, unit, ctx) {
    const acct = ctx.accountById[offer.supplierId] || null, reg = LG().supplierOf(offer.supplierId);
    const lt = offer.latest || {}, br = lt.branches || {}, best = lt.best || null, alt = offer.altIds || {};
    const branchLabel = (id) => { const l = ((acct && acct.locations) || []).find((x) => x && x.id === id); return l ? (l.label || l.id) : (id || ''); };
    const pack = packState(offer, unit), usable = pack === 'ok';
    const base = {
      offerId: offer.id, supplierId: offer.supplierId, supplier: (acct && acct.label) || (reg ? reg.label : String(offer.supplierId || '')),
      sku: offer.sku || '', altIds: uniq([alt.mfrPart, alt.model, alt.internetSku, alt.upc].map((x) => String(x || ''))), title: offer.title || '', color: (offer.variant && offer.variant.color) || '',
      match: offer.match || 'exact', packState: pack, pack: usable ? offer.pack : null, packConfirmed: usable && offer.pack.verified === true,
      soldBy: (offer.pack && offer.pack.purchaseUnit) || null, recheck: recheckOpen(offer) ? { reason: offer.recheck.reason || '', day: dayOf(offer.recheck.atMs) } : null,
      lastPaid: lt.lastPaid ? { priceMicros: lt.lastPaid.priceMicros, per: lt.lastPaid.per, unit: lt.lastPaid.statedUnit, day: dayOf(lt.lastPaid.observedAtMs) } : null,
      change: null, photo: offer.photo && offer.photo.path ? offer.photo.path : null,
    };
    const make = (o) => {
      const l = Object.assign({}, base, { status: 'none', priceMicros: null, per: 1, unit: null, catalogMicros: null, taxIncluded: null, day: null, checkedDay: null, throughDay: null,
        lastPrice: null, stock: 'unknown', discontinued: false, note: '', source: 'site', obsId: null }, o);
      if (!usable) l.catalogMicros = null;
      l.key = offer.id + '|' + (l.branchId || '');
      l.fresh = freshness(l, ctx.today, ctx.policy);
      return l;
    };
    const out = Object.keys(br).map((k) => {
      const s = br[k], id = k === '_none' ? null : k;
      return make({ branchId: id, branch: branchLabel(id), status: s.priceStatus, priceMicros: s.priceMicros, per: s.per || 1, unit: s.statedUnit, catalogMicros: s.catalogMicros, taxIncluded: s.taxIncluded,
        day: s.priceMicros ? (s.verifiedOn || null) : null, checkedDay: s.checkedOn || null, stock: s.availability || 'unknown', discontinued: s.discontinued === true, note: s.note || '', obsId: s.obsId, change: moved(s),
        lastPrice: s.lastPrice ? { priceMicros: s.lastPrice.priceMicros, per: s.lastPrice.per || 1, unit: s.lastPrice.statedUnit, day: s.lastPrice.observedOn } : null });
    });
    // A receipt, quote or note is its own line: it is not what the supplier's site shows.
    if (best && SITE.indexOf(best.kind) === -1) {
      const day = dayOf(best.observedAtMs);
      out.push(make({ branchId: best.locationId || null, branch: branchLabel(best.locationId), source: best.kind, status: 'verified_live', priceMicros: best.priceMicros, per: best.per || 1, unit: best.statedUnit,
        catalogMicros: best.catalogMicros, taxIncluded: best.taxIncluded === true, day, checkedDay: day, throughDay: best.validThroughMs ? dayOf(best.validThroughMs - 36 * 3600000) : null, obsId: best.obsId }));
    }
    if (!out.length) out.push(make({ branchId: null, branch: '' }));
    // One item, several branches: keep the order the company lists its branches in.
    const order = ((acct && acct.locations) || []).map((x) => x && x.id);
    return out.sort((a, b) => order.indexOf(a.branchId) - order.indexOf(b.branchId));
  }

  /** May this line be called the lowest? null when it may, else why not (a key of WHY_NOT). */
  function outOf(l) {
    if (!(l.priceMicros > 0)) return 'no_price';
    if (l.discontinued) return 'discontinued';
    if (l.stock === 'out_of_stock') return 'out_of_stock';
    if (PAPER.indexOf(l.source) === -1 && l.source !== 'site') return 'note';
    if (l.match === 'comparable') return 'not_same';
    if (l.packState !== 'ok' || !(l.catalogMicros > 0)) return 'pack';
    if (l.fresh.state === 'stale') return 'stale';
    return null;
  }
  const WHY_NOT = {
    no_price: 'No price to compare', discontinued: 'Discontinued, not compared', out_of_stock: 'Out of stock, not compared', note: 'A typed note, not compared',
    not_same: 'A similar item, not compared', pack: 'Set the pack size to compare', stale: 'Too old to compare', tax: 'Set your purchase tax rate to compare',
  };

  /**
   * The lowest price of a product's lines. { kind, keys, micros, state, lowerOld, saves, needsTax }
   *   kind 'lowest' | 'tie' | 'only' (just one supplier has a price that can be compared) | null
   * Fresh prices decide; with none fresh, aging ones do; a stale one never wins. A tie goes to the
   * company's preferred supplier first in `keys`. `saves` is tenths of a percent under the next supplier.
   */
  function winner(lines, preferred) {
    const L = LG(), none = { kind: null, keys: [], micros: null, state: null, lowerOld: false, saves: null, needsTax: false };
    const can = lines.filter((l) => !l.why);
    if (!can.length) return Object.assign(none, { needsTax: lines.some((l) => l.why === 'tax') });
    const fresh = can.filter((l) => l.fresh.state === 'fresh'), pool = fresh.length ? fresh : can;
    const cents = (l) => L.microsToCents(l.compareMicros);
    const min = Math.min.apply(null, pool.map(cents));
    let at = pool.filter((l) => cents(l) === min);
    const suppliers = uniq(can.map((l) => l.supplierId)), tied = uniq(at.map((l) => l.supplierId));
    if (preferred) at = at.filter((l) => l.supplierId === preferred).concat(at.filter((l) => l.supplierId !== preferred));
    const next = pool.filter((l) => tied.indexOf(l.supplierId) === -1).map(cents).sort((a, b) => a - b)[0];
    return {
      kind: suppliers.length === 1 ? 'only' : (tied.length > 1 ? 'tie' : 'lowest'), keys: at.map((l) => l.key), micros: at[0].compareMicros, state: fresh.length ? 'fresh' : 'aging',
      lowerOld: can.some((l) => pool.indexOf(l) === -1 && cents(l) < min), saves: next ? Math.abs(L.changeTenths(next, min)) : null, needsTax: false,
    };
  }

  // ---- one row per product ----

  /** What one unit covers, in words the screen finishes: { unit, bundlesPerSq, sqPerRoll, text } or null. */
  function coverageOf(p) {
    const c = p.coverage;
    if (typeof c === 'string') return c ? { text: c } : null;
    if (!c) return null;
    const out = {};
    ['bundlesPerSq', 'sqPerRoll', 'lfPerUnit', 'piecesPerPack', 'galPerUnit'].forEach((k) => { if (c[k] > 0) out[k] = c[k]; });
    if (c.perUnit) out.text = String(c.perUnit);
    return Object.keys(out).length ? out : null;
  }

  /**
   * input: { products (the library's active ones), catalog (products only a supplier file named),
   * offers, accounts, links, categories, favorites: { id: true }, today, policy, taxBps, staff }.
   * staff false: a person who may not see supplier prices. Their rows carry the library's facts only.
   */
  function build(input) {
    const inp = input || {}, staff = inp.staff === true, accounts = staff ? (inp.accounts || []) : [], cats = inp.categories || {}, fav = inp.favorites || {};
    const catOrder = Object.keys(cats), ctx = { today: inp.today, policy: inp.policy || policy(null), accountById: {} };
    accounts.forEach((a) => { if (a) ctx.accountById[a.supplierId || a.id] = a; });
    const byProduct = {};
    if (staff) (inp.offers || []).forEach((o) => { if (o && o.productId && o.active !== false) (byProduct[o.productId] = byProduct[o.productId] || []).push(o); });
    const linkById = {};
    (inp.links || []).forEach((l) => { if (l && l.id) linkById[l.id] = l; });
    const taxBps = typeof inp.taxBps === 'number' ? inp.taxBps : null;

    const make = (p, library, i) => {
      const offers = byProduct[p.id] || [], category = p.category || null, name = String(p.name || p.id);
      const unit = (library ? p.unit : p.catalogUnit) || null;
      let lines = [];
      offers.forEach((o) => { lines = lines.concat(linesOf(o, unit, ctx)); });
      lines.forEach((l) => { l.why = outOf(l); l.compareMicros = l.catalogMicros > 0 ? l.catalogMicros : null; });
      // One tax basis: a before-tax price gets the company's rate; with no rate, mixed prices are not compared.
      const can = lines.filter((l) => !l.why), mixed = can.some((l) => l.taxIncluded === true) && can.some((l) => l.taxIncluded !== true);
      lines.forEach((l) => {
        if (l.compareMicros === null) return;
        if (taxBps !== null && l.taxIncluded !== true) l.compareMicros = LG().applyTaxMicros(l.compareMicros, taxBps);
        else if (taxBps === null && mixed) { if (!l.why) l.why = 'tax'; }
      });
      const preferred = accounts.find((a) => a && a.active !== false && category && (a.preferredFor || []).indexOf(category) !== -1);
      const win = winner(lines, preferred ? (preferred.supplierId || preferred.id) : null);
      const rank = { fresh: 0, aging: 1, stale: 2, call: 3 };
      lines.sort((a, b) => ((win.keys.indexOf(b.key) !== -1) - (win.keys.indexOf(a.key) !== -1)) || (!!a.why - !!b.why) || (rank[a.fresh.state] - rank[b.fresh.state])
        || ((a.compareMicros || Infinity) - (b.compareMicros || Infinity) || 0) || a.supplier.localeCompare(b.supplier));
      const link = linkById[p.id] || null, review = library ? [] : listOf(p.needsReview);
      const codes = LG().productEstimateCodes(p.id, inp.links || []);
      const sizes = (library ? listOf(p.sizes).filter((s) => low(s) !== 'standard') : []).concat(p.dimensions ? [p.dimensions] : []);
      const moves = lines.map((l) => l.change).filter((c) => typeof c === 'number' && c !== 0);
      const row = {
        id: p.id, library, name, brand: (library ? p.manufacturer : p.brand) || '', category, categoryLabel: (cats[category] && cats[category].label) || (category ? category : 'No category'),
        catOrder: catOrder.indexOf(category) === -1 ? 999 : catOrder.indexOf(category), unit, coverage: coverageOf(p), colors: uniq(listOf(p.colors).concat(lines.map((l) => l.color))), sizes: uniq(sizes), description: library ? (p.description || '') : '', warranty: library && p.warranty && p.warranty !== 'N/A' ? p.warranty : '',
        ownSku: library ? (p.sku || '') : '', barcodes: listOf(p.barcodes), aliases: listOf(p.aliases), tags: listOf(p.tags), review, sort: typeof p.sortOrder === 'number' ? p.sortOrder : 999, seq: i,
        photo: (link && link.photo && link.photo.path) || (lines.find((l) => l.photo) || {}).photo || null, favorite: fav[p.id] === true, codes,
        lines, win, suppliers: uniq(lines.map((l) => l.supplierId)), recheck: lines.some((l) => l.recheck), needsPack: lines.some((l) => l.priceMicros > 0 && l.packState !== 'ok'),
        checked: lines.map((l) => l.checkedDay).filter(Boolean).sort().pop() || null, change: moves.length ? moves.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)) : null,
      };
      row.cleanup = review.length > 0 || row.needsPack;
      const names = [name].concat(row.aliases), nums = [row.ownSku].concat(row.barcodes);
      lines.forEach((l) => { names.push(l.title); nums.push(l.sku); l.altIds.forEach((x) => nums.push(x)); });
      row.codesKey = uniq(nums.map(codeKey));
      row.hay = ' ' + words([names.join(' '), row.brand, row.categoryLabel, row.tags.join(' '), row.colors.join(' '), row.description].join(' ')).join(' ') + ' ';
      return row;
    };
    const rows = (inp.products || []).filter((p) => p && p.id).map((p, i) => make(p, true, i));
    // A product only a supplier file named is shown while something still sells it.
    if (staff) (inp.catalog || []).forEach((p, i) => { if (p && p.id && p.status !== 'archived' && byProduct[p.id]) rows.push(make(p, false, rows.length + i)); });
    return rows;
  }

  // ---- search ----

  /** The products whose item number, maker's number or barcode IS this text. A scanner types it and presses Enter. */
  function exactMatches(rows, q) {
    const k = codeKey(q);
    if (k.length < 3 || !/\d/.test(k)) return [];
    const hit = (rows || []).filter((r) => r.codesKey.indexOf(k) !== -1);
    if (hit.length) return hit;
    // A supplier prints 000123 and a person types 123.
    const bare = k.replace(/^0+/, '');
    return bare.length < 3 ? [] : (rows || []).filter((r) => r.codesKey.some((c) => c.replace(/^0+/, '') === bare));
  }
  /** How well a row answers the text: 0 is not at all. Exact number, number start, name start, then every word somewhere. */
  function score(r, q) {
    const k = codeKey(q), t = words(q), name = low(r.name);
    if (!t.length) return 1;
    if (k.length >= 3 && /\d/.test(k)) {
      if (r.codesKey.indexOf(k) !== -1) return 1000;
      if (r.codesKey.some((c) => c.indexOf(k) === 0 || c.replace(/^0+/, '').indexOf(k) === 0)) return 700;
    }
    if (name.indexOf(low(q).trim()) === 0) return 600;
    if (!t.every((w) => r.hay.indexOf(w) !== -1)) return 0;
    const inName = ' ' + words(r.name).join(' ') + ' ', brand = ' ' + words(r.brand).join(' ') + ' ';
    if (t.every((w) => inName.indexOf(' ' + w) !== -1)) return 500;
    if (t.every((w) => (inName + brand).indexOf(' ' + w) !== -1)) return 400;
    return t.every((w) => r.hay.indexOf(' ' + w) !== -1) ? 200 : 100;
  }
  function search(rows, q) {
    if (!String(q || '').trim()) return (rows || []).map((r) => ({ row: r, score: 0 }));
    return (rows || []).map((r) => ({ row: r, score: score(r, q) })).filter((x) => x.score > 0);
  }

  // ---- filters ----

  const FRESH_LABELS = { fresh: 'Fresh', aging: 'Aging', stale: 'Stale', call: 'Needs a branch call' };
  const MINE_LABELS = { favorite: 'Favorites', estimate: 'Used on estimates', recheck: 'Flagged for recheck', cleanup: 'Needs cleanup' };
  // `line` facets must all be true of the same price.
  const FACETS = [
    { id: 'category', label: 'Category', of: (r) => [[r.category || '_none', r.categoryLabel]] },
    { id: 'brand', label: 'Brand', of: (r) => (r.brand && r.brand !== 'N/A' ? [[low(r.brand), r.brand]] : []) },
    { id: 'supplier', label: 'Supplier', line: true, of: (l) => [[l.supplierId, l.supplier]] },
    { id: 'branch', label: 'Branch', line: true, of: (l) => (l.branchId ? [[l.supplierId + '|' + l.branchId, l.supplier + ' · ' + l.branch]] : []) },
    { id: 'freshness', label: 'Price checked', line: true, of: (l) => [[l.fresh.state, FRESH_LABELS[l.fresh.state]]], order: ['fresh', 'aging', 'stale', 'call'] },
    { id: 'mine', label: 'My lists', of: (r) => [[r.favorite, 'favorite'], [r.codes.length > 0, 'estimate'], [r.recheck, 'recheck'], [r.cleanup, 'cleanup']].filter((x) => x[0]).map((x) => [x[1], MINE_LABELS[x[1]]]), order: ['favorite', 'estimate', 'recheck', 'cleanup'] },
    { id: 'unit', label: 'Unit', of: (r) => (r.unit ? [[r.unit, r.unit]] : []) },
    { id: 'color', label: 'Color', of: (r) => r.colors.map((c) => [low(c), c]) },
    { id: 'size', label: 'Size', of: (r) => r.sizes.map((c) => [low(c), c]) },
  ];
  const facetById = (id) => FACETS.find((f) => f.id === id);
  const picked = (sel, id) => (sel && Array.isArray(sel[id]) ? sel[id] : []);

  /** Does a row pass the filters? skip: leave one facet out (its own counts). also: [facet, value] one line must have too. */
  function passes(r, sel, skip, also, allSuppliers) {
    const has = (f, thing, vals) => f.of(thing).some((v) => vals.indexOf(v[0]) !== -1);
    if (!FACETS.every((f) => f.line || f.id === skip || !picked(sel, f.id).length || has(f, r, picked(sel, f.id)))) return false;
    const need = FACETS.filter((f) => f.line && f.id !== skip && picked(sel, f.id).length).map((f) => [f, picked(sel, f.id)]);
    if (also) need.push([facetById(also[0]), [also[1]]]);
    if (!need.length) return true;
    if (allSuppliers && skip !== 'supplier' && picked(sel, 'supplier').length > 1) {
      return picked(sel, 'supplier').every((s) => r.lines.some((l) => l.supplierId === s && need.every((n) => has(n[0], l, n[1]))));
    }
    return r.lines.some((l) => need.every((n) => has(n[0], l, n[1])));
  }
  /** sel: { <facet id>: [values] }, OR within a facet and AND across them. opts.allSuppliers: carried by every picked supplier. */
  const filter = (rows, sel, opts) => (rows || []).filter((r) => passes(r, sel, null, null, !!(opts && opts.allSuppliers)));

  /** Each facet's values with counts: how many rows picking that value would leave. A picked value always shows. */
  function facets(rows, sel, opts) {
    const all = !!(opts && opts.allSuppliers);
    return FACETS.map((f) => {
      const vals = {}, order = [];
      const add = (v, n) => { if (!own(vals, v[0])) { vals[v[0]] = { value: v[0], label: v[1], count: 0 }; order.push(v[0]); } vals[v[0]].count += n; };
      (rows || []).forEach((r) => {
        const ok = passes(r, sel, f.id, null, all), seen = {};
        (f.line ? r.lines : [r]).forEach((t) => f.of(t).forEach((v) => {
          if (own(seen, v[0])) return;
          seen[v[0]] = true;
          add(v, ok && (!f.line || passes(r, sel, f.id, [f.id, v[0]], all)) ? 1 : 0);
        }));
      });
      const on = picked(sel, f.id);
      let list = order.map((k) => Object.assign(vals[k], { on: on.indexOf(k) !== -1 })).filter((v) => v.count > 0 || v.on);
      list = f.order ? list.sort((a, b) => f.order.indexOf(a.value) - f.order.indexOf(b.value)) : list.sort((a, b) => b.count - a.count || String(a.label).localeCompare(String(b.label)));
      return { id: f.id, label: f.label, values: list, picked: on.length };
    }).filter((f) => f.values.length);
  }

  // ---- order ----

  const SORTS = { relevance: 'Best match', name: 'Name', price: 'Lowest price', checked: 'Most recently checked', change: 'Biggest price change' };
  /** found: search()'s answer. Rows with nothing to sort by go last, never first. */
  function sort(found, by) {
    // With nothing searched: what has supplier prices first, then the categories in their own order.
    const cat = (a, b) => (!a.row.lines.length - !b.row.lines.length) || (a.row.catOrder - b.row.catOrder) || (a.row.sort - b.row.sort) || (a.row.seq - b.row.seq);
    const name = (a, b) => a.row.name.localeCompare(b.row.name) || (a.row.seq - b.row.seq);
    const last = (get, cmp) => (a, b) => { const x = get(a.row), y = get(b.row); return (x === null) - (y === null) || (x === null ? 0 : cmp(x, y)) || name(a, b); };
    const fns = {
      relevance: (a, b) => b.score - a.score || cat(a, b),
      name,
      price: last((r) => r.win.micros, (x, y) => x - y),
      checked: last((r) => r.checked, (x, y) => (x < y ? 1 : x > y ? -1 : 0)),
      change: last((r) => r.change, (x, y) => Math.abs(y) - Math.abs(x)),
    };
    return (found || []).slice().sort(fns[by] || fns.relevance).map((x) => x.row);
  }

  const api = { policy, ageDays, dayOf, freshness, recheckOpen, winner, build, exactMatches, search, filter, facets, sort, FACETS: FACETS.map((f) => ({ id: f.id, label: f.label })), SORTS, WHY_NOT, NO_PRICE, FRESH_LABELS, MINE_LABELS, useLogic: (l) => { logic = l; } };
  root.NBDProductCatalogLogic = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
