/**
 * bank-feed.js: Expenses -> Bank feed (flag bankFeed, J-089, 2026-12-28). Three screens in one window:
 * connect, pick the accounts, then what is waiting. "Review" hands the charges to the cost import's own screen
 * (expense-import.js), so nothing becomes a cost without the same look and the same one yes.
 *
 * The server (functions/bank-feed.js) answers only the owner's own login. The setup token typed here works once
 * and is traded for the real key on the server; that key never comes to the browser. No balance is shown
 * or stored, and nothing here can move money.
 *
 * Loaded by expenses.js on the first press. Exposes window.NBDBankFeed { open }.
 */
(function () {
  'use strict';
  if (window.NBDBankFeed) return;

  const L = () => window.NBDExpenseImportLogic;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  const day = (ymd) => (/^\d{4}-\d\d-\d\d$/.test(ymd) ? +ymd.slice(5, 7) + '/' + +ymd.slice(8, 10) + '/' + ymd.slice(0, 4) : '');
  const why = (e) => (e && e.message && !/^internal$/i.test(e.message) ? e.message : 'That did not go through. Try again.');
  const call = (data) => window._httpsCallable(window._functions, 'bankFeed')(data).then((r) => r.data);
  const ask = (o) => (window.nbdConfirm ? window.nbdConfirm(o) : Promise.resolve(window.confirm(o.title + '\n\n' + o.message)));
  function today() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  let S = null; // { f: the server's answer, step: '' | 'pick' | 'gone', msg, busy }

  // -- the three screens ----------------------------------------------------
  function connectHtml() {
    if (!S.f.ready) return '<p class="xi-lead">The bank feed is not set up on the server yet. It turns on with the next NBD Pro update.</p>';
    return '<p class="xi-lead">See your business account\'s charges here, ready to file as costs. NBD Pro can only read them. It can\'t move money.</p>' +
      '<ol class="bf-steps"><li>Open an account at <a href="https://beta-bridge.simplefin.org/" target="_blank" rel="noopener noreferrer">SimpleFIN</a>, the service that reads the bank.</li>' +
      '<li>Add your bank there, and share only the business account.</li><li>Make a setup token there and paste it below. It works once.</li></ol>' +
      '<label class="ui-label-caps" for="bfToken">Setup token</label><input id="bfToken" class="ui-input-lg" type="password" autocomplete="off" spellcheck="false" maxlength="2000">' +
      '<p class="xi-sub">Never paste a bank password here. NBD Pro doesn\'t need it.</p>' + foot('<button type="button" class="btn btn-orange" data-bf="connect"' + off() + '>' + (S.busy ? 'Connecting…' : 'Connect') + '</button>');
  }
  function pickHtml() {
    const f = S.f, a = f.accounts || [];
    if (!a.length) return '<p class="xi-lead">SimpleFIN is connected, but it shows no account yet. Add your bank on its site, then look again.</p>' + foot('<button type="button" class="btn btn-ghost" data-bf="disconnect"' + off() + '>Disconnect</button><button type="button" class="btn btn-orange" data-bf="look"' + off() + '>Look again</button>');
    return '<p class="xi-lead">Pick the business accounts. NBD Pro never reads the ones you leave out.</p><ul class="xi-list bf-accounts">' +
      a.map((x, i) => '<li class="xi-row"><label class="bf-pick"><input type="checkbox" data-bf-acct="' + i + '"' + (f.picked[x.id] ? ' checked' : '') + '><span><b>' + esc(x.name) + '</b><span class="xi-sub">' + esc(x.bank) + '</span></span></label>' +
        '<select class="ui-input-lg bf-paid" data-bf-paid="' + i + '" aria-label="What ' + esc(x.name) + ' is"><option value="business_debit_card">Checking / debit card</option><option value="business_credit_card"' + (f.picked[x.id] === 'business_credit_card' ? ' selected' : '') + '>Credit card</option></select></li>').join('') + '</ul>' +
      '<div class="bf-since"><label class="ui-label-caps" for="bfSince">Read charges from</label><input id="bfSince" class="ui-input-lg" type="date" max="' + today() + '" value="' + esc(f.since || today()) + '">' +
      '<p class="xi-sub">Pick the day after your cost file ends, so the two don\'t overlap.</p></div>' +
      foot((Object.keys(f.picked).length ? '<button type="button" class="btn btn-ghost" data-bf="home">Back</button>' : '') + '<button type="button" class="btn btn-orange" data-bf="accounts"' + off() + '>' + (S.busy ? 'Saving…' : 'Use these accounts') + '</button>');
  }
  function lineHtml(x, button, label) {
    return '<li class="xi-row"><div class="xi-main"><div class="xi-top">' + esc(x.vendor || 'No name') + '</div><div class="xi-sub">' + day(x.date) + '</div></div><div class="xi-side"><span class="xi-amt">' + esc(L().money(Math.abs(x.cents))) + '</span>' +
      '<button type="button" class="btn btn-ghost" data-bf="' + button + '" data-ref="' + esc(x.ref) + '"' + off() + '>' + label + '</button></div></li>';
  }
  function homeHtml() {
    const f = S.f, n = f.waiting || 0, names = f.accounts.filter((a) => f.picked[a.id]).map((a) => a.name).join(', ');
    const said = [f.problem].concat(f.notices || []).filter(Boolean);
    const box = (key, title, body) => '<details class="xi-help"' + (S.open[key] ? ' open' : '') + ' data-bf-box="' + key + '"><summary>' + title + '</summary>' + body + '</details>';
    return '<div class="bf-now"><b class="bf-count">' + n + '</b><span>' + (n === 1 ? 'charge is' : 'charges are') + ' waiting for you</span></div>' +
      '<p class="xi-sub">' + esc(names) + (f.lastPullMs ? ' · checked ' + esc(new Date(f.lastPullMs).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) : '') + '</p>' +
      (said.length ? '<div class="xi-why">' + said.map(esc).join('<br>') + '</div>' : '') +
      (f.moneyInCount ? box('in', 'Money in, left out (' + f.moneyInCount + ')', '<p class="xi-sub">Money coming in is not a cost. If one is a store refund, say so and it joins the charges.</p><ul class="xi-list">' + f.moneyIn.map((x) => lineHtml(x, 'refund', "It's a refund")).join('') + '</ul>') : '') +
      (f.skipped && f.skipped.length ? box('skip', 'Marked "Not a cost" (' + f.skipped.length + ')', '<ul class="xi-list">' + f.skipped.map((x) => lineHtml(x, 'back', 'Put it back')).join('') + '</ul>') : '') +
      foot('<button type="button" class="btn ui-btn-quiet" data-bf="disconnect"' + off() + '>Disconnect</button><button type="button" class="btn btn-ghost" data-bf="pick">Accounts</button><button type="button" class="btn btn-ghost" data-bf="fresh"' + off() + '>' + (S.busy ? 'Checking…' : 'Check now') + '</button>' +
        '<button type="button" class="btn btn-orange" data-bf="review"' + (n && !S.busy ? '' : ' disabled') + '>Review ' + plural(n, 'charge') + '</button>');
  }
  function goneHtml() {
    return '<div class="ui-empty"><div class="ui-empty-title">Disconnected</div><div class="ui-empty-body">NBD Pro has erased its key and every charge that was waiting. Costs you saved are still in your expenses.</div></div>' +
      (S.gone.length ? '<p class="xi-lead"><b>Finish at the other end:</b></p><ol class="bf-steps">' + S.gone.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ol>' : '') +
      foot('<button type="button" class="btn btn-orange" data-bf="close">Done</button>');
  }
  const off = () => (S.busy ? ' disabled' : '');
  const foot = (buttons) => '<div class="xi-foot"><div class="xi-msg" role="alert">' + esc(S.msg) + '</div>' + buttons + '</div>';
  function draw() {
    const el = document.getElementById('bfBody');
    if (!el || !S) return;
    el.innerHTML = !S.f ? '<div class="xi-msg" role="status">' + esc(S.msg || 'Opening…') + '</div>' : S.step === 'gone' ? goneHtml() : !S.f.connected ? connectHtml()
      : S.step === 'pick' || !Object.keys(S.f.picked).length ? pickHtml() : homeHtml();
  }

  // -- actions -------------------------------------------------------------
  // One press at a time. What was typed stays on the screen when the server says no.
  async function go(work) {
    if (!S || S.busy) return;
    const st = S; st.busy = true; st.msg = '';
    document.querySelectorAll('#bfBody [data-bf]').forEach((b) => { b.disabled = true; });
    let fail = '';
    try { await work(st); } catch (e) { fail = why(e); }
    st.busy = false;
    if (S !== st) return;
    if (!fail) return draw();
    st.msg = fail;
    if (!st.f) return draw();
    document.querySelectorAll('#bfBody [data-bf]').forEach((b) => { b.disabled = b.dataset.bf === 'review' && !(st.f.waiting > 0); });
    const box = document.querySelector('#bfBody .xi-msg'); if (box) box.textContent = fail;
  }
  const load = (fresh) => async (st) => { st.f = await call({ action: 'review', fresh: fresh }); };
  const connect = () => go(async (st) => {
    const token = (document.getElementById('bfToken') || {}).value || '';
    if (!token.trim()) throw new Error('Paste the setup token first.');
    try { st.f = await call({ action: 'connect', setupToken: token }); }
    // The token may have been taken before the answer was lost: ask the server where things stand.
    catch (e) { const f = await call({ action: 'status' }).catch(() => null); if (!f || !f.connected) throw e; st.f = f; }
    st.step = 'pick';
  });
  const useAccounts = () => go(async (st) => {
    const picks = [...document.querySelectorAll('[data-bf-acct]')].filter((x) => x.checked).map((x) => ({ id: st.f.accounts[+x.dataset.bfAcct].id, paidFrom: document.querySelector('[data-bf-paid="' + x.dataset.bfAcct + '"]').value }));
    if (!picks.length) throw new Error('Pick at least one account.');
    st.f = await call({ action: 'accounts', picks: picks, since: document.getElementById('bfSince').value });
    st.step = '';
    await load(true)(st);
  });
  const mark = (ref, as) => go(async (st) => { await call({ action: 'mark', ref: ref, as: as }); await load(false)(st); });
  async function disconnect() {
    const yes = await ask({ title: 'Disconnect the bank?', message: 'NBD Pro erases its key and the charges still waiting. Costs you already saved stay.', confirmText: 'Disconnect', cancelText: 'Keep it', danger: true });
    if (yes) go(async (st) => { const r = await call({ action: 'disconnect' }); st.step = 'gone'; st.gone = r.steps || []; });
  }
  function review() {
    const rows = S.f.rows || [];
    close();
    window.NBDExpenseImport.open({ rows: rows, name: 'Bank feed', skip: (ref) => call({ action: 'mark', ref: ref, as: 'skipped' }), onClose: open });
  }

  function open() {
    if (!window._user || !L() || document.getElementById('bfOverlay')) return;
    S = { f: null, step: '', msg: '', busy: false, gone: [], open: {} };
    const ov = document.createElement('div');
    ov.id = 'bfOverlay'; ov.className = 'modal-bg';
    ov.innerHTML = '<div class="modal xi-modal bf-modal"><button type="button" class="modal-close" data-bf="close" title="Close" aria-label="Close">✕</button><h3 class="exx-m0-ffbarlowco-fs26px">Bank feed</h3><div id="bfBody"></div></div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', onClick);
    ov.addEventListener('toggle', (ev) => { const k = ev.target.dataset && ev.target.dataset.bfBox; if (S && k) S.open[k] = ev.target.open; }, true);
    if (window.nbdModal) window.nbdModal.open(ov, { onClose: teardown }); else ov.classList.add('open');
    draw();
    go(async (st) => { st.f = await call({ action: 'status' }); if (st.f.connected && Object.keys(st.f.picked).length) await load(false)(st); });
  }
  function teardown() { const ov = document.getElementById('bfOverlay'); if (ov) ov.remove(); S = null; }
  function close() { const ov = document.getElementById('bfOverlay'); if (ov && window.nbdModal) window.nbdModal.close(ov); teardown(); }

  function onClick(ev) {
    const t = ev.target.closest && ev.target.closest('[data-bf]');
    if (!t || !S) return;
    const a = t.dataset.bf;
    if (a === 'close') return close();
    if (S.busy) return;
    if (a === 'connect') connect();
    else if (a === 'accounts') useAccounts();
    else if (a === 'look') go(async (st) => { st.f = await call({ action: 'refreshAccounts' }); });
    else if (a === 'pick') { S.step = 'pick'; S.msg = ''; go(async (st) => { const f = await call({ action: 'refreshAccounts' }); Object.assign(st.f, { accounts: f.accounts, picked: f.picked, since: f.since }); }); }
    else if (a === 'home') { S.step = ''; S.msg = ''; draw(); }
    else if (a === 'fresh') go(load(true));
    else if (a === 'refund') mark(t.dataset.ref, 'refund');
    else if (a === 'back') mark(t.dataset.ref, 'new');
    else if (a === 'disconnect') disconnect();
    else if (a === 'review') review();
  }

  window.NBDBankFeed = { open: open };
})();
