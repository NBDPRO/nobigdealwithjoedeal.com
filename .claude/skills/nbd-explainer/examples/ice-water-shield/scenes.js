// Ice and water shield episode: why the first few feet of a roof need it.
// A cross-section of the eave carries the story (heat, melt, ice dam, water
// backing up under the shingles, the membrane sealing the deck), with three
// of our own job photos where the script names a real place on a roof.
import { NBD, captions, chip, closing, eave, hook, photo, roof, stage, unit } from './nbd-kit.js';

const punch = (s, at, y, zoom = 1.06) => s.short.punch(at, { x: s.cx, y: y ?? s.cy, zoom, hold: 0.7 });
const full = { heat: 1, snow: 0.6, run: 1, freeze: 1, pool: 1 };

export default {
  hook(s) {
    s.camera([...punch(s, 'leaks', s.cy, 1.03), ...punch(s, 'edge', s.cy, 1.03), ...punch(s, 'why', s.cy, 1.03)]);
    stage(s);
    const u = unit(s);
    hook(s, 'Winter leaks start\nat the *edge*.', { kicker: 'Roof check', y: s.safe.y + s.safe.h * 0.19, size: u * 10.5 });
    eave(s, {
      at: 0,
      w: s.safe.w * 0.86,
      y: s.safe.y + s.safe.h * 0.58,
      state: () => ({ heat: 0.6, snow: 1, freeze: 1, pool: 0.6, run: s.p('#why', 0.5) }),
    });
    captions(s);
  },

  dam(s) {
    s.camera([...punch(s, 'up'), ...punch(s, 'eave', s.cy, 1.04), ...punch(s, 'ice'), ...punch(s, 'behind', s.cy, 1.04)]);
    stage(s);
    const e = eave(s, {
      at: -1,
      y: s.safe.y + s.safe.h * 0.38,
      state: () => ({
        heat: s.p('#heat', 0.6),
        snow: 1 - s.p('#heat', 2) * 0.4,
        run: s.p('#run', 0.5),
        freeze: s.p('#freeze', 0.9),
        pool: s.p('#pool', 0.8),
      }),
    });
    chip(s, 'Warm attic', { x: e.warm.x, y: e.warm.y, at: '#heat', overlap: true });
    chip(s, 'Cold eave', { x: e.cold.x + 90, y: e.cold.y, at: '#run', overlap: true });
    chip(s, 'Ice dam', { y: s.safe.y + s.safe.h * 0.76, at: '#freeze', accent: true });
    captions(s);
  },

  back(s) {
    s.camera([...punch(s, 'shingles#1'), ...punch(s, 'shed'), ...punch(s, 'deck', s.cy, 1.04), ...punch(s, 'rain')]);
    stage(s);
    eave(s, {
      at: -1,
      y: s.safe.y + s.safe.h * 0.38,
      state: () => ({ ...full, back: s.p('#back', 1.4), leak: s.p('#rot', 0.6) }),
    });
    chip(s, 'Shingles shed downhill', { y: s.safe.y + s.safe.h * 0.76, at: '#downhill', out: '#rot' });
    chip(s, 'Leak inside', { y: s.safe.y + s.safe.h * 0.76, at: '#rot', out: '#wind', accent: true });
    photo(s, 'assets/photos/rotted-eave.jpg', { y: s.safe.y + s.safe.h * 0.38, w: s.safe.w * 0.98, at: '#wind', label: 'Rotted eave, real roof', overlap: true });
    captions(s);
  },

  shield(s) {
    s.camera([...punch(s, 'water'), ...punch(s, 'self-sticking', s.cy, 1.03), ...punch(s, 'membrane', s.cy, 1.04), ...punch(s, 'bonds'), ...punch(s, 'nails', s.cy, 1.04), ...punch(s, 'vents', s.safe.y + s.safe.h * 0.5, 1.03)]);
    stage(s);
    eave(s, {
      at: -1,
      y: s.safe.y + s.safe.h * 0.38,
      state: () => ({ heat: 1, snow: 0.6, freeze: 1, pool: 1, back: 0.5, shield: s.p('#shield', 1.2), seal: s.p('#seal', 1.4) }),
    });
    chip(s, 'Ice and water shield', { y: s.safe.y + s.safe.h * 0.76, at: '#shield', out: '#where', accent: true });
    chip(s, 'Eaves', { y: s.safe.y + s.safe.h * 0.76, at: '#where', out: '#valleys', accent: true });
    photo(s, 'assets/photos/valley-eave.jpg', { y: s.safe.y + s.safe.h * 0.38, w: s.safe.w * 0.98, at: '#valleys', out: '#pipes', label: 'Valleys', overlap: true });
    photo(s, 'assets/photos/vents.jpg', { y: s.safe.y + s.safe.h * 0.38, w: s.safe.w * 0.98, at: '#pipes', label: 'Around vents and skylights', overlap: true });
    captions(s);
  },

  turn(s) {
    s.camera([...punch(s, 'see'), ...punch(s, 'ask', s.cy, 1.04)]);
    s.short.interrupt('#turn', { flash: false });
    stage(s);
    const u = unit(s);
    s.text('Where does it go?', { x: s.cx, y: s.safe.y + s.safe.h * 0.1, size: u * 13, font: 'display', color: NBD.navy, at: '#turn' });
    roof(s, { at: '#hidden', w: s.safe.w * 0.8, y: s.safe.y + s.safe.h * 0.42, state: () => ({ xray: s.p('#ask', 0.8) }) });
    chip(s, 'Hidden under the shingles', { y: s.safe.y + s.safe.h * 0.72, at: '#hidden', out: '#ask' });
    chip(s, 'Ask before the job starts', { y: s.safe.y + s.safe.h * 0.72, at: '#ask', accent: true });
    captions(s);
  },

  cta(s) {
    s.camera([...punch(s, 'before', s.safe.y + s.safe.h * 0.25), ...s.short.punch(6.3, { x: s.cx, y: s.safe.y + s.safe.h * 0.6, zoom: 1.03, hold: 0.7 }), ...s.short.punch(10.7, { x: s.cx, y: s.safe.y + s.safe.h * 0.6, zoom: 1.03, hold: 0.7 })]);
    closing(s, 'Get a roof inspection', [
      { text: 'nobigdealwithjoedeal.com/inspect', at: '#site', mark: 5.2 },
      { text: '859-420-7382', at: '#phone', mark: 8.9 },
    ], { at: '#inspect' });
    captions(s);
  },
};
