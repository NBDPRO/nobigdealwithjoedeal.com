/**
 * quick-proposal-logic.js — Quick Proposal, the pure part (2026-12-26, J-075).
 * documentation/projects/QUICK-PROPOSAL-2026-12-26.md
 *
 * Joe: "just the filter system to pull up a template instead of rebuilding how
 * it shows everything visually." This file is that filter: it reads what the
 * customer said (typed, spoken or a filter button), names the job templates
 * that fit, best first, and turns the few answers a template needs into line
 * quantities and roof measurements. Plain rules, no AI call, no network.
 *
 * The templates, their words and their prices stay in job-templates*.js. JOBS
 * only adds, per template: the words people use for it, at most a few
 * questions, and which line quantities an answer scales. No price lives here.
 *
 * window.NBDQuickProposal + module.exports (tests/quick-proposal-2026-12-26.test.js).
 */
(function (root) {
  'use strict';

  // ── questions ──────────────────────────────────────────────────────────
  // k: answer key. base: the size the template ships with. scale: the item
  // slots that grow with the answer. d: the answer it opens with ('' = Joe
  // must answer). unit: a number can be typed instead of picked.
  function count(label, scale, opts) {
    return { k: 'n', label: label, options: (opts || [1, 2, 3, 4]).map(function (n) { return [n, String(n)]; }), base: 1, d: 1, scale: scale };
  }
  function feet(label, base, scale, opts) {
    return { k: 'ft', label: label, options: opts.map(function (n) { return [n, n + ' ft']; }), base: base, d: base, scale: scale, unit: 'feet' };
  }
  function area(label, base, scale, opts) {
    return { k: 'sq', label: label, options: opts, base: base, d: base, scale: scale };
  }
  var PACKAGE = { k: 'pkg', label: 'Package', d: 'better',
    options: [['economy', 'Economy'], ['good', 'Standard'], ['better', 'Preferred'], ['best', 'Elite'], ['beyond', 'Beyond']] };
  var BRAND = { k: 'brand', label: 'Shingle brand', d: 'gaf', options: [['gaf', 'GAF'], ['tamko', 'TAMKO']] };
  var ROOF_SIZE = { k: 'sq', label: 'Roof size', d: '', unit: 'squares', typedAs: 'squares of roof surface, slope included', guess: true,
    options: [[15, 'Small, about 15'], [22, 'Medium, about 22'], [30, 'Large, about 30'], [40, 'Extra large, about 40']] };
  var GARAGE_SIZE = { k: 'sq', label: 'Garage roof size', d: '', unit: 'squares', typedAs: 'squares of roof surface, slope included', guess: true,
    options: [[3, 'One car, about 3'], [6, 'Two car, about 6'], [10, 'Three car, about 10']] };
  var STEEP = { k: 'steep', label: 'Pitch', d: 0, options: [[0, 'Walkable'], [1, 'Steep']] };
  var LAYERS = { k: 'layers', label: 'Old layers', d: 1, options: [[1, 'One'], [2, 'Two']] };
  var STORIES = { k: 'stories', label: 'Stories', d: 1, options: [[1, 'One'], [2, 'Two']] };
  // Whole-house siding: every line that is siding grows with the squares of wall.
  function siding(scale) {
    return { k: 'sq', label: 'How much siding', d: '', unit: 'squares', guess: true, base: 24, scale: scale,
      options: [[16, 'Small house, about 16'], [24, 'Average, about 24'], [32, 'Large, about 32']] };
  }
  function gutterFeet(d) {
    return { k: 'ft', label: 'How many feet', d: d, unit: 'feet', guess: true, base: 150,
      options: [[60, 'One side, about 60'], [120, 'Front and back, about 120'], [150, 'All around, about 150'], [220, 'Big house, about 220']] };
  }

  /** The one entry that is a package choice, not a template of its own. */
  var ROOF = 'new_roof';
  var GARAGE = 'jt_fr_garage';
  var ROOF_TEMPLATE = { economy: 'jt_fr_asphalt_good', good: 'jt_fr_asphalt_good', better: 'jt_fr_asphalt_better', best: 'jt_fr_asphalt_best', beyond: 'jt_fr_tamko_hailguard' };
  var PACKAGE_NAME = { economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' };
  /** New gutters at the company's per-foot price: item slot of the gutter itself. */
  // New gutters at the company's Settings prices, line by line: the feet, each
  // downspout (`drops` = how many the line's own footage makes) and the guards.
  // Everything else on the template is inside the per-foot price. With no
  // downspout price set, the per-foot price is the whole job, as before; guards
  // then keep the template's own lines.
  function gutterFlat(items, perFoot, each, guard) {
    var flat = {}, feet = -1, guards = false;
    (items || []).forEach(function (it, i) {
      if (it.code === 'GTR 5K-AL') { feet = i; flat[i] = perFoot; }
      else if (Number(it.drops) > 0 && each > 0) flat[i] = each * Number(it.drops) / Number(it.qty);
      else if (/^GTR GG-/.test(it.code || '')) { guards = true; flat[i] = guard; }
    });
    return feet === -1 || !(perFoot > 0) || (guards && !(guard > 0 && each > 0)) ? null : flat;
  }

  // [template id, words:weight, questions, name when resized, [[words in the description, resized words]]]
  var JOBS = [
    [ROOF, 'new roof:10 whole roof:10 full roof:10 replace roof:10 replace the roof:10 roof replaced:10 replacement:6 reroof:10 re roof:10 old roof:8 worn out:7 bald:4 selling:3 years old:7 roof is old:9 class 4:11 hailguard:12 hail guard:12 economy:8 roof:3',
      [PACKAGE, ROOF_SIZE, BRAND, STEEP, LAYERS]],
    ['jt_rr_pipe_boot_1', 'pipe boot:9 boot:7 vent pipe:8 plumbing vent:8 stack:6 pipe:5 rubber:4 bathroom:4 leak:5 drip:5 stain:2 ceiling:2',
      [count('How many pipes', [1, 2, 3])], 'Pipe Boot Replacement', [['one of your roof', '{w} of your roof'], ['re-shingle around it', 're-shingle around each one']]],
    ['jt_lf_chimney_reflash', 'chimney flashing:10 chimney:8 fireplace:6 flashing:4 leak:2', []],
    ['jt_lf_step_flashing_20lf', 'step flashing:10 flashing:5 wall:6 dormer:6 sidewall:7 leak:2 roof meets:7',
      [feet('How long is the wall', 20, [1, 2, 3, 4], [10, 20, 40])], 'Step Flashing Replacement'],
    ['jt_lf_valley_reflash_w', 'valley:9 leak:2', [count('How many valleys', [1, 2, 3, 4], [1, 2, 3])], 'Valley Reflash (W-Metal)', [['one roof valley', '{w} roof valleys']]],
    ['jt_lf_skylight_reflash', 'skylight:9 sky light:9 leak:2', [count('How many skylights', [1, 2, 3, 4], [1, 2, 3])], 'Skylight Reflash (Existing Units)'],
    ['jt_lf_skylight_replace_curb', 'new skylight:11 replace skylight:11 skylight:6 foggy:7 cracked skylight:11', [count('How many skylights', [1, 2, 3, 4, 5, 6], [1, 2, 3])]],
    ['jt_lf_chimney_crown_tuckpoint', 'crown:9 mortar:9 tuckpoint:10 brick:6 crumbling:6 chimney:4', []],
    ['jt_lf_chimney_cap', 'chimney cap:11 cap:4 flue:7', []],
    ['jt_lf_kickout_install', 'kickout:11 kick out:11 behind siding:8 behind the siding:8', []],
    ['jt_lf_drip_edge_eave_40lf', 'drip edge:11 behind gutter:8 behind the gutter:9', [feet('How long', 40, [1, 2], [20, 40, 80])], 'Drip Edge Replacement'],
    ['jt_rr_shingle_5', 'missing shingle:9 shingle:6 blew off:7 blown off:7 blew:4 wind:4 torn:4 lifted:4 fell off:4', []],
    ['jt_rr_wind_10', 'shingle:4 blew off:5 blown off:5 wind damage:9 a lot of shingles:9 ten shingles:10', []],
    ['jt_rr_patch_1sq', 'patch:8 section:7 bigger area:8 whole area:6 bald spot:8 big spot:8 shingle:3 blew:3',
      [area('How big an area', 1, [0, 1, 2], [[1, '10 by 10 ft'], [2, '10 by 20 ft'], [3, '10 by 30 ft']])], 'Shingle Patch', [['10-foot by 10-foot', '10-foot by {n0}-foot']]],
    ['jt_rr_section_2sq', 'soft spot:9 soft:5 sagging roof:9 rotted deck:9 decking:8 plywood:8 spongy:9 hole:5',
      [area('How big an area', 2, [1, 2, 3, 4, 5, 6, 7, 8, 9, 11], [[1, '100 sq ft'], [2, '200 sq ft'], [4, '400 sq ft']])], 'Roof Section Rebuild', [['200-square-foot', '{n00}-square-foot']]],
    ['jt_rr_ridge_cap_20', 'ridge cap:11 ridge:8 peak:7 hip:6 cap shingle:8', [feet('How long', 20, [1, 2], [10, 20, 40])], 'Ridge Cap Repair', [['about 20 feet', 'about {n} feet']]],
    ['jt_rr_fastener_sweep', 'nail pop:11 nail:7 fastener:8 pops:5', []],
    ['jt_rr_lowslope_patch', 'flat roof:9 flat:7 low slope:9 porch roof:9 porch:6 rubber roof:10 addition:5 ponding:8',
      [area('How big an area', 1, [1, 2, 3, 4], [[1, '10 by 10 ft'], [2, '10 by 20 ft'], [3, '10 by 30 ft']])], 'Low-Slope Patch Repair'],
    ['jt_se_leak_stopgap', 'active leak:9 water coming in:9 pouring:8 dripping:5 leak:4 stain:4 ceiling:4 not sure:6 do not know:6 don t know:6 where it s coming from:9', []],
    ['jt_se_emergency_tarp', 'tarp:11 emergency:6 open roof:8', [area('How big', 4, [2], [[2, 'Small'], [4, 'Medium'], [10, 'Large']])]],
    ['jt_se_tree_impact', 'tree:9 limb:9 branch:8', []],
    ['jt_se_storm_inspection', 'hail:7 storm:7 check:5 look at:4 photos:7 inspect:7 damage:3', []],
    ['jt_se_renail_qc', 'flapping:10 lifting:7 re nail:10 renail:10 loose shingle:10', []],
    ['jt_gi_k5_seamless_full', 'new gutter:11 gutters replaced:10 replace gutter:10 replace the gutter:10 seamless:9 gutters:5 gutter:4',
      [gutterFeet(''), STORIES, { k: 'guards', label: 'Guards on top', d: 0, options: [[0, 'No'], [1, 'Micro mesh']] }]],
    ['jt_gr_reseal', 'leaking gutter:10 gutter leak:10 gutters leak:10 gutter is leaking:10 gutters are leaking:10 seam:8 end cap:9 corner:6 reseal:9 gutter drip:9 gutter:3',
      [{ k: 'n', label: 'How many joints', base: 10, d: 10, scale: [1], options: [[4, 'Up to 4'], [10, 'About 10'], [16, 'About 16']] }]],
    ['jt_gr_hanger_resecure', 'sagging gutter:11 gutter sagging:11 gutters sagging:11 gutters are sagging:11 gutter is sagging:11 gutter falling:11 gutters falling:11 gutter pulling:11 gutter pulled:11 gutters pulled:11 gutters pulling:11 pulling away:8 falling off:6 hanger:9 loose gutter:11 gutter:3',
      [feet('How long a run', 40, [1, 2], [20, 40, 80])], '', [['approximately 20 new', 'approximately {half} new']]],
    ['jt_gr_clean_1story', 'gutters need clean:12 clean the gutter:12 clean gutter:11 gutter cleaning:12 gutters cleaned:12 clogged:9 overflow:9 leaves:7 full of:6 gutter:3', [STORIES]],
    ['jt_gr_section_replace_20lf', 'bent gutter:11 gutter bent:11 crushed:9 dented:8 gutter section:10 section of gutter:12 piece of gutter:12 gutter fell:10 gutter:3',
      [feet('How long', 20, [1, 2], [10, 20, 40])], 'Gutter Section Replacement', [['20-foot', '{n}-foot']]],
    ['jt_gr_downspout_replace_2ea', 'downspout:11 down spout:9 spout:6',
      [{ k: 'n', label: 'How many downspouts', base: 2, d: 2, scale: [1, 2, 3], options: [[1, '1'], [2, '2'], [3, '3'], [4, '4']] }], 'Downspout Replacement',
      [['two damaged or clogged downspouts and install two new ones', '{w} damaged or clogged downspout(s) and install {w} new']]],
    ['jt_gr_guard_install_50lf', 'tired of clean:12 keep leaves out:12 guard:10 gutter guard:12 leaf:6 screen:7 micro mesh:10 leaves:4',
      [{ k: 'ft', label: 'How many feet', base: 50, d: '', unit: 'feet', guess: true, scale: [1, 2], options: [[50, 'About 50'], [100, 'About 100'], [150, 'All around, about 150']] }],
      'Gutter Guard Install', [['50 feet', '{n} feet']]],
    ['jt_gr_tuneup_package', 'gutter tune:12 gutter tuneup:12 tune up gutter:12 gutter work:7 gutter:5', []],
    ['jt_ex_vinyl_siding_repair_100sf', 'siding repair:11 loose siding:11 siding is loose:11 siding fell:11 siding blew:11 cracked siding:11 siding crack:11 missing siding:11 hole in siding:11 siding:7',
      [area('How big an area', 1, [1, 2, 3, 4], [[1, '100 sq ft'], [2, '200 sq ft'], [3, '300 sq ft']])], 'Vinyl Siding Section Repair', [['about 100 square feet', 'about {n00} square feet']]],
    ['jt_ex_siding_replace_elevation', 'new siding:12 replace siding:12 replace the siding:12 siding replaced:12 reside:9 siding:6',
      [{ k: 'n', label: 'How many sides', base: 1, d: '', guess: true, scale: [1, 2, 3, 4, 5, 6, 7, 8, 9], options: [[1, '1'], [2, '2'], [3, '3'], [4, 'All 4']] }],
      'Siding Replacement', [['one full side of the home', '{w} sides of the home']]],
    ['jt_ex_siding_whole_house', 'whole house siding:14 all the siding:14 side the whole house:14 siding on the whole house:14 new siding:9 siding:4', [siding([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])]],
    ['jt_ex_siding_lp_smartside', 'lp:13 smartside:13 smart side:13 engineered wood:12 siding:4', [siding([0, 1, 2, 3])]],
    ['jt_gr_tearoff_only', 'gutter tear off:13 tear off the gutter:13 tear off gutter:13 take the gutter:12 take down the gutter:13 take down gutter:13 remove the gutter:13 remove gutter:13 gutter removal:13 gutters off:12 gutter:2', [Object.assign(gutterFeet(''), { scale: [1] })]],
    ['jt_sp_epdm_flat_full', 'epdm:13 new flat roof:14 replace flat roof:14 replace the flat roof:14 new rubber roof:14 replace the rubber roof:14 rubber roof:8 flat roof:6',
      [{ k: 'sq', label: 'Roof size', d: '', unit: 'squares', guess: true, base: 10, scale: [0], options: [[5, 'Porch, about 5'], [10, 'Addition, about 10'], [20, 'Large, about 20']] }]],
    ['jt_fr_garage', 'garage roof:9 new garage roof:14 reroof the garage:14 roof on the garage:13 garage:6 detached:8 shed:5', [GARAGE_SIZE]],
    ['jt_sp_metal_repair', 'metal roof:11 metal:6 standing seam:8 screw:7 rust:5', []],
    ['jt_in_drywall_leak', 'drywall:12 ceiling patch:12 patch the ceiling:12 fix the ceiling:12 paint the ceiling:12 repair the ceiling:12', []],
    ['jt_sf_rot_cutout_fascia_splice', 'rotten:7 rotted:7 rot:7 fascia:8 rotten fascia:12 rotted fascia:12 wood:4 board:4', [feet('How long', 8, [1, 2, 3, 4], [8, 16, 24])]],
    ['jt_sf_fascia_board_repair', 'fascia board:12 fascia:6', []],
    ['jt_sf_soffit_panel_repair', 'soffit:9 overhang:8 eave:5 under the roof:5 hanging down:6', [feet('How long', 18, [1, 2], [18, 36, 54])], 'Soffit Panel Repair'],
    ['jt_sf_pest_closure_screening', 'bird:9 squirrel:10 raccoon:10 bat:7 animal:9 critter:9 nest:8 pest:9 wasps:5', []],
    ['jt_sf_alum_fascia_wrap', 'fascia wrap:12 wrap:8 aluminum:6 peeling:9 painting the fascia:11', [feet('How long', 80, [1], [40, 80, 150])], 'Aluminum Fascia Wrap'],
    ['jt_sf_frieze_trim_repair', 'frieze:10 trim:7 trim board:10', []],
    ['jt_mt_annual_tuneup', 'tune up:9 tuneup:9 yearly:7 annual:8 maintenance:7 checkup:7', []],
    ['jt_mt_roof_certification', 'certification:11 certify:10 buying:7 selling:7 real estate:9 letter:7 closing:6', []],
    ['jt_mt_moss_algae_treatment', 'moss:11 algae:11 streaks:9 black stain:8 green:6', []],
    ['jt_mt_sealant_refresh_sweep', 'sealant:9 caulk:7 reseal the roof:9', []],
    ['jt_vt_box_vent_replacement', 'box vent:11 roof vent:8 vent:5', [{ k: 'n', label: 'How many vents', base: 2, d: 2, scale: [1, 2], options: [[1, '1'], [2, '2'], [3, '3'], [4, '4']] }], 'Box Vent Replacement', [['two worn or damaged roof box vents with new units', '{w} worn or damaged roof box vent(s)']]],
    ['jt_vt_ridge_vent_retrofit', 'ridge vent:12 attic hot:7 hot attic:9 ventilation:8', [feet('How long is the ridge', 40, [1, 2, 3, 4], [30, 40, 60])], 'Ridge Vent Retrofit (Cut-In)']
  ].map(function (a) {
    return { id: a[0], words: a[1].match(/[^:]+:\d+/g).map(function (w) { var p = w.trim().split(':'); return [p[0], Number(p[1])]; })
      .sort(function (x, y) { return y[1] - x[1]; }), q: a[2] || [], resized: a[3] || '', swap: a[4] || [] };
  });
  var BY_ID = {};
  JOBS.forEach(function (j) { BY_ID[j.id] = j; });
  // Found by its own name, gutters with guards asks the gutter job's questions. It is
  // not in JOBS: the words "gutters and guards" still tick the gutter job itself.
  BY_ID.jt_gi_gutters_guards_package = { id: 'jt_gi_gutters_guards_package', words: [], q: [gutterFeet(''), STORIES], resized: '', swap: [] };
  // Full gutter jobs at the company's all-in prices (gutter-sub-plus.js, J-133), only while
  // that switch is on: quick-proposal.js says when. Same rules and prices as Job Templates.
  var subPlus = function () { return null; };
  var SIZE = { k: 'size', label: 'Gutter size', d: 5, options: [[5, '5-inch'], [6, '6-inch']] };
  // Who hangs it is asked on every new gutter job and never guessed (J-138).
  var WHO = { k: 'who', label: 'Who hangs the gutters', d: '', options: [['own', 'Our crew'], ['hired', 'Gutter crew']] };
  var DROPS = { k: 'drops', label: 'Downspouts', d: 0, options: [[0, 'Work it out'], [2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6'], [7, '7'], [8, '8'], [10, '10']] };
  var ELBOWS = { k: 'elb', label: 'Elbows on each downspout', d: 3, options: [[2, '2'], [3, '3'], [4, '4']] };
  var GUARDS = { k: 'guards', label: 'Guards on top', d: 0, options: [[0, 'No'], ['trex', 'T-Rex'], ['doublePro', 'Double Pro'], [1, 'Micro mesh']] };
  var FULL_GUTTERS = /^jt_gi_(k5_seamless_full|k6_oversize|gutters_guards_package|new_construction|partial_run_60)$/;
  var WHOLE_JOB = 'jt_gi_k5_seamless_full', SIX_INCH = 'jt_gi_k6_oversize', WITH_MESH = 'jt_gi_gutters_guards_package', PARTIAL = 'jt_gi_partial_run_60';
  // The gutter question list while the switch is on, or null. a: the answers so far.
  function gutterJob(id, a) {
    if (!FULL_GUTTERS.test(id) || !subPlus()) return null;
    var base = Object.assign({ words: [], resized: '', swap: [] }, BY_ID[id]);
    if (!a || a.who !== 'hired') return Object.assign(base, { q: [WHO].concat(id === PARTIAL ? [] : BY_ID[id] ? BY_ID[id].q : [gutterFeet(''), STORIES]) });
    var six = id === SIX_INCH, mesh = id === WITH_MESH;
    return Object.assign(base, { q: [WHO, gutterFeet('')].concat(six ? [] : [SIZE], [STORIES, DROPS, ELBOWS],
      [id === WHOLE_JOB ? GUARDS : Object.assign({}, GUARDS, mesh ? { d: 1, options: GUARDS.options.slice(1) } : { options: GUARDS.options.slice(0, 3) })]) });
  }
  // Any template with no roof size of its own needs one (specialty roofs, Joe's own).
  var SIZE_ONLY = { q: [ROOF_SIZE, STEEP, LAYERS], resized: '', swap: [], words: [], sized: true };

  /** Filter buttons: [label, template ids best first]. */
  var FILTERS = [
    ['Leak', ['jt_rr_pipe_boot_1', 'jt_lf_chimney_reflash', 'jt_lf_step_flashing_20lf', 'jt_lf_valley_reflash_w', 'jt_lf_skylight_reflash', 'jt_se_leak_stopgap', 'jt_rr_lowslope_patch']],
    ['Shingles', ['jt_rr_shingle_5', 'jt_rr_wind_10', 'jt_rr_patch_1sq', 'jt_rr_ridge_cap_20', 'jt_se_renail_qc', 'jt_rr_fastener_sweep', 'jt_rr_section_2sq']],
    ['New roof', [ROOF]],
    ['Gutters', ['jt_gi_k5_seamless_full', 'jt_gr_reseal', 'jt_gr_hanger_resecure', 'jt_gr_clean_1story', 'jt_gr_guard_install_50lf', 'jt_gr_section_replace_20lf', 'jt_gr_downspout_replace_2ea', 'jt_gr_tearoff_only', 'jt_gr_tuneup_package']],
    ['Siding', ['jt_ex_siding_whole_house', 'jt_ex_siding_lp_smartside', 'jt_ex_siding_replace_elevation', 'jt_ex_vinyl_siding_repair_100sf', 'jt_sf_frieze_trim_repair']],
    ['Soffit, fascia', ['jt_sf_rot_cutout_fascia_splice', 'jt_sf_soffit_panel_repair', 'jt_sf_alum_fascia_wrap', 'jt_sf_pest_closure_screening', 'jt_sf_fascia_board_repair']],
    ['Storm, tree', ['jt_rr_wind_10', 'jt_se_storm_inspection', 'jt_se_emergency_tarp', 'jt_se_tree_impact', 'jt_se_renail_qc']],
    ['Checkup', ['jt_mt_annual_tuneup', 'jt_mt_roof_certification', 'jt_mt_moss_algae_treatment', 'jt_mt_sealant_refresh_sweep', 'jt_vt_box_vent_replacement', 'jt_vt_ridge_vent_retrofit']]
  ];

  function norm(t) { return ' ' + String(t == null ? '' : t).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim() + ' '; }
  function scoreOf(job, line) {
    var s = 0, hit = [];
    job.words.forEach(function (w) {
      if (line.indexOf(' ' + w[0]) === -1 || hit.some(function (h) { return h.indexOf(w[0]) !== -1; })) return;
      s += w[1]; hit.push(w[0]);
    });
    return { id: job.id, s: s, hit: hit };
  }
  function partsOf(text) {
    return String(text || '').split(/,|\.|;|\band\b|\balso\b|\bplus\b|\bthen\b|\bwith\b/i).map(norm).filter(function (x) { return x.trim(); });
  }

  /**
   * What the customer said → { list: [{ id, why }] best first, ticked: [id] }.
   * Each part of the sentence ("pipe boot and the gutters are sagging") ticks
   * its own best job. more = other template ids that hold the words
   * (JobTemplates.search), listed after the known ones, never ticked.
   */
  function match(text, more) {
    var whole = norm(text), segs = partsOf(text), best = {}, ticked = [];
    if (whole.trim().length < 3) return { list: [], ticked: [] };
    [whole].concat(segs).forEach(function (seg, i) {
      var r = JOBS.map(function (j) { return scoreOf(j, seg); }).filter(function (x) { return x.s > 0; }).sort(function (a, b) { return b.s - a.s; });
      r.forEach(function (x) { if (!best[x.id] || x.s > best[x.id].s) best[x.id] = x; });
      if ((i > 0 || segs.length < 2) && r[0] && r[0].s >= 5 && ticked.indexOf(r[0].id) === -1) ticked.push(r[0].id);
    });
    // "roof" on its own never adds a whole new roof beside a named repair.
    ticked = ticked.filter(function (id) { return id !== ROOF || best[id].hit.some(function (h) { return h !== 'roof' && h !== 'bald'; }); });
    // "New gutters with guards" is one job with a guard answer, not two.
    if (ticked.indexOf('jt_gi_k5_seamless_full') !== -1) ticked = ticked.filter(function (id) { return id !== 'jt_gr_guard_install_50lf'; });
    var list = Object.keys(best).map(function (id) { return best[id]; }).sort(function (a, b) { return b.s - a.s; })
      .map(function (x) { return { id: x.id, why: x.hit[0] }; });
    var roofIds = Object.keys(ROOF_TEMPLATE).map(function (k) { return ROOF_TEMPLATE[k]; });
    (more || []).forEach(function (id) { if (!best[id] && roofIds.indexOf(id) === -1) list.push({ id: id, why: '' }); });
    return { list: list.slice(0, 12), ticked: ticked.slice(0, 4) };
  }

  var NUMBER = { one: 1, a: 1, two: 2, couple: 2, three: 3, four: 4 };
  /** Answers already in the sentence: "two pipe boots", "24 squares", "80 feet of gutter", "steep". → { id: { k: v } } */
  function heard(text, ids) {
    var l = norm(text), out = {};
    ids.forEach(function (id) {
      var a = {};
      questionsFor(id).forEach(function (q) {
        if (q.k === 'n') {
          var noun = id === 'jt_ex_siding_replace_elevation' ? 'sides?' : (BY_ID[id].words[0][0].split(' ').pop());
          var m = l.match(new RegExp(' (one|two|three|four|couple|\\d)(?: of)?(?: \\w+){0,2} ' + noun));
          var n = m && (NUMBER[m[1]] || Number(m[1]));
          if (n && q.options.some(function (o) { return o[0] === n; })) a.n = n;
        }
        // "24 squares and the garage" is the house's size, never the garage's.
        if (q.unit && !(id === GARAGE && ids.length > 1)) {
          var u = l.match(q.unit === 'squares' ? / (\d+) (?:squares?|sq) / : / (\d+) (?:feet|foot|ft) /);
          if (u && Number(u[1]) > 0) { a[q.k] = Number(u[1]); a.typed = true; }
        }
        if (q.k === 'steep' && / steep/.test(l)) a.steep = 1;
        if (q.k === 'layers' && / (two|2) layers/.test(l)) a.layers = 2;
        if (q.k === 'stories' && / (two|2|second) stor/.test(l)) a.stories = 2;
        if (q.k === 'guards' && / micro mesh| guards?/.test(l)) a.guards = 1;
        if (q.k === 'brand' && / tamko| titan| heritage| stormfighter/.test(l)) a.brand = 'tamko';
        if (q.k === 'pkg') {
          var p = / hailguard| hail guard| beyond| top of the line/.test(l) ? 'beyond' : / class 4| elite| hail /.test(l) ? 'best'
            : / cheap| budget| economy| rental| lowest/.test(l) ? 'economy' : / standard/.test(l) ? 'good' : '';
          if (p) a.pkg = p;
        }
      });
      if (Object.keys(a).length) out[id] = a;
    });
    return out;
  }
  function payHeard(text) {
    var l = norm(text);
    return / insurance| insurer/.test(l) ? 'insurance' : / financ| monthly payment/.test(l) ? 'finance' : '';
  }

  /** tpl is needed only for a template outside JOBS (one with no roof size of its own). */
  function jobFor(id, tpl, a) {
    var full = gutterJob(id, a);
    if (full) return full;
    if (BY_ID[id]) return BY_ID[id];
    var m = tpl && tpl.measurements;
    return tpl && (!m || !(Number(m.rawSqft) >= 0) || m.rawSqft == null) ? SIZE_ONLY : { q: [], resized: '', swap: [], words: [] };
  }
  function questionsFor(id, tpl, a) {
    var pkg = a && a.pkg;
    // HailGuard is TAMKO only, and Economy names no shingle line.
    return jobFor(id, tpl, a).q.filter(function (q) { return !(q.k === 'brand' && (pkg === 'beyond' || pkg === 'economy')); });
  }
  function answersFor(id, given, tpl) {
    var a = {};
    jobFor(id, tpl, given).q.forEach(function (q) { a[q.k] = q.d; });
    return Object.assign(a, given || {});
  }
  /** Questions Joe still has to answer (they open blank). */
  function openQuestions(id, given, tpl) {
    var a = answersFor(id, given, tpl);
    return questionsFor(id, tpl, a).filter(function (q) { return a[q.k] === '' || a[q.k] == null; });
  }

  // One set of roof measurements prices one roof, so a second whole roof would
  // print on the paper and not be in the total. A garage beside a house has its
  // own size and its own price (garageBeside).
  function roofsOf(ids, template) {
    return ids.filter(function (id) {
      var t = id === ROOF ? null : template(id);
      return id === ROOF || jobFor(id, t).sized || !!(t && t.category === 'roof_replacement');
    });
  }

  /** A garage and the one house roof it is priced beside → the house's id, else ''. */
  function garageBeside(ids, template) {
    var roofs = roofsOf(ids, template), house = roofs.filter(function (id) { return id !== GARAGE; });
    if (roofs.length !== 2 || house.length !== 1) return '';
    return house[0] === ROOF || (template(house[0]) || {}).pricing === 'tierRates' ? house[0] : '';
  }

  /** Why the proposal can't go on yet: 'roofs', 'permit' or ''. A permit is charged only on a yes, so an open question holds it. */
  function hold(ids, template, paper, permit) {
    return roofsOf(ids, template).length > 1 && !garageBeside(ids, template) ? 'roofs' : paper && paper.permitAsk && typeof permit !== 'boolean' ? 'permit' : '';
  }

  // A plain gable roof of this many squares: only used to size the scope lines
  // (ridge, eaves, rakes). The package price itself is squares x the rate.
  function roofMeasurements(a) {
    var raw = Math.round(Number(a.sq) * 100), rise = a.steep ? 9 : 6;
    var pitch = Math.sqrt(1 + Math.pow(rise / 12, 2)), w = Math.sqrt(raw / pitch / 1.6), len = 1.6 * w;
    return { rawSqft: raw, pitch: rise, waste: 1.15, ridgeLf: Math.round(len), eaveLf: Math.round(2 * len), rakeLf: Math.round(2 * w * pitch),
      hipLf: 0, valleyLf: 0, wallLf: 0, pipes: 3, chimneys: 0, skylights: 0, stories: 1, tearOffLayers: Number(a.layers) === 2 ? 2 : 1, deckReplacePct: 0, cutUpRoof: false };
  }
  function itemQty(item) { return !item ? null : item.qty != null ? item.qty : (item.custom && item.custom.qty != null ? item.custom.qty : null); }
  function round2(n) { return Math.round(n * 100) / 100; }
  var WORDS = ['', 'one', 'two', 'three', 'four'];
  function fill(s, v) {
    return s.replace(/\{w\}/g, WORDS[v] || String(v)).replace('{n00}', String(v * 100)).replace('{n0}', String(v * 10)).replace('{half}', String(Math.round(v / 2))).replace(/\{n\}/g, String(v)).replace(/\(s\)/g, Number(v) === 1 ? '' : 's');
  }

  /**
   * The ticked jobs and their answers → what JobTemplatesUI.quickPaper takes.
   * o = { on: [id], answers: {id: {}}, template: id → template, gutterPerFoot, gutterTwoStoryPerFoot, downspoutEach, guardPerFoot: Settings prices or 0 }
   * → { picks, measurements, tier, brand, words: { templateId: { name, text, size: { sq, guess } } }, estimated }
   * size: the roof size a whole roof is priced at, so the paper can say it (Joe, 2026-12-27).
   */
  function selection(o) {
    var out = { picks: [], measurements: null, tier: '', brand: '', words: {}, estimated: false }, garage = 0, beside = garageBeside(o.on, o.template);
    o.on.forEach(function (id) {
      var isRoof = id === ROOF, a = answersFor(id, (o.answers || {})[id], isRoof ? null : o.template(id));
      var tid = isRoof ? (Number(a.layers) === 2 && a.pkg !== 'beyond' ? 'jt_fr_two_layer_tearoff' : ROOF_TEMPLATE[a.pkg]) : id;
      if (id === 'jt_gr_clean_1story' && Number(a.stories) === 2) tid = 'jt_gr_clean_2story';
      if (id === 'jt_gi_k5_seamless_full' && Number(a.guards) === 1) tid = 'jt_gi_gutters_guards_package';
      var gutters = gutterJob(id, a), hired = !!gutters && a.who === 'hired';
      if (id === WHOLE_JOB && tid === id && hired && Number(a.size) === 6) tid = SIX_INCH;
      var tpl = o.template(tid);
      if (!tpl) return;
      if (gutters) {
        out.gutters = out.gutters || {};
        out.gutters[tid] = { who: a.who };
        if (!hired) tpl = subPlus().bare(tpl);
      }
      var job = jobFor(id, tpl, a), pick = { id: tid, from: id, qty: {} }, w = {};
      questionsFor(id, tpl, a).forEach(function (q) { if (q.guess && !a.typed && a[q.k] !== '') out.estimated = true; });
      if (id === GARAGE) {
        garage = Number(a.sq) || 0;
        pick.sized = true;
        if (!beside && garage > 0) out.measurements = Object.assign(roofMeasurements({ sq: garage }), { pipes: 0 });
      } else if (isRoof || job.sized) {
        out.measurements = roofMeasurements(a);
        pick.sized = true;
        if (isRoof) {
          out.tier = a.pkg;
          out.brand = a.pkg === 'economy' || a.pkg === 'beyond' ? '' : a.brand;
          w.name = 'Roof Replacement, ' + PACKAGE_NAME[a.pkg] + ' Package';
          // Economy and Standard share one template; only Economy is the lowest price.
          if (a.pkg === 'good') w.text = (tpl.description || '').replace(' at our most budget-friendly price', '');
        }
      } else if (hired) {
        var six = id === SIX_INCH || Number(a.size) === 6, GSP = subPlus();
        pick.qty = GSP.quickQty(tpl, a);
        out.gutters[tid] = { who: 'hired', size: six ? 6 : 5, guard: a.guards };
        w.name = GSP.sizeWords(tpl.name, six ? 6 : 5);
        w.text = GSP.sizeWords(tpl.description, six ? 6 : 5) + (GSP.GUARD[a.guards] ? ' With ' + GSP.GUARD[a.guards].name + 's. ' + GSP.GUARD[a.guards].warranty : '');
      } else if (/^jt_gi_(k5|gutters)/.test(tid)) {
        // Feet of gutter: every run and part of it grows with the feet, the visit does not.
        (tpl.items || []).forEach(function (it, i) {
          var q0 = itemQty(it);
          if (q0 > 1) pick.qty[i] = Math.max(1, Math.round(q0 * Number(a.ft) / 150));
        });
        // The company's own per-foot price for new gutters (Settings), all in.
        // A home of two stories uses their second price when they set one, as the estimate builder does.
        var perFoot = Number(a.stories) === 2 && o.gutterTwoStoryPerFoot > 0 ? o.gutterTwoStoryPerFoot : o.gutterPerFoot;
        var flat = gutterFlat(tpl.items, Number(perFoot) || 0, Number(o.downspoutEach) || 0, Number(o.guardPerFoot) || 0);
        if (flat) pick.flat = flat;
      } else {
        if (job.resized) w.name = job.resized;
        job.q.forEach(function (q) {
          if (!q.scale || Number(a[q.k]) === q.base) return;
          var v = Number(a[q.k]);
          q.scale.forEach(function (i) {
            var q0 = itemQty((tpl.items || [])[i]);
            if (q0 == null || !(q0 > 0)) return;
            pick.qty[i] = q0 % 1 ? round2(q0 * v / q.base) : Math.max(1, Math.ceil(round2(q0 * v / q.base)));
          });
          w.text = job.swap.reduce(function (t, s) { return t.replace(s[0], fill(s[1], v)); }, tpl.description || '');
        });
      }
      if (out.picks.some(function (p) { return p.id === tid; })) return;
      out.picks.push(pick);
      if (Number(a.sq) > 0 && (isRoof || (/^(roof_replacement|specialty_roofing)$/.test(tpl.category) && job.q.some(function (q) { return q.label === 'Roof size' || q === GARAGE_SIZE; })))) w.size = { sq: Number(a.sq), guess: !a.typed };
      if (w.name || w.text || w.size) out.words[tid] = w;
    });
    // Whichever was ticked first, the house's measurements are the job's.
    if (beside && garage > 0) out.measurements = Object.assign({}, out.measurements, { garageSqft: Math.round(garage * 100) });
    return out;
  }

  /** Work type, trades and repair-only, for the customer record and the repair minimum. */
  function workOf(templates) {
    var REPAIR = ['repair', 'maintenance'], trades = [];
    var TRADE = { roof_repair: 'roofing', leak_flashing: 'roofing', roof_replacement: 'roofing', specialty_roofing: 'roofing', ventilation: 'roofing',
      storm_emergency: 'roofing', maintenance: 'roofing', gutters_repair: 'gutters', gutters_install: 'gutters', soffit_fascia: 'fascia_soffit', exterior: 'siding' };
    templates.forEach(function (t) { var x = TRADE[t.category] || 'other'; if (trades.indexOf(x) === -1) trades.push(x); });
    var repairOnly = templates.length > 0 && templates.every(function (t) { return REPAIR.indexOf(t.jobType) !== -1; });
    return { repairOnly: repairOnly, trades: trades,
      workType: templates.some(function (t) { return t.category === 'roof_replacement'; }) ? 'full_replacement' : repairOnly ? 'repair' : 'partial_replacement' };
  }

  // ── the paper as a quick quote ──────────────────────────────────────────
  /** The roof size behind the price, in roofing squares and square feet. "about" when it was a guess. */
  function roofSizeLine(z, minSq) {
    var size = (z.guess ? 'about ' : '') + z.sq + (z.sq === 1 ? ' square (' : ' squares (') + Math.round(z.sq * 100).toLocaleString('en-US') + ' square feet)';
    return minSq > 0 ? 'Roof size used for this estimate: ' + size + ' before waste. ' + minimumLine(minSq) : 'Roof size this price is based on: ' + size + '.';
  }
  /** A house billed at the company's minimum squares says so (Lincoln, 2026-12-27). */
  function minimumLine(n) {
    return 'Minimum pricing applies: priced at ' + n + (n === 1 ? ' roofing square' : ' roofing squares') + '. One roofing square = 100 square feet.';
  }
  /** A garage billed beside its house, at its own size (Lincoln, 2026-12-27). */
  function garageLine(z, g) {
    return 'Garage roof. Roof size used for this estimate: ' + (z && z.guess ? 'about ' : '') + Math.round(g.sqft).toLocaleString('en-US') +
      ' square feet before waste. Priced at this garage\'s own size: ' + g.sq + (g.sq === 1 ? ' roofing square' : ' roofing squares') + '. One roofing square = 100 square feet.';
  }
  function plainName(n) { return String(n || '').replace(/\s*\([^)]*\)/g, '').trim(); }
  /**
   * One total across the jobs, by what each costs on its own (alone). Jobs done
   * in one visit share its trip charge, so their own prices add up to more.
   * Whole $25 steps when the total is one; the biggest job takes the remainder,
   * so the prices always add up to the total.
   */
  function splitTotal(total, alone) {
    var sum = alone.reduce(function (s, c) { return s + c; }, 0), step = total % 2500 ? 100 : 2500;
    if (sum === total) return alone.slice();
    var out = alone.map(function (c) { return Math.round(total * c / sum / step) * step; });
    out[alone.indexOf(Math.max.apply(null, alone))] += total - out.reduce(function (s, c) { return s + c; }, 0);
    return out;
  }
  /** Every priced line behind the total, labor named for its job. For the company, never the customer. */
  function breakdownOf(p, words) {
    var nameOf = function (id) { return plainName((words[id] || {}).name || (p.scopes.filter(function (s) { return s.id === id; })[0] || {}).name); };
    var rows = p.rows.map(function (r) { return { name: r.laborFor ? nameOf(r.laborFor) + ' labor' : r.name, qty: r.qty, unit: r.unit, cents: r.included ? 0 : r.cents, included: r.included === true }; });
    var diff = p.totalCents - rows.reduce(function (s, r) { return s + r.cents; }, 0);
    if (diff) rows.push({ name: 'Rounding or job minimum', qty: 1, unit: 'JOB', cents: diff, included: false });
    return rows;
  }
  /**
   * JobTemplatesUI.quickPaper's answer → { lines, intro, paper, breakdown } for
   * the quick quote record: one line per job. alone: { templateId: cents }, each
   * job's price by itself. Null when it can't be
   * priced.
   */
  function quoteFrom(p, words, QQ, estimated, alone) {
    if (!p || !p.scopes.length || !(p.totalCents > 0) || p.rows.some(function (r) { return r.unset; })) return null;
    // A garage beside its house is charged its own squares, not its share of the job.
    var at = p.garage ? p.scopes.map(function (s) { return s.id; }).indexOf(GARAGE) : -1, own = at === -1 ? 0 : Math.round(p.garage.cents / 100) * 100;
    var rest = p.scopes.filter(function (s, i) { return i !== at; });
    var cents = rest.length === 1 ? [p.totalCents - own] : splitTotal(p.totalCents - own, rest.map(function (s) { return (alone || {})[s.id]; }));
    if (at !== -1) cents.splice(at, 0, own);
    if (!cents.every(function (c) { return c > 0; })) return null;
    var jobs = p.scopes.map(function (s) { var w = words[s.id] || {}; return { name: plainName(w.name || s.name), text: w.text || s.text }; });
    // The minimum belongs to the roof priced per square, never to a garage or another job.
    var house = p.minSq > 0 ? p.scopes.map(function (s) { return /^jt_fr_/.test(s.id) && s.id !== 'jt_fr_garage'; }).indexOf(true) : -1;
    p.scopes.forEach(function (s, i) {
      var z = (words[s.id] || {}).size, min = i === house ? p.minSq : 0;
      if (i === at) jobs[i].text += '\n' + garageLine(z, p.garage);
      else if (z) jobs[i].text += '\n' + roofSizeLine(z, min);
      else if (min) jobs[i].text += '\n' + minimumLine(min);
    });
    // The line that says which shingle goes on, off the priced lines.
    var shingle = p.tier && p.rows.filter(function (r) { return r.included && /timberline|titan|heritage|stormfighter|hailguard/i.test(r.name); })[0];
    p.scopes.forEach(function (s, i) { if (shingle && /^jt_fr_/.test(s.id)) jobs[i].text += '\nShingle: ' + shingle.name + '.'; });
    var off = p.rows.filter(function (r) { return r.cents < 0; })[0];
    var note = [off ? off.name + ' is already in this price.' : '', estimated ? 'Sizes are estimated today. We measure before we order materials. If the measured size differs, we will send you a revised price, and we will order materials only after you approve the revised price in writing.' : ''].filter(Boolean).join(' ');
    var lines = QQ.normalizeLines(jobs.map(function (j, i) { return { text: j.name, cents: cents[i] }; }));
    var intro = jobs.map(function (j) { return j.text; }).concat(note || []).join('\n').slice(0, 1900).trim();
    return { lines: lines, intro: intro, paper: { key: QQ.paperKey({ lines: lines, intro: intro }), jobs: jobs, note: note, tier: p.tier,
      // The roof is not measured yet, so whether it earns System Plus or TAMKO Shield is not known yet (Lincoln, J-075).
      // A customer paper says Roof Check, never inspection: the yearly visit in Elite's and
      // Beyond's warranty line stopped both packages from showing at all (2026-12-27).
      warranty: String(p.warranty || '').replace(/GAF System Plus warranty included(?! when)/, '$& when the job meets GAF\'s requirements').replace(/\bannual courtesy inspection\b/i, 'annual courtesy Roof Check').replace(/TAMKO Shield enhanced system warranty included(?! when)/, '$& when the job meets TAMKO\'s requirements') },
      breakdown: breakdownOf(p, words) };
  }

  var api = { useSubPlus: function (f) { subPlus = f; }, ROOF: ROOF, JOBS: JOBS, FILTERS: FILTERS, match: match, heard: heard, payHeard: payHeard, questionsFor: questionsFor,
    answersFor: answersFor, openQuestions: openQuestions, roofsOf: roofsOf, garageBeside: garageBeside, GARAGE: GARAGE, hold: hold, selection: selection, workOf: workOf, splitTotal: splitTotal, plainName: plainName, breakdownOf: breakdownOf, quoteFrom: quoteFrom, roofMeasurements: roofMeasurements };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NBDQuickProposal = api;
})(typeof window !== 'undefined' ? window : null);
