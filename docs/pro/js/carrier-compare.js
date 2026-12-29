/**
 * carrier-compare.js: the owner's private look at a carrier's estimate beside ours (J-060, 2026-12-26).
 *
 * Joe: "Yes, build it", for the owner's eyes only. Opened from an insurance estimate on the customer page
 * (supplement-ui.js). The PDF is read on this device and never uploaded; only the lines and the paper's own
 * totals are kept, one set per customer, at companies/{companyId}/carrierScopes/{leadId}. firestore.rules lets
 * only the owner read or write it (not an admin, a manager or a rep), and nothing on the server reads it.
 *
 * It shows differences in work, quantity and price. It gives no reasons and writes nothing for a carrier or a
 * customer, so there is no print, export, copy or send here, and the page's print styles leave it out.
 * The reading and sorting is carrier-compare-logic.js. Guard: tests/carrier-compare-2026-12-26.test.js.
 */
(function () {
  'use strict';
  const W = window, D = document;
  if (W.NBDCarrierCompare) return;
  const LOGIC = '/pro/js/carrier-compare-logic.js?v=1', CSS = '/pro/css/carrier-compare.css?v=1';
  const MAX_MB = 25, MAX_PAGES = 80;

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const L = () => W.NBDCarrierLogic;
  const money = (c) => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const qtyText = (s) => (s.qty == null ? 'Different units' : s.qty.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + s.unit);
  const db = () => W._db || W.db;
  const uid = () => (W._user && W._user.uid) || (W.auth && W.auth.currentUser && W.auth.currentUser.uid) || '';

  let S = null;   // { est, leadId, cid, paper, moves, busy, err, lost }

  // ── Who may open it: the same test as the rule ──
  async function companyKey() {
    if (typeof W._resolveCompanyKey === 'function') return (await W._resolveCompanyKey()) || '';
    return (W._userClaims && W._userClaims.companyId) || uid();
  }
  async function isOwner(cid) {
    if (!uid() || String((W._userClaims || {}).role || '').toLowerCase() === 'viewer') return false;
    let named = '';
    try { const s = await W.getDoc(W.doc(db(), 'companies', cid)); named = s && s.exists() ? String((s.data() || {}).ownerId || '') : ''; } catch (e) { /* no company doc */ }
    return (named || cid) === uid();
  }
  const ref = () => W.doc(db(), 'companies', S.cid, 'carrierScopes', S.leadId);

  async function save() {
    const p = S.paper;
    await W.setDoc(ref(), {
      leadId: S.leadId, lines: p.lines.map((l) => JSON.parse(JSON.stringify(l))), totals: JSON.parse(JSON.stringify(p.totals)), skipped: p.skipped || 0,
      moves: S.moves, updatedAt: W.serverTimestamp(), updatedBy: uid(),
    });
  }

  // ── Reading a PDF on this device ──
  async function pdfText(file) {
    if (file.size > MAX_MB * 1048576) throw new Error('That file is over ' + MAX_MB + ' MB. Try a smaller copy.');
    const lib = await import('/assets/vendor/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.mjs';
    let pdf;
    try { pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise; }
    catch (e) { throw new Error(e && e.name === 'PasswordException' ? 'That PDF has a password on it. Save a copy without one and try again.' : 'That file did not open as a PDF.'); }
    const out = [];
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) out.push(rowsOf((await (await pdf.getPage(n)).getTextContent()).items));
    if (typeof pdf.destroy === 'function') pdf.destroy();
    const text = out.join('\n');
    if (text.replace(/\s/g, '').length < 40) throw new Error('That PDF is a picture, so there are no words in it to read. Paste the text, or add the lines by hand.');
    return text;
  }
  /** pdf.js hands back pieces of text with a place on the page: pieces at one height are one row, left to right. */
  function rowsOf(items) {
    const rows = [];
    items.forEach((i) => {
      if (!i || typeof i.str !== 'string' || !i.str.trim()) return;
      const x = i.transform[4], y = i.transform[5];
      const row = rows.find((r) => Math.abs(r.y - y) < 3);
      if (row) row.bits.push({ x, s: i.str }); else rows.push({ y, bits: [{ x, s: i.str }] });
    });
    return rows.sort((a, b) => b.y - a.y).map((r) => r.bits.sort((a, b) => a.x - b.x).map((b) => b.s).join(' ')).join('\n');
  }

  // ── Our side, with the owner's own sorting put back ──
  const keyOf = (l) => (l.code + '|' + l.desc).slice(0, 300);
  function ours() {
    const o = L().oursFrom(S.est);
    o.lines.forEach((l) => { const m = S.moves.find((x) => x.key === keyOf(l)); if (m && L().isKind(m.kind)) l.kind = m.kind; });
    return o;
  }

  // ── Words ──
  const more = (n, unit) => Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + unit + (n > 0 ? ' more on yours' : ' less on yours');
  function diffText(r) {
    if (r.where !== 'both') return '';
    const out = [];
    if (r.qtyDiff == null) out.push('Counted in different units');
    else if (r.qtyDiff) out.push(more(r.qtyDiff, r.ours.unit));
    if (r.baseDiff) out.push(money(Math.abs(r.baseDiff)) + (r.baseDiff > 0 ? ' higher on yours' : ' lower on yours'));
    return out.join('. ') || 'Same quantity and price';
  }
  const kindPick = (l, who) => '<label class="cc-lab">Kind of work<select class="cc-f" data-cc-kind="' + who + '" data-i="' + l.i + '">'
    + L().KINDS.map((k) => '<option value="' + k[0] + '"' + (k[0] === l.kind ? ' selected' : '') + '>' + esc(k[1]) + '</option>').join('') + '</select></label>';
  function lineHtml(l, who) {
    const each = l.base == null ? 'No price' : money(l.base);
    return '<div class="cc-line"><div>' + (who === 'theirs' ? 'Carrier: ' : 'Yours: ') + esc(l.desc) + '<br><span class="cc-m">' + esc(l.qty.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + l.unit) + ', ' + each
      + (l.felt ? '. This line says felt is in its price.' : '') + '</span></div>' + kindPick(l, who)
      + (who === 'theirs' && l.base == null ? '<div class="cc-fields"><p class="cc-warn cc-wide">I could not read this price. Type it from the paper.</p><label class="cc-lab">Price for one ' + esc(l.unit) + '<input class="cc-f" inputmode="decimal" data-cc-each="' + l.i + '"></label><button type="button" class="cc-btn" data-cc="price" data-i="' + l.i + '">Save price</button></div>' : '')
      + (who === 'theirs' ? '<div class="cc-wide"><button type="button" class="cc-btn" data-cc="drop" data-i="' + l.i + '" aria-label="Remove ' + esc(l.desc) + '">Remove this line</button></div>' : '') + '</div>';
  }
  function rowHtml(r) {
    const cell = (s, none) => (s ? esc(qtyText(s)) + '<br>' + (s.base == null ? '<span class="cc-m">No price</span>' : money(s.base)) : '<span class="cc-m">' + none + '</span>');
    const d = diffText(r);
    return '<section class="cc-row"><div><div class="cc-name">' + esc(r.label) + '</div>' + (d ? '<p class="cc-m">' + esc(d) + '</p>' : '') + '</div>'
      + '<dl class="cc-two"><div><dt>Yours</dt><dd>' + cell(r.ours, 'Not on it') + '</dd></div><div><dt>Carrier</dt><dd>' + cell(r.theirs, 'Not on it') + '</dd></div></dl>'
      + '<details' + (r.kind === 'other' || (r.theirs && r.theirs.base == null) ? ' open' : '') + '><summary>See the lines</summary>' + (r.ours ? r.ours.lines.map((l) => lineHtml(l, 'ours')).join('') : '') + (r.theirs ? r.theirs.lines.map((l) => lineHtml(l, 'theirs')).join('') : '') + '</details></section>';
  }
  const block = (title, rows) => (rows.length ? '<h3>' + title + ' (' + rows.length + ')</h3>' + rows.map(rowHtml).join('') : '');

  function totalsHtml(c, o) {
    const a = c.totals.ours, b = c.totals.theirs;
    const v = (n) => (n == null ? '<span class="cc-m">Not shown</span>' : money(n));
    const row = (name, x, y) => '<section class="cc-row"><div class="cc-name">' + name + '</div><dl class="cc-two"><div><dt>Yours</dt><dd>' + x + '</dd></div><div><dt>Carrier</dt><dd>' + y + '</dd></div></dl></section>';
    return '<h3>Totals</h3>' + row('Lines, before overhead, profit and tax', v(a.base), v(b.base))
      + row('Overhead and profit', o.opInPrices ? '<span class="cc-m">Already in your line prices</span>' : v(a.op), v(b.op)) + row('Tax', v(a.tax), v(b.tax))
      + (a.rounding ? row('Rounding or minimum charge', v(a.rounding), '<span class="cc-m">None</span>') : '')
      + row('Total', v(a.total), v(b.total))
      + (b.depreciation != null ? row('Depreciation', '<span class="cc-m">None</span>', v(b.depreciation)) : '');
  }

  const readCard = (again) => '<div class="cc-acts"><input type="file" class="cc-file" id="ccFile" accept="application/pdf,.pdf"><button type="button" class="cc-btn cc-main" data-cc="pick">' + (again ? 'Read another PDF' : 'Choose the carrier’s PDF') + '</button></div>'
    + '<details><summary>Paste the text instead</summary><label class="cc-lab">Text from the carrier’s estimate<textarea class="cc-f" id="ccPaste"></textarea></label><div class="cc-acts"><button type="button" class="cc-btn" data-cc="paste">Read this text</button></div></details>'
    + '<details><summary>Add a line by hand</summary><div class="cc-fields"><label class="cc-lab">What it says<input class="cc-f" id="ccDesc" maxlength="200"></label><label class="cc-lab">Quantity<input class="cc-f" id="ccQty" inputmode="decimal"></label>'
    + '<label class="cc-lab">Unit<select class="cc-f" id="ccUnit">' + ['SQ', 'LF', 'SF', 'EA', 'SHT', 'HR', 'JOB'].map((u) => '<option>' + u + '</option>').join('') + '</select></label><label class="cc-lab">Price for one<input class="cc-f" id="ccEach" inputmode="decimal"></label><button type="button" class="cc-btn" data-cc="add">Add line</button></div></details>';

  function readNote(p) {
    const n = p.lines.length + (p.lines.length === 1 ? ' line' : ' lines');
    if (p.adds) return '<p>' + n + ' read. They add up to the total on the carrier’s paper.</p>';
    if (p.off == null) return '<p class="cc-warn">' + n + ' read. I found no line total on the paper to check them against, so look them over.</p>';
    return '<p class="cc-warn">' + n + ' read. They come to ' + money(Math.abs(p.off)) + (p.off > 0 ? ' less' : ' more') + ' than the total on the carrier’s paper, so a line may be missing or read twice.</p>';
  }

  function body() {
    if (S.busy) return '<p role="status">' + esc(S.busy) + '</p>';
    // Not read back means not known: adding one now could write over what is saved.
    if (S.lost) return '<p class="cc-err" role="alert">What you saved for this customer did not load. Close this and open it again.</p>';
    const err = '<p class="cc-err" role="alert">' + esc(S.err || '') + '</p>';
    if (!S.paper || !S.paper.lines.length) return err + '<p>Choose the carrier’s estimate for this customer. It is read on this device, and the file is not uploaded or kept. Only its lines and totals are saved, for you.</p>' + readCard(false);
    const o = ours(), c = L().compare(o, S.paper), is = (f) => c.rows.filter(f);
    return err + readNote(S.paper)
      + (S.paper.skipped ? '<p class="cc-warn">' + S.paper.skipped + ' more lines were left out. This holds ' + L().MAX_LINES + '.</p>' : '')
      + (c.unread ? '<p class="cc-warn">' + (c.unread === 1 ? '1 price' : c.unread + ' prices') + ' could not be read. Open the lines below and type it in.</p>' : '')
      + (o.perSq ? '<p class="cc-warn">Your estimate is priced by the square, so its lines have no prices of their own. Only quantities are compared.</p>' : '')
      + '<p class="cc-m">Line prices are before overhead, profit and tax. Your quantities can include waste.</p>'
      + block('On yours, not on the carrier’s', is((r) => r.where === 'ours')) + block('On both, and different', is((r) => r.where === 'both' && !r.same))
      + block('On the carrier’s, not on yours', is((r) => r.where === 'theirs')) + block('Not sorted yet', is((r) => r.where === 'other'))
      + block('On both, and the same', is((r) => r.where === 'both' && r.same)) + totalsHtml(c, o)
      + '<h3>Change the carrier’s estimate</h3>' + readCard(true) + '<div class="cc-acts"><button type="button" class="cc-btn" data-cc="clear">Delete the carrier’s lines</button></div>';
  }

  let dlg = null;
  function paint() {
    if (!dlg || !S) return;
    const top = dlg.scrollTop;
    const openAt = Array.from(dlg.querySelectorAll('.cc-row')).filter((r) => r.querySelector('details[open]')).map((r) => r.querySelector('.cc-name').textContent);
    dlg.innerHTML = '<div class="cc-in"><div class="cc-head"><div><h2 id="ccTitle">Your estimate beside the carrier’s</h2><p class="cc-m">Only you can see this. It lists differences and nothing else.</p></div><button type="button" class="cc-x" data-cc="close" aria-label="Close">✕</button></div>' + body() + '</div>';
    dlg.querySelectorAll('.cc-row').forEach((r) => { const d = r.querySelector('details'); if (d && openAt.includes(r.querySelector('.cc-name').textContent)) d.open = true; });
    dlg.scrollTop = top;
  }

  const val = (id) => String((D.getElementById(id) || {}).value || '').trim();
  /** '1,250.50' as a number, or null. */
  function figure(v) { const s = String(v).replace(/[$,\s]/g, ''); return /^\d+(\.\d+)?$/.test(s) && Number(s) < 1e7 ? Number(s) : null; }
  const priced = (l, each) => { const c = Math.round(each * 100), base = Math.round(l.qty * each * 100); return Object.assign(l, { each: c, base, tax: 0, op: 0, total: base, typed: true, check: false }); };
  const reprove = () => Object.assign(S.paper, L().proof(S.paper.lines, S.paper.totals));

  /** Run one step, keep it, and say so when it did not save. */
  async function step(fn, saying) {
    if (!S || S.busy) return;
    const me = S;
    S.err = ''; S.busy = saying || ''; if (saying) paint();
    try { await fn(); } catch (e) { me.err = (e && e.message) || 'That did not work. Try again.'; }
    me.busy = '';
    if (S === me) paint();
  }
  const keep = async () => { try { await save(); } catch (e) { throw new Error('This is on your screen but was not saved. Check your connection and try again.'); } };
  async function take(text) {
    const p = L().readText(text);
    if (!p.lines.length) throw new Error('I found no priced lines in that. Paste the text, or add the lines by hand.');
    S.paper = p;
    await keep();
  }

  async function onClick(e) {
    if (e.target === dlg) { dlg.close(); return; }
    const b = e.target.closest('[data-cc]');
    if (!b) return;
    const act = b.dataset.cc, i = Number(b.dataset.i);
    if (act === 'close') dlg.close();
    else if (act === 'pick') D.getElementById('ccFile').click();
    else if (act === 'paste') { const t = val('ccPaste'); await step(async () => { if (!t) throw new Error('Paste the text first.'); await take(t); }); }
    else if (act === 'price') {
      const f = dlg.querySelector('[data-cc-each="' + i + '"]'), n = figure(f && f.value);
      await step(async () => { if (n == null) throw new Error('Type the price for one, like 62.15.'); priced(S.paper.lines[i], n); reprove(); await keep(); });
    } else if (act === 'add') {
      const desc = val('ccDesc'), q = figure(val('ccQty')), n = figure(val('ccEach')), unit = val('ccUnit');
      await step(async () => {
        if (!desc || !(q > 0) || n == null) throw new Error('Type what the line says, its quantity and the price for one.');
        if (!S.paper) S.paper = { lines: [], totals: {}, skipped: 0 };
        if (S.paper.lines.length >= L().MAX_LINES) throw new Error('This holds ' + L().MAX_LINES + ' lines.');
        S.paper.lines.push(priced({ desc: desc.slice(0, 200), qty: q, unit, kind: L().kindOf(desc) }, n)); reprove(); await keep();
      });
    } else if (act === 'drop') await step(async () => { S.paper.lines.splice(i, 1); reprove(); await keep(); });
    else if (act === 'clear') {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to delete them'; return; }
      await step(async () => { await W.deleteDoc(ref()); S.paper = null; S.moves = []; });
    }
  }
  async function onChange(e) {
    const t = e.target;
    if (t.id === 'ccFile') { const f = t.files && t.files[0]; if (f) await step(async () => take(await pdfText(f)), 'Reading the PDF…'); return; }
    if (!t.dataset || !t.dataset.ccKind) return;
    const i = Number(t.dataset.i), kind = t.value;
    await step(async () => {
      if (!L().isKind(kind)) return;
      if (t.dataset.ccKind === 'theirs') S.paper.lines[i].kind = kind;
      else { const key = keyOf(L().oursFrom(S.est).lines[i]); S.moves = S.moves.filter((m) => m.key !== key).concat([{ key, kind }]).slice(-200); }
      await keep();
    });
  }

  function mount() {
    if (dlg) return;
    dlg = D.createElement('dialog');
    dlg.className = 'cc-dialog';
    dlg.setAttribute('aria-labelledby', 'ccTitle');
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('change', onChange);
    // Nothing of it stays on the page once it is closed.
    dlg.addEventListener('close', () => { S = null; dlg.remove(); dlg = null; });
    D.body.appendChild(dlg);
  }

  async function open(est) {
    const toast = (m) => { if (typeof W.showToast === 'function') W.showToast(m, 'error'); };
    const leadId = String((est && est.leadId) || W._customerId || '');
    if (!est || !leadId) { toast('Save this estimate on a customer first.'); return; }
    if (W.ScriptLoader) await Promise.all([W.ScriptLoader.load(CSS), W.ScriptLoader.load(LOGIC)]);
    if (!L()) { toast('That did not load. Check your connection and tap again.'); return; }
    const cid = await companyKey();
    if (!cid || !(await isOwner(cid))) { toast('Only the company owner can open this.'); return; }
    mount();
    S = { est, leadId, cid, paper: null, moves: [], busy: 'Opening…', err: '' };
    const me = S;
    if (!dlg.open) dlg.showModal();
    paint();
    try {
      const snap = await W.getDoc(ref());
      if (S !== me) return;
      if (snap && snap.exists()) {
        const d = snap.data() || {};
        S.paper = { lines: Array.isArray(d.lines) ? d.lines : [], totals: d.totals || {}, skipped: Number(d.skipped) || 0 };
        S.moves = Array.isArray(d.moves) ? d.moves : [];
        reprove();
      }
    } catch (e) { me.lost = true; }
    me.busy = '';
    if (S === me) paint();
  }

  W.NBDCarrierCompare = { open, rowsOf, isOwner };
})();
