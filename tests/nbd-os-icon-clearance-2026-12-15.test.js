/**
 * tests/nbd-os-icon-clearance-2026-12-15.test.js — open NBD OS windows
 * covered the desktop icons (Joe's live run, 2026-12-15: the Pipeline and
 * Estimates windows hid the Job Templates icon, so both had to be closed
 * before it could be clicked).
 *
 * Root cause: the window cascade (layouts/os-wm-logic.js cascadeFrac) opened
 * every new window 6% from the left edge, on top of the icon columns, which
 * run down the left of the desk and wrap into 4-5 columns.
 *
 *   1. pure: iconBand() turns the icons' right edge into a share of the desk;
 *      cascadeFrac(n, band) / freeCascade(wins, band) start right of it and
 *      stay on screen; no band keeps the original cascade exactly
 *   2. pure: onDefaultSlot() spots a window nobody moved or resized (still on
 *      the original cascade slot) and leaves a placed / snapped one alone
 *   3. desk (harness): a launched window opens clear of the icons
 *   4. desk: a restored window still on an old default slot moves beside the
 *      icons; one the member dragged stays where it was
 *   5. desk: a remembered rect on an old default slot reopens beside the icons
 *   6. control: with no icon layout measured (no band) nothing moves
 *   7. the install banner anchors above the OS taskbar and the New version bar
 *
 * Run: node tests/nbd-os-icon-clearance-2026-12-15.test.js
 */
'use strict';
const path = require('path');
const H = require('./lib/nbd-os-home-harness.js');
const WM = require(path.join(H.ROOT, 'docs/pro/js/layouts/os-wm-logic.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + String(detail).slice(0, 300) : '')); }
}
const J = JSON.stringify;
const near = (a, b) => Math.abs(a - b) < 0.0011;

console.log('pure: the icon band and the cascade');
ok('iconBand: right edge plus the gap over the desk width', WM.iconBand(392, 1280, 12) === Math.round((404 / 1280) * 10000) / 10000, WM.iconBand(392, 1280, 12));
ok('iconBand: nothing measured is 0', WM.iconBand(0, 1280, 12) === 0 && WM.iconBand(NaN, 1280) === 0 && WM.iconBand(300, 0) === 0);
ok('iconBand: never past the whole desk', WM.iconBand(5000, 1280, 12) === 1);
for (let k = 0; k < 6; k++) {
  const legacy = WM.cascadeFrac(k);
  const same = WM.cascadeFrac(k, 0);
  if (J(legacy) !== J(same)) ok('no band keeps the original cascade (slot ' + k + ')', false, J(same));
}
ok('no band keeps the original cascade (all six slots)', [0, 1, 2, 3, 4, 5].every((k) => J(WM.cascadeFrac(k)) === J(WM.cascadeFrac(k, 0))));
ok('control: the original cascade starts on top of the icons (x 0.06)', near(WM.cascadeFrac(0).x, 0.06));
const band = WM.iconBand(392, 1280, 12);
const slots = [0, 1, 2, 3, 4, 5].map((k) => WM.cascadeFrac(k, band));
ok('with a band every slot starts right of the icons', slots.every((f) => f.x >= band - 0.0001), J(slots));
ok('…and stays fully on the desk', slots.every((f) => f.x + f.w <= 1.0001 && f.y + f.h <= 1.0001), J(slots));
ok('…still a cascade (each slot further right, never higher)', slots.every((f, i) => i === 0 || (f.x > slots[i - 1].x && f.y >= slots[i - 1].y)), J(slots));
ok('…never under the minimum size', slots.every((f) => f.w >= WM.MIN_W && f.h >= WM.MIN_H), J(slots));
const taken = [{ id: 'a', x: slots[0].x, y: slots[0].y, w: slots[0].w, h: slots[0].h, zone: null }];
ok('freeCascade(wins, band) skips a slot already taken beside the icons', WM.freeCascade(taken, band) === 1, WM.freeCascade(taken, band));
ok('control: freeCascade with no band still compares the original slots', WM.freeCascade([Object.assign({ id: 'a', zone: null }, WM.cascadeFrac(0))]) === 1);

console.log('pure: a window nobody moved');
ok('a window on an original slot at its opening size is a default', [0, 1, 2, 3, 4, 5].every((k) => WM.onDefaultSlot(WM.cascadeFrac(k))));
ok('a moved window is not', !WM.onDefaultSlot({ x: 0.4, y: 0.05, w: 0.62, h: 0.78 }));
ok('a resized window on the slot is not', !WM.onDefaultSlot({ x: 0.06, y: 0.05, w: 0.5, h: 0.78 }));
ok('a snapped or maximised window is not', !WM.onDefaultSlot(Object.assign({ zone: 'left' }, WM.cascadeFrac(0))) && !WM.onDefaultSlot(Object.assign({ zone: 'max' }, WM.cascadeFrac(0))));
ok('a slot beside the icons is not (so it is never moved twice)', !WM.onDefaultSlot(slots[0]));
ok('nothing is not', !WM.onDefaultSlot(null) && !WM.onDefaultSlot({}));

// ── the desk, in the harness ──
// Icons are drawn in a strip whose right edge is ICON_RIGHT px from the desk's
// left; the desk itself is the harness's 1280 x 800.
const ICON_RIGHT = 392;
function desk(osState, measured) {
  const T = H.makeWin({ surface: 'desktop', home: { desk: [], phone: [] }, nav: ['pipeline', 'estimates', 'job-templates'] });
  const W = T.W, doc = T.document;
  if (osState) {
    const base = W.LayoutEngine.prefs;
    W.LayoutEngine.prefs = function () { const p = base.call(this); p.user.layoutState.os = JSON.parse(J(osState)); return p; };
  }
  if (measured !== false) {
    const proto = Object.getPrototypeOf(doc.createElement('div'));
    const plain = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function () {
      if (this.classList && this.classList.contains('os-icon')) return { left: 16, top: 16, width: 88, height: 92, right: ICON_RIGHT, bottom: 108 };
      return Object.assign({ right: 1280, bottom: 800 }, plain.call(this));
    };
  }
  // every element records the custom properties layouts/os.js draws a window with
  const make = doc.createElement.bind(doc);
  doc.createElement = function (tag) {
    const el = make(tag);
    el.__geo = {};
    el.style.setProperty = (k, v) => { el.__geo[k] = Number(v); };
    return el;
  };
  W._impl.mount({ surface: 'desktop' });
  T.fire(0);
  const rec = (id) => {
    const el = doc.querySelector('.os-win[data-win="' + id + '"]');
    if (!el || !el.__geo) return null;
    const g = el.__geo;
    return { x: g['--wx'], y: g['--wy'], w: g['--ww'], h: g['--wh'] };
  };
  const launch = (id) => { H.click(T.dom, doc.querySelector('[data-osapp="' + id + '"]')); T.fire(0); };
  const lastSave = () => { T.fire(700); const s = (W._saves || []).filter((x) => x.layoutState && x.layoutState.os); return s.length ? s[s.length - 1].layoutState.os : null; };
  return { T, W, doc, rec, launch, lastSave };
}
const deskBand = WM.iconBand(ICON_RIGHT, 1280, 12);

console.log('desk: a launched window opens clear of the icons');
{
  const D = desk(null);
  ok('control: the icons are on the desk', D.doc.querySelectorAll('.os-icon').length > 0);
  D.launch('pipeline');
  const a = D.rec('pipeline');
  ok('the first window opens right of the icon strip', !!a && a.x >= deskBand - 0.0001, J(a));
  D.launch('estimates');
  const b = D.rec('estimates');
  ok('the second does too, on the next cascade slot', !!b && b.x >= deskBand - 0.0001 && b.x > a.x && b.y > a.y, J(b));
  ok('…both fully on the desk', a.x + a.w <= 1.0001 && b.x + b.w <= 1.0001, J([a, b]));
}

console.log('desk: windows restored from an earlier session');
{
  const old = WM.cascadeFrac(0);
  const placed = { x: 0.02, y: 0.3, w: 0.4, h: 0.5 };   // the member dragged this one over the icons on purpose
  const D = desk({ v: 1, wins: [
    Object.assign({ id: 'pipeline', z: 1, min: false, zone: null, desk: 0 }, old),
    Object.assign({ id: 'estimates', z: 2, min: false, zone: null, desk: 0 }, placed),
  ], focus: 'estimates' });
  const p = D.rec('pipeline'), e = D.rec('estimates');
  ok('a window still on the old default slot moves beside the icons', !!p && p.x >= deskBand - 0.0001, J(p));
  ok('a window the member placed stays where they put it', !!e && near(e.x, placed.x) && near(e.y, placed.y) && near(e.w, placed.w), J(e));
  const os = D.lastSave();
  const saved = os && (os.wins || []).find((w) => w.id === 'pipeline');
  ok('the new place is saved, so the next visit opens it there', !!saved && saved.x >= deskBand - 0.0001, J(os && os.wins));
}

console.log('desk: a remembered window rect');
{
  const D = desk({ v: 1, wins: [], idle: true, rects: { pipeline: WM.cascadeFrac(0), estimates: { x: 0.5, y: 0.1, w: 0.4, h: 0.6 } } });
  D.launch('pipeline');
  const p = D.rec('pipeline');
  ok('a remembered rect on the old default slot reopens beside the icons', !!p && p.x >= deskBand - 0.0001, J(p));
  D.launch('estimates');
  const e = D.rec('estimates');
  ok('a remembered rect the member chose reopens where it was', !!e && near(e.x, 0.5) && near(e.w, 0.4), J(e));
}

console.log('control: no icon layout measured');
{
  const D = desk({ v: 1, wins: [Object.assign({ id: 'pipeline', z: 1, min: false, zone: null, desk: 0 }, WM.cascadeFrac(0))], focus: 'pipeline' }, false);
  const p = D.rec('pipeline');
  ok('with no band the restored window keeps its place', !!p && near(p.x, 0.06), J(p));
  D.launch('estimates');
  const e = D.rec('estimates');
  ok('…and a new window takes the original cascade', !!e && near(e.x, WM.cascadeFrac(1).x), J(e));
}

console.log('the install banner clears the OS taskbar and the New version bar');
{
  const src = H.noComments(H.read('docs/pro/js/pwa-install-nudge.js'));
  const m = src.match(/\[([^\]]*'mobile-nav'[^\]]*)\]\.forEach/);
  const list = m ? m[1] : '';
  ok('the banner anchors above the OS taskbar and the New version bar', list.indexOf("'.os-taskbar'") !== -1 && list.indexOf("'nbdUpdateBar'") !== -1, list);
  const css = H.noComments(H.read('docs/pro/css/layouts/os.css'));
  ok('on the OS desk both sit bottom-right, above the taskbar', /\[data-os-surface="desk"\] #nbdUpdateBar \{[^}]*right: 16px !important;[^}]*bottom: calc\(52px/.test(css) && /\[data-os-surface="desk"\] #nbd-pwa-install-banner \{[^}]*left: calc\(100vw - 16px/.test(css));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
