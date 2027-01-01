/**
 * ask-joe-docs.js: Ask Joe answers from the company's own documents (flag askJoeDocuments, off unless it is
 * switched on; 2026-12-29).
 *
 * An owner or admin adds a document (how we do things, building code notes) by pasting its words or picking a
 * text, markdown or PDF file. The file is read on this device; only its words are saved, at
 * companies/{companyId}/joeDocuments/{d01..d40} = { title, audience: 'everyone'|'managers', text, ... }.
 * firestore.rules decides who reads which: a rep never receives a managers-only document, so this page cannot
 * show or search one for them. The fixed d01..d40 ids are the 40-document cap, held by the rules.
 *
 * Ask Joe gets one more read tool, search_company_documents (the server offers it only while the same flag is
 * on: functions/ask-joe-tools.js). It runs here as the signed-in person, like Joe's other tools, and hands back
 * a few short sections with their document and section names. The server fences them as data before the model
 * sees them. Nothing here is sent to a customer.
 *
 * The top half is pure and require()-able: tests/ask-joe-documents-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'askJoeDocuments';
  const TOOL = 'search_company_documents';
  const MAX_DOCS = 40, MAX_TEXT = 60000, MAX_TITLE = 120, MAX_PART = 1200, MAX_HITS = 4;

  // ── Words into sections ──
  const wordCount = (s) => s.split(/\s+/).filter(Boolean).length;
  /** The heading a line is, or ''. `lone`: nothing, or an empty line, comes before it. */
  function headingOf(line, lone) {
    const s = String(line || '').trim();
    if (!s || s.length > 90) return '';
    const marked = /^#{1,6}\s+(.+?)\s*#*$/.exec(s) || /^\*\*([^*]+)\*\*:?$/.exec(s);
    if (marked) return marked[1].replace(/[*_`]+/g, '').replace(/:$/, '').trim();
    if (/^[-*•·]\s/.test(s) || /[;,]$/.test(s)) return '';
    const n = wordCount(s);
    if (/^(section|chapter|article)\s+[A-Z]?\d[\w.-]*/i.test(s) && n <= 12) return s.replace(/[.:]$/, '');
    if (/^[A-Z]{0,3}\d+(\.\d+)+\.?\s+[A-Z]/.test(s) && n <= 12) return s.replace(/[.:]$/, '');   // R905.2 Asphalt shingles
    if (n <= 10 && s === s.toUpperCase() && (s.match(/[A-Z]/g) || []).length >= 3 && !/[.!?]$/.test(s)) return s.replace(/:$/, '');
    if (lone && n <= 8 && /^[A-Z0-9]/.test(s) && !/^\d+[.)]\s/.test(s) && !/[.!?]$/.test(s)) return s.replace(/:$/, '');
    return '';
  }
  /** Pieces of at most MAX_PART characters, cut at a line end, then a sentence, then a space. */
  function pieces(text) {
    const out = [];
    let rest = text.trim();
    while (rest.length > MAX_PART) {
      const head = rest.slice(0, MAX_PART);
      let cut = head.lastIndexOf('\n');
      if (cut < MAX_PART / 3) cut = head.lastIndexOf('. ') + 1;
      if (cut < MAX_PART / 3) cut = head.lastIndexOf(' ');
      if (cut < MAX_PART / 3) cut = MAX_PART;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
    return out;
  }
  const cleanText = (t) => String(t == null ? '' : t).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  /** A document's text → [{ section, text }]. A heading with nothing under it goes in front of the next one. */
  function splitSections(text) {
    const lines = cleanText(text).split('\n');
    const raw = [];
    let cur = { h: '', body: [] }, lone = true;
    for (let i = 0; i < lines.length; i++) {
      const next = lines[i + 1] === undefined ? '' : lines[i + 1].trim();
      const setext = lone && lines[i].trim() && lines[i].trim().length <= 90 && /^(={3,}|-{3,})$/.test(next);
      const h = setext ? lines[i].trim() : headingOf(lines[i], lone);
      if (h) {
        const empty = !cur.body.join('').trim();
        if (!empty) raw.push(cur);
        cur = { h: empty && cur.h ? (cur.h + ': ' + h).slice(0, 160) : h, body: [] };
        if (setext) i++;
      } else cur.body.push(lines[i]);
      lone = !lines[i].trim();
    }
    raw.push(cur);
    const out = [];
    raw.forEach((s) => {
      const parts = pieces(s.body.join('\n').replace(/\n{3,}/g, '\n\n'));
      parts.forEach((t, k) => out.push({ section: (s.h || 'Start of the document') + (parts.length > 1 ? ' (part ' + (k + 1) + ')' : ''), text: t }));
    });
    return out;
  }

  // ── Keyword search ──
  const STOP = new Set(('a an and any are as at be been but by can could do does did for from get give go had has have he her his how i if in into is it its '
    + 'me my need no not of on or our out she should so some tell than that the their them then there these they this to up us use was we were what when where which who '
    + 'why will with would you your joe company document documents says say said about please').split(' '));
  function stem(w) {
    if (/\d/.test(w) || w.length < 4) return w;
    let s = w.replace(/ies$/, 'y');
    if (s.length > 5) s = s.replace(/(ing|ed)$/, '');
    s = s.replace(/s$/, '').replace(/e$/, '');
    return s.replace(/([b-df-hj-np-tv-z])\1$/, '$1');
  }
  const words = (t) => (String(t || '').toLowerCase().replace(/[’']/g, '').match(/[a-z0-9]+(?:\.[0-9]+)*/g) || []);
  const terms = (t) => words(t).filter((w) => !STOP.has(w)).map(stem).filter((w) => w.length > 1 || /\d/.test(w));
  /** docs: [{ title, text }] → a searchable list of sections. */
  function indexDocs(docs) {
    const out = [];
    (docs || []).forEach((d) => {
      const title = new Set(terms(d.title));
      splitSections(d.text).forEach((s) => {
        const count = new Map();
        terms(s.text).forEach((w) => count.set(w, (count.get(w) || 0) + 1));
        out.push({ document: d.title, section: s.section, text: s.text, title, head: new Set(terms(s.section)), count });
      });
    });
    return out;
  }
  /** The best few sections for a question, best first, or [] when nothing is about it. */
  function search(query, index) {
    const q = Array.from(new Set(terms(query))).slice(0, 24);
    if (!q.length || !index.length) return [];
    // "clean" also finds "cleanup": a word of five letters or more matches one it begins.
    const begins = (set, w) => w.length >= 5 && Array.from(set.keys()).some((k) => k.startsWith(w));
    const need = Math.ceil(q.length * 0.3), idf = {};
    q.forEach((w) => { const df = index.filter((s) => s.count.has(w) || s.head.has(w)).length; idf[w] = Math.log(1 + index.length / (df || 1)); });
    const hits = [];
    index.forEach((s, i) => {
      let score = 0, found = 0, inside = 0;
      q.forEach((w) => {
        const n = s.count.get(w) || (begins(s.count, w) ? 1 : 0), h = s.head.has(w) || begins(s.head, w), t = s.title.has(w);
        if (!n && !h && !t) return;
        found++;
        if (n || h) inside++;
        score += idf[w] * ((n ? 1 + Math.min(n - 1, 4) * 0.2 : 0) + (h ? 2 : 0) + (t ? 0.5 : 0));
      });
      // One shared word out of a long question is not an answer; the document's name alone is not either.
      if (inside && found >= need) hits.push({ s, score, i });
    });
    hits.sort((a, b) => b.score - a.score || a.i - b.i);
    return hits.filter((h) => h.score >= hits[0].score * 0.35).slice(0, MAX_HITS).map((h) => ({ document: h.s.document, section: h.s.section, text: h.s.text }));
  }

  /** A PDF's repeated page header and footer lines are not headings: drop one that sits first or last on most pages. */
  function dropRunningLines(pages) {
    if (pages.length < 3) return pages.join('\n');
    const key = (l) => l.trim().replace(/\d+/g, '#'), seen = new Map();
    const lines = pages.map((p) => p.split('\n').filter((l) => l.trim()));
    lines.forEach((p) => new Set([p[0], p[p.length - 1]].filter(Boolean).map(key)).forEach((k) => seen.set(k, (seen.get(k) || 0) + 1)));
    const often = (l) => seen.get(key(l)) > pages.length / 2;
    return lines.map((p) => p.filter((l, i) => !((i === 0 || i === p.length - 1) && often(l))).join('\n')).join('\n');
  }

  /** What is wrong with a document about to be saved, or ''. */
  function problem(d) {
    if (!d.title) return 'Give the document a name. Joe says this name when he answers from it.';
    if (d.title.length > MAX_TITLE) return 'That name is too long. Keep it under ' + MAX_TITLE + ' letters.';
    if (d.text.replace(/\s/g, '').length < 20) return 'There are no words to save yet. Paste the text, or choose a file.';
    if (d.text.length > MAX_TEXT) return 'That is ' + d.text.length.toLocaleString('en-US') + ' characters. One document holds ' + MAX_TEXT.toLocaleString('en-US') + ', so save it as two or more.';
    return '';
  }

  const pure = { FLAG, TOOL, MAX_DOCS, MAX_TEXT, MAX_TITLE, MAX_PART, MAX_HITS, headingOf, splitSections, indexDocs, search, dropRunningLines, problem, cleanText };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document || root.NBDJoeDocs) return;

  // ══ In the page ══
  const W = root, D = root.document;
  const COMPARE = '/pro/js/carrier-compare.js?v=1';   // its rowsOf turns pdf.js pieces into lines
  const MAX_MB = 25, MAX_PAGES = 80, TTL = 5 * 60 * 1000;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const db = () => W.db || W._db;
  const claims = () => W._userClaims || {};
  const role = () => String(claims().role || '').toLowerCase();
  const uid = () => (W._user && W._user.uid) || '';
  const on = () => !!(W.NBDFlags && W.NBDFlags.enabled(FLAG));
  async function companyKey() {
    if (typeof W._resolveCompanyKey === 'function') return (await W._resolveCompanyKey()) || '';
    return claims().companyId || uid();
  }
  // The same people as the rules: they decide, this only hides a button that would not work.
  function canWrite() {
    if (!uid() || role() === 'viewer') return false;
    return role() === 'company_admin' || role() === 'admin' || !claims().companyId || claims().companyId === uid();
  }
  const seesAll = () => canWrite() || role() === 'manager';
  const col = (cid) => W.collection(db(), 'companies', cid, 'joeDocuments');
  const ref = (cid, id) => W.doc(db(), 'companies', cid, 'joeDocuments', id);
  const slotId = (n) => 'd' + String(n).padStart(2, '0');

  let cache = null;   // { who, at, docs, index }
  async function load(force) {
    const cid = await companyKey();
    if (!cid || !uid()) throw new Error('Not signed in.');
    const who = cid + '|' + uid() + '|' + role();
    if (!force && cache && cache.who === who && Date.now() - cache.at < TTL) return cache;
    const shared = () => W.getDocs(W.query(col(cid), W.where('audience', '==', 'everyone')));
    let snap;
    if (seesAll()) {
      try { snap = await W.getDocs(col(cid)); } catch (e) { if (!e || e.code !== 'permission-denied') throw e; snap = await shared(); }
    } else snap = await shared();
    const docs = [];
    snap.forEach((s) => docs.push(Object.assign({}, s.data(), { id: s.id })));
    docs.sort((a, b) => String(a.title).localeCompare(String(b.title)));
    cache = { who, cid, at: Date.now(), docs, index: indexDocs(docs) };
    return cache;
  }

  /** Ask Joe's tool (ask-joe-actions.js runRead). */
  async function runSearch(input) {
    const q = String((input && input.query) || '').slice(0, 300);
    let c;
    try { c = await load(); } catch (e) { return { error: 'The company documents could not be read just now.' }; }
    if (!c.docs.length) return { matches: [], note: 'There are no company documents to look in yet.' };
    const matches = search(q, c.index);
    return matches.length ? { matches } : { matches: [], note: 'Nothing in the company documents matches that.' };
  }

  // ── Reading a file on this device ──
  async function pdfText(file) {
    if (!W.NBDCarrierCompare) await W.ScriptLoader.load(COMPARE);
    const lib = await import('/assets/vendor/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.mjs';
    let pdf;
    try { pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise; }
    catch (e) { throw new Error(e && e.name === 'PasswordException' ? 'That PDF has a password on it. Save a copy without one and try again.' : 'That file did not open as a PDF.'); }
    if (pdf.numPages > MAX_PAGES) { const n = pdf.numPages; pdf.destroy(); throw new Error('That PDF has ' + n + ' pages. Split it and add ' + MAX_PAGES + ' pages or fewer at a time.'); }
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) pages.push(W.NBDCarrierCompare.rowsOf((await (await pdf.getPage(n)).getTextContent()).items));
    pdf.destroy();
    const text = dropRunningLines(pages);
    if (text.replace(/\s/g, '').length < 40) throw new Error('That PDF is a picture, so there are no words in it to read. Paste the text instead.');
    return text;
  }
  async function fileText(file) {
    if (file.size > MAX_MB * 1048576) throw new Error('That file is over ' + MAX_MB + ' MB. Try a smaller copy.');
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return pdfText(file);
    if (!/\.(txt|md|markdown)$/i.test(file.name)) throw new Error('Choose a text, markdown or PDF file, or paste the words.');
    const t = await file.text();
    if (/\u0000|\uFFFD{3}/.test(t)) throw new Error('That file did not read as text. Paste the words instead.');
    return t;
  }

  // ── The screen ──
  let dlg = null, S = null;   // S: { docs, form: null|{ id, was, title, audience, text }, busy, err }
  const whoText = (a) => (a === 'managers' ? 'Owner, admins and managers' : 'Everyone on the team');
  function sectionsLine(text) {
    const n = splitSections(text);
    if (!n.length) return '';
    const names = Array.from(new Set(n.map((s) => s.section.replace(/ \(part \d+\)$/, ''))));
    return names.length + (names.length === 1 ? ' section: ' : ' sections: ') + names.slice(0, 12).join(', ') + (names.length > 12 ? ' and ' + (names.length - 12) + ' more' : '');
  }
  function listHtml() {
    const full = S.docs.length >= MAX_DOCS;
    return '<p>Add how your company does things, or your building code notes. When someone on your team asks Joe about it, he answers from these and names the document and section.</p>'
      + (S.docs.length ? S.docs.map((d) => '<section class="jd-row"><div><div class="jd-name">' + esc(d.title) + '</div><p class="jd-m">Who can ask: ' + esc(whoText(d.audience)) + '</p></div>'
        + '<div class="jd-acts"><button type="button" class="jd-btn" data-jd="edit" data-id="' + esc(d.id) + '" aria-label="Edit ' + esc(d.title) + '">Edit or replace</button>'
        + '<button type="button" class="jd-btn" data-jd="remove" data-id="' + esc(d.id) + '" aria-label="Remove ' + esc(d.title) + '">Remove</button></div></section>').join('')
        : '<p class="jd-m">No documents yet.</p>')
      + (full ? '<p class="jd-m">This holds ' + MAX_DOCS + ' documents. Remove one to add another.</p>' : '<div class="jd-acts"><button type="button" class="jd-btn jd-main" data-jd="add">Add a document</button></div>');
  }
  function formHtml() {
    const f = S.form;
    return '<p class="jd-note">Only add documents you’re allowed to share with your team.</p>'
      + '<label class="jd-lab">Name<input class="jd-f" id="jdTitle" maxlength="' + MAX_TITLE + '" value="' + esc(f.title) + '" autocomplete="off"></label>'
      + '<label class="jd-lab">Who can ask about it<select class="jd-f" id="jdWho">' + ['everyone', 'managers'].map((a) => '<option value="' + a + '"' + (a === f.audience ? ' selected' : '') + '>' + whoText(a) + '</option>').join('') + '</select></label>'
      + '<div class="jd-acts"><input type="file" class="jd-file" id="jdFile" accept=".txt,.md,.markdown,.pdf,text/plain,text/markdown,application/pdf" aria-label="Choose a file"><button type="button" class="jd-btn" data-jd="pick">' + (f.text ? 'Replace with a file' : 'Choose a file') + '</button></div>'
      + '<p class="jd-m">A text, markdown or PDF file. A scanned picture has no words to read.</p>'
      + '<label class="jd-lab">The words<textarea class="jd-f jd-text" id="jdText">' + esc(f.text) + '</textarea></label>'
      + '<p class="jd-m">Joe finds things by heading. Put # in front of a line to make it one.</p>'
      + '<p class="jd-m" id="jdSections">' + esc(sectionsLine(f.text)) + '</p>'
      + '<div class="jd-acts"><button type="button" class="jd-btn jd-main" data-jd="save">Save</button><button type="button" class="jd-btn" data-jd="back">Cancel</button></div>';
  }
  function paint() {
    if (!dlg || !S) return;
    dlg.innerHTML = '<div class="jd-in"><div class="jd-head"><h2 id="jdHead">' + (S.form ? (S.form.id ? 'Edit document' : 'Add a document') : 'Documents Joe can use') + '</h2>'
      + '<button type="button" class="jd-x" data-jd="close" aria-label="Close">✕</button></div>'
      + '<p class="jd-err" role="alert">' + esc(S.err) + '</p>'
      + (S.busy ? '<p class="jd-m" role="status">' + esc(S.busy) + '</p>' : S.form ? formHtml() : S.docs ? listHtml() : '') + '</div>';
  }
  function keepForm() {
    const v = (id) => { const e = dlg.querySelector('#' + id); return e ? e.value : ''; };
    S.form.title = v('jdTitle').trim(); S.form.audience = v('jdWho') === 'managers' ? 'managers' : 'everyone'; S.form.text = v('jdText');
  }
  async function step(fn, busy) {
    const me = S;
    me.err = ''; me.busy = busy; paint();
    try { await fn(); } catch (e) {
      me.err = e && e.code === 'permission-denied' ? 'Only the owner or an admin can change these.' : e && e.code ? 'That did not go through. Check your connection and try again.' : (e && e.message) || 'That did not work. Try again.';
    }
    me.busy = '';
    if (S === me) paint();
  }
  const stamp = (d) => (d && d.updatedAt && typeof d.updatedAt.toMillis === 'function' ? d.updatedAt.toMillis() : 0);

  /** Saved in a transaction: a new one takes the first free place, an edit stops if someone else saved first. */
  async function save(f) {
    const d = { title: f.title, audience: f.audience, text: cleanText(f.text) };
    const bad = problem(d);
    if (bad) throw new Error(bad);
    const cid = await companyKey();
    await W.runTransaction(db(), async (tx) => {
      const now = W.serverTimestamp();
      if (f.id) {
        const snap = await tx.get(ref(cid, f.id));
        if (!snap.exists()) throw new Error('Someone removed this document. Copy your words, then add it again.');
        if (stamp(snap.data()) !== f.was) throw new Error('Someone else changed this document. Copy your words, then open it again.');
        tx.update(ref(cid, f.id), Object.assign(d, { updatedAt: now, updatedBy: uid() }));
        return;
      }
      const taken = new Set(S.docs.map((x) => x.id));
      for (let n = 1; n <= MAX_DOCS; n++) {
        if (taken.has(slotId(n))) continue;
        if ((await tx.get(ref(cid, slotId(n)))).exists()) continue;
        tx.set(ref(cid, slotId(n)), Object.assign(d, { createdAt: now, createdBy: uid(), updatedAt: now, updatedBy: uid() }));
        return;
      }
      throw new Error('This holds ' + MAX_DOCS + ' documents. Remove one to add another.');
    });
  }
  async function reload() { cache = null; const c = await load(true); if (S) { S.form = null; S.docs = c.docs; } }

  async function onClick(e) {
    const b = e.target.closest && e.target.closest('[data-jd]');
    if (!b || !S || S.busy) return;
    const act = b.dataset.jd, d = S.docs && S.docs.find((x) => x.id === b.dataset.id);
    if (act === 'close') dlg.close();
    else if (act === 'add') { S.form = { id: '', was: 0, title: '', audience: 'everyone', text: '' }; S.err = ''; paint(); }
    else if (act === 'edit' && d) { S.form = { id: d.id, was: stamp(d), title: d.title, audience: d.audience, text: d.text }; S.err = ''; paint(); }
    else if (act === 'back') { S.form = null; S.err = ''; paint(); }
    else if (act === 'pick') { const f = dlg.querySelector('#jdFile'); if (f) f.click(); }
    else if (act === 'save') { keepForm(); await step(async () => { await save(S.form); await reload(); }, 'Saving…'); }
    else if (act === 'remove' && d) {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to remove it'; return; }
      await step(async () => { await W.deleteDoc(ref(await companyKey(), d.id)); await reload(); }, 'Removing…');
    }
  }
  async function onChange(e) {
    if (!S || !S.form) return;
    if (e.target.id === 'jdFile') {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      keepForm();
      await step(async () => { const t = cleanText(await fileText(f)); S.form.text = t; if (!S.form.title) S.form.title = f.name.replace(/\.[a-z]+$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, MAX_TITLE); }, 'Reading the file…');
    } else if (e.target.id === 'jdText') { const p = dlg.querySelector('#jdSections'); if (p) p.textContent = sectionsLine(e.target.value); }
  }
  async function open() {
    if (dlg || !on() || !canWrite()) return;
    dlg = D.createElement('dialog');
    dlg.className = 'jd-dialog';
    dlg.setAttribute('aria-labelledby', 'jdHead');
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('change', onChange);
    dlg.addEventListener('close', () => { S = null; dlg.remove(); dlg = null; });
    D.body.appendChild(dlg);
    S = { docs: null, form: null, busy: '', err: '' };
    dlg.showModal();
    await step(reload, 'Opening…');
  }

  /** The button in Ask Joe's header, for the people who may add documents (ai.js initJoeChat calls this). */
  function mount() {
    const head = D.querySelector('#view-joe .joe-header'), had = D.getElementById('joeDocsBtn');
    if (!head || !on() || !canWrite()) { if (had) had.remove(); return; }
    if (had) return;
    const b = D.createElement('button');
    b.type = 'button'; b.id = 'joeDocsBtn'; b.className = 'btn btn-ghost btn-11'; b.textContent = '📚 Documents';
    b.addEventListener('click', open);
    head.appendChild(b);
  }

  W.NBDJoeDocs = { on, mount, open, runSearch, _test: { load, save, canWrite, seesAll, fileText } };
  mount();
})(typeof window !== 'undefined' ? window : null);
