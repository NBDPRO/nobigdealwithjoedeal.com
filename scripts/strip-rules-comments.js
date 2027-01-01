#!/usr/bin/env node
/**
 * strip-rules-comments.js — keep firestore.rules under Google's upload cap.
 *
 * The Rules API refuses a ruleset whose sources total 262,144 bytes or more
 * ("Total size of sources must be smaller than 262144"). firestore.rules is
 * about 55% comments, and #2792 pushed the commented file to 263,469 bytes:
 * every deploy from 2026-11-05 02:50Z stopped at "Deploy Firestore rules", so
 * indexes, Storage rules and Cloud Functions stopped shipping too (Hosting
 * deploys first and kept going).
 *
 * The fix keeps the comments in the repo and drops them from the copy that is
 * uploaded. Only lines that are nothing but a `//` comment are removed (plus
 * trailing whitespace and runs of blank lines). A `//` after code, or inside a
 * string such as 'https://...', is never touched, so every code line deploys
 * byte-for-byte as tested. --write proves that before it writes: the code lines
 * of the output must equal the code lines of the input, in order.
 *
 *   node scripts/strip-rules-comments.js --check [file]   report; exit 1 if the
 *                                                          stripped copy would
 *                                                          still be too big
 *   node scripts/strip-rules-comments.js --write [file]   strip in place (the
 *                                                          deploy job only)
 *
 * file defaults to firestore.rules. Sizes are counted with LF line endings,
 * which is what the Linux deploy runner checks out.
 *
 * COMPACT (2027-01-01). A ruleset has a second limit, 250 KB once Google has
 * compiled it, checked when it is switched on and not when it is uploaded. The
 * CLI hides the reason: it only says "HTTP Error: 409, Release ... already
 * exists" (documentation/audit/RULES-COMPILED-CAP-2027-01-01.md). So the
 * uploaded copy is also made smaller in two ways that cannot change an answer:
 *   1. `allow ...: if false;` goes, and so does a match block left empty.
 *      Access needs one allow that says yes, so a line that never does adds
 *      nothing: no allow and a false allow both refuse.
 *   2. An expression that is written out dozens of times becomes a call to one
 *      helper (HELPERS below). Never in the lead's or the invoice's own
 *      rule or in the shared functions: those sit close to the limit of 1,000
 *      expressions a request may evaluate, and a call adds one.
 * compact() then undoes both on its own output and compares it, token by
 * token, with the input; any difference refuses the deploy. The rules suites
 * run on this same copy (ci.yml, and the gate in firebase-deploy.yml).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const LIMIT = 262144;
// Warn well before the cap so the next big rules PR gets a heads-up in CI
// instead of a dead deploy.
const WARN_AT = 240000;
// The compiled limit, in the one unit this script can count: words and signs of code. Nothing outside Google measures
// the compiled size, so this is the largest copy it is known to have switched on (40,350 on 2027-01-01, 5e8f8f66fd).
// 41,752 was refused. Raise it only when a bigger copy has gone live.
const MAX_WORDS = 40350;

function isCommentOnly(line) {
  return /^\s*\/\//.test(line);
}

function strip(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  for (const raw of lines) {
    if (isCommentOnly(raw)) continue;
    const line = raw.replace(/\s+$/, '');
    if (line === '' && out.length && out[out.length - 1] === '') continue;
    out.push(line);
  }
  while (out.length && out[0] === '') out.shift();
  return out.join('\n').replace(/\n*$/, '\n');
}

// ── Compact ───────────────────────────────────────────────────────────────
const TOKEN = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\/\/[^\n]*|[A-Za-z_]\w*|\d+(?:\.\d+)?|==|!=|<=|>=|&&|\|\||[^\s\w]/g;
function tokens(src) {
  const out = [];
  for (const m of src.matchAll(TOKEN)) if (!m[0].startsWith('//')) out.push({ t: m[0], at: m.index, end: m.index + m[0].length });
  return out;
}
const words = (src) => tokens(src).map((x) => x.t);

// name, its argument, and the expression it stands for. X in the expression is the argument: one name or a.b.c path.
// `whole` marks one that holds && or ==: it is only swapped where nothing next to it binds tighter.
const HELPERS = [
  { name: 'zStaffOf', arg: 'id', body: "(ownsTenantByUid(X) || (isCompanyStaff() && request.auth.token.get('companyId', '') == X))" },
  { name: 'zSolo', body: "request.auth.token.get('companyId', '') == '' && ownsTenantByUid(request.resource.data.companyId)", whole: true },
  { name: 'zWriter', body: "isAuth() && notViewer() && request.resource.data.userId == request.auth.uid", whole: true },
  { name: 'zActive', body: 'isAuth() && notViewer()', whole: true },
  { name: 'zLead', arg: 'id', body: 'get(/databases/$(database)/documents/leads/$(X)).data' },
  { name: 'zChanged', body: 'request.resource.data.diff(resource.data).affectedKeys()' },
  { name: 'zMine', body: 'isOwner(resource.data.userId)' },
  { name: 'zCompany', body: "request.auth.token.get('companyId', '')" },
].map((h) => Object.assign(h, { seq: words(h.body) }));
// Collections whose own rule is measured against the 1,000-expression limit (firestore-rules.lead-update-budget.test.js and
// the budget guard in firestore-rules.test.js): left as written.
const TIGHT = ['leads', 'invoices'];
const NEXT_TIGHTER = ['.', '[', '(', '==', '!=', '<', '>', '<=', '>=', 'in', 'is', '+', '-', '*', '/', '%'];
const PREV_TIGHTER = ['!', '.', '==', '!=', '<', '>', '<=', '>=', 'in', '+', '-', '*', '/', '%'];

/** The argument at tk[i]: a name or a dotted path. Returns how many tokens it takes, 0 when it is anything else. */
function argAt(tk, i) {
  if (!/^[A-Za-z_]/.test(tk[i] ? tk[i].t : '')) return 0;
  let n = 1;
  while (tk[i + n] && tk[i + n].t === '.' && /^[A-Za-z_]/.test(tk[i + n + 1] ? tk[i + n + 1].t : '')) n += 2;
  return n;
}
/** Where helper h matches at token i: { to, arg } or null. */
function matchAt(src, tk, i, h) {
  let j = i, arg = '';
  for (const want of h.seq) {
    if (want === 'X') {
      const n = argAt(tk, j);
      if (!n) return null;
      const got = tk.slice(j, j + n).map((x) => x.t).join('');
      if (arg && arg !== got) return null;
      arg = got;
      j += n;
    } else if (tk[j] && tk[j].t === want) j++;
    else return null;
  }
  const prev = i ? tk[i - 1].t : '', next = tk[j] ? tk[j].t : '';
  if (prev === '.') return null;
  if (h.whole && (PREV_TIGHTER.includes(prev) || NEXT_TIGHTER.includes(next))) return null;
  if (src.slice(tk[i].at, tk[j - 1].end).includes('//')) return null;   // a comment inside: leave it as it is
  return { to: j, arg };
}
/** The index of the } that closes the { at token i. */
function closeOf(tk, i) {
  for (let d = 0, k = i; k < tk.length; k++) {
    if (tk[k].t === '{') d++;
    else if (tk[k].t === '}' && --d === 0) return k;
  }
  return -1;
}
/** `match /a/{b} {` : the block's own { is the one after a space; {b} and {c=**} sit right behind a slash. */
function bodyOf(tk, i) {
  for (let k = i + 1; k < tk.length; k++) if (tk[k].t === '{' && tk[k - 1].t !== '/') return k;
  return -1;
}
const NEVER = /\ballow\s+[a-z]+(?:\s*,\s*[a-z]+)*\s*:\s*if\s+false\s*;/g;

/** Drop every allow that can never say yes, then every match block with nothing in it. */
function dropNever(src) {
  let s = blank(src, (x) => x.replace(NEVER, ''));
  for (;;) {
    const tk = tokens(s);
    let cut = null;
    for (let i = 0; i < tk.length && !cut; i++) {
      if (tk[i].t !== 'match' || (i && tk[i - 1].t === '.') || !tk[i + 1] || tk[i + 1].t !== '/') continue;
      const open = bodyOf(tk, i);
      if (open !== -1 && tk[open + 1] && tk[open + 1].t === '}') cut = [tk[i].at, tk[open + 1].end];
    }
    if (!cut) return s;
    s = s.slice(0, cut[0]) + s.slice(cut[1]);
  }
}
/** Run f over the parts of src that are not a comment. */
function blank(src, f) {
  return src.replace(/\r\n/g, '\n').split('\n').map((l) => (isCommentOnly(l) ? '' : l)).join('\n').split(/('(?:[^'\\\n]|\\.)*')/).map((p, i) => (i % 2 ? p : f(p))).join('');
}
/** The token ranges helpers may be used in: each match block at the top of the database; of a TIGHT one, only the blocks under it. */
function openRanges(tk) {
  const root = tk.findIndex((x, i) => x.t === 'match' && tk[i + 2] && tk[i + 2].t === 'databases');
  if (root === -1) return { at: -1, list: [] };
  const open = bodyOf(tk, root), end = closeOf(tk, open), list = [];
  for (let i = open + 1; i < end; i++) {
    if (tk[i].t === 'function') { i = closeOf(tk, tk.findIndex((x, k) => k > i && x.t === '{')); continue; }
    if (tk[i].t !== 'match') continue;
    const b = bodyOf(tk, i), c = closeOf(tk, b);
    if (!TIGHT.includes(tk[i + 2].t)) list.push([b, c]);
    else for (let k = b + 1; k < c; k++) {   // its own rule stays as written; what hangs under it does not run with it
      if (tk[k].t !== 'match' || tk[k - 1].t === '.') continue;
      const nb = bodyOf(tk, k), nc = closeOf(tk, nb);
      list.push([nb, nc]);
      k = nc;
    }
    i = c;
  }
  return { at: tk[open].end, list };
}
function useHelpers(src) {
  const tk = tokens(src), r = openRanges(tk), used = new Set();
  if (r.at === -1) return { text: src, used: [] };
  const edits = [];
  for (const [a, b] of r.list) {
    for (let i = a; i < b; i++) {
      for (const h of HELPERS) {
        const m = matchAt(src, tk, i, h);
        if (!m || m.to > b) continue;
        edits.push([tk[i].at, tk[m.to - 1].end, h.name + '(' + m.arg + ')']);
        used.add(h);
        i = m.to - 1;
        break;
      }
    }
  }
  let out = src;
  for (const [from, to, text] of edits.reverse()) out = out.slice(0, from) + text + out.slice(to);
  const defs = HELPERS.filter((h) => used.has(h)).map((h) => '\n    function ' + h.name + '(' + (h.arg || '') + ') { return ' + h.body.replace(/\bX\b/g, h.arg || '') + '; }').join('');
  return { text: out.slice(0, r.at) + defs + out.slice(r.at), used: HELPERS.filter((h) => used.has(h)) };
}
/** useHelpers() undone: the helper lines out, every call written out again. The tokens of the result. */
function undoHelpers(text, used) {
  const w = words(text), out = [];
  const at = (i, seq) => seq.every((t, k) => w[i + k] === t);
  const byName = new Map(used.map((h) => [h.name, h]));
  for (let i = 0; i < w.length; i++) {
    if (w[i] === 'function' && byName.has(w[i + 1])) {
      const h = byName.get(w[i + 1]), want = words('function ' + h.name + '(' + (h.arg || '') + ') { return ' + h.body.replace(/\bX\b/g, h.arg || '') + '; }');
      if (!at(i, want)) return null;
      i += want.length - 1;
      continue;
    }
    const h = byName.get(w[i]);
    if (!h) { out.push(w[i]); continue; }
    const close = w.indexOf(')', i), arg = w.slice(i + 2, close);
    if (w[i + 1] !== '(' || !!h.arg !== !!arg.length) return null;
    h.seq.forEach((t) => (t === 'X' ? out.push(...arg) : out.push(t)));
    i = close;
  }
  return out;
}
function compact(src) {
  const kept = dropNever(src), r = useHelpers(kept);
  if (HELPERS.some((h) => words(src).includes(h.name))) throw new Error('a helper name is already used in the rules');
  const back = undoHelpers(r.text, r.used), want = words(kept);
  if (!back || back.length !== want.length || back.some((t, i) => t !== want[i])) throw new Error('the helpers do not write out to the same rules');
  // Only never-allow lines and empty blocks may be gone: what is left of the input's allow lines is the same list.
  const allows = (s) => blank(s, (x) => x.replace(NEVER, '')).match(/\ballow\s/g) || [];
  if (allows(src).length !== (kept.match(/\ballow\s/g) || []).length) throw new Error('an allow line that can say yes went missing');
  return r.text;
}

function codeLines(src) {
  return src
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => !isCommentOnly(l))
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l !== '');
}

function main(argv) {
  const mode = argv[0];
  if (mode !== '--check' && mode !== '--write') {
    console.error('usage: strip-rules-comments.js --check|--write [file]');
    return 2;
  }
  const file = path.resolve(argv[1] || 'firestore.rules');
  const src = fs.readFileSync(file, 'utf8');
  const rawBytes = Buffer.byteLength(src.replace(/\r\n/g, '\n'), 'utf8');
  const a = codeLines(src);
  const b = codeLines(strip(src));
  if (a.length !== b.length || a.some((l, i) => l !== b[i])) {
    console.error('::error::strip-rules-comments: stripping changed a code line; refusing.');
    return 1;
  }
  let out;
  try {
    out = strip(compact(src));
  } catch (e) {
    console.error('::error::strip-rules-comments: ' + e.message + '; refusing.');
    return 1;
  }
  const outBytes = Buffer.byteLength(out, 'utf8');
  const size = words(out).length;

  const name = path.basename(file);
  console.log(`${name}: ${rawBytes} bytes with comments, ${outBytes} bytes uploaded (limit ${LIMIT}).`);
  if (outBytes >= LIMIT) {
    console.error(`::error::${name} is still ${outBytes} bytes without comments; the Rules API caps uploads at ${LIMIT}. Split or shrink the rules.`);
    return 1;
  }
  if (outBytes >= WARN_AT) {
    console.log(`::warning::${name} uploads at ${outBytes} bytes, close to the ${LIMIT} cap.`);
  }
  console.log(`${name}: ${words(src).length} words of code, ${size} uploaded (limit ${MAX_WORDS}).`);
  if (size >= MAX_WORDS) {
    console.error(`::error::${name} is ${size} words of code after compacting. Google would take the upload and then refuse to switch it on (250 KB compiled). Shrink the rules, or add a repeated expression to HELPERS in scripts/strip-rules-comments.js.`);
    return 1;
  }
  if (mode === '--write') fs.writeFileSync(file, out);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { strip, codeLines, isCommentOnly, compact, words, LIMIT, MAX_WORDS };
