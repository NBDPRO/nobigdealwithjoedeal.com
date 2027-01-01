/**
 * tap-roof.js: "Tap the roof" in the estimate builder (2026-12-29, flag tapRoofLines, off).
 *
 * A drawing of a plain house sits above the line search. Tapping a part (ridge, valley, pipe boot...) lists the
 * catalog's own lines for it, each with the count the builder would give it, and one tap adds it.
 *
 * Nothing about an estimate is decided here:
 *   - the lines are the builder's own list (NBD_XACT_CATALOG.picks), sorted by part;
 *   - the counts are EstimateV2UI.tapRoof.ifAdded: the engine's count on this scope, nothing changed;
 *   - Add and Take off are the builder's own buttons (data-action add-to-scope / remove-selected), so its click
 *     handler, tier rules, swaps, prices and undo run exactly as they do from the search list.
 * A part with no line says so. No cost is shown or kept.
 *
 * The drawing is our own, made here from plain shapes. Its colors are in css/tap-roof.css.
 * estimate-v2-ui.js loads this file (ScriptLoader bundle `taproof`) and calls onRender() after every render.
 * The top half is pure and require()-able: tests/tap-roof-2026-12-29.test.js.
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NBDTapRoof = api;
})(typeof window !== 'undefined' ? window : globalThis, function (w) {
  'use strict';
  var FLAG = 'tapRoofLines';

  // ── Which lines belong to which part ─────────────────────────────────
  // Ice and water goes at the eaves and up the valleys. A whole-deck one is the field's.
  function ice(i) { return /^RFG (IWS|RNB-MEM)/.test(i.code) && !/-FC$/.test(i.code); }
  function part(id, short, name, subs, codes, also) {
    return { id: id, short: short, name: name, has: function (i) {
      return subs.indexOf(i.sub) !== -1 || !!(codes && codes.test(i.code)) || !!(also && also(i));
    } };
  }
  // In the order Tab walks them. A line can be on two parts: ridge cap also caps the hips.
  var PARTS = [
    part('ridge', 'Ridge', 'Ridge', ['ridge'], /^RFG (RIDG-VNT|BFL$)/),
    part('vent', 'Vent', 'Roof vents', ['ventilation'], /^CUP VNT-R$/),
    part('pipe', 'Pipe boot', 'Pipe boots', [], /^RFG PIPE-/),
    part('skylight', 'Skylight', 'Skylight', [], /^(RFG SKY-|LAB SKY-D$)/),
    part('chimney', 'Chimney', 'Chimney', [], /^(RFG (CHIM-|CNTR$)|LAB CHM-D$|SPC CHM-)/),
    part('hip', 'Hip', 'Hip', ['hip', 'ridge'], /^RFG HIP-VNT$/),
    part('field', 'Field', 'Field of the roof',
      ['shingles-3tab', 'shingles-arch', 'shingles-impact', 'shingles-cool', 'shingles-designer', 'metal', 'wood', 'tile', 'slate',
        'low-slope', 'underlayment', 'fasteners', 'decking', 'labor-teardown'], /^CUP (DCK-R|RB|FNR)$/),
    part('valley', 'Valley', 'Valley', ['valley'], /^LAB VLY-D$/, ice),
    part('rake', 'Rake', 'Rake', ['rake', 'starter', 'drip-edge'], /^SFT RF$/),
    part('downspout', 'Downspout', 'Downspouts', ['downspout', 'drainage']),
    part('gutter', 'Gutter', 'Gutters', ['gutters', 'guards', 'accessories']),
    part('soffit', 'Soffit', 'Soffit and fascia', ['soffit', 'fascia', 'trim', 'repair'], /^RFG SFT-/),
    part('eave', 'Eave', 'Eave', ['starter', 'drip-edge', 'gutter-apron'], /^(RFG SMT|SPC (HC|SNW-G))$/, ice),
    part('wall', 'Wall', 'Roof to wall flashing', ['transition'], /^RFG (STPF-|CNTR$|HDWL$|SDWL$|KICK$|PARAP$|CORNR$)/)
  ];
  function partOf(id) { return PARTS.filter(function (p) { return p.id === id; })[0] || null; }

  // ── What a part's panel says ─────────────────────────────────────────
  // win.NBD_XACT_CATALOG and win.EstimateV2UI are the builder's own. `every` adds the
  // lines the builder keeps for its search. Reads only.
  function view(win, id, every) {
    var p = partOf(id), cat = win.NBD_XACT_CATALOG, ui = win.EstimateV2UI;
    if (!cat || !ui || !ui.tapRoof) return null;
    var lines = ui.tapRoof.lines(), counts = {}, loose = 0;
    PARTS.forEach(function (x) { counts[x.id] = 0; });
    lines.forEach(function (l) {
      var on = PARTS.filter(function (x) { return x.has(l); });
      on.forEach(function (x) { counts[x.id]++; });
      if (!on.length) loose++;
    });
    var out = { counts: counts, total: lines.length, loose: loose, part: p, on: [], add: [], more: 0 };
    if (!p) return out;
    out.on = lines.filter(p.has);
    var main = cat.picks('', true, { tier: ui.getState().tier, brand: ui.roofBrand() }).filter(p.has);
    var rest = cat.picks('', true).filter(function (i) { return p.has(i) && main.indexOf(i) === -1; });
    if (!main.length) { main = rest; rest = []; }   // only search lines: show them, not an empty part
    out.more = every ? 0 : rest.length;
    var show = every ? main.concat(rest) : main, names = {};
    show.forEach(function (i) { names[i.code] = cat.pickName(i); });
    out.add = ui.tapRoof.ifAdded(show.map(function (i) { return i.code; })).map(function (l) {
      return { code: l.code, name: names[l.code], count: l.count, zero: !(l.quantity > 0), swaps: l.swaps };
    });
    return out;
  }

  // ── The drawing ──────────────────────────────────────────────────────
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  function poly(cls, pts) { return '<polygon class="' + cls + '" points="' + pts + '"/>'; }
  function line(cls, pts) { return '<polyline class="' + cls + '" points="' + pts + '"/>'; }
  // One tappable part of the picture: a wide unseen line first, so a thin edge is easy to hit.
  function g(id, body, grab) { return '<g class="tr-p" data-tr-part="' + id + '">' + (grab ? line('tr-grab', grab) : '') + body + '</g>'; }
  // The lines from the names to the parts: from, to.
  var LEADS = [['ridge', '46,37 112,101'], ['vent', '101,37 158,107'], ['pipe', '168,37 199,120'], ['skylight', '241,37 241,138'],
    ['chimney', '313,37 271,77'], ['hip', '56,132 80,132'], ['valley', '200,190 191,190'], ['rake', '310,128 300,128'],
    ['downspout', '32,310 32,287'], ['gutter', '91,310 91,220'], ['soffit', '160,310 160,204'], ['eave', '226,310 226,211'], ['wall', '308,310 308,212']];
  function drawing() {
    var courses = [[125, 87, 282], [145, 72, 276], [165, 57, 269], [187, 40, 263]].map(function (c) {
      return line('tr-course', c[1] + ',' + c[0] + ' ' + c[2] + ',' + c[0]);
    }).join('');
    var wing = [[172, 146, 182], [187, 154, 188], [202, 163, 194]].map(function (c) { return line('tr-course', c[1] + ',' + (c[0] + 4) + ' ' + c[2] + ',' + (c[0] - 4)); }).join('');
    var body =
      // the far gable end, the house front, then the low roof that runs into the gable wall
      poly('tr-wall tr-wall-far', '256,208 288,105 320,178 320,256 256,286') +
      poly('tr-wall', '24,208 256,208 256,286 24,286') +
      poly('tr-wall', '256,236 290,252 290,286 256,286') + poly('tr-wall tr-wall-far', '290,252 354,222 354,256 290,286') +
      poly('tr-low', '256,236 320,206 354,222 290,252') +
      g('field', poly('tr-roof', '24,208 256,208 288,105 102,105') + courses) +
      // the front wing: its side wall, its face, the slope we see
      poly('tr-wall tr-wall-far', '174,218 196,208 196,286 174,296') +
      poly('tr-wall', '102,218 138,174 174,218 174,296 102,296') + '<rect class="tr-glass" x="116" y="236" width="28" height="30" rx="1"/>' + line('tr-bar', '130,236 130,266') +
      g('field', poly('tr-roof', '138,174 174,218 196,208 176,156.5') + wing) +
      g('soffit', poly('tr-trim', '196,210 256,210 256,217 196,217') + line('tr-edge tr-board', '102,218 138,174 174,218'), '196,214 256,214') +
      g('gutter', '<path class="tr-gut" d="M22 210h80v5q0 3-3 3H25q-3 0-3-3z"/>', '22,214 102,214') +
      g('downspout', '<path class="tr-pipe" d="M29 218h6v66h-6z"/>' + line('tr-elbow', '32,283 42,283'), '32,226 32,284') +
      g('eave', line('tr-edge', '22,208 104,208') + line('tr-edge', '196,208 256,208') + line('tr-edge', '174,218 196,208'), '196,208 256,208') +
      g('wall', poly('tr-trim', '256,237 320,207 320,199 256,229'), '256,233 320,203') +
      g('hip', line('tr-edge', '24,208 102,105'), '24,208 102,105') +
      g('rake', line('tr-edge', '256,208 288,105 320,178'), '256,208 288,105 320,178') +
      g('ridge', line('tr-edge', '102,105 288,105') + line('tr-edge', '138,174 176,156.5'), '102,105 288,105') +
      g('valley', line('tr-edge tr-valley', '196,208 176,156.5'), '196,208 176,156.5') +
      g('vent', poly('tr-metal', '151,121 169,121 172,113 154,113') + poly('tr-metal', '149,113 174,113 174,109 149,109')) +
      g('pipe', '<ellipse class="tr-metal" cx="200" cy="140" rx="8" ry="3.5"/><path class="tr-metal" d="M197 124h6v16h-6z"/><ellipse class="tr-hole" cx="200" cy="124" rx="3" ry="1.4"/>') +
      g('skylight', poly('tr-metal', '225,167 253,167 262,140 234,140') + poly('tr-glass', '230,163 250,163 256.5,144 236.5,144')) +
      g('chimney', poly('tr-brick', '252,84 269,84 269,126 252,126') + poly('tr-brick tr-brick-far', '269,84 276,80 276,119 269,126') +
        line('tr-mortar', '252,95 269,95') + line('tr-mortar', '252,106 269,106') + line('tr-mortar', '252,117 269,117') + poly('tr-metal', '249,84 272,84 279,80 256,80'));
    return '<svg class="tr-svg" viewBox="0 0 360 346" aria-hidden="true" focusable="false">' + body +
      LEADS.map(function (l) { return line('tr-lead tr-lead-' + l[0], l[1]); }).join('') + '</svg>';
  }
  // The names are real buttons laid over the drawing (css/tap-roof.css places each one).
  function pins() {
    return PARTS.map(function (p) {
      return '<button type="button" class="tr-pin tr-at-' + p.id + '" data-tr-pin="' + p.id + '" aria-pressed="false" aria-controls="trPanel">' +
        '<span class="tr-pin-l">' + esc(p.short) + '</span><span class="tr-pin-n" hidden></span></button>';
    }).join('');
  }
  var plural = function (n) { return n + (n === 1 ? ' line' : ' lines'); };

  function panel(v) {
    if (!v) return '<p class="tr-note">The line list is still loading.</p>';
    var loose = v.loose ? '<p class="tr-note">' + plural(v.loose) + ' on this estimate ' + (v.loose === 1 ? 'is' : 'are') + ' not tied to a part of the roof.</p>' : '';
    if (!v.part) return '<p class="tr-note">Tap a part of the roof to see its lines. A number means that many are on the estimate.</p>' + loose;
    var h = '<h4 class="tr-h" id="trHead" tabindex="-1">' + esc(v.part.name) + '</h4>';
    if (v.on.length) {
      h += '<ul class="tr-list" aria-label="On this estimate">' + v.on.map(function (l) {
        return '<li class="tr-row is-on"><span class="tr-what"><b>' + esc(l.name) + '</b><span class="tr-sub">On this estimate' + (l.count ? ': ' + esc(l.count) + (l.typed ? ', typed' : '') : '') + '</span></span>' +
          '<button type="button" class="tr-off" data-action="remove-selected" data-code="' + esc(l.key) + '" data-tr-key="off:' + esc(l.code) + '" aria-label="Take off ' + esc(l.name) + '">Take off</button></li>';
      }).join('') + '</ul>';
    }
    if (v.add.length) {
      h += '<ul class="tr-list" aria-label="Lines you can add">' + v.add.map(function (l) {
        return '<li><button type="button" class="tr-row tr-add" data-action="add-to-scope" data-code="' + esc(l.code) + '" data-tr-key="add:' + esc(l.code) + '">' +
          '<span class="tr-what"><b>' + esc(l.name) + '</b><span class="tr-sub">' + (l.zero ? 'Adds ' + esc(l.count) + '. Type how many after you add it.' : 'Adds ' + esc(l.count)) +
          (l.swaps ? '. Takes the place of ' + esc(l.swaps) : '') + '</span></span><span class="tr-plus" aria-hidden="true">+ Add</span></button></li>';
      }).join('') + '</ul>';
    } else if (!v.more) {
      h += '<p class="tr-note">' + (v.on.length ? 'No other line in the catalog for this part.' : 'No line in the catalog for this part. Use a custom line for it.') + '</p>';
    }
    if (v.more) h += '<button type="button" class="tr-more" data-tr-act="more" data-tr-key="more">Show ' + v.more + ' more</button>';
    return h + loose;
  }

  // ── On the page ──────────────────────────────────────────────────────
  var ui = { box: null, open: false, part: '', every: false };
  function on() { return !!(w.NBDFlags && w.NBDFlags.enabled && w.NBDFlags.enabled(FLAG)); }
  function $(sel) { return ui.box.querySelector(sel); }
  function all(sel, fn) { Array.prototype.forEach.call(ui.box.querySelectorAll(sel), fn); }

  function mount() {
    var search = w.document.getElementById('v2search');
    if (!search || !search.parentNode) return false;
    if (ui.box && ui.box.parentNode === search.parentNode) return true;
    ui.box = w.document.createElement('div');
    ui.box.className = 'tr-box';
    // The step-by-step layer shows a row by the steps named on it: the same ones as the search.
    ui.box.setAttribute('data-v3', search.getAttribute('data-v3') || 'scope items');
    ui.box.innerHTML = '<button type="button" class="tr-toggle" data-tr-act="toggle" aria-expanded="false" aria-controls="trBody">Tap the roof to add lines</button>' +
      '<div id="trBody" class="tr-body" hidden><div class="tr-map" role="group" aria-label="Parts of the roof">' + drawing() + pins() + '</div>' +
      '<div class="tr-say" role="status" aria-live="polite"></div><div id="trPanel" class="tr-panel"></div></div>';
    ui.box.addEventListener('click', click);
    search.parentNode.insertBefore(ui.box, search);
    return true;
  }
  function click(ev) {
    var act = ev.target.closest('[data-tr-act]'), at = ev.target.closest('[data-tr-pin],[data-tr-part]');
    if (act && act.getAttribute('data-tr-act') === 'toggle') { ui.open = !ui.open; paint(); return; }
    if (act) { ui.every = true; paint(); return; }
    if (!at) return;   // Add and Take off: the builder's own click handler
    ui.part = at.getAttribute('data-tr-pin') || at.getAttribute('data-tr-part');
    ui.every = false;
    paint();
    var p = $('#trPanel');
    if (p && p.scrollIntoView) p.scrollIntoView({ block: 'nearest' });
  }
  function paint() {
    var t = $('.tr-toggle');
    t.setAttribute('aria-expanded', String(ui.open));
    t.textContent = ui.open ? 'Hide the roof' : 'Tap the roof to add lines';
    $('#trBody').hidden = !ui.open;
    if (!ui.open) return;
    var v = view(w, ui.part, ui.every), counts = v ? v.counts : {};
    all('[data-tr-pin]', function (b) {
      var id = b.getAttribute('data-tr-pin'), n = counts[id] || 0, badge = b.querySelector('.tr-pin-n');
      b.classList.toggle('has', n > 0);
      b.setAttribute('aria-pressed', String(id === ui.part));
      b.setAttribute('aria-label', partOf(id).name + ', ' + (n ? plural(n) : 'no lines') + ' on this estimate');
      badge.hidden = !n;
      badge.textContent = n ? String(n) : '';
    });
    all('[data-tr-part]', function (s) {
      s.classList.toggle('is-picked', s.getAttribute('data-tr-part') === ui.part);
      s.classList.toggle('has', (counts[s.getAttribute('data-tr-part')] || 0) > 0);
    });
    all('.tr-lead', function (l) { l.classList.toggle('is-picked', l.classList.contains('tr-lead-' + ui.part)); });
    var box = $('#trPanel'), had = box.contains(w.document.activeElement) ? w.document.activeElement.getAttribute('data-tr-key') : null;
    box.innerHTML = panel(v);
    if (had) focusOn(box, had);
    // Said to a screen reader when it changes: a tap on Add or Take off has no other word for it.
    var say = v && v.part ? v.part.name + ': ' + plural(v.on.length) + ' on this estimate' : '', live = $('.tr-say');
    if (live.textContent !== say) live.textContent = say;
  }
  // The list is drawn again after every change. The keyboard stays on the line it was on:
  // Add turns into that line's Take off, and the other way round.
  function focusOn(box, key) {
    var code = key.replace(/^(add|off):/, ''), found = null;
    Array.prototype.forEach.call(box.querySelectorAll('[data-tr-key]'), function (b) {
      var k = b.getAttribute('data-tr-key');
      if (k === key || (!found && k.replace(/^(add|off):/, '') === code)) found = b;
    });
    found = found || box.querySelector('#trHead');
    if (found) found.focus({ preventScroll: true });
  }

  /** After every builder render: put the box in place, or hide it with the flag off. */
  function onRender() {
    if (!on()) { if (ui.box) ui.box.hidden = true; return; }
    if (w.NBDEstimateKeep) w.NBDEstimateKeep.mark(w);   // this phone may keep the builder's files
    if (!mount()) return;
    ui.box.hidden = false;
    paint();
  }

  return { FLAG: FLAG, PARTS: PARTS, partOf: partOf, view: view, panel: panel, drawing: drawing, pins: pins, onRender: onRender };
});
