/**
 * call-words-logic.js — "Customer words" in the Call Center (game plan row 40, 2026-12-17).
 * PURE: no DOM, no network, no writes, no AI. call-words-panel.js draws it; call-center-view.js
 * fetches both on the owner's first tap of "Customer words" (ScriptLoader.load), never at boot.
 * require()-able for tests/call-customer-words-2026-12-17.test.js.
 *
 * From the phone_calls transcripts the Call Center already loaded, for a period, it counts the words
 * and short phrases CALLERS use, grouped by a small built-in theme map (leak, storm, insurance,
 * price, timing, gutters, siding, trust), each with a count and up to 3 short example snippets.
 *
 *   NBDCallWords.callerText(transcript, { ownerLabels }) → { text, separated }
 *     Caller side only when the transcript labels its speakers ("user:" / "assistant:" from the
 *     AI receptionist, or the owner's name and one other label). Cube ACR recordings transcribe
 *     as one block with no speakers, so those come back whole with separated: false ("mixed").
 *   NBDCallWords.redact(text, { names }) → text with phone numbers (digits or spoken), emails,
 *     street addresses, PO boxes, ZIPs, long numbers and the given customer names replaced by
 *     [phone] / [email] / [address] / [zip] / [number] / [name]. Every snippet and every exported
 *     line goes through it before it is shown.
 *   NBDCallWords.analyze(calls, { days, nowMs, names, ownerLabels }) → { calls, separated, mixed,
 *     themes: [{ id, label, mentions, calls, terms: [{ term, count }], snippets: [{ callId, text }] }],
 *     words: [{ term, count, calls }], phrases: [{ term, count, calls }] }   (days 0 = every loaded call)
 *   NBDCallWords.exportText(result, { days, capped }) → the plain list Joe pastes into a doc.
 *
 * Caller words are data: nothing here follows, sends or stores them.
 */
(function (root) {
  'use strict';

  var DAY = 86400000;
  var SNIPPETS = 3;
  var SNIPPET_MAX = 150;
  var TOP_WORDS = 20;
  var TOP_PHRASES = 15;

  // Theme map. A phrase is matched before the single words, and its words are not counted again.
  var THEMES = [
    { id: 'leak', label: 'Leaks', words: ['leak', 'leaks', 'leaking', 'leaked', 'leaky', 'drip', 'drips', 'dripping', 'water', 'wet', 'damp', 'stain', 'stains', 'stained', 'ceiling', 'puddle', 'mold', 'moldy'], phrases: ['coming in', 'water spot'] },
    { id: 'storm', label: 'Storm damage', words: ['storm', 'storms', 'stormy', 'hail', 'hailstorm', 'hailed', 'wind', 'winds', 'windy', 'tornado', 'tree', 'trees', 'limb', 'limbs', 'branch', 'branches', 'blew', 'blown', 'lightning'], phrases: [] },
    { id: 'insurance', label: 'Insurance', words: ['insurance', 'insurer', 'claim', 'claims', 'adjuster', 'adjusters', 'deductible', 'policy', 'carrier', 'coverage', 'covered', 'allstate', 'nationwide', 'progressive', 'geico', 'usaa', 'hartford', 'travelers', 'farmers', 'erie'], phrases: ['state farm', 'auto owners', 'liberty mutual', 'american family'] },
    { id: 'price', label: 'Price', words: ['price', 'prices', 'pricing', 'priced', 'cost', 'costs', 'costing', 'quote', 'quotes', 'quoted', 'estimate', 'estimates', 'expensive', 'cheap', 'cheaper', 'afford', 'affordable', 'budget', 'financing', 'finance', 'payment', 'payments', 'deposit', 'dollars', 'bid', 'bids', 'ballpark'], phrases: ['how much'] },
    { id: 'timing', label: 'Timing', words: ['soon', 'sooner', 'asap', 'today', 'tonight', 'tomorrow', 'week', 'weeks', 'weekend', 'urgent', 'urgently', 'emergency', 'quickly', 'quick', 'fast', 'schedule', 'scheduled', 'wait', 'waiting', 'appointment', 'available', 'availability', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'], phrases: ['how soon', 'right away', 'as soon as', 'this week', 'next week'] },
    { id: 'gutters', label: 'Gutters', words: ['gutter', 'gutters', 'downspout', 'downspouts', 'spout', 'guard', 'guards', 'clog', 'clogged', 'clogging', 'overflow', 'overflows', 'overflowing', 'fascia'], phrases: ['gutter guards'] },
    { id: 'siding', label: 'Siding', words: ['siding', 'vinyl', 'soffit', 'soffits', 'trim', 'panel', 'panels', 'hardie', 'aluminum', 'shutters', 'wrap'], phrases: [] },
    { id: 'trust', label: 'Trust and reviews', words: ['review', 'reviews', 'reviewed', 'google', 'yelp', 'thumbtack', 'angi', 'facebook', 'nextdoor', 'bbb', 'recommend', 'recommended', 'recommendation', 'referred', 'referral', 'neighbor', 'neighbors', 'friend', 'trust', 'trusted', 'honest', 'reputation', 'rating', 'ratings', 'stars', 'scam', 'scammed', 'licensed', 'insured', 'warranty', 'guarantee'], phrases: [] }
  ];

  var WORD_THEME = {};
  var PHRASE_THEME = {};
  var THEME_PHRASES = {};
  THEMES.forEach(function (t) {
    t.words.forEach(function (w) { WORD_THEME[w] = t.id; });
    t.phrases.forEach(function (p) { PHRASE_THEME[p] = t.id; THEME_PHRASES[p] = true; });
  });

  // Never a "top word" and never the first or last word of a phrase: function words, call filler
  // ("um", "yeah", "okay") and greetings. Theme phrases ("how much") are kept whole anyway.
  var STOP = {};
  ('a about above after again against all also am an and any are aren\'t around as at back be because been before being below between both but by ' +
   'can can\'t cannot could couldn\'t did didn\'t do does doesn\'t doing don\'t down during each else even ever every few for from further get gets getting got gotta gonna ' +
   'had hadn\'t has hasn\'t have haven\'t having he he\'d he\'ll he\'s her here here\'s hers herself him himself his how how\'s however ' +
   'i\'d i\'ll i\'m i\'ve if in into is isn\'t it it\'d it\'ll it\'s its itself just kind kinda know let let\'s like lot lots maybe me might mine more most much must my myself ' +
   'need needs no nor not now of off oh ok okay on once one only or other our ours ourselves out over own pretty probably put quite rather ' +
   'really right said say saying says see she she\'d she\'ll she\'s should shouldn\'t so some something sort still such sure ' +
   'than thank thanks that that\'s the their theirs them themselves then there there\'s these they they\'d they\'ll they\'re they\'ve thing things think this those though through to too ' +
   'uh um umm hmm huh under until up upon us very wanna want wanted wants was wasn\'t way we we\'d we\'ll we\'re we\'ve well went were weren\'t what what\'s when when\'s where where\'s which while who who\'s whom why why\'s will with won\'t would wouldn\'t ' +
   'yeah yep yes yup you you\'d you\'ll you\'re you\'ve your yours yourself yourselves hi hello hey bye goodbye alright actually basically literally anyway ' +
   'two three four five six seven eight nine ten first last go going come coming came look looking take make made tell told call called calling give guess mean')
    .split(' ').forEach(function (w) { if (w) STOP[w] = true; });

  var PLACEHOLDER = /\[(?:phone|email|address|zip|number|name)\]/g;

  function str(s) { return s == null ? '' : String(s); }

  /** Lower-case word tokens: letters, digits and inner apostrophes; no bare numbers, no 1-letter tokens, no placeholders. */
  function tokenize(text) {
    var s = str(text).replace(PLACEHOLDER, ' ').toLowerCase().replace(/[\u2018\u2019\u02bc`]/g, "'");
    var out = [];
    s.split(/[^a-z0-9']+/).forEach(function (t) {
      t = t.replace(/^'+|'+$/g, '');
      if (t.length >= 2 && /[a-z]/.test(t)) out.push(t);
    });
    return out;
  }
  function contentWords(tokens) { return (tokens || []).filter(function (t) { return !STOP[t]; }); }
  /** 2-3 word runs that neither start nor end on a stop word (theme phrases count as-is). */
  function phrases(tokens) {
    var out = [];
    var tk = tokens || [];
    for (var n = 2; n <= 3; n++) {
      for (var i = 0; i + n <= tk.length; i++) {
        var run = tk.slice(i, i + n);
        var p = run.join(' ');
        if (THEME_PHRASES[p] || (!STOP[run[0]] && !STOP[run[n - 1]] && run[0] !== run[n - 1])) out.push(p);
      }
    }
    return out;
  }

  // ── speakers ─────────────────────────────────────────────────────────
  var CALLER_LABELS = { user: 1, caller: 1, customer: 1, client: 1, homeowner: 1, them: 1, they: 1, other: 1, human: 1, lead: 1, prospect: 1 };
  var OWNER_LABELS = { assistant: true, agent: true, ai: true, bot: true, thursday: true, rep: true, me: true, owner: true, you: true, contractor: true, receptionist: true, system: true };
  var LABEL_RE = /^\s*([A-Za-z][A-Za-z0-9 _.'-]{0,23}?)\s*:\s*(.*)$/;

  function normLabel(l) { return str(l).trim().toLowerCase().replace(/\s+/g, ' '); }
  /** The caller's side of a transcript when it labels its speakers; otherwise the whole text, separated: false. */
  function callerText(transcript, opts) {
    var text = str(transcript);
    var lines = text.split(/\r?\n/);
    var owner = {};
    Object.keys(OWNER_LABELS).forEach(function (k) { owner[k] = 1; });
    ((opts && opts.ownerLabels) || []).forEach(function (n) { var l = normLabel(n); if (l) { owner[l] = 1; owner[l.split(' ')[0]] = 1; } });
    var parsed = lines.map(function (ln) {
      var m = LABEL_RE.exec(ln);
      if (m && m[1].trim().split(/\s+/).length <= 3) return { label: normLabel(m[1]), body: m[2] };
      return { label: null, body: ln };
    });
    var nonEmpty = parsed.filter(function (p) { return p.label || p.body.trim(); }).length;
    var labelled = parsed.filter(function (p) { return p.label; });
    if (labelled.length < 2 || labelled.length < nonEmpty * 0.5) return { text: text, separated: false };
    var seen = {};
    labelled.forEach(function (p) { seen[p.label] = 1; });
    var labels = Object.keys(seen);
    var callerSet = {};
    labels.forEach(function (l) { if (CALLER_LABELS[l]) callerSet[l] = 1; });
    if (!Object.keys(callerSet).length) {
      var unknown = labels.filter(function (l) { return !owner[l]; });
      var hasOwner = labels.some(function (l) { return owner[l]; });
      if (unknown.length === 1 && hasOwner) callerSet[unknown[0]] = 1;
      else return { text: text, separated: false };
    }
    var cur = null;
    var out = [];
    parsed.forEach(function (p) {
      if (p.label) cur = p.label;
      if (cur && callerSet[cur] && p.body.trim()) out.push(p.body.trim());
    });
    return { text: out.join('\n'), separated: true };
  }

  // ── redaction ────────────────────────────────────────────────────────
  var EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  var POBOX_RE = /\b(?:p\.?\s*o\.?\s*box|post\s+office\s+box)\s*#?\s*\d+/gi;
  var ROUTE_RE = /\b\d{1,6}\s+(?:state\s+route|route|sr|us|ky|oh|highway|hwy|county\s+road)\s*-?\s*\d{1,4}(?:\s+[NSEW]\b\.?)?/gi;
  var STREET_RE = /\b\d{1,6}[A-Za-z]?\s+(?:[NSEW]\.?\s+)?(?:[A-Za-z][A-Za-z'.-]*\s+){1,4}(?:street|st|avenue|ave|av|road|rd|drive|dr|lane|ln|court|ct|circle|cir|boulevard|blvd|way|place|pl|pike|parkway|pkwy|highway|hwy|terrace|ter|trail|trl|square|sq|alley|crossing)\b\.?/gi;
  var ZIP_RE = /\b(oh|ohio|ky|kentucky|in|indiana)([,\s]+)\d{5}(?:-\d{4})?\b/gi;
  var DIGITS_RE = /(?:\+|\()?\d(?:[\s().-]*\d){6,}\)?/g;
  var SPOKEN_RE = /\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)(?:[\s,.-]+(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)){6,}\b/gi;
  var NAME_OK = /^[A-Za-z][A-Za-z'.-]{2,}$/;

  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function nameList(names) {
    var seen = {};
    var out = [];
    (names || []).forEach(function (n) {
      var v = str(n).trim();
      var l = v.toLowerCase();
      if (!NAME_OK.test(v) || STOP[l] || WORD_THEME[l] || seen[l]) return;
      seen[l] = 1;
      out.push(v);
    });
    return out.sort(function (a, b) { return b.length - a.length; });
  }
  // "2 of them that way" is not an address: a street name has at least one word that is not a stop word.
  function streetOrNot(m) {
    var words = m.replace(/^\d+[A-Za-z]?\s+/, '').split(/\s+/).slice(0, -1).map(function (w) { return w.toLowerCase().replace(/[^a-z']/g, ''); });
    return words.some(function (w) { return w && !STOP[w] && !/^[nsew]$/.test(w); }) ? '[address]' : m;
  }
  /** Phone numbers, emails, street addresses, ZIPs, long numbers and the given names out. Idempotent. */
  function redact(text, opts) {
    var s = str(text);
    if (!s) return '';
    s = s.replace(EMAIL_RE, '[email]')
      .replace(POBOX_RE, '[address]')
      .replace(ROUTE_RE, '[address]')
      .replace(STREET_RE, streetOrNot)
      .replace(ZIP_RE, function (m, st, sep) { return st + sep + '[zip]'; })
      .replace(DIGITS_RE, function (m) { var d = m.replace(/\D/g, '').length; return d >= 12 ? '[number]' : '[phone]'; })
      .replace(SPOKEN_RE, '[phone]');
    var names = nameList(opts && opts.names);
    if (names.length) s = s.replace(new RegExp('\\b(?:' + names.map(escRe).join('|') + ')\\b', 'gi'), '[name]');
    return s;
  }

  // ── analysis ─────────────────────────────────────────────────────────
  function eligible(c, days, nowMs) {
    if (!c || typeof c.transcript !== 'string' || !c.transcript.trim()) return false;
    if (c.channel === 'text' || c.callType === 'personal' || c.callType === 'spam' || c.status === 'personal') return false;
    if (!(days > 0)) return true;
    var t = Number(c.startedAtMs);
    return isFinite(t) && t > 0 && t >= nowMs - days * DAY && t <= nowMs + DAY;
  }
  function sentences(text) {
    return str(text).replace(/([.!?])\s+/g, '$1\n').split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
  }
  /** Theme hits in one token list: phrases first (their words are used up), then single words. */
  function themeHits(tokens) {
    var used = [];
    var hits = [];
    for (var n = 3; n >= 2; n--) {
      for (var i = 0; i + n <= tokens.length; i++) {
        var p = tokens.slice(i, i + n).join(' ');
        if (!PHRASE_THEME[p]) continue;
        var free = true;
        for (var j = i; j < i + n; j++) if (used[j]) free = false;
        if (!free) continue;
        for (var k = i; k < i + n; k++) used[k] = true;
        hits.push({ theme: PHRASE_THEME[p], term: p });
      }
    }
    tokens.forEach(function (t, idx) { if (!used[idx] && WORD_THEME[t]) hits.push({ theme: WORD_THEME[t], term: t }); });
    return hits;
  }
  function clip(sentence, term) {
    var s = sentence.replace(/\s+/g, ' ').trim();
    if (s.length <= SNIPPET_MAX) return s;
    var at = s.toLowerCase().indexOf(term.split(' ')[0]);
    if (at < 0) at = 0;
    var start = Math.max(0, at - 60);
    var end = Math.min(s.length, start + SNIPPET_MAX - 2);
    start = Math.max(0, end - (SNIPPET_MAX - 2));
    return (start > 0 ? '\u2026' : '') + s.slice(start, end).trim() + (end < s.length ? '\u2026' : '');
  }
  function topList(counts, callSets, min, max, minCalls) {
    return Object.keys(counts)
      .filter(function (k) { return counts[k] >= min && Object.keys(callSets[k]).length >= (minCalls || 1); })
      .map(function (k) { return { term: k, count: counts[k], calls: Object.keys(callSets[k]).length }; })
      .sort(function (a, b) { return b.count - a.count || b.calls - a.calls || (a.term < b.term ? -1 : a.term > b.term ? 1 : 0); })
      .slice(0, max);
  }

  function analyze(calls, opts) {
    var o = opts || {};
    var days = Number(o.days) || 0;
    var nowMs = Number(o.nowMs) || Date.now();
    var rOpts = { names: o.names || [] };
    var list = (calls || []).filter(function (c) { return eligible(c, days, nowMs); });
    var themes = {};
    THEMES.forEach(function (t) { themes[t.id] = { id: t.id, label: t.label, mentions: 0, calls: 0, termCounts: {}, snippets: [], callSeen: {} }; });
    var wc = {}, wcalls = {}, pc = {}, pcalls = {};
    var separated = 0;
    list.forEach(function (c, ci) {
      var id = c.id != null ? String(c.id) : 'call' + ci;
      var side = callerText(c.transcript, { ownerLabels: o.ownerLabels });
      if (side.separated) separated++;
      var text = redact(side.text, rOpts);
      var toks = tokenize(text);
      contentWords(toks).forEach(function (w) { wc[w] = (wc[w] || 0) + 1; (wcalls[w] = wcalls[w] || {})[id] = 1; });
      sentences(text).forEach(function (sn) {
        var st = tokenize(sn);
        phrases(st).forEach(function (p) { pc[p] = (pc[p] || 0) + 1; (pcalls[p] = pcalls[p] || {})[id] = 1; });
        themeHits(st).forEach(function (h) {
          var T = themes[h.theme];
          T.mentions++;
          T.termCounts[h.term] = (T.termCounts[h.term] || 0) + 1;
          if (!T.callSeen[id]) {
            T.callSeen[id] = 1;
            T.calls++;
            if (T.snippets.length < SNIPPETS) T.snippets.push({ callId: id, text: redact(clip(sn, h.term), rOpts) });
          }
        });
      });
    });
    var out = THEMES.map(function (t) {
      var T = themes[t.id];
      var terms = Object.keys(T.termCounts).map(function (k) { return { term: k, count: T.termCounts[k] }; })
        .sort(function (a, b) { return b.count - a.count || (a.term < b.term ? -1 : 1); });
      return { id: T.id, label: T.label, mentions: T.mentions, calls: T.calls, terms: terms, snippets: T.snippets };
    });
    var order = THEMES.map(function (t) { return t.id; });
    out.sort(function (a, b) { return b.mentions - a.mentions || order.indexOf(a.id) - order.indexOf(b.id); });
    return {
      calls: list.length,
      separated: separated,
      mixed: list.length - separated,
      themes: out,
      words: topList(wc, wcalls, 2, TOP_WORDS, 1),
      phrases: topList(pc, pcalls, 2, TOP_PHRASES, 2)
    };
  }

  // ── export ───────────────────────────────────────────────────────────
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function periodLabel(days) { return days > 0 ? 'last ' + days + ' days' : 'all loaded calls'; }
  function termList(list) { return list.map(function (x) { return x.term + ' ' + x.count; }).join(', '); }

  /** The plain-text list Joe pastes into a doc. Snippets are already redacted; redacted again here. */
  function exportText(result, opts) {
    var r = result || { calls: 0, separated: 0, mixed: 0, themes: [], words: [], phrases: [] };
    var o = opts || {};
    var lines = ['Customer words: ' + periodLabel(Number(o.days) || 0) + (r.calls ? ' (' + plural(r.calls, 'call', 'calls') + '; ' + r.separated + ' caller side only, ' + r.mixed + ' both sides mixed)' : '')];
    if (o.capped) lines.push('Only the most recent calls were loaded; older calls were not loaded.');
    if (!r.calls) { lines.push('', 'No transcribed calls in this period.'); return lines.join('\n'); }
    if (r.mixed) lines.push('Mixed = the transcript does not say who spoke, so both sides are counted.');
    var heard = r.themes.filter(function (t) { return t.mentions; });
    var quiet = r.themes.filter(function (t) { return !t.mentions; });
    heard.forEach(function (t) {
      lines.push('', t.label + ': ' + plural(t.mentions, 'mention', 'mentions') + ' in ' + plural(t.calls, 'call', 'calls') + ' (' + termList(t.terms) + ')');
      t.snippets.forEach(function (s) { lines.push('  - "' + redact(s.text, o) + '"'); });
    });
    if (quiet.length) lines.push('', 'Not heard: ' + quiet.map(function (t) { return t.label; }).join(', '));
    lines.push('', 'Most common words: ' + (r.words.length ? termList(r.words) : 'none repeated'));
    lines.push('Most common phrases: ' + (r.phrases.length ? termList(r.phrases) : 'none repeated in 2+ calls'));
    return lines.join('\n');
  }

  var api = {
    THEMES: THEMES, STOP: STOP, THEME_PHRASES: THEME_PHRASES,
    tokenize: tokenize, contentWords: contentWords, phrases: phrases,
    callerText: callerText, redact: redact, analyze: analyze, exportText: exportText,
    periodLabel: periodLabel
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCallWords = api;
})(typeof window !== 'undefined' ? window : null);
