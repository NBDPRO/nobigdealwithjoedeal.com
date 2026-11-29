/**
 * trends-logic.js — the pure half of the "How I felt" card (Daily Success, 2026-11-29).
 *
 * Seven ratings were already being stored and never charted: the day page's Overall / Energy / Focus (typed, 1 to 10), the evening
 * wrap-up's body feel (1 rough, 2 okay, 3 strong) and the morning check-in's sleep, soreness and energy (1 to 3). This turns them into
 * one point per day for the last 30 or 90 days, a small line per rating, and up to three plain comparisons.
 *
 * Rules:
 *   - a number is charted only if Joe entered it (parseRating never guesses; a skipped night or morning carries nothing);
 *   - a rating needs MIN_POINTS rated days before it gets a line and an average;
 *   - a comparison needs MIN_GROUP days on each side (MIN_PERIOD rated days in each period for "now against before"), and every
 *     sentence carries the day counts it was worked out from. Below the minimum the answer is "not enough data yet".
 * No DOM and no storage: trends-ui.js hands the stores over as the modules that own them load them.
 * window.NBDTrends + module.exports (tests).
 */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const MIN_POINTS = 3;   // rated days before a rating gets a line and an average
  const MIN_GROUP = 4;    // days on each side of a comparison (good sleep against rough sleep)
  const MIN_PERIOD = 5;   // rated days in each period before "these N days against the N before"
  const MIN_WEEKDAY = 3;  // times a weekday must be rated before it can be the best or the toughest
  const ROLL = 7;         // the line is the average of the ratings in the 7 days ending on each rated day
  const GAP = 7;          // the line breaks where more than this many days went unrated
  const MAX_OBS = 3;

  const isDk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const dkMs = (dk) => { const [y, m, d] = String(dk).split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };   // noon anchor: DST-safe
  const msDk = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const addDays = (dk, n) => msDk(dkMs(dk) + n * DAY);
  const dayDiff = (a, b) => Math.round((dkMs(b) - dkMs(a)) / DAY);
  const r1 = (n) => Math.round(n * 10) / 10;
  const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // The seven ratings, in the order the card lists them. On every one a higher number is the better day.
  const METRICS = [
    { id: 'overall', label: 'Overall', group: 'day', lo: 1, hi: 10 },
    { id: 'energy', label: 'Energy', group: 'day', lo: 1, hi: 10 },
    { id: 'focus', label: 'Focus', group: 'day', lo: 1, hi: 10 },
    { id: 'body', label: 'Body feel', group: 'body', lo: 1, hi: 3 },
    { id: 'sleep', label: 'Sleep', group: 'body', lo: 1, hi: 3 },
    { id: 'sore', label: 'Soreness', group: 'body', lo: 1, hi: 3 },
    { id: 'amEnergy', label: 'Morning energy', group: 'body', lo: 1, hi: 3 },
  ];
  const PAGE_KEYS = { overall: 'l-ov', energy: 'l-en', focus: 'l-fo' };              // day-page fields
  const CHECKIN_KEYS = { sleep: 'sleep', sore: 'sore', amEnergy: 'energy' };        // morning check-in fields

  /**
   * A typed day rating -> a number from 1 to 10, or null. The fields are free text with the hint "Overall: _/10", so "7", "7.5",
   * "7/10", "7 out of 10", "Overall: 7/10" and "7 - long day" all read as what they say. Anything that is not plainly one rating out
   * of ten (blank, words, "75%", "100", "7/8", "6-7", 0, 11) is null: it is left off the chart rather than guessed at.
   * After the number only these may follow: nothing; "/10", "of 10" or "out of 10"; or a separator (- , ; : . ! or a bracket) and
   * then a note that does not start with another number. A number followed straight by words or by another number is something
   * else ("3 of 5", "2 hours sleep", "4 stars", "7 8", "7 - 8") and is left off.
   */
  function parseRating(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return null;
    const m = /^(?:[a-z][a-z ]{0,14}:\s*)?(\d{1,2}(?:\.\d{1,2})?)(?!\d)(?:\s*(?:\/|out of|of)\s*10(?![\d\/%]|\.\d)(?=$|[\s,;:.()!\u2013\u2014-])|\s*$|\s*[-,;:.()!\u2013\u2014](?!\s*\d))/i.exec(s);
    if (!m) return null;
    const n = Number(m[1]);
    return n >= 1 && n <= 10 ? n : null;
  }
  // The same reading the wrap-up and the check-in use for their own taps: a whole 1, 2 or 3.
  const three = (v) => { const n = Math.round(Number(v)); return n >= 1 && n <= 3 ? n : null; };

  /** Every stored rating, as Map(day -> value) per rating id. src = { pages, eod, checkin }. */
  function allSeries(src) {
    const s = src || {};
    const out = {};
    METRICS.forEach((m) => { out[m.id] = new Map(); });
    for (const p of Array.isArray(s.pages) ? s.pages : []) {
      if (!p || !isDk(p.dk) || !p.data) continue;
      // A second page of the same day wins only where it carries a rating of its own.
      Object.keys(PAGE_KEYS).forEach((id) => { const v = parseRating(p.data[PAGE_KEYS[id]]); if (v != null) out[id].set(p.dk, v); });
    }
    const eod = s.eod && typeof s.eod === 'object' ? s.eod : {};
    Object.keys(eod).forEach((dk) => { const r = eod[dk]; const v = isDk(dk) && r && !r.skipped ? three(r.body) : null; if (v != null) out.body.set(dk, v); });
    const ci = s.checkin && typeof s.checkin === 'object' ? s.checkin : {};
    Object.keys(ci).forEach((dk) => {
      const r = ci[dk];
      if (!isDk(dk) || !r || r.skipped) return;
      Object.keys(CHECKIN_KEYS).forEach((id) => { const v = three(r[CHECKIN_KEYS[id]]); if (v != null) out[id].set(dk, v); });
    });
    return out;
  }
  const within = (map, from, to) => [...map.entries()].filter(([dk]) => dk >= from && dk <= to).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([dk, v]) => ({ dk, v }));

  /**
   * The card's numbers for the `days` days ending today (today counts as one of them).
   * -> { from, to, days, prevFrom, prevTo, any,
   *      metrics: [{ id, label, group, lo, hi, points:[{dk,v}], n, enough, avg, min, max, latest, prevN, prevAvg, delta }] }
   * avg / min / max stay null until MIN_POINTS days are rated. delta is this period's average minus the average of the same number
   * of days before it, and stays null until both periods have MIN_PERIOD rated days. It is taken from the two rounded averages, so
   * the three numbers on screen always add up.
   */
  function summary(src, todayDk, days) {
    const n = days > 0 ? Math.round(days) : 30;
    if (!isDk(todayDk)) return { from: null, to: null, days: n, prevFrom: null, prevTo: null, any: false, metrics: [] };
    const to = todayDk, from = addDays(todayDk, -(n - 1)), prevTo = addDays(from, -1), prevFrom = addDays(from, -n);
    const all = allSeries(src);
    const metrics = METRICS.map((m) => {
      const points = within(all[m.id], from, to), prev = within(all[m.id], prevFrom, prevTo);
      const vals = points.map((p) => p.v), enough = vals.length >= MIN_POINTS;
      const avg = enough ? r1(mean(vals)) : null;
      const prevAvg = prev.length >= MIN_PERIOD ? r1(mean(prev.map((p) => p.v))) : null;
      return Object.assign({}, m, {
        points, n: vals.length, enough, avg,
        min: enough ? Math.min.apply(null, vals) : null, max: enough ? Math.max.apply(null, vals) : null,
        latest: points.length ? points[points.length - 1] : null,
        prevN: prev.length, prevAvg,
        delta: avg != null && prevAvg != null && vals.length >= MIN_PERIOD ? r1(avg - prevAvg) : null,
      });
    });
    return { from, to, days: n, prevFrom, prevTo, any: metrics.some((m) => m.n > 0), metrics };
  }

  /** The line's points: at each rated day, the average of the ratings in the ROLL days ending that day. */
  function rolling(points) {
    const pts = points || [];
    return pts.map((p, i) => {
      const lo = addDays(p.dk, -(ROLL - 1));
      const win = [];
      for (let k = i; k >= 0 && pts[k].dk >= lo; k--) win.push(pts[k].v);
      return { dk: p.dk, v: mean(win) };
    });
  }

  /**
   * One rating's small chart as inline SVG: a faint dot for each day's rating, a line for the 7-day average and a larger dot where
   * the line ends. The y scale is the rating's own scale (1 to 10, or 1 to 3) and is never zoomed, so a flat week looks flat. The
   * line breaks across a gap of more than GAP days. There is no text inside (nothing shrinks when it scales) and every stroke is
   * non-scaling, so the drawing stretches to any width. '' when there is nothing to draw.
   */
  function sparkline(m, from, to, opt) {
    const o = opt || {}, W = o.w > 0 ? o.w : 300, H = o.h > 0 ? o.h : 40, px = 5, py = 6;
    const pts = (m && m.points) || [];
    if (!pts.length || !isDk(from) || !isDk(to) || !(m.hi > m.lo)) return '';
    const span = Math.max(1, dayDiff(from, to));
    const X = (dk) => (px + dayDiff(from, dk) / span * (W - 2 * px)).toFixed(1);
    const Y = (v) => (py + (1 - (v - m.lo) / (m.hi - m.lo)) * (H - 2 * py)).toFixed(1);
    const grid = [m.lo, (m.lo + m.hi) / 2, m.hi].map((v) => '<line class="tr-grid" x1="0" x2="' + W + '" y1="' + Y(v) + '" y2="' + Y(v) + '" vector-effect="non-scaling-stroke"/>').join('');
    const dots = '<path class="tr-dots" fill="none" vector-effect="non-scaling-stroke" d="' + pts.map((p) => 'M' + X(p.dk) + ' ' + Y(p.v) + 'h.01').join('') + '"/>';
    const roll = rolling(pts);
    let d = '';
    roll.forEach((p, i) => { d += (i === 0 || dayDiff(roll[i - 1].dk, p.dk) > GAP ? 'M' : 'L') + X(p.dk) + ' ' + Y(p.v); });
    const last = roll[roll.length - 1];
    return '<svg class="tr-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(o.label || m.label) + '">' + grid + dots +
      '<path class="tr-line" fill="none" vector-effect="non-scaling-stroke" d="' + d + '"/>' +
      '<path class="tr-last" fill="none" vector-effect="non-scaling-stroke" d="M' + X(last.dk) + ' ' + Y(last.v) + 'h.01"/></svg>';
  }

  const pct = (a, b) => Math.round(a / b * 100);
  const days = (n) => n + (n === 1 ? ' day' : ' days');

  /**
   * Up to three plain sentences worked out from the same days the card charts. Every number in one is a count or an average of
   * ratings Joe entered, and each side of a comparison says how many days it rests on. A candidate short of its minimum is left
   * out; when none qualifies the list is empty and the card says "not enough data yet".
   *   o.floorDay(dk) -> true (every floor met that day) | false | null (no floors set): the UI supplies it from review-logic.
   *   o.sleepFloorOut  true when the UI left a floor about sleep out of floorDay. A rough night misses a "Sleep 7+ hrs" floor by
   *                    definition, so counting it would only say that rough sleep is rough sleep; the sentence then says "every
   *                    other floor" and that the sleep floor is left out.
   * -> [{ id, text }]   ids: sleep-floors, sleep-overall, change, steady, weekday
   */
  function observations(src, todayDk, rangeDays, o) {
    const opt = o || {};
    const sum = summary(src, todayDk, rangeDays);
    if (!sum.from) return [];
    const by = (id) => sum.metrics.find((m) => m.id === id);
    const out = [];
    const sleepDays = by('sleep').points;
    const good = sleepDays.filter((p) => p.v === 3), rough = sleepDays.filter((p) => p.v === 1);

    // 1. Floors after good sleep against rough sleep. Finished days only (today is still open) and Mon to Sat (Sunday is not a required day).
    if (typeof opt.floorDay === 'function') {
      const tally = (list) => {
        let n = 0, met = 0;
        list.forEach((p) => {
          if (p.dk >= todayDk || new Date(dkMs(p.dk)).getDay() === 0) return;
          const f = opt.floorDay(p.dk);
          if (f == null) return;
          n++; if (f === true) met++;
        });
        return { n, met };
      };
      const g = tally(good), r = tally(rough);
      if (g.n >= MIN_GROUP && r.n >= MIN_GROUP) {
        out.push({ id: 'sleep-floors', text: 'After good sleep you met every ' + (opt.sleepFloorOut ? 'other ' : '') + 'floor on ' + g.met + ' of ' + days(g.n) + ' (' + pct(g.met, g.n) + '%). After rough sleep it was ' + r.met + ' of ' + r.n + ' (' + pct(r.met, r.n) + '%). Mon to Sat only' + (opt.sleepFloorOut ? '; the sleep floor itself is left out.' : '.') });
      }
    }

    // 2. The day's overall rating after good sleep against rough sleep.
    {
      const ov = new Map(by('overall').points.map((p) => [p.dk, p.v]));
      const vals = (list) => list.filter((p) => ov.has(p.dk)).map((p) => ov.get(p.dk));
      const g = vals(good), r = vals(rough);
      if (g.length >= MIN_GROUP && r.length >= MIN_GROUP) {
        out.push({ id: 'sleep-overall', text: 'Your overall rating averaged ' + r1(mean(g)).toFixed(1) + ' on good-sleep days (' + days(g.length) + ') and ' + r1(mean(r)).toFixed(1) + ' after rough sleep (' + days(r.length) + ').' });
      }
    }

    // 3. The rating that moved most against the same number of days before; when nothing moved, say that it held.
    //    Each rating is judged against its OWN threshold (half a point out of ten, 0.3 out of three). Among those that moved, the
    //    largest share of its scale is named; "holding steady" is said only when NO rating moved, so it can never sit on a rating
    //    whose row shows a real change.
    {
      const compared = sum.metrics.filter((m) => m.delta != null);
      const moved = compared.filter((m) => Math.abs(m.delta) >= (m.hi === 10 ? 0.5 : 0.3)).map((m) => ({ m, share: Math.abs(m.delta) / (m.hi - m.lo) })).sort((a, b) => b.share - a.share);
      if (compared.length) {
        const top = moved.length ? moved[0].m : null;
        const counts = top ? ' (' + top.n + ' and ' + top.prevN + ' rated days)' : '';
        if (top) {
          out.push({ id: 'change', text: top.label + ' is ' + (top.delta > 0 ? 'up ' : 'down ') + Math.abs(top.delta).toFixed(1) + ' on the ' + sum.days + ' days before: ' + top.avg.toFixed(1) + ' now, ' + top.prevAvg.toFixed(1) + ' then' + counts + '.' });
        } else {
          const st = compared.slice().sort((a, b) => b.n - a.n)[0];
          out.push({ id: 'steady', text: st.label + ' is holding steady: ' + st.avg.toFixed(1) + ' these ' + sum.days + ' days, ' + st.prevAvg.toFixed(1) + ' the ' + sum.days + ' before (' + st.n + ' and ' + st.prevN + ' rated days).' });
        }
      }
    }

    // 4. Best and toughest day of the week by the overall rating, when they are a full point apart.
    {
      const buckets = WEEKDAYS.map(() => []);
      by('overall').points.forEach((p) => buckets[new Date(dkMs(p.dk)).getDay()].push(p.v));
      const rows = buckets.map((v, i) => ({ name: WEEKDAYS[i], n: v.length, avg: v.length ? r1(mean(v)) : null })).filter((x) => x.n >= MIN_WEEKDAY).sort((a, b) => b.avg - a.avg);
      if (rows.length >= 2 && rows[0].avg - rows[rows.length - 1].avg >= 1) {
        const hi = rows[0], lo = rows[rows.length - 1];
        out.push({ id: 'weekday', text: 'Your best day of the week is ' + hi.name + ' (overall ' + hi.avg.toFixed(1) + ' across ' + hi.n + '). The toughest is ' + lo.name + ' (' + lo.avg.toFixed(1) + ' across ' + lo.n + ').' });
      }
    }
    return out.slice(0, MAX_OBS);
  }

  const api = { METRICS, MIN_POINTS, MIN_GROUP, MIN_PERIOD, MIN_WEEKDAY, ROLL, GAP, MAX_OBS, parseRating, allSeries, summary, rolling, sparkline, observations, addDays };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDTrends = api;
})(typeof window !== 'undefined' ? window : null);
