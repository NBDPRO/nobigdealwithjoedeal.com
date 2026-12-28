/**
 * layouts/huddle.js — L09 "Morning Huddle" (2026-12-27, J-078; spec §6.1 of the
 * all-layouts audit). One screen for the start of the day: the next stop, the
 * weather, today's route, who needs an answer, which jobs are not ready to
 * start, and overdue cash. The same screen closes the day out in the evening.
 *
 * Nothing is worked out twice. It reads what the CRM already decides:
 *   stops, calls, promises, estimates, overdue money   NBDToday.compute()
 *   next stop + Navigate + drive time                  js/next-stop.js  ([data-ns-slot])
 *   call back now                                      js/home-strips.js ([data-stl-slot])
 *   hot closes                                         NBDClosesWeek.rows()
 *   collected and owed                                 js/cash-card.js  ([data-cash-slot])
 *   permits, material orders, deliveries, crews        NBDProduction + NBDProductionLogic
 *   weather                                            js/roof-weather.js (weather.gov)
 * So a number here is the number on Today, Money and the Schedule.
 *
 * NOTHING SENDS, and nothing is written to the CRM. Draft opens the estimate
 * follow-up's own share sheet; Remind opens the phone's messages with the words
 * typed and phone-share.js's "ok to text?" check on the tap; the person presses
 * Send there. "Save today's stops" keeps today's list on this device for a dead
 * spot (nbd_huddle_day: cleared at sign-out like every nbd_ key, ignored the
 * next day and for any other account).
 *
 * A list that could not load says so with Retry. It is never shown as zero.
 * Overdue cash and the Cash card are drawn for the owner and a company admin only.
 *
 * Pure part (greeting, stopList, jobsReady, decisions, overdue, dayClose) is
 * require()-able: tests/layout-huddle-2026-12-27.test.js.
 */
(function (root) {
  'use strict';

  var DAY_MS = 86400000, GRACE_MS = 30 * 60000, HOT_PCT = 50, LOOK_DAYS = 6, CAP = 10, OLD_DAYS = 14;
  // The work is done (or was only a claim on finished work): nothing to get ready.
  var DONE = { install_complete: 1, final_photos: 1, final_payment: 1, deductible_collected: 1, invoiced: 1, collections: 1, closed: 1, complete: 1 };
  var STARTED = { install_in_progress: 1 };
  var SERVICE = { warranty_claim: 1, warranty_scheduled: 1, service_approved: 1 };
  var ORDERED = { materials_ordered: 1, materials_delivered: 1, crew_scheduled: 1 };

  // ── pure ─────────────────────────────────────────────────────────────
  function str(v) { return String(v == null ? '' : v).trim(); }
  function clip(s, n) { s = str(s).replace(/\s+/g, ' '); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function first(name) { return str(name).split(/\s+/)[0] || ''; }
  function stageOf(l) { return str(l && (l._stageKey || l.stage)).toLowerCase().replace(/\s+/g, '_'); }
  function greeting(hour) { return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'; }

  /** Today's stops in time order, each { key, leadId, name, time, address, phone, state: 'done'|'past'|'ahead' }. */
  function stopList(appointments, now, done) {
    var d = done || {};
    return (appointments || []).map(function (a) {
      var allDay = a.allDay || a.source === 'job', ms = Number(a.sortMs);
      var past = !allDay && a.sortMs != null && isFinite(ms) && ms < now - GRACE_MS;
      return { key: str(a.key), leadId: a.leadId ? String(a.leadId) : '', name: str(a.name) || 'Customer', time: str(a.timeLabel) || 'All day',
        type: str(a.type), address: str(a.address), phone: str(a.phone), state: d[a.key] ? 'done' : past ? 'past' : 'ahead' };
    });
  }

  /**
   * Jobs that start (or are under way) from today through the next six days, and what each still
   * misses. orders: { leadId: [order] }, or null when the orders are not known yet, in which case
   * materials are 'unknown' and never counted as missing. PL: NBDProductionLogic.
   */
  function jobsReady(leads, orders, today, PL, addDays, crewOf) {
    var out = [], last = addDays(today, LOOK_DAYS);
    (leads || []).forEach(function (l) {
      if (!l || !l.id || l.deleted === true || l.e2eTestData) return;
      var stage = stageOf(l), role = l._stageRole || l.stageRole;
      if (role === 'lost' || stage === 'lost' || stage === 'closed_lost' || DONE[stage]) return;
      var r = PL.jobRange(l);
      if (!r || r.end < today || r.start > last) return;
      var miss = [], unknown = false, crew = str(crewOf ? crewOf(l) : l.crew);
      if (!STARTED[stage]) {
        if (!crew) miss.push('no crew picked');
        if (!SERVICE[stage]) {
          if (PL.permitState(l) === 'todo') miss.push('permit not answered');
          if (orders === null) unknown = true;
          else {
            var s = PL.summarizeOrders(orders[String(l.id)] || []);
            if (!s.count && !ORDERED[stage]) miss.push('no material order');
            else if (s.count && !s.delivery) miss.push('no delivery date');
            else if (s.delivery && !s.delivery.delivered && s.delivery.date > r.start) miss.push('delivery is after the start day');
          }
        }
      }
      out.push({ leadId: String(l.id), name: str([l.firstName, l.lastName].filter(Boolean).join(' ')) || str(l.name) || clip(l.address, 40) || 'Customer',
        start: r.start, when: r.start <= today ? 'Today' : r.start === addDays(today, 1) ? 'Tomorrow' : PL.shortDate(r.start),
        crew: crew, missing: miss, unknown: unknown });
    });
    return out.sort(function (a, b) { return a.start.localeCompare(b.start) || b.missing.length - a.missing.length || a.name.localeCompare(b.name); });
  }

  /** Invoices past due by the CRM's one rule (plan.money already applied it): { cents, count, rows }. */
  function overdue(plan) {
    var rows = ((plan && plan.money) || []).filter(function (r) { return r && r.kind === 'invoice' && r.overdue === true && r.cents > 0; });
    return { cents: rows.reduce(function (s, r) { return s + r.cents; }, 0), count: rows.length, rows: rows };
  }

  /**
   * What needs an answer today, most pressing first. act: call | estimate | remind | open.
   * o: { jobs, money, now, finished(leadId) } — money false leaves every invoice out.
   * The order is by what it is (a late promise, an urgent call, a job not ready, a late to-do, a
   * missed call, an opened estimate, a late invoice, then the quieter ones), newest first within
   * each. A call or to-do more than OLD_DAYS late sits below all of those, and a to-do on a
   * finished or lost job is last: a hundred month-old to-dos used to bury this week's missed
   * calls (2026-12-27). Nothing is dropped.
   */
  function decisions(plan, o) {
    var p = plan || {}, x = o || {}, out = [];
    function days(ms) { return x.now && isFinite(ms) && ms > 0 ? Math.max(0, Math.floor((x.now - ms) / DAY_MS)) : 0; }
    function ymdMs(v) { var m = /^(\d{4})-(\d\d)-(\d\d)/.exec(str(v)); return m ? new Date(+m[1], m[2] - 1, +m[3]).getTime() : NaN; }
    function push(rank, r, act, why, age, finished) {
      var old = age > OLD_DAYS || !!finished;
      if (old) rank += finished ? 200 : 100;
      out.push({ age: age || 0, old: old, key: act + ':' + str(r.key || r.leadId), rank: rank, act: act, leadId: r.leadId ? String(r.leadId) : '', name: str(r.name) || 'Customer', phone: str(r.phone), why: clip(why, 110) });
    }
    (p.promises || []).forEach(function (r) {
      var t = (r.promiseTasks || [])[0] || {}, late = (r.promiseTasks || []).some(function (k) { return k.overdue; });
      push(late ? 10 : 30, r, 'call', (late ? 'Past due: ' : 'You promised: ') + (t.text || 'a call back'));
    });
    (p.calls || []).forEach(function (r) {
      push(r.urgent ? 12 : r.missed ? 20 : 32, r, 'call', r.urgent ? 'Marked urgent: ' + (r.summary || 'they need a call back') : r.missed ? 'Missed call' + (r.count > 1 ? ', ' + r.count + ' tries' : '')
        : r.summary || (r.text ? 'Waiting on a text back' : 'Waiting on a call back'), days(Number(r.latestMs)));
    });
    (x.jobs || []).forEach(function (j) { if (j.missing.length) push(15, j, 'open', j.when + ': ' + j.missing.join(', ')); });
    (p.promised || []).forEach(function (r) {
      var t = (r.tasks || [])[0];
      push(r.overdue ? 16 : 34, r, 'call', (r.overdue ? 'Overdue: ' : 'Due today: ') + ((r.promises || [])[0] || (t && (t.text || t.title)) || 'a task you set'), r.overdue ? days(ymdMs(r.dueYmd)) : 0, !!(r.leadId && x.finished && x.finished(r.leadId)));
    });
    (p.estimates || []).forEach(function (r) {
      push(r.opened ? 22 : 40, r, 'estimate', r.opened ? 'Opened your estimate' + (r.openedLabel ? ' ' + String(r.openedLabel).replace(/^opened\s+/i, '') : '') : 'Estimate out ' + plural(r.daysOut || 0, 'day') + ', no answer yet');
    });
    if (x.money) {
      var seen = {};
      overdue(p).rows.forEach(function (r) {
        var id = r.leadId || r.key;
        if (seen[id]) { seen[id].n++; return; }
        push(24, r, 'remind', ''); seen[id] = out[out.length - 1]; seen[id].n = 1;
      });
      Object.keys(seen).forEach(function (k) { seen[k].why = seen[k].n === 1 ? 'Invoice past due' : seen[k].n + ' invoices past due'; });
    }
    (p.stalled || []).forEach(function (r) { push(50, r, 'call', r.daysLate > 0 ? 'Follow-up was due ' + plural(r.daysLate, 'day') + ' ago' : 'Follow-up is due today'); });
    return out.map(function (r, i) { r.i = i; return r; }).sort(function (a, b) { return a.rank - b.rank || a.age - b.age || a.i - b.i; });
  }
  function remindText(name) { var f = first(name); return (f ? 'Hi ' + f + ', ' : 'Hi, ') + 'checking in on your open invoice. Do you have any questions about it?'; }

  /** The evening screen's lines. o: { stops, open, photos (null = not known), tomorrow, jobs } */
  function dayClose(o) {
    var s = o.stops || [], done = s.filter(function (x) { return x.state === 'done'; }).length, out = [];
    out.push(s.length ? plural(s.length, 'stop') + ' today' + (done ? ', ' + done + ' marked done' : '') : 'No stops were booked today');
    out.push(o.open ? plural(o.open, 'thing') + ' still need' + (o.open === 1 ? 's' : '') + ' an answer' : 'Nobody is waiting on an answer');
    if (o.photos > 0) out.push(plural(o.photos, 'photo') + ' still uploading. Keep the app open until they finish');
    out.push(o.tomorrow ? 'Tomorrow starts at ' + (o.tomorrow.timeLabel || 'any time') + ' with ' + (str(o.tomorrow.name) || 'a customer') : 'Nothing is booked for tomorrow yet');
    var next = (o.jobs || []).filter(function (j) { return j.when === 'Tomorrow'; });
    next.forEach(function (j) { out.push(j.name + '’s job starts tomorrow: ' + (j.missing.length ? j.missing.join(', ') : j.unknown ? 'materials not checked' : 'ready')); });
    return out;
  }

  var logic = { greeting: greeting, stopList: stopList, jobsReady: jobsReady, overdue: overdue, decisions: decisions, remindText: remindText, dayClose: dayClose, HOT_PCT: HOT_PCT, CAP: CAP };
  if (typeof module !== 'undefined' && module.exports) module.exports = logic;
  if (!root) return;
  root.NBDHuddleLogic = logic;

  // ── browser: the layout ──────────────────────────────────────────────
  var W = root, doc = root.document;
  var K = W.NBDLayoutKit, E = W.LayoutEngine;
  if (!K || !E) return;
  var esc = K.esc;
  var DAY_KEY = 'nbd_huddle_day', SUN_KEY = 'nbd_field_sun';   // sunlight is the device's, shared with Field App
  var rootEl = null, mo = null, timer = null, unbind = [], painted = '', sig = '', paintedAt = 0;
  var S = {};
  function reset() { S = { screen: 'day', menu: false, all: false, since: Date.now(), orders: null, ordersBad: false, wx: null, wxKey: '' }; painted = ''; sig = ''; }
  reset();

  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function toast(m, t) { if (typeof W.showToast === 'function') W.showToast(m, t || 'info'); }
  function uid() { return (W._user && W._user.uid) || ''; }
  function ymd() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function clock(ms) { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
  function leadById(id) { return (W._leads || []).filter(function (l) { return l && String(l.id) === String(id); })[0] || null; }
  function viewer() { return ((W._userClaims || {}).role || '') === 'viewer'; }
  // The people who see company money: the owner and a company admin.
  function seesMoney() {
    var c = W._userClaims || {}, r = str(c.role), me = uid();
    return !!me && (r === 'admin' || r === 'company_admin' || ((!r || r === 'owner') && (!c.companyId || c.companyId === me)));
  }
  function plan() {
    try { if (W.NBDToday && W.NBDToday.compute && W._leadsLoaded === true) return W.NBDToday.compute(); } catch (e) { /* the note says so */ }
    return null;
  }
  // Field App's "done" marks for today, on this device (next-stop.js reads the same).
  function doneMarks() { try { var d = JSON.parse(ls('nbd_field_day') || 'null'); return d && d.ymd === ymd() && d.done ? d.done : {}; } catch (e) { return {}; } }
  function saved() { try { var d = JSON.parse(ls(DAY_KEY) || 'null'); return d && d.ymd === ymd() && d.uid && d.uid === uid() && Array.isArray(d.stops) ? d : null; } catch (e) { return null; } }
  function money(cents) { return '$' + Math.round(cents / 100).toLocaleString('en-US'); }
  function navUrl(a) { var R = W.NBDRoutePlan; return a ? (R && R.directionsUrl ? R.directionsUrl(a, W.navigator && W.navigator.userAgent) : K.mapsUrl(a)) : ''; }
  function waited() { return Date.now() - S.since > K.SLOW_MS; }

  // ── data this screen asks for itself ─────────────────────────────────
  function loadOrders(force) {
    var P = W.NBDProduction;
    if (!P || typeof P.loadTenantOrders !== 'function' || !uid()) return;
    Promise.resolve(P.loadTenantOrders(force)).then(function (list) {
      if (!rootEl) return;
      S.ordersBad = typeof P.tenantOrdersFailed === 'function' && P.tenantOrdersFailed();
      if (S.ordersBad) S.orders = null;
      else { S.orders = {}; (list || []).forEach(function (o) { if (o && o.leadId) (S.orders[String(o.leadId)] = S.orders[String(o.leadId)] || []).push(o); }); }
      render();
    }, function () { S.orders = null; S.ordersBad = true; render(); });
    if (typeof P.loadSubs === 'function') Promise.resolve(P.loadSubs()).then(render, function () {});
  }
  function jobs() {
    var PL = W.NBDProductionLogic, SW = W.NBDScheduleWindow, P = W.NBDProduction;
    if (!PL || !SW || W._leadsLoaded !== true) return null;
    return jobsReady(W._leads, S.orders, ymd(), PL, SW.addDays, function (l) {
      var sub = l.subId && P && P.subById ? P.subById(l.subId) : null;
      return (sub && sub.name) || l.subName || l.crew || (l.subId ? 'Crew picked' : '');
    });
  }
  // Where to read the weather: the first stop with a map pin, else the next job.
  function askWeather(stops, list) {
    var RW = W.NBDRoofWeather, at = null;
    if (!RW) return;
    (stops || []).concat(list || []).some(function (s) {
      var l = s.leadId && s.state !== 'done' ? leadById(s.leadId) : null, la = l ? Number(l.lat) : 0, ln = l ? Number(l.lng) : 0;
      if (la && ln && Math.abs(la) <= 90 && Math.abs(ln) <= 180) at = { la: la, ln: ln };
      return !!at;
    });
    if (!at) { S.wxKey = ''; S.wx = null; return; }
    // roof-weather.js keeps a good answer for 30 minutes; asking every 5 is what gets a failed one tried again
    var cell = RW.core.cell(at.la, at.ln), key = cell + '|' + Math.floor(Date.now() / 300000);
    if (S.wxKey === key) return;
    if (S.wxKey.split('|')[0] !== cell) S.wx = null;
    S.wxKey = key;
    RW.forecast(at.la, at.ln).then(function (r) { if (rootEl && S.wxKey === key) { S.wx = r; render(); } });
  }
  function weatherLine() {
    if (!S.wxKey) return '';
    if (!S.wx) return 'Checking the weather…';
    var o = S.wx.outlook;
    if (!o || !o.text) return 'Weather is not available right now';
    return (o.temp != null ? o.temp + '°, ' : '') + o.text.charAt(0).toLowerCase() + o.text.slice(1) + ' (checked ' + clock(S.wx.at) + ')';
  }

  // ── paint ────────────────────────────────────────────────────────────
  // Plain <div>s: the site's own <header> and <section> rules (a dark bar, bigger text, side padding) reach any page they are used on.
  function sec(id, title, body, aside) {
    return '<div role="region" class="hu-card hu-' + id + '" data-hu-card="' + id + '" aria-label="' + esc(title) + '"><h2 class="hu-h">' + esc(title) + (aside ? ' <span class="hu-aside">' + esc(aside) + '</span>' : '') + '</h2>' + body + '</div>';
  }
  function tile(id, label, val, sub, to) {
    return '<button type="button" class="hu-tile" data-hu="jump" data-to="' + to + '" data-hu-tile="' + id + '"><span class="hu-num">' + esc(val) + '</span><span class="hu-lbl">' + esc(label) + '</span><span class="hu-sub">' + esc(sub) + '</span></button>';
  }
  function top(nextStop) {
    var now = new Date(), sun = doc.documentElement.classList.contains('sun'), wx = weatherLine();
    var close = S.screen === 'close', sv = saved(), nav = nextStop && navUrl(nextStop.address);
    return '<div class="hu-top"><div class="hu-hello"><h1 class="hu-title">' + (close ? 'Close out the day' : greeting(now.getHours())) + '</h1>' +
      '<p class="hu-line">' + esc(now.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })) + (wx ? '<span class="hu-wx" role="status">' + esc(wx) + '</span>' : '') + '</p></div>' +
      '<div class="hu-tools">' + K.syncDot() + '<button type="button" class="hu-btn" data-hu="sun" aria-pressed="' + sun + '">' + (sun ? 'Sunlight: on' : 'Sunlight') + '</button>' +
      '<button type="button" class="hu-btn" data-hu="menu" aria-expanded="' + S.menu + '">Menu</button></div>' +
      (S.menu ? '<div class="hu-sheet" role="menu">' + K.menuItems('hu') + '</div>' : '') +
      '<div class="hu-acts">' + (nav && !close ? '<a class="hu-btn hu-go" href="' + esc(nav) + '" target="_blank" rel="noopener">Start ' + (nextStop.first ? 'first' : 'next') + ' stop</a>' : '') +
      '<button type="button" class="hu-btn" data-hu="save">' + (sv ? 'Saved ' + esc(clock(sv.at)) + ', save again' : 'Save today’s stops offline') + '</button>' +
      '<button type="button" class="hu-btn" data-hu="' + (close ? 'day' : 'close') + '">' + (close ? 'Back to the day' : 'Close out the day') + '</button></div></div>';
  }
  function stopRows(stops) {
    return '<ol class="hu-list">' + stops.map(function (s) {
      var nav = navUrl(s.address);
      return '<li class="hu-row' + (s.state === 'ahead' ? '' : ' hu-off') + '"><span class="hu-time">' + esc(s.time) + '</span><span class="hu-main">' +
        (s.leadId ? '<a class="hu-name" href="' + esc(K.customerUrl(s.leadId)) + '">' + esc(s.name) + '</a>' : '<span class="hu-name">' + esc(s.name) + '</span>') +
        '<span class="hu-why">' + esc([s.state === 'done' ? 'Done' : '', s.type, s.address].filter(Boolean).join(' · ') || 'No address') + '</span></span>' +
        (nav ? '<a class="hu-btn" href="' + esc(nav) + '" target="_blank" rel="noopener" aria-label="Navigate to ' + esc(s.name) + '">Navigate</a>' : '') + '</li>';
    }).join('') + '</ol>';
  }
  function actBtn(r) {
    var open = r.leadId ? '<a class="hu-btn" href="' + esc(K.customerUrl(r.leadId)) + '" aria-label="Open ' + esc(r.name) + '">Open</a>' : '';
    var lead = r.leadId ? leadById(r.leadId) : null, ph = r.phone || (lead && (lead.phone || lead.phoneDigits)) || '';
    if (r.act === 'call') { var tel = K.telUrl(ph); return tel ? '<a class="hu-btn" href="' + esc(tel) + '" aria-label="Call ' + esc(r.name) + '">Call</a>' : open; }
    if (r.act === 'estimate' && !viewer()) {   // estimate-followups.js owns both taps: it writes the words, the share sheet sends them
      var EF = W.NBDEstimateFollowups, up = EF && typeof EF.isPending === 'function' && EF.isPending(r.leadId);
      return '<button type="button" class="hu-btn" ' + (up ? 'data-ef-share-now' : 'data-ef-send') + '="' + esc(r.leadId) + '" aria-label="' + (up ? 'Share the' : 'Draft a') + ' follow-up to ' + esc(r.name) + '">' + (up ? 'Share now' : 'Draft') + '</button>';
    }
    if (r.act === 'remind' && !viewer()) {
      var sms = K.smsUrl(ph);
      if (sms && r.leadId) return '<a class="hu-btn" data-ps-check="1" data-ps-lead="' + esc(r.leadId) + '" href="' + esc(sms + '?&body=' + encodeURIComponent(remindText(r.name))) + '" aria-label="Draft a reminder to ' + esc(r.name) + '">Remind</a>';
    }
    return open;
  }
  function decisionRows(list) {
    var shown = S.all ? list : list.slice(0, CAP), split = shown.some(function (r) { return !r.old; }), said = false;
    return '<ul class="hu-list">' + shown.map(function (r) {
      var head = split && r.old && !said ? '<li class="hu-row hu-note">Over two weeks old, or on a finished job</li>' : '';
      if (head) said = true;
      return head + '<li class="hu-row"><span class="hu-main">' + (r.leadId ? '<a class="hu-name" href="' + esc(K.customerUrl(r.leadId)) + '">' + esc(r.name) + '</a>' : '<span class="hu-name">' + esc(r.name) + '</span>') +
        '<span class="hu-why">' + esc(r.why) + '</span></span>' + actBtn(r) + '</li>';
    }).join('') + '</ul>' + (list.length > CAP ? '<button type="button" class="hu-btn hu-more" data-hu="all" aria-expanded="' + S.all + '">' + (S.all ? 'Show fewer' : 'Show all ' + list.length) + '</button>' : '');
  }
  function crewRows(list) {
    if (!list) return '<p class="hu-note" role="status">Checking your jobs…</p>';
    var bad = S.ordersBad ? K.failNote('Material orders couldn’t load, so they are not checked here.', 'data-hu="orders"') : '';
    if (!list.length) return bad + '<p class="hu-note">No jobs are scheduled in the next 7 days.</p>';
    return bad + '<ul class="hu-list">' + list.map(function (j) {
      var st = j.missing.length ? 'miss' : j.unknown ? 'wait' : 'ok';
      return '<li class="hu-row"><span class="hu-time">' + esc(j.when) + '</span><span class="hu-main"><a class="hu-name" href="' + esc(K.customerUrl(j.leadId)) + '">' + esc(j.name) + '</a><span class="hu-why">' + esc(j.crew || 'No crew picked') + '</span></span>' +
        '<span class="hu-chip" data-state="' + st + '">' + esc(st === 'miss' ? 'Missing: ' + j.missing.filter(function (m) { return m !== 'no crew picked' || j.missing.length === 1; }).join(', ') : st === 'wait' ? 'Checking materials' : 'Ready') + '</span></li>';
    }).join('') + '</ul>';
  }
  function tiles(p, stops, list, st) {
    var ahead = stops.filter(function (s) { return s.state === 'ahead'; }).length, noAppts = st.missing.indexOf("today's appointments") !== -1;
    var h = tile('stops', 'Stops today', noAppts && !stops.length ? '–' : String(stops.length), noAppts ? 'some could not load' : stops.length ? ahead + ' still ahead' : 'nothing booked', 'route');
    var C = W.NBDClosesWeek, rows = C && typeof C.rows === 'function' ? C.rows() : null;
    var hot = rows && rows.filter(function (r) { return !r.stale && r.likelihoodPct >= HOT_PCT; }).length;
    h += tile('hot', 'Hot closes', rows ? String(hot) : '–', rows ? HOT_PCT + '% likely or better' : waited() ? 'could not load' : 'checking', 'closes');
    if (seesMoney()) {
      var R = W.NBDRevenue, o = overdue(p), known = !!(R && R.cached && R.cached()) || (p.money || []).length > 0;
      var bad = !known && R && typeof R.status === 'function' && R.status() === 'failed';
      h += tile('cash', 'Overdue cash', known ? money(o.cents) : '–', known ? (o.count ? plural(o.count, 'invoice') : 'nothing past due') : bad || waited() ? 'could not load' : 'checking', 'cash');
    }
    var risk = list ? list.filter(function (j) { return j.missing.length; }).length : 0;
    h += tile('risk', 'Jobs at risk', list ? String(risk) : '–', !list ? 'checking' : S.ordersBad ? 'materials not checked' : S.orders === null ? 'checking materials' : 'next 7 days', 'crews');
    return '<div class="hu-tiles" data-hu-card="tiles">' + h + '</div>';
  }
  function offlineBody(note) {
    var sv = saved();
    return note + (sv ? sec('route', 'Today’s stops', stopRows(sv.stops) + '<p class="hu-note">Saved on this device at ' + esc(clock(sv.at)) + '. Changes since then are not here.</p>') : '');
  }
  function body() {
    var st = K.dayState(S.since), note = K.dayNote(st, 'data-hu="reload"');
    if (note) note = '<div class="hu-fail">' + note + '</div>';
    var p = plan();
    if (!p) return top(null) + (note || saved() ? offlineBody(note) : '<p class="hu-empty" role="status">Loading your day…</p>');
    var stops = stopList(p.appointments, Date.now(), doneMarks()), list = jobs();
    askWeather(stops, list);
    var M = W.NBDNextStop && W.NBDNextStop.model ? W.NBDNextStop.model() : null, nx = M && M.next;
    var todo = decisions(p, { jobs: list, money: seesMoney(), now: Date.now(), finished: function (id) { var l = leadById(id); return !!l && (/^(closed|complete|lost|closed_lost)$/.test(stageOf(l)) || l._stageRole === 'lost'); } });
    var checking = st.state === 'checking' ? '<p class="hu-note" role="status">Still checking your calls…</p>' : '';
    var needs = sec('needs', 'Needs a decision', checking + (todo.length ? decisionRows(todo) : checking || note ? '' : '<p class="hu-note">Nobody is waiting on you.</p>'), !todo.length ? '' : todo.length > CAP && !S.all ? 'top ' + CAP + ' of ' + todo.length : String(todo.length));
    if (S.screen === 'close') {
      var ph = K._sync && K._sync.queued;
      var lines = dayClose({ stops: stops, open: todo.filter(function (r) { return r.act !== 'open'; }).length, photos: ph, tomorrow: M && M.tomorrow || null, jobs: list });
      if (!M || (!M.tomorrow && M.next)) lines = lines.filter(function (l) { return !/^Nothing is booked for tomorrow/.test(l); });   // not looked up while a stop is still ahead
      return top(null) + note + '<div class="hu-grid">' + sec('close', 'Before you stop', '<ul class="hu-lines">' + lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>') + needs + '</div>';
    }
    var start = nx ? { address: nx.address, first: !stops.some(function (s) { return s.state !== 'ahead'; }) } : null;
    return top(start) + note + '<div class="hu-grid">' +
      '<div data-ns-slot="huddle"></div><div data-stl-slot="huddle"></div>' + tiles(p, stops, list, st) +
      sec('route', 'Today’s route', stops.length ? stopRows(stops) : '<p class="hu-note">' + (st.missing.indexOf("today's appointments") !== -1 ? 'Today’s appointments couldn’t load.' : 'Nothing is booked today.') + '</p>') +
      needs + sec('crews', 'Crew readiness', crewRows(list), 'next 7 days') +
      (seesMoney() ? '<div data-cash-slot="huddle" data-cash-variant="compact"></div>' : '') + '<div data-cwk-slot="huddle"></div></div>';
  }
  function render() {
    if (!rootEl) return;
    var h = '<div class="hu-wrap" data-screen="' + S.screen + '">' + body() + '</div>';
    paintedAt = Date.now();
    if (h !== painted) {
      // keep a keyboard user on the control they were using
      var a = doc.activeElement, on = a && rootEl.contains(a) && a.getAttribute ? a.getAttribute('data-hu') : '', to = on ? a.getAttribute('data-to') : '';
      painted = h;
      rootEl.innerHTML = h;
      var back = on && rootEl.querySelector('[data-hu="' + on + '"]' + (to ? '[data-to="' + to + '"]' : ''));
      if (back) back.focus({ preventScroll: true });
    }
    K.setOverlay(rootEl, homeActive());
  }
  function homeActive() { var v = doc.querySelector('.view.active'); return !v || !v.id || v.id === 'view-home'; }

  // ── actions ──────────────────────────────────────────────────────────
  function setSun(on) { doc.documentElement.classList.toggle('sun', !!on); try { localStorage.setItem(SUN_KEY, on ? '1' : '0'); } catch (e) { /* this visit only */ } }
  function saveStops() {
    var p = plan();
    if (!p || !uid()) { toast('Your day hasn’t loaded yet, so there is nothing to save.', 'info'); return; }
    var stops = stopList(p.appointments, Date.now(), doneMarks());
    try { localStorage.setItem(DAY_KEY, JSON.stringify({ uid: uid(), ymd: ymd(), at: Date.now(), stops: stops })); } catch (e) { toast('This device would not save it. Free up some space and try again.', 'error'); return; }
    toast(stops.length ? plural(stops.length, 'stop') + ' saved on this device for today.' : 'Saved. Nothing is booked today.', 'success');
    render();
  }
  function jump(to) {
    var el = rootEl.querySelector({ route: '.hu-route', crews: '.hu-crews', cash: '[data-cash-slot]', closes: '[data-cwk-slot]' }[to] || '.hu-needs');
    if (!el) return;
    var calm = W.matchMedia && W.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.setAttribute('tabindex', '-1');
    el.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
    el.focus({ preventScroll: true });
  }
  function onClick(ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('[data-hu]') : null;
    if (!t) return;
    ev.preventDefault();
    var a = t.getAttribute('data-hu');
    if (a === 'menu') { S.menu = !S.menu; render(); return; }
    if (a === 'goto') { S.menu = false; if (typeof W.goTo === 'function') W.goTo(t.getAttribute('data-to')); setTimeout(render, 80); return; }
    if (a === 'sun') { setSun(!doc.documentElement.classList.contains('sun')); render(); return; }
    if (a === 'close' || a === 'day') { S.screen = a; S.menu = false; rootEl.scrollTop = 0; render(); return; }
    if (a === 'all') { S.all = !S.all; render(); return; }
    if (a === 'save') { saveStops(); return; }
    if (a === 'jump') { jump(t.getAttribute('data-to')); return; }
    if (a === 'orders') { loadOrders(true); toast('Trying again', 'info'); return; }
    if (a === 'reload') { S.since = Date.now(); K.reloadDay(); loadOrders(true); toast('Trying again', 'info'); }
  }
  function onKey(ev) { if (ev.key === 'Escape' && S.menu && rootEl && !rootEl.hidden) { S.menu = false; render(); var b = rootEl.querySelector('[data-hu="menu"]'); if (b) b.focus(); } }
  // Some of what is shown arrives without an event (a failed load, the lazy cards): look at the cheap facts often, repaint when one changed.
  function facts() {
    var C = W.NBDClosesWeek, r = C && C.rows ? C.rows() : null, M = W.NBDNextStop && W.NBDNextStop.model ? W.NBDNextStop.model() : null;
    return [K.dayState(S.since).state, r ? r.length : -1, M && M.next ? M.next.key : M ? 'none' : '', waited(), uid()].join('|');
  }
  function tick() {
    if (doc.hidden || !rootEl || rootEl.hidden) return;
    var f = facts();
    if (f !== sig || Date.now() - paintedAt > 60000) { if (S.orders === null && !S.ordersBad) loadOrders(); sig = f; render(); }
  }

  function mount() {
    if (rootEl) return;
    reset();
    if (ls(SUN_KEY) === '1') doc.documentElement.classList.add('sun');
    rootEl = doc.createElement('div');
    rootEl.id = 'nbdHuddleRoot';
    rootEl.className = 'hu-root';
    doc.body.appendChild(rootEl);
    rootEl.addEventListener('click', onClick);
    doc.addEventListener('keydown', onKey);
    var refresh = function () { render(); }, data = function () { loadOrders(); render(); };
    var EV = ['nbd:attention-loaded', 'nbd:invoices-loaded', 'nbd:invoices-settled', 'nbd:estimate-followups', 'nbd:today-rendered', 'nbd:subs-changed'];
    EV.forEach(function (n) { W.addEventListener(n, refresh); });
    W.addEventListener('nbd:data-refreshed', data);
    unbind = [function () { doc.removeEventListener('keydown', onKey); EV.forEach(function (n) { W.removeEventListener(n, refresh); }); W.removeEventListener('nbd:data-refreshed', data); }];
    try {
      var wait = null;
      mo = new MutationObserver(function () { if (wait) return; wait = setTimeout(function () { wait = null; if (rootEl) K.setOverlay(rootEl, homeActive()); }, 60); });
      mo.observe(doc.body, { attributes: true, subtree: true, attributeFilter: ['class'] });
    } catch (e) { /* the overlay follows on the next paint */ }
    if (W.NBDToday && typeof W.NBDToday.refreshAppointments === 'function') { try { W.NBDToday.refreshAppointments(); } catch (e) { /* the note says so */ } }
    loadOrders();
    render();
    timer = setInterval(tick, 1500);
  }
  function unmount() {
    if (timer) clearInterval(timer);
    timer = null;
    unbind.forEach(function (f) { f(); });
    unbind = [];
    if (mo) { mo.disconnect(); mo = null; }
    if (rootEl && rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
    rootEl = null;
    doc.documentElement.classList.remove('sun');
    K.clearOverlay();
    reset();
  }

  E.implement('huddle', { mount: mount, unmount: unmount });
})(typeof window !== 'undefined' ? window : null);
