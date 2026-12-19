// Test episode of the nbd-explainer skill: why a roof with no missing shingles
// can still be failing (broken seal strips and wind-creased tabs).
// Every scene changes the picture at least every 2 seconds, on a spoken cue.
import { NBD, beat, chip, closing, hook, shingles, stage, unit } from './nbd-kit.js';

export default {
  hook(s) {
    s.camera([...s.short.punch('missing', { x: s.cx, y: s.safe.y + s.safe.h * 0.4, zoom: 1.1, hold: 0.7 }), ...s.short.punch('failing', { x: s.cx, y: s.safe.y + s.safe.h * 0.4, zoom: 1.1, hold: 0.7 })]);
    stage(s);
    hook(s, 'No missing shingles. Still *failing*.', { kicker: 'Roof check' });
    // The roof looks whole on the first frame; the top tab starts to lift on "failing".
    shingles(s, { at: 0, y: s.safe.y + s.safe.h * 0.66, state: () => ({ lift: s.p('#fail', 0.8) * 0.6 }) });
    s.short.jolt('#fail');
  },

  seal(s) {
    s.camera([...s.short.punch('holds', { x: s.cx, y: s.safe.y + s.safe.h * 0.4, zoom: 1.1, hold: 0.7 }), ...s.short.punch('tab#2', { x: s.cx, y: s.safe.y + s.safe.h * 0.55, zoom: 1.05, hold: 0.7 })]);
    stage(s);
    const u = unit(s);
    const d = shingles(s, {
      at: -1,
      y: s.safe.y + s.safe.h * 0.36,
      state: () => ({ seal: s.p('#strip', 0.6), lift: 0.6 + s.p('#lift', 0.8) * 0.4 }),
    });
    s.text('Seal strip', { x: s.cx, y: d.top - u * 6, size: u * 8, font: 'body', bold: true, color: NBD.orange, at: '#strip' });
    const y = d.bottom + u * 14;
    chip(s, 'Heat', { x: s.cx - s.safe.w * 0.3, y, at: '#heat' });
    chip(s, 'Age', { x: s.cx, y, at: '#age' });
    chip(s, 'Dust', { x: s.cx + s.safe.w * 0.3, y, at: '#dust' });
    beat(s, 'wind', 'Tab lifts', { at: '#lift', y: s.safe.y + s.safe.h * 0.8, size: u * 12 });
  },

  crease(s) {
    s.camera([...s.short.punch('the#1', { x: s.cx, y: s.safe.y + s.safe.h * 0.36, zoom: 1.1, hold: 0.7 }), ...s.short.punch('line', { x: s.cx, y: s.safe.y + s.safe.h * 0.36, zoom: 1.1, hold: 0.7 }), ...s.short.punch('crack', { x: s.cx, y: s.safe.y + s.safe.h * 0.4, zoom: 1.1, hold: 0.7 })]);
    stage(s);
    const u = unit(s);
    const d = shingles(s, {
      at: -1,
      y: s.safe.y + s.safe.h * 0.36,
      state: () => ({
        seal: 1,
        lift: 1,
        fold: s.p('#bend', 0.7),
        crease: s.p('#crease', 0.6),
        crack: s.p('#crack', 0.8),
      }),
    });
    const y = d.bottom + u * 16;
    chip(s, 'Folded back', { y, at: '#bend', out: '#crease' });
    chip(s, 'Creased', { y, at: '#crease', out: '#crack', accent: true });
    chip(s, 'Cracked mat', { y, at: '#crack', out: '#water' });
    chip(s, 'Water gets in', { y, at: '#water', accent: true });
  },

  look(s) {
    s.camera([...s.short.punch('tabs', { x: s.cx, y: s.safe.y + s.safe.h * 0.5, zoom: 1.1, hold: 0.7 })]);
    stage(s);
    const u = unit(s);
    beat(s, 'house', 'From the ground', { at: '#ground', out: '#close', y: s.safe.y + s.safe.h * 0.45 });
    beat(s, 'search', 'Up close', { at: '#close', y: s.safe.y + s.safe.h * 0.4, size: u * 26 });
    chip(s, 'Creases + loose tabs', { y: s.safe.y + s.safe.h * 0.8, at: '#marks', accent: true });
  },

  turn(s) {
    s.camera([...s.short.punch('tabs', { x: s.cx, y: s.safe.y + s.safe.h * 0.3, zoom: 1.1, hold: 0.7 }), ...s.short.punch('usually', { x: s.cx, y: s.safe.y + s.safe.h * 0.35, zoom: 1.1, hold: 0.7 })]);
    s.short.interrupt('#turn', { flash: false });
    stage(s);
    const u = unit(s);
    s.text('Reseal or replace?', { x: s.cx, y: s.safe.y + s.safe.h * 0.12, size: u * 13, font: 'display', color: NBD.navy, at: '#turn' });
    chip(s, 'Unsealed tab: reseal', { y: s.safe.y + s.safe.h * 0.28, at: '#reseal' });
    chip(s, 'Creased: replace', { y: s.safe.y + s.safe.h * 0.4, at: '#replace', accent: true });
    s.text('It depends on', { x: s.cx, y: s.safe.y + s.safe.h * 0.54, size: u * 6.5, font: 'body', color: NBD.grey, at: '#fit' });
    chip(s, 'Compatibility', { y: s.safe.y + s.safe.h * 0.65, at: 'compatibility' });
    chip(s, 'Availability', { y: s.safe.y + s.safe.h * 0.77, at: '#avail' });
    chip(s, 'Repairability', { y: s.safe.y + s.safe.h * 0.89, at: '#repair' });
  },

  cta(s) {
    s.camera([...s.short.punch('before', { x: s.cx, y: s.safe.y + s.safe.h * 0.25, zoom: 1.1, hold: 0.7 }), ...s.short.punch(10.7, { x: s.cx, y: s.safe.y + s.safe.h * 0.6, zoom: 1.03, hold: 0.7 })]);
    closing(s, 'Get a roof inspection', [
      { text: 'nobigdealwithjoedeal.com/inspect', at: '#site', mark: 5.2 },
      { text: '859-420-7382', at: '#phone', mark: 8.9 },
    ], { at: '#inspect' });
  },
};
