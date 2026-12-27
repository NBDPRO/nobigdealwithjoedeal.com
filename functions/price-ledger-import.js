/**
 * price-ledger-import.js: saving and undoing a supplier price file that covers several
 * suppliers (Product Library Phase 1B, J-073, 2026-12-26; flag supplierPricing).
 *
 * Four operations of the priceLedgerSave callable (owner and company admins only, gated
 * there by priceCaller). They sit beside price-ledger-store.js, which hands them its
 * helpers, so prices still have one write path (appendObservations) and an offer's
 * `latest` one writer (recomputeLatest).
 *
 *   importStart  { sha256, fileName, rows, taxIncluded }   opens priceImports/{i_<sha>}
 *   importRows   { importId, items: [1..100] }              items and products it lacks, then the prices
 *   importFinish { importId }                               counts what is stored, marks it complete
 *   importUndo   { importId, confirmLater }                 takes it back, 500 prices a call
 *
 * The browser works out what the file means (docs/pro/js/price-sweep.js) and a person
 * confirms it. Nothing here trusts that: every item, product and price is checked again,
 * ids are worked out here, and the company is the caller's. Each step can be sent twice:
 * ids come from the facts, so a retry finds what was written.
 *
 * An import never edits an item's name, brand or pack size once the item exists, never
 * touches a cost, a sell price or an estimate, and never removes what the file leaves out.
 */
'use strict';

const { FieldValue } = require('firebase-admin/firestore');
const L = require('./price-logic');

const IMPORT_ID_RE = /^i_[0-9a-f]{32}$/;
const MAX_ITEMS = 100;
const MAX_FILE_ROWS = 5000;
const UNDO_STEP = 500;
const PRODUCT_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const PACK_KEYS = ['purchaseUnit', 'catalogUnit', 'num', 'den', 'verified', 'verifiedAtMs'];
const NO_PACK = { purchaseUnit: null, catalogUnit: null, num: null, den: null, status: 'unknown', basis: null, verified: false, verifiedBy: null, verifiedAtMs: null, note: '' };

module.exports = function importOps(S) {
  const importRef = (db, companyId, id) => db.doc('priceBook/' + companyId + '/priceImports/' + id);
  const offerCol = (db, companyId) => db.collection('priceBook/' + companyId + '/priceOffers');
  const productCol = (db, companyId) => db.collection('priceBook/' + companyId + '/canonicalProducts');
  const bad = (reason) => ({ ok: false, reason });
  const stamp = (caller) => ({ updatedAt: FieldValue.serverTimestamp(), updatedBy: caller.uid });
  const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

  /** One item as the browser sent it, checked: { ok, id, existing, value, packConfirmed } or a reason. */
  function cleanItem(item, caller, nowMs) {
    const o = (item && item.offer) || {}, p = item && item.pack;
    const reg = L.supplierOf(o.supplierId);
    if (!reg) return bad('bad_supplier');
    const hasUnit = !!p && p.purchaseUnit != null;
    const known = hasUnit && p.num != null;
    const s = L.sanitizeOffer({
      supplierId: o.supplierId, sku: o.sku, skuKind: o.sku ? (reg.skuKinds[0] || 'item_number') : 'none', title: o.title, brand: o.brand,
      altIds: { mfrPart: o.mfrPart }, variant: { color: o.color }, productId: null, match: o.match,
      pack: { purchaseUnit: hasUnit ? p.purchaseUnit : 'EA', catalogUnit: p && p.catalogUnit, num: p && p.num, den: p && p.den, status: known ? 'known' : 'unknown', basis: p && p.basis },
    });
    if (!s.ok) return s;
    if (!hasUnit) s.value.pack = Object.assign({}, NO_PACK);
    const id = o.existing === true ? o.offerId : L.offerIdFor(s.value.supplierId, s.value.sku, s.value.title, s.value.pack.purchaseUnit);
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(id) || id !== o.offerId) return bad('bad_offer');
    // A pack size the file prints counts as confirmed only when the person ticked it.
    if (known && item.packConfirmed === true) Object.assign(s.value.pack, { verified: true, verifiedBy: caller.uid, verifiedAtMs: nowMs });
    return { ok: true, id, existing: o.existing === true, value: s.value, productId: typeof item.productId === 'string' && PRODUCT_ID_RE.test(item.productId) ? item.productId : null, product: item.product || null };
  }

  /** The products the items name: found, or created from the file. Returns { <id>: true } for the ones an item may link to. */
  async function ensureProducts(db, companyId, items, importId, caller, tally) {
    const usable = {}, ids = [...new Set(items.map((x) => x.productId).filter(Boolean))];
    const mine = ids.filter((id) => L.isCatalogProductId(id)), library = ids.filter((id) => !L.isCatalogProductId(id));
    if (library.length) {
      const snap = await db.doc('productLibrary/' + companyId).get();
      const lib = snap.exists ? (snap.data() || {}) : null;
      library.forEach((id) => { if (S.productOf(id, lib)) usable[id] = true; });
    }
    const found = {};
    (await S.getMany(db, mine.map((id) => S.catalogRef(db, companyId, id)))).forEach((x) => { if (x.exists) found[x.id] = x.data() || {}; });
    await S.inPool(mine, S.WRITE_PARALLEL, async (id) => {
      const cur = found[id], ref = S.catalogRef(db, companyId, id);
      if (cur) {
        if (cur.status !== 'archived') usable[id] = true;
        // Put away by an undo, so the same file brings it back. One a person archived stays archived.
        else if (cur.archivedImportId) { await ref.update(Object.assign({ status: 'active', archivedImportId: null }, stamp(caller))); usable[id] = true; }
        return;
      }
      const from = (items.find((x) => x.productId === id && x.product) || {}).product;
      if (!from || typeof from.anchor !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(from.anchor) || L.catalogProductIdFor(from.anchor) !== id) return;
      const s = L.sanitizeCatalogProduct(from);
      if (!s.ok) return;
      try {
        await ref.create(Object.assign({}, s.value, { status: 'active', createdImportId: importId, archivedImportId: null, createdAt: FieldValue.serverTimestamp(), createdBy: caller.uid }, stamp(caller)));
        tally.products++;
      } catch (e) { if (!S.alreadyExists(e)) throw e; }
      usable[id] = true;
    });
    return usable;
  }

  return {
    async importStart(db, companyId, data, caller, nowMs) {
      data = data || {};
      const sha = String(data.sha256 == null ? '' : data.sha256).toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(sha)) return bad('bad_file');
      if (!Number.isSafeInteger(data.rows) || data.rows < 1 || data.rows > MAX_FILE_ROWS) return bad('too_many_rows');
      if (typeof data.taxIncluded !== 'boolean') return bad('tax_required');
      const id = 'i_' + sha.slice(0, 32), ref = importRef(db, companyId, id);
      const open = Object.assign({ state: 'saving', fileName: clip(data.fileName, 120) || 'prices.csv', fileRows: data.rows, taxIncluded: data.taxIncluded, startedAtMs: nowMs }, stamp(caller));
      const snap = await ref.get();
      if (snap.exists) await ref.update(open);
      else await ref.create(Object.assign({ v: 1, sha256: sha, channel: L.SWEEP_CHANNEL, counts: null, createdAt: FieldValue.serverTimestamp(), createdBy: caller.uid }, open));
      return { ok: true, id };
    },

    async importRows(db, companyId, data, caller, nowMs) {
      data = data || {};
      if (!IMPORT_ID_RE.test(String(data.importId))) return bad('not_found');
      const items = Array.isArray(data.items) ? data.items : [];
      if (!items.length || items.length > MAX_ITEMS) return bad('too_many_rows');
      const imp = await importRef(db, companyId, data.importId).get();
      if (!imp.exists) return bad('not_found');
      if ((imp.data() || {}).state !== 'saving') return bad('import_closed');

      const tally = { written: 0, duplicates: 0, rejected: 0, items: 0, products: 0, linked: 0 }, reasons = {};
      const refuse = (reason, n) => { tally.rejected += n; reasons[reason] = (reasons[reason] || 0) + n; };
      const rowsOf = (item) => (Array.isArray(item && item.rows) ? item.rows : []);
      const clean = [];
      items.forEach((item) => {
        const c = cleanItem(item, caller, nowMs);
        if (c.ok) clean.push(Object.assign(c, { rows: rowsOf(item) })); else refuse(c.reason, rowsOf(item).length || 1);
      });
      if (clean.reduce((n, c) => n + c.rows.length, 0) > S.MAX_ROWS_PER_CALL) return bad('too_many_rows');

      const accounts = {}, offers = {};
      (await S.getMany(db, [...new Set(clean.map((c) => c.value.supplierId))].map((id) => S.accountRef(db, companyId, id)))).forEach((x) => { if (x.exists) accounts[x.id] = true; });
      (await S.getMany(db, [...new Set(clean.map((c) => c.id))].map((id) => S.offerRef(db, companyId, id)))).forEach((x) => { if (x.exists) offers[x.id] = x.data() || {}; });
      const good = clean.filter((c) => {
        const cur = offers[c.id];
        const why = !accounts[c.value.supplierId] ? 'unknown_supplier_account' : (cur ? (cur.supplierId !== c.value.supplierId ? 'bad_offer' : null) : (c.existing ? 'unknown_offer' : null));
        if (why) refuse(why, c.rows.length || 1);
        return !why;
      });
      const usable = await ensureProducts(db, companyId, good, data.importId, caller, tally);

      const packs = [], filled = [], seen = {};
      await S.inPool(good.filter((c) => { const first = !seen[c.id]; seen[c.id] = true; return first; }), S.WRITE_PARALLEL, async (c) => {
        const ref = S.offerRef(db, companyId, c.id), cur = offers[c.id], productId = usable[c.productId] ? c.productId : null;
        if (!cur) {
          try {
            await ref.create(Object.assign({}, c.value, { productId, photo: null, latest: null, nextCheckMs: null, createdImportId: data.importId, archivedImportId: null, createdAt: FieldValue.serverTimestamp(), createdBy: caller.uid }, stamp(caller)));
            tally.items++;
            if (c.value.pack.verified) packs.push(c.id);
          } catch (e) { if (!S.alreadyExists(e)) throw e; }
          return;
        }
        const patch = {};
        if (cur.active === false && cur.archivedImportId) Object.assign(patch, { active: true, archivedImportId: null });
        if (!cur.productId && productId) { Object.assign(patch, { productId, match: c.value.match, linkedImport: { id: data.importId, productId } }); tally.linked++; }
        // An item with no pack size yet takes the file's. One it already has is never changed.
        if (!L.validPack(cur.pack) && L.validPack(c.value.pack)) {
          Object.assign(patch, { pack: c.value.pack, packedImport: { id: data.importId, pack: c.value.pack, was: cur.pack || Object.assign({}, NO_PACK) } });
          filled.push(c.id);
          if (c.value.pack.verified) packs.push(c.id);
        } else if (cur.packedImport && cur.packedImport.id === data.importId) filled.push(c.id); // a retried step
        if (Object.keys(patch).length) await ref.update(Object.assign(patch, stamp(caller)));
      });
      tally.packs = filled.length;

      const rows = [];
      good.forEach((c) => c.rows.forEach((r) => rows.push(Object.assign({}, r, { offerId: c.id, doc: Object.assign({}, r && r.doc, { type: 'portal', importId: data.importId }) }))));
      if (rows.length) {
        const out = await S.appendObservations(db, companyId, rows, { origin: 'callable', channel: L.SWEEP_CHANNEL, actor: { uid: caller.uid, role: caller.role, fn: 'priceLedgerSave' }, nowMs });
        tally.written = out.written; tally.duplicates = out.duplicates;
        out.results.forEach((r) => { if (r.status === 'rejected') refuse(r.reason, 1); });
      }
      // The prices such an item already had are worked out again with its new size.
      await S.inPool(filled, S.RECOMPUTE_PARALLEL, (id) => S.recomputeLatest(db, companyId, id, nowMs));
      if (packs.length) await S.writeAudit(db, companyId, { type: 'conversions_verified', targetType: 'import', targetId: data.importId, detail: { count: packs.length, offerIds: packs }, actor: caller });
      return { ok: true, id: data.importId, result: Object.assign(tally, { reasons }) };
    },

    async importFinish(db, companyId, data, caller) {
      data = data || {};
      if (!IMPORT_ID_RE.test(String(data.importId))) return bad('not_found');
      const ref = importRef(db, companyId, data.importId), snap = await ref.get();
      if (!snap.exists) return bad('not_found');
      if ((snap.data() || {}).state !== 'saving') return bad('import_closed');
      // Counted from what is stored, so a retried step is never counted twice.
      const obs = (await S.obsCol(db, companyId).where('doc.importId', '==', data.importId).limit(MAX_FILE_ROWS + 1).get()).docs.map((d) => d.data() || {}).filter((d) => d.voided !== true);
      const items = (await offerCol(db, companyId).where('createdImportId', '==', data.importId).limit(MAX_FILE_ROWS).get()).docs.filter((d) => (d.data() || {}).active !== false).length;
      const products = (await productCol(db, companyId).where('createdImportId', '==', data.importId).limit(MAX_FILE_ROWS).get()).docs.filter((d) => (d.data() || {}).status !== 'archived').length;
      const checks = obs.filter((d) => d.priceMicros === null).length;
      const counts = { prices: obs.length - checks, checks, items, products };
      await ref.update(Object.assign({ state: 'complete', counts }, stamp(caller)));
      await S.writeAudit(db, companyId, { type: 'import_finished', targetType: 'import', targetId: data.importId, detail: counts, actor: caller });
      return { ok: true, id: data.importId, result: counts };
    },

    /**
     * Take an import back: its prices are voided (kept, crossed out), each item's current
     * price is worked out again from what is left, and the items and products only this
     * import created are archived. 500 prices a call; `more` says to call again.
     */
    async importUndo(db, companyId, data, caller, nowMs) {
      data = data || {};
      if (!IMPORT_ID_RE.test(String(data.importId))) return bad('not_found');
      const ref = importRef(db, companyId, data.importId), snap = await ref.get();
      if (!snap.exists) return bad('not_found');
      const cur = snap.data() || {};
      if (cur.state === 'undone') return { ok: true, id: data.importId, result: { voided: 0, more: false } };
      if (data.confirmLater !== true) {
        const all = await db.collection('priceBook/' + companyId + '/priceImports').limit(500).get();
        if (all.docs.some((d) => d.id !== data.importId && (d.data() || {}).state !== 'undone' && ((d.data() || {}).startedAtMs || 0) > (cur.startedAtMs || 0))) return bad('later_import');
      }
      if (cur.state !== 'undoing') await ref.update(Object.assign({ state: 'undoing' }, stamp(caller)));

      const live = (await S.obsCol(db, companyId).where('doc.importId', '==', data.importId).where('voided', '==', false).limit(UNDO_STEP).get()).docs;
      const touched = new Set();
      await S.inPool(live, S.WRITE_PARALLEL, async (d) => {
        await d.ref.update({ voided: true, voidedBy: caller.uid, voidedAtMs: nowMs, voidReason: 'Import undone' });
        touched.add((d.data() || {}).offerId);
      });
      await S.inPool([...touched].filter(Boolean), S.RECOMPUTE_PARALLEL, (id) => S.recomputeLatest(db, companyId, id, nowMs));
      if (live.length === UNDO_STEP) return { ok: true, id: data.importId, result: { voided: live.length, more: true } };

      let items = 0, products = 0;
      const made = (await offerCol(db, companyId).where('createdImportId', '==', data.importId).limit(MAX_FILE_ROWS).get()).docs;
      await S.inPool(made, S.WRITE_PARALLEL, async (d) => {
        const o = d.data() || {}, l = o.latest;
        // Anything recorded since (a receipt, a later check) keeps the item.
        if (o.active === false || (l && (l.count > 0 || Object.keys(l.branches || {}).length))) return;
        await d.ref.update(Object.assign({ active: false, archivedImportId: data.importId }, stamp(caller)));
        items++;
      });
      const linked = (await offerCol(db, companyId).where('linkedImport.id', '==', data.importId).limit(MAX_FILE_ROWS).get()).docs;
      await S.inPool(linked, S.WRITE_PARALLEL, async (d) => {
        const o = d.data() || {};
        // Linked to something else since: that was a person's choice.
        await d.ref.update(Object.assign(o.productId === o.linkedImport.productId ? { productId: null, linkedImport: null } : { linkedImport: null }, stamp(caller)));
      });
      const packed = (await offerCol(db, companyId).where('packedImport.id', '==', data.importId).limit(MAX_FILE_ROWS).get()).docs;
      await S.inPool(packed, S.RECOMPUTE_PARALLEL, async (d) => {
        const o = d.data() || {}, p = o.pack || {};
        // Set or confirmed by a person since: it stays.
        const own = PACK_KEYS.some((k) => (p[k] == null ? null : p[k]) !== (o.packedImport.pack[k] == null ? null : o.packedImport.pack[k]));
        await d.ref.update(Object.assign(own ? { packedImport: null } : { pack: o.packedImport.was, packedImport: null }, stamp(caller)));
        if (!own) await S.recomputeLatest(db, companyId, d.id, nowMs);
      });
      const prods = (await productCol(db, companyId).where('createdImportId', '==', data.importId).limit(MAX_FILE_ROWS).get()).docs;
      await S.inPool(prods, S.WRITE_PARALLEL, async (d) => {
        if ((d.data() || {}).status === 'archived') return;
        const users = (await offerCol(db, companyId).where('productId', '==', d.id).limit(50).get()).docs;
        if (users.some((u) => (u.data() || {}).active !== false)) return;
        await d.ref.update(Object.assign({ status: 'archived', archivedImportId: data.importId }, stamp(caller)));
        products++;
      });
      await ref.update(Object.assign({ state: 'undone', undoneAtMs: nowMs }, stamp(caller)));
      await S.writeAudit(db, companyId, { type: 'import_undone', targetType: 'import', targetId: data.importId, detail: { itemsArchived: items, productsArchived: products }, actor: caller });
      return { ok: true, id: data.importId, result: { voided: live.length, more: false, items, products } };
    },
  };
};
