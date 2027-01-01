/**
 * tests/rules-compact-2027-01-01.test.js
 *
 * Google refuses to switch on a ruleset over 250 KB once compiled, and the CLI reports it as "409 ... already exists"
 * (2027-01-01, documentation/audit/RULES-COMPILED-CAP-2027-01-01.md). scripts/strip-rules-comments.js uploads a smaller
 * copy. This suite proves, with its own reader of the rules, that the copy answers exactly as the file does: the same
 * functions, and for every path the same allows, apart from the ones that say `if false` and so never allow anything.
 * CI then runs the emulator suites on that same copy.
 *
 * Zero deps. Run: node tests/rules-compact-2027-01-01.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts/strip-rules-comments.js');
const S = require(SCRIPT);

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

// ── this suite's own reader: one pass, character by character ─────────────
function read(src) {
  const t = [];
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === "'" || c === '"') { let k = i + 1; while (src[k] !== c) k += src[k] === '\\' ? 2 : 1; t.push(src.slice(i, k + 1)); i = k + 1; continue; }
    if (/\w/.test(c)) { let k = i; while (/\w/.test(src[k] || '')) k++; t.push(src.slice(i, k)); i = k; continue; }
    const two = src.slice(i, i + 2);
    if (['&&', '||', '==', '!=', '<=', '>='].includes(two)) { t.push(two); i += 2; continue; }
    t.push(c); i++;
  }
  return t;
}
/** { functions: {scope name: text}, allows: {path: [methods: condition]} } */
function facts(src) {
  const t = read(src), fn = new Map(), al = new Map();
  let i = 0;
  const until = (stop) => { const out = []; while (t[i] !== stop) out.push(t[i++]); i++; return out; };
  (function block(where) {
    while (i < t.length && t[i] !== '}') {
      if (t[i] === 'match') {
        i++; let p = '';
        while (!(t[i] === '{' && t[i - 1] !== '/')) p += t[i++];
        i++; block(where + p); i++;
      } else if (t[i] === 'function') {
        const from = i; let d = 0;
        while (t[i] !== '{') i++;
        do { if (t[i] === '{') d++; if (t[i] === '}') d--; i++; } while (d);
        fn.set(where + ' ' + t[from + 1], t.slice(from, i).join(' '));
      } else if (t[i] === 'allow') {
        i++; const m = until(':').join(''); i++;   // "if"
        const k = where; al.set(k, (al.get(k) || []).concat(m + ': ' + until(';').join(' ')));
      } else i++;
    }
  })('');
  return { fn, al };
}
/** Write every helper call out again, with the definition found in the copy itself. */
function expander(copy) {
  const defs = new Map();
  for (const [k, text] of facts(copy).fn) {
    const m = /^\S* (z[A-Z]\w*)$/.exec(k);
    if (!m) continue;
    const d = /^function \w+ \( (\w*) ?\) \{ return (.*) ; \}$/.exec(text);
    defs.set(m[1], { arg: d[1], body: d[2] });
  }
  const re = /\b(z[A-Z]\w*) \( ([\w. ]*?) ?\)/;
  const out = (s) => { for (let m; (m = re.exec(s));) { const d = defs.get(m[1]); s = s.slice(0, m.index) + (d.arg ? d.body.replace(new RegExp('\\b' + d.arg + '\\b', 'g'), m[2]) : d.body) + s.slice(m.index + m[0].length); } return s; };
  return { defs, out };
}
function differences(src, copy) {
  const a = facts(src), b = facts(copy), x = expander(copy), bad = [];
  for (const [k, v] of a.fn) if (x.out(b.fn.get(k) || 'missing') !== v) bad.push('function' + k);
  for (const k of b.fn.keys()) if (!a.fn.has(k) && !x.defs.has(k.split(' ')[1])) bad.push('new function ' + k);
  const paths = new Set([...a.al.keys(), ...b.al.keys()]);
  for (const p of paths) {
    const want = (a.al.get(p) || []).filter((l) => !/: false$/.test(l)), got = (b.al.get(p) || []).map(x.out);
    if (JSON.stringify(want) !== JSON.stringify(got)) bad.push(p);
  }
  return bad;
}

console.log('\nThe real firestore.rules');
const SRC = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8').replace(/\r\n/g, '\n');
const COPY = S.strip(S.compact(SRC));
const A = facts(SRC), B = facts(COPY);
ok('control: the reader sees the whole file (over 200 functions and 200 paths with an allow)', A.fn.size > 200 && A.al.size > 200, A.fn.size + ' / ' + A.al.size);
const bad = differences(SRC, COPY);
ok('every function and every allow reads the same in the uploaded copy', bad.length === 0, bad.slice(0, 5).join(' | '));
ok('the only allows gone are the ones that never allow', [...B.al.values()].every((l) => l.every((x) => !/: false$/.test(x))));
ok('control: a loosened allow in the copy is noticed', differences(SRC, COPY.replace('if zActive()', 'if isAuth()')).length > 0);
ok('control: a dropped allow in the copy is noticed', differences(SRC, COPY.replace(/allow delete: if [^;]*;/, '')).length > 0);
ok('the copy is under the size Google is known to switch on', S.words(COPY).length < S.MAX_WORDS, S.words(COPY).length + ' of ' + S.MAX_WORDS);
ok('no helper is used in the shared functions, or in the lead\'s or invoice\'s own rule (the 1,000-expression limit)',
  ['leads/{leadId}', 'invoices/{invoiceId}'].every((p) => [...B.al].filter(([k]) => k.endsWith('/documents/' + p)).length === 1 && [...B.al].filter(([k]) => k.endsWith('/documents/' + p)).every(([, l]) => l.every((x) => !/\bz[A-Z]/.test(x)))) &&
  [...B.fn].every(([k, v]) => !/^\/databases\/\{database\}\/documents [^z]/.test(k) || !/\bz[A-Z]/.test(v)));

console.log('\nSmall cases');
const wrap = (body) => "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n" + body + '\n  }\n}\n';
const one = (cond) => S.compact(wrap('    match /a/{id} { allow read: if ' + cond + '; }'));
const says = (cond) => (facts(one(cond)).al.get('/databases/{database}/documents/a/{id}') || [''])[0];
ok('a repeated expression becomes a call', says("request.auth.token.get('companyId', '') == id") === "read: zCompany ( ) == id");
ok('a "not" in front of the first half is left alone', says('!isAuth() && notViewer()') === 'read: ! isAuth ( ) && notViewer ( )');
ok('a comparison behind the last half is left alone', says('isAuth() && notViewer() == true') === 'read: isAuth ( ) && notViewer ( ) == true');
ok('an "or" next to it is fine, "and" binds tighter', says('isAdmin() || isAuth() && notViewer()') === 'read: isAdmin ( ) || zActive ( )');
ok('two different arguments are not one call', !/zStaffOf/.test(one("(ownsTenantByUid(a) || (isCompanyStaff() && request.auth.token.get('companyId', '') == b))")));
ok('a lead read by a path keeps its path', /zLead \( resource \. data \. leadId \)/.test(says('get(/databases/$(database)/documents/leads/$(resource.data.leadId)).data.userId == 1')));
ok('a comment in the middle leaves the expression as it is', !/zActive/.test(one('isAuth() && // why\n notViewer()')));
const nest = S.compact(wrap("    match /x/{id} { allow read, write: if false; match /y/{k} { allow read: if false; } }\n    match /b/{id} { allow read: if isAuth(); allow write: if false; }\n    match /c/{id} { allow read: if 'allow read: if false;' == id; }"));
const nf = facts(nest);
ok('blocks that never allow anything go, nested ones too', nf.al.size === 2 && !/match \/[xy]\//.test(nest));
ok('the same words inside a string stay', /'allow read: if false;' == id/.test(nest));
ok('a real allow beside a false one stays', JSON.stringify(nf.al.get('/databases/{database}/documents/b/{id}')) === '["read: isAuth ( )"]');
let threw = '';
try { S.compact(wrap('    function zActive() { return true; }')); } catch (e) { threw = e.message; }
ok('a helper name already in the rules refuses', /already used/.test(threw));

console.log('\nThe command the deploy runs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-compact-'));
const run = (text) => { const f = path.join(tmp, 'f.rules'); fs.writeFileSync(f, text); const r = spawnSync('node', [SCRIPT, '--write', f], { encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr, text: fs.readFileSync(f, 'utf8') }; };
const real = run(SRC);
ok('--write puts the compact copy in the file', real.code === 0 && real.text === COPY, real.out);
const many = wrap('    match /a/{id} { allow read: if ' + Array.from({ length: 11000 }, (_, i) => 'a != ' + i).join(' && ') + '; }');
const over = run(many);
ok('a copy too big to switch on is refused and the file is left as it was', over.code === 1 && /words of code/.test(over.out) && over.text === many);
fs.rmSync(tmp, { recursive: true, force: true });

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(', ')); process.exit(1); }
process.exit(0);
