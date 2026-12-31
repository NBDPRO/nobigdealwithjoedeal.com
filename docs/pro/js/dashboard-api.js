/**
 * dashboard-api.js — Firestore reads/writes + outbound network
 * calls for the dashboard surface.
 *
 * Extracted from dashboard-main.js (Step 4a — 2026-05-16). Second
 * in the state→api→widgets→ui→actions→main load chain.
 *
 * Lives here (no DOM render, no event wiring):
 *   - photo count cache (Firestore photos query)
 *   - storm alerts pull (weather.gov)
 *   - leaderboard query (Firestore knocks)
 *   - property-intel helpers (fetchPropertyIntel itself lives in property-intel.js)
 *   - Nominatim autocomplete fetch (geocode itself lives in property-intel.js)
 *   - document save + load (Firestore documents collection)
 *   - GDPR export / erasure (Functions)
 *   - portal link share / revoke (Functions)
 *
 * Many functions read from / write to globals defined in
 * dashboard-state.js (currentPhotoLeadId, _piCache, _acCache,
 * _docFile). Don't reorder load — state must initialise first.
 */

// ══════════════════════════════════════════════
// PHOTO COUNTS — Firestore aggregate
// ══════════════════════════════════════════════
async function loadPhotoCounts() {
  if (window._photoCountsLoaded) return window._photoCountByLead;
  try {
    const uid = window._user?.uid;
    if (!uid) return {};
    // One Firestore read — all photos owned by this user. We only
    // need the leadId field, so we don't pull the actual photo data.
    const snap = await getDocs(query(
      collection(db, 'photos'),
      where('userId', '==', uid)
    ));
    const counts = {};
    snap.forEach(d => {
      const data = d.data();
      const lid = data.leadId;
      if (lid) counts[lid] = (counts[lid] || 0) + 1;
    });
    window._photoCountByLead = counts;
    window._photoCountsLoaded = true;
    return counts;
  } catch (e) {
    console.warn('[Photos Near Me] loadPhotoCounts failed:', e.message);
    return {};
  }
}

// ══════════════════════════════════════════════
// LEADERBOARD — Firestore knocks query
// ══════════════════════════════════════════════
async function renderLeaderboard(){
  const WON = ['closed','install_complete','final_photos','final_payment','deductible_collected','Complete'];
  const leads = window._leads || [];
  const db = window._db || window.db;
  const uid = window._user?.uid;
  const lbEl = document.getElementById('lbRows');
  if (!lbEl) return;

  // Metrics audit F4: attribute by the lead's OWNER (userId), never by
  // display name. The old `repName || viewer's displayName` keying folded
  // every unlabeled lead into whichever account was looking at the screen —
  // and with team visibility shipping the whole tenant book, a manager
  // opening the leaderboard absorbed every teammate's repName-less leads.
  // repName is display-only now: best repName seen on that owner's leads,
  // else "You" for the viewer, else a short owner tag for a teammate.
  const wonRole = (l) => {
    const r = l._stageRole
      || (typeof window.stageRole === 'function' ? window.stageRole(l._stageKey || l.stage) : '');
    // F8: in-production (job role) is won money, same as crm closedRev.
    if (r) return r === 'won' || r === 'job';
    return WON.includes(l._stageKey || l.stage || '');
  };
  const reps = {};
  const rep = (owner) => reps[owner] || (reps[owner] = { owner, name: '', leads: 0, won: 0, revenue: 0, knocks: 0, wonRows: [] });
  // Customers counted once each; wins and revenue per JOB (multi-job,
  // 2026-09-30: a customer's second won job is its own deal).
  leads.filter(l => !l.deleted).forEach(l => {
    const r = rep(l.userId || '(unknown)');
    if (!r.name && l.repName) r.name = l.repName;
    r.leads++;
  });
  const _recs = (window.NBDJobs && typeof window.NBDJobs.recordsFor === 'function') ? window.NBDJobs.recordsFor(leads) : leads;
  _recs.filter(l => !l.deleted).forEach(l => {
    if (!wonRole(l)) return;
    const r = rep(l.userId || '(unknown)');
    r.won++;
    r.revenue += parseFloat(l.jobValue) || 0;
    r.wonRows.push(l);
  });
  // Teammate names from the company roster (team-names.js). Without it a rep
  // whose leads carry no repName showed as "Teammate Y6HCf6" — a uid fragment
  // (CRM sweep R14, 2026-09-28). A refused roster read falls back as before.
  if (window.NBDTeamNames) { try { await window.NBDTeamNames.load(); } catch (_) {} }
  // Each rep's Roof Rep look (characters wave 11): best effort, a miss keeps the initials.
  if (window.NBDTeamNames && window.NBDTeamNames.loadAvatars) { try { await window.NBDTeamNames.loadAvatars(); } catch (_) {} }
  Object.values(reps).forEach(r => {
    if (r.name) return;
    const rosterName = window.NBDTeamNames ? window.NBDTeamNames.nameFor(r.owner) : null;
    if (rosterName) r.name = rosterName;
    else if (r.owner === uid) r.name = window._user?.displayName || 'You';
    else if (r.owner === '(unknown)') r.name = 'Unassigned';
    else r.name = 'Teammate ' + String(r.owner).slice(0, 6);
  });

  // Enrich with knock data. The knocks query is scoped to the VIEWER (the
  // /knocks read rule is owner-or-manager), so the count lands on the
  // viewer's own row only — the old code dumped it on whichever rep
  // happened to be first in object-key order.
  if (db && uid) {
    try {
      const snap = await window.getDocs(window.query(window.collection(db, 'knocks'), window.where('userId', '==', uid)));
      const knockCount = snap.size;
      // Only materialize the viewer's row when there is real knock data —
      // the unconditional insert made the empty state below unreachable and
      // handed a brand-new tenant a gold medal at 0 leads / 0 knocks.
      if (knockCount > 0) {
        if (!reps[uid]) reps[uid] = { owner: uid, name: window._user?.displayName || 'You', leads: 0, won: 0, revenue: 0, knocks: 0 };
        reps[uid].knocks = knockCount;
      }
    } catch (e) { /* knocks may not have index — skip */ }
  }

  // If still empty show a friendly message
  if (!Object.keys(reps).length) {
    lbEl.innerHTML = '<div style="text-align:center;padding:32px 16px;color:var(--m);font-size:13px;"><div style="font-size:28px;margin-bottom:8px;">📊</div>No data yet. Close deals to appear on the leaderboard.</div>';
    return;
  }

  const sorted = Object.values(reps).sort((a, b) => b.won - a.won || b.revenue - a.revenue);
  const medals = ['🥇', '🥈', '🥉'];
  const maxWon = sorted[0]?.won || 1;
  window._lbDrill = {};
  // A row opens its won jobs only when it has some, and (D6) another rep's only for the owner and managers.
  const _boss = _lbBoss(uid);
  sorted.forEach(r => { if (r.won && (_boss || r.owner === uid)) window._lbDrill['rep:' + r.owner] = { title: r.name + ' · won jobs', go: 'crm', goLabel: 'Open CRM', rows: r.wonRows.map(l => ({ t: l.name || l.customerName || [l.firstName, l.lastName].filter(Boolean).join(' ') || 'Customer', s: l.address || (l._stageKey || l.stage || ''), a: parseFloat(l.jobValue) || 0 })) }; });

  const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c])));
  lbEl.innerHTML = sorted.map((r, i) => {
    const rateStr = r.leads ? Math.round(r.won / r.leads * 100) + '%' : '—';
    const revStr = r.revenue > 0 ? '$' + (r.revenue >= 1000 ? (r.revenue / 1000).toFixed(1) + 'K' : Math.round(r.revenue)) : '$0';
    const barW = Math.round((r.won / maxWon) * 100);
    const knockStr = r.knocks > 0 ? ' · ' + Number(r.knocks) + ' doors' : '';
    const fig = Number(r.leads || 0) + ' leads · ' + Number(r.won || 0) + ' won · ' + rateStr + ' close rate' + knockStr;
    const tap = window._lbDrill['rep:' + r.owner];
    const look = (window.NBDTeamNames && window.NBDTeamNames.avatarFor) ? window.NBDTeamNames.avatarFor(r.owner) : null;
    const initials = String(r.name || '?').split(/\s+/).map(w => w[0] || '').join('').toUpperCase().slice(0, 2) || '?';
    const face = (look && window.NBDChibi)
      ? '<canvas class="lb-face" data-lb-face="' + esc(r.owner) + '" width="72" height="72" role="img" aria-label="' + esc(r.name) + '"></canvas>'
      : '<div class="lb-initials" aria-hidden="true">' + esc(initials) + '</div>';
    // The label carries the figures too, so a screen reader hears the whole row and that it opens a list.
    return '<div data-lb-rep="' + esc(r.owner) + '"' + (tap ? ' role="button" tabindex="0" aria-label="' + esc(r.name + ': ' + fig + ' · ' + revStr + ' booked. Opens their won jobs.') + '"' : '') + ' style="display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--br);' + (tap ? 'cursor:pointer;' : '') + '">' +
      '<div style="font-size:20px;width:28px;text-align:center;">' + (medals[i] || '#' + (i + 1)) + '</div>' +
      face +
      '<div style="flex:1;">' +
        '<div style="font-size:13px;font-weight:600;">' + esc(r.name) + '</div>' +
        '<div style="font-size:11px;color:var(--m);">' + esc(fig) + '</div>' +
        '<div style="background:var(--s3);border-radius:4px;height:5px;margin-top:6px;overflow:hidden;"><div style="height:100%;border-radius:4px;background:var(--orange);width:' + barW + '%;transition:width .6s;"></div></div>' +
      '</div>' +
      '<div style="text-align:right;">' +
        '<div style="font-family:\'Barlow Condensed\',sans-serif;font-size:20px;font-weight:700;color:var(--orange);">' + r.won + ' <span style="font-size:11px;color:var(--m);">WON</span></div>' +
        '<div style="font-size:10px;color:var(--m);margin-top:2px;">' + revStr + ' booked</div>' +
      '</div>' +
    '</div>';
  }).join('');
  if (!lbEl._lbBound) {
    lbEl._lbBound = true;
    lbEl.addEventListener('click', _lbTap);
    lbEl.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') _lbTap(ev); });
  }
  // The looks breathe (idle, blink, a fidget every 9 s); a hidden view paints nothing (chibi v6).
  // The faces arrive one after another down the list, 90 ms apart (chibi wave 19).
  if (window.NBDChibi) lbEl.querySelectorAll('canvas[data-lb-face]').forEach((cv, i) => {
    const look = window.NBDTeamNames.avatarFor(cv.getAttribute('data-lb-face'));
    if (look) window.NBDChibi.animate(cv, window.NBDChibi.normalize(look), function () { return { pose: 'idle', crop: 'bust', popDelay: i * 90 }; });
  });
}

// D6: the owner and managers. No role is the owner only on a solo account (no companyId, or the
// person's own uid), the canvasser rule in dashboard-bootstrap.module.js, as in analytics-kpi.js.
function _lbBoss(uid) {
  const c = window._userClaims || {};
  return c.owner === true || (!c.role && (!c.companyId || c.companyId === uid)) || ['owner', 'admin', 'company_admin', 'manager'].includes(c.role);
}

// A rep-row tap opens that rep's won jobs. analytics-kpi.js is lazy (ScriptLoader 'analytics'), so a tap before it
// is in loads it first; one load at a time, and a failed one says so.
function _lbTap(ev) {
  const row = ev.target.closest && ev.target.closest('[data-lb-rep]');
  if (!row) return;
  const k = 'rep:' + row.getAttribute('data-lb-rep');
  const d = window._lbDrill && window._lbDrill[k];
  if (!d) return;
  ev.preventDefault();
  if (window.AnalyticsKPI) { window.AnalyticsKPI.openDrillData(k, d); return; }
  if (_lbTap.busy) return;
  _lbTap.busy = row;
  row.setAttribute('aria-busy', 'true'); row.style.opacity = '.6';
  const done = () => {
    _lbTap.busy = null; row.removeAttribute('aria-busy'); row.style.opacity = '';
    const v = document.getElementById('view-board');
    if (v && !v.classList.contains('active')) return; // left the Leaderboard (Back) while it loaded
    const AK = window.AnalyticsKPI;
    if (AK && AK.openDrillData) AK.openDrillData(k, d);
    else if (typeof showToast === 'function') showToast('Could not open the list. Check your signal and try again.', 'error');
  };
  Promise.resolve(window.ScriptLoader && window.ScriptLoader.loadBundle('analytics')).then(done, done);
}

// ══════════════════════════════════════════════
// PROPERTY INTEL ENGINE — Claude proxy
// ══════════════════════════════════════════════
// County → auditor URL builder
function getAuditorUrl(county, address, nominatimData) {
  const c = (county||'').toLowerCase();
  if(c.includes('hamilton')) {
    // Hamilton County: use address search page
    const a = nominatimData?.address || {};
    const num  = (a.house_number||'').toUpperCase();
    const road = (a.road||a.street||'').toUpperCase().replace(/\s+/g,' ').trim();
    return `https://wedge1.hcauditor.org/search/address/${encodeURIComponent(num)}/${encodeURIComponent(road)}//1/10`;
  }
  if(c.includes('clermont')) {
    return `https://www.wcauditor.org/PropertySearch/`; // fallback — Clermont uses different system
  }
  if(c.includes('warren')) {
    return `https://www.wcauditor.org/PropertySearch/`;
  }
  if(c.includes('butler')) {
    const a = nominatimData?.address || {};
    const num  = (a.house_number||'').toUpperCase();
    const road = (a.road||a.street||'').toUpperCase();
    return `https://propertysearch.bcohio.gov/search/commonsearch.aspx?mode=address`;
  }
  return null;
}

// Determine direct summary URL for Hamilton (most used county)
function getHamiltonSummaryUrl(parcelId) {
  // Hamilton parcel IDs look like: 040-0003-0039-00
  // URL: wedge1.hcauditor.org/view/re/0400003003900/2024/summary
  const clean = parcelId.replace(/-/g,'').replace(/\s/g,'');
  return `https://wedge1.hcauditor.org/view/re/${clean}/2024/summary`;
}

// fetchPropertyIntel(nominatimData, targetElId) lives in property-intel.js only (2026-11-04): this file carried
// an older copy without the Regrid fast path; property-intel.js loads later, so its copy was the one that ran.

// GEOCODE: geocode(q, opts) lives in property-intel.js only (2026-11-04). This file carried an identical
// older copy; property-intel.js loads later, so its copy was the one that ran (CRM speed-up Phase 2, step 1).

// ══════════════════════════════════════════════
// ADDRESS AUTOCOMPLETE — Nominatim suggestions fetch
// ══════════════════════════════════════════════
async function fetchAcSuggestions(inputId, q, onSelect) {
  const drop = document.getElementById('ac-' + inputId);
  if(!drop) return;

  // Cache hit
  if(_acCache[q]) { renderAcDrop(inputId, _acCache[q], onSelect); return; }

  drop.innerHTML = '<div class="ac-spinner">Searching...</div>';
  drop.style.display = 'block';

  try {
    // Bias to Ohio/Cincinnati area for better local results
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=6&addressdetails=1&countrycodes=us&viewbox=-84.9,38.4,-83.6,39.7&bounded=0`;
    const res = await fetch(url);
    const data = await res.json();
    _acCache[q] = data;
    renderAcDrop(inputId, data, onSelect);
  } catch(e) {
    drop.style.display = 'none';
  }
}

// ══════════════════════════════════════════════
// DOCUMENT LIBRARY — Firestore documents
// ══════════════════════════════════════════════
async function saveDocUpload(){
  const name = document.getElementById('docName')?.value.trim();
  const cat  = document.getElementById('docCategory')?.value;
  if(!name||!_docFile){ showToast('Add a name and select a file','error'); return; }
  try {
    const storageRef = window._storage.ref ? window._storage.ref('docs/'+Date.now()+'_'+_docFile.name) : null;
    if(storageRef){
      await uploadBytes(storageRef, _docFile);
      const url = await getDownloadURL(storageRef);
      await addDoc(collection(window._db,'documents'), {name,category:cat,url,fileName:_docFile.name,createdAt:serverTimestamp(),userId:window._user?.uid});
    }
    showToast('Document uploaded!','ok');
    closeUploadDoc();
    loadDocs();
  } catch(e){ showToast('Upload failed — '+e.message,'error'); }
}
async function loadDocs(){
  try {
    const wrap = document.getElementById('uploadedDocsWrap');
    if(!wrap) return;
    const _duid = window._user?.uid;
    if (!_duid) { wrap.innerHTML='<div class="empty"><div class="empty-icon">📁</div>No documents yet.</div>'; return; }
    const snap = await getDocs(query(collection(window._db,'documents'), window.where('userId','==',_duid)));
    const docs = snap.docs.map(d=>({id:d.id,...d.data()}));
    // 2026-12-18: customer-page uploads (signed-doc upload, drag-and-drop,
    // generated docs) live in leads/{leadId}/documents, not in this old
    // top-level list, so they never showed here. List both, for EVERY
    // customer (an older customer's file counts too), reading 25 customers
    // at a time so a big book never fires hundreds of reads at once.
    const _t = (v) => { if(!v) return 0; if(typeof v.toMillis==='function') return v.toMillis(); if(typeof v.seconds==='number') return v.seconds*1000; const n=Date.parse(v); return isNaN(n)?0:n; };
    const leads = (Array.isArray(window._leads) ? window._leads : [])
      .filter(l => l && l.id && !l.deleted);
    for (let i = 0; i < leads.length; i += 25) {
      const perLead = await Promise.all(leads.slice(i, i + 25).map(l =>
        getDocs(collection(window._db,'leads',l.id,'documents'))
          .then(s => s.docs.map(d => ({ id:d.id, ...d.data(), _lead:l })))
          .catch(e => { console.warn('loadDocs: customer documents unreadable', l.id, e && e.message); return []; })));
      perLead.forEach(rows => rows.forEach(d => { if (!d.deleted) docs.push(d); }));
    }
    if(!docs.length){ wrap.innerHTML='<div class="empty"><div class="empty-icon">📁</div>No uploaded documents yet.</div>'; return; }
    docs.sort((a,b) => _t(b.uploadedAt||b.createdAt) - _t(a.uploadedAt||a.createdAt));
    const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c])));
    const btn = 'class="btn btn-ghost" style="font-size:11px;padding:5px 10px;"';
    wrap.innerHTML = docs.map(d=>{
      // Only allow http(s) URLs — prevents javascript: and data: schemes.
      const safeUrl = /^https?:/i.test(d.url || '') ? d.url : '#';
      const l = d._lead;
      const custHref = l ? '/pro/customer.html?id=' + encodeURIComponent(l.id) + '#documentsTab' : '';
      const who = l ? ((((l.firstName||'') + ' ' + (l.lastName||'')).trim()) || l.name || 'Customer') : '';
      const sub = l ? who + (d.source ? ' · ' + String(d.source).replace(/_/g, ' ') : '') : (d.category || '') + ' · ' + (d.fileName || '');
      const open = (l && safeUrl === '#')
        ? `<a href="${esc(custHref)}" ${btn}>Open</a>`
        : `<a href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer" ${btn}>Open</a>`;
      const cust = l && safeUrl !== '#' ? `<a href="${esc(custHref)}" ${btn}>Customer</a>` : '';
      return `
      <div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--br);">
        <div style="font-size:20px;">📄</div>
        <div style="flex:1;"><div style="font-weight:600;font-size:13px;">${esc(d.name || d.title || d.fileName || 'Document')}</div><div style="font-size:10px;color:var(--m);">${esc(sub)}</div></div>
        ${open}${cust}
      </div>`;
    }).join('');
  } catch(e){
    console.error('loadDocs error:',e);
    // CRM audit 2026-11-06 (VW-F53): a failed read is not "no documents".
    const w = document.getElementById('uploadedDocsWrap');
    if (w) w.innerHTML = '<div class="empty"><div class="empty-icon">⚠️</div>Could not load your uploaded documents. Try again in a moment.</div>';
  }
}

// ══════════════════════════════════════════════
// GDPR — Article 20 (export) + Article 17 (erasure)
// ══════════════════════════════════════════════
// D6/D7 from the enterprise-hardening sprint landed the server
// callables but no UI called them. These two helpers fix that.
window._gdprExport = async function () {
  if (!window._user) { if (typeof showToast==='function') showToast('Sign in first','error'); return; }
  // native confirm() is patched to silently return true in PWA mode
  // (standalone-compat.js), so route through nbdConfirm to get a real Cancel.
  // Auto-YES here burns one of the two exports allowed per 24h and mints a
  // signed URL holding every record on the account, live for a day.
  const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
  if (!(await ask('Download a JSON file containing every record tied to your account (profile, leads, estimates, photos, pins, tasks, documents, api_usage). The download link expires in 24 hours.\n\nProceed?'))) return;
  try {
    const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
    const fn = mod.httpsCallable(mod.getFunctions(), 'exportMyData');
    if (typeof showToast==='function') showToast('Building export… this can take up to a minute.', 'info');
    const res = await fn({});
    const url = res && res.data && res.data.url;
    if (!url) throw new Error('No URL returned');
    // Open in a new tab so the user can save the JSON themselves.
    window.open(url, '_blank', 'noopener');
    if (typeof showToast==='function') showToast('✓ Export ready — opening download.', 'success');
  } catch (e) {
    console.error('gdpr export failed', e);
    if (typeof showToast==='function') showToast(e.message || 'Export failed', 'error');
  }
};

window._gdprRequestErasure = async function () {
  if (!window._user) { if (typeof showToast==='function') showToast('Sign in first','error'); return; }
  // A team member (companyId claim pointing at someone else's company) is
  // SUSPENDED, not erased: the server keeps the company's records and their
  // info, and only the owner or an admin can turn them back on (2026-10-08,
  // functions/integrations/erasure-scope.js). Say so before they ask.
  // An owner hand-off keeps the company id (the former owner's uid), so the
  // claim alone can't say who owns it: companies/{id}.ownerId decides, as on
  // the server; the claim comparison stays the fallback.
  const claims = window._userClaims || {};
  let isTeamMember = !!(claims.companyId && claims.companyId !== window._user.uid);
  if (claims.companyId && typeof window.getDoc === 'function' && typeof window.doc === 'function') {
    try {
      const snap = await window.getDoc(window.doc(window._db || window.db, 'companies', claims.companyId));
      const ownerId = snap && snap.exists() ? (snap.data() || {}).ownerId : null;
      if (typeof ownerId === 'string' && ownerId) isTeamMember = ownerId !== window._user.uid;
    } catch (_) { /* keep the claim comparison */ }
  }
  const warning = isTeamMember
    ? 'CLOSE YOUR ACCOUNT?\n\n' +
      'You are on a team, so your account will be SUSPENDED, not deleted: your access ends and you can no longer sign in. ' +
      'Company records (leads, estimates, photos, invoices) stay with your company, along with your account information. ' +
      'Only your company owner or an admin can turn the account back on.\n\n' +
      'We will email you a confirmation link. Nothing changes until you click it within 24 hours.'
    : 'PERMANENTLY DELETE YOUR ACCOUNT?\n\n' +
    'This will delete every lead, estimate, photo, pin, task, note, and profile record you own. ' +
    'Your account will be disabled. This CANNOT be undone.\n\n' +
    'We will email you a confirmation link. The deletion only completes when you click it ' +
    'within 24 hours. If the email doesn\'t arrive, check spam.';
  // native confirm() is patched to silently return true in PWA mode
  // (standalone-compat.js), so route through nbdConfirm to get a real Cancel.
  const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
  if (!(await ask(warning))) return;
  try {
    const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
    const fn = mod.httpsCallable(mod.getFunctions(), 'requestAccountErasure');
    const r = await fn({});
    const suspend = !!(r && r.data && r.data.mode === 'member');
    if (typeof showToast==='function') showToast(suspend
      ? 'Confirmation email sent. Click the link within 24h to suspend your account.'
      : 'Confirmation email sent. Click the link within 24h to complete deletion.', 'success');
  } catch (e) {
    console.error('gdpr erasure request failed', e);
    if (typeof showToast==='function') showToast(e.message || 'Request failed', 'error');
  }
};

// ══════════════════════════════════════════════
// PORTAL LINK — Share / Revoke
// ══════════════════════════════════════════════
// ── Revoke &amp; Regenerate Portal Link ─────────────────
// B4 + B5: first call revokePortalToken to invalidate every live
// token for this lead, then mint a fresh one and open the SMS
// prefilled exactly like _sharePortalLink. Use when a rep suspects
// a link was leaked or forwarded.
window._revokePortalLink = async function (leadId) {
  if (!leadId) return;
  const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
  if (!(await ask('Replace this customer’s link?\n\nThe link they have stops working right away and a new one is made for you to send. To turn it off without a new one, use Turn off link on the customer page.'))) return;
  try {
    const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
    const fns = mod.getFunctions();
    const revoke = mod.httpsCallable(fns, 'revokePortalToken');
    const r = await revoke({ leadId });
    const n = (r && r.data && r.data.revoked) || 0;
    if (typeof showToast === 'function') showToast('Revoked ' + n + ' link(s). Minting a fresh one...', 'info');
    await window._sharePortalLink(leadId); // immediately issue a new one
  } catch (e) {
    console.error('revoke portal failed', e);
    if (typeof showToast === 'function') showToast('Revoke failed: ' + (e.message || 'unknown'), 'error');
  }
};

// ── Share Homeowner Portal Link ─────────────────────
// Mints a portal token via createPortalToken and produces the
// public URL. Copies to clipboard + opens SMS prefilled with the
// link + the homeowner's first name. Expires in 30 days.
// Mint-only portal URL for THIS page. Deliberately separate from
// PortalLinkHelpers.resolveUrl, which hard-throws unless window.CustomerPortal
// is present — and customer-portal.js is loaded on customer.html ONLY, never on
// either dashboard. Anything on the dashboard that needs a portal URL must come
// through here (the createPortalToken callable) or it dies at runtime.
// Side-effect free: no clipboard, no SMS, no share recording — the caller owns
// what happens next, and the caller owns calling PortalLinkHelpers.recordShare.
window._mintPortalUrl = async function (leadId, purpose) {
  if (!leadId) throw new Error('No lead selected');
  const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
  const fns = mod.getFunctions();
  const call = mod.httpsCallable(fns, 'createPortalToken');
  const res = await call({ leadId, ttlDays: 30, purpose });
  const token = res && res.data && res.data.token;
  if (!token) throw new Error('No token returned');
  return location.origin + '/pro/portal.html?token=' + encodeURIComponent(token);
};

window._sharePortalLink = async function (leadId) {
  if (!leadId) { if (typeof showToast==='function') showToast('No lead selected','error'); return; }
  const lead = (window._leads || []).find(l => l.id === leadId);
  if (!lead) { if (typeof showToast==='function') showToast('Lead not found','error'); return; }
  try {
    // R6-3-2 (2026-10-07): the server's "ok to text?" (phone-share.js
    // checkText → phoneTextAction: STOP register, Do Not Text list, consent,
    // texting switch, 8am–9pm homeowner time) is asked BEFORE Messages opens
    // with the link written in. Started now so it runs while the link mints.
    const PS = window.NBDPhoneShare;
    const textCheck = lead.phone
      ? ((PS && typeof PS.checkText === 'function')
        ? PS.checkText({ phone: lead.phone, leadId })
        : Promise.resolve({ ok: false, reason: 'Couldn’t check whether this customer can be texted — reload the page and try again.' }))
      : null;
    const url = await window._mintPortalUrl(leadId);
    // Try clipboard first — falls back to prompt() if denied.
    try { await navigator.clipboard.writeText(url); } catch(e) {}
    if (typeof showToast==='function') showToast('Portal link copied to clipboard', 'success');
    // Offer SMS shortcut if phone on file.
    let usedChannel = 'copy';
    const chk = textCheck ? await textCheck : null;
    if (lead.phone && (!chk || chk.ok !== true)) {
      // Blocked: say why. The link is on the clipboard; no text was opened.
      const why = (chk && chk.reason) || 'Couldn’t check whether this customer can be texted — nothing was sent.';
      if (typeof showToast==='function') showToast(why + ' The portal link is copied — no text was opened.', 'error');
    } else if (lead.phone) {
      const cleanPhone = String(lead.phone).replace(/\D/g, '');
      const first = lead.firstName || lead.fname || '';
      const body = encodeURIComponent(
        `Hi${first ? ' ' + first : ''}, here\'s your project page: ` + url +
        ` — you can see your estimate, sign the contract, or ${window._isNbdPlatformTenant && window._isNbdPlatformTenant() === true ? 'pick a time for your Free Roof Check' : 'book an inspection time'}.`
      );
      window.open('sms:' + cleanPhone + '?&body=' + body, '_self');
      usedChannel = 'sms';
    } else {
      // No phone — surface the URL so the rep can paste manually.
      window.nbdPrompt('Share this link with the homeowner:', url);
    }
    // Audit E: every share entry point must record so W44+ tracking
    // (badges, smart-followup, stale-shares filter, engagement score)
    // actually fires. PortalLinkHelpers patches in-memory cache for
    // instant kanban feedback AND queues the Firestore write.
    if (window.PortalLinkHelpers && typeof window.PortalLinkHelpers.recordShare === 'function') {
      window.PortalLinkHelpers.recordShare(leadId, usedChannel);
    }
  } catch (e) {
    console.error('share portal failed', e);
    if (typeof showToast==='function') showToast('Could not create portal link: ' + (e.message || 'error'), 'error');
  }
};
