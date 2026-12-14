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

// The first frame: a plain navy title with orange keywords, there at 0 s.
// Returns the title's box.
export function hook(s, title, { kicker = 'Roof check', y } = {}) {
  return s.short.hook(title, {
    style: 'plain',
    color: NBD.navy,
    keyColor: NBD.orange,
    kicker,
    kickerColor: NBD.navy,
    y: y ?? s.safe.y + s.safe.h * 0.17,
    at: 0,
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
export function chip(s, text, { x, y, at, out, accent = false } = {}) {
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

// The closing card with the CTA. Lines are short strings or { text, at }.
export function closing(s, title, lines, { at = 0.2 } = {}) {
  stage(s, { pattern: 'none' });
  return s.short.payoff({
    title,
    lines,
    tone: 'info',
    icon: 'house',
    card: NBD.white,
    at,
    w: s.safe.w,
    y: s.safe.y + s.safe.h * 0.5,
  });
}
