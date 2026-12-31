/**
 * carrier-compare-logic.js: read a carrier's estimate and lay it beside ours (J-060, 2026-12-26).
 *
 * Pure: no DOM, no network. The screen is carrier-compare.js.
 *
 *   readText(text)          the paper's lines, its own totals, and whether the lines add up to them
 *   oursFrom(est)           a saved estimate's lines, at the price the scope prints (before O&P and tax)
 *   compare(ours, paper)    one row per kind of work: only ours, only theirs, or both, with quantity and price
 *   changes(first, latest)  what a later paper added, removed or changed against the first (2026-12-29)
 *   worthALook(...)         roofing work on our estimate or our measurements that the paper's words do not show
 *   fromPages(pages)        a paper the AI reader copied off a picture, through the same arithmetic as readText
 *
 * It states differences and nothing else: no reason, no opinion on who is right, no wording for a carrier.
 * A price it cannot prove by the paper's own arithmetic (quantity x unit price + tax + O&P = total) is left
 * blank and marked `check`, never guessed. Money is whole cents.
 * Guards: tests/carrier-compare-2026-12-26.test.js, tests/carrier-first-scope-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  const str = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const cents = (v) => Math.round(Number(v) * 100);
  const MAX_LINES = 400;

  // ── Kinds of work, first match wins. Both papers are sorted by the same list. ──
  const KINDS = [
    ['tearoff', 'Tear off old roof', /\btear.?off\b|\bremove\b.*\b(shingle|roofing|comp\b|laminated)|\b(additional|extra) layer/i],
    ['steep', 'Steep roof charge', /\bsteep\b|\b\d{1,2}\/12\b.*\b(slope|pitch|charge)|\bcharge\b.*\b\d{1,2}\/12\b/i],
    ['high', 'Two story charge', /\bhigh roof\b|\btwo.?story\b|\b2 stor(y|ies)\b/i],
    ['icewater', 'Ice and water', /\bice\s*(&|and)\s*water\b|\brain\s*(&|and)\s*ice\b/i],
    ['tarp', 'Tarps and protection', /\btarps?\b|\bprotection\b|\bboard-up\b|\bcover\b(?=.*\b(ac|unit|deck|job)\b)|\b(deck|unit|ground) cover\b/i],
    ['fasteners', 'Nails and fasteners', /\bnails?\b(?!.*\bsweep\b)|\bscrews\b|\bfasteners?\b/i],
    ['starter', 'Starter', /\bstarter\b(?!.*\bsoffit\b)(?<!\bsoffit starter)/i],
    ['ridgevent', 'Ridge vent', /\bridge vent\b|\bvent\b.*\bridge\b|\bhip vent\b|\bcontinuous ridge\b|\bvent baffle\b/i],
    ['ridgecap', 'Hip and ridge cap', /\bridge cap\b|\bhip cap\b|\bhip\s*(\/|&|and)\s*ridge\b|\bridge\s*(\/|&|and)\s*hip\b|\bseal-a-ridge\b/i],
    ['apron', 'Gutter apron', /\bgutter apron\b/i],
    ['dripedge', 'Drip edge', /\bdrip (edge|cap)\b|\brake (edge|metal)\b/i],
    ['valley', 'Valley', /\bvalley\b/i],
    ['chimney', 'Chimney', /\bchimney\b|\bcricket\b|\bsaddle\b/i],
    ['skylight', 'Skylight', /\bskylight\b/i],
    ['pipe', 'Pipe boots', /\bpipe (jack|boot)\b|\bplumbing vent\b|\bflashing\b.*\bpipe\b/i],
    ['stepflash', 'Step flashing', /\bstep flash/i],
    ['wallflash', 'Wall and counter flashing', /\bflashing\b|\bcounter ?flash/i],
    ['gutterguard', 'Gutter guards', /\bgutter (guard|screen|cover)\b|\bleaf guard\b/i],
    ['gutters', 'Gutters and downspouts', /\bgutters?\b|\bdownspouts?\b|\bsplash block\b/i],
    ['vents', 'Roof vents', /\b(roof|box|turtle|turbine|power|attic|gable|exhaust|furnace|flow|soffit)\b.*\bvents?\b|\bturbine\b|\bexhaust cap\b|\brain cap\b|\broofivent\b|\bvent cap\b|\b(smart|edge)vent\b/i],
    ['felt', 'Underlayment', /\bfelt\b|\bunderlayment\b/i],
    ['decking', 'Roof decking', /\bsheathing\b|\bdeck(ing)?\b|\bosb\b|\bplywood\b|\bcdx\b|\bh-?clips?\b/i],
    ['permit', 'Permits and inspections', /\bpermits?\b|\binspection fee\b|\breview fee\b|\bengineering letter\b/i],
    ['debris', 'Dumpster and hauling', /\bdump(ster)?\b|\bhaul\b|\bdebris\b|\bdisposal\b/i],
    ['shingles', 'Shingles', /\bshingles?\b|\blaminated\b|\btimberline\b|\bheritage\b|\btitan xt\b|\bstormfighter\b|\bhailguard\b|\bcomposition roof/i],
    ['soffit', 'Fascia and soffit', /\bfascia\b|\bsoffit\b|\bfrieze\b/i],
    ['siding', 'Siding and house wrap', /\bsiding\b|\bhouse ?wrap\b/i],
    ['satellite', 'Detach and reset', /\bdetach\b|\bsatellite\b|\bantenna\b/i],
    ['interior', 'Inside the house', /\bdrywall\b|\bceiling\b|\binsulation\b|\bpaint\b|\btexture\b|\bflooring\b/i],
    ['equipment', 'Equipment', /\brental\b|\blift\b|\bscaffold|\bladder\b|\broof jacks\b/i],
    ['labor', 'Labor and set up', /\blabor\b|\bminimum\b|\bper hour\b|\bsupervis|\bmobiliz|\bclean ?up\b|\bdelivery\b|\bsweep\b/i],
  ];
  const LABEL = Object.assign(Object.create(null), { other: 'Not sorted yet' });
  KINDS.forEach((k) => { LABEL[k[0]] = k[1]; });
  /** The kind of work a line is, by its words. `R&R` puts back what it removes, so it is not a tear off. */
  function kindOf(text) {
    const t = str(text).replace(/\bR\s*&\s*R\b/gi, '').replace(/\bw\/\s*(o|out)?\s*felt\b/gi, '').replace(/["”]/g, '');
    for (const k of KINDS) if (k[2].test(t)) return k[0];
    return 'other';
  }
  /** A shingle line that says its price includes felt. */
  const hasFelt = (text) => /\bw\/\s*felt\b/i.test(str(text));
  const isKind = (k) => k === 'other' || KINDS.some((x) => x[0] === k);

  // ── Units ──
  const UNIT_WORDS = { SQ: 'SQ', SF: 'SF', LF: 'LF', EA: 'EA', HR: 'HR', DA: 'DAY', DAY: 'DAY', SY: 'SY', CF: 'CF', WK: 'WK', MO: 'MO', RL: 'RL', BD: 'BD', BDL: 'BD', SH: 'SHT', SHT: 'SHT', JOB: 'JOB', LS: 'JOB', TN: 'TON', TON: 'TON', LD: 'LOAD', LOAD: 'LOAD' };
  const unitOf = (u) => { const k = str(u).toUpperCase().replace(/\.$/, ''); return Object.prototype.hasOwnProperty.call(UNIT_WORDS, k) ? UNIT_WORDS[k] : k; };
  // Same surface in another unit: 1 SQ is 100 SF, a deck sheet is 32 SF, 1 SY is 9 SF.
  const AREA = { SF: 1, SQ: 100, SY: 9, SHT: 32 };
  /** qty in another unit, or null when the two cannot be compared. */
  function convert(qty, from, to) {
    if (qty == null || from === to) return qty;
    return AREA[from] && AREA[to] ? qty * AREA[from] / AREA[to] : null;
  }

  // ── Reading the paper ──
  const UNIT_RE = Object.keys(UNIT_WORDS).sort((a, b) => b.length - a.length).join('|');
  const NUM = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?|\\.\\d+';
  const QTY_RE = new RegExp('(?:^|\\s)(' + NUM + ')\\s*(' + UNIT_RE + ')\\b\\.?\\s*(.*)$');
  const ITEM_RE = /^\*?\s*(\d{1,3}[a-z]?)[.)]\s+(.*)$/;
  const SKIP_RE = /^(page:?\s*\d+|date:|description\b|quantity\b|item\b.*\bqty\b|continued\b|totals?:|subtotals?:)/i;
  // The paper's own totals. The amount is the last figure on the row; on the line item row it is the largest.
  const TOTALS = [
    ['lines', /^line item totals?\b/i], ['overhead', /^overhead\b/i], ['profit', /^profit\b/i],
    ['tax', /^(material sales tax|sales tax|total tax|tax)\b/i], ['rcv', /^replacement cost value\b/i],
    ['depreciation', /^(less )?(non-?recoverable |recoverable )?depreciation\b/i], ['acv', /^actual cash value\b/i],
    ['deductible', /^less deductible\b/i], ['net', /^net claim\b(?! if)/i],
  ];
  const num = (s) => Number(String(s).replace(/,/g, ''));

  /** Dollar figures after the unit, in order. Age, life, condition and percent columns are not money. */
  function moneyOf(rest) {
    const t = (' ' + rest + ' ')
      .replace(/\d+\s*\/\s*(\d+|NA)\s*(yrs?|years?)?/gi, ' ').replace(/\d+(\.\d+)?\s*%\s*(\[[A-Z%]*\])?/g, ' ').replace(/\[[A-Z%]*\]/g, ' ')
      .replace(/\b(avg|new|good|poor|na)\b\.?/gi, ' ');
    const out = [];
    t.replace(new RegExp('([(<])?\\s*(-)?\\$?\\s*((?:\\d{1,3}(?:,\\d{3})+|\\d+)\\.\\d{2})\\b\\s*([)>])?', 'g'), (m, open, minus, n, close) => {
      const v = num(n); out.push(open || minus || close ? -v : v); return m;
    });
    return out;
  }

  /**
   * Which columns are which, proved by arithmetic: quantity x (one to three unit prices) + tax + O&P = total.
   * The column names above the lines only settle a tie. Null when nothing adds up.
   */
  function solve(qty, v, head) {
    const found = [];
    for (let units = 1; units <= 3; units++) for (let tax = 0; tax <= 1; tax++) for (let op = 0; op <= 1; op++) {
      const at = units + tax + op;
      if (at >= v.length) continue;
      const each = v.slice(0, units).reduce((a, b) => a + b, 0);
      if (v.slice(0, at + 1).some((x) => x < 0)) continue;
      const t = tax ? v[units] : 0, o = op ? v[units + tax] : 0;
      if (Math.abs(qty * each + t + o - v[at]) > 0.031) continue;
      const fit = (head.units === units ? 0 : 2) + (head.tax === !!tax ? 0 : 1) + (head.op === !!op ? 0 : 1);
      found.push({ each: cents(each), base: cents(v[at]) - cents(t) - cents(o), tax: cents(t), op: cents(o), total: cents(v[at]), fit: fit * 10 + units });
    }
    // Still a tie, with one figure between the price and the total: call it tax, which more papers print by the line.
    found.sort((a, b) => a.fit - b.fit || (a.op ? 1 : 0) - (b.op ? 1 : 0));
    return found[0] || null;
  }

  function headOf(line, was) {
    if (!/\bdescription\b|\bquantity\b|\bunit price\b|\bremove\b.*\breplace\b/i.test(line)) return was;
    const h = Object.assign({}, was);
    if (/\bunit price\b/i.test(line)) h.units = 1;
    if (/\bremove\b.*\breplace\b/i.test(line)) h.units = /\breset\b/i.test(line) ? 3 : 2;
    if (/\btax\b|\btotal\b|\brcv\b/i.test(line)) { h.tax = /tax\b/i.test(line); h.op = /o\s*&\s*p\b/i.test(line); }   // names set close can run together: PRICETAX
    return h;
  }

  const HEAD = { units: 1, tax: true, op: false };
  /** One line of the paper: its price only where the paper's own figures prove it. `qty` null = not read. */
  function lineOf(words, qty, unit, figures, head) {
    const s = qty == null ? null : solve(qty, figures, head), desc = str(words).slice(0, 200);
    const l = { desc, qty, unit: unitOf(unit), kind: kindOf(desc) };
    if (hasFelt(desc)) l.felt = true;
    return Object.assign(l, s ? { each: s.each, base: s.base, tax: s.tax, op: s.op, total: s.total }
      : { each: null, base: null, tax: null, op: null, total: null, check: true });
  }
  /** Keep one of the paper's own totals, by its name. True when the row is a total. */
  function takeTotal(totals, name, figures) {
    const t = TOTALS.find((x) => x[1].test(name));
    if (!t) return false;
    if (figures.length && totals[t[0]] == null) { totals[t[0]] = cents(t[0] === 'lines' ? Math.max(...figures) : Math.abs(figures[figures.length - 1])); if (t[0] === 'lines') totals.lineFigures = figures.map(cents); }
    return true;
  }
  // Overhead and profit in the summary are not also on the lines, so a lone figure there is tax.
  function finish(lines, totals, skipped) {
    if ((totals.overhead || totals.profit) && !lines.some((l) => l.tax && l.op)) lines.forEach((l) => { if (l.op) { l.tax = l.op; l.op = 0; } });
    return Object.assign({ lines, totals, skipped }, proof(lines, totals));
  }

  function readText(text) {
    const lines = [], totals = {};
    let open = null, head = HEAD, skipped = 0;
    const push = (words, qty, unit, rest) => { if (lines.length < MAX_LINES) lines.push(lineOf(words, qty, unit, moneyOf(rest), head)); else skipped++; };
    String(text || '').replace(/\u00a0/g, ' ').split(/\r?\n/).map(str).filter(Boolean).forEach((raw) => {
      head = headOf(raw, head);
      if (takeTotal(totals, raw, moneyOf(raw))) { open = null; return; }
      if (SKIP_RE.test(raw)) { open = null; return; }
      const item = raw.match(ITEM_RE);
      const body = item ? item[2] : raw;
      const q = body.match(QTY_RE);
      if (item || open != null) {
        const words = (item ? '' : open + ' ') + (q ? body.slice(0, q.index) : body);
        // The figures end the line; without them the words run on to the next row (at most three).
        if (q && moneyOf(q[3]).length) { push(words, num(q[1]), q[2], q[3]); open = null; }
        else open = item || words.length < 400 ? words + (q ? ' ' + str(q[1] + ' ' + q[2]) : '') : null;
        return;
      }
      // Pasted lines with no numbers in front: words, quantity, unit and at least one price.
      if (q && q.index > 2 && /[a-z]{3}/i.test(body.slice(0, q.index)) && moneyOf(q[3]).length > 1) push(body.slice(0, q.index), num(q[1]), q[2], q[3]);
    });
    return finish(lines, totals, skipped);
  }

  /**
   * Pages an AI reader copied off a picture (functions/carrier-page-read.js), as a paper. Its words and figures go
   * through the same arithmetic as text does: a price the figures do not prove is left blank, and so is a quantity
   * it could not read.
   */
  function fromPages(pages) {
    const lines = [], totals = {}, list = (v) => (Array.isArray(v) ? v : []);
    let head = HEAD, skipped = 0;
    list(pages).forEach((p) => {
      const g = p || {};
      head = headOf(list(g.columns).map(str).join(' '), head);
      list(g.rows).forEach((r) => {
        if (!r) return;
        const u = unitOf(r.unit), q = /^(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?$/.test(str(r.qty)) ? num(str(r.qty)) : 0;
        if (lines.length >= MAX_LINES) { skipped++; return; }
        lines.push(lineOf(r.desc, q > 0 && q < 1e7 ? q : null, Object.values(UNIT_WORDS).includes(u) ? u : '', moneyOf(list(r.figures).map(str).join(' ')), head));
      });
      list(g.totals).forEach((t) => { if (t) takeTotal(totals, str(t.name), moneyOf(list(t.figures).map(str).join(' '))); });
    });
    return finish(lines, totals, skipped);
  }

  /** Do the lines read add up to a total the paper prints? `off` is paper minus lines. */
  function proof(lines, totals) {
    const read = lines.filter((l) => l.total != null);
    const sum = read.reduce((a, l) => a + l.total, 0), base = read.reduce((a, l) => a + l.base, 0);
    const paper = [].concat(totals.lineFigures || [], totals.lines == null ? [] : totals.lines, totals.rcv == null ? [] : totals.rcv);
    const near = (n) => Math.abs(n) <= Math.max(5, lines.length);   // a cent of rounding a line
    const summary = (totals.overhead || 0) + (totals.profit || 0) + (totals.tax || 0);
    const hit = paper.find((p) => near(p - sum) || near(p - base) || (summary && near(p - base - summary)));
    const want = totals.lines != null ? totals.lines : totals.rcv;
    return { sum, adds: hit != null, off: hit != null ? 0 : (want == null ? null : want - sum) };
  }

  // ── Our side ──
  const clean = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  /** Rows priced per square carry our cost, not a price. */
  const isPerSq = (est) => !!est && (est.priceMode === 'per-sq' || Object.keys(est.prices || {}).some((k) => Number(est.prices[k]) > 0));
  function oursFrom(est) {
    const e = est || {}, perSq = isPerSq(e);
    const mk = 1 + (clean(e.materialMarkupPct) != null ? Number(e.materialMarkupPct) : 0.25);
    const lines = (Array.isArray(e.rows) ? e.rows : []).map((r) => {
      const mat = Number(r.materialTotal) || 0, lab = Number(r.laborTotal) || 0;
      const price = clean(r.retailTotal) != null ? Number(r.retailTotal) : (mat || lab ? mat * mk + lab : clean(typeof r.total === 'string' ? r.total.replace(/[$,]/g, '') : r.total));
      const m = str(r.qty).match(new RegExp('^(' + NUM + ')\\s*([A-Za-z]*)'));
      const qty = clean(r.quantity) != null ? Number(r.quantity) : (m ? num(m[1]) : 0);
      const desc = str(r.desc || r.name || r.code);
      const code = str(r.code), sorted = kindOf(desc);
      return { desc, code, qty, unit: unitOf(r.unit || (m && m[2]) || ''), base: perSq || price == null ? null : cents(price), work: /^LAB\b/i.test(code), kind: sorted === 'other' && /^RFG (240|3T|ARM)\b/i.test(code) ? 'shingles' : sorted };
    }).filter((l) => l.qty > 0 || l.base > 0);
    const op = (Number(e.overhead) || 0) + (Number(e.profit) || 0), total = clean(e.grandTotal) != null ? cents(e.grandTotal) : null;
    const base = lines.reduce((a, l) => a + (l.base || 0), 0), opC = cents(op), tax = cents(Number(e.tax) || 0);
    return { lines, perSq, opInPrices: e.ohpInPrices === true, base: perSq ? null : base, op: perSq ? null : opC, tax, total, rounding: perSq || total == null ? null : total - base - opC - tax };
  }

  // ── Side by side ──
  /** One side of a kind: its lines, its money, and a quantity where the lines share a unit. */
  function side(lines) {
    if (!lines.length) return null;
    const priced = lines.every((l) => l.base != null);
    // Our "Install shingles" labor row covers the same squares as the shingles, so a labor row only counts when it is all there is.
    const counted = lines.some((l) => !l.work) ? lines.filter((l) => !l.work) : lines;
    const unit = counted[0].unit, parts = counted.map((l) => convert(l.qty, l.unit, unit));
    const qty = parts.some((q) => q == null) ? null : Math.round(parts.reduce((a, b) => a + b, 0) * 100) / 100;
    return { lines, unit, qty, base: priced ? lines.reduce((a, l) => a + l.base, 0) : null };
  }
  function compare(ours, paper) {
    const by = {};
    const add = (who) => (l, i) => { const k = isKind(l.kind) ? l.kind : 'other'; (by[k] = by[k] || { ours: [], theirs: [] })[who].push(Object.assign({ i }, l)); };
    ours.lines.forEach(add('ours')); paper.lines.forEach(add('theirs'));
    const order = KINDS.map((k) => k[0]).concat('other').filter((k) => by[k]);
    const rows = order.map((k) => {
      const a = side(by[k].ours), b = side(by[k].theirs), r = { kind: k, label: LABEL[k], ours: a, theirs: b, where: k === 'other' ? 'other' : a && b ? 'both' : a ? 'ours' : 'theirs' };
      if (r.where !== 'both') return r;
      const q = a.qty == null || b.qty == null ? null : convert(b.qty, b.unit, a.unit);
      r.qtyDiff = q == null ? null : Math.round((a.qty - q) * 100) / 100;
      r.baseDiff = a.base == null || b.base == null ? null : a.base - b.base;
      r.same = r.qtyDiff === 0 && r.baseDiff === 0;
      return r;
    });
    const theirs = paper.lines.filter((l) => l.base != null);
    const sum = (key) => theirs.reduce((x, l) => x + (l[key] || 0), 0);
    const t = paper.totals || {};
    // O&P and tax sit on the lines or in the summary, depending on the paper; a paper prints one or the other.
    const op = sum('op') || (t.overhead || 0) + (t.profit || 0), tax = sum('tax') || t.tax || 0;
    return {
      rows,
      totals: {
        ours: { base: ours.base, op: ours.op, tax: ours.tax, rounding: ours.rounding, total: ours.total },
        theirs: { base: sum('base'), op, tax, total: t.rcv != null ? t.rcv : null, depreciation: t.depreciation == null ? null : t.depreciation, acv: t.acv == null ? null : t.acv, deductible: t.deductible == null ? null : t.deductible },
      },
      unread: paper.lines.length - theirs.length,
    };
  }

  // ── The first paper against a later one ──
  const wordsOf = (l) => str(l.desc).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + '|' + l.unit;
  /**
   * Lines are paired by their own words and unit, never by a guess: a line the later paper words another way is one
   * removed and one added. Repeats of a line pair with their equals first, then in order.
   */
  function changes(first, latest) {
    const left = latest.lines.slice(), changed = [], removed = [];
    let same = 0;
    const alike = (a, b) => a.qty === b.qty && a.each === b.each && a.base === b.base;
    const take = (l, test) => { const i = left.findIndex((x) => wordsOf(x) === wordsOf(l) && (!test || test(l, x))); return i < 0 ? null : left.splice(i, 1)[0]; };
    const rest = first.lines.filter((l) => (take(l, alike) ? (same++, false) : true));
    rest.forEach((a) => {
      const b = take(a);
      if (!b) { removed.push(a); return; }
      const known = (k) => a[k] != null && b[k] != null;
      changed.push({ desc: b.desc, was: a, now: b, qty: known('qty') && a.qty !== b.qty, price: known('each') && a.each !== b.each, unread: !known('qty') || !known('each') });
    });
    const total = (p) => { const t = p.totals || {}; return t.rcv != null ? t.rcv : null; };
    return { added: left, removed, changed, same, total: { was: total(first), now: total(latest) } };
  }

  // ── Worth a look: roofing work the paper's words do not show ──
  // `says` is wider than KINDS on purpose: "Tear off, haul and dispose" is one line that also names the hauling.
  const amount = (n, unit, of) => (Number(n) > 0 ? [{ qty: Number(n), unit, of }] : []);
  const LOOK = [
    { key: 'starter', name: 'Starter', kinds: ['starter'], says: /\bstarter\b/i, roof: (r) => amount(r.eave, 'LF', 'eaves').concat(amount(r.rake, 'LF', 'rakes')) },
    { key: 'ridgecap', name: 'Hip and ridge cap', kinds: ['ridgecap'], says: /\b(hip|ridge)s?\b.*\bcap|\bcap\b.*\b(hip|ridge)/i, roof: (r) => amount(r.ridge, 'LF', 'ridge').concat(amount(r.hip, 'LF', 'hips')) },
    { key: 'icewater', name: 'Ice and water at the eaves and valleys', kinds: ['icewater'], says: /\bice\b|\bi\s*&\s*w\b|\bIWS\b/i, roof: (r) => amount(r.eave, 'LF', 'eaves').concat(amount(r.valley, 'LF', 'valleys')) },
    { key: 'dripedge', name: 'Drip edge', kinds: ['dripedge'], says: /\bdrip\b/i, roof: (r) => amount(r.eave, 'LF', 'eaves').concat(amount(r.rake, 'LF', 'rakes')) },
    { key: 'pipe', name: 'Pipe boots', kinds: ['pipe'], says: /\bpipe\b|\bplumbing\b/i, roof: (r) => amount(r.pipes, 'EA', 'pipes') },
    { key: 'stepflash', name: 'Step and counter flashing', kinds: ['stepflash', 'wallflash'], says: /\b(step|counter|side ?wall|head ?wall)\s*-?\s*flash/i, roof: (r) => amount(r.wall, 'LF', 'wall') },
    { key: 'chimney', name: 'Chimney flashing', kinds: ['chimney'], says: /\bchimney\b/i, roof: (r) => amount(r.chimneys, 'EA', 'chimneys') },
    { key: 'skylight', name: 'Skylight flashing', kinds: ['skylight'], says: /\bskylight\b/i, roof: (r) => amount(r.skylights, 'EA', 'skylights') },
    { key: 'steep', name: 'Steep roof charge', kinds: ['steep'], says: /\bsteep\b/i, roof: (r) => (r.pitch >= 7 ? amount(r.squares, 'SQ', 'roof at ' + r.pitch + '/12') : []) },
    { key: 'high', name: 'Two story charge', kinds: ['high'], says: /\bhigh\b.*\broof\b|\bstor(y|ies)\b/i, roof: (r) => (r.stories >= 2 ? amount(r.squares, 'SQ', 'roof at ' + r.stories + ' stories') : []) },
    { key: 'layers', name: 'Extra layer tear off', kinds: [], says: /\b(additional|extra|add'?l|second|2nd|third|3rd)\b.*\blayers?\b|\b([2-9]|two|three)\s+layers?\b/i, roof: (r) => (r.layers >= 2 ? amount(r.squares, 'SQ', 'roof with ' + r.layers + ' layers') : []) },
    { key: 'vents', name: 'Ventilation', kinds: ['ridgevent', 'vents'], says: /\b(ridge|hip|roof|box|turtle|turbine|power|soffit|gable|off) ?-?vents?\b/i, roof: () => [] },
    { key: 'permit', name: 'Permit', kinds: ['permit'], says: /\bpermits?\b/i, roof: () => [] },
    { key: 'debris', name: 'Dumpster and hauling', kinds: ['debris'], says: /\bhaul|\bdispos|\bdump|\bdebris\b/i, roof: () => [] },
  ];
  // Only a section this repo already carries as read in that state's own code, and only for the part it is about
  // (tests/ohio-code-cites-2026-12-26.test.js). Drip edge is not an Ohio code item. Kentucky asks for no ice barrier at
  // the eaves of a house, so nothing is named there (documentation/audit/WHOLE-ROOF-COUNTS-2026-12-25.md).
  const CODE = { OH: { icewater: 'RCO R905.1.2' } };

  /** The roof as measured on a saved estimate. A default nobody typed (one story, one layer) lists nothing. */
  function roofOf(est) {
    const e = est || {}, n = (v) => (Number(v) > 0 ? Number(v) : 0);
    return { eave: n(e.eave), rake: n(e.rakeLf), ridge: n(e.ridge), hip: n(e.hip), valley: n(e.valleyLf), wall: n(e.wallLf), pipes: n(e.pipes), chimneys: n(e.chimneys), skylights: n(e.skylights),
      stories: n(e.stories), layers: n(e.tearOffLayers), pitch: n(parseFloat(str(e.pl))), squares: Math.round(n(e.raw)) / 100, outbuilding: e.smallBuilding === true };
  }
  /**
   * Work that is on our estimate or on the measured roof, with no line on the paper that names it. Quantity comes from
   * the measurements, else from our own lines. It says what was not found and how much of it there is, nothing more.
   */
  function worthALook(ours, paper, est, state) {
    if (!paper.lines.length) return [];
    const roof = roofOf(est), has = (it) => (l) => it.kinds.includes(l.kind) || it.says.test(l.desc);
    return LOOK.map((it) => {
      const mine = ours.lines.filter(has(it)), measured = it.roof(roof);
      if (!(mine.length || measured.length) || paper.lines.some(has(it))) return null;
      const s = measured.length ? null : side(mine);
      const out = { key: it.key, name: it.name, from: measured.length ? 'roof' : 'estimate', parts: measured.length ? measured : (s.qty > 0 ? [{ qty: s.qty, unit: s.unit, of: '' }] : []) };
      const code = (CODE[state] || {})[it.key];
      if (code && roof.eave && !roof.outbuilding) out.code = code;
      return out;
    }).filter(Boolean);
  }

  const api = { KINDS: KINDS.map((k) => [k[0], k[1]]).concat([['other', LABEL.other]]), LABEL, kindOf, hasFelt, isKind, unitOf, convert, moneyOf, solve, readText, fromPages, proof, oursFrom, compare, changes, worthALook, MAX_LINES };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NBDCarrierLogic = api;
})(typeof window !== 'undefined' ? window : null);
