// Seal-strip episode, v2 visuals: a detailed roof close-up that animates the
// seal strip, the lift, the wind fold, the crease, the crack and the water,
// with the kit's own big captions on top. Every scene changes the picture at
// least every 2 seconds, on a spoken cue or a camera punch.
import { NBD, captions, chip, closing, hook, magnifier, photo, roof, roofTabY, stage, unit } from './nbd-kit.js';

const punch = (s, at, y, zoom = 1.1) => s.short.punch(at, { x: s.cx, y, zoom, hold: 0.7 });

export default {
  hook(s) {
    const r = { y: s.safe.y + s.safe.h * 0.6, w: s.safe.w * 0.8 };
    s.camera([...punch(s, 'missing', s.cy, 1.03), ...punch(s, 'still', s.cy, 1.03)]);
    stage(s);
    const u = unit(s);
    hook(s, 'No missing shingles.\nStill *failing*.', { kicker: 'Roof check', y: s.safe.y + s.safe.h * 0.2, size: u * 10.5 });
    // The roof looks whole on frame one; on "failing" the wind catches a tab.
    roof(s, {
      at: 0,
      ...r,
      state: () => ({ wind: s.p('#fail', 0.4), lift: s.p('#fail', 0.6) * 0.35 }),
    });
    s.short.jolt('#fail');
    captions(s);
  },

  seal(s) {
    const u = unit(s);
    const r = { y: s.safe.y + s.safe.h * 0.36, w: s.safe.w * 0.86 };
    const mid = s.safe.y + s.safe.h * 0.5;
    s.camera([...punch(s, 'holds', roofTabY(r.w, r.y), 1.15), ...punch(s, 'tab#2', mid, 1.08)]);
    stage(s);
    roof(s, {
      at: -1,
      ...r,
      state: () => ({
        xray: s.p('#strip', 0.6) * (1 - s.p('#lift', 0.5) * 0.6),
        seal: s.p('#strip', 0.6),
        lift: s.p('#lift', 1.0),
        wind: s.p('#lift', 0.4),
      }),
    });
    const y = s.safe.y + s.safe.h * 0.69;
    const icon = (name, label, x, at) => s.icon(name, {
      x, y, size: u * 8, color: NBD.navy, weight: 2, bg: NBD.white, bgScale: 1.5,
      label, labelSize: u * 5.5, labelColor: NBD.navy, labelFont: 'body', at, out: '#lift', enter: 'pop',
    });
    icon('sun', 'Heat', s.cx - s.safe.w * 0.3, '#heat');
    icon('hourglass', 'Age', s.cx, '#age');
    icon('wind', 'Dust', s.cx + s.safe.w * 0.3, '#dust');
    chip(s, 'Bond broken', { y, at: '#lift', accent: true });
    captions(s);
  },

  crease(s) {
    const r = { y: s.safe.y + s.safe.h * 0.42, w: s.safe.w * 0.9 };
    const mid = s.safe.y + s.safe.h * 0.5;
    s.camera([...punch(s, 'the#1', mid, 1.1), ...punch(s, 'line', mid, 1.1), ...punch(s, 'crack', mid, 1.1)]);
    stage(s);
    roof(s, {
      at: -1,
      ...r,
      state: () => {
        const fold = s.p('#bend', 0.8);
        return {
          seal: 1,
          lift: 1,
          wind: 0.7 * (1 - fold * 0.6),
          fold,
          crease: s.p('#crease', 0.6),
          crack: s.p('#crack', 0.8),
          water: s.p('#water', 0.5),
        };
      },
    });
    const y = s.safe.y + s.safe.h * 0.77;
    chip(s, 'Folded back', { y, at: '#bend', out: '#crease' });
    chip(s, 'Creased', { y, at: '#crease', out: '#crack', accent: true });
    // A real wind-torn tab from one of our jobs, then back to the diagram.
    photo(s, 'assets/photos/torn-tab.jpg', { y: s.safe.y + s.safe.h * 0.38, w: s.safe.w * 0.94, at: '#crack', out: '#water', label: 'Torn tab, real roof', overlap: true });
    chip(s, 'Water gets in', { y, at: '#water', accent: true });
    captions(s);
  },

  look(s) {
    s.camera([...punch(s, 'tabs', s.cy, 1.04)]);
    stage(s);
    const u = unit(s);
    const y = s.safe.y + s.safe.h * 0.36;
    // From the ground: a real roof that looks whole.
    photo(s, 'assets/photos/looks-whole.jpg', { y, at: '#ground', out: '#close', label: 'Looks fine', accent: false });
    // Up close: the lens finds the loose tab.
    magnifier(s, {
      at: '#close',
      out: '#marks',
      x: s.cx,
      y,
      r: s.safe.w * 0.26,
      zoom: 1.6,
      state: () => ({ seal: 1, lift: 0.6, wind: 0.5 }),
    });
    s.text('Up close', { x: s.cx, y: y - s.safe.w * 0.26 - u * 5, size: u * 6, font: 'body', color: NBD.navy, at: '#close', out: '#marks' });
    // A real unsealed tab lifting by hand.
    photo(s, 'assets/photos/tab-lifts-by-hand.jpg', { y, at: '#marks', label: 'Lifts by hand' });
    captions(s);
  },

  turn(s) {
    s.camera([...punch(s, 'tabs', s.safe.y + s.safe.h * 0.3), ...punch(s, 'usually', s.safe.y + s.safe.h * 0.35)]);
    s.short.interrupt('#turn', { flash: false });
    stage(s);
    const u = unit(s);
    s.text('Reseal or replace?', { x: s.cx, y: s.safe.y + s.safe.h * 0.1, size: u * 13, font: 'display', color: NBD.navy, at: '#turn' });
    chip(s, 'Unsealed tab: reseal', { y: s.safe.y + s.safe.h * 0.24, at: '#reseal' });
    chip(s, 'Creased: replace', { y: s.safe.y + s.safe.h * 0.35, at: '#replace', accent: true });
    s.text('It depends on', { x: s.cx, y: s.safe.y + s.safe.h * 0.47, size: u * 6, font: 'body', color: NBD.grey, at: '#fit' });
    chip(s, 'Compatibility', { y: s.safe.y + s.safe.h * 0.57, at: 'compatibility' });
    chip(s, 'Availability', { y: s.safe.y + s.safe.h * 0.67, at: '#avail' });
    chip(s, 'Repairability', { y: s.safe.y + s.safe.h * 0.77, at: '#repair' });
    captions(s);
  },

  cta(s) {
    s.camera([...punch(s, 'before', s.safe.y + s.safe.h * 0.25), ...s.short.punch(10.7, { x: s.cx, y: s.safe.y + s.safe.h * 0.6, zoom: 1.03, hold: 0.7 })]);
    closing(s, 'Get a roof inspection', [
      { text: 'nobigdealwithjoedeal.com/inspect', at: '#site', mark: 5.2 },
      { text: '859-420-7382', at: '#phone', mark: 8.9 },
    ], { at: '#inspect' });
    captions(s);
  },
};
