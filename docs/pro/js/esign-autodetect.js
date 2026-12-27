/**
 * esign-autodetect.js — propose signature fields from a PDF's own text and drawn lines.
 *
 * The point of the whole exercise. A rep should not have to hand-place a box
 * on every "Signature ____" line of a six-page insurance form, and a
 * homeowner should never be told to "drag your info roughly where it goes".
 * pdf.js hands us every text run and every drawing step with its position, so
 * the form tells us where its own fields are: we propose, the rep adjusts.
 *
 * Deliberately PURE functions over plain data so they can be unit-tested in
 * Node without a browser or a PDF. The browser half (esign-setup.js) feeds in
 * `page.getTextContent().items` and `page.getOperatorList()` and draws the
 * result.
 *
 * Coordinates in AND out are PDF user space (points, origin bottom-left) —
 * the same space functions/esign-stamp.js draws in. See that file for why.
 *
 * HOW A LINE BECOMES A FIELD (rewritten 2026-12-26):
 *  1. RULES: runs of underscores, and thin horizontal lines the page draws
 *     (Word, Google Docs and every HTML to PDF tool draw them). A line that is
 *     the edge of a box or a table is not a place to write.
 *  2. CAPTIONS: the short words under, beside or over a rule say what goes
 *     there. One long line over several captions is several fields. A rule
 *     whose caption is something else ("Phone", "Address") is left alone.
 *  3. WHOSE: the caption, or the nearest party name over it in the same
 *     column. The company's own lines are left out, and counted in
 *     opts.left: the homeowner is the one who signs here.
 *  4. Date and name lines count only beside a signature. "Effective date" on
 *     page 1 is for the rep to fill.
 *
 * Never proposed: the lines of a "Notice of Cancellation" ("I hereby cancel
 * this transaction"). A homeowner who signed that box would be cancelling.
 *
 * This is a proposal engine, not an oracle. It is tuned to under-propose:
 * a missed field costs the rep one drag, while a spurious field on a live
 * contract is a box the homeowner is asked to fill for no reason.
 */
(function (root) {
  'use strict';

  // What a caption asks for. First match wins; null = something to fill in that is not ours to propose.
  const CAPTIONS = [
    { re: /^\W*(?:title|position|phone|e-?mail|address|city|state|zip)\b/i, type: null },
    { re: /\binitials?\s+(?:each|every|all)\b/i, type: null },
    { re: /\bdate\s+of\s+(?:accept|sign)|\b(?:accepted|signed|executed)\s+on\b/i, type: 'date' },
    { re: /\b(?:effective|start|completion|expir\w*|due|loss|installation|estimate|contract|birth)\s+date\b|\bdate\s+of\b|\bdate\s+(?:needed|due)\b/i, type: null },
    { re: /\bsignatures?\b(?!\s*(?:&|and)\s)/i, type: 'signature' },
    { re: /^\W*(?:please\s+)?sign(?:ed)?(?:\s+(?:here|below|by))?\W*$/i, type: 'signature' },
    { re: /^\W*x\W*$/i, type: 'signature' },
    { re: /\binitials?\b/i, type: 'initials' },
    { re: /\bdated?\b/i, type: 'date' },
    { re: /\b(?:print(?:ed)?|typed?|full|legal)\s+name\b|\bname\s*\(?\s*(?:print|please)|\bname\s+of\s+insured\b|^\W*name\W*$|^\W*print\W*$/i, type: 'text' },
    { re: /^\W*(?:accepted|authorized|agreed|approved)?\s*by\W*$/i, type: 'signature' },
    { re: /^\W*(?:home\s?owner|property owner|owner|customer|client|insured|policy\s?holder|buyer|purchaser|tenant|landlord|contractor|subcontractor|authorized (?:rep\w*|agent)|(?:company |sales )?rep(?:resentative)?|salesperson)(?:\s*\(s\)|\(?s\)?|\s*#?\d)?\W*$/i, type: 'party' },
    { re: /\bname\b/i, type: 'text' },
  ];
  const HOMEOWNER = /home\s?owner|\bowner|customer|client|insured|policy\s?holder|buyer|purchaser|tenant|landlord|subcontractor|employee|recipient|undersigned/i;
  // "Smith Exteriors LLC", "Oaks Roofing and Construction": a business beside a signing line is the one doing the work.
  const COMPANY = /\bcontractor|\bcompany(?!\s*(?:or|\/)\s*individual)|\bl\.?l\.?c\b|\binc\b|\bcorp\b|\broofing\b|\bconstruction\b|\bexteriors\b|\brestoration\b|\brepresentative|\brep\b|roofer|salesperson|sales\s?(?:man|rep|agent)|estimator|project manager|authorized agent/i;

  // "by Pat Smith, Manager", "PAT SMITH - OWNER": a named person with a title signs for a company.
  const TITLED = /(?:^by\b.*|[,\u2013\u2014-]\s*)\b(?:owner|manager|(?:managing )?member|president|partner|ceo)\W*$/i;
  // The company's when the homeowner has a line of their own (a form with one "Authorized signature" is the signer's).
  const AUTHORIZED = /\bauthori[sz]ed\s+(?:signature|signer)\b/i;

  // Default box sizes in points, by type. Wide enough to sign into on a
  // phone; a too-small signature box is the classic e-sign annoyance.
  const SIZES = {
    signature: { w: 190, h: 46 },
    initials: { w: 64, h: 40 },
    date: { w: 120, h: 22 },
    text: { w: 180, h: 22 },
    checkbox: { w: 16, h: 16 },
  };

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /** Normalised geometry for one pdf.js text item. */
  function itemBox(it) {
    const t = it.transform || [1, 0, 0, 1, 0, 0];
    const h = Math.abs(it.height || t[3] || 10) || 10;
    return {
      str: String(it.str == null ? '' : it.str),
      x: t[4],
      baseline: t[5],
      w: Math.max(0, it.width || 0),
      h,
    };
  }

  /** A run of 4+ underscores, possibly with spaces between them. */
  function isRuledText(s) {
    const t = String(s).replace(/\s+/g, '');
    return /_{4,}/.test(t);
  }

  // Relative letter widths, enough to say where in a run a word or a blank starts.
  function weigh(s) {
    let n = 0;
    for (const c of s) n += c === '_' ? 0.56 : /[\s.,:;'|!il]/.test(c) ? 0.28 : /[A-ZmwMW&]/.test(c) ? 0.7 : 0.52;
    return n;
  }

  /**
   * The page's text as phrases and blanks. A PDF cuts a line of text anywhere ("Cust", "omer Sig", "nature") or runs
   * two captions together with spaces ("Customer Signature          Date"), so pieces are joined, then cut where the
   * eye cuts them.
   */
  function readRuns(items) {
    const row = items.slice().sort((a, b) => (b.baseline - a.baseline) || (a.x - b.x));
    const lines = [];
    for (const it of row) {
      const l = lines.find((q) => Math.abs(q.baseline - it.baseline) < 2 && Math.abs(q.h - it.h) < 4);
      if (l) l.items.push(it); else lines.push({ baseline: it.baseline, h: it.h, items: [it] });
    }
    const words = [], blanks = [];
    for (const l of lines) {
      l.items.sort((a, b) => a.x - b.x);
      const joined = [];
      for (const it of l.items) {
        const p = joined[joined.length - 1];
        const gap = p ? it.x - (p.x + p.w) : 0;
        if (p && gap < 0.9 * it.h && gap > -it.h) {
          p.str += (gap > 0.15 * it.h && !/\s$/.test(p.str) && !/^\s/.test(it.str) ? ' ' : '') + it.str;
          p.w = Math.max(p.w, it.x + it.w - p.x);
        } else joined.push({ str: it.str, x: it.x, w: it.w, h: it.h, baseline: it.baseline });
      }
      for (const j of joined) {
        const per = j.w / (weigh(j.str) || 1);
        const re = /_(?:[_\s]*_)?|\s{3,}|(?:(?!\s{3,})[^_])+/g;
        let at = 0, m;
        while ((m = re.exec(j.str))) {
          const w = weigh(m[0]) * per;
          const seg = { x: j.x + at, w, y: j.baseline, h: j.h };
          at += w;
          if (isRuledText(m[0])) blanks.push(seg);
          else if (/[^\s_]/.test(m[0])) {
            const lead = weigh(/^\s*/.exec(m[0])[0]) * per;
            words.push({ str: m[0].trim(), x: seg.x + lead, w: weigh(m[0].trim()) * per, y: j.baseline, h: j.h });
          }
        }
      }
    }
    return { words, blanks };
  }

  /**
   * The straight lines a page draws, from pdf.js getOperatorList(). OPS: pdfjsLib.OPS.
   * Returns { lines, posts }: horizontal lines {x, y, w} and vertical ones {x, y, h}, in PDF points.
   */
  function linesFromOps(opList, OPS) {
    const lines = [], posts = [];
    const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3],
      a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
    let m = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const fns = (opList && opList.fnArray) || [];
    for (let i = 0; i < fns.length; i++) {
      const a = opList.argsArray[i];
      if (fns[i] === OPS.save) stack.push(m);
      else if (fns[i] === OPS.restore) m = stack.pop() || [1, 0, 0, 1, 0, 0];
      else if (fns[i] === OPS.transform) m = mul(m, a);
      else if (fns[i] === OPS.paintFormXObjectBegin) { stack.push(m); if (a && a[0]) m = mul(m, a[0]); }
      else if (fns[i] === OPS.paintFormXObjectEnd) m = stack.pop() || [1, 0, 0, 1, 0, 0];
      else if (fns[i] === OPS.constructPath) {
        // args[2] is the path's own bounds. One path can hold several strokes, so a big one is walked piece by piece.
        for (const r of pathPieces(a)) {
          const x0 = m[0] * r[0] + m[2] * r[1] + m[4], y0 = m[1] * r[0] + m[3] * r[1] + m[5];
          const x1 = m[0] * r[2] + m[2] * r[3] + m[4], y1 = m[1] * r[2] + m[3] * r[3] + m[5];
          const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), x = Math.min(x0, x1), y = Math.min(y0, y1);
          if (h < 2.5 && w >= 20) lines.push({ x, y, w });
          else if (w < 2.5 && h >= 8) posts.push({ x, y, h });
          else if (w >= 20 && h >= 8 && r[4]) { lines.push({ x, y, w }, { x, y: y + h, w }); posts.push({ x, y, h }, { x: x + w, y, h }); }
        }
      }
    }
    return { lines, posts };
  }

  // [x0, y0, x1, y1, closedBox] for each stroke of a constructPath call. Path data: 0 move x y, 1 line x y,
  // 2 curve (6 numbers), 3 quadratic (4), 4 close.
  function pathPieces(args) {
    const data = args && args[1] && args[1][0];
    const mm = args && args[2];
    const out = [];
    if (!data || typeof data.length !== 'number') return mm ? [[mm[0], mm[1], mm[2], mm[3], false]] : [];
    let i = 0, x = 0, y = 0, pts = [], curved = false;
    const flush = (closed) => {
      if (pts.length > 1 && !curved) {
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        const thin = Math.min(box[2] - box[0], box[3] - box[1]) < 2.5;
        if (thin) out.push([...box, false]);
        else if (pts.length >= 4) out.push([...box, true]);
        else for (let k = 1; k < pts.length; k++) out.push([pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1], false]);
      }
      pts = closed && pts.length ? [pts[0]] : [];
      curved = false;
    };
    while (i < data.length) {
      const op = data[i++];
      if (op === 0) { flush(false); x = data[i++]; y = data[i++]; pts.push([x, y]); }
      else if (op === 1) { x = data[i++]; y = data[i++]; pts.push([x, y]); }
      else if (op === 2) { i += 4; x = data[i++]; y = data[i++]; curved = true; }
      else if (op === 3) { i += 2; x = data[i++]; y = data[i++]; curved = true; }
      else if (op === 4) flush(true);
      else return mm ? [[mm[0], mm[1], mm[2], mm[3], false]] : [];
    }
    flush(false);
    return out;
  }

  /** Not a place to write: the edge of a box or a table, or a line across most of the page with nothing under it. */
  function isWritingLine(l, all, posts) {
    const end = (x) => posts.some((p) => Math.abs(p.x - x) < 3 && l.y > p.y - 3 && l.y < p.y + p.h + 3);
    if (end(l.x) && end(l.x + l.w)) return false;
    // Table rules: three or more the same width, evenly close together, with no gap a hand could sign in.
    return all.filter((q) => Math.abs(q.x - l.x) < 3 && Math.abs(q.w - l.w) < 3 && Math.abs(q.y - l.y) < 13).length < 3;
  }

  function captionType(s) {
    const t = String(s).trim();
    if (!t || t.length > 80 || /^[\W\d]*signatures\W*$/i.test(t)) return undefined;     // "14. Signatures" is a heading
    for (const c of CAPTIONS) {
      const m = c.re.exec(t);
      // A long caption ("Signature of the insured or authorized representative") counts when it starts with the word.
      if (m && (t.length <= 46 || (c.type && m.index < 3))) return c.type;
    }
    return undefined;
  }

  const overlap = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);

  /**
   * @param {Array} textItems  pdf.js getTextContent().items for ONE page
   * @param {Object} pageSize  { w, h } in PDF points
   * @param {Object} [opts]    { pageIndex = 0, idPrefix = 'f', lines = [], posts = [], company = [], left }
   *        lines, posts: linesFromOps() of the same page.
   *        company: the rep's own company names, as the form may print them.
   *        left: an array; gets one entry for each line left out because the company signs it.
   * @returns {Array} proposed fields in the esign-stamp field shape
   */
  function detectFields(textItems, pageSize, opts) {
    const o = opts || {};
    const pageIndex = o.pageIndex || 0;
    const prefix = o.idPrefix || 'f';
    const PW = (pageSize && pageSize.w) || 612;
    const PH = (pageSize && pageSize.h) || 792;
    const plain = (t) => String(t || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
    const ours = (o.company || []).map(plain).filter((c) => c.length > 3);

    const items = (textItems || []).map(itemBox).filter((i) => i.str.trim() !== '');
    const { words, blanks } = readRuns(items);
    const party = (s) => {
      const low = plain(s);
      if (ours.some((c) => low.includes(c))) return 'company';
      if (TITLED.test(s) && !/home\s?owner|property owner|co-?owner/i.test(s)) return 'company';
      const h = HOMEOWNER.exec(s), c = COMPANY.exec(s.replace(/subcontractor/ig, ''));
      if (h && c) return h.index < c.index ? 'signer' : 'company';
      return h ? 'signer' : c ? 'company' : null;
    };

    // ── 1. rules ─────────────────────────────────────────────────────────
    const drawn = (o.lines || []).filter((l) => l && l.w >= 40);
    let rules = blanks.filter((b) => b.w >= 30).map((b) => ({ x: b.x, y: b.y, w: b.w, from: 'text' }));
    for (const l of drawn) {
      if (!isWritingLine(l, drawn, o.posts || [])) continue;
      if (rules.some((r) => Math.abs(r.y - l.y) < 4 && overlap(r, l) > 0.5 * Math.min(r.w, l.w))) continue;
      rules.push({ x: l.x, y: l.y, w: l.w, from: 'vector' });
    }

    // ── 2. a caption for each rule ───────────────────────────────────────
    const caps = words;
    caps.forEach((c) => { c.type = captionType(c.str); });
    // "DATE: ______": this caption has its own blank after it.
    const owns = (c) => rules.some((q) => Math.abs(q.y - c.y) < 6 && q.x - (c.x + c.w) > -8 && q.x - (c.x + c.w) < 60);
    // The caption under a line: close, or a blank line lower with nothing between them.
    const isUnder = (r, c) => {
      const dy = r.y - c.y;
      // "Representative:" between two lines belongs to the one it stands on.
      if (/:\s*$/.test(c.str) && rules.some((q) => c.y - q.y > 0 && c.y - q.y < 30 && overlap(q, c) > 0)) return false;
      return c.str.length <= 80 && !owns(c) && dy > 2 && dy < 36 && overlap(r, c) > 0.3 * Math.min(c.w, r.w)
        && (dy < 24 || !words.some((q) => q.y < r.y - 2 && q.y > c.y + 2 && overlap(q, r) > 0));
    };
    const under = (r) => caps.filter((c) => isUnder(r, c));
    // One long line over several captions ("Customer Signature      Date") is one line for each. So is the bottom edge of a
    // row with the captions printed inside it ("Homeowner signature:            Date:").
    rules = [].concat(...rules.map((r) => {
      for (const over of [false, true]) {
        const found = caps.filter((c) => (over
          ? /:\s*$/.test(c.str) && c.y - r.y > 3 && c.y - r.y < 30 && !owns(c) && overlap(r, c) > 0.8 * c.w : isUnder(r, c)))
          .filter((c) => c.str.length <= 60).sort((x, y) => x.x - y.x);
        const row = found.filter((c) => Math.abs(c.y - Math.max(...found.map((q) => q.y))) < (over ? 14 : 3));
        if (row.length < 2 || !row.some((c) => c.type)) continue;
        return row.map((c, i) => {
          const end = row[i + 1] ? row[i + 1].x - 10 : r.x + r.w;
          const x = over ? c.x + c.w + 6 : i ? c.x - 2 : Math.min(c.x, r.x);
          return { x, y: r.y, w: end - x, from: r.from, own: over ? c : null };
        }).filter((q) => q.w >= 24);
      }
      return [r];
    }));
    // Something is written on the line already ("Printed name: Pat Smith"): it is not a blank. A caption that stands on
    // the line itself ("Accepted on (MM/DD/YYYY)") leaves the rest of it to write on; a heading with a line drawn under it
    // ("14. Signatures") does not.
    rules = rules.filter((r) => {
      if (r.from === 'text') return true;
      const on = words.filter((c) => c.y - r.y > 0.5 && c.y - r.y < 9 && overlap(c, r) > 0.5 * Math.min(c.w, r.w)).sort((x, y) => x.x - y.x);
      if (!on.length) return true;
      const room = r.x + r.w - (on[0].x + on[0].w + 6);
      const said = (/:\s*(\S.*)$/.exec(on[0].str) || [])[1];
      if (said && captionType(said) === undefined && !party(said)) return false;
      if (on.length > 1 || on[0].x - r.x > 12 || room < 50 || on[0].str.length > 60 || /signatures\b/i.test(on[0].str) || !(on[0].type || party(on[0].str))) return false;
      Object.assign(r, { x: on[0].x + on[0].w + 6, w: room, own: on[0] });
      return true;
    });
    const used = new Set();
    for (const r of rules) {
      let best = r.own || null, bd = r.own ? -1 : Infinity;
      for (const c of caps) {
        // A blank inside a sentence ("the rest moves to: ______. The deductible is").
        if (Math.abs(c.y - r.y) < 3 && c.str.length > 34 && !c.type && Math.max(c.x - (r.x + r.w), r.x - (c.x + c.w)) < 12) { best = null; r.prose = true; break; }
        if (c.str.length > 80) continue;
        const dy = r.y - c.y;                              // + : caption under the rule
        const left = r.x - (c.x + c.w), right = c.x - (r.x + r.w);
        let d = Infinity;
        if (Math.abs(dy) < 9 && left > -8 && left < 90) d = Math.abs(dy) * 0.3 + Math.max(0, left) * 0.08;
        else if (isUnder(r, c)) d = 2 + dy * 0.3 + Math.abs(c.x - r.x) * 0.02;
        else if (Math.abs(dy) < 6 && right > -4 && right < 60) d = 9 + right * 0.08;
        else if (dy < -6 && dy > -34 && !owns(c) && (c.type ? c.type !== 'party' : /:\s*$/.test(c.str)) && overlap(r, c) > 0.3 * Math.min(c.w, r.w)) d = 12 - dy * 0.3;
        if (d === Infinity) continue;
        if (c.type === undefined && c.str.length > 34) continue;   // prose beside a line says nothing about it
        if (d < bd) { bd = d; best = c; }
      }
      r.cap = best;
      if (best) used.add(best);
      if (r.prose) r.type = null;
      else if (!best) r.type = r.from === 'text' ? 'signature' : null;  // a bare blank run is a signing line; a bare drawn line is decoration
      else r.type = best.type === 'party' ? 'signature' : best.type || null;
    }
    const sameRow = (a, b) => Math.abs(a.y - b.y) < 6;
    // "Homeowner: ______   Property address: ______" at the top of a page is filled in, not signed. With a date line on
    // the same row it is signed.
    for (const r of rules) {
      if (r.cap && r.cap.type === 'party' && !isUnder(r, r.cap) && !rules.some((q) => q.type === 'date' && q.x > r.x && sameRow(q, r))) r.type = null;
      // Even so it may be the head of a form ("Insured: ____  Date: ____"): it gives way to a line that says signature.
      // unless the company's own "By: ____" stands just below it, which makes the two a signing block.
      else if (r.type && r.cap && r.cap.type === 'party' && !isUnder(r, r.cap)) r.weak = !rules.some((q) => q.type === 'signature' && q.cap && /^\W*(by|authorized)\b/i.test(q.cap.str) && r.y - q.y > 0 && r.y - q.y < 110);
      else if (r.type && r.cap && r.cap.type === 'party' && !rules.some((q) => q.type === 'date' && sameRow(q, r))) r.weak = true;
      else if (r.type && !r.cap) r.weak = true;
    }
    // Blank lines one over another with nothing said about them are for notes; and a bare line is no signing line on a page
    // that has its own.
    const bare = rules.filter((r) => !r.cap && r.type);
    for (const r of bare) {
      if (rules.some((q) => q.cap && q.type === 'signature') || bare.some((q) => q !== r && Math.abs(q.x - r.x) < 3 && Math.abs(q.w - r.w) < 6 && Math.abs(q.y - r.y) < 30)) r.type = null;
    }

    // "Smith Exteriors LLC ______  Date ______": the line just left of a date line is signed, whatever name it carries.
    for (const q of rules) {
      if (q.type !== 'date') continue;
      const l = rules.filter((r) => r !== q && r.x < q.x && sameRow(r, q)).sort((x, y) => y.x - x.x)[0];
      if (l && l.cap && l.cap.type === undefined && !l.type && (isUnder(l, l.cap) || party(l.cap.str))) l.type = 'signature';
    }
    // "Homeowner: ______      Smith Exteriors: ______" with a date line under each: two people side by side, both signing.
    const dated = (r) => rules.some((q) => q.type === 'date' && r.y - q.y > 8 && r.y - q.y < 45 && overlap(q, r) > 0);
    for (const r of rules) {
      const who = !r.type && r.cap && !isUnder(r, r.cap) && dated(r) && party(r.cap.str);
      if (who && rules.some((q) => q !== r && sameRow(q, r) && q.cap && dated(q) && party(q.cap.str) && party(q.cap.str) !== who)) r.both = true;
    }
    rules.forEach((r) => { if (r.both) { r.type = 'signature'; r.weak = false; } });
    // A person's name under a line ("Joe Deal, Owner"), the block's date line lower down: the name's line is signed.
    for (const r of rules.slice().sort((a, b) => b.y - a.y)) {
      if (r.type || !r.cap || r.cap.type !== undefined || !isUnder(r, r.cap)) continue;
      const block = rules.filter((q) => q !== r && Math.abs(q.x - r.x) < 8 && Math.abs(r.y - q.y) < 100);
      if (block.some((q) => q.type === 'date') && !block.some((q) => q.type === 'signature')
        && words.some((c) => c.y > r.y && c.y - r.y < 45 && overlap(c, r) > 0 && c.str.length <= 60)) r.type = 'signature';
    }
    // "Homeowner signature: ______   Oaks Roofing & Construction: ______": so is the company's line beside a signature line.
    for (const r of rules) {
      if (!r.type && r.cap && r.cap.type === undefined && party(r.cap.str) === 'company' && rules.some((q) => q !== r && q.type === 'signature' && sameRow(q, r))) r.type = 'signature';
    }
    // A party name under a line that has its own "Signature" line further down is that block's heading.
    for (const r of rules) {
      if (r.cap && r.cap.type === 'party' && (isUnder(r, r.cap) || r.weak) && rules.some((q) => q !== r && q.type === 'signature' && q.cap && q.cap.type === 'signature'
        && r.y - q.y > 0 && r.y - q.y < 90 && overlap(q, r) > 0)) r.type = null;
    }

    // The box of a table a caption is printed in, or null.
    const posts = o.posts || [];
    const cellOf = (c) => {
      const at = c.y + c.h / 2;
      const col = posts.filter((p) => at > p.y - 1 && at < p.y + p.h + 1).map((p) => p.x);
      const x0 = Math.max(...col.filter((x) => x <= c.x + 1)), x1 = Math.min(...col.filter((x) => x >= c.x + c.w - 2));
      const ys = drawn.concat((o.lines || []).filter((l) => l && l.w < 40)).filter((l) => l.x < c.x + c.w && l.x + l.w > c.x).map((l) => l.y);
      const y0 = Math.max(...ys.filter((y) => y <= c.y + 1)), y1 = Math.min(...ys.filter((y) => y >= c.y + c.h * 0.6));
      return isFinite(x0) && isFinite(x1) && isFinite(y0) && isFinite(y1) && y1 - y0 < 90
        ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0, above: Math.min(...ys.filter((y) => y > y1 + 8)) } : null;
    };
    const inCell = (b) => words.filter((q) => q.x > b.x - 1 && q.x < b.x + b.w && q.y > b.y && q.y < b.y + b.h);
    // A captioned table box is written in under its caption, or in the empty box over it.
    const whereInCell = (cell, c, size) => {
      if (cell.w < 40) return null;
      const over = { x: cell.x, y: cell.y + cell.h, w: cell.w, h: cell.above - cell.y - cell.h };
      if (isFinite(over.h) && over.h >= 18 && over.h < 90 && !inCell(over).length && posts.some((p) => Math.abs(p.x - cell.x) < 3 && p.y <= over.y + 2 && p.y + p.h >= over.y + over.h - 2)) {
        return { x: over.x + 3, y: over.y + 1, w: over.w - 6, h: Math.min(size.h, over.h - 2) };
      }
      if (c.x - cell.x < 14 && c.y - cell.y > 6 && inCell(cell).length === 1) return { x: cell.x + 3, y: cell.y + 1, w: cell.w - 6, h: Math.min(size.h, cell.h - 2) };
      return null;
    };
    // "JONATHAN DEAL - OWNER" in the box between "HOMEOWNER SIGNATURE" and "DATE": that box is signed too.
    const whole = (c) => {
      const next = words.find((q) => c.y - q.y > 2 && c.y - q.y < 1.7 * c.h && Math.abs(q.x - c.x) < 6);
      return next ? c.str + ' ' + next.str : c.str;
    };
    const named = caps.filter((c) => c.type === undefined && party(whole(c)) === 'company' && c.str.length <= 60 && !used.has(c) && cellOf(c)
      && caps.some((q) => q.type === 'date' && q.x > c.x && Math.abs(q.y - c.y) < 14 && cellOf(q)) && caps.some((q) => (q.type === 'signature' || q.type === 'party') && Math.abs(q.y - c.y) < 24));
    named.forEach((c) => { c.type = 'signature'; c.who = 'company'; });
    // "HOMEOWNER" alone in such a row, its "SIGNATURE" cut off by the page.
    caps.filter((c) => c.type === 'party' && !used.has(c) && cellOf(c) && isFinite(cellOf(c).above) && !inCell({ x: cellOf(c).x, y: cellOf(c).y + cellOf(c).h, w: cellOf(c).w, h: cellOf(c).above - cellOf(c).y - cellOf(c).h }).length
      && caps.some((q) => q.type === 'date' && q.x > c.x && Math.abs(q.y - c.y) < 4 && cellOf(q)) && !caps.some((q) => q.type === 'signature' && c.y - q.y > 0 && c.y - q.y < 1.7 * c.h && Math.abs(q.x - c.x) < 6))
      .forEach((c) => { c.who = party(c.str); c.type = 'signature'; });

    // ── 3. captions with no rule of their own ────────────────────────────
    const field = rules.filter((r) => r.type);
    for (const c of caps) {
      if (used.has(c) || !c.type || c.type === 'party' || c.str.length > 34 || c.h > 13) continue;
      const size = SIZES[c.type] || SIZES.text;
      const row = words.filter((q) => q !== c && Math.abs(q.y - c.y) < 4);
      // "Signature:" with open space after it: the space is the line. Otherwise the space over the caption.
      const beside = /:\s*$/.test(c.str) && !row.some((q) => q.x > c.x + c.w && q.x < c.x + c.w + 90);
      const next = Math.min(PW - 20, ...row.filter((q) => q.x > c.x + c.w).map((q) => q.x - 8));
      const r = beside
        ? { x: c.x + c.w + 6, y: c.y - 2, w: Math.min(size.w, next - (c.x + c.w + 6)) }
        : { x: c.x, y: c.y + c.h + 1, w: Math.min(size.w, PW - c.x) };
      // "Accepted by:" over a signing line that has its own caption.
      if (rules.some((q) => c.y - q.y > 0 && c.y - q.y < 60 && overlap(q, c) > 0)) continue;
      const cell = cellOf(c);
      if (cell) {
        const at = whereInCell(cell, c, size);
        if (at) field.push(Object.assign(at, { type: c.type, cap: c, from: 'caption' }));
        continue;
      }
      if (/:\s*$/.test(c.str) && !beside) continue;                // already filled in ("Printed name: Pat Smith")
      if (r.y + size.h > PH || r.w < 30) continue;
      if (!beside && words.some((q) => q.y > r.y - 2 && q.y < r.y + size.h * 0.6 && overlap(q, r) > 0)) continue;
      if (field.some((f) => Math.abs(f.y - r.y) < 20 && overlap(f, r) > 0.25 * Math.min(f.w, r.w))) continue;
      field.push(Object.assign(r, { type: c.type, cap: c, from: 'caption' }));
    }

    // ── 4. whose line it is ──────────────────────────────────────────────
    const sigs = field.filter((f) => f.type === 'signature');
    const heading = (f) => {
      let best = null, bd = Infinity;
      for (const c of words) {
        const up = c.y - f.y;
        if (c === f.cap || used.has(c) && /:\s*$/.test(c.str) || up < 4 || up > 170 || c.str.length > 60) continue;
        const who = party(c.str);
        if (!who || c.x > f.x + f.w - 10 || c.x + c.w < f.x - 100 || c.x < f.x - 150) continue;
        const d = up + Math.max(0, Math.abs(c.x - f.x) - 90);
        if (d < bd) { bd = d; best = who; }
      }
      return best;
    };
    for (const f of sigs) {
      // "by Pat Smith, Owner" under a line says who signs for the company named over it.
      f.who = f.cap && (f.cap.who || /^by\s/i.test(f.cap.str) && heading(f) || party(f.cap.str));
      // "Authorized representative ______  Signature ______": one row, one person.
      if (!f.who) {
        const l = rules.filter((r) => r !== f && r.x < f.x && sameRow(r, f) && r.cap && party(r.cap.str)).sort((x, y) => y.x - x.x)[0];
        if (l) f.who = party(l.cap.str);
      }
      if (!f.who && f.cap) {
        // A caption on two lines ("HOMEOWNER" / "SIGNATURE").
        const more = words.find((c) => Math.abs(f.cap.y - c.y) > 2 && Math.abs(f.cap.y - c.y) < 1.7 * c.h && Math.abs(c.x - f.cap.x) < 6 && party(c.str));
        f.who = more && party(more.str);
      }
      // "By:" or "Authorized signature" with nothing else said: settled when the whole document is read (settle).
      if (!f.who && f.cap && (AUTHORIZED.test(f.cap.str) || /^\W*by\W*$/i.test(f.cap.str))) f.maybe = true;
      if (!f.who && !(f.maybe && AUTHORIZED.test(f.cap.str))) f.who = heading(f);
      if (f.who) f.maybe = false;
      // The name printed under the line ("Jonathan Deal, ACME ROOFING LLC").
      if (!f.who) {
        const below = words.find((c) => f.y - c.y > 2 && f.y - c.y < 40 && overlap(c, f) > 0 && c.str.length <= 60 && party(c.str));
        if (below) f.who = party(below.str);
      }
    }
    for (const f of field) {
      if (f.type === 'signature') continue;
      f.who = f.cap && party(f.cap.str);
      // Beside or under its signature: the nearest one on the same row, to the left first, else in the column, over it before under it.
      let near = null, nd = Infinity;
      for (const s of sigs) {
        const dy = Math.abs(s.y - f.y);
        const d = dy < 8 ? Math.abs(f.x - s.x) * 0.03 + (s.x < f.x ? 0 : 18)
          : dy < 130 && (overlap(s, f) > 0 || Math.abs(s.x - f.x) < 40) ? 20 + dy + (s.y < f.y ? 60 : 0) : dy < 130 ? 150 + dy + Math.abs(s.x - f.x) : Infinity;
        if (d < nd) { nd = d; near = s; }
      }
      f.near = near;
      if (!f.who && near) { f.who = near.who; f.maybe = near.maybe; }
      if (near && near.weak) f.weak = true;
    }

    // ── 5. what the homeowner is asked for ───────────────────────────────
    const cancels = words.filter((c) => /hereby\s+cancel/i.test(c.str));
    const out = [];
    let n = 0;
    for (const f of field) {
      if ((f.type === 'date' || f.type === 'text') && !f.near) continue;
      if (cancels.some((c) => c.y - f.y > -14 && c.y - f.y < 110)) continue;
      if (f.who === 'company') { if (Array.isArray(o.left)) o.left.push({ type: f.type, page: pageIndex }); continue; }
      const note = f.weak ? 'weak' : f.maybe ? 'company?' : f.type === 'signature' ? 'signer' : '';
      const size = SIZES[f.type] || SIZES.text;
      // Sit the box ON the rule: baseline at the line, box rising above it.
      const w = clamp(Math.min(f.w, size.w * 1.6), 40, Math.max(40, f.w));
      out.push({
        id: `${prefix}${pageIndex}_${n++}`, type: f.type, page: pageIndex,
        x: clamp(f.x, 0, PW - 10),
        y: clamp(f.y + 1, 0, PH - (f.h || size.h)),
        w: clamp(w, 20, PW - Math.max(0, f.x)),
        h: f.h || size.h,
        required: f.type !== 'text',
        label: '',
        role: 'signer',
        source: f.from === 'caption' ? 'caption' : 'rule',
        note,
      });
    }
    if (!o.keepNotes) return settle(out, o.left);
    return out;
  }

  /** What only the whole document can say: a form's head is not a signing line, and whose "Authorized signature" is. */
  function settle(fields, left) {
    const signer = fields.some((f) => f.note === 'signer');
    const strong = signer || fields.some((f) => f.note === 'company?');
    return fields.filter((f) => {
      const note = f.note;
      delete f.note;
      if (signer && note === 'company?' && Array.isArray(left)) left.push({ type: f.type, page: f.page });
      return !((strong && note === 'weak') || (signer && note === 'company?'));
    });
  }

  /** Every page of a document. pages: [{ items, size, lines, posts }]; opts as detectFields. */
  function detectDocument(pages, opts) {
    const all = [];
    pages.forEach((p, i) => {
      all.push(...detectFields(p.items, p.size, Object.assign({}, opts, { lines: p.lines, posts: p.posts, pageIndex: i, keepNotes: true })));
    });
    return settle(all, opts && opts.left);
  }

  /**
   * Does an uploaded contract already carry the FTC Notice of Cancellation
   * forms (16 CFR 429.1(b): two completed copies)? (review R4 D8, 2026-10-08)
   * pageItems: one pdf.js getTextContent().items array per page. True when
   * the form's own words — "NOTICE OF CANCELLATION" and "I hereby cancel this
   * transaction" — each appear at least twice. A contract that only MENTIONS
   * the notice ("see the attached Notice of Cancellation") does not count.
   * The rep's checkbox has the last word either way (a scanned PDF has no
   * text layer).
   */
  function hasCancelForms(pageItems) {
    const text = (pageItems || []).map((items) => (items || [])
      .map((it) => (it && typeof it.str === 'string') ? it.str : '').join(' ')).join(' ')
      .replace(/\s+/g, ' ');
    const heads = (text.match(/notice\s+of\s+cancell?ation/gi) || []).length;
    const lines = (text.match(/i\s+hereby\s+cancel\s+this\s+transaction/gi) || []).length;
    return heads >= 2 && lines >= 2;
  }

  const api = { detectFields, detectDocument, linesFromOps, hasCancelForms, CAPTIONS, SIZES, _itemBox: itemBox, _isRuledText: isRuledText };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.NBDEsignAutodetect = api;
})(typeof window !== 'undefined' ? window : globalThis);
