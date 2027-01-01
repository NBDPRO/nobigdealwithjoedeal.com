/**
 * functions/sign-packet-logic.js: the rules of a signing packet (sign-packet.js), pure.
 */
'use strict';

const MIN_PAPERS = 2;
const MAX_PAPERS = 8;
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** What the office picked → { papers: [{ docId, required }] } in its order, or { error }. */
function cleanPapers(raw) {
  if (!Array.isArray(raw) || raw.length < MIN_PAPERS) return { error: 'Pick at least two papers.' };
  if (raw.length > MAX_PAPERS) return { error: 'Up to ' + MAX_PAPERS + ' papers in one link.' };
  const papers = [];
  for (const p of raw) {
    const docId = p && p.docId;
    if (typeof docId !== 'string' || !ID_RE.test(docId)) return { error: 'A paper could not be read. Pick the papers again.' };
    if (papers.some((x) => x.docId === docId)) return { error: 'The same paper is in the list twice.' };
    papers.push({ docId, required: p.required !== false });
  }
  if (!papers.some((p) => p.required)) return { error: 'At least one paper has to be required.' };
  return { papers };
}

/** What a paper is called on the page: one short line. */
function nameOf(row) {
  const r = row || {};
  return String(r.typeName || r.type || 'Document').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Document';
}

/**
 * One paper: 'signed' (and its signed copy is stored), 'unsaved' (signed, the copy was not stored), 'open', or 'closed'
 * (turned off, replaced, run out, or missing). A paper signed another way (in person, a new link) is signed.
 */
function paperState(tok, row, nowMs) {
  const r = row || {};
  if ((r.status === 'signed' || r.signedAt) && r.signedSaveFailed !== true) return 'signed';
  if (!tok) return 'closed';
  if (tok.status === 'signed') return tok.signedSaveFailed === true || r.signedSaveFailed === true ? 'unsaved' : 'signed';
  const end = tok.expiresAt && typeof tok.expiresAt.toMillis === 'function' ? tok.expiresAt.toMillis() : 0;
  return tok.status === 'pending' && end > nowMs ? 'open' : 'closed';
}

/** read: [{ paper, tok, row }] in the packet's order → { papers, complete }. Complete = every required paper is signed and stored. */
function stateOf(read, nowMs) {
  const papers = (read || []).map((x, i) => ({ n: i + 1, docId: x.paper.docId, token: x.paper.token, name: x.paper.name, required: x.paper.required !== false, state: paperState(x.tok, x.row, nowMs) }));
  const need = papers.filter((p) => p.required);
  return { papers, complete: need.length > 0 && need.every((p) => p.state === 'signed') };
}

module.exports = { MIN_PAPERS, MAX_PAPERS, ID_RE, cleanPapers, nameOf, paperState, stateOf };
