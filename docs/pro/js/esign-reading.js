/**
 * esign-reading.js: an estimate contract at reading size on a phone (2026-12-26).
 *
 * The contract is a letter-size PDF. Fitted to a 390px screen its 10pt text shows at about 6px, so a homeowner had to
 * zoom and drag to read what they sign. sendEstimateEnvelope now also stores the document's words as blocks, written by
 * the same calls that draw the PDF (functions/estimate-esign-pdf.js, Layout.read). This lays those blocks out in one
 * column, with the signer's own boxes where they stand in the document. What is signed is still the PDF, and the
 * printed pages are one tap away.
 *
 * Every word goes in through textContent: a customer's name or a line item is never markup.
 */

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/** The PDF's type size says what a line is: 16 the company, 13 a heading or the price, 8.5 bold a section caption. */
function textNode(b) {
  if (b.b && b.s >= 16) return el('p', 'es-r-co', b.t);
  if (b.b && b.s >= 13) return el('h2', 'es-r-h', b.t);
  if (b.b && b.s < 9) return el('h3', 'es-r-cap', b.t);
  if (b.b) return el('p', 'es-r-p es-r-b', b.t);
  return el('p', b.s <= 9 ? 'es-r-p es-r-small' : 'es-r-p', b.t);
}

/**
 * @param {HTMLElement} root   emptied and filled
 * @param {object[]} blocks    envelope.readable
 * @param {(id: string) => HTMLElement|null} fieldFor  the signer's own box, or null when it is someone else's
 */
export function renderReading(root, blocks, fieldFor) {
  root.textContent = '';
  const page = () => root.appendChild(el('article', 'es-read'));
  let card = page();
  let table = null;
  let qty = 'Qty';
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    if (b.k !== 'row') table = null;
    if (b.k === 'page') card = page();
    else if (b.k === 'rule') card.appendChild(el('hr', 'es-r-rule'));
    else if (b.k === 'line') card.appendChild(el('div', 'es-r-line'));
    else if (b.k === 'rowhead') { if (Array.isArray(b.cells) && b.cells[1]) qty = b.cells[1]; }
    else if (b.k === 'text' && typeof b.t === 'string') card.appendChild(textNode(b));
    else if (b.k === 'row') {
      if (!table) table = card.appendChild(el('ul', 'es-r-rows'));
      const li = table.appendChild(el('li', 'es-r-row'));
      const left = li.appendChild(el('div', 'es-r-item', b.t));
      if (b.q) left.appendChild(el('span', 'es-r-qty', `${qty} ${b.q}`));
      if (b.a) li.appendChild(el('div', 'es-r-amt', b.a));
    } else if (b.k === 'sign') {
      const box = card.appendChild(el('div', 'es-r-sign'));
      box.appendChild(el('div', 'es-r-label', b.t));
      box.appendChild(fieldFor(b.sig) || el('div', 'es-r-line'));
      if (b.name) box.appendChild(el('div', 'es-r-name', b.name));
      box.appendChild(el('div', 'es-r-label', 'Date'));
      box.appendChild(fieldFor(b.date) || el('div', 'es-r-line'));
    }
  }
}

/** Reading blocks this page can show: sent by the server, every one of the signer's boxes in them, and the stylesheet
    that lays them out (an old esign.css may still be in the browser's cache). Otherwise the PDF pages, as before. */
export function canRead(envelope) {
  const blocks = envelope && envelope.readable;
  if (!Array.isArray(blocks) || !blocks.length) return false;
  if (!getComputedStyle(document.documentElement).getPropertyValue('--es-reading').trim()) return false;
  const ids = new Set(blocks.filter((b) => b && b.k === 'sign').flatMap((b) => [b.sig, b.date]));
  return (envelope.fields || []).every((f) => ids.has(f.id));
}
