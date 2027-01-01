/**
 * sub-coverage.js: what the company asks of a subcontractor's insurance, and where a sub falls short
 * (flag subCoverage, 2026-12-28). Rules on top, screen below.
 *
 * A manufacturer program or an insurer can ask for more than "a certificate on file": a liability limit, a name on
 * the policy, a waiver, and word to someone before the sub starts. The company types what IT asks for once
 * (companies/{id}/settings/subCoverage), and each sub's answers live on the sub (firestore.rules subPaperworkOk).
 * No program's name or number is in this file: nothing typed = nothing asked = no warning.
 *
 *   Sub paperwork (js/sub-paperwork.js)   the form fields, the chip on each sub, and what the company asks for
 *   Production    (js/production.js)      the same list beside the certificate warning, wherever a sub is picked
 *
 * It WARNS and never blocks: a sub can still be picked, scheduled and paid (only insurance that has ENDED stops a pick,
 * and that is production-logic.js insuranceEnded, not this file). Nothing is sent to anyone.
 * window.NBDSubCoverage; module.exports for tests.
 */
(function (root) {
  'use strict';
  var FLAG = 'subCoverage';
  const YMD = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
  const MIN = 1000000, MAX = 10000000000; // cents: $10,000 (anything less is a missing zero) to $100 million
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const FIELDS = ['glLimitCents', 'coverageNamed', 'coverageWaiver', 'coverageToldOn'];

  // ── rules ─────────────────────────────────────────────────────────────
  const str = (v) => (v == null ? '' : String(v).trim());
  const cents = (v) => (Number.isInteger(v) && v >= MIN && v <= MAX ? v : null);
  const money = (c) => '$' + Math.round(c / 100).toLocaleString('en-US');
  const same = (a, b) => str(a).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === str(b).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const isDay = (s) => YMD.test(str(s)) && new Date(str(s) + 'T00:00:00Z').toISOString().slice(0, 10) === str(s);
  const shortDay = (s) => { const p = str(s).split('-'); return MONTHS[+p[1] - 1] + ' ' + (+p[2]) + ', ' + p[0]; };
  const and = (l) => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);

  /** '1,000,000', '$1000000', '1m', '500k' -> cents. '' -> null. Anything else -> NaN. */
  function parseLimit(v) {
    const s = str(v).toLowerCase().replace(/[$,\s]/g, '');
    if (!s) return null;
    const m = /^(\d{1,12}(?:\.\d{1,2})?)(k|m|mil|million)?$/.exec(s);
    if (!m) return NaN;
    const c = Math.round(Number(m[1]) * 100 * (m[2] ? (m[2] === 'k' ? 1000 : 1000000) : 1));
    return cents(c) === null ? NaN : c;
  }

  /** The saved settings doc -> what the company asks. Junk reads as "not asked". */
  function askOf(d) {
    const x = d && typeof d === 'object' ? d : {}, seen = [];
    (Array.isArray(x.named) ? x.named : []).forEach((n) => { const t = str(typeof n === 'string' ? n : '').slice(0, 80); if (t && seen.length < 4 && !seen.some((o) => same(o, t))) seen.push(t); });
    return { glLimitCents: cents(x.glLimitCents), named: seen, waiver: x.waiver === true, workersComp: x.workersComp === true, tell: str(typeof x.tell === 'string' ? x.tell : '').slice(0, 80) };
  }
  const asks = (a) => !!a && !!(a.glLimitCents || a.named.length || a.waiver || a.workersComp || a.tell);

  /**
   * Where `sub` falls short of what the company asks, on `onYmd` (the job's first day, else today).
   * [{ key, short, text }], worst first; [] = nothing short, or nothing asked.
   * The liability certificate's own date is not repeated here: Production already warns about it.
   */
  function gapsOf(sub, ask, onYmd) {
    if (!sub || !asks(ask)) return [];
    const out = [], on = isDay(onYmd) ? str(onYmd) : '';
    if (ask.glLimitCents) {
      const have = cents(sub.glLimitCents);
      if (have === null) out.push({ key: 'limit', short: 'limit not on file', text: 'Liability limit not on file. You ask for ' + money(ask.glLimitCents) + ' each occurrence.' });
      else if (have < ask.glLimitCents) out.push({ key: 'limit', short: 'limit too low', text: 'Liability limit is ' + money(have) + '. You ask for ' + money(ask.glLimitCents) + ' each occurrence.' });
    }
    if (ask.workersComp) {
      const end = str(sub.wcExpiry);
      if (sub.wcExempt === true) out.push({ key: 'wc', short: "no workers' comp", text: "Marked exempt from workers' comp. You ask every sub to carry it." });
      else if (!isDay(end)) out.push({ key: 'wc', short: "no workers' comp", text: "No workers' comp certificate on file." });
      else if (on && end < on) out.push({ key: 'wc', short: "workers' comp ended", text: "Workers' comp certificate ends " + shortDay(end) + ', before ' + shortDay(on) + '.' });
    }
    const got = Array.isArray(sub.coverageNamed) ? sub.coverageNamed : [];
    const miss = ask.named.filter((n) => !got.some((g) => same(g, n)));
    if (miss.length) out.push({ key: 'named', short: and(miss) + ' not on the policy', text: and(miss) + (miss.length > 1 ? ' are' : ' is') + ' not confirmed as additional insured on the policy.' });
    if (ask.waiver && sub.coverageWaiver !== true) out.push({ key: 'waiver', short: 'no waiver of subrogation', text: 'Waiver of subrogation not confirmed.' });
    if (ask.tell && !isDay(sub.coverageToldOn)) out.push({ key: 'told', short: ask.tell + ' not told', text: ask.tell + ' has not been told about this coverage. Tell them before the sub starts.' });
    return out;
  }

  /** The chip on a sub's card (the paperwork chips' shape); null when nothing is asked. */
  function chipOf(sub, ask, today) {
    if (!asks(ask)) return null;
    const g = gapsOf(sub, ask, today);
    return g.length ? { label: 'Coverage', state: 'missing', text: g.length + ' short', rank: 4 } : { label: 'Coverage', state: 'ok', text: 'Meets what you ask', rank: 0 };
  }
  /** One line for the strip on a job; '' when nothing is short. */
  const lineOf = (gaps) => (gaps.length ? '⚠ Insurance: ' + gaps.map((g) => g.short).join(' · ') : '');

  /** The sub's form -> the fields on the sub doc. Only what the company asks for is read; the rest is left alone. */
  function cleanSub(input, ask) {
    const i = input || {}, f = {};
    if (ask.glLimitCents) {
      const c = parseLimit(i.limit);
      if (Number.isNaN(c)) return { ok: false, message: 'Type the whole liability limit, like 1,000,000.' };
      f.glLimitCents = c;
    }
    if (ask.named.length) f.coverageNamed = ask.named.filter((n) => (i.named || []).some((g) => same(g, n)));
    if (ask.waiver) f.coverageWaiver = i.waiver === true;
    if (ask.tell) {
      if (str(i.toldOn) && !isDay(i.toldOn)) return { ok: false, message: 'Pick the day you told ' + ask.tell + ' again.' };
      f.coverageToldOn = str(i.toldOn) || null;
    }
    return { ok: true, fields: f };
  }
  /** The company's form -> the settings doc. */
  function cleanAsk(input) {
    const i = input || {}, c = parseLimit(i.limit);
    if (Number.isNaN(c)) return { ok: false, message: 'Type the whole liability limit, like 1,000,000, or leave it blank.' };
    const names = str(i.named).split(/\n/).map(str).filter(Boolean);
    if (names.length > 4) return { ok: false, message: 'Four names at most, one on each line.' };
    if (names.concat(str(i.tell)).some((n) => n.length > 80)) return { ok: false, message: 'Keep each name under 80 letters.' };
    return { ok: true, ask: askOf({ glLimitCents: c, named: names, waiver: i.waiver === true, workersComp: i.workersComp === true, tell: i.tell }) };
  }

  const api = { FLAG, FIELDS, parseLimit, askOf, asks, gapsOf, chipOf, lineOf, cleanSub, cleanAsk, money };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  if (!root || root.NBDSubCoverage) return;

  // ── screen ────────────────────────────────────────────────────────────
  const w = root, WRITE = ['', 'company_admin'];
  let ask = askOf(null), state = 'idle', loading = null; // idle | ready | failed
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const on = () => !!(w.NBDFlags && typeof w.NBDFlags.enabled === 'function' && w.NBDFlags.enabled(FLAG));
  const claims = () => w._userClaims || {}, uid = () => (w._user && w._user.uid) || null;
  const tenant = () => claims().companyId || uid();
  // Same people as js/sub-paperwork.js: a platform admin only on their OWN tenant, where they are the owner.
  const canWrite = () => !!uid() && (WRITE.indexOf(claims().role || '') !== -1 || (claims().role === 'admin' && tenant() === uid()));
  const ref = () => w.doc(w.db, 'companies', tenant(), 'settings', 'subCoverage');
  const todayYmd = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const el = (id) => w.document.getElementById(id);

  /** Reads what the company asks for, once. A failed read warns nothing and says so on the paperwork screen. */
  function load(force) {
    if (!on() || !tenant() || !w.db || !w.getDoc) return Promise.resolve(ask);
    if (loading && !force) return loading;
    loading = w.getDoc(ref()).then((s) => { ask = askOf(s && s.exists() ? s.data() : null); state = 'ready'; }, (e) => { console.warn('[sub-coverage] not loaded', e && e.code); state = 'failed'; loading = null; })
      .then(() => { w.dispatchEvent(new CustomEvent('nbd:subs-changed')); return ask; });
    return loading;
  }

  // Production's own warnings, with ours after them. Its rules file owns the certificate date and double-booking.
  function hookProduction() {
    const P = w.NBDProductionLogic;
    if (!P || P.__subCoverage) return;
    P.__subCoverage = true;
    const warnings = P.subWarnings, strip = P.stripSteps;
    P.subWarnings = function (sub, range, leads, leadId, today) {
      return warnings.apply(this, arguments).concat(on() ? gapsOf(sub, ask, (range && range.start) || today).map((g) => '⚠ ' + g.text) : []);
    };
    P.stripSteps = function (lead, orders, sub, today) {
      const steps = strip.apply(this, arguments), r = P.jobRange(lead || {});
      const line = on() && sub ? lineOf(gapsOf(sub, ask, (r && r.start) || today)) : '';
      if (line) steps.forEach((s) => { if (s.key === 'sub') s.warn = s.warn ? s.warn + ' ' + line : line; });
      return steps;
    };
  }

  // ── pieces the Sub paperwork screen draws (its own classes, spw-*) ────
  const field = (label, inner, hint) => '<label class="spw-field"><span class="spw-lab">' + label + '</span>' + inner + '</label>' + (hint ? '<p class="spw-hint">' + hint + '</p>' : '');
  const check = (attr, label, yes, ro) => '<label class="spw-check"><input type="checkbox" ' + attr + (yes ? ' checked' : '') + ro + '> ' + label + '</label>';
  const amount = (c) => (cents(c) === null ? '' : Math.round(c / 100).toLocaleString('en-US'));

  /** The coverage part of one sub's form. '' when nothing is asked. */
  function subFormHtml(sub, readOnly) {
    if (!on() || !asks(ask)) return '';
    const ro = readOnly ? ' disabled' : '', s = sub || {}, got = Array.isArray(s.coverageNamed) ? s.coverageNamed : [], gaps = gapsOf(s, ask, todayYmd());
    return '<div class="spw-sec" id="scvForm"><div class="spw-lab">What you ask subs to carry</div>' +
      (gaps.length ? '<ul class="scv-gaps">' + gaps.map((g) => '<li>' + esc(g.text) + '</li>').join('') + '</ul>' : '<div class="spw-chips"><span class="spw-chip spw-ok">Meets what you ask</span></div>') +
      (ask.glLimitCents ? field('Liability limit, each occurrence', '<input class="spw-in" id="scvLimit" inputmode="decimal" autocomplete="off" maxlength="16" value="' + esc(amount(s.glLimitCents)) + '"' + ro + '>', 'You ask for ' + money(ask.glLimitCents) + '. It is on the certificate as "Each occurrence".') : '') +
      ask.named.map((n) => check('data-scv-named="' + esc(n) + '"', esc(n) + ' is an additional insured, with the endorsement in hand', got.some((g) => same(g, n)), ro)).join('') +
      (ask.waiver ? check('id="scvWaiver"', 'Waiver of subrogation is on the policy', s.coverageWaiver === true, ro) : '') +
      (ask.tell ? field('Told ' + esc(ask.tell) + ' about this coverage on', '<input class="spw-in" type="date" id="scvTold" value="' + esc(isDay(s.coverageToldOn) ? s.coverageToldOn : '') + '"' + ro + '>', 'You tell them yourself. NBD Pro sends nothing.') : '') + '</div>';
  }
  /** What the form holds, checked. {} when the part is not on the screen, so a save never wipes a field. */
  function readSubForm() {
    if (!on() || !el('scvForm')) return { ok: true, fields: {} };
    return cleanSub({ limit: el('scvLimit') && el('scvLimit').value, waiver: !!(el('scvWaiver') && el('scvWaiver').checked), toldOn: el('scvTold') && el('scvTold').value,
      named: Array.from(w.document.querySelectorAll('[data-scv-named]')).filter((x) => x.checked).map((x) => x.getAttribute('data-scv-named')) }, ask);
  }

  let open = false, said = '', busy = false;
  /** The company's own list, under the subs. */
  function askHtml() {
    if (!on()) return '';
    if (state === 'failed') return '<div class="spw-warn" role="alert">Could not load what you ask subs to carry, so nothing is checked against it. <button type="button" class="spw-btn" data-scv-act="retry">Try again</button></div>';
    if (state !== 'ready') return '';
    const list = [];
    if (ask.glLimitCents) list.push(money(ask.glLimitCents) + ' liability, each occurrence');
    if (ask.workersComp) list.push("Workers' comp, no exemptions");
    ask.named.forEach((n) => list.push(esc(n) + ' as additional insured'));
    if (ask.waiver) list.push('Waiver of subrogation');
    if (ask.tell) list.push('Tell ' + esc(ask.tell) + ' before a sub starts');
    const head = '<div class="spw-sec" id="scvAsk"><div class="spw-lab">What you ask subs to carry</div>';
    if (!open || !canWrite()) {
      return head + (list.length ? '<ul class="scv-list"><li>' + list.join('</li><li>') + '</li></ul>' : '<div class="spw-sub">Nothing set, so no sub is checked. If a program or your insurer asks for a limit or a name on the policy, put it here.</div>') +
        (said ? '<div class="spw-sub" role="status">' + esc(said) + '</div>' : '') + (canWrite() ? '<button type="button" class="spw-btn" data-scv-act="edit">' + (list.length ? 'Change' : 'Set it up') + '</button>' : '') + '</div>';
    }
    return head + '<p class="spw-hint">Copy these from the agreement that asks for them. A sub who falls short gets a warning on the job. These coverage checks only warn. Ended insurance is stopped separately. Nobody is messaged.</p>' +
      field('Liability limit, each occurrence', '<input class="spw-in" id="scvAskLimit" inputmode="decimal" autocomplete="off" maxlength="16" value="' + esc(amount(ask.glLimitCents)) + '">') +
      field('Who must be named on the policy, one on each line', '<textarea class="spw-in spw-ta" id="scvAskNamed" rows="3" maxlength="330">' + esc(ask.named.join('\n')) + '</textarea>') +
      check('id="scvAskWaiver"', 'Ask for a waiver of subrogation', ask.waiver, '') + check('id="scvAskWc"', "Ask every sub for workers' comp, exempt or not", ask.workersComp, '') +
      field('Who you must tell before a sub starts', '<input class="spw-in" id="scvAskTell" maxlength="80" autocomplete="off" value="' + esc(ask.tell) + '">') +
      '<div class="spw-err" id="scvErr" role="alert">' + esc(said) + '</div><div class="spw-row"><button type="button" class="spw-btn spw-primary" data-scv-act="save"' + (busy ? ' disabled' : '') + '>Save</button><button type="button" class="spw-btn" data-scv-act="cancel">Cancel</button></div></div>';
  }
  function redraw() { const box = el('scvAsk'); if (box) box.outerHTML = askHtml(); }

  async function saveAsk() {
    if (busy || !canWrite()) return;
    const c = cleanAsk({ limit: el('scvAskLimit').value, named: el('scvAskNamed').value, waiver: el('scvAskWaiver').checked, workersComp: el('scvAskWc').checked, tell: el('scvAskTell').value });
    if (!c.ok) { el('scvErr').textContent = c.message; return; }
    busy = true;
    try {
      await w.setDoc(ref(), Object.assign({}, c.ask, { updatedAt: w.serverTimestamp(), updatedBy: uid() }));
      ask = c.ask; open = false; said = 'Saved.'; busy = false;
      w.dispatchEvent(new CustomEvent('nbd:subs-changed'));
      if (w.NBDSubPaperwork && w.NBDSubPaperwork.refresh) w.NBDSubPaperwork.refresh(); else redraw();
      said = '';
    } catch (e) {
      console.warn('[sub-coverage] save failed', e && e.code);
      busy = false; el('scvErr').textContent = 'Could not save. Nothing was changed.';
    }
  }
  w.document.addEventListener('click', (ev) => {
    const b = ev.target && ev.target.closest ? ev.target.closest('[data-scv-act]') : null;
    if (!b || !on()) return;
    const a = b.getAttribute('data-scv-act');
    if (a === 'edit' || a === 'cancel') { open = a === 'edit'; said = ''; redraw(); if (open && el('scvAskLimit')) el('scvAskLimit').focus(); }
    else if (a === 'save') saveAsk();
    else if (a === 'retry') load(true).then(() => { if (w.NBDSubPaperwork && w.NBDSubPaperwork.refresh) w.NBDSubPaperwork.refresh(); });
  });

  w.NBDSubCoverage = Object.assign(api, { load, subFormHtml, readSubForm, askHtml, chip: (sub, today) => (on() ? chipOf(sub, ask, today) : null), gaps: (sub, today) => (on() ? gapsOf(sub, ask, today) : []) });
  hookProduction();
  load();
})(typeof window !== 'undefined' ? window : null);
