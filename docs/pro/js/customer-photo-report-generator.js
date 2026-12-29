

// ============================================
// PHOTO REPORT GENERATOR
// ============================================

let removeDocFromQueue; // module-local (globals Tranche 1 — was window.*)



// ============================================
// DOCUMENT UPLOAD SYSTEM
// ============================================

window._docUploadQueue = [];

window.openDocUploadModal = function() {
  window._docUploadQueue = [];
  updateDocUploadPreview();
  // nbdModal owns visibility + Esc/backdrop close; onClose resets the queue
  // so every dismiss path (button, Esc, backdrop) clears in-progress picks.
  window.nbdModal.open('docUploadModal', { onClose: function() {
    window._docUploadQueue = [];
    updateDocUploadPreview();
  } });
};

window.closeDocUploadModal = function() {
  window.nbdModal.close('docUploadModal');
};

// Document drop zone
document.addEventListener('DOMContentLoaded', () => {
  const dropZone = document.getElementById('docDropZone');
  const fileInput = document.getElementById('docFileInput');
  
  if (dropZone && fileInput) {
    dropZone.addEventListener('click', () => fileInput.click());
    // CRM audit 2026-11-06 (CU-F15): the drop zone is the only way to pick
    // files and it could not be reached by keyboard. It is role="button"
    // tabindex="0" in customer.html; Enter / Space open the picker.
    dropZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
    });

    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('drag-over');
    });
    
    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('drag-over');
    });
    
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
      const files = Array.from(e.dataTransfer.files);
      addDocumentsToQueue(files);
    });
    
    fileInput.addEventListener('change', (e) => {
      const files = Array.from(e.target.files);
      addDocumentsToQueue(files);
    });
  }
});

function addDocumentsToQueue(files) {
  // Dedupe on name+size+lastModified. A drop handler AND a change handler
  // both feed this function, and some gestures fire both for one set of
  // files (programmatically populating the file input does exactly that).
  // Without this guard, adding two files queued four entries and uploaded
  // each of them twice.
  const key = (f) => [f.name, f.size, f.lastModified || 0].join('|');
  // CRM audit 2026-11-06 (CU-F22): a drop bypasses the input's accept=, and
  // there was no size cap. Same list as accept= and the same 20 MB cap as
  // customer-dnd-upload.js; anything else is skipped with a toast.
  const _OK_EXT = /\.(pdf|docx?|xlsx?|jpe?g|png)$/i;
  const _MAX = 20 * 1024 * 1024;
  const _skip = [];
  files = (files || []).filter((f) => {
    if (!_OK_EXT.test(String(f && f.name || ''))) { _skip.push((f && f.name ? f.name : 'file') + ': not a supported type'); return false; }
    if (f.size > _MAX) { _skip.push(f.name + ': too large (max 20 MB)'); return false; }
    return true;
  });
  if (_skip.length && typeof window.showToast === 'function') window.showToast(_skip.join(' · '), 'error');
  const seen = new Set(window._docUploadQueue.map(it => key(it.file)));
  let added = 0;
  files.forEach(file => {
    const k = key(file);
    if (seen.has(k)) return;
    seen.add(k);
    added++;
    window._docUploadQueue.push({
      file: file,
      uploading: false,
      progress: 0
    });
  });
  updateDocUploadPreview();
  return added;
}

function updateDocUploadPreview() {
  const preview = document.getElementById('docUploadPreview');
  const uploadBtn = document.getElementById('uploadDocBtn');
  const countSpan = document.getElementById('uploadDocCount');
  
  // Every element here is optional. This function runs INSIDE the upload
  // loop's try block, so an unguarded null here does not merely skip a label —
  // it aborts the upload and reports it as "Upload failed", which is exactly
  // how a missing count span masqueraded as a broken uploader. A chrome
  // element that has gone missing must never be able to fail the transfer.
  if (window._docUploadQueue.length === 0) {
    if (preview) preview.innerHTML = '';
    if (uploadBtn) uploadBtn.style.display = 'none';
    return;
  }
  if (!preview) return;
  
  if (uploadBtn) uploadBtn.style.display = 'inline-flex';
  if (countSpan) countSpan.textContent = window._docUploadQueue.length;
  
  const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
  preview.innerHTML = window._docUploadQueue.map((item, idx) => {
    const fileName = String(item.file.name || '');
    const fileType = (fileName.split('.').pop() || '').toUpperCase();
    const sizeKb = Number.isFinite(+item.file.size) ? (+item.file.size / 1024).toFixed(1) : '0.0';
    return `
      <div class="preview-item" style="aspect-ratio:auto;padding:12px;display:flex;align-items:center;gap:8px;">
        <div style="opacity:.6;"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="width:32px;height:32px;"><path d="M5 2h7l4 4v11a1 1 0 01-1 1H5a1 1 0 01-1-1V3a1 1 0 011-1z"/><path d="M12 2v4h4"/></svg></div>
        <div style="flex:1;overflow:hidden;">
          <div style="font-size:11px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${esc(fileName)}
          </div>
          <div style="font-size:10px;color:var(--m);">
            ${esc(fileType)} • ${esc(sizeKb)}KB
          </div>
        </div>
        ${item.uploading
          ? `<div style="font-size:10px;color:var(--blue);">${Math.round(Number(item.progress) || 0)}%</div>`
          : `<button type="button" class="preview-remove nbd-remove-doc" data-queue-idx="${idx}">×</button>`
        }
      </div>
    `;
  }).join('');
  preview.querySelectorAll('.nbd-remove-doc').forEach(btn => {
    btn.addEventListener('click', () => removeDocFromQueue(Number(btn.dataset.queueIdx)));
  });
}

removeDocFromQueue = function(index) {
  window._docUploadQueue.splice(index, 1);
  updateDocUploadPreview();
};

// Native alert() blocks the renderer until a human clicks OK. That stalls the
// page for anything driving it programmatically, and per the iOS PWA notes
// elsewhere in this file native dialogs misbehave in standalone mode too.
// Every other surface on this page reports through showToast, so everything
// in this module does the same. Falls back to the console; never blocks.
// kind: 'success' | 'error' | 'warning' | 'info'
function _nbdNotify(msg, kind) {
  if (typeof window.showToast === 'function') { window.showToast(msg, kind || 'info'); return; }
  if (kind === 'error') console.error('[docs]', msg); else console.log('[docs]', msg);
}

window.uploadDocuments = async function() {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  if (window._docUploadQueue.length === 0) return;
  if (!window._customerId) {
    _nbdNotify('Customer ID not found', 'error');
    return;
  }
  
  _setDocUploadBusy(true);
  
  // One try PER FILE (CRM audit 2026-11-06, CU-F02). A single try around the
  // loop stopped the batch at the first refused file, left the files that had
  // already gone up in the queue, and a retry uploaded them again as
  // duplicates. Now every file is attempted, finished ones leave the queue,
  // and only the failed ones stay for a retry.
  try {
    const queue = window._docUploadQueue;
    const total = queue.length;
    let lastErr = null;
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      if (item.done) continue;
      item.uploading = true;
      updateDocUploadPreview();
      try {
        await uploadSingleDocument(item, i);
        item.done = true;
      } catch (err) {
        item.uploading = false;
        item.failed = true;
        lastErr = err;
        console.error('Document upload error:', err);
      }
    }
    const failedItems = queue.filter((it) => !it.done);
    const okCount = total - failedItems.length;
    if (!failedItems.length) {
      _nbdNotify(`Uploaded ${total} file${total === 1 ? '' : 's'}.`, 'success');
      closeDocUploadModal();
    } else {
      // Keep only what still needs sending; a retry never re-sends a done file.
      window._docUploadQueue = failedItems;
      updateDocUploadPreview();
      _nbdNotify(`Uploaded ${okCount} of ${total}. ${failedItems.length} failed: ` +
        ((lastErr && lastErr.message) || 'unknown error') + ' — tap Upload to retry the rest.', 'error');
    }
    if (okCount && window.NBDCustomerDocs) await window.NBDCustomerDocs.refresh();

  } catch (error) {
    console.error('Document upload error:', error);
    _nbdNotify('Upload failed: ' + ((error && error.message) || 'unknown error'), 'error');
  } finally {
    _setDocUploadBusy(false);
  }
};

// Toggle the upload button between its idle and busy labels.
//
// This replaced `uploadBtn.textContent = 'Uploading...'`, which was not a
// cosmetic bug: assigning textContent REPLACES an element's children, so that
// line deleted <span id="uploadDocCount"> out of the button on the very first
// upload. updateDocUploadPreview reads that span two lines later and threw
// "Cannot set properties of null" — inside the try, so it surfaced as a
// generic "Upload failed" and the real cause never reached anyone. Combined
// with the native alert() that froze the page before the message could be
// read, document upload had never once succeeded on this page.
//
// The two labels are sibling spans in customer.html toggled with [hidden], so
// nothing in the button is ever destroyed.
function _setDocUploadBusy(busy) {
  const btn = document.getElementById('uploadDocBtn');
  if (btn) btn.disabled = !!busy;
  const idle = document.getElementById('uploadDocBtnIdle');
  const work = document.getElementById('uploadDocBtnBusy');
  if (idle) idle.hidden = !!busy;
  if (work) work.hidden = !busy;
}

async function uploadSingleDocument(item, index) {
  const file = item.file;
  const timestamp = Date.now();
  // Storage rules require path `docs/{uid}/{file}` — the old
  // `documents/{file}` path is blocked by default-deny. Same
  // root-cause as the photo upload failure.
  const uid = window.auth?.currentUser?.uid;
  if (!uid) throw new Error('Not signed in — cannot upload');
  const safeName = (file.name || 'upload').replace(/[^A-Za-z0-9._-]+/g, '_').substring(0, 120);
  const filename = `${window._customerId}_${timestamp}_${safeName}`;
  const storageRef = window.ref(window.storage, `docs/${uid}/${filename}`);
  
  const uploadTask = window.uploadBytesResumable(storageRef, file);
  
  return new Promise((resolve, reject) => {
    uploadTask.on('state_changed',
      (snapshot) => {
        const progress = (snapshot.bytesTransferred / snapshot.totalBytes) * 100;
        window._docUploadQueue[index].progress = progress;
        updateDocUploadPreview();
      },
      (error) => {
        console.error('Upload error:', error);
        reject(error);
      },
      async () => {
        try {
          const downloadURL = await window.getDownloadURL(uploadTask.snapshot.ref);
          
          // leads/{leadId}/documents is the canonical store (see
          // customer-documents.js). This used to write the top-level
          // `documents` collection, which no other surface on the page read.
          await window.addDoc(window.collection(window.db, 'leads', window._customerId, 'documents'), {
            userId: window.auth.currentUser.uid,
            uploadedBy: window.auth.currentUser.uid,
            url: downloadURL,
            filename: file.name,
            size: file.size,
            type: file.type,
            uploadedAt: window.serverTimestamp(),
            source: 'overview_upload',
            category: 'General'
          });
          
          resolve();
        } catch (error) {
          reject(error);
        }
      }
    );
  });
}

// loadDocuments used to live here, reading the TOP-LEVEL `documents`
// collection (leadId + userId). None of the page's three real document
// writers ever wrote there, so this panel showed "No documents yet" for
// customers with a full stack of contracts and invoices. The store now
// lives in customer-documents.js, which reads leads/{id}/documents and
// merges any surviving legacy rows from the old collection. It publishes
// window.loadDocuments, so the bootstrap call site is unchanged.

// ============================================
// NOTES SYSTEM
// ============================================

window.openNotesModal = function() {
  var t = document.getElementById('noteText');
  if (t) t.value = '';
  window.nbdModal.open('notesModal');
  if (t) t.focus();
};

window.closeNotesModal = function() {
  window.nbdModal.close('notesModal');
};

// Offline (wave-1 field #5, 2026-11-14): addDoc resolves only on the server's
// ack, so with no signal both note savers sat at "Saving…" forever although the
// note was already in Firestore's on-phone queue. 'synced' on the ack, 'queued'
// once the phone is offline or the ack is slow; the write syncs by itself.
function _noteSettle(p) {
  const S = window.NBDOfflineSync;
  if (S && typeof S.settle === 'function') return S.settle(p);
  return Promise.resolve(p).then(() => 'synced');
}
let _noteSaving = false; // the modal's Save: a second tap must not write a second note

window.saveNote = async function() {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  if (_noteSaving) return;
  const noteText = document.getElementById('noteText').value.trim();

  if (!noteText) {
    _nbdNotify('Please enter a note', 'warning');
    return;
  }

  if (!window._customerId) {
    _nbdNotify('Customer ID not found', 'error');
    return;
  }

  const btn = document.querySelector('[data-action="saveNote"]');
  _noteSaving = true;
  if (btn) btn.disabled = true;
  try {
    const sync = await _noteSettle(window.addDoc(window.collection(window.db, 'notes'), {
      leadId: window._customerId,
      userId: window.auth.currentUser.uid,
      text: noteText,
      createdAt: window.serverTimestamp(),
      createdBy: auth.currentUser?.email || 'Unknown'
    }));

    closeNotesModal();
    if (sync === 'queued') {
      // A re-read now could only come from the offline cache, or hang.
      _nbdNotify('Note saved on this phone. It syncs when you have signal.', 'success');
      return;
    }
    // The note is saved. A refresh that fails now must not say "not saved"
    // (the rep would tap again and write a duplicate).
    try {
      await loadNotes(window._customerId);
      const leadSnap = await getDoc(doc(db, 'leads', window._customerId));
      if (leadSnap.exists()) {
        await loadTimeline(window._customerId, leadSnap.data());
      }
    } catch (refreshErr) {
      console.warn('[saveNote] saved; the notes refresh failed:', refreshErr);
    }

  } catch (error) {
    console.error('Error saving note:', error);
    _nbdNotify('Note not saved: ' + ((error && error.message) || 'unknown error'), 'error');
  } finally {
    _noteSaving = false;
    if (btn) btn.disabled = false;
  }
};

// Wave 33: inline quick-add note. Optimistic prepend to the visible
// notesList so the rep sees the note land immediately, then writes
// to Firestore in the background. On success, reload notes from
// source. On failure, remove the optimistic card + restore the
// textarea content + toast.
window.quickAddNote = async function () {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  const input  = document.getElementById('quickNoteInput');
  const send   = document.getElementById('quickNoteSend');
  const status = document.getElementById('quickNoteStatus');
  if (!input) return;
  const text = input.value.trim();
  if (!text) {
    input.focus();
    return;
  }
  if (!window._customerId) {
    if (typeof window.showToast === 'function') window.showToast('No customer selected', 'error');
    return;
  }

  // Lock the form while we save.
  input.disabled = true;
  if (send) { send.disabled = true; send.style.opacity = '0.6'; send.style.cursor = 'wait'; }
  if (status) { status.textContent = 'Saving…'; status.style.color = 'var(--m)'; }

  // Optimistic prepend — temporary card with a pending marker.
  const list = document.getElementById('notesList');
  const tmpId = 'tmp-note-' + Date.now();
  const wasEmpty = list && /class="empty"/.test(list.innerHTML);
  const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
  const bodyHtml = esc(text).replace(/\n/g, '<br>');
  const tmpCard = `
    <div id="${tmpId}" data-tmp="1"
      style="padding:12px;background:var(--s2);border-left:3px solid var(--orange);border-radius:4px;opacity:0.7;">
      <div style="font-size:13px;line-height:1.6;margin-bottom:6px;">${bodyHtml}</div>
      <div style="font-size:10px;color:var(--m);font-style:italic;">Saving…</div>
    </div>`;
  if (list) {
    if (wasEmpty) list.innerHTML = tmpCard;
    else list.insertAdjacentHTML('afterbegin', tmpCard);
  }

  try {
    const sync = await _noteSettle(window.addDoc(window.collection(window.db, 'notes'), {
      leadId: window._customerId,
      userId: window.auth.currentUser.uid,
      text,
      createdAt: window.serverTimestamp(),
      createdBy: window.auth.currentUser?.email || 'Unknown'
    }));

    input.value = '';
    if (sync === 'queued') {
      // Held on the phone: keep the card, say where the note is, skip the
      // re-reads (offline they come from the cache, or hang).
      const tmp = document.getElementById(tmpId);
      const lbl = tmp && tmp.querySelector('div:last-child');
      if (lbl) lbl.textContent = 'Saved on this phone, syncs when you have signal';
      if (status) { status.textContent = 'Saved on this phone ✓'; status.style.color = 'var(--green)'; }
      return;
    }

    // Success: clear the input, flash "Saved", reload from source.
    if (status) {
      status.textContent = 'Saved ✓';
      status.style.color = 'var(--green)';
      setTimeout(() => { if (status.textContent === 'Saved ✓') status.textContent = ''; }, 1800);
    }

    if (typeof loadNotes === 'function') {
      try { await loadNotes(window._customerId); } catch (_) {}
    }
    // Refresh the timeline panel so the new note shows up there too,
    // matching the modal's existing behavior.
    try {
      if (typeof getDoc === 'function' && typeof doc === 'function' && typeof db !== 'undefined') {
        const leadSnap = await getDoc(doc(db, 'leads', window._customerId));
        if (leadSnap.exists() && typeof loadTimeline === 'function') {
          await loadTimeline(window._customerId, leadSnap.data());
        }
      }
    } catch (_) {}
  } catch (e) {
    console.error('[quickAddNote] save failed', e);
    // Roll back: remove the optimistic card, put the text back so
    // the rep doesn't lose what they typed.
    const tmp = document.getElementById(tmpId);
    if (tmp) tmp.remove();
    input.value = text;
    if (status) {
      status.textContent = 'Save failed — try again';
      status.style.color = 'var(--red)';
    }
    if (typeof window.showToast === 'function') {
      window.showToast('Note save failed: ' + (e.message || 'unknown'), 'error');
    }
  } finally {
    input.disabled = false;
    if (send) { send.disabled = false; send.style.opacity = ''; send.style.cursor = ''; }
    input.focus();
  }
};

// Wire Cmd/Ctrl+Enter on the quick-note input. Listens lazily so it
// works even if the textarea wasn't in the DOM at parse time.
document.addEventListener('keydown', function (ev) {
  if (ev.target && ev.target.id === 'quickNoteInput'
      && ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
    ev.preventDefault();
    if (typeof window.quickAddNote === 'function') window.quickAddNote();
  }
});

async function loadNotes(leadId) {
  try {
    // leadId-only (no author filter) so the notes panel shows the whole lead's
    // activity, incl. teammates' notes; the /notes rule authorizes by parent
    // lead. Sort createdAt desc in JS (no [leadId, createdAt] composite index).
    const noteSnap = await getDocs(
      query(collection(db, 'notes'), where('leadId', '==', leadId))
    );
    const _ms = (v) => (v && v.toDate ? v.toDate().getTime() : (v ? new Date(v).getTime() : 0)) || 0;
    const notes = noteSnap.docs
      .map(d => d.data())
      .sort((a, b) => _ms(b.createdAt) - _ms(a.createdAt));

    if (typeof window.nbdTitleCount === 'function') {
      window.nbdTitleCount('notesPanelTitle', 'Notes', notes.length);
    }

    if (!notes.length) {
      document.getElementById('notesList').innerHTML = `
      <div class="empty">
        <div class="empty-icon"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="width:13px;height:13px;vertical-align:middle;"><path d="M4 3h12a1 1 0 011 1v10l-4 4H4a1 1 0 01-1-1V4a1 1 0 011-1z"/><path d="M13 14v4"/><path d="M7 7h6M7 10h3"/></svg></div>
        <div>No notes yet — type one in the box above and hit Send.</div>
      </div>
    `;
      return;
    }

    const esc = window.nbdEsc || (s => String(s == null ? '' : s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
    const html = notes.map(note => {
      const createdDate = note.createdAt?.toDate ? note.createdAt.toDate() : new Date();
      const timeAgo = getTimeAgo(createdDate);

      // Escape every user-controlled field. Preserve newlines in the note body
      // by escaping first then converting \n → <br>.
      const bodyHtml = esc(note.text).replace(/\n/g, '<br>');
      return `
        <div style="
          padding:12px;
          background:var(--s2);
          border-left:3px solid var(--orange);
          border-radius:4px;
        ">
          <div style="font-size:13px;line-height:1.6;margin-bottom:6px;">
            ${bodyHtml}
          </div>
          <div style="font-size:10px;color:var(--m);">
            ${esc(note.createdBy)} • ${esc(timeAgo)}
          </div>
        </div>
      `;
    }).join('');

    document.getElementById('notesList').innerHTML = html;
  } catch (e) {
    console.error('Error loading notes:', e);
    // CRM audit 2026-11-06 (CU-F09): a failed read is not "no notes".
    const _nl = document.getElementById('notesList');
    if (_nl) _nl.innerHTML = '<div class="empty"><div>Could not load notes. Refresh to try again.</div></div>';
  }
}

function getTimeAgo(date) {
  const seconds = Math.floor((new Date() - date) / 1000);
  
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
  
  return date.toLocaleDateString();
}

// ============================================
// ESTIMATE SYSTEM
// ============================================

// Log Estimate line items (2026-12-14, J-021 Bug 13): free text + one flat
// price per line; the estimate total is their sum in cents
// (log-estimate-lines.js). With no lines the single Amount field works as
// before. Rows are built as DOM nodes, values set through .value only.
let _logEstRows = [];
function _logEstHasLines() {
  return _logEstRows.some(r => String(r.text || '').trim() || String(r.price || '').trim());
}
function _syncLogEstTotal() {
  const P = window.NBDLogEstimateLines;
  const amt = document.getElementById('estimateAmount');
  const hint = document.getElementById('estimateLinesTotal');
  if (!P || !amt) return;
  if (!_logEstHasLines()) {
    amt.disabled = false;
    if (hint) hint.textContent = '';
    return;
  }
  let cents = 0;
  _logEstRows.forEach(r => { const c = P.toCents(r.price); if (c !== null && String(r.text || '').trim()) cents += c; });
  amt.value = (cents / 100).toFixed(2);
  amt.disabled = true;
  const parsed = P.parse(_logEstRows);
  if (hint) hint.textContent = parsed.error || ('Estimate total: ' + P.fmtCents(parsed.totalCents) + ' (the sum of the lines)');
}
function _renderLogEstLines() {
  const notes = document.getElementById('estimateNotes');
  let wrap = document.getElementById('estimateLinesWrap');
  if (!wrap) {
    const block = notes && notes.parentNode;
    if (!block || !block.parentNode) return;
    wrap = document.createElement('div');
    wrap.id = 'estimateLinesWrap';
    wrap.className = 'qq-field';
    wrap.style.marginBottom = '16px';
    block.parentNode.insertBefore(wrap, block);
  }
  wrap.textContent = '';
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  wrap.appendChild(mk('span', 'ui-label-plain', 'LINE ITEMS (OPTIONAL)'));
  const list = mk('div', 'qq-rows');
  _logEstRows.forEach((row, i) => {
    const r = mk('div', 'qq-row');
    const t = mk('input', 'ui-input'); t.type = 'text'; t.maxLength = 600; t.placeholder = 'Work description';
    t.setAttribute('aria-label', 'Line ' + (i + 1) + ' description'); t.value = row.text;
    t.addEventListener('input', () => { row.text = t.value; _syncLogEstTotal(); });
    const p = mk('input', 'ui-input qq-price'); p.type = 'text'; p.placeholder = '$0.00'; p.setAttribute('inputmode', 'decimal');
    p.setAttribute('aria-label', 'Line ' + (i + 1) + ' price'); p.value = row.price;
    p.addEventListener('input', () => { row.price = p.value; _syncLogEstTotal(); });
    const rm = mk('button', 'ui-btn-quiet ui-btn-sm qq-rm', 'Remove'); rm.type = 'button';
    rm.setAttribute('aria-label', 'Remove line ' + (i + 1));
    rm.addEventListener('click', () => { _logEstRows.splice(i, 1); _renderLogEstLines(); });
    r.appendChild(t); r.appendChild(p); r.appendChild(rm);
    list.appendChild(r);
  });
  const add = mk('button', 'btn btn-ghost btn-sm', '+ Add line'); add.type = 'button';
  add.setAttribute('data-log-est-add', '1');
  add.addEventListener('click', () => {
    _logEstRows.push({ text: '', price: '' });
    _renderLogEstLines();
    const rows = wrap.querySelectorAll('.qq-row input');
    if (rows.length >= 2 && rows[rows.length - 2].focus) rows[rows.length - 2].focus();
  });
  list.appendChild(add);
  wrap.appendChild(list);
  const hint = mk('div', 'ui-hint'); hint.id = 'estimateLinesTotal'; hint.setAttribute('role', 'status');
  wrap.appendChild(hint);
  _syncLogEstTotal();
}

window.openEstimateModal = function() {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  document.getElementById('estimateAmount').value = '';
  document.getElementById('estimateNotes').value = '';
  // Package names: the stored value stays Good/Better/Best; another company sees its
  // own tier labels (Joe, 2026-12-22, J-006 SWP-016). NBD's are in the page.
  const _TR = window.NBDTenantRules;
  if (_TR && typeof _TR.labelOverride === 'function') {
    Array.prototype.forEach.call(document.querySelectorAll('#estimateType option'), function (o) {
      const lab = _TR.labelOverride(String(o.value).toLowerCase());
      if (lab) o.textContent = lab;
    });
  }
  // Line items (J-021 Bug 13): start with none; "+ Add line" adds a row.
  _logEstRows = [];
  _renderLogEstLines();
  // The line math loads on first use (no boot tag; customer.html is at its
  // script-tag ceiling).
  if (!window.NBDLogEstimateLines && window.ScriptLoader && typeof window.ScriptLoader.load === 'function') {
    window.ScriptLoader.load('/pro/js/log-estimate-lines.js?v=2').then(_syncLogEstTotal, function () {});
  }
  // Number, date, status, valid-through, source PDF (CRM-004, customer-estimate-log.js).
  if (window.NBDEstimateLog) window.NBDEstimateLog.resetForm();
  // onClose clears the working estimate id on any dismiss (mirrors the
  // create-modal reset in customer-bootstrap.module.js's closeEstimateModal).
  window.nbdModal.open('estimateModal', { onClose: function() {
    window._currentEstimateId = null;
  } });
};

window.closeEstimateModal = function() {
  window.nbdModal.close('estimateModal');
};

window.saveEstimate = async function() {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  const type = document.getElementById('estimateType').value;
  let amount = parseFloat(document.getElementById('estimateAmount').value);
  const notes = document.getElementById('estimateNotes').value.trim();
  // Line items: the total is their sum (in cents), never the Amount box.
  let lineItems = null;
  if (typeof _logEstHasLines === 'function' && _logEstHasLines()) {
    if (!window.NBDLogEstimateLines && window.ScriptLoader && typeof window.ScriptLoader.load === 'function') {
      try { await window.ScriptLoader.load('/pro/js/log-estimate-lines.js?v=2'); } catch (_) { /* refused below */ }
    }
    const P = window.NBDLogEstimateLines;
    if (!P) { _nbdNotify('Line items did not load. Refresh the page and try again.', 'error'); return; }
    const parsed = P.parse(_logEstRows);
    if (parsed.error) { _nbdNotify(parsed.error, 'warning'); return; }
    const f = P.recordFields(parsed);
    lineItems = f.lineItems;
    amount = f.amount;
  }

  if (!amount || amount <= 0) {
    _nbdNotify('Enter a valid estimate amount', 'warning');
    return;
  }
  
  if (!window._customerId) {
    _nbdNotify('Customer ID not found', 'error');
    return;
  }
  // CRM-004: the logged estimate's number, date, status, valid-through and
  // source PDF. Absent module (an old cached page) → the old Draft save.
  const _log = window.NBDEstimateLog ? window.NBDEstimateLog.readForm() : { value: {} };
  if (_log.error) {
    _nbdNotify(_log.error, 'warning');
    const _f = _log.focus && document.getElementById(_log.focus);
    if (_f) { try { _f.focus(); } catch (_) {} }
    return;
  }
  
  try {
    const estRef = await window.addDoc(window.collection(window.db, 'estimates'), {
      leadId: window._customerId,
      // The estimates create rule requires userId == auth.uid; omitting it
      // made every Log Estimate from this page PERMISSION_DENIED.
      userId: window.auth?.currentUser?.uid || auth.currentUser?.uid || null,
      // Tenancy. The create rule PERMITS companyId to be absent, so omitting it
      // failed silently at READ time instead: the team estimates listener
      // queries where('companyId','==',claims.companyId), so an estimate logged
      // from this page was invisible to every teammate — the manager's estimate
      // count, the estimates list and the revenue rollups all under-reported it,
      // permanently. Mirrors the canonical writer in dashboard-bootstrap.
      // Solo operators key by uid (the companyId == uid convention).
      companyId: window._userClaims?.companyId
        || window.auth?.currentUser?.uid || auth.currentUser?.uid || null,
      type: type,
      amount: amount,
      // Classic-shape doc (type/amount) written into a collection the rest of
      // the page reads in V2 shape. NBDCustomerEstimateRows.estimateValue /
      // .estimateName prefer grandTotal/title, so mirror both here rather than
      // making every reader special-case the Log Estimate flow.
      grandTotal: amount,
      // Classic-shape lines (dollars, plus amountCents) — the estimate readers
      // and the document line items already read lineItems.
      ...(lineItems ? { lineItems: lineItems } : {}),
      title: type ? `${type} Estimate` : 'Estimate',
      notes: notes,
      status: 'Draft',
      ...(_log.value || {}),
      createdAt: window.serverTimestamp(),
      createdBy: auth.currentUser?.email || 'Unknown'
    });

    // Pipeline wiring: the header Job Value, the Profit panel, pipeline $,
    // the KPI tiles and the leaderboard ALL read lead.jobValue — never the
    // estimates collection — so logging an estimate here used to leave every
    // one of them at zero. Mirrors the canonical stamp-back in
    // dashboard-bootstrap.module.js:_saveEstimate. Best-effort: a lead-write
    // failure must never fail the estimate save the rep just watched succeed.
    try {
      const leadRef = window.doc(window.db, 'leads', window._customerId);
      const leadSnap = await window.getDoc(leadRef);
      if (leadSnap.exists()) {
        const lead = leadSnap.data();
        if (!lead.primaryEstimateId) {
          // First estimate this lead has ever had — unambiguous, stamp it
          // straight through. Only bump a stone-cold "new" lead forward, to
          // Contacted (there is no "quote drafted" stage); never regress a
          // lead already further along the funnel. normalizeStage/stageRole
          // live in dashboard-bootstrap.module.js, which customer.html does
          // NOT load, so both are typeof-guarded and the fallback compares
          // literally — an unrecognized stage is left alone rather than
          // being treated as 'new'.
          const stampUpdate = {
            jobValue: amount,
            primaryEstimateId: estRef.id,
            lastEstimateAt: window.serverTimestamp()
          };
          const stageKey = (typeof window.normalizeStage === 'function')
            ? window.normalizeStage(lead.stage)
            : String(lead.stage || 'new').trim().toLowerCase();
          await window.updateDoc(leadRef, stampUpdate);
          // The New → Contacted bump goes through stage-write.js's
          // commitStageChange like every other stage move (job spine,
          // 2026-10-03): it used to ride along in the plain update above, so
          // the lead got no stageStartedAt, no stageHistory entry, no
          // timeline note and no stage-entry task. Race-guarded; a lead that
          // moved meanwhile is left where it is.
          if (stageKey === 'new') {
            try {
              const { commitStageChange } = await import('./stage-write.js');
              await commitStageChange(window._customerId, 'contacted', lead.stage || null, { jobType: lead.jobType || null });
            } catch (advErr) {
              const m = advErr && advErr.message;
              if (m !== 'STAGE_RACE_NOOP' && m !== 'STAGE_RACE_LOST') console.warn('[saveEstimate] New → Contacted failed:', m);
            }
          }
        } else {
          // Lead already has a primary estimate (this is a revision or a
          // second quote) — don't silently clobber a rep-confirmed number.
          // Same confirm helper the V2 builder uses, falling back to the
          // native confirm() where nbdModal isn't loaded. On reject the
          // estimate still saves; the lead is just left untouched.
          const existingVal = Number(lead.jobValue) || 0;
          const ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
          const usd = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
          const useNew = await ask(
            `This lead's job value is currently ${usd(existingVal)} (from an earlier estimate). ` +
            `Use this new estimate's ${usd(amount)} instead? The estimate is saved either way.`,
            { confirmText: `Use ${usd(amount)}`, cancelText: `Keep ${usd(existingVal)}` }
          );
          if (useNew) {
            await window.updateDoc(leadRef, {
              jobValue: amount,
              primaryEstimateId: estRef.id,
              lastEstimateAt: window.serverTimestamp()
            });
          }
        }
      }
    } catch (stampErr) {
      console.warn('[saveEstimate] lead stamp-back failed:', stampErr);
    }

    _nbdNotify('Estimate created.', 'success');
    closeEstimateModal();
    if (window.loadEstimates) await window.loadEstimates(window._customerId);

    // Reload timeline
    const leadSnap2 = await window.getDoc(window.doc(window.db, 'leads', window._customerId));
    if (leadSnap2.exists()) {
      const fresh = { id: leadSnap2.id, ...leadSnap2.data() };
      // Leads have NO snapshot listener on this page — the stamp-back above
      // changed jobValue/stage on the server and nothing would repaint. Re-seed
      // the in-memory state every other module reads, then hand-repaint the two
      // cells that show it (mirrors saveCustomerEdits in customer-edit-modal.js).
      window._currentLead = fresh;
      window._leadDoc = fresh;
      if (Array.isArray(window._leads)) window._leads = [fresh];
      const _jvCell = document.getElementById('infoJobValue');
      if (_jvCell) _jvCell.textContent = fresh.jobValue ? `$${(Number(fresh.jobValue) || 0).toLocaleString()}` : '—';
      // jobValue feeds the profit-panel margin math → re-render it too
      if (window.ProfitTracker && typeof window.ProfitTracker.renderCostPanel === 'function') {
        try { window.ProfitTracker.renderCostPanel('profitPanel', window._customerId); } catch (e) {}
      }
      if (window.loadTimeline) await window.loadTimeline(window._customerId, fresh);
    }

  } catch (error) {
    console.error('Error saving estimate:', error);
    _nbdNotify('Estimate not saved: ' + ((error && error.message) || 'unknown error'), 'error');
  }
};



// Expose loader functions defined in THIS script block to window scope
// NOTE: loadEstimates and loadTimeline are in the module script — exposed there
window.loadNotes = loadNotes;

