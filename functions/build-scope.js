/**
 * build-scope.js: the build scope, the crew's half of "one job, two scopes" (J-092, 2026-12-28).
 *
 * The same estimate as plain-scope.js, written for the people building it: each line's
 * exact product, quantity, where it goes, how it goes on and the photos it needs, in the
 * order the roof is built. For the company and its crew. Never the insurer or homeowner,
 * so no price, cost or homeowner contact prints on it.
 *
 * One job, one list:
 *  - Every row comes from plain-scope.js plainRows(), so the two scopes count alike.
 *  - A signed estimate is read AS SIGNED, the same as the crew sheet (signed-paperwork.js),
 *    and a crew sheet already saved for it is compared line by line. A difference prints
 *    at the top: the crew never gets two papers that quietly disagree.
 *  - A detail nobody picked says "Not picked yet". Nothing is assumed.
 *
 * The how-to lines are the ones on the public guide (docs/blog/how-a-roof-works-layer-by-layer.html
 * and docs/services/roof-install-day.html), which cite the makers' instructions and the Ohio and
 * Kentucky residential codes. The maker's wrapper wins, and the page says so.
 *
 * Fetched only where flag buildScope is on (estimate-v2-ui.js). Exposes window.NBDBuildScope.
 *
 * describe() is what the page says; format() draws it. The crew sheet PDF (functions/crew-sheet-pdf.js) prints the same
 * describe() on the server, from a byte-identical copy of this file: there `window` is the module's own exports.
 */
(function (window) {
  'use strict';

  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const noMoney = (v) => str(v).replace(/ ?\$\s?\d[\d,]*(\.\d+)?/g, '').trim();
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const feet = (n) => round2(n) + ' ft';
  // Office lines and pay adders: not work a crew does. The same list as signed-paperwork.js (a test compares them).
  const OFFICE = /^(PRM|INS|ADM|OH)\b|^MAT DEL|^LAB (MOB|DEMOB|PHOTO|WALK|ADR)/;

  const STAGES = ['Tear-off', 'Deck', 'Edges and underlayment', 'Roofing', 'Flashing and openings', 'Vents and ridge', 'Other work', 'Cleanup'];

  const PANEL = /^RFG (OSB|PLY|TG34)/;   // roof decking sold by the square foot
  const VALLEY_METAL = /^RFG VLY-(W|OPN)$/;   // the builder's own test (estimate-v2-ui.js)
  // Joe, 2026-12-28: no metal shows in a California valley, and a woven one is all shingles.
  const NO_METAL = { california: 'California style', woven: 'Woven' };

  // What a line is, by its code: [test, stage, how it goes on, photos]. First hit wins.
  // `how` and `photos` may be a function of f, the job's facts.
  const KINDS = [
    [/^(LAB JSP|PRT)/, 0, ['Tarps over the beds before tear-off.'], []],
    [/^LAB TO/, 0, ['Take off every layer, down to the deck.', 'Take the photos before anything goes in the dumpster.', 'Covered before anyone leaves.'],
      ['Each slope before', 'Old underlayment', 'Old valley lining', 'Old eave and rake edges']],
    [/^RFG (OSB|PLY|TG34|BRD|ROTR|CLIPS|STRUCT|FBLK)|^CUP (DCK|HC|RB)|^LAB (CARP|STR)\b/, 1,
      (f, r) => (!f.redeck ? ['Walk the whole deck first. Replace only soft or rotted wood.']
        : PANEL.test(r.code) ? ['New decking on the whole roof area in this estimate, not only the bad spots.', 'Check the rafters, and any old boards that stay, before it goes on. Rafter work that is not on this page needs a written change order first.'] : [])
        .concat(['More than the quantity here needs a written change order first.']),
      (f, r) => (!f.redeck ? ['Bad wood, before', 'New wood, after'] : PANEL.test(r.code) ? ['Rafters or old boards, before covering', 'New decking, each slope'] : ['Before', 'After'])],
    [/^(RFG|CUP) (DRPE|RAKE|GAPR)/, 2, ['Eaves: nailed to the deck, before the ice barrier.', 'Rakes: over the underlayment.'], ['Eave edge', 'Rake edge']],
    [/^RFG CAP-P|^LAB (INST-IWS|INST-DE|VLY)/, 2, [], []],
    [/^RFG (IWS-FC|IWS-TAMKO-FC)/, 2, ['Over the eave drip edge, then up the whole deck. Each row laps over the one below.'], ['Deck covered, each slope']],
    [/^(RFG|CUP) (IWS|RNB)/, 2, (f, r) => (r.name === 'Valley lining'
      ? ['Centered in the valley, under the whole valley, before the shingles.'].concat(f.valley ? ['Valley: ' + f.valley] : [])
      : r.name === ICE_OPENINGS ? ['Over the underlayment, before the flashing: a 24 in. square at each pipe, a full roll width around each chimney, at least 12 in. onto the roof around each skylight.', 'Run it up the side of each one.']
      : ['Laps over the eave drip edge.'].concat(f.state === 'OH' ? ['Runs at least 24 in. past the inside of the outside wall, measured along the slope.'] : [])
        .concat(!f.openings || f.iceOpenings ? [] : ['Also goes over the underlayment around each pipe, chimney and skylight.' + (r.name === 'Ice barrier at eaves' ? ' Those pieces are not in this count.' : '')])),
      (f, r) => (r.name === 'Valley lining' ? ['New lining in each valley'] : r.name === ICE_OPENINGS ? ['Ice barrier around each one'] : ['Tape on the eave rows, showing how far up they run'])],
    [/^RFG VLY/, 2, (f, r) => (metalOut(f, r) ? ['Leave this metal out. ' + NO_METAL[f.valleyKey] + ' valleys use no valley metal.']
      : ['Over the valley lining, before the shingles.'].concat(f.valley ? ['Valley: ' + f.valley] : [])), (f, r) => (metalOut(f, r) ? [] : ['Each valley before shingles'])],
    [/^RFG (SYN|15F|30F|VB)/, 2, (f) => [(f.ice === 'Eaves and valleys' || f.ice === 'Eaves, valleys and around openings' ? 'Laps 6 in. onto the ice barrier.' : 'Laps over the ice barrier.') + ' Each row laps over the one below, so water runs out.'], ['Each slope covered']],
    [/^RFG NAIL-CAP/, 2, [], []],   // underlayment nails: the shingle's nail count is not theirs
    [/^RFG STRT/, 3, ['Sealant strip along the edge. Overhang by the wrapper.'], ['Eave', 'Rake']],
    [/^RFG NAIL|^CUP FNR/, 3, (f) => [f.nails], []],
    [/^RFG SCRW|^LAB INST-(SH|MT|MB)/, 3, [], []],
    [/^RFG (PIPE|SKY)|^LAB SKY/, 4, (f) => (f.openings ? ['Ice barrier over the underlayment around it, before the flashing (follow the product\'s instructions).'] : []).concat(['Every lap points downhill: under the shingles above, over the shingles below.']), (f) => (f.openings ? ['Ice barrier around each one'] : []).concat(['Each one, finished'])],
    [/^RFG STPF/, 4, ['One piece for each course. Each laps the one below by at least 2 in.'], ['Old flashing', 'New flashing, before the shingles hide it']],
    [/^(RFG|CUP) KICK/, 4, ['At the bottom of the wall. It turns water into the gutter, not behind the siding.'], ['Each one, finished']],
    [/^RFG (CNTR|CHIM|SDWL)|^LAB CHM/, 4, (f, r) => (f.openings && /^RFG CHIM|^LAB CHM/.test(r.code) ? ['Ice barrier over the underlayment around it, before the flashing (follow the product\'s instructions).'] : []).concat(['Step flashing first, counter flashing over it.']), ['Old flashing', 'New flashing']],
    [/^RFG (HDWL|PARAP|CORNR|TMETAL)|^LAB (INST-FL|BND)/, 4, [], ['Old flashing', 'New flashing']],   // no step flashing on these
    [/^RFG (RIDG-VNT|HIP-VNT|BFL)/, 5, ['Cut the slot to the vent maker\'s size. Check that the soffit intake is open.'], ['Slot cut', 'Vent on']],
    [/^RFG (BOX|VNT|TURB|PWR|SOLAR|SFT|SMT|GBL|CUP)|^CUP VNT/, 5, ['Check that the soffit intake is open.'], ['Each one, finished']],
    [/^RFG (RIDG|HIPC)|^LAB INST-RC/, 5, ['Goes on last.'], ['Finished ridge']],
    [/^DSP|^JT HAUL$|^LAB CLN/, 7, (f) => ['Magnet over the yard, the driveway and around the foundation' + f.sweeps + '.'], ['Yard and driveway, clean']],
    [/^LAB WATR/, 0, ['Covered before anyone leaves.'], ['Tarp on']],
  ];

  const ROOFING = /^(shingles|(metal|wood|tile|slate|low-slope)$)/;   // the catalog's groups for what covers the roof
  const SHINGLES_AT = KINDS.findIndex((k) => k[0].test('RFG STRT')) + 0.5;

  const metalOut = (f, r) => !!NO_METAL[f.valleyKey] && VALLEY_METAL.test(r.code);

  // How often the yard is swept, read off the sentence the customer's quote prints, so the crew does what was promised.
  // A company that words that sentence its own way, or a job with no tear-off, gets no count here.
  function sweepsOf(estimate, meta) {
    const EF = window.EstimateFinalization, lines = (estimate && estimate.lines) || [];
    if (!EF || !EF.scopeData || !lines.some((l) => l && /^LAB TO/.test(str(l.code)) && Number(l.quantity) > 0)) return '';
    const line = ((EF.scopeData(estimate, meta) || {}).included || []).find((x) => x.label === 'Magnetic nail sweeps');
    const days = /once at the end of each tear-off day and once at final cleanup/.exec(line ? line.text : ''), times = /with a magnetic roller (\d+ times?)\.$/.exec(line ? line.text : '');
    return days ? ', ' + days[0] : times ? ', ' + times[1] : '';
  }

  function kindOf(row, sub) {
    const hit = KINDS.find((k) => k[0].test(row.code));
    if (hit) return hit;
    if (/^shingles/.test(sub)) {
      return [null, 3, (f) => ['From the bottom up, nails in the maker\'s nailing area.', f.nails], ['Bundle label', 'Each slope, finished']];
    }
    if (ROOFING.test(sub)) return [null, 3, ['Fasteners and laps by the maker\'s instructions.'], ['Product label', 'Each slope, finished']];
    return [null, 6, [], []];
  }

  const ICE_OPENINGS = 'Ice barrier around pipes, chimneys and skylights';   // plain-scope.js OPENINGS

  // Where a line goes, in feet, only when the feet add up to the line itself.
  function whereOf(row, ctx) {
    if (!ctx) return '';
    const is = (n) => Math.abs(n - Number(row.quantity)) < 0.01;
    const split = (a, an, b, bn) => (a > 0 && b > 0 && is(a + b) ? an + ' ' + feet(a) + ', ' + bn + ' ' + feet(b) : '');
    if (row.name === 'Ice barrier at eaves') return feet(ctx.eaveLf) + ' of eave, ' + (ctx.iceCourses === 1 ? 'one row' : ctx.iceCourses + ' rows') + ' 3 ft wide';
    if (row.name === 'Ice barrier at eaves and openings') return 'Eaves ' + feet(ctx.eaveLf) + ', then around pipes, chimneys and skylights';
    if (row.name === ICE_OPENINGS) return [[ctx.pipes, 'pipe'], [ctx.chimneys, 'chimney'], [ctx.skylights, 'skylight']].filter((x) => x[0] > 0).map((x) => x[0] + ' ' + x[1] + (x[0] === 1 ? '' : 's')).join(', ');
    if (row.name === 'Valley lining') return '3 ft wide, the full length of each valley';
    if (/^RFG STRT|^(RFG|CUP) DRPE/.test(row.code)) return split(ctx.eaveLf, 'Eaves', ctx.rakeLf, 'rakes');
    if (row.name === 'Hip and ridge cap') return split(ctx.ridgeLf, 'Ridge', ctx.hipLf, 'hips');
    return '';
  }

  // A full redeck: the decking lines cover the roof being done, so nobody is told to replace only the bad wood. The roof is
  // its measured size; with no size on the page (signed, then changed), the smaller of the estimate's tear-off and roofing
  // lines. No roofing on the estimate = a decking repair, never a redeck.
  function isRedeck(rows, measurements) {
    const sum = (test) => rows.filter(test).reduce((n, r) => n + (Number(r.quantity) || 0), 0);
    const roofing = sum((r) => r.unit === 'SQ' && r.covers) * 100, tearOff = sum((r) => r.unit === 'SQ' && /^LAB TO/.test(r.code)) * 100;
    const size = Number(measurements && measurements.rawSqft) || Math.min(roofing, tearOff || roofing);
    return roofing > 0 && size > 0 && sum((r) => r.unit === 'SF' && PANEL.test(r.code)) >= size * 0.99;
  }

  // The package the job is on and the crew's rules that come with it. Joe's five packages live in roof-systems.js, the
  // one source: nails per shingle, the nail, and where ice barrier goes. Another company's packages set no such rules
  // here. `off` = where this estimate's own lines don't follow its package.
  function packageOf(estimate) {
    const lines = ((estimate && estimate.lines) || []).filter((l) => l && Number(l.quantity) > 0);
    const RS = window.NBDRoofSystems, C = window.NBD_ESTIMATE_CONFIG, cat = window.NBD_XACT_CATALOG, tier = str(estimate && estimate.tier);
    const shingle = RS ? RS.shingleOf(lines) : null, sixLine = lines.some((l) => l.code === 'CUP FNR');
    const count = (six) => (six ? 'Six nails in each shingle' : 'At least four nails in each shingle, more where the wrapper calls for it');
    const p = { name: '', nails: count(sixLine), rule: '', ice: '', openings: false, off: [] };
    if (!RS || RS.TIERS.indexOf(tier) === -1 || !(shingle || lines.some((l) => /^JT PKG-/.test(str(l.code))))) return p;
    p.name = C && C.tierLabel ? C.tierLabel(tier) : tier;
    if (!RS.isPlatform()) return p;
    const six = sixLine || RS.SIX_NAIL_TIERS.indexOf(tier) !== -1, nail = RS.codeFor('nails', tier);
    const deck = /-FC$/.test(RS.codeFor('iceWater', tier, RS.brandOf(lines) || 'gaf'));
    const named = (l) => noMoney(l.name) || str(l.code);
    p.nails = count(six);
    p.rule = p.nails + (nail === 'RFG NAIL-LUMA' ? '. LumaNails, ring shank' : '. Coil roofing nails');
    p.openings = !deck && tier !== 'economy';
    p.ice = deck ? 'The whole deck' : p.openings ? 'Eaves, valleys and around openings' : 'Eaves and valleys';
    if (!shingle) return p;
    if (RS.inLineup(shingle) && RS.tierOfShingle(shingle, tier) !== tier) p.off.push('The shingle on this estimate is not the ' + p.name + ' shingle: ' + named(lines.find((l) => l.code === shingle)) + '.');
    const nailLine = lines.find((l) => RS.slotOf(l.code) === 'nails');
    if (nailLine && nailLine.code !== nail) p.off.push(p.name + ' calls for ' + (nail === 'RFG NAIL-LUMA' ? 'LumaNails' : 'coil roofing nails') + '. This estimate lists ' + named(nailLine) + '.');
    const ice = lines.filter((l) => /^(RFG|CUP) (IWS|RNB)/.test(str(l.code)));
    if (!ice.length) p.off.push(p.name + ' calls for ice barrier. This estimate has no line for it.');
    else if (deck !== ice.some((l) => /-FC$/.test(l.code))) p.off.push(p.name + ' calls for ice barrier on ' + p.ice.charAt(0).toLowerCase() + p.ice.slice(1) + '. This estimate lists ' + named(ice[0]) + '.');
    return p;
  }

  const workLine = (l) => {
    const unit = str(l.unit).toUpperCase();
    return noMoney(l.name) + (unit && unit !== 'JOB' ? ', ' + round2(l.quantity) + ' ' + unit : '');
  };

  /** What the saved crew sheet and this page don't agree on: [] = they agree, null = no crew sheet for this estimate. */
  function crewSheetDiffs(estimate, src) {
    const s = src || {}, cs = s.crewSheet;
    if (!cs || !s.estimateId || cs.estimateId !== s.estimateId) return null;
    const out = [];
    if (s.signedAt && Number(cs.signedAt) !== Number(s.signedAt)) out.push('The crew sheet was saved from an earlier signature. Open it and press Fill in again.');
    const mine = ((estimate && estimate.lines) || []).filter((l) => l && !OFFICE.test(str(l.code)) && Number(l.quantity) > 0).map(workLine).filter(Boolean);
    const theirs = str(cs.work).split('\n').map((x) => x.trim()).filter(Boolean);
    mine.filter((x) => theirs.indexOf(x) === -1).forEach((x) => out.push('Not on the crew sheet: ' + x));
    theirs.filter((x) => mine.indexOf(x) === -1).forEach((x) => out.push('Only on the crew sheet: ' + x));
    return out;
  }

  function buildRows(estimate, meta) {
    const pkg = meta.pkg || packageOf(estimate);
    const PS = window.NBDPlainScope, EL = window.EstimateLogic, cat = window.NBD_XACT_CATALOG;
    const ctx = (EL && EL.buildContext && meta.measurements) ? EL.buildContext(meta.measurements) : null;
    const f = { state: meta.state || '', valley: meta.valley || '', valleyKey: meta.valleyKey || '', nails: pkg.nails + '.', openings: pkg.openings, sweeps: sweepsOf(estimate, meta) };
    const val = (v, r) => (typeof v === 'function' ? v(f, r) : v);
    const plain = PS.plainRows(estimate, meta.measurements, f.state);
    const subOf = (r) => str(r.line.subcategory || (cat && cat.byCode && cat.byCode[r.code] && cat.byCode[r.code].sub));
    f.iceOpenings = plain.some((r) => r.name === ICE_OPENINGS);   // counted on a line of its own
    f.redeck = isRedeck(plain.map((r) => ({ code: r.code, unit: r.unit, quantity: r.quantity, covers: ROOFING.test(subOf(r)) })), meta.measurements);
    const rows = plain.map((r) => {
      const sub = subOf(r);
      const k = kindOf(r, sub), at = KINDS.indexOf(k);
      return { code: r.code, name: noMoney(r.name), quantity: r.quantity, unit: r.unit, codeRef: r.codeRef, note: noMoney(r.note),
        product: noMoney(r.line.name) || r.name, office: OFFICE.test(r.code), upgrade: r.line.upgrade === true, stage: k[1],
        order: at === -1 ? SHINGLES_AT : at,   // KINDS is in build order; shingles go on right after the starter
        where: whereOf(r, ctx), how: val(k[2], r), photos: val(k[3], r) };
    });
    // Ice barrier counted as one line (the whole deck, or a typed quantity) has no valley row: the picked style goes on that line.
    const style = 'Valley: ' + f.valley, ice = rows.find((r) => /^(RFG|CUP) (IWS|RNB)/.test(r.code));
    if (f.valley && ice && !rows.some((r) => r.how.indexOf(style) !== -1)) ice.how = ice.how.concat(style);
    return rows;
  }

  /**
   * What the page says, with nothing drawn yet.
   * meta: the builder's meta plus build: { estimateId, signedAt, changed, crewSheet, color, access, notes, roofDetails, garage }.
   */
  function describe(estimate, meta) {
    meta = meta || {};
    const EF = window.EstimateFinalization, P = EF && EF.docParts;
    if (!P || !window.NBDPlainScope) throw new Error('The document engine is still loading. Try again in a moment.');
    if (!estimate || !(estimate.lines || []).length) throw new Error('This estimate has no lines yet.');
    const customer = meta.customer || {}, src = meta.build || {};
    const J = window.NBDJurisdiction, S = window.NBDEstimateScope;
    const state = (J && J.stateFromAddress && J.stateFromAddress(customer.address)) || '';
    const d = (S && S.cleanRoofDetails && S.cleanRoofDetails(src.roofDetails)) || {};
    const vt = S && S.VALLEY_TYPES && S.VALLEY_TYPES[d.valley];
    const pkg = packageOf(estimate);
    const rows = buildRows(estimate, Object.assign({}, meta, { pkg: pkg, state: state, valley: vt ? vt.text + (d.valley === 'california' ? ' No metal showing.' : '') : '', valleyKey: d.valley || '' }));
    const crew = rows.filter((r) => !r.office), office = rows.filter((r) => r.office);
    const insurance = P.isInsuranceJob(estimate, meta);
    const m = meta.measurements || {}, sq = S && S.squaresFromMeasurements ? S.squaresFromMeasurements(meta.measurements) : null;
    const open = 'Not picked yet';
    const shingle = crew.find((r) => /^(Laminated|Designer)|3-Tab/.test(r.name));

    const roof = [sq ? round2(sq) + ' squares measured' : '', Number(m.pitch) > 0 ? round2(m.pitch) + '/12 pitch' : '', Number(m.stories) > 0 ? round2(m.stories) + (Number(m.stories) === 1 ? ' story' : ' stories') : '',
      Number(m.tearOffLayers) > 0 ? round2(m.tearOffLayers) + (Number(m.tearOffLayers) === 1 ? ' layer' : ' layers') + ' to tear off' : ''].filter(Boolean).join(', ');
    const facts = [['Property', customer.address], ['Roof', roof], ['Package', pkg.name], ['Nails', pkg.rule], ['Ice barrier goes on', pkg.ice],
      ['Shingle', shingle ? shingle.product : ''], ['Shingle color', noMoney(src.color) || open],
      ['Valleys', d.valley === 'none' ? 'None on this roof' : (vt ? vt.name : open)], ['Pipe boot color', d.boot || open], ['Drip edge color', d.drip || open],
      ['Access', noMoney(src.access) || 'None noted']].filter((x) => str(x[1]));

    const diffs = crewSheetDiffs(estimate, src), warn = [];
    if (src.changed) warn.push('This estimate has changes the customer has not signed. This page is the signed version, so the roof size and the feet are left off.');
    if (!src.signedAt) warn.push('Not signed yet. Check it again after the customer signs, before anything is ordered.');
    if (rows.some((r) => /^JT PKG-/.test(r.code))) warn.push('This estimate is one package price, so its parts are not listed here. Write them on the crew sheet.');
    pkg.off.forEach((x) => warn.push(x));
    if (NO_METAL[d.valley] && crew.some((r) => VALLEY_METAL.test(r.code))) warn.push('Valley metal is on this estimate, but the valleys are picked as ' + NO_METAL[d.valley] + '. Settle which one is right before the crew starts.');
    (diffs || []).forEach((x) => warn.push(x));

    return { rows: rows, facts: facts, warnings: warn, agrees: !!diffs && !diffs.length, insurance: insurance, signedAt: src.signedAt || null,
      quantityNote: 'Quantities are order quantities, waste included where the line is measured in roof area.' + (insurance && S && S.laborOnMeasured && S.laborOnMeasured(estimate.lines, meta.measurements) ? ' Tear-off, steep and height labor, and labor to install shingles, metal roofing or modified bitumen, is counted without waste.' : '') + ' Follow the maker\'s instructions on the wrapper. If they differ from this page, the wrapper wins.',
      stages: STAGES.map((name, i) => ({ name: name, rows: crew.filter((r) => r.stage === i).sort((x, y) => x.order - y.order) })).filter((s) => s.rows.length),
      office: office, garage: noMoney(src.garage), notes: noMoney(src.notes) };
  }

  function format(estimate, meta) {
    meta = meta || {};
    const D = describe(estimate, meta), EF = window.EstimateFinalization, P = EF.docParts;
    const esc = EF.escapeHtml, b = P.resolveBrand(), acc = b.accent, est = meta.estimate || {}, customer = meta.customer || {};
    const warn = D.warnings;
    const qty = (r) => EF.fmtQty(r.quantity, r.unit) + ' ' + (r.unit || '');

    const li = (x) => `<li>${esc(x)}</li>`;
    const stages = D.stages.map((s) => `
<div class="cat-hdr">${esc(s.name)}</div>
<table class="bs"><thead><tr><th>Line</th><th>Product, place and how</th><th>Photos</th></tr></thead><tbody>${s.rows.map((r) => `
  <tr>
    <td class="bs-line"><strong>${esc(r.name)}</strong><div class="bs-qty">${esc(qty(r))}</div>${r.codeRef ? `<div class="code-refs">${esc(r.codeRef)}</div>` : ''}${r.upgrade && D.insurance ? '<div class="bs-up">Owner\'s upgrade, not on the insurance scope</div>' : ''}</td>
    <td><strong>${esc(r.product)}</strong>${r.where ? `<div>${esc(r.where)}</div>` : ''}${r.how.length ? `<ul>${r.how.map(li).join('')}</ul>` : ''}${r.note ? `<div class="reason">${esc(r.note)}</div>` : ''}</td>
    <td class="bs-ph">${r.photos.map((x) => `<div>☐ ${esc(x)}</div>`).join('') || '—'}</td>
  </tr>`).join('')}</tbody></table>`).join('');

    const html = `<!DOCTYPE html>
<html class="nbd-est-doc"><head><meta charset="UTF-8">
<title>Build Scope — ${esc(customer.address || est.number || '')} — ${EF.fmtDate(est.date)}</title>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Lato:wght@400;700&display=swap" rel="stylesheet">
<style>${P.buildBaseCss(acc)}
    .cat-hdr, tr, .bs-warn { break-inside:avoid; }
    .cat-hdr { break-after:avoid; }
    .bs { table-layout:fixed; }
    .bs th:nth-child(1) { width:27%; } .bs th:nth-child(3) { width:25%; }
    .bs ul { margin:4px 0 0 16px; line-height:1.45; }
    .bs-qty { font-size:14px; font-weight:700; margin-top:2px; }
    .bs-up { font-size:11px; color:#4C4C4D; margin-top:3px; }
    .bs-ph div { margin-bottom:4px; }
    .bs-only { font-size:12px; font-weight:700; color:#4C4C4D; margin-top:6px; }
    .bs-warn { border:1px solid #111; border-left:4px solid #b91c1c; padding:10px 14px; margin:0 0 14px; font-size:12px; }
    .bs-warn ul { margin:4px 0 0 16px; line-height:1.5; }
    .scope-note { font-size:12px; color:#4C4C4D; margin-bottom:6px; }
    @media screen and (max-width:600px) {
      .bs thead { display:none; }
      .bs tr { display:block; border-bottom:2px solid #dfe2e7; padding:6px 0; }
      .bs td { display:block; border-bottom:0; }
    }
</style>
</head><body>
<div class="hdr">
  <div>
    <div class="brand">${P.brandHeaderHtml(b)}</div>
    <div class="bs-only">Crew and office copy</div>
  </div>
  <div class="doc-hdr">
    <div class="doc-title">Build Scope</div>
    <div class="doc-date">${EF.fmtDate(est.date)}</div>
    <div class="doc-date">Estimate #${esc(est.number || '')}</div>${D.signedAt ? `
    <div class="doc-date">Signed ${EF.fmtDate(new Date(Number(D.signedAt)))}</div>` : ''}
  </div>
</div>
${warn.length ? `<div class="bs-warn"><strong>Check before the crew starts</strong><ul>${warn.map(li).join('')}</ul></div>` : ''}${D.agrees ? `
<p class="scope-note" style="margin-bottom:14px;">Every line agrees with the crew sheet saved on this job.</p>` : ''}
<div class="field-grid">${D.facts.map((x) => `<div class="field"><label>${esc(x[0])}</label><div class="v">${esc(x[1])}</div></div>`).join('')}</div>
<h2>The build, in order</h2>
<p class="scope-note">${D.quantityNote}</p>
${stages}
${D.office.length ? `<h2>For the office</h2>
<p class="scope-note">${D.office.map((r) => esc(r.product + ', ' + qty(r))).join('<br>')}</p>` : ''}
${D.garage ? `<p class="scope-note">${esc(D.garage)}</p>` : ''}${D.notes ? `<h2>Notes for the crew</h2>
<p class="scope-note">${esc(D.notes)}</p>` : ''}
</body></html>`;

    return { format: 'build-scope', title: 'Build Scope', html: html, rows: D.rows, warnings: warn, lineCount: D.rows.length, total: estimate.total };
  }

  window.NBDBuildScope = { format: format, describe: describe, packageOf: packageOf, buildRows: buildRows, crewSheetDiffs: crewSheetDiffs, workLine: workLine, OFFICE: OFFICE, STAGES: STAGES };
})(typeof window !== 'undefined' ? window : module.exports);
