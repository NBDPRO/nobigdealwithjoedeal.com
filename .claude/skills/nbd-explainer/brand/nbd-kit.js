// NBD explainer kit: scene helpers for No Big Deal Home Solutions shorts.
// Light editorial look on off-white, navy line work, orange for the one thing
// that matters. Copy this file into a video project next to scenes.js and
// import from './nbd-kit.js'. Every color here is from the locked palette;
// do not add others (the skill's visual check rejects them).

export const NBD = {
  navy: '#1a3057',
  navyDeep: '#12223d',
  orange: '#bd5728',
  offWhite: '#f5f3ef',
  grey: '#4c4c4d',
  rule: '#dfe2e7',
  white: '#ffffff',
};

// A hundredth of the short side of the content area.
export function unit(s) {
  return Math.min(s.safe.w, s.safe.h) / 100;
}

// The background of every scene: flat off-white with a faint drafting grid,
// like an architect's sheet. Call it first, right after s.camera.
export function stage(s, { pattern = 'grid' } = {}) {
  s.short.backdrop({
    color: NBD.offWhite,
    color2: NBD.offWhite,
    glow: NBD.offWhite,
    pattern,
    patternAlpha: 0.07,
    vignette: 0,
  });
}

// The first frame: a navy Bebas Neue title with orange keywords and a small
// navy kicker pill above it, there at 0 s (it is the cover). Drawn with
// s.text, because the s.short kit draws every word in Inter.
// Returns the title's box.
export function hook(s, title, { kicker = 'Roof check', y, size } = {}) {
  const u = unit(s);
  const ty = y ?? s.safe.y + s.safe.h * 0.24;
  if (kicker) {
    s.text(kicker.toUpperCase(), {
      x: s.cx,
      y: ty - u * 15,
      size: u * 6.4,
      font: 'body',
      bold: true,
      color: NBD.white,
      bg: NBD.navy,
      padding: u * 1.8,
      radius: u * 4,
      at: 0,
      enter: 'none',
    });
  }
  return s.text(title.toUpperCase(), {
    x: s.cx,
    y: ty + u * 4,
    size: size ?? u * 15,
    font: 'display',
    color: NBD.navy,
    mark: NBD.orange,
    maxWidth: s.safe.w * 0.94,
    lineHeight: 1.0,
    at: 0,
    enter: 'none',
  });
}

// One big icon with a label, centered, on a cue. Navy by default.
export function beat(s, icon, label, { at, out, color = NBD.navy, y, size } = {}) {
  const u = unit(s);
  return s.icon(icon, {
    x: s.cx,
    y: y ?? s.safe.y + s.safe.h * 0.55,
    size: size ?? u * 30,
    color,
    weight: 1.75,
    label,
    labelSize: u * 8,
    labelColor: NBD.navy,
    labelFont: 'body',
    at,
    out,
    exit: out === undefined ? undefined : 'none',
    enter: 'pop',
  });
}

// A short label on a white card with a thin navy rule, for one word the
// voice says ("Heat", "Age", "Dust"). Returns its box.
export function chip(s, text, { x, y, at, out, accent = false, overlap } = {}) {
  const u = unit(s);
  return s.text(text, {
    x: x ?? s.cx,
    y,
    size: u * 7,
    font: 'body',
    bold: true,
    color: accent ? NBD.white : NBD.navy,
    bg: accent ? NBD.orange : NBD.white,
    border: accent ? NBD.orange : NBD.navy,
    padding: u * 2.2,
    radius: u * 1.2,
    at,
    out,
    overlap,
    enter: 'pop',
  });
}

// A front-view diagram of three courses of 3-tab shingles, drawn in navy on
// the off-white sheet. `state(life)` returns how far each effect has gone,
// from 0 to 1, so a scene can drive it from its own cues:
//   seal  - the orange seal strips under each tab glow in
//   lift  - the middle tab of the top course lifts off its strip
//   fold  - that tab folds up and back (wind)
//   crease - an orange crease line runs across the tab
//   crack - the crease opens into a crack, and drops run down it
// Returns the diagram's box { x, y, w, h, top, bottom, left, right }.
export function shingles(s, { at = 0, out, y, state = () => ({}) } = {}) {
  const w = s.safe.w * 0.86;
  const course = s.safe.h * 0.075;
  const h = course * 3.4;
  const cx = s.cx;
  const cy = y ?? s.safe.y + s.safe.h * 0.58;
  s.draw({ x: cx, y: cy, at, out, enter: at <= 0 ? 'none' : 'fade', box: { x: 0, y: 0, w, h } }, (ctx) => {
    const st = state() || {};
    const left = -w / 2;
    const top = -h / 2;
    const tabW = w / 3;
    // Courses from the bottom up; each one overlaps the one below.
    for (let row = 2; row >= 0; row--) {
      const ry = top + row * course * 1.1;
      const offset = row % 2 === 1 ? tabW / 2 : 0;
      for (let i = -1; i < 4; i++) {
        const x0 = left + i * tabW + offset;
        const x1 = Math.min(x0 + tabW, left + w);
        const xs = Math.max(x0, left);
        if (x1 <= xs) continue;
        const isLifted = row === 0 && i === 1 && offset === 0;
        ctx.save();
        if (isLifted && (st.lift || st.fold)) {
          // Lift the tab up and squash it as it folds back toward the viewer's eye line.
          const lift = (st.lift || 0) * course * 0.35 + (st.fold || 0) * course * 0.6;
          ctx.translate(0, -lift);
          ctx.fillStyle = 'rgba(18,34,61,0.18)';
          ctx.fillRect(xs + 6, ry + lift + course * 0.2, x1 - xs - 12, course * 0.9);
        }
        ctx.fillStyle = (i + row) % 2 === 0 ? NBD.navy : NBD.navyDeep;
        ctx.fillRect(xs + 2, ry, x1 - xs - 4, course);
        ctx.strokeStyle = NBD.offWhite;
        ctx.lineWidth = 3;
        ctx.strokeRect(xs + 2, ry, x1 - xs - 4, course);
        if (isLifted && st.crease) {
          const p = Math.min(1, st.crease);
          ctx.strokeStyle = NBD.orange;
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.moveTo(xs + 8, ry + course * 0.45);
          ctx.lineTo(xs + 8 + (x1 - xs - 16) * p, ry + course * 0.45);
          ctx.stroke();
        }
        if (isLifted && st.crack) {
          const p = Math.min(1, st.crack);
          ctx.strokeStyle = NBD.offWhite;
          ctx.lineWidth = 3;
          ctx.beginPath();
          const steps = 8;
          for (let k = 0; k <= steps * p; k++) {
            const px = xs + 10 + ((x1 - xs - 20) * k) / steps;
            const py = ry + course * 0.45 + (k % 2 ? -5 : 5);
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
          // Drops running down from the crack.
          ctx.fillStyle = NBD.orange;
          for (let d = 0; d < 3; d++) {
            const dx = xs + (x1 - xs) * (0.3 + d * 0.2);
            const dy = ry + course * (0.6 + p * 0.9) + d * 6;
            ctx.beginPath();
            ctx.arc(dx, dy, 6, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }
      // The seal strip: an orange dashed band near the top of the course
      // below, where the tabs above sit on it.
      if (row > 0 && st.seal) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, st.seal);
        ctx.strokeStyle = NBD.orange;
        ctx.lineWidth = 5;
        ctx.setLineDash([18, 12]);
        ctx.beginPath();
        ctx.moveTo(left + 6, ry + course * 0.22);
        ctx.lineTo(left + w - 6, ry + course * 0.22);
        ctx.stroke();
        ctx.restore();
      }
    }
  });
  return { x: cx, y: cy, w, h, top: cy - h / 2, bottom: cy + h / 2, left: cx - w / 2, right: cx + w / 2 };
}

// The closing CTA: a navy house in a circle, a Bebas Neue title, then one
// chip per line (white with a navy rule; the last one orange). Lines are
// strings or { text, at }. Drawn with the kit, not s.short.payoff, whose
// colors and font are fixed off-brand (blue, Inter).
export function closing(s, title, lines, { at = 0.2 } = {}) {
  stage(s, { pattern: 'none' });
  const u = unit(s);
  s.icon('house', {
    x: s.cx,
    y: s.safe.y + s.safe.h * 0.15,
    size: u * 13,
    color: NBD.white,
    bg: NBD.navy,
    bgScale: 1.6,
    weight: 2,
    at,
    enter: 'pop',
  });
  s.text(title.toUpperCase(), {
    x: s.cx,
    y: s.safe.y + s.safe.h * 0.36,
    size: u * 13,
    font: 'display',
    color: NBD.navy,
    maxWidth: s.safe.w * 0.94,
    at,
  });
  const items = lines.map((l) => (typeof l === 'string' ? { text: l } : l));
  items.forEach((it, i) => {
    const last = i === items.length - 1;
    const box = s.text(it.text, {
      x: s.cx,
      y: s.safe.y + s.safe.h * (0.56 + i * 0.17),
      size: Math.min(u * 6.4, 50),
      font: 'body',
      bold: true,
      color: last ? NBD.white : NBD.navy,
      bg: last ? NBD.orange : NBD.white,
      border: last ? NBD.orange : NBD.navy,
      padding: u * 2.4,
      radius: u * 1.2,
      at: it.at ?? at,
      enter: 'pop',
    });
    // An orange underline drawn in under the chip on its own cue, a picture
    // change without moving the camera (a zoom pushes a long URL off-frame).
    if (it.mark !== undefined && box) {
      const ly = box.y + box.h / 2 + u * 2.2;
      s.line([[box.x - box.w * 0.42, ly], [box.x + box.w * 0.42, ly]], { color: NBD.orange, width: u * 0.8, at: it.mark, enter: 'draw' });
    }
  });
}

// ---------- v2: detailed roof close-up, big captions, magnifier ----------

// A repeatable 0..1 random from an integer seed (no Math.random, so every
// render and every frame draws the same granules).
function rnd(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

// Draws the roof close-up around 0, 0, `w` wide. Four courses of 3-tab
// shingles in a slight perspective (narrower at the top), with granule
// texture, keyway gaps and the shadow line each course casts on the one
// below. One target tab (second course, middle) is driven by `st`:
//   xray   - orange dashed seal strips show through every course
//   seal   - the target tab's own seal strip glows
//   lift   - the tab peels up off its strip (glue strings stretch and snap)
//   wind   - the tab flutters and white wind streaks run across
//   fold   - the tab folds up and back, showing its grey underside
//   crease - an orange crease line runs along the fold
//   crack  - the crease opens into a crack
//   water  - white drops run down through the crack
// `t` is seconds, for motion that keeps going. Returns the target tab's box.
function drawRoof(ctx, w, st, t) {
  const rows = 4;
  const ch = w * 0.17;
  const f = (r) => 0.92 + 0.027 * r; // perspective: rows widen toward the viewer
  let H = 0;
  for (let r = 0; r < rows; r++) H += ch * f(r);
  const ys = [];
  let acc = -H / 2;
  for (let r = 0; r < rows; r++) { ys.push(acc); acc += ch * f(r); }
  let target = null;

  const tab = (x0, y0, tw, th, seed, under = false) => {
    ctx.fillStyle = under ? NBD.grey : (seed % 2 ? NBD.navy : NBD.navyDeep);
    ctx.fillRect(x0, y0, tw, th);
    // Granules: light and dark specks.
    for (let k = 0; k < 46; k++) {
      const gx = x0 + rnd(seed * 97 + k) * tw;
      const gy = y0 + rnd(seed * 53 + k * 7) * th;
      const gr = 1.4 + rnd(seed * 31 + k * 3) * 2.2;
      ctx.fillStyle = k % 3 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.arc(gx, gy, gr, 0, Math.PI * 2);
      ctx.fill();
    }
    // A darker lip along the bottom edge.
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(x0, y0 + th - 6, tw, 6);
  };

  // Bottom course first; each course above overlaps the one below.
  for (let r = rows - 1; r >= 0; r--) {
    const rw = w * f(r);
    const rh = ch * f(r);
    const y0 = ys[r];
    const tw = rw / 3.2;
    const offset = r % 2 ? tw / 2 : 0;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-rw / 2, y0, rw, rh);
    ctx.clip();
    // The keyways and the course beneath show as near-black.
    ctx.fillStyle = 'rgba(8,14,28,0.95)';
    ctx.fillRect(-rw / 2, y0, rw, rh);
    for (let i = -1; i < 5; i++) {
      const x0 = -rw / 2 - offset + i * tw;
      const isTarget = r === 1 && Math.abs(x0 + tw / 2) < tw / 2;
      if (isTarget) { target = { x: x0 + 4, y: y0, w: tw - 8, h: rh }; continue; }
      tab(x0 + 4, y0, tw - 8, rh, r * 10 + i + 20);
    }
    // X-ray: the seal strip under each course's lower edge.
    if (st.xray) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, st.xray) * 0.9;
      ctx.strokeStyle = NBD.orange;
      ctx.lineWidth = 7;
      ctx.setLineDash([22, 12]);
      ctx.lineDashOffset = -t * 40;
      ctx.beginPath();
      ctx.moveTo(-rw / 2, y0 + rh * 0.8);
      ctx.lineTo(rw / 2, y0 + rh * 0.8);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    // Shadow the course above casts along this course's top.
    if (r > 0) {
      ctx.fillStyle = 'rgba(0,0,0,0.30)';
      ctx.fillRect(-rw / 2, y0, rw, 9);
    }
  }

  // The target tab and what is under it.
  const T = target;
  const lift = Math.min(1, st.lift || 0);
  const wind = Math.min(1, st.wind || 0);
  const flutter = wind * (0.10 * Math.sin(t * 17) + 0.06 * Math.sin(t * 29 + 1));
  const fold = Math.min(1, st.fold || 0);
  let k = 1 - 0.62 * Math.max(0, Math.min(1, lift + flutter));
  k = k + (-0.62 - k) * fold; // folds past the hinge to show the underside
  const stripY = T.y + T.h * 0.8;
  // Under the tab: the shadowed course below and its seal strip.
  ctx.fillStyle = 'rgba(8,14,28,0.95)';
  ctx.fillRect(T.x, T.y, T.w, T.h);
  ctx.fillStyle = 'rgba(26,48,87,0.55)';
  ctx.fillRect(T.x, T.y + T.h * 0.45, T.w, T.h * 0.55);
  const glow = Math.max(st.seal || 0, st.xray || 0);
  if (glow || lift) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.35, Math.min(1, glow));
    ctx.strokeStyle = NBD.orange;
    ctx.lineWidth = 9;
    ctx.setLineDash([24, 12]);
    ctx.beginPath();
    ctx.moveTo(T.x + 6, stripY);
    ctx.lineTo(T.x + T.w - 6, stripY);
    ctx.stroke();
    ctx.restore();
  }
  // Glue strings stretch as the tab peels, then snap.
  const edgeY = T.y + T.h * k;
  if (lift > 0.03 && lift < 0.7 && fold < 0.05) {
    const a = 1 - lift / 0.7;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = NBD.orange;
    ctx.lineWidth = 3;
    for (let g = 0; g < 7; g++) {
      const gx = T.x + T.w * (0.12 + g * 0.126);
      ctx.beginPath();
      ctx.moveTo(gx, stripY);
      ctx.quadraticCurveTo(gx + 6 * Math.sin(g + t * 6), (stripY + edgeY) / 2, gx, edgeY);
      ctx.stroke();
    }
    ctx.restore();
  }
  // The tab itself, hinged at its top edge.
  ctx.save();
  if (k >= 0) {
    // Shadow under the lifted edge.
    if (k < 0.98) {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(T.x, edgeY, T.w, 10);
    }
    ctx.translate(0, T.y);
    ctx.scale(1, Math.max(0.001, k));
    tab(T.x, 0, T.w, T.h, 7);
  } else {
    // Folded up and back: the grey underside above the hinge.
    ctx.translate(0, T.y);
    ctx.scale(1, -k);
    tab(T.x, -T.h, T.w, T.h, 9, true);
  }
  ctx.restore();
  // Crease along the bend, then the crack, then water through it.
  const hingeY = T.y + 4;
  if (st.crease) {
    const p = Math.min(1, st.crease);
    ctx.strokeStyle = NBD.orange;
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(T.x + 6, hingeY);
    ctx.lineTo(T.x + 6 + (T.w - 12) * p, hingeY);
    ctx.stroke();
  }
  if (st.crack) {
    const p = Math.min(1, st.crack);
    ctx.strokeStyle = NBD.offWhite;
    ctx.lineWidth = 4;
    ctx.beginPath();
    const n = 12;
    for (let i = 0; i <= Math.floor(n * p); i++) {
      const px = T.x + 10 + ((T.w - 20) * i) / n;
      const py = hingeY + (i % 2 ? -7 : 7);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  if (st.water) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, st.water);
    for (let d = 0; d < 6; d++) {
      const dx = T.x + T.w * (0.15 + d * 0.14);
      const fall = (t * 160 + d * 47) % (T.h * 1.6);
      const dy = hingeY + 10 + fall;
      ctx.fillStyle = NBD.white;
      ctx.beginPath();
      ctx.moveTo(dx, dy - 12);
      ctx.quadraticCurveTo(dx + 8, dy + 2, dx, dy + 8);
      ctx.quadraticCurveTo(dx - 8, dy + 2, dx, dy - 12);
      ctx.fill();
    }
    ctx.restore();
  }
  // Wind streaks.
  if (wind > 0.02) {
    ctx.save();
    ctx.globalAlpha = wind * 0.85;
    ctx.strokeStyle = NBD.white;
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const sy = -H / 2 + (H * (i + 0.5)) / 6 + Math.sin(t * 3 + i) * 8;
      const sx = ((t * 1100 + i * 260) % (w * 1.5)) - w * 0.75;
      ctx.lineWidth = 6 - (i % 3);
      ctx.beginPath();
      ctx.moveTo(sx - 140, sy + 10);
      ctx.quadraticCurveTo(sx - 60, sy - 14, sx, sy);
      ctx.stroke();
    }
    ctx.restore();
  }
  return { tab: T, h: H };
}

// Rows of the close-up add up to this many course heights.
const ROWS_SUM = 0.92 * 4 + 0.027 * 6;

// The y of the target tab's center for a roof `w` wide centered on `y`, for
// camera punches (call it before s.camera).
export function roofTabY(w, y) {
  const ch = w * 0.17;
  return y - (ch * ROWS_SUM) / 2 + ch * 0.92 + (ch * 0.947) / 2;
}

// The roof close-up on a cue. `state()` returns the effects above (0 to 1).
// `w` defaults to the full content width. Returns { x, y, w, h, top, bottom,
// tabX, tabY } (the target tab's center, for the camera).
export function roof(s, { at = 0, out, x, y, w, state = () => ({}) } = {}) {
  const W = w ?? s.safe.w;
  const cx = x ?? s.cx;
  const cy = y ?? s.safe.y + s.safe.h * 0.45;
  const H = W * 0.17 * ROWS_SUM;
  s.draw({ x: cx, y: cy, at, out, enter: at <= 0 ? 'none' : 'fade', box: { x: 0, y: 0, w: W * 1.05, h: H } }, (ctx) => {
    drawRoof(ctx, W, state() || {}, s.t);
  });
  const tabY = roofTabY(W, cy);
  return { x: cx, y: cy, w: W, h: H, top: cy - H / 2, bottom: cy + H / 2, tabX: cx, tabY };
}

// A magnifier: the roof close-up at `zoom`, clipped to a lens of radius `r`
// with a navy rim and handle. Grows in on `at`.
export function magnifier(s, { at, out, x, y, r, zoom = 1.7, state = () => ({}) } = {}) {
  const R = r ?? s.safe.w * 0.26;
  s.draw({ x, y, at, out, enter: 'pop', box: { x: R * 0.25, y: R * 0.25, w: R * 2.6, h: R * 2.6, round: true } }, (ctx) => {
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = NBD.offWhite;
    ctx.fillRect(-R, -R, R * 2, R * 2);
    ctx.scale(zoom, zoom);
    const W = R * 2.4;
    // Center the lens on the target tab.
    ctx.translate(0, -roofTabY(W, 0));
    drawRoof(ctx, W, state() || {}, s.t);
    ctx.restore();
    ctx.strokeStyle = NBD.navy;
    ctx.lineWidth = R * 0.09;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineCap = 'round';
    ctx.lineWidth = R * 0.16;
    ctx.beginPath();
    ctx.moveTo(R * 0.74, R * 0.74);
    ctx.lineTo(R * 1.25, R * 1.25);
    ctx.stroke();
  });
}

// Big captions in the NBD look, drawn by the kit instead of explainroo's
// caption band (set "captions": false in video.json). Two or three spoken
// words at a time in Bebas Neue, navy with a white outline; *starred*
// keywords and the word being spoken in orange. A web address or phone
// number gets a chunk of its own in Montserrat, lower case, so it reads
// exactly as typed. Call it last in every scene so it sits on top.
export function captions(s, { y } = {}) {
  const u = unit(s);
  const cy = y ?? s.safe.y + s.safe.h * 0.905;
  const maxW = s.safe.w * 0.8;
  const words = s.words || [];
  const literal = (w) => /[0-9]|\.[a-z]|\//i.test(w.text.replace(/[.,!?;:]+$/, ''));
  const chunks = [];
  let cur = [];
  const flush = () => { if (cur.length) chunks.push(cur); cur = []; };
  words.forEach((w, i) => {
    if (literal(w)) { flush(); chunks.push([w]); return; }
    cur.push(w);
    const next = words[i + 1];
    const chars = cur.map((c) => c.text).join(' ').length;
    if (!next || /[.!?,;:]$/.test(w.text) || cur.length >= 3 || chars >= 16 || next.start - w.end > 0.3 || literal(next)) flush();
  });
  chunks.forEach((c) => { c.start = c[0].start; });
  chunks.forEach((c, i) => {
    const next = chunks[i + 1];
    c.until = next ? next.start : c[c.length - 1].end + 0.6;
  });
  s.draw({ x: s.cx, y: cy, at: 0, box: { x: 0, y: 0, w: maxW, h: u * 13 } }, (ctx) => {
    const now = s.t;
    const c = chunks.find((ch) => now >= ch.start && now < ch.until);
    if (!c) return;
    const lit = c.length === 1 && literal(c[0]);
    let size = lit ? u * 7.5 : u * 16;
    const font = (sz) => (lit ? `700 ${sz}px Montserrat, sans-serif` : `400 ${sz}px "Bebas Neue", sans-serif`);
    const label = (w) => {
      const t = w.text.replace(/[.,!?;:]+$/, '');
      return lit ? t.toLowerCase() : t.toUpperCase();
    };
    ctx.save();
    ctx.font = font(size);
    const gap = size * 0.25;
    let total = c.reduce((n, w) => n + ctx.measureText(label(w)).width, 0) + gap * (c.length - 1);
    if (total > maxW) { size *= maxW / total; ctx.font = font(size); total = maxW; }
    const p = Math.min(1, (now - c.start) / 0.14);
    const sc = 0.82 + 0.18 * (1 + 2.2 * Math.pow(p - 1, 3) + 1.2 * Math.pow(p - 1, 2));
    ctx.scale(sc, sc);
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    let x = -total / 2;
    c.forEach((w, j) => {
      const t = label(w);
      const ww = ctx.measureText(t).width;
      const nextStart = c[j + 1] ? c[j + 1].start : c.until;
      const active = now >= w.start && now < nextStart;
      ctx.lineWidth = size * 0.16;
      ctx.strokeStyle = NBD.white;
      ctx.strokeText(t, x, 0);
      ctx.fillStyle = lit ? NBD.navy : w.key || active ? NBD.orange : NBD.navy;
      ctx.fillText(t, x, 0);
      x += ww + gap;
    });
    ctx.restore();
  });
}

// A real job photo from assets/ in a white card with a navy rule, with a slow
// push-in, and an optional label chip under it. Use only the company's own
// photos with no faces, house numbers, street signs or names in frame, and
// EXIF stripped (the site's published project photos already are).
export function photo(s, src, { x, y, w, at, out, label, accent = true, overlap } = {}) {
  const u = unit(s);
  const W = w ?? s.safe.w * 0.8;
  const box = s.image(src, {
    x: x ?? s.cx,
    y: y ?? s.safe.y + s.safe.h * 0.38,
    w: W,
    radius: u * 1.6,
    border: NBD.navy,
    kenburns: true,
    at,
    out,
    overlap,
    enter: 'pop',
  });
  if (label) chip(s, label, { x: x ?? s.cx, y: box.bottom + u * 6, at, out, accent, overlap });
  return box;
}

// ---------- eave cross-section (ice dams, ice and water shield) ----------

// A side view of the roof edge, about `w` wide, drawn around 0, 0: the deck
// and shingle courses on a 5/12-ish slope, the overhang past the wall, the
// gutter, and the warm attic below. `state()` drives each effect, 0 to 1:
//   heat   - orange heat waves rise from the attic to the deck
//   snow   - a snow blanket on the roof (melt thins it)
//   run    - melt water drops slide down to the eave
//   freeze - an ice dam builds at the cold overhang, with icicles
//   pool   - water pools behind the dam
//   back   - the water creeps up the slope under the shingles
//   leak   - drops fall from the deck into the attic, a spot on the ceiling
//   shield - the orange membrane draws along the deck from the edge
//   seal   - nails go in and the membrane rings each one
function drawEave(ctx, BW, st, t, z = 1.55) {
  // BW is the box width; the geometry is drawn z times larger so the eave fills it.
  const W = BW * z;
  const a = 0.42;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const L = (W * 0.92) / cos;
  const H = BW * 0.66;
  const E = { x: -BW * 0.4, y: H * 0.02 };
  const deckY = (x) => E.y - (x - E.x) * Math.tan(a);
  const wallX = E.x + L * 0.28 * cos;
  const ceilY = H * 0.47;
  ctx.save();
  ctx.beginPath();
  ctx.rect(-BW / 2, -H / 2, BW, H);
  ctx.clip();

  // Attic air (warm side) and the wall.
  const heat = Math.min(1, st.heat || 0);
  ctx.fillStyle = `rgba(189,87,40,${0.06 + 0.1 * heat})`;
  ctx.beginPath();
  ctx.moveTo(wallX, deckY(wallX));
  ctx.lineTo(BW / 2, deckY(BW / 2));
  ctx.lineTo(BW / 2, ceilY);
  ctx.lineTo(wallX, ceilY);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = NBD.grey;
  ctx.fillRect(wallX - W * 0.02, deckY(wallX) + W * 0.02, W * 0.04, H);
  ctx.fillStyle = NBD.navy;
  ctx.fillRect(wallX, ceilY, BW, BW * 0.018);
  // Heat waves.
  if (heat > 0.02) {
    ctx.save();
    ctx.globalAlpha = heat;
    ctx.strokeStyle = NBD.orange;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const hx = wallX + BW * 0.08 + i * BW * 0.12;
      const top = deckY(hx) + W * 0.06;
      const span = ceilY - top - W * 0.02;
      const off = ((t * 90 + i * 37) % span);
      ctx.beginPath();
      for (let k = 0; k <= 12; k++) {
        const yy = ceilY - W * 0.02 - off - (k / 12) * span * 0.45;
        if (yy < top) break;
        const xx = hx + Math.sin(k * 0.9 + t * 4 + i) * 8;
        if (k === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  // Leak into the attic.
  const leak = Math.min(1, st.leak || 0) * (1 - Math.min(1, st.shield || 0));
  if (leak > 0.02) {
    const lx = wallX + BW * 0.14;
    ctx.save();
    ctx.globalAlpha = leak;
    for (let d = 0; d < 3; d++) {
      const top = deckY(lx) + W * 0.035;
      const fall = (t * 260 + d * 90) % (ceilY - top);
      const dy = top + fall;
      ctx.fillStyle = 'rgba(26,48,87,0.55)';
      ctx.beginPath();
      ctx.moveTo(lx, dy - 14);
      ctx.quadraticCurveTo(lx + 9, dy + 2, lx, dy + 9);
      ctx.quadraticCurveTo(lx - 9, dy + 2, lx, dy - 14);
      ctx.fill();
    }
    ctx.fillStyle = NBD.orange;
    ctx.beginPath();
    ctx.ellipse(lx, ceilY + BW * 0.01, BW * 0.06 * leak, BW * 0.014, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Fascia and gutter at the edge.
  ctx.fillStyle = NBD.navyDeep;
  ctx.fillRect(E.x - 10, E.y - 4, 14, W * 0.06);
  ctx.strokeStyle = NBD.grey;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(E.x - W * 0.06, E.y + W * 0.02);
  ctx.lineTo(E.x - W * 0.06, E.y + W * 0.07);
  ctx.lineTo(E.x - 2, E.y + W * 0.07);
  ctx.lineTo(E.x - 2, E.y + W * 0.03);
  ctx.stroke();

  // Everything on the slope, in slope coordinates: +x up the roof, -y above it.
  ctx.save();
  ctx.translate(E.x, E.y);
  ctx.rotate(-a);
  const dT = W * 0.035;
  // Deck planks.
  ctx.fillStyle = NBD.navyDeep;
  ctx.fillRect(0, 0, L * 1.2, dT);
  ctx.strokeStyle = 'rgba(223,226,231,0.35)';
  ctx.lineWidth = 2;
  for (let x = W * 0.12; x < L * 1.2; x += W * 0.16) {
    ctx.beginPath(); ctx.moveTo(x, 2); ctx.lineTo(x, dT - 2); ctx.stroke();
  }
  // The membrane, drawn in from the edge.
  const shield = Math.min(1, st.shield || 0);
  const shieldLen = L * 0.46;
  if (shield > 0) {
    ctx.fillStyle = NBD.orange;
    ctx.fillRect(0, -7, shieldLen * shield, 8);
  }
  // Water creeping up under the shingles.
  const back = Math.min(1, st.back || 0);
  if (back > 0.02) {
    const x0 = L * 0.22;
    const x1 = x0 + back * L * 0.3;
    ctx.fillStyle = 'rgba(26,48,87,0.45)';
    ctx.fillRect(x0 - L * 0.2, -15, x1 - x0 + L * 0.2, 9);
    ctx.save();
    ctx.strokeStyle = NBD.white;
    ctx.lineWidth = 3;
    ctx.setLineDash([16, 12]);
    ctx.lineDashOffset = -t * 60;
    ctx.beginPath(); ctx.moveTo(x0 - L * 0.2, -10.5); ctx.lineTo(x1, -10.5); ctx.stroke();
    ctx.restore();
    // Arrow up the slope.
    ctx.fillStyle = NBD.orange;
    ctx.beginPath();
    ctx.moveTo(x1 + 26, -10.5); ctx.lineTo(x1, -26); ctx.lineTo(x1, 5); ctx.closePath();
    ctx.fill();
  }
  // Shingle courses: thin overlapping plates.
  const step = W * 0.075;
  const th = W * 0.012;
  for (let x = -step * 0.3; x < L * 1.2; x += step) {
    ctx.fillStyle = NBD.navy;
    ctx.strokeStyle = NBD.offWhite;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, -16);
    ctx.lineTo(x + step * 1.9, -16);
    ctx.lineTo(x + step * 1.9, -16 - th);
    ctx.lineTo(x, -16 - th * 2.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  const surf = -16 - th * 2.2;
  // Nails, with the membrane sealing around each.
  const seal = Math.min(1, st.seal || 0);
  if (seal > 0) {
    for (let k = 0; k < 4; k++) {
      const nx = W * 0.07 + k * step * 1.3;
      const p = Math.min(1, Math.max(0, seal * 4 - k));
      if (p <= 0) continue;
      ctx.strokeStyle = NBD.grey;
      ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(nx, surf - 6); ctx.lineTo(nx, surf - 6 + (dT - surf) * p); ctx.stroke();
      if (shield > 0.5 && p > 0.8) {
        ctx.strokeStyle = NBD.orange;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.ellipse(nx, -3, 13, 6, 0, 0, Math.PI * 2); ctx.stroke();
      }
    }
  }
  // Snow blanket.
  const snow = Math.min(1, st.snow || 0);
  if (snow > 0) {
    const sx0 = L * 0.2;
    const sh = W * 0.055 * snow;
    ctx.fillStyle = NBD.white;
    ctx.strokeStyle = NBD.navy;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(sx0, surf);
    for (let x = sx0; x <= L * 1.2; x += 20) ctx.lineTo(x, surf - sh - Math.sin(x * 0.03) * 4);
    ctx.lineTo(L * 1.2, surf);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  // Water pooling behind the dam.
  const pool = Math.min(1, st.pool || 0);
  if (pool > 0) {
    ctx.fillStyle = 'rgba(26,48,87,0.4)';
    ctx.fillRect(L * 0.17, surf - W * 0.03 * pool, L * 0.16, W * 0.03 * pool);
  }
  // Ice dam at the cold edge, with icicles.
  const freeze = Math.min(1, st.freeze || 0);
  if (freeze > 0) {
    const ih = W * 0.075 * freeze;
    ctx.fillStyle = NBD.white;
    ctx.strokeStyle = NBD.navy;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-W * 0.02, surf + 6);
    ctx.lineTo(-W * 0.02, surf - ih * 0.7);
    ctx.quadraticCurveTo(L * 0.06, surf - ih * 1.15, L * 0.18, surf - ih);
    ctx.lineTo(L * 0.22, surf);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = NBD.rule;
    ctx.lineWidth = 2;
    for (let k = 1; k < 6; k++) {
      ctx.beginPath(); ctx.moveTo(L * 0.03 * k, surf - 4); ctx.lineTo(L * 0.03 * k + 18, surf - ih * 0.7); ctx.stroke();
    }
  }
  // Melt running down the roof.
  const run = Math.min(1, st.run || 0);
  if (run > 0.02) {
    ctx.save();
    ctx.globalAlpha = run;
    for (let d = 0; d < 5; d++) {
      const span = L * 0.6;
      const dx = L * 0.85 - ((t * 140 + d * 70) % span);
      ctx.fillStyle = 'rgba(26,48,87,0.6)';
      ctx.beginPath();
      ctx.ellipse(dx, surf - 7, 11, 6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.restore();

  // Icicles hang straight down from the frozen edge.
  if (freeze > 0.3) {
    ctx.fillStyle = NBD.white;
    ctx.strokeStyle = NBD.navy;
    ctx.lineWidth = 2;
    for (let k = 0; k < 4; k++) {
      const ix = E.x - W * 0.055 + k * W * 0.02;
      const len = W * (0.04 + 0.025 * (k % 2)) * (freeze - 0.3) / 0.7;
      ctx.beginPath();
      ctx.moveTo(ix - 7, E.y + W * 0.07);
      ctx.lineTo(ix + 7, E.y + W * 0.07);
      ctx.lineTo(ix, E.y + W * 0.07 + len);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
  return { E, wallX, deckY, H };
}

// The eave cross-section on a cue. Returns its box and two label anchors:
// `cold` (over the overhang) and `warm` (over the attic).
export function eave(s, { at = 0, out, x, y, w, state = () => ({}) } = {}) {
  const W = w ?? s.safe.w * 0.95;
  const cx = x ?? s.cx;
  const cy = y ?? s.safe.y + s.safe.h * 0.4;
  const H = W * 0.66;
  s.draw({ x: cx, y: cy, at, out, enter: at <= 0 ? 'none' : 'fade', box: { x: 0, y: 0, w: W, h: H } }, (ctx) => {
    drawEave(ctx, W, state() || {}, s.t);
  });
  return {
    x: cx, y: cy, w: W, h: H, top: cy - H / 2, bottom: cy + H / 2,
    cold: { x: cx - W * 0.37, y: cy + H * 0.36 },
    warm: { x: cx + W * 0.22, y: cy + H * 0.36 },
  };
}
