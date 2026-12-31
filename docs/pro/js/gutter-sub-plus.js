/**
 * gutter-sub-plus.js — full gutter jobs priced from the company's own all-in
 * sell prices (J-133, 2026-12-30). Switched off: the feature flag
 * `gutterSubPlusV2` is false until someone turns it on, and while it is off
 * every template prices exactly as it did.
 *
 * A new gutter job (a template that carries `gutterSubPlus`) is hung by the
 * company's own crew or by a hired gutter crew. The rep says which on every job
 * (J-138, 2026-12-30); nothing is priced until then and nothing guesses. The
 * company's own crew keeps the company's own prices. The hired crew's one price
 * covers everything, with a smallest price for the job. So it is sold at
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
  var GUTTER = { 'GTR 5K-AL': { size: 5, line: 'gutter5Lf' }, 'GTR 6K-AL': { size: 6, line: 'gutter6Lf' } };
  var SPOUT = { 'GTR DSP23-AL': { name: '2x3', line: 'downspout23Lf', elbow: 'elbow23Each' }, 'GTR DSP34-AL': { name: '3x4', line: 'downspout34Lf', elbow: 'elbow34Each' } };
  var GUTTER_PICKS = [{ label: '5-inch K-Style Aluminum Seamless', code: 'GTR 5K-AL' }, { label: '6-inch K-Style Aluminum Seamless', code: 'GTR 6K-AL' }];
  var SPOUT_PICKS = [{ label: '2x3 Downspout Aluminum', code: 'GTR DSP23-AL' }, { label: '3x4 Downspout Aluminum', code: 'GTR DSP34-AL' }];
  // Lines the all-in price covers.
  var COVERED = /^(LAB MOB|LAB CLN-M|DSP HAUL|GTR (HNG-H|EC|MITR|SPLASH))$/;
  var VISIT = /^(LAB MOB|LAB CLN-M|DSP HAUL)$/;
  // The numbers new lines are filed under. Never reuse or renumber one: a saved row carries it.
  var SLOT = { elbows: 9101, count: 9102, tall: 9103, trex: 9104, doublePro: 9105, adapter: 9106, who: 9107 };
  var MIN_CODE = 'JT GUTTER-MIN', MIN_NAME = 'Minimum charge for a small gutter job';
  var WHO = { 'JT GUTTER-OWN': 'own', 'JT GUTTER-HIRED': 'hired' };
  var WHO_PICKS = [{ label: 'Pick one', code: '' }, { label: 'Your own crew', code: 'JT GUTTER-OWN' }, { label: 'Hired gutter crew', code: 'JT GUTTER-HIRED' }];
  var ASK_WHO = 'Who hangs the gutters (pick your own crew or the hired gutter crew, on the last line of the gutter job)';
  var ASK_MIN = 'Smallest price for a job the hired gutter crew hangs (Company prices, Full gutter jobs)';
  // warranty: Lincoln's words, 2026-12-30, from Alu-Rex's own sheets (2024/10). Change them only with a new check.
  // Never call the T-Rex lifetime clog-free, and never use one guard's line for the other.
  var GUARD = {
    trex: { line: 'trexLf', name: 'Alu-Rex T-Rex gutter guard',
      warranty: 'Alu-Rex T-Rex guard: Alu-Rex\'s limited warranty to the owner at the time it is installed. Lifetime on manufacturing and sturdiness. 25 years against clogging, prorated: 100% through year 10, 50% after year 10 through year 20, and 10% after year 20 through year 25. Clogging caused by conifers, such as pine needles, and the gutter itself are not covered. It can be transferred once with the property. Alu-Rex\'s full terms apply.' },
    doublePro: { line: 'doubleProLf', name: 'Alu-Rex Double Pro gutter guard',
      warranty: 'Alu-Rex Double Pro guard: Alu-Rex\'s limited lifetime warranty to the owner at the time it is installed, on manufacturing, sturdiness and clogging, including in coniferous areas. The gutter itself is not covered. It can be transferred once with the property. Alu-Rex\'s full terms apply.' }
  };
  // ownRunLf: the longest partial run the own crew is priced for (Joe, 2026-12-30: longer ones stop and ask).
  var RULES = { lfPerDrop1: 12, lfPerDrop2: 20, elbowsPerDrop: 3, ownRunLf: 20 };
  // No approved rate for these: a person prices the job.
  var ASK_FIRST = { jt_gi_half_round: 1, jt_gi_copper_accent: 1 };
  var PARTIAL = 'jt_gi_partial_run_60', TEAR_OFF = 'jt_gr_tearoff_only', EXTENSIONS = 'jt_gr_downspout_ext_4ea';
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
  function idOf(tpl) { return (tpl && (tpl.gspFrom || tpl.id)) || ''; }
  // The shipped template a copy (or a copy of a copy) came from.
  function shipped(tpl, all) {
    var own = (root && Array.isArray(root.NBD_JOB_TEMPLATES) && root.NBD_JOB_TEMPLATES) || [], seen = {}, t = tpl;
    for (var id = t.id; id && !seen[id]; id = t && t.basedOn) {
      seen[id] = true;
      var hit = own.find(function (x) { return x.id === id; });
      if (hit) return hit;
      t = (all || []).find(function (x) { return x.id === id; });
    }
    return null;
  }
  // The own crew has a company price on the templates sold at the Settings gutter prices, and on a
  // partial run as it always was. Anything else it hangs has no price yet: it stops and asks.
  function crewPriced(tpl) { return tpl.pricing === 'gutterRates' || idOf(tpl) === PARTIAL; }
  /** A partial run too long for the own crew's price: a person types it. Whole-house templates are not held to it. at: { choice, included, measured } by line. */
  function longRun(tpl, at) {
    if (idOf(tpl) !== PARTIAL) return false;
    var feet = tpl.items.reduce(function (s, it, i) {
      if (!it || !/^GTR [56]K-/.test(it.code || '') || !at.included(i)) return s;
      var c = at.choice(i), t = c && c.qty != null && c.qty !== '' ? num(c.qty) : at.measured(i);
      return s + (t != null ? t : Number(it.qty) || 0);
    }, 0);
    return feet > rules().ownRunLf;
  }
  /** 'own', 'hired' or '' (not said yet), from the build screen's pick or Quick Proposal's answer. */
  function whoOf(tpl, choiceAt) {
    var q = quick && quick[tpl.id], i = (tpl.items || []).findIndex(function (x) { return x && x.gsp === 'who'; });
    if (q) return q.who || '';
    var c = i === -1 ? null : choiceAt(i);
    return WHO[c && c.brandCode] || '';
  }
  function handles(tpl) { return !!(tpl && tpl.gutterSubPlus && Number(tpl.gutterSubPlus.per) > 0); }

  // ── the template as the build screen shows it while the switch is on ─────
  // The shipped template is never changed: a copy gets both sizes, a downspout
  // count, elbows and the two guards, added after its own lines so every price
  // the company saved stays on the line it was saved for.
  // all: every template, so a company's own copy, however old, follows the one it was made from.
  function dress(tpl, all) {
    if (!tpl || !flagOn() || (tpl.items || []).some(function (i) { return i && i.gsp; })) return tpl;
    var from = shipped(tpl, all);
    if (from && from.id !== tpl.id) tpl = Object.assign({}, tpl, { gspFrom: from.id });
    if (!handles(tpl) && handles(from)) tpl = Object.assign({}, tpl, { gutterSubPlus: from.gutterSubPlus });
    if (!handles(tpl)) return tpl;
    var c = tpl.gutterSubPlus, r = rules(), g = tpl.items.findIndex(function (i) { return i && /^GTR [56]K-/.test(i.code || ''); });
    var d = tpl.items.findIndex(function (i) { return i && /^GTR DSP(23|34)-/.test(i.code || ''); });
    if (g === -1) return tpl;
    var follows = tpl.items[g].follows || String(tpl.items[g].qty);
    var drops = 'max(1, ceil((' + follows + ') * ' + c.drops + ' / ' + c.per + '))';
    var tall = Number((tpl.measurements || {}).stories) > 1;
    var n = dropsFor(c, Number(tpl.items[g].qty));
    var add = function (item, picks) {
      var have = item.brandOptions && item.brandOptions.length ? item.brandOptions : [];
      return have.concat(picks.filter(function (p) { return !have.some(function (o) { return o.code === p.code; }); }));
    };
    var items = tpl.items.map(function (it, i) {
      var now = i === g ? { brandOptions: add(it, GUTTER_PICKS), follows: follows }
        : i === d ? { brandOptions: add(it, SPOUT_PICKS), qty: n * (tall ? r.lfPerDrop2 : r.lfPerDrop1), follows: drops + ' * (stories > 1 ? ' + r.lfPerDrop2 + ' : ' + r.lfPerDrop1 + ')' } : null;
      return now ? Object.assign({}, it, now, { gspWas: { brandOptions: it.brandOptions, follows: it.follows, qty: it.qty }, gspNow: now }) : it;
    });
    var row = function (part, custom, more) { items.push(Object.assign({ gsp: part, slot: SLOT[part], custom: custom }, more)); };
    if (d !== -1) {
    row('elbows', { name: 'Downspout elbows', desc: r.elbowsPerDrop + ' for each downspout until you type the count.', unit: 'EA', qty: n * r.elbowsPerDrop, category: 'downspout' }, { follows: drops + ' * ' + r.elbowsPerDrop });
    row('count', { name: 'How many downspouts', desc: 'Sets the downspout feet and the elbows. Worked out from the gutter feet until you type it. Not a charge of its own.', unit: 'EA', qty: n, category: 'downspout' }, { follows: drops });
    row('tall', { name: 'How many of them run two stories', desc: 'Leave it blank unless the house is part one story, part two. ' + r.lfPerDrop1 + ' ft each on one story, ' + r.lfPerDrop2 + ' ft on two.', unit: 'EA', qty: null, category: 'downspout' }, { follows: '0' });
    }
    ['trex', 'doublePro'].forEach(function (k) {
      row(k, { name: GUARD[k].name, desc: 'Goes on every foot of the new gutter until you type the feet. One kind of guard on a gutter.', unit: 'LF', qty: Number(tpl.items[g].qty), category: 'gutters' }, { optional: true, startsOff: true, follows: follows });
    });
    row('adapter', { name: 'Underground drain pipe adapter', desc: 'One for each downspout that goes into a buried pipe.', unit: 'EA', qty: 1, category: 'downspout' }, { optional: true, startsOff: true });
    row('who', { name: 'Who hangs the gutters?', desc: 'Pick one on every job. Nothing is priced until you do.', unit: '', qty: 1, category: 'gutters' }, { brandOptions: WHO_PICKS });
    var said = /(\d+) (?:downspout |oversized )?drops/.exec(String(tpl.scopeNotes || '')), notes = [
      'WHO HANGS IT: pick your own crew or the hired gutter crew on the last line. Your own crew uses your own gutter prices.' + (crewPriced(tpl) ? '' : ' There is none for this job yet, so it asks you for a price.'),
      'HIRED CREW PRICE: feet of gutter, feet of downspout and elbows, from your full gutter job prices, and never under your smallest price for a job they hang. Removal, haul-away, corners and a second story are inside those prices.',
      'Downspouts start at ' + c.drops + ' for every ' + c.per + ' ft of gutter. Count them on site.' +
        (said && Number(said[1]) !== Number(c.drops) ? ' The note above says ' + said[1] + ', and the price has always counted ' + c.drops + '.' : ''),
      'Alu-Rex guards go in to Alu-Rex\'s own instructions, with a screw into the fascia every 24 inches. Its warranty depends on it, so tell the installer.'];
    var added = ' ' + notes.join(' ');
    return Object.assign({}, tpl, { items: items, scopeNotes: String(tpl.scopeNotes || '') + added, gspNotes: added });
  }
  // A template saved from the editor goes back to its own lines first, so none
  // of the lines above are stored in it and turning the switch off is complete.
  // What the person changed in the editor stays changed.
  function undress(tpl) {
    if (!tpl || !Array.isArray(tpl.items)) return tpl;
    delete tpl.gspFrom;
    tpl.items = tpl.items.filter(function (i) { return !(i && i.gsp); }).map(function (i) {
      if (!i || !i.gspWas) return i;
      var was = i.gspWas, now = i.gspNow || {}, out = Object.assign({}, i);
      delete out.gspWas; delete out.gspNow;
      Object.keys(now).forEach(function (k) {
        if (out[k] == null || JSON.stringify(out[k]) !== JSON.stringify(now[k])) return;
        if (was[k] == null) delete out[k]; else out[k] = was[k];
      });
      return out;
    });
    if (tpl.gspNotes != null) { tpl.scopeNotes = String(tpl.scopeNotes || '').replace(tpl.gspNotes, ''); delete tpl.gspNotes; }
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
      var gCode = pick.gutter || p.picked(g), dCode = d === -1 ? '' : pick.spout || p.picked(d), run = GUTTER[gCode], spout = SPOUT[dCode];
      var own = function (i) { var c = p.choice(i); return !!(c && (c.unitPriceOverride != null || c.flatPrice != null)); };
      var who = o.itemized || !p.included(g) ? 'none' : whoOf(p.tpl, p.choice);
      if (!who) { items.forEach(function (it, i) { act[i] = { skip: true }; }); at[n].noMin = true; ask(ASK_WHO); return; }
      if (who !== 'hired') {
        // An insurance scope, the company's own crew or no gutter: the template's own lines, as they were.
        // A guard, adapter or elbow count the rep asked for has no price here: it stops and asks.
        items.forEach(function (it, i) {
          if (!it || !it.gsp) return;
          var c = p.choice(i), wanted = it.gsp === 'elbows' ? !!(c && num(c.qty) > 0 && num(c.qty) !== Number(it.custom.qty)) : !!GUARD[it.gsp] || it.gsp === 'adapter';
          if (!(wanted && p.included(i))) act[i] = { skip: true };
        });
        if (d !== -1 && !(p.choice(d) && p.choice(d).qty != null)) act[d] = { qty: items[d].gspWas.qty };
        // The own crew has no price for a size this template did not sell before, or for a template the company never priced.
        if (who === 'own') [g, d].forEach(function (i) {
          if (i === -1 || !p.included(i) || own(i)) return;
          var code = p.picked(i), was = code === items[i].code || (items[i].gspWas.brandOptions || []).some(function (b) { return b.code === code; });
          if (!was || !crewPriced(p.tpl)) act[i] = { unset: true };
        });
        // Every gutter line of a long run, so splitting it over two lines does not price it. A price typed on the line does.
        if (who === 'own' && longRun(p.tpl, p)) {
          var bareLines = items.filter(function (it, i) { return it && /^GTR [56]K-/.test(it.code || '') && p.included(i) && !own(i) && (act[i] = { unset: true }); });
          if (bareLines.length) warnings.push('Your own crew has no set price for a partial gutter run over ' + plain(rules().ownRunLf) + ' ft. Type your price for each foot on the gutter line.');
        }
        return;
      }
      var typed = function (i) { var c = i === -1 ? null : p.choice(i); return c && c.qty != null && c.qty !== '' ? num(c.qty) : null; };
      if (!run) run = { size: 0, line: 'none' };                       // steel or copper: the hired crew has no price for it
      var feet = typed(g) != null ? typed(g) : p.measured(g) != null ? p.measured(g) : Number(items[g].qty);
      if (!(feet > 0)) { items.forEach(function (it, i) { act[i] = { skip: true }; }); ask('Feet of new gutter (the gutter line says 0)'); return; }
      var stories = Number(o.stories) || Number((p.tpl.measurements || {}).stories) || 1;
      var q = quantities(p.tpl.gutterSubPlus, { feet: feet, stories: stories, drops: typed(part('count')), tall: typed(part('tall')), spoutFeet: typed(d), elbows: typed(part('elbows')) });
      var job = { n: n, tpl: p.tpl, run: run, spout: spout, feet: feet, feetTyped: typed(g) != null, q: q, cents: 0, words: [], guards: [], asked: false, noCost: false,
        haul: Number((p.tpl.measurements || {}).tearOffLayers) !== 0 && items.some(function (it, i) { return it && it.code === 'DSP HAUL' && p.included(i); }), corners: items.some(function (it, i) { return it && it.code === 'GTR MITR' && p.included(i); }) };
      jobs.push(job);
      // words: how the customer's line names it, only for what is charged here.
      var charge = function (i, key, qty, code, words) {
        if (own(i)) { act[i] = { qty: qty, code: code }; return; }       // a price typed on this estimate wins
        if (!(qty > 0)) { act[i] = { skip: true }; return; }
        var price = num(sell[key]), pays = num(cost[key]);
        if (!(price > 0)) { act[i] = { unset: true, qty: qty, code: code }; job.asked = true; return; }
        act[i] = { qty: qty, code: code, price: price, cost: pays, skip: pays == null };
        if (pays == null) job.noCost = true;
        job.cents += Math.round(price * qty * 100);
        if (words) job.words.push(words);
        rows.push({ key: key, qty: qty, cents: Math.round(price * qty * 100), costCents: pays == null ? null : Math.round(pays * qty * 100) });
      };
      charge(g, run.line, feet, gCode);
      job.gutterIn = act[g].price != null;
      if (d === -1) { /* a copy with no downspout line sells none */ }
      else if (p.included(d) && q.spoutFeet == null) { act[d] = { skip: true }; ask('Downspout feet on a three-story house (type them on the downspout line)'); }
      else if (!p.included(d)) act[d] = { skip: true };
      else if (spout) charge(d, spout.line, q.spoutFeet, dCode, q.drops + (q.drops === 1 ? ' downspout' : ' downspouts') + ' (' + spout.name + ', ' + plain(q.spoutFeet) + ' ft)');
      else act[d] = { qty: q.spoutFeet };                              // a steel downspout keeps its own price
      items.forEach(function (it, i) {
        if (!it || i === g || i === d) return;
        var guard = it.gsp && GUARD[it.gsp];
        if (guard) {
          if (!(p.included(i) || pick.guard === it.gsp)) { act[i] = { skip: true }; return; }
          var gf = typed(i) != null ? typed(i) : feet;
          job.guards.push({ i: i, feet: gf, name: guard.name, warranty: gf > 0 ? guard.warranty : '' });
          charge(i, guard.line, gf, null, plain(gf) + ' ft of ' + guard.name);
        } else if (it.gsp === 'elbows') {
          if (!p.included(i) || !p.included(d)) act[i] = { skip: true };
          else charge(i, spout ? spout.elbow : 'none', q.elbows, null, plain(q.elbows) + (q.elbows === 1 ? ' elbow' : ' elbows'));
        } else if (it.gsp === 'adapter') {
          var ad = typed(i) != null ? typed(i) : 1;
          if (p.included(i)) charge(i, 'drainAdapterEach', ad, null, plain(ad) + (ad === 1 ? ' underground drain adapter' : ' underground drain adapters'));
        }
        else if (it.gsp) act[i] = { skip: true };
        else if (it.code && p.included(i) && (GUTTER[p.picked(i)] || SPOUT[p.picked(i)])) {
          // A second run or downspout line on the company's own copy.
          var code2 = p.picked(i), q2 = typed(i) != null ? typed(i) : p.measured(i) != null ? p.measured(i) : Number(it.qty) || 0;
          if (GUTTER[code2]) job.more = (job.more || 0) + q2;
          charge(i, (GUTTER[code2] || SPOUT[code2]).line, q2, code2, plain(q2) + ' ft of ' + (GUTTER[code2] ? GUTTER[code2].size + '-inch gutter' : SPOUT[code2].name + ' downspout'));
        }
        else if (COVERED.test(it.code || '') && !own(i)) act[i] = { skip: true };
      });
      // The template's own screen is the company's to hang and keeps the company's
      // price. A guard the gutter crew hangs takes its place.
      items.forEach(function (it, i) {
        if (!it || !/^GTR GG-/.test(it.code || '') || !p.included(i)) return;
        if (typed(i) === 0 || (job.guards.length && typed(i) == null)) { act[i] = { skip: true }; return; }
        var gf = typed(i) != null ? typed(i) : feet, code = p.picked(i), mesh = code === 'GTR GG-MIC' ? num(o.mesh) : null;
        job.guards.push({ i: i, feet: gf, name: 'gutter guard' });
        if (own(i)) { act[i] = { qty: gf }; return; }
        if (!(mesh > 0)) { act[i] = { unset: true, qty: gf }; job.asked = true; return; }
        act[i] = { qty: gf, price: mesh, keepCost: true };
        job.cents += Math.round(mesh * gf * 100);
        job.words.push(plain(gf) + ' ft of micro mesh gutter guard');
        rows.push({ key: 'screen', qty: gf, cents: Math.round(mesh * gf * 100), costCents: null });
      });
    });
    var pushAsks = function () {
      asks.forEach(function (t, k) {
        lines.push({ code: ASK_CODE + (k ? '-' + (k + 1) : ''), name: t, desc: t, category: 'gutters', unit: 'EA', qtyOverride: 1, materialCost: NONE, laborCost: NONE,
          costUnset: true, fixedRetail: null, tier: 'any', source: 'job-template-gutters', tags: [] });
      });
    };
    if (!jobs.length) pushAsks();
    if (!jobs.length) return asks.length || at.some(function (a) { return Object.keys(a.items).length; }) ? { at: at, lines: lines, warnings: warnings, jobs: [], rows: rows, templates: [] } : null;

    var total = jobs.reduce(function (s, j) { return s + j.feet + (j.more || 0); }, 0);
    if (jobs.length > 1 && jobs.some(function (j) { return !j.feetTyped; })) ask('Feet of gutter for each run (two new gutter jobs are picked: type the feet on both, or take one off)');
    var guardFeet = jobs.reduce(function (s, j) { return s + j.guards.reduce(function (t, x) { return t + x.feet; }, 0); }, 0);
    picks.forEach(function (p, n) {
      if (jobs.some(function (j) { return j.n === n; })) return;
      var items = p.tpl.items || [], act = at[n].items, id = idOf(p.tpl);
      if (id === TEAR_OFF) {
        // The new gutter job already takes the old gutters down and away.
        // Carpentry the rep ticked, and a price typed on the removal, still count.
        var left = 0;
        items.forEach(function (it, i) {
          if (!it || !p.included(i)) return;
          if ((it.custom || VISIT.test(it.code || '')) && !(p.choice(i) && p.choice(i).unitPriceOverride != null)) act[i] = { skip: true }; else left++;
        });
        at[n].noMin = true;
        at[n].alone = !left;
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
          ask('Downspouts picked twice (the new gutter job has them: take the other downspouts off, and raise the count on the gutter job if there are extra ones)');
        }
        if (/^GTR [56]K-/.test(it.code || '') && !handles(p.tpl) && !ASK_FIRST[id]) warnings.push('Two gutter runs are picked. Make sure they are not the same gutter.');
        if (/^RFG (GAPR|DRPE)/.test(it.code || '')) jobs.forEach(function (j) {
          j.tpl.items.forEach(function (x, k) {
            if (x && x.code === 'RFG GAPR' && picks[j.n].included(k) && !at[j.n].items[k]) { at[j.n].items[k] = { skip: true }; warnings.push('The gutter apron is left off: the other job on this quote already has the metal at that edge.'); }
          });
        });
      });
    });
    var smallest = num(sell.jobMin);
    if (!(smallest > 0)) ask(ASK_MIN);
    if (guardFeet > total + 0.5) ask('Gutter guards picked twice (' + plain(guardFeet) + ' ft of guard on ' + plain(total) + ' ft of gutter: keep one, or type the feet of each)');

    // One priced line a job: what the customer reads. The parts under it carry the
    // crew's rate for the margin and print no price of their own.
    jobs.forEach(function (j, k) {
      if (j.asked || !(j.cents > 0)) return;
      // Only what this price charges: a line with its own typed price prints itself.
      var name = (j.gutterIn ? 'New ' + j.run.size + '-inch seamless aluminum gutters: ' + [plain(j.feet) + ' ft of gutter'].concat(j.words).join(', ')
        : 'With the new gutters: ' + j.words.join(', ')) + '. Included: ' + (j.haul ? 'removal and haul-away of the old gutters, ' : '') + (j.corners ? 'corners, ' : '') + 'end caps, hangers, splash blocks and cleanup.' +
        j.guards.map(function (x) { return x.warranty ? ' ' + x.warranty : ''; }).join('');
      lines.push({ code: JOB_CODE + (k ? '-' + (k + 1) : ''), name: name, desc: name, description: name, category: 'gutters', unit: 'JOB', qtyOverride: 1,
        materialCost: NONE, laborCost: NONE, costUnset: j.noCost, fixedRetail: j.cents / 100, tier: 'any', source: 'job-template-gutters', tags: ['gutter-job'], forPick: j.n });
      j.name = name;
    });
    // The hired crew charges for a visit however small the job is: the part its own rates miss is a cost of the job.
    var costCents = rows.reduce(function (s, r) { return s + (r.costCents || 0); }, 0), visit = num(cost.jobMin), first = lines[0];
    if (visit > 0 && first && !jobs.some(function (j) { return j.noCost; }) && Math.round(visit * 100) > costCents) {
      first.laborCost = (Math.round(visit * 100) - costCents) / 100;
      costCents = Math.round(visit * 100);
    }
    pushAsks();
    if (jobs.some(function (j) { return j.noCost; })) warnings.push('The gutter crew\'s rate is not on file for part of this job, so its margin cannot be checked.');
    var hung = picks.filter(function (p, n) { return at[n].alone || jobs.some(function (j) { return j.n === n; }); });
    return { at: at, lines: lines, warnings: warnings, jobs: jobs, rows: rows, asks: asks,
      // Templates hung by the hired crew: the company sends no crew of its own.
      templates: hung.map(function (p) { return p.tpl.id; }),
      smallest: jobs.some(function (j) { return j.asked; }) || !(smallest > 0) ? 0 : smallest, costCents: costCents };
  }
  /** The line that brings a small hired job up to its smallest price, or null. have: what its lines come to; least: both in dollars. */
  function minimumLine(have, least) {
    var short = Math.round((least - have) * 100) / 100;
    return !(short > 0) ? null : { code: MIN_CODE, name: MIN_NAME, desc: MIN_NAME, description: MIN_NAME, category: 'gutters', unit: 'JOB', qtyOverride: 1,
      materialCost: NONE, laborCost: NONE, fixedRetail: short, tier: 'any', source: 'job-template-gutters', tags: ['gutter-job'] };
  }

  /** A template's own words, when the rep picks the other size. */
  function sizeWords(text, size) {
    return !size ? String(text || '') : String(text || '').replace(/\b[56]-inch\b/g, size + '-inch').replace(/\bK[56]\b/g, 'K' + size);
  }

  // ── Quick Proposal ───────────────────────────────────────────────────────
  // Its answers a = { ft, size, stories, drops, elb, guards } as quantities by line.
  function quickQty(tpl, a) {
    var out = {}, feet = Number(a.ft) || 0, r = rules(), elb = num(a.elb);
    var q = quantities(tpl.gutterSubPlus, { feet: feet, stories: a.stories, drops: num(a.drops) > 0 ? a.drops : null });
    if (elb > 0 && elb !== r.elbowsPerDrop) q.elbows = q.drops * elb;
    tpl.items.forEach(function (it, i) {
      if (!it) return;
      if (/^GTR GG-/.test(it.code || '')) { out[i] = GUARD[a.guards] ? 0 : feet; return; }   // one guard on a gutter
      if (it.gsp === 'elbows') out[i] = q.elbows;
      else if (it.gsp === 'count') out[i] = q.drops;
      else if (it.gsp === 'tall') out[i] = q.tall;
      else if (GUARD[it.gsp] || /^GTR [56]K-/.test(it.code || '')) out[i] = feet;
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
      if (p.who !== 'hired') { quick[id] = { who: p.who || '' }; return; }
      quick[id] = { who: 'hired', gutter: six ? 'GTR 6K-AL' : 'GTR 5K-AL', spout: six ? 'GTR DSP34-AL' : 'GTR DSP23-AL', guard: GUARD[p.guard] ? p.guard : '' };
    });
    try { return run(); } finally { quick = was; }
  }

  /** The template with none of the lines above: what the company's own crew is quoted from. */
  function bare(tpl) { return undress(JSON.parse(JSON.stringify(tpl))); }
  /** A job for the own crew at a price the company has: the line-item builder can take it as it always did. */
  function forBuilder(tpl, choiceAt, measuredAt) {
    var at = { choice: choiceAt, measured: measuredAt, included: function (i) { return (choiceAt(i) || {}).include !== false; } };
    return whoOf(tpl, choiceAt) === 'own' && crewPriced(tpl) && !longRun(tpl, at) && tpl.items.every(function (it, i) {
      var c = it && it.gspWas ? (choiceAt(i) || {}).brandCode : null;
      return !c || c === it.code || (it.gspWas.brandOptions || []).some(function (b) { return b.code === c; });
    });
  }

  var api = { FLAG: FLAG, JOB_CODE: JOB_CODE, MIN_CODE: MIN_CODE, ASK_CODE: ASK_CODE, WHO: WHO, minimumLine: minimumLine, bare: bare, forBuilder: forBuilder, SLOT: SLOT, GUARD: GUARD, RULES: RULES, on: flagOn, handles: handles, dress: dress, undress: undress,
    quantities: quantities, plan: plan, sizeWords: sizeWords, quickQty: quickQty, withPicks: withPicks };
  if (root) root.NBDGutterSubPlus = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null);
