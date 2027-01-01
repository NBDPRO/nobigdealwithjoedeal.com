/**
 * job-crew-pay.js: "Crew and pay" on the customer page, under Production (flag jobCrewPay, off unless it is switched on,
 * 2026-12-31). It asks "Who's going?" before a job and "Who went, and what did you pay?" after, for the company's owner
 * only: firestore.rules gives companies/{id}/jobCrewPay and crewPeople to the owner's login and nobody else.
 *
 * A payment is an /expenses row like any other cost, saved in one step with the answer, so either both are saved or
 * neither is. Photos of a check, a Zelle screenshot or an invoice go where sub payment proofs already go
 * (receipts/{uid}/sub-proofs/, the owner's own files) through proof-photos.js: never beside the job's photos, never to
 * the customer page, and nothing here reads them. Saving moves no money and sends nothing.
 *
 * Loaded by production.js on the customer page, only with the flag on. The rules are in job-crew-pay-logic.js; the HTML
 * half here is pure too. Tests: tests/job-crew-pay-2026-12-31.test.js, job-crew-pay-ui-2026-12-31.test.js.
 */
(function (root) {
  'use strict';

  const L = () => (root && root.NBDJobCrewPayLogic) || (typeof require === 'function' ? require('./job-crew-pay-logic.js') : null);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  function dateOf(v) {
    if (!v) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : typeof v.toDate === 'function' ? v.toDate() : new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  const nice = (v) => { const d = dateOf(v); return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No date'; };

  // ── the screens, as text ──
  const act = (a, words, cls, more) => '<button type="button" class="btn ' + (cls || 'btn-ghost') + ' pr-small" data-jcp="' + a + '"' + (more || '') + '>' + words + '</button>';
  const chips = (k, i, pairs, on, label) => '<div class="jcp-chips" role="group" aria-label="' + esc(label) + '">' + pairs.map((p) =>
    '<button type="button" class="jcp-chip" data-jcp="set" data-k="' + k + '" data-i="' + i + '" data-v="' + esc(p[0]) + '" aria-pressed="' + (String(on) === String(p[0])) + '">' + esc(p[1]) + '</button>').join('') + '</div>';
  const input = (k, i, label, v, o) => '<label class="pr-field">' + esc(label) + '<input id="jcp-' + i + '-' + k + '" data-jcp-in="' + k + '" data-i="' + i + '" ' + (o || 'type="text" inputmode="decimal" autocomplete="off"') + ' value="' + esc(v) + '"></label>';
  const select = (k, i, label, pairs, on) => '<label class="pr-field">' + esc(label) + '<select id="jcp-' + i + '-' + k + '" data-jcp-in="' + k + '" data-i="' + i + '" data-redraw="1">' + pairs.map((p) => '<option value="' + esc(p[0]) + '"' + (String(on) === String(p[0]) ? ' selected' : '') + '>' + esc(p[1]) + '</option>').join('') + '</select></label>';
  const row = (a, b, cls) => '<div class="jcp-row' + (cls ? ' ' + cls : '') + '"><span>' + a + '</span><b>' + b + '</b></div>';

  const howSaid = (e) => (e.paidFrom && /card$/.test(e.paidFrom) ? 'Card' : L().labelIn(L().HOW, e.paymentMethod) || 'Not said') + (e.checkNumber ? ' ' + esc(e.checkNumber) : '');
  function paymentHtml(e, v) {
    const PP = root && root.NBDProofPhotos, open = v.voiding && v.voiding.id === e.id, paths = e.proofPaths || [];
    return '<div class="jcp-pay"><div class="jcp-row"><span>' + esc(nice(e.date)) + ', ' + howSaid(e) + '</span><b>' + L().usd((parseInt(e.amountCents, 10) || 0) * (e.entryType === 'credit' ? -1 : 1)) + '</b></div>'
      + (e.splitCents ? '<div class="pr-muted">Part of one ' + L().usd(e.splitCents) + ' payment over several jobs</div>' : '')
      + (e.note ? '<div class="pr-muted">' + esc(e.note) + '</div>' : '') + (PP && PP.thumbsHtml ? PP.thumbsHtml(paths) : '')
      + (e.userId !== v.uid ? '' : open
        ? '<div class="pr-edit">' + (e.splitCents ? '<div class="pr-warn">This takes the whole ' + L().usd(e.splitCents) + ' payment off every job it covers.</div>' : '') + '<label class="pr-field pr-field-wide">Why cross it out?<input id="jcpWhy" type="text" maxlength="200" autocomplete="off" value="' + esc(v.voiding.why) + '"></label>' + act('void-yes', 'Cross it out', 'btn-orange', ' data-id="' + esc(e.id) + '"') + act('void-no', 'Keep it') + '</div>'
        : '<div class="pr-row">' + act('proof', paths.length || e.note ? 'Note and photos' : 'Add a note or photo', '', ' data-id="' + esc(e.id) + '"') + act('void', 'Cross out', '', ' data-id="' + esc(e.id) + '"') + '</div>') + '</div>';
  }

  /** The panel on the customer page. v: { rec, job, now, stand, priceCents, uid, voiding, said, busy } */
  function panelHtml(v) {
    const G = L(), s = v.stand, r = v.rec || {}, due = G.dueOf(r, v.job, v.now), dis = v.busy ? ' disabled' : '';
    let h = '';
    if (due.ask && !due.later) {
      const after = due.ask === 'after';
      h += '<div class="jcp-ask"><div class="jcp-q">' + (after ? 'Who went, and what did you pay?' : 'Who’s going?') + '</div><div class="pr-muted">'
        + (v.job.end ? (after ? 'The work days ended ' : 'Work is set for ') + esc(nice(after ? v.job.end : v.job.start)) + '. ' : '') + (r.skips ? 'You put this off ' + G.count(r.skips, 'time') + '.' : '') + '</div><div class="pr-row">'
        + act(after ? 'did' : 'plan', 'Answer', 'btn-orange', dis) + act(after ? 'did-none' : 'plan-none', 'Just me, no crew', '', dis) + act('later', 'Ask me later', '', dis) + '</div></div>';
    }
    h += s.people.map((p) => {
      const l = p.did || p.plan, gone = s.answered && !p.did && p.plan;
      return '<div class="jcp-person"><div class="jcp-row"><b>' + esc(p.name) + '</b><b>' + (gone ? 'Didn’t go' : G.usd(s.answered ? p.costCents : Math.max(p.planCents, p.paidCents))) + '</b></div>'
        + '<div class="pr-muted">' + [l && !gone ? (s.answered ? '' : 'Planned: ') + esc(G.sayLine(l)) : '', p.did && p.plan && p.planCents !== p.earnedCents ? 'planned ' + G.usd(p.planCents) : '', p.owedCents ? '<span class="jcp-owed">you still owe ' + G.usd(p.owedCents) + '</span>' : p.paidCents && s.answered ? 'paid' : ''].filter(Boolean).join(', ') + '</div>'
        + p.payments.map((e) => paymentHtml(e, v)).join('') + '</div>';
    }).join('');
    if (s.others.length) h += '<div class="jcp-person"><b>Other labor on this job</b>' + s.others.map((e) => '<div class="pr-muted">' + esc(e.supplier || 'No name') + '</div>' + paymentHtml(e, v)).join('') + (s.owedCents ? '<div class="pr-warn">If one of these is someone above, their pay is in the labor twice. Fix the name on the payment in Expenses.</div>' : '') + '</div>';
    if (r.didState === 'none' || (!r.didState && r.planState === 'none')) h += '<div class="pr-muted">Just you on this one, no crew.</div>';
    h += '<div class="pr-row">' + (r.didState ? act('did', 'Change who went or their pay', '', dis) : act('plan', r.planState ? 'Change the plan' : 'Plan who’s going', '', dis) + act('did', 'Say who went', '', dis)) + act('pay', '+ Payment to crew or a sub', '', dis) + '</div>';

    const pct = (c) => { const n = G.pctOf(c, v.priceCents); return n == null ? '' : ' (' + n + '% of the price)'; };
    h += '<div class="jcp-sums">' + (v.priceCents ? row('Price on this job', G.usd(v.priceCents)) : '')
      + (s.answered ? row('Labor' + pct(s.laborCents), G.usd(s.laborCents)) : r.planState === 'people' ? row('Planned labor' + pct(s.planCents), G.usd(s.planCents)) : '')
      + (s.answered ? '' : s.paidCents ? row('Paid to crew so far', G.usd(s.paidCents)) : '')
      + row('Materials and other costs logged', G.usd(s.otherCents))
      + (s.owedCents ? row('Still owed to crew and subs', G.usd(s.owedCents), 'jcp-owed') : '')
      + (s.leftCents == null ? '' : row('Left after those, before overhead (' + (100 - G.pctOf(v.priceCents - s.leftCents, v.priceCents)) + '% of the price)', G.usd(s.leftCents), 'jcp-left')) + '</div>';
    h += !s.answered ? '<div class="pr-muted">Labor is missing until you say who went, so what’s left isn’t shown yet.</div>'
      : !s.otherCents ? '<div class="pr-warn">No materials or other costs are logged on this job, so what’s left can read too high.</div>' : '';
    if ((r.log || []).length) h += '<details class="jcp-log"><summary>What changed</summary><ul>' + r.log.slice().reverse().map((x) => '<li>' + esc(new Date(x.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ': ' + x.what) + '</li>').join('') + '</ul></details>';
    return h + '<div class="pr-muted">Only the owner’s login sees this. Saving here moves no money and sends nothing.</div>';
  }

  function payFields(f, i, sh) {
    const G = L();
    let h = chips('how', i, G.HOW.concat(sh.mode === 'pay' ? [] : [['', 'Not yet']]), f.how, 'How did you pay ' + f.name + '?');
    if (!f.how) return h;
    h += '<div class="pr-edit">' + input('now', i, 'Amount paid', f.now) + input('date', i, 'Day paid', f.date, 'type="date" max="' + sh.today + '"')
      + (f.how === 'check' ? input('checkNo', i, 'Check number', f.checkNo, 'type="text" inputmode="numeric" autocomplete="off" maxlength="20"') : '')
      + (f.how === 'card' ? select('card', i, 'Which card?', [['', 'Pick one']].concat(G.CARDS), f.card) : '')
      + input('payNote', i, 'Note', f.payNote, 'type="text" autocomplete="off" maxlength="400"') + '</div>'
      + '<div class="jcp-files">' + (f.files || []).map((x, n) => '<span class="jcp-file">' + esc(x.name || 'Photo') + '<button type="button" data-jcp="unfile" data-i="' + i + '" data-n="' + n + '" aria-label="Take off ' + esc(x.name || 'photo') + '">✕</button></span>').join('')
      + ((f.files || []).length < 6 ? act('file', 'Add a check photo, screenshot or invoice', '', ' data-i="' + i + '"') : '') + '</div>';
    if (f.dup) {
      h += '<div class="jcp-ask" role="alert"><div class="jcp-q">You may already have this one</div><div>' + esc(f.name) + ', ' + G.usd(parseInt(f.dup.amountCents, 10) || 0) + ', ' + howSaid(f.dup) + ', ' + esc(nice(f.dup.date)) + (f.dup.where ? ', on ' + esc(f.dup.where) : f.dup.leadId ? '' : ', with no job on it yet') + '.</div><div class="pr-row">'
        + act('dup-same', f.dup.leadId || f.dup.theirs ? 'Same payment, don’t add it' : 'Same payment, put it on this job', 'btn-orange', ' data-i="' + i + '"') + act('dup-new', 'No, this is another one', '', ' data-i="' + i + '"') + '</div></div>';
    }
    return h;
  }
  /** The other jobs one payment covers. f.others = [{ key, leadId, jobId, name, amount }], sh.jobs = this person's other jobs once read. */
  function splitHtml(f, sh) {
    const G = L(), list = f.others || [];
    if (!f.how) return '';
    if (!list.length) return '<div>' + act('split', 'This payment covers another job too') + '</div>';
    const got = G.splitOf(f.now, list), jobs = sh.jobs || [];
    return '<div class="jcp-lab">The other jobs it covers</div>' + (!sh.jobs ? '<div class="pr-muted">Looking for ' + esc(f.name) + '’s other jobs…</div>' : !jobs.length ? '<div class="pr-muted">' + esc(f.name) + ' isn’t on any other job here yet. Say who went on that job first, or put its part in from that job.</div>' : list.map((o, n) => '<div class="pr-edit"><label class="pr-field">Job<select data-jcp-split="job" data-n="' + n + '" id="jcp-split-job-' + n + '"><option value="">Pick one</option>' + jobs.map((j) => '<option value="' + esc(j.key) + '"' + (o.key === j.key ? ' selected' : '') + (list.some((x) => x !== o && x.key === j.key) ? ' disabled' : '') + '>' + esc(j.name) + '</option>').join('') + '</select></label>'
      + '<label class="pr-field">How much of it<input data-jcp-split="amount" data-n="' + n + '" id="jcp-split-amount-' + n + '" type="text" inputmode="decimal" autocomplete="off" value="' + esc(o.amount) + '"></label></div>').join(''))
      + '<div class="pr-muted" id="jcpSplitSay">' + esc(splitSay(got)) + '</div><div class="pr-row">' + (jobs.length > list.length && list.length < 4 ? act('split', 'One more job') : '') + act('unsplit', 'Only this job') + '</div>';
  }
  const splitSay = (got) => (got.error || !got.parts.length ? 'What’s left stays on this job.' : L().usd(got.here) + ' stays on this job.');
  const basisOf = (f) => (f.basis === 'day' ? (+f.full ? 'full' : +f.half ? 'half' : 'full') : f.basis);
  const step = (k, i, label, n) => '<div class="pr-field">' + label + '<div class="jcp-step"><button type="button" data-jcp="step" data-k="' + k + '" data-i="' + i + '" data-v="-1" aria-label="Fewer ' + label.toLowerCase() + '">−</button><b>' + (+n || 0) + '</b><button type="button" data-jcp="step" data-k="' + k + '" data-i="' + i + '" data-v="1" aria-label="More ' + label.toLowerCase() + '">+</button></div></div>';
  function lineHtml(f, i, sh) {
    const G = L(), after = sh.mode === 'did', c = G.cleanLine(f);
    let h = '<fieldset class="jcp-line"><legend>' + esc(f.name) + '</legend>';
    if (sh.mode === 'pay') return h + '<div class="pr-muted">' + (f.owedCents ? 'You still owe ' + G.usd(f.owedCents) + ' on this job.' : 'Nothing is owed on this job right now.') + '</div>' + payFields(f, i, sh) + splitHtml(f, sh) + '</fieldset>';
    if (f.stop) h += '<div class="pr-warn">' + esc(f.stop) + '</div>';
    if (after) h += chips('went', i, [['1', 'Went'], ['', 'Didn’t go']], f.went, 'Did ' + f.name + ' go?');
    if (!after || f.went) {
      h += chips('basis', i, G.BASES, basisOf(f), 'How is ' + f.name + ' paid?') + '<div class="pr-edit">'
        + (f.basis === 'day' ? step('full', i, 'Full days', f.full) + step('half', i, 'Half days', f.half) + (+f.full ? input('fullRate', i, 'Full day pay', f.fullRate) : '') + (+f.half ? input('halfRate', i, 'Half day pay', f.halfRate) : '')
          : f.basis === 'sq' || f.basis === 'ft' ? input('qty', i, f.basis === 'sq' ? 'Squares' : 'Feet', f.qty) + input('rate', i, f.basis === 'sq' ? 'Pay per square' : 'Pay per foot', f.rate) : input('rate', i, 'Pay', f.rate))
        + input('note', i, f.basis === 'other' ? 'How are they paid?' : 'Note', f.note, 'type="text" autocomplete="off" maxlength="200"')
        + select('adjKind', i, 'Add or take off', G.ADJUST, f.adjKind) + (f.adjKind ? input('adj', i, 'How much', f.adj) : '')
        + select('label', i, 'Your own label', G.LABELS, f.label) + '</div>'
        + row(after ? 'Earned' : 'Expected', '<span data-jcp-live="' + i + '">' + (c.line ? G.usd(c.line.payCents) : 'Not set yet') + '</span>');
      if (after) h += (f.paidCents ? '<div class="pr-muted">Already recorded: ' + G.usd(f.paidCents) + ' paid.</div>' : '') + '<div class="jcp-lab">' + (f.paidCents ? 'Paid any more?' : 'How did you pay?') + '</div>' + payFields(f, i, sh);
    }
    return h + (after ? '' : act('drop', 'Take ' + esc(f.name) + ' off', '', ' data-i="' + i + '"')) + '</fieldset>';
  }
  function footText(sh, priceCents) {
    const G = L(), on = sh.lines.filter((f) => sh.mode !== 'did' || f.went), all = on.map((f) => G.cleanLine(f));
    if (!on.length) return 'Nobody picked yet.';
    const sum = all.reduce((n, c) => n + (c.line ? c.line.payCents : 0), 0), p = G.pctOf(sum, priceCents);
    return (sh.mode === 'did' ? 'Labor ' : 'Planned labor ') + G.usd(sum) + (p == null ? '' : ', ' + p + '% of the ' + G.usd(priceCents) + ' price') + (all.some((c) => c.error) ? '. Some pay isn’t set yet.' : '');
  }
  /** The sheet. sh: { mode: 'plan'|'did'|'pay', lines[], adding, newName, asPlanned, today, err, wait }, people: roster with { id, name, stop } */
  function sheetHtml(sh, people, priceCents, busy) {
    const G = L(), on = sh.lines.map((f) => f.subId), dis = busy ? ' disabled' : '', did = sh.mode === 'did';
    let h = '<div class="jcp-sheet" role="dialog" aria-modal="true" aria-labelledby="jcpTitle"><div class="jcp-top"><h2 id="jcpTitle" tabindex="-1">' + (did ? 'Who went, and what did you pay?' : sh.mode === 'plan' ? 'Who’s going?' : 'Who did you pay?') + '</h2>' + act('close', 'Close', '', dis) + '</div>';
    if (sh.asPlanned) h += '<div class="jcp-ask"><div class="jcp-q">Went as planned, and everyone’s paid?</div><div class="pr-muted">Tap how you paid and check it below before you save.</div>' + chips('as-planned', 0, G.HOW.filter((x) => /cash|check|zelle/.test(x[0])), sh.asPlannedHow || '-', 'How you paid everyone') + '</div>';
    h += '<div class="jcp-chips" role="group" aria-label="People">' + people.map((p) => {
      const picked = on.indexOf(p.id) !== -1, stop = sh.mode === 'plan' && !picked && p.stop;
      return '<button type="button" class="jcp-chip" data-jcp="who" data-id="' + esc(p.id) + '" aria-pressed="' + picked + '"' + (stop || (did && picked) || busy ? ' disabled' : '') + '>' + esc(p.name) + (stop ? ', insurance ends or has ended' : '') + '</button>';
    }).join('') + '<button type="button" class="jcp-chip" data-jcp="new" aria-expanded="' + !!sh.adding + '"' + dis + '>+ Someone new</button></div>';
    if (sh.adding) h += '<div class="pr-edit">' + input('newName', -1, 'Their name', sh.newName, 'type="text" autocomplete="off" maxlength="80"') + act('new-save', 'Add them', 'btn-orange', dis) + '</div>';
    h += sh.lines.map((f, i) => lineHtml(f, i, sh)).join('') || '<div class="pr-muted">' + (did ? 'Tap everyone who worked on it.' : sh.mode === 'plan' ? 'Tap everyone you’re sending.' : 'Tap who you paid.') + '</div>';
    return h + '<div class="jcp-end"><div class="pr-msg" id="jcpErr" role="alert">' + esc(sh.err || '') + '</div><div class="pr-muted" role="status">' + esc(sh.wait || '') + '</div>' + (sh.mode === 'pay' ? '' : '<b id="jcpFoot">' + esc(footText(sh, priceCents)) + '</b>')
      + '<div class="pr-row">' + act('save', busy ? 'Saving…' : did ? 'Save who went' : sh.mode === 'plan' ? 'Save the plan' : 'Save payment', 'btn-orange', dis) + (sh.mode === 'pay' ? '' : act(did ? 'did-none' : 'plan-none', 'Just me, no crew', '', dis)) + '</div></div></div>';
  }

  const pure = { panelHtml, sheetHtml, footText };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document) return;

  // ── the page ──
  const doc = root.document, $ = (id) => doc.getElementById(id);
  const NP = () => root.NBDProduction || {}, cp = () => NP()._state || {};
  const claims = () => root._userClaims || {}, uid = () => (root.auth && root.auth.currentUser && root.auth.currentUser.uid) || (root._user && root._user.uid) || null;
  const tenant = () => claims().companyId || uid();
  const toast = (m, t) => { if (typeof root.showToast === 'function') root.showToast(m, t || 'info'); };
  const ask = async (m) => !!(await (root.nbdConfirm || ((x) => root.confirm(x)))(m));
  /** The owner's login. firestore.rules decides for real; a refused read hides the panel. */
  const allowed = () => {
    const r = String(claims().role || '');
    return !!(root.NBDFlags && root.NBDFlags.enabled('jobCrewPay')) && !!uid() && (tenant() === uid() ? r !== 'viewer' && r !== 'crew' : r === 'admin' || r === 'company_admin');
  };
  const NEEDS = ['/pro/css/job-crew-pay.css?v=1', '/pro/css/proof-photos.css?v=1', '/pro/js/sub-payments-logic.js?v=2', '/pro/js/proof-photos.js?v=1', '/pro/js/job-crew-pay-logic.js?v=1', '/pro/js/pay-photos.js?v=1', '/pro/js/job-payments.js?v=1'];
  const S = { key: '', state: 'loading', jobs: [], rec: null, recId: '', rows: [], people: {}, rates: null, sheet: null, busy: false, voiding: null, said: '' };

  const col = (...p) => root.collection(root.db, ...p);
  const listOf = (snap) => { const out = []; snap.forEach((d) => out.push(Object.assign({}, d.data(), { id: d.id }))); return out; };
  // On a weak signal the database answers from what this page already holds, which can be nothing. That is not an answer.
  const fresh = async (q) => { const s = await root.getDocs(q); if (s.metadata && s.metadata.fromCache) throw Object.assign(new Error('no answer from the server'), { code: 'unavailable' }); return listOf(s); };
  // The same scope every cost screen reads: the company's rows, or a solo owner's own.
  const mine = () => (claims().companyId ? root.where('companyId', '==', claims().companyId) : root.where('userId', '==', uid()));
  const roster = () => (NP().subs ? NP().subs() : []);

  function jobNow() {
    const c = cp(), l = c.lead || {}, focus = root._focusJobId || null, current = !focus || focus === l.activeJobId;
    const P = root.NBDProductionLogic, range = current && P && P.jobRange ? P.jobRange(l) : null, stage = l._stageKey || l.stage || '';
    return {
      jobId: focus || l.activeJobId || null, current: current, start: range ? range.start : '', end: range ? range.end : '',
      // Another job of theirs in the header: this page only holds the current one's stage, dates and price.
      stage: !current ? '' : typeof root.normalizeStage === 'function' ? root.normalizeStage(stage) : stage,
      lost: String(l._stageRole || l.stageRole || '') === 'lost' || String(stage).toLowerCase() === 'lost',
      priceCents: current ? Math.max(0, Math.round((parseFloat(String(l.jobValue == null ? '' : l.jobValue).replace(/[$,\s]/g, '')) || 0) * 100)) : 0,
      squares: current ? Number(l.squares || l.totalSquares) || 0 : 0,
    };
  }
  const now = () => { const d = new Date(); return { today: ymd(d), hour: d.getHours() }; };
  const stand = (rows) => L().standing(S.rec, L().rowsForJob(rows || S.rows, jobNow().jobId, S.jobs), roster(), jobNow().priceCents);
  const keyNow = () => cp().leadId + '|' + (jobNow().jobId || '');

  function render() {
    const host = $('productionPanel'), c = cp();
    if (!host || !host.parentNode || !c.lead) return;
    let el = $('jobCrewPay');
    // Another customer or another of their jobs is on the page now: start over, and take an open sheet down with it.
    if (allowed() && S.key !== keyNow()) {
      const had = !!S.sheet;
      Object.assign(S, { key: keyNow(), state: 'loading', jobs: [], rec: null, recId: '', rows: [], sheet: null, busy: false, voiding: null, said: had ? 'The page moved to another job, so what you were typing wasn’t saved. Check which job this is and try again.' : '' });
      paint(); load();
    }
    const P = root.NBDProductionLogic || {}, quiet = S.state === 'ready' && !L().shows(S.rec, S.rows, jobNow(), P.COMMITTED, now());
    if (!allowed() || S.state === 'hidden' || S.state === 'loading' || quiet) { if (el) el.hidden = true; payments(el || host, quiet); return; }
    if (!el) { el = doc.createElement('div'); el.className = 'panel'; el.id = 'jobCrewPay'; host.parentNode.insertBefore(el, host.nextSibling); }
    el.hidden = false;
    const G = L();
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">Crew and pay</div></div>'
      + (S.state === 'error' || !G ? '<div class="pr-warn">Crew and pay didn’t load.</div>' + act('retry', 'Try again')
        : panelHtml({ rec: S.rec, job: jobNow(), now: now(), stand: stand(), priceCents: jobNow().priceCents, uid: uid(), voiding: S.voiding, busy: S.busy }))
      + '<div class="pr-msg" aria-live="polite">' + esc(S.said) + '</div>';
    if (root.NBDProofPhotos) root.NBDProofPhotos.hydrate(el);
    payments(el, false);
    // Home's "Answer" and the line shown when a job is finished come here (job-crew-pay-book.js).
    const from = /^#crew-pay-(did|plan)$/.exec(root.location.hash || ''), want = /[?&]job=([^&]+)/.exec(root.location.search || '');
    // The link can name another of their jobs: wait until that one is on the page, so an answer never lands on the wrong job.
    if (S.state === 'ready' && from && !S.came && (!want || decodeURIComponent(want[1]) === jobNow().jobId)) { S.came = true; askNow(from[1]); }
  }
  /** What the homeowner and the suppliers were paid sits right under this panel (job-payments.js), for the same login. */
  function payments(after, quiet) {
    const JP = root.NBDJobPayments;
    // Still reading this job: don't leave the last one's payments under its name.
    if (!JP || S.state === 'loading') { const x = $('jobPayments'); if (x) x.hidden = true; return; }
    if (!allowed() || S.state !== 'ready') { JP.hide(); return; }
    JP.render({ after: after, quiet: quiet, leadId: cp().leadId, jobId: jobNow().jobId, current: jobNow().current, jobs: S.jobs, rows: S.rows, uid: uid(), companyId: claims().companyId || '', today: now().today, fresh: fresh, mine: mine, reload: load });
  }
  /** Bring the panel up and open the question, unless it has been answered since. */
  function askNow(mode) {
    const el = $('jobCrewPay');
    if (!el || el.hidden || S.sheet || S.busy || S.state !== 'ready') return;
    if (el.scrollIntoView) el.scrollIntoView({ block: 'start' });
    if (!(S.rec || {})[mode + 'State']) openSheet(mode);
  }

  async function load() {
    const key = S.key, id = cp().leadId, t = tenant();
    try {
      await NEEDS.reduce((p, s) => p.then(() => root.ScriptLoader.load(s)), Promise.resolve());
      const got = await Promise.all([
        fresh(root.query(col('companies', t, 'jobCrewPay'), root.where('leadId', '==', id))),
        fresh(root.query(col('expenses'), mine(), root.where('leadId', '==', id))),
        fresh(col('companies', t, 'crewPeople')),
        NP().loadSubs ? NP().loadSubs() : null,
        root.getDoc(root.doc(root.db, 'catalogCosts', t)).then((d) => (d.exists() && (d.data() || {}).crewDayRates) || null, () => null),
        fresh(col('leads', id, 'jobs')),
      ]);
      if (S.key !== key) return;
      const j = jobNow();
      const at = (x) => (x.createdAt && x.createdAt.toMillis ? x.createdAt.toMillis() : +new Date(x.createdAt || 0) || 0);
      S.jobs = got[5].sort((a, b) => at(a) - at(b)).map((x) => x.id);
      S.rec = L().pick(got[0], j.jobId, S.jobs);
      S.recId = S.rec ? S.rec.id : L().docIdFor(id, j.jobId);
      S.rows = got[1];
      S.people = {}; got[2].forEach((p) => { S.people[p.id] = p; });
      // The company's own private day rates, in dollars: one person's full and short day.
      const r = got[4], c = (v) => Math.max(0, Math.round((Number(v) || 0) * 100));
      S.rates = r ? { fullCents: c(r.one), halfCents: c(r.oneShort) } : null;
      S.state = 'ready';
    } catch (e) {
      if (S.key !== key) return;
      S.state = /permission-denied/.test(String(e && e.code)) ? 'hidden' : 'error';
      if (S.state === 'error') console.warn('[job-crew-pay] load failed:', e && (e.code || e.message));
    }
    render();
  }

  // ── the sheet ──
  const people = () => {
    const j = jobNow(), on = S.sheet ? S.sheet.lines.map((f) => f.subId) : [];
    return roster().filter((s) => s.active !== false || on.indexOf(s.id) !== -1).map((s) => ({ id: s.id, name: s.name, stop: L().insuranceStop(s, j.end, now().today) }));
  };
  function paint(keep) {
    let ov = $('jcpOverlay');
    if (!S.sheet) {
      if (ov) ov.remove();
      doc.body.classList.remove('jcp-lock');
      const el = $('jobCrewPay'), b = el && el.querySelector('button'); if (b) b.focus();
      return;
    }
    const y = ov ? ov.scrollTop : 0, a = doc.activeElement, at = ov && a && ov.contains(a) ? (a.id ? '#' + a.id : ['data-jcp', 'data-k', 'data-i', 'data-v', 'data-id'].filter((x) => a.hasAttribute(x)).map((x) => '[' + x + '="' + (root.CSS && root.CSS.escape ? root.CSS.escape(a.getAttribute(x)) : a.getAttribute(x)) + '"]').join('')) : '';
    if (!ov) { ov = doc.createElement('div'); ov.id = 'jcpOverlay'; ov.className = 'jcp-overlay'; doc.body.appendChild(ov); doc.body.classList.add('jcp-lock'); }
    ov.innerHTML = sheetHtml(S.sheet, people(), jobNow().priceCents, S.busy);
    ov.scrollTop = keep ? y : 0;
    const to = (keep && at && ov.querySelector(at)) || $('jcpTitle');
    if (to && !to.disabled) to.focus({ preventScroll: true });
  }
  const err = (m) => { if (S.sheet) { S.sheet.err = m; paint(true); } else { S.said = m; render(); } };

  /** The form a person starts with, plus what is only this screen's: went, how they were paid, the photos. */
  function lineFor(sub, line, extra) {
    const s = stand().people.find((p) => p.subId === L().whoIs({ supplier: sub.name, subId: sub.id }, roster()) || p.subId === sub.id), known = S.people[sub.id] || {};
    return Object.assign(line ? L().formOf(line) : L().blankForm(sub, known, S.rates, jobNow().squares), {
      went: '1', how: '', now: '', date: now().today, checkNo: '', card: '', payNote: '', files: [], label: known.label || '', known: known,
      paidCents: s ? s.paidCents : 0, backCents: s ? s.backCents : 0, owedCents: s ? s.owedCents : 0, theirs: !!s && s.payments.some((e) => e.userId !== uid()), stop: L().insuranceStop(sub, jobNow().end, now().today),
    }, extra);
  }
  function openSheet(mode) {
    const r = S.rec || {}, from = mode === 'plan' ? r.plan : mode === 'did' ? (r.didState ? r.did : r.plan) : [];
    S.sheet = { mode: mode, lines: [], today: now().today, asPlanned: mode === 'did' && !r.didState && (r.plan || []).length > 0, err: '', adding: false, newName: '', touched: false };
    S.sheet.lines = (from || []).map((l) => lineFor(roster().find((s) => s.id === l.subId) || { id: l.subId, name: l.name }, l, mode === 'did' ? { stop: '' } : null));
    S.said = '';
    paint();
  }
  /** What is still owed to this line as it is typed now. */
  const owes = (f) => { if (S.sheet.mode === 'pay') return f.owedCents; const c = L().cleanLine(f); return c.line ? Math.max(0, c.line.payCents - f.paidCents - f.backCents) : 0; };
  const setHow = (f, how) => { f.how = how; f.dup = null; f.same = null; f.sure = false; if (how && !f.typed) f.now = L().money(owes(f)); };

  async function addNew() {
    const name = String(S.sheet.newName || '').trim();
    if (!name) return err('Put in their name.');
    let s = root.NBDSubPaymentsLogic.resolveSub(name, null, roster());
    if (!s) {
      try { await NP().saveSub({ name: name }); } catch (e) { return err('Could not add them. Check your signal and try again.'); }
      s = root.NBDSubPaymentsLogic.resolveSub(name, null, roster());
    }
    if (!s || !S.sheet) return undefined;
    S.sheet.adding = false; S.sheet.newName = '';
    return pickWho(s.id);
  }
  /** The other jobs this person is on (planned or went), newest first: what one payment can also cover. */
  async function otherJobs(sh, f) {
    let out = [];
    try {
      const at = (x) => (x.updatedAt && x.updatedAt.toMillis ? x.updatedAt.toMillis() : +new Date(x.updatedAt || 0) || 0);
      const recs = (await fresh(col('companies', tenant(), 'jobCrewPay'))).filter((r) => r.id !== S.recId && (r.plan || []).concat(r.did || [])
        .some((l) => l.subId === f.subId || L().whoIs({ supplier: l.name, subId: l.subId }, roster()) === f.subId)).sort((a, b) => at(b) - at(a)).slice(0, 20);
      out = (await Promise.all(recs.map((r) => root.getDoc(root.doc(root.db, 'leads', r.leadId)).then((d) => {
        const l = d.exists() ? d.data() : null, date = r.updatedAt ? ', ' + nice(r.updatedAt) : '';
        return !l || l.deleted === true ? null : { key: r.id, leadId: r.leadId, jobId: r.jobId || null, name: (root.NBDSubPaymentsLogic.leadName(l) || 'No name') + (r.leadId === cp().leadId ? ', another job' : '') + date };
      }, (e) => { if (/permission-denied/.test(String(e && e.code))) return null; throw e; })))).filter(Boolean);
    } catch (e) { console.warn('[job-crew-pay] other jobs:', e && e.code); if (S.sheet === sh) { f.others = []; err('Their other jobs didn’t load. Check your signal and try again.'); } return; }
    if (S.sheet !== sh || sh.lines[0] !== f) return;
    sh.jobs = out; paint(true);
  }
  function pickWho(id) {
    const sh = S.sheet, i = sh.lines.findIndex((f) => f.subId === id), sub = roster().find((s) => s.id === id);
    sh.err = ''; sh.touched = true;
    if (sh.mode === 'pay') { if (sub) { sh.lines = [lineFor(sub, null)]; sh.jobs = null; } return paint(true); }
    if (i !== -1) { if (sh.mode === 'plan') sh.lines.splice(i, 1); return paint(true); }
    if (sh.lines.length >= L().MAX_PEOPLE) return err('That is as many people as one job holds here.');
    const f = sub && lineFor(sub, null, sh.mode === 'did' ? { stop: '' } : null);
    if (!f) return undefined;
    if (sh.mode === 'plan' && f.stop) return err(f.stop);
    sh.lines.push(f);
    return paint(true);
  }

  // ── saving ──
  const slow = (p, words) => { const t = setTimeout(() => { if (S.sheet) { S.sheet.wait = words; paint(true); } else { S.said = words; render(); } }, 12000); return p.finally(() => clearTimeout(t)); };
  const WAIT = 'Still waiting for a signal. Leave this open: it saves when the signal comes back, so don’t put it in twice.';

  /**
   * The answer, the payments and the remembered pay, in one step. A refused save writes nothing at all. The usual reason
   * is that another phone (or an earlier try that did go through) saved first, so read what is there and say so.
   */
  async function commit(what, extras) {
    if (S.key !== keyNow()) { render(); return false; }
    const key = S.key, c = cp(), t = tenant(), j = jobNow(), b = root.writeBatch(root.db);
    const nextRec = what ? L().next(S.rec, what, { uid: uid(), now: Date.now(), leadId: c.leadId, jobId: S.rec ? S.rec.jobId : j.jobId }) : null;
    if (nextRec) b.set(root.doc(col('companies', t, 'jobCrewPay'), S.recId), Object.assign({ createdAt: (S.rec && S.rec.createdAt) || root.serverTimestamp(), createdBy: (S.rec && S.rec.createdBy) || uid() }, nextRec, { updatedAt: root.serverTimestamp(), updatedBy: uid() }));
    (extras || []).forEach((f) => f(b));
    try { await slow(b.commit(), WAIT); } catch (e) {
      console.warn('[job-crew-pay] not saved:', e && e.code);
      if (S.key !== key) return false;
      if (/permission-denied|aborted|failed-precondition/.test(String(e && e.code))) { S.sheet = null; paint(); await load(); S.said = 'That didn’t save, because this job was changed somewhere else first. Here is what’s saved now.'; render(); return false; }
      err('That didn’t save. Nothing was changed. Check your signal and try again.');
      return false;
    }
    // The profit figures on this page and any other open screen read again.
    try { root.dispatchEvent(new CustomEvent('nbd:crew-pay-saved', { detail: { leadId: c.leadId } })); } catch (e) { /* the other screens read again when opened */ }
    if (S.key === key) await load();
    return true;
  }
  async function run(work) {
    if (S.busy || !allowed()) return;
    if (root.navigator && root.navigator.onLine === false) { err('There’s no signal right now, so nothing was saved. Try again when you have one.'); return; }
    S.busy = true; S.voiding = null; if (S.sheet) { S.sheet.err = ''; S.sheet.wait = ''; paint(true); } else render();
    try { await work(); } catch (e) { console.warn('[job-crew-pay]', e && (e.code || e.message)); err('That didn’t go through. Nothing was saved. Try again.'); }
    S.busy = false; if (S.sheet) paint(true); render();
    // The button that was tapped is gone: put the keyboard back in the panel, not at the top of the page.
    const el = $('jobCrewPay'), b = !S.sheet && el && (!doc.activeElement || doc.activeElement === doc.body) && el.querySelector('button'); if (b) b.focus({ preventScroll: true });
  }

  // Only the login that logged a payment can change it (firestore.rules /expenses).
  const undo = (theirs) => (theirs ? 'A teammate logged it, so they have to cross it out first.' : 'Cross out that payment first.');
  async function none(kind) {
    const st = stand();
    if (kind === 'did' && st.paidCents) { err('There’s already pay on this job. ' + undo(st.people.some((p) => p.payments.some((e) => e.userId !== uid())) || st.others.some((e) => e.userId !== uid()))); return; }
    const had = S.rec && (S.rec[kind] || []).length;
    if (((S.sheet && S.sheet.lines.length) || had) && !(await ask(kind === 'did' ? 'Just you, no crew? That takes everyone off who went.' : 'Just you, no crew? That takes everyone off the plan.'))) return;
    await run(async () => { if (await commit(kind === 'did' ? { did: 'none' } : { plan: 'none' })) { S.sheet = null; paint(); toast('Saved. Just you on this one.', 'success'); } });
  }

  /** The five-day look across every job. A failed look stops the save: a second copy of a payment is worse than a retry. */
  async function findRepeats(pays) {
    const rows = await fresh(root.query(col('expenses'), mine(), root.where('category', '==', 'subcontractor'))), lead0 = cp().leadId;
    // A payment put on this job from another screen since this page opened is already in these rows: count it before asking what is owed.
    const people0 = stand(S.rows.filter((e) => e.category !== 'subcontractor').concat(rows.filter((e) => e.leadId === lead0))).people;
    let any = false;
    pays.forEach((f) => {
      if (f.sure || f.same) return;
      const s = people0.find((p) => p.subId === L().whoIs({ supplier: f.name, subId: f.subId }, roster()));
      if (s) { f.paidCents = s.paidCents; f.backCents = s.backCents; f.owedCents = s.owedCents; }
      const same = (list, cents, owed) => L().alreadyThere({ rows: list, roster: roster(), subId: f.subId, name: f.name, cents: cents, date: f.date, owedCents: owed });
      const cut = (f.others || []).length ? L().splitOf(f.now, f.others) : null;
      // A payment over several jobs: the whole amount anywhere, then each job's own part on that job.
      const hit = same(rows, L().cents(f.now), cut ? 0 : owes(f)) || (cut && [{ leadId: lead0, cents: cut.here }].concat(cut.parts).map((p) => same(rows.filter((e) => e.leadId === p.leadId), p.cents, 0)).find(Boolean));
      if (!hit) return;
      const lead = hit.leadId && hit.leadId !== cp().leadId ? (root._leads || []).find((x) => x && x.id === hit.leadId) : null;
      f.dup = Object.assign({}, hit, { theirs: hit.userId !== uid(), where: hit.leadId === cp().leadId ? 'this job' : lead ? root.NBDSubPaymentsLogic.leadName(lead) : hit.leadId ? 'another job' : '' }); any = true;
    });
    return any;
  }

  async function save() {
    const G = L(), sh = S.sheet, SP = root.NBDSubPaymentsLogic, c = cp(), me = uid(), did = sh.mode === 'did', on = did ? sh.lines.filter((f) => f.went) : sh.lines;
    const off = did && sh.lines.find((f) => !f.went && f.paidCents);
    if (off) { err('You’ve already paid ' + off.name + ' on this job. ' + undo(off.theirs)); return; }
    if (!on.length) { err(sh.mode === 'pay' ? 'Tap who you paid.' : 'Tap at least one person, or “Just me, no crew”.'); return; }
    let lines = null;
    if (sh.mode !== 'pay') { const got = G.cleanLines(on); if (got.error) { err(got.error); return; } lines = got.lines; }
    if (sh.mode === 'plan') { const had = ((S.rec || {}).plan || []).map((l) => l.subId), bad = on.find((f) => f.stop && had.indexOf(f.subId) === -1); if (bad) { err(bad.name + ': ' + bad.stop); return; } }
    if (sh.mode === 'pay' && !on[0].how && !on[0].same) { err('Say how you paid ' + on[0].name + '.'); return; }
    const pays = sh.mode === 'plan' ? [] : on.filter((f) => f.how && !f.same);
    const j = jobNow(), make = (f) => G.paymentFields({ name: f.name, subId: f.subId, amount: f.now, how: f.how, card: f.card, checkNo: f.checkNo, date: f.date || '-', note: f.payNote, leadId: c.leadId, jobId: j.jobId, proofPaths: f.paths, roster: roster(), today: now().today });
    for (const f of pays) { const m = make(f); if (m.error) { err(m.error); return; } }
    const cut = sh.mode === 'pay' && pays[0] && (pays[0].others || []).length ? G.splitOf(pays[0].now, pays[0].others) : null;
    if (cut && cut.error) { err(cut.error); return; }
    const whole = cut && G.cents(pays[0].now);
    await run(async () => {
      if (pays.length && await findRepeats(pays)) { sh.err = 'Check the payment marked below. Nothing is saved yet.'; return; }
      for (const f of pays) {
        if (!f.files.length || f.paths) continue;
        try { f.paths = (await slow(root.NBDProofPhotos.upload(f.files, (i, base, ext) => 'receipts/' + me + '/sub-proofs/' + Date.now() + '_' + i + '_' + base + '.' + ext), WAIT)).map((x) => x.path); } catch (e) { sh.err = 'A photo for ' + f.name + ' could not be uploaded. Use a photo, screenshot or PDF under 25 MB, or take it off. Nothing is saved yet.'; return; }
      }
      // One payment over several jobs: a row on each for its part, tied together, all saved in the same step or not at all.
      const tie = cut && 'sp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const rows = cut ? [{ leadId: c.leadId, jobId: j.jobId, cents: cut.here }].concat(cut.parts).map((p) => () => Object.assign(make(pays[0]).fields, { leadId: p.leadId, jobId: p.jobId || null, amountCents: p.cents, splitId: tie, splitCents: whole })) : pays.map((f) => () => make(f).fields);
      const extras = rows.map((fields) => (b) => b.set(root.doc(col('expenses')), Object.assign(fields(), {
        userId: me, companyId: claims().companyId || me, source: 'job_crew_pay', needsReview: false, editLog: [SP.logEntry(me, 'create', 'Logged from crew and pay on the job', Date.now())],
        createdAt: root.serverTimestamp(), createdBy: me, updatedAt: root.serverTimestamp(),
      })));
      // "Same payment", and it had no job: put that one here instead of adding a second.
      on.filter((f) => f.same && !f.same.leadId && f.same.userId === me).forEach((f) => extras.push((b) => b.update(root.doc(root.db, 'expenses', f.same.id), Object.assign(SP.assignPatch(f.same, Object.assign({ id: c.leadId }, c.lead), j.jobId, me, Date.now()), { updatedAt: root.serverTimestamp() }))));
      if (lines) on.forEach((f, i) => {
        const keep = G.rememberOf(lines[i], f.known), label = f.label || '';
        if (keep || label !== (f.known.label || '')) extras.push((b) => b.set(root.doc(col('companies', tenant(), 'crewPeople'), f.subId), Object.assign(keep || { basis: f.known.basis || lines[i].basis, fullCents: f.known.fullCents || 0, halfCents: f.known.halfCents || 0, rateCents: f.known.rateCents || 0 }, { label: label, updatedAt: root.serverTimestamp(), updatedBy: me })));
      });
      if (!(await commit(lines ? (did ? { did: lines } : { plan: lines }) : null, extras))) return;
      S.sheet = null; paint();
      if (pays.length) { try { root.dispatchEvent(new CustomEvent('nbd:sub-payment-saved', { detail: { leadId: c.leadId } })); } catch (e) { /* the cost screens read again when opened */ } }
      if (on.some((f) => f.same && !f.same.leadId && f.same.userId !== me)) toast('A teammate logged that payment, so they have to put it on this job. Nothing was added twice.', 'warn');
      else toast(sh.mode === 'plan' ? 'Plan saved.' : did ? 'Saved who went.' : 'Payment saved.', 'success');
    });
  }

  /** A change to one payment that is already saved: cross it out with a reason. Its note and photos are pay-photos.js. */
  async function patchPayment(id, patchOf, done) {
    if (!S.rows.some((x) => x.id === id && x.userId === uid())) return;
    await run(async () => {
      // As it stands now: another screen may have added a photo or crossed it out since.
      const e = (await fresh(root.query(col('expenses'), mine(), root.where('leadId', '==', cp().leadId)))).find((x) => x.id === id);
      if (!e || e.deleted === true) { await load(); S.said = 'That payment was changed somewhere else. Here is what’s saved now.'; return; }
      const p = patchOf(e);
      if (!p) return;
      if (p.error) { S.said = p.error; return; }
      // One payment over several jobs is crossed out on all of them, or not at all.
      const all = e.splitId ? (await fresh(root.query(col('expenses'), root.where('userId', '==', uid()), root.where('splitId', '==', e.splitId)))).filter((x) => x.deleted !== true) : [e], b = root.writeBatch(root.db);
      all.forEach((x) => { const q = patchOf(x); b.update(root.doc(root.db, 'expenses', x.id), Object.assign({}, q.patch || q, { updatedAt: root.serverTimestamp() })); });
      await slow(b.commit(), WAIT);
      S.said = ''; await load(); toast(done, 'success');
      if (all.length > 1) { try { root.dispatchEvent(new CustomEvent('nbd:crew-pay-saved', { detail: {} })); } catch (x) { /* the other screens read again when opened */ } }
    });
  }

  function onClick(ev) {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-jcp]');
    if (!t || t.disabled) return;
    if (t.getAttribute('data-jcp') === 'retry') { S.state = 'loading'; S.said = ''; render(); load(); return; }
    if (!L()) return;
    const a = t.getAttribute('data-jcp'), i = +t.getAttribute('data-i'), sh = S.sheet, f = sh && sh.lines[i], id = t.getAttribute('data-id'), k = t.getAttribute('data-k'), v = t.getAttribute('data-v');
    if (S.busy || !allowed()) return;
    if (a === 'plan' || a === 'did' || a === 'pay') { openSheet(a); return; }
    if (a === 'plan-none' || a === 'did-none') { none(a.slice(0, -5)); return; }
    if (a === 'later') { const d = new Date(); d.setDate(d.getDate() + 1); run(async () => { if (await commit({ askOn: ymd(d) })) toast('OK. It asks again tomorrow.', 'info'); }); return; }
    if (a === 'void') { S.voiding = { id: id, why: '' }; render(); if ($('jcpWhy')) $('jcpWhy').focus(); return; }
    if (a === 'void-no') { S.voiding = null; render(); return; }
    if (a === 'void-yes') { const why = $('jcpWhy') ? $('jcpWhy').value : ''; patchPayment(id, (e) => root.NBDSubPaymentsLogic.voidPatch(e, why, uid(), Date.now()), 'Crossed out. It no longer counts.'); return; }
    if (a === 'proof') { root.NBDPayPhotos.openCost(id, load); return; }
    if (!sh) return;
    if (a === 'close') { closeSheet(); return; }
    if (a === 'save') { save(); return; }
    if (a === 'who') { pickWho(id); return; }
    if (a === 'new') { sh.adding = !sh.adding; paint(true); if (sh.adding && $('jcp--1-newName')) $('jcp--1-newName').focus(); return; }
    if (a === 'new-save') { run(addNew); return; }
    sh.touched = true; sh.err = '';
    if (a === 'set' && k === 'as-planned') { sh.asPlannedHow = v; sh.lines.forEach((x) => { if (x.went && owes(x) > 0) setHow(x, v); }); } else if (!f && a !== 'split' && a !== 'unsplit') return;
    else if (a === 'set' && k === 'basis') {
      if (v === 'full' || v === 'half') { f.basis = 'day'; f.full = v === 'full' ? 1 : 0; f.half = v === 'half' ? 1 : 0; } else { if (f.basis !== v) f.rate = f.known.basis === v ? L().money(f.known.rateCents) : ''; f.basis = v; if (v === 'sq' && !f.qty) f.qty = jobNow().squares || ''; }
    } else if (a === 'set' && k === 'how') setHow(f, v);
    else if (a === 'set') f[k] = v;
    else if (a === 'step') f[k] = Math.max(0, Math.min(60, (+f[k] || 0) + +v));
    else if (a === 'drop') sh.lines.splice(i, 1);
    else if (a === 'split') { const p0 = sh.lines[0]; p0.others = (p0.others || []).concat({ key: '', leadId: '', jobId: null, name: 'the other job', amount: '' }); if (!sh.jobs) otherJobs(sh, p0); }
    else if (a === 'unsplit') sh.lines[0].others = [];
    else if (a === 'unfile') { f.files.splice(+t.getAttribute('data-n'), 1); f.paths = null; }
    else if (a === 'file') { root.NBDProofPhotos.choose((files) => { if (S.sheet !== sh) return; const bad = files.map((x) => root.NBDProofPhotos.check(x)).find((x) => !x.ok); f.files = f.files.concat(files.filter((x) => root.NBDProofPhotos.check(x).ok)).slice(0, 6); f.paths = null; sh.err = bad ? bad.reason + '.' : ''; paint(true); }); return; }
    else if (a === 'dup-same' && (f.others || []).length && f.dup.splitCents !== L().cents(f.now)) {
      // What is saved isn't this same payment over the same jobs, so closing here would leave a job without its part.
      const whole = (parseInt(f.dup.amountCents, 10) || 0) + (parseInt(f.dup.taxCents, 10) || 0) === L().cents(f.now);
      sh.err = !whole ? 'Then that part is already in. Take that job off here, or make the amount only what isn’t saved yet.'
        : f.dup.leadId ? 'That one is saved whole on one job, so it can’t be split from here. Cross it out there first, then put it in again over the jobs it covers.'
          : 'That one has no job on it yet, so it can’t be split from here. Tap “Only this job” first to put all of it on this job.';
    }
    else if (a === 'dup-same') { if (sh.mode === 'pay' && (f.dup.leadId || f.dup.theirs)) { S.sheet = null; paint(); toast('Nothing added. It’s the one you already have.', 'info'); return; } f.same = f.dup; f.dup = null; f.how = ''; save(); return; }
    else if (a === 'dup-new') { f.dup = null; f.sure = true; save(); return; }
    if (f && f.how && !f.typed) f.now = L().money(owes(f));
    paint(true);
  }
  function onInput(ev) {
    const el = ev.target, k = el && el.getAttribute && el.getAttribute('data-jcp-in'), sh = S.sheet;
    if (el && el.id === 'jcpWhy' && S.voiding) { S.voiding.why = el.value; return; }
    const part = el && el.getAttribute && el.getAttribute('data-jcp-split'), of = part && sh && !S.busy && sh.lines[0] && (sh.lines[0].others || [])[+el.getAttribute('data-n')];
    if (of) {
      sh.touched = true; sh.err = '';
      if (part === 'amount') { of.amount = el.value; const say = $('jcpSplitSay'); if (say) say.textContent = splitSay(L().splitOf(sh.lines[0].now, sh.lines[0].others)); return; }
      const job = (sh.jobs || []).find((x) => x.key === el.value) || { key: '', leadId: '', jobId: null, name: 'the other job' };
      if (of.key !== job.key) { Object.assign(of, { key: job.key, leadId: job.leadId, jobId: job.jobId, name: job.name }); paint(true); }
      return;
    }
    if (!k || !sh || S.busy) return;
    const i = +el.getAttribute('data-i'), f = sh.lines[i];
    sh.touched = true;
    if (k === 'newName') { sh.newName = el.value; return; }
    if (!f) return;
    f[k] = el.value;
    if (k === 'now') f.typed = true;
    if (k === 'now' || k === 'date') { f.dup = null; f.sure = false; }
    if (el.getAttribute('data-redraw')) {
      if (ev.type === 'change') { if (f.how && !f.typed) f.now = L().money(owes(f)); paint(true); }
      return;
    }
    // Typing repaints only the totals, so the keyboard and the cursor stay put.
    const c = L().cleanLine(f), live = doc.querySelector('[data-jcp-live="' + i + '"]'), foot = $('jcpFoot'), nowEl = $('jcp-' + i + '-now');
    if (live) live.textContent = c.line ? L().usd(c.line.payCents) : 'Not set yet';
    if (foot) foot.textContent = footText(sh, jobNow().priceCents);
    if (k === 'now' && $('jcpSplitSay')) $('jcpSplitSay').textContent = splitSay(L().splitOf(f.now, f.others));
    if (k !== 'now' && f.how && !f.typed) { f.now = L().money(owes(f)); if (nowEl) nowEl.value = f.now; }
  }
  async function closeSheet() {
    if (!S.sheet || S.busy) return;
    if (S.sheet.touched && !(await ask('Close without saving?'))) return;
    S.sheet = null; paint();
  }
  // customer-jobs.js says so when it has put another of the customer's jobs in the header.
  root.addEventListener('nbd:stage-outbox', () => { if (S.key) render(); });
  doc.addEventListener('click', onClick);
  doc.addEventListener('input', onInput);
  doc.addEventListener('change', onInput);
  doc.addEventListener('keydown', (ev) => {
    const ov = $('jcpOverlay');
    if (!ov || !S.sheet || !ov.contains(doc.activeElement)) return;
    if (ev.key === 'Escape') { closeSheet(); return; }
    if (ev.key !== 'Tab') return;
    const all = Array.from(ov.querySelectorAll('button:not([disabled]),input,select')), first = all[0], last = all[all.length - 1];
    if (ev.shiftKey && (doc.activeElement === first || doc.activeElement === $('jcpTitle'))) { ev.preventDefault(); last.focus(); } else if (!ev.shiftKey && doc.activeElement === last) { ev.preventDefault(); first.focus(); }
  });

  root.NBDJobCrewPay = Object.assign({ render, ask: askNow, _s: S }, pure);
})(typeof window !== 'undefined' ? window : null);
