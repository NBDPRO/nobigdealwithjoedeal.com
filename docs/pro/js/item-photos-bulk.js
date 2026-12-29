/**
 * item-photos-bulk.js: "Add photos", many at once (2026-12-26, J-079). Exposes NBDItemPhotosBulk.
 *
 * Pick a batch of pictures; each is matched to a product by the file's name (item number, maker's
 * number, barcode or product id first, then the product's own name). Nothing is saved until the owner
 * or an admin has seen the list and pressed Save. Each photo goes through NBDPriceLedger.savePhoto,
 * the same private, per-company path as one photo added by hand.
 *
 *   - a match on a number is ticked; a match on words is ticked only when every word fits
 *   - a file that fits two products, or none, is left for the person to choose
 *   - a product that already has a photo is not ticked, so a batch never replaces one by surprise
 *
 * Loaded by dark-features.js with the supplierPricing flag. No inline handlers; names go through esc().
 */
(function () {
  'use strict';
  const w = typeof window !== 'undefined' ? window : null;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---- matching (pure) ----
  const key = (s) => String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const SKIP = ['photo', 'image', 'img', 'pic', 'picture', 'product', 'main', 'front', 'copy', 'final', 'the', 'and', 'of', 'in', 'x'];
  const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((x) => x && SKIP.indexOf(x) === -1);
  const baseName = (n) => String(n || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/\s*\(\d+\)$/, '');
  const isNumber = (k) => k.length >= 4 && /\d/.test(k);

  /** products: [{ id, name, brand, numbers: [...] }]. What matchFile looks things up in. */
  function index(products) {
    const byNumber = {}, byId = {};
    const list = (products || []).map((p) => {
      byId[String(p.id).toLowerCase()] = p.id;
      (p.numbers || []).map(key).filter(isNumber).forEach((k) => { const at = byNumber[k] = byNumber[k] || []; if (at.indexOf(p.id) === -1) at.push(p.id); });
      return { id: p.id, words: words(p.name), brand: words(p.brand) };
    });
    return { byNumber, byId, list };
  }
  /** One file name to { productId, how: 'number' | 'name' | 'maybe' | 'many' | 'none' }. */
  function matchFile(fileName, ix) {
    const base = baseName(fileName), id = ix.byId[base.toLowerCase()];
    if (id) return { productId: id, how: 'number' };
    const tries = [key(base)].concat(base.split(/[\s_,]+/).map(key)).filter(isNumber);
    const hit = [];
    tries.forEach((k) => (Object.prototype.hasOwnProperty.call(ix.byNumber, k) ? ix.byNumber[k] : []).forEach((p) => { if (hit.indexOf(p) === -1) hit.push(p); }));
    if (hit.length === 1) return { productId: hit[0], how: 'number' };
    if (hit.length > 1) return { productId: null, how: 'many' };
    const have = words(base);
    if (have.length < 2) return { productId: null, how: 'none' };
    const scored = ix.list.map((p) => {
      const all = p.words.concat(p.brand), miss = p.words.filter((x) => have.indexOf(x) === -1).length, extra = have.filter((x) => all.indexOf(x) === -1).length;
      return { id: p.id, exact: p.words.length > 1 && miss === 0 && extra === 0, share: (have.length - extra) / have.length, miss };
    });
    const exact = scored.filter((s) => s.exact);
    if (exact.length === 1) return { productId: exact[0].id, how: 'name' };
    if (exact.length > 1) return { productId: null, how: 'many' };
    const near = scored.filter((s) => s.share >= 0.75).sort((a, b) => b.share - a.share || a.miss - b.miss);
    if (!near.length) return { productId: null, how: 'none' };
    if (near[1] && near[1].share === near[0].share && near[1].miss === near[0].miss) return { productId: null, how: 'many' };
    return { productId: near[0].id, how: 'maybe' };
  }
  /** Every file against the products, one photo per product: a second file for the same one waits. */
  function plan(files, products, hasPhoto) {
    const ix = index(products), taken = {};
    return (files || []).map((f) => {
      const m = matchFile(f.name, ix), r = { name: f.name, file: f, productId: m.productId, how: m.how, on: false, has: !!(m.productId && hasPhoto && hasPhoto[m.productId]), twice: false, state: '' };
      if (r.productId && (m.how === 'number' || m.how === 'name')) {
        if (taken[r.productId]) r.twice = true;
        else { taken[r.productId] = true; r.on = !r.has; }
      }
      return r;
    });
  }
  const pure = { index, matchFile, plan };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!w || w.NBDItemPhotosBulk || !w.document) return;

  // ---- the sheet ----
  const PL = () => w.NBDPriceLedger;
  const toast = (m, k) => { if (typeof w.showToast === 'function') w.showToast(m, k || 'info'); };
  const PACE_MS = 1100;                    // the server takes 60 saves a minute from one person
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
  let S = null;

  const WHY = { number: 'Matched by item number', name: 'Matched by name', maybe: 'Only a guess from the name. Check it, then tick it.', many: 'Fits more than one product. Choose which.', none: 'No match. Choose the product, or leave it out.' };
  function why(r) {
    if (r.state === 'saving') return ['Saving…', ''];
    if (r.state === 'done') return ['Saved', 'is-done'];
    if (r.state) return [r.state, 'is-bad'];
    if (r.twice) return ['Another photo here is for the same product', 'is-check'];
    if (r.has) return ['This product has a photo now. Tick to replace it.', 'is-check'];
    if (r.how === 'chosen') return ['You chose this product', ''];
    return [WHY[r.how], r.how === 'number' || r.how === 'name' ? '' : 'is-check'];
  }
  const ready = () => S.rows.filter((r) => r.on && r.productId && r.state !== 'done');
  function rowHtml(r, i) {
    const y = why(r), locked = S.busy || r.state === 'done';
    return '<li class="ipb-item" data-ipb-row="' + i + '"><input type="checkbox" data-ipb-change="tick" aria-label="' + esc('Save ' + r.name) + '"' + (r.on ? ' checked' : '') + (locked || !r.productId ? ' disabled' : '') + '>' +
      '<img class="ipb-pic" alt="" loading="lazy" src="' + esc(r.url) + '"><div><div class="ipb-file">' + esc(r.name) + '</div>' +
      '<input class="prl-input" type="text" list="ipbProducts" autocomplete="off" data-ipb-change="product" aria-label="' + esc('Product for ' + r.name) + '" placeholder="Choose a product" value="' + esc(r.productId ? S.labelOf[r.productId] : '') + '"' + (locked ? ' disabled' : '') + '>' +
      '<p class="ipb-why ' + y[1] + '">' + esc(y[0]) + '</p></div></li>';
  }
  function footHtml() {
    const n = ready().length, done = S.rows.filter((r) => r.state === 'done').length;
    return (S.busy ? '<button type="button" class="btn btn-orange prl-btn" data-ipb-action="stop">Stop</button>' : '<button type="button" class="btn btn-orange prl-btn" data-ipb-action="save"' + (n ? '' : ' disabled') + '>Save ' + plural(n, 'photo') + '</button>') +
      '<p class="prl-sub" role="status">' + esc(done ? done + ' saved' + (n ? ', ' + n + ' to go' : '') : plural(S.rows.length, 'picture') + ', ' + n + ' ready') + '</p>';
  }
  function paint() {
    const el = document.getElementById('ipbBody');
    if (!el || !S) return;
    if (S.loading) { el.innerHTML = '<div class="prl-empty">Loading your products…</div>'; return; }
    const need = S.products.filter((p) => !S.has[p.id]).length;
    el.innerHTML = '<label class="btn btn-ghost ipb-pick' + (S.busy ? ' is-off' : '') + '"><input type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif" data-ipb-change="files"' + (S.busy ? ' disabled' : '') + '>' + (S.rows.length ? 'Choose other pictures' : 'Choose pictures') + '</label>' +
      '<p class="prl-hint">' + esc(plural(S.products.length - need, 'product has', 'products have') + ' a photo, ' + need + ' to go. ') + 'Name each file with the item number and it finds its product by itself. JPG, PNG or WebP; large photos are made smaller for you.</p>' +
      (S.error ? '<p class="prl-error" role="alert">' + esc(S.error) + '</p>' : '') +
      (S.rows.length ? '<ul class="ipb-list">' + S.rows.map(rowHtml).join('') + '</ul><datalist id="ipbProducts">' + S.products.map((p) => '<option value="' + esc(S.labelOf[p.id]) + '"></option>').join('') + '</datalist><div class="ipb-foot" id="ipbFoot">' + footHtml() + '</div>' : '');
  }
  function repaintRow(i) {
    const el = document.querySelector('#ipbBody [data-ipb-row="' + i + '"]'), foot = document.getElementById('ipbFoot');
    if (el) el.outerHTML = rowHtml(S.rows[i], i);
    if (foot) foot.innerHTML = footHtml();
  }

  /** The library's products and the ones only a supplier file named, with every number they go by. */
  async function products() {
    const lib = (w._productLib && w._productLib.getProducts ? w._productLib.getProducts() : []) || [];
    const [cat, offers, links] = await Promise.all([PL().catalogProducts(), PL().allOffers(5000), PL().photoLinks(true)]);
    const nums = {}, used = {}, seen = {};
    (offers || []).forEach((o) => {
      if (!o || !o.productId || o.active === false) return;
      used[o.productId] = true;
      const a = o.altIds || {};
      (nums[o.productId] = nums[o.productId] || []).push(o.sku, a.mfrPart, a.model, a.internetSku, a.upc);
    });
    const out = lib.filter((p) => p && p.id).map((p) => ({ id: p.id, name: p.name || p.id, brand: p.manufacturer || '', numbers: [p.sku].concat(p.barcodes || [], nums[p.id] || []) }))
      .concat((cat || []).filter((p) => p && p.id && p.status !== 'archived' && used[p.id]).map((p) => ({ id: p.id, name: p.name || p.id, brand: p.brand || '', numbers: [].concat(p.barcodes || [], nums[p.id] || []) })))
      .filter((p) => (seen[p.id] ? false : (seen[p.id] = true)))
      .map((p) => Object.assign(p, { numbers: p.numbers.filter(Boolean) }));
    return { list: out.sort((a, b) => a.name.localeCompare(b.name)), has: w.NBDItemPhotos.photosByProduct(links) };
  }
  async function open() {
    if (!PL() || !PL().enabled() || !PL().canSave() || !w.NBDItemPhotos) return;
    close();
    const mine = S = { rows: [], products: [], labelOf: {}, idOf: {}, has: {}, loading: true, busy: false, stop: false, error: '', saved: 0, lastFocus: document.activeElement };
    const ov = document.createElement('div');
    ov.className = 'modal-bg open prl-bg';
    ov.id = 'ipbOverlay';
    ov.innerHTML = '<div class="modal prl-modal" role="dialog" aria-modal="true" aria-labelledby="ipbTitle"><div class="prl-head"><h2 class="prl-title" id="ipbTitle">Add photos</h2><button type="button" class="prl-close" data-ipb-action="close" aria-label="Close">✕</button></div>' +
      '<p class="prl-sub">Only your company sees these, inside the CRM. They never go on a customer page or document. Use pictures you took or have permission to use.</p><div id="ipbBody"></div></div>';
    document.body.appendChild(ov);
    paint();
    ov.querySelector('.prl-close').focus();
    const got = await products();
    if (S !== mine) return;
    S.products = got.list; S.has = got.has; S.loading = false;
    got.list.forEach((p) => {
      let l = p.name + (p.brand && p.brand !== 'N/A' ? ' (' + p.brand + ')' : '');
      if (S.idOf[l.toLowerCase()]) l += ' · ' + p.id;
      S.labelOf[p.id] = l; S.idOf[l.toLowerCase()] = p.id;
    });
    paint();
  }
  function close() {
    const o = document.getElementById('ipbOverlay');
    if (o) o.remove();
    if (!S) return;
    const back = S.lastFocus;
    S.stop = true;
    S.rows.forEach((r) => URL.revokeObjectURL(r.url));
    S = null;
    if (back && typeof back.focus === 'function') { try { back.focus(); } catch (_) { /* re-rendered */ } }
  }
  function choose(input) {
    const files = Array.prototype.filter.call(input.files || [], (f) => /^image\/(png|jpeg|jpg|webp|gif)$/.test(f.type || '')), left = (input.files || []).length - files.length;
    S.rows.forEach((r) => URL.revokeObjectURL(r.url));
    S.rows = plan(files, S.products, S.has).map((r) => Object.assign(r, { url: URL.createObjectURL(r.file) }));
    // What needs a look comes first.
    const rank = (r) => (r.on ? 2 : r.productId && !r.twice && !r.has ? 1 : r.has || r.twice ? 3 : 0);
    S.rows.sort((a, b) => rank(a) - rank(b));
    S.error = left ? plural(left, 'file') + ' left out: only JPG, PNG, WebP and GIF pictures work here.' : '';
    paint();
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function save() {
    if (!S || S.busy) return;
    const mine = S;
    S.busy = true; S.stop = false; S.error = '';
    paint();
    for (let i = 0; i < mine.rows.length && !mine.stop; i++) {
      const r = mine.rows[i];
      if (!r.on || !r.productId || r.state === 'done') continue;
      r.state = 'saving'; repaintRow(i);
      const t = Date.now(), out = await PL().savePhoto('product', r.productId, r.file);
      if (out.ok) mine.saved++;
      r.state = out.ok ? 'done' : (out.message || 'That did not save. Try again.');
      if (S !== mine) return;
      if (out.ok) mine.has[r.productId] = true;
      repaintRow(i);
      if (out.code === 'resource-exhausted') { mine.error = 'Too many photos in one go. Wait a while, then press Save for the rest.'; break; }
      if (!mine.stop) await wait(Math.max(0, PACE_MS - (Date.now() - t)));
    }
    if (S !== mine) return;
    S.busy = false;
    paint();
    if (mine.saved) toast(plural(mine.saved, 'photo') + ' saved.', 'success');
  }
  const actions = { open, close, save, stop() { S.stop = true; } };

  document.addEventListener('click', (ev) => {
    const t = ev.target.closest && ev.target.closest('[data-ipb-action]');
    if (!t) return;
    const fn = actions[t.dataset.ipbAction];
    if (!fn || (t.dataset.ipbAction !== 'open' && !S)) return;
    Promise.resolve().then(fn).catch((e) => { console.error('[item-photos-bulk] ' + t.dataset.ipbAction + ' failed:', e); if (S) { S.busy = false; S.loading = false; S.error = 'That did not work. Close this and try again.'; paint(); } });
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target, kind = el && el.dataset && el.dataset.ipbChange;
    if (!S || !kind || S.busy) return;
    if (kind === 'files') { choose(el); return; }
    const li = el.closest('[data-ipb-row]'), i = li ? Number(li.dataset.ipbRow) : -1, r = S.rows[i];
    if (!r) return;
    if (kind === 'tick') r.on = el.checked;
    if (kind === 'product') {
      const id = S.idOf[String(el.value || '').trim().toLowerCase()] || null;
      Object.assign(r, { productId: id, how: id ? 'chosen' : 'none', has: !!(id && S.has[id]), twice: !!id && S.rows.some((x) => x !== r && x.on && x.productId === id), state: '' });
      r.on = !!id && !r.has && !r.twice;
    }
    repaintRow(i);
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && S) close(); });

  w.NBDItemPhotosBulk = Object.assign({ open, close }, pure);
  // The Product Library may already be on screen without its "Add photos" button.
  w.dispatchEvent(new CustomEvent('nbd:item-photos-ready'));
})();
