/**
 * error-log-logic.js - the rules of the on-device error log (audit 2026-11-29, quick win 12).
 *
 * A phone has no console, and most failures in this tool were swallowed: a card that failed to mount just vanished. error-log-ui.js
 * listens for uncaught errors, unhandled promise rejections and scripts or stylesheets that fail to load, and keeps the last 50 in
 * localStorage (nbd_ds_errlog) on this device. Nothing is sent anywhere: the key is not in the cloud sync list and no request is made.
 * The owner reads or copies it from the header menu.
 *
 * This file is the pure half: shaping an entry (short message, the script path without the site or its ?query, a trimmed stack),
 * folding an immediate repeat into a count, keeping the newest 50, and the text that Copy puts on the clipboard.
 * window.NBDErrLogLogic + module.exports.
 */
(function () {
  'use strict';
  const MAX = 50;        // entries kept
  const MSG = 300;       // characters of a message
  const STACK = 800;     // characters of a stack
  const KINDS = { error: 'Error', promise: 'Promise', load: 'Did not load', note: 'Note' };

  const clip = (v, n) => { const s = String(v == null ? '' : v).replace(/\s+$/, ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

  /**
   * A script or stylesheet address, shortened: never the ?query or #hash (a query can carry a token; none is ever kept). The page's own
   * files become a path ("/pro/daily-success/js/app.js"). When `self` (the page's origin) is given, a file from another site keeps
   * its host ("fonts.googleapis.com/css2"), because for those the host is the part that says what failed.
   */
  function cleanUrl(u, self) {
    const s = String(u == null ? '' : u).trim().replace(/[?#].*$/, '');
    if (!s) return '';
    const m = /^([a-z][a-z0-9+.-]*:\/\/)([^/]*)(.*)$/i.exec(s);
    if (!m) return s.slice(0, 160);
    const other = !!self && (m[1] + m[2]).toLowerCase() !== String(self).toLowerCase();
    return ((other ? m[2] : '') + (m[3] || '/')).slice(0, 160);
  }
  /** A stack with every address shortened the same way, and no more than STACK characters. */
  function cleanStack(st, self) {
    const s = String(st == null ? '' : st);
    if (!s) return '';
    return clip(s.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s)]+/gi, (m) => {
      const tail = (m.match(/(:\d+){1,2}$/) || [''])[0];
      return cleanUrl(tail ? m.slice(0, -tail.length) : m, self) + tail;
    }), STACK);
  }
  function messageOf(v) {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'object' && v.message != null) return (v.name && v.name !== 'Error' ? v.name + ': ' : '') + String(v.message);
    try { return String(v); } catch (_) { return 'Unreadable error'; }
  }

  /**
   * One log entry.
   *   kind 'error'   info { message, filename, lineno, colno, error }   (window "error")
   *   kind 'promise' info { reason }                                    (window "unhandledrejection")
   *   kind 'load'    info { tag, src }                                  (a script / stylesheet / image that did not load)
   *   kind 'note'    info { where, error }                              (a module's own catch block: NBDErrLog.note)
   * self: the page's own origin (location.origin), so its own files are stored as paths and other sites keep their host.
   */
  function entry(kind, info, now, self) {
    const i = info || {};
    const k = KINDS[kind] ? kind : 'error';
    const e = { t: Number(now) || 0, kind: k, msg: '', src: '', line: 0, col: 0, stack: '', n: 1 };
    if (k === 'load') {
      e.msg = clip((i.tag ? String(i.tag).toLowerCase() + ' ' : '') + 'did not load', MSG);
      e.src = cleanUrl(i.src, self);
    } else if (k === 'promise') {
      e.msg = clip(messageOf(i.reason) || 'Promise rejected with no reason', MSG);
      e.stack = cleanStack(i.reason && i.reason.stack, self);
    } else if (k === 'note') {
      e.msg = clip((i.where ? String(i.where) + ': ' : '') + (messageOf(i.error) || 'failed'), MSG);
      e.stack = cleanStack(i.error && i.error.stack, self);
    } else {
      e.msg = clip(messageOf(i.message) || messageOf(i.error) || 'Script error', MSG);
      e.src = cleanUrl(i.filename, self);
      e.line = Math.max(0, Math.round(Number(i.lineno)) || 0);
      e.col = Math.max(0, Math.round(Number(i.colno)) || 0);
      e.stack = cleanStack(i.error && i.error.stack, self);
    }
    return e;
  }

  /** Browser notices that arrive as "errors" but are not failures (a layout observer that needed one more frame). Not worth a line. */
  function ignorable(message) { return /^ResizeObserver loop /.test(String(message == null ? '' : message)); }

  const same = (a, b) => !!a && !!b && a.kind === b.kind && a.msg === b.msg && a.src === b.src && a.line === b.line;

  /** What storage held, as a clean list (oldest first). Junk is dropped rather than shown. */
  function normalize(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter((e) => e && typeof e === 'object' && typeof e.msg === 'string' && KINDS[e.kind]).map((e) => ({
      t: Number(e.t) || 0, kind: e.kind, msg: clip(e.msg, MSG), src: cleanUrl(e.src), line: Math.max(0, Math.round(Number(e.line)) || 0),
      col: Math.max(0, Math.round(Number(e.col)) || 0), stack: clip(e.stack, STACK), n: Math.max(1, Math.round(Number(e.n)) || 1),
    })).slice(-MAX);
  }

  /** A new list with the entry added. The same error straight after itself is counted (n) instead of filling the log; the oldest drop off past max. */
  function add(list, e, max) {
    const cap = Math.max(1, Math.round(Number(max)) || MAX);
    const out = normalize(list);
    const last = out[out.length - 1];
    if (same(last, e)) { last.n += 1; last.t = e.t || last.t; return out; }
    out.push(e);
    return out.slice(-cap);
  }

  const pad = (n) => String(n).padStart(2, '0');
  /** Local time, "2026-11-29 14:03:22" ('' when there is none). */
  function stamp(ms) {
    const n = Number(ms);
    if (!n) return '';
    const d = new Date(n);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  /** "Error", "Promise", "Did not load", "Note". */
  function label(kind) { return KINDS[kind] || KINDS.error; }
  /** Where it happened: "/pro/daily-success/js/app.js:120:8" ('' when unknown). */
  function where(e) { return e && e.src ? e.src + (e.line ? ':' + e.line + (e.col ? ':' + e.col : '') : '') : ''; }

  /** The plain text Copy puts on the clipboard, newest first. meta: { now, page, agent, installed, online } (all optional). */
  function text(list, meta) {
    const l = normalize(list), m = meta || {};
    const head = ['Daily Success error log (kept on this device only)'];
    const bits = [];
    if (m.now) bits.push('copied ' + stamp(m.now));
    bits.push(l.length + (l.length === 1 ? ' entry' : ' entries'));
    if (m.page) bits.push(cleanUrl(m.page));
    if (typeof m.installed === 'boolean') bits.push(m.installed ? 'installed app' : 'browser tab');
    if (typeof m.online === 'boolean') bits.push(m.online ? 'online' : 'offline');
    head.push(bits.join(' · '));
    if (m.agent) head.push(clip(m.agent, 200));
    if (!l.length) return head.concat(['', 'No errors recorded.']).join('\n');
    const rows = l.slice().reverse().map((e) => {
      const lines = ['[' + (stamp(e.t) || 'no time') + '] ' + label(e.kind) + (e.n > 1 ? ' ×' + e.n : '') + ': ' + e.msg];
      if (where(e)) lines.push('  at ' + where(e));
      if (e.stack) lines.push(e.stack.split('\n').map((s) => '  ' + s.trim()).filter((s) => s.trim()).join('\n'));
      return lines.join('\n');
    });
    return head.concat([''], rows).join('\n');
  }

  const api = { MAX, MSG, STACK, cleanUrl, cleanStack, entry, ignorable, add, normalize, stamp, label, where, text };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.NBDErrLogLogic = api;
})();
