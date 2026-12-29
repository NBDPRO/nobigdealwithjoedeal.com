/**
 * photo-lists-data.js: the six job photo lists and the rules they share (2026-12-29, plan 4.4 and ADD-47).
 *
 *   roof_check  the photos a roof check needs (2026-12-28, flag roofCheckPhotos). Saved on the lead as before:
 *               roofCheckList { skip, since, at, by }.
 *   roof, repair, gutters, siding, storm  (flag jobPhotoLists, off). Saved on the lead by job, so a second job
 *               starts clean: photoLists.{jobId}.{listId} { skip, since, at, by } and photoLists.{jobId}.pick.
 *
 * With jobPhotoLists on, every list also saves `why` { shot: reason } and `shots`, the list as it was when the job
 * started it, so a later edit in Settings never changes a job. No `shots` on a roof check = the standard list.
 *
 * A shot: id (the photo's tag, never renamed), label, tip, group, need (how many), must (counts as missing until it
 * is taken), no (its usual reason to skip), when (before | during | after: also a tag, so the photo report files it
 * there), loc (where, when that is not the label). A shot says WHERE a photo is taken or what step it shows, never a
 * condition and never a cause. Words a homeowner may read say roof check.
 *
 * Pure. window.NBDPhotoLists in the browser, module.exports in Node. Used by roof-check-photos.js (the list and the
 * camera), photo-lists-settings.js (the editor), photo-report.js and roof-health-photos.js (shots that were skipped).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.NBDPhotoLists = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  const FLAG = 'jobPhotoLists', ROOF_CHECK = 'roof_check', FIRST_JOB = 'j1';
  const NOT_HERE = 'Not on this roof', NOT_JOB = 'Not on this job', NOT_NEEDED = 'Not needed';

  // The roof check. id = the photo tag. The older ones are photo-engine.js TAG_CATEGORIES.location, so photos
  // already tagged count. `label` is saved as the photo's location, spelled as Photo Review spells it.
  const GROUPS = [
    { name: 'The house', parts: [
      { id: 'house_front', label: 'Front of House', tip: 'The whole front from the street, with the roof in view.', no: '' }] },
    { name: 'Slopes', parts: [
      { id: 'front_slope', label: 'Front Slope', need: 2, tip: 'One of the whole slope, one up close.' },
      { id: 'back_slope', label: 'Back Slope', need: 2, tip: 'One of the whole slope, one up close.' },
      { id: 'left_slope', label: 'Left Slope', need: 2, tip: 'Left as you face the house. One wide, one up close.' },
      { id: 'right_slope', label: 'Right Slope', need: 2, tip: 'Right as you face the house. One wide, one up close.' }] },
    { name: 'Edges and lines', parts: [
      { id: 'ridge', label: 'Ridge', tip: 'Along the top, with the caps in view.' },
      { id: 'hip', label: 'Hip', tip: 'The outside corners where two slopes meet.' },
      { id: 'valley', label: 'Valley', tip: 'The inside corners where water runs together.' },
      { id: 'eave', label: 'Eave', tip: 'The bottom edge, with the drip edge in view.' },
      { id: 'rake', label: 'Rake', tip: 'The slanted side edge.' }] },
    { name: 'Parts on the roof', parts: [
      { id: 'pipe_boot', label: 'Pipe Boot', tip: 'Every pipe, close enough to see the collar.' },
      { id: 'vent', label: 'Vent', tip: 'Roof vents, ridge vent and turbines.' },
      { id: 'chimney', label: 'Chimney', tip: 'All sides, with the flashing.' },
      { id: 'skylight', label: 'Skylight', tip: 'The frame and the flashing around it.' },
      { id: 'wall_flashing', label: 'Wall Flashing', tip: 'Where the roof meets a wall.' },
      { id: 'flat_section', label: 'Flat Section', tip: 'Any low slope or flat part.' }] },
    { name: 'Gutters and trim', parts: [
      { id: 'gutter', label: 'Gutter', tip: 'Each run, and what is in it.' },
      { id: 'downspout', label: 'Downspout', tip: 'Top to bottom.' },
      { id: 'soffit', label: 'Soffit', tip: 'Under the overhang, with any vents.' },
      { id: 'fascia', label: 'Fascia', tip: 'The board behind the gutter.' }] },
    { name: 'Other roofs', parts: [
      { id: 'garage', label: 'Garage', tip: 'A garage or shed with its own roof.', no: 'None here' },
      { id: 'porch', label: 'Porch', tip: 'A porch or a bump-out with its own roof.', no: 'None here' }] },
    { name: 'Inside', parts: [
      { id: 'attic', label: 'Attic', tip: 'The underside of the deck and the insulation.', no: NOT_NEEDED },
      { id: 'interior_ceiling', label: 'Interior', tip: 'Ceilings under the roof.', no: NOT_NEEDED }] },
  ];
  const PARTS = GROUPS.reduce((all, g) => all.concat(g.parts.map((p) => Object.assign({ need: 1, no: NOT_HERE, group: g.name }, p))), []);
  const partOf = (id) => PARTS.find((p) => p.id === id) || null;

  // The other five. A shot that names one of the roof parts above reuses its id, so a photo already taken counts.
  const shot = (id, label, tip, x) => Object.assign({ id, label, tip }, x);
  const maybe = { must: false };
  const again = (id, x) => { const p = partOf(id); return Object.assign({ id, label: p.label, tip: p.tip, need: p.need, no: p.no }, x); };
  const FRONT = again('house_front', { no: NOT_JOB });
  const phases = (before, during, after) => [['Before', before], ['During', during], ['After', after]].reduce((all, g) => all.concat(g[1].map((s) => Object.assign({ need: 1, must: true, no: NOT_JOB, group: g[0], when: g[0].toLowerCase() }, s))), []);
  const CLEAN = shot('yard_after', 'Yard after cleanup', 'Yard, driveway and beds, after the magnet.');
  const FRONT_DONE = shot('front_after', 'Front of house, finished', 'The same spot as the first photo.', { loc: 'Front of House' });

  const LISTS = [
    { id: ROOF_CHECK, name: 'Roof check', shots: PARTS.map((p) => Object.assign({ must: true, when: '' }, p)) },
    { id: 'roof', name: 'Full roof', shots: phases([
      FRONT,
      shot('roof_before', 'Old roof, each slope', 'Every slope before anything comes off.', { need: 2 }),
      shot('yard_covered', 'Yard covered', 'Tarps over the beds, the patio and the AC unit.'),
    ], [
      shot('old_layers', 'Old layers', 'The cut edge, so you can count the layers. Before it goes in the dumpster.'),
      shot('deck_bare', 'Bare deck', 'Each slope, with every layer off.', { need: 2 }),
      shot('deck_bad', 'Bad wood', 'Soft or broken boards before they come out, with a tape in view.', maybe),
      shot('deck_new', 'New wood', 'The new boards, before they are covered.', maybe),
      shot('edge_metal', 'Edge metal', 'One of the eave, one of the rake.'),
      shot('ice_barrier', 'Ice barrier', 'Tape on the eave rows, showing how far up they run.'),
      shot('underlayment', 'Underlayment', 'Each slope covered.'),
      shot('valley_open', 'Valleys, before shingles', 'The lining in each valley, before it is hidden.', { no: NOT_HERE }),
      shot('flashing_open', 'Flashing, before shingles', 'New flashing at the chimney and walls, before it is hidden.', { no: NOT_HERE }),
      shot('bundle_label', 'Bundle label', 'The maker, the color and the lot number.'),
      shot('shingles_nailed', 'Shingles going on', 'Close enough to see the nails.'),
      shot('ridge_slot', 'Vent slot cut', 'The slot at the ridge, before the vent goes on.', maybe),
    ], [
      shot('slopes_after', 'New roof, each slope', 'The same spots as before.', { need: 2 }),
      shot('ridge_after', 'Finished ridge', 'Along the top, caps on.'),
      shot('pipes_after', 'Pipes and vents, finished', 'Each one, up close.'),
      shot('gutters_clear', 'Gutters cleaned out', 'Inside each run.', maybe),
      CLEAN, FRONT_DONE,
    ]) },
    { id: 'repair', name: 'Repair', shots: phases([
      shot('spot_wide', 'The spot, from back a bit', 'Far enough back to see where it is on the house.', { loc: 'Repair area' }),
      shot('spot_close', 'The spot, up close', 'What needs fixing, with a tape in view.', { loc: 'Repair area, up close' }),
      shot('spot_inside', 'Inside, under the spot', 'The ceiling or attic below it.', maybe),
    ], [
      shot('spot_open', 'Opened up', 'What is under it, once the old parts are off.'),
      shot('spot_new_parts', 'New parts in', 'Before they are covered.'),
    ], [
      shot('spot_done_close', 'Finished, up close', 'The same angle as before.', { loc: 'Repair area, up close' }),
      shot('spot_done_wide', 'Finished, from back a bit', 'The same spot as before.', { loc: 'Repair area' }),
      shot('spot_clean', 'Cleaned up', 'The ground below and the way in.'),
    ]) },
    { id: 'gutters', name: 'Gutters', shots: phases([
      FRONT,
      shot('gutters_before', 'Old gutters, each run', 'The whole run, end to end.', { need: 2, loc: 'Gutter runs' }),
      shot('downspouts_before', 'Old downspouts', 'Top to bottom, and where the water goes.', { loc: 'Downspouts' }),
    ], [
      shot('fascia_bare', 'Board behind the gutter', 'Old gutter off, the whole board in view.'),
      shot('fascia_new', 'New board', 'Any board that was replaced, before the gutter covers it.', maybe),
      shot('gutter_hangers', 'Hangers', 'Inside the new gutter, so the spacing shows.'),
    ], [
      shot('gutters_after', 'New gutters, each run', 'The same spots as before.', { need: 2, loc: 'Gutter runs' }),
      shot('gutter_corners', 'Corners and end caps', 'Each sealed joint, up close.'),
      shot('downspouts_after', 'New downspouts', 'Top to bottom, and where the water goes.', { loc: 'Downspouts' }),
      shot('gutter_water', 'Water running', 'A hose in the far end, water at the downspout.', maybe),
      shot('gutter_guards', 'Guards on', 'A run with the guards in place.', maybe),
      CLEAN,
    ]) },
    { id: 'siding', name: 'Siding', shots: phases([
      FRONT,
      shot('sides_before', 'Old siding, each side', 'The whole wall, corner to corner.', { need: 2, loc: 'Walls' }),
      shot('beds_covered', 'Beds and walks covered', 'Before the old siding comes off.', maybe),
    ], [
      shot('wall_bare', 'Bare wall', 'Old siding off, the boards in view.'),
      shot('wall_bad', 'Bad wood', 'Soft or broken boards before they come out, with a tape in view.', maybe),
      shot('house_wrap', 'House wrap', 'Each side covered, seams taped.'),
      shot('window_flashing', 'Windows and doors', 'The flashing around each one, before the siding.'),
      shot('siding_starter', 'Starter strip', 'Along the bottom, with a level on it.', maybe),
      shot('siding_label', 'Box label', 'The maker, the color and the lot number.'),
    ], [
      shot('sides_after', 'New siding, each side', 'The same spots as before.', { need: 2, loc: 'Walls' }),
      shot('siding_trim', 'Corners and trim', 'Each corner, top to bottom.'),
      shot('siding_openings', 'Lights, outlets and vents', 'Each one, sealed and level.'),
      CLEAN, FRONT_DONE,
    ]) },
    { id: 'storm', name: 'Storm', shots: [
      ['The house', [FRONT, shot('sides_all', 'All four sides', 'One of each side of the house.', { need: 4 })]],
      ['The roof', [again('front_slope'), again('back_slope'), again('left_slope'), again('right_slope'),
        shot('slope_square', 'Marked square', 'A 10 by 10 ft square marked on the slope, then one mark up close with a tape in view.', { need: 2 }),
        shot('roof_metal', 'Metal on the roof', 'Vents, pipe covers and flashing, up close, with the light across them.')]],
      ['Around the house', [again('gutter', { no: NOT_JOB }), again('downspout', { no: NOT_JOB }),
        shot('walls_screens', 'Siding and screens', 'Each wall, then the window screens up close.'),
        shot('yard_items', 'AC unit, deck and fence', 'The top of each one, up close.', maybe),
        shot('ground_pieces', 'Pieces on the ground', 'Where they landed, before anyone moves them.', maybe),
        shot('tree_resting', 'Tree or limb', 'Where it rests on the house, from two sides.', maybe)]],
      ['Inside', [again('interior_ceiling'), again('attic', maybe)]],
      ['Covered up', [shot('cover_before', 'The opening', 'Before the tarp goes on.', maybe), shot('cover_on', 'Tarp on', 'The whole tarp, with the edges in view.', maybe)]],
    ].reduce((all, g) => all.concat(g[1].map((s) => Object.assign({ need: 1, must: true, no: NOT_JOB, when: 'before' }, s, { group: g[0] }))), []) },
  ];

  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const text = (v, max) => str(v).replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').slice(0, max).trim();
  const slug = (v) => str(v).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  function ms(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis() || 0;
    if (typeof v.toDate === 'function') return v.toDate().getTime() || 0;
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    const n = typeof v === 'number' ? v : new Date(v).getTime();
    return isFinite(n) ? n : 0;
  }
  const listOf = (id) => LISTS.find((l) => l.id === id) || null;
  const MAX = { shots: 40, label: 60, tip: 160, reason: 80, pic: 24000 };
  const ID = /^[a-z0-9][a-z0-9_]{0,47}$/;
  const PIC = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

  /** Whatever was stored -> shots that are safe to draw and to save. `pics` keeps the example pictures. */
  function cleanShots(raw, pics) {
    const seen = {}, out = [];
    (Array.isArray(raw) ? raw : []).forEach((s) => {
      const id = str(s && s.id), label = text(s && s.label, MAX.label);
      if (!ID.test(id) || !label || seen[id] || out.length >= MAX.shots) return;
      seen[id] = 1;
      const o = { id, label, tip: text(s.tip, MAX.tip), group: text(s.group, 40) || 'Photos', need: Math.min(9, Math.max(1, Math.floor(Number(s.need)) || 1)),
        must: s.must !== false, no: text(s.no, MAX.reason), when: ['before', 'during', 'after'].indexOf(s.when) !== -1 ? s.when : '' };
      if (text(s.loc, MAX.label)) o.loc = text(s.loc, MAX.label);
      if (pics && typeof s.pic === 'string' && s.pic.length <= MAX.pic && PIC.test(s.pic)) o.pic = s.pic;
      out.push(o);
    });
    return out;
  }
  const shotsOf = (id) => ((listOf(id) || {}).shots || []);
  /** The location saved on the photo. A roof part keeps Photo Review's own spelling, whatever the company calls the shot. */
  const placeOf = (s) => (partOf(s.id) || {}).label || s.loc || s.label;
  const tagsOf = (s) => (s.when ? [s.id, s.when] : [s.id]);

  // Tags that already mean something else on a photo: a new shot never takes one.
  const TAKEN = ['before', 'during', 'after', 'overview', 'damage_close_up', 'close_up', 'measurement', 'hail', 'wind', 'impact', 'wear', 'leak', 'cracked']
    .concat(LISTS.reduce((all, l) => all.concat(l.shots.map((s) => s.id)), []));
  /** A new shot's id, made once from its first name. */
  function newId(label, shots) {
    const used = (shots || []).map((s) => s.id), base = (slug(label) || 'shot').slice(0, 36).replace(/_$/, '');
    let id = TAKEN.indexOf(base) === -1 ? base : base + '_shot';
    for (let n = 2, at = id; used.indexOf(id) !== -1; n++) id = at + '_' + n;
    return id;
  }
  /** Add at the end, in the last shot's part of the list. */
  function addShot(shots, label) {
    const name = text(label, MAX.label), last = shots[shots.length - 1] || {};
    if (!name || shots.length >= MAX.shots) return shots;
    return shots.concat({ id: newId(name, shots), label: name, tip: '', group: last.group || 'Photos', need: 1, must: true, no: NOT_JOB, when: last.when || '' });
  }
  /** One step up or down. At the edge of a part ("Before", "During") the shot joins the next part first. */
  function moveShot(shots, at, by) {
    const to = at + by, a = shots[at], b = shots[to], out = shots.slice();
    if (!a || !b) return shots;
    if (a.group !== b.group) { out[at] = Object.assign({}, a, { group: b.group, when: b.when }); return out; }
    out[at] = b; out[to] = a;
    return out;
  }

  // When it reached the phone. capturedAt can be the picture's own date, so it is last.
  const takenAt = (p) => ms(p.deviceCapturedAt) || ms(p.createdAt) || ms(p.uploadedAt) || ms(p.timestamp) || ms(p.capturedAt);
  /** Does this photo show this shot? By tag, or, for a part of the roof, by the location the rep picked. */
  function shows(photo, id) {
    if (!photo || !id) return false;
    if (Array.isArray(photo.tags) && photo.tags.some((t) => slug(t) === id)) return true;
    const p = partOf(id);
    return !!p && [id, slug(p.label)].indexOf(slug(photo.location)) !== -1;
  }
  /** How many photos each shot has, since the list was started. `job`: leave out photos taken on another job. */
  function tally(photos, since, shots, job) {
    const from = ms(since), out = {};
    const list = (Array.isArray(photos) ? photos : []).filter((p) => p && p.deleted !== true && p.isDeleted !== true && (!from || takenAt(p) >= from) && !(job && p.jobId && p.jobId !== job));
    (shots || PARTS).forEach((s) => { out[s.id] = list.filter((x) => shows(x, s.id)).length; });
    return out;
  }
  /** The list as it stands. A shot with photos is never skipped, and one with no usual reason needs a reason. */
  function build(counts, check, shots) {
    const k = check || {}, skip = k.skip || {}, whys = k.why || {}, c = counts || {};
    const rows = (shots || PARTS).map((p) => {
      const n = Math.max(0, Math.floor(Number(c[p.id]) || 0)), why = text(whys[p.id], MAX.reason), must = p.must !== false;
      const off = !n && !!(p.no || why) && skip[p.id] === true;
      return { id: p.id, label: p.label, group: p.group, tip: p.tip, need: p.need, no: p.no, must, why: off ? why : '', count: n, off, done: !off && n >= p.need, missing: must && !off && n < p.need };
    });
    const on = rows.filter((r) => !r.off && (r.must || r.count)), missing = rows.filter((r) => r.missing);
    return { rows, total: on.length, done: on.length - missing.length, missing };
  }
  /** The next shot still missing after this one, going round to the top. */
  function nextOf(view, id) {
    const at = view.rows.findIndex((r) => r.id === id), n = view.rows.length;
    for (let i = 1; i <= n; i++) { const r = view.rows[(at + i + n) % n]; if (r.missing && r.id !== id) return r.id; }
    return '';
  }
  const statusOf = (r) => (r.off ? (r.why ? 'Skipped: ' + r.why : r.no) : r.count >= r.need ? r.count + ' photo' + (r.count === 1 ? '' : 's') : r.count ? r.count + ' of ' + r.need : r.must === false ? 'Optional' : 'Missing');

  // ── which list a job gets ────────────────────────────────────────────
  const STARTED = ['contract_signed', 'service_approved', 'job_created', 'permit_pulled', 'materials_ordered', 'materials_delivered', 'crew_scheduled', 'install_in_progress', 'install_complete', 'final_photos', 'deductible_collected', 'invoiced', 'final_payment', 'collections', 'closed', 'warranty_claim', 'warranty_scheduled', 'warranty_repaired'];
  const ON_CLAIM = ['claim_filed', 'adjuster_meeting_scheduled', 'adjuster_inspection_done', 'scope_received', 'estimate_submitted', 'supplement_requested', 'supplement_approved'];
  const TEMPLATES = [['storm', /^jt_se_(emergency_tarp|tree_impact|board_up)/], ['repair', /_repair(_|$)|^jt_(rr|lf|sf|vt|mt|se|in|gr)_/], ['roof', /^jt_(fr|sp)_/], ['siding', /^jt_ex_siding/], ['gutters', /^jt_gi_/]];
  function listOfTemplates(ids) {
    const got = (Array.isArray(ids) ? ids : []).map((id) => (TEMPLATES.find((t) => t[1].test(str(id))) || [''])[0]);
    return ['roof', 'siding', 'gutters', 'storm', 'repair'].find((l) => got.indexOf(l) !== -1) || '';
  }
  /**
   * The list this job gets by itself: the roof check until work is sold, the storm list once a claim is in, then the
   * one for the work (Work Type, then the templates on its estimate, then the older job type, then the trades).
   */
  function autoList(lead, templateIds) {
    const l = lead || {}, stage = str(l._stageKey || l.stage).toLowerCase(), work = str(l.workType), tpl = listOfTemplates(templateIds);
    if (STARTED.indexOf(stage) === -1) return ON_CLAIM.indexOf(stage) !== -1 ? 'storm' : ROOF_CHECK;
    if (work === 'roof_check') return ROOF_CHECK;
    if (work === 'emergency_tarp') return 'storm';
    if (['repair', 'maintenance', 'warranty_callback'].indexOf(work) !== -1 || /^warranty_/.test(stage)) return 'repair';
    if (!work && tpl) return tpl;
    if (!work && (['repair', 'service', 'warranty'].indexOf(str(l.jobType)) !== -1 || str(l.subType) === 'repair')) return 'repair';
    const trades = (Array.isArray(l.trades) ? l.trades : []).map(slug), has = (t) => trades.indexOf(t) !== -1;
    if (!trades.length) return tpl || 'roof';
    return has('roofing') || has('roof') ? 'roof' : has('siding') ? 'siding' : has('gutters') ? 'gutters' : 'repair';
  }

  // ── what is saved on the lead ────────────────────────────────────────
  const jobOf = (lead) => { const j = str(lead && lead.activeJobId); return /^[A-Za-z0-9_-]{1,40}$/.test(j) ? j : ''; };
  const jobLists = (lead) => ((lead && lead.photoLists) || {})[jobOf(lead) || FIRST_JOB] || {};
  const checkOf = (lead, list) => (list === ROOF_CHECK ? (lead && lead.roofCheckList) : jobLists(lead)[list]) || {};
  /** The shots a job started this list with; [] when it has not started. */
  function startedWith(lead, list) {
    const c = checkOf(lead, list), own = cleanShots(c.shots);
    return own.length ? own : list === ROOF_CHECK && (c.at || c.since) ? shotsOf(list) : [];
  }
  const cleanReason = (v) => text(v, MAX.reason);
  const reasonsFor = (s) => [s.no || NOT_JOB, 'Could not get to it safely', 'Hidden before we got there', 'Owner asked us not to'].filter((r, i, all) => all.indexOf(r) === i);
  /** Shots skipped with a reason and still with no photo, for a report: [{ shot, why }]. `only`: one list. */
  function notTaken(lead, photos, only) {
    const out = [], seen = {};
    LISTS.filter((l) => !only || l.id === only).forEach((l) => {
      const c = checkOf(lead, l.id), shots = startedWith(lead, l.id);
      if (!c.why || !shots.length) return;
      build(tally(photos, c.since, shots, jobOf(lead)), c, shots).rows.forEach((r) => { if (r.off && r.why && !seen[r.id]) { seen[r.id] = 1; out.push({ shot: r.label, why: r.why }); } });
    });
    return out;
  }

  return { FLAG, ROOF_CHECK, FIRST_JOB, MAX, GROUPS, PARTS, LISTS, partOf, listOf, shotsOf, cleanShots, placeOf, tagsOf, newId, addShot, moveShot, ms, slug, shows, tally, build, nextOf, statusOf,
    autoList, jobOf, jobLists, checkOf, startedWith, cleanReason, reasonsFor, notTaken };
});
