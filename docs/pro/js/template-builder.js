/**
 * template-builder.js — /pro/template-builder (2026-12-22, J-055).
 *
 * Signs in, checks the switch (feature flag templateBuilder, off unless
 * feature_flags/_default or feature_flags/{uid} turns it on), and hands the
 * screens (template-builder-ui.js) a store that talks to Firebase:
 *   - companies/{companyId}/docFormats/{id}: the company's templates (kind
 *     'template'), saved looks (kind 'look') and the pages that print around an
 *     estimate (kind 'estimatePages'). Everyone at the company reads
 *     them; the owner, a company_admin or a manager writes them. Nothing is ever
 *     deleted, only archived (firestore.rules docFormatOk).
 *   - a filled copy: the page's HTML in Storage at documents/{uid}/{leadId}/ and a
 *     draft row on the customer's Documents tab, the same two writes the document
 *     generator makes (document-generator.js onPersistFinalized). No download link
 *     is minted and nothing is sent.
 */

import { initializeApp, getApps } from '/assets/vendor/firebase/10.12.2/firebase-app.js';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from '/assets/vendor/firebase/10.12.2/firebase-app-check.js';
import { getAuth, onAuthStateChanged } from '/assets/vendor/firebase/10.12.2/firebase-auth.js';
import { getStorage, ref as storageRef, uploadBytes } from '/assets/vendor/firebase/10.12.2/firebase-storage.js';
import { initializeFirestore, getFirestore, collection, doc, query, where, getDoc, getDocs, addDoc, setDoc, updateDoc, serverTimestamp } from '/assets/vendor/firebase/10.12.2/firebase-firestore.js';
import { getFunctions, httpsCallable } from '/assets/vendor/firebase/10.12.2/firebase-functions.js';
import { connectEmulatorsIfLocal, emulatorAppCheckIfLocal } from './nbd-emulator-connect.js';

const firebaseConfig = {
  apiKey: 'AIzaSyDTrotINzl2YjdGbH25BpC-FPv8i_fXNvg',
  authDomain: 'nobigdeal-pro.firebaseapp.com',
  projectId: 'nobigdeal-pro',
  storageBucket: 'nobigdeal-pro.firebasestorage.app',
  messagingSenderId: '717435841570',
  appId: '1:717435841570:web:c2338e11052c96fde02e7b',
};
const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const _emuAppCheck = await emulatorAppCheckIfLocal(app);
try {
  if (!_emuAppCheck && typeof window.__NBD_APP_CHECK_KEY === 'string' && window.__NBD_APP_CHECK_KEY) {
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(window.__NBD_APP_CHECK_KEY),
      isTokenAutoRefreshEnabled: true,
    });
  }
} catch (_) {}
const auth = getAuth(app);
// Long polling, like the dashboard and the customer page: the default stream drops on phones.
let db;
try { db = initializeFirestore(app, { experimentalForceLongPolling: true }); } catch (_) { db = getFirestore(app); }
const storage = getStorage(app);
const fns = getFunctions(app);
try { await connectEmulatorsIfLocal({ auth, functions: fns, storage, db }); } catch (_) {}
// company-profile.js reads these two to find the signed-in company.
window.db = db;
window.auth = auth;

const B = window.NBDTemplateBuilder;
const EP = window.NBDEstimatePagesCore;
const host = document.getElementById('tbHost');
const isStaff = (role) => role === 'company_admin' || role === 'manager';

function message(text) {
  host.textContent = '';
  const p = document.createElement('p');
  p.className = 'tb-status';
  p.setAttribute('role', 'status');
  p.textContent = text;
  host.appendChild(p);
}
async function flagOn(uid) {
  const read = (id) => getDoc(doc(db, 'feature_flags', id)).then((s) => (s.exists() ? s.data() : {}));
  const [all, mine] = await Promise.allSettled([read('_default'), read(uid)]);
  if (all.status !== 'fulfilled') throw all.reason;
  return Object.assign({}, all.value, mine.status === 'fulfilled' ? mine.value : {}).templateBuilder === true;
}
const localDay = () => {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
function savedText(ts) {
  const d = ts && typeof ts.toDate === 'function' ? ts.toDate() : null;
  return d ? 'Changed ' + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}

function makeStore(user, claims, profileLoaded) {
  const uid = user.uid;
  const role = claims.role || '';
  const companyId = String(claims.companyId || uid);
  const formats = () => collection(db, 'companies', companyId, 'docFormats');
  const canEdit = role !== 'viewer' && (companyId === uid || isStaff(role));
  // Never another company's name or logo on this company's page: see B.pageBrand.
  const pageBrand = () => B.pageBrand({
    brand: window._brand ? window._brand() : null,
    loaded: profileLoaded,
    isPlatform: !!(window._isNbdPlatformTenant && window._isNbdPlatformTenant()),
    platformName: ((window.NBD_COMPANY_PROFILE_DEFAULTS || {}).brand || {}).legalName || '',
  });
  const stamp = () => ({ updatedAt: serverTimestamp(), updatedBy: uid });

  return {
    canEdit,
    fileable: role !== 'viewer',
    pdfHref: '/pro/pdf-templates',
    notice: pageBrand().known ? '' : (profileLoaded
      ? 'Your company name isn’t set yet. Add it in Settings, Company Profile, so it prints at the top of your pages.'
      : 'Your company’s name and logo couldn’t be loaded. Reload before you print or save a page.'),
    brand() {
      const b = pageBrand();
      return {
        brand: b.brand,
        logoSrc: b.known && window._brandLogoSrc ? window._brandLogoSrc() : '',
        badgeArt: b.known ? (window.NBD_BADGE_ASSETS || null) : null,
      };
    },
    userName: () => user.displayName || '',
    today: () => B.dateText(localDay()),
    ymd: localDay,
    async load() {
      const snap = await getDocs(formats());
      // The ready sentences for roof checks (roof-check-findings.js) are kept here too; they have their own editor.
      const rows = snap.docs.map((d) => Object.assign({}, d.data(), { id: d.id })).filter((r) => r.category !== 'roofFindings');
      const byNew = (a, b) => ((b.updatedAt && b.updatedAt.seconds) || 0) - ((a.updatedAt && a.updatedAt.seconds) || 0);
      return {
        // The photo lists (photo-lists-settings.js) and photo report setups (photo-report-builder.js) are kept here too; they have their own editors.
        templates: rows.filter((r) => r.kind === 'template' && r.category !== 'photoList' && r.category !== 'photoReport').sort(byNew).map((r) => Object.assign(r, { updatedText: savedText(r.updatedAt) })),
        looks: rows.filter((r) => r.kind === 'look' && r.status !== 'archived').sort(byNew),
      };
    },
    async saveTemplate(t) {
      const c = B.sanitizeTemplate(t);
      const row = Object.assign({ v: B.VERSION, kind: 'template', name: c.name, category: c.category || '', desc: c.desc || '', look: c.look, blocks: c.blocks, status: 'active' }, stamp());
      if (t.id) { await updateDoc(doc(formats(), t.id), row); return t.id; }
      return (await addDoc(formats(), Object.assign(row, { basedOn: c.basedOn || '', createdAt: serverTimestamp(), createdBy: uid }))).id;
    },
    setStatus: (id, status) => updateDoc(doc(formats(), id), Object.assign({ status }, stamp())),
    saveLook: async (name, look) => (await addDoc(formats(), Object.assign(
      { v: B.VERSION, kind: 'look', name: String(name).slice(0, 60), look: B.sanitizeLook(look), status: 'active', createdAt: serverTimestamp(), createdBy: uid }, stamp()))).id,
    // The list of pages that print around an estimate: one doc per company.
    pages: {
      async load() {
        const s = await getDoc(doc(formats(), EP.DOC_ID));
        return s.exists() && s.data().kind === EP.KIND ? s.data().blocks : null;
      },
      async save(list) {
        const at = doc(formats(), EP.DOC_ID), row = Object.assign({ v: EP.VERSION, kind: EP.KIND, name: 'Estimate pages', look: {}, blocks: EP.sanitizePages(list), status: 'active' }, stamp());
        if ((await getDoc(at)).exists()) return updateDoc(at, row);
        return setDoc(at, Object.assign(row, { createdAt: serverTimestamp(), createdBy: uid }));
      },
      // Only what the whole team can use: an estimate may be printed by anyone there.
      async pdfs() {
        const r = await httpsCallable(fns, 'listPdfTemplates')({});
        return ((r.data && r.data.templates) || []).filter((t) => t.shared === true).map((t) => ({ id: t.id, title: t.title || 'PDF', pageCount: t.pageCount || 1, boxes: (t.signerFieldCount || 0) + (t.fillCount || 0) > 0 }));
      },
    },
    // The signed-in person's own customers, plus the whole company's for an owner's staff.
    async customers() {
      const scopes = [where('userId', '==', uid)];
      if ((isStaff(role) || role === 'viewer') && claims.companyId) scopes.push(where('companyId', '==', companyId));
      const got = await Promise.allSettled(scopes.map((w) => getDocs(query(collection(db, 'leads'), w))));
      if (got.every((r) => r.status === 'rejected')) throw got[0].reason;
      const byId = {};
      got.forEach((r) => { if (r.status === 'fulfilled') r.value.docs.forEach((d) => { const v = d.data() || {}; if (v.deleted !== true) byId[d.id] = Object.assign({}, v, { id: d.id }); }); });
      const last = (l) => String(l.lastName || l.firstName || l.name || '');
      return Object.values(byId).sort((a, b) => last(a).localeCompare(last(b)));
    },
    async file(customer, html, meta) {
      const htmlPath = `documents/${uid}/${customer.id}/d-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`;
      // The page first: a row must never point at a page that isn't there.
      await uploadBytes(storageRef(storage, htmlPath), new Blob([html], { type: 'text/html' }), { contentType: 'text/html' });
      await addDoc(collection(db, 'leads', customer.id, 'documents'), {
        type: 'custom_template',
        typeName: meta.name,
        customerName: meta.customerName || null,
        filename: meta.filename,
        htmlPath,
        status: 'draft',
        createdAt: serverTimestamp(),
        createdBy: user.email || 'unknown',
        userId: uid,
        signers: null,
        templateId: meta.templateId || null,
        basedOn: meta.basedOn || null,
        snapshot: { total: null, address: customer.address || null },
      });
      return { href: '/pro/customer.html?id=' + encodeURIComponent(customer.id) + '#documentsTab' };
    },
    claimScan: window.NBDClaimWording && window.NBDClaimWording.scanText,
  };
}

let started = '';
onAuthStateChanged(auth, async (user) => {
  if (!user) { location.href = '/pro/login?next=' + encodeURIComponent(location.pathname + location.search); return; }
  if (started) { if (started !== user.uid) location.reload(); return; }   // another account signed in: start clean
  started = user.uid;
  try {
    const claims = (await user.getIdTokenResult()).claims || {};
    window._user = user;
    window._userClaims = claims;
    if (!(await flagOn(user.uid))) { message('Template Builder isn’t switched on for this account yet.'); return; }
    const profileLoaded = window._ensureCompanyProfile ? await window._ensureCompanyProfile() : false;
    await window.NBDTemplateBuilderUI.mount(host, makeStore(user, claims, profileLoaded));
  } catch (e) {
    console.warn('[template-builder] start failed:', e && (e.code || e.message));
    message('Couldn’t open Template Builder. Check your connection and reload.');
  }
});
