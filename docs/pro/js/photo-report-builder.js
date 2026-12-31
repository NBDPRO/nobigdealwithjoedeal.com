/**
 * photo-report-builder.js: the newer parts of a photo report (flag photoReportBuilder, off; plan item 4.5, 2026-12-29):
 * saved setups, before and after pairs the rep picks, three switches for what each photo tells, and the photo list a
 * shared link opens. photo-report.js still builds the report and customer-photo-report-picker.js is still the screen;
 * both load this file only while the flag is on, and without it (or with the flag off) a report is what it was.
 * The server half is functions/photo-report-gallery.js, which checks all of this again.
 *
 * The three switches: location (where on the house), direction (which way the camera faced, on photos that recorded
 * it) and date and time. On for an insurance report, off for a homeowner report. Off means the fact leaves the photo
 * record before anything is drawn, so it is not in the page, the PDF or the shared list. GPS coordinates never print.
 *
 * A saved setup is one doc, companies/{companyId}/docFormats/photo-report-{id}: kind 'template', category
 * 'photoReport', one block. firestore.rules already let the owner, a company_admin and a manager write there and
 * everyone at the company read. It keeps the title, the sections, the layout and the switches, never a customer's
 * words or photos. Nothing is deleted: "Take off the list" archives the doc.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root && root.document && !root.NBDReportBuilder) root.NBDReportBuilder = api;
})(typeof window !== 'undefined' ? window : null, function (W) {
  'use strict';
  const FLAG = 'photoReportBuilder', CATEGORY = 'photoReport', MAX_PAIRS = 12, MAX_TITLE = 120, MAX_SETUPS = 40;
  const on = () => !!(W && W.NBDFlags && W.NBDFlags.enabled(FLAG));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof W.showToast === 'function') W.showToast(m, k); };
  const line = (v, max) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max || 400);
  const modeOf = (m) => (m === 'adjuster' ? 'adjuster' : 'homeowner');

  // ── what each photo tells ────────────────────────────────────────────
  const SWITCHES = [['showLocation', 'Location', 'Where on the house'], ['showDirection', 'Direction', 'Which way the camera faced, on photos that recorded it'], ['showDate', 'Date and time', 'When it was taken']];
  /** On for insurance, off for a homeowner. A value the rep set wins. */
  function defaults(mode) { const yes = modeOf(mode) === 'adjuster'; return { showLocation: yes, showDirection: yes, showDate: yes }; }
  /** The switches as the server reads them. Only an exact true is on. */
  const details = (O) => ({ location: (O || {}).showLocation === true, direction: (O || {}).showDirection === true, dateTime: (O || {}).showDate === true });

  // ── words: the claim filter, and two more (the same two are in photo-report-gallery.js) ──
  const NEVER_MATCHING = /\b(?:mis-?|un)?match(?:es|ed|ing)?\b/i, NEVER_INSPECTION = /\b(?:re-?)?inspect(?:s|ed|ing|ions?|ors?)?\b/i;
  const claimFilter = () => (W && W.NBDClaimWording) || null;
  /** No filter loaded = no words, so nothing unchecked prints. */
  function words(text, mode) {
    const CW = claimFilter();
    if (!CW) return '';
    const t = CW.cleanText(typeof text === 'string' ? text : ''), bad = (s) => NEVER_MATCHING.test(s) || (modeOf(mode) !== 'adjuster' && NEVER_INSPECTION.test(s));
    if (!bad(t)) return t;
    return t.match(/[^.!?\n]*(?:[.!?]+|\n|$)\s*/g).filter((s) => !bad(s)).join('').trim();
  }
  /** What the rep typed that will not print: [] when it all prints. */
  const leftOut = (texts, mode) => texts.filter((t) => typeof t === 'string' && t.trim() && words(t, mode).trim() !== t.trim());

  // ── photos ───────────────────────────────────────────────────────────
  const isStripped = (u) => /^https:\/\//i.test(String(u || '')) && /(?:\/|%2F)_variants(?:\/|%2F)/i.test(u);
  /** The copy a report may print: one the image pipeline made. Never the file the phone uploaded. '' = none yet. */
  const strippedUrl = (p) => [p && p.urls && p.urls.full, p && p.urls && p.urls.med].find(isStripped) || '';
  const POINTS = ['North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest'];
  /** 'Northeast' from the compass bearing the phone wrote with the photo, or ''. */
  function direction(p) {
    const h = p && p.exif ? p.exif.heading : null;
    return typeof h === 'number' && isFinite(h) ? POINTS[Math.round((((h % 360) + 360) % 360) / 45) % 8] : '';
  }
  /** 'Aug 14, 2026, 3:42 PM', or 'Uploaded Aug 14, 2026' when only the upload is known. label and ms come from photo-report.js. */
  function when(label, ms) {
    return label && ms && !/^Uploaded/.test(label) ? label + ', ' + new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : label;
  }
  const PLACE = ['location', 'inferredLocation', 'geoLocation', 'lat', 'lng', 'latitude', 'longitude', 'onSite'];
  const TIME = ['takenAt', 'capturedAt', 'deviceCapturedAt', 'date', 'createdAt', 'uploadedAt', 'updatedAt'];
  /**
   * The photo as this report may know it: a copy with every switched-off fact gone, its image the stripped copy, and
   * `_told`, the facts that do print. read: { label(p), ms(p) } from photo-report.js.
   */
  function only(p, O, read) {
    const d = details(O), out = Object.assign({}, p), told = {};
    if (d.direction) told.direction = direction(p);
    if (d.dateTime) told.when = when(read.label(p), read.ms(p));
    // With no roof outline, the place was guessed from the bearing alone, so it is a direction.
    if (p.inferredLocation && p.inferredLocation.source === 'heading-only' && !d.direction) {
      if (out.location === p.inferredLocation.label) delete out.location;
      delete out.inferredLocation;
    }
    if (!d.location) PLACE.forEach((k) => { delete out[k]; });
    if (!d.dateTime) TIME.forEach((k) => { delete out[k]; });
    delete out.exif;
    out.url = strippedUrl(p);
    out.urls = { full: strippedUrl(p), med: isStripped((p.urls || {}).med) ? p.urls.med : strippedUrl(p), thumb: isStripped((p.urls || {}).thumb) ? p.urls.thumb : strippedUrl(p) };
    delete out.originalUrl; delete out.originalStoragePath;
    out._told = told;
    return out;
  }

  /** The rep's pairs as the report draws them, or null when none was picked (photo-report.js then pairs by itself). */
  function pairs(picked, photos, mode) {
    const by = new Map((photos || []).map((p) => [p.id, p]));
    const rows = (Array.isArray(picked) ? picked : []).slice(0, MAX_PAIRS).map((x) => ({ b: by.get(x && x.before), a: by.get(x && x.after), caption: words(line(x && x.caption, 300), mode) }))
      .filter((x) => x.b && x.a && x.b !== x.a && strippedUrl(x.b) && strippedUrl(x.a));
    return rows.length ? rows.map((x) => ({ location: '', caption: x.caption, before: { url: strippedUrl(x.b), id: x.b.id }, after: { url: strippedUrl(x.a), id: x.a.id } })) : null;
  }

  /** photo-report.js's own pairs, by where or what they show: the label goes with the location switch, the ids are for the shared page. */
  function autoPairs(made, photos, O) {
    const by = new Map((photos || []).map((p) => [strippedUrl(p), p.id])), side = (s) => ({ url: s.url, id: by.get(s.url) });
    return made.filter((x) => isStripped(x.before.url) && isStripped(x.after.url)).map((x) => ({ location: details(O).location ? x.location : '', caption: '', before: side(x.before), after: side(x.after) }));
  }

  /** The list kept with the filed report for the shared page. Facts come from the sections, so an off fact is not in it. */
  function gallery(o) {
    const O = o.options, d = details(O);
    return {
      v: 1, mode: modeOf(o.mode), details: d, title: line(o.title, MAX_TITLE),
      sections: o.sections.map((s) => ({
        title: line(s.title, MAX_TITLE), note: String(s.note || '').slice(0, 2000),
        photos: s.photos.filter((p) => p.id).map((p) => {
          const f = { id: p.id, n: p.n || 0, caption: line(p.caption), tag: [O.showDamage ? p.damageType : '', O.showSeverity ? p.severity : ''].filter(Boolean).join(' · '), scale: p.scaleNote || '' };
          if (d.location && p.location) f.location = p.location;
          if (d.direction && p.direction) f.direction = p.direction;
          if (d.dateTime && p.dateLabel) f.when = p.dateLabel;
          return f;
        }),
      })),
      pairs: (o.pairs || []).filter((p) => p.before.id && p.after.id).map((p) => ({ before: p.before.id, after: p.after.id, caption: p.caption || p.location || '' })),
    };
  }

  // ── setups ───────────────────────────────────────────────────────────
  const SECTIONS = ['before', 'during', 'after'];
  const CHOICES = { cover: ['hero', 'minimal', 'none'], density: ['comfortable', 'compact', 'evidence'], columns: [0, 1, 2, 3, 4], fit: ['cover', 'contain'], numbering: ['continuous', 'section', 'none'], signature: ['none', 'homeowner', 'adjuster', 'both'] };
  const CHECKS = ['showToc', 'showStats', 'showPairs', 'showDamage', 'showSeverity', 'showLocation', 'showDirection', 'showDate'];
  /** Any setup, ours or one read from the database, in a known shape. A detail switch that is not exactly true is off. */
  function cleanSetup(s) {
    const x = s && typeof s === 'object' ? s : {}, o = x.options && typeof x.options === 'object' ? x.options : {}, options = {}, titles = {};
    Object.keys(CHOICES).forEach((k) => { if (CHOICES[k].indexOf(o[k]) !== -1) options[k] = o[k]; });
    CHECKS.forEach((k) => { if (typeof o[k] === 'boolean') options[k] = o[k]; });
    ['showLocation', 'showDirection', 'showDate'].forEach((k) => { if (Object.prototype.hasOwnProperty.call(o, k)) options[k] = o[k] === true; });
    const order = (Array.isArray(x.order) ? x.order : []).filter((id, i, a) => SECTIONS.indexOf(id) !== -1 && a.indexOf(id) === i);
    SECTIONS.forEach((id) => { if (order.indexOf(id) === -1) order.push(id); const t = line((x.titles || {})[id], MAX_TITLE); if (t) titles[id] = t; });
    return { mode: modeOf(x.mode), title: line(x.title, MAX_TITLE), order, off: (Array.isArray(x.off) ? x.off : []).filter((id) => SECTIONS.indexOf(id) !== -1), titles, options };
  }
  // The names and titles are the ones reports already print (photo-report.js). Each starts from its kind's defaults.
  const BUILT_IN = [
    { id: 'story', name: 'Project story', mode: 'homeowner', title: 'The work, in pictures.' },
    { id: 'before-after', name: 'Before & After', mode: 'homeowner', title: 'Before & After', off: ['during'], options: { columns: 2 } },
    { id: 'completed', name: 'Completed project', mode: 'homeowner', title: 'Completed Project', off: ['before', 'during'], titles: { after: 'Completed Project' }, options: { showPairs: false, columns: 2 } },
    { id: 'insurance', name: 'Insurance photo report', mode: 'adjuster', title: 'Claim Photo Documentation' },
  ];

  const claims = () => W._userClaims || {}, uid = () => (W._user && W._user.uid) || '', tenant = () => String(claims().companyId || uid());
  /** The people firestore.rules docFormatWriter lets write: the solo owner, a company_admin or a manager. */
  const canEdit = () => { const r = claims().role || ''; return !!uid() && (r === 'company_admin' || r === 'manager' || (tenant() === uid() && ['viewer', 'sales_rep', 'member'].indexOf(r) === -1)); };
  const refOf = (id) => W.doc(W.db, 'companies', tenant(), 'docFormats', id);
  const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (t && t.seconds ? t.seconds * 1000 : Number(t) || 0));
  let saved = [], loaded = '', loading = null;
  /** The company's setups, by name. A read that failed is not "none": state() says so. */
  function load(force) {
    if (!on() || !uid() || !W.db || !W.getDocs) return Promise.resolve();
    if (loading && !force) return loading;
    loading = W.getDocs(W.query(W.collection(W.db, 'companies', tenant(), 'docFormats'), W.where('category', '==', CATEGORY))).then((snap) => {
      const got = [];
      snap.forEach((d) => { const v = d.data() || {}; if (v.status !== 'archived' && Array.isArray(v.blocks) && v.blocks[0]) got.push(Object.assign(cleanSetup(v.blocks[0]), { id: d.id, name: line(v.name, MAX_TITLE), updatedAt: ms(v.updatedAt) })); });
      saved = got.sort((a, b) => a.name.localeCompare(b.name)); loaded = 'ready';
    }).catch((e) => { console.warn('[photo-report-builder] setups not loaded:', e && (e.code || e.message)); if (loaded !== 'ready') loaded = 'failed'; loading = null; });
    return loading;
  }
  /** id '' = a new one. Answers the id. */
  async function save(name, setup, id) {
    if (!canEdit()) throw new Error('only the owner or a manager can save one');
    const label = line(name, MAX_TITLE), was = saved.find((s) => s.id === id);
    if (!label) throw new Error('give it a name');
    if (words(label, 'homeowner') !== label || leftOut([setup.title].concat(Object.keys(setup.titles || {}).map((k) => setup.titles[k])), setup.mode).length) throw new Error('some of its words can’t go on a report. Change them first');
    if (saved.some((s) => s.id !== id && s.name.toLowerCase() === label.toLowerCase())) throw new Error('there is already one with that name');
    if (!was && saved.length >= MAX_SETUPS) throw new Error('the list is full. Take one off first');
    const row = { v: 1, name: label, category: CATEGORY, look: {}, blocks: [Object.assign({ type: 'photoReportSetup' }, cleanSetup(setup))], status: 'active', updatedAt: W.serverTimestamp(), updatedBy: uid() };
    if (was) {
      const now = await W.getDoc(refOf(id));
      if (now.exists() && ms((now.data() || {}).updatedAt) !== was.updatedAt) { await load(true); throw new Error('someone else just changed it. Pick it again to see their version'); }
      await W.updateDoc(refOf(id), row);
    } else {
      id = 'photo-report-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      await W.setDoc(refOf(id), Object.assign(row, { kind: 'template', createdAt: W.serverTimestamp(), createdBy: uid() }));
    }
    await load(true);
    return id;
  }
  async function takeOff(id) {
    const was = saved.find((s) => s.id === id);
    if (!was || !canEdit()) return;
    const now = await W.getDoc(refOf(id));
    await W.updateDoc(refOf(id), Object.assign({}, now.data(), { status: 'archived', updatedAt: W.serverTimestamp(), updatedBy: uid() }));
    await load(true);
  }

  // ── the screen (customer-photo-report-picker.js draws the rest) ───────
  // st is the picker's own state; ours is in st.x: { setup, title, pairs, from, naming, name, busy }.
  const fresh = () => ({ setup: '', title: '', pairs: [], from: null, naming: false });
  const view = (st) => (st.x = st.x || fresh());
  const allPhotos = () => (W._allPhotos || []).filter((p) => p && p.id && p.deleted !== true && strippedUrl(p));
  const thumb = (id) => { const p = allPhotos().find((x) => x.id === id) || {}; return isStripped((p.urls || {}).thumb) ? p.urls.thumb : strippedUrl(p); };
  const btn = (act, text, x) => '<button type="button" class="btn btn-ghost prx-btn" data-prx="' + act + '"' + (x && x.id ? ' data-prx-id="' + esc(x.id) + '"' : '') + (x && x.off ? ' disabled' : '') + '>' + text + '</button>';
  function setupsHtml(st) {
    const x = view(st), opt = (s) => '<option value="' + esc(s.id) + '"' + (s.id === x.setup ? ' selected' : '') + '>' + esc(s.name) + '</option>', own = saved.some((s) => s.id === x.setup);
    return '<div class="prp-group prx"><label class="prx-l">Start from<select data-prx-in="setup"><option value="">Pick a setup</option><optgroup label="Ready made">' + BUILT_IN.map(opt).join('') + '</optgroup>'
      + (saved.length ? '<optgroup label="Your company’s">' + saved.map(opt).join('') + '</optgroup>' : '') + '</select></label>'
      + (loaded === 'failed' ? '<p class="prx-note">Your company’s setups did not load. ' + btn('reload', 'Try again') + '</p>' : '')
      + '<label class="prx-l">Report title<input type="text" data-prx-in="title" maxlength="' + MAX_TITLE + '" value="' + esc(x.title) + '" placeholder="' + esc(st.mode === 'adjuster' ? 'Documented. Defensible.' : 'The work, in pictures.') + '"></label>'
      + (!canEdit() ? '' : x.naming ? '<label class="prx-l">Name for this setup<input type="text" data-prx-in="name" maxlength="' + MAX_TITLE + '" value="' + esc(x.name) + '" autocomplete="off"></label><p class="prx-note">Saves the title, sections, layout and switches for everyone at your company. Not your notes, photos or pairs.</p><div class="prx-row">' + btn('save-new', 'Save', { off: x.busy }) + btn('name-off', 'Cancel') + '</div>'
        : '<div class="prx-row">' + btn('name', 'Save as a setup') + (own ? btn('save', 'Update this setup', { off: x.busy }) + btn('take-off', 'Take off the list', { off: x.busy }) : '') + '</div>')
      + '</div>';
  }
  function switchesHtml(st) {
    return '<div class="prp-group prx"><div class="prp-legend">On each photo</div>' + SWITCHES.map((s) => '<label class="prx-sw"><input type="checkbox" data-opt="' + s[0] + '"' + (st.options[s[0]] === true ? ' checked' : '') + '><span><b>' + s[1] + '</b><small>' + s[2] + '</small></span></label>').join('')
      + '<p class="prx-note">Off means it is not in the report, the PDF or a shared link. Your own captions print as you wrote them.</p></div>';
  }
  function pairsHtml(st) {
    const x = view(st), photos = allPhotos();
    const row = (p, i) => '<div class="prx-pair" data-prx-pair="' + i + '"><img src="' + esc(thumb(p.before)) + '" alt="Before"><img src="' + esc(thumb(p.after)) + '" alt="After"><label class="prx-l">Caption<input type="text" data-prx-in="caption" maxlength="300" value="' + esc(p.caption) + '"></label>' + btn('pair-off', 'Remove') + '</div>';
    let pick = '';
    if (x.from) {
      const step = x.from.before ? 'after' : 'before', first = photos.filter((p) => String(p.phase || '').toLowerCase().indexOf(step) !== -1), rest = photos.filter((p) => first.indexOf(p) === -1);
      pick = '<p class="prx-note"><b>Tap the ' + step + ' photo.</b></p><div class="prx-pics">' + first.concat(rest).filter((p) => p.id !== x.from.before).map((p) => '<button type="button" class="prx-pic" data-prx="pick" data-prx-id="' + esc(p.id) + '" aria-label="' + esc((p.phase || 'Photo') + (p.description ? ': ' + p.description : '')) + '"><img loading="lazy" src="' + esc(thumb(p.id)) + '" alt=""></button>').join('') + '</div><div class="prx-row">' + btn('pick-off', 'Cancel') + '</div>';
    }
    return '<div class="prp-group prx"><div class="prp-legend">Before and after</div>' + x.pairs.map(row).join('')
      + (pick || (photos.length < 2 ? '<p class="prx-note">Add at least two photos to pair them.</p>' : '<div class="prx-row">' + btn('pair', 'Pair two photos', { off: x.pairs.length >= MAX_PAIRS }) + '</div>'))
      + (x.pairs.length || pick ? '' : '<p class="prx-note">Pick none and the report pairs them itself while “Before / after pairs” is ticked.</p>') + '</div>';
  }
  /** "Use my visit notes" (photo-report-visit-notes.js), once its file is here. */
  const visits = () => (W && W.NBDReportVisitNotes) || null;
  const visitsHtml = (st) => (visits() ? visits().html(st) : '');
  /** The setup the screen shows now, in the shape that is saved. */
  const setupOf = (st) => cleanSetup({ mode: st.mode, title: view(st).title, order: st.order, off: Object.keys(st.disabled).filter((k) => st.disabled[k]), titles: st.titles, options: st.options });
  /** Put a setup on the screen. options: photo-report.js's merger, so the kind's own defaults fill the rest. */
  function apply(st, setup, options) {
    const s = cleanSetup(setup), x = view(st);
    st.mode = s.mode; st.order = s.order; st.titles = s.titles; st.disabled = {}; s.off.forEach((id) => { st.disabled[id] = true; });
    st.options = options(s.mode, s.options);
    x.title = s.title; x.setup = setup.id || '';
  }
  /** Typing. True = ours, handled. */
  function onInput(st, t) {
    const what = t.getAttribute && t.getAttribute('data-prx-in'), x = view(st);
    if (!what) return false;
    if (visits() && visits().owns(t)) { visits().onInput(st, t); return true; }
    if (what === 'title') x.title = t.value;
    else if (what === 'caption') { const i = t.closest('[data-prx-pair]').getAttribute('data-prx-pair'); if (x.pairs[i]) x.pairs[i].caption = t.value; }
    else if (what === 'name') x.name = t.value;
    return true;
  }
  /** A press, or a setup picked from the list. api: { render(), options }. True = ours, handled. */
  async function onPress(st, t, api) {
    const act = t.getAttribute('data-prx') || (t.getAttribute('data-prx-in') === 'setup' ? 'setup' : ''), id = t.getAttribute('data-prx-id'), x = view(st);
    if (visits() && visits().owns(t)) { await visits().onPress(st, t, api); return true; }
    if (!act || x.busy) return !!act;
    const run = async (work, said) => { x.busy = true; api.render(); try { await work(); toast(said, 'success'); } catch (e) { toast('Not saved: ' + ((e && e.message) || 'try again'), 'error'); } x.busy = false; };
    if (act === 'setup') { const s = BUILT_IN.concat(saved).find((v) => v.id === t.value); if (s) apply(st, s, api.options); else x.setup = ''; }
    else if (act === 'reload') await load(true);
    else if (act === 'name') { x.naming = true; x.name = ''; }
    else if (act === 'name-off') x.naming = false;
    else if (act === 'save-new') await run(async () => { x.setup = await save(x.name, setupOf(st), ''); x.naming = false; }, 'Setup saved for your company');
    else if (act === 'save') await run(() => save(saved.find((s) => s.id === x.setup).name, setupOf(st), x.setup), 'Setup updated');
    else if (act === 'take-off') {
      const ask = W.nbdConfirm || ((m) => Promise.resolve(W.confirm(m)));
      if (!(await ask('Take this setup off your company’s list?\n\nReports already made keep it.'))) return true;
      await run(async () => { await takeOff(x.setup); x.setup = ''; }, 'Taken off the list');
    }
    else if (act === 'pair') x.from = {};
    else if (act === 'pick-off') x.from = null;
    else if (act === 'pick') { if (!x.from) return true; if (!x.from.before) x.from.before = id; else { x.pairs.push({ before: x.from.before, after: id, caption: '' }); x.from = null; } }
    else if (act === 'pair-off') x.pairs.splice(Number(t.closest('[data-prx-pair]').getAttribute('data-prx-pair')), 1);
    api.render();
    return true;
  }
  /** What the picker adds to the report it asks for. */
  const build = (st) => Object.assign({ title: line(view(st).title, MAX_TITLE), pairPicks: view(st).pairs.slice() }, visits() ? { captions: visits().captions(st) } : null);

  return { FLAG, SWITCHES, BUILT_IN, NEVER_MATCHING, NEVER_INSPECTION, on, defaults, details, words, leftOut, isStripped, strippedUrl, direction, when, only, pairs, autoPairs, gallery, cleanSetup, canEdit, load, save, takeOff,
    fresh, setupsHtml, switchesHtml, pairsHtml, visitsHtml, kit: { esc, toast, btn, allPhotos, thumb }, apply, onInput, onPress, build, _state: () => ({ saved, loaded }) };
});
