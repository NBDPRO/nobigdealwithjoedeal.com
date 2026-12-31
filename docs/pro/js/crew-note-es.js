/**
 * crew-note-es.js: a machine translation of the notes someone typed on a crew's job sheet (ADD-13, 2026-12-29).
 *
 * Client flag `crewNoteTranslate`, default OFF. crew-spanish.js puts Spanish under the lines it KNOWS and leaves a
 * typed line in English. This file asks the server's AI route (claudeProxy, its plan, budget and stop switch) for the
 * Spanish of those typed lines, only when the office taps the button.
 *
 * - The English always stays, and the Spanish under it is marked "(machine translation)".
 * - Nothing goes to a crew until the company marks the Spanish words as read (crew-spanish.js outgoing): the same gate.
 * - Every sentence is checked here before it is shown (check): the same numbers and measurements, the same warnings
 *   and "do not"s, neither more nor fewer. One sentence that fails and the whole line stays in English.
 * - The prompt is the server's own (functions/ai-prompts.js 'crew-note-es'); the note goes in it fenced, as data.
 * - Kept in memory only. A note edited after it was translated has no Spanish until it is translated again.
 */
(function (root) {
  'use strict';

  const MAX_CHARS = 2400;   // the whole list as JSON; the server's cap is higher, so nothing is ever cut

  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  // Lower case, no accents, plain quotes: what the checks read.
  const plain = (s) => str(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[\u2018\u2019\u2032]/g, '\'').replace(/[\u201c\u201d\u2033]/g, '"').replace(/×/g, 'x').replace(/[\u2013\u2014]/g, '-');

  const EN_WORDS = { two: 2, both: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100, thousand: 1000 };
  const ES_WORDS = { dos: 2, ambos: 2, ambas: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, docena: 12, quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100, ciento: 100, mil: 1000 };
  // A number's unit: [class, English, Spanish]. Square feet before feet.
  const UNITS = [
    ['sqft', 'sq\\.? ?ft|square f(?:oo|ee)t|sf', 'pies? cuadrados?|sq\\.? ?ft|sf'],
    ['in', '"|inch(?:es)?|in(?! (?:the|a|an|each|every|front|back|my|our|his|her|their|total)\\b)', '"|pulgadas?|in'],
    ['ft', '\'|f(?:oo|ee)t|ft|lf|linear f(?:oo|ee)t', '\'|pies?|ft|lf'],
    ['yd', 'yards?|yds?', 'yardas?|yds?'], ['sq', 'squares?|sqs?', 'cuadros?|sqs?'], ['lb', 'pounds?|lbs?', 'libras?|lbs?'],
    ['hr', 'hours?|hrs?', 'horas?|hrs?'], ['min', 'minutes?|mins?', 'minutos?|mins?'], ['day', 'days?', 'dias?'], ['week', 'weeks?', 'semanas?'],
    ['am', 'a\\.?m', 'a\\.? ?m'], ['pm', 'p\\.?m', 'p\\.? ?m'], ['%', '%|percent', '%|por ciento'],
    ['layer', 'layers?', 'capas?'], ['bundle', 'bundles?', 'paquetes?|bultos?|atados?'], ['roll', 'rolls?', 'rollos?'], ['box', 'box(?:es)?', 'cajas?'],
    ['sheet', 'sheets?', 'hojas?'], ['story', 'stor(?:y|ies)|floors?', 'pisos?|plantas?'],
  ];
  /** Every number in a sentence with its unit, sorted: ['2|layer', '6|in']. A number written as a word counts. */
  function measures(sentence, es) {
    const words = es ? ES_WORDS : EN_WORDS;
    let s = plain(sentence).replace(/[a-z]+/g, (w) => (Object.prototype.hasOwnProperty.call(words, w) ? String(words[w]) : w));
    // First, second, third and half are numbers too. "en medio" is the middle; "cuarto" is left out (it is also a room).
    s = (es ? s.replace(/\ben medio\b/g, '') : s);
    const out = [];
    const named = es ? [['1st', /\bprimer(?:o|a|os|as)?\b/g], ['2nd', /\bsegund[oa]s?\b/g], ['3rd', /\btercer(?:o|a|os|as)?\b/g], ['half', /\bmedi[oa]s?\b|\bmitad\b/g]]
      : [['1st', /\bfirst\b/g], ['2nd', /\bsecond\b/g], ['3rd', /\bthird\b/g], ['half', /\bhalf\b/g]];
    named.forEach((n) => (s.match(n[1]) || []).forEach(() => out.push(n[0])));
    const num = /\d+(?:[.,:/x-]\d+)*/g;
    let m;
    while ((m = num.exec(s))) {
      const after = s.slice(num.lastIndex);
      const u = UNITS.find((x) => new RegExp('^[ -]?(?:' + (es ? x[2] : x[1]) + ')(?![a-z])').test(after));
      out.push(m[0] + '|' + (u ? u[0] : ''));
    }
    (s.match(/[¼½¾⅓⅔⅛⅜⅝⅞$]/g) || []).forEach((c) => out.push(c));
    return out.sort();
  }

  const NOT_EN = /\b(?:no|not|never|none|nobody|nothing|without|cannot|avoid|except|unless|neither|nor)\b|n't\b|\b(?:stay|keep|get) (?:off|out|away)\b/g;
  const NOT_ES = /\b(?:no|nunca|jamas|nadie|nada|ningun[oa]?s?|sin|ni|tampoco|excepto|salvo|a menos que|evit[a-z]+)\b/g;
  // What must be in both or in neither: [English, Spanish without accents].
  const SAFETY = [
    [/\bharness/, /\barnes/],
    [/\btie[sd]?[- ]?off\b/, /\b(?:amarr|sujet|enganch|asegur|at(?:en|ar|ese))/],
    [/\b(?:ladder|stair)/, /\bescaler/],
    [/\b(?:power|electric|voltage|breaker|outlet|wires?|lights?)\b|\belectric/, /electric|\b(?:corriente|luz|luces|cables?|energia|tomacorriente|contacto|enchufe|interruptor|breaker|voltaje|alambres?)\b/],
    [/\b(?:danger|hazard|caution|careful|watch|beware|warning|unsafe|safe|safety|safely|sure|secure)/, /peligr|cuidad|precauc|atencion|\bojo\b|advert|segur/],
    [/\bdogs?\b/, /\bperr/], [/\b(?:kid|child)/, /\b(?:nin[oa]|hij[oa])/], [/\bgas\b/, /\bgas\b/], [/\b(?:fire|flame|torch|burn)/, /fuego|incendi|flama|soplete|quem/],
    [/\basbestos/, /\basbesto/], [/\bhard ?hat|\bhelmet/, /\bcasco/], [/\bgloves?\b/, /\bguantes?\b/], [/\b(?:safety )?(?:glasses|goggles)\b/, /\b(?:lentes|gafas|goggles)\b/],
    [/\bholes?\b/, /\b(?:agujero|hoyo|hueco)/], [/\brot(?:ten|ted)?\b/, /podrid|pudr/], [/\b(?:slippery|slick)\b/, /resbal/], [/\bloose\b/, /\b(?:suelt|floj)/], [/\bsteep\b/, /empinad|inclinad|pronunciad/],
    [/\bleft\b/, /\bizquierd/], [/\bright\b(?! (?:away|now|after|before))/, /\bderech/], [/\bonly\b/, /\b(?:solo|solos|sola|solas|solamente|unicamente|nomas|nada mas)\b/],
    [/\bstop/, /\b(?:par[ae]n?|parar|deten|deteng|alto|dejen? de)/], [/\bbefore\b/, /\bantes\b/],
  ];

  /** Why this Spanish can't stand for this English sentence, or '' when it passes every check. */
  function check(en, es) {
    const a = str(en), b = str(es);
    if (!b || /[\u0000-\u001f<>]/.test(b)) return 'no translation';
    if (plain(a) === plain(b) && /[a-z]{3,} [a-z]{3,}/i.test(a)) return 'not translated';
    if (b.length > a.length * 2.5 + 30) return 'longer than the note';
    if (/https?:|www\.|@/i.test(b) && !/https?:|www\.|@/i.test(a)) return 'something was added';
    if (measures(a, false).join(' ') !== measures(b, true).join(' ')) return 'a number or a measurement differs';
    const pa = plain(a), pb = plain(b);
    const na = (pa.match(NOT_EN) || []).length, nb = (pb.match(NOT_ES) || []).length;
    if ((na > 0) !== (nb > 0) || nb < na) return 'a "do not" was added or left out';
    if (SAFETY.some((s) => s[0].test(pa) !== s[1].test(pb))) return 'a warning was added or left out';
    return '';
  }

  const ABBR = /\b(?:st|rd|dr|ave|ln|ct|pl|mr|mrs|ms|no|approx|ft|in|sq|lbs?|apt)\.$/i;
  /** A typed line's sentences, so a check never averages over two. */
  function sentences(text) {
    return str(text).split(/(?<=[.!?;])\s+/).reduce((out, s) => {
      if (out.length && ABBR.test(out[out.length - 1])) out[out.length - 1] += ' ' + s; else if (s) out.push(s);
      return out;
    }, []);
  }
  /** The typed words of a job sheet line, without its heading or dash. */
  const body = (line) => str(str(line).replace(/^(?:Scope|Notes|Access): */, '').replace(/^- +/, ''));

  /** The model's answer → a list of `count` strings, or null. */
  function readAnswer(text, count) {
    const m = /\[[\s\S]*\]/.exec(str(text));
    let list = null;
    try { list = JSON.parse(m ? m[0] : ''); } catch (e) { return null; }
    return Array.isArray(list) && list.length === count && list.every((x) => typeof x === 'string') ? list : null;
  }

  const done = new Map();   // typed words → { es } or { no: reason }
  /** The Spanish of a job sheet line, or ''. */
  const of = (line) => (done.get(body(line)) || {}).es || '';

  /** Translate these job sheet lines. ask(sentences) → the model's text. Resolves { shown, kept }. */
  async function translate(lines, ask) {
    const todo = [...new Set((lines || []).map(body))].filter((t) => /[a-z]{2}/i.test(t) && !(done.get(t) || {}).es);
    const parts = todo.map(sentences), all = [].concat(...parts);
    if (!all.length) return { shown: 0, kept: 0 };
    if (JSON.stringify(all).length > MAX_CHARS) throw new Error('These notes are too long to translate at once. Shorten them, or send them in English.');
    const list = readAnswer(await ask(all), all.length);
    if (!list) throw new Error('No usable translation came back. The notes stay in English. Try again.');
    let at = 0, shown = 0;
    todo.forEach((t, i) => {
      const es = list.slice(at, at + parts[i].length);
      at += parts[i].length;
      const no = parts[i].map((s, k) => check(s, es[k])).find(Boolean) || '';
      done.set(t, no ? { no } : { es: es.map(str).join(' ') });
      if (!no) shown++;
    });
    return { shown, kept: todo.length - shown };
  }

  const api = { measures, check, sentences, body, readAnswer, translate, of };
  if (typeof module === 'object' && module.exports) module.exports = api;
  const doc = root && root.document;
  if (!doc || root.NBDCrewNoteEs) return;

  const on = () => !!(root.NBDFlags && root.NBDFlags.enabled('crewNoteTranslate'));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
  let pending = [], busy = false, message = '';

  async function ask(list) {
    if (typeof root.callClaude !== 'function') throw new Error('The translator is not available on this page.');
    const r = await root.callClaude({ promptId: 'crew-note-es', variables: { sentences: JSON.stringify(list) }, model: 'claude-sonnet-5-5', max_tokens: 1024, feature: 'crew-note-es',
      messages: [{ role: 'user', content: 'Translate the list.' }] });
    return ((r && r.content) || []).map((c) => (c && c.type === 'text' ? c.text : '')).join('');
  }

  /** Under the job sheet preview: the button, and what stayed in English and why. `lines` have no Spanish yet. */
  function controls(lines) {
    if (!on()) return '';
    pending = (lines || []).slice();
    const kept = pending.map((l) => [body(l), (done.get(body(l)) || {}).no]).filter((x) => x[1]);
    return (pending.length ? '<div><button type="button" class="btn btn-ghost pr-small" data-crew-note-es' + (busy ? ' disabled' : '') + '>' + (busy ? 'Translating…' : 'Translate the typed notes') + '</button></div>' : '')
      + (kept.length ? '<div class="pr-warn">Kept in English: ' + esc(kept.map((x) => x[0].slice(0, 80) + ' (' + x[1] + ')').join('; ')) + '</div>' : '')
      + (message ? '<div class="pr-muted" role="status">' + esc(message) + '</div>' : '');
  }
  const repaint = () => root.dispatchEvent(new CustomEvent('nbd:crew-note-es'));

  doc.addEventListener('click', async (e) => {
    if (!(e.target && e.target.closest && e.target.closest('[data-crew-note-es]')) || busy || !on()) return;
    busy = true; message = ''; repaint();
    try {
      const r = await translate(pending, ask);
      message = r.shown ? 'Machine translation, not read by a person. Read it before you send it.' : '';
    } catch (err) { message = (err && err.message) || 'That did not work. The notes stay in English.'; }
    busy = false; repaint();
  });

  root.NBDCrewNoteEs = Object.assign({ on, controls }, api);
  repaint();
})(typeof window !== 'undefined' ? window : null);
