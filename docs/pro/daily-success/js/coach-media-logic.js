/**
 * coach-media-logic.js - the Workout Coach's pictures: a lift's demo photos and steps, and the body map.
 *
 *   mediaFor(exId)      { imgs:[start, end], steps, level, primary:[group], secondary:[group] } or null when the lift has no photo.
 *                       Reads window.NBDExerciseMedia (exercise-media-data.js, built by scripts/build-exercise-media.js from the
 *                       public-domain free-exercise-db). A lift of Jo's own, or one with no honest match, returns null.
 *   groupsOf(muscles)   free-exercise-db muscle names -> the coach's nine groups (chest, shoulders, back, biceps, triceps, quads,
 *                       hams, calves, core). Forearms and neck have no group and are left out.
 *   heatLevels(bal)     the week's hard sets per group -> 0 (none) to 3 (plenty), from NBDCoach.balance().
 *   bodySvg(o)          front and back figure as one inline SVG string. o.primary / o.secondary mark groups for a lift
 *                       (classes p / s); o.heat { group: 0-3 } shades the week. Classes only (no style attributes: strict CSP).
 *
 * Pure: no DOM, no storage, no network. Every string put in a tag is a constant or an escaped value.
 */
(function (root) {
  'use strict';

  const GROUP = {
    quadriceps: 'quads', adductors: 'quads', hamstrings: 'hams', glutes: 'hams', abductors: 'hams',
    lats: 'back', 'middle back': 'back', 'lower back': 'back', traps: 'back',
    chest: 'chest', shoulders: 'shoulders', biceps: 'biceps', triceps: 'triceps', calves: 'calves', abdominals: 'core',
  };
  const GROUPS = ['chest', 'shoulders', 'back', 'biceps', 'triceps', 'quads', 'hams', 'calves', 'core'];
  const LABEL = { chest: 'chest', shoulders: 'shoulders', back: 'back', biceps: 'biceps', triceps: 'triceps', quads: 'quads', hams: 'hamstrings and glutes', calves: 'calves', core: 'core' };
  const IMG_DIR = '/pro/daily-success/img/ex/';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function groupsOf(muscles) {
    const out = [];
    (Array.isArray(muscles) ? muscles : []).forEach((m) => { const g = GROUP[String(m).toLowerCase()]; if (g && !out.includes(g)) out.push(g); });
    return out;
  }

  function mediaFor(exId, data) {
    const all = data || (root && root.NBDExerciseMedia) || {};
    const m = typeof exId === 'string' && /^[\w-]+$/.test(exId) && Object.prototype.hasOwnProperty.call(all, exId) ? all[exId] : null;
    if (!m || !(m.n > 0)) return null;
    const imgs = [];
    for (let i = 0; i < m.n; i++) imgs.push(IMG_DIR + exId + '-' + i + '.jpg');
    const primary = groupsOf(m.p);
    return { imgs, steps: (m.steps || []).slice(), level: String(m.lvl || ''), primary, secondary: groupsOf(m.s).filter((g) => !primary.includes(g)) };
  }

  // 0 none, 1 under the target, 2 on the way, 3 plenty. balance() is NBDCoach.balance(): { byMuscle, low:[], zero:[] }.
  function heatLevels(bal) {
    const out = {};
    GROUPS.forEach((g) => {
      const n = bal && bal.byMuscle ? Number(bal.byMuscle[g]) || 0 : 0;
      out[g] = n <= 0 || (bal && Array.isArray(bal.zero) && bal.zero.includes(g)) ? 0 : (bal && Array.isArray(bal.low) && bal.low.includes(g)) ? 1 : n >= 10 ? 3 : 2;
    });
    return out;
  }

  // Right half of the front figure, 0-100 wide, centred on x=50. The left half is the same path mirrored.
  const FRONT = [
    ['shoulders', 'M62 34 Q74 31 79 41 Q80 49 74 52 Q66 47 62 40 Z'],
    ['chest', 'M50 36 Q60 33 66 38 Q70 46 66 54 Q58 60 50 57 Z'],
    ['biceps', 'M75 54 Q81 57 81 67 Q80 76 75 78 Q71 70 71 60 Z'],
    ['core', 'M50 60 Q59 62 62 62 L61 92 Q56 98 50 98 Z'],
    ['quads', 'M51 102 Q62 100 64 105 Q67 124 62 142 Q56 146 52 140 Q50 122 51 102 Z'],
    ['calves', 'M53 148 Q61 148 62 154 Q61 172 57 184 Q53 176 52 162 Z'],
  ];
  const BACK = [
    ['back', 'M50 28 Q58 30 66 36 L62 46 Q56 42 50 44 Z'],
    ['shoulders', 'M62 34 Q74 31 79 41 Q80 49 74 52 Q66 47 62 40 Z'],
    ['back', 'M50 48 Q57 46 63 50 Q68 58 64 76 Q58 82 50 82 Z'],
    ['back', 'M50 84 Q58 84 62 80 L60 96 Q55 98 50 98 Z'],
    ['triceps', 'M75 54 Q81 57 81 67 Q80 76 75 78 Q71 70 71 60 Z'],
    ['hams', 'M50 100 Q62 98 66 106 Q66 117 56 119 Q50 119 50 109 Z'],
    ['hams', 'M51 122 Q62 121 64 127 Q65 141 60 150 Q54 150 52 142 Q50 133 51 122 Z'],
    ['calves', 'M52 154 Q61 154 62 160 Q61 174 57 186 Q53 178 52 164 Z'],
  ];
  // The parts no group owns: head, neck, hands and the outline that holds the figure together.
  const BASE = 'M50 4 a10 10 0 1 0 0.01 0 Z M44 26 L56 26 L58 32 L42 32 Z M36 34 Q50 30 64 34 L68 56 L64 100 L36 100 L32 56 Z '
    + 'M24 52 Q20 80 21 108 L26 110 Q28 84 30 56 Z M76 52 Q80 80 79 108 L74 110 Q72 84 70 56 Z '
    + 'M38 100 L62 100 L64 140 L60 190 L40 190 L36 140 Z';

  function bodySvg(o) {
    const opt = o || {};
    const prim = opt.primary || [], sec = opt.secondary || [], heat = opt.heat || null;
    const cls = (g) => 'wcm-r' + (prim.includes(g) ? ' p' : sec.includes(g) ? ' s' : '') + (heat ? ' h' + (heat[g] | 0) : '');
    const half = (list, g) => list.map(([k, d]) => '<path class="' + cls(k) + '" data-m="' + k + '" d="' + d + '"/>').join('');
    const fig = (list) => '<path class="wcm-base" d="' + BASE + '"/>' + half(list) + '<g transform="matrix(-1 0 0 1 100 0)">' + half(list) + '</g>';
    const said = prim.length ? 'Muscles worked: ' + prim.map((g) => LABEL[g]).join(', ') + (sec.length ? '. Also: ' + sec.map((g) => LABEL[g]).join(', ') : '') + '.'
      : heat ? 'Hard sets this week by muscle. ' + GROUPS.map((g) => LABEL[g] + ' ' + ['none', 'low', 'building', 'plenty'][heat[g] | 0]).join(', ') + '.' : 'Body map.';
    return '<svg class="wcm" viewBox="0 0 200 192" role="img" aria-label="' + esc(said) + '" focusable="false">'
      + '<g>' + fig(FRONT) + '</g><g transform="translate(100 0)">' + fig(BACK) + '</g></svg>';
  }

  const api = { GROUPS, LABEL, IMG_DIR, groupsOf, mediaFor, heatLevels, bodySvg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachMedia = api;
})(typeof window !== 'undefined' ? window : null);
