/**
 * gutter-sub-plus.js — full gutter jobs priced from the company's own all-in
 * sell prices (J-133, 2026-12-30). Switched off: the feature flag
 * `gutterSubPlusV2` is false until someone turns it on, and while it is off
 * every template prices exactly as it did.
 *
 * A full gutter job (a template that carries `gutterSubPlus`) is hung by a
 * hired gutter crew at one price that covers everything. So it is sold at
 * feet of gutter + feet of downspout + elbows + a leaf guard if one is picked.
 * Removal, haul-away, corners, end caps, hangers, the trip and the cleanup are
 * inside that price and are never charged again. Repairs, downspout-only work
 * and the screens the company hangs itself are not touched here.
 *
 * NO PRICE LIVES IN THIS FILE. Sell prices and the crew's rates are private:
 * catalogCosts/{companyId}.gutterSubPlus (catalog-costs.js). A size or product
 * with no price there stops the estimate ("price needed"); it never falls back
 * to the starter catalog and never prints $0.
 *
 * job-templates.js asks plan() once per estimate, before it makes any line, so
 * picking the same templates in another order gives the same total. Quick
 * Proposal goes through the same call.
 */
(function (root) {
  'use strict';

  var FLAG = 'gutterSubPlusV2';
  var JOB_CODE = 'JT GUTTER-JOB', ASK_CODE = 'JT GUTTER-ASK';
  var GUTTER = { 'GTR 5K-AL': { size: 5, key: 'gutter5Lf' }, 'GTR 6K-AL': { size: 6, key: 'gutter6Lf' } };
  var SPOUT = { 'GTR DSP23-AL': { name: '2x3', key: 'downspout23Lf', elbow: 'elbow23Each' }, 'GTR DSP34-AL': { name: '3x4', key: 'downspout34Lf', elbow: 'elbow34Each' } };
  var GUTTER_PICKS = [{ label: '5-inch K-Style Aluminum Seamless', code: 'GTR 5K-AL' }, { label: '6-inch K-Style Aluminum Seamless', code: 'GTR 6K-AL' }];
  var SPOUT_PICKS = [{ label: '2x3 Downspout Aluminum', code: 'GTR DSP23-AL' }, { label: '3x4 Downspout Aluminum', code: 'GTR DSP34-AL' }];
  // Lines the all-in price covers.
  var COVERED = /^(LAB MOB|LAB CLN-M|DSP HAUL|GTR (HNG-H|EC|MITR|SPLASH))$/;
  var VISIT = /^(LAB MOB|LAB CLN-M|DSP HAUL)$/;
  // The numbers new lines are filed under. Never reuse or renumber one: a saved row carries it.
  var SLOT = { elbows: 9101, count: 9102, tall: 9103, trex: 9104, doublePro: 9105, adapter: 9106 };
  var GUARD = { trex: { key: 'trexLf', name: 'Alu-Rex T-Rex gutter guard' }, doublePro: { key: 'doubleProLf', name: 'Alu-Rex Double Pro gutter guard' } };
  var RULES = { lfPerDrop1: 12, lfPerDrop2: 20, elbowsPerDrop: 3 };
  // No approved rate for these: a person prices the job.
  var ASK_FIRST = { jt_gi_half_round: 1, jt_gi_copper_accent: 1 };
  var TEAR_OFF = 'jt_gr_tearoff_only', EXTENSIONS = 'jt_gr_downspout_ext_4ea';
  var NONE = 0;
  var quick = null;   // Quick Proposal's size and guard answers, only while it is pricing

  function flagOn() {
    var f = root && root.NBDFlags;
    try { return !!(f && typeof f.enabled === 'function' && f.enabled(FLAG)); } catch (e) { return false; }
  }
  function num(v) { var n = Number(v); return v == null || v === '' || !isFinite(n) || n < 0 ? null : n; }
  function book() {
    var c = root && root.NBDCatalogCosts;
    try { return (c && typeof c.gutterSubPlus === 'function' && c.gutterSubPlus()) || {}; } catch (e) { return {}; }
  }
  function rules() {
    var r = book().rules || {}, out = {};
    Object.keys(RULES).forEach(function (k) { out[k] = num(r[k]) > 0 ? num(r[k]) : RULES[k]; });
    return out;
  }
  function idOf(tpl) { return (tpl && (tpl.basedOn || tpl.id)) || ''; }
  function handles(tpl) { return !!(tpl && tpl.gutterSubPlus && Number(tpl.gutterSubPlus.per) > 0); }

  // ── the template as the build screen shows it while the switch is on ─────
  // The shipped template is never changed: a copy gets both sizes, a downspout
  // count, elbows and the two guards, added after its own lines so every price
  // the company saved stays on the line it was saved for.
  function dress(tpl) {
    if (!handles(tpl) || !flagOn() || (tpl.items || []).some(function (i) { return i && i.gsp; })) return tpl;
    var c = tpl.gutterSubPlus, r = rules(), g = tpl.items.findIndex(function (i) { return i && /^GTR [56]K-/.test(i.code || ''); });
    var d = tpl.items.findIndex(function (i) { return i && /^GTR DSP(23|34)-/.test(i.code || ''); });
    if (g === -1 || d === -1) return tpl;
    var follows = tpl.items[g].follows || String(tpl.items[g].qty);
    var drops = 'max(1, ceil((' + follows + ') * ' + c.drops + ' / ' + c.per + '))';
    var tall = Number((tpl.measurements || {}).stories) > 1;
    var n = dropsFor(c, Number(tpl.items[g].qty));
    var add = function (item, picks) {
      var have = item.brandOptions && item.brandOptions.length ? item.brandOptions : [];
      return have.concat(picks.filter(function (p) { return !have.some(function (o) { return o.code === p.code; }); }));
    };
    var items = tpl.items.map(function (it, i) {
      if (i === g) return Object.assign({}, it, { brandOptions: add(it, GUTTER_PICKS), follows: follows, gspWas: { brandOptions: it.brandOptions, follows: it.follows, qty: it.qty } });
      if (i === d) return Object.assign({}, it, { brandOptions: add(it, SPOUT_PICKS), qty: n * (tall ? r.lfPerDrop2 : r.lfPerDrop1),
        follows: drops + ' * (stories > 1 ? ' + r.lfPerDrop2 + ' : ' + r.lfPerDrop1 + ')', gspWas: { brandOptions: it.brandOptions, follows: it.follows, qty: it.qty } });
      return it;
    });
    var row = function (part, custom, more) { items.push(Object.assign({ gsp: part, slot: SLOT[part], custom: custom }, more)); };
    row('elbows', { name: 'Downspout elbows', desc: r.elbowsPerDrop + ' for each downspout until you type the count.', unit: 'EA', qty: n * r.elbowsPerDrop, category: 'downspout' }, { follows: drops + ' * ' + r.elbowsPerDrop });
    row('count', { name: 'How many downspouts', desc: 'Sets the downspout feet and the elbows. Worked out from the gutter feet until you type it. Not a charge of its own.', unit: 'EA', qty: n, category: 'downspout' }, { follows: drops });
    row('tall', { name: 'How many of them run two stories', desc: 'Leave it blank unless the house is part one story, part two. ' + r.lfPerDrop1 + ' ft each on one story, ' + r.lfPerDrop2 + ' ft on two.', unit: 'EA', qty: null, category: 'downspout' }, { follows: '0' });
    ['trex', 'doublePro'].forEach(function (k) {
      row(k, { name: GUARD[k].name, desc: 'Goes on every foot of the new gutter until you type the feet. One kind of guard on a gutter.', unit: 'LF', qty: Number(tpl.items[g].qty), category: 'gutters' }, { optional: true, startsOff: true, follows: follows });
    });
    row('adapter', { name: 'Underground drain pipe adapter', desc: 'One for each downspout that goes into a buried pipe.', unit: 'EA', qty: 1, category: 'downspout' }, { optional: true, startsOff: true });
    var said = /(\d+) (?:downspout |oversized )?drops/.exec(String(tpl.scopeNotes || '')), notes = [
      'PRICE: feet of gutter, feet of downspout and elbows, from your full gutter job prices. Removal, haul-away, corners and a second story are inside those prices.',
      'Downspouts start at ' + c.drops + ' for every ' + c.per + ' ft of gutter. Count them on site.' +
        (said && Number(said[1]) !== Number(c.drops) ? ' The note above says ' + said[1] + ', and the price has always counted ' + c.drops + '.' : ''),
      'Your gutter crew\'s smallest charge for one visit is not on file, so check it before you quote a very small job.'];
    return Object.assign({}, tpl, { items: items, scopeNotes: String(tpl.scopeNotes || '') + ' ' + notes.join(' ') , gspNotes: String(tpl.scopeNotes || '') });
  }
  // A template saved from the editor goes back to its own lines first, so none
  // of the lines above are stored in it and turning the switch off is complete.
  function undress(tpl) {
    if (!tpl || !Array.isArray(tpl.items) || !tpl.items.some(function (i) { return i && (i.gsp || i.gspWas); })) return tpl;
    tpl.items = tpl.items.filter(function (i) { return !(i && i.gsp); }).map(function (i) {
      if (!i || !i.gspWas) return i;
      var was = i.gspWas, out = Object.assign({}, i);
      delete out.gspWas;
      ['brandOptions', 'follows'].forEach(function (k) { if (was[k] == null) delete out[k]; else out[k] = was[k]; });
      if (/^GTR DSP/.test(out.code || '')) out.qty = was.qty;
      return out;
    });
    if (tpl.gspNotes != null) { tpl.scopeNotes = tpl.gspNotes; delete tpl.gspNotes; }
    return tpl;
  }

  // ── quantities ───────────────────────────────────────────────────────────
  function dropsFor(c, feet) { return feet > 0 ? Math.max(1, Math.ceil(Math.round(feet * c.drops / c.per * 1e6) / 1e6)) : 0; }
  /** q = { feet, stories, drops, tall, spoutFeet, elbows }, the last four only when typed. Null spoutFeet = three stories, not typed. */
  function quantities(cfg, q) {
    var r = rules(), drops = num(q.drops) != null ? Math.ceil(num(q.drops)) : dropsFor(cfg, q.feet), stories = Number(q.stories) || 1;
    var tall = num(q.tall) != null ? Math.min(Math.ceil(num(q.tall)), drops) : stories > 1 ? drops : 0;
    var feet = num(q.spoutFeet);
    if (feet == null) feet = stories > 2 && num(q.tall) == null ? null : (drops - tall) * r.lfPerDrop1 + tall * r.lfPerDrop2;
    return { drops: drops, tall: tall, spoutFeet: feet, elbows: num(q.elbows) != null ? num(q.elbows) : drops * r.elbowsPerDrop };
  }

  // ── one pass over everything picked ──────────────────────────────────────
  function plain(n) { return String(Math.round(n * 100) / 100); }
  /**
   * picks: [{ tpl, choice(i), included(i), picked(i), measured(i) }] in any order.
   * o: { stories, mesh: the company's own screen price a foot, itemized: an insurance scope }.
   * → null when no full gutter job is here, else { at: [per pick], lines, warnings, cost… }.
   *   at[p].items[i]: { skip } | { qty, price, cost, code } | { qty }; undefined = as before.
   */
  function plan(picks, o) {
    o = o || {};
    var b = book(), sell = b.sell || {}, cost = b.cost || {}, warnings = [], asks = [], lines = [], rows = [];
    var at = picks.map(function () { return { items: {}, noMin: false }; });
    var ask = function (t) { if (asks.indexOf(t) === -1) asks.push(t); };
    var jobs = [];
    picks.forEach(function (p, n) {
      if (ASK_FIRST[idOf(p.tpl)] && !o.itemized) {
        (p.tpl.items || []).forEach(function (it, i) {
          if (it && /^GTR (HR|DSP|5K|6K)/.test(it.code || '') && p.included(i) && !(p.choice(i) && p.choice(i).unitPriceOverride != null)) at[n].items[i] = { unset: true };
        });
      }
      if (!handles(p.tpl) || !(p.tpl.items || []).some(function (i) { return i && i.gsp; })) return;
      var part = function (k) { return p.tpl.items.findIndex(function (i) { return i && i.gsp === k; }); };
      var pick = quick && quick[p.tpl.id] || {}, items = p.tpl.items, act = at[n].items;
      var g = items.findIndex(function (i) { return i && i.gspWas && /^GTR [56]K-/.test(i.code || ''); });
      var d = items.findIndex(function (i) { return i && i.gspWas && /^GTR DSP/.test(i.code || ''); });
      var gCode = pick.gutter || p.picked(g), dCode = pick.spout || p.picked(d), run = GUTTER[gCode], spout = SPOUT[dCode];
      if (!run || o.itemized || !p.included(g)) {
        // An insurance scope, steel, copper or no gutter: the template's own lines, as they were.
        items.forEach(function (it, i) { if (it && it.gsp) act[i] = { skip: true }; });
        if (!(p.choice(d) && p.choice(d).qty != null)) act[d] = { qty: items[d].gspWas.qty };
        return;
      }
      var typed = function (i) { var c = i === -1 ? null : p.choice(i); return c && c.qty != null && c.qty !== '' ? num(c.qty) : null; };
      var own = function (i) { var c = p.choice(i); return !!(c && (c.unitPriceOverride != null || c.flatPrice != null)); };
      var feet = typed(g) != null ? typed(g) : p.measured(g) != null ? p.measured(g) : Number(items[g].qty);
      var stories = Number(o.stories) || Number((p.tpl.measurements || {}).stories) || 1;
      var q = quantities(p.tpl.gutterSubPlus, { feet: feet, stories: stories, drops: typed(part('count')), tall: typed(part('tall')), spoutFeet: typed(d), elbows: typed(part('elbows')) });
      var job = { n: n, tpl: p.tpl, run: run, spout: spout, feet: feet, feetTyped: typed(g) != null, q: q, cents: 0, words: [], guards: [], asked: false, noCost: false,
        haul: items.some(function (it, i) { return it && it.code === 'DSP HAUL' && p.included(i); }), corners: items.some(function (it, i) { return it && it.code === 'GTR MITR' && p.included(i); }) };
      jobs.push(job);
      var charge = function (i, key, qty, code) {
        if (own(i)) { act[i] = { qty: qty, code: code }; return; }       // a price typed on this estimate wins
        if (!(qty > 0)) { act[i] = { skip: true }; return; }
        var price = num(sell[key]), pays = num(cost[key]);
        if (!(price > 0)) { act[i] = { unset: true, qty: qty, code: code }; job.asked = true; return; }
        act[i] = { qty: qty, code: code, price: price, cost: pays, skip: pays == null };
        if (pays == null) job.noCost = true;
        job.cents += Math.round(price * qty * 100);
        rows.push({ key: key, qty: qty, cents: Math.round(price * qty * 100), costCents: pays == null ? null : Math.round(pays * qty * 100) });
      };
      charge(g, run.key, feet, gCode);
      if (p.included(d) && q.spoutFeet == null) { act[d] = { skip: true }; ask('Downspout feet on a three-story house (type them on the downspout line)'); }
      else if (!p.included(d)) act[d] = { skip: true };
      else if (spout) charge(d, spout.key, q.spoutFeet, dCode);
      else act[d] = { qty: q.spoutFeet };                              // a steel downspout keeps its own price
      items.forEach(function (it, i) {
        if (!it || i === g || i === d) return;
        var guard = it.gsp && GUARD[it.gsp];
        if (guard) {
          if (!(p.included(i) || pick.guard === it.gsp)) { act[i] = { skip: true }; return; }
          var gf = typed(i) != null ? typed(i) : feet;
          job.guards.push({ i: i, feet: gf, name: guard.name });
          charge(i, guard.key, gf);
        } else if (it.gsp === 'elbows') {
          if (!p.included(i) || !p.included(d)) act[i] = { skip: true };
          else charge(i, spout ? spout.elbow : 'none', q.elbows);
        } else if (it.gsp === 'adapter') { if (p.included(i)) charge(i, 'drainAdapterEach', typed(i) != null ? typed(i) : 1); }
        else if (it.gsp) act[i] = { skip: true };
        else if (COVERED.test(it.code || '') && !own(i)) act[i] = { skip: true };
      });
      // The template's own screen is the company's to hang and keeps the company's
      // price. A guard the gutter crew hangs takes its place.
      items.forEach(function (it, i) {
        if (!it || !/^GTR GG-/.test(it.code || '') || !p.included(i)) return;
        if (job.guards.length && typed(i) == null) { act[i] = { skip: true }; return; }
        var gf = typed(i) != null ? typed(i) : feet, code = p.picked(i), mesh = code === 'GTR GG-MIC' ? num(o.mesh) : null;
        job.guards.push({ i: i, feet: gf, name: 'gutter guard' });
        if (own(i)) { act[i] = { qty: gf }; return; }
        if (!(mesh > 0)) { act[i] = { unset: true, qty: gf }; job.asked = true; return; }
        act[i] = { qty: gf, price: mesh, keepCost: true };
        job.cents += Math.round(mesh * gf * 100);
        rows.push({ key: 'screen', qty: gf, cents: Math.round(mesh * gf * 100), costCents: null });
      });
    });
    if (!jobs.length) return asks.length || at.some(function (a) { return Object.keys(a.items).length; }) ? { at: at, lines: lines, warnings: warnings, jobs: [], rows: rows, templates: [] } : null;

    var total = jobs.reduce(function (s, j) { return s + j.feet; }, 0);
    if (jobs.length > 1 && jobs.some(function (j) { return !j.feetTyped; })) ask('Feet of gutter for each run (two new gutter jobs are picked: type the feet on both, or take one off)');
    var guardFeet = jobs.reduce(function (s, j) { return s + j.guards.reduce(function (t, x) { return t + x.feet; }, 0); }, 0);
    picks.forEach(function (p, n) {
      if (jobs.some(function (j) { return j.n === n; })) return;
      var items = p.tpl.items || [], act = at[n].items, id = idOf(p.tpl);
      if (id === TEAR_OFF) {
        // The new gutter job already takes the old gutters down and away.
        items.forEach(function (it, i) { act[i] = { skip: true }; });
        at[n].noMin = true;
        warnings.push('Removal and haul-away are already in the new gutter price, so the tear-off adds nothing. If it is for a different run, quote it on its own estimate.');
        jobs[0].haul = true;
        return;
      }
      items.forEach(function (it, i) {
        if (!it || !p.included(i) || (p.choice(i) && p.choice(i).unitPriceOverride != null)) return;
        // Same crew, same visit: no second trip, cleanup or haul-away.
        if (/^gutters_/.test(p.tpl.category || '') && VISIT.test(it.code || '')) act[i] = { skip: true };
        if (/^GTR GG-/.test(it.code || '')) guardFeet += (p.choice(i) && num(p.choice(i).qty) != null) ? num(p.choice(i).qty) : Number(it.qty) || 0;
        if (/^GTR DSP/.test(it.code || '') && /^gutters_/.test(p.tpl.category || '') && id !== EXTENSIONS && !ASK_FIRST[id]) {
          ask('Downspouts picked twice (the new gutter job has them: take the downspout template off, and raise the count on the gutter job if there are extra ones)');
        }
        if (/^GTR [56]K-/.test(it.code || '') && !handles(p.tpl) && !ASK_FIRST[id]) warnings.push('Two gutter runs are picked. Make sure they are not the same gutter.');
        if (/^RFG (GAPR|DRPE)/.test(it.code || '')) jobs.forEach(function (j) {
          j.tpl.items.forEach(function (x, k) {
            if (x && x.code === 'RFG GAPR' && picks[j.n].included(k) && !at[j.n].items[k]) { at[j.n].items[k] = { skip: true }; warnings.push('The gutter apron is left off: the other job on this quote already has the metal at that edge.'); }
          });
        });
      });
    });
    if (guardFeet > total + 0.5) ask('Gutter guards picked twice (' + plain(guardFeet) + ' ft of guard on ' + plain(total) + ' ft of gutter: keep one, or type the feet of each)');

    // One priced line a job: what the customer reads. The parts under it carry the
    // crew's rate for the margin and print no price of their own.
    jobs.forEach(function (j, k) {
      if (j.asked || !(j.cents > 0)) return;
      var name = 'New ' + j.run.size + '-inch seamless aluminum gutters: ' + plain(j.feet) + ' ft of gutter';
      if (j.q.drops > 0 && j.spout) name += ', ' + j.q.drops + (j.q.drops === 1 ? ' downspout' : ' downspouts') + ' (' + j.spout.name + ', ' + plain(j.q.spoutFeet || 0) + ' ft), ' + plain(j.q.elbows) + ' elbows';
      j.guards.forEach(function (x) { name += ', ' + plain(x.feet) + ' ft of ' + x.name; });
      name += '. Included: ' + (j.haul ? 'removal and haul-away of the old gutters, ' : '') + (j.corners ? 'corners, ' : '') + 'end caps, hangers, splash blocks and cleanup.';
      lines.push({ code: JOB_CODE + (k ? '-' + (k + 1) : ''), name: name, desc: name, description: name, category: 'gutters', unit: 'JOB', qtyOverride: 1,
        materialCost: NONE, laborCost: NONE, costUnset: j.noCost, fixedRetail: j.cents / 100, tier: 'any', source: 'job-template-gutters', tags: ['gutter-job'], forPick: j.n });
      j.name = name;
    });
    asks.forEach(function (t, k) {
      lines.push({ code: ASK_CODE + (k ? '-' + (k + 1) : ''), name: t, desc: t, category: 'gutters', unit: 'EA', qtyOverride: 1, materialCost: NONE, laborCost: NONE,
        costUnset: true, fixedRetail: null, tier: 'any', source: 'job-template-gutters', tags: [] });
    });
    if (jobs.some(function (j) { return j.noCost; })) warnings.push('The gutter crew\'s rate is not on file for part of this job, so its margin cannot be checked.');
    return { at: at, lines: lines, warnings: warnings, jobs: jobs, rows: rows, asks: asks,
      // Templates hung by the hired crew: the company sends no crew of its own.
      templates: jobs.map(function (j) { return j.tpl.id; }).concat(picks.filter(function (p, n) { return at[n].noMin; }).map(function (p) { return p.tpl.id; })),
      costCents: rows.reduce(function (s, r) { return s + (r.costCents || 0); }, 0) };
  }

  /** A template's own words, when the rep picks the other size. */
  function sizeWords(text, size) {
    return String(text || '').replace(/\b[56]-inch\b/g, size + '-inch').replace(/\bK[56]\b/g, 'K' + size);
  }

  // ── Quick Proposal ───────────────────────────────────────────────────────
  // Its answers a = { ft, size, stories, drops, elb, guards } as quantities by line.
  function quickQty(tpl, a) {
    var out = {}, feet = Number(a.ft) || 0, r = rules(), elb = num(a.elb);
    var q = quantities(tpl.gutterSubPlus, { feet: feet, stories: a.stories, drops: num(a.drops) > 0 ? a.drops : null });
    if (elb > 0 && elb !== r.elbowsPerDrop) q.elbows = q.drops * elb;
    tpl.items.forEach(function (it, i) {
      if (!it) return;
      if (it.gsp === 'elbows') out[i] = q.elbows;
      else if (it.gsp === 'count') out[i] = q.drops;
      else if (it.gsp === 'tall') out[i] = q.tall;
      else if (GUARD[it.gsp] || /^GTR (GG-|[56]K-)/.test(it.code || '')) out[i] = feet;
      else if (it.gspWas) out[i] = q.spoutFeet;
    });
    return out;
  }
  /** Price with Quick Proposal's size and guard picks: { templateId: { size, guard } }. */
  function withPicks(picks, run) {
    var was = quick;
    quick = {};
    Object.keys(picks || {}).forEach(function (id) {
      var p = picks[id], six = Number(p.size) === 6;
      quick[id] = { gutter: six ? 'GTR 6K-AL' : 'GTR 5K-AL', spout: six ? 'GTR DSP34-AL' : 'GTR DSP23-AL', guard: GUARD[p.guard] ? p.guard : '' };
    });
    try { return run(); } finally { quick = was; }
  }

  var api = { FLAG: FLAG, JOB_CODE: JOB_CODE, ASK_CODE: ASK_CODE, SLOT: SLOT, GUARD: GUARD, RULES: RULES, on: flagOn, handles: handles, dress: dress, undress: undress,
    quantities: quantities, plan: plan, sizeWords: sizeWords, quickQty: quickQty, withPicks: withPicks };
  if (root) root.NBDGutterSubPlus = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null);
