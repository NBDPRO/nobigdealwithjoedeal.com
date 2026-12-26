/**
 * quickmeasure-import.js: read a GAF QuickMeasure report PDF into an estimate.
 *
 * Loaded on first use (2026-12-25, moved out of tools.js) from three places:
 * the V2 / V3 builder, the Job Templates measurements panel, and the hidden
 * classic builder's old button. The first two pass onApply and get the
 * measurements; with none, the classic fields are filled as before.
 *
 * The dialog is a native <dialog>, so it opens above the builder on the
 * dashboard and on the customer page, and Escape and Tab work on their own.
 *
 * reportWaste is the waste the REPORT recommends (Joe: always use it). The
 * builder prices the higher of it and the pitch's own waste (15% floor,
 * Joe 2026-12-19; never below the pitch's, 2026-12-21).
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.NBDQuickMeasure) return;

  let _data = null, _onApply = null, _dlg = null, _run = 0;
  const $ = (id) => document.getElementById(id);
  const toast = (m, k) => { if (typeof window.showToast === 'function') window.showToast(m, k); };

  function build() {
    const d = document.createElement('dialog');
    d.id = 'qmImportModal';
    d.setAttribute('aria-labelledby', 'qmTitle');
    d.className = 'qm-dlg';
    d.innerHTML =
      '<div class="qm-head"><h2 id="qmTitle">Import a QuickMeasure report</h2>' +
        '<button type="button" id="qmClose" class="qm-x" aria-label="Close">✕</button></div>' +
      '<p>Pick the GAF QuickMeasure PDF. The area, lengths, pitch and recommended waste fill in for you to check.</p>' +
      '<label id="qmDropZone" class="qm-drop" for="qmFileInput"><strong>📄 Choose a PDF</strong>' +
        '<span>or drag it here, up to 7.5 MB</span>' +
        '<input type="file" id="qmFileInput" accept="application/pdf,.pdf"></label>' +
      '<div id="qmStatus" class="qm-status" role="status"><div id="qmStatusText"></div></div>' +
      '<div id="qmPreview"><div id="qmPreviewGrid" class="qm-grid"></div></div>' +
      '<button type="button" id="qmApplyBtn" class="qm-use">Use these measurements</button>';
    document.body.appendChild(d);
    const zone = d.querySelector('#qmDropZone'), input = d.querySelector('#qmFileInput');
    d.querySelector('#qmClose').addEventListener('click', close);
    d.querySelector('#qmApplyBtn').addEventListener('click', apply);
    d.addEventListener('close', () => { _run++; });   // a read still running belongs to the closed dialog
    input.addEventListener('change', () => { const f = input.files && input.files[0]; if (f) readFile(f); });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => { zone.classList.remove('over'); });
    zone.addEventListener('drop', (e) => {
      e.preventDefault(); zone.classList.remove('over');
      const f = e.dataTransfer && e.dataTransfer.files[0];
      if (f) readFile(f);
    });
    return d;
  }

  /** opts.onApply(measurements, report): where the numbers go. */
  function open(opts) {
    _data = null; _run++;
    _onApply = (opts && opts.onApply) || null;
    if (!_dlg || !_dlg.isConnected) _dlg = build();
    ['qmStatus', 'qmPreview', 'qmApplyBtn'].forEach((id) => { $(id).style.display = 'none'; });
    $('qmFileInput').value = '';
    const SL = window.ScriptLoader;
    if (SL) SL.load('css/quickmeasure-import.css?v=1');
    if (!_dlg.open) _dlg.showModal();
  }
  function close() { if (_dlg && _dlg.open) _dlg.close(); }

  async function readFile(file) {
    const run = ++_run;
    _data = null;
    const statusEl = $('qmStatus');
    const statusText = $('qmStatusText');
    statusEl.style.display = 'block';
    statusText.textContent = '⏳ Reading PDF...';
    $('qmPreview').style.display = 'none';
    $('qmApplyBtn').style.display = 'none';

    // Track what stage we're at so error messages can be specific
    let stage = 'init';
    let rawResponse = '';

    try {
      // ── Stage 1: pre-flight checks ──
      stage = 'preflight';
      if (!file.type || !file.type.includes('pdf')) {
        throw new Error(`Not a PDF file (got ${file.type || 'unknown type'})`);
      }
      // Cloud Function request body limit is 10 MB. Base64 adds ~33% overhead,
      // so the raw PDF needs to be under ~7.5 MB to fit.
      const mb = (file.size / 1024 / 1024);
      if (mb > 7.5) {
        throw new Error(`PDF too large (${mb.toFixed(1)} MB). Max 7.5 MB — export a lower-res version from Quick Measure and try again.`);
      }
      if (!window.callClaude) {
        throw new Error('Claude proxy not loaded. Refresh the page and try again.');
      }
      if (!window._user?.uid) {
        throw new Error('Not signed in. Please log in and try again.');
      }

      // ── Stage 2: file → base64 ──
      stage = 'reading file';
      const base64 = await new Promise((res, rej) => {
        const reader = new FileReader();
        reader.onload = () => {
          try {
            res(reader.result.split(',')[1]);
          } catch (e) {
            rej(new Error('File read returned invalid data URL'));
          }
        };
        reader.onerror = () => rej(new Error('FileReader failed: ' + (reader.error?.message || 'unknown error')));
        reader.readAsDataURL(file);
      });
      if (!base64 || base64.length < 100) {
        throw new Error('PDF base64 encoding produced empty or truncated data');
      }

      statusText.textContent = 'Reading the measurements…';

      // ── Stage 3: Claude API call ──
      stage = 'Claude API';
      const prompt = `You are parsing a GAF Quick Measure roofing report PDF. Extract ONLY these exact fields and return ONLY valid JSON with no markdown, no explanation, no backticks:
  {
    "address": "full property address",
    "roofArea": number (sq ft, total),
    "roofFacets": number,
    "pitch": "X/12 format predominant pitch e.g. 6/12",
    "ridges": number (ft),
    "hips": number (ft),
    "valleys": number (ft),
    "rakes": number (ft),
    "eaves": number (ft),
    "bends": number (ft),
    "flash": number (ft),
    "step": number (ft),
    "dripEdge": number (ft),
    "leakBarrier": number (ft),
    "ridgeCap": number (ft),
    "starter": number (ft),
    "penetrations": number,
    "suggestedWastePct": number (suggested waste % as integer e.g. 14),
    "squaresAtSuggestedWaste": number
  }
  Return ONLY the JSON object. No other text.`;

      // Sonnet has stronger PDF document extraction than Haiku 4.5 — the
      // accuracy gain on QM reports is worth the token cost. 2026-10-04: this
      // asked for claude-sonnet-4-5-20250929, which claudeProxy's allowlist
      // never held, so every import silently ran on Haiku. Sonnet 5.5 is on the
      // allowlist (functions/handlers/_shared.js ALLOWED_CLAUDE_MODELS).
      const result = await window.callClaude({
        model: 'claude-sonnet-5-5',
        feature: 'qm-import',
        max_tokens: 2000,
        messages: [{
          role: 'user',
          content: [
            { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 } },
            { type: 'text', text: prompt }
          ]
        }]
      });

      if (run !== _run) return;   // closed, or another file picked, meanwhile
      // ── Stage 4: parse response ──
      stage = 'parsing response';
      if (!result) {
        throw new Error('Claude returned empty response');
      }
      if (result.error) {
        throw new Error('Claude API error: ' + (result.error.message || JSON.stringify(result.error)));
      }
      // The first TEXT block — never assume content[0] is text.
      rawResponse = (Array.isArray(result?.content) ? result.content : []).filter((c) => c && c.type === 'text').map((c) => c.text || '').join('') || '';
      if (!rawResponse) {
        throw new Error('Claude response missing content.[0].text — structure: ' + JSON.stringify(result).substring(0, 200));
      }
      // Strip any code fences Claude might add
      const clean = rawResponse.replace(/```json|```/g, '').trim();
      try {
        _data = JSON.parse(clean);
      } catch (parseErr) {
        throw new Error('Claude returned non-JSON response. First 200 chars: ' + clean.substring(0, 200));
      }
      if (!_data || typeof _data !== 'object') {
        throw new Error('Parsed response is not an object: ' + typeof _data);
      }
      if (!(Number(_data.roofArea) > 0)) throw new Error('No roof area found. Is this a QuickMeasure report?');

      statusText.textContent = 'Check these against the report, then use them.';
      renderPreview(_data);

    } catch(err) {
      if (run !== _run) return;
      // Structured log for diagnosis
      console.error('[QM Import] failed at stage:', stage, {
        message: err?.message,
        fileName: file?.name,
        fileSize: file ? (file.size / 1024 / 1024).toFixed(2) + ' MB' : 'n/a',
        fileType: file?.type,
        rawResponsePreview: rawResponse.substring(0, 200)
      });

      // Surface the actual error to the user. Using DOM builders instead
      // of innerHTML so err.message (which can come from Claude API /
      // network / JSON parser) can never smuggle markup into the page.
      // Matches the security posture of the innerHTML sweep in fe24f7e.
      const msg = (err?.message || 'unknown error').substring(0, 300);
      statusText.textContent = '';
      const xmark = document.createTextNode('❌ ');
      const strong = document.createElement('strong');
      strong.textContent = 'Import failed at: ' + stage;
      const br = document.createElement('br');
      const span = document.createElement('span');
      span.style.cssText = 'font-size:11px;color:var(--m);';
      span.textContent = msg;
      statusText.appendChild(xmark);
      statusText.appendChild(strong);
      statusText.appendChild(br);
      statusText.appendChild(span);

    }
  }

  function renderPreview(d) {
    const grid = document.getElementById('qmPreviewGrid');
    const rows = [
      ['Address', d.address],
      ['Roof Area', d.roofArea + ' sq ft'],
      ['Facets', d.roofFacets],
      ['Pitch', d.pitch],
      ['Ridges', d.ridges + ' ft'],
      ['Hips', d.hips + ' ft'],
      ['Valleys', d.valleys + ' ft'],
      ['Rakes', d.rakes + ' ft'],
      ['Eaves', d.eaves + ' ft'],
      ['Drip Edge', d.dripEdge + ' ft'],
      ['Leak Barrier', d.leakBarrier + ' ft'],
      ['Flashing', d.flash + ' ft'],
      ['Step Flashing', d.step + ' ft'],
      ['Ridge Cap', d.ridgeCap + ' ft'],
      ['Suggested Waste', d.suggestedWastePct + '%'],
      ['Squares (w/waste)', d.squaresAtSuggestedWaste],
    ];
    // Build the preview grid with DOM builders so Claude-extracted field
    // values (address, pitch, etc.) cannot smuggle markup into the page.
    // Matches the security posture from the innerHTML sweep in fe24f7e.
    grid.textContent = '';
    rows.filter(([, v]) => v != null && !/^(null|undefined)/.test(v)).forEach(([k, v]) => {
      const card = document.createElement('div');
      card.className = 'qm-cell';
      const label = document.createElement('div');
      label.textContent = k;
      const value = document.createElement('div');
      value.textContent = v == null ? '' : String(v);
      card.appendChild(label);
      card.appendChild(value);
      grid.appendChild(card);
    });
    document.getElementById('qmPreview').style.display = 'block';
    document.getElementById('qmApplyBtn').style.display = 'flex';
  }

  /** The report's fields as the builder's measurement names. A field the report does not give is left out. */
  function toMeasurements(d) {
    const num = (v) => { const n = Number(v); return (v == null || v === '' || !isFinite(n) || n < 0) ? null : n; };
    const rise = /(\d+(?:\.\d+)?)\s*\/\s*12/.exec(String(d.pitch || ''));
    const pct = num(d.suggestedWastePct);
    const wall = [num(d.flash), num(d.step)].filter((v) => v != null);
    const out = {
      rawSqft: num(d.roofArea),
      reportSqft: num(d.roofArea),   // the report's own area, for "(measured)"
      ridgeLf: num(d.ridges),
      hipLf: num(d.hips),
      valleyLf: num(d.valleys),
      rakeLf: num(d.rakes),
      eaveLf: num(d.eaves),
      wallLf: wall.length ? wall.reduce((a, b) => a + b, 0) : null,   // flashing + step flashing, as the Draw tool sends them
      pipes: num(d.penetrations),
      pitch: rise ? Math.min(16, Math.max(3, Math.round(Number(rise[1])))) : null,
      reportWaste: (pct > 0 && pct <= 60) ? Math.round(100 + pct) / 100 : null,
    };
    Object.keys(out).forEach((k) => { if (out[k] == null) delete out[k]; });
    return out;
  }

  /** What the rep is told about waste: the report's, or why it is not the one priced. */
  function wasteNote(reportWaste, priced) {
    if (!(reportWaste > 0)) return 'The report gave no recommended waste, so the pitch sets it.';
    const p = (f) => Math.round((f - 1) * 100) + '%';
    return Math.round(priced * 100) <= Math.round(reportWaste * 100)
      ? 'Waste: ' + p(reportWaste) + ', as the report recommends.'
      : 'The report recommends ' + p(reportWaste) + ' waste. Priced at ' + p(priced) + ', your minimum for this roof.';
  }

  function apply() {
    if (!_data) return;
    const d = _data;
    if (_onApply) { const done = _onApply; close(); done(toMeasurements(d), d); return; }
    // V2 opened over the classic tab, or no classic fields on this page.
    const ui = window.EstimateV2UI, v2 = $('estV2Modal');
    if (v2 && v2.classList.contains('open') && ui && ui.applyImportedMeasurements) {
      ui.applyImportedMeasurements(toMeasurements(d)); close(); return;
    }
    if (!$('estRawSqft') && typeof window.openEstimateV2Builder === 'function') {
      close(); window.openEstimateV2Builder({ importMeasurements: toMeasurements(d) }); return;
    }

    // Populate Step 1 fields
    const addr = document.getElementById('estAddr'); if (addr) addr.value = d.address || '';
    const sqft = document.getElementById('estRawSqft'); if (sqft) { sqft.value = d.roofArea || ''; }
    const ridge = document.getElementById('estRidge'); if (ridge) ridge.value = d.ridges || '';
    const eave = document.getElementById('estEave'); if (eave) eave.value = d.eaves || '';
    const hip = document.getElementById('estHip'); if (hip) hip.value = d.hips || '';

    // Store full QM data on estData for export appendix
    estData._qm = d;

    // Show QM import note
    const qmNote = document.getElementById('qmImportNote');
    if (qmNote) qmNote.style.display = 'block';
    const drawNote = document.getElementById('drawImportNote');
    if (drawNote) drawNote.style.display = 'none';

    // Auto-select pitch in Step 2
    const pitchMap = {
      '4/12': '1.054|4/12', '5/12': '1.083|5/12', '6/12': '1.118|6/12',
      '7/12': '1.158|7/12', '8/12': '1.202|8/12', '9/12': '1.25|9/12',
      '10/12': '1.302|10/12', '11/12': '1.357|11/12', '12/12': '1.414|12/12'
    };
    const pitchKey = (d.pitch || '').replace(/\s/g,'');
    const pitchSel = document.getElementById('estPitch');
    if (pitchSel && pitchMap[pitchKey]) pitchSel.value = pitchMap[pitchKey];

    // Auto-select waste factor closest to suggested
    const wastePct = d.suggestedWastePct || 14;
    const wasteSel = document.getElementById('estWaste');
    if (wasteSel) {
      const wasteMap = [[10,'1.10'],[15,'1.15'],[17,'1.17'],[20,'1.20'],[25,'1.25']];
      const closest = wasteMap.reduce((a,b) => Math.abs(b[0]-wastePct) < Math.abs(a[0]-wastePct) ? b : a);
      wasteSel.value = closest[1];
    }

    updateEstCalc();
    close();
    toast('QuickMeasure numbers applied', 'success');
  }

  window.NBDQuickMeasure = { open, close, toMeasurements, wasteNote };
})();
