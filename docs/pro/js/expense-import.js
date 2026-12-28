/**
 * expense-import.js: Expenses -> Import costs, the one-file version (flag bulkExpenseImport, J-085,
 * 2026-12-27). Off: the older per-row import in expenses.js opens instead, unchanged.
 *
 * Pick a CSV, see every row sorted (ready, needs an answer, check these, already in, can't read), answer
 * what is missing right here, then save all the ready rows with one button and one yes. Nothing is
 * saved before that. The rules are expense-import-logic.js; the server (functions/expense-import.js) runs the same
 * rules on the live ledger and saves every row or none, so a second press can't save a row twice.
 *
 * Rows without an answer are not saved anywhere: they stay out of every total. "Download what's left"
 * writes them back out in the same columns, to finish later and load again.
 *
 * open({ rows, name, skip, onClose }) starts from the bank feed's rows instead of a file (bank-feed.js, 2026-12-28): the
 * same sorting, the same one yes. skip(ref) is "Not a cost". Rows left alone stay waiting there, so there is no
 * download, and a category taken from last time can be changed.
 *
 * Loaded by expenses.js on the first press (openBulkImport), which also checks the flag and who may use it.
 * Exposes window.NBDExpenseImport { open }.
 */
(function () {
  'use strict';
  if (window.NBDExpenseImport) return;

  const L = () => window.NBDExpenseImportLogic, EC = () => window.ExpenseConfig, EX = () => window.Expenses;
  const flag = (n) => !!(window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled(n));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PAGE = 60;
  let S = null;

  // -- the rows as they stand, with the answers given here --------------------
  function localYmd(v) {
    const d = !v ? null : typeof v.toDate === 'function' ? v.toDate() : new Date(v);
    return d && !isNaN(d) ? d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') : '';
  }
  const answered = () => S.rows.map((r) => (S.fix[r.line] ? Object.assign({}, r, S.fix[r.line]) : r));
  function sort() {
    S.now = answered();
    S.results = L().classify(S.now, { leads: S.leads, ledger: S.ledger, creditsOn: flag('costCredits'), confirm: S.confirm, relatedKnown: (id) => S.ledger.some((e) => e.id === id) });
    // The server saw something the page had not: show its answer until the next change here.
    if (S.server) S.results = S.results.map((o) => { const x = S.server[o.line]; return x ? Object.assign({}, o, { status: x.status, reasons: x.reasons, notes: x.notes, final: x.final, ask: x.ask }) : o; });
    S.sum = L().totals(S.now, S.results, (line) => !S.off[line]);
  }
  function changed() { S.server = null; S.msg = ''; sort(); draw(); }

  const TABS = [
    ['ready', 'Ready', ['ready'], 'These will be saved when you press the button below.'],
    ['review', 'Needs an answer', ['review'], 'Not saved until you answer. They stay out of every total.'],
    ['check', 'Check these', ['repeat', 'possible'], 'Left out unless you say they belong.'],
    ['dup', 'Already in', ['duplicate'], 'Left out, so nothing is counted twice.'],
    ['bad', "Can't read", ['rejected'], 'Fix these in the file and load it again.']
  ];
  const linesIn = (tab) => { const st = TABS.find((t) => t[0] === tab)[2]; return S.results.map((o, i) => i).filter((i) => st.indexOf(S.results[i].status) !== -1); };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  const money = (c) => L().money(c);

  // -- drawing -------------------------------------------------------------
  function pickHtml() {
    const past = !S.imports ? '' : S.imports.length ? '<h4 class="xi-h">Past imports</h4>' + S.imports.map((b) => '<div class="xi-past"><div><b>' + esc(b.fileName || 'CSV file') + '</b><div class="xi-sub">' +
      esc(b.atMs ? new Date(b.atMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' : '') + plural(b.count, 'cost') + ' · ' + esc(money(b.netCents)) + '</div></div>' +
      (b.status === 'undone' ? '<span class="ui-badge">Undone</span>' : '<button type="button" class="btn btn-ghost" data-xi="undo" data-id="' + esc(b.batchId) + '">Undo</button>') + '</div>').join('') : '';
    return '<p class="xi-lead">Load a year of costs from one CSV file. You see every row first, and nothing is saved until you press the button.</p>' +
      '<label class="ui-label-caps" for="xiFile">CSV file, up to ' + L().MAX_ROWS + ' rows</label><input id="xiFile" type="file" accept=".csv,text/csv" class="ui-input-lg">' +
      '<div class="xi-msg" role="alert">' + esc(S.msg) + '</div>' +
      '<details class="xi-help"><summary>What the file needs</summary><ul>' +
      '<li><b>date, amount, category, paidFrom:</b> needed on every row.</li>' +
      '<li><b>job:</b> a customer number or name. Leave it blank, or write Overhead, for a cost with no job.</li>' +
      '<li><b>vendor, note, receiptUrl:</b> optional.</li>' +
      '<li><b>externalRef:</b> the bank\'s own number for the charge. It tells two identical charges apart.</li>' +
      '<li><b>Refunds:</b> a negative amount, or a positive one with entryType set to credit.</li></ul></details>' + past;
  }

  function control(r, o) {
    const id = 'data-line="' + r.line + '"';
    const skip = S.bank && !o.final ? '<button type="button" class="btn ui-btn-quiet" data-xi="skip" ' + id + '>Not a cost</button>' : '';
    if (o.status === 'ready') {
      const back = S.fix[r.line] || S.confirm[r.line] ? '<button type="button" class="btn ui-btn-quiet" data-xi="back" ' + id + '>Change</button>'
        : S.bank ? '<button type="button" class="btn ui-btn-quiet" data-xi="ask" ' + id + '>Change</button>' : '';
      return skip + back + '<label class="xi-keep"><input type="checkbox" data-xi-keep ' + id + (S.off[r.line] ? '' : ' checked') + ' aria-label="Save row ' + r.line + '"></label>';
    }
    if ((o.status === 'possible' || o.status === 'duplicate' || o.status === 'repeat') && !o.final) return skip + '<button type="button" class="btn btn-ghost" data-xi="yes" ' + id + '>Save it anyway</button>';
    return skip;
  }
  function fields(r, o) {
    if (o.status !== 'review') return '';
    const line = r.line, id = (k) => 'xi-' + k + '-' + line;
    let h = '';
    if (o.needs.vendor) h += '<div><label class="ui-label-caps" for="' + id('v') + '">Paid to</label><input id="' + id('v') + '" class="ui-input-lg" type="text" maxlength="120" data-xi-fix="vendor" data-line="' + line + '" placeholder="Who was paid" value=""></div>';
    if (o.needs.category) h += '<div><label class="ui-label-caps" for="' + id('c') + '">Category</label><select id="' + id('c') + '" class="ui-input-lg" data-xi-fix="category" data-line="' + line + '"><option value="">Pick one</option>' +
      EC().CATEGORIES.filter((c) => c.key !== 'mileage').map((c) => '<option value="' + c.key + '">' + esc(c.label) + '</option>').join('') + '</select></div>';
    if (o.needs.job) h += '<div><label class="ui-label-caps" for="' + id('j') + '">Job</label><input id="' + id('j') + '" class="ui-input-lg" type="text" list="xiJobs" autocomplete="off" data-xi-fix="job" data-line="' + line + '" placeholder="Customer, or Overhead" value="' + esc(r.job) + '"></div>';
    return h ? '<div class="xi-fields">' + h + '</div>' : '';
  }
  function rowHtml(i) {
    const r = S.now[i], o = S.results[i], credit = r.entryType === 'credit';
    const where = o.lead ? o.lead.name : o.costType === 'overhead' ? 'Overhead' : 'No job yet';
    const bits = [S.bank ? '' : 'Row ' + r.line, r.date ? (+r.date.slice(5, 7)) + '/' + (+r.date.slice(8, 10)) + '/' + r.date.slice(0, 4) : '', r.category ? EC().labelFor(r.category) : r.categoryText || 'No category', o.status === 'rejected' ? '' : where,
      ((EC().PAID_FROM.find((p) => p.key === r.paidFrom)) || {}).label].filter(Boolean);
    return '<li class="xi-row' + (o.status === 'ready' && S.off[r.line] ? ' is-off' : '') + '"><div class="xi-main"><div class="xi-top"><b>' + esc(r.vendor || 'No payee') + '</b>' + (credit ? ' <span class="ui-badge is-success">Refund</span>' : '') + '</div>' +
      '<div class="xi-sub">' + bits.map(esc).join(' · ') + '</div>' +
      (o.status !== 'ready' && o.reasons.length ? '<div class="xi-why">' + o.reasons.map(esc).join('. ') + '</div>' : '') +
      (o.notes.length ? '<div class="xi-sub">' + o.notes.map(esc).join('. ') + '</div>' : '') +
      (r.hint && o.status === 'review' ? '<div class="xi-sub">From the file: ' + esc(r.hint) + '</div>' : '') + fields(r, o) + '</div>' +
      '<div class="xi-side"><span class="xi-amt">' + (r.cents ? esc(money((credit ? -1 : 1) * L().total(r))) : '') + '</span>' + control(r, o) + '</div></li>';
  }
  // Identical charges with their own references are one question, not fourteen.
  function groupHtml(idx) {
    const r = S.now[idx[0]], n = idx.length + 1;
    return '<li class="xi-row"><div class="xi-main"><div class="xi-top"><b>' + esc(r.vendor || 'No payee') + '</b> <span class="ui-badge is-warn">' + n + ' the same</span></div>' +
      '<div class="xi-why">' + n + ' charges of ' + esc(money(L().total(r))) + ' on ' + (+r.date.slice(5, 7)) + '/' + (+r.date.slice(8, 10)) + ', each with its own bank reference. One is counted already. Are the other ' + idx.length + ' separate charges?</div>' +
      (S.bank ? '' : '<div class="xi-sub">Rows ' + idx.slice(0, 20).map((i) => S.now[i].line).join(', ') + (idx.length > 20 ? ' and more' : '') + '</div>') + '</div>' +
      '<div class="xi-side"><span class="xi-amt">' + esc(money(idx.reduce((s, i) => s + L().total(S.now[i]) * (S.now[i].entryType === 'credit' ? -1 : 1), 0))) + '</span><button type="button" class="btn btn-ghost" data-xi="yes" data-line="' + idx.map((i) => S.now[i].line).join(',') + '">Yes, separate</button></div></li>';
  }
  function listHtml() {
    const all = linesIn(S.tab), units = [], seen = {};
    all.forEach((i) => {
      const g = S.results[i].status === 'repeat' && S.results[i].group;
      if (!g) units.push(() => rowHtml(i));
      else if (!seen[g]) { seen[g] = true; const idx = all.filter((k) => S.results[k].status === 'repeat' && S.results[k].group === g); units.push(() => groupHtml(idx)); }
    });
    if (!units.length) return '<p class="xi-none">Nothing here.</p>';
    return '<ul class="xi-list">' + units.slice(0, S.shown).map((f) => f()).join('') + '</ul>' +
      (units.length > S.shown ? '<button type="button" class="btn btn-ghost xi-more" data-xi="more">Show ' + Math.min(PAGE, units.length - S.shown) + ' more of ' + (units.length - S.shown) + '</button>' : '');
  }
  function reviewHtml() {
    const t = S.sum, n = t.ready, left = S.results.filter((o) => ['review', 'repeat', 'possible', 'rejected'].indexOf(o.status) !== -1).length;
    const tabs = TABS.filter((x) => x[0] === 'ready' || linesIn(x[0]).length);
    if (!tabs.some((x) => x[0] === S.tab)) S.tab = 'ready';
    const cell = (label, count, cents) => '<div class="xi-stat"><span>' + label + '</span><b>' + esc(money(cents)) + '</b><span>' + plural(count, 'row') + '</span></div>';
    return '<p class="xi-lead"><b>' + esc(S.fileName) + ':</b> ' + plural(t.rows, S.bank ? 'charge' : 'row') + ', ' + n + ' ready to save.</p>' +
      '<div class="xi-stats">' + cell('Overhead', t.overheadRows, t.overheadCents) + cell('Job costs', t.jobRows, t.jobCents) + cell('Refunds', t.creditRows, -t.creditCents) + cell('Total to save', n, t.netCents) + '</div>' +
      '<div class="xi-tabs" role="group" aria-label="Show rows">' + tabs.map((x) => '<button type="button" class="ui-chip' + (S.tab === x[0] ? ' is-on' : '') + '" aria-pressed="' + (S.tab === x[0]) + '" data-xi="tab" data-tab="' + x[0] + '">' + x[1] + ' <b>' + linesIn(x[0]).length + '</b></button>').join('') + '</div>' +
      '<p class="xi-sub">' + (S.bank && S.tab === 'bad' ? 'Log these by hand if they are costs.' : TABS.find((x) => x[0] === S.tab)[3]) + '</p>' + listHtml() +
      '<datalist id="xiJobs"><option value="Overhead">No job</option>' + S.leads.filter((l) => !l.deleted).map((l) => '<option value="' + esc(l.number || l.id) + '">' + esc(l.name) + '</option>').join('') + '</datalist>' +
      '<div class="xi-foot"><div class="xi-msg" role="alert">' + esc(S.msg) + '</div>' +
      (left && !S.bank ? '<button type="button" class="btn btn-ghost" data-xi="left">Download what\'s left (' + left + ')</button>' : '') +
      '<button type="button" class="btn btn-orange" data-xi="save"' + (n && !S.busy ? '' : ' disabled') + '>' + (S.busy ? 'Saving…' : 'Save ' + plural(n, 'cost') + ', ' + esc(money(t.netCents))) + '</button></div>';
  }
  function doneHtml() {
    const d = S.done;
    return '<div class="ui-empty"><div class="ui-empty-title">' + (d.undone ? 'That import is undone' : plural(d.count, 'cost') + ' saved') + '</div><div class="ui-empty-body">' +
      (d.undone ? plural(d.count, 'cost') + ' taken back out of every total. ' + (S.bank ? 'The charges are waiting in the bank feed again.' : 'The same file can be loaded again.') : esc(money(d.netCents)) + ' is in your expenses now.' + (d.left ? ' ' + plural(d.left, 'row') + ' still ' + (d.left === 1 ? 'needs' : 'need') + ' an answer and ' + (d.left === 1 ? "isn't" : "aren't") + ' saved.' + (S.bank ? ' ' + (d.left === 1 ? 'It stays' : 'They stay') + ' in the bank feed.' : '') : '')) + '</div></div>' +
      '<div class="xi-msg" role="alert">' + esc(S.msg) + '</div>' +
      '<div class="xi-foot">' + (d.left && !S.bank ? '<button type="button" class="btn btn-ghost" data-xi="left">Download what\'s left (' + d.left + ')</button>' : '') +
      (d.undone ? '' : '<button type="button" class="btn btn-ghost" data-xi="undo" data-id="' + esc(d.batchId) + '">Undo this import</button>') + '<button type="button" class="btn btn-orange" data-xi="close">Done</button></div>';
  }
  function draw() {
    const el = document.getElementById('xiBody');
    if (!el || !S) return;
    const list = el.querySelector('.xi-list'), top = list ? list.scrollTop : 0, same = el.dataset.tab === S.tab;
    const at = el.contains(document.activeElement) ? document.activeElement.id : '';
    el.innerHTML = S.done ? doneHtml() : S.rows && S.sum ? reviewHtml() : S.bank ? '<div class="xi-msg" role="alert">' + esc(S.msg) + '</div>' : pickHtml();
    el.dataset.tab = S.tab;
    const next = el.querySelector('.xi-list');
    if (next && same) next.scrollTop = top;
    const back = at && document.getElementById(at);
    if (back) back.focus({ preventScroll: true });
  }

  // -- actions -------------------------------------------------------------
  const call = (data) => window._httpsCallable(window._functions, 'expenseImport')(data).then((r) => r.data);
  const ask = (o) => (window.nbdConfirm ? window.nbdConfirm(o) : Promise.resolve(window.confirm(o.title + '\n\n' + o.message)));
  const why = (e) => (e && e.message && !/^internal$/i.test(e.message) ? e.message : 'That did not go through.');
  function newId() { const b = new Uint8Array(18); window.crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''); }

  async function readFile(file) {
    const fail = (m) => { if (S) { S.msg = m; draw(); } };
    if (!file) return;
    if (file.size > L().MAX_BYTES) return fail('That file is over 1 MB.');
    let text = '';
    try { text = await file.text(); } catch (e) { return fail('Could not read that file.'); }
    if (!S) return;
    const c = EC();
    const key = (list) => (v) => { const n = String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); const hit = n && list.find((x) => x.key.replace(/_/g, ' ') === n || x.label.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === n); return hit ? hit.key : ''; };
    const p = L().parse(text, { categoryKey: key(c.CATEGORIES), paidFromKey: c.paidFromKey, entryTypeKey: c.entryTypeKey });
    if (p.error) return fail(p.error);
    return begin(p.rows, file.name);
  }
  async function begin(rows, name) {
    const fail = (m) => { if (S) { S.msg = m; draw(); } };
    S.msg = 'Checking against your saved costs…'; draw();
    await EX().refresh(); // the freshest ledger this page can see; the server looks again before it saves
    if (!S) return;
    if (EX().loadFailed()) return fail('Your saved costs did not load, so repeats can\'t be checked. Try again in a minute.');
    Object.assign(S, { rows: rows, fileName: name, batchId: newId(), fix: {}, confirm: {}, off: {}, server: null, msg: '', shown: PAGE,
      leads: (window._leads || []).filter((l) => l && l.id).map((l) => L().leadRow(l.id, l, localYmd)), ledger: EX().list().map((e) => L().ledgerRow(e.id, e, localYmd)) });
    sort();
    S.tab = S.sum.ready ? 'ready' : 'review';
    draw();
  }

  async function save() {
    const take = S.results.filter((o) => o.status === 'ready' && !S.off[o.line]).map((o) => o.line), t = S.sum;
    if (!take.length || S.busy) return;
    const yes = await ask({ title: 'Save ' + plural(t.ready, 'cost') + '?', message: money(t.netCents) + ' in total: ' + money(t.overheadCents) + ' overhead, ' + money(t.jobCents) + ' job costs' + (t.creditCents ? ', ' + money(-t.creditCents) + ' refunds' : '') + '. You can undo the whole import afterwards.', confirmText: 'Save them', cancelText: 'Not yet' });
    if (!yes || !S || S.busy) return;
    S.busy = true; S.msg = ''; draw();
    const st = S;
    // Rows the file itself got wrong stay here; everything else goes, so the server sorts the same set.
    const send = st.now.filter((r) => !r.errors.length).map((r) => { const x = Object.assign({}, r); delete x.errors; delete x.hint; return x; });
    try {
      const r = await call({ action: 'commit', batchId: st.batchId, fileName: st.fileName, rows: send, confirm: st.confirm, take: take, expect: { count: t.ready, netCents: t.netCents } });
      st.busy = false;
      if (r.saved) {
        st.done = { count: r.count, netCents: r.netCents, batchId: st.batchId, left: st.results.filter((o) => ['review', 'repeat', 'possible', 'rejected'].indexOf(o.status) !== -1).length };
        tellPage();
      } else {
        st.server = {}; (r.rows || []).forEach((x) => { st.server[x.line] = x; });
        if (S === st) sort();
        st.msg = 'Nothing was saved. Your costs changed since you opened this, so some rows moved. Look again, then save.';
      }
    } catch (e) {
      st.busy = false;
      st.msg = why(e) + ' Press save again: the same import can\'t be saved twice.';
    }
    if (S === st) draw();
  }
  async function undo(id) {
    if (S.busy) return;
    const yes = await ask({ title: 'Undo this import?', message: 'Every cost it saved comes out of your totals, including any you changed since. Nothing else is touched.', confirmText: 'Undo it', cancelText: 'Keep it', danger: true });
    if (!yes || !S) return;
    const st = S; st.busy = true;
    try { const r = await call({ action: 'undo', batchId: id }); st.done = { undone: true, count: r.count }; st.msg = ''; tellPage(); }
    catch (e) { st.msg = why(e); }
    st.busy = false;
    if (S === st) draw();
  }
  // "Not a cost": the bank feed remembers it, and the row leaves this screen.
  async function skip(line) {
    const st = S, row = st.rows.find((x) => String(x.line) === line);
    if (!row) return;
    st.busy = true;
    try {
      await st.bank.skip(row.ref);
      st.rows = st.rows.filter((x) => x !== row);
      delete st.fix[line]; delete st.confirm[line]; delete st.off[line];
      st.server = null; st.msg = '';
    } catch (e) { st.msg = why(e); }
    st.busy = false;
    if (S === st) { sort(); draw(); }
  }
  function tellPage() {
    if (EX()) EX().refresh();
    try { window.dispatchEvent(new CustomEvent('nbd:expenses-changed')); } catch (_) { /* old browser */ }
  }
  function downloadLeft() {
    const cols = ['job', 'vendor', 'date', 'amount', 'salesTax', 'category', 'costType', 'paidFrom', 'entryType', 'receiptUrl', 'note', 'creditRef', 'reason', 'relatedExpenseId', 'relatedExternalRef', 'externalRef', 'why'];
    const usd = (c) => (c / 100).toFixed(2);
    const rows = S.now.map((r, i) => [r, S.results[i]]).filter((x) => ['review', 'repeat', 'possible', 'rejected'].indexOf(x[1].status) !== -1).map((x) => {
      const r = x[0];
      return [r.job, r.vendor, r.date, r.cents ? usd(r.cents) : '', r.taxCents ? usd(r.taxCents) : '', r.category || r.categoryText, r.costType, r.paidFrom, r.entryType, r.receiptUrl, r.note, r.creditRef, r.reason, r.relatedExpenseId, r.relatedRef, r.ref,
        x[1].reasons.concat(r.hint ? [r.hint] : []).join('. ')].map(EX().csvCell).join(',');
    });
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([cols.join(',') + '\n' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' }));
    a.href = url; a.download = 'left-to-fix-' + String(S.fileName).replace(/\.csv$/i, '').replace(/[^\w.-]+/g, '-') + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function open(bank) {
    if (!L() || !window._user || document.getElementById('xiOverlay')) return;
    S = { rows: null, msg: '', tab: 'ready', shown: PAGE, imports: null, busy: false, bank: bank && Array.isArray(bank.rows) ? bank : null };
    const ov = document.createElement('div');
    ov.id = 'xiOverlay'; ov.className = 'modal-bg';
    ov.innerHTML = '<div class="modal xi-modal' + (S.bank ? ' is-bank' : '') + '"><button type="button" class="modal-close" data-xi="close" title="Close" aria-label="Close">✕</button><h3 class="exx-m0-ffbarlowco-fs26px">' + (S.bank ? 'Review bank charges' : 'Import costs') + '</h3><div id="xiBody"></div></div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', onClick);
    ov.addEventListener('change', onChange);
    if (window.nbdModal) window.nbdModal.open(ov, { onClose: teardown }); else ov.classList.add('open');
    if (S.bank) return void begin(S.bank.rows, S.bank.name || 'Bank feed');
    draw();
    const st = S;
    call({ action: 'list' }).then((r) => { st.imports = r.imports || []; if (S === st && !st.rows && !st.done) draw(); }).catch(() => { /* past imports are extra; the import works without them */ });
  }
  function teardown() { const ov = document.getElementById('xiOverlay'), was = S && S.bank; if (ov) ov.remove(); S = null; if (was && was.onClose) was.onClose(); }
  function close() { const ov = document.getElementById('xiOverlay'); if (ov && window.nbdModal) window.nbdModal.close(ov); teardown(); }

  function onClick(ev) {
    const t = ev.target.closest && ev.target.closest('[data-xi]');
    if (!t || !S) return;
    const a = t.dataset.xi, lines = String(t.dataset.line || '').split(',').filter(Boolean);
    if (a === 'close') return close();
    if (S.busy) return;
    if (a === 'tab') { S.tab = t.dataset.tab; S.shown = PAGE; draw(); }
    else if (a === 'more') { S.shown += PAGE; draw(); }
    else if (a === 'yes') { lines.forEach((l) => { const o = S.results.find((x) => x.line === +l); S.confirm[l] = (S.confirm[l] || []).concat(o.ask); }); changed(); }
    else if (a === 'back') { lines.forEach((l) => { delete S.confirm[l]; delete S.fix[l]; }); changed(); }
    else if (a === 'ask') { S.fix[lines[0]] = { category: '', categoryText: '' }; S.tab = 'review'; changed(); }
    else if (a === 'skip') skip(lines[0]);
    else if (a === 'left') downloadLeft();
    else if (a === 'save') save();
    else if (a === 'undo') undo(t.dataset.id);
  }
  function onChange(ev) {
    const t = ev.target;
    if (!S || S.busy) return;
    if (t.id === 'xiFile') return void readFile(t.files && t.files[0]);
    const line = t.dataset && t.dataset.line;
    if (!line) return;
    if ('xiKeep' in t.dataset) { if (t.checked) delete S.off[line]; else S.off[line] = true; S.sum = L().totals(S.now, S.results, (l) => !S.off[l]); draw(); return; }
    if (t.dataset.xiFix) {
      const f = S.fix[line] = S.fix[line] || {}, k = t.dataset.xiFix;
      f[k] = t.value.trim();
      // Naming a job (or overhead) here settles a cost type the file had guessed.
      if (k === 'job') f.costType = '';
      setTimeout(() => { if (S) changed(); }, 0); // after a Tab has landed in the next box, so draw() can keep it there
    }
  }

  window.NBDExpenseImport = { open: open };
})();
