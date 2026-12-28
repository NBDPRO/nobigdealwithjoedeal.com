/**
 * tests/lib/expense-screen-fit.js: the look-over both cost screens get (the file import and the bank feed):
 * nothing past the edge, every control a full 44px tap, every word readable against what is behind it.
 */
'use strict';
/** Runs in the page: what a person would trip on in the open import or bank feed window. */
function screenProblems() {
  const m = document.querySelector('.xi-modal'), b = m.getBoundingClientRect();
  const past = [...m.querySelectorAll('*')].filter((x) => { const q = x.getBoundingClientRect(); return q.width && (q.right > b.right + 1 || q.left < b.left - 1); }).map((x) => x.outerHTML.slice(0, 70));
  const small = [...m.querySelectorAll('button,select,input:not([type=checkbox]),.xi-keep')].filter((x) => x.offsetHeight && x.offsetHeight < 44).map((x) => x.offsetHeight + ' ' + x.outerHTML.slice(0, 70));
  // Words against what is really behind them, 4.5 to 1 (3 to 1 when large); switched-off controls are exempt.
  const px = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { px.clearRect(0, 0, 1, 1); px.fillStyle = c; px.fillRect(0, 0, 1, 1); const d = px.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (a, z) => [0, 1, 2].map((i) => a[i] * a[3] + z[i] * (1 - a[3])).concat(1);
  const lum = (c) => { const v = c.slice(0, 3).map((n) => (n / 255 <= 0.03928 ? n / 255 / 12.92 : Math.pow((n / 255 + 0.055) / 1.055, 2.4))); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const behind = (el) => { const up = []; for (let x = el; x; x = x.parentElement) up.push(rgba(getComputedStyle(x).backgroundColor)); return up.reverse().reduce((z, a) => over(a, z), [255, 255, 255, 1]); };
  const faint = [...m.querySelectorAll('*')].filter((x) => x.offsetHeight && !x.closest(':disabled') && [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).map((x) => {
    const cs = getComputedStyle(x), z = behind(x), a = lum(over(rgba(cs.color), z)), b2 = lum(z), size = parseFloat(cs.fontSize);
    return { r: (Math.max(a, b2) + 0.05) / (Math.min(a, b2) + 0.05), need: size >= 24 || (size >= 18.6 && +cs.fontWeight >= 700) ? 3 : 4.5, t: x.textContent.trim().slice(0, 30) };
  }).filter((x) => x.r < x.need).map((x) => x.r.toFixed(2) + ' ' + x.t);
  return { faint: [...new Set(faint)], wide: m.scrollWidth - m.clientWidth, off: b.right > innerWidth + 1 || b.left < -1, past, small };
}
async function fit(pg) {
  const r = await pg.evaluate(screenProblems);
  return { good: !r.faint.length && r.wide <= 0 && !r.off && !r.past.length && !r.small.length, said: JSON.stringify(r) };
}
module.exports = { fit };
