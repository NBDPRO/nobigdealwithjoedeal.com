'use strict';
/**
 * tests/lib/make-docx.js — a small real .docx built in memory (2026-12-22, J-055),
 * so no Word file has to live in the repo. `p()` and friends write Word's own XML.
 */
const zlib = require('zlib');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
/** One run. `o.b` bold, `o.u` underlined. Text or raw XML ({ xml }). */
const r = (s, o) => `<w:r>${o ? `<w:rPr>${o.b ? '<w:b/>' : ''}${o.u ? '<w:u w:val="single"/>' : ''}</w:rPr>` : ''}${s && s.xml ? s.xml : `<w:t xml:space="preserve">${esc(s)}</w:t>`}</w:r>`;
/** A paragraph from text or ready runs. `o.style`, `o.num` (list id). */
const p = (s, o) => `<w:p><w:pPr>${o && o.style ? `<w:pStyle w:val="${o.style}"/>` : ''}${o && o.num ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${o.num}"/></w:numPr>` : ''}</w:pPr>${/^</.test(s) ? s : r(s)}</w:p>`;
const table = (rows) => `<w:tbl>${rows.map((c) => `<w:tr>${c.map((x) => `<w:tc>${p(x)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
const doc = (body) => `<?xml version="1.0"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`;
const STYLES = `<w:styles ${W}><w:style w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`;
const NUMBERS = `<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;

/** { name: text } → zip bytes. `store` leaves the parts uncompressed. */
function zip(parts, store) {
  const local = [], central = [];
  let at = 0;
  Object.keys(parts).forEach((name) => {
    const raw = Buffer.from(parts[name]), body = store ? raw : zlib.deflateRawSync(raw), nb = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(store ? 0 : 8, 8); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(store ? 0 : 8, 10); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(at, 42);
    local.push(h, nb, body); central.push(c, nb); at += 30 + nb.length + body.length;
  });
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...local, dir, end]);
}
/** Body XML → .docx bytes. */
const docx = (body, more, store) => zip(Object.assign({ '[Content_Types].xml': '<Types/>', 'word/document.xml': doc(body), 'word/styles.xml': STYLES, 'word/numbering.xml': NUMBERS }, more || {}), store);
/** Bytes → what an <input type="file"> hands over. */
const asFile = (bytes, name) => ({ name, size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) });

module.exports = { r, p, table, docx, zip, asFile };
