/**
 * roof-check-findings.js: what was seen, what could not be seen, and what we think, for each part of the
 * Roof Condition Report (flag roofCheckFindings, off; 2026-12-29, plan item ADD-46).
 *
 * inspection-report-engine.js fetches this file when its builder opens and the flag is on. With the flag off nothing
 * here loads and the report is the one it always was.
 *
 *   - Each part holds a fact (saw), a limit (limit: what could not be seen, and why) and a finding (condition, one of
 *     the engine's own four, and notes: what we think). They print apart.
 *   - report() is the ONE builder of what the homeowner reads. The on-screen report draws it and the server PDF
 *     (functions/print/partials/roofCheckFindings.hbs, `check`) prints the same object, so the two cannot say different
 *     things. The summary is counted from what was entered: no AI, no number nobody entered, no cost, no age.
 *   - A photo's AI caption is never used: a homeowner reads only what a person typed.
 *   - The company's ready sentences are one doc, companies/{companyId}/docFormats/roof-findings: kind 'template',
 *     category 'roofFindings', one block per part. firestore.rules docFormatOk already fits: everyone at the company
 *     reads it; the owner, a company_admin or a manager writes it. Template Builder leaves the category out.
 */
(function (root) {
  'use strict';
  var FLAG = 'roofCheckFindings', CATEGORY = 'roofFindings', DOC_ID = 'roof-findings';
  var MAX = { text: 600, ready: 240, perPart: 12, parts: 40 };
  var W = root || {};

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function line(s, n) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n || MAX.text); }

  // ── every built-in word a homeowner can read ─────────────────────────
  var WORDS = {
    title: 'What we found',
    work: 'Needs work first',
    watch: 'Worth watching',
    unseen: 'Could not be fully seen',
    parts: 'Part by part',
    intro: '“What we saw” is what was in front of us on the day. “What we think” is our opinion of it.',
    scale: 'Critical and Poor need work first. Fair is worth watching. Good means we saw nothing that needs work.',
    saw: 'What we saw',
    limit: 'What we could not see',
    think: 'What we think',
    noCondition: 'No condition given',
    more: 'More notes from the roof check',
    noted: 'Noted', severity: 'How bad, 1 to 5', area: 'Size', location: 'Where on the roof',
    photos: 'More photos',
    small: ['This report was prepared by a roofing contractor and covers only what could be seen on the day we checked the roof. It is not a home inspection, a warranty or a guarantee.',
      'Opinions expressed are those of the roofing contractor and may be subject to change upon further investigation. This report does not provide structural engineering analysis or estimate future maintenance costs. For detailed analysis, consult with a professional engineer or contractor.']
  };
  var LIMITS = [
    'Steep. Seen from a ladder, not walked.',
    'Seen from the ground only.',
    'Too high for our ladder.',
    'Covered with snow or ice.',
    'Wet, so we did not walk it.',
    'Covered by leaves or debris.',
    'Hidden under the shingles.'
  ];
  // [what we saw, what we think]. GOOD is offered on every part.
  var GOOD = ['We saw no cracks, gaps or loose pieces.', 'We saw nothing here that needs work.'];
  var STARTERS = {
    'Shingles/Material': [
      ['Some shingles have lost granules.', 'These shingles are worn. Worth watching.'],
      ['One or more shingles are missing.', 'The missing shingles should be replaced.'],
      ['One or more shingles are cracked or creased.', 'The cracked or creased shingles should be repaired or replaced.'],
      ['Some shingle edges are curled.', 'The curled shingles are worn. Worth watching.']],
    'Ridge Caps': [['Some ridge cap shingles are cracked.', 'The cracked ridge caps should be replaced.']],
    'Hip Caps': [['Some hip cap shingles are cracked.', 'The cracked hip caps should be replaced.']],
    'Drip Edge': [
      ['The drip edge is bent or loose in places.', 'The loose drip edge should be fastened or replaced.'],
      ['There is no metal drip edge on the roof edge we looked at.', 'We suggest adding drip edge.']],
    'Flashing (Wall)': [['The flashing where the roof meets the wall is loose.', 'The loose flashing should be fastened or replaced.']],
    'Flashing (Chimney)': [
      ['The sealant around the chimney flashing is cracked.', 'The flashing should be resealed or replaced.'],
      ['The chimney flashing has rust on it.', 'The rusted flashing is worth watching.']],
    'Flashing (Valley)': [['The valley metal has rust on it.', 'The rusted valley metal is worth watching.']],
    'Flashing (Pipe Boots)': [['The rubber collar around the pipe is cracked.', 'The pipe boot is worn and should be replaced.']],
    'Valleys': [['Leaves and debris are sitting in the valley.', 'The valley should be cleared so water can run off.']],
    'Gutters': [
      ['The gutter is pulling away from the house.', 'The gutter should be fastened again.'],
      ['The gutters have leaves and debris in them.', 'The gutters should be cleaned.']],
    'Downspouts': [['A downspout is loose or has come apart.', 'The downspout should be put back together and fastened.']],
    'Fascia': [['The fascia wood is breaking down in places.', 'The worn fascia should be replaced.']],
    'Soffit': [['A soffit panel is loose or missing.', 'The soffit panel should be fastened or replaced.']],
    'Ridge Vent': [['The ridge vent is loose in places.', 'The ridge vent should be fastened or replaced.']],
    'Box Vents': [['A box vent is cracked.', 'The cracked vent should be replaced.']],
    'Soffit Vents': [['The soffit vents are blocked by dust or paint.', 'The soffit vents should be cleared so air can move.']],
    'Skylights': [['The seal around the skylight is cracked.', 'The skylight seal should be repaired.']],
    'Chimney': [['The mortar between the bricks is cracked or missing in places.', 'A mason should look at the chimney.']],
    'Satellite Dishes/Mounts': [['The dish is fastened through the shingles.', 'The holes should be sealed if the dish is taken off.']],
    'Decking': [['The roof felt soft underfoot in one area.', 'The decking there may need to be replaced. We cannot tell until the shingles are off.']]
  };
  /** The starters for a part, as saved rows are shaped. Their ids never change: a company hides one by its id. */
  function starters(part) {
    return (STARTERS[part] || []).map(function (r, i) { return { id: 'std-' + (i + 1), saw: r[0], think: r[1] }; }).concat([{ id: 'std-good', saw: GOOD[0], think: GOOD[1] }]);
  }

  // ── the report ───────────────────────────────────────────────────────
  // House words (2026-12-29): our visit is a roof check. Only phrases that can only mean our own visit are changed;
  // "city inspection" or "your home inspection" is somebody else's and stays as typed.
  function houseWords(s) {
    var t = String(s == null ? '' : s).replace(/\b(our|this|my|during) (roof )?inspection\b/gi, '$1 roof check').replace(/\broof inspection(s?)\b/gi, 'roof check$1');
    return t.replace(/\b(we|We|I) inspected\b/g, '$1 checked').trim();
  }
  function count(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function list(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  /** What the report may use of one CRM photo doc: the words a person typed (never an AI caption), its place and rating. */
  function photoFields(p) {
    var nice = function (s) { var t = line(s, 60).replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
    return { typed: p.caption || p.description || '', where: [p.location || p.area || p.phase, p.severity].filter(Boolean).map(nice).join(' · '), tag: p.location || '' };
  }
  function printable(p) { return { url: p.url, caption: houseWords(p.typed), where: line(p.where, 120), stamp: p.stamp || '', scaleNote: p.scaleNote || '' }; }

  /**
   * Everything the homeowner reads about the parts, the summary and the photos. Pure.
   * in: { parts: [names in report order], components: { name: { condition, saw, limit, notes } }, damage: the
   *       wizard's damageAssessment, photos: [{ url, typed, where, stamp, scaleNote }], photoParts: [{ url, part }] }
   */
  function report(input) {
    var d = input || {}, comps = d.components || {}, w = WORDS;
    var names = (d.parts || []).concat(Object.keys(comps).filter(function (n) { return (d.parts || []).indexOf(n) === -1; }));
    var rows = names.filter(function (n) { return comps[n]; }).map(function (n) {
      var c = comps[n];
      return { part: n, condition: c.condition || '', saw: houseWords(c.saw), limit: houseWords(c.limit), think: houseWords(c.notes), first: null, rest: [] };
    }).filter(function (r) { return r.condition || r.saw || r.limit || r.think; });
    var partOf = {}; (d.photoParts || []).forEach(function (x) { if (x && x.url && x.part) partOf[x.url] = x.part; });
    var others = [];
    (d.photos || []).forEach(function (p) {
      if (!p || !p.url) return;
      var row = rows.filter(function (r) { return r.part === partOf[p.url]; })[0], pic = printable(p);
      if (!row) others.push(pic); else if (!row.first) row.first = pic; else row.rest.push(pic);
    });
    var at = function (c) { return rows.filter(function (r) { return r.condition === c; }); };
    var item = function (r) { return { part: r.part, condition: r.condition, text: r.think }; };
    var work = at('Critical').concat(at('Poor')), watch = at('Fair'), good = at('Good'), unseen = rows.filter(function (r) { return r.limit; });
    var rated = work.length + watch.length + good.length, head = '', counts = '';
    if (rows.length) {
      head = work.length ? count(work.length, 'part needs work first.', 'parts need work first.')
        : watch.length ? 'No part we rated needs work first. ' + count(watch.length, 'part is worth watching.', 'parts are worth watching.')
        : good.length ? (rated === 1 ? 'The 1 part we rated is in good condition.' : 'The ' + rated + ' parts we rated are in good condition.')
        : 'No part was given a condition.';
      var bits = [];
      if (work.length) bits.push(count(work.length, 'needs work first', 'need work first'));
      if (watch.length) bits.push(count(watch.length, 'is worth watching', 'are worth watching'));
      if (good.length) bits.push(count(good.length, 'is in good condition', 'are in good condition'));
      counts = [rated ? 'We rated ' + count(rated, 'part', 'parts') + ': ' + list(bits) + '.' : '',
        unseen.length ? count(unseen.length, 'part could not be fully seen.', 'parts could not be fully seen.') : ''].filter(Boolean).join(' ');
    }
    var a = d.damage || {}, notes = [];
    if (a.type) notes.push({ label: w.noted, value: houseWords(a.type) });
    if (a.severity) notes.push({ label: w.severity, value: String(a.severity) });
    if (a.area) notes.push({ label: w.area, value: a.area + ' sq ft' });
    if (a.location) notes.push({ label: w.location, value: houseWords(a.location) });
    var text = houseWords(a.description || a.summary);
    return {
      words: w, headline: head, counts: counts,
      groups: [
        { title: w.work, items: work.map(item) },
        { title: w.watch, items: watch.map(item) },
        { title: w.unseen, items: unseen.map(function (r) { return { part: r.part, condition: '', text: r.limit }; }) }
      ].filter(function (g) { return g.items.length; }),
      rows: rows, notes: notes, noteText: text, hasNotes: !!(notes.length || text), others: others
    };
  }

  // ── the on-screen report ─────────────────────────────────────────────
  function badge(c) { return '<span class="condition-badge condition-' + (c ? esc(c.toLowerCase()) : 'unknown') + '">' + esc(c || WORDS.noCondition) + '</span>'; }
  function photoHtml(p) {
    var cap = function (t) { return t ? '<p class="photo-caption">' + t + '</p>' : ''; };
    return '<div class="photo-item"><img src="' + esc(p.url) + '" alt="Roof photo">' + cap(esc(p.caption)) + cap(esc(p.where)) + cap(esc(p.stamp)) + cap(p.scaleNote ? 'Scale: ' + esc(p.scaleNote) : '') + '</div>';
  }
  function summaryHtml(m) {
    if (!m.rows.length) return '';
    return '<div class="page"><h1>' + esc(m.words.title) + '</h1><p class="rf-head">' + esc(m.headline) + '</p><p>' + esc(m.counts) + '</p>'
      + m.groups.map(function (g) {
        return '<h2>' + esc(g.title) + '</h2><ul class="rf-sum">' + g.items.map(function (i) { return '<li><strong>' + esc(i.part) + '</strong> ' + (i.condition ? badge(i.condition) : '') + (i.text ? '<div>' + esc(i.text) + '</div>' : '') + '</li>'; }).join('') + '</ul>';
      }).join('') + '</div>';
  }
  function partsHtml(m) {
    if (!m.rows.length) return '';
    var w = m.words, bit = function (label, text) { return text ? '<div class="rf-bit"><h3>' + esc(label) + '</h3><p>' + esc(text) + '</p></div>' : ''; };
    return '<div class="page"><h1>' + esc(w.parts) + '</h1><p>' + esc(w.intro) + ' ' + esc(w.scale) + '</p>'
      + m.rows.map(function (r) {
        return '<div class="rf-part"><h2>' + esc(r.part) + '</h2><div class="rf-cols"><div class="rf-text">' + bit(w.saw, r.saw) + bit(w.limit, r.limit)
          + '<div class="rf-bit"><h3>' + esc(w.think) + '</h3><p>' + badge(r.condition) + (r.think ? ' ' + esc(r.think) : '') + '</p></div></div>'
          + (r.first ? '<div class="rf-pic">' + photoHtml(r.first) + '</div>' : '') + '</div>'
          + (r.rest.length ? '<div class="photo-grid">' + r.rest.map(photoHtml).join('') + '</div>' : '') + '</div>';
      }).join('') + '</div>';
  }
  function notesHtml(m) {
    if (!m.hasNotes) return '';
    return '<div class="page"><h1>' + esc(m.words.more) + '</h1>' + (m.notes.length ? '<table class="info-table">' + m.notes.map(function (n) { return '<tr><td><strong>' + esc(n.label) + ':</strong></td><td>' + esc(n.value) + '</td></tr>'; }).join('') + '</table>' : '')
      + (m.noteText ? '<p>' + esc(m.noteText) + '</p>' : '') + '</div>';
  }
  function photosHtml(m) { return m.others.length ? '<div class="page"><h1>' + esc(m.words.photos) + '</h1><div class="photo-grid">' + m.others.map(photoHtml).join('') + '</div></div>' : ''; }
  function smallHtml(m) { return m.words.small.map(function (s) { return '<p class="rf-small">' + esc(s) + '</p>'; }).join(''); }
  var PRINT_CSS = '.rf-head{font-size:15pt;font-weight:700;text-align:left}.rf-sum{list-style:none;margin-left:0}.rf-sum li{border-bottom:1px solid #e0e0e0;padding:6px 0;break-inside:avoid;page-break-inside:avoid}'
    + '.rf-part{border-top:1px solid #ddd;padding:10px 0;break-inside:avoid;page-break-inside:avoid}.rf-part h2{margin-top:0}.rf-cols{display:flex;gap:16px}.rf-text{flex:1;min-width:0}.rf-pic{width:2.5in;flex-shrink:0}'
    + '.rf-pic .photo-item{display:block;width:auto;padding:0}.rf-bit h3{margin-bottom:2px}.rf-bit p{text-align:left}.rf-part .condition-badge,.rf-sum .condition-badge{padding:2px 8px}.rf-small{font-size:11px;line-height:1.6}';

  // ── the company's ready sentences ────────────────────────────────────
  var claims = function () { return W._userClaims || {}; }, uid = function () { return (W._user && W._user.uid) || ''; }, tenant = function () { return String(claims().companyId || uid()); };
  /** The people firestore.rules docFormatWriter lets write: the solo owner, a company_admin or a manager. */
  function canEdit() { var r = claims().role || ''; return !!uid() && (r === 'company_admin' || r === 'manager' || (tenant() === uid() && ['viewer', 'sales_rep', 'member'].indexOf(r) === -1)); }
  function refOf() { return W.doc(W.db, 'companies', tenant(), 'docFormats', DOC_ID); }

  /** Saved blocks as they may be used: known shapes, trimmed, capped. Pure. */
  function cleanBlocks(blocks) {
    var seen = {};
    return (Array.isArray(blocks) ? blocks : []).filter(function (b) { var ok = b && typeof b.part === 'string' && b.part && !seen[b.part]; if (ok) seen[b.part] = 1; return ok; }).slice(0, MAX.parts).map(function (b) {
      return {
        part: line(b.part, 60),
        rows: (Array.isArray(b.rows) ? b.rows : []).map(function (r) { return { id: line(r && r.id, 40), saw: line(r && r.saw, MAX.ready), think: line(r && r.think, MAX.ready) }; }).filter(function (r) { return r.id && (r.saw || r.think); }).slice(0, MAX.perPart),
        off: (Array.isArray(b.off) ? b.off : []).filter(function (x) { return typeof x === 'string'; }).slice(0, 20)
      };
    });
  }
  function blockOf(blocks, part) { return blocks.filter(function (b) { return b.part === part; })[0] || { part: part, rows: [], off: [] }; }
  /** What a part offers: the company's own first, then the starters it has not taken off. Pure. */
  function readyFor(blocks, part) {
    var b = blockOf(blocks, part);
    return b.rows.concat(starters(part).filter(function (s) { return b.off.indexOf(s.id) === -1; }));
  }
  /** One change to the list: { add: {id, saw, think} } | { remove: id } | { restore: true }. Pure; returns a new list. */
  function change(blocks, part, op) {
    var b = blockOf(blocks, part), next = { part: part, rows: b.rows.slice(), off: b.off.slice() };
    if (op.add) next.rows.push(op.add);
    if (op.remove && /^std-/.test(op.remove)) { if (next.off.indexOf(op.remove) === -1) next.off.push(op.remove); }
    else if (op.remove) next.rows = next.rows.filter(function (r) { return r.id !== op.remove; });
    if (op.restore) next.off = [];
    return cleanBlocks(blocks.filter(function (x) { return x.part !== part; }).concat(next.rows.length || next.off.length ? [next] : []));
  }
  // A ready sentence goes on many homeowners' reports, so it is held to the report's wording limits before it is kept.
  var NOT_READY = [
    [/\binspect(?:ion|ions|ed|or|ors|ing)?\b/i, 'say “roof check”, not “inspection”'],
    [/\b(?:insur\w*|claims?|adjusters?|deductibles?|carriers?)\b/i, 'leave insurance and claims out'],
    [/\b(?:hail|storm|wind|tornado)\b/i, 'leave the cause out. Type it on the one report it belongs to'],
    [/\bmatch(?:es|ed|ing)?\b/i, 'leave “matching” out'],
    [/\bwarrant\w*|\bguarant\w*/i, 'leave warranties and guarantees out'],
    [/\$|\b(?:price\w*|costs?|dollars?)\b/i, 'leave prices out'],
    [/\byears?\b/i, 'leave out how many years are left']
  ];
  /** '' when the words may be kept for every report, else why not. Pure. */
  function whyNot(text) {
    for (var i = 0; i < NOT_READY.length; i++) if (NOT_READY[i][0].test(text)) return NOT_READY[i][1];
    var CW = W.NBDClaimWording;
    return CW && CW.cleanText(String(text)) !== String(text) ? 'leave insurance and claims out' : '';
  }

  var blocks = [], state = 'idle', forTenant = '';   // idle | ready | failed
  function read() {
    return Promise.resolve(W.getDoc(refOf())).then(function (s) {
      if (s.metadata && s.metadata.fromCache) throw new Error('no connection');
      return s;
    });
  }
  function load() {
    if (forTenant !== tenant()) { blocks = []; state = 'idle'; forTenant = tenant(); }
    if (!uid() || !W.db || !W.getDoc) { state = 'failed'; return Promise.resolve(); }
    var t = forTenant;
    return read().then(function (s) { if (t !== forTenant) return; blocks = cleanBlocks(s.exists() ? s.data().blocks : []); state = 'ready'; })
      .catch(function (e) { console.warn('[roof-check-findings] list not loaded:', e && (e.code || e.message)); if (state !== 'ready') state = 'failed'; });
  }
  /** Reads the list again first, so a sentence someone else just saved is kept. */
  async function write(part, op) {
    if (!canEdit()) throw new Error('only an owner or manager can change this list');
    var s = await read(), was = cleanBlocks(s.exists() ? s.data().blocks : []);
    if (op.add && blockOf(was, part).rows.length >= MAX.perPart) throw new Error('this part already has ' + MAX.perPart + ' saved. Take one off first');
    var next = change(was, part, op), row = { v: 1, name: 'Roof check findings', category: CATEGORY, look: {}, blocks: next, status: 'active', updatedAt: W.serverTimestamp(), updatedBy: uid() };
    if (s.exists()) await W.updateDoc(refOf(), row);
    else await W.setDoc(refOf(), Object.assign(row, { kind: 'template', createdAt: W.serverTimestamp(), createdBy: uid() }));
    blocks = next; state = 'ready';
  }

  // ── the builder's part list ──────────────────────────────────────────
  var open = {};
  function readyHtml(part) {
    var edit = canEdit(), rows = readyFor(blocks, part), off = blockOf(blocks, part).off.length;
    return '<div class="rf-label">Ready sentences. Tap one, then change the words if you need to.</div>' + rows.map(function (r) {
      return '<div class="rf-ready"><button type="button" class="rf-use" data-rf="use" data-id="' + esc(r.id) + '">' + (r.saw ? '<span><b>Saw:</b> ' + esc(r.saw) + '</span>' : '') + (r.think ? '<span><b>Think:</b> ' + esc(r.think) + '</span>' : '') + '</button>'
        + (edit ? '<button type="button" class="rf-x" data-rf="remove" data-id="' + esc(r.id) + '" aria-label="Take this sentence off the team’s list">×</button>' : '') + '</div>';
    }).join('') + (edit ? '<div class="rf-tools"><button type="button" data-rf="save">Keep my words for the team</button>' + (off ? '<button type="button" data-rf="restore">Bring back ' + count(off, 'starter', 'starters') + '</button>' : '') + '</div>' : '')
      + (state === 'failed' ? '<p class="rf-note">Your team’s saved sentences did not load. These are the starters.</p>' : '');
  }
  function stateWords(c) { return [c.condition, c.limit ? 'not fully seen' : ''].filter(Boolean).join(', ') || (c.saw || c.notes ? 'no condition yet' : ''); }
  function formHtml(parts, conditions, components) {
    return parts.map(function (part) {
      var c = (components || {})[part] || {}, area = function (key, label, v, more) { return '<label class="rf-label">' + label + '<textarea rows="2" maxlength="' + MAX.text + '" data-rf-in="' + key + '">' + esc(v || '') + '</textarea></label>' + (more || ''); };
      return '<details class="rf-row" data-rf-part="' + esc(part) + '"' + (open[part] ? ' open' : '') + '><summary><b>' + esc(part) + '</b><span class="rf-state">' + esc(stateWords(c)) + '</span></summary>'
        + '<div class="rf-list">' + readyHtml(part) + '</div>'
        + area('saw', 'What we saw (the fact)', c.saw)
        + area('limit', 'What we could not see, and why', c.limit, '<div class="rf-chips">' + LIMITS.map(function (l) { return '<button type="button" data-rf="limit">' + esc(l) + '</button>'; }).join('') + '</div>')
        + '<label class="rf-label">Condition<select data-rf-in="condition"><option value="">No condition yet</option>' + conditions.map(function (x) { return '<option value="' + esc(x) + '"' + (c.condition === x ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select></label>'
        + area('notes', 'What we think (our opinion)', c.notes) + '</details>';
    }).join('');
  }
  function valuesOf(row) {
    var o = {};
    row.querySelectorAll('[data-rf-in]').forEach(function (el) { o[el.getAttribute('data-rf-in')] = line(el.value); });
    return o;
  }
  /** The parts with anything entered, in the shape the report reads. `notes` is the old notes key. */
  function collect(host) {
    var out = {};
    host.querySelectorAll('[data-rf-part]').forEach(function (row) {
      var v = valuesOf(row);
      if (v.condition || v.saw || v.limit || v.notes) out[row.getAttribute('data-rf-part')] = { condition: v.condition || '', saw: v.saw || '', limit: v.limit || '', notes: v.notes || '' };
    });
    return out;
  }
  function addWords(el, words) {
    var now = el.value.trim();
    if (words && now.indexOf(words) === -1) el.value = (now ? now + ' ' : '') + words;
  }
  function bind(host) {
    var toast = function (m, k) { if (typeof W.showToast === 'function') W.showToast(m, k); };
    var redraw = function (row) { row.querySelector('.rf-list').innerHTML = readyHtml(row.getAttribute('data-rf-part')); };
    var all = function () { host.querySelectorAll('[data-rf-part]').forEach(redraw); };
    var busy = false;
    host.addEventListener('toggle', function (ev) { var r = ev.target; if (r.getAttribute && r.getAttribute('data-rf-part')) open[r.getAttribute('data-rf-part')] = r.open; }, true);
    host.addEventListener('input', function (ev) { var r = ev.target.closest('[data-rf-part]'); if (r) r.querySelector('.rf-state').textContent = stateWords(valuesOf(r)); });
    host.addEventListener('click', async function (ev) {
      var b = ev.target.closest('[data-rf]'), row = b && b.closest('[data-rf-part]');
      if (!row) return;
      var part = row.getAttribute('data-rf-part'), act = b.getAttribute('data-rf'), id = b.getAttribute('data-id'), op = null, said = '';
      var box = function (k) { return row.querySelector('[data-rf-in="' + k + '"]'); };
      if (act === 'use') { var r = readyFor(blocks, part).filter(function (x) { return x.id === id; })[0]; if (r) { addWords(box('saw'), r.saw); addWords(box('notes'), r.think); } }
      if (act === 'limit') addWords(box('limit'), b.textContent);
      if (act === 'use' || act === 'limit') { row.querySelector('.rf-state').textContent = stateWords(valuesOf(row)); return; }
      if (busy) return;
      if (act === 'save') {
        var v = valuesOf(row), why = whyNot(v.saw + '. ' + v.notes);
        if (!v.saw && !v.notes) { toast('Type what you saw or what you think first.', 'warning'); return; }
        if (why) { toast('Not kept for the team: ' + why + '.', 'warning'); return; }
        if (v.saw.length > MAX.ready || v.notes.length > MAX.ready) { toast('Too long to keep. Use ' + MAX.ready + ' letters or fewer in each box.', 'warning'); return; }
        if (readyFor(blocks, part).some(function (x) { return x.saw === v.saw && x.think === v.notes; })) { toast('That one is already on the list.', 'info'); return; }
        op = { add: { id: 'own-' + Date.now().toString(36), saw: v.saw, think: v.notes } }; said = 'Kept for the team';
      } else if (act === 'remove') {
        var ask = W.nbdConfirm || function (m) { return Promise.resolve(W.confirm(m)); };
        if (!(await ask('Take this sentence off the list for everyone at your company? Reports already made keep it.'))) return;
        op = { remove: id }; said = 'Taken off the list';
      } else if (act === 'restore') { op = { restore: true }; said = 'Starters are back'; }
      if (!op) return;
      busy = true;
      try { await write(part, op); toast(said, 'success'); } catch (e) { toast('Not saved: ' + ((e && e.message) || 'try again'), 'error'); }
      busy = false;
      redraw(row);
    });
    return load().then(all);
  }

  // ── which part each photo shows ──────────────────────────────────────
  // The photo's own location tag names the part outright. A tag that could be two parts ("Flashing") is left to the person.
  var TAG = { ridge: 'Ridge Caps', hip: 'Hip Caps', valley: 'Valleys', chimney: 'Chimney', skylight: 'Skylights', gutter: 'Gutters', downspout: 'Downspouts', soffit: 'Soffit', fascia: 'Fascia', 'edge/drip': 'Drip Edge' };
  /** photoParts for these photos: a pick already made stays, else the tag's part when that part is on the report. Pure. */
  function partsForPhotos(photos, was, components) {
    var had = {}; (was || []).forEach(function (x) { if (x && x.url) had[x.url] = x.part || ''; });
    return (photos || []).map(function (p) {
      var guess = TAG[String(p.tag || '').toLowerCase()] || '';
      return { url: p.url, part: had[p.url] != null ? had[p.url] : ((components || {})[guess] ? guess : '') };
    });
  }
  function photoPartsHtml(photos, picks, components) {
    var names = Object.keys(components || {});
    if (!photos.length) return '';
    if (!names.length) return '<p class="rf-note">Fill in a roof part on the step before, and you can put its photos beside it.</p>';
    return '<h3>Which part does each photo show?</h3><p class="rf-note">The photo prints beside that part. The rest print together at the end.</p>' + photos.map(function (p, i) {
      return '<label class="rf-photo"><img src="' + esc(p.url) + '" alt="Photo ' + (i + 1) + '"><select data-rf-photo="' + i + '" aria-label="Part in photo ' + (i + 1) + '"><option value="">Not one part</option>'
        + names.map(function (n) { return '<option value="' + esc(n) + '"' + (picks[i].part === n ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select></label>';
    }).join('');
  }
  /** Draws the pickers under the photo grid and keeps data.photoParts in step with them. */
  function photoStep(grid, data) {
    var host = grid.parentNode.querySelector('.rf-photos');
    if (!host) { host = document.createElement('div'); host.className = 'rf-photos'; grid.parentNode.insertBefore(host, grid.nextSibling); }
    data.photoParts = partsForPhotos(data.photos, data.photoParts, data.components);
    host.innerHTML = photoPartsHtml(data.photos || [], data.photoParts, data.components);
    host.onchange = function (ev) { var i = ev.target.getAttribute('data-rf-photo'); if (i != null) data.photoParts[i].part = ev.target.value; };
  }

  var FORM_CSS = '.rf-row{border:1px solid #ddd;border-radius:6px;margin-bottom:8px;background:#fff;color:#333}.rf-row summary{display:flex;justify-content:space-between;gap:10px;align-items:center;min-height:44px;padding:8px 12px;cursor:pointer;font-size:14px}'
    + '.rf-row[open]{padding-bottom:12px}.rf-row>:not(summary){margin:10px 12px 0}.rf-state{font-size:12px;color:#555}.rf-label{display:block;font-size:13px;font-weight:600}.rf-label textarea,.rf-label select{display:block;width:100%;margin-top:4px;padding:10px;border:1px solid #bbb;border-radius:4px;font:inherit;font-size:16px;font-weight:400;color:#333;background:#fff}'
    + '.rf-ready{display:flex;gap:6px;margin-top:6px}.rf-use{flex:1;text-align:left;font-size:13px;line-height:1.4}.rf-use span{display:block}.rf-row button{min-height:44px;padding:8px 12px;border:1px solid #bbb;border-radius:6px;background:#f7f7f7;color:#333;cursor:pointer}.rf-x{width:44px;font-size:18px}'
    + '.rf-chips,.rf-tools{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.rf-row .rf-chips{margin:6px 12px 0}.rf-chips button,.rf-tools button{font-size:13px}.rf-note{font-size:12px;color:#555;margin:6px 0}.rf-photos{margin-top:20px}.rf-photo{display:flex;gap:10px;align-items:center;margin-bottom:8px}.rf-photo img{width:64px;height:64px;object-fit:cover;border-radius:4px}.rf-photo select{flex:1;min-height:44px;font-size:16px;color:#333;background:#fff}';

  var api = {
    FLAG: FLAG, WORDS: WORDS, LIMITS: LIMITS, STARTERS: STARTERS, GOOD: GOOD, PRINT_CSS: PRINT_CSS, FORM_CSS: FORM_CSS,
    on: function () { return !!(W.NBDFlags && W.NBDFlags.enabled(FLAG)); },
    report: report, photoFields: photoFields, summaryHtml: summaryHtml, partsHtml: partsHtml, notesHtml: notesHtml, photosHtml: photosHtml, smallHtml: smallHtml,
    formHtml: formHtml, collect: collect, bind: bind, photoStep: photoStep, partsForPhotos: partsForPhotos,
    starters: starters, readyFor: readyFor, change: change, cleanBlocks: cleanBlocks, whyNot: whyNot, canEdit: canEdit, houseWords: houseWords,
    reset: function () { open = {}; }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDRoofFindings = api;
})(typeof window !== 'undefined' ? window : null);
