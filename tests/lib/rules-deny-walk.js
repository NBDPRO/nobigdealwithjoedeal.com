/**
 * rules-deny-walk.js: reads a Firebase rules file and works out, for ONE fixed token, which `allow` lines could
 * ever say yes. Zero dependencies, no emulator (2026-12-29, for the crew login; tests/crew-login-rules-2026-12-29).
 *
 * It evaluates every allow line with what is KNOWN (the token's claims, constants) and keeps everything it cannot
 * know (a document's fields, a path segment, time) as "unknown". false with unknowns in it = false whatever the
 * data says, so that line refuses this token always. true or unknown = the line is listed as open.
 *
 * One fact about the token's owner is taken as given, and named by the suite that uses this: no EXISTING document
 * names their uid as its owner. So `request.auth.uid == <a field of a stored document>` is false.
 *
 * It is a reader for our own two files, not a rules engine: anything it does not understand becomes unknown,
 * which can only make it list MORE lines as open, never fewer.
 */
'use strict';

const U = (tag) => ({ u: true, tag: tag || '' });          // unknown value; tag 'stored' = from a stored document
const ERR = { err: true };                                  // an expression that throws: denies, unless || saves it
const isU = (v) => !!v && v.u === true;
const UID = { uid: true };

function strip(src) {
  // comments out, strings kept (a // inside a quoted string is not a comment)
  let out = '', q = null;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { out += c; if (c === '\\') { out += src[++i]; } else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; out += c; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 1; continue; }
    out += c;
  }
  return out;
}

const TOK = /\s*(?:(\/(?:[A-Za-z_]+|\$\([^()]*(?:\([^()]*(?:\([^()]*\)[^()]*)*\)[^()]*)*\))(?:\/(?:[A-Za-z0-9_]+|\$\([^()]*(?:\([^()]*(?:\([^()]*\)[^()]*)*\)[^()]*)*\)))+)|(\d+(?:\.\d+)?)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|([A-Za-z_]\w*)|(\|\||&&|==|!=|<=|>=|[-+*/%<>!?:.,()[\]{}=;]))/y;
function lex(s) {
  const out = [];
  TOK.lastIndex = 0;
  while (TOK.lastIndex < s.length) {
    if (!s.slice(TOK.lastIndex).trim()) break;
    const at = TOK.lastIndex, m = TOK.exec(s);
    if (!m) throw new Error('rules-deny-walk cannot read: ' + s.slice(at, at + 60));
    // a path only where a value can start: after ( , = or an operator
    if (m[1]) out.push({ k: 'path' }); else if (m[2]) out.push({ k: 'num', v: Number(m[2]) });
    else if (m[3]) out.push({ k: 'str', v: m[3].slice(1, -1) }); else if (m[4]) out.push({ k: 'id', v: m[4] }); else out.push({ k: m[5] });
  }
  out.push({ k: 'end' });
  return out;
}

function parse(src) {
  const t = lex(src);
  let i = 0;
  const is = (k, v) => t[i].k === k && (v === undefined || t[i].v === v);
  const take = (k) => { if (!is(k)) throw new Error('expected ' + k + ', got ' + t[i].k + ' in ' + src.slice(0, 80)); return t[i++]; };
  function expr() {
    const c = or();
    if (!is('?')) return c;
    i++; const a = expr(); take(':'); const b = expr();
    return { op: '?', c, a, b };
  }
  function or() { let l = and(); while (is('||')) { i++; l = { op: '||', l, r: and() }; } return l; }
  function and() { let l = rel(); while (is('&&')) { i++; l = { op: '&&', l, r: rel() }; } return l; }
  function rel() {
    let l = add();
    for (;;) {
      if (['==', '!=', '<', '>', '<=', '>='].includes(t[i].k)) { const op = t[i++].k; l = { op, l, r: add() }; } else if (is('id', 'in')) { i++; l = { op: 'in', l, r: add() }; } else if (is('id', 'is')) { i++; i++; l = { op: 'is', l }; } else return l;
    }
  }
  function add() { let l = unary(); while (['+', '-', '*', '/', '%'].includes(t[i].k)) { i++; l = { op: 'math', l, r: unary() }; } return l; }
  function unary() { if (is('!')) { i++; return { op: '!', a: unary() }; } if (is('-')) { i++; unary(); return { op: 'unk' }; } return post(); }
  function post() {
    let e;
    if (is('(')) { i++; e = expr(); take(')'); } else if (is('[')) { i++; const items = []; while (!is(']')) { items.push(expr()); if (is(',')) i++; } i++; e = { op: 'list', items }; } else if (is('{')) { let d = 0; do { if (is('{')) d++; if (is('}')) d--; i++; } while (d); e = { op: 'unk' }; } else if (is('path')) { i++; e = { op: 'unk' }; } else if (is('num') || is('str')) e = { op: 'const', v: t[i++].v };
    else { const n = take('id').v; e = n === 'true' ? { op: 'const', v: true } : n === 'false' ? { op: 'const', v: false } : n === 'null' ? { op: 'const', v: null } : { op: 'id', n }; }
    for (;;) {
      if (is('.')) { i++; e = { op: 'dot', o: e, n: take('id').v }; } else if (is('(')) { i++; const args = []; while (!is(')')) { args.push(expr()); if (is(',')) i++; } i++; e = { op: 'call', f: e, args }; } else if (is('[')) { i++; const ix = expr(); let to = null; if (is(':')) { i++; to = expr(); } take(']'); e = { op: 'idx', o: e, ix, to }; } else return e;
    }
  }
  const e = expr();
  if (!is('end')) throw new Error('left over: ' + JSON.stringify(t[i]) + ' in ' + src.slice(0, 80));
  return e;
}

/** The file as { fns: {name: {params, lets, ret}}, allows: [{ path, ops, src }] }. A name declared twice is an error. */
function read(source) {
  const s = strip(source);
  const fns = Object.create(null), allows = [], stack = [];
  let i = 0;
  const re = /\s*(?:function\s+(\w+)\s*\(([^)]*)\)\s*\{|match\s+(\/\S+)\s*\{|service\s+\S+\s*\{|allow\s+([a-z, ]+?)\s*(?::\s*if\s|;)|(\}))|rules_version[^;]*;/y;
  while (i < s.length) {
    if (!s.slice(i).trim()) break;
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m) throw new Error('rules-deny-walk lost at: ' + s.slice(i, i + 80));
    i = re.lastIndex;
    if (m[1]) {
      const end = bodyEnd(s, i) - 1;
      const body = s.slice(i, end);
      const lets = [], ret = [];
      splitOut(body).map((x) => x.trim()).filter(Boolean).forEach((st) => {
        const l = /^let\s+(\w+)\s*=\s*([\s\S]+)$/.exec(st), r = /^return\s*([\s\S]+)$/.exec(st);
        if (l) lets.push([l[1], parse(l[2])]); else if (r) ret.push(parse(r[1])); else throw new Error('function body: ' + st.slice(0, 60));
      });
      // Two functions of one name in two match blocks: calls resolve to the nearest; we keep both and try each.
      (fns[m[1]] = fns[m[1]] || []).push({ params: m[2].split(',').map((x) => x.trim()).filter(Boolean), lets, ret: ret[0], at: stack.join('') });
      i = end + 1;
    } else if (m[3]) stack.push(m[3]);
    else if (/^\s*service/.test(m[0])) stack.push('');
    else if (m[4]) {
      const end = /;$/.test(m[0]) ? i : i + splitOut(s.slice(i, i + 20000))[0].length;
      allows.push({ path: stack.join(''), ops: m[4].replace(/\s+/g, ''), src: /;$/.test(m[0]) ? 'true' : s.slice(i, end).trim() });
      i = /;$/.test(m[0]) ? i : end + 1;
    } else if (m[5]) stack.pop();
  }
  return { fns, allows };
}
/** Split on ; outside quotes. */
function splitOut(s) { const out = []; let q = null, from = 0; for (let i = 0; i < s.length; i++) { const c = s[i]; if (q) { if (c === '\\') i++; else if (c === q) q = null; } else if (c === "'" || c === '"') q = c; else if (c === ';') { out.push(s.slice(from, i)); from = i + 1; } } out.push(s.slice(from)); return out; }
function bodyEnd(s, from) { let d = 1, q = null, i = from; for (; d; i++) { const c = s[i]; if (q) { if (c === '\\') i++; else if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '{') d++; else if (c === '}') d--; } return i; }

function evaluate(ast, env, ctx, depth) {
  if (depth > 60) return U();
  const ev = (a) => evaluate(a, env, ctx, depth + 1);
  const known = (v) => !isU(v) && v !== ERR && !(v && v.auth) && !(v && v.token) && v !== UID;
  switch (ast.op) {
    case 'const': return ast.v;
    case 'unk': return U();
    case 'list': return ast.items.map(ev);
    case 'math': { ev(ast.l); return U(); }
    case 'is': return U();
    case 'id':
      if (Object.prototype.hasOwnProperty.call(env, ast.n)) { const b = env[ast.n]; return b && b.lazy ? (b.v === undefined ? (b.v = b.lazy()) : b.v) : b; }
      if (ast.n === 'request') return { request: true };
      if (ast.n === 'resource') return U('stored');
      return U();
    case '?': { const c = ev(ast.c); if (c === ERR) return ERR; if (c === true) return ev(ast.a); if (c === false) return ev(ast.b); const a = ev(ast.a), b = ev(ast.b); return a === b ? a : ((a === false || a === ERR) && (b === false || b === ERR) ? false : U()); }
    case '||': { const l = ev(ast.l); if (l === true) return true; const r = ev(ast.r); if (r === true) return true; if (isU(l) || isU(r)) return U(); return l === ERR || r === ERR ? ERR : false; }
    case '&&': { const l = ev(ast.l); if (l === false) return false; const r = ev(ast.r); if (r === false) return false; if (l === ERR || r === ERR) return ERR; return l === true && r === true ? true : U(); }
    case '!': { const a = ev(ast.a); return a === true ? false : a === false ? true : a; }
    case '==': case '!=': {
      const l = ev(ast.l), r = ev(ast.r);
      if (l === ERR || r === ERR) return ERR;
      const flip = (v) => (ast.op === '!=' ? !v : v);
      if (l === UID && r === UID) return flip(true);
      const other = l === UID ? r : r === UID ? l : null;
      if (other !== null) return isU(other) ? (other.tag === 'stored' ? flip(false) : U()) : flip(false);
      if (l && l.auth) return flip(false);                      // request.auth is not null
      if (known(l) && known(r) && typeof l !== 'object' && typeof r !== 'object') return flip(l === r);
      return U();
    }
    case 'in': {
      const l = ev(ast.l), r = ev(ast.r);
      if (l === ERR || r === ERR) return ERR;
      if (Array.isArray(r) && known(l) && r.every((x) => known(x))) return r.includes(l);
      if (Array.isArray(r) && !r.length) return false;
      return U();
    }
    case '<': case '>': case '<=': case '>=': { const l = ev(ast.l), r = ev(ast.r); return l === ERR || r === ERR ? ERR : U(); }
    case 'idx': { const o = ev(ast.o); return o === ERR ? ERR : U(isU(o) ? o.tag : ''); }
    case 'dot': {
      const o = ev(ast.o);
      if (o === ERR) return ERR;
      if (o && o.request) return ast.n === 'auth' ? { auth: true } : ast.n === 'resource' ? U('new') : U();
      if (o && o.auth) return ast.n === 'uid' ? UID : ast.n === 'token' ? { token: ctx.claims } : U();
      if (o && o.token) return Object.prototype.hasOwnProperty.call(o.token, ast.n) ? o.token[ast.n] : ERR;
      return U(isU(o) ? o.tag : '');
    }
    case 'call': {
      if (ast.f.op === 'dot') {
        const o = ev(ast.f.o);
        if (o === ERR) return ERR;
        const args = ast.args.map(ev);
        if (o && o.token && ast.f.n === 'get') { const k = args[0]; return Object.prototype.hasOwnProperty.call(o.token, k) ? o.token[k] : args[1]; }
        // .get(key, <the caller's own uid>) on a stored document may be the uid itself, by default
        if (ast.f.n === 'get' && args[1] === UID) return U();
        return U(isU(o) ? o.tag : '');
      }
      const n = ast.f.n;
      if (n === 'get') return U('stored');
      if (n === 'exists' || n === 'getAfter' || n === 'debug' || !ctx.fns[n]) return U();
      const args = ast.args.map(ev);
      const outs = ctx.fns[n].filter((f) => f.params.length === args.length).map((f) => {
        const e = Object.assign(Object.create(null), {});
        f.params.forEach((p, j) => { e[p] = args[j]; });
        f.lets.forEach(([name, a]) => { e[name] = { lazy: () => evaluate(a, e, ctx, depth + 1) }; });
        return evaluate(f.ret, e, ctx, depth + 1);
      });
      if (!outs.length) return U();
      return outs.every((x) => x === outs[0]) ? outs[0] : (outs.every((x) => x === false || x === ERR) ? false : U());
    }
    default: return U();
  }
}

/** → [{ path, ops, verdict: 'deny' | 'open', src }] for a signed-in token with exactly these claims. */
function walk(source, claims) {
  const f = read(source);
  const ctx = { fns: f.fns, claims };
  return f.allows.map((a) => {
    const v = evaluate(parse(a.src), Object.create(null), ctx, 0);
    return { path: a.path, ops: a.ops, verdict: v === false || v === ERR ? 'deny' : 'open', sure: v === true, src: a.src };
  });
}

module.exports = { walk, read };
