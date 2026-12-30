/**
 * house-walk.js: a guided walk around the outside of a house, one photo per stop (flag guidedHouseWalk, off;
 * 2026-12-29).
 *
 * Eight stops: the front, each corner and each side, going round once so nobody walks a side twice. On gutter,
 * siding and storm jobs each side also gets one close-up of its gutter. The list, the skip reasons, the saving and
 * the camera are the ones the job photo lists use (roof-check-photos.js); this file holds the stops, which jobs get
 * the gutters, which jobs start the walk by themselves, and what is drawn over the live picture: an outline to line
 * the house up with, a small plan of the house from above showing where to stand, and a level.
 *
 * Which side a photo shows is its own tag and its location, so the gallery, the reports and the photos held on the
 * phone with no signal need nothing new. A gutter close-up is also tagged `gutter` and a straight side `sides_all`,
 * so the roof check and the storm list count it too. Right and left are as you face the front of the house.
 *
 * Saved on the lead only when a stop is skipped or the walk is started again: photoLists.{jobId}.house_walk
 * { skip, why, since, at, by }. Where to pick up again comes from the photos themselves, never from a saved place.
 *
 * The level is how far the phone is turned, from the phone's own motion sensor, and no more than that: it cannot
 * tell which way the camera points, so nothing here says so. No sensor, or a no, and the walk works without it.
 * An iPhone asks before it shares the sensor and only answers a tap, so there it has its own button.
 *
 * The rules are pure: tests/house-walk-2026-12-29.test.js.
 */
(function (root) {
  'use strict';
  var FLAG = 'guidedHouseWalk';
  const D = (root && root.NBDPhotoLists) || (typeof require === 'function' ? require('./photo-lists-data.js') : null);
  if (!D || (root && root.NBDHouseWalk)) return;
  const ID = 'house_walk', NAME = 'Walk around the house', NONE = 'None here';

  const CORNER = 'Stand off the corner. Two sides in view, roof to ground.';
  const SIDE = 'Stand back and face it straight on. Corner to corner, roof to ground.';
  const GUTTER = 'Step in closer. The gutter on this side, end to end, with a downspout in view.';
  const stop = (id, label, loc, tip, draw, x) => Object.assign({ id, label, loc, tip, draw, group: 'Around the house, to the right', need: 1, must: true, no: NONE, when: '' }, x);
  const side = { also: ['sides_all'] }, gutter = { also: ['gutter'], gutter: true };
  // In walking order: front, then round by the right side. `at` = where to stand on the plan (front at the bottom).
  const STOPS = [
    stop('house_front', 'Front of house', 'Front of House', 'Stand back at the street. The whole front, roof to ground.', 'front', { no: '', also: side.also, at: [60, 107] }),
    stop('gutter_front', 'Front gutter', 'Front Gutter', GUTTER, 'gutter', Object.assign({ at: [60, 95] }, gutter)),
    stop('corner_front_right', 'Front right corner', 'Front Right Corner', CORNER, 'corner', { at: [103, 103] }),
    stop('side_right', 'Right side', 'Right Side of House', SIDE, 'side', Object.assign({ at: [107, 60] }, side)),
    stop('gutter_right', 'Right gutter', 'Right Gutter', GUTTER, 'gutter', Object.assign({ at: [95, 60] }, gutter)),
    stop('corner_back_right', 'Back right corner', 'Back Right Corner', CORNER, 'corner', { at: [103, 17], flip: true }),
    stop('side_back', 'Back of house', 'Back of House', SIDE, 'back', Object.assign({ at: [60, 13] }, side)),
    stop('gutter_back', 'Back gutter', 'Back Gutter', GUTTER, 'gutter', Object.assign({ at: [60, 25] }, gutter)),
    stop('corner_back_left', 'Back left corner', 'Back Left Corner', CORNER, 'corner', { at: [17, 17] }),
    stop('side_left', 'Left side', 'Left Side of House', SIDE, 'side', Object.assign({ at: [13, 60] }, side)),
    stop('gutter_left', 'Left gutter', 'Left Gutter', GUTTER, 'gutter', Object.assign({ at: [25, 60] }, gutter)),
    stop('corner_front_left', 'Front left corner', 'Front Left Corner', CORNER, 'corner', { at: [17, 103], flip: true }),
  ];
  const stopOf = (id) => STOPS.find((s) => s.id === id) || null;
  /** What a photo of this stop is saved with. */
  const partOf = (id) => { const s = stopOf(id); return { id: s.id, tags: [s.id].concat(s.also || []), location: s.loc }; };

  // ── which jobs ───────────────────────────────────────────────────────
  const ALIAS = { roof: 'roofing', windows: 'windows_doors', fascia: 'fascia_soffit' };
  const FROM_TEMPLATE = { roof: 'roofing', siding: 'siding', gutters: 'gutters' };
  // A made-up trade, so a template that lands on no list is not taken for a roof.
  const tradeOf = (id) => FROM_TEMPLATE[D.autoList({ stage: 'contract_signed', trades: ['none'] }, [id])];
  const STORM = ['hail', 'wind', 'hail_and_wind', 'tree_impact'];
  /** { auto: the walk starts by itself, gutters: the four gutter close-ups are on it }. */
  function kindOf(lead, templateIds) {
    const l = lead || {}, trades = {};
    (Array.isArray(l.trades) ? l.trades : []).map(D.slug).filter(Boolean).forEach((t) => { trades[ALIAS[t] || t] = 1; });
    (Array.isArray(templateIds) ? templateIds : []).forEach((id) => { const t = tradeOf(id); if (t) trades[t] = 1; });
    const storm = D.autoList(l, templateIds) === 'storm' || l.jobType === 'insurance' || /^insurance_/.test(l.fundingType || '') || STORM.indexOf(l.lossCause) !== -1;
    return { auto: !!trades.siding || Object.keys(trades).length > 1, gutters: !!(trades.siding || trades.gutters || storm) };
  }
  const shotsFor = (lead, templateIds) => (kindOf(lead, templateIds).gutters ? STOPS : STOPS.filter((s) => !s.gutter));

  // ── the level ────────────────────────────────────────────────────────
  /**
   * How far the phone is turned, from the two tilt angles a browser gives (degrees). Those angles flip about when the
   * phone is held upright, so it goes by which way is up instead. Held sideways counts as level too.
   * null = no reading, or the phone points too far up or down for the question to mean anything.
   */
  function levelOf(beta, gamma) {
    if (typeof beta !== 'number' || typeof gamma !== 'number' || !isFinite(beta) || !isFinite(gamma)) return null;
    const b = beta * Math.PI / 180, g = gamma * Math.PI / 180;
    const x = -Math.cos(b) * Math.sin(g), y = Math.sin(b), z = Math.cos(b) * Math.cos(g);
    if (Math.abs(z) > 0.87) return null;
    const a = Math.atan2(x, y) * 180 / Math.PI, turn = a - 90 * Math.round(a / 90);
    return { turn, level: Math.abs(turn) <= 2, words: Math.abs(turn) <= 2 ? 'Level' : 'Turn the phone a little ' + (turn > 0 ? 'right' : 'left') };
  }

  // ── the drawings (our own) ───────────────────────────────────────────
  const GROUND = 'M12 192H288';
  const DRAW = {
    front: 'M44 192V112H256V192M30 112L72 52H228L270 112ZM138 192V148H162V192M66 134H98V160H66ZM202 134H234V160H202Z',
    back: 'M44 192V112H256V192M30 112L72 52H228L270 112ZM70 134H102V160H70ZM150 192V144H206V192M178 144V192',
    side: 'M74 192V108H226V192M58 118L150 42L242 118M136 126H164V154H136Z',
    corner: 'M186 98V200M186 98L42 112V184L186 200L262 187V110M178 98L222 46L268 114M222 46L88 62L34 114',
    gutter: 'M18 70L284 70M24 84H276V108H24ZM236 108V126L224 138V206M256 108V132L244 144V206',
  };
  /** The outline to line the house up with. */
  function outline(id) {
    const s = stopOf(id);
    if (!s) return '';
    const d = (s.draw === 'gutter' || s.draw === 'corner' ? '' : GROUND) + DRAW[s.draw];
    return '<svg viewBox="0 0 300 220" aria-hidden="true" focusable="false"><g' + (s.flip ? ' transform="translate(300 0) scale(-1 1)"' : '') + '><path class="hw-halo" d="' + d + '"/><path class="hw-line" d="' + d + '"/></g></svg>';
  }
  /** The house from above, front at the bottom: filled = has a photo, ring = still to do, the big one = stand here. */
  function plan(id, rows) {
    const now = stopOf(id), dots = (rows || []).filter((r) => r.id !== id && stopOf(r.id)).map((r) => {
      const s = stopOf(r.id);
      return '<circle class="hw-dot' + (r.done ? ' is-done' : r.off ? ' is-off' : '') + '" cx="' + s.at[0] + '" cy="' + s.at[1] + '" r="' + (s.gutter ? 3 : 4.5) + '"/>';
    }).join('');
    let here = '';
    if (now) {
      const [x, y] = now.at, far = Math.hypot(60 - x, 60 - y), dx = (60 - x) / far, dy = (60 - y) / far, n = (v) => Math.round(v * 10) / 10;
      const reach = now.gutter ? 11 : 22, tip = (k) => n(x + dx * reach - dy * reach * k / 2) + ' ' + n(y + dy * reach + dx * reach * k / 2);
      here = '<path class="hw-view" d="M' + x + ' ' + y + 'L' + tip(1) + 'L' + tip(-1) + 'Z"/><circle class="hw-here" cx="' + x + '" cy="' + y + '" r="8"/>';
    }
    return '<svg class="hw-plan" viewBox="0 0 120 120" aria-hidden="true" focusable="false"><path class="hw-house" d="M36 36H84V84H36ZM36 60H84M54 84V88H66V84"/>' + dots + here + '<text x="60" y="77">Front</text></svg>';
  }
  /** Beside the words in the camera's panel. */
  const place = (id, rows) => { const at = (rows || []).findIndex((r) => r.id === id); return at === -1 ? '' : 'stop ' + (at + 1) + ' of ' + rows.length; };

  const api = { FLAG, ID, NAME, STOPS, stopOf, partOf, kindOf, shotsFor, levelOf, outline, plan, place };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document) return;

  // ═══ over the live picture ═══════════════════════════════════════════
  const doc = root.document, TILT = 'deviceorientation';
  let box = null, drawn = '', heard = null, asked = false, granted = false, said = '';
  const sensor = () => root.DeviceOrientationEvent;
  const mustAsk = () => !!sensor() && typeof sensor().requestPermission === 'function';
  /** Only an iPhone has to be asked, and only a tap may ask it: true while its button should show. */
  api.canAsk = () => mustAsk() && !asked;
  function onTilt(ev) {
    const bar = box && box.querySelector('.hw-level');
    if (!bar) return;
    const l = levelOf(ev.beta, ev.gamma), words = l ? l.words : '';
    bar.hidden = !l;
    if (!l) { said = ''; return; }
    if (words !== said) { said = words; bar.querySelector('span').textContent = words; bar.classList.toggle('is-level', l.level); }
    bar.querySelector('i').style.transform = 'rotate(' + (l.level ? 0 : Math.round(l.turn)) + 'deg)';
  }
  function listen() {
    if (heard || !box || !sensor() || (mustAsk() && !granted)) return;
    heard = onTilt; root.addEventListener(TILT, heard);
  }
  /** Call it straight from the tap. */
  api.askLevel = function () {
    asked = true;
    let p;
    try { p = Promise.resolve(sensor().requestPermission()); } catch (e) { p = Promise.resolve(''); }
    return p.then((r) => { granted = r === 'granted'; listen(); }, () => {});
  };
  api.mount = function (view) {
    api.unmount();
    box = doc.createElement('div'); box.className = 'hw-over';
    box.innerHTML = '<div class="hw-draw"></div><div class="hw-level" hidden><i></i><span></span></div>';
    view.appendChild(box);
    listen();
  };
  api.aim = function (id) { if (box && id !== drawn) { drawn = id; box.querySelector('.hw-draw').innerHTML = outline(id); } };
  api.unmount = function () {
    if (heard) root.removeEventListener(TILT, heard);
    if (box) box.remove();
    box = null; heard = null; drawn = ''; said = '';
  };
  root.NBDHouseWalk = api;
  if (root.ScriptLoader) root.ScriptLoader.load('css/house-walk.css?v=1');
  if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh();
})(typeof window !== 'undefined' ? window : null);
