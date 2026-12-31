/**
 * crew-spanish.js — the crew's job sheet with Spanish under the English
 * (J-060, 2026-12-25; Joe: "Yes, add Spanish").
 *
 * A switch on each crew in the sub roster (subs/{id}.spanish). English is always
 * shown: a line this file knows gets its Spanish right under it, and a line it
 * does not know stays in English only and is listed for the office. Nothing is
 * guessed: a work or material line must match a known name from start to end, so
 * a typed line like "Do not remove the step flashing" is never half translated.
 * Typed notes (access, notes, scope) are never translated here. With the crewNoteTranslate flag on (default off),
 * crew-note-es.js can put a checked machine translation under them, marked as one.
 *
 * THE WORDS ARE UNCHECKED until a fluent speaker has read them. Until the company
 * marks this VERSION as read (Settings, companyProfile.crewSpanish), the Spanish is
 * only shown on screen and the crew is sent English alone. Changing any word here
 * means raising VERSION, which takes every company's mark off
 * (tests/crew-spanish-2026-12-25.test.js pins the two together).
 *
 * Loaded by production.js for a crew with the switch on, and by
 * tenant-account-ui.js in Settings. No crew name, phone or pay lives here.
 */
(function (root) {
  'use strict';

  const VERSION = 2;

  // [Spanish, every English name it stands for, exactly as the catalog writes it]
  const TERMS = [
    // tear off and clean up
    ['Quitar 1 capa de tejas de asfalto', 'Tear Off 1 Layer Comp Shingles'],
    ['Quitar 2 capas de tejas de asfalto', 'Tear Off 2 Layer Comp Shingles'],
    ['Quitar 3 capas de tejas de asfalto', 'Tear Off 3 Layer Comp Shingles'],
    ['Quitar tejas de madera (shake)', 'Tear Off Wood Shake'],
    ['Quitar techo de metal', 'Tear Off Metal Roof'],
    ['Quitar la membrana del techo plano', 'Tear off existing flat roof membrane', 'Tear off existing low-slope roofing'],
    ['Contenedor de basura (dumpster) de 10 yardas', 'Dumpster 10-Yard'],
    ['Contenedor de basura (dumpster) de 20 yardas', 'Dumpster 20-Yard'],
    ['Contenedor de basura (dumpster) de 30 yardas', 'Dumpster 30-Yard'],
    ['Contenedor de basura (dumpster) de 40 yardas', 'Dumpster 40-Yard'],
    ['Viaje de camión para llevar el escombro', 'Haul-Away Load (Truck)'],
    ['Recoger escombro a mano', 'Hand Debris Removal (HR)'],
    ['Pasar el imán para recoger los clavos', 'Magnetic Nail Sweep'],
    ['Proteger la casa y el jardín con lonas', 'Jobsite Protection (Tarps/Ground Cover)'],
    ['Proteger el sitio y registrar la garantía', 'Jobsite Protection & Warranty Registration'],
    ['Lonas para proteger los arbustos', 'Shrub Protection Tarps'],
    // deck
    ['Hojas de OSB de 7/16" para la cubierta (decking)', 'OSB Decking 7/16" × 4×8 Sheet'],
    ['Hojas de OSB de 1/2" para la cubierta (decking)', 'OSB Decking 1/2" × 4×8 Sheet'],
    ['Hojas de OSB de 5/8" para la cubierta (decking)', 'OSB Decking 5/8" × 4×8 Sheet'],
    ['Hojas de plywood CDX de 1/2"', 'Plywood 1/2" CDX × 4×8 Sheet'],
    ['Hojas de plywood CDX de 5/8"', 'Plywood 5/8" CDX'],
    ['Cambiar tablas de la cubierta (pino 1x6)', 'Board Decking Replacement (1x6 Pine)'],
    ['Reparar la estructura (vigas o cerchas)', 'Structural Repair (Rafter/Truss)'],
    ['Reparación de carpintería', 'Carpentry Repair Labor (HR)'],
    ['Reparar madera podrida en la fascia y el sofito', 'Rot Repair Fascia/Soffit (HR)'],
    ['Tabla de fascia 1x6 de pino con primer', 'Fascia Board 1x6 Pine Primed'],
    // underlayment
    ['Base sintética (underlayment)', 'Synthetic Underlayment Standard'],
    ['Base sintética premium (underlayment)', 'Premium Synthetic Underlayment'],
    ['Base sintética para alta temperatura (underlayment)', 'High-Temperature Synthetic Underlayment'],
    ['Base sintética GAF FeltBuster (underlayment)', 'GAF FeltBuster Synthetic Underlayment'],
    ['Base sintética GAF Tiger Paw (underlayment)', 'GAF Tiger Paw Synthetic Underlayment'],
    ['Base transpirable GAF Deck-Armor (underlayment)', 'GAF Deck-Armor Breathable Underlayment'],
    ['Base sintética TAMKO Synthetic Guard (underlayment)', 'TAMKO Synthetic Guard Underlayment'],
    ['Base sintética TAMKO Synthetic Guard Plus (underlayment)', 'TAMKO Synthetic Guard Plus Underlayment'],
    ['Papel de fieltro de 15 lb (felt)', '15lb Asphalt-Saturated Felt'],
    ['Papel de fieltro de 30 lb (felt)', '30lb Asphalt-Saturated Felt'],
    ['Membrana contra hielo y agua (ice & water) en los aleros', 'Ice & Water Shield (Eave Protection)', 'Ice & Water Shield at Eaves (Code Upgrade)'],
    ['Membrana contra hielo y agua (ice & water) para alta temperatura', 'Ice & Water Shield High-Temp'],
    ['Membrana contra hielo y agua (ice & water) GAF WeatherWatch', 'GAF WeatherWatch Ice & Water'],
    ['Membrana contra hielo y agua (ice & water) GAF StormGuard', 'GAF StormGuard Ice & Water'],
    ['Membrana contra hielo y agua (ice & water) TAMKO Moisture Guard', 'TAMKO Moisture Guard Ice & Water'],
    ['Membrana contra hielo y agua (ice & water) TAMKO Moisture Guard, en toda la cubierta', 'TAMKO Moisture Guard Ice & Water, Full Deck'],
    // shingle parts
    ['Tira de arranque (starter)', 'Starter Strip Shingles'],
    ['Tira de arranque autoadhesiva (starter)', 'Peel-and-Stick Starter Strip Premium'],
    ['Tira de arranque GAF Pro-Start (starter)', 'GAF Pro-Start Starter Strip'],
    ['Tira de arranque TAMKO (starter)', 'TAMKO Starter Strip'],
    ['Tejas de cumbrera (ridge cap)', 'Ridge Cap Shingles Architectural'],
    ['Tejas de cumbrera cortadas de 3-tab (ridge cap)', 'Ridge Cap Shingles (3-Tab Cut)'],
    ['Tejas de cumbrera premium (ridge cap)', 'Premium Designer Ridge Cap'],
    ['Tejas de cumbrera resistentes al granizo (ridge cap)', 'Impact-Rated Ridge Cap'],
    ['Tejas de cumbrera GAF Seal-A-Ridge (ridge cap)', 'GAF Seal-A-Ridge Ridge Cap'],
    ['Tejas de cumbrera GAF TimberTex (ridge cap)', 'GAF TimberTex Ridge Cap'],
    ['Tejas TAMKO para limatesa y cumbrera (hip & ridge)', 'TAMKO Hip & Ridge Shingles'],
    ['Tejas TAMKO Proline para limatesa y cumbrera (hip & ridge)', 'TAMKO Proline Hip & Ridge'],
    ['Tejas de limatesa (hip cap)', 'Hip Cap Shingles'],
    ['Clavos en rollo para techo', 'Coil Roofing Nails Standard'],
    ['Clavos anillados LumaNails (ring-shank)', 'LumaNails Ring-Shank Fasteners'],
    ['Clavos con tapa para la base sintética (cap nails)', 'Cap Nails for Synthetic Underlayment'],
    ['Poner 6 clavos por teja', 'Fastener Upgrade (6 per shingle)'],
    // metal and flashing
    ['Goterón de aluminio (drip edge)', 'Drip Edge Aluminum (F-Style)', 'Drip Edge (Where Local Code Requires It)', 'Drip Edge Upgrade (Code)'],
    ['Goterón de acero galvanizado (drip edge)', 'Drip Edge Galvanized Steel'],
    ['Metal del alero a la canaleta (gutter apron)', 'Gutter Apron (F-5 Profile)'],
    ['Metal para la limahoya, perfil W (valley)', 'Valley Metal W-Profile'],
    ['Metal abierto de aluminio para la limahoya (valley)', 'Valley Metal Open-Style Aluminum'],
    ['Limahoya cerrada con tejas (closed valley)', 'Closed Valley (Shingled)'],
    ['Limahoya cerrada, tejida (woven valley)', 'Closed Valley (Woven)'],   // quotes saved before 2026-12-28
    ['Tapajuntas escalonado de aluminio (step flashing)', 'Step Flashing Aluminum'],
    ['Contratapajuntas (counter flashing)', 'Counter Flashing'],
    ['Tapajuntas de pared frontal (headwall)', 'Headwall Flashing (Apron)'],
    ['Tapajuntas de pared lateral (sidewall)', 'Sidewall Flashing'],
    ['Desviador de agua en la unión de techo y pared (kickout)', 'Kickout Flashing (Diverter)', 'Kickout Flashing at Roof/Wall Junction', 'Kickout Flashing at Roof/Wall Junction (Code)'],
    ['Juego de tapajuntas para la chimenea', 'Chimney Flashing Kit (Standard)'],
    ['Mano de obra del detalle de la chimenea', 'Chimney Flash Detail Labor'],
    ['Caballete detrás de la chimenea (cricket), 24" de ancho', 'Chimney Saddle / Cricket (24" wide)'],
    ['Juego de tapajuntas para el tragaluz', 'Skylight Flashing Kit (Standard)'],
    ['Mano de obra del detalle del tragaluz', 'Skylight Flash Detail Labor'],
    ['Bota para tubo de ventilación (pipe boot)', 'Pipe Boot / Plumbing Vent Flashing'],
    ['Bota de plomo para tubo (pipe boot)', 'Pipe Boot Lead'],
    ['Manga para reparar la bota del tubo (retrofit)', 'Pipe Boot Retrofit Sleeve'],
    ['Doblar metal a la medida en el sitio', 'Custom Metal Bending On-Site'],
    // vents
    ['Ventilación de cumbrera de aluminio (ridge vent)', 'Ridge Vent Aluminum'],
    ['Ventilación de cumbrera resistente al granizo (ridge vent)', 'Premium Ridge Vent (Hail-Resistant)'],
    ['Ventila de caja (box vent)', 'Box Vent / Turtle Vent (Standard)'],
    ['Ventila Roofivent Flow para el ático', 'Roofivent Flow Attic Vent'],
    ['Turbina Roofivent Roto para el ático', 'Roofivent Roto Attic Turbine'],
    ['Turbina de viento de 12"', 'Turbine Vent 12" Wind-Driven'],
    ['Ventila eléctrica en el techo', 'Power Vent Roof-Mounted'],
    ['Ventila continua para el sofito (tira de 8")', 'Soffit Vent Continuous (8" strip)'],
    ['Entrada de aire en el alero, debajo de la teja (SmartVent / EdgeVent)', 'SmartVent / EdgeVent Intake (Shingle-Over)'],
    // gutters
    ['Canaleta de aluminio de 5", sin uniones', 'Gutter 5" K-Style Aluminum Seamless'],
    ['Canaleta de aluminio de 6", sin uniones', 'Gutter 6" K-Style Aluminum Seamless'],
    ['Bajante de aluminio de 2x3', 'Downspout 2x3 Aluminum'],
    ['Bajante de aluminio de 3x4', 'Downspout 3x4 Aluminum'],
    ['Ganchos ocultos para la canaleta', 'Gutter Hidden Hangers'],
    ['Tapa final de la canaleta', 'Gutter End Cap'],
    ['Esquina de la canaleta (interior o exterior)', 'Gutter Miter Corner (Inside/Outside)'],
    ['Bloque de concreto para el desagüe (splash block)', 'Splash Block (Concrete)'],
    // labor and safety
    ['Trabajo de detalle', 'Detail Work (Per Hour)'],
    ['Poner lona de emergencia en el techo', 'Emergency Tarp Installation', 'Water Damage Dry-In / Emergency Tarp'],
    ['Soportes para techo (roof jacks), juego de 8', 'Roof Jacks (Set of 8)'],
    ['Equipo de arnés de seguridad', 'Safety Harness System'],
  ];

  // The brand and line are the same in both languages, so only "shingles" is added.
  const SHINGLE = /^((?:GAF Timberline|TAMKO|Owens Corning|CertainTeed|IKO) [A-Za-z][A-Za-z ]*?)(?: \((?:Impact )?Class (\d)(, tested beyond)?\))?$/;
  const NOT_SHINGLE = /\b(synthetic|guard|starter|ridge|hip|ice|water|underlayment|cap|vent)\b/i;

  const UNITS = {
    SQ: ['cuadro', 'cuadros'], LF: ['pie lineal', 'pies lineales'], SF: ['pie cuadrado', 'pies cuadrados'], EA: ['pieza', 'piezas'],
    HR: ['hora', 'horas'], DAY: ['día', 'días'], BUNDLES: ['paquete', 'paquetes'], ROLLS: ['rollo', 'rollos'], BOXES: ['caja', 'cajas'], BOX: ['caja', 'cajas'],
    '10-FT PIECES': ['pieza de 10 pies', 'piezas de 10 pies'], '4-FT PIECES': ['pieza de 4 pies', 'piezas de 4 pies'], '4×8 SHEETS': ['hoja de 4×8', 'hojas de 4×8'],
  };
  const DAYS = { Sunday: 'domingo', Monday: 'lunes', Tuesday: 'martes', Wednesday: 'miércoles', Thursday: 'jueves', Friday: 'viernes', Saturday: 'sábado' };
  const MONTHS = { January: 'enero', February: 'febrero', March: 'marzo', April: 'abril', May: 'mayo', June: 'junio', July: 'julio', August: 'agosto', September: 'septiembre', October: 'octubre', November: 'noviembre', December: 'diciembre' };
  // Headings: both languages on one line, the typed value once.
  const LABELS = { 'JOB SHEET —': 'JOB SHEET / HOJA DE TRABAJO —', 'For:': 'For / Para:', 'Address:': 'Address / Dirección:', 'Map:': 'Map / Mapa:', 'Scope:': 'Scope / Trabajo por hacer:',
    'Work:': 'Work / Trabajo:', 'Notes:': 'Notes / Notas:', 'Materials:': 'Materials / Materiales:' };
  const UNCHECKED = 'ESPAÑOL SIN REVISAR (Spanish not checked yet)';
  const FOLLOW = 'Si algo no está claro, siga el inglés y pregunte antes de empezar.';

  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const key = (s) => str(s).toLowerCase().replace(/\s+/g, ' ');
  const BY = {};
  TERMS.forEach((t) => t.slice(1).forEach((en) => { BY[key(en)] = t[0]; }));

  /** One work or material name → Spanish, or '' when it is not a known name. */
  function name(en) {
    const own = key(en).replace(/, included with the new roof$/, '');   // a low-slope tear-off (job-templates.js lowSlopeAllIn)
    if (Object.prototype.hasOwnProperty.call(BY, own)) return BY[own];
    const p = /^(Economy|Standard|Preferred|Elite|Beyond) roof system \(([\d.]+) SQ(?:, rounded up from [\d.]+ including waste)?\)$/.exec(str(en));
    if (p) return 'Sistema de techo ' + p[1] + ' (' + amount(p[2], 'SQ') + ')';
    const m = SHINGLE.exec(str(en));
    return m && !NOT_SHINGLE.test(m[1]) ? 'Tejas ' + m[1] + (m[2] ? ' (Clase ' + m[2] + ')' : '') : '';
  }
  function amount(qty, unit) {
    const u = UNITS[str(unit).toUpperCase()];
    return u ? qty + ' ' + u[Number(qty) === 1 ? 0 : 1] : '';
  }
  const DATE = '(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday), (January|February|March|April|May|June|July|August|September|October|November|December) (\\d{1,2})';
  const day = (m, i) => DAYS[m[i]] + ' ' + m[i + 2] + ' de ' + MONTHS[m[i + 1]];

  /** The "Roof:" line's parts, all or nothing. */
  function roof(v) {
    const out = [];
    for (const p of v.split(', ')) {
      let m;
      if ((m = /^([\d.]+) SQ with waste$/.exec(p))) out.push(amount(m[1], 'SQ') + ' con desperdicio');
      else if ((m = /^(\d+(?:\.\d+)?\/\d+) pitch$/.exec(p))) out.push('pendiente ' + m[1]);
      else if ((m = /^([\d.]+) stor(?:y|ies)$/.exec(p))) out.push(m[1] + (m[1] === '1' ? ' piso' : ' pisos'));
      else if ((m = /^(\d+) layers? to tear off$/.exec(p))) out.push('quitar ' + m[1] + (m[1] === '1' ? ' capa' : ' capas'));
      else return '';
    }
    return out.join(', ');
  }

  /** One line → { line } the line to print, { es } its Spanish, { missing } when it has none. */
  function read(line) {
    let m;
    if (!str(line)) return { line };
    for (const k of Object.keys(LABELS)) if (line.indexOf(k) === 0) {
      const rest = str(line.slice(k.length));
      return { line: LABELS[k] + (rest ? ' ' + rest : ''), missing: (k === 'Scope:' || k === 'Notes:') && !!rest };
    }
    if ((m = new RegExp('^Start: ' + DATE + '(?: · (.+))?$').exec(line))) return { line, es: 'Empieza: ' + day(m, 1) + (m[4] ? ', ' + m[4] : '') };
    if ((m = new RegExp('^Start: the week of ' + DATE + ' — exact day to follow$').exec(line))) return { line, es: 'Empieza: la semana del ' + day(m, 1) + '. Falta confirmar el día.' };
    if (line === 'Start: date to follow') return { line, es: 'Empieza: falta la fecha' };
    if ((m = new RegExp('^Days: (\\d+)(?: \\(through ' + DATE + '\\))?$').exec(line))) return { line, es: 'Días: ' + m[1] + (m[2] ? ' (hasta el ' + day(m, 2) + ')' : '') };
    if ((m = new RegExp('^Delivery: ' + DATE + '(?: \\((.*)\\))?( — on site)?$').exec(line))) return { line, es: 'Entrega de materiales: ' + day(m, 1) + (m[4] ? ' (' + m[4] + ')' : '') + (m[5] ? ', ya está en el sitio' : '') };
    if (line === 'Access: none noted') return { line, es: 'Acceso: nada anotado' };
    if ((m = /^Access: (.+)$/.exec(line))) return { line: 'Access / Acceso: ' + m[1], missing: true };
    if ((m = /^Color: (.+)$/.exec(line))) return { line };
    if ((m = /^Shingle: (.+)$/.exec(line))) return { line: 'Shingle / Teja: ' + m[1] };
    if ((m = /^Roof: (.+)$/.exec(line))) { const es = roof(m[1]); return es ? { line, es: 'Techo: ' + es } : { line, missing: true }; }
    if ((m = /^- …and (\d+) more$/.exec(line))) return { line, es: '…y ' + m[1] + ' más' };
    // "- 3 rolls — Synthetic Underlayment Standard" (materials)
    if ((m = /^- ([\d.]+) (.+?) — (.+)$/.exec(line))) {
      const n = name(m[3]), a = amount(m[1], m[2]);
      return n && a ? { line, es: a + ', ' + n } : { line, missing: true };
    }
    // "- Drip Edge Aluminum (F-Style), 180 LF" (work); a whole job line carries no quantity
    if ((m = /^- (.+?)(?:, ([\d.]+) ([A-Z]{2,3}))?$/.exec(line))) {
      const n = name(m[1]) || (m[2] ? '' : name(line.slice(2))), a = m[2] ? amount(m[2], m[3]) : '';
      return n && (!m[2] || a) ? { line, es: n + (a ? ', ' + a : '') } : { line, missing: true };
    }
    return { line, missing: true };
  }

  /** The job sheet with Spanish under the English. typed(line) → a typed line's machine translation, or ''. */
  function withSpanish(text, checked, typed) {
    const out = [];
    String(text || '').split('\n').forEach((l) => { const r = read(l); out.push(r.line); if (r.es) out.push('   ' + r.es);
      const mt = r.missing && typed ? typed(l) : '';
      if (mt) out.push('   (machine translation) ' + mt);
    });
    return (checked ? '' : UNCHECKED + '\n') + out.join('\n') + '\n\n' + FOLLOW;
  }
  /** The lines the crew will see in English only. */
  const englishOnly = (text) => String(text || '').split('\n').filter((l) => read(l).missing).map((l) => str(l.replace(/^- /, '')));

  const isChecked = (profile) => !!(profile && profile.crewSpanish && Number(profile.crewSpanish.version) === VERSION);
  /** What goes to the crew: Spanish only once this version of the words has been read. */
  const outgoing = (text, profile, typed) => (isChecked(profile) ? withSpanish(text, true, typed) : String(text || ''));

  /** Every word a fluent speaker reads, as plain text. */
  function wordList() {
    const row = (en, es) => en + ' = ' + es;
    return ['Crew sheet words, English = Spanish (list ' + VERSION + ')', ''].concat(
      TERMS.map((t) => row(t[1], t[0])), '',
      Object.keys(UNITS).filter((u) => u !== 'BOX').map((u) => row(u, UNITS[u][1])), '',
      ['roof system = Sistema de techo', 'Class 4 = Clase 4', 'shingles = Tejas', 'Job sheet = Hoja de trabajo', 'For = Para', 'Address = Dirección', 'Map = Mapa', 'Scope = Trabajo por hacer', 'Work = Trabajo', 'Notes = Notas', 'Materials = Materiales', 'Roof = Techo', 'Shingle = Teja', 'with waste = con desperdicio', 'pitch = pendiente', 'stories = pisos', 'layers to tear off = quitar capas',
        'Start = Empieza', 'the week of = la semana del', 'date to follow = falta la fecha', 'Days = Días', 'through = hasta el', 'and 2 more = y 2 más', 'exact day to follow = Falta confirmar el día', 'Delivery = Entrega de materiales', 'on site = ya está en el sitio', 'Access = Acceso', 'none noted = nada anotado',
        'If something is not clear, follow the English and ask before you start = ' + FOLLOW]).join('\n');
  }

  const api = { VERSION, TERMS, UNITS, name, read, withSpanish, englishOnly, isChecked, outgoing, wordList };
  if (typeof module === 'object' && module.exports) module.exports = api;
  const doc = root && root.document;
  if (!doc || root.NBDCrewSpanish) return;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };

  // The typed notes' machine translation (crew-note-es.js): fetched only with its flag on (default off).
  function typedNotes() {
    if (!(root.NBDFlags && root.NBDFlags.enabled('crewNoteTranslate'))) return null;
    if (!root.NBDCrewNoteEs && root.ScriptLoader) root.ScriptLoader.load('/pro/js/crew-note-es.js?v=1');
    return root.NBDCrewNoteEs || null;
  }

  /** Under the job sheet preview (production.js): what the crew gets, and what has no Spanish. */
  function previewNote(text) {
    const mt = typedNotes(), raw = mt ? String(text || '').split('\n').filter((l) => read(l).missing && !mt.of(l)) : [];
    const missing = mt ? englishOnly(raw.join('\n')) : englishOnly(text), done = isChecked(root._companyProfile);
    return (done ? '' : '<div class="pr-warn">Spanish is on for this crew, but nobody fluent has read the words yet. Until the words are marked as read in Settings, this goes out in English only.</div>')
      + (missing.length ? '<div class="pr-muted">These lines stay in English only: ' + esc(missing.join('; ').slice(0, 600)) + '</div>' : '')
      + (mt ? mt.controls(raw) : '')
      + (done ? '' : '<details><summary>See the Spanish copy</summary><pre class="pr-sheet">' + esc(withSpanish(text, false, mt && mt.of)) + '</pre></details>');
  }

  /** The sheet as it goes out, and the note under its preview (production.js). */
  const sheet = (text) => { const mt = typedNotes(); return { text: outgoing(text, root._companyProfile, mt && mt.of), note: previewNote(text) }; };

  // ── Settings › Company Profile › "Crew sheets in Spanish" ─────────────────
  /** The owner (solo, or the company keyed by their uid) or a company admin: the companyProfile writers. */
  function canEdit() {
    const c = root._userClaims || {}, uid = (root._user && root._user.uid) || '', r = String(c.role || '').toLowerCase();
    if (r === 'company_admin' || r === 'admin') return true;
    if (r === 'viewer' || r === 'sales_rep' || r === 'manager') return false;
    return !!uid && (!c.companyId || c.companyId === uid);
  }
  let panel = null;
  function render() {
    const anchor = doc.getElementById('cp_businessLicense');
    const host = anchor && anchor.closest ? anchor.closest('.panel') : null;
    if (!host || !host.parentNode) return;
    if (!panel || !panel.parentNode) {
      panel = doc.createElement('div');
      panel.className = 'panel mb-md';
      host.parentNode.insertBefore(panel, host.nextElementSibling || null);
      panel.addEventListener('click', onClick);
    }
    const s = (root._companyProfile || {}).crewSpanish || {}, done = isChecked(root._companyProfile), edit = canEdit();
    const status = done ? 'Read by ' + (str(s.by) || 'a fluent speaker') + '. Crews with Spanish turned on get both languages.'
      : (Number(s.version) > 0 ? 'The words have changed since they were last read. ' : 'Nobody fluent has read these words yet. ') + 'Until someone does, every crew sheet goes out in English only.';
    panel.innerHTML = '<div class="panel-hdr"><div><div class="panel-label">Optional. Turn Spanish on for a crew in the sub roster. English always stays on the sheet.</div>'
      + '<div class="panel-title">Crew sheets in Spanish</div></div></div>'
      + '<div class="panel-body"><p>' + esc(status) + '</p>'
      + '<details><summary>Read the words</summary><pre class="fs-11">' + esc(wordList()) + '</pre></details>'
      + '<div><button type="button" class="btn btn-ghost" data-cs-act="copy">Copy the word list</button></div>'
      + (!edit ? '<p class="fs-11">Only the owner or an admin can mark the words as read.</p>'
        : done ? '<div><button type="button" class="btn btn-ghost" data-cs-act="clear">Take the mark off</button></div>'
          : '<div class="sf"><label for="cp_crewSpanishBy">Fluent speaker who read them</label><input type="text" id="cp_crewSpanishBy" maxlength="80" autocomplete="off"></div>'
            + '<div><button type="button" class="btn btn-ghost" data-cs-act="mark">Mark the words as read</button></div>') + '</div>';
  }
  async function onClick(e) {
    const b = e.target && e.target.closest && e.target.closest('[data-cs-act]');
    if (!b) return;
    const act = b.dataset.csAct;
    try {
      if (act === 'copy') { await root.navigator.clipboard.writeText(wordList()); toast('Word list copied', 'success'); return; }
      if (!canEdit()) return;
      const by = str((doc.getElementById('cp_crewSpanishBy') || {}).value).slice(0, 80);
      if (act === 'mark' && !by) { toast('Type who read the words', 'error'); return; }
      if (typeof root._saveCompanyProfile !== 'function') { toast('Not saved: the company profile is still loading', 'error'); return; }
      await root._saveCompanyProfile({ crewSpanish: act === 'mark' ? { version: VERSION, by, at: Date.now() } : { version: 0, by: '', at: Date.now() } });
      toast(act === 'mark' ? 'Marked as read' : 'Mark removed', 'success');
      render();
    } catch (err) { toast('That did not work: ' + ((err && err.message) || 'try again'), 'error'); }
  }
  function hook() {
    const prev = root.switchSettingsTab;
    if (typeof prev !== 'function' || prev.__crewEsWrapped) return;
    const wrapped = function () { const out = prev.apply(this, arguments); try { render(); } catch (e) { /* never break the tab switch */ } return out; };
    Object.keys(prev).forEach((k) => { try { wrapped[k] = prev[k]; } catch (_) { /* read-only flag */ } });
    wrapped.__crewEsWrapped = true;
    root.switchSettingsTab = wrapped;
  }
  if (typeof root.addEventListener === 'function') root.addEventListener('nbd:company-profile-loaded', () => { try { render(); } catch (e) { /* the tab hook paints it later */ } });
  root.NBDCrewSpanish = Object.assign({ sheet, previewNote, render }, api);
  hook();
  try { render(); } catch (e) { /* the tab hook paints it later */ }
})(typeof window !== 'undefined' ? window : null);
