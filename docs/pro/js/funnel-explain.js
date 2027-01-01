/**
 * funnel-explain.js: two things under the charts already on Reports (2026-12-29, flag funnelExplain, off).
 *
 *   1. STEP TO STEP. Under the conversion funnel: of the leads that reached a step, how many went on to the next one.
 *      Counted from the funnel's own five numbers (reports-dashboard.js), so it can't disagree with the bars. Beside
 *      it, the same question for each pipeline stage, from the stage move log kept on each lead (stageHistory).
 *   2. EXPLAIN. One press sends the chart to the AI and prints two or three sentences back. It sends ONLY what the
 *      chart prints: its title, its labels and its numbers. Never a name, an address, a phone or a note, and no chart
 *      that has names or typed-in sources on it gets the button. The instructions are the server's own
 *      (functions/ai-prompts.js explain-chart); the AI switch, the plan check, the rate limit and the spend cap are
 *      claudeProxy's. One press is one call; the same chart is not asked twice.
 *
 * THE ANSWER IS CHECKED. Every number in it must be one that was sent, with its own $ or % on it, and a number written
 * as a word ("half", "twice", "three") counts too. One that was not sent and the answer is thrown away: a plain
 * sentence built here from the same chart is shown instead, and says so. The same when the AI is off or can't answer.
 *
 * Loaded by dark-features.js when the flag is on. window.NBDFunnelExplain; the rules are module.exports for tests.
 */
(function (root) {
  'use strict';
  var FLAG = 'funnelExplain', LABEL_MAX = 60, ROWS_MAX = 14;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  var pct = function (n, d) { return d > 0 ? Math.round(n / d * 100) + '%' : '–'; };

  // ── the funnel, step to step ──
  var STEPS = [['leads', 'Leads'], ['inspected', 'Inspected'], ['estimateSent', 'Estimate sent'], ['estimateViewed', 'Viewed'], ['signed', 'Signed']];
  /** f = the funnel object reports-dashboard.js drew. Each step is part of the one above it. */
  function stepRates(f) {
    return STEPS.slice(1).map(function (s, i) { var a = STEPS[i], n = Number(f[a[0]]) || 0, m = Number(f[s[0]]) || 0; return { from: a[1], to: s[1], entered: n, moved: m, rate: n > 0 ? m / n : null }; });
  }

  // ── the pipeline, from the move log ──
  /**
   * One row per stage a lead came into between start and end: how many came in, how many went on, how many were lost.
   * Went on = later reached a stage it had not been in before, other than Lost (a step back is not going on).
   * A lead's first stage is where its first logged move started, or where it is now when nothing was ever logged; it
   * came into that one when the lead was made. Each lead counts once a stage.
   */
  function stageMoves(leads, N, start, end) {
    var by = {}, order = [], unlogged = 0;
    (leads || []).forEach(function (l) {
      if (!l || l.deleted === true || l.isProspect) return;
      var hist = (Array.isArray(l.stageHistory) ? l.stageHistory : []).map(function (h) { return { from: h && h.from ? N.canonStage(h.from) : '', to: h && h.to ? N.canonStage(h.to) : '', at: h ? N.toMs(h.timestamp || h.at) : 0 }; })
        .filter(function (h) { return h.to && h.at > 0 && h.from !== h.to; }).sort(function (a, b) { return a.at - b.at; });
      var path = [{ k: hist.length && hist[0].from ? hist[0].from : hist.length ? 'new' : N.stageKeyOf(l), at: N.toMs(l.createdAt) }].concat(hist.map(function (h) { return { k: h.to, at: h.at }; }));
      if (!hist.length && path[0].k !== 'new' && path[0].at >= start && path[0].at <= end) unlogged++;
      var seen = {};
      path.forEach(function (p, i) {
        var before = Object.assign({}, seen);
        seen[p.k] = 1;
        if (before[p.k] || p.k === 'lost' || !(p.at >= start && p.at <= end)) return;
        if (!by[p.k]) { by[p.k] = { key: p.k, entered: 0, moved: 0, lost: 0 }; order.push(p.k); }
        var r = by[p.k], later = path.slice(i + 1);
        r.entered++;
        if (later.some(function (q) { return q.k !== 'lost' && !seen[q.k]; })) r.moved++;
        else if (later.length && later[later.length - 1].k === 'lost') r.lost++;
      });
    });
    return { rows: order.map(function (k) { var r = by[k]; r.rate = r.entered ? r.moved / r.entered : null; return r; }), unlogged: unlogged };
  }

  // ── what is sent ──
  // A label is a short word or two off the chart. Anything that could carry a person's detail is cut out of it.
  function cleanLabel(s) { return String(s == null ? '' : s).replace(/[\u0000-\u001f<>{}]+/g, ' ').replace(/\S+@\S+/g, '').replace(/\+?\d[\d\s().-]{6,}\d/g, '').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX); }
  /** chart = { title, period, rows: [[label, value text, more text?]] } -> the text the AI gets, and nothing else. */
  function payloadOf(chart) {
    return JSON.stringify({ chart: cleanLabel(chart.title), period: cleanLabel(chart.period), rows: chart.rows.slice(0, ROWS_MAX).map(function (r) { return r.map(cleanLabel).filter(Boolean); }) });
  }

  // ── the check on what comes back ──
  var WORDS = { zero: 0, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  // Worked-out amounts said without a digit: never on a chart, so never allowed.
  var SAID = /\b(half|halves|halved|double|doubled|doubles|twice|triple|tripled|quadrupled?|thrice|a third|thirds|one[- ]third|quarter of|quarters|hundreds?|thousands?|millions?|billions?|dozens?|a couple|[a-z]*fold|one (?:in|out of|of every)|one (?:lead|job|estimate|payment|customer|week|month|day|sale)s?)\b/i;
  var SIZE = { k: 1e3, m: 1e6, thousand: 1e3, million: 1e6 };
  function numbersIn(text) {
    var out = [], re = /(\$\s*)?(\d[\d,]*(?:\.\d+)?|\.\d+)\s*(%|percent\b|per cent\b|[km]\b|thousand\b|million\b)?/gi, m;
    while ((m = re.exec(String(text)))) {
      var u = String(m[3] || '').toLowerCase(), n = parseFloat(m[2].replace(/,/g, '')) * (SIZE[u] || 1);
      out.push((m[1] ? '$' : '') + String(Math.round(n * 1000) / 1000) + (/%|per/.test(u) ? '%' : ''));
    }
    return out;
  }
  /** Is every number in the answer one that was sent? -> { ok, why } */
  function checkAnswer(answer, sent) {
    var text = String(answer || ''), have = {}, bad = '';
    numbersIn(sent).forEach(function (n) { have[n] = 1; });
    numbersIn(text).some(function (n) { if (!have[n]) bad = n; return !!bad; });
    if (!bad) (text.toLowerCase().match(/[a-z]+/g) || []).some(function (w) { if (Object.prototype.hasOwnProperty.call(WORDS, w) && !have[String(WORDS[w])]) bad = w; return !!bad; });
    if (!bad) { var s = SAID.exec(text); if (s) bad = s[0]; }
    // Digits from another script would slip past the reading above.
    if (!bad && /[^\x00-\x7f]/.test(text) && /\p{N}/u.test(text.replace(/[0-9]/g, ''))) bad = 'digit';
    return { ok: !bad && !!text.trim(), why: bad };
  }

  // ── the plain sentence, built from the chart alone ──
  function plainOf(chart) {
    if (chart.steps) {
      var s = chart.steps.filter(function (r) { return r.entered > 0; });
      if (!s.length) return 'No leads came in during this period.';
      var worst = s.slice().sort(function (a, b) { return a.rate - b.rate; })[0], last = chart.steps[chart.steps.length - 1];
      return 'Leads: ' + chart.steps[0].entered + '. Signed: ' + last.moved + '. The lowest step is ' + worst.from + ' to ' + worst.to + ': ' + worst.entered + ' got to ' + worst.from + ', ' + worst.moved + ' went on (' + pct(worst.moved, worst.entered) + ').';
    }
    if (chart.best) return chart.best;
    return chart.rows.map(function (r) { return r[0] + ': ' + r[1] + (r[2] ? ' (' + r[2] + ')' : ''); }).join('. ') + '.';
  }

  var API = { FLAG: FLAG, STEPS: STEPS, stepRates: stepRates, stageMoves: stageMoves, cleanLabel: cleanLabel, payloadOf: payloadOf, numbersIn: numbersIn, checkAnswer: checkAnswer, plainOf: plainOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (!root || !root.document || root.NBDFunnelExplain) return;

  // ── on the page ──
  var doc = root.document, charts = {}, answers = {}, busy = {}, timer = 0;
  function on() { var F = root.NBDFlags; return !!(F && typeof F.enabled === 'function' && F.enabled(FLAG)); }
  // A viewer changes nothing and spends nothing.
  function mayAsk() { return ((root._userClaims || {}).role || '') !== 'viewer'; }
  function stageName(k) { return typeof root.stageLabel === 'function' ? root.stageLabel(k) : k; }

  function funnelChart(f, period) {
    var steps = stepRates(f), rows = STEPS.map(function (s) { return [s[1], String(f[s[0]]), s[0] !== 'leads' && f.leads > 0 ? pct(f[s[0]], f.leads) + ' of leads' : '']; });
    steps.forEach(function (r) { if (r.rate !== null) rows.push([r.from + ' to ' + r.to, r.moved + ' of ' + r.entered, pct(r.moved, r.entered)]); });
    return { title: 'Conversion funnel', period: period, rows: rows, steps: steps };
  }
  function ratesHtml(F) {
    var N = root.NBDNumbers, m = N ? stageMoves(root._leads || [], N, F.range.currentStart, F.range.currentEnd) : { rows: [], unlogged: 0 };
    var order = Object.keys(root.STAGE_META || {}), at = function (k) { var i = order.indexOf(k); return i < 0 ? 999 : i; };
    m.rows.sort(function (a, b) { return at(a.key) - at(b.key); });
    var row = function (a, b, c, d, e) { return '<tr><th scope="row">' + esc(a) + '</th><td class="wr-num">' + b + '</td><td class="wr-num">' + c + '</td>' + (e === undefined ? '' : '<td class="wr-num">' + e + '</td>') + '<td class="wr-num">' + d + '</td></tr>'; };
    return '<h3 class="fx-h">Step to step</h3><div class="wr-table-wrap"><table class="wr-table fx-t"><thead><tr><th scope="col">Step</th><th scope="col" class="wr-num">Got there</th><th scope="col" class="wr-num">Went on</th><th scope="col" class="wr-num">Rate</th></tr></thead><tbody>' +
      stepRates(F.cur.funnel).map(function (r) { return row(r.from + ' → ' + r.to, r.entered, r.moved, pct(r.moved, r.entered)); }).join('') + '</tbody></table></div>' +
      '<p class="wr-dim fx-n">Leads that came in during this period, by the furthest step each has reached so far. One still being worked counts as not gone on yet. One that skipped a step counts as having passed it.</p>' +
      (m.rows.length ? '<details class="fx-d"><summary>By pipeline stage</summary><div class="wr-table-wrap"><table class="wr-table fx-t"><thead><tr><th scope="col">Stage</th><th scope="col" class="wr-num">Came in</th><th scope="col" class="wr-num">Went on</th><th scope="col" class="wr-num">Lost</th><th scope="col" class="wr-num">Rate</th></tr></thead><tbody>' +
        m.rows.map(function (r) { return row(stageName(r.key), r.entered, r.moved, pct(r.moved, r.entered), r.lost); }).join('') + '</tbody></table></div>' +
        '<p class="wr-dim fx-n">Every move into a stage during this period, from the log on each customer card, and whether that card has gone on since. These leads may have come in earlier, so the counts differ from the funnel. ' +
        (m.unlogged ? m.unlogged + (m.unlogged === 1 ? ' card has' : ' cards have') + ' no logged move and ' + (m.unlogged === 1 ? 'counts' : 'count') + ' where ' + (m.unlogged === 1 ? 'it is' : 'they are') + ' now. ' : '') + 'A move made before the log was kept is not in it.</p></details>' : '');
  }
  function askHtml(id, label) {
    var a = answers[id + '|' + payloadOf(charts[id])];
    return !mayAsk() && !a ? '' : '<div class="fx-ask"><button type="button" class="wr-btn" data-fx="' + id + '"' + (busy[id] ? ' aria-busy="true"' : '') + '>' + (busy[id] ? 'Reading the chart…' : label) + '</button>' +
      '<div role="status">' + (a ? '<p class="fx-a">' + esc(a.text) + '</p><p class="wr-dim fx-n">' + esc(a.note) + '</p>' : '') + '</div></div>';
  }
  var LABELS = { funnel: 'Explain the funnel', period: 'Explain this period against last', weekly: 'Explain the weekly money', losses: 'Explain why we lose', mix: 'Explain what sells' };
  function put(host, id, html) {
    var el = host.querySelector('[data-fx-box="' + id + '"]');
    if (!el) { el = doc.createElement('div'); el.className = 'fx'; el.setAttribute('data-fx-box', id); host.appendChild(el); }
    if (el.__fx === html) return;
    var d = el.querySelector('details'), was = d && d.open, act = doc.activeElement, fx = act && el.contains(act) && act.getAttribute('data-fx');
    el.__fx = html; el.innerHTML = html;
    d = el.querySelector('details');
    if (d && was) d.open = true;
    if (fx) { act = el.querySelector('[data-fx="' + fx + '"]'); if (act) act.focus({ preventScroll: true }); }
  }
  /** Put the tables and buttons under whatever charts are on the page now. Safe to run again at any time. */
  function draw() {
    timer = 0;
    if (!on()) { doc.querySelectorAll('[data-fx-box]').forEach(function (x) { x.remove(); }); return; }
    var dash = doc.getElementById('reportsDashboardPanel'), D = dash && dash.__nbdFacts, tr = doc.getElementById('reportsTrendsPanel'), T = tr && tr.__nbdFacts, nums = doc.getElementById('reportsNumbersPanel'), N = root.NBDNumbers;
    if (D) {
      charts.funnel = funnelChart(D.cur.funnel, D.period);
      charts.period = { title: 'This period against the one before', period: D.period, rows: D.tiles };
      put(dash, 'funnel', ratesHtml(D) + '<div class="fx-row">' + askHtml('funnel', LABELS.funnel) + askHtml('period', LABELS.period) + '</div>');
    }
    if (T) { charts.weekly = { title: 'Money collected each week, oldest first', period: 'Last ' + T.rows.length + ' weeks', rows: T.rows }; put(tr, 'weekly', askHtml('weekly', LABELS.weekly)); }
    if (nums && N && nums.querySelector('.rn-grid')) {
      var secs = nums.querySelectorAll('.wr-card'), leads = root._leads || [], mix = N.packageMix(leads), L = N.lossesByReason(leads);
      // The same two calls, on the same leads, that reports-numbers.js just drew. Losses by source stay out: a source can be typed by hand.
      if (secs[0] && mix.sales) { charts.mix = { title: 'Packages sold', period: 'All time', rows: mix.rows.map(function (r) { return [r.label, r.count + ' jobs', pct(r.count, mix.sales)]; }).concat(mix.unknown ? [['Not recorded', mix.unknown + ' jobs', pct(mix.unknown, mix.sales)]] : []) }; put(secs[0], 'mix', askHtml('mix', LABELS.mix)); }
      if (secs[1] && L.total) { charts.losses = { title: 'Why jobs were lost', period: 'All time', rows: Object.keys(L.byReason).sort(function (a, b) { return L.byReason[b] - L.byReason[a]; }).map(function (k) { return [k === 'unknown' ? 'No reason' : N.lostReasonLabel(k), L.byReason[k] + ' lost', pct(L.byReason[k], L.total)]; }) }; put(secs[1], 'losses', askHtml('losses', LABELS.losses)); }
    }
  }
  function soon() { if (!timer) timer = root.setTimeout(draw, 60); }

  async function explain(id) {
    var chart = charts[id];
    if (!chart || busy[id] || !on() || !mayAsk()) return;
    var sent = payloadOf(chart), key = id + '|' + sent, plain = function (why) { return { text: plainOf(chart), note: why + ' This plain summary is from the same chart.' }; };
    if (answers[key] && !answers[key].again) return;
    busy[id] = true; draw();
    var a;
    try {
      if (typeof root.callClaude !== 'function') throw new Error('no AI on this page');
      // leadId true: callClaude fills an empty one with the customer whose card is open, and the server keeps text only.
      var r = await root.callClaude({ promptId: 'explain-chart', max_tokens: 250, feature: 'report-explain', leadId: true, messages: [{ role: 'user', content: '<chart>' + sent + '</chart>' }] });
      var text = String((r && r.content && r.content[0] && r.content[0].text) || '').replace(/\s+/g, ' ').trim().slice(0, 700), c = checkAnswer(text, sent);
      if (!text) throw new Error('empty answer');
      a = c.ok ? { text: text, note: 'Written by AI from the numbers on this chart only.' } : plain('The AI used a number that is not on this chart, so its answer is not shown.');
    } catch (e) {
      console.warn('[funnel-explain]', e && e.message);
      a = plain('The AI could not answer just now.');
      a.again = true;
    }
    answers[key] = a; busy[id] = false; draw();
  }

  doc.addEventListener('click', function (ev) { var b = ev.target && ev.target.closest ? ev.target.closest('[data-fx]') : null; if (b) explain(b.getAttribute('data-fx')); });
  // The charts redraw themselves whenever records change: follow the page.
  var view = doc.getElementById('view-reports');
  if (view && root.MutationObserver) new root.MutationObserver(function (list) { if (list.some(function (m) { return !(m.target.closest && m.target.closest('.fx')); })) soon(); }).observe(view, { childList: true, subtree: true });
  ['nbd:flags-loaded', 'nbd:data-refreshed'].forEach(function (n) { root.addEventListener(n, soon); });
  draw();
  root.NBDFunnelExplain = Object.assign({ draw: draw, explain: explain }, API);
})(typeof window !== 'undefined' ? window : null);
