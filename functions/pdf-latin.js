/**
 * pdf-latin.js — letters the standard PDF fonts cannot draw, spelled with ones
 * they can (2026-12-22).
 *
 * pdf-lib's built-in Helvetica only holds the Western European letters
 * (WinAnsi). Everything else was deleted, so "Nguyễn Thị Hương" was printed
 * and signed as "Nguyn Th Hng". An accent the font lacks is dropped and its
 * letter stays ("Nguyen Thi Huong"); é, ñ, ö and the like still print as
 * typed. A letter with no Latin form prints as "?", so it is seen, not lost.
 */
'use strict';

const LATIN1 = /[\x09\x0A\x0D\x20-\x7E¡-ÿ]/;
const LETTERS = {
  'đ': 'd', 'Đ': 'D', 'ł': 'l', 'Ł': 'L', 'ı': 'i', 'ħ': 'h', 'Ħ': 'H', 'ŧ': 't', 'Ŧ': 'T', 'ŋ': 'ng', 'Ŋ': 'Ng',
  'œ': 'oe', 'Œ': 'OE', 'ə': 'e', 'Ə': 'E', 'ẞ': 'SS', 'ĳ': 'ij', 'Ĳ': 'IJ', 'ʻ': "'", 'ʼ': "'",
};

function latinize(s) {
  let out = '';
  for (const ch of String(s == null ? '' : s).normalize('NFC')) {
    if (LATIN1.test(ch)) { out += ch; continue; }
    if (LETTERS[ch]) { out += LETTERS[ch]; continue; }
    const base = ch.normalize('NFD').replace(/\p{M}/gu, '');
    if (base !== ch && [...base].every((c) => LATIN1.test(c) || LETTERS[c])) out += [...base].map((c) => LETTERS[c] || c).join('');
    else if (/\p{L}/u.test(ch)) out += '?';
    else out += ch;   // punctuation and symbols: the caller's own rule
  }
  return out;
}

module.exports = { latinize };
