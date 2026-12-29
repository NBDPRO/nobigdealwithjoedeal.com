/**
 * carrier-compare.js: the owner's private look at a carrier's estimate beside ours (J-060, 2026-12-26).
 *
 * Joe: "Yes, build it", for the owner's eyes only. Opened from an insurance estimate on the customer page
 * (supplement-ui.js). The PDF is read on this device and never uploaded, unless the owner presses "Read the picture
 * with AI" on a scan (below); only the lines and the paper's own totals are kept, for each customer, at
 * companies/{companyId}/carrierScopes/{leadId}. firestore.rules lets only the owner read or write it (not an admin,
 * a manager or a rep), and nothing on the server reads it.
 *
 * 2026-12-29: the first paper read stays. The customer's own document is the FIRST SCOPE; each later paper is a
 * document of its own under /revisions (r0 to r7: the newest eight, the oldest of them written over first). The rules
 * refuse any write that alters the first scope's lines unless it counts `firstRev` up by one, which only a correction
 * made on purpose does (typing in, removing or adding a line, or "Replace the first scope"). How a line is sorted is
 * kept beside the lines (`sorts`), so sorting never touches them. A record from before this day is one paper, and it
 * is the first scope as it stands.
 *
 * Flag carrierScopeCheck (off) adds two things: "Worth a look", roofing work on our estimate or our measurements that
 * the paper does not name; and the AI reader for a scanned PDF. That one draws the pages on this device and hands
 * the pictures to carrierPageRead (functions/carrier-page-read.js), which keeps no copy. Its lines go through the same
 * arithmetic as text and wait on screen for the owner to check: nothing is saved until Save is pressed.
 *
 * It shows differences in work, quantity and price. It gives no reasons and writes nothing for a carrier or a
 * customer, so there is no print, export, copy or send here, and the page's print styles leave it out.
 * The reading and sorting is carrier-compare-logic.js.
 * Guards: tests/carrier-compare-2026-12-26.test.js, tests/carrier-first-scope-2026-12-29.test.js.
 */
(function () {
  'use strict';
  const W = window, D = document;
  if (W.NBDCarrierCompare) return;
  const LOGIC = '/pro/js/carrier-compare-logic.js?v=2', CSS = '/pro/css/carrier-compare.css?v=2';
  const MAX_MB = 25, MAX_PAGES = 80;
  const SLOTS = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'];       // later papers kept (firestore.rules allows no others)
  const AI_PAGES = 12, AI_EDGE = 1568, AI_CHARS = 2600000;              // pages, longest side in pixels, one page's data URL

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const L = () => W.NBDCarrierLogic;
  const money = (c) => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const qtyText = (s) => (s.qty == null ? (s.lines.some((l) => l.qty == null) ? 'Not read' : 'Different units') : s.qty.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + s.unit);
  const db = () => W._db || W.db;
  const uid = () => (W._user && W._user.uid) || (W.auth && W.auth.currentUser && W.auth.currentUser.uid) || '';

  const flagOn = () => !!(W.NBDFlags && typeof W.NBDFlags.enabled === 'function' && W.NBDFlags.enabled('carrierScopeCheck'));
  const ms = (t) => (t == null ? 0 : typeof t.toMillis === 'function' ? t.toMillis() : new Date(t).getTime() || 0);
  const day = (t) => (ms(t) ? new Date(ms(t)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'on an unknown day');

  // papers[0] is the first scope, the rest are later papers, oldest first. `at` is the one on screen. `draft` is read
  // and not saved. `picture` is a scan waiting for the owner to press the AI button.
  let S = null;   // { est, leadId, cid, papers, at, moves, sorts, draft, picture, replacing, note, busy, err, lost }
  const shown = () => S.papers[S.at] || null;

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
  // The session is passed in where a wait comes first: closing the screen meanwhile must not lose a save.
  const ref = (s) => W.doc(db(), 'companies', s.cid, 'carrierScopes', s.leadId);

  const later = (s, id) => W.doc(db(), 'companies', s.cid, 'carrierScopes', s.leadId, 'revisions', id);

  // ── Keeping it ──
  const stamp = () => ({ updatedAt: W.serverTimestamp(), updatedBy: uid() });
  const plain = (p) => ({ lines: JSON.parse(JSON.stringify(p.lines)), totals: JSON.parse(JSON.stringify(p.totals || {})), skipped: p.skipped || 0 });
  /** A record from before 2026-12-29 has no day it was read: the day it was last saved is kept as that, before a save moves it. */
  const dated = (p) => (p.readAt == null && p.updatedAt ? { readAt: p.updatedAt } : {});
  function paperOf(d, id) {
    const p = { id: id || '', lines: Array.isArray(d.lines) ? d.lines : [], totals: d.totals || {}, skipped: Number(d.skipped) || 0, how: String(d.how || ''), readAt: d.readAt || null, updatedAt: d.updatedAt || null, firstRev: Number(d.firstRev) || 0 };
    return Object.assign(p, L().proof(p.lines, p.totals));
  }
  /** What is saved for this customer. Throws when it cannot be read: not read back is not "nothing there". */
  async function load(s) {
    const snap = await W.getDoc(ref(s));
    if (!(snap && snap.exists())) return Object.assign(s, { papers: [], moves: [], sorts: [] });
    const d = snap.data() || {}, revs = await W.getDocs(W.collection(db(), 'companies', s.cid, 'carrierScopes', s.leadId, 'revisions'));
    return Object.assign(s, {
      papers: [paperOf(d)].concat(revs.docs.map((r) => paperOf(r.data() || {}, r.id)).sort((a, b) => ms(a.readAt) - ms(b.readAt))),
      moves: Array.isArray(d.moves) ? d.moves : [], sorts: Array.isArray(d.sorts) ? d.sorts : [],
    });
  }
  const saveSorting = () => W.updateDoc(ref(S), Object.assign({ moves: S.moves, sorts: S.sorts }, dated(S.papers[0]), stamp()));
  /** Save lines the owner corrected. On the first scope that counts firstRev up, which is what the rules ask for. */
  async function saveLines() {
    const p = shown();
    if (p.id) return W.updateDoc(later(S, p.id), Object.assign(plain(p), stamp()));
    await W.updateDoc(ref(S), Object.assign(plain(p), { firstRev: p.firstRev + 1 }, dated(p), stamp()));
    p.firstRev += 1;
    return null;
  }
  const same = (a, b) => { const k = (p) => JSON.stringify([p.lines.map((l) => [l.desc, l.qty, l.unit, l.each, l.total]), p.totals.rcv, p.totals.lines]); return k(a) === k(b); };
  /** File a paper just read: the first one is the first scope, any after it a later paper. It never writes over the first. */
  async function fileAway(p, s) {
    // Read it again first: another device may have saved one since this was opened.
    await load(s);
    const first = s.papers[0], last = s.papers[s.papers.length - 1];
    const body = Object.assign(plain(p), { leadId: s.leadId, how: p.how || 'pdf', readAt: W.serverTimestamp() }, stamp());
    let id = '';
    if (!first) await W.setDoc(ref(s), Object.assign(body, { moves: [], sorts: [], firstRev: 0 }));
    else if (s.replacing) await W.updateDoc(ref(s), Object.assign(body, { firstRev: first.firstRev + 1 }));
    else {
      if (same(p, last)) { s.at = s.papers.length - 1; s.note = 'That is the same as the last paper read, so nothing was added.'; return; }
      id = SLOTS.find((r) => !s.papers.some((x) => x.id === r)) || s.papers[1].id;   // full: the oldest later paper gives way
      await W.setDoc(later(s, id), body);
    }
    const kept = Object.assign({}, p, { id, readAt: new Date(), firstRev: first && !id ? first.firstRev + 1 : 0 });
    if (id) { s.papers = s.papers.filter((x) => x.id !== id).concat(kept); s.at = s.papers.length - 1; } else { s.papers[0] = kept; s.at = 0; }
    s.replacing = false;
  }

  // ── Reading a PDF on this device ──
  async function pdfText(file) {
    if (file.size > MAX_MB * 1048576) throw new Error('That file is over ' + MAX_MB + ' MB. Try a smaller copy.');
    const lib = await import('/assets/vendor/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.mjs';
    let pdf;
    try { pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise; }
    catch (e) { throw new Error(e && e.name === 'PasswordException' ? 'That PDF has a password on it. Save a copy without one and try again.' : 'That file did not open as a PDF.'); }
    const out = [], pages = pdf.numPages;
    for (let n = 1; n <= Math.min(pages, MAX_PAGES); n++) out.push(rowsOf((await (await pdf.getPage(n)).getTextContent()).items));
    if (typeof pdf.destroy === 'function') pdf.destroy();
    const text = out.join('\n');
    if (text.replace(/\s/g, '').length < 40) {
      const ai = flagOn();
      throw Object.assign(new Error('That PDF is a picture, so there are no words in it to read. Paste the text, ' + (ai ? 'add the lines by hand, or use the button below.' : 'or add the lines by hand.')), ai ? { picture: { file, name: String(file.name || 'This PDF'), pages } } : {});
    }
    return text;
  }

  // ── A scanned paper, read by AI: only on the owner's press, only behind the flag ──
  /** One page drawn on this device as a JPEG data URL. */
  async function pagePicture(page) {
    const flat = page.getViewport({ scale: 1 }), view = page.getViewport({ scale: AI_EDGE / Math.max(flat.width, flat.height) });
    const c = D.createElement('canvas');
    c.width = Math.round(view.width); c.height = Math.round(view.height);
    await page.render({ canvasContext: c.getContext('2d'), viewport: view }).promise;
    let url = c.toDataURL('image/jpeg', 0.85);
    if (url.length > AI_CHARS) url = c.toDataURL('image/jpeg', 0.5);
    c.width = c.height = 0;
    return url;
  }
  async function reader() {
    if (!(W._httpsCallable && W._functions)) {
      const m = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      W._functions = W._functions || m.getFunctions(); W._httpsCallable = m.httpsCallable;
    }
    return W._httpsCallable(W._functions, 'carrierPageRead');
  }
  async function readPictures(pic, me) {
    const lib = await import('/assets/vendor/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.mjs';
    const pdf = await lib.getDocument({ data: new Uint8Array(await pic.file.arrayBuffer()), isEvalSupported: false }).promise;
    const read = await reader(), of = Math.min(pdf.numPages, AI_PAGES), got = [], missed = [];
    let why = '';
    for (let n = 1; n <= of; n++) {
      if (S !== me) return null;   // closed: no more pages go out
      S.busy = 'Reading page ' + n + ' of ' + of + ' with AI…'; paint();
      let r, image = '';
      try { image = await pagePicture(await pdf.getPage(n)); } catch (e) { missed.push(n); why = why || 'A page could not be drawn on this device.'; continue; }
      try { r = (await read({ image })).data; }
      catch (e) { r = { ok: false, reason: 'refused', message: /^(functions\/)?(internal|unknown|deadline-exceeded)$/.test(String((e && e.code) || 'unknown')) ? 'The AI reader did not answer. Try again in a minute.' : e.message }; }
      if (r && r.ok && r.page) { got.push(r.page); continue; }
      if (r && r.reason === 'unreadable') { why = why || r.message; missed.push(n); continue; }
      why = (r && r.message) || 'The AI reader did not answer. Try again in a minute.';   // anything else stops it: no more pages go out
      for (let k = n; k <= of; k++) missed.push(k);
      break;
    }
    const pages = pdf.numPages;
    if (typeof pdf.destroy === 'function') pdf.destroy();
    const p = L().fromPages(got);
    if (!p.lines.length) throw new Error(why || 'The AI reader found no lines on those pages. Paste the text, or add the lines by hand.');
    return Object.assign(p, { how: 'ai', missed, why, over: Math.max(0, pages - of) });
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
  // The paper's lines the same way. Sorted by their words, so a line keeps its place on a later paper too.
  const wordsKey = (l) => l.desc.slice(0, 300);
  const sorted = (p) => Object.assign({}, p, { lines: p.lines.map((l) => { const m = S.sorts.find((x) => x.key === wordsKey(l)); return m && L().isKind(m.kind) ? Object.assign({}, l, { kind: m.kind }) : l; }) });
  const sortAs = (list, key, kind) => list.filter((m) => m.key !== key).concat([{ key, kind }]).slice(-200);

  // ── Words ──
  const count = (l) => (l.qty == null ? 'Quantity not read' : (l.qty.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + l.unit).trim());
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
    return '<div class="cc-line"><div>' + (who === 'theirs' ? 'Carrier: ' : 'Yours: ') + esc(l.desc || 'Words not read') + '<br><span class="cc-m">' + esc(count(l)) + ', ' + each
      + (l.felt ? '. This line says felt is in its price.' : '') + '</span></div>' + kindPick(l, who)
      + (who === 'theirs' && l.base == null ? '<div class="cc-fields"><p class="cc-warn cc-wide">I could not read this ' + (l.qty == null ? 'line’s figures. Type them' : 'price. Type it') + ' from the paper.</p>' + (l.qty == null ? '<label class="cc-lab">Quantity<input class="cc-f" inputmode="decimal" data-cc-qty="' + l.i + '"></label>' : '')
        + '<label class="cc-lab">Price for one ' + esc(l.unit) + '<input class="cc-f" inputmode="decimal" data-cc-each="' + l.i + '"></label><button type="button" class="cc-btn" data-cc="price" data-i="' + l.i + '">Save price</button></div>' : '')
      + (who === 'theirs' ? '<div class="cc-wide"><button type="button" class="cc-btn" data-cc="drop" data-i="' + l.i + '" aria-label="Remove ' + esc(l.desc) + '">Remove this line</button></div>' : '') + '</div>';
  }
  /** A line that is read and not saved yet, every figure open to correct. */
  function draftLine(l, i) {
    const f = (name, label, v, more) => '<label class="cc-lab">' + label + '<input class="cc-f" data-cc-fix="' + name + '" data-i="' + i + '" value="' + esc(v == null ? '' : v) + '"' + (more || ' inputmode="decimal"') + '></label>';
    return '<section class="cc-row"><div><div class="cc-name">' + esc(l.desc || 'Words not read') + '</div><p class="' + (l.base == null ? 'cc-warn' : 'cc-m') + '">' + esc(count(l)) + ', ' + (l.base == null ? 'price not read' : money(l.each) + ' each, ' + money(l.base)) + '</p></div>'
      + '<details' + (l.base == null ? ' open' : '') + '><summary>Correct this line</summary><div class="cc-fields">' + f('desc', 'What it says', l.desc, ' maxlength="200"') + f('qty', 'Quantity', l.qty) + f('unit', 'Unit', l.unit, ' maxlength="6"') + f('each', 'Price for one', l.each == null ? null : (l.each / 100).toFixed(2))
      + '<button type="button" class="cc-btn" data-cc="fix" data-i="' + i + '">Use these</button><button type="button" class="cc-btn" data-cc="undraft" data-i="' + i + '" aria-label="Remove ' + esc(l.desc) + '">Remove this line</button></div></details></section>';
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

  // ── First scope and later papers ──
  const nameOf = (i) => (i === 0 ? 'First scope' : i === S.papers.length - 1 ? 'Latest' : 'Paper ' + (i + 1));
  const readDay = (p) => (p.readAt == null ? 'saved ' + day(p.updatedAt) : 'read ' + day(p.readAt));
  const pickPaper = () => (S.papers.length < 2 ? '<p class="cc-m">First scope, ' + esc(readDay(S.papers[0])) + '. A paper you read later is kept beside it.</p>'
    : '<label class="cc-lab">Carrier’s paper on screen<select class="cc-f" id="ccAt">' + S.papers.map((p, i) => '<option value="' + i + '"' + (i === S.at ? ' selected' : '') + '>' + esc(nameOf(i) + ', ' + readDay(p)) + '</option>').join('') + '</select></label>');
  function changesHtml() {
    if (S.papers.length < 2) return '';
    const c = L().changes(S.papers[0], S.papers[S.papers.length - 1]), t = c.total;
    const line = (l, note) => '<section class="cc-row"><div class="cc-name">' + esc(l.desc || 'Words not read') + '</div><p>' + note + '</p></section>';
    const one = (l) => esc(count(l)) + ', ' + (l.base == null ? 'price not read' : money(l.base));
    const list = (title, rows) => (rows.length ? '<h4>' + title + ' (' + rows.length + ')</h4>' + rows.join('') : '');
    const moved = (r) => line(r.now, [r.qty ? esc(count(r.was)) + ', now ' + esc(count(r.now)) + '.' : '', r.price ? money(r.was.each) + ' each, now ' + money(r.now.each) + ' each.' : '', r.unread ? 'A figure on one of the two could not be read.' : ''].filter(Boolean).join(' ') || 'The line total is different.');
    const any = c.added.length || c.removed.length || c.changed.length;
    return '<h3>From the first scope to the latest</h3><p class="cc-m">Lines are paired by their own words. A line that was reworded shows once as added and once as removed.</p>'
      + (t.was != null && t.now != null ? '<p>Total on the paper: ' + money(t.was) + ', now ' + money(t.now) + '.</p>' : '')
      + (any ? '' : '<p>Every line is the same.</p>')
      + list('Added', c.added.map((l) => line(l, one(l)))) + list('Removed', c.removed.map((l) => line(l, one(l)))) + list('Changed in quantity or price', c.changed.map(moved))
      + (any && c.same ? '<p class="cc-m">' + c.same + (c.same === 1 ? ' line is' : ' lines are') + ' the same on both.</p>' : '');
  }

  // ── Worth a look (flag carrierScopeCheck) ──
  /** OH, KY or whichever state the customer's own address says; '' when it does not say, or says two. */
  function houseState() {
    const lead = [W._currentLead].concat(W._leads || []).find((l) => l && l.id === S.leadId) || {}, J = W.NBDJurisdiction;
    if (!J || typeof J.classify !== 'function') return '';
    const c = J.classify({ address: lead.address || lead.propertyAddress || S.est.addr || '', zip: lead.zip || lead.zipCode || '' });
    return c.conflict ? '' : c.state;
  }
  const partText = (p) => { const n = p.qty.toLocaleString('en-US', { maximumFractionDigits: 2 }); return p.unit === 'EA' && p.of ? n + ' ' + (p.qty === 1 ? p.of.replace(/s$/, '') : p.of) : n + ' ' + p.unit + (p.of ? ' of ' + p.of : ''); };
  function lookHtml(o, paper) {
    if (!flagOn()) return '';
    const items = L().worthALook(o, paper, S.est, houseState());
    return '<h3>Worth a look' + (items.length ? ' (' + items.length + ')' : '') + '</h3><p class="cc-m">Roofing work on your estimate or your measurements, checked against the words on the paper.</p>'
      + (items.length ? items.map((x) => '<section class="cc-row"><div class="cc-name">' + esc(x.name) + '</div><div><p>Not found on the insurer’s paper.</p>'
        + (x.parts.length ? '<p class="cc-m">' + esc(x.parts.map(partText).join(', ')) + (x.from === 'roof' ? ', from your measurements' : ', on your estimate') + '.</p>' : '<p class="cc-m">On your estimate.</p>')
        + (x.code ? '<p class="cc-m">Ohio’s residential code on ice barriers at the eaves: ' + esc(x.code) + '.</p>' : '') + '</div></section>').join('') : '<p>Nothing to list.</p>');
  }

  // ── Reading one in ──
  const pictureCard = () => (S.picture && flagOn() ? '<section class="cc-row"><div><div class="cc-name">' + esc(S.picture.name) + ' is a picture</div><p>If you press this, ' + (S.picture.pages > AI_PAGES ? 'the first ' + AI_PAGES + ' of its ' + S.picture.pages + ' pages are' : S.picture.pages === 1 ? 'its page is' : 'its ' + S.picture.pages + ' pages are') + ' sent to the AI reader. NBD Pro does not store them. They are sent to Anthropic to be read. You check every line before anything is saved.</p></div>'
    + '<div class="cc-acts"><button type="button" class="cc-btn cc-main" data-cc="ai">Read the picture with AI</button></div></section>' : '');
  const readCard = (again) => pictureCard() + '<div class="cc-acts"><input type="file" class="cc-file" id="ccFile" accept="application/pdf,.pdf"><button type="button" class="cc-btn' + (S.picture ? '' : ' cc-main') + '" data-cc="pick">' + (again ? 'Read another PDF' : 'Choose the carrier’s PDF') + '</button></div>'
    + '<details><summary>Paste the text instead</summary><label class="cc-lab">Text from the carrier’s estimate<textarea class="cc-f" id="ccPaste"></textarea></label><div class="cc-acts"><button type="button" class="cc-btn" data-cc="paste">Read this text</button></div></details>'
    + '<details><summary>Add a line by hand</summary><div class="cc-fields"><label class="cc-lab">What it says<input class="cc-f" id="ccDesc" maxlength="200"></label><label class="cc-lab">Quantity<input class="cc-f" id="ccQty" inputmode="decimal"></label>'
    + '<label class="cc-lab">Unit<select class="cc-f" id="ccUnit">' + ['SQ', 'LF', 'SF', 'EA', 'SHT', 'HR', 'JOB'].map((u) => '<option>' + u + '</option>').join('') + '</select></label><label class="cc-lab">Price for one<input class="cc-f" id="ccEach" inputmode="decimal"></label><button type="button" class="cc-btn" data-cc="add">Add line</button></div></details>';

  function readNote(p) {
    const n = p.lines.length + (p.lines.length === 1 ? ' line' : ' lines') + ' read' + (p.how === 'ai' ? ' by AI.' : '.');
    if (p.adds) return '<p>' + n + ' They add up to the total on the carrier’s paper.</p>';
    if (p.off == null) return '<p class="cc-warn">' + n + ' I found no line total on the paper to check them against, so look them over.</p>';
    return '<p class="cc-warn">' + n + ' They come to ' + money(Math.abs(p.off)) + (p.off > 0 ? ' less' : ' more') + ' than the total on the carrier’s paper, so a line may be missing or read twice.</p>';
  }

  function body() {
    if (S.busy) return '<p role="status">' + esc(S.busy) + '</p>';
    // Not read back means not known: adding one now could write over what is saved.
    if (S.lost) return '<p class="cc-err" role="alert">What you saved for this customer did not load. Close this and open it again.</p>';
    const err = '<p class="cc-err" role="alert">' + esc(S.err || '') + '</p>' + (S.note ? '<p role="status">' + esc(S.note) + '</p>' : '');
    if (S.draft) return err + draftHtml(S.draft);
    if (!S.papers.length) return err + (S.picture ? '' : '<p>Choose the carrier’s estimate for this customer. It is read on this device, and the file is not uploaded or kept. Only its lines and totals are saved, for you.</p>') + readCard(false);
    const many = S.papers.length > 1, paper = sorted(shown()), o = ours(), c = L().compare(o, paper), is = (f) => c.rows.filter(f);
    return err + pickPaper() + readNote(paper)
      + (paper.skipped ? '<p class="cc-warn">' + paper.skipped + ' more lines were left out. This holds ' + L().MAX_LINES + '.</p>' : '')
      + (c.unread ? '<p class="cc-warn">' + (c.unread === 1 ? '1 price' : c.unread + ' prices') + ' could not be read. Open the lines below and type it in.</p>' : '')
      + (o.perSq ? '<p class="cc-warn">Your estimate is priced by the square, so its lines have no prices of their own. Only quantities are compared.</p>' : '')
      + changesHtml() + lookHtml(o, paper) + (many || flagOn() ? '<h3>' + esc(nameOf(S.at)) + ' beside your estimate</h3>' : '')
      + '<p class="cc-m">Line prices are before overhead, profit and tax. Your quantities can include waste.</p>'
      + block('On yours, not on the carrier’s', is((r) => r.where === 'ours')) + block('On both, and different', is((r) => r.where === 'both' && !r.same))
      + block('On the carrier’s, not on yours', is((r) => r.where === 'theirs')) + block('Not sorted yet', is((r) => r.where === 'other'))
      + block('On both, and the same', is((r) => r.where === 'both' && r.same)) + totalsHtml(c, o)
      + '<h3>' + (S.replacing ? 'Replace the first scope' : 'Read a later paper') + '</h3>'
      + (S.replacing ? '<p class="cc-warn">The next paper you read takes the place of the first scope, ' + esc(readDay(S.papers[0])) + '. Its lines will be gone.</p><div class="cc-acts"><button type="button" class="cc-btn" data-cc="unreplace">Keep the first scope</button></div>'
        : '<p class="cc-m">The first scope stays as it is. The ' + SLOTS.length + ' newest papers after it are kept too.</p>')
      + readCard(true) + '<div class="cc-acts">' + (S.replacing ? '' : '<button type="button" class="cc-btn" data-cc="replace">Replace the first scope</button>')
      + '<button type="button" class="cc-btn" data-cc="clear">' + (S.at > 0 ? 'Delete this later paper' : many ? 'Delete all ' + S.papers.length + ' papers' : 'Delete the carrier’s lines') + '</button></div>';
  }
  function draftHtml(p) {
    const n = (p.missed || []).length;
    return '<h3>' + (p.how === 'ai' ? 'Read by AI, check each line' : 'Not saved yet') + '</h3>'
      + (p.how === 'ai' ? '<p>Hold these beside the paper. The AI can misread a figure, or leave out a line. Nothing is saved until you press Save.</p>' : '')
      + readNote(p) + (n ? '<p class="cc-warn">' + (n === 1 ? 'Page ' : 'Pages ') + p.missed.join(', ') + (n === 1 ? ' was' : ' were') + ' not read. ' + esc(p.why || '') + '</p>' : '')
      + (p.over ? '<p class="cc-warn">The last ' + p.over + (p.over === 1 ? ' page was' : ' pages were') + ' not read. This reads ' + AI_PAGES + ' at a time.</p>' : '')
      + p.lines.map(draftLine).join('')
      + (S.replacing ? '<p class="cc-warn">Saving this takes the place of the first scope.</p>' : '')
      + '<div class="cc-acts"><button type="button" class="cc-btn cc-main" data-cc="keep">' + (S.replacing ? 'Save as the first scope' : 'Save') + '</button><button type="button" class="cc-btn" data-cc="toss">Throw these away</button></div>';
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
  const reprove = (p) => Object.assign(p, L().proof(p.lines, p.totals));

  /** Run one step, keep it, and say so when it did not save. */
  async function step(fn, saying) {
    if (!S || S.busy) return;
    const me = S;
    S.err = ''; S.note = ''; S.busy = saying || ' '; if (saying) paint();
    try { await fn(me); } catch (e) { me.err = (e && e.message) || 'That did not work. Try again.'; if (e && e.picture) me.picture = e.picture; }
    me.busy = '';
    if (S === me) paint();
  }
  const kept = async (write) => { try { await write(); } catch (e) { throw new Error('This is on your screen but was not saved. Check your connection and try again.'); } };
  /** Save a paper just read. When that fails it stays on screen as a draft with a Save button, never lost. */
  async function fileOrHold(p) {
    const me = S;
    try { await kept(() => fileAway(p, me)); me.draft = null; } catch (e) { me.draft = p; throw e; }
    me.picture = null;
  }
  async function take(text, how) {
    const p = L().readText(text);
    if (!p.lines.length) throw new Error('I found no priced lines in that. Paste the text, or add the lines by hand.');
    await fileOrHold(Object.assign(p, { how }));
  }

  async function onClick(e) {
    if (e.target === dlg) { dlg.close(); return; }
    const b = e.target.closest('[data-cc]');
    if (!b) return;
    const act = b.dataset.cc, i = Number(b.dataset.i);
    if (act === 'close') dlg.close();
    else if (act === 'pick') D.getElementById('ccFile').click();
    else if (act === 'paste') { const t = val('ccPaste'); await step(async () => { if (!t) throw new Error('Paste the text first.'); await take(t, 'paste'); }); }
    else if (act === 'ai') {
      const pic = S.picture;
      await step(async (me) => { const p = await readPictures(pic, me); if (p) { me.draft = p; me.picture = null; } }, 'Getting the pages ready…');
    } else if (act === 'keep') await step(() => fileOrHold(S.draft), 'Saving…');
    else if (act === 'toss') {
      if (!sure(b, 'Tap again to throw them away')) return;
      await step(async () => { S.draft = null; });
    } else if (act === 'fix') {
      const v = (k) => String((dlg.querySelector('[data-cc-fix="' + k + '"][data-i="' + i + '"]') || {}).value || '').trim();
      const d = { desc: v('desc').slice(0, 200), qty: figure(v('qty')), unit: L().unitOf(v('unit')).slice(0, 6), each: figure(v('each')) };
      await step(async () => {
        if (!d.desc || !(d.qty > 0) || d.each == null) throw new Error('Type what the line says, its quantity and the price for one.');
        const l = S.draft.lines[i], new_ = l.qty !== d.qty || l.each !== Math.round(d.each * 100);
        Object.assign(l, { desc: d.desc, unit: d.unit, kind: L().kindOf(d.desc) }, new_ ? { qty: d.qty } : {});
        if (new_) priced(l, d.each);
        reprove(S.draft);
      });
    } else if (act === 'undraft') await step(async () => { S.draft.lines.splice(i, 1); if (!S.draft.lines.length) S.draft = null; else reprove(S.draft); });
    else if (act === 'replace') {
      if (!sure(b, 'Tap again if the first scope was read wrong')) return;
      S.replacing = true; paint();
    } else if (act === 'unreplace') { S.replacing = false; paint(); }
    else if (act === 'price') {
      const f = dlg.querySelector('[data-cc-each="' + i + '"]'), n = figure(f && f.value), l = shown().lines[i];
      const q = l.qty == null ? figure((dlg.querySelector('[data-cc-qty="' + i + '"]') || {}).value) : l.qty;
      await step(async () => {
        if (n == null) throw new Error('Type the price for one, like 62.15.');
        if (!(q > 0)) throw new Error('Type the quantity too, like 24.5.');
        l.qty = q; priced(l, n); reprove(shown()); await kept(saveLines);
      });
    } else if (act === 'add') {
      const desc = val('ccDesc'), q = figure(val('ccQty')), n = figure(val('ccEach')), unit = val('ccUnit');
      await step(async () => {
        if (!desc || !(q > 0) || n == null) throw new Error('Type what the line says, its quantity and the price for one.');
        const p = shown(), line = priced({ desc: desc.slice(0, 200), qty: q, unit, kind: L().kindOf(desc) }, n);
        if (!p) { await fileOrHold(reprove({ lines: [line], totals: {}, skipped: 0, how: 'hand' })); return; }
        if (p.lines.length >= L().MAX_LINES) throw new Error('This holds ' + L().MAX_LINES + ' lines.');
        p.lines.push(line); reprove(p); await kept(saveLines);
      });
    } else if (act === 'drop') {
      if (S.at === 0 && !sure(b, 'Tap again to take it off the first scope')) return;
      await step(async () => { shown().lines.splice(i, 1); reprove(shown()); await kept(saveLines); });
    } else if (act === 'clear') {
      if (!sure(b, S.at > 0 ? 'Tap again to delete it' : 'Tap again to delete them')) return;
      await step(async (me) => {
        if (me.at > 0) { await W.deleteDoc(later(me, me.papers[me.at].id)); me.papers.splice(me.at, 1); me.at = me.papers.length - 1; return; }
        // Later papers go first, so a break in the middle never leaves the first scope gone and the rest behind.
        while (me.papers.length > 1) { await W.deleteDoc(later(me, me.papers[me.papers.length - 1].id)); me.papers.pop(); }
        await W.deleteDoc(ref(me)); Object.assign(me, { papers: [], moves: [], sorts: [], replacing: false });
      });
    }
  }
  /** The first tap changes the button's words, the second one goes through. */
  function sure(b, words) {
    if (b.dataset.sure === '1') return true;
    b.dataset.sure = '1'; b.textContent = words;
    return false;
  }
  async function onChange(e) {
    const t = e.target;
    if (t.id === 'ccFile') { const f = t.files && t.files[0]; if (f) await step(async (me) => { me.picture = null; await take(await pdfText(f), 'pdf'); }, 'Reading the PDF…'); return; }
    if (t.id === 'ccAt') { if (S && !S.busy && S.papers[Number(t.value)]) { S.at = Number(t.value); S.note = ''; paint(); } return; }
    if (!t.dataset || !t.dataset.ccKind) return;
    const i = Number(t.dataset.i), kind = t.value;
    await step(async () => {
      if (!L().isKind(kind)) return;
      if (t.dataset.ccKind === 'theirs') S.sorts = sortAs(S.sorts, wordsKey(shown().lines[i]), kind);
      else S.moves = sortAs(S.moves, keyOf(L().oursFrom(S.est).lines[i]), kind);
      await kept(saveSorting);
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
    S = { est, leadId, cid, papers: [], at: 0, moves: [], sorts: [], draft: null, picture: null, replacing: false, note: '', busy: 'Opening…', err: '' };
    const me = S;
    if (!dlg.open) dlg.showModal();
    paint();
    try {
      await load(me);
      if (S !== me) return;
      me.at = Math.max(0, me.papers.length - 1);
    } catch (e) { me.lost = true; }
    me.busy = '';
    if (S === me) paint();
  }

  W.NBDCarrierCompare = { open, rowsOf, isOwner };
})();
