/**
 * photo-soft-metal.js: two things a person writes on a photo (flag photoSoftMetal, off; 2026-12-29).
 *
 *   Soft metal    which metal part it is, and what the person sees on it.
 *   Test square   how many marks the person counted in a marked square, the slope and the square's size.
 *
 * Both are typed or picked by a person and saved with who and when (photos/{id}.softMetal and .testSquare;
 * firestore.rules pins the uid to the writer and the time to the server). The AI may suggest the metal part and
 * that marks can be seen (functions/photo-vision.js, aiSuggestion.softMetal): it sits above the form until the
 * person uses it or ignores it, and using it only fills the form. The AI never counts: a count an AI made can be
 * challenged, so functions/photo-caption-safety.js also drops any AI sentence that has one.
 *
 * Shown where a photo opens: the job's Photos tab (customer-photo-hub.js), the gallery (photo-engine.js) and the
 * photo editor (photo-editor.js). Printed by photo-report.js under the photo in an insurance report only.
 *
 * Loaded only with the flag on: dark-features.js on the dashboard; photo-editor.js and photo-report.js ask for it
 * themselves on the customer page. The top half is pure: tests/photo-soft-metal-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'photoSoftMetal';
  // The same ids as METAL_PARTS in functions/photo-vision.js and softMetalOk in firestore.rules.
  const PARTS = [['gutter', 'Gutter'], ['downspout', 'Downspout'], ['vent_cap', 'Vent cap'], ['pipe_flashing', 'Pipe flashing'],
    ['chimney_cap', 'Chimney cap'], ['ac_fins', 'AC fins'], ['window_wrap', 'Window wrap'], ['drip_edge', 'Drip edge']];
  const SEEN = [['dents', 'Dents'], ['scrapes', 'Scrapes'], ['spatter', 'Spatter marks'], ['nothing', 'Nothing seen']];
  const SLOPES = ['Front', 'Back', 'Left', 'Right', 'North', 'South', 'East', 'West'];

  const str = (v) => (v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim();
  const labelOf = (list, id) => (list.find((x) => x[0] === id) || [])[1] || '';
  /** A whole number typed by hand, or null. */
  function whole(v, min, max) {
    const s = str(v);
    if (!/^\d{1,3}$/.test(s)) return null;
    const n = Number(s);
    return n >= min && n <= max ? n : null;
  }
  function dayOf(at) {
    const ms = !at ? 0 : typeof at.toMillis === 'function' ? at.toMillis() : typeof at.seconds === 'number' ? at.seconds * 1000 : new Date(at).getTime();
    return ms ? new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  }
  const byLine = (word, n) => (str(n.byName) ? word + ' by ' + str(n.byName) + (dayOf(n.at) ? ' on ' + dayOf(n.at) : '') : '');

  /** "Soft metal: Gutter. Seen: dents, scrapes." or '' */
  function metalLine(m) {
    const part = m && labelOf(PARTS, m.part);
    if (!part) return '';
    const seen = Array.isArray(m.seen) ? m.seen : [];
    const what = SEEN.filter((s) => s[0] !== 'nothing' && seen.indexOf(s[0]) !== -1).map((s) => s[1].toLowerCase());
    return 'Soft metal: ' + part + '.' + (what.length ? ' Seen: ' + what.join(', ') + '.' : seen.indexOf('nothing') !== -1 ? ' No dents, scrapes or spatter marks seen.' : '');
  }
  /** The count, then who counted. A count with nobody's name on it never prints. */
  function squareLines(t) {
    if (!t || !Number.isInteger(t.marks) || t.marks < 0 || !str(t.byName)) return [];
    const size = Number.isInteger(t.widthFt) && Number.isInteger(t.heightFt) ? ' Square: ' + t.widthFt + ' ft by ' + t.heightFt + ' ft.' : '';
    return ['Test square: ' + t.marks + ' mark' + (t.marks === 1 ? '' : 's') + ' counted.' + (str(t.slope) ? ' Slope: ' + str(t.slope).slice(0, 40) + '.' : '') + size, byLine('Counted', t)];
  }
  /** What prints under one photo. Insurance report only: a homeowner report gets nothing. */
  function reportLines(photo, mode) {
    if (mode !== 'adjuster' || !photo || !on()) return [];
    const W = root && root.NBDClaimWording, clean = (s) => (W && typeof W.cleanText === 'function' ? W.cleanText(s) : s);
    return [metalLine(photo.softMetal)].concat(squareLines(photo.testSquare)).map(clean).filter(Boolean);
  }
  /** The AI's suggestion, while the person has not written anything of their own. */
  function suggestionOf(photo) {
    const s = photo && !photo.softMetal && photo.aiSuggestion && photo.aiSuggestion.softMetal;
    return s && labelOf(PARTS, s.part) ? { part: s.part, marks: s.marks === true } : null;
  }

  /** The form as typed, checked. { value } or { error } */
  function readMetal(d) {
    if (!labelOf(PARTS, d.part)) return { error: 'Pick the metal part.' };
    const seen = SEEN.map((s) => s[0]).filter((id) => d.seen.indexOf(id) !== -1);
    if (!seen.length) return { error: 'Pick what you see on it.' };
    return { value: { part: d.part, seen } };
  }
  function readSquare(d) {
    const marks = whole(d.marks, 0, 999), widthFt = whole(d.width, 1, 100), heightFt = whole(d.height, 1, 100), slope = str(d.slope).slice(0, 40);
    if (marks === null) return { error: 'Type the marks you counted as a whole number.' };
    if (!slope) return { error: 'Say which slope the square is on.' };
    if (widthFt === null || heightFt === null) return { error: 'Type the size of the square in whole feet.' };
    return { value: { marks, slope, widthFt, heightFt } };
  }
  function draftOf(photo) {
    const m = photo.softMetal || {}, t = photo.testSquare || {};
    return { part: str(m.part), seen: Array.isArray(m.seen) ? m.seen.slice() : [], marks: Number.isInteger(t.marks) ? String(t.marks) : '', slope: str(t.slope),
      width: String(t.widthFt || 10), height: String(t.heightFt || 10) };
  }

  function on() { return !!(root && root.NBDFlags && root.NBDFlags.enabled(FLAG)); }
  const api = { FLAG, PARTS, SEEN, whole, metalLine, squareLines, reportLines, suggestionOf, readMetal, readSquare, draftOf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document || root.NBDSoftMetal) return;

  // ═══ the screen ══════════════════════════════════════════════════════
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const claims = () => root._userClaims || {};
  const uid = () => (root._user && root._user.uid) || '';
  const myName = () => str((root._user && root._user.displayName) || (root._userSettings && root._userSettings.displayName)).slice(0, 80);
  const canEdit = (p) => !!uid() && claims().role !== 'viewer' && (p.userId === uid() || claims().role === 'admin');
  // Typed and not saved yet, by photo: the Photos tab redraws whenever a photo lands.
  const drafts = {}, ignored = {};

  function html(photo, say) {
    const mine = canEdit(photo), d = drafts[photo.id] || draftOf(photo), m = photo.softMetal, t = photo.testSquare;
    const saved = [metalLine(m), m && byLine('Written', m)].filter(Boolean), counted = squareLines(t);
    const p = (list) => list.map((l) => '<p class="smx-line">' + esc(l) + '</p>').join('');
    if (!mine) return saved.length || counted.length ? '<h4 class="smx-h">Soft metal and test square</h4>' + p(saved.concat(counted)) : '';
    const s = !d.part && !ignored[photo.id] ? suggestionOf(photo) : null;
    const status = (key) => '<p class="smx-say" role="status">' + esc(say && say[key] ? say[key] : drafts[photo.id] && drafts[photo.id][key + 'Typed'] ? 'Not saved yet.' : '') + '</p>';
    const id = 'smx-' + photo.id;
    return '<h4 class="smx-h">Soft metal</h4>' + p(saved)
      + (s ? '<div class="smx-ai"><p class="smx-line">AI suggestion: ' + esc(labelOf(PARTS, s.part)) + (s.marks ? ', marks visible' : '') + '. Check the photo yourself.</p>'
        + '<button type="button" class="smx-btn" data-smx="use">Use it</button><button type="button" class="smx-btn" data-smx="ignore">Ignore</button></div>' : '')
      + '<label class="smx-l">Metal part<select class="smx-in" data-smx-f="part"><option value="">Pick one</option>' + PARTS.map((x) => '<option value="' + x[0] + '"' + (d.part === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select></label>'
      + '<fieldset class="smx-set"><legend>What you see on it</legend>' + SEEN.map((x) => '<label class="smx-c"><input type="checkbox" data-smx-seen="' + x[0] + '"' + (d.seen.indexOf(x[0]) !== -1 ? ' checked' : '') + '>' + x[1] + '</label>').join('') + '</fieldset>'
      + status('metal') + '<div class="smx-b"><button type="button" class="smx-btn on" data-smx="metal">Save soft metal</button>' + (m ? '<button type="button" class="smx-btn" data-smx="metal-off">Remove</button>' : '') + '</div>'
      + '<h4 class="smx-h">Test square</h4>' + p(counted)
      + '<p class="smx-note">Count the marks yourself. The AI never counts them. Your name and today’s date are saved with the number.</p>'
      + '<label class="smx-l">Marks you counted<input class="smx-in" data-smx-f="marks" inputmode="numeric" maxlength="3" autocomplete="off" value="' + esc(d.marks) + '"></label>'
      + '<label class="smx-l">Slope<input class="smx-in" data-smx-f="slope" maxlength="40" autocomplete="off" list="' + esc(id) + '" value="' + esc(d.slope) + '"></label><datalist id="' + esc(id) + '">' + SLOPES.map((x) => '<option value="' + x + '">').join('') + '</datalist>'
      + '<fieldset class="smx-set"><legend>Size of the square, in feet</legend><input class="smx-in smx-ft" data-smx-f="width" inputmode="numeric" maxlength="3" aria-label="Width in feet" value="' + esc(d.width) + '"> by <input class="smx-in smx-ft" data-smx-f="height" inputmode="numeric" maxlength="3" aria-label="Height in feet" value="' + esc(d.height) + '"></fieldset>'
      + status('square') + '<div class="smx-b"><button type="button" class="smx-btn on" data-smx="square">Save count</button>' + (t ? '<button type="button" class="smx-btn" data-smx="square-off">Remove</button>' : '') + '</div>'
      + '<p class="smx-note">Both print under this photo in an insurance photo report. A homeowner report leaves them out.</p>';
  }

  /** Draw it at the end of `parent`. Does nothing with the flag off. */
  function mount(parent, photo) {
    if (!on() || !parent || !photo || !photo.id) return null;
    const el = root.document.createElement('section');
    el.className = 'smx';
    const paint = (say) => {
      const at = root.document.activeElement, was = at && el.contains(at) ? at.getAttribute('data-smx') : '';
      el.innerHTML = html(photo, say);
      el.hidden = !el.innerHTML;
      const again = was && el.querySelector('[data-smx="' + was + '"]');
      if (again) again.focus({ preventScroll: true });
    };
    const draft = () => (drafts[photo.id] = drafts[photo.id] || draftOf(photo));

    // The photo editor turns Space and letters into its own tools.
    el.addEventListener('keydown', (ev) => { if (ev.key !== 'Escape') ev.stopPropagation(); });
    el.addEventListener('input', (ev) => {
      const f = ev.target.getAttribute('data-smx-f'), seen = ev.target.getAttribute('data-smx-seen');
      if (!f && !seen) return;
      const d = draft();
      d[(seen || f === 'part' ? 'metal' : 'square') + 'Typed'] = true;
      if (f) { d[f] = ev.target.value; return; }
      // "Nothing seen" and a mark cannot both be true.
      d.seen = d.seen.filter((x) => x !== seen && (seen === 'nothing' ? false : x !== 'nothing'));
      if (ev.target.checked) d.seen.push(seen);
      el.querySelectorAll('[data-smx-seen]').forEach((b) => { b.checked = d.seen.indexOf(b.getAttribute('data-smx-seen')) !== -1; });
    });
    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-smx]');
      if (!b) return;
      const what = b.getAttribute('data-smx');
      if (what === 'ignore') { ignored[photo.id] = true; paint(); return; }
      if (what === 'use') {
        const s = suggestionOf(photo), d = draft();
        d.part = s.part; d.metalTyped = true;
        paint({ metal: 'Now pick what you see on it, then save.' });
        return;
      }
      save(what.replace('-off', ''), /-off$/.test(what));
    });

    let busy = false;
    async function save(key, off) {
      if (busy) return;
      const got = off ? { value: null } : (key === 'metal' ? readMetal : readSquare)(draft());
      if (!off && !got.error && !myName()) got.error = 'Add your name in Settings first. It is saved with this.';
      if (got.error) { paint({ [key]: got.error }); return; }
      busy = true;
      const who = off ? null : Object.assign({}, got.value, { by: uid(), byName: myName() }), field = key === 'metal' ? 'softMetal' : 'testSquare';
      paint({ [key]: 'Saving…' });
      // With no signal the write waits on the phone and never answers, so say so instead of hanging.
      const slow = setTimeout(() => { busy = false; paint({ [key]: 'No signal yet. It saves when you are back online.' }); }, 6000);
      try {
        await root.updateDoc(root.doc(root.db, 'photos', photo.id), { [field]: who && Object.assign({}, who, { at: root.serverTimestamp() }) });
        const patch = { [field]: who && Object.assign({}, who, { at: Date.now() }) };
        Object.assign(photo, patch);
        ((root._photoCache || {})[photo.leadId] || []).forEach((p) => { if (p && p.id === photo.id) Object.assign(p, patch); });
        // Keep what is typed in the other half.
        const old = drafts[photo.id], now = draftOf(photo);
        delete drafts[photo.id];
        const other = key === 'metal' ? 'square' : 'metal';
        if (old && old[other + 'Typed']) {
          (other === 'metal' ? ['part', 'seen'] : ['marks', 'slope', 'width', 'height']).concat(other + 'Typed').forEach((k) => { now[k] = old[k]; });
          drafts[photo.id] = now;
        }
        paint({ [key]: off ? 'Removed.' : 'Saved.' });
      } catch (e) {
        paint({ [key]: 'Not saved: ' + ((e && e.message) || 'try again') });
      } finally { clearTimeout(slow); busy = false; }
    }

    paint();
    parent.appendChild(el);
    return el;
  }

  root.NBDSoftMetal = Object.assign({ mount }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('css/photo-soft-metal.css?v=1');
  if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh();
})(typeof window !== 'undefined' ? window : null);
