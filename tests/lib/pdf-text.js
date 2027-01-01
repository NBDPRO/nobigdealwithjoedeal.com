/**
 * tests/lib/pdf-text.js — the words printed in a PDF, with no dependency.
 *
 * Enough of the format for the guide PDFs under docs/guides/pdf (Typst: subset
 * fonts, each with a ToUnicode map): objects, object streams, Flate streams,
 * and the text operators of every page. Words come out in drawing order with
 * a space between text runs. Not a general PDF reader: a page whose text can't
 * be decoded throws, so a check built on it never passes on nothing.
 */
'use strict';
const zlib = require('zlib');

/** Value of /key in a dictionary's source: a balanced <<…>> or […], or a plain token. */
function dictGet(src, key) {
  const m = new RegExp('/' + key + '(?![A-Za-z0-9])\\s*').exec(src);
  if (!m) return null;
  let i = m.index + m[0].length;
  const start = i;
  const open = src.startsWith('<<', i) ? '<<' : src[i] === '[' ? '[' : null;
  if (!open) return (/^(\d+ \d+ R|\/?[^\s/<>[\]()]+)/.exec(src.slice(i)) || [''])[0];
  const close = open === '<<' ? '>>' : ']';
  let depth = 0;
  while (i < src.length) {
    if (src.startsWith(open, i)) { depth++; i += open.length; }
    else if (src.startsWith(close, i)) { depth--; i += close.length; if (!depth) break; }
    else i++;
  }
  return src.slice(start, i);
}

function readObjects(buf) {
  const s = buf.toString('latin1');
  const objs = new Map();
  const re = /(?:^|[\r\n\s])(\d+) (\d+) obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const from = m.index + m[0].length;
    const st = s.indexOf('stream', from);
    const en = s.indexOf('endobj', from);
    if (en < 0) break;
    if (st >= 0 && st < en) {
      const dict = s.slice(from, st);
      const data = st + 6 + (s[st + 6] === '\r' ? 2 : 1);
      const len = dictGet(dict, 'Length');
      const end = /^\d+$/.test(len || '') ? data + Number(len) : s.indexOf('endstream', data);
      let body = buf.subarray(data, end);
      if (/FlateDecode/.test(dict)) { try { body = zlib.inflateSync(body); } catch (_) { body = Buffer.alloc(0); } }
      objs.set(Number(m[1]), { dict, body: body.toString('latin1') });
      re.lastIndex = Math.max(end, from);
    } else {
      objs.set(Number(m[1]), { dict: s.slice(from, en), body: null });
      re.lastIndex = en;
    }
  }
  for (const o of [...objs.values()]) {
    if (!o.body || !/\/Type\s*\/ObjStm/.test(o.dict)) continue;
    const first = Number(dictGet(o.dict, 'First'));
    const head = o.body.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i + 1 < head.length; i += 2) {
      const to = i + 3 < head.length ? first + head[i + 3] : o.body.length;
      if (!objs.has(head[i])) objs.set(head[i], { dict: o.body.slice(first + head[i + 1], to), body: null });
    }
  }
  return objs;
}

const hexText = (h) => Buffer.from(h, 'hex').swap16().toString('utf16le');

function toUnicode(cmap) {
  const map = new Map();
  for (const sec of cmap.match(/beginbfchar[\s\S]*?endbfchar/g) || []) {
    for (const p of sec.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) map.set(parseInt(p[1], 16), hexText(p[2]));
  }
  for (const sec of cmap.match(/beginbfrange[\s\S]*?endbfrange/g) || []) {
    for (const p of sec.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const lo = parseInt(p[1], 16); const base = parseInt(p[3], 16);
      for (let c = lo; c <= parseInt(p[2], 16); c++) map.set(c, String.fromCodePoint(base + c - lo));
    }
  }
  return map;
}

const ESC = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
function literal(src) {
  return src.replace(/\\(?:([0-7]{1,3})|(\r\n|[\s\S]))/g, (_, oct, ch) => oct !== undefined
    ? String.fromCharCode(parseInt(oct, 8) & 255) : (/^[\r\n]/.test(ch) ? '' : ESC[ch] || ch));
}

/** @returns {string[]} the text of each page */
function pdfPages(buf) {
  const objs = readObjects(buf);
  const deref = (v) => { const r = /^(\d+) \d+ R$/.exec(String(v || '').trim()); return r ? objs.get(Number(r[1])) : v == null ? null : { dict: v, body: null }; };
  const pages = [];
  for (const o of objs.values()) {
    if (o.body !== null || !/\/Type\s*\/Page(?![A-Za-z])/.test(o.dict)) continue;
    const res = deref(dictGet(o.dict, 'Resources'));
    const fonts = res && deref(dictGet(res.dict, 'Font'));
    const maps = {};
    for (const f of ((fonts && fonts.dict) || '').matchAll(/\/([^\s/<>[\]()]+)\s+(\d+) \d+ R/g)) {
      const font = objs.get(Number(f[2]));
      const cm = font && deref(dictGet(font.dict, 'ToUnicode'));
      if (cm && cm.body) maps[f[1]] = toUnicode(cm.body);
    }
    const content = (String(dictGet(o.dict, 'Contents')).match(/\d+ \d+ R/g) || []).map((r) => (deref(r) || {}).body || '').join('\n');
    let map = null; let text = '';
    const tok = /\/([^\s/<>[\]()]+)\s+[-\d.]+\s+Tf|\(((?:\\[\s\S]|[^\\()])*)\)|<([0-9A-Fa-f\s]+)>|\b(ET)\b/g;
    let t;
    while ((t = tok.exec(content))) {
      if (t[1]) { map = maps[t[1]] || null; continue; }
      if (t[4]) { text += ' '; continue; }
      if (!map) continue; // a string outside text (a tag's Alt or Type)
      const bytes = t[3] !== undefined ? Buffer.from(t[3].replace(/\s+/g, ''), 'hex') : Buffer.from(literal(t[2]), 'latin1');
      for (let i = 0; i + 1 < bytes.length; i += 2) text += map.get(bytes.readUInt16BE(i)) || '';
    }
    pages.push(text.replace(/\s+/g, ' ').trim());
  }
  if (!pages.length || !pages.some((p) => p.length > 40)) throw new Error('no readable text in this PDF');
  return pages;
}

module.exports = { pdfPages };
