/**
 * photo-report-visit-notes.js: "Use my visit notes" in the photo report screen (flag photoReportBuilder, off; plan item
 * 4.7c, 2026-12-29). Loaded by customer-photo-report-picker.js beside photo-report-builder.js, only while the flag is on.
 *
 * Where the words come from. A recorded visit (visit-recorder.js) is transcribed and its notes drafted on the server
 * (functions/visit-capture.js), which files ONE row on the customer: leads/{id}/activity/visit-{visitId}, source
 * 'visit-capture', the drafted notes joined into `summary` (visit-capture-logic.js buildAttachment). This file reads
 * those rows and nothing else until asked. The transcript stays on users/{uid}/visit_captures, which only the person who
 * recorded it can read, and is never read here. A voice memo (voice-memo.js) is a word for word transcript on the same
 * list, type 'voice_memo', so it takes a second tap. Nothing here calls a server function or AI.
 *
 * What people say on a visit is not for a report. lines() drops, and counts, every line with a phone number, an email,
 * money, a claim, health, family, neighbors, or words the report builder refuses. The same check runs again on what the
 * rep typed when they add it. It is a word list, not a judge: the rep reads each line before it goes in.
 *
 * Nothing is put in by itself: tick a line, say where it goes, read it, then add it. A photo is suggested only when the
 * line names a roof part the photo is tagged with, and only a tap uses it. What goes in is a copy of the words with no
 * tie back to the visit, so changing the notes later never changes a report.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root && root.document && !root.NBDReportVisitNotes) root.NBDReportVisitNotes = api;
})(typeof window !== 'undefined' ? window : null, function (W) {
  'use strict';
  const MAX_TEXT = 400;
  const RB = () => W.NBDReportBuilder, kit = () => RB().kit;

  // ── what never goes in a report ──────────────────────────────────────
  const CONTACT = [
    /\b\d{3}[\s).-]*\d{3}[\s.-]*\d{4}\b/, /\b\d{3}[\s.-]\d{4}\b/, /\d{7,}/,                                    // a phone or claim number
    /\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)[\s,-]+){6,}/i,                               // one said digit by digit
    /\S+@\S+/, /\bat\s+\S+\s+dot\s+(?:com|net|org|edu|gov)\b/i,
  ];
  const UNIT = '\\s*(?:square|sq|feet|foot|ft|linear|lineal|shingles?|nails?|pounds?|lbs?)\\b';
  const MONEY = [
    /[$€£]/, /\b\d+(?:\.\d+)?\s?k\b/i, new RegExp('\\b\\d{1,3}(?:,\\d{3})+\\b(?!' + UNIT + ')', 'i'), new RegExp('\\b(?:hundred|thousand|million)\\b(?!' + UNIT + ')', 'i'),
    /\b(?:dollars?|bucks?|cents?|grand|money|cash|cheques?|pay|pays|paying|payments?|payoff|payroll|paid|unpaid|afford\w*|budget\w*|pric(?:e|es|ed|ing|ey)|costs?|costly|expens\w*|cheap\w*|spend\w*|spent|loans?|mortgage\w*|financ\w*|credit|debts?|ow(?:e|es|ed|ing)|invoic\w*|deposits?|discounts?|refund\w*|income|salary|retire\w*|bank|bankrupt\w*|tax(?:es)?|foreclos\w*|liens?|bids?|quot(?:e|es|ed)|laid off|unemploy\w*|lost (?:his|her|their|the) job)\b/i,
  ];
  const PRIVATE = [
    // a claim
    /\b(?:claims?|insur\w*|adjust[eo]rs?|deductibles?|carriers?|polic(?:y|ies)|underwrit\w*|settlements?|depreciation|supplement(?:s|al)?|acv|rcv|den(?:y|ied|ial)|lawyers?|attorneys?|lawsuits?|police|arrest\w*|jail)\b/i,
    /\b(?:State Farm|Allstate|Nationwide|Liberty Mutual|USAA|Farmers|Hartford|Travelers|Geico|GEICO|Auto[- ]?Owners|American Family|Erie)\b/,
    // health
    /\b(?:health\w*|sick\w*|ill|illness\w*|diseases?|cancer|chemo\w*|surger\w*|surgical|hospital\w*|hospice|doctors?|nurses?|medic\w*|prescription\w*|diagnos\w*|disab\w*|wheelchairs?|dementia|alzheimer\w*|stroke|heart (?:attack|condition|problems?|trouble)|asthma\w*|allerg\w*|oxygen|pregnan\w*|depress(?:ed|ion)|anxi\w*|injur\w*|hurt|therap\w*|mental\w*|elderly|blood pressure|diabet\w*|passed away|died|dying|death|widow\w*|funeral|rehab)\b/i,
    // family and home life ("family room" and "kids' room" are rooms)
    /\bfamil(?:y|ies)\b(?!\s+room)|\b(?:kids?|children)\b(?!['’]?s?['’]?\s+(?:bed)?(?:room|bath))/i,
    /\b(?:husband|wife|wives|spous|boyfriend|girlfriend|fianc|divorc|custody|child\b|bab(?:y|ies)\b|toddler|teenage|mother|father|grand(?:ma|pa|son|daughter|kid|child|parent)|brother|sister|sibling|cousin|nephew|niece|in-law|marri(?:ed|age)|relatives|roommate|tenant|renter)\w*/i,
    /\b(?:partner|sons?|daughters?|moms?|dads?|parents?|aunts?|uncles?|church|religio\w*|politic\w*|immigra\w*)\b/i,
    // neighbors, and when or how to get in
    /\bneighbou?r\w*|\bnext[- ]door\b|\bHOA\b/i,
    /\b(?:gate|door|alarm|garage|lock\w*|entry|security|key\w*)\s+(?:code|pin|number)s?\b|\bpasswords?\b|\bkeys?\s+(?:is|are|under|in)\b|\bout of town\b|\bon vacation\b|\b(?:home|lives?|living) alone\b|\b(?:nobody|no one)(?:['’]s| is| will be)? home\b/i,
  ];
  /** Why these words can't be used, or '' when they can. */
  function trouble(text, mode) {
    const has = (list) => list.some((re) => re.test(text));
    if (has(CONTACT)) return 'a phone number or an email';
    if (has(MONEY)) return 'money';
    if (has(PRIVATE)) return 'something private, like a claim, health, family or a neighbor';
    return RB().leftOut([text], mode).length ? 'words a report can’t use' : '';
  }

  // ── the drafted notes, as lines ──────────────────────────────────────
  // The labels buildAttachment joins the notes with. What they promised and what was said about insurance is not offered.
  const LABELS = /(?:^| - )(You said you would|They said they would|Said \(not measured\)|Insurance \(as said\)): /;
  const NOT_OFFERED = ['They said they would', 'Insurance (as said)'], ROW_MAX = 1500;
  const sentences = (t) => String(t || '').replace(/\s+/g, ' ').replace(/([.!?])\s(?=["'“(]?[A-Z0-9])/g, '$1\n').split('\n').map((s) => s.trim()).filter(Boolean);
  const drafted = (a) => a.source === 'visit-capture' && a.type === 'visit' && !!a.visitType && a.visitType !== 'personal' && !a.notesPending && !a.notesFailed && !a.processingFailed;
  /** One row as [{ text, about }] in order, about null = never offered. */
  function piecesOf(a) {
    if (a.type === 'voice_memo') return sentences(a.transcript).map((text) => ({ text, about: '' }));
    if (!drafted(a)) return [];
    const sum = String(a.summary || ''), parts = sum.split(LABELS), out = sentences(parts[0]).map((text) => ({ text, about: '' }));
    for (let i = 1; i < parts.length; i += 2) parts[i + 1].split('; ').forEach((t) => { if (t.trim()) out.push({ text: t.trim(), about: NOT_OFFERED.indexOf(parts[i]) === -1 ? parts[i] : null }); });
    if (sum.length >= ROW_MAX && /…$/.test(sum) && out.length) out[out.length - 1].about = null;   // cut off mid line by the server
    return out;
  }
  const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (t && t.seconds ? t.seconds * 1000 : Number(t) || 0));
  const at = (a) => ms(a.startedAtMs) || ms(a.createdAt);
  /** rows: [{ id, data }]. Newest visit first, each in the order it was drafted. cut = how many lines were left out. */
  function lines(rows, mode) {
    const out = []; let cut = 0;
    (rows || []).slice().sort((a, b) => at(b.data) - at(a.data)).forEach((r) => {
      const t = at(r.data), day = t ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
      const from = (r.data.type === 'voice_memo' ? 'Voice memo' : 'Visit') + (day ? ', ' + day : '');
      piecesOf(r.data).forEach((p, i) => {
        if (p.about === null || trouble(p.text, mode)) { cut++; return; }
        out.push({ key: r.id + ':' + i, text: p.text, from: from + (p.about ? ' · ' + p.about : '') });
      });
    });
    return { lines: out, cut };
  }

  // ── a photo for a line: only when both name the same part ────────────
  const PARTS = [['ridge', /\bridges?\b/i], ['hip', /\bhips?\b/i], ['valley', /\bvalleys?\b/i], ['drip edge', /\bdrip edge\b|\bedge metal\b/i], ['eave', /\beaves?\b/i], ['rake', /\brakes?\b/i], ['flashing', /\bflashings?\b/i],
    ['pipe boot', /\b(?:pipe|vent) boots?\b/i], ['vent', /\bvents?\b(?! boots?\b)/i], ['chimney', /\bchimneys?\b/i], ['skylight', /\bskylights?\b/i], ['gutter', /\bgutters?\b/i], ['downspout', /\bdownspouts?\b/i], ['soffit', /\bsoffits?\b/i],
    ['fascia', /\bfascias?\b/i], ['dormer', /\bdormers?\b/i], ['siding', /\bsiding\b/i], ['decking', /\b(?:decking|roof deck|bare deck)\b/i], ['underlayment', /\bunderlayment\b/i], ['attic', /\battic\b/i], ['ceiling', /\bceilings?\b/i], ['flat section', /\bflat (?:section|roof)\b/i]];
  const SIDE = /\b(north|south|east|west|front|back|rear|left|right)(?:ern)?(?:[ -]facing)?\s+(?:slopes?|side|face|elevation|of (?:the )?house)\b/gi;
  function partsIn(text) {
    const t = String(text || '').replace(/_/g, ' '), out = PARTS.filter((p) => p[1].test(t)).map((p) => p[0]);
    t.replace(SIDE, (m, side) => { const s = side.toLowerCase(); out.push((s === 'rear' ? 'back' : s) + ' side'); return m; });
    return out;
  }
  const tagsOf = (p) => [p.location].concat(Array.isArray(p.tags) ? p.tags : []).filter((t) => typeof t === 'string').join(' | ');
  /** Up to three photos tagged with a part the line names, the most parts in common first: [{ id, parts }]. */
  function suggest(text, photos) {
    const said = partsIn(text);
    return (photos || []).map((p) => { const tags = partsIn(tagsOf(p)); return { id: p.id, parts: said.filter((x) => tags.indexOf(x) !== -1) }; })
      .filter((x) => x.parts.length).sort((a, b) => b.parts.length - a.parts.length).slice(0, 3);
  }

  // ── the screen. Ours is st.x.vn: { open, rows, failed, memos, picked: { key: { text, to, photo } }, used, captions } ──
  const view = (st) => (st.x.vn = st.x.vn || { open: false, rows: null, failed: false, memos: false, picked: {}, used: {}, captions: [] });
  const SECTION_NAMES = { before: 'Before', during: 'During', after: 'After' };
  /** The photos this report will print: a homeowner's gets only the shared ones once any is (as in photo-report.js). */
  function photosFor(st) {
    const all = kit().allPhotos(), shared = all.filter((p) => p.sharedWithHomeowner === true);
    return st.mode !== 'adjuster' && shared.length ? shared : all;
  }
  function places(st) {
    const has = (id) => photosFor(st).some((p) => String(p.phase || '').toLowerCase().indexOf(id) !== -1);
    return [['open', 'The opening text']].concat(st.order.filter((id) => !st.disabled[id] && has(id)).map((id) => [id, 'A note under “' + (st.titles[id] || SECTION_NAMES[id]) + '”']), photosFor(st).length ? [['photo', 'A photo’s caption']] : []);
  }
  async function load(st) {
    const v = view(st), lead = W._customerId, get = async (k, val) => { const snap = await W.getDocs(W.query(W.collection(W.db, 'leads', lead, 'activity'), W.where(k, '==', val))), got = []; snap.forEach((d) => got.push({ id: d.id, data: d.data() || {} })); return got; };
    v.failed = false;
    try {
      if (!W.NBDClaimWording) throw new Error('wording filter missing');
      const rows = await get('source', 'visit-capture');
      v.rows = v.memos ? rows.concat(await get('type', 'voice_memo')) : rows;
    } catch (e) { console.warn('[photo-report-visit-notes] not loaded:', e && (e.code || e.message)); v.failed = true; }
  }

  const pic = (id, line, about) => '<button type="button" class="prx-pic" data-prx="vn-photo" data-prx-id="' + kit().esc(id) + '" data-prx-line="' + kit().esc(line) + '" aria-label="' + kit().esc(about) + '"><img loading="lazy" src="' + kit().esc(kit().thumb(id)) + '" alt=""></button>';
  function pickedHtml(st, l, i) {
    const K = kit(), p = view(st).picked[l.key], here = ' data-prx-id="' + K.esc(l.key) + '"', photos = photosFor(st);
    let photo = '';
    if (p.photo) photo = '<div class="prx-vn-chosen"><img src="' + K.esc(K.thumb(p.photo)) + '" alt="The photo you picked">' + K.btn('vn-photo-off', 'Pick another photo', { id: l.key }) + '</div><p class="prx-note">In this report it takes the place of the photo’s own caption.</p>';
    else {
      const near = !p.to || p.to === 'photo' ? suggest(p.text, photos) : [];
      if (near.length) photo = '<p class="prx-note">Suggested, tagged ' + K.esc(near[0].parts.join(', ')) + '. Tap to use it as that photo’s caption.</p><div class="prx-pics">' + near.map((s) => pic(s.id, l.key, 'Suggested photo, tagged ' + s.parts.join(', '))).join('') + '</div>';
      if (p.to === 'photo') photo += '<p class="prx-note"><b>Tap the photo it goes with.</b></p><div class="prx-pics">' + photos.map((x) => pic(x.id, l.key, x.description || x.location || x.phase || 'Photo')).join('') + '</div>';
    }
    return '<div class="prx-vn-on"><label class="prx-l">Your words<textarea rows="2" maxlength="' + MAX_TEXT + '" data-prx-in="vn-text"' + here + '>' + K.esc(p.text) + '</textarea></label>'
      + '<label class="prx-l">Where it goes<select id="prxVnTo' + i + '" data-prx-in="vn-to"' + here + '><option value="">Pick a place</option>' + places(st).map((x) => '<option value="' + x[0] + '"' + (x[0] === p.to ? ' selected' : '') + '>' + K.esc(x[1]) + '</option>').join('') + '</select></label>' + photo + '</div>';
  }
  function html(st) {
    const K = kit(), v = view(st), head = '<div class="prp-group prx"><div class="prp-legend">From your visits</div>';
    const caps = v.captions.map((c, i) => '<div class="prx-vn-cap"><img src="' + K.esc(K.thumb(c.photo)) + '" alt="Photo"><label class="prx-l">Caption in this report<textarea rows="2" maxlength="' + MAX_TEXT + '" data-prx-in="vn-cap" data-prx-id="' + i + '">' + K.esc(c.text) + '</textarea></label>' + K.btn('vn-cap-off', 'Remove', { id: String(i) }) + '</div>').join('');
    if (!v.open) return head + caps + '<div class="prx-row">' + K.btn('vn-open', 'Use my visit notes') + '</div></div>';
    let body;
    if (v.failed) body = '<p class="prx-note" role="status">Your visit notes did not load.</p><div class="prx-row">' + K.btn('vn-again', 'Try again') + '</div>';
    else if (!v.rows) body = '<p class="prx-note" role="status">Loading your visit notes…</p>';
    else {
      const got = lines(v.rows, st.mode), n = got.lines.filter((l) => v.picked[l.key]).length;
      body = (got.lines.length ? '<p class="prx-note">Tick a line, say where it goes and fix the words. Nothing goes in until you add it.</p>' : '<p class="prx-note" role="status">' + (got.cut ? 'No line from your visits can go in a report.' : 'No visit notes on this customer yet.') + '</p>')
        + (got.cut ? '<p class="prx-note" role="status"><b>' + got.cut + (got.cut === 1 ? ' line was' : ' lines were') + ' left out.</b> Lines about money, a claim, health, family or neighbors, what they said they would do, phone numbers, emails and words a report can’t use are not shown.</p>' : '')
        + got.lines.map((l, i) => '<div class="prx-vn"><label class="prx-sw"><input type="checkbox" id="prxVn' + i + '" data-prx-in="vn-tick" data-prx-id="' + K.esc(l.key) + '"' + (v.picked[l.key] ? ' checked' : '') + '><span>' + K.esc(l.text) + '<small>' + K.esc(l.from) + (v.used[l.key] ? ' · Added' : '') + '</small></span></label>' + (v.picked[l.key] ? pickedHtml(st, l, i) : '') + '</div>').join('')
        + '<div class="prx-row">' + (n ? K.btn('vn-add', n === 1 ? 'Add 1 line' : 'Add ' + n + ' lines') : '') + (v.memos ? '' : K.btn('vn-memos', 'Also show voice memos')) + K.btn('vn-close', 'Close') + '</div>'
        + (v.memos ? '<p class="prx-note">Voice memos are word for word what you said. Read them twice.</p>' : '');
    }
    return head + caps + body + '</div>';
  }

  /** The ticked lines into the report's own fields, all or none. Answers what is wrong, or ''. */
  function add(st) {
    const v = view(st), todo = lines(v.rows, st.mode).lines.filter((l) => v.picked[l.key]).map((l) => Object.assign({ key: l.key }, v.picked[l.key], { text: v.picked[l.key].text.replace(/\s+/g, ' ').trim() }));
    const ok = places(st).map((x) => x[0]), photos = photosFor(st).map((p) => p.id), caps = v.captions.map((c) => Object.assign({}, c));
    for (const t of todo) {
      const name = '“' + t.text.slice(0, 60) + '”', why = trouble(t.text, st.mode);
      if (!t.text) return 'one line has no words';
      if (why) return name + ' has ' + why;
      if (ok.indexOf(t.to) === -1) return 'pick where ' + name + ' goes';
      if (t.to !== 'photo') continue;
      if (photos.indexOf(t.photo) === -1) return 'pick a photo for ' + name;
      const c = caps.find((x) => x.photo === t.photo);
      if (!c) caps.push({ photo: t.photo, text: t.text }); else if (c.text.indexOf(t.text) === -1) c.text = (c.text + ' ' + t.text).trim();
      if ((c || t).text.length > MAX_TEXT) return 'that photo’s caption is too long with ' + name;
    }
    const join = (was, t) => (String(was || '').indexOf(t) !== -1 ? was : [String(was || '').trim(), t].filter(Boolean).join(' '));
    todo.forEach((t) => {
      if (t.to === 'open') st.notes.coverLetter = join(st.notes.coverLetter, t.text);
      else if (t.to !== 'photo') st.notes.sections[t.to] = join(st.notes.sections[t.to], t.text);
      v.used[t.key] = t.text;   // ticked again, it opens with these words, so adding it twice prints it once
    });
    v.captions = caps; v.picked = {};
    return '';
  }

  const owns = (t) => /^vn-/.test(t.getAttribute('data-prx') || t.getAttribute('data-prx-in') || '');
  /** Typing in one of our boxes. Nothing is drawn again, so the caret stays. */
  function onInput(st, t) {
    const v = view(st), id = t.getAttribute('data-prx-id'), cap = t.getAttribute('data-prx-in') === 'vn-cap', row = cap ? v.captions[id] : v.picked[id];
    if (row) row.text = t.value;
  }
  /** A press, a tick, or a place picked from a list. */
  async function onPress(st, t, api) {
    const v = view(st), K = kit(), act = t.getAttribute('data-prx') || t.getAttribute('data-prx-in'), id = t.getAttribute('data-prx-id'), focus = t.id;
    const again = async () => { v.rows = null; api.render(); await load(st); };
    if (act === 'vn-open') { v.open = true; await again(); }
    else if (act === 'vn-again') await again();
    else if (act === 'vn-memos') { v.memos = true; await again(); if (v.failed) v.memos = false; }
    else if (act === 'vn-close') { v.open = false; v.picked = {}; }
    else if (act === 'vn-tick') { if (!t.checked) delete v.picked[id]; else { const l = lines(v.rows, st.mode).lines.find((x) => x.key === id); if (l) v.picked[id] = { text: (v.used[id] || l.text).slice(0, MAX_TEXT), to: '', photo: '' }; } }
    else if (act === 'vn-to') { if (v.picked[id]) { v.picked[id].to = t.value; v.picked[id].photo = ''; } }
    else if (act === 'vn-photo') { const p = v.picked[t.getAttribute('data-prx-line')]; if (p) { p.to = 'photo'; p.photo = id; } }
    else if (act === 'vn-photo-off') { if (v.picked[id]) v.picked[id].photo = ''; }
    else if (act === 'vn-cap-off') v.captions.splice(Number(id), 1);
    else if (act === 'vn-add') { const wrong = add(st); K.toast(wrong ? 'Not added: ' + wrong : 'Added. Read it over before you make the report', wrong ? 'error' : 'success'); }
    api.render();
    const el = focus && W.document.getElementById(focus);
    if (el && el.focus) el.focus({ preventScroll: true });
  }
  /** { photoId: words } for the report. */
  function captions(st) {
    const out = {};
    ((st.x.vn || {}).captions || []).forEach((c) => { const t = c.text.replace(/\s+/g, ' ').trim(); if (t) out[c.photo] = t; });
    return out;
  }

  return { trouble, lines, partsIn, suggest, html, owns, onInput, onPress, captions };
});
