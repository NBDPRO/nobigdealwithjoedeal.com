/**
 * product-catalog.js: the browse-and-compare Product Library (Phase 2, J-073, 2026-12-26).
 * Every product as a card or a row, with what each supplier charges for it side by side,
 * the day each price was checked, and the lowest one marked. Exposes NBDProductCatalog.
 *
 * Shown only with BOTH flags on for this person: supplierPricing and productLibraryQxo.
 * dark-features.js fetches this file with the second one, so nobody else downloads it.
 * product-library.js asks active() when it draws; "Classic view" goes back to the old one.
 *
 *   - what is shown, counted and called lowest is worked out in product-catalog-logic.js
 *   - the owner, admins and managers see suppliers and prices. A sales rep's screen reads
 *     none of them: products and specs only (the rules refuse a rep too)
 *   - prices, pack sizes and photos are still changed on the Stores & prices sheet, and a
 *     product on its own editor. This file writes three things: a recheck flag, which product
 *     an item belongs to (owner and admins), and this person's favorites and view choices
 *   - it orders nothing, and changes no cost, sell price or estimate
 *   - every name, number and note goes through esc(). No inline handlers, no inline style
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.NBDProductCatalog) return;
  const w = window;
  var FLAG = 'productLibraryQxo';
  const LG = () => w.NBDPriceLogic, PL = () => w.NBDPriceLedger, CL = () => w.NBDProductCatalogLogic;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof w.showToast === 'function') w.showToast(m, k || 'info'); };
  const PAGE = 48, CARD_LINES = 3, FACET_ROWS = 8, STALE_MS = 60000, MAX_FAVORITES = 1000;
  const CACHE_KEY = 'nbd_catalog_view';
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));

  // ---- words ----
  const SOLD = { BDL: ['bundle', 'bundles'], RL: ['roll', 'rolls'], BX: ['box', 'boxes'], PC: ['piece', 'pieces'], EA: ['each', 'each'], SHT: ['sheet', 'sheets'], SQ: ['square', 'squares'], LF: ['linear foot', 'linear feet'], SF: ['square foot', 'square feet'],
    GAL: ['gallon', 'gallons'], PAIL: ['pail', 'pails'], TUBE: ['tube', 'tubes'], BAG: ['bag', 'bags'], CTN: ['carton', 'cartons'], PLT: ['pallet', 'pallets'], LB: ['pound', 'pounds'], KIT: ['kit', 'kits'], PNL: ['panel', 'panels'],
    BDNL: ['bundle', 'bundles'], CT: ['container', 'containers'], HR: ['hour', 'hours'], RM: ['room', 'rooms'], JOB: ['job', 'jobs'], DAY: ['day', 'days'] };
  const unitWord = (u, many) => (SOLD[u] ? SOLD[u][many ? 1 : 0] : String(u || '').toLowerCase());
  const SOURCES = { site: 'Supplier\'s site', paid: 'Your receipt', quote: 'Quote', contract: 'Contract price', price_sheet: 'Price sheet', api_account: 'Account price', manual: 'Typed note', live_shelf: 'Shelf price', portal_read: 'Supplier\'s site', portal_check: 'Supplier\'s site' };
  const STOCK = { in_stock: 'In stock when checked', call_branch: 'Call the branch for stock', out_of_stock: 'Out of stock when checked', unknown: 'Not recorded' };
  const MATCH = { exact: 'Same item', equivalent: 'Equivalent item', comparable: 'Similar item, not compared' };
  const REVIEW = { generic_name: 'the name does not say what it is', brand_unclear: 'the brand is unclear', category_unclear: 'the category is unclear', unit_unclear: 'the unit is unclear', no_sku: 'it has no item number', mixed_colors: 'its items differ in color' };
  const money = (m) => LG().microsToText(m);
  const cents = (m) => money(LG().centsToMicros(LG().microsToCents(m)));
  const statedText = (p) => money(p.priceMicros) + (p.per === 100 ? ' per 100 ' : p.per === 1000 ? ' per 1,000 ' : ' / ') + (p.unit ? unitWord(p.unit, p.per > 1) : 'unit not stated');
  function dayText(day) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
    if (!m) return '';
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
  }
  /** Today where the company is, as 'YYYY-MM-DD'. */
  function today() {
    const zone = (w.NBDCompanyTimeZone && w.NBDCompanyTimeZone.current(w._companyProfile)) || undefined;
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  }

  // ---- state: this person's, for this company, on this page ----
  const freshState = (key) => ({ key, q: '', sel: {}, allSuppliers: false, shown: PAGE, open: { category: true, supplier: true, freshness: true }, more: {}, rows: [], loaded: false, loading: false, at: 0,
    accounts: [], offers: [], catalog: [], links: [], sheet: false });
  let S = freshState(null);
  let D = null;                    // the open drawer
  let P = readCache();             // { layout, density, look, sort, classic, favorites }
  let prefsFor = null, prefsSave = null;
  const companyKey = () => String((PL() && PL().companyKey()) || '');
  const uid = () => (w._user && w._user.uid) || null;
  const staff = () => !!(PL() && PL().canRecord());
  const admin = () => !!(PL() && PL().canSave());
  function sameCompany() {
    const k = companyKey() + '|' + uid();
    if (S.key !== k) { closeDrawer(); S = freshState(k); prefsFor = null; P = readCache(); }
  }

  function cleanPrefs(p) {
    p = p || {};
    const one = (v, list) => (list.indexOf(v) !== -1 ? v : list[0]);
    return { layout: one(p.layout, ['grid', 'list']), density: one(p.density, ['comfortable', 'compact']), look: one(p.look, ['catalog', 'company']), sort: one(p.sort, Object.keys((CL() && CL().SORTS) || { relevance: 1 })),
      classic: p.classic === true, favorites: p.favorites && typeof p.favorites === 'object' ? p.favorites : {} };
  }
  function readCache() { try { return cleanPrefs(JSON.parse(w.localStorage.getItem(CACHE_KEY) || '{}')); } catch (_) { return cleanPrefs({}); } }
  function writeCache() { try { w.localStorage.setItem(CACHE_KEY, JSON.stringify(P)); } catch (_) { /* private mode: the saved copy still holds it */ } }
  const favoriteIds = () => { const f = P.favorites[companyKey()]; return Array.isArray(f) ? f : []; };
  const favoriteMap = () => { const m = {}; favoriteIds().forEach((id) => { m[id] = true; }); return m; };
  /** The person's own settings doc, so favorites and the view follow them to another device. */
  async function loadPrefs() {
    if (!uid() || prefsFor === uid() || !w.getDoc || !w.doc || !w.db) return;
    const who = uid();
    prefsFor = who;
    try {
      const snap = await w.getDoc(w.doc(w.db, 'userSettings', who));
      const saved = snap && snap.exists && snap.exists() ? (snap.data() || {}).productCatalog : null;
      if (saved && uid() === who && !prefsSave) { P = cleanPrefs(saved); writeCache(); }
    } catch (e) { console.warn('[product-catalog] settings read:', e && (e.code || e.message)); prefsFor = null; }
  }
  function savePrefs(patch) {
    Object.assign(P, patch);
    writeCache();
    clearTimeout(prefsSave);
    prefsSave = setTimeout(async () => {
      prefsSave = null;
      if (!uid() || !w.setDoc || !w.doc || !w.db) return;
      try { await w.setDoc(w.doc(w.db, 'userSettings', uid()), { productCatalog: JSON.parse(JSON.stringify(P)) }, { merge: true }); }
      catch (e) { console.warn('[product-catalog] settings save:', e && (e.code || e.message)); }
    }, 600);
  }

  // ---- data ----
  const library = () => (w._productLib && w._productLib.getProducts ? w._productLib.getProducts() : []) || [];
  function rebuild() {
    S.rows = CL().build({
      products: library(), catalog: S.catalog, offers: S.offers, accounts: S.accounts, links: S.links, categories: w.NBD_CATEGORIES || {}, favorites: favoriteMap(),
      today: today(), policy: CL().policy(w._companyProfile), taxBps: PL().compareSettings().taxBps, staff: staff(),
    });
  }
  async function load(force) {
    if (S.loading || (!force && S.loaded && Date.now() - S.at < STALE_MS)) return;
    S.loading = true;
    const mine = S;
    const [accounts, offers, catalog, links] = await Promise.all(staff()
      ? [PL().suppliers(), PL().allOffers(5000), PL().catalogProducts(), PL().productLinks(), loadPrefs()]
      : [[], [], [], PL().productLinks(), loadPrefs()]);
    if (S !== mine) return;                    // another company, or signed out, meanwhile
    Object.assign(S, { accounts, offers, catalog, links, loaded: true, loading: false, at: Date.now() });
    rebuild();
    if (active()) redraw(); else repaintLibrary();
  }

  const available = () => !!(w.NBDFlags && w.NBDFlags.enabled && w.NBDFlags.enabled(FLAG) && PL() && PL().enabled() && LG() && CL());
  const active = () => available() && !P.classic;

  // ---- drawing ----
  const ICONS = {
    roofing_shingles: 'M6 34h36M6 34V24h12v10M18 24v10M18 24h12v10M30 24h12v10M12 24V14h12v10M24 14h12v10', roofing_underlayment: 'M14 10h22a5 5 0 0 1 0 10H14a5 5 0 1 1 0-10zM41 15v20H14V20M20 27h14',
    roofing_flashing: 'M8 14l16 8 16-8M8 14v12l16 8 16-8V14M24 22v12', roofing_ventilation: 'M8 36l16-10 16 10M16 24h16v6M16 24l3-9h10l3 9M20 19h8', roofing_decking: 'M7 13h34v22H7zM7 24h34M18 13v11M30 24v11',
    roofing_labor: 'M12 32a12 12 0 0 1 24 0M8 32h32v4H8zM21 20v-5h6v5', gutters: 'M6 14h36v8a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6zM34 28v10h-6V28', siding: 'M8 11h32v26H8zM8 18h32M8 25h32M8 31h32', windows_doors: 'M10 9h28v30H10zM24 9v30M10 24h28',
    painting: 'M10 11h24v10H10zM34 16h5v9H24v5M21 30h6v9h-6z', concrete_masonry: 'M7 13h34v22H7zM7 20h34M7 28h34M18 13v7M30 20v8M18 28v7', _box: 'M24 8l16 8v17l-16 8-16-8V16zM8 16l16 8 16-8M24 24v17',
  };
  const icon = (cat) => '<svg class="pct-glyph" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="' + (ICONS[cat] || ICONS._box) + '"/></svg>';
  const GLYPH = {
    search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L21 21', heart: 'M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.600-7.500 10.200-7.500 10.200z', flag: 'M6 21V4M6 4.500h11l-2.500 4 2.500 4H6',
    close: 'M6 6l12 12M18 6L6 18', grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', list: 'M4 6h16M4 12h16M4 18h16', filter: 'M4 6h16M7 12h10M10 18h4', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', down: 'M6 9l6 6 6-6',
  };
  const glyph = (n) => '<svg class="pct-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="' + GLYPH[n] + '"/></svg>';
  /** A button. key: what focus goes back to after a repaint. */
  const btn = (cls, action, id, html, extra) => '<button type="button" class="' + cls + '" data-pct-action="' + action + '"' + (id == null ? '' : ' data-pct-id="' + esc(id) + '"') + ' data-pct-key="' + esc(action + ':' + (id == null ? '' : id) + ':' + ((extra && extra.at) || '')) + '"' + ((extra && extra.attr) || '') + '>' + html + '</button>';
  const pressed = (on) => ({ attr: ' aria-pressed="' + (on ? 'true' : 'false') + '"' });

  function coverageText(r) {
    const l = r.lines.find((x) => x.pack), c = r.coverage;
    if (l) {
      const p = l.pack, buy = p.purchaseUnit, cat = p.catalogUnit;
      if (p.num === 1 && p.den > 1) return p.den + ' ' + unitWord(buy, true) + ' = 1 ' + unitWord(cat);
      if (p.num !== p.den) return '1 ' + unitWord(buy) + ' = ' + LG().ratioText(p) + ' ' + unitWord(cat, true);
    }
    if (c && c.bundlesPerSq) return c.bundlesPerSq + ' bundles = 1 square';
    if (c && c.sqPerRoll) return '1 roll = ' + c.sqPerRoll + ' squares';
    if (c && c.lfPerUnit) return c.lfPerUnit + ' linear feet each';
    if (c && c.piecesPerPack) return c.piecesPerPack + ' pieces a pack';
    if (c && c.galPerUnit) return c.galPerUnit + ' gallons each';
    if (c && c.text) return c.text;
    if (l) return 'Sold by the ' + (unitWord(l.pack.purchaseUnit) === 'each' ? 'piece' : unitWord(l.pack.purchaseUnit));
    return 'Coverage not set';
  }
  const pill = (l) => '<span class="pct-pill is-' + l.fresh.state + '">' + esc(l.fresh.label) + '</span>';
  /** "Checked Dec 20, 2026" beside the pill; a price with no date never gets one made up. */
  function checkedText(l) {
    if (l.fresh.state === 'call') return l.checkedDay ? 'Checked ' + dayText(l.checkedDay) : 'Not checked yet';
    return (l.source === 'site' ? 'Checked ' : l.source === 'paid' ? 'Paid ' : 'Dated ') + dayText(l.day) + (l.throughDay ? ', good through ' + dayText(l.throughDay) : '');
  }
  function winText(win) {
    if (win.kind === 'tie') return 'Tie for lowest';
    if (win.kind === 'only') return 'Only priced supplier';
    if (win.state === 'aging') return 'Lowest, but aging';
    return win.lowerOld ? 'Lowest fresh price' : 'Lowest price';
  }
  const isWin = (r, l) => r.win.keys.indexOf(l.key) !== -1;
  const winBadge = (r, l) => (isWin(r, l) ? '<span class="pct-win is-' + r.win.kind + '">' + esc(winText(r.win)) + '</span>' : '');
  /** The price in the product's own unit, when that is not how it is sold. */
  function unitPrice(r, l) {
    if (!(l.compareMicros > 0) || !(l.priceMicros > 0)) return '';
    const taxed = l.compareMicros !== l.catalogMicros, same = l.per === 1 && l.unit && LG().sameUnit(l.unit, r.unit);
    return same && !taxed ? '' : cents(l.compareMicros) + ' / ' + unitWord(r.unit) + (taxed ? ' with tax' : '');
  }
  const move = (c) => (!c ? '' : '<span class="pct-move is-' + (c > 0 ? 'up' : 'down') + '">' + (c > 0 ? 'Up ' : 'Down ') + esc(LG().tenthsText(Math.abs(c))) + '</span>');
  const where = (l) => esc(l.supplier) + (l.branch ? ' <span class="pct-branch">' + esc(l.branch) + '</span>' : '');

  function stripLine(r, l) {
    const per = unitPrice(r, l);
    return '<li class="pct-line' + (isWin(r, l) && r.win.kind !== 'only' ? ' is-win' : '') + '"><div class="pct-l1"><span class="pct-sup">' + where(l) + '</span>' +
      (l.priceMicros > 0 ? '<span class="pct-price">' + esc(statedText(l)) + '</span>' : '<span class="pct-noprice">' + esc(l.fresh.label) + '</span>') + '</div>' +
      '<div class="pct-l2"><span class="pct-sku">' + (l.sku ? 'SKU ' + esc(l.sku) : 'No item number') + '</span>' + (per ? '<span class="pct-per">' + esc(per) + '</span>' : l.why === 'pack' && l.priceMicros > 0 ? '<span class="pct-per">Pack size not set</span>' : '') + '</div>' +
      '<div class="pct-l3">' + (l.priceMicros > 0 ? pill(l) : '') + '<span class="pct-day">' + esc(checkedText(l)) + '</span>' + move(l.change) + (l.discontinued ? '<span class="pct-pill is-stale">Discontinued</span>' : '') + winBadge(r, l) + '</div></li>';
  }
  const heart = (r) => btn('pct-heart', 'favorite', r.id, glyph('heart'), { attr: ' aria-pressed="' + r.favorite + '" aria-label="' + esc((r.favorite ? 'Remove from favorites: ' : 'Add to favorites: ') + r.name) + '"' });
  const picture = (r) => '<div class="pct-pic">' + (w.NBDItemPhotos ? w.NBDItemPhotos.art(r, 'pct-glyph') : icon(r.category)) + (r.photo ? '<img class="pct-photo" alt="" data-prl-photo="' + esc(r.photo) + '">' : '') + '</div>';
  const flagButton = (r) => (staff() && r.lines.length ? btn('pct-icobtn', 'recheck', r.id, glyph('flag'), { attr: ' aria-pressed="' + r.recheck + '" aria-label="' + esc((r.recheck ? 'Take the recheck flag off: ' : 'Flag for recheck: ') + r.name) + '" title="' + (r.recheck ? 'Flagged for recheck' : 'Flag for recheck') + '"' }) : '');

  function card(r) {
    const more = r.lines.length - CARD_LINES, seeAll = r.suppliers.length > 1 ? 'Compare ' + plural(r.suppliers.length, 'supplier') : 'See details';
    return '<article class="pct-card" data-pct-row="' + esc(r.id) + '"><div class="pct-cardtop">' + picture(r) + heart(r) + '</div>' +
      (r.brand && r.brand !== 'N/A' ? '<div class="pct-brand">' + esc(r.brand) + '</div>' : '') +
      '<h3 class="pct-name">' + btn('pct-namebtn', 'open', r.id, esc(r.name)) + '</h3>' +
      '<div class="pct-meta">' + esc(coverageText(r)) + (r.colors.length > 1 ? ' · ' + plural(r.colors.length, 'color') : r.colors.length ? ' · ' + esc(r.colors[0]) : '') + '</div>' +
      (r.cleanup && staff() ? '<div class="pct-meta is-warn">' + esc(r.needsPack ? 'Pack size not set' : 'Needs cleanup') + '</div>' : '') +
      (staff() ? (r.lines.length ? '<ul class="pct-strip" aria-label="Supplier prices">' + r.lines.slice(0, CARD_LINES).map((l) => stripLine(r, l)).join('') + '</ul>' +
        (more > 0 ? btn('pct-link', 'open', r.id, plural(more, 'more price'), { at: 'more' }) : '') : '<p class="pct-none">' + (S.loaded ? 'No supplier prices yet' : 'Loading supplier prices…') + '</p>')
        : '<p class="pct-desc">' + esc(r.description) + '</p>') +
      '<div class="pct-foot">' + btn('pct-btn', 'open', r.id, esc(staff() ? seeAll : 'See details'), { at: 'foot' }) + flagButton(r) + '</div></article>';
  }

  /** The suppliers that get a column in the list: the company's own, plus any with a price here. */
  function columns() {
    const cols = S.accounts.filter((a) => a && a.active !== false).map((a) => ({ id: a.supplierId || a.id, label: a.label || a.supplierId || a.id }));
    S.rows.forEach((r) => r.lines.forEach((l) => { if (!cols.some((c) => c.id === l.supplierId)) cols.push({ id: l.supplierId, label: l.supplier }); }));
    return cols;
  }
  function table(rows) {
    const cols = staff() ? columns() : [];
    const cell = (r, c) => {
      const l = r.lines.find((x) => x.supplierId === c.id);
      if (!l) return '<td class="pct-csup"><span class="pct-dash">Not recorded</span></td>';
      return '<td class="pct-csup' + (isWin(r, l) && r.win.kind !== 'only' ? ' is-win' : '') + '">' + (l.priceMicros > 0 ? '<span class="pct-price">' + esc(statedText(l)) + '</span>' + (unitPrice(r, l) ? '<span class="pct-per">' + esc(unitPrice(r, l)) + '</span>' : '') + pill(l) : '<span class="pct-noprice">' + esc(l.fresh.label) + '</span>') + '</td>';
    };
    return '<div class="pct-tablewrap"><table class="pct-table"><thead><tr><th scope="col">Product</th><th scope="col" class="pct-cwide">Unit</th>' +
      cols.map((c) => '<th scope="col" class="pct-csup">' + esc(c.label) + '</th>').join('') + (staff() ? '<th scope="col">Lowest</th><th scope="col" class="pct-cwide">Last checked</th>' : '') + '<th scope="col"><span class="pct-vh">Actions</span></th></tr></thead><tbody>' +
      rows.map((r) => '<tr data-pct-row="' + esc(r.id) + '"><th scope="row">' + (r.brand && r.brand !== 'N/A' ? '<span class="pct-brand">' + esc(r.brand) + '</span>' : '') + btn('pct-namebtn', 'open', r.id, esc(r.name)) + '<span class="pct-meta">' + esc(r.categoryLabel) + '</span></th>' +
        '<td class="pct-cwide"><span class="pct-meta">' + esc(coverageText(r)) + '</span></td>' + cols.map((c) => cell(r, c)).join('') +
        (staff() ? '<td>' + (r.win.micros ? '<span class="pct-price">' + esc(cents(r.win.micros) + ' / ' + unitWord(r.unit)) + '</span><span class="pct-per">' + esc(r.win.keys.length > 1 ? 'Same price at ' + r.win.keys.length : (r.lines.find((l) => l.key === r.win.keys[0]) || {}).supplier) + '</span><span class="pct-win is-' + r.win.kind + '">' + esc(winText(r.win)) + '</span>'
          : '<span class="pct-dash">' + esc(!S.loaded ? 'Loading…' : r.lines.length ? 'Nothing to compare' : 'No prices yet') + '</span>') + '</td><td class="pct-cwide"><span class="pct-day">' + esc(r.checked ? dayText(r.checked) : 'Never') + '</span></td>' : '') +
        '<td class="pct-cact">' + heart(r) + flagButton(r) + '</td></tr>').join('') + '</tbody></table></div>';
  }

  /** The rows the search and filters leave, in order. */
  function found() {
    const hits = CL().search(S.rows, S.q), pass = CL().filter(hits.map((h) => h.row), S.sel, { allSuppliers: S.allSuppliers });
    const keep = new Set(pass);
    return CL().sort(hits.filter((h) => keep.has(h.row)), P.sort);
  }
  const picks = () => Object.keys(S.sel).reduce((n, k) => n + S.sel[k].length, 0);

  function resultsHtml(rows) {
    if (!rows.length) return '<div class="pct-empty"><p class="pct-empty-t">Nothing matches</p><p>' + (S.q ? 'Try fewer words, or part of the item number.' : 'Take a filter off to see more.') + '</p>' + btn('pct-btn', 'clearAll', null, 'Clear search and filters') + '</div>';
    const page = rows.slice(0, S.shown), left = rows.length - page.length;
    return (P.layout === 'list' ? table(page) : '<div class="pct-grid">' + page.map(card).join('') + '</div>') +
      (left > 0 ? '<div class="pct-morebar"><span>Showing ' + page.length + ' of ' + rows.length + '</span>' + btn('pct-quiet', 'more', null, 'Show ' + Math.min(PAGE, left) + ' more') + '</div>' : '');
  }
  function facetsHtml() {
    const hits = CL().search(S.rows, S.q).map((h) => h.row), list = CL().facets(hits, S.sel, { allSuppliers: S.allSuppliers });
    return list.map((f) => {
      const open = S.open[f.id] === true || f.picked > 0 && S.open[f.id] !== false, vals = S.more[f.id] ? f.values : f.values.slice(0, FACET_ROWS).concat(f.values.slice(FACET_ROWS).filter((v) => v.on));
      const name = (v) => (f.id === 'unit' ? unitWord(v.value).replace(/^./, (c) => c.toUpperCase()) : v.label);
      return '<div class="pct-facet">' + btn('pct-fhead', 'facet', f.id, '<span>' + esc(f.label) + (f.picked ? ' <span class="pct-n">' + f.picked + '</span>' : '') + '</span>' + glyph('down'), { attr: ' aria-expanded="' + open + '"' }) +
        (open ? '<div class="pct-fbody">' + vals.map((v) => '<label class="pct-opt"><input type="checkbox" data-pct-change="pick" data-pct-facet="' + f.id + '" data-pct-key="' + esc('pick:' + f.id + ':' + v.value) + '" value="' + esc(v.value) + '"' + (v.on ? ' checked' : '') + '><span class="pct-optl">' + esc(name(v)) + '</span><span class="pct-n">' + v.count + '</span></label>').join('') +
          (f.values.length > vals.length ? btn('pct-link', 'moreFacet', f.id, 'Show all ' + f.values.length) : '') +
          (f.id === 'supplier' && f.picked > 1 ? '<label class="pct-opt pct-all"><input type="checkbox" data-pct-change="allSuppliers" data-pct-key="allSuppliers"' + (S.allSuppliers ? ' checked' : '') + '><span class="pct-optl">Only what all of them carry</span></label>' : '') + '</div>' : '') + '</div>';
    }).join('');
  }
  function chipsHtml() {
    if (!picks()) return '';
    const label = {};
    CL().facets(S.rows, S.sel).forEach((f) => f.values.forEach((v) => { label[f.id + ':' + v.value] = f.id === 'unit' ? unitWord(v.value) : v.label; }));
    return Object.keys(S.sel).map((k) => S.sel[k].map((v) => btn('pct-chip', 'unpick', k + ':' + v, esc(label[k + ':' + v] || v) + glyph('close'), { attr: ' aria-label="' + esc('Remove the filter ' + (label[k + ':' + v] || v)) + '"' })).join('')).join('') + btn('pct-link', 'clearFilters', null, 'Clear all');
  }
  /** All suppliers, then each of the company's branches. */
  function pillsHtml() {
    if (!staff()) return '';
    const list = [];
    S.accounts.filter((a) => a && a.active !== false).forEach((a) => {
      const id = a.supplierId || a.id, locs = a.locations || [];
      if (!locs.length) list.push(['supplier', id, a.label || id]);
      locs.forEach((l) => list.push(['branch', id + '|' + l.id, (a.label || id) + ' · ' + (l.label || l.id)]));
    });
    if (!list.length) return '';
    const on = (k, v) => (S.sel[k] || []).indexOf(v) !== -1, none = !(S.sel.supplier || []).length && !(S.sel.branch || []).length;
    return btn('pct-spill', 'pill', '', 'All suppliers', pressed(none)) + list.map((x) => btn('pct-spill', 'pill', x[0] + ':' + x[1], esc(x[2]), pressed(on(x[0], x[1])))).join('');
  }
  function headHtml(rows) {
    const cats = S.sel.category || [], one = cats.length === 1 ? ((w.NBD_CATEGORIES || {})[cats[0]] || {}).label : null;
    return '<div class="pct-title"><h2>' + esc(S.q ? 'Results for "' + S.q + '"' : one || 'All products') + '</h2><span class="pct-count" role="status">' + plural(rows.length, 'product') + '</span></div>';
  }
  function navHtml() {
    const n = { fav: S.rows.filter((r) => r.favorite).length, re: S.rows.filter((r) => r.recheck).length }, mine = S.sel.mine || [], alone = (v) => mine.length === 1 && mine[0] === v && picks() === 1;
    const item = (action, id, text, on) => btn('pct-navb', action, id, text, on === undefined ? null : pressed(on));
    const ext = (attrs, text) => '<button type="button" class="pct-navb" ' + attrs + '>' + text + '</button>';
    const edit = w._productLib && w._productLib.canEdit && w._productLib.canEdit();
    return item('list', '', 'Browse all', !picks()) + item('list', 'favorite', 'Favorites <span class="pct-n">' + n.fav + '</span>', alone('favorite')) +
      (staff() ? item('list', 'recheck', 'To recheck <span class="pct-n">' + n.re + '</span>', alone('recheck')) : '') +
      (admin() ? ext('data-prc-action="open"', 'Price alerts <span class="prc-count" data-prc-count hidden></span>') + ext('data-pri-action="open"', 'Import prices') + (w.NBDItemPhotosBulk ? ext('data-ipb-action="open"', 'Add photos') : '') : '') +
      (staff() ? ext('data-prl-action="openUnlinked"', 'Unlinked items') + ext('data-pb-action="open"', 'Price book') : '') +
      (edit ? ext('data-pl-action="addProduct"', 'Add a product') : '') + ext('data-pl-action="exportCSV"', 'Export CSV') + item('classic', null, 'Classic view');
  }
  function toolsHtml() {
    const seg = (key, val, html, label) => btn('pct-seg', 'pref', key + ':' + val, html, { attr: ' aria-pressed="' + (P[key] === val) + '"' + (label ? ' aria-label="' + label + '" title="' + label + '"' : '') });
    const sorts = CL().SORTS, keys = Object.keys(sorts).filter((k) => staff() || k === 'relevance' || k === 'name');
    return '<label class="pct-sort"><span>Sort</span><select data-pct-change="sort" data-pct-key="sort">' + keys.map((k) => '<option value="' + k + '"' + (P.sort === k ? ' selected' : '') + '>' + esc(k === 'relevance' && !S.q ? (staff() ? 'Priced products first' : 'Category') : sorts[k]) + '</option>').join('') + '</select></label>' +
      '<div class="pct-segs" role="group" aria-label="Layout">' + seg('layout', 'grid', glyph('grid'), 'Cards') + seg('layout', 'list', glyph('list'), 'List') + '</div>' +
      '<div class="pct-segs pct-wide" role="group" aria-label="Spacing">' + seg('density', 'comfortable', 'Roomy') + seg('density', 'compact', 'Compact') + '</div>' +
      (w.NBDProductNicknames ? w.NBDProductNicknames.buttonHtml() : '') + btn('pct-quiet pct-wide', 'look', null, P.look === 'catalog' ? 'Use my company theme' : 'Use the catalog colors');
  }

  /** The whole view as HTML: what product-library.js puts in the page. */
  function html() {
    sameCompany();
    const typing = document.activeElement && document.activeElement.id === 'pctSearch' ? document.activeElement.selectionStart : null;
    rebuild();
    setTimeout(() => {
      const box = document.getElementById('pctSearch');
      if (box && typing !== null) { box.focus(); box.setSelectionRange(typing, typing); }
      afterPaint();
      load().catch((e) => { S.loading = false; console.error('[product-catalog] load failed:', e); });
    }, 0);
    const rows = found();
    return '<div class="' + rootClass() + '" id="pctRoot"><div class="pct-top"><div class="pct-bar"><div class="pct-search">' + glyph('search') +
      '<input type="search" id="pctSearch" aria-label="Search products" placeholder="Search products, brands, SKU, barcode" autocomplete="off" enterkeyhint="search" value="' + esc(S.q) + '"></div>' +
      btn('pct-filterbtn', 'sheet', null, glyph('filter') + '<span id="pctFilterN">' + filterText() + '</span>') + '</div><div class="pct-nav" id="pctNav">' + navHtml() + '</div></div>' +
      '<div class="pct-pills" id="pctPills" role="group" aria-label="Supplier and branch">' + pillsHtml() + '</div>' +
      '<div class="pct-head"><div id="pctHead">' + headHtml(rows) + '</div><div class="pct-tools" id="pctTools">' + toolsHtml() + '</div></div><div class="pct-chips" id="pctChips">' + chipsHtml() + '</div>' +
      '<div class="pct-cols"><aside class="pct-side" id="pctSide" aria-label="Filters">' + sideHtml(rows) + '</aside><div class="pct-main" id="pctMain">' + resultsHtml(rows) + '</div></div></div>';
  }
  const sideHtml = (rows) => '<div class="pct-sidehead"><h2>Filters</h2>' + btn('pct-icobtn', 'sheet', null, glyph('close'), { at: 'x', attr: ' aria-label="Close filters"' }) + '</div><div class="pct-facets">' + facetsHtml() + '</div>' +
    '<div class="pct-sidefoot">' + btn('pct-btn', 'sheet', null, 'Show ' + plural(rows.length, 'product'), { at: 'foot' }) + '</div>';
  const filterText = () => 'Filters' + (picks() ? ' (' + picks() + ')' : '');
  const rootClass = () => 'pct' + (P.look === 'catalog' ? ' is-catalog' : '') + (P.density === 'compact' ? ' is-compact' : '') + (S.sheet ? ' is-sheet' : '');

  /** Run a repaint and put the keyboard back on the same control. */
  function keepFocus(root, fn) {
    const el = document.activeElement, key = el && root && root.contains(el) ? el.getAttribute('data-pct-key') : null;
    fn();
    if (!key || (document.activeElement && document.activeElement !== document.body)) return;
    const again = Array.prototype.find.call(root.querySelectorAll('[data-pct-key]'), (x) => x.getAttribute('data-pct-key') === key);
    if (again) again.focus({ preventScroll: true });
  }
  function afterPaint() {
    const root = document.getElementById('pctRoot');
    if (root && PL().paintPhotos) PL().paintPhotos(root).catch(() => { /* the drawing stays */ });
    if (root && admin() && w.NBDPriceCompareUI) w.NBDPriceCompareUI.refreshCount();
  }
  /** Repaint everything but the search box, so typing is never interrupted. */
  function redraw() {
    const root = document.getElementById('pctRoot');
    if (!root) return;
    const rows = found(), set = (id, h) => { const el = document.getElementById(id); if (el) el.innerHTML = h; };
    keepFocus(root, () => {
      root.className = rootClass();
      const facets = root.querySelector('.pct-facets'), at = facets ? facets.scrollTop : 0;
      set('pctNav', navHtml()); set('pctPills', pillsHtml()); set('pctHead', headHtml(rows)); set('pctTools', toolsHtml()); set('pctChips', chipsHtml()); set('pctSide', sideHtml(rows)); set('pctMain', resultsHtml(rows)); set('pctFilterN', filterText());
      if (at) root.querySelector('.pct-facets').scrollTop = at;
    });
    afterPaint();
    if (D) { const r = S.rows.find((x) => x.id === D.id); if (r) { D.row = r; paintDrawer(); } else closeDrawer(); }
  }
  /** Draw the Product Library again, whichever view it is in. */
  function repaintLibrary() {
    const box = document.getElementById('productLibraryContainer');
    if (box && w._productLib && (box.querySelector('.plx-root') || box.querySelector('#pctRoot'))) box.innerHTML = w._productLib.render();
  }

  // ---- the drawer: one product, everything known about it ----
  const TABS = [['suppliers', 'Suppliers'], ['specs', 'Specs'], ['history', 'Price history'], ['used', 'Used in']];
  const tabsFor = () => TABS.filter((t) => staff() || t[0] === 'specs' || t[0] === 'used');
  function openDrawer(id) {
    const row = S.rows.find((r) => r.id === id);
    if (!row) return;
    const back = document.activeElement;
    closeDrawer();
    D = { id, row, tab: tabsFor()[0][0], history: null, form: null, busy: false, error: '', back, backKey: back && back.getAttribute ? back.getAttribute('data-pct-key') : null };
    const ov = document.createElement('div');
    ov.id = 'pctOverlay';
    ov.className = 'pct-over' + (P.look === 'catalog' ? ' is-catalog' : '');
    ov.innerHTML = '<div class="pct-drawer" role="dialog" aria-modal="true" aria-labelledby="pctDTitle" tabindex="-1"></div>';
    document.body.appendChild(ov);
    paintDrawer();
    ov.firstChild.focus();
  }
  function closeDrawer() {
    const ov = document.getElementById('pctOverlay');
    if (ov) ov.remove();
    const was = D;
    D = null;
    if (!was) return;
    const root = document.getElementById('pctRoot');
    const el = was.back && document.contains(was.back) ? was.back : root && was.backKey ? Array.prototype.find.call(root.querySelectorAll('[data-pct-key]'), (x) => x.getAttribute('data-pct-key') === was.backKey) : null;
    if (el) el.focus();
  }
  function paintDrawer() {
    const ov = document.getElementById('pctOverlay');
    if (!ov || !D) return;
    const box = ov.firstChild, r = D.row, top = box.querySelector('.pct-dbody') ? box.querySelector('.pct-dbody').scrollTop : 0;
    const lib = w._productLib, edit = r.library && lib && lib.canEdit && lib.canEdit();
    const body = { suppliers: supplierTab, specs: specsTab, history: historyTab, used: usedTab }[D.tab](r);
    keepFocus(box, () => {
      box.innerHTML = '<div class="pct-dhead">' + picture(r) + '<div class="pct-dname">' + (r.brand && r.brand !== 'N/A' ? '<div class="pct-brand">' + esc(r.brand) + '</div>' : '') + '<h2 id="pctDTitle">' + esc(r.name) + '</h2><div class="pct-meta">' + esc(r.categoryLabel) + ' · ' + esc(coverageText(r)) + '</div></div>' +
        '<div class="pct-dtools">' + heart(r) + btn('pct-icobtn', 'close', null, glyph('close'), { attr: ' aria-label="Close"' }) + '</div></div>' +
        '<div class="pct-tabs" role="tablist">' + tabsFor().map((t) => btn('pct-tab', 'tab', t[0], esc(t[1]), { attr: ' role="tab" id="pctTab_' + t[0] + '" aria-controls="pctPanel" aria-selected="' + (D.tab === t[0]) + '" tabindex="' + (D.tab === t[0] ? 0 : -1) + '"' })).join('') + '</div>' +
        '<div class="pct-dbody" id="pctPanel" role="tabpanel" aria-labelledby="pctTab_' + D.tab + '">' + body + '</div>' +
        '<div class="pct-dfoot">' + (staff() ? '<button type="button" class="pct-btn" data-prl-action="openProduct" data-prl-id="' + esc(r.id) + '" data-pct-key="stores">Prices, pack sizes and photo</button>' + (r.lines.length ? btn('pct-quiet', 'recheck', r.id, r.recheck ? 'Take the recheck flag off' : 'Flag for recheck', pressed(r.recheck)) : '') : '') +
        (edit ? '<button type="button" class="pct-quiet" data-pct-action="close" data-pl-action="editProduct" data-pl-id="' + esc(r.id) + '">Edit</button><button type="button" class="pct-quiet" data-pct-action="close" data-pl-action="archiveProduct" data-pl-id="' + esc(r.id) + '">Archive</button>' : '') + '</div>';
      box.querySelector('.pct-dbody').scrollTop = top;
    });
    if (PL().paintPhotos) PL().paintPhotos(box).catch(() => { /* the drawing stays */ });
  }

  const dl = (rows) => '<dl class="pct-dl">' + rows.filter((x) => x[1]).map((x) => '<div><dt>' + esc(x[0]) + '</dt><dd>' + x[1] + '</dd></div>').join('') + '</dl>';
  const copyable = (n) => esc(n) + ' ' + btn('pct-copy', 'copy', n, glyph('copy'), { attr: ' aria-label="' + esc('Copy ' + n) + '"' });
  function packText(l) {
    if (l.packState === 'needs') return 'Not set';
    if (l.packState === 'changed') return 'Set for another unit. Set it again';
    const p = l.pack;
    if (p.basis === 'same_unit' && p.num === p.den) return 'Sold by the ' + unitWord(p.catalogUnit);
    return '1 ' + unitWord(p.purchaseUnit) + ' = ' + (p.num === 1 && p.den > 1 ? '1/' + p.den + ' ' + unitWord(p.catalogUnit) : LG().ratioText(p) + ' ' + unitWord(p.catalogUnit, p.num !== p.den)) + (l.packConfirmed || p.basis === 'same_unit' ? '' : ' (not confirmed)');
  }
  function lineBlock(r, l) {
    const per = unitPrice(r, l), last = l.lastPrice;
    return '<div class="pct-dline' + (isWin(r, l) && r.win.kind !== 'only' ? ' is-win' : '') + '"><div class="pct-l1"><h3 class="pct-sup">' + where(l) + '</h3>' + (l.priceMicros > 0 ? '<span class="pct-price">' + esc(statedText(l)) + '</span>' : '<span class="pct-noprice">' + esc(l.fresh.label) + '</span>') + '</div>' +
      '<div class="pct-l3">' + (l.priceMicros > 0 ? pill(l) : '') + '<span class="pct-day">' + esc(checkedText(l)) + '</span>' + move(l.change) + winBadge(r, l) + (per ? '<span class="pct-per">' + esc(per) + '</span>' : '') + '</div>' +
      (l.why && l.why !== 'no_price' ? '<p class="pct-why">' + esc(CL().WHY_NOT[l.why]) + '</p>' : '') +
      (last ? '<p class="pct-why">Previous price ' + esc(statedText(last)) + ', checked ' + esc(dayText(last.day)) + '. Not used to pick the lowest.</p>' : '') +
      (l.recheck ? '<p class="pct-why is-flag">Flagged for recheck ' + esc(dayText(l.recheck.day)) + (l.recheck.reason ? ': ' + esc(l.recheck.reason) : '') + '</p>' : '') +
      dl([['Item number', l.sku ? copyable(l.sku) : 'None recorded'], ['Other numbers', l.altIds.map(copyable).join('<br>')], ['Their name', l.title && l.title !== r.name ? esc(l.title) : ''], ['Color', esc(l.color)], ['Pack size', esc(packText(l))],
        ['Sales tax', l.priceMicros > 0 ? (l.taxIncluded ? 'Included' : 'Not included') : ''], ['Stock', esc(STOCK[l.stock] || STOCK.unknown) + (l.discontinued ? '. Discontinued' : '')], ['Match', esc(MATCH[l.match] || '')], ['Source', esc(SOURCES[l.source] || l.source)],
        ['Last paid', l.lastPaid && l.source !== 'paid' ? esc(statedText(l.lastPaid) + ', ' + dayText(l.lastPaid.day)) : ''], ['Note', esc(l.note)]]) +
      (admin() ? btn('pct-link', 'moveForm', l.offerId, 'Belongs to another product?', { at: l.key }) : '') + (D.form && D.form.key === l.key ? moveForm(r, l) : '') + '</div>';
  }
  /** Put an item under another product: how a wrong match is split, and how two copies of a product become one. */
  function moveForm(r, l) {
    const targets = S.rows.filter((x) => x.id !== r.id).sort((a, b) => a.name.localeCompare(b.name)), n = r.lines.map((x) => x.offerId).filter((x, i, a) => a.indexOf(x) === i).length;
    return '<form class="pct-form" data-pct-form="move" data-pct-id="' + esc(l.offerId) + '" novalidate><label>Which product is it?<input name="to" list="pctTargets" autocomplete="off" placeholder="Start typing the name" data-pct-key="moveTo"></label><datalist id="pctTargets">' + targets.map((t) => '<option value="' + esc(t.name + (t.brand && t.brand !== 'N/A' ? ' (' + t.brand + ')' : '')) + '"></option>').join('') + '</datalist>' +
      '<label>Is it the same item?<select name="match"><option value="exact">Yes, the same item</option><option value="equivalent">No, but equivalent: compare the prices</option><option value="comparable">Only similar: show it, do not compare</option></select></label>' +
      (n > 1 ? '<label class="pct-opt"><input type="checkbox" name="all"><span class="pct-optl">Move all ' + n + ' items here, so the two products become one</span></label>' : '') +
      (D.error ? '<p class="pct-error" role="alert">' + esc(D.error) + '</p>' : '') + '<div class="pct-formfoot"><button type="submit" class="pct-btn"' + (D.busy ? ' disabled' : '') + '>Move it</button>' + btn('pct-quiet', 'cancelForm', null, 'Cancel') + '</div></form>';
  }
  function supplierTab(r) {
    const have = r.suppliers, missing = S.accounts.filter((a) => a && a.active !== false && have.indexOf(a.supplierId || a.id) === -1);
    const w1 = r.win.kind === 'lowest' && r.win.saves > 0 ? '<p class="pct-sum"><strong>' + esc((r.lines.find((l) => isWin(r, l)) || {}).supplier) + '</strong> is ' + esc(LG().tenthsText(r.win.saves)) + ' under the next price, per ' + esc(unitWord(r.unit)) + '.</p>' : '';
    return w1 + (r.win.needsTax ? '<p class="pct-why">Some of these prices have sales tax in them and some do not. Set your purchase tax rate in Company Settings, Supplier Price Compare, to compare them.</p>' : '') +
      (r.review.length ? '<p class="pct-why pct-clean">Needs cleanup: ' + esc(r.review.map((k) => REVIEW[k]).filter(Boolean).join(', ')) + '.</p>' : '') +
      (r.lines.length ? r.lines.map((l) => lineBlock(r, l)).join('') : '<p class="pct-none">No supplier prices yet. Add one with the button below.</p>') +
      (missing.length ? '<div class="pct-dline"><h3 class="pct-sup">Not recorded</h3><p class="pct-why">' + esc(missing.map((a) => a.label || a.supplierId || a.id).join(', ')) + '. That means no price here yet, not that they don\'t carry it.</p></div>' : '');
  }
  function specsTab(r) {
    const c = r.coverage || {};
    return dl([['Category', esc(r.categoryLabel)], ['Brand', r.brand && r.brand !== 'N/A' ? esc(r.brand) : ''], ['Priced per', r.unit ? esc(unitWord(r.unit)) : 'Not set'], ['Coverage', esc(coverageText(r))], ['Also stated as', c.text && c.text !== coverageText(r) ? esc(c.text) : ''], ['Sizes', esc(r.sizes.join(', '))],
      ['Colors', esc(r.colors.join(', '))], ['Your item number', r.ownSku ? copyable(r.ownSku) : ''], ['Barcodes', r.barcodes.map(copyable).join('<br>')], ['Warranty as listed', esc(r.warranty)], ['Also called', esc(r.aliases.join(', '))], ['Description', esc(r.description)]]) +
      (r.library ? '' : '<p class="pct-why">This product came from a supplier file. It is not in your own Product Library, so it has no sell price.</p>');
  }
  function historyTab(r) {
    if (!r.lines.length) return '<p class="pct-none">No prices recorded yet.</p>';
    if (!D.history && D.error) return '<p class="pct-none" role="alert">' + esc(D.error) + '</p>';
    if (!D.history) { const mine = D; loadHistory(r).catch(() => { if (D === mine) { D.error = 'The history did not load. Close this and open it again.'; paintDrawer(); } }); return '<p class="pct-none">Loading the history…</p>'; }
    if (!D.history.length) return '<p class="pct-none">No prices recorded yet.</p>';
    const from = (h) => esc(SOURCES[h.source] || h.source) + (h.voided ? ' <span class="pct-pill is-stale">Voided</span>' : '');
    return '<div class="pct-tablewrap"><table class="pct-table is-history"><thead><tr><th scope="col">Date</th><th scope="col">Supplier</th><th scope="col">Price</th><th scope="col" class="pct-cwide">From</th></tr></thead><tbody>' +
      D.history.map((h) => '<tr' + (h.voided ? ' class="is-void"' : '') + '><td>' + esc(dayText(h.day)) + '</td><td>' + esc(h.supplier) + (h.branch ? '<span class="pct-per">' + esc(h.branch) + '</span>' : '') + '</td><td>' + (h.priceMicros > 0 ? '<span class="pct-price">' + esc(statedText(h)) + '</span>' : '<span class="pct-noprice">' + esc(CL().NO_PRICE[h.status] || CL().NO_PRICE.none) + '</span>') + '<span class="pct-per pct-cnarrow">' + from(h) + '</span></td><td class="pct-cwide">' + from(h) + '</td></tr>').join('') + '</tbody></table></div>';
  }
  async function loadHistory(r) {
    const mine = D, ids = r.lines.map((l) => l.offerId).filter((x, i, a) => a.indexOf(x) === i);
    const all = await Promise.all(ids.map((id) => PL().history(id)));
    if (D !== mine) return;
    const branchOf = (sup, id) => { const a = S.accounts.find((x) => (x.supplierId || x.id) === sup), l = a && (a.locations || []).find((x) => x.id === id); return l ? l.label || l.id : id || ''; };
    D.history = [].concat.apply([], all.map((rows, i) => {
      const l = r.lines.find((x) => x.offerId === ids[i]);
      return rows.map((h) => ({ day: h.observedOn || CL().dayOf(h.observedAtMs), supplier: l.supplier, branch: branchOf(l.supplierId, h.locationId), priceMicros: h.priceMicros, per: h.per || 1, unit: h.statedUnit, status: h.priceStatus, source: h.kind, voided: h.voided === true }));
    })).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
    if (D.tab === 'history') paintDrawer();
  }
  function usedTab(r) {
    const cat = w.NBD_XACT_CATALOG, nameOf = (c) => { const it = cat && cat.find ? cat.find(c) : null; return it ? it.name : ''; };
    let tpl = [];
    try { tpl = w.JobTemplates && w.JobTemplates.list ? w.JobTemplates.list().filter((t) => t && !t.archived && (t.items || []).some((i) => i && r.codes.indexOf(i.code) !== -1)) : []; } catch (_) { /* templates did not load: say nothing about them */ }
    if (!r.codes.length) return '<p class="pct-none">No estimate line uses this product' + (r.library ? '. Link one under Prices, pack sizes and photo, Estimate codes' : ' yet') + '.</p>';
    return '<h3 class="pct-h3">Estimate lines</h3><ul class="pct-ul">' + r.codes.map((c) => '<li><strong>' + esc(c) + '</strong> ' + esc(nameOf(c)) + '</li>').join('') + '</ul>' +
      '<h3 class="pct-h3">Job templates</h3>' + (tpl.length ? '<ul class="pct-ul">' + tpl.map((t) => '<li>' + esc(t.name) + '</li>').join('') + '</ul>' : '<p class="pct-none">None use it.</p>');
  }

  // ---- what people do ----
  const pick = (facet, value, on) => {
    const now = (S.sel[facet] || []).filter((v) => v !== value);
    if (on) now.push(value);
    if (now.length) S.sel[facet] = now; else delete S.sel[facet];
    if ((S.sel.supplier || []).length < 2) S.allSuppliers = false;
    S.shown = PAGE;
  };
  const toTop = () => { const el = document.getElementById('pctRoot'), box = el && el.closest('.view-scroll'), top = el && el.querySelector('.pct-pills'); if (box && top && box.scrollTop > top.offsetTop + el.offsetTop) box.scrollTop = el.offsetTop; };
  const actions = {
    open: openDrawer,
    close: closeDrawer,
    tab(id) { D.tab = id; D.error = ''; paintDrawer(); const el = document.getElementById('pctTab_' + id); if (el) el.focus(); },
    sheet() { S.sheet = !S.sheet; redraw(); const el = S.sheet ? document.querySelector('#pctSide .pct-icobtn') : document.querySelector('.pct-filterbtn'); if (el) el.focus(); },
    facet(id, el) { S.open[id] = el.getAttribute('aria-expanded') !== 'true'; redraw(); },
    moreFacet(id) { S.more[id] = true; redraw(); },
    unpick(id) { const i = id.indexOf(':'); pick(id.slice(0, i), id.slice(i + 1), false); redraw(); },
    pill(id) { delete S.sel.supplier; delete S.sel.branch; if (id) { const i = id.indexOf(':'); pick(id.slice(0, i), id.slice(i + 1), true); } S.allSuppliers = false; S.shown = PAGE; redraw(); toTop(); },
    list(id) { S.sel = id ? { mine: [id] } : {}; S.allSuppliers = false; S.shown = PAGE; redraw(); toTop(); },
    clearFilters() { S.sel = {}; S.allSuppliers = false; S.shown = PAGE; redraw(); },
    clearAll() { S.q = ''; const b = document.getElementById('pctSearch'); if (b) b.value = ''; actions.clearFilters(); },
    more() { S.shown += PAGE; redraw(); },
    pref(id) { const i = id.indexOf(':'); const patch = {}; patch[id.slice(0, i)] = id.slice(i + 1); savePrefs(patch); redraw(); },
    look() { savePrefs({ look: P.look === 'catalog' ? 'company' : 'catalog' }); redraw(); },
    classic() { savePrefs({ classic: true }); closeDrawer(); repaintLibrary(); },
    modern() { savePrefs({ classic: false }); repaintLibrary(); },
    favorite(id) {
      const ids = favoriteIds().filter((x) => x !== id), on = ids.length === favoriteIds().length, all = Object.assign({}, P.favorites);
      all[companyKey()] = (on ? ids.concat([id]) : ids).slice(-MAX_FAVORITES);
      savePrefs({ favorites: all });
      const r = S.rows.find((x) => x.id === id);
      if (r) r.favorite = on;
      redraw();
    },
    async recheck(id, el) {
      const r = S.rows.find((x) => x.id === id);
      if (!r || el.disabled) return;
      const on = !r.recheck, ids = r.lines.map((l) => l.offerId).filter((x, i, a) => a.indexOf(x) === i).slice(0, 20);
      el.disabled = true;
      const out = await PL().flagRecheck(ids, on);
      el.disabled = false;
      if (!out.ok) { toast(out.message, 'error'); return; }
      toast(on ? 'Flagged. The flag comes off when a newer price is checked.' : 'Flag taken off.', 'success');
      await reload();
    },
    async copy(n) {
      try { await w.navigator.clipboard.writeText(n); toast('Copied ' + n, 'success'); }
      catch (_) { toast('Your browser did not allow the copy. The number is ' + n + '.', 'error'); }
    },
    moveForm(id, el) { D.form = { offerId: id, key: el.getAttribute('data-pct-key').split(':').slice(2).join(':') }; D.error = ''; paintDrawer(); const i = document.querySelector('#pctOverlay .pct-form input'); if (i) i.focus(); },
    cancelForm() { D.form = null; paintDrawer(); },
  };
  async function submitMove(form) {
    if (!D || D.busy) return;
    const fd = new FormData(form), typed = String(fd.get('to') || '').trim().toLowerCase(), mine = D, fail = (m) => { if (D === mine) { D.busy = false; D.error = m; paintDrawer(); } };
    const hits = S.rows.filter((x) => x.id !== mine.id && [x.name, x.name + ' (' + x.brand + ')'].some((n) => n.toLowerCase() === typed));
    if (hits.length !== 1) return fail(hits.length ? 'Two products have that name. Pick the one with the brand after it.' : 'Pick a product from the list.');
    const ids = fd.get('all') ? mine.row.lines.map((l) => l.offerId).filter((x, i, a) => a.indexOf(x) === i) : [form.dataset.pctId];
    D.busy = true;
    for (const id of ids) {
      const r = await PL().linkOffer(id, hits[0].id, String(fd.get('match')));
      if (!r.ok) { await reload(); return fail(r.message); }
    }
    if (D !== mine) return;
    D.busy = false; D.form = null; D.history = null;
    toast('Moved to ' + hits[0].name + '. Check its pack size there.', 'success');
    await reload();
  }
  async function reload() { S.loading = false; await load(true); }
  // A price, pack size or import saved anywhere in the CRM: read again once its sheet is closed.
  let later = null;
  function changedLater() {
    clearTimeout(later);
    later = setTimeout(() => {
      S.at = 0;
      if (!document.getElementById('pctRoot')) return;
      if (document.querySelector('.prl-bg')) { changedLater(); return; }
      if (D) D.history = null;
      load(true).catch((e) => { S.loading = false; console.error('[product-catalog] reload failed:', e); });
    }, 900);
  }

  let typing = null;
  function searched(v) {
    clearTimeout(typing);
    typing = setTimeout(() => { S.q = v; S.shown = PAGE; redraw(); }, 120);
  }
  const drawerOnTop = () => D && !document.querySelector('.prl-bg');
  const shows = () => !!document.getElementById('pctRoot') && document.getElementById('pctRoot').offsetParent !== null;
  document.addEventListener('click', (ev) => {
    const t = ev.target.closest && ev.target.closest('[data-pct-action]');
    if (t) {
      const fn = actions[t.getAttribute('data-pct-action')];
      if (fn) Promise.resolve().then(() => fn(t.getAttribute('data-pct-id'), t)).catch((e) => console.error('[product-catalog] ' + t.getAttribute('data-pct-action') + ' failed:', e));
    } else if (ev.target && ev.target.id === 'pctOverlay') closeDrawer();
  });
  document.addEventListener('input', (ev) => { if (ev.target && ev.target.id === 'pctSearch') searched(ev.target.value); });
  document.addEventListener('change', (ev) => {
    const el = ev.target, what = el && el.getAttribute && el.getAttribute('data-pct-change');
    if (what === 'pick') { pick(el.getAttribute('data-pct-facet'), el.value, el.checked); redraw(); }
    else if (what === 'allSuppliers') { S.allSuppliers = el.checked; redraw(); }
    else if (what === 'sort') { savePrefs({ sort: el.value }); redraw(); }
  });
  document.addEventListener('submit', (ev) => {
    if (!ev.target || !ev.target.dataset || ev.target.dataset.pctForm !== 'move') return;
    ev.preventDefault();
    submitMove(ev.target).catch((e) => console.error('[product-catalog] move failed:', e));
  });
  // In the capture phase, so a store sheet over the drawer is still there to see: Escape closes one thing at a time.
  document.addEventListener('keydown', (ev) => {
    if (ev.target && ev.target.id === 'pctSearch' && ev.key === 'Enter') {
      ev.preventDefault();
      clearTimeout(typing);
      S.q = ev.target.value; S.shown = PAGE; redraw();
      const hit = CL().exactMatches(S.rows, S.q);
      if (hit.length === 1) openDrawer(hit[0].id);
      else ev.target.select();                 // ready for the next scan
      return;
    }
    if (drawerOnTop()) {
      if (ev.key === 'Escape') { closeDrawer(); return; }
      const tab = ev.target && ev.target.getAttribute && ev.target.getAttribute('role') === 'tab';
      if (tab && (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft')) {
        const list = tabsFor().map((t) => t[0]), i = list.indexOf(D.tab) + (ev.key === 'ArrowRight' ? 1 : -1);
        actions.tab(list[(i + list.length) % list.length]);
        return;
      }
      if (ev.key !== 'Tab') return;
      const box = document.querySelector('#pctOverlay .pct-drawer'), can = Array.prototype.filter.call(box.querySelectorAll('button, input, select, a[href]'), (x) => !x.disabled && x.tabIndex !== -1 && x.offsetParent !== null);
      const first = can[0], last = can[can.length - 1], at = document.activeElement;
      if (ev.shiftKey && (at === first || at === box || !box.contains(at))) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && (at === last || !box.contains(at))) { ev.preventDefault(); first.focus(); }
      return;
    }
    if (ev.key === 'Escape' && S.sheet) { actions.sheet(); return; }
    if (ev.key === '/' && shows() && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !document.querySelector('.modal-bg.open') && !/^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName) && !ev.target.isContentEditable) {
      ev.preventDefault();
      const b = document.getElementById('pctSearch');
      b.focus(); b.select();
    }
  }, true);
  w.addEventListener('nbd:prices-changed', changedLater);
  // item-photos-bulk.js can arrive after the bar was drawn: its "Add photos" button goes in then.
  w.addEventListener('nbd:item-photos-ready', redraw);

  w.NBDProductCatalog = { FLAG, available, active, html, open: openDrawer, close: closeDrawer };
  // This file can arrive after the Product Library drew its classic view.
  if (available()) repaintLibrary();
  w.addEventListener('nbd:flags-loaded', () => { const box = document.getElementById('productLibraryContainer'); if (box && active() !== !!box.querySelector('#pctRoot')) repaintLibrary(); });
})();
