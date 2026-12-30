/**
 * change-order-paper.js: a signed Change Order paper, put on the job's change
 * order list (leads.changeOrders), so it is billed (ADD-01, 2026-12-29).
 *
 * The paper and the list were two things: a customer could sign a change order
 * and nothing billed it until someone typed it on the Catch up screen and
 * marked it approved. changeOrderPlan (customer-estimate-rows.js) still decides
 * what is billed; this only keeps its list right.
 *
 * Browser and server run the same copy: functions/change-order-paper.js is
 * byte-identical (tests/estimate-record-2026-12-29.test.js). Pure, cents.
 */
(function (root) {
  'use strict';
  const HOW = { signature: 'Signed', email: 'By email', text: 'By text' };
  const MONEY = /^\$?\s?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/;

  /** A saved price as whole cents, or null when it is not plain money (never a guess). */
  function priceCents(v) {
    if (typeof v === 'number') return isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
    const s = typeof v === 'string' ? v.trim() : '';
    return MONEY.test(s) ? Math.round(Number(s.replace(/[$,\s]/g, '')) * 100) : null;
  }
  function plain(html) {
    return String(html || '').replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&#0?39;|&#x27;/gi, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  }

  /**
   * What a Change Order paper says, read from its own page (renderChangeOrder's
   * data-co-figure boxes): { cents, origCents, newCents, label }, or null when a
   * figure is missing, repeated, zero, or the three do not add up.
   */
  function figuresOf(html) {
    const s = String(html || ''), f = {};
    const ok = ['original', 'change', 'new'].every(function (k) {
      const m = s.match(new RegExp('data-co-figure="' + k + '"[^>]*>[^<]*<', 'g')) || [];
      const t = m.length === 1 ? plain(m[0].replace(/^[^>]*>/, '').slice(0, -1)).replace(/\s/g, '') : '';
      const c = priceCents(t.replace(/^[+-]/, ''));
      f[k] = c === null ? null : (t.charAt(0) === '-' ? -c : c);
      return c !== null;
    });
    if (!ok || !f.change || f.original + f.change !== f.new) return null;
    const d = /What Is Changing<\/div>\s*<p[^>]*>([\s\S]*?)<\/p>/.exec(s);
    return { cents: f.change, origCents: f.original, newCents: f.new, label: plain(d && d[1]).slice(0, 80) || 'Signed change order' };
  }

  /**
   * Put one signed paper on the list. paper = { docId, cents, origCents?, newCents?, label, atMs }.
   * → { action, patch } : 'marked' (its own unmarked line is approved now) | 'added' (a new approved line, and the job
   *     price goes up by it, the way the Catch up screen does; not when the price already went up by hand)
   *   | { action: 'none', reason } : 'already', or something a person has to settle:
   *     'several' two unmarked lines have this amount; 'same' an approved line has this amount (the same change, typed
   *     by hand?); 'noprice' / 'price' / 'negative' the job price is blank, not plain money, or less than the credit;
   *     'moved' the job price is neither the paper's old total nor its new one.
   * opts.pick: 'same' ties the paper to that approved line; 'add' adds it anyway.
   */
  function fileSigned(lead, paper, opts) {
    const l = lead || {}, p = paper || {}, pick = (opts || {}).pick;
    const none = function (reason) { return { action: 'none', reason: reason }; };
    const cents = Math.round(Number(p.cents)), at = Math.round(Number(p.atMs));
    if (!p.docId || !cents || !(at > 0)) return none('figures');
    const list = Array.isArray(l.changeOrders) ? l.changeOrders : [];
    const put = function (i, x) { const next = list.slice(); next[i] = Object.assign({}, next[i], x); return { changeOrders: next }; };
    const stamp = { signed: true, signedAt: at, how: 'signature', docId: String(p.docId) };
    const mine = list.findIndex(function (c) { return c && c.docId === stamp.docId; });
    if (mine !== -1) return list[mine].signed === true ? none('already') : { action: 'marked', patch: put(mine, stamp) };
    const like = function (signed) {
      return list.map(function (c, i) { return c && !c.docId && Math.round(Number(c.cents)) === cents && (c.signed === true) === signed ? i : -1; }).filter(function (i) { return i !== -1; });
    };
    if (pick !== 'add') {
      const open = like(false), done = like(true);
      if (open.length === 1) return { action: 'marked', patch: put(open[0], stamp) };
      if (open.length) return none('several');
      if (done.length) return pick === 'same' ? { action: 'marked', patch: put(done[0], { docId: stamp.docId }) } : none('same');
    }
    if (l.jobValue == null || l.jobValue === '') return none('noprice');
    const cur = priceCents(l.jobValue);
    const logged = list.reduce(function (s, c) { return s + (c && Math.round(Number(c.cents)) || 0); }, 0);
    const orig = l.originalJobValue != null ? priceCents(l.originalJobValue) : (cur === null ? null : cur - logged);
    if (cur === null || orig === null) return none('price');
    const had = Math.round(Number(p.origCents)) || 0;
    // The paper's Original Total is the job price, or the estimate's price before the changes already on the list.
    const raised = pick !== 'add' && had > 0 && !logged && cur === had + cents;
    if (pick !== 'add' && had > 0 && !raised && cur !== had && cur !== had + logged) return none('moved');
    const next = raised ? cur : cur + cents;
    if (next < 0) return none('negative');
    const patch = { changeOrders: list.concat([Object.assign({ label: String(p.label || '').trim().slice(0, 80) || 'Signed change order', cents: cents, at: at }, stamp)]),
      originalJobValue: (raised && l.originalJobValue == null ? had : orig) / 100, jobValue: next / 100 };
    return { action: 'added', patch: patch };
  }

  const api = { HOW: HOW, priceCents: priceCents, figuresOf: figuresOf, fileSigned: fileSigned };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDChangeOrderPaper = api;
})(typeof window !== 'undefined' ? window : null);
