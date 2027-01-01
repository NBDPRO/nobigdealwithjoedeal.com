/**
 * NBD Pro - Job Templates ENGINE (no UI — see job-templates-ui.js)
 * Pre-built, editable quotes: template metadata + line items that resolve
 * through window.EstimateLogic (formulas, tier pricing, retail stamping).
 * Data: window.NBD_JOB_TEMPLATES / NBD_JOB_TEMPLATE_CATEGORIES (job-templates-data.js).
 * Custom/forked templates only in localStorage 'nbd_job_templates_v1' —
 * defaults are NEVER persisted (data file is the source of truth).
 *
 * COSTS ARE NOT IN THE DATA FILE (2026-08-18). Custom line items publish
 * their scope only; materialCost/laborCost come from the tenant's own book at
 * catalogCosts/{companyId}.jtCosts via window.NBDCatalogCosts.jobItem(), keyed
 * by the 'jt-<slug>-<index>' this file already computed for the V2 catalog
 * bridge. Template DEFINITIONS stay uid-scoped (a fork is personal; one the owner shares moves to job-templates-shared.js); template
 * COSTS are company-scoped (a buy price is tenant-wide money policy a
 * sales_rep must not rewrite for everyone). A tenant with no book gets an
 * explicit 0 flagged costUnset — never an omitted key, see customLineItem.
 * documentation/audit/JOB-TEMPLATE-COST-LEAK-2026-08-18.md
 */

(function() {
  'use strict';
  if (typeof window === 'undefined') return;

  const STORAGE_KEY = 'nbd_job_templates_v1';
  const USAGE_KEY = 'nbd_jt_usage_v1';
  // Usage rollup lives as ONE sibling doc in the same subcollection as the
  // template mirror docs. Hydration MUST skip this id when loading
  // templates (it is not a template) and route it to the usage map.
  const USAGE_DOC_ID = '_usage';
  const DATA_VERSION = 1;

  // Fallback taxonomy — job-templates-data.js may not be loaded yet (lazy
  // bundle order) or may not exist; the engine must degrade, not throw.
  const FALLBACK_CATEGORIES = {
    roof_repair:       { label: 'Roof Repairs' },
    leak_flashing:     { label: 'Leak & Flashing' },
    gutters_repair:    { label: 'Gutter Repair & Maintenance' },
    gutters_install:   { label: 'Gutter Systems' },
    soffit_fascia:     { label: 'Soffit & Fascia' },
    ventilation:       { label: 'Ventilation & Energy' },
    roof_replacement:  { label: 'Full Roof Replacement' },
    specialty_roofing: { label: 'Specialty Roofing' },
    storm_emergency:   { label: 'Storm / Emergency / Insurance' },
    exterior:          { label: 'Siding, Windows & Exterior' },
    interior:          { label: 'Interior Repairs' },
    maintenance:       { label: 'Maintenance & Inspection' }
  };

  // Overhead codes that make sense once per job, no matter how many
  // templates are merged into one estimate — merged down to ONE line whose
  // fixed qty is the MAX across occurrences (see resolveSelection).
  // Two-story, steep and cut-up labor (estimate-logic-engine.js HEIGHT_PITCH):
  // with no typed quantity it is on the estimate only when the roof needs it.
  function autoCharge(code) {
    const EL = window.EstimateLogic;
    return !!(EL && EL.HEIGHT_PITCH && EL.HEIGHT_PITCH.indexOf(code) !== -1);
  }
  const SINGLETON_CODES = {
    'LAB MOB': 1, 'LAB DEMOB': 1, 'LAB CLN-M': 1, 'DSP HAUL': 1,
    'PRM RES-OH': 1, 'PRM RES-KY': 1, 'LAB PHOTO': 1, 'LAB WALK': 1,
    // MAT DEL is a per-JOB supplier delivery + fuel charge (2026-08-19). It has
    // to be a singleton for the same reason LAB MOB is: merging a reroof with a
    // gutter job into one estimate is ONE trip to the site, not two, and
    // billing the homeowner twice for the same delivery is a real overcharge —
    // the mirror of the under-charge that created this line.
    'MAT DEL': 1
  };

  // Workmanship warranty kinds a template may declare (job-templates-data.js
  // header; years live in NBD_ESTIMATE_CONFIG.WORKMANSHIP_WARRANTY).
  const WARRANTY_KINDS = ['roof', 'gutter_system', 'guard_only', 'install_default', 'repair', 'none', 'siding'];
  // Siding replacement packages (Jo, 2026-10-15): the labor warranty is 5/10/20
  // years by package. Warranty terms only — no price changes with it.
  const WARRANTY_PACKAGES = ['standard', 'preferred', 'elite'];

  // Typical-house measurement context — the BASE of the resolveSelection
  // overlay: DEFAULT_MEASUREMENTS ← each selected template's (possibly
  // PARTIAL) measurements object, in selection order ← opts.measurements
  // last (user always wins). A template's partial object (e.g.
  // {deckReplacePct: 1}) is an overlay, NEVER the whole context — using it
  // wholesale zeroed every formula-driven line (rawSqft/eaveLf/... all 0).
  const DEFAULT_MEASUREMENTS = {
    rawSqft: 2000, pitch: 6, waste: 1.15, ridgeLf: 40, eaveLf: 120,
    rakeLf: 60, hipLf: 0, valleyLf: 20, wallLf: 0, pipes: 3, chimneys: 1,
    skylights: 0, stories: 1, tearOffLayers: 1, deckReplacePct: 0.15,
    cutUpRoof: false, chimneyLarge: false
  };

  // deckReplacePct is a share of the deck, 0 to 1 (0.15 = 15%), everywhere but
  // the box a rep types in. Over 1 it can only be a percent: a template once
  // shipped, and saved copies still say, 30 for 30% (2026-12-22).
  function deckShare(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(1, n > 1 ? n / 100 : n);
  }

  // ─── Quantities that follow a measurement (2026-12-22) ───
  // A template line can name the measurement it follows (item.follows, see
  // job-templates-data.js). opts.measTyped holds the measurements the rep
  // typed for THIS house: a template's own size never moves a line.

  // The measurement boxes a quantity formula reads ("sq" is roof area x waste).
  function measurementsIn(formula) {
    const out = [];
    (String(formula || '').match(/[A-Za-z]\w*/g) || []).forEach(v => {
      const keys = (v === 'sq' || v === 'adjustedSqft') ? ['rawSqft', 'waste'] : (v === 'pitchRatio' ? ['pitch'] : [v]);
      keys.forEach(k => { if (k in DEFAULT_MEASUREMENTS && out.indexOf(k) === -1) out.push(k); });
    });
    return out;
  }

  // The formula that sizes a line: its own `follows`, or the engine's when it
  // has no quantity of its own. '' = a fixed quantity.
  function lineFormula(item, brandCode) {
    if (!item) return '';
    if (item.follows) return item.follows;
    if (item.custom || item.qty != null) return '';
    const EL = window.EstimateLogic, X = window.NBD_XACT_CATALOG;
    const base = X && typeof X.find === 'function' ? X.find(brandCode || item.code) : null;
    return (base && EL && typeof EL.inferQtyFormula === 'function') ? EL.inferQtyFormula(base) : '';
  }

  // What the rep measures to size this line. Waste is a factor, not a measurement.
  function followsOf(item, brandCode) {
    return measurementsIn(lineFormula(item, brandCode)).filter(k => k !== 'waste');
  }

  // Every measurement box this selection reads.
  function measurementsUsed(selection) {
    const used = {};
    const add = k => { used[k] = true; };
    const picked = normalizeSelection(selection);
    if (garageBesideHouse(picked.map(s => get(s.templateId)).filter(Boolean))) ['garageSqft', 'garagePitch'].forEach(add);
    picked.forEach(s => {
      const tpl = get(s.templateId);
      if (!tpl) return;
      (tpl.items || []).forEach((item, i) => {
        const ch = itemChoice(s.itemChoices, i);
        measurementsIn(lineFormula(item, ch && ch.brandCode)).forEach(add);
      });
      // The roof package price (perSq below), and the gutter footage the
      // Upgrades card suggests for a leaf guard.
      if (perSqPriced(tpl)) ['rawSqft', 'pitch', 'waste', 'stories', 'tearOffLayers', 'pipes', 'chimneys', 'skylights', 'cutUpRoof'].forEach(add);
      if (perSqPriced(tpl) && Number(((window._companyProfile && window._companyProfile.pricing || {}).addonPrices || {}).chimneyFlashLarge) > 0) add('chimneyLarge');
      if (/^gutters_/.test(String(tpl.category))) add('eaveLf');
    });
    // Saved with every roof: the crew-hours estimate reads them (job-hours-logic.js).
    if (used.rawSqft) ['pitch', 'stories', 'tearOffLayers', 'cutUpRoof'].forEach(add);
    return used;
  }

  // The quantity a `follows` line takes from the typed measurements, or null
  // to keep the template's own.
  function measuredQty(item, measurements, opts) {
    const typed = opts && opts.measTyped;
    const EL = window.EstimateLogic;
    if (!item || !item.follows || !typed || !EL || typeof EL.calcQuantity !== 'function') return null;
    if (!followsOf(item).some(k => typeof typed[k] === 'number' && typed[k] >= 0)) return null;
    const q = EL.calcQuantity(item.follows, EL.buildContext(
      Object.assign({}, DEFAULT_MEASUREMENTS, measurements, opts.measurements, typed)));
    return (isFinite(q) && q >= 0) ? Math.round(q * 100) / 100 : null;
  }

  // Some templates say their size in the name or description: "(60 LF)", "about
  // 60 feet". When the line follows a measurement, that number does too.
  function sizedText(text, was, now) {
    return String(text || '').replace(/(\d+(?:\.\d+)?)( (?:LF|feet|SF)\b)/g, (all, n, unit) =>
      (unit === ' SF' ? Math.round(Number(n) * now / was) + unit : (Number(n) === was ? now + unit : all)));
  }

  // ═════════════════════════════════════════════════════════
  // Storage — customs only. Version bumps keep custom entries
  // (they're user data; there's nothing to re-seed).
  // ═════════════════════════════════════════════════════════

  function storage() {
    try { return window.localStorage || null; } catch (e) { return null; }
  }

  function loadCustoms() {
    const ls = storage();
    if (!ls) return [];
    try {
      const stored = ls.getItem(STORAGE_KEY);
      if (!stored) return [];
      const parsed = JSON.parse(stored);
      return Array.isArray(parsed.items) ? parsed.items.filter(t => !isGone(t)) : [];
    } catch (e) {
      console.error('[JobTemplates] load error:', e);
      return [];
    }
  }

  function persistCustoms(customs) {
    const ls = storage();
    if (ls) {
      try {
        ls.setItem(STORAGE_KEY, JSON.stringify({ _v: DATA_VERSION, items: customs }));
      } catch (e) {
        console.error('[JobTemplates] save error:', e);
      }
    }
    mirrorToFirestore(customs);
  }

  // Best-effort one-way Firestore mirror.
  // window._db is the MODULAR v10 instance — no db.batch()/db.collection();
  // use window.writeBatch + window.doc exposed by the dashboard bootstrap,
  // and guard if they aren't ready yet. Failure is non-fatal by design.
  function mirrorToFirestore(customs) {
    if (!window._db || !window._user?.uid) return;
    if (typeof window.writeBatch !== 'function' || typeof window.doc !== 'function') return;
    try {
      const db = window._db;
      const uid = window._user.uid;
      const batch = window.writeBatch(db);
      customs.forEach(tpl => {
        const ref = window.doc(db, 'users', uid, 'jobTemplates', tpl.id);
        batch.set(ref, tpl, { merge: true });
      });
      batch.commit().catch(e => console.error('[JobTemplates] Firestore mirror failed:', e));
    } catch (e) {
      console.error('[JobTemplates] Firestore mirror failed:', e);
    }
  }

  // ═════════════════════════════════════════════════════════
  // Usage tracking — {templateId: {n, last}} in localStorage,
  // mirrored as ONE doc users/{uid}/jobTemplates/_usage.
  // Stamped on every successful createEstimate / insertIntoV2;
  // surfaced through list() as useCount / lastUsedAt.
  // ═════════════════════════════════════════════════════════

  function loadUsage() {
    const ls = storage();
    if (!ls) return {};
    try {
      const stored = ls.getItem(USAGE_KEY);
      if (!stored) return {};
      const parsed = JSON.parse(stored);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function persistUsage(usage) {
    const ls = storage();
    if (ls) {
      try { ls.setItem(USAGE_KEY, JSON.stringify(usage)); }
      catch (e) { console.error('[JobTemplates] usage save error:', e); }
    }
    mirrorUsage(usage);
  }

  // Best-effort one-way usage mirror — plain set (NOT merge): the local map
  // is the post-LWW merged truth, so overwriting keeps pruned entries dead.
  function mirrorUsage(usage) {
    if (!window._db || !window._user || !window._user.uid) return;
    if (typeof window.doc !== 'function') return;
    try {
      const ref = window.doc(window._db, 'users', window._user.uid, 'jobTemplates', USAGE_DOC_ID);
      const payload = { kind: 'usage', usage: usage, updatedAt: new Date().toISOString() };
      let p = null;
      if (typeof window.setDoc === 'function') {
        p = window.setDoc(ref, payload);
      } else if (typeof window.writeBatch === 'function') {
        const batch = window.writeBatch(window._db);
        batch.set(ref, payload);
        p = batch.commit();
      }
      if (p && typeof p.catch === 'function') {
        p.catch(e => console.error('[JobTemplates] usage mirror failed:', e));
      }
    } catch (e) {
      console.error('[JobTemplates] usage mirror failed:', e);
    }
  }

  // Stamp {n++, last: now} for each involved template. Never throws —
  // usage is telemetry and must not fail the estimate that triggered it.
  function markUsed(templateIds) {
    try {
      const ids = (Array.isArray(templateIds) ? templateIds : [templateIds]).filter(Boolean);
      if (!ids.length) return;
      const usage = loadUsage();
      const now = Date.now();
      ids.forEach(id => {
        const prev = usage[id];
        const n = prev && isFinite(Number(prev.n)) && Number(prev.n) > 0 ? Number(prev.n) : 0;
        usage[id] = { n: n + 1, last: now };
      });
      persistUsage(usage);
    } catch (e) {
      console.error('[JobTemplates] markUsed failed:', e);
    }
  }

  // ═════════════════════════════════════════════════════════
  // Merged read model — defaults + customs, customs win on id.
  // ═════════════════════════════════════════════════════════

  function defaults() {
    return Array.isArray(window.NBD_JOB_TEMPLATES) ? window.NBD_JOB_TEMPLATES : [];
  }

  // A template's minJobCharge as a number, or NaN when it is missing, blank
  // or non-numeric (callers skip NaN — an invalid minimum is ignored).
  function _templateMinOrNaN(v) {
    if (v == null || typeof v === 'boolean' || String(v).trim() === '') return NaN;
    return Number(v);
  }

  // The floor a template puts under the job. A template marked ownMin lets the
  // company set it under Company prices (2026-12-26); blank keeps the shipped one.
  // It is kept as line 9000: lines count up from 0, so no real line gets there.
  const MIN_SLOT = 9000;   // MUST equal company-prices.js
  function templateMin(tpl) {
    const cc = window.NBDCatalogCosts;
    const own = tpl.ownMin && cc && typeof cc.jobRetail === 'function'
      ? retailOrNull(cc.jobRetail(jtCostKey(tpl.id, MIN_SLOT))) : null;
    return own != null ? own : _templateMinOrNaN(tpl.minJobCharge);
  }

  function list() {
    const customs = loadCustoms();
    const usage = loadUsage();
    // SHALLOW COPY per entry: usage fields are a read-model overlay, never
    // mutated onto the shared default objects or the stored customs
    // (saveCustom strips them so persisted data stays canonical).
    const withUsage = (t) => {
      const u = t && t.id ? usage[t.id] : null;
      return Object.assign({}, t, {
        useCount: u && isFinite(Number(u.n)) && Number(u.n) > 0 ? Number(u.n) : 0,
        lastUsedAt: u && u.last != null && isFinite(Number(u.last)) ? Number(u.last) : null
      });
    };
    const customById = {};
    customs.forEach(t => { if (t && t.id) customById[t.id] = t; });
    // The company's shared templates (job-templates-shared.js, 2026-12-25): the
    // owner's own copy is a draft over the shared one, anyone else's is set aside.
    const shared = window.NBDSharedTemplates;
    if (shared) shared.all().forEach(t => {
      if (!t || !t.id) return;
      if (!customById[t.id]) customs.push(t);
      if (!customById[t.id] || !shared.isOwner()) customById[t.id] = t;
    });
    const merged = [];
    const seen = {};
    defaults().forEach(t => {
      if (!t || !t.id) return;
      seen[t.id] = true;
      merged.push(withUsage(customById[t.id] || t));
    });
    customs.forEach(t => {
      if (t && t.id && !seen[t.id]) merged.push(withUsage(customById[t.id]));
    });
    // Full gutter jobs while their switch is on (gutter-sub-plus.js): both sizes,
    // elbows, a downspout count and the guards, on a copy. Off = as shipped.
    const GSP = window.NBDGutterSubPlus;
    return GSP && GSP.on() ? merged.map(t => GSP.dress(t, merged)) : merged;
  }

  function get(id) {
    if (!id) return null;
    const t = list().find(x => x.id === id) || null, R = window.NBDRepairPrices;
    // A repair sold at one price for the whole job (repair-prices.js), while its switch is on.
    return t && R ? R.dress(t, customCode(t.id, R.SLOT), jobPrice(t), jobPrice(t, R.MORE)) : t;
  }

  // The company's own whole-job price for a repair, or its price for each extra (slot), or null (repair-prices.js).
  function jobPrice(tpl, slot) {
    const cc = window.NBDCatalogCosts;
    return cc && typeof cc.jobRetail === 'function' ? retailOrNull(cc.jobRetail(jtCostKey(tpl.id, slot || window.NBDRepairPrices.SLOT))) : null;
  }

  // This login's own saved copy, or null. For the owner it is the draft.
  function mine(id) {
    return loadCustoms().find(t => t && t.id === id) || null;
  }

  function categories() {
    const data = window.NBD_JOB_TEMPLATE_CATEGORIES;
    const out = {};
    Object.keys(FALLBACK_CATEGORIES).forEach(k => { out[k] = FALLBACK_CATEGORIES[k]; });
    if (data && typeof data === 'object') {
      Object.keys(data).forEach(k => { out[k] = data[k]; });
    }
    // Categories referenced by templates but absent from both maps still
    // need a label so the library never renders an undefined chip.
    list().forEach(t => {
      const c = t.category;
      if (c && !out[c]) out[c] = { label: c.replace(/_/g, ' ') };
    });
    return out;
  }

  // Word search (2026-12-14, J-021): the query was matched as ONE substring,
  // so "roof leak", "sweep nail" or a double space found nothing even when
  // every word was in a template's name or description. Each word is matched
  // on its own (a trailing "s" is optional: "leaks" finds "leak"). Templates
  // holding every word come first; when none holds them all, the ones holding
  // the most words show, best first, so a word no template uses ("garage")
  // never empties the list.
  //
  // Best match first (2026-12-26): "roof replacement" listed pipe boots ahead
  // of roof replacements, because the list kept the library's order. Words that
  // name a category ("roof replacement", "gutter repair") put that category
  // first, in library order. Then a word in the name counts most, then the
  // category and job type, the tags, and last the description.
  function searchWords(q) {
    return String(q || '').toLowerCase().replace(/\bre-roof/g, 'reroof').replace(/\bnew roof\b/g, 'roof replacement').replace(/\bnew gutters?\b/g, 'gutter systems').split(/[^a-z0-9&/'-]+/).filter(Boolean);
  }
  function wordHits(t, words) {
    const hay = [t.name, t.description, t.category, (t.tags || []).join(' ')]
      .map(s => String(s || '')).join(' ').toLowerCase();
    let n = 0;
    words.forEach(w => {
      if (hay.includes(w) || (w.length > 3 && /s$/.test(w) && hay.includes(w.slice(0, -1)))) n++;
    });
    return n;
  }
  const tokens = s => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const flat = a => ' ' + a.join(' ').replace(/s\b/g, '') + ' ';
  // "roof replacement" is in "Full Roof Replacement": the words name a category.
  const names = (label, words) => words.length > 1 && flat(tokens(label)).indexOf(flat(words)) !== -1;
  function matchScore(t, words, label) {
    if (names(label, words)) return 1000;
    const name = String(t.name || '').toLowerCase();
    const nameT = tokens(name), sideT = tokens(label + ' ' + (t.jobType || '')), tagT = tokens((t.tags || []).join(' '));
    let score = names(name, words) ? 20 : 0;
    words.forEach(w => {
      const one = w.length > 3 ? w.replace(/s$/, '') : w;
      const is = x => x === w || x === one || x === one + 's';
      score += nameT.some(is) ? 10 : nameT.some(x => x.indexOf(one) === 0) ? 8 : sideT.some(is) ? 8
        : tagT.some(is) ? 6 : name.indexOf(one) !== -1 ? 4 : 1;
      if (sideT.some(is)) score += 3;
    });
    return score;
  }
  function search(q, filters) {
    filters = filters || {};
    const words = searchWords(q);
    const pool = list().filter(t => {
      if (filters.category && t.category !== filters.category) return false;
      if (filters.jobType && t.jobType !== filters.jobType) return false;
      return true;
    });
    if (!words.length) return pool;
    const cats = categories();
    const labelOf = t => (cats[t.category] || {}).label || '';
    const scored = pool.map((t, i) => ({ t, i, n: names(labelOf(t), words) ? words.length : wordHits(t, words) })).filter(x => x.n > 0);
    const all = scored.filter(x => x.n === words.length);
    const hits = all.length ? all : scored;
    hits.forEach(x => { x.s = matchScore(x.t, words, labelOf(x.t)); });
    return hits.sort((a, b) => (b.n - a.n) || (b.s - a.s) || (a.i - b.i)).map(x => x.t);
  }

  // ═════════════════════════════════════════════════════════
  // Which lines a new quote starts with (2026-12-22, Joe). A line marked
  // `optional` starts unticked: the rep adds it on purpose. Every way in asks
  // startsIncluded() (the build screen, the card price, resolveSelection and
  // insertIntoV2 with no choices), so they all open on the same lines.
  // ═════════════════════════════════════════════════════════

  // Optional lines that start ticked, because the template's own scope notes
  // or customer description make them part of the job. template id → the
  // line's catalog code, or its name when it is a custom item. A line not
  // listed starts unticked. Haul-away (DSP HAUL) always starts ticked (Joe,
  // 2026-12-22): forgotten, it comes out of the company's pocket.
  const STARTS_TICKED = {
    jt_rr_wind_10: ['LAB PHOTO'],                   // "Photo documentation is toggled on by default"
    jt_rr_section_2sq: ['LAB CARP'],                // "Carpentry hours are toggled on"
    jt_gr_downspout_ext_4ea: ['GTR SPLASH'],        // "splash blocks included by default toggle"
    jt_sf_fascia_replacement_wrap: ['SFT DMG-R'],   // "Two rot-chase hours included"
    jt_sf_soffit_replacement_vented: ['SFT DMG-R'], // "Two rot-chase hours toggled on"
    jt_sf_rot_cutout_fascia_splice: ['RFG DRPE-AL'], // "Drip-edge re-set over the splice is toggled on"
    jt_sf_rake_board_replacement: ['FSC AL-08'],    // "Aluminum wrap over the new board is toggled on by default"
    jt_sf_frieze_trim_repair: ['SFT DC'],           // "New aluminum drip cap over the frieze is toggled on"
    jt_fr_asphalt_best: ['RFG SMT'],                // "confirm soffit intake before removing"
    jt_fr_two_layer_tearoff: ['DSP OVER'],          // "keep it unless the roof is small"
    jt_sp_slate_repair_10: ['EQP RJ'],              // "keep it on 9/12+ or 2-story work"
    jt_se_board_up_dry_in: ['LAB PHOTO'],           // "Photo-document all damage BEFORE covering"
    jt_ex_entry_door_replace: ['Lockset and deadbolt install'], // "homeowner-supplied hardware ... toggle off"
    // Description: "and reset a broken post in fresh concrete if needed"
    jt_ex_fence_repair_2panel: ['Fence post replacement (4x4 PT, set in concrete)']
  };

  // A company's own template carries the answer on the line (item.startsOff,
  // written by keepStarts below). One saved before 2026-12-22 has no answer
  // and keeps starting ticked, as it did the day it was saved: nobody at that
  // company has been told, and a line dropped quietly is an underquote.
  function startsIncluded(tpl, item) {
    if (!item || !item.optional) return true;
    if (typeof item.startsOff === 'boolean') return !item.startsOff;
    if (!tpl || tpl.custom === true) return true;
    if (item.code === 'DSP HAUL') return true;
    const on = STARTS_TICKED[tpl.id] || [];
    return on.indexOf(item.code || (item.custom && item.custom.name)) !== -1;
  }

  // Write the answer onto `copy`'s optional lines, read from `src`: a copy gets
  // its own id, so the list above would no longer find it.
  function keepStarts(copy, src) {
    if (src.custom === true) return;
    (Array.isArray(copy.items) ? copy.items : []).forEach(item => {
      if (item && item.optional && typeof item.startsOff !== 'boolean') item.startsOff = !startsIncluded(src, item);
    });
  }

  // Does this line go on the quote? The caller's own choice for it wins.
  function lineIncluded(tpl, item, choice) {
    return choice ? choice.include !== false : startsIncluded(tpl, item);
  }

  // ═════════════════════════════════════════════════════════
  // Custom CRUD — defaults are immutable; saving over a default
  // id shadows it as a custom fork (basedOn keeps the lineage).
  // ═════════════════════════════════════════════════════════

  function genId(name) {
    const slug = slugify(name || 'template') || 'template';
    return 'jt_custom_' + slug + '_' + Date.now().toString(36);
  }

  function saveCustom(tpl) {
    if (!tpl || typeof tpl !== 'object' || !(tpl.name || tpl.id)) return null;
    // Only the owner edits a shared template (Joe, 2026-12-25); others Duplicate it.
    if (tpl.id && window.NBDSharedTemplates && !window.NBDSharedTemplates.canEdit(tpl.id)) return null;
    const customs = loadCustoms();
    const now = new Date().toISOString();
    const clean = JSON.parse(JSON.stringify(tpl)); // detach from caller/defaults
    // Usage fields are a list()-time overlay (localStorage map) — never
    // persist them into the stored template (duplicate()/edit flows pass
    // list() copies that carry them).
    delete clean.useCount;
    delete clean.lastUsedAt;
    if (window.NBDGutterSubPlus) window.NBDGutterSubPlus.undress(clean);
    keepStarts(clean, clean);
    if (!clean.id) clean.id = genId(clean.name);
    if (window.NBDRepairPrices) window.NBDRepairPrices.strip(clean);
    // COST DATA NEVER LANDS IN THE TEMPLATE DOC (2026-08-18). Templates are
    // uid-scoped (users/{uid}/jobTemplates); costs are company-scoped
    // (catalogCosts/{companyId}.jtCosts) because a buy price is tenant-wide
    // money policy, not one rep's preference. Without this split, forking a
    // default template re-embedded the very figures the strip removed — into
    // a doc with different scoping and a different write rule.
    //
    // Lifted out BEFORE persistCustoms, and forwarded to the book, so an
    // owner's edit still reaches their other devices. A rep's write is refused
    // by rules and resolves false; their edit stays local, which is the same
    // deal product-library.js already gives them.
    const lifted = liftCustomCosts(clean);
    const isDefaultId = defaults().some(d => d && d.id === clean.id);
    if (isDefaultId && !clean.basedOn) clean.basedOn = clean.id;
    clean.custom = true;
    clean.updatedAt = now;
    const idx = customs.findIndex(t => t && t.id === clean.id);
    if (idx >= 0) {
      clean.createdAt = customs[idx].createdAt || now;
      customs[idx] = clean;
    } else {
      clean.createdAt = now;
      customs.push(clean);
    }
    persistCustoms(customs);
    // Write the lifted costs to the company book, then re-bridge
    // (last-write-wins) so edited custom-item costs/names resolve at the NEW
    // values in this session's catalogs. The bridge runs regardless of whether
    // the book write succeeds — a rep whose write was refused still sees their
    // own edit for the rest of the session.
    writeLiftedCosts(clean.id, lifted);

    // Re-bridge from a snapshot that STILL CARRIES the costs, not from `clean`.
    //
    // liftCustomCosts() has just deleted them off `clean` (correctly — they
    // must not reach the uid-scoped template document), and the book write
    // above is ASYNC. Registering `clean` here therefore found neither a book
    // entry nor an embedded cost and registered the item as costUnset — so a
    // template the user had just given costs to showed "Cost not set" and
    // PRICED AT ZERO for the rest of the session, correcting only on the next
    // page load. Measured before this fix.
    //
    // The snapshot re-attaches the lifted values for registration only. It
    // resolves via customLineItem's legacy branch (costSource
    // 'legacy-template'), which is exactly right for the half-second before
    // the write lands; writeLiftedCosts re-registers on success and the source
    // becomes 'book'.
    registerCustomItems(withLiftedCosts(clean, lifted));
    return clean;
  }

  /**
   * A registration-only copy of `tpl` with lifted costs re-attached. Never
   * persisted and never returned to a caller — the whole point of lifting is
   * that these values do not live on the template document.
   */
  function withLiftedCosts(tpl, lifted) {
    if (!Object.keys(lifted || {}).length) return tpl;
    const copy = JSON.parse(JSON.stringify(tpl));
    (copy.items || []).forEach(function (item, i) {
      const cost = lifted[itemSlot(item, i)];
      if (cost && item && item.custom) {
        item.custom.materialCost = cost.materialCost;
        item.custom.laborCost = cost.laborCost;
      }
    });
    return copy;
  }

  /**
   * Remove materialCost/laborCost from every custom item on `tpl` (mutating
   * the already-detached clone) and hand them back keyed by itemSlot().
   * Returns {} when the template carries none.
   */
  function liftCustomCosts(tpl) {
    const out = {};
    if (!tpl || !Array.isArray(tpl.items)) return out;
    tpl.items.forEach(function (item, i) {
      const c = item && item.custom;
      if (!c || typeof c !== 'object') return;
      if (c.materialCost == null && c.laborCost == null) return;
      const mat = Number(c.materialCost) || 0;
      const lab = Number(c.laborCost) || 0;
      delete c.materialCost;
      delete c.laborCost;
      out[itemSlot(item, i)] = { materialCost: mat, laborCost: lab };
    });
    return out;
  }

  /** Push lifted costs into the tenant book under this template's keys. */
  function writeLiftedCosts(templateId, lifted) {
    const keys = Object.keys(lifted || {});
    if (!templateId || !keys.length) return false;
    const cc = window.NBDCatalogCosts;
    if (!cc || typeof cc.recordJobItems !== 'function') return false;
    const entries = {};
    keys.forEach(function (i) { entries[jtCostKey(templateId, Number(i))] = lifted[i]; });
    try {
      const p = cc.recordJobItems(entries);
      if (p && typeof p.then === 'function') {
        // RE-REGISTER once the write lands, so the entry's costSource flips
        // from the transitional 'legacy-template' to 'book' and every later
        // read resolves through the company book. Without this the session
        // keeps pricing off the snapshot, which is right by value but wrong by
        // provenance — and would silently diverge the moment another device
        // edits the same item.
        p.then(function (wrote) {
          if (!wrote) return;              // a rep's refusal: keep the local view
          try {
            const tpl = get(templateId);
            if (tpl) registerCustomItems(tpl);
            const ui = window.JobTemplatesUI;
            if (ui && typeof ui.clearBandCache === 'function') ui.clearBandCache();
          } catch (e) { /* best-effort repaint */ }
        }, function () { /* refusal is expected for a rep */ });
      }
    } catch (e) { return false; }
    return true;
  }

  function duplicate(id) {
    const src = get(id);
    if (!src) return null;
    const copy = JSON.parse(JSON.stringify(src));
    keepStarts(copy, src);
    copy.id = genId(src.name);
    copy.name = (src.name || 'Template') + ' (copy)';
    copy.basedOn = src.id;
    // genId() mints a NEW template id, so every cost-book key changes and the
    // duplicate would otherwise resolve entirely unpriced. Carry the SOURCE's
    // book entries onto the new keys. If the write is refused (a sales_rep),
    // the copy shows "Cost not set" — which is the honest outcome, and never
    // a silent $0.
    //
    // The company's own CUSTOMER prices (jtRetail) are keyed the same way. They
    // go on the copy as its starting price (custom.fixedRetail, a retail figure,
    // never a cost), so they carry for a rep too, whom the company book refuses:
    // the copy used to fall back to the shared preset, a different price.
    const carried = {};
    const cc = window.NBDCatalogCosts;
    if (cc && typeof cc.jobRetail === 'function' && Array.isArray(copy.items)) {
      copy.items.forEach(function (item, i) {
        const own = item && item.custom ? retailOrNull(cc.jobRetail(jtCostKey(src.id, itemSlot(item, i)))) : null;
        if (own != null) item.custom.fixedRetail = own;
      });
    }
    if (src.ownMin) copy.minJobCharge = templateMin(src);   // the company's minimum goes along too
    if (cc && typeof cc.jobItem === 'function' && Array.isArray(src.items)) {
      src.items.forEach(function (item, i) {
        if (!item || !item.custom) return;
        const slot = itemSlot(item, i);
        const entry = cc.jobItem(jtCostKey(src.id, slot));
        if (entry) carried[slot] = entry;
      });
    }
    const saved = saveCustom(copy);
    if (saved) writeLiftedCosts(saved.id, carried);
    return saved;
  }

  // Removes a CUSTOM entry only. Removing a shadow restores the default.
  // The cloud doc is replaced by { id, deletedAt }, not deleted (2026-12-22):
  // a doc that is simply missing looks, to another device that still holds the
  // template, like one never uploaded, so that device put it back everywhere.
  // Guarded + never throws.
  function remove(id) {
    const customs = loadCustoms();
    const idx = customs.findIndex(t => t && t.id === id);
    if (idx === -1) return false;
    customs.splice(idx, 1);
    persistCustoms(customs);
    // Drop the usage entry too — but ONLY for template ids that vanish
    // entirely. Removing a shadow restores the default under the same id,
    // and its usage history still belongs to that template.
    try {
      if (!get(id)) {
        const usage = loadUsage();
        if (usage[id]) { delete usage[id]; persistUsage(usage); }
      }
    } catch (e) { /* usage cleanup is best-effort */ }
    try {
      if (window._db && window._user && window._user.uid
          && typeof window.setDoc === 'function' && typeof window.doc === 'function') {
        const p = window.setDoc(window.doc(window._db, 'users', window._user.uid, 'jobTemplates', id),
          { id: id, deletedAt: new Date().toISOString() });
        if (p && typeof p.catch === 'function') {
          p.catch(e => console.error('[JobTemplates] Firestore delete failed:', e));
        }
      }
    } catch (e) {
      console.error('[JobTemplates] Firestore delete failed:', e);
    }
    return true;
  }

  // ═════════════════════════════════════════════════════════
  // Custom line items — synthetic 'JT <SLUG>' codes bridged into
  // the builder catalogs (xactimate bridge pattern).
  // ═════════════════════════════════════════════════════════

  function slugify(name) {
    return String(name || '').toLowerCase().trim()
      .replace(/\s+/g, '-').replace(/[^a-z0-9\-]/g, '').replace(/\-+/g, '-');
  }

  // Deterministic synthetic code — keyed by TEMPLATE ID + ITEM INDEX (not
  // the item name) so (a) same-named custom items in different templates
  // never collide onto one catalog entry, and (b) the code derives
  // identically in every session, letting saved estimates resolve their
  // 'JT *' rows on reopen.
  function customCode(templateId, itemIndex) {
    return 'JT ' + slugify(templateId).toUpperCase() + '-' + itemIndex;
  }

  // The number that names an item in its cost-book key and its 'JT *' code.
  // It is the item's position in the list until the template editor stamps
  // `item.slot` on it (2026-12-22): keyed by position alone, moving or removing
  // a line put one item's cost and company price on another. An item with no
  // slot (every default, every template saved before) reads by position, so
  // nothing already saved changes key. A NEW custom item in a template that has
  // slots needs one no sibling uses. MUST match jtSlot() in
  // functions/job-template-cost-logic.js and itemSlot() in company-prices.js.
  function itemSlot(item, itemIndex) {
    const s = item && item.slot;
    return (typeof s === 'number' && s >= 0 && s % 1 === 0) ? s : itemIndex;
  }

  // The tenant cost-book key for one custom item. Same string
  // registerCustomItems has always used for the EstimateBuilderV2.CATALOG
  // bridge, now also the Firestore key under catalogCosts/{companyId}.jtCosts.
  // MUST stay identical to jtKey() in functions/job-template-cost-logic.js —
  // tests/job-template-cost-seed.test.js pins both sides against the live data.
  function jtCostKey(templateId, itemIndex) {
    return 'jt-' + slugify(templateId) + '-' + itemIndex;
  }

  // Line-item shape resolveLineItem expects. Costs are CONTRACTOR COST —
  // explicit materialCost/laborCost win inside the engine, which then
  // stamps retail (+25% material markup, 10/10 OH&P at rollup).
  //
  // The costs no longer come from the data file (2026-08-18). They come from
  // the TENANT's own cost book — catalogCosts/{companyId}.jtCosts, keyed by
  // the same 'jt-<slug>-<index>' this file already computes for the V2 catalog
  // bridge. docs/ is the Firebase Hosting root on a public repo, and this
  // library shipped 84 contractor cost pairs to anyone who fetched the URL.
  // See documentation/audit/JOB-TEMPLATE-COST-LEAK-2026-08-18.md.
  function customLineItem(custom, templateId, itemIndex) {
    let mat = null, lab = null, costSource = null;

    // custom.priceLike ('<template id>:<item index>', 2026-12-26): the same work
    // sold in another size (one elevation, whole house). Until the company
    // prices this line itself it uses that line's private price.
    const cc = window.NBDCatalogCosts;
    const like = String(custom.priceLike || '').split(':');
    let entry = null, companyRetail = null;
    [jtCostKey(templateId, itemIndex), like[1] ? jtCostKey(like[0], like[1]) : null].forEach(key => {
      if (!key || !cc || entry || companyRetail != null) return;
      entry = typeof cc.jobItem === 'function' ? cc.jobItem(key) : null;
      companyRetail = typeof cc.jobRetail === 'function' ? retailOrNull(cc.jobRetail(key)) : null;
    });
    if (entry) {
      mat = Number(entry.materialCost);
      lab = Number(entry.laborCost);
      costSource = 'book';
    } else if (custom.materialCost != null || custom.laborCost != null) {
      // LEGACY. A template forked BEFORE the strip still carries embedded
      // costs in users/{uid}/jobTemplates — saveCustom's deep clone has been
      // persisting them all along. Read them so that tenant's pricing does not
      // fall over on deploy day; adoptLegacyCosts() lifts them into the
      // company book on the next hydrate. DELETE THIS BRANCH once no tenant
      // hits it. (2026-08-18)
      mat = Number(custom.materialCost) || 0;
      lab = Number(custom.laborCost) || 0;
      costSource = 'legacy-template';
    }

    return {
      code:         customCode(templateId, itemIndex),
      name:         custom.name || 'Custom item',
      description:  custom.desc || '',
      category:     custom.category || 'custom',
      unit:         custom.unit || 'EA',
      // EXPLICIT ZERO. NEVER AN OMITTED KEY.
      //
      // estimate-logic-engine.js:803 computes
      //   const laborId = item.laborId || inferLaborId(item);
      // BEFORE it tests `item.laborCost != null` at :806, and inferLaborId
      // falls through to LABOR_BY_SUB[item.category] against
      // estimate-labor-catalog.js — a file that is still public. Omitting the
      // key therefore does not produce "no price"; it produces a price
      // re-derived from data we did not close. Measured across the 84 items:
      // 14 of them (categories gutters/ventilation/downspout/trim/soffit) land
      // on a live NBD_LABOR rate. "Attic insulation baffles" prices at $500.00
      // instead of $142.50 — a confidently wrong number wearing a
      // "Cost not set" badge, which is strictly worse than the $0.00 the
      // omission was meant to avoid.
      //
      // An explicit 0 keeps labSource 'explicit' and prices the line at 0.
      // `costUnset` is what the UI reads to render "—" instead of "$0.00";
      // the engine ignores it.
      materialCost: Number.isFinite(mat) ? mat : 0,
      laborCost:    Number.isFinite(lab) ? lab : 0,
      costUnset:    costSource === null,
      costSource:   costSource,
      // A fixed CUSTOMER price per unit, O&P included — the same field and
      // engine path as catalog 'MAT DEL' (estimate-logic-engine.js
      // resolveEstimate). Added 2026-12-13 for the gutter reseal and guard
      // reset items, whose sell prices Joe set. It is a RETAIL figure, never
      // a cost: the cost basis above is untouched, so a line priced this way
      // with no cost-book entry still counts in costUnsetCount and the margin
      // report still says it has no cost basis.
      //
      // The COMPANY's own price wins over the preset (2026-12-14, Jo: "company
      // / tenant specific with a preset default or set your own defaults"). It
      // lives in catalogCosts/{companyId}.jtRetail, which only that company's
      // members can read and only its owner / admins can write. It also lets a
      // company price a line that ships with no preset at all.
      fixedRetail:  companyRetail != null ? companyRetail : retailOrNull(custom.fixedRetail),
      tier:         'any',
      source:       'job-template'
    };
  }

  // The fixed customer price a saved row was quoted at (2026-12-14). Only on
  // a line that HAD one, so every other row keeps its exact shape. Reopen
  // (estimate-v2-ui.js rehydrate) pins the line to it, so a company that
  // changes its prices later never moves an estimate it already saved.
  function fixedRetailTagOf(line) {
    const v = line ? retailOrNull(line.fixedRetail) : null;
    // A part of a whole-job repair (repair-prices.js) also keeps which repair it is in.
    return v != null ? Object.assign({ fixedRetail: v }, line.inRepair ? { inRepair: line.inRepair } : {}) : {};
  }

  function retailOrNull(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    return (Number.isFinite(n) && n >= 0) ? n : null;
  }

  // A line nobody has priced: no cost-book entry, no fixed customer price,
  // no typed $/unit. This, not costUnset alone, is what blocks a save.
  function isUnpriced(line) {
    return !!(line && line.costUnset && line.fixedRetail == null);
  }

  function registerCustomItems(tpl) {
    if (!tpl || !tpl.id || !Array.isArray(tpl.items)) return [];
    const registered = [];
    tpl.items.forEach((item, i) => {
      if (!item || !item.custom || !item.custom.name) return;
      const slot = itemSlot(item, i);
      const line = customLineItem(item.custom, tpl.id, slot);
      const key = jtCostKey(tpl.id, slot);
      // V2 catalog bridge — LAST write wins: saveCustom edits (new costs,
      // renamed items) must take effect immediately; first-registration-wins
      // kept resolving inserts at stale pre-edit prices.
      if (window.EstimateBuilderV2 && window.EstimateBuilderV2.CATALOG) {
        window.EstimateBuilderV2.CATALOG[key] = {
          code:      line.code,
          name:      line.name,
          category:  line.category,
          unit:      line.unit,
          cost:      line.materialCost,
          labor:     line.laborCost,
          // Carried so a consumer of the V2 catalog can tell "this tenant has
          // not priced it" from "this tenant prices it at zero".
          costUnset: line.costUnset
        };
      }
      // The V2 UI resolves scope by NBD_XACT_CATALOG.find(code) — the JT
      // code must be findable there or insertIntoV2 scope entries silently
      // drop at getCurrentEstimate. byCode only; the xact search stays clean.
      const xact = window.NBD_XACT_CATALOG;
      if (xact && xact.byCode) {
        xact.byCode[line.code] = line;
      }
      registered.push(key);
    });
    return registered;
  }

  // Load-time bridge: register EVERY template's custom items (defaults +
  // stored customs) so 'JT *' codes inside previously-saved estimates
  // resolve on REOPEN in any session that loads this bundle — not just the
  // session that happened to run insertIntoV2. Re-run after saveCustom.
  function registerAllCustomItems() {
    list().forEach(registerCustomItems);
  }

  /**
   * Called by catalog-costs.js once the tenant's cost book has landed (the
   * COLD-device path: the Firestore read finishes long after this file ran its
   * load-time bridge against an empty book).
   *
   * Re-runs the whole registration — LAST-WRITE-WINS is already this bridge's
   * documented contract — so every 'JT *' entry in EstimateBuilderV2.CATALOG
   * and NBD_XACT_CATALOG.byCode is rebuilt at the tenant's real numbers, then
   * drops the UI's price-band cache so the library cards repaint from "no
   * band" to a real range.
   *
   * Also runs the legacy adoption, because this is the one moment when both
   * the book and the template store are known to exist.
   */
  function applyJtCostSeed() {
    let n = 0;
    try {
      n = list().reduce(function (acc, t) { return acc + registerCustomItems(t).length; }, 0);
    } catch (e) {
      console.error('[JobTemplates] applyJtCostSeed re-registration failed:', e);
    }
    try {
      const ui = window.JobTemplatesUI;
      if (ui && typeof ui.clearBandCache === 'function') ui.clearBandCache();
    } catch (e) { /* the UI may not be loaded; nothing to repaint */ }
    try { adoptLegacyCosts(); } catch (e) { /* best-effort, see below */ }
    return n;
  }

  /**
   * ONE-TIME UPGRADE for a tenant who forked a template BEFORE the 2026-08-18
   * strip. Their fork still carries materialCost/laborCost inside
   * users/{uid}/jobTemplates (saveCustom's deep clone persisted them), so it
   * prices correctly on this device via customLineItem's `legacy-template`
   * branch — but only on this device, and only until the branch is deleted.
   * Lift those figures into the company book so the tenant's other devices
   * converge, exactly as catalog-costs.adoptLocal() does for product costs.
   *
   * Never overwrites an entry the book already holds: the book is the
   * authority, a stale fork is not.
   *
   * CAVEAT worth knowing before you read a support ticket about it: this write
   * targets catalogCosts/{companyId}, which firestore.rules restricts to
   * owner/company_admin. A tenant whose forks live on a SALES REP's device
   * never migrates — recordJobItems resolves false and nothing throws. Their
   * templates keep pricing from the embedded legacy costs; they just stay
   * per-device. This is not "automatic for everyone".
   */
  function adoptLegacyCosts() {
    const cc = window.NBDCatalogCosts;
    if (!cc || typeof cc.recordJobItems !== 'function' || typeof cc.jobItem !== 'function') return 0;
    const entries = {};
    let n = 0;
    loadCustoms().forEach(function (tpl) {
      if (!tpl || !tpl.id || !Array.isArray(tpl.items)) return;
      tpl.items.forEach(function (item, i) {
        const c = item && item.custom;
        if (!c || (c.materialCost == null && c.laborCost == null)) return;
        const key = jtCostKey(tpl.id, itemSlot(item, i));
        if (cc.jobItem(key)) return;              // the book already knows better
        const mat = Number(c.materialCost) || 0;
        const lab = Number(c.laborCost) || 0;
        if (!(mat > 0 || lab > 0)) return;        // never adopt a row of zeroes
        entries[key] = { materialCost: mat, laborCost: lab };
        n++;
      });
    });
    if (!n) return 0;
    const p = cc.recordJobItems(entries);
    if (p && typeof p.then === 'function') {
      p.then(function (wrote) {
        if (wrote) console.info('[JobTemplates] adopted ' + n + ' legacy forked-template costs into this company\'s cost book');
      }, function () { /* refused writes are expected for a rep */ });
    }
    return n;
  }

  // ═════════════════════════════════════════════════════════
  // Cloud hydration — Firestore-first sync for custom templates.
  // ═════════════════════════════════════════════════════════

  function tplTime(t) {
    const v = t && t.updatedAt;
    if (!v) return 0;
    const ms = Date.parse(v);
    return isFinite(ms) ? ms : 0;
  }

  // Deleted, and not saved again since. A later save merges over the marker
  // with a newer updatedAt, which brings the template back on purpose.
  function isGone(t) {
    const d = t && t.deletedAt ? Date.parse(t.deletedAt) : NaN;
    return isFinite(d) && !(tplTime(t) > d);
  }

  /**
   * hydrateFromCloud() — pull users/{uid}/jobTemplates ONCE at init (no
   * listeners) and merge into local storage:
   *   - custom templates: last-write-wins by updatedAt (ISO). Cloud must be
   *     STRICTLY newer to replace local; ties keep local (they're the same
   *     write echoed back). Cloud-only docs land locally (new device);
   *     local-side winners (offline edits / never-mirrored customs) are
   *     mirrored back up. A { deletedAt } doc (remove()) drops the local copy
   *     unless that was saved later. Write-through stays on saveCustom/remove.
   *   - the _usage doc id is NEVER a template: it routes into the usage
   *     map with per-entry LWW by .last, and mirrors back up only when the
   *     local side had newer entries.
   *   - offline / logged out / SDK not ready: resolves false, local state
   *     untouched.
   * Custom-item JT codes re-register after the merge so estimates saved on
   * ANOTHER device resolve their 'JT *' rows in this session.
   * Returns Promise<boolean> (true = a cloud merge ran).
   */
  function hydrateFromCloud() {
    if (!window._db || !window._user || !window._user.uid) return Promise.resolve(false);
    if (typeof window.getDocs !== 'function' || typeof window.collection !== 'function') {
      return Promise.resolve(false);
    }
    let pull;
    try {
      pull = window.getDocs(window.collection(window._db, 'users', window._user.uid, 'jobTemplates'));
    } catch (e) {
      console.error('[JobTemplates] cloud hydrate failed:', e);
      return Promise.resolve(false);
    }
    return Promise.resolve(pull).then(snap => {
      const cloudTpls = [];
      let cloudUsage = null;
      const eachDoc = (d) => {
        if (!d) return;
        let data = null;
        try { data = typeof d.data === 'function' ? d.data() : null; } catch (e) { data = null; }
        if (!data || typeof data !== 'object') return;
        if (d.id === USAGE_DOC_ID) {
          // Usage rollup doc — route to the usage map, never the template list.
          cloudUsage = (data.usage && typeof data.usage === 'object') ? data.usage : {};
          return;
        }
        if (!data.id) data.id = d.id;
        cloudTpls.push(data);
      };
      if (snap && typeof snap.forEach === 'function') snap.forEach(eachDoc);
      else if (snap && Array.isArray(snap.docs)) snap.docs.forEach(eachDoc);

      // ── Custom templates: LWW by updatedAt ──
      const locals = loadCustoms();
      // Snapshot what this device already showed, so the repaint below only
      // fires when the pull actually changed something (2026-10-06: an
      // unconditional repaint rebuilt the open picker ~0.5 s after it opened
      // and threw a rep who had already scrolled back to the top).
      const tplsBefore = JSON.stringify(locals);
      let usageChanged = false;
      const byId = {};
      const order = [];
      locals.forEach(t => {
        if (t && t.id) { byId[t.id] = { tpl: t, src: 'local' }; order.push(t.id); }
      });
      const cloudTime = {};
      cloudTpls.forEach(t => {
        if (!t || !t.id) return;
        const cur = byId[t.id];
        if (isGone(t)) {
          // Deleted on another device: drop this one's copy unless it was saved later.
          cloudTime[t.id] = Date.parse(t.deletedAt);
          if (cur && tplTime(cur.tpl) <= cloudTime[t.id]) delete byId[t.id];
          return;
        }
        cloudTime[t.id] = tplTime(t);
        if (!cur) { byId[t.id] = { tpl: t, src: 'cloud' }; order.push(t.id); return; }
        if (tplTime(t) > tplTime(cur.tpl)) byId[t.id] = { tpl: t, src: 'cloud' };
      });
      const merged = order.filter(id => byId[id]).map(id => byId[id].tpl);
      // Local winners the cloud is missing (or holds stale) — push back up.
      const toUpload = merged.filter(t => byId[t.id].src === 'local'
        && (cloudTime[t.id] === undefined || tplTime(t) > cloudTime[t.id]));

      // Persist the merged view locally WITHOUT persistCustoms (its blanket
      // mirror would rewrite every cloud doc on every boot) …
      const ls = storage();
      if (ls) {
        try { ls.setItem(STORAGE_KEY, JSON.stringify({ _v: DATA_VERSION, items: merged })); }
        catch (e) { console.error('[JobTemplates] hydrate save error:', e); }
      }
      // … then mirror ONLY the local-side winners.
      if (toUpload.length) mirrorToFirestore(toUpload);

      // ── Usage map: per-entry LWW by .last ──
      if (cloudUsage) {
        const localUsage = loadUsage();
        const mergedUsage = {};
        let localNewer = false;
        const keys = {};
        Object.keys(localUsage).forEach(k => { keys[k] = 1; });
        Object.keys(cloudUsage).forEach(k => { keys[k] = 1; });
        Object.keys(keys).forEach(k => {
          const l = localUsage[k], c = cloudUsage[k];
          const lLast = l && isFinite(Number(l.last)) ? Number(l.last) : 0;
          const cLast = c && isFinite(Number(c.last)) ? Number(c.last) : 0;
          const win = (lLast >= cLast) ? (l || c) : c;
          if (!win) return;
          mergedUsage[k] = {
            n: isFinite(Number(win.n)) && Number(win.n) > 0 ? Number(win.n) : 0,
            last: isFinite(Number(win.last)) ? Number(win.last) : null
          };
          if (l && (lLast > cLast || !c)) localNewer = true;
          if (!l || win !== l || Number(l.n) !== mergedUsage[k].n) usageChanged = true;
        });
        if (ls) {
          try { ls.setItem(USAGE_KEY, JSON.stringify(mergedUsage)); }
          catch (e) { /* usage save is best-effort */ }
        }
        if (localNewer) mirrorUsage(mergedUsage);
      }

      // Re-bridge JT codes for every (possibly just-pulled) custom item so
      // saved estimates from other devices resolve on reopen HERE.
      registerAllCustomItems();
      // Repaint the library if the UI is live (guarded — the engine may
      // load standalone; reRender only repaints hosts that exist). Only when
      // the pull changed the templates or the usage overlay, and flagged
      // `background` so an open Configure/Preview screen is left alone.
      const changed = usageChanged || JSON.stringify(merged) !== tplsBefore;
      if (changed && window.JobTemplatesUI && typeof window.JobTemplatesUI.reRender === 'function') {
        try { window.JobTemplatesUI.reRender({ background: true }); } catch (e) { /* UI's problem */ }
      }
      return true;
    }).catch(e => {
      // Offline / rules denial / transient — keep local state untouched.
      console.error('[JobTemplates] cloud hydrate failed:', e);
      return false;
    });
  }

  // ═════════════════════════════════════════════════════════
  // Selection → resolved estimate
  // ═════════════════════════════════════════════════════════

  // Accepts 'jt_id', {templateId}, or arrays of either.
  function normalizeSelection(selection) {
    const arr = Array.isArray(selection) ? selection : (selection ? [selection] : []);
    return arr.map(s => (typeof s === 'string' ? { templateId: s } : s)).filter(s => s && s.templateId);
  }

  // Repairs sold at one price for the whole job (repair-prices.js), worked out over
  // everything picked before any line is made. null with the switch off.
  function repairPlan(picks, opts) {
    const R = window.NBDRepairPrices, X = window.NBD_XACT_CATALOG;
    if (!R || !R.on()) return null;
    const m = opts.measurements || {}, tpl = id => (opts.draftTemplate && opts.draftTemplate.id === id ? opts.draftTemplate : get(id));
    return R.plan(picks, {
      cash: (opts.jobMode || 'cash') === 'cash', stories: Number(m.stories) || 1, tpl, price: t => jobPrice(t), more: t => jobPrice(t, R.MORE), step: Number(shopLineItemSettings().roundTo) || 25, packaged: perSqPriced,
      choice: (p, i) => itemChoice(p.itemChoices, i),
      included: (t, i, ch) => lineIncluded(t, t.items[i], ch),
      starts: (t, i) => startsIncluded(t, t.items[i]),
      qty: (t, i, ch) => {
        const it = t.items[i];
        if (ch && ch.qty != null) return Number(ch.qty);
        const q = measuredQty(it, t.measurements, opts);
        return q != null ? q : retailOrNull(it.custom ? it.custom.qty : it.qty);
      },
      code: (t, p, i, ch) => quotedCode(t, p, t.items[i], ch, opts),
      name: code => ((X && X.find && X.find(code)) || {}).name || code,
      once: code => !!SINGLETON_CODES[code]
    });
  }

  // ─── A low-slope roof priced like the paper form (Joe, 2026-12-31) ───
  // companyProfile.pricing.lowSlopeAllIn, off until a company ticks it. For a NEW
  // two-ply low-slope roof on a cash job:
  //   - the membrane's price covers taking off the old roof. The tear-off line stays,
  //     says it is included and costs nothing, unless somebody typed a price on it
  //   - the membrane is billed up to the next whole square (line.wholeSq, rounded in
  //     estimate-logic-engine.js), and the total is not rounded
  //   - the dumpster and the delivery are one line, at the two fees a shingle package
  //     charges for them. Only when nothing else on the quote brings a dumpster or a
  //     delivery, and nobody typed a price or a count on those lines
  //   - beside a shingle package there is one dumpster: the package's fee pays for it,
  //     so this job adds none (it charged a second). The delivery was already once
  //   - each line is charged at the company's own price for it once one is typed
  //     (companyProfile.pricing.lowSlopePrices), else at its catalog price. The cleanup
  //     price is the final cleanup and the nail sweep together
  // A saved estimate keeps the price it was saved at.
  const LOW_SLOPE_ROOF = 'RFG MOD-BIT', LOW_SLOPE_TEAROFF = 'Tear off existing low-slope roofing', HAUL = 'JT HAUL';
  const isHaul = code => code === 'MAT DEL' || (window.EstimateLogic.DUMPSTERS || []).indexOf(code) !== -1;
  const LOW_SLOPE_PRICES = { 'RFG MOD-BIT': 'sq', 'RFG DRPE-AL': 'edgeLf', 'RFG PIPE-STD': 'boot', 'LAB MOB': 'setup' };
  const lowSlopeOn = opts => { const pr = (window._companyProfile && window._companyProfile.pricing) || {}; return pr.lowSlopeAllIn === true && (opts.jobMode || 'cash') === 'cash' ? pr : null; };
  function lowSlopeAllIn(sel, opts) {
    const pr = lowSlopeOn(opts);
    if (!pr) return sel;
    const own = k => { const v = (pr.lowSlopePrices || {})[k]; return v != null && v !== '' && Number(v) > 0 && Number.isFinite(Number(v)) ? Number(v) : null; };
    const rows = sel.map(e => {
      const tpl = (opts.draftTemplate && opts.draftTemplate.id === e.templateId ? opts.draftTemplate : get(e.templateId)) || { items: [] };
      return (tpl.items || []).map((it, i) => {
        const c = itemChoice(e.itemChoices, i);
        return { i, c, pkg: perSqPriced(tpl), name: it && it.custom && it.custom.name, on: !!it && lineIncluded(tpl, it, c), code: it && it.code && pickBrandCode(it, c), priced: !!c && (c.unitPriceOverride != null || c.flatPrice != null) };
      });
    });
    return sel.map((e, n) => {
      const mine = rows[n], roof = mine.find(r => r.on && r.code === LOW_SLOPE_ROOF), off = mine.find(r => r.name === LOW_SLOPE_TEAROFF);
      if (!roof || !off) return e;
      const to = Object.assign({}, e.itemChoices), put = (r, x) => { to[r.i] = Object.assign({}, r.c, x); };
      put(roof, { wholeSq: true });
      if (off.on && !off.priced) put(off, { flatPrice: 0, says: ', included with the new roof' });
      mine.filter(r => r.on && !r.priced && own(LOW_SLOPE_PRICES[r.code]) !== null).forEach(r => put(r, Object.assign({ flatPrice: own(LOW_SLOPE_PRICES[r.code]) }, r === roof ? { wholeSq: true } : {})));
      const clean = mine.filter(r => r.on && (r.code === 'LAB DEMOB' || r.code === 'LAB CLN-M'));
      if (own('cleanup') !== null && !clean.some(r => r.priced)) clean.forEach((r, k) => put(r, { flatPrice: k ? 0 : own('cleanup') }));
      const haul = mine.filter(r => r.on && isHaul(r.code)), by = haul.find(r => r.code === 'MAT DEL');
      if (perSqEngine() && !haul.some(r => r.priced || (r.c && r.c.qty != null))) {
        if (rows.some(o => o.some(r => r.pkg))) haul.filter(r => r !== by).forEach(r => put(r, { haul: 'package' }));
        else if (by && haul.length > 1 && !rows.some((o, k) => k !== n && o.some(r => r.on && isHaul(r.code)))) haul.forEach(r => put(r, { haul: 'one' }));
      }
      return Object.assign({}, e, { itemChoices: to });
    });
  }
  // The one dumpster and delivery line: the company's two fees, and what the two cost it.
  function haulLine(m, squares) {
    // rawSqft 0: the squares billed are the low-slope lines' own, passed as otherSq.
    const X = window.NBD_XACT_CATALOG, fees = perSqEngine().calculatePerSq({ tier: 'better', mode: 'cash', noPermit: true, rawSqft: 0, otherSq: squares, tearOffLayers: m.tearOffLayers }).addOns;
    const cost = k => [window.EstimateLogic.dumpsterCode(m), 'MAT DEL'].reduce((s, c) => s + (Number((X.find(c) || {})[k]) || 0), 0);
    return { code: HAUL, name: 'Dumpster and delivery', desc: 'Dumpster on site, hauled away, and delivery of the materials.', category: 'disposal', unit: 'JOB', qtyOverride: 1,
      materialCost: cost('materialCost'), laborCost: cost('laborCost'), costUnset: false, fixedRetail: Math.round((fees.dumpFee + fees.matDelivery) * 100) / 100, tier: 'any', source: 'job-template', tags: [] };
  }

  // ─── Two roofs NBD Pro does not price (Joe, 2026-12-31: "stop, and I price it myself") ───
  //   house  a roof that would be under the small-roof minimum with the flat dumpster and
  //          delivery fees, on a job over 25 squares in all (house, garage, low-slope)
  //   low    a low-slope roof with no shingle roof, under that same minimum before tax
  // The quote cannot be previewed, saved or sent (ratesStop below) until an owner or admin
  // types a price for it. opts.ownPrice { key, amount } is that price, before tax; the key
  // is the size it was typed for, so another size or package asks again. NBD's own rule.
  const OWN_HOUSE = 'This quote is stopped: a roof under your small-roof minimum, on a job over 25 squares, gets your own price. Type it in Job Templates.';
  const OWN_LOW = 'This quote is stopped: a low-slope roof on its own, under your small-roof minimum, gets your own price. Type it in Job Templates.';
  function smallRoofAmount() {
    const eng = perSqEngine(), pr = (window._companyProfile && window._companyProfile.pricing) || {};
    if (window.NBDTenantRules && window.NBDTenantRules.isPlatformTenant() === false) return null;
    const m = eng && eng.smallRoofMinimumOf ? eng.smallRoofMinimumOf(pr.smallRoofMinimum) : null;
    return m ? m.amount : null;
  }
  function mayPrice() { const F = window.NBDMarginFloor; return !!F && F.canFinalizeUnder(F.callerRole()); }
  function ownPriceFor(kind, key, opts) {
    const o = opts.ownPrice || {}, n = Number(o.amount);
    return { kind, key, amount: o.key === key && Number.isFinite(n) && n > 0 && mayPrice() ? Math.round(n * 100) / 100 : null };
  }

  // The low-slope squares on a quote, as billed (lowSlopeAllIn's whole squares).
  function lowSlopeSq(lines, m) {
    return (lines || []).filter(l => l && l.wholeSq === true).reduce((s, l) => s + (Number(window.EstimateLogic.resolveLineItem(l, m).quantity) || 0), 0);
  }

  // ─── Tier + workmanship warranty (2026-09-25) ───────────────────────
  // Good/Better/Best priced nothing on any template: tier reaches price only
  // through EstimateLogic.resolveMaterial(materialId, tier), and no template
  // line carries a materialId, so all 107 resolve to identical totals at every
  // tier (tests/job-template-honest-paperwork.test.js re-measures this). The
  // row still defaulted to 'better' and the paperwork printed that as
  // "Preferred" + a lifetime workmanship warranty. The row now shows only for
  // a template that says `tierPriced: true` — METADATA, never inferred from
  // the price band, which is blank for every template a tenant has not costed.
  // The tier path itself stays intact for the roofing ladder that will set it.
  function tiersApply(selection) {
    return normalizeSelection(selection).some(s => {
      const t = get(s.templateId);
      return !!(t && t.tierPriced === true);
    });
  }

  // A template's workmanship warranty kind. Defaults declare one explicitly.
  // A custom saved before the field existed (an edited default keeps the
  // default's id; a Duplicate records basedOn) inherits its default's kind.
  // A from-scratch custom with neither gets the cautious reading of its own
  // jobType: installs 2 yr, everything else no warranty unless the rep ticks
  // the repair box — never lifetime unless it is a roof replacement.
  // A custom edited or Duplicated from the siding-replacement default before
  // 2026-10-15 carries that default's old 'install_default' copy; the build
  // screen never let a rep choose a kind, so it follows the default to
  // 'siding' (by package). Only new estimates read this — saved ones keep the
  // warrantyKind they saved.
  function warrantyKindOf(tpl) {
    if (!tpl) return null;
    const baseId = tpl.basedOn || tpl.id;
    const base = defaults().find(d => d && d.id === baseId);
    if (tpl.warrantyKind === 'install_default' && base && base.warrantyKind === 'siding') return 'siding';
    if (WARRANTY_KINDS.indexOf(tpl.warrantyKind) !== -1) return tpl.warrantyKind;
    if (base && WARRANTY_KINDS.indexOf(base.warrantyKind) !== -1) return base.warrantyKind;
    if (tpl.category === 'roof_replacement') return 'roof';
    if (tpl.jobType === 'inspection') return 'none';
    if (tpl.jobType === 'install' || tpl.jobType === 'replacement') return 'install_default';
    return 'repair';
  }

  // The estimate-level warranty for a set of templates. Any roofing template
  // makes the whole estimate 'roof' (its wording is the unchanged roofing
  // wording); otherwise one shared kind, or 'mixed' with the per-template parts
  // NBDCustomerEstimateRows.estimateWarranty() names in the sentence.
  // lowSlope: ids of the templates priced by lowSlopeAllIn. That section has its own
  // years (Joe, 2026-12-31), not the shingle package's.
  function selectionWarranty(tpls, lowSlope) {
    const parts = tpls.map(t => ({ name: String(t.name || ''), kind: lowSlope && lowSlope.indexOf(t.id) !== -1 ? 'low_slope' : warrantyKindOf(t) }));
    let kind = null;
    if (parts.some(p => p.kind === 'roof')) kind = 'roof';
    else if (parts.length) kind = parts.every(p => p.kind === parts[0].kind) ? parts[0].kind : 'mixed';
    return { kind, parts };
  }

  function itemChoice(choices, index) {
    if (!choices) return null;
    return choices[index] != null ? choices[index] : (choices[String(index)] || null);
  }

  // Validate a brand pick against the item's declared alternatives; an
  // arbitrary code here would bypass the catalog-codes CI validation.
  // roof-systems.js adds two rules: a pick of the same kind of part from the
  // roof lineup is valid (the GAF / TAMKO buttons), and a default line this
  // company does not sell falls to the first option it does.
  function pickBrandCode(item, choice) {
    const opts = item.brandOptions || [];
    const rs = window.NBDRoofSystems;
    const picked = choice && choice.brandCode;
    if (picked && picked !== item.code) {
      if (opts.some(o => o && o.code === picked)) return picked;
      if (rs && rs.slotOf(item.code) && rs.slotOf(item.code) === rs.slotOf(picked)) return picked;
    }
    if (rs && !rs.offered(item.code)) {
      const sold = opts.find(o => o && rs.offered(o.code));
      if (sold) return sold.code;
    }
    return item.code;
  }

  // The code one template line is quoted as: the rep's pick, the typed tear-off layers, then
  // roof-systems.js's rule for a roof that is not GAF's. The preview, the saved quote and the V2 insert all ask here, so they agree.
  function quotedCode(tpl, entry, item, choice, opts) {
    const layers = Math.max(Number((opts.measurements || {}).tearOffLayers) || 1, Number((tpl.measurements || {}).tearOffLayers) || 1);
    const code = window.EstimateLogic.tearOffCode(pickBrandCode(item, choice), layers);
    const rs = window.NBDRoofSystems;
    // A cash package carries the line at $0. Everywhere else its cost is billed.
    if (code !== 'LAB JSP-SYS' || !rs || ((opts.jobMode || 'cash') === 'cash' && perSqPriced(tpl))) return code;
    const roof = tpl.items.map((it, i) => ({ it, c: itemChoice(entry.itemChoices, i) }))
      .filter(x => x.it && x.it.code && lineIncluded(tpl, x.it, x.c)).map(x => ({ code: pickBrandCode(x.it, x.c) }));
    return rs.insuranceLineCode(code, roof, tpl.tierPriced === true ? opts.tier : null);
  }

  /**
   * resolveSelection(selection, opts) — canonical UI↔engine contract:
   *   selection: [{ templateId, itemChoices?: { <itemIndex>: {
   *     include: boolean,              // default true; a line with no choice at all starts as startsIncluded()
   *     qty: number|null,              // fixed-qty override (0 is valid and honored)
   *     brandCode: string|null,        // the PICKED brandOptions code
   *     unitPriceOverride: number|null // rep-typed CUSTOMER retail $/unit
   *   } } }]
   *   opts: { tier, jobMode, measurements, measTyped, county }
   *   measTyped: the measurements the rep typed (measuredQty above).
   *
   * Measurements context = DEFAULT_MEASUREMENTS ← each selected template's
   * (possibly partial) measurements, in selection order ← opts.measurements
   * LAST (user always wins).
   * Singleton overhead codes merge to ONE line whose fixed qty is the MAX
   * across occurrences (formula-driven occurrence counts as qty 1).
   * unitPriceOverride: the typed value IS the customer's per-unit retail
   * (pre-OH&P, same plane as every other line's retailPerUnit) — the line
   * resolves with materialCost=0, laborCost=<typed> since labor passes
   * through markup untouched, so retailPerUnit === typed exactly; OH&P/tax
   * still apply on top. Cost-split on such a line reads cost==retail
   * (rep-negotiated) by design. Pushes 'Priced manually: <name>'.
   * county → engine tax map; defaults '' — neutral "Other / My county"
   * (estimate-v2-ui parity; EstimateLogic fails safe at the 7% fallback).
   * opts.tier is honored only when a selected template is tierPriced.
   * Returns {lines, totals, measurements, minJobCharge, county,
   *          sourceTemplates, warnings, tierApplies, warrantyKind,
   *          warrantyParts, printed}. printed: templateId → {name,
   *          description} where a measured size replaced the template's own.
   */
  // estimate-builder-v2.js lineItemSettings: { materialMarkupPct, overheadPct,
  // profitPct, roundTo }, real numbers only. {} when that file is not loaded
  // (the engine's own defaults then apply, as before).
  function shopLineItemSettings() {
    try {
      const B = window.EstimateBuilderV2;
      if (B && typeof B.lineItemSettings === 'function') return B.lineItemSettings() || {};
    } catch (_) { /* settings are optional */ }
    return {};
  }

  // The line that tells the rep why a template now quotes differently: its
  // estimate prices on rates other than the 25 / 10 / 10 Job Templates always
  // used before 2026-11-17. Pure: resolveSelection reports it on the result
  // (res.ratesNote) and never touches storage, so the gallery's background
  // price bands cannot use it up. takeRatesNote(res) is the once-per-device
  // read for the screen that SHOWS it (the template preview).
  const RATES_NOTE_KEY = 'nbd_jt_settings_rates_note_v1';
  function settingsRatesNote(s) {
    const pct = (v) => Math.round(Number(v) * 1000) / 10;
    const markup = s.materialMarkupPct != null ? s.materialMarkupPct : 0.25;
    const overhead = s.overheadPct != null ? s.overheadPct : 0.10;
    const profit = s.profitPct != null ? s.profitPct : 0.10;
    if (pct(markup) === 25 && pct(overhead) === 10 && pct(profit) === 10) return null;
    return 'Now using your Settings rates: material markup ' + pct(markup) + '%, overhead ' + pct(overhead)
      + '%, profit ' + pct(profit) + '% (templates used 25 / 10 / 10 before).';
  }
  function takeRatesNote(res) {
    const note = res && typeof res.ratesNote === 'string' ? res.ratesNote : null;
    if (!note) return null;
    try {
      if (typeof localStorage === 'undefined' || localStorage.getItem(RATES_NOTE_KEY)) return null;
      localStorage.setItem(RATES_NOTE_KEY, '1');
    } catch (_) { return null; }
    return note;
  }

  // ─── Crew day-rate floor (Joe 2026-12-19) ─────────────────────────────
  // A template job must clear the company's margin floor against at least
  // what the crew costs to send out: one person on solo repairs, two people
  // on installs and replacements, for the days the job takes. The day rates
  // are the COMPANY's, in its private cost book (catalogCosts/{companyId}
  // .crewDayRates: one / two per full day, oneShort / twoShort for a short or
  // half day). No rate lives in this file, and with none set the check is off.
  const SOLO_JOB_TYPES = { repair: 1, maintenance: 1, inspection: 1, emergency: 1 };
  function crewSizeOf(tpl) {
    if (!tpl) return 1;
    if (tpl.crew === 1 || tpl.crew === 2) return tpl.crew;
    return SOLO_JOB_TYPES[tpl.jobType] ? 1 : 2;
  }
  // { days, short }: the upper end of the template's duration. Up to 4 hours
  // (or "Half day") is a short day; a longer job counts whole days.
  function crewDaysOf(tpl) {
    if (tpl && Number(tpl.crewDays) > 0) return { days: Number(tpl.crewDays), short: tpl.crewShort === true };
    const h = String((tpl && tpl.durationHint) || '').toLowerCase();
    if (/half\s*day/.test(h)) return { days: 1, short: true };
    const m = /(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(day|days|hour|hours|hr|hrs)\b/.exec(h);
    if (!m) return { days: 1, short: false };
    const top = Number(m[2] || m[1]);
    if (/^d/.test(m[3])) return { days: Math.max(1, Math.ceil(top)), short: false };
    return top <= 4 ? { days: 1, short: true } : { days: 1, short: false };
  }
  function crewRates() {
    const C = (typeof window !== 'undefined') && window.NBDCatalogCosts;
    try { return (C && typeof C.crewDayRates === 'function') ? C.crewDayRates() : null; } catch (_) { return null; }
  }
  /**
   * dayRateFloor(resolved, templates?) → { on, crew, days, short, crewCostCents,
   * costCents, floorPct, preTaxCents, neededPreTaxCents, below }. `on` is false
   * when the company set no day rate for that crew size. Cash jobs only (an
   * insurance scope is the carrier's). Cost = materials + the larger of the
   * line labor and the crew's day cost. Never changes a price.
   */
  function dayRateFloor(resolved, tplsIn) {
    const off = { on: false, below: false };
    const t = resolved && resolved.totals;
    if (!t || (t.mode && t.mode !== 'cash')) return off;
    const rates = crewRates();
    if (!rates) return off;
    // A full gutter job is hung by a hired crew at its own rate, already in the line
    // costs: no crew of the company's goes out for it (J-133).
    const hired = resolved.gutterSubPlus || { templates: [], costCents: 0 };
    const tpls = (Array.isArray(tplsIn) ? tplsIn : ((resolved.sourceTemplates || []).map(get).filter(Boolean)))
      .filter(tp => hired.templates.indexOf(tp.id) === -1);
    if (!tpls.length) return off;
    let crew = 1, days = 0, short = true;
    tpls.forEach(tp => {
      crew = Math.max(crew, crewSizeOf(tp));
      const d = crewDaysOf(tp);
      if (d.days > days) days = d.days;
      if (!d.short) short = false;
    });
    const full = crew === 2 ? rates.two : rates.one;
    const shortRate = crew === 2 ? rates.twoShort : rates.oneShort;
    const perDay = short ? (shortRate != null ? shortRate : full) : full;
    if (!(Number(perDay) > 0)) return off;
    const crewCostCents = Math.round(Number(perDay) * 100) * days;
    // internal.materialCost is what the company pays; materialCost is what the price is built on.
    const paid = t.internal && t.internal.materialCost != null ? t.internal.materialCost : t.materialCost;
    const matCents = Math.max(0, Math.round(Number(paid || 0) * 100));
    const labCents = Math.max(0, Math.round(Number(t.laborCost || 0) * 100) - hired.costCents);
    const costCents = matCents + hired.costCents + Math.max(labCents, crewCostCents);
    const MF = (typeof window !== 'undefined') && window.NBDMarginFloor;
    let floorPct = null;
    try { const st = MF && typeof MF.settingsNow === 'function' ? MF.settingsNow() : null; if (st && st.on) floorPct = st.floorPct; } catch (_) { floorPct = null; }
    if (floorPct == null) floorPct = 50; // Joe 2026-12-19: 50% gross margin until the company sets its own floor
    const preTaxCents = Math.round((Number(t.total || 0) - Number(t.tax || 0)) * 100);
    const tenths = Math.round(floorPct * 10);
    const neededPreTaxCents = Math.ceil((costCents * 1000) / (1000 - tenths));
    return { on: true, crew, days, short, crewCostCents, costCents, floorPct, preTaxCents, neededPreTaxCents,
      below: preTaxCents < neededPreTaxCents };
  }

  // ─── Full-roof templates on the tier rates (Joe 2026-12-19) ──────────
  // A template that says `pricing: 'tierRates'` (the ten jt_fr_* roof
  // replacements) is priced the way the V2 per-square builder prices a roof:
  // billed squares x the company's tier rate (estimate-config TIER_RATES,
  // overridden by companyProfile.pricing.tierRates) plus the per-square
  // add-ons, through EstimateBuilderV2.calculatePerSq, not the old line-item
  // markup ladder. Its scope lines stay on the estimate as the scope of work,
  // INCLUDED in that package price (fixedRetail 0: no customer price of their
  // own, their cost still counts toward the margin). Cash jobs only: an
  // insurance scope keeps its itemized line prices. No price lives here.
  function perSqPriced(tpl) { return !!(tpl && tpl.pricing === 'tierRates'); }
  function perSqEngine() {
    const B = (typeof window !== 'undefined') && window.EstimateBuilderV2;
    return (B && typeof B.calculatePerSq === 'function') ? B : null;
  }
  const PKG_TIER_LABEL = { economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' };
  function tierLabelOf(tier) {
    const C = (typeof window !== 'undefined') && window.NBD_ESTIMATE_CONFIG;
    try { if (C && typeof C.tierLabel === 'function') { const l = C.tierLabel(tier); if (l) return l; } } catch (_) { /* fall through */ }
    return PKG_TIER_LABEL[tier] || tier;
  }
  const NONE = 0;
  // perSq.garage marks a garage billed beside its house: its own line, its own size.
  function packageLine(perSq, tier) {
    const sq = Math.round(Number(perSq.sq) * 100) / 100;
    const squares = sq + (sq === 1 ? ' roofing square' : ' roofing squares');
    const garage = perSq.garage === true;
    const own = Math.round(Number(perSq.measuredSq) * 100) / 100;
    const up = perSq.wholeSq && own !== sq ? ', rounded up from ' + own + ' including waste' : '';
    return {
      code: 'JT PKG-' + String(tier).toUpperCase() + (garage ? '-GARAGE' : ''),
      // A house billed at the company's minimum says both sizes on this line (Lincoln,
      // 2026-12-27): the saved row, the PDF, the portal and the contract print the name.
      name: tierLabelOf(tier) + ' roof system' + (perSq.minSqApplied || garage
        ? ' — ' + (garage ? 'Garage roof. ' : '') + 'Roof size used for this estimate: ' + Math.round(perSq.rawSqft).toLocaleString('en-US') + ' square feet before waste. ' +
          (garage ? 'Priced at this garage\'s own size: ' : 'Minimum pricing applies: priced at ') + squares + up + '. One roofing square = 100 square feet.'
        : ' (' + sq + ' SQ' + up + ')'),
      desc: 'Complete ' + (garage ? 'garage ' : '') + 'roof replacement at the ' + tierLabelOf(tier) + ' package rate, including the scope listed below.',
      category: 'roofing', unit: 'JOB', qtyOverride: 1,
      // No cost of its own: the scope lines it includes carry the cost.
      materialCost: NONE, laborCost: NONE, costUnset: false,
      // The package's whole customer price before tax: squares x tier rate plus
      // the per-square add-ons (and the company's small-roof minimum).
      fixedRetail: Math.round(Number(perSq.subtotal) * 100) / 100,
      tier: 'any', source: 'job-template-package', tags: ['roof-package']
    };
  }

  // choice.flatPrice (quick proposal, 2026-12-26): the company's own all-in price
  // per unit for this line. 0 = covered by another line's price, printed
  // "Included" like a roof package's scope. The line keeps its cost.
  function flatPrice(line, choice) {
    const v = choice ? retailOrNull(choice.flatPrice) : null;
    if (v == null) return;
    line.fixedRetail = v;
    line.costUnset = false;
    if (choice.inRepair) line.inRepair = choice.inRepair;
    if (choice.says) line.name += choice.says;
    if (v === 0) line.tags = (Array.isArray(line.tags) ? line.tags : []).concat('in-roof-package');
  }

  // Billed at its own size, with no house minimum, only when every roof priced per
  // square on the quote is a garage or shed. A garage beside a house does not take
  // the minimum off the house (Joe, 2026-12-27).
  function onlySmallBuildings(tpls) {
    const roofs = (tpls || []).filter(t => t && perSqPriced(t));
    return roofs.length > 0 && roofs.every(t => t.smallBuilding === true);
  }

  // ─── A garage roof beside the house (Joe 2026-12-27) ─────────────────
  // One set of measurements used to size both, so the garage's own roof was in no
  // price. With a house and a garage picked together the garage has its own size
  // box (measurements.garageSqft, before waste) and pitch, its own package line, and
  // its own material quantities. The permit, dumpster, delivery and any job
  // minimum are the job's, and stay on the house.
  function isGarage(tpl) { return perSqPriced(tpl) && tpl.smallBuilding === true; }
  function garageBesideHouse(tpls) {
    const roofs = (tpls || []).filter(perSqPriced);
    return roofs.some(isGarage) && !roofs.every(isGarage);
  }
  // The garage's own measurements, or null when its size was not typed. Its edges
  // start from the template's garage, scaled to this one.
  function garageMeasurements(tpl, m) {
    const sqft = Number(m && m.garageSqft);
    if (!(Number.isFinite(sqft) && sqft > 0)) return null;
    const own = Object.assign({}, DEFAULT_MEASUREMENTS, tpl.measurements || {});
    const k = Math.sqrt(sqft / (Number(own.rawSqft) || sqft));
    const pitch = Number(m.garagePitch) >= 0 && m.garagePitch !== '' && m.garagePitch != null ? Number(m.garagePitch) : 6;
    const eng = perSqEngine();
    const pitchWaste = eng ? eng.wasteFactorForPitch(pitch / 12) : 1.15;
    // The garage's own waste percent, when one was typed (2026-12-29). Never below
    // the pitch's own, the same rule as the house (J-052).
    const typed = Number(m.garageWastePct), typedWaste = typed > 0 && typed <= 100 ? Math.round((100 + typed) * 100) / 10000 : 0;
    const out = Object.assign({}, own, { rawSqft: sqft, pitch: pitch, stories: 1, cutUpRoof: false,
      waste: typedWaste > pitchWaste ? typedWaste : pitchWaste, tearOffLayers: Number(m.tearOffLayers) || 1 });
    if (typedWaste > pitchWaste) out.wasteTyped = true;
    else if (typedWaste && typedWaste < pitchWaste) out.wasteLow = typed;
    ['ridgeLf', 'eaveLf', 'rakeLf', 'hipLf', 'valleyLf', 'wallLf'].forEach(x => { out[x] = Math.round((Number(own[x]) || 0) * k); });
    return out;
  }
  // A garage line's quantity at the garage's own size (null: no formula, one each).
  function garageQty(item, base, gm, items) {
    const EL = window.EstimateLogic;
    if (item.custom || !EL || typeof EL.calcQuantity !== 'function') return null;
    const ctx = EL.buildContext(gm);
    // No underlayment under this garage's own ice & water either.
    ctx.undlSq = Math.max(0, ctx.sq - EL.iceUnderSq(items, ctx, (l) => EL.calcQuantity(EL.inferQtyFormula(l, ctx.qtyRules), ctx)));
    const q = EL.calcQuantity(base.qtyFormula || EL.inferQtyFormula(base, ctx.qtyRules), ctx);
    return (isFinite(q) && q >= 0) ? Math.round(q * 100) / 100 : null;
  }

  // ─── New gutters at the company's own prices (Joe 2026-12-27) ────────
  // A template that says `pricing: 'gutterRates'` (the full gutter job, with and
  // without guards) is priced from the same Settings prices as every other gutter
  // quote: feet x the per-foot price, plus each downspout, plus the company's
  // guard price. The visit, hangers, corners and haul-away are inside the
  // per-foot price. Only once a company set both its gutter price and its
  // downspout price; else, and on an insurance job or steel or copper gutter,
  // the lines keep their own prices, as before. No price lives here.
  const PLAIN_GUTTER = 'GTR 5K-AL';
  function gutterRates(tpl, choices, stories) {
    if (!tpl || tpl.pricing !== 'gutterRates') return null;
    const cp = (typeof window !== 'undefined' && window._companyProfile && window._companyProfile.pricing) || {};
    const p = cp.addonPrices || {}, B = window.EstimateBuilderV2;
    if (!(Number(p.guttersLf) > 0) || !(Number(p.downspoutEach) > 0) || !B || typeof B.gutterRateFor !== 'function') return null;
    const run = (tpl.items || []).findIndex(i => i && i.code === PLAIN_GUTTER);
    if (run === -1 || pickBrandCode(tpl.items[run], itemChoice(choices, run)) !== PLAIN_GUTTER) return null;
    const mesh = (cp.upgradePrices || {}).leafblaster_pro_micromesh;
    return { foot: B.gutterRateFor(p, stories), drop: Number(p.downspoutEach),
      mesh: mesh && Number(mesh.cents) > 0 ? Number(mesh.cents) / 100 : null };
  }
  function gutterPrice(line, item, rates) {
    if (item.optional) return;                                   // an extra keeps its own price
    if (line.code === PLAIN_GUTTER) line.fixedRetail = rates.foot;
    // Sold by the downspout, listed by the foot: `drops` is how many the line's own footage makes.
    // While the gutter switch is on the build screen shows other feet: the template's own are in gspWas.
    else if (Number(item.drops) > 0 && Number(item.qty) > 0) line.fixedRetail = rates.drop * Number(item.drops) / Number(item.gspWas ? item.gspWas.qty : item.qty);
    else if (/^GTR GG-/.test(line.code)) { if (line.code === 'GTR GG-MIC' && rates.mesh != null) line.fixedRetail = rates.mesh; else return; }
    else { line.fixedRetail = 0; line.inGutterPrice = true; line.tags = (Array.isArray(line.tags) ? line.tags : []).concat('in-roof-package'); }
    line.costUnset = false;
  }

  // Full gutter jobs at the company's own all-in prices (J-133, gutter-sub-plus.js),
  // worked out over everything picked before any line is made, so the order of the
  // picks never moves the total. null with the switch off and when no such job is
  // picked. An insurance scope keeps its own lines and prices.
  function gutterPlan(sel, tplOf, opts) {
    const GSP = window.NBDGutterSubPlus;
    if (!GSP || !GSP.on()) return null;
    const up = ((window._companyProfile && window._companyProfile.pricing) || {}).upgradePrices || {}, mesh = up.leafblaster_pro_micromesh;
    return GSP.plan(sel.map(e => {
      const tpl = tplOf(e.templateId) || { items: [] };
      const choice = i => itemChoice(e.itemChoices, i);
      return { tpl, choice, included: i => i !== -1 && lineIncluded(tpl, tpl.items[i], choice(i)),
        picked: i => pickBrandCode(tpl.items[i], choice(i)), measured: i => measuredQty(tpl.items[i], tpl.measurements, opts) };
    }), { itemized: (opts.jobMode || 'cash') !== 'cash', stories: (opts.measurements || {}).stories, mesh: mesh && Number(mesh.cents) > 0 ? Number(mesh.cents) / 100 : null });
  }
  // A line the plan priced or could not price. false = leave the line as it is.
  function planLine(line, act) {
    if (!act || !(act.unset || act.price != null)) return false;
    if (!act.keepCost) { line.materialCost = 0; line.laborCost = act.unset ? 0 : act.cost; }
    line.costUnset = act.unset === true;
    line.fixedRetail = act.unset ? null : 0;
    if (act.unset) return true;
    line.tags = (Array.isArray(line.tags) ? line.tags : []).concat('in-roof-package');   // prints "Included"
    return true;
  }

  function resolveSelection(selection, opts) {
    const res = _resolve(selection, opts);
    if (!opts || !('addr' in opts) || opts.holdTax || !res.totals || !taxWaits(res.totals, opts)) return res;
    return resolveSelection(selection, Object.assign({}, opts, { holdTax: res.totals.taxRate }));
  }
  // Over $25,000 with no clear state, the sales tax waits for the address (deposit-rule.js taxWaits, 2026-12-31).
  // Then opts.holdTax carries the rate it would have been, and everything is priced with no tax.
  function taxWaits(t, opts) {
    const R = (typeof window !== 'undefined' && window.NBDDepositRule) || null;
    return !!(R && R.taxWaits) && R.taxWaits({ total: t.grandTotal != null ? t.grandTotal : t.total, tax: t.tax, address: (opts && opts.addr) || '', lead: _templateLead(opts) });
  }
  function _resolve(selection, opts) {
    opts = opts || {};
    const picks = normalizeSelection(selection), repairs = repairPlan(picks, opts);
    const sel = lowSlopeAllIn(repairs ? repairs.picks : picks, opts);
    const warnings = repairs ? repairs.warnings.slice() : [];
    // Custom items this tenant has no cost book entry for. Surfaced as ONE
    // warning at the end rather than N — job-templates-ui.js truncates the
    // warning list to ~3 lines, and "12 items need a cost" is the actionable
    // sentence anyway.
    const unpricedLines = [];
    const lineItems = [];
    const sourceTemplates = [];
    const usedTpls = [];
    const printed = {};
    const seenSingleton = {};   // code → { line, qty: effective fixed qty }
    const measurements = Object.assign({}, DEFAULT_MEASUREMENTS);
    let minJobCharge = null;

    const xact = window.NBD_XACT_CATALOG;
    const perSqOn = (opts.jobMode || 'cash') === 'cash' && !!perSqEngine();
    let perSqTier = null;
    // Does this job's town need a permit? (Joe, 2026-12-26) opts.permit: true = yes,
    // charge it; false = no; null = asked and not answered yet, so nothing is charged
    // and createEstimate refuses. Left out (a price range, the editor) = as before.
    const noPermit = opts.permit === false || opts.permit === null;
    let permitAsk = false, hasHaul = false;
    const lowSlope = [];   // lowSlopeAllIn: the templates it priced
    const tplOf = id => (opts.draftTemplate && opts.draftTemplate.id === id) ? opts.draftTemplate : get(id);
    // A house and a garage on one quote: is the garage's own size typed yet?
    const garageAsk = garageBesideHouse(sel.map(e => tplOf(e.templateId)).filter(Boolean));
    const garageSized = garageAsk && Number((opts.measurements || {}).garageSqft) > 0;
    let garageM = null;
    const subPlus = gutterPlan(sel, tplOf, opts);

    sel.forEach((entry, pickNo) => {
      // opts.draftTemplate: the template open in the editor, priced before it
      // is saved (2026-12-13 gutter review, bug 5). Same id → the draft wins.
      const tpl = (opts.draftTemplate && opts.draftTemplate.id === entry.templateId)
        ? opts.draftTemplate : get(entry.templateId);
      if (!tpl) {
        warnings.push('Unknown template: ' + entry.templateId);
        return;
      }
      sourceTemplates.push(tpl.id);
      usedTpls.push(tpl);
      const inPackage = perSqOn && perSqPriced(tpl);
      if (inPackage && !perSqTier) perSqTier = tpl.defaultTier || 'better';
      const gm = garageSized && isGarage(tpl) ? garageMeasurements(tpl, Object.assign({}, measurements, opts.measurements)) : null;
      if (gm) garageM = gm;
      const garageItems = () => (tpl.items || []).map((it, n) => {
        const c = itemChoice(entry.itemChoices, n);
        return it && it.code && lineIncluded(tpl, it, c) ? { code: quotedCode(tpl, entry, it, c, opts) } : null;
      });

      // Overlay, never wholesale: a template's PARTIAL measurements object
      // (e.g. {deckReplacePct: 1}) merges over the typical-house defaults.
      // A garage with its own size never resizes the house.
      if (!gm && tpl.measurements && typeof tpl.measurements === 'object') {
        Object.assign(measurements, tpl.measurements);
      }
      // Floor: MAX across selected templates — merging a repair into a
      // full job must never lower the job's trip-charge floor.
      // Only a real number counts (2026-10-05 bug #9): Number('abc') is NaN,
      // Math.max(…, NaN) is NaN and `total < NaN` is false, so one bad
      // template value used to drop EVERY valid floor in the selection.
      const acts = subPlus ? subPlus.at[pickNo] : null;
      const tplMin = acts && acts.noMin ? NaN : templateMin(tpl);
      if (Number.isFinite(tplMin)) {
        minJobCharge = Math.max(minJobCharge != null ? minJobCharge : 0, tplMin);
      }
      const from = lineItems.length;   // where this template's lines start
      if (subPlus) lineItems.push(...subPlus.lines.filter(l => l.forPick === pickNo));

      const gutters = perSqOn && !(subPlus && subPlus.jobs.some(j => j.n === pickNo)) ? gutterRates(tpl, entry.itemChoices,
        (opts.measurements && opts.measurements.stories) || measurements.stories) : null;
      let resized = null; // first line that followed a measurement: its size before and after
      (tpl.items || []).forEach((item, i) => {
        if (!item) return;
        const choice = itemChoice(entry.itemChoices, i);
        const act = acts ? acts.items[i] : null;
        if (act && act.skip) return;
        if (!act && !lineIncluded(tpl, item, choice)) return;
        // A typed line quantity wins over the measurement.
        const measured = act && act.qty != null ? act.qty : (choice && choice.qty != null) ? null
          : gm ? measuredQty(item, gm, { measurements: gm, measTyped: { rawSqft: gm.rawSqft } }) : measuredQty(item, measurements, opts);
        const own = Number(item.custom ? item.custom.qty : item.qty);
        if (measured != null && !resized && own > 0) resized = { was: own, now: measured };

        // Custom item — explicit costs + fixed qty, synthetic JT code.
        if (item.custom) {
          const c = item.custom;
          if (!c.name) return;
          const line = customLineItem(c, tpl.id, itemSlot(item, i));
          const qty = (choice && choice.qty != null && !(act && act.qty != null)) ? Number(choice.qty)
            : (measured != null ? measured : (c.qty != null ? Number(c.qty) : 1));
          // An add-on line (item.adder, 2026-12-13: reseal and guard reset
          // adders) starts at qty 0 and only joins the estimate once the rep
          // gives it a count, so a customer never sees "0 EA $0.00" rows.
          if (item.adder === true && !(qty > 0)) return;
          line.qtyOverride = qty;
          if (choice && choice.unitPriceOverride != null) {
            // Override = customer per-unit retail. Priced as labor (no
            // material markup) so retailPerUnit lands exactly on it.
            //
            // This is ALSO the escape hatch for a tenant with no cost book:
            // typing a $/unit here prices the line exactly on the typed
            // number, so an unpriced template is still quotable today. Note it
            // already sets materialCost explicitly — it neither leaks a cost
            // basis nor trips the engine's labor inference — and the line is
            // no longer "unset" once a human has typed a price on it.
            line.materialCost = 0;
            line.laborCost = Number(choice.unitPriceOverride) || 0;
            line.costUnset = false;
            line.fixedRetail = null; // the typed price wins over a template fixed price
            warnings.push('Priced manually: ' + line.name);
          } else if (planLine(line, act)) {
            /* priced by the gutter plan */
          } else if (inPackage) {
            line.fixedRetail = 0;            // included in the roof package price
            line.includedInPackage = true;
            line.tags = (line.tags || []).concat('in-roof-package');
          }
          if (!inPackage) flatPrice(line, choice);
          if (isUnpriced(line)) unpricedLines.push(line.name);
          lineItems.push(line);
          return;
        }

        if (!item.code) return;
        const picked = (act && act.code) || quotedCode(tpl, entry, item, choice, opts);
        // The permit line follows the job's address (opts.addr): Kentucky's on a Kentucky job.
        const permit = (xact && typeof xact.permitLine === 'function') ? xact.permitLine(picked, opts.addr) : null;
        const code = permit ? permit.code : picked;
        if (permit) { permitAsk = true; if (noPermit) return; }
        const rawQty = (choice && choice.qty != null && !(act && act.qty != null)) ? choice.qty
          : (measured != null ? measured : (item.qty != null ? item.qty : null));
        const fixedQty = (rawQty !== null && rawQty !== '' && isFinite(Number(rawQty)))
          ? Number(rawQty) : null;
        // A catalog add-on line (item.adder, 2026-12-13: the reseal template's
        // trip, end cap and detail-hour lines) is skipped at 0, like a custom one.
        if (item.adder === true && !(fixedQty > 0)) return;

        if (SINGLETON_CODES[code] && seenSingleton[code]) {
          // Once-per-job code collision: keep ONE line at the MAX fixed qty
          // (formula-driven occurrence counts as qty 1) — mirrors the
          // minJobCharge 'never lower the floor' rule. First-wins was an
          // order-dependent undercharge (DSP HAUL 1 vs 2).
          const eff = fixedQty != null ? fixedQty : 1;
          const prev = seenSingleton[code];
          // The gutter price covers the gutter crew's own trip and haul, not the
          // other job's on the same quote: that one is charged as usual.
          if (prev.line.inGutterPrice && !gutters && !inPackage) {
            delete prev.line.inGutterPrice;
            prev.line.fixedRetail = prev.own;
            prev.line.tags = prev.line.tags.filter(t => t !== 'in-roof-package');
          }
          if (eff > prev.qty) {
            prev.qty = eff;
            prev.line.qtyOverride = eff;
          }
          // A once-per-job line the roof package already charges (dumpster,
          // permit, delivery) is included once, never billed twice.
          if (inPackage && !prev.line.includedInPackage && prev.line.fixedRetail !== null) {
            prev.line.fixedRetail = 0;
            prev.line.includedInPackage = true;
            prev.line.tags = (Array.isArray(prev.line.tags) ? prev.line.tags : []).concat('in-roof-package');
          }
          return;
        }

        if (choice && choice.haul) { hasHaul = hasHaul || choice.haul === 'one'; return; }   // one line for the dumpster and the delivery, below
        const base = xact && typeof xact.find === 'function' ? xact.find(code) : null;
        if (!base) {
          warnings.push('Unknown catalog code: ' + code + ' (template ' + tpl.id + ')');
          return;
        }
        // Non-destructive — spread a fresh object so the catalog's
        // original stays untouched (matches getCurrentEstimate).
        const line = Object.assign({}, base);
        if (permit) line.name = permit.name;
        const garageOwn = gm && fixedQty == null && !SINGLETON_CODES[code] ? garageQty(item, base, gm, garageItems()) : null;
        if (garageOwn === 0) return; // no steep charge, valley or hip on this garage
        if (fixedQty != null) {
          line.qtyOverride = fixedQty;
        } else if (garageOwn != null) {
          line.qtyOverride = garageOwn;
        } else if (autoCharge(code)) line.autoCharge = true;
        if (gm && !SINGLETON_CODES[code]) line.tags = (Array.isArray(line.tags) ? line.tags : []).concat('garage-roof');
        if (choice && choice.unitPriceOverride != null) {
          // Same semantics as the custom-item path above.
          line.materialCost = 0;
          line.laborCost = Number(choice.unitPriceOverride) || 0;
          line.fixedRetail = null; // the typed price wins over a catalog fixed price
          warnings.push('Priced manually: ' + (line.name || code));
        } else if (planLine(line, act)) {
          if (act.unset) unpricedLines.push(line.name || code);
        } else if (inPackage && base.sub !== 'decking') {
          // Decking is extra work the per-square rate does not cover (Joe,
          // 2026-12-21, J-052): Full Redeck cost the same as a plain reroof.
          // Its lines keep their own line price on top of the package.
          line.fixedRetail = 0;              // included in the roof package price
          line.includedInPackage = true;
          line.tags = (Array.isArray(line.tags) ? line.tags : []).concat('in-roof-package');
        }
        if (!inPackage) flatPrice(line, choice);
        if (choice && choice.wholeSq) { line.wholeSq = true; lowSlope.push(tpl.id); }
        if (gutters && !(choice && (choice.flatPrice != null || choice.unitPriceOverride != null))) gutterPrice(line, item, gutters);
        if (SINGLETON_CODES[code]) {
          seenSingleton[code] = { line, qty: fixedQty != null ? fixedQty : 1, own: base.fixedRetail };
        }
        lineItems.push(line);
      });
      if (subPlus && subPlus.jobs.some(j => j.n === pickNo)) lineItems.slice(from).forEach(l => { l.hiredGutter = true; });
      if (lowSlope.indexOf(tpl.id) !== -1) lineItems.slice(from).forEach(l => { l.lowSlopeJob = true; });
      if (resized && resized.now > 0 && resized.now !== resized.was) {
        printed[tpl.id] = { name: sizedText(tpl.name, resized.was, resized.now), description: sizedText(tpl.description, resized.was, resized.now) };
        usedTpls[usedTpls.length - 1] = Object.assign({}, tpl, printed[tpl.id]);
      }
    });
    if (subPlus) {
      subPlus.lines.filter(l => l.forPick == null).forEach(l => { lineItems.push(l); unpricedLines.push(l.name); });
      warnings.push(...subPlus.warnings);
      // The rep picked the other size: the template's own words follow.
      subPlus.jobs.forEach(j => {
        const w = printed[j.tpl.id] || j.tpl, size = t => window.NBDGutterSubPlus.sizeWords(t, j.run.size);
        if (size(w.name) !== w.name || size(w.description) !== w.description) printed[j.tpl.id] = { name: size(w.name), description: size(w.description) };
      });
    }

    // The shop's own repair minimum (quick proposal): raises the floor, never lowers it.
    if (Number(opts.minJobCharge) > 0) minJobCharge = Math.max(minJobCharge || 0, Number(opts.minJobCharge));
    if (repairs) {
      repairs.finish(lineItems, unpricedLines);
      if (repairs.only) minJobCharge = null;   // the job price is the price: no minimum on top
    }

    if (opts.measurements && typeof opts.measurements === 'object') {
      Object.assign(measurements, opts.measurements);
    }
    measurements.deckReplacePct = deckShare(measurements.deckReplacePct);
    if (hasHaul) lineItems.push(Object.assign(haulLine(measurements, lowSlopeSq(lineItems, measurements)), { lowSlopeJob: true }));

    // ONE warning, naming the action. A tenant with no cost book still gets a
    // complete scope of work — name, qty, unit, description — with no price on
    // the affected lines. Typing a $/unit per line (unitPriceOverride, above)
    // is how they quote it today; the in-app cost editor is follow-up work.
    if (unpricedLines.length) {
      warnings.push(unpricedLines.length + ' item' + (unpricedLines.length === 1 ? '' : 's') +
        ' need a cost — set your cost book or type a $/unit per line');
    }

    const county = opts.county || ''; // neutral default (estimate-v2-ui.js parity) — engine taxes at the 7% fallback

    // Tier + warranty travel with the resolve so buildEstimatePayload can
    // record them: whether a tier applies at all, and the job-type warranty.
    const tierApplies = usedTpls.some(t => t && t.tierPriced === true);
    const warranty = selectionWarranty(usedTpls, lowSlope);
    // Beside a shingle package the paper prints the package's warranty, so the low-slope line says its own.
    const lowYears = lowSlope.length && warranty.kind === 'roof' && !(window.NBDTenantRules && window.NBDTenantRules.isPlatformTenant() === false)
      && ((window.NBD_ESTIMATE_CONFIG && window.NBD_ESTIMATE_CONFIG.WORKMANSHIP_WARRANTY) || {}).low_slope;
    if (lowYears) lineItems.forEach(l => { if (l.wholeSq) l.name += ', ' + lowYears.years + '-year workmanship warranty on this section'; });

    if (!window.EstimateLogic || typeof window.EstimateLogic.resolveEstimate !== 'function') {
      warnings.push('EstimateLogic not loaded — cannot resolve');
      return { lines: [], totals: null, measurements, minJobCharge, county, sourceTemplates, warnings,
        tierApplies, warrantyKind: warranty.kind, warrantyParts: warranty.parts };
    }

    // No tier applies → resolve at 'better' whatever the UI last held. The
    // engine still needs a rung to hand resolveMaterial, and every rung prices
    // the same here, so this changes no number; it only stops a stale tier
    // from riding along into the saved estimate.
    const EB2 = window.EstimateBuilderV2;
    const settings = {
      tier: tierApplies ? (opts.tier || (sel[0] && sel[0].tier) || perSqTier || 'better') : 'better',
      mode: opts.jobMode || 'cash',
      county: county
    };
    // Economy names no shingle line on the customer's paper (roof-systems.js).
    const rsys = window.NBDRoofSystems;
    if (rsys && tierApplies) lineItems.forEach(l => { l.name = rsys.customerName(l.code, settings.tier, l.name); });
    if (rsys && perSqTier) lineItems.forEach(l => { if (l.includedInPackage) l.name = rsys.packageLineName(l.code, l.name, lineItems); });
    lineItems.forEach(l => { if ((l.tags || []).indexOf('garage-roof') !== -1) l.name += ' (garage)'; });
    // The roof package line (perSqPriced above): one priced line for the
    // selected tier, computed by the per-square engine from this estimate's
    // measurements. The rest of the scope rides inside it.
    let perSq = null, garageSq = null, ownPrice = null;
    if (perSqTier) {
      const m = measurements;
      // The waste factor typed on the estimate prices the package when it is
      // above the pitch's own (Joe, 2026-12-21, J-052); never below it.
      const eng = perSqEngine();
      const typedWaste = Number(m.waste);
      const pitchWaste = eng.wasteFactorForPitch(eng.parsePitch(String(m.pitch || 6) + '/12'));
      if (garageM) {
        garageSq = eng.calculatePerSq({ tier: settings.tier, mode: 'cash', county: county, noPermit: true, dumpFeeOverride: 0, matDeliveryOverride: 0,
          rawSqft: garageM.rawSqft, pitch: garageM.pitch + '/12', stories: 1, tearOffLayers: garageM.tearOffLayers,
          smallBuilding: true, besideHouse: true, ...(garageM.wasteTyped ? { wasteFactorOverride: garageM.waste } : {}) });
        garageSq.garage = true;
        lineItems.unshift(packageLine(garageSq, settings.tier));
      }
      const otherSq = lowSlopeSq(lineItems, m) + (garageSq ? garageSq.sq : 0);
      const roof = {
        wasteFactorOverride: (Number.isFinite(typedWaste) && typedWaste > pitchWaste) ? typedWaste : undefined,
        tier: settings.tier, mode: 'cash', county: county, noPermit: noPermit,
        // Pitch as rise/12, as the V2 handoff below sends it: parsePitch reads a
        // bare 2 or less as the ratio itself, so a 2/12 roof priced as 24/12.
        rawSqft: m.rawSqft, pitch: String(m.pitch || 6) + '/12', stories: m.stories, tearOffLayers: m.tearOffLayers,
        pipes: m.pipes, cutUpRoof: m.cutUpRoof === true, hasChimneyFlash: Number(m.chimneys) > 0,
        chimneyLarge: m.chimneyLarge === true, smallBuilding: onlySmallBuildings(usedTpls),
        hasSkylightFlash: Number(m.skylights) > 0, chimneys: m.chimneys, skylights: m.skylights,
        otherSq
      };
      perSq = eng.calculatePerSq(roof);
      const jobSq = perSq.sq + otherSq;
      if (jobSq > 25 && smallRoofAmount() !== null && (perSq.wholeSq || eng.bigRoofHaulFor(jobSq) !== null)
        && eng.calculatePerSq(Object.assign({}, roof, { bigHaul: false })).smallRoofApplied) {
        ownPrice = ownPriceFor('house', ['house', settings.tier, perSq.sq, otherSq, m.tearOffLayers].join('|'), opts);
        if (ownPrice.amount !== null) perSq = Object.assign({}, perSq, { subtotal: ownPrice.amount, smallRoofApplied: false });
      }
      if (perSq && Number(perSq.subtotal) > 0) lineItems.unshift(packageLine(perSq, settings.tier));
      else warnings.push('Roof package price could not be worked out (check the roof measurements).');
    }
    if (minJobCharge != null) settings.minJobCharge = minJobCharge;
    // The shop's saved line-item rates and Round to (repo sweep 2026-11-17,
    // M4 / M5; Jo, Q13 / Q14): a template estimate used the engine's own
    // 25 / 10 / 10 and $25 whatever Settings said, so the same scope priced
    // lower here than in the V2 builder. Same reader as the builder.
    Object.assign(settings, shopLineItemSettings());
    if (perSq ? perSq.wholeSq : lineItems.some(l => l.wholeSq)) settings.roundTo = 0.01;   // sqRuleNow rule 2, or lowSlopeAllIn: a roof's total is not rounded
    // Sales tax off (2026-12-14, J-021): the Job Templates screen sends
    // taxOn:false unless the rep ticks "Charge sales tax", so the quote carries
    // no tax line by default. Any other caller (no taxOn) prices as before.
    if (opts.taxOn === false || opts.holdTax) { settings.countyTax = {}; settings.fallbackTaxRate = 0; }
    // The job's state sets the sales tax once the company gave that state a rate.
    const stateTax = EB2 && EB2.stateTaxFor ? EB2.stateTaxFor(opts.addr, county) : null;
    if (stateTax && opts.taxOn !== false && !opts.holdTax) settings.stateTaxRate = stateTax.rate;
    if (!stateTax && opts.taxOn === true && !opts.holdTax && settings.mode !== 'insurance' && EB2 && EB2.stateTaxRates && Object.keys(EB2.stateTaxRates()).length) {
      warnings.push('Sales tax goes by the state the job is in. Put the state in the customer\'s address, or pick the county');
    }
    const ratesNote = settingsRatesNote(settings);
    const least = lowSlope.length && !perSqTier ? smallRoofAmount() : null;
    if (least !== null) {
      const mine = lineItems.filter(l => l.lowSlopeJob), sq = lowSlopeSq(mine, measurements);
      if (sq > 0 && window.EstimateLogic.resolveEstimate(mine, measurements, settings).subtotal < least) {
        ownPrice = ownPriceFor('low', 'low|' + sq, opts);
        // His price is the whole low-slope job: the membrane carries it, the rest prints "Included".
        if (ownPrice.amount !== null) mine.forEach(l => {
          l.fixedRetail = l.wholeSq ? ownPrice.amount / sq : 0;
          if (!l.wholeSq) l.tags = (Array.isArray(l.tags) ? l.tags : []).concat('in-roof-package');
        });
      }
    }

    let totals = window.EstimateLogic.resolveEstimate(lineItems, measurements, settings);
    // A small job for the hired gutter crew: one line brings it up to its smallest price (gutter-sub-plus.js, J-138).
    if (subPlus && subPlus.smallest) {
      const least = Math.max(subPlus.smallest, ...subPlus.jobs.map(j => templateMin(j.tpl)).filter(Number.isFinite));
      const have = window.EstimateLogic.resolveEstimate(lineItems.filter(l => l.hiredGutter), measurements, settings).subtotal;
      const up = window.NBDGutterSubPlus.minimumLine(have, least);
      if (up) totals = window.EstimateLogic.resolveEstimate(lineItems.concat(up), measurements, settings);
    }
    return {
      lines: totals.lines,
      totals,
      measurements,
      minJobCharge,
      county,
      sourceTemplates,
      warnings,
      printed,
      tierApplies,
      warrantyKind: warranty.kind,
      warrantyParts: warranty.parts,
      // The permit question applies (a permit line, or a roof package that carries one), and its answer.
      permitAsk: permitAsk || !!perSq,
      permitNeeded: (permitAsk || perSq) && typeof opts.permit === 'boolean' ? opts.permit : null,
      // The Round to this resolve priced at: the upgrade path unwinds a
      // floored total at the SAME step (applyUpgrades → totalsWithUpgrades).
      roundTo: totals.roundTo || settings.roundTo,
      ratesNote,
      // The full gutter jobs behind the gutter line, for the company's eyes, or absent.
      ...(subPlus && subPlus.jobs.length ? { gutterSubPlus: { templates: subPlus.templates, costCents: subPlus.costCents || 0, rows: subPlus.rows } } : {}),
      // A house and a garage are picked: is the garage's own roof size still missing?
      garageOpen: garageAsk && !garageSized,
      garageRoof: garageM ? { sqft: Math.round(garageM.rawSqft), pitch: garageM.pitch,
        sq: Math.round(garageM.rawSqft * garageM.waste) / 100,
        ...(garageM.wasteTyped ? { waste: garageM.waste } : {}) } : null,
      // A garage waste percent typed under its pitch's own: what was typed and what is priced.
      ...(garageM && garageM.wasteLow ? { garageWasteLow: { typed: garageM.wasteLow, priced: Math.round((garageM.waste - 1) * 100) } } : {}),
      garageRetail: garageSq ? garageSq.subtotal : null,
      garageBilledSq: garageSq ? Math.round(garageSq.sq * 100) / 100 : null,
      sqRule: perSq && perSq.wholeSq ? 2 : 1,
      stateTax,
      ownPrice,   // a roof Joe prices himself: amount null = stopped
      flashEach: !!perSq && perSq.flashEach === true,
      // The per-square quote behind the roof package line, or null.
      perSq: perSq ? { tier: perSq.tier, rate: perSq.rate, sq: perSq.sq, waste: perSq.waste, subtotal: perSq.subtotal,
        smallRoofApplied: perSq.smallRoofApplied === true, minSqApplied: perSq.minSqApplied === true, rawSqft: perSq.rawSqft } : null,
      // The tax choice travels to the saved estimate, so reopening it in the
      // V2 builder prices with the same choice (true / false / null = default).
      taxOn: opts.taxOn === true ? true : (opts.taxOn === false ? false : null),
      ...(opts.holdTax ? { taxToConfirm: true, heldTaxRate: opts.holdTax } : {})
    };
  }

  // ═════════════════════════════════════════════════════════
  // Payload — classic + V2 compatible doc. PURE (no DOM; the one
  // window read is the pure deposit rule, window.NBDDepositRule — absent,
  // the deposit stays null and the invoice asks the rule itself) so it
  // unit-tests standalone.
  // ═════════════════════════════════════════════════════════

  /**
   * depositStamp(total, mode, meta) → { deposit, depositPlan } for a payload.
   * Deposit (2026-09-25): deposit-rule.js on the SAVED total. This saved
   * `deposit: meta.deposit` — which no caller passes — so every template
   * estimate stored null and the invoice fell back to 50%: a $555 repair
   * asked a $277.50 deposit. Now a sub-$2,000 cash job stores $0 and says
   * "No deposit"; a caller-supplied meta.deposit is a rep override.
   * Review fixes (same day): meta.deductible (the lead's recorded
   * deductible, passed by the build screen) reaches an insurance plan, so the
   * portal names the dollar deductible the invoice does; and createEstimate
   * re-stamps after upgrades move the total, so the saved plan is never for
   * a price the estimate no longer has.
   */
  // meta.lead, else meta.leadId in the loaded pipeline; null when unlinked.
  function _templateLead(meta) {
    if (meta && meta.lead && typeof meta.lead === 'object') return meta.lead;
    const id = meta && meta.leadId;
    if (!id || typeof window === 'undefined') return null;
    try {
      const cur = window._leadDoc;
      if (cur && cur.id === id) return cur;
      return (Array.isArray(window._leads) && window._leads.find((l) => l && l.id === id)) || null;
    } catch (_) { return null; }
  }

  function depositStamp(total, mode, meta) {
    meta = meta || {};
    const R = (typeof window !== 'undefined' && window.NBDDepositRule) || null;
    if (!R) return { deposit: (meta.deposit != null ? Number(meta.deposit) : null), depositPlan: null };
    const input = {
      total: total,
      mode: mode || 'cash',
      deductible: meta.deductible,
      // Kentucky hold (2026-09-27): the job's address decides.
      address: meta.addr || '',
      taxToConfirm: meta.taxToConfirm === true,
      overrideAmount: (meta.deposit != null && meta.deposit !== '') ? meta.deposit : undefined
    };
    // The lead (2026-10-03): its claim number / carrier / jobType make a
    // Kentucky job an insurance job for the hold even in cash mode — the same
    // test that puts the KY notices on the contract.
    const lead = _templateLead(meta);
    if (lead) input.lead = lead;
    const plan = R.compute(input);
    return { deposit: plan.depositCents / 100, depositPlan: R.toStored(plan) };
  }

  /**
   * buildEstimatePayload(resolved, meta)
   *   resolved: resolveSelection() result (totals required)
   *   meta:     {name, leadId, addr, owner, deposit, deductible?, county?, repairWarranty?,
   *              warrantyPackage? ('standard'|'preferred'|'elite', siding replacement only)}
   * county persists (V2 _buildSavePayload parity — estimate-v2-ui.js:2120)
   * so reopen doesn't silently re-tax at a different rate; meta.owner/addr
   * pass through (blank default stays '').
   * rows[].rate/total carry the RETAIL price — the classic-row contract is
   * customer-facing (portal, classic views, invoice items print these
   * verbatim). Cost basis lives ONLY in the *CostPerUnit/*Total split
   * fields (B-8 reconstruction; money-math sweep 2026-07-18).
   */
  function buildEstimatePayload(resolved, meta) {
    meta = meta || {};
    const est = resolved && resolved.totals;
    if (!est) return null;
    const ctx = est.context || {};
    const m = resolved.measurements || {};
    const num = (v) => (v != null && isFinite(Number(v)) ? Number(v) : null);
    const mk = (num(est.materialMarkupPct) != null ? num(est.materialMarkupPct) : 0.25);
    // "No tier applies" is RECORDED, not implied (2026-09-25): tier and
    // selectedTier are null and tierApplies is false, so no reader can turn a
    // silent default back into "Preferred". Only an explicit
    // resolved.tierApplies === true (a tierPriced template) saves a tier.
    const tierApplies = resolved.tierApplies === true;
    const savedTier = tierApplies ? (est.tier || 'better') : null;
    const warrantyParts = Array.isArray(resolved.warrantyParts) ? resolved.warrantyParts : [];
    // The 1-year repair warranty is a per-estimate choice, off unless the rep
    // ticked it, and meaningless on a job with no repair part — or on one with
    // a roofing template, whose wording covers the whole estimate (the build
    // screen hides the box there).
    const repairWarranty = meta.repairWarranty === true
      && resolved.warrantyKind !== 'roof'
      && warrantyParts.some(p => p && p.kind === 'repair');
    // Siding replacement's package (2026-10-15): saved whenever a siding part
    // is on a non-roofing estimate, Standard unless the rep picked another.
    // null otherwise, so no other job type ever carries one.
    const hasSiding = resolved.warrantyKind !== 'roof'
      && warrantyParts.some(p => p && p.kind === 'siding');
    const pkg = String(meta.warrantyPackage || '').toLowerCase();
    const warrantyPackage = hasSiding ? (WARRANTY_PACKAGES.indexOf(pkg) !== -1 ? pkg : 'standard') : null;
    const held = resolved.taxToConfirm === true ? { taxToConfirm: true } : null;
    const dep = depositStamp(est.total, est.mode || 'cash', Object.assign({}, meta, held));

    return {
      // Identity
      name:            meta.name || 'Template Estimate ' + new Date().toLocaleDateString(),
      builder:         'template',
      estimateVersion: 'v2',
      method:          est.method || 'line-item',
      tier:            savedTier,
      tierApplies:     tierApplies,
      mode:            est.mode || 'cash',
      insurance:       est.mode === 'insurance',
      sourceTemplates: resolved.sourceTemplates || [],
      // Workmanship warranty by job type — printed by every paperwork path
      // through NBDCustomerEstimateRows.estimateWarranty().
      warrantyKind:    resolved.warrantyKind || null,
      warrantyParts:   warrantyParts.map(p => ({ name: String((p && p.name) || ''), kind: (p && p.kind) || null })),
      repairWarranty:  repairWarranty,
      warrantyPackage: warrantyPackage,
      ...(typeof resolved.permitNeeded === 'boolean' ? { permitNeeded: resolved.permitNeeded } : {}),
      // Customer association
      leadId:          meta.leadId || null,
      addr:            meta.addr || '',
      owner:           meta.owner || '',
      // Tax jurisdiction — must round-trip or the V2 reopen path re-taxes
      // at ITS default and the saved grandTotal shifts on first edit.
      county:          resolved.county || meta.county || null,
      // Measurements (echoed so the estimate list can show them)
      raw:             Math.round(ctx.rawSqft || 0),
      adj:             Math.round(ctx.adjustedSqft || 0),
      sq:              Number((ctx.sq || 0).toFixed(2)),
      wf:              ctx.waste || 1.17,
      pl:              String(m.pitch || 6) + '/12',
      ridge:           ctx.ridgeLf || 0,
      eave:            ctx.eaveLf || 0,
      hip:             ctx.hipLf || 0,
      pipes:           ctx.pipes || 0,
      stories:         num(m.stories),
      tearOffLayers:   num(m.tearOffLayers),
      deckReplacePct:  num(m.deckReplacePct),
      rakeLf:          num(m.rakeLf),
      valleyLf:        num(m.valleyLf),
      wallLf:          num(m.wallLf),
      eaveOverhangIn:  num(m.eaveOverhangIn),
      chimneys:        num(m.chimneys),
      skylights:       num(m.skylights),
      cutUpRoof:       !!m.cutUpRoof,
      chimneyLarge:    m.chimneyLarge === true,
      smallBuilding:   onlySmallBuildings((resolved.sourceTemplates || []).map(get)),
      minSqRule:       resolved.sqRule === 2 ? 2 : 1,
      flashEach:       resolved.flashEach === true,
      ...(resolved.ownPrice ? { ownPriced: true } : {}),   // the owner's own price for a roof NBD Pro does not price
      deckRule:        1,
      stateTax:        resolved.stateTax || (window.EstimateBuilderV2 && window.EstimateBuilderV2.stateTaxRates && Object.keys(window.EstimateBuilderV2.stateTaxRates()).length ? { state: '' } : null),   // the state and rate it was quoted at; null = by county
      // The garage priced beside the house: its own size, for the crew sheet and the hours.
      ...(resolved.garageRoof ? { garageRoof: resolved.garageRoof } : {}),
      // Where the measurements came from, and who changed a waste percent (measure-format.js; switch off = neither).
      ...(meta.measureSource ? { measureSource: meta.measureSource } : {}),
      ...(Array.isArray(meta.wasteLog) && meta.wasteLog.length ? { wasteLog: meta.wasteLog } : {}),
      qtyRules:        ctx.qtyRules || window.EstimateLogic.QTY_RULES,
      autoCodes:       est.autoCodes || [],
      // Rows — classic shape (code/desc/qty/rate/total) + B-8 fields.
      rows: (est.lines || []).map(line => {
        const matT = Number(line.materialTotal) || 0;
        const labT = Number(line.laborTotal) || 0;
        const retailTotal = Math.round(((line.retailTotal != null)
          ? Number(line.retailTotal)
          : ((matT === 0 && labT === 0)
              ? (Number(line.lineTotal) || 0)              // pass-through: face value
              : matT * (1 + mk) + labT)) * 100) / 100;
        const retailPerUnit = (line.retailPerUnit != null)
          ? Number(line.retailPerUnit)
          : (Number(line.materialCostPerUnit) || 0) * (1 + mk) + (Number(line.laborCostPerUnit) || 0);
        return Object.assign({
          code:   line.code,
          desc:   line.name,
          qty:    (line.quantity || 0).toFixed(2) + (line.unit || ''),
          rate:   '$' + retailPerUnit.toFixed(2),
          total:  retailTotal,
          retailTotal: retailTotal,
          // B-8 reconstruction fields:
          quantity:            num(line.quantity),
          unit:                line.unit || '',
          category:            line.category || '',
          materialTotal:       num(line.materialTotal),
          laborTotal:          num(line.laborTotal),
          materialCostPerUnit: num(line.materialCostPerUnit),
          laborCostPerUnit:    num(line.laborCostPerUnit),
          unitPrice:           num(line.unitPrice),
          qtyOverride:         line.qtyOverridden ? num(line.quantity) : null
        }, fixedRetailTagOf(line), line.wholeSq ? { wholeSq: true } : {});
      }),
      // Totals — grandTotal is the canonical customer total (RETAIL after
      // markup + OH&P + tax/minimum rules).
      grandTotal:      est.total,
      selectedTier:    savedTier,
      priceMode:       'line-item',
      deposit:         dep.deposit,
      depositPlan:     dep.depositPlan,
      materialCost:    est.materialCost,
      laborCost:       est.laborCost,
      subtotal:        est.subtotal,
      tax:             est.tax,
      taxAmount:       est.tax,
      taxRate:         est.taxRate,
      minJobApplied:   !!est.minJobApplied,
      // "Charge sales tax" as the rep left it (2026-12-14, J-021). V2 reads it
      // on reopen; without it V2 re-added county tax to a no-tax quote.
      ...((resolved.taxOn === true || resolved.taxOn === false) ? { taxOn: resolved.taxOn } : {}),
      ...held,
      // B-8 retail-scope reconstruction inputs
      materialMarkupPct: num(est.materialMarkupPct),
      retailBeforeOHP:   num(est.retailBeforeOHP),
      overhead:          num(est.overhead),
      overheadPct:       num(est.overheadPct),
      profit:            num(est.profit),
      profitPct:         num(est.profitPct),
      // Internal margin view — never customer-rendered
      internal:        est.internal || null
      // Timestamp handled by _saveEstimate (serverTimestamp)
    };
  }

  // ═════════════════════════════════════════════════════════
  // Upgrades & Add-ons (stage 2, 2026-09-25)
  // ═════════════════════════════════════════════════════════
  //
  // The build screen's Upgrades card (job-templates-ui.js) and its "Show
  // homeowner" page are UI over these functions, and createEstimate saves
  // through the SAME applyUpgrades the preview renders — so the card's
  // price, the preview line, the saved row and the change in the total are
  // one number (documentation/projects/UPGRADES-ADDONS-DESIGN-2026-09-25.md).
  //
  // Upgrades never go through EstimateLogic: NBDUpgrades.price() emits
  // face-value retail rows and applyToEstimate() adds them AFTER the engine
  // (upgrade-pricing.js explains why a markup / O&P / $25-rounding pass would
  // print a different number than the one quoted).
  //
  // An upgrade selection (`up`), as the UI sends it:
  //   picks:            ['alurex', ...]  ids chosen, "Make required" ones too
  //   quantities:       { id: qty }      rep-typed; blank means "follow the
  //                                      gutter footage" (never a guess)
  //   required:         { id: true }     "Make required": base scope, not a choice
  //   recommended:      { id: 'reason' } a star counts only WITH a reason from
  //                                      this house, and at most two do
  //   declined:         { id: true }     the homeowner tapped "No thanks"
  //   shownToHomeowner: boolean          the Show homeowner page was opened

  const MAX_RECOMMENDED = 2;

  function upgradesApi() {
    const U = window.NBDUpgrades;
    return (U && typeof U.price === 'function' && typeof U.offeredFor === 'function') ? U : null;
  }

  // The tenant's own upgrade data, read from ONE place: what Settings →
  // Upgrade prices saves (#1762), companyProfile.pricing.upgradePrices =
  //   { <upgradeId>: { cents, enabled, installerName } }
  // passed EXPLICITLY, so the card and the save price from the same map the
  // owner edited. No saved map → {} = the library's Jo-approved prices alone
  // (never a guess: a needs_price item stays unofferable). The certified
  // installer is named per item there (installerName wins inside offeredFor);
  // with none saved the copy stays "an independent certified installer"
  // (tenant neutral). 2026-09-25: this read companyProfile.upgrades, which
  // nothing writes — the Settings lane's contract note asked for this switch.
  function tenantUpgradeSettings() {
    const cp = window._companyProfile;
    const up = cp && cp.pricing && cp.pricing.upgradePrices;
    return {
      overrides: (up && typeof up === 'object' && !Array.isArray(up)) ? up : {},
      tenant: {}
    };
  }

  function upgradeContext(resolved, up, taxRate) {
    const t = (resolved && resolved.totals) || {};
    return {
      templateIds: (resolved && resolved.sourceTemplates) || [],
      lines: (resolved && resolved.lines) || [],
      measurements: (resolved && resolved.measurements) || null,
      quantities: (up && up.quantities && typeof up.quantities === 'object') ? up.quantities : {},
      mode: t.mode || 'cash',
      // A Job Template estimate is always line-item; per-SQ only exists in V2.
      priceMode: 'line-item',
      taxRate: taxRate != null ? taxRate : t.taxRate,
      tenant: tenantUpgradeSettings().tenant
    };
  }

  /** The offers for a resolved selection (NBDUpgrades.offeredFor), [] when none. */
  function upgradeOffers(resolved, up) {
    const U = upgradesApi();
    if (!U || !resolved || !resolved.totals) return [];
    const ctx = upgradeContext(resolved, up);
    const offers = U.offeredFor(ctx.templateIds, ctx, tenantUpgradeSettings().overrides);
    // A full gutter job picks its size and its Alu-Rex guard on its own lines, at their own prices.
    const own = resolved.gutterSubPlus && resolved.gutterSubPlus.templates.length;
    return own ? offers.filter(o => o.id !== 'alurex' && o.id !== 'downspout_3x4_step_up') : offers;
  }

  function upgradePickList(up) {
    const seen = {};
    return ((up && Array.isArray(up.picks)) ? up.picks : []).filter(id => {
      if (typeof id !== 'string' || !id || seen[id]) return false;
      seen[id] = true;
      return true;
    }).map(id => ({ id }));
  }

  // The stars that count: a typed reason, at most MAX_RECOMMENDED, in the
  // library's (offer) order so the same card always saves the same stars.
  function recommendedReasons(offers, up) {
    const rec = (up && up.recommended && typeof up.recommended === 'object') ? up.recommended : {};
    const out = {};
    let n = 0;
    offers.forEach(o => {
      const why = typeof rec[o.id] === 'string' ? rec[o.id].replace(/\s+/g, ' ').trim().slice(0, 140) : '';
      if (why && o.state === 'available' && n < MAX_RECOMMENDED) { out[o.id] = why; n++; }
    });
    return out;
  }

  // The offered / chosen / declined record, prices FROZEN at quote time, so a
  // later price change can never rewrite what this homeowner was offered.
  // Only offers the homeowner could have been quoted (state 'available' — a
  // price, eligible, not already in scope) are recorded.
  function buildUpgradeLog(offers, priced, up, version) {
    const avail = offers.filter(o => o.state === 'available');
    if (!avail.length) return null;
    const got = {};
    ((priced && priced.priced) || []).forEach(p => { got[p.id] = p; });
    const stars = recommendedReasons(offers, up);
    const declined = (up && up.declined) || {};
    const required = (up && up.required) || {};
    // A pick-one group whose pick was made required is base scope: its other
    // options were never the homeowner's to choose (the build screen keeps
    // them off the Show homeowner page), so they are not logged as
    // "offered" — the rule offeredFor applies to a guard already in the
    // template's scope (review of #1763, 2026-09-25).
    const heldGroup = {};
    avail.forEach(o => { if (o.group && required[o.id] && got[o.id]) heldGroup[o.group] = o.id; });
    return {
      version: version || null,
      at: new Date().toISOString(),
      shownToHomeowner: !!(up && up.shownToHomeowner),
      items: avail.filter(o => !(o.group && heldGroup[o.group] && heldGroup[o.group] !== o.id)).map(o => {
        const p = got[o.id] || null;
        const unitCents = p ? p.unitCents : o.unitCents;
        const qty = p ? p.qty : (o.qty != null ? o.qty : null);
        return {
          id: o.id,
          code: o.code,
          name: o.name,
          group: o.group || null,
          unit: o.unit,
          unitCents: unitCents,
          qty: qty,
          retailCents: (qty != null && unitCents != null) ? qty * unitCents : null,
          priceSource: o.priceSource || null,
          status: p ? (required[o.id] ? 'required' : 'chosen') : (declined[o.id] ? 'declined' : 'offered'),
          recommended: !!stars[o.id],
          reason: stars[o.id] || null
        };
      })
    };
  }

  /**
   * applyUpgrades(payload, resolved, up) → { payload, priced, offers, errors }
   *   payload:  buildEstimatePayload(resolved, …) — the engine's base estimate
   *   resolved: the resolveSelection() result it was built from
   *   up:       the upgrade selection (see above)
   * Returns a NEW payload with the picked upgrade rows appended at face value
   * (NBDUpgrades.applyToEstimate), the totals moved by exactly the quote plus
   * its tax, and `upgradeLog`. On any refusal (a pick with no quantity, two
   * leaf guards, an insurance job, …) `errors` is non-empty and `payload` is
   * the input unchanged — a caller must never save a half-applied quote.
   */
  function applyUpgrades(payload, resolved, up) {
    const out = { payload: payload, priced: null, offers: [], errors: [] };
    if (!payload || !up) return out;
    const picks = upgradePickList(up);
    const U = upgradesApi();
    if (!U) {
      if (picks.length) out.errors.push({ id: null, code: 'unavailable', message: 'Upgrade pricing did not load, so the picked upgrades cannot be priced.' });
      return out;
    }
    const tenant = tenantUpgradeSettings();
    // Priced at the PAYLOAD's tax rate — applyToEstimate refuses any other.
    const ctx = upgradeContext(resolved, up, payload.taxRate);
    const offers = U.offeredFor(ctx.templateIds, ctx, tenant.overrides);
    out.offers = offers;
    let next = payload;
    if (picks.length) {
      const priced = U.price(picks, ctx, tenant.overrides);
      out.priced = priced;
      if (priced.errors.length) { out.errors = priced.errors.slice(); return out; }
      const required = up.required || {};
      priced.rows.forEach(r => {
        if (!required[r.upgradeId]) return;
        // "Make required" (code work, or a guard the job must have): the
        // line moves into the base scope, so it prints as a plain line,
        // never as a homeowner choice. Same face-value price.
        r.desc = String(r.desc || '').replace(/^Upgrade — /, '');
        r.category = 'Base scope';
        r.upgradeRequired = true;
      });
      try {
        // roundTo: the step the engine rounded at (the shop's Round to since
        // 2026-11-17), so a floored total is unwound the same way; undefined
        // keeps upgrade-pricing.js's own $25 default.
        next = U.applyToEstimate(payload, priced, { minJobCharge: resolved && resolved.minJobCharge, roundTo: resolved && resolved.roundTo });
      } catch (e) {
        out.errors.push({ id: null, code: 'apply', message: String((e && e.message) || e) });
        out.payload = payload;
        return out;
      }
    }
    const log = buildUpgradeLog(offers, out.priced, up, U.version);
    if (log) {
      if (next === payload) next = Object.assign({}, payload);
      next.upgradeLog = log;
    }
    out.payload = next;
    return out;
  }

  // ═════════════════════════════════════════════════════════
  // Roof Care Plan member discount (2026-10-05)
  // ═════════════════════════════════════════════════════════
  // The member's lead (meta.lead / meta.leadId) + the selection's kind of
  // work → care-plan-discount.js. Every template repair work, not an insurance
  // claim → a "Roof Care Plan member — 10% off repairs" row on the payload
  // and the totals lowered by it. Otherwise the payload comes back as it was,
  // with workKind recorded. The build screen's preview runs this SAME
  // function on the SAME payload, so the shown and saved totals agree.
  function applyMemberDiscount(payload, resolved, meta) {
    const D = (typeof window !== 'undefined' && window.NBDCarePlanDiscount) || null;
    if (!D || !payload) return payload;
    const tpls = ((resolved && resolved.sourceTemplates) || []).map(get).filter(Boolean);
    const workKind = D.workKindOfTemplates(tpls);
    const decision = D.decide({ lead: _templateLead(meta), workKind: workKind, jobMode: payload.mode, priceMode: 'line-item' });
    const base = Object.assign({}, payload, { workKind: workKind });
    if (!decision.applies) return Object.assign(base, { memberDiscount: null, memberDiscountReason: decision.reason });
    return Object.assign(D.applyToSaved(base), { memberDiscountReason: decision.reason });
  }

  // ═════════════════════════════════════════════════════════
  // Actions
  // ═════════════════════════════════════════════════════════

  // Resolve → payload → save as a NEW estimate. Clearing the edit id is
  // load-bearing: a stale _editingEstimateId would silently OVERWRITE
  // whatever estimate the user last opened in a builder.
  // opts.upgrades (stage 2, 2026-09-25): the build screen's upgrade selection,
  // applied by the same applyUpgrades the preview rendered. A refusal throws —
  // the rep sees it and nothing is saved.
  let _lastCreated = null;
  function lastCreated() { return _lastCreated; }

  // Why a roof package price must not go out, or '' (Joe, 2026-12-29; the rule
  // is EstimateBuilderV2.ratesStop). Templates priced line by line use no package rate.
  // Also why a roof Joe prices himself must not (ownPriceFor above).
  function ratesStop(resolved, askAgain) {
    const eng = perSqEngine(), own = resolved && resolved.ownPrice;
    if (own && own.amount === null) return own.kind === 'low' ? OWN_LOW : OWN_HOUSE;
    if (!resolved || !(resolved.perSq || resolved.garageRetail != null) || !eng || typeof eng.ratesStop !== 'function') return '';
    return eng.ratesStop({ retry: askAgain === true });
  }

  async function createEstimate(selection, opts) {
    opts = opts || {};
    const resolved = resolveSelection(selection, opts), stampOpts = Object.assign({}, opts, { taxToConfirm: resolved.taxToConfirm === true });
    if (!resolved.totals) {
      throw new Error('[JobTemplates] resolve failed: ' + resolved.warnings.join('; '));
    }
    // The company's own package rates were not read: refused, never saved at the starters.
    const ratesOff = ratesStop(resolved, true);
    if (ratesOff) {
      const err = new Error('[JobTemplates] company rates not read');
      err.ratesOff = ratesOff;
      throw err;
    }
    // A line with no cost-book entry and no typed $/unit resolves at $0
    // (costUnset). Saving it put "10 EA = $0" on a customer estimate (Dec 10
    // Glencross Ave; 2026-12-13 gutter review, bug 4). Refuse the save and
    // name the lines; opts.allowUnpriced is the explicit escape hatch.
    const unpriced = (resolved.lines || []).filter(isUnpriced);
    if (unpriced.length && opts.allowUnpriced !== true) {
      const names = unpriced.map(l => l.name || l.code || 'item');
      const err = new Error('[JobTemplates] unpriced: ' + names.join(', '));
      err.unpricedLines = names;
      throw err;
    }
    // The permit question has no answer: refused, so a permit is only ever
    // charged on a yes and no quote goes out with it open (Joe, 2026-12-26).
    if (resolved.permitAsk && resolved.permitNeeded === null) {
      const err = new Error('[JobTemplates] permit question not answered');
      err.permitUnanswered = true;
      throw err;
    }
    // A garage picked with a house and no size for it: its roof is in no price.
    if (resolved.garageOpen) {
      const err = new Error('[JobTemplates] garage roof size not typed');
      err.garageUnsized = true;
      throw err;
    }
    // Under the crew day-rate floor (dayRateFloor above): refused, so a
    // template job never goes out underwater. opts.allowBelowFloor is the
    // owner's / company admin's own confirmed exception, asked by the UI.
    const crewFloor = dayRateFloor(resolved);
    if (crewFloor.on && crewFloor.below && opts.allowBelowFloor !== true) {
      const err = new Error('[JobTemplates] below the crew day-rate floor');
      err.belowCrewFloor = { neededPreTaxCents: crewFloor.neededPreTaxCents, preTaxCents: crewFloor.preTaxCents,
        crew: crewFloor.crew, days: crewFloor.days, short: crewFloor.short, floorPct: crewFloor.floorPct };
      throw err;
    }
    let payload = buildEstimatePayload(resolved, opts);
    if (opts.upgrades) {
      const up = applyUpgrades(payload, resolved, opts.upgrades);
      if (up.errors.length) {
        const err = new Error('[JobTemplates] upgrades: ' + up.errors.map(e => e.message).join(' '));
        err.upgradeErrors = up.errors;
        throw err;
      }
      payload = up.payload;
      // Upgrades move grandTotal; the deposit follows it (2026-09-25) — a
      // $1,900 base with a $300 upgrade is a $2,200 job, not a no-deposit one.
      if (payload && payload.grandTotal !== undefined) {
        const dep = depositStamp(payload.grandTotal, payload.mode, stampOpts);
        payload = Object.assign({}, payload, { deposit: dep.deposit, depositPlan: dep.depositPlan });
      }
    }
    // Roof Care Plan member — 10% off repairs, AFTER upgrades (same order as
    // the V2 builder), and the deposit follows the discounted total.
    const md = applyMemberDiscount(payload, resolved, opts);
    if (md !== payload) {
      payload = md;
      if (payload.memberDiscount && payload.grandTotal !== undefined) {
        const dep = depositStamp(payload.grandTotal, payload.mode, stampOpts);
        payload = Object.assign({}, payload, { deposit: dep.deposit, depositPlan: dep.depositPlan });
      }
    }
    // Priced with tax, and it is over the limit only now: the upgrades, or no address was passed above.
    if (payload && !resolved.taxToConfirm && taxWaits(payload, opts)) {
      return createEstimate(selection, Object.assign({}, opts, { holdTax: payload.taxRate }));
    }
    if (typeof window._saveEstimate !== 'function') {
      throw new Error('[JobTemplates] _saveEstimate not loaded');
    }
    window._editingEstimateId = null;
    const id = await window._saveEstimate(payload);
    // For the margin floor check on "Send to customer" (job-templates-ui.js):
    // the saved figures and how many lines have no cost (not saved on the doc).
    _lastCreated = { id: (id && typeof id === 'object') ? (id.id || id.estimateId || null) : (id || null), payload: payload, costUnsetCount: Number(resolved.totals && resolved.totals.costUnsetCount) || 0 };
    // Stickiness: only AFTER the save resolves — a failed save must not
    // inflate useCount. markUsed never throws (usage is telemetry).
    markUsed(resolved.sourceTemplates);
    return id;
  }

  /**
   * insertIntoV2(selection, opts) — push the selection into the open V2
   * builder as additive scope entries. Custom items are bridged first so
   * their JT codes resolve in scope. Scope candidates GROUP by final code
   * (after brand swap) — the old blanket first-wins dedupe silently dropped
   * the second template's quantities:
   *   - singleton codes → one entry, fixed qty = MAX across occurrences
   *     (a formula-driven occurrence counts as qty 1);
   *   - non-singletons where ALL occurrences carry fixed qty → one entry,
   *     qty = SUM;
   *   - non-singleton collisions involving a formula-driven occurrence →
   *     one entry, NO qty override + a verify-qty warning.
   * unitPriceOverride never carries into the builder (warned).
   * Returns { entries, measurements, minJobCharge, warnings, optionalLeftOff } — merged over
   * the addScopeEntries result (added/skipped) when the V2 UI is open.
   */
  function insertIntoV2(selection, opts) {
    opts = opts || {};
    const picks = normalizeSelection(selection), repairs = repairPlan(picks, opts);
    const sel = repairs ? repairs.picks : picks;
    const warnings = repairs ? repairs.warnings.slice() : [];
    // The builder prices a line by its code, so a whole-job repair goes in as its one
    // priced line, carrying the cost of the lines inside it.
    const wholeJobs = ((repairs && repairs.jobs) || []).map(j => {
      const inside = (resolveSelection([picks[j.n]], Object.assign({}, opts, { jobMode: 'cash' })).lines || [])
        .filter(l => (l.tags || []).indexOf('in-roof-package') !== -1);
      const sum = f => Math.round(inside.reduce((s, l) => s + (Number(l[f]) || 0), 0) * 100) / 100;
      return { code: j.code, overrides: { qty: 1 }, savedCost: { name: j.name, materialCost: sum('materialTotal'), laborCost: sum('laborTotal'),
        costUnset: j.ask, fixedRetail: j.ask ? null : j.price } };
    });
    if (wholeJobs.length) warnings.push('The whole-job price goes in as one line. For another size, change it in Job Templates and insert it again.');
    const groups = {};        // code → [fixedQty|null, ...]
    const groupOrder = [];
    let measurements = null;
    let minJobCharge = null;
    let anyPriceOverride = false;
    let optionalLeftOff = 0;  // optional lines not inserted; the caller can say so

    const usedIds = [];
    const GSP = window.NBDGutterSubPlus, subPlusOn = !!GSP && GSP.on() && (opts.jobMode || 'cash') === 'cash';
    sel.forEach(entry => {
      const tpl = get(entry.templateId);
      if (!tpl) return;
      // The builder has no all-in gutter price, so it would sell this job at starter prices.
      if (subPlusOn && GSP.handles(tpl) && !GSP.forBuilder(tpl, i => itemChoice(entry.itemChoices, i))) {
        warnings.push(tpl.name + ' was not added: say who hangs it and price it in Job Templates. Quote it there.');
        return;
      }
      // The builder has no low-slope price, minimum or warranty of its own (Joe, 2026-12-31).
      if (lowSlopeOn(opts) && (tpl.items || []).some((it, i) => it && it.custom && it.custom.name === LOW_SLOPE_TEAROFF)
        && (tpl.items || []).some((it, i) => it && it.code && lineIncluded(tpl, it, itemChoice(entry.itemChoices, i)) && pickBrandCode(it, itemChoice(entry.itemChoices, i)) === LOW_SLOPE_ROOF)) {
        warnings.push(tpl.name + ' was not added: a low-slope roof is priced in Job Templates. Quote it there.');
        return;
      }
      usedIds.push(tpl.id);
      registerCustomItems(tpl);
      // Partial template measurements overlay in selection order; the
      // caller's opts.measurements merge LAST below. No defaults base here —
      // the open builder's own context must not be clobbered by ours.
      if (tpl.measurements && typeof tpl.measurements === 'object') {
        measurements = Object.assign(measurements || {}, tpl.measurements);
      }
      // Only a real number counts (2026-10-05 bug #9): Number('abc') is NaN,
      // Math.max(…, NaN) is NaN and `total < NaN` is false, so one bad
      // template value used to drop EVERY valid floor in the selection.
      const tplMin = templateMin(tpl);
      if (Number.isFinite(tplMin)) {
        minJobCharge = Math.max(minJobCharge != null ? minJobCharge : 0, tplMin);
      }
      (tpl.items || []).forEach((item, i) => {
        if (!item || item.gsp) return;   // a full gutter job's own line: Job Templates prices it (gutter-sub-plus.js)
        const choice = itemChoice(entry.itemChoices, i);
        if (!lineIncluded(tpl, item, choice)) {
          if (item.optional) optionalLeftOff++;
          return;
        }
        if (item.wholeJob || (choice && choice.flatPrice === 0)) return;   // in wholeJobs above, or inside its price
        if (choice && choice.unitPriceOverride != null) anyPriceOverride = true;
        const measured = (choice && choice.qty != null) ? null : measuredQty(item, measurements, opts);
        let code, qty;
        if (item.custom) {
          if (!item.custom.name) return;
          code = customCode(tpl.id, itemSlot(item, i));
          qty = (choice && choice.qty != null) ? choice.qty
            : (measured != null ? measured : (item.custom.qty != null ? item.custom.qty : 1));
          if (item.adder === true && !(Number(qty) > 0)) return; // same as resolveSelection
        } else {
          if (!item.code) return;
          code = quotedCode(tpl, entry, item, choice, opts);
          if (opts.permit === false && /^PRM RES-/.test(code)) return; // the town needs none
          qty = (choice && choice.qty != null) ? choice.qty
            : item.gspWas ? (/^GTR DSP/.test(code) || measured == null ? item.gspWas.qty : measured)
            : (measured != null ? measured : (item.qty != null ? item.qty : null));
        }
        const fixedQty = (qty !== null && qty !== '' && isFinite(Number(qty)))
          ? Number(qty) : null;
        if (item.adder === true && !(fixedQty > 0)) return; // same as resolveSelection
        if (!groups[code]) { groups[code] = []; groupOrder.push(code); }
        groups[code].push(fixedQty);
      });
    });

    const entries = groupOrder.map(code => {
      const occ = groups[code];
      const overrides = {};
      if (SINGLETON_CODES[code]) {
        // Once-per-job: MAX fixed qty wins (formula-driven counts as 1) —
        // same rule as resolveSelection, so preview === inserted scope.
        if (occ.some(q => q != null)) {
          overrides.qty = Math.max.apply(null, occ.map(q => (q != null ? q : 1)));
        }
      } else if (occ.every(q => q != null)) {
        // Every occurrence fixed → quantities SUM (matches the preview,
        // where each occurrence is its own line).
        overrides.qty = occ.reduce((s, q) => s + q, 0);
      } else if (occ.length > 1) {
        // Collision with a measurement-driven occurrence: can't sum a
        // formula — leave the builder's formula in charge and flag it.
        warnings.push(code + ': measurement-driven; verify qty after insert');
      }
      const auto = overrides.qty == null && autoCharge(code);
      return auto ? { code, overrides, auto: true } : { code, overrides };
    }).concat(wholeJobs);

    if (anyPriceOverride) {
      warnings.push('price overrides do not carry into the builder — adjust there');
    }

    if (opts.measurements && typeof opts.measurements === 'object') {
      measurements = Object.assign(measurements || {}, opts.measurements);
    }
    if (measurements && measurements.deckReplacePct != null) measurements.deckReplacePct = deckShare(measurements.deckReplacePct);
    // The builder holds one roof, so a garage typed here does not go with it.
    if (measurements) { delete measurements.garageSqft; delete measurements.garagePitch; delete measurements.garageWastePct; }
    if (garageBesideHouse(usedIds.map(get).filter(Boolean))) {
      warnings.push('The builder prices one roof: the garage roof is not in its price. Save the quote from Job Templates to price both.');
    }

    // Stickiness: entries were built for these templates — stamp usage
    // whether the V2 UI consumes them or the caller gets the raw result.
    if (usedIds.length) markUsed(usedIds);

    // Roof Care Plan (2026-10-05): repair templates mark the job repair work
    // (member discount on); a replacement/install template marks it a roof.
    const D = (typeof window !== 'undefined' && window.NBDCarePlanDiscount) || null;
    const workKind = D ? D.workKindOfTemplates(usedIds.map(get).filter(Boolean)) : null;
    if (window.EstimateV2UI && typeof window.EstimateV2UI.addScopeEntries === 'function') {
      const result = window.EstimateV2UI.addScopeEntries(entries, measurements, { minJobCharge, workKind, permit: opts.permit }) || {};
      return Object.assign({}, result, {
        optionalLeftOff,
        warnings: warnings.concat(Array.isArray(result.warnings) ? result.warnings : [])
      });
    }
    return { entries, measurements, minJobCharge, warnings, optionalLeftOff };
  }

  // UI passthrough — the engine loads before (or without) the UI file.
  function openLibrary(opts) {
    if (window.JobTemplatesUI && typeof window.JobTemplatesUI.openPicker === 'function') {
      return window.JobTemplatesUI.openPicker(opts);
    }
    console.warn('[JobTemplates] JobTemplatesUI not loaded');
    return null;
  }

  // ═════════════════════════════════════════════════════════
  // Public API
  // ═════════════════════════════════════════════════════════

  const JobTemplates = {
    STORAGE_KEY,
    USAGE_KEY,
    USAGE_DOC_ID,
    DATA_VERSION,
    SINGLETON_CODES,
    WARRANTY_KINDS,
    WARRANTY_PACKAGES,

    list,
    get,
    mine,
    categories,
    search,

    saveCustom,
    duplicate,
    remove,

    registerCustomItems,
    registerAllCustomItems,
    applyJtCostSeed,
    adoptLegacyCosts,
    jtCostKey,
    itemSlot,
    startsIncluded,
    deckShare,
    followsOf,
    measurementsUsed,
    measuredQty,
    isUnpriced,
    perSqPriced,
    garageBesideHouse,
    isGarage,
    dayRateFloor,
    crewSizeOf,
    crewDaysOf,
    hydrateFromCloud,
    tiersApply,
    warrantyKindOf,
    resolveSelection,
    takeRatesNote,
    buildEstimatePayload,
    upgradeOffers,
    applyUpgrades,
    taxWaits,
    createEstimate,
    ratesStop,
    lastCreated,
    insertIntoV2,
    applyMemberDiscount,
    openLibrary
  };

  window.JobTemplates = JobTemplates;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = JobTemplates;
  }

  // Load-time custom-item bridge (defaults + stored customs) — saved
  // estimates carry 'JT *' codes and must resolve on reopen in EVERY
  // session, not just the one that ran insertIntoV2. Best-effort: the
  // engine loads after the catalogs in the estimates bundle; if a catalog
  // is absent (standalone load) registerCustomItems guards internally.
  try {
    registerAllCustomItems();
  } catch (e) {
    console.error('[JobTemplates] custom-item bridge failed:', e);
  }

  // Firestore-first sync: one-shot cloud pull at init (fire-and-forget —
  // hydrateFromCloud guards _db/_user/getDocs itself and resolves false
  // when the SDK isn't ready, so a standalone/offline load is a no-op).
  try {
    hydrateFromCloud();
    if (window.NBDSharedTemplates) window.NBDSharedTemplates.refresh();
  } catch (e) {
    console.error('[JobTemplates] cloud hydrate failed:', e);
  }

  console.log('[JobTemplates] engine ready (' + defaults().length + ' default templates).');
})();
