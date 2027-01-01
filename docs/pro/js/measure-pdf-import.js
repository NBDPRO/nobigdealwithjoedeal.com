/**
 * measure-pdf-import.js: read an EagleView or Hover report PDF on this device.
 *
 * Loaded by quickmeasure-import.js, and only while the switch `measurePdfImport`
 * is on (feature_flags; off by default, 2026-12-29). That file keeps the one
 * dialog and hands the numbers to the estimate; this one only reads.
 *
 * The PDF never leaves the device: the words come from the pdf.js copy the app
 * already carries, and each maker has one small parser. A parser returns the
 * QuickMeasure field names (roofArea, ridges, flash...), so toMeasurements()
 * needs no second copy. A number that was not found is null: the screen leaves
 * it blank and says so. Two numbers in one report that disagree go in `warnings`.
 *
 * Guard: tests/measure-pdf-import-2026-12-29.test.js (made-up reports).
 */
(function (root) {
  'use strict';
  const MAX_MB = 25, MAX_PAGES = 80;

  // ── The PDF as rows of words ──
  /** pdf.js text pieces to rows, top to bottom. A piece touching the one before it is the same word. */
  function rowsOf(items) {
    const rows = [];
    (items || []).forEach((i) => {
      if (!i || typeof i.str !== 'string' || !i.str.trim()) return;
      const x = i.transform[4], y = i.transform[5], w = Number(i.width) || 0;
      const h = Math.hypot(i.transform[2], i.transform[3]) || 8;
      const row = rows.find((r) => Math.abs(r.y - y) < 3);
      const bit = { x, w, h, s: i.str.trim(), lead: /^\s/.test(i.str), tail: /\s$/.test(i.str) };
      if (row) row.bits.push(bit); else rows.push({ y, bits: [bit] });
    });
    rows.sort((a, b) => b.y - a.y);
    return rows.map((r) => {
      const bits = r.bits.sort((a, b) => a.x - b.x);
      let t = '';
      bits.forEach((b, n) => {
        const p = bits[n - 1];
        t += (p && (p.tail || b.lead || !p.w || b.x - (p.x + p.w) > 0.12 * b.h) ? ' ' : '') + b.s;
      });
      return { t: t.replace(/\s+/g, ' ').trim(), bits };
    });
  }

  async function readPdf(file) {
    if (file.size > MAX_MB * 1048576) throw new Error('That file is over ' + MAX_MB + ' MB. Try a smaller copy.');
    const lib = await import('/assets/vendor/pdfjs/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.mjs';
    let pdf;
    try { pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise; }
    catch (e) { throw new Error(e && e.name === 'PasswordException' ? 'That PDF has a password on it. Save a copy without one and try again.' : 'That file did not open as a PDF.'); }
    const pages = [];
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) pages.push(rowsOf((await (await pdf.getPage(n)).getTextContent()).items));
    if (typeof pdf.destroy === 'function') pdf.destroy();
    return pages;
  }

  // ── Small readers ──
  const toNum = (s) => { const n = parseFloat(String(s == null ? '' : s).replace(/,/g, '')); return isFinite(n) ? n : null; };
  const find = (text, re) => { const m = re.exec(text || ''); return m ? toNum(m[1]) : null; };
  const round1 = (n) => Math.round(n * 10) / 10;
  const say = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 });
  const add = (list) => list.reduce((a, b) => a + b, 0);
  const NUM = '([\\d,]+(?:\\.\\d+)?)';
  const textOf = (pages) => pages.map((rows) => rows.map((r) => r.t).join('\n')).join('\n');
  const after = (text, mark) => { const i = text.indexOf(mark); return i < 0 ? '' : text.slice(i); };
  /** The first value found, and a warning when the report gives two that differ by more than `slack`. */
  function agree(label, unit, values, slack, warnings) {
    const seen = values.filter((v) => v != null);
    const other = seen.find((v) => Math.abs(v - seen[0]) > slack);
    if (other != null) warnings.push('The report gives two numbers for ' + label + ': ' + say(seen[0]) + ' and ' + say(other) + ' ' + unit + '.');
    return seen.length ? seen[0] : null;
  }
  function checkSum(what, parts, label, total, unit, slack, warnings) {
    if (total == null || !parts || !parts.length) return;
    const sum = add(parts);
    if (Math.abs(sum - total) > slack) warnings.push(what + ' add up to ' + say(sum) + ' ' + unit + ', but ' + label + ' is ' + say(total) + ' ' + unit + '.');
  }
  const pitchNote = (list) => (list.length ? 'Area by pitch: ' + list.map((p) => p.pitch + ' ' + say(p.sqft) + ' sq ft').join(', ') + '.' : '');
  const addressIn = (rows) => {
    for (const r of rows) {
      const m = /^(\d+[\w-]* [^=]{2,60}?, [A-Za-z .'-]{2,40}, [A-Z]{2} \d{5}(?:-\d{4})?)/.exec(r.t);
      if (m) return m[1];
    }
    return null;
  };

  // ── EagleView: roof, wall, and the two together (Full House) ──
  function eagleview(pages) {
    const text = textOf(pages), warnings = [], notes = [];
    const totals = after(text, 'All Structures Totals') || after(text, 'Lengths, Areas and Pitches');
    const lines = after(text, 'Total Line Lengths');
    const front = (name) => find(text, new RegExp('Total ' + name + '\\s*=\\s*' + NUM + ' ?ft'));
    const len = (label, name, cover) => agree(label, 'ft',
      [totals, lines].map((t) => find(t, new RegExp(name + '\\s*=\\s*' + NUM + ' ?ft'))).concat(cover ? front(cover) : null), 1.01, warnings);

    const d = { vendor: 'eagleview', vendorName: 'EagleView', address: addressIn([].concat.apply([], pages)) };
    d.roofArea = agree('the roof area', 'sq ft', [find(totals, new RegExp('Total Area \\(All Pitches\\)\\s*=\\s*' + NUM)),
      find(text, new RegExp('Total Roof Area\\s*=\\s*' + NUM)), find(text, new RegExp('Total Area\\s*=\\s*' + NUM + ' sq ft, with'))], 1.01, warnings);
    d.roofFacets = find(text, /Total Roof Facets\s*=\s*(\d+)/);
    const p = /Predominant Pitch\s*=\s*(\d+(?:\.\d+)?)\s*\/\s*12/.exec(text);
    d.pitch = p ? p[1] + '/12' : null;
    d.ridges = len('ridges', '(?:^|\\s)Ridges');
    d.hips = len('hips', '(?:^|\\s)Hips');
    d.valleys = len('valleys', '(?:^|\\n|[^l] )Valleys', 'Valleys');
    d.rakes = len('rakes', '(?:^|\\n|[^l] )Rakes ?†?', 'Rakes');
    d.eaves = len('eaves', '(?:^|\\n|[^l] )Eaves(?:\\/Starter)? ?‡?', 'Eaves');
    d.flash = len('flashing', 'Flashing');
    d.step = len('step flashing', 'Step flashing');
    d.dripEdge = find(totals, new RegExp('Drip Edge \\(Eaves \\+ Rakes\\)\\s*=\\s*' + NUM));
    d.penetrations = find(text, /Total Penetrations\s*=\s*(\d+)/);
    const both = front('Ridges\\/Hips');
    if (d.ridges != null && d.hips != null) checkSum('Ridges and hips', [d.ridges, d.hips], 'the total on page 1', both, 'ft', 1.01, warnings);
    if (d.eaves != null && d.rakes != null) checkSum('Eaves and rakes', [d.eaves, d.rakes], 'the drip edge', d.dripEdge, 'ft', 1.01, warnings);

    // Area by pitch: "Roof Pitches 4/12 9/12" over "Area (sq ft) 106.3 1155.6".
    d.areasByPitch = [];
    const flat = [].concat.apply([], pages);
    const at = flat.findIndex((r) => /^Roof Pitches \d/.test(r.t));
    if (at >= 0) {
      const heads = flat[at].t.match(/\d+(?:\.\d+)?\/12/g) || [];
      const vals = ((flat[at + 1] || {}).t || '').replace(/^Area \(sq ft\)/i, '').match(/[\d,]+(?:\.\d+)?/g) || [];
      if (heads.length && heads.length === vals.length) d.areasByPitch = heads.map((h, i) => ({ pitch: h, sqft: toNum(vals[i]) }));
    }
    checkSum('The areas by pitch', d.areasByPitch.map((x) => x.sqft), 'the roof', d.roofArea, 'sq ft', 1.5, warnings);
    const low = add(d.areasByPitch.filter((x) => parseFloat(x.pitch) < 3).map((x) => x.sqft));
    if (low > 0) notes.push(say(low) + ' sq ft is under 3/12. The report leaves it out of its waste table.');

    // The area drawing prints each facet's size. Checked only when every one could be read.
    d.facets = [];
    const drawing = pages.find((rows) => rows.some((r) => /^(?:.* )?Total Area\s*=\s*[\d,]+ sq ft, with \d+ facets/.test(r.t)));
    if (drawing && d.roofFacets) {
      const sizes = [].concat.apply([], drawing.map((r) => r.bits)).filter((b) => /^\+?\d{1,3}(?:,?\d{3})?$/.test(b.s)).map((b) => toNum(b.s.replace('+', '')));
      if (sizes.length === d.roofFacets) d.facets = sizes.map((sqft) => ({ sqft }));
    }
    checkSum('The facets on the drawing', d.facets.map((f) => f.sqft), 'the roof', d.roofArea, 'sq ft', d.facets.length / 2 + 1, warnings);

    // The waste table, and the column its "Suggested" sits under.
    d.wasteTable = []; d.suggestedWastePct = null; d.squaresAtSuggestedWaste = null;
    const w = flat.findIndex((r, i) => /^Waste % /.test(r.t) && /^Area \(Sq ft\)/.test((flat[i + 1] || {}).t || ''));
    if (w >= 0) {
      const mid = (b) => b.x + b.w / 2;
      const cols = flat[w].bits.filter((b) => /^\d+%$/.test(b.s));
      const areas = (flat[w + 1].t.replace(/^Area \(Sq ft\)/, '').match(/[\d,]+/g) || []).map(toNum);
      const row2 = (flat.slice(w + 2, w + 4).find((r) => /^Squares/.test(r.t)) || { t: '' }).t;
      const squares = (row2.match(/\d+(?:\.\d+)?/g) || []).map(toNum);
      if (cols.length && cols.length === areas.length) d.wasteTable = cols.map((c, i) => ({ pct: toNum(c.s), sqft: areas[i], squares: squares.length === cols.length ? squares[i] : null }));
      const sug = [].concat.apply([], flat.slice(w + 2, w + 6).map((r) => r.bits)).find((b) => /^Suggested$/.test(b.s));
      if (sug && cols.length > 1) {
        const near = cols.map((c, i) => ({ i, gap: Math.abs(mid(c) - mid(sug)) })).sort((a, b) => a.gap - b.gap);
        if (near[0].gap < 12 && near[1].gap > 2 * near[0].gap) {
          d.suggestedWastePct = toNum(cols[near[0].i].s);
          d.squaresAtSuggestedWaste = d.wasteTable.length ? d.wasteTable[near[0].i].squares : null;
        }
      }
    }

    // Walls
    const sum = after(text, 'Total Lengths & Areas') || after(text, 'Wall Details') || text;
    const wall = (re) => find(text, new RegExp(re + '\\s*=\\s*' + NUM));
    d.siding = agree('the siding area', 'sq ft', [wall('Total Siding Area'), find(sum, new RegExp('(?:^|\\n)Siding\\s*=\\s*' + NUM + ' ft'))], 1.01, warnings);
    d.masonry = agree('the masonry area', 'sq ft', [wall('Total Masonry Area'), find(sum, new RegExp('(?:^|\\n)Masonry\\s*=\\s*' + NUM + ' ft'))], 1.01, warnings);
    const gross = wall('Wall Area including Windows & Doors');
    d.wallArea = gross != null ? gross : wall('Total Wall Area');
    d.wallGross = gross != null;
    checkSum('Siding and masonry', d.siding != null && d.masonry != null ? [d.siding, d.masonry] : null, 'the wall area', d.wallArea, 'sq ft', 1.5, warnings);
    // Each side of the house has its own page and total.
    const sides = pages.filter((rows) => rows.some((r) => /^(?:North|East|South|West) Elevation Diagram/i.test(r.t)))
      .map((rows) => rows.map((r) => /^Total ([\d,.]+) ([\d,.]+)(?: |$)/.exec(r.t)).filter(Boolean));
    if (sides.length > 3 && sides.every((s) => s.length === 1)) {
      checkSum('The siding on each side', sides.map((s) => toNum(s[0][1])), 'the siding total', d.siding, 'sq ft', 1.5, warnings);
      checkSum('The masonry on each side', sides.map((s) => toNum(s[0][2])), 'the masonry total', d.masonry, 'sq ft', 1.5, warnings);
    }
    d.openings = find(sum, /Windows & Doors\s*=\s*(\d+)(?![\d.])/);
    d.openingArea = find(sum, new RegExp('Window and Door Area\\s*=\\s*' + NUM));
    if (d.wallGross) d.openings = d.openingArea = null;
    d.fascia = find(sum, new RegExp('Fascia \\(Eaves \\+ Rakes\\)\\s*=\\s*' + NUM));
    d.starterLf = d.wallGross ? null : find(sum, new RegExp('Bottom of Siding Walls?\\s*=\\s*' + NUM));
    d.cornersOut = find(sum, new RegExp('Outside Corners ' + NUM + ' ft'));
    d.cornersIn = find(sum, new RegExp('Inside Corners ' + NUM + ' ft'));
    d.soffit = null;
    if (d.wallGross) notes.push('The wall areas in this report count the windows and doors.');

    const stories = /Number of Stories\s*(>|<=)\s*1/.exec(text);
    if (stories) notes.push(stories[1] === '>' ? 'The report says more than one story.' : 'The report says one story.');
    const many = Math.max.apply(null, [1].concat((text.match(/Structure #(\d+)/g) || []).map((s) => Number(s.slice(11)))));
    if (many > 1) notes.push('The report covers ' + many + ' buildings. These totals are for all of them.');
    if (/field verify the yellow-shaded|verification of yellow shaded/i.test(text)) notes.push('The report asks you to check its yellow areas on site.');
    return finish(d, notes, warnings);
  }

  // ── Hover ──
  const LEN = "((?:\\d[\\d,]*['′’])(?: ?\\d+[\"″”])?|-)";
  /** 203' 11" is 203.9 ft. A dash is Hover's "none". */
  function feet(s) {
    if (s == null) return null;
    if (s === '-') return 0;
    const m = /^([\d,]+)['′’](?: ?(\d+)["″”])?$/.exec(s);
    return m ? round1(toNum(m[1]) + (Number(m[2]) || 0) / 12) : null;
  }
  function hover(pages) {
    const text = textOf(pages), warnings = [], notes = [];
    const len = (re) => { const m = new RegExp('(?:^|\\n)' + re + ' ?' + LEN + '(?=\\s|$)').exec(text); return m ? feet(m[1]) : null; };
    const two = (label, name, key) => agree(label, 'ft', [len(name + ' \\(' + key + '\\)\\*?'), len(name + ' - \\d+')], 0.11, warnings);
    const d = { vendor: 'hover', vendorName: 'Hover', address: null };
    const first = pages[0] || [], town = first.findIndex((r) => /^[A-Za-z .'-]+, [A-Z]{2} \d{5}/.test(r.t));
    if (town > 0) { const street = first.slice(0, town).find((r) => /^\d+ \S/.test(r.t)); if (street) d.address = street.t + ', ' + first[town].t; }
    const head = /(?:^|\n)Roof Facets ([\d,]+) ft[²2] (\d+)/.exec(text);
    d.roofArea = head ? toNum(head[1]) : find(text, /(?:^|\n)Total \d+ ([\d,]+) ft[²2]/);
    d.roofFacets = head ? toNum(head[2]) : null;
    d.ridges = len('Ridges \\(RI\\)');
    d.hips = len('Hips \\(H\\)');
    d.valleys = two('valleys', 'Valleys', 'V');
    d.rakes = two('rakes', 'Rakes', 'RA');
    d.eaves = two('eaves', 'Eaves', 'E');
    d.flash = two('flashing', 'Flashing', 'F');
    d.step = two('step flashing', 'Step Flashing', 'SF');
    d.dripEdge = len('Drip Edge\\/Perimeter - -');
    d.penetrations = null;
    if (d.ridges != null && d.hips != null) checkSum('Ridges and hips', [d.ridges, d.hips], 'the total in the summary', len('Ridges \\/ Hips - \\d+'), 'ft', 0.3, warnings);
    if (d.eaves != null && d.rakes != null) checkSum('Eaves and rakes', [d.eaves, d.rakes], 'the drip edge', d.dripEdge, 'ft', 0.3, warnings);

    const byPitch = {};
    let m; const pr = /(?:^|\n)(\d+(?:\.\d+)?) \/ 12 ([\d,]+) ft[²2] [\d.]+%/g;
    while ((m = pr.exec(text))) byPitch[m[1] + '/12'] = toNum(m[2]);
    d.areasByPitch = Object.keys(byPitch).map((k) => ({ pitch: k, sqft: byPitch[k] }));
    const most = d.areasByPitch.slice().sort((a, b) => b.sqft - a.sqft)[0];
    d.pitch = most ? most.pitch : null;
    checkSum('The areas by pitch', d.areasByPitch.map((x) => x.sqft), 'the roof', d.roofArea, 'sq ft', d.areasByPitch.length + 0.5, warnings);

    const facets = {}; const fr = /RF-(\d+) ([\d,]+) ft[²2] (\d+(?:\.\d+)?) ?\/ ?12/g;
    while ((m = fr.exec(text))) facets[m[1]] = { name: 'RF-' + m[1], sqft: toNum(m[2]), pitch: m[3] + '/12' };
    d.facets = Object.keys(facets).map((k) => facets[k]);
    if (d.facets.length && d.roofFacets != null && d.facets.length !== d.roofFacets) warnings.push('The report counts ' + d.roofFacets + ' facets, but I could read ' + d.facets.length + ' of them.');
    else checkSum('The facets', d.facets.map((f) => f.sqft), 'the roof', d.roofArea, 'sq ft', d.facets.length / 2 + 1, warnings);

    d.wasteTable = []; d.suggestedWastePct = null; d.squaresAtSuggestedWaste = null;
    const rows = [].concat.apply([], pages), z = rows.findIndex((r) => /^Zero Waste /.test(r.t));
    if (z >= 0) {
      const pct = [0].concat((rows[z].t.match(/\+(\d+)%/g) || []).map((s) => parseInt(s.slice(1), 10)));
      const areas = (((rows[z + 1] || {}).t || '').match(/[\d,]+(?= ft)/g) || []).map(toNum);
      if (/^Area /.test((rows[z + 1] || {}).t || '') && areas.length === pct.length) d.wasteTable = pct.map((p, i) => ({ pct: p, sqft: areas[i], squares: null }));
      notes.push('Hover shows example waste, not a recommended one.');
    }
    const st = /Number of Stories: ?(>|<=)? ?(\d)/.exec(text);
    if (st) notes.push(st[1] === '>' ? 'The report says more than one story.' : 'The report says ' + st[2] + (st[2] === '1' ? ' story.' : ' stories.'));

    // Walls (the complete report's exterior summary)
    const ext = after(text, '\nFacades '), corners = after(ext, '\nCorners');
    const wallLen = (t, re) => { const x = new RegExp('(?:^|\\n)' + re + ' ' + LEN + '(?=\\s|$)').exec(t); return x ? feet(x[1]) : null; };
    d.siding = find(ext, /(?:^|\n)Facades ([\d,]+) ft[²2]/);
    d.masonry = null; d.wallGross = false; d.wallArea = null;
    d.openings = find(ext, /(?:^|\n)Quantity (\d+)/);
    d.openingArea = find(ext, /(?:^|\n)Openings ([\d,]+) ft[²2]/);
    d.starterLf = wallLen(ext, 'Level Starter');
    d.cornersOut = wallLen(corners, 'Outside Length');
    d.cornersIn = wallLen(corners, 'Inside Length');
    const fe = wallLen(ext, 'Eaves Fascia'), fr2 = wallLen(ext, 'Rakes Fascia');
    d.fascia = fe != null && fr2 != null ? round1(fe + fr2) : null;
    const sof = new RegExp('(?:^|\\n)Totals ' + LEN + ' ([\\d,]+) ft[²2]').exec(after(text, 'Soffit Summary'));
    d.soffit = sof ? toNum(sof[2]) : null;
    return finish(d, notes, warnings);
  }

  function finish(d, notes, warnings) {
    d.hasRoof = d.roofArea > 0;
    d.hasWalls = d.siding != null || d.wallArea != null;
    const waste = d.wasteTable.length ? 'Waste table: ' + d.wasteTable.map((x) => x.pct + '% ' + say(x.sqft)).join(', ') + ' sq ft.' : '';
    d.notes = [pitchNote(d.areasByPitch), waste, d.wallArea != null ? 'Total wall area ' + say(d.wallArea) + ' sq ft.' : ''].concat(notes).filter(Boolean);
    d.warnings = warnings;
    return d;
  }

  /** Whose report it is, by its own words: 'quickmeasure', 'eagleview', 'hover', 'picture' (no words) or ''. */
  function makerOf(pages) {
    const text = textOf(pages);
    if (text.replace(/\s/g, '').length < 40) return 'picture';
    if (/quick\s?measure/i.test(text)) return 'quickmeasure';
    if (/property of HOVER|hover inc\b/i.test(text)) return 'hover';
    if (/eagle ?view/i.test(text)) return 'eagleview';
    return '';
  }
  /** pages to the report. Throws in plain words when it is not one of these. */
  function parse(pages) {
    const maker = makerOf(pages);
    if (maker !== 'eagleview' && maker !== 'hover') throw new Error('This is not an EagleView, Hover or QuickMeasure report, so nothing was read. Type the numbers in, or pick the report PDF.');
    const d = maker === 'hover' ? hover(pages) : eagleview(pages);
    if (!d.hasRoof && !d.hasWalls) throw new Error('This looks like ' + d.vendorName + ', but I found no roof or wall area in it. Pick the full measurement report.');
    return d;
  }

  /**
   * A whole-house siding line's quantity from a wall report, or null when the
   * report has no number for that line. The one-side template is left alone.
   */
  function wallQty(items, item, d) {
    const name = (it) => String((it && it.custom && it.custom.name) || '');
    if (!d || !(items || []).some((it) => /\(whole house\)$/i.test(name(it)))) return null;
    const n = name(item), unit = item && item.custom && item.custom.unit;
    if (/\(whole house\)$/i.test(n) && unit === 'SF') return d.siding > 0 ? Math.ceil(d.siding) : null;
    if (/^Vinyl siding panels/i.test(n) && unit === 'SF') return d.siding > 0 ? Math.ceil(d.siding) : null;
    if (/lap siding, installed$/i.test(n) && unit === 'SQ') return d.siding > 0 ? Math.round(d.siding * 1.1 / 10) / 10 : null;   // the line's own 10% waste
    if (/starter strip$/i.test(n) && unit === 'LF') return d.starterLf > 0 ? Math.ceil(d.starterLf) : null;
    if (/outside corner posts$/i.test(n) && unit === 'LF') return d.cornersOut > 0 ? Math.ceil(d.cornersOut) : null;
    return null;
  }

  const api = { rowsOf, readPdf, makerOf, parse, wallQty };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NBDMeasurePdf = api;
})(typeof window !== 'undefined' ? window : globalThis);
