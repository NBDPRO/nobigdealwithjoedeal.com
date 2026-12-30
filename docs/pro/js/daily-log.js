/**
 * daily-log.js: the dated daily log on a job, on the customer page under Production (flag dailyLog, off unless it is
 * switched on; plan item 4.14b, 2026-12-29).
 *
 * Work done, needed tomorrow, blockers, how many worked, the weather and photos. Type it, or tap Talk: the clip goes
 * through the voice memo transcription (js/voice-memo.js, English or Spanish), and the server's own prompt
 * (functions/ai-prompts.js 'daily-log', through claudeProxy's gate and daily budget) sorts the words into the boxes.
 * The person reads and edits, then saves. The words as spoken are kept beside the log.
 *
 * The transcript is untrusted text: the server fences it, everything here is shown as text, and checkFill() blanks any
 * box holding a number, day or promise that is not in the words that were spoken. Nothing goes to the homeowner.
 *
 * Saved: leads/{id}/dailyLogs/{logId}. With no signal the write waits in the phone's own queue, as a note does; a save
 * that is refused leaves the form open with every word in it.
 *
 * Loaded by production.js only with the flag on. The top half is pure: tests/daily-log-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  const BOXES = [['done', 'Work done today'], ['tomorrow', 'Needed tomorrow'], ['blockers', 'Blockers']];
  const MAX = { box: 4000, transcript: 6000, weather: 200, photos: 20 };
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const plain = (v) => str(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  // ── what was really said ──────────────────────────────────────────────
  const NUM = {};
  ['zero|cero', 'one|uno|una|un|first|primer|primero|primera', 'two|dos|couple|pair|par|second|segundo|segunda', 'three|tres|third|tercer|tercero|tercera', 'four|cuatro', 'five|cinco', 'six|seis', 'seven|siete', 'eight|ocho', 'nine|nueve', 'ten|diez', 'eleven|once',
    'twelve|doce|dozen|docena', 'thirteen|trece', 'fourteen|catorce', 'fifteen|quince', 'sixteen|dieciseis', 'seventeen|diecisiete', 'eighteen|dieciocho', 'nineteen|diecinueve', 'twenty|veinte',
    'veintiuno|veintiun', 'veintidos', 'veintitres', 'veinticuatro', 'veinticinco', 'veintiseis', 'veintisiete', 'veintiocho', 'veintinueve'].forEach((w, i) => w.split('|').forEach((x) => { NUM[x] = i; }));
  ['thirty|treinta', 'forty|cuarenta', 'fifty|cincuenta', 'sixty|sesenta', 'seventy|setenta', 'eighty|ochenta', 'ninety|noventa', 'hundred|cien|ciento'].forEach((w, i) => w.split('|').forEach((x) => { NUM[x] = 30 + i * 10; }));
  NUM.thousand = NUM.mil = 1000;
  // Same day or month in both languages. "march" and "may" are left out: they are everyday words too.
  const DAYS = ['monday|lunes', 'tuesday|martes', 'wednesday|miercoles', 'thursday|jueves', 'friday|viernes', 'saturday|sabado', 'sunday|domingo', 'january|enero', 'february|febrero', 'april|abril', 'june|junio',
    'july|julio', 'august|agosto', 'september|septiembre', 'october|octubre', 'november|noviembre', 'december|diciembre', 'next week|proxima semana|semana que viene|semana proxima|siguiente semana', 'next month|proximo mes|mes que viene',
    'tonight|esta noche', 'promis|promet|promes', 'guarant|garant', 'warrant'].map((x) => new RegExp('\\b(' + x + ')'));

  /** The numbers in a text. → { whole: Set (as written), all: Set (with the parts of "twenty five") } */
  function numbersIn(text) {
    const whole = new Set(), all = new Set();
    const t = plain(text).replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+(?:\.\d+)?|[a-z]+/g) || [];
    for (let i = 0; i < t.length; i++) {
      let v = /^\d/.test(t[i]) ? Number(t[i]) : Object.prototype.hasOwnProperty.call(NUM, t[i]) ? NUM[t[i]] : null;
      if (v === null) continue;
      all.add(v);
      const digit = /^\d/.test(t[i]);
      if (!digit) {
        let j = i + 1;
        if (t[j] === 'y' || t[j] === 'and') j++;
        const next = NUM[t[j]];
        if (v < 100 && NUM[t[i + 1]] >= 100) { v *= NUM[t[i + 1]]; i++; }
        else if (v >= 20 && next > 0 && next < (v >= 100 ? 100 : 10)) { v += next; all.add(next); i = j; }
      }
      all.add(v);
      // "one of the pipes", "un poco": a word, not a count.
      if (digit || v !== 1) whole.add(v);
    }
    return { whole, all };
  }

  /** Is everything this text states as a number, day or promise in what was spoken? */
  function backed(text, transcript) {
    const said = numbersIn(transcript).all, heard = plain(transcript), t = plain(text);
    return [...numbersIn(text).whole].every((n) => said.has(n)) && DAYS.every((re) => !re.test(t) || re.test(heard));
  }

  /** The model's answer → { done, tomorrow, blockers, crew } or null when it is not the JSON that was asked for. */
  function parseFill(answer) {
    const m = /\{[\s\S]*\}/.exec(String(answer || ''));
    let o = null;
    try { o = m && JSON.parse(m[0]); } catch (_) { return null; }
    if (!o || typeof o !== 'object') return null;
    const out = {};
    BOXES.forEach(([k]) => { out[k] = typeof o[k] === 'string' ? o[k].trim().slice(0, MAX.box) : ''; });
    out.crew = Number.isInteger(o.crew) && o.crew > 0 && o.crew < 100 ? o.crew : null;
    return out;
  }

  /** The fill with anything nobody said taken out. → { fill, blanked: [label] } */
  function checkFill(fill, transcript) {
    const out = Object.assign({}, fill), blanked = [];
    BOXES.forEach(([k, label]) => { if (out[k] && !backed(out[k], transcript)) { out[k] = ''; blanked.push(label); } });
    if (out.crew !== null && !numbersIn(transcript).all.has(out.crew)) { out.crew = null; blanked.push('People working'); }
    return { fill: out, blanked };
  }

  /** The fill into the form. A box someone typed in is theirs: it is kept. last = what the last fill put there. → { form, kept: [label] } */
  function mergeFill(form, last, fill) {
    const out = Object.assign({}, form), kept = [], was = last || {};
    BOXES.concat([['crew', 'People working']]).forEach(([k, label]) => {
      const v = fill[k] === null ? '' : String(fill[k]);
      if (str(form[k]) && str(form[k]) !== str(was[k])) { if (v && v !== str(form[k])) kept.push(label); } else if (v) out[k] = v;
    });
    return { form: out, kept };
  }

  /** The form → the saved fields, or { ok: false, message }. */
  function clean(form, jobId) {
    const f = form || {}, crew = str(f.crew);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str(f.day))) return { ok: false, message: 'Pick the day.' };
    if (crew && !/^\d{1,2}$/.test(crew)) return { ok: false, message: 'People working is a whole number.' };
    const log = { jobId: /^[A-Za-z0-9_-]{1,40}$/.test(str(jobId)) ? str(jobId) : 'j1', day: str(f.day), crew: crew ? Number(crew) : null, weather: str(f.weather).slice(0, MAX.weather), transcript: str(f.transcript).slice(0, MAX.transcript), photoIds: (f.photoIds || []).slice(0, MAX.photos) };
    BOXES.forEach(([k]) => { log[k] = str(f[k]).slice(0, MAX.box); });
    if (!log.done && !log.tomorrow && !log.blockers && !log.transcript && !log.photoIds.length) return { ok: false, message: 'Write something first, or tap Talk.' };
    return { ok: true, log };
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dayText = (ymd) => { const [y, m, d] = str(ymd).split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); };
  const spoken = (t) => (t ? '<details class="dl-said"><summary>The words as spoken</summary><p>' + esc(t) + '</p></details>' : '');

  /** One saved log. */
  function logHtml(l, canEdit) {
    const bits = [l.crew ? l.crew + (l.crew === 1 ? ' person' : ' people') + ' working' : '', str(l.weather), (l.photoIds || []).length ? l.photoIds.length + ' photo' + (l.photoIds.length === 1 ? '' : 's') : '', str(l.by)].filter(Boolean);
    return '<div class="dl-log" data-dl-log="' + esc(l.id) + '"><div class="dl-top"><b>' + esc(dayText(l.day)) + '</b>' + (canEdit ? '<button type="button" class="btn btn-ghost pr-small" data-dl-act="edit">Edit</button>' : '') + '</div>'
      + (bits.length ? '<div class="pr-muted">' + esc(bits.join(' · ')) + '</div>' : '')
      + BOXES.map(([k, label]) => (str(l[k]) ? '<div class="dl-part"><span class="pr-muted">' + label + '</span><p>' + esc(l[k]) + '</p></div>' : '')).join('') + spoken(str(l.transcript)) + '</div>';
  }

  /** The form. s: { form, talking: ''|'rec'|'work', busy, said, editing } */
  function formHtml(s) {
    const f = s.form, off = s.busy || s.talking ? ' disabled' : '';
    const talk = s.talking === 'rec' ? 'Stop and fill the boxes' : s.talking === 'work' ? 'Working on it…' : f.transcript ? 'Talk again' : '🎙 Talk';
    return '<div class="dl-form"><div class="pr-edit"><label class="pr-field">Day<input type="date" id="dlDay" value="' + esc(f.day) + '"></label>'
      + '<button type="button" class="btn btn-orange pr-save" data-dl-act="talk"' + (s.busy || s.talking === 'work' ? ' disabled' : '') + '>' + talk + '</button></div>'
      + '<div class="pr-muted">Up to a minute, in English or Spanish: what got done, what is needed tomorrow, what is in the way. Read what it wrote before you save.</div>'
      + BOXES.map(([k, label]) => '<label class="pr-field dl-wide">' + label + '<textarea id="dl_' + k + '" rows="3" maxlength="' + MAX.box + '">' + esc(f[k]) + '</textarea></label>').join('')
      + '<div class="pr-edit"><label class="pr-field">People working<input type="text" inputmode="numeric" id="dlCrew" maxlength="2" value="' + esc(f.crew) + '"></label>'
      + '<label class="pr-field">Weather<input type="text" id="dlWeather" maxlength="' + MAX.weather + '" value="' + esc(f.weather) + '"></label></div>'
      + '<div class="pr-row"><label class="btn btn-ghost pr-small dl-file">Add photos' + (f.photoIds.length ? ' (' + f.photoIds.length + ' added)' : '') + '<input type="file" accept="image/*" multiple id="dlFiles"' + off + '></label></div>'
      + spoken(f.transcript)
      + '<div class="pr-row"><button type="button" class="btn btn-orange pr-save" data-dl-act="save"' + off + '>Save the log</button><button type="button" class="btn btn-ghost pr-small" data-dl-act="cancel"' + off + '>Cancel</button></div></div>';
  }

  const api = { BOXES, numbersIn, backed, parseFill, checkFill, mergeFill, clean, logHtml, formHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;

  // ═══ the screen ══════════════════════════════════════════════════════
  const doc = root.document, $ = (id) => doc.getElementById(id);
  const cp = () => (root.NBDProduction && root.NBDProduction._state) || {};
  const on = () => !!(root.NBDFlags && root.NBDFlags.enabled('dailyLog'));
  const canWrite = () => (root._userClaims || {}).role !== 'viewer';
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const jobOf = () => str(root._focusJobId) || str((cp().lead || {}).activeJobId) || 'j1';
  const col = (lead) => root.collection(root.db, 'leads', lead, 'dailyLogs');
  const blank = () => ({ day: ymd(new Date()), done: '', tomorrow: '', blockers: '', crew: '', weather: '', transcript: '', photoIds: [] });
  const S = { lead: '', logs: null, all: false, form: null, id: '', editing: false, last: null, talking: '', busy: false, said: '' };

  /** What is in the boxes right now, so a repaint never loses a word. */
  function keep() {
    if (!S.form || !$('dlDay')) return;
    S.form.day = $('dlDay').value; S.form.crew = $('dlCrew').value; S.form.weather = $('dlWeather').value;
    BOXES.forEach(([k]) => { S.form[k] = $('dl_' + k).value; });
  }

  function paint() {
    const host = $('productionPanel');
    let el = $('dailyLog');
    if (!host || !host.parentNode) return;
    if (!el) { el = doc.createElement('div'); el.className = 'panel pr-needs'; el.id = 'dailyLog'; host.parentNode.insertBefore(el, host.nextSibling); }
    el.hidden = false;
    const logs = (S.logs || []).filter((l) => (l.jobId || 'j1') === jobOf()), show = S.all ? logs : logs.slice(0, 5);
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">Daily log</div>' + (canWrite() && !S.form ? '<button type="button" class="btn btn-ghost pr-small" data-dl-act="new">Add today’s log</button>' : '') + '</div>'
      + (S.form ? formHtml(S) : '') + '<div class="pr-msg" role="status">' + esc(S.said) + '</div>'
      + (S.logs === null ? '<div class="pr-muted">Loading…</div>' : !logs.length ? '<div class="pr-muted">No daily logs yet. Only your team sees these.</div>' : show.map((l) => logHtml(l, canWrite() && !S.form)).join(''))
      + (logs.length > show.length ? '<button type="button" class="btn btn-ghost pr-small" data-dl-act="all">Show all ' + logs.length + '</button>' : '');
  }
  const repaint = () => { keep(); paint(); };

  /** From production.js, each time the page's lead is (re)read. An open form is left exactly as it is. */
  function render() {
    const c = cp();
    if (!on() || !c.leadId) { const el = $('dailyLog'); if (el) el.hidden = true; return; }
    if (S.lead !== c.leadId) { Object.assign(S, { lead: c.leadId, logs: null, all: false, form: null, id: '', editing: false, last: null, talking: '', busy: false, said: '' }); load(); }
    if (!S.form) paint();
  }

  async function load() {
    const lead = S.lead;
    try {
      const snap = await root.getDocs(root.query(col(lead), root.orderBy('day', 'desc'), root.limit(60)));
      if (S.lead !== lead) return;
      S.logs = snap.docs.map((d) => Object.assign({}, d.data(), { id: d.id }));
    } catch (e) {
      if (S.lead !== lead) return;
      console.warn('[daily-log] not loaded', e && e.code);
      S.logs = S.logs || []; S.said = 'The earlier logs did not load. You can still add one.';
    }
    repaint();
  }

  /** Today's forecast for this job, from the weather Production already reads (owner only). Never over what was typed. */
  async function fillWeather() {
    const P = root.NBDProduction, lead = S.lead, id = S.id;
    if (!P || typeof P.loadWeather !== 'function') return;
    const by = await Promise.resolve(P.loadWeather()).catch(() => null), w = by && by[lead] && by[lead][ymd(new Date())];
    keep();
    if (S.lead !== lead || S.id !== id || !S.form || S.form.weather || S.form.day !== ymd(new Date()) || !w || !w.label) return;
    S.form.weather = str(w.label) + ' (forecast)';
    if ($('dlWeather')) $('dlWeather').value = S.form.weather;
  }

  function open(log) {
    S.editing = !!log; S.last = null; S.said = '';
    S.id = log ? log.id : ymd(new Date()) + '_' + Math.random().toString(36).slice(2, 10);   // one id for the form, so a second tap never makes a second log
    S.form = Object.assign(blank(), log ? Object.assign({}, log, { crew: log.crew == null ? '' : String(log.crew), photoIds: (log.photoIds || []).slice() }) : {});
    paint();
    if (!log) fillWeather();
  }

  async function talk() {
    const V = () => root.NBDVoiceMemo;
    if (S.talking === 'rec') { S.talking = 'work'; repaint(); V().stopNow(); return; }
    if (S.talking || S.busy || !S.form) return;
    const id = S.id, here = () => S.id === id && !!S.form;
    S.talking = 'work'; S.said = ''; repaint();
    try {
      if (!V()) await root.ScriptLoader.load('/pro/js/voice-memo.js?v=2');
      if (!V() || !V().isSupported()) { S.said = 'This browser cannot record. Type the log instead.'; return; }
      S.talking = 'rec'; repaint();
      // No customer id: the words come back here and are filed nowhere until this log is saved.
      const r = await V().recordForLead(null, { language: 'auto', saved: 'Got it. Sorting it into the boxes.' });
      if (!here()) return;
      if (!r || !r.ok) { S.said = 'Nothing was recorded. Try again, or type the log.'; return; }
      keep();
      S.talking = 'work';
      S.form.transcript = (S.form.transcript ? S.form.transcript + '\n' : '') + str(r.transcript);
      S.form.transcript = S.form.transcript.slice(0, MAX.transcript);
      paint();
      await fill(here);
    } finally { if (here()) { S.talking = ''; repaint(); } }
  }

  async function fill(here) {
    const words = S.form.transcript;
    let got = null;
    try {
      const res = await root.callClaude({ promptId: 'daily-log', variables: { transcript: words }, messages: [{ role: 'user', content: 'Sort the update into the boxes.' }], max_tokens: 900, temperature: 0, feature: 'daily-log', leadId: S.lead });
      got = parseFill(res && res.content && res.content[0] && res.content[0].text);
    } catch (e) { console.warn('[daily-log] not sorted', e && e.message); }
    if (!here()) return;
    keep();
    if (!got) { S.said = 'The boxes were not filled in this time. Your words are below: copy what you need, or save them as they are.'; return; }
    const c = checkFill(got, words), m = mergeFill(S.form, S.last, c.fill);
    S.form = m.form; S.last = c.fill;
    S.said = [c.blanked.length ? 'Left blank: ' + c.blanked.join(', ') + '. The draft had a number, a day or a promise you did not say.' : '', m.kept.length ? 'Kept what you typed: ' + m.kept.join(', ') + '.' : '', 'Read it over, then save.'].filter(Boolean).join(' ');
    paint();
  }

  async function addPhotos(files) {
    if (S.busy || !S.form) return;
    const id = S.id, lead = S.lead, here = () => S.id === id && !!S.form;
    S.busy = true; S.said = 'Uploading…'; repaint();
    let missed = 0;
    try {
      const E = () => (root.PhotoEngine && !root.PhotoEngine.__nbdLazyPhotosStub ? root.PhotoEngine : null);
      if (!E() && root.ScriptLoader) await root.ScriptLoader.loadBundle('photos');
      for (const file of files.slice(0, MAX.photos - S.form.photoIds.length)) {
        try {
          const p = await E().uploadFromFile(lead, file, ['during'], 'Daily log ' + S.form.day);
          if (!p || !p.id) throw new Error('no photo id');
          if (here()) S.form.photoIds.push(p.id);
        } catch (e) { missed++; }
      }
    } catch (e) { missed = files.length; }
    if (!here()) return;
    S.busy = false;
    S.said = missed ? missed + ' photo' + (missed === 1 ? '' : 's') + ' did not upload. Save the log and add ' + (missed === 1 ? 'it' : 'them') + ' from the Photos tab when you have signal.' : 'Photos added.';
    repaint();
  }

  async function save() {
    if (S.busy || S.talking || !S.form) return;
    keep();
    const c = clean(S.form, S.editing ? S.form.jobId : jobOf());
    if (!c.ok) { S.said = c.message; repaint(); return; }
    const lead = S.lead, id = S.id, ref = root.doc(root.db, 'leads', lead, 'dailyLogs', id), u = root._user || {};
    S.busy = true; S.said = 'Saving…'; repaint();
    try {
      const { jobId, ...text } = c.log;
      const write = S.editing ? root.updateDoc(ref, Object.assign(text, { updatedAt: root.serverTimestamp() }))
        : root.setDoc(ref, Object.assign({ jobId }, text, { userId: u.uid, by: str(u.displayName || u.email).slice(0, 120), createdAt: root.serverTimestamp() }));
      const O = root.NBDOfflineSync, how = O && O.settle ? await O.settle(write) : (await write, 'synced');
      if (S.lead !== lead || S.id !== id) return;
      const old = (S.logs || []).find((l) => l.id === id) || { by: str(u.displayName || u.email) };
      S.logs = [Object.assign({}, old, c.log, { id })].concat((S.logs || []).filter((l) => l.id !== id)).sort((a, b) => str(b.day).localeCompare(str(a.day)));
      S.form = null; S.id = ''; S.busy = false;
      S.said = how === 'queued' ? 'Saved on this phone. It syncs when you have signal.' : 'Saved.';
      paint();
    } catch (e) {
      console.warn('[daily-log] save refused', e && e.code);
      if (S.lead !== lead || S.id !== id) return;
      S.busy = false; S.said = 'Not saved. Everything you wrote is still here: try again.';
      repaint();
    }
  }

  doc.addEventListener('click', async (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-dl-act]');
    if (!t || !t.closest('#dailyLog')) return;
    const act = t.getAttribute('data-dl-act');
    if (act === 'all') { S.all = true; repaint(); return; }
    if (!canWrite()) return;
    if (act === 'new') open(null);
    else if (act === 'edit') { const l = (S.logs || []).find((x) => x.id === t.closest('[data-dl-log]').getAttribute('data-dl-log')); if (l) open(l); }
    else if (act === 'talk') talk();
    else if (act === 'save') save();
    else if (act === 'cancel') {
      keep();
      const ask = root.nbdConfirm || ((m) => root.confirm(m));
      if (BOXES.some(([k]) => str(S.form[k])) && !(await ask('Close without saving? What you wrote here is lost.'))) return;
      S.form = null; S.id = ''; S.said = ''; paint();
    }
  });
  doc.addEventListener('change', (ev) => { const t = ev.target; if (t && t.id === 'dlFiles' && t.files && t.files.length) addPhotos(Array.from(t.files)); });
  root.addEventListener('beforeunload', (ev) => { if (!S.form) return; keep(); if (BOXES.some(([k]) => str(S.form[k]))) { ev.preventDefault(); ev.returnValue = ''; } });

  root.NBDDailyLog = Object.assign({ render, _s: S }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('/pro/css/daily-log.css?v=1');
})(typeof window !== 'undefined' ? window : null);
