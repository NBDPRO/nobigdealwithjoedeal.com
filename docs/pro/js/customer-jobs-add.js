/**
 * customer-jobs-add.js — the customer page's "＋ Add job" sheet, loaded on
 * first use (boot-weight lane, batch 4b, 2026-11-08).
 *
 * Split out of customer-jobs.js, which keeps the Jobs panel on the boot path
 * (it paints in the default Overview tab on every card). Nothing here runs
 * before a rep taps "＋ Add job" or lands on customer.html?id=X#addJob (the
 * duplicate-lead prompt's "Add a job to them" link). customer-jobs.js
 * registers this file as the ScriptLoader bundle `customerjobsadd` and its
 * openAdd loads it, then calls NBDCustomerJobs._openSheet(lead, render).
 *
 * "＋ Add job" writes a new job through NBDJobs.add. The pipeline shows it as
 * its own card; once the current job is closed and paid in full the server
 * (functions/jobs-mirror.js) moves it onto the customer's card.
 *
 * Jo's live test (2026-12-12): the sheet also sets the job's stage (any stage
 * of its job type, default New), its own job address (prefilled with the
 * main address, the other properties offered as suggestions), a completion
 * date (installCompletedAt) and an invoice date (externalInvoice.date, for a
 * job billed outside the CRM, so the won card stops saying "no invoice yet").
 */
(function () {
  'use strict';
  if (window.__nbdCustomerJobsAdd) return;
  window.__nbdCustomerJobsAdd = true;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const J = () => window.NBDJobs;
  const TYPES = [['', 'Not set'], ['insurance', 'Insurance'], ['cash', 'Retail'], ['finance', 'Finance'], ['warranty', 'Warranty'], ['service', 'Service'], ['repair', 'Repair']];

  function canWrite() { return ((window._userClaims || {}).role || '') !== 'viewer'; }

  // ── Add job sheet ───────────────────────────────────────────────────────
  function properties(l) {
    const list = [];
    if (l.address) list.push(l.address);
    (Array.isArray(l.serviceAddresses) ? l.serviceAddresses : []).forEach((a) => { if (a && list.indexOf(a) < 0) list.push(String(a)); });
    return list;
  }

  // l: the lead on the page; render: customer-jobs.js's panel render, which
  // repaints the Jobs panel after a save.
  function openAdd(l, render) {
    if (!l || !J() || !canWrite()) return;
    closeAdd();
    const props = properties(l);
    const ov = document.createElement('div');
    ov.id = 'cjAddSheet';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', 'Add a job');
    ov.style.cssText = 'position:fixed;inset:0;z-index:10050;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px;';
    // Field and label looks: .cj-field / .cj-label in css/ui-primitives.css.
    // novalidate: buildJob's message (which also catches a blank-spaces
    // title) is the one the user sees, not the browser bubble.
    ov.innerHTML = '<form id="cjAddForm" novalidate style="width:100%;max-width:440px;max-height:90vh;overflow:auto;background:var(--s,#111);color:var(--t,#eee);border:1px solid var(--br,#333);border-radius:14px;padding:18px;">'
      + '<div style="font-weight:800;font-size:16px;">＋ Add a job for ' + esc([l.firstName, l.lastName].filter(Boolean).join(' ') || 'this customer') + '</div>'
      + '<div style="font-size:12px;color:var(--m,#9ca3af);margin-top:4px;">It gets its own pipeline card. It moves onto the customer\'s card once the current job is closed and paid in full.</div>'
      + '<label class="cj-label" for="cjTitle">What\'s the job?</label><input id="cjTitle" maxlength="120" required placeholder="e.g. Gutter guards" class="cj-field">'
      + '<label class="cj-label" for="cjType">Job type</label><select id="cjType" class="cj-field">' + TYPES.map((t) => '<option value="' + t[0] + '">' + t[1] + '</option>').join('') + '</select>'
      + '<label class="cj-label" for="cjValue">Value ($)</label><input id="cjValue" type="number" inputmode="decimal" min="0" step="1" placeholder="Optional" class="cj-field">'
      + '<label class="cj-label" for="cjStage">Stage</label><select id="cjStage" class="cj-field">' + stageOptionsHtml('') + '</select>'
      + '<div id="cjStageNote" class="cj-hint" role="status" hidden></div>'
      + '<label class="cj-label" for="cjAddr">Job address</label><input id="cjAddr" maxlength="200" autocomplete="off"' + (props.length > 1 ? ' list="cjAddrList"' : '') + ' value="' + esc(props[0] || '') + '" placeholder="Street, city" class="cj-field">'
      + (props.length > 1 ? '<datalist id="cjAddrList">' + props.map((a) => '<option value="' + esc(a) + '"></option>').join('') + '</datalist>' : '')
      + '<label class="cj-label" for="cjDone">Completion date (optional)</label><input id="cjDone" type="date" class="cj-field">'
      + '<label class="cj-label" for="cjInvDate">Invoice date (optional)</label><input id="cjInvDate" type="date" class="cj-field">'
      + '<div class="cj-hint">Set an invoice date if you billed this job outside the CRM.</div>'
      + '<label class="cj-label" for="cjScope">Scope (optional)</label><textarea id="cjScope" rows="3" maxlength="2000" class="cj-field cj-field-area"></textarea>'
      + '<div id="cjErr" role="alert" style="color:#ef4444;font-size:12px;margin-top:8px;min-height:1em;"></div>'
      + '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px;">'
      + '<button type="button" class="btn" data-cj-cancel style="padding:10px 16px;">Cancel</button>'
      + '<button type="submit" class="btn btn-orange" id="cjSave" style="padding:10px 16px;">Add job</button></div></form>';
    document.body.appendChild(ov);
    ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-cj-cancel]')) closeAdd(); });
    ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAdd(); });
    // The stage list follows the job type (a Service job has its own track).
    const typeSel = ov.querySelector('#cjType');
    const stageSel = ov.querySelector('#cjStage');
    // CRM-009: rebuilding the list used to drop the picked stage back to New.
    // Keep it when the new type's track has it; otherwise say so.
    if (typeSel && stageSel) typeSel.addEventListener('change', () => {
      const was = stageSel.value;
      stageSel.innerHTML = stageOptionsHtml(typeSel.value);
      const keep = keepStageOnTypeChange(was, stageKeysFor(typeSel.value));
      stageSel.value = keep.value;
      const note = ov.querySelector('#cjStageNote');
      if (note) {
        note.hidden = !keep.changed;
        note.textContent = keep.changed ? stageName(was) + ' is not a stage for this job type, so the stage is now ' + stageName(keep.value) + '. Pick another if that is wrong.' : '';
      }
    });
    ov.querySelector('#cjAddForm').addEventListener('submit', (e) => { e.preventDefault(); save(l, props, render); });
    setTimeout(() => { const t = document.getElementById('cjTitle'); if (t) t.focus(); }, 0);
  }

  function closeAdd() { const o = document.getElementById('cjAddSheet'); if (o) o.remove(); }

  // The stages a job of this type can sit at, in pipeline order: the page's
  // own tenant-resolved track (customer-bootstrap's window._leadPipelineFor),
  // else the stock keys. New first, so an untouched sheet still adds a New job.
  const FALLBACK_STAGES = ['new', 'contacted', 'inspected', 'contract_signed', 'install_in_progress', 'install_complete', 'final_payment', 'closed', 'lost'];
  function stageKeysFor(jobType) {
    let keys = null;
    try { if (typeof window._leadPipelineFor === 'function') keys = window._leadPipelineFor({ jobType: jobType || 'insurance' }); } catch (_) { keys = null; }
    keys = (Array.isArray(keys) && keys.length ? keys : FALLBACK_STAGES).filter((k) => typeof k === 'string' && k);
    if (keys.indexOf('new') > 0) keys = ['new'].concat(keys.filter((k) => k !== 'new'));
    else if (keys.indexOf('new') < 0) keys = ['new'].concat(keys);
    return keys;
  }
  // PURE: after a job-type change, the stage to show. The one picked stays
  // when the new track has it; else the track's first (New), changed:true.
  function keepStageOnTypeChange(was, keys) {
    const list = Array.isArray(keys) ? keys : [];
    if (was && list.indexOf(was) !== -1) return { value: was, changed: false };
    const first = list[0] || 'new';
    return { value: first, changed: !!was && was !== first };
  }
  function stageName(k) {
    try { if (typeof window.stageLabel === 'function') { const n = window.stageLabel(k); if (n) return n; } } catch (_) {}
    return String(k).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  }
  function stageOptionsHtml(jobType) {
    return stageKeysFor(jobType).map((k) => '<option value="' + esc(k) + '">' + esc(stageName(k)) + '</option>').join('');
  }

  const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  // 'YYYY-MM-DD' → a real calendar day, or null.
  function dayOk(s) {
    const m = DAY_RE.exec(String(s || ''));
    if (!m) return false;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
  }

  /**
   * PURE: the new job's fields from the form values. → { fields } | { error }.
   * roleOf(stageKey) → the stage's role (window.stageRole on the page); the
   * job store keeps stageRole beside stage, as every stage writer does.
   */
  function buildJob(l, props, v, roleOf) {
    const title = String(v.title || '').trim().slice(0, 120);
    if (!title) return { error: 'Say what the job is.' };
    const fields = { title };
    if (v.jobType) fields.jobType = v.jobType;
    if (String(v.value || '').trim() !== '') {
      const n = Math.round(Number(v.value));
      if (!Number.isFinite(n) || n < 0 || n >= 100000000) return { error: 'Value must be a dollar amount.' };
      fields.jobValue = n;
    }
    const scope = String(v.scope || '').trim();
    if (scope) fields.scopeOfWork = scope.slice(0, 2000);
    // The job address: what the rep typed, else the picked property (older
    // callers), else the main address.
    const typed = String(v.address == null ? '' : v.address).trim().slice(0, 200);
    const idx = Number(v.prop || 0);
    const addr = typed || props[idx] || l.address || '';
    // The house's pin only belongs to the main address.
    const main = addr === l.address;
    fields.property = { address: addr, lat: main && Number.isFinite(l.lat) ? l.lat : null, lng: main && Number.isFinite(l.lng) ? l.lng : null };
    const stage = String(v.stage || '').trim();
    if (stage && stage !== 'new') {
      if (stage.length > 60) return { error: 'Pick a stage from the list.' };
      let role = null;
      try { role = typeof roleOf === 'function' ? roleOf(stage) : null; } catch (_) { role = null; }
      fields.stage = stage;
      fields.stageRole = role || 'active';
    }
    const done = String(v.completedDate || '').trim();
    if (done) {
      if (!dayOk(done)) return { error: 'Completion date isn’t a real date.' };
      const m = DAY_RE.exec(done);
      // Noon local, so no time zone shifts it to the day before.
      fields.installCompletedAt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
    }
    const inv = String(v.invoiceDate || '').trim();
    if (inv) {
      if (!dayOk(inv)) return { error: 'Invoice date isn’t a real date.' };
      fields.externalInvoice = { date: inv };
    }
    return { fields };
  }

  let saving = false;
  async function save(l, props, render) {
    if (saving) return;
    const val = (id) => { const el = document.getElementById(id); return el ? el.value : ''; };
    const b = buildJob(l, props, {
      title: val('cjTitle'), jobType: val('cjType'), value: val('cjValue'), scope: val('cjScope'), prop: val('cjProp'),
      stage: val('cjStage'), address: val('cjAddr'), completedDate: val('cjDone'), invoiceDate: val('cjInvDate'),
    }, typeof window.stageRole === 'function' ? window.stageRole : null);
    const err = document.getElementById('cjErr');
    if (b.error) { if (err) err.textContent = b.error; return; }
    saving = true;
    const btn = document.getElementById('cjSave');
    if (btn) { btn.disabled = true; btn.textContent = 'Adding…'; }
    try {
      await J().add(l, b.fields);
      closeAdd();
      if (typeof window.showToast === 'function') window.showToast('Job added: ' + b.fields.title, 'success');
      if (typeof render === 'function') render(l, J().forLead(l.id));
    } catch (e) {
      if (err) err.textContent = 'Could not add the job: ' + ((e && e.message) || 'try again');
      if (btn) { btn.disabled = false; btn.textContent = 'Add job'; }
    } finally { saving = false; }
  }

  const NS = window.NBDCustomerJobs || (window.NBDCustomerJobs = {});
  NS._openSheet = openAdd;
  NS._buildJob = buildJob;
  NS._stageKeysFor = stageKeysFor;
  NS._keepStageOnTypeChange = keepStageOnTypeChange;
})();
