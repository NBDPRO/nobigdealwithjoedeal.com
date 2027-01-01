/**
 * stage-gate-sheet.js — the "fill what's missing, then move" bottom sheet.
 *
 * 2026-10-03 (stage-flow lane). A stage move the required-field gate refuses
 * (crm-stages.js REQUIRED_FIELDS_BY_TYPE) used to show a toast whose only
 * action — "Open full editor" — LEFT the customer page for the dashboard
 * editor. On the installed iPhone app that is a full page load into a modal
 * with ~40 fields to find the one that blocks. Now the customer page opens
 * this sheet instead: it asks ONLY for the missing fields, saves them, and
 * the caller commits the stage move.
 *
 * It also stops asking for what the CRM already knows:
 *   - "Estimate $" (insurance Contract Signed) and "Job Value" are pre-filled
 *     from the lead's PRIMARY estimate when it has a dollar value.
 *   - "Permit Filed" (Materials Ordered) offers "No permit required", which
 *     answers the gate (missingRequiredFields honours lead.permitNotRequired)
 *     and is recorded as such — permitNotRequired:true + a timestamp — never as
 *     a fake "permit filed" stamp.
 * No requirement is dropped: the patch is re-checked against the gate before
 * it is returned, and a field left blank keeps the move blocked.
 *
 * Pure rules (planFields / buildPatch / primaryEstimateValue) are exported
 * for tests (module.exports); the DOM part is window.NBDStageGateSheet.open.
 * CSP-safe: no inline handlers, no style attributes — one delegated listener
 * per open sheet, classes in css/stage-gate-sheet.css (44px targets, 16px
 * inputs so iOS does not zoom, safe-area padding for the standalone app).
 */
(function (root) {
  'use strict';

  const JOB_TYPES = [
    { value: 'insurance', label: 'Insurance' },
    { value: 'cash', label: 'Retail' },
    { value: 'finance', label: 'Finance' },
    { value: 'warranty', label: 'Warranty' },
    { value: 'service', label: 'Service' },
    { value: 'repair', label: 'Repair' },
  ];

  // How each gate field is asked for. Anything not listed is a text box.
  const KIND = {
    jobType: 'jobType',
    // J-041: Funding and Work Type are one pick each, Trades any number.
    fundingType: 'choice', workType: 'choice', trades: 'multi',
    insCarrier: 'text', claimNumber: 'text', policyNumber: 'text', financeCompany: 'text',
    dateOfLoss: 'date',
    // NBD-0308 (2026-12-15): the job schedule — a day plus an optional start
    // and end time, the same lead fields Edit Info's presets write.
    scheduledDate: 'schedule',
    estimateAmount: 'money', jobValue: 'money', loanAmount: 'money', deductibleOrOwedByHO: 'money',
    contractFiledAt: 'filed', warrantyCertFiledAt: 'filed', cocFiledAt: 'filed', aobFiledAt: 'filed',
    permitFiledAt: 'permit',
    // J-122: adjuster stages wait for the homeowner's claim date.
    claimSubmitted: 'claimYes', claimSubmittedDate: 'date',
  };
  // A dollar figure of 0 is not an answer for these (a deductible can be $0).
  const MUST_BE_POSITIVE = ['estimateAmount', 'jobValue', 'loanAmount'];
  const FILED_TEXT = {
    contractFiledAt: 'The signed contract is on file',
    warrantyCertFiledAt: 'The warranty certificate is filed',
    cocFiledAt: 'The certificate of completion is filed',
    aobFiledAt: 'Filed',
  };

  const str = (v) => String(v == null ? '' : v).trim();
  // J-041 lists from job-classification.js (window.NBDJobClass).
  const JC = () => (root && root.NBDJobClass) || null;
  function choicesFor(field) {
    const jc = JC();
    if (!jc) return [];
    return field === 'fundingType' ? jc.FUNDING : field === 'workType' ? jc.WORK_TYPES : field === 'trades' ? jc.TRADES : [];
  }
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function _estValue(est) {
    if (!est) return 0;
    const rows = root && root.NBDCustomerEstimateRows;
    if (rows && typeof rows.estimateValue === 'function') return Number(rows.estimateValue(est)) || 0;
    const v = est.grandTotal != null ? est.grandTotal : est.total != null ? est.total : est.amount;
    const n = Number(String(v == null ? '' : v).replace(/[$,\s]/g, ''));
    return isFinite(n) ? n : 0;
  }

  /** Dollar value of the lead's primary estimate, or null when there is none / it is $0. */
  function primaryEstimateValue(lead, estimates) {
    const id = lead && lead.primaryEstimateId;
    if (!id) return null;
    const est = (estimates || []).find((e) => e && e.id === id && !e.deleted);
    const v = _estValue(est);
    return v > 0 ? Math.round(v * 100) / 100 : null;
  }

  /**
   * The fields to ask for, in gate order, with any value the CRM already has.
   * @returns {Array<{field, kind, label, value, hint}>}
   */
  function planFields(lead, missing, ctx) {
    const c = ctx || {};
    const labelOf = typeof c.labelFor === 'function' ? c.labelFor : (f) => f;
    const fromEstimate = primaryEstimateValue(lead, c.estimates);
    return (missing || []).map((field) => {
      const kind = KIND[field] || 'text';
      const out = { field, kind, label: labelOf(field), value: '', hint: '' };
      if (kind === 'schedule') {
        const l = lead || {};
        out.value = /^\d{4}-\d{2}-\d{2}$/.test(str(l.scheduledDate)) ? str(l.scheduledDate) : '';
        out.start = /^\d{2}:\d{2}$/.test(str(l.scheduledStart)) ? str(l.scheduledStart) : '';
        const dur = Number(l.scheduledDurationMin);
        if (out.start && dur > 0) {
          const m = (Number(out.start.slice(0, 2)) * 60 + Number(out.start.slice(3)) + dur) % 1440;
          out.end = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
        } else out.end = '';
        out.hint = 'Start and end times are optional. Leave them blank for an all-day job.';
      }
      if ((field === 'estimateAmount' || field === 'jobValue') && fromEstimate != null) {
        out.value = String(fromEstimate);
        out.hint = 'From the primary estimate — change it if the number moved.';
      }
      return out;
    });
  }

  /**
   * Turn what the rep entered into the lead patch.
   * @param {object} lead     the lead as stored
   * @param {string} stage    the stage being moved to
   * @param {Array}  fields   planFields() output
   * @param {object} values   field → raw value ('filed' kinds: true/false;
   *                          'permit': 'filed' | 'none')
   * @param {object} [ctx]    { nowIso, missingFn }
   * @returns {{ok:boolean, patch?:object, error?:string, field?:string, missing?:string[]}}
   */
  function buildPatch(lead, stage, fields, values, ctx) {
    const c = ctx || {};
    const nowIso = c.nowIso || new Date().toISOString();
    const v = values || {};
    const patch = {};
    for (const f of fields || []) {
      const raw = v[f.field];
      switch (f.kind) {
        case 'choice': {
          const t = str(raw);
          if (!choicesFor(f.field).some((o) => o.value === t)) return { ok: false, field: f.field, error: 'Pick ' + f.label + '.' };
          patch[f.field] = t;
          break;
        }
        case 'multi': {
          const allowed = choicesFor(f.field).map((o) => o.value);
          const picked = (Array.isArray(raw) ? raw : []).filter((x) => allowed.includes(x));
          if (!picked.length) return { ok: false, field: f.field, error: 'Pick at least one of ' + f.label + '.' };
          // Trades are only ever added: keep what the job already lists.
          const have = Array.isArray((lead || {})[f.field]) ? lead[f.field] : [];
          patch[f.field] = have.concat(picked.filter((x) => !have.includes(x)));
          break;
        }
        case 'jobType': {
          const t = str(raw).toLowerCase();
          if (!JOB_TYPES.some((j) => j.value === t)) return { ok: false, field: f.field, error: 'Pick the job type.' };
          patch.jobType = t;
          break;
        }
        case 'money': {
          const n = Number(str(raw).replace(/[$,\s]/g, ''));
          if (str(raw) === '' || !isFinite(n) || n < 0) return { ok: false, field: f.field, error: 'Enter ' + f.label + ' as a dollar amount.' };
          if (MUST_BE_POSITIVE.includes(f.field) && !(n > 0)) return { ok: false, field: f.field, error: f.label + ' has to be more than $0.' };
          patch[f.field] = Math.round(n * 100) / 100;
          break;
        }
        case 'date': {
          const d = str(raw);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return { ok: false, field: f.field, error: 'Pick a date for ' + f.label + '.' };
          if (f.field === 'claimSubmittedDate' && Date.parse(d + 'T00:00') > Date.now()) return { ok: false, field: f.field, error: 'The date the homeowner submitted the claim can\'t be later than today.' };
          patch[f.field] = d;
          break;
        }
        case 'schedule': {
          const d = str(raw);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return { ok: false, field: f.field, error: 'Pick the day for ' + f.label + '.' };
          patch.scheduledDate = d;
          const hm = /^([01]\d|2[0-3]):([0-5]\d)$/;
          const st = str(v.scheduledStart), en = str(v.scheduledEnd);
          if (st && !hm.test(st)) return { ok: false, field: f.field, error: 'The start time is not a time.' };
          if (en && !hm.test(en)) return { ok: false, field: f.field, error: 'The end time is not a time.' };
          if (en && !st) return { ok: false, field: f.field, error: 'Add a start time to go with the end time.' };
          if (st) patch.scheduledStart = st;
          if (st && en) {
            const mins = (Number(en.slice(0, 2)) * 60 + Number(en.slice(3))) - (Number(st.slice(0, 2)) * 60 + Number(st.slice(3)));
            if (!(mins > 0)) return { ok: false, field: f.field, error: 'The end time has to be after the start time.' };
            patch.scheduledDurationMin = mins;
            patch.scheduledEndDate = null;
          }
          break;
        }
        case 'claimYes': {
          if (raw !== 'yes') return { ok: false, field: f.field, error: raw === 'no' ? 'New adjuster contact can\'t be logged until the homeowner submits the claim.' : 'Say whether the homeowner submitted the claim.' };
          patch[f.field] = 'yes';
          break;
        }
        case 'filed': {
          if (raw !== true) return { ok: false, field: f.field, error: 'Confirm ' + f.label + ' — or cancel and file it first.' };
          patch[f.field] = nowIso;
          break;
        }
        case 'permit': {
          if (raw === 'filed') { patch.permitFiledAt = nowIso; patch.permitNotRequired = false; }
          else if (raw === 'none') { patch.permitNotRequired = true; patch.permitNotRequiredAt = nowIso; }
          else return { ok: false, field: f.field, error: 'Say whether the permit is filed or not required.' };
          break;
        }
        default: {
          const t = str(raw).slice(0, 120);
          if (!t) return { ok: false, field: f.field, error: 'Enter ' + f.label + '.' };
          patch[f.field] = t;
        }
      }
    }
    // J-041: Funding / Work Type set the pipeline track (jobType), as the
    // lead modal does, unless the rep picked a job type here.
    if ((patch.fundingType || patch.workType) && !patch.jobType && JC()) {
      const l = lead || {};
      const t = JC().deriveTrack(patch.fundingType || l.fundingType, patch.workType || l.workType, l.jobType || '');
      if (t && t !== l.jobType) patch.jobType = t;
    }
    // Re-check against the real gate: the sheet can never let a move through
    // that the kanban would refuse.
    if (typeof c.missingFn === 'function') {
      const still = c.missingFn(Object.assign({}, lead || {}, patch, { stage })) || [];
      if (still.length) return { ok: false, patch, missing: still, error: 'Still missing: ' + still.join(', ') };
    }
    return { ok: true, patch };
  }

  // ── DOM ──────────────────────────────────────────────────────────────
  function _fieldHtml(f) {
    const id = 'sgs-f-' + f.field;
    const hint = f.hint ? '<div class="sgs-hint">' + esc(f.hint) + '</div>' : '';
    if (f.kind === 'jobType') {
      return '<div class="sgs-field" data-sgs-field="jobType"><span class="sgs-label">' + esc(f.label) + '</span>' +
        '<div class="sgs-choices">' + JOB_TYPES.map((j) =>
          '<button type="button" class="sgs-choice" data-sgs="pick" data-field="jobType" data-value="' + j.value + '" aria-pressed="false">' + esc(j.label) + '</button>').join('') +
        '</div></div>';
    }
    if (f.kind === 'choice' || f.kind === 'multi') {
      const act = f.kind === 'multi' ? 'toggle' : 'pick';
      return '<div class="sgs-field" data-sgs-field="' + esc(f.field) + '"><span class="sgs-label">' + esc(f.label) + '</span>' +
        '<div class="sgs-choices">' + choicesFor(f.field).map((c) =>
          '<button type="button" class="sgs-choice" data-sgs="' + act + '" data-field="' + esc(f.field) + '" data-value="' + esc(c.value) + '" aria-pressed="false">' + esc(c.label) + '</button>').join('') +
        '</div></div>';
    }
    if (f.kind === 'permit') {
      return '<div class="sgs-field" data-sgs-field="permitFiledAt"><span class="sgs-label">Permit</span>' +
        '<div class="sgs-choices">' +
          '<button type="button" class="sgs-choice" data-sgs="pick" data-field="permitFiledAt" data-value="filed" aria-pressed="false">Permit filed</button>' +
          '<button type="button" class="sgs-choice" data-sgs="pick" data-field="permitFiledAt" data-value="none" aria-pressed="false">No permit required</button>' +
        '</div></div>';
    }
    if (f.kind === 'claimYes') {
      return '<div class="sgs-field" data-sgs-field="claimSubmitted"><span class="sgs-label">Homeowner submitted the claim?</span>' +
        '<div class="sgs-choices">' + [['yes', 'Yes'], ['no', 'Not yet']].map((c) =>
          '<button type="button" class="sgs-choice" data-sgs="pick" data-field="claimSubmitted" data-value="' + c[0] + '" aria-pressed="false">' + c[1] + '</button>').join('') +
        '</div></div>';
    }
    if (f.kind === 'filed') {
      return '<div class="sgs-field" data-sgs-field="' + esc(f.field) + '"><label class="sgs-check" for="' + id + '">' +
        '<input type="checkbox" id="' + id + '" data-field="' + esc(f.field) + '"> <span>' + esc(FILED_TEXT[f.field] || f.label) + '</span></label></div>';
    }
    if (f.kind === 'schedule') {
      return '<div class="sgs-field" data-sgs-field="scheduledDate"><label class="sgs-label" for="' + id + '">' + esc(f.label) + '</label>' +
        '<input class="sgs-input" type="date" id="' + id + '" data-field="scheduledDate" value="' + esc(f.value) + '">' +
        '<div class="sgs-choices">' +
          '<label class="sgs-label" for="sgs-f-scheduledStart">Starts</label>' +
          '<input class="sgs-input" type="time" id="sgs-f-scheduledStart" data-field="scheduledStart" value="' + esc(f.start || '') + '">' +
          '<label class="sgs-label" for="sgs-f-scheduledEnd">Ends</label>' +
          '<input class="sgs-input" type="time" id="sgs-f-scheduledEnd" data-field="scheduledEnd" value="' + esc(f.end || '') + '">' +
        '</div>' + hint + '</div>';
    }
    const type = f.kind === 'date' ? 'date' : 'text';
    const mode = f.kind === 'money' ? ' inputmode="decimal" placeholder="$0.00"' : '';
    return '<div class="sgs-field" data-sgs-field="' + esc(f.field) + '"><label class="sgs-label" for="' + id + '">' + esc(f.label) + '</label>' +
      '<input class="sgs-input" type="' + type + '" id="' + id + '" data-field="' + esc(f.field) + '"' + mode + ' value="' + esc(f.value) + '" autocomplete="off">' + hint + '</div>';
  }

  let _openSheet = null;

  /**
   * Open the sheet. Resolves with the saved patch, or null when cancelled.
   * @param {object} o { lead, stage, stageLabel, missing, estimates, labelFor,
   *                     missingFn(lead) → [], save: async (patch) => void }
   */
  function open(o) {
    if (typeof document === 'undefined') return Promise.resolve(null);
    if (_openSheet) _openSheet.close(null);
    const lead = o.lead || {};
    let fields = planFields(lead, o.missing, o);
    const picks = {};
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.className = 'sgs-root';
      wrap.innerHTML =
        // NBD-0308 (2026-12-15): a stray tap on the dimmed page closed the
        // sheet and the move silently did not happen. Only Cancel or Esc
        // closes it now.
        '<div class="sgs-backdrop"></div>' +
        '<div class="sgs-sheet" role="dialog" aria-modal="true" aria-labelledby="sgsTitle">' +
          '<div class="sgs-grip" aria-hidden="true"></div>' +
          '<h3 class="sgs-title" id="sgsTitle">Before “' + esc(o.stageLabel || o.stage) + '”</h3>' +
          '<p class="sgs-sub">Fill these in and the job moves on.</p>' +
          '<div class="sgs-fields"></div>' +
          '<div class="sgs-err" role="alert" aria-live="assertive"></div>' +
          '<div class="sgs-actions">' +
            '<button type="button" class="sgs-btn sgs-cancel" data-sgs="cancel">Cancel</button>' +
            '<button type="button" class="sgs-btn sgs-save" data-sgs="save">Save &amp; move</button>' +
          '</div>' +
        '</div>';
      const box = wrap.querySelector('.sgs-fields');
      const err = wrap.querySelector('.sgs-err');
      const render = () => {
        // Keep anything typed across a re-plan (job type picked → its fields).
        const typed = {};
        box.querySelectorAll('input[data-field]').forEach((i) => { typed[i.dataset.field] = i.type === 'checkbox' ? i.checked : i.value; });
        box.innerHTML = fields.map(_fieldHtml).join('');
        box.querySelectorAll('input[data-field]').forEach((i) => {
          if (!(i.dataset.field in typed)) return;
          if (i.type === 'checkbox') i.checked = !!typed[i.dataset.field]; else i.value = typed[i.dataset.field];
        });
        box.querySelectorAll('[data-sgs="pick"], [data-sgs="toggle"]').forEach((b) => {
          const p = picks[b.dataset.field];
          const on = Array.isArray(p) ? p.includes(b.dataset.value) : p === b.dataset.value;
          b.classList.toggle('is-on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      };
      const values = () => {
        const out = Object.assign({}, picks);
        box.querySelectorAll('input[data-field]').forEach((i) => { out[i.dataset.field] = i.type === 'checkbox' ? i.checked : i.value; });
        return out;
      };
      let busy = false;
      const close = (result) => {
        if (!wrap.parentNode) return;
        document.removeEventListener('keydown', onKey, true);
        wrap.parentNode.removeChild(wrap);
        document.documentElement.classList.remove('sgs-open');
        _openSheet = null;
        resolve(result);
      };
      const onKey = (e) => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); close(null); } };
      wrap.addEventListener('click', async (e) => {
        const t = e.target && e.target.closest ? e.target.closest('[data-sgs]') : null;
        if (!t || busy) return;
        const act = t.dataset.sgs;
        if (act === 'cancel') { close(null); return; }
        if (act === 'toggle') {
          const cur = Array.isArray(picks[t.dataset.field]) ? picks[t.dataset.field] : [];
          picks[t.dataset.field] = cur.includes(t.dataset.value) ? cur.filter((x) => x !== t.dataset.value) : cur.concat(t.dataset.value);
          err.textContent = '';
          render();
          return;
        }
        if (act === 'pick') {
          picks[t.dataset.field] = t.dataset.value;
          // A job type decides which fields the stage needs — re-plan.
          if (t.dataset.field === 'jobType' && typeof o.missingFn === 'function') {
            const next = (o.missingFn(Object.assign({}, lead, { jobType: t.dataset.value, stage: o.stage })) || []).filter((f) => f !== 'jobType');
            fields = planFields(lead, ['jobType'].concat(next), o);
          }
          err.textContent = '';
          render();
          return;
        }
        if (act === 'save') {
          const res = buildPatch(lead, o.stage, fields, values(), { missingFn: o.missingFn });
          if (!res.ok) {
            err.textContent = res.error || 'Check the fields above.';
            const bad = res.field && box.querySelector('[data-sgs-field="' + res.field + '"] input, [data-sgs-field="' + res.field + '"] button');
            if (bad && bad.focus) { try { bad.focus({ preventScroll: false }); } catch (_) { bad.focus(); } }
            return;
          }
          busy = true;
          t.disabled = true;
          t.textContent = 'Saving…';
          err.textContent = '';
          try {
            // The sub on the job has to be insured to its last day (2026-12-31, production.js dateRefusal).
            const PR = root && root.NBDProduction;
            const no = res.patch.scheduledDate && PR && typeof PR.dateRefusal === 'function' ? await PR.dateRefusal(lead, Object.assign({ stage: o.stage }, res.patch)) : '';
            if (no) { busy = false; t.disabled = false; t.textContent = 'Save & move'; err.textContent = no; return; }
            if (typeof o.save === 'function') await o.save(res.patch);
            close(res.patch);
          } catch (ex) {
            busy = false;
            t.disabled = false;
            t.textContent = 'Save & move';
            err.textContent = 'Could not save: ' + ((ex && (ex.code || ex.message)) || 'unknown error');
          }
        }
      });
      document.addEventListener('keydown', onKey, true);
      render();
      document.body.appendChild(wrap);
      document.documentElement.classList.add('sgs-open');
      _openSheet = { close };
      const first = box.querySelector('input:not([type="checkbox"]), button, input');
      if (first && first.focus) { try { first.focus({ preventScroll: true }); } catch (_) { first.focus(); } }
    });
  }

  const api = { open, planFields, buildPatch, primaryEstimateValue, KIND, JOB_TYPES };
  if (root) root.NBDStageGateSheet = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null);
