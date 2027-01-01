/**
 * repair-prices.js — jobs sold at one price for the whole job (J-136,
 * 2026-12-30: twelve repairs; 2026-12-31: a new skylight and two roof checks). Switched off: the feature flag `repairJobPrices` is false until
 * someone turns it on, and while it is off every template prices as it did.
 *
 * While it is on, a company that saved a whole-job price for one of these
 * repairs charges exactly that price for the job at the size it was set for.
 * The trip, the haul, the cleanup, the labor and the parts are inside it: they
 * stay on the estimate as the scope, marked Included, and keep their cost for
 * the margin. No markup, overhead or job minimum goes on top. Sales tax works as
 * it always has. An insurance estimate keeps its own lines and prices.
 *
 * A bigger job adds the company's own price for each extra square, foot, sheet or
 * boot, when it saved one, and rounds up to the shop's step.
 *
 * Anything else (a smaller job, another product, a part taken off, a price typed
 * on a part) has no price here: the line stops and asks, and the rep types the
 * whole job's price on it. An extra the rep ticks keeps its own price on top.
 * Unticking the whole-job line prices the job by its lines.
 *
 * A new skylight is the job's price plus the company's own rate on what the skylight
 * costs it. The rep types that cost on the skylight's line. Without one, or without both
 * prices, it stops and asks: it never goes back to its lines, and an insurance estimate
 * carries the same single line. The customer sees one price.
 *
 * A roof check is free for homeowners, sellers, buyers and agents, on cash and insurance
 * work, with nothing saved and nothing to untick. It never makes another job's trip free,
 * never brings in a minimum, and no crew is counted for it. Only when the rep ticks that a
 * third party (an investor, say) is paying does a cash estimate charge a price for it.
 *
 * NO PRICE LIVES IN THIS FILE. The prices are the company's own and private:
 * catalogCosts/{companyId}.jtRetail, under each template's lines 9001 (the job),
 * 9002 (each extra) and 9003 (the rate on the skylight's cost), set under Company prices. No saved price = that template prices as before.
 *
 * job-templates.js asks plan() once per estimate, before it makes any line, so
 * picking the same jobs in another order gives the same total.
 */
(function (root) {
  'use strict';

  var FLAG = 'repairJobPrices';
  // The numbers the whole-job price and the price of each extra are filed under. Never
  // reuse them: saved rows and company prices carry them (customer-estimate-rows.js, company-prices.js).
  var SLOT = 9001, MORE = 9002, RATE = 9003;
  // One trip, one haul and one cleanup cover every job done on the same visit.
  var ONE = 'one', MANY = 'many';

  // template id → the job the price is for: the line that sizes it (at), its size,
  // and how the customer's paper says another size. whole: an extra is counted in
  // whole ones. max: the biggest size an extra price covers. picks: sized by how
  // many are picked on the whole-job line, because no line of the job says it.
  // once: sold at that one size, so there is no price for an extra. free: no charge unless a
  // third party pays. words: what the job is called and promises while the switch is on. unit: the line of the part whose cost the RATE goes on. flash: the flashing
  // this job does, which a full roof on the same quote does not charge again.
  var JOBS = {
    jt_rr_patch_1sq: { at: 'RFG 240-', size: 1, one: 'square of shingles', many: 'squares of shingles' },
    jt_gr_section_replace_20lf: { at: 'GTR 5K-', size: 20, one: 'ft of gutter', many: 'ft of gutter' },
    jt_gr_clean_1story: { stories: 1, picks: true, size: 1, max: 2, whole: true, one: 'building', many: 'buildings' },
    jt_rr_decking_only: { at: 'RFG OSB', size: 320, per: 32, whole: true, one: 'sheet of roof decking', many: 'sheets of roof decking' },
    jt_rr_pipe_boot_1: { at: 'RFG PIPE-', size: 1, max: 2, whole: true, over: 'the three-boot template is for more than two', one: 'pipe boot', many: 'pipe boots' },
    jt_gr_hanger_resecure: { at: 'GTR HNG-', size: 20, whole: true, one: 'gutter hanger', many: 'gutter hangers' },
    jt_gr_guard_reset: { slot: 1, size: 50, one: 'ft of gutter guard', many: 'ft of gutter guard' },
    jt_lf_skylight_reflash: { at: 'RFG SKY-', size: 1, max: 2, whole: true, flash: 'skylights', one: 'skylight', many: 'skylights' },
    jt_lf_chimney_reflash: { at: 'RFG CHIM-', size: 1, max: 2, whole: true, flash: 'chimneys', one: 'chimney', many: 'chimneys' },
    jt_sf_alum_fascia_wrap: { at: 'FSC AL-', size: 80, one: 'ft of fascia', many: 'ft of fascia' },
    jt_vt_ridge_vent_retrofit: { at: 'RFG RIDG-VNT', size: 40, one: 'ft of ridge vent', many: 'ft of ridge vent' },
    jt_rr_section_2sq: { at: 'LAB TO', size: 2, one: 'square of roof', many: 'squares of roof' },
    jt_lf_skylight_replace_curb: { slot: 1, unit: 1, size: 1, once: true, whole: true, flash: 'skylights', one: 'new skylight', many: 'new skylights' },
    jt_se_storm_inspection: { picks: true, size: 1, once: true, free: true, one: 'visit', many: 'visits' },
    jt_mt_roof_certification: { picks: true, size: 1, once: true, free: true, one: 'visit', many: 'visits', words: {
      was: /certification letter/i, name: 'Real Estate Roof Check & Written Photo Report',
      description: 'A roof check for a home sale or purchase. We look over the full roof and flashings, photograph what we find, and give you a free written photo report.',
      scopeNotes: 'The deliverable is a written photo report of what was seen that day. It is not a certification and not a home inspection, and it promises no remaining life. Excludes ALL repair work: quote that separately.',
      item: { name: 'Written photo report', desc: 'Photos of the roof with a short written note on each finding' } } }
  };
  // Priced here whatever is saved, ticked or paying: these two never go back to their lines.
  function always(cfg) { return !!cfg.free || cfg.unit != null; }

  function flagOn() {
    var f = root && root.NBDFlags;
    try { return !!(f && typeof f.enabled === 'function' && f.enabled(FLAG)); } catch (e) { return false; }
  }
  function num(v) { var n = Number(v); return v == null || v === '' || !isFinite(n) || n < 0 ? null : n; }
  function same(a, b) { return Math.abs(Number(a) - Number(b)) < 0.005; }
  function plain(n) { return String(Math.round(n * 100) / 100); }
  function shortName(tpl) { return String(tpl.name || '').replace(/\s*\([^)]*\)/g, '').trim() || 'This repair'; }
  function sizeWords(cfg, size) {
    var n = size / (cfg.per || 1);
    return plain(n) + ' ' + cfg[same(n, 1) ? ONE : MANY];
  }

  function line(tpl, code, desc, more) {
    return Object.assign({ slot: SLOT, wholeJob: code }, more, { custom: { name: tpl.name || 'Whole job', unit: 'JOB', qty: 1, category: tpl.category || 'custom', desc: desc } });
  }

  // The job under the words it is sold with while the switch is on (a letter it used to promise, say).
  function reword(tpl, w) {
    if (!w || !w.was.test([tpl.name, tpl.description, tpl.scopeNotes].join(' '))) return tpl;
    return Object.assign({}, tpl, { name: w.name, description: w.description, scopeNotes: w.scopeNotes, items: tpl.items.map(function (i) {
      return i && i.custom && w.was.test(i.custom.name) ? Object.assign({}, i, { custom: Object.assign({}, i.custom, w.item) }) : i;
    }) });
  }

  // The template with its whole-job line at the end, on a copy, so every price
  // saved on the other lines stays on the line it was saved for. As it is when
  // the switch is off or the company has no price for it.
  function dress(tpl, code, price, more) {
    var cfg = tpl && JOBS[tpl.id];
    if (!cfg || !Array.isArray(tpl.items) || !flagOn() || !(always(cfg) || num(price) > 0)) return tpl;
    if (cfg.free) {
      tpl = reword(tpl, cfg.words);
      return Object.assign({}, tpl, { items: tpl.items.concat(line(tpl, code, 'Free for homeowners, sellers, buyers and agents, with the lines above inside it. Only when a third party such as an investor is paying, tick that here and type the price.', { locked: true, thirdParty: true })) });
    }
    if (cfg.unit != null) {
      var items = tpl.items.map(function (i, n) { return i && i.custom && (i.slot != null ? i.slot : n) === cfg.unit ? Object.assign({}, i, { unitCost: true }) : i; });
      return Object.assign({}, tpl, { items: items.concat(line(tpl, code, 'One price for the whole job, with the lines above inside it. Type what the ' + cfg.one + ' costs you on its line.', { locked: true })) });
    }
    return Object.assign({}, tpl, { items: tpl.items.concat(line(tpl, code, 'One price for the whole job, with the lines above inside it. ' + (num(more) > 0
      ? 'A bigger job adds your price for each extra ' + cfg.one + (cfg.picks ? ': set how many here' : '') + '. For a smaller one, type that job\'s price here.'
      : 'For another size, type that job\'s price here.') + ' Untick it to price the job by its lines.')) });
  }
  // A template saved from the editor never keeps the line above.
  function strip(tpl) {
    if (tpl && Array.isArray(tpl.items)) {
      tpl.items = tpl.items.filter(function (i) { return !(i && i.wholeJob); });
      tpl.items.forEach(function (i) { if (i && i.unitCost) delete i.unitCost; });
    }
    return tpl;
  }

  // The same part from another maker is the same job. Another product is not.
  function samePart(item, code) {
    if (code === item.code) return true;
    if (!(item.brandOptions || []).some(function (o) { return o && o.code === code; })) return false;
    if (/^RFG 240-/.test(code) && /^RFG 240-/.test(item.code)) return true;
    var R = root && root.NBDRoofSystems;
    return !!R && /TAMKO/.test(code) && R.slotOf(code) != null && R.slotOf(code) === R.slotOf(item.code);
  }

  // The saved price, plus one more for each extra on a bigger job. In cents.
  function priceFor(c, t, cfg, size, more) {
    var cents = Math.round(c.price(t) * 100), extra = (size - cfg.size) / (cfg.per || 1);
    if (!(extra > 0) || same(extra, 0)) return cents / 100;
    if (cfg.whole) extra = Math.ceil(extra - 0.005);
    var step = Math.round((c.step > 0 ? c.step : 25) * 100);
    return Math.ceil((cents + Math.round(extra * more * 100)) / step) * step / 100;
  }

  // The job's price plus the company's rate on what the part costs it, up to the shop's step.
  function withPart(c, t, pays) {
    var step = Math.round((c.step > 0 ? c.step : 25) * 100);
    return Math.ceil((Math.round(c.price(t) * 100) + Math.round((pays || 0) * c.rate(t) * 100)) / step) * step / 100;
  }

  /**
   * picks: [{ templateId, itemChoices }]. c: what job-templates.js knows about one line,
   *   { cash, stories, tpl(id), choice(pick, i), included(t, i, ch), starts(t, i), qty(t, i, ch), code(t, pick, i, ch),
   *     price(t), more(t): the price of each extra, rate(t): the rate on the part's cost, cost(t, i): the company's saved cost of a line, step: what a total rounds up to, packaged(t), once(code) }.
   * → null when no whole-job line is here, else { picks: the same picks, priced; jobs; warnings; only: nothing else is picked; finish(lines, unpriced),
   *     free: { pick number: template id } of the jobs at no charge, roof(m): the measurements a full roof beside them is priced on }.
   */
  function plan(picks, c) {
    if (!flagOn()) return null;
    var warnings = [], jobs = [];
    var out = picks.map(function (p, n) {
      var t = c.tpl(p.templateId), items = (t && t.items) || [];
      var k = items.findIndex(function (i) { return i && i.wholeJob; });
      if (k === -1) return p;
      var cfg = JOBS[t.id], ch = {}, why = [], extras = [], size = null, more = num(c.more(t));
      items.forEach(function (it, i) { ch[i] = c.choice(p, i); });
      var mine = ch[k] || {}, done = { templateId: p.templateId, itemChoices: ch };
      if (!always(cfg) && (!c.cash || mine.include === false)) {
        ch[k] = { include: false };
        if (c.cash) warnings.push(shortName(t) + ' is priced by its lines, not at your whole-job price.');
        return Object.assign({}, p, done);
      }
      // A check is free unless the rep says a third party is paying. Never on an insurance estimate.
      var noCharge = !!cfg.free && !(c.cash && mine.thirdParty === true);
      var priced = noCharge && items.some(function (it, i) { return ch[i] && num(ch[i].unitPriceOverride) > 0; });
      // The size of this job. Bigger, with a price for each extra: that price covers it.
      if (cfg.picks) size = num(mine.qty) == null ? cfg.size : num(mine.qty);
      else items.forEach(function (it, i) {
        if (size === null && it && i !== k && c.included(t, i, ch[i]) && (cfg.at ? String(it.code || '').indexOf(cfg.at) === 0 : cfg.slot === i)) size = c.qty(t, i, ch[i]);
      });
      var times = size / cfg.size, bigger = more > 0 && size > cfg.size && !same(size, cfg.size) && !(cfg.max && size > cfg.max);
      items.forEach(function (it, i) {
        if (!it || i === k) return;
        var on = c.included(t, i, ch[i]), qty = c.qty(t, i, ch[i]), own = num(it.custom ? it.custom.qty : it.qty);
        if (it.adder || (it.optional && !c.starts(t, i))) {
          if (on && !(it.adder && !(qty > 0))) extras.push(it.custom ? it.custom.name : c.name(c.code(t, p, i, ch[i])));
          return;
        }
        if (!on) { if (!it.optional) why.push('a part of the job is off'); return; }
        // On a bigger job a line may grow with it. More than that is other work.
        var was = own == null ? 1 : own, fits = qty == null || same(qty, was) || (bigger && qty > was && qty < was * times + 0.005);
        if (!fits) why.push('the quantities are not the ones it was set for');
        if (it.code && !samePart(it, c.code(t, p, i, ch[i]))) why.push(/^LAB TO/.test(it.code) ? 'there is more than one layer of old shingles' : 'another product is picked');
        if (ch[i] && ch[i].unitPriceOverride != null) why.push('a price is typed on one of its lines');
        ch[i] = Object.assign({}, ch[i], { include: true, unitPriceOverride: null, flatPrice: 0, inRepair: items[k].wholeJob });
        // A line nobody grew grows here, so the scope and the cost behind the price are for this size.
        if (bigger && it.code && same(qty, was) && !c.once(it.code)) ch[i].qty = Math.round(was * times * 100) / 100;
      });
      if (!bigger && !same(size, cfg.size)) {
        why.push(!(more > 0) ? 'it is not ' + sizeWords(cfg, cfg.size) : size > cfg.size ? cfg.over || 'it is more than ' + sizeWords(cfg, cfg.max)
          : 'it is smaller than ' + sizeWords(cfg, cfg.size));
      }
      if (cfg.stories && c.stories > cfg.stories) why.push('the house is over ' + (cfg.stories === 1 ? 'one story' : cfg.stories + ' stories'));
      if (!cfg.picks && num(mine.qty) != null && !same(mine.qty, 1)) why.push('it is picked more than once');
      var typed = noCharge ? null : num(mine.unitPriceOverride);
      if (noCharge) why = [];   // free at any size
      if (priced || (noCharge && mine.thirdParty === true)) warnings.push(shortName(t) + ' stays free' + (c.cash ? '. To charge a third party such as an investor, tick that on its last line.' : ' on an insurance estimate.'));
      var part = items.findIndex(function (it) { return it && it.unitCost; }), pays = null;
      if (part !== -1) {
        pays = num((ch[part] || {}).unitCost) > 0 ? num(ch[part].unitCost) : num(c.cost(t, part));
        ch[part] = Object.assign({}, ch[part], { unitCost: pays > 0 ? pays : null });
      }
      var byCost = cfg.unit != null, noPrice = !(num(c.price(t)) > 0) || (byCost && !(num(c.rate(t)) > 0)), noCost = byCost && !(pays > 0);
      var ask = typed == null && !noCharge && (why.length > 0 || noCost || noPrice);
      ch[k] = { include: true, qty: cfg.picks || mine.qty == null ? 1 : mine.qty, unitPriceOverride: null,
        flatPrice: typed != null ? typed : noCharge || noPrice ? 0 : byCost ? withPart(c, t, pays) : priceFor(c, t, cfg, bigger ? size : cfg.size, more) };
      var job = { n: n, tpl: t, code: items[k].wholeJob, ask: ask, price: ch[k].flatPrice, typed: typed != null, why: why, extras: extras,
        free: noCharge, covers: cfg.flash ? { what: cfg.flash, n: Math.max(1, Math.round(size || 1)) } : null,
        name: cfg.free ? t.name + (noCharge ? ' (free)' : '') : size != null && !same(size, cfg.size) ? shortName(t) + ': ' + sizeWords(cfg, size) : t.name };
      jobs.push(job);
      if (ask && noPrice && !why.length) warnings.push('Price needed for ' + shortName(t) + ': ' + (cfg.free ? 'type what the third party pays' : 'save both its prices in Company prices, or type the whole job\'s price') + ' on its last line.');
      else if (ask && noCost && !why.length) warnings.push('Price needed for ' + shortName(t) + ': type what the ' + cfg.one + ' costs you on its line, or the whole job\'s price on the last line.');
      else if (ask) warnings.push('Price needed for ' + shortName(t) + ': your saved price does not cover this job (' + why[why.length - 1] + '). Type the whole job\'s price on its last line.');
      else if (typed != null) warnings.push('Priced manually: ' + job.name);
      if (extras.length) warnings.push(shortName(t) + ': ' + extras.join(', ') + ' is charged on top of the job price.');
      return Object.assign({}, p, done);
    });
    if (!jobs.length) return { picks: out, jobs: jobs, warnings: warnings, only: false, free: {}, roof: function (m) { return m; }, finish: function () {} };

    // The trip, haul and cleanup are inside the job price. A job picked beside it
    // is done on the same visit: it pays only for what goes past them.
    var inside = {}, owner = {}, isJob = {}, free = {};
    jobs.forEach(function (j) {
      isJob[j.n] = true;
      if (j.free) { free[j.n] = j.tpl.id; return; }   // a job at no charge pays for nobody's trip
      each(out[j.n], function (code, i, qty) { inside[code] = Math.max(inside[code] || 0, qty); owner[code] = owner[code] || j.code; });
    });
    function each(p, fn) {
      var t = c.tpl(p.templateId);
      ((t && t.items) || []).forEach(function (it, i) {
        if (!it || !it.code) return;
        var ch = c.choice(p, i);
        if (!c.included(t, i, ch)) return;
        var code = c.code(t, p, i, ch), qty = c.qty(t, i, ch);
        if (c.once(code)) fn(code, i, qty == null ? 1 : qty, ch);
      });
    }
    var elsewhere = {};
    out = out.map(function (p, n) {
      if (isJob[n] || !c.tpl(p.templateId)) return p;
      var t = c.tpl(p.templateId), ch = {};
      (t.items || []).forEach(function (it, i) { var x = c.choice(p, i); if (x) ch[i] = x; });
      each(p, function (code, i, qty, was) {
        if (!(code in inside)) return;
        elsewhere[code] = true;
        if (c.packaged(t) || (was && was.unitPriceOverride != null)) return;
        ch[i] = Object.assign({}, was, { include: true }, qty > inside[code] ? { qty: qty - inside[code] } : { flatPrice: 0, inRepair: owner[code] });
      });
      return Object.assign({}, p, { itemChoices: ch });
    });
    // One line each on the estimate: the other job's, so the order of the picks changes nothing.
    jobs.forEach(function (j) {
      each(out[j.n], function (code, i, qty, ch) { if (elsewhere[code]) out[j.n].itemChoices[i] = Object.assign({}, ch, { include: false }); });
    });
    // A job at no charge leaves the trip, cleanup and photos to the jobs it is done beside.
    var paid = {};
    out.forEach(function (p, n) { if (!free[n]) each(p, function (code) { paid[code] = true; }); });
    jobs.forEach(function (j) {
      if (j.free) each(out[j.n], function (code, i, qty, ch) { if (paid[code]) out[j.n].itemChoices[i] = Object.assign({}, ch, { include: false }); });
    });
    return { picks: out, jobs: jobs, warnings: warnings, free: free,
      // The flashing these jobs do is in their own price: a full roof beside them charges for the rest.
      roof: function (m) {
        return jobs.reduce(function (o, j) {
          if (!j.covers || !(Number(o[j.covers.what]) > 0)) return o;
          var left = {}; left[j.covers.what] = Math.max(0, Number(o[j.covers.what]) - j.covers.n);
          return Object.assign({}, o, left);
        }, m);
      }, only: jobs.length === picks.length && !jobs.some(function (j) { return j.extras.length; }),
      finish: function (lines, unpriced) {
        jobs.forEach(function (j) {
          lines.forEach(function (l) {
            if (l.code !== j.code) return;
            l.name = j.name;
            if (j.ask) { l.fixedRetail = null; l.costUnset = true; unpriced.push(j.name); }
          });
        });
        // A covered line nobody gave a cost says so in the margin, not in the price.
        lines.forEach(function (l) {
          if (jobs.some(function (j) { return j.free && l.code === j.code; })) return;
          if (/^JT /.test(String(l.code)) && l.fixedRetail === 0 && (l.tags || []).indexOf('in-roof-package') !== -1 && !(l.materialCost > 0 || l.laborCost > 0)) l.costUnset = true;
        });
      } };
  }

  var api = { FLAG: FLAG, SLOT: SLOT, MORE: MORE, RATE: RATE, JOBS: JOBS, on: flagOn, dress: dress, strip: strip, plan: plan };
  if (root) root.NBDRepairPrices = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null);
