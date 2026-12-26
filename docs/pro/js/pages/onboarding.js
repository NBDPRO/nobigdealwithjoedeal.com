/**
 * NBD Pro — /pro/onboarding.html controller (PILLAR1 Phase 4).
 *
 * Post-signup wizard: a new self-serve tenant (createCompany, Phase 2) sets
 * its own brand — name, contact, seal/prefix, colors, logo — in one guided
 * pass, so the tenant is "real" (branded docs, correctly-routed lead alerts)
 * without Jo touching Firestore and without the rep hunting for Settings.
 *
 * Write shape matches Settings → Company Profile exactly:
 *   companyProfile/{companyId||uid} ← { letterhead top-levels, brand:{...} }
 * via setDoc(..., {merge:true}) — the same doc _saveCompanyProfile targets.
 * Empty fields are OMITTED, not written as '' — the M1 brand resolver
 * (company-profile.js _resolveBrand) treats "key present in the raw
 * override" as "the tenant set this", and blanks absent identity fields so
 * NBD's phone/logo/seal can never bleed onto another company's surfaces.
 *
 * Who never sees this page (redirected to the dashboard):
 *   - Joe's owner accounts (their brand IS the default),
 *   - invited reps (companyId claim points at someone else's tenant —
 *     the owner configures brand),
 *   - anyone already onboarded (users/{uid}.onboarded, set here; ?redo=1
 *     bypasses for QA/re-runs).
 */
import { initializeApp, getApps } from "/assets/vendor/firebase/10.12.2/firebase-app.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "/assets/vendor/firebase/10.12.2/firebase-app-check.js";
import { getAuth, onAuthStateChanged } from "/assets/vendor/firebase/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, serverTimestamp } from "/assets/vendor/firebase/10.12.2/firebase-firestore.js";
import { getFunctions, httpsCallable } from "/assets/vendor/firebase/10.12.2/firebase-functions.js";
import { connectEmulatorsIfLocal, emulatorAppCheckIfLocal } from "../nbd-emulator-connect.js"; // localhost-only, no-op in prod
import { ensureProvisioned } from "../provisioning-retry.js"; // retry + pending-marker (first-run audit 2026-07-28)

const firebaseConfig = {
  apiKey:            "AIzaSyDTrotINzl2YjdGbH25BpC-FPv8i_fXNvg",
  authDomain:        "nobigdeal-pro.firebaseapp.com",
  projectId:         "nobigdeal-pro",
  storageBucket:     "nobigdeal-pro.firebasestorage.app",
  messagingSenderId: "717435841570",
  appId:             "1:717435841570:web:c2338e11052c96fde02e7b"
};

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
// Emulator shim first (localhost only) — the createCompany self-heal below is
// an enforced callable and needs a decodable App Check token in the rig too.
try {
  if (!(await emulatorAppCheckIfLocal(app))
      && typeof window.__NBD_APP_CHECK_KEY === 'string' && window.__NBD_APP_CHECK_KEY) {
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(window.__NBD_APP_CHECK_KEY),
      isTokenAutoRefreshEnabled: true,
    });
  }
} catch (_) {}

const auth = getAuth(app);
const db = getFirestore(app);
const functions = getFunctions(app);
await connectEmulatorsIfLocal({ auth, db, functions });

// Owner bypass — claim-ONLY since the OWNER_EMAILS retirement
// (2026-07-06). Joe's accounts ARE the NBD default brand; the wizard
// would only tempt an accidental brand override onto the production NBD
// profile. Owner status is claims.owner === true (minted by
// mintOwnerClaims; nbd-auth heals a missing claim at login). The email
// list this page carried is gone — the only client copy lives in
// nbd-auth.js as a mint trigger.

const state = {
  user: null,
  claims: {},
  step: 1,
  sealTouched: false, // stop auto-deriving once the rep edits the seal
  colorsTouched: false, // only persist brand.colors if the rep picks one (M1)
  skipping: false, // one Skip at a time: a double tap provisioned and wrote twice (ST-F71)
  // Company prices (2026-12-14): keep the preset job-template prices or set
  // your own. 'already' = this company has prices on file (a ?redo=1 re-run),
  // so the wizard leaves them alone.
  prices: { already: false, readFailed: false, rendered: false, loading: null },
};

const $ = (id) => document.getElementById(id);
// A visitor who clicked a paid-plan CTA before signing up carries that intent
// in sessionStorage (set by register.js). Finish setup, then land them on
// pricing — where pricing-page.module.js resumes checkout — instead of a free
// dashboard with the buying intent dropped.
const toDashboard = () => {
  let planIntent = null;
  try { planIntent = sessionStorage.getItem('nbd_plan_intent'); } catch (_) {}
  window.location.replace(planIntent ? '/pro/pricing.html' : '/pro/dashboard.html');
};

function showErr(msg) { const el = $('wizErr'); if (el) el.textContent = msg || ''; }

function setStep(n) {
  const moved = n !== state.step;
  state.step = n;
  [1, 2, 3].forEach((i) => {
    const panel = $('step' + i);
    if (panel) panel.classList.toggle('active', i === n);
    const dot = $('dot' + i);
    if (dot) dot.classList.toggle('active', i <= n);
  });
  const labels = { 1: 'Company basics', 2: 'Your brand', 3: 'Review & finish' };
  const label = $('stepLabel');
  if (label) label.innerHTML = '<strong>Step ' + n + ' of 3</strong> — ' + labels[n];
  showErr('');
  if (n === 3) renderReview();
  // Focus follows the step (ST-F71): the first field, or on the review step
  // (no field) the step label, so a second Enter cannot finish unseen. The
  // first paint (boot's setStep(1)) leaves focus alone.
  if (moved) {
    const panel = $('step' + n);
    const target = n === 3 ? $('stepLabel') : (panel && panel.querySelector('input, select, textarea'));
    if (target) {
      if (n === 3) target.tabIndex = -1;
      try { target.focus({ preventScroll: true }); } catch (_) {}
    }
  }
  try { window.scrollTo(0, 0); } catch (_) {}
}

// ── field readers ─────────────────────────────────────────────
const val = (id) => (($(id) && $(id).value) || '').trim();

function phoneDigits() {
  const d = val('obPhone').replace(/[^\d]/g, '');
  if (d.length === 10) return d;
  if (d.length === 11 && d[0] === '1') return d.slice(1);
  return '';
}

function deriveSeal(name) {
  const words = String(name || '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  let seal = words.map(w => w[0]).join('').slice(0, 4);
  if (seal.length < 2 && words[0]) seal = words[0].slice(0, 3);
  return seal;
}

// ── validation per step ───────────────────────────────────────
function validateStep1() {
  const name = val('obName').replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 80) return 'Company name must be 2–80 characters.';
  const rawPhone = val('obPhone');
  if (rawPhone && !phoneDigits()) return 'Business phone should be a 10-digit US number.';
  return '';
}

function validateStep2() {
  const seal = val('obSeal').toUpperCase();
  if (seal) {
    if (!/^[A-Z0-9]{2,4}$/.test(seal)) return 'Initials must be 2–4 letters or digits.';
    // 'NBD' is the platform sentinel — lead routing and doc counters treat it
    // as Joe's own brand, so no tenant may claim it.
    if (seal === 'NBD') return "'NBD' is reserved — pick your own company's initials.";
  }
  const logo = val('obLogoUrl');
  if (logo && !/^https:\/\/.+/i.test(logo)) return 'Logo URL must start with https://';
  return '';
}

// ── review panel ──────────────────────────────────────────────
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function renderReview() {
  const rows = [];
  const add = (k, v, swatch) => {
    if (!v) return;
    rows.push('<div class="review-row"><div class="rk">' + esc(k) + '</div><div class="rv">' + esc(v)
      + (swatch ? '<span class="swatch" style="background:' + esc(swatch) + '"></span>' : '')
      + '</div></div>');
  };
  add('Company', val('obName'));
  add('Display name', val('obDisplayName') || val('obName'));
  add('Phone', val('obPhone'));
  add('Email', val('obEmail'));
  add('Website', val('obWebsite'));
  add('Address', val('obAddress'));
  add('Service area', val('obServiceArea'));
  add('Seal / prefix', val('obSeal').toUpperCase());
  add('Tagline', val('obTagline'));
  add('Logo', val('obLogoUrl'));
  add('Primary color', val('obColorPrimary'), val('obColorPrimary'));
  add('Accent color', val('obColorAccent'), val('obColorAccent'));
  const list = $('reviewList');
  if (list) list.innerHTML = rows.join('');
  renderPrices(); // the company price choice sits under the review
}

// ── company prices (2026-12-14) ───────────────────────────────
// Jo: "company / tenant specific with a preset default or set your own
// defaults, on set up". The choice lands in catalogCosts/{companyKey}: the
// same tenant-locked doc as the cost book (firestore.rules: same-company
// read, owner / company-admin write). "Use the presets" saves a copy of the
// preset prices, so a later change to the shared presets never moves this
// company's prices. The 198 KB template list loads only on this step.
function loadScriptOnce(src) {
  return new Promise((resolve) => {
    const el = document.createElement('script');
    el.src = src;
    el.async = false;
    el.onload = () => resolve(true);
    el.onerror = () => resolve(false);
    document.head.appendChild(el);
  });
}

function priceTools() {
  return (window.NBDCompanyPrices && Array.isArray(window.NBD_JOB_TEMPLATES)) ? window.NBDCompanyPrices : null;
}

function loadPriceTools() {
  if (priceTools()) return Promise.resolve(priceTools());
  if (!state.prices.loading) {
    state.prices.loading = Promise.all([
      Array.isArray(window.NBD_JOB_TEMPLATES) ? true : loadScriptOnce('js/job-templates-data.js?v=18'),
      window.NBDCompanyPrices ? true : loadScriptOnce('js/company-prices.js?v=2'),
    ]).then(() => priceTools());
  }
  return state.prices.loading;
}

async function loadPriceState() {
  try {
    const key = String(state.claims.companyId || state.user.uid);
    const snap = await getDoc(doc(db, 'catalogCosts', key));
    const d = (snap && snap.exists()) ? (snap.data() || {}) : {};
    const retail = (d.jtRetail && typeof d.jtRetail === 'object') ? d.jtRetail : {};
    state.prices.already = !!(d.priceSetup || Object.keys(retail).length);
  } catch (_) {
    // Unreadable: still offer the choice, but "use the presets" then writes
    // nothing (the presets apply anyway), so it can never overwrite a price.
    state.prices.readFailed = true;
  }
}

function priceMode() {
  const picked = document.querySelector('input[name="cpMode"]:checked');
  return picked && picked.value === 'own' ? 'own' : 'preset';
}

async function renderPrices() {
  const box = $('cpSetup');
  if (!box || state.prices.rendered) return;
  if (state.prices.already) {
    state.prices.rendered = true;
    box.innerHTML = '<div class="cp-setup-title">Your prices</div>'
      + '<div class="fhint">Your company prices are already set. Change them any time in Job Templates, under Company prices.</div>';
    return;
  }
  const CP = await loadPriceTools();
  if (!CP || state.prices.rendered) return; // no list: finish() then leaves the presets in place
  const lines = CP.linesFrom(window.NBD_JOB_TEMPLATES, { presetOnly: true });
  if (!lines.length) return;
  state.prices.rendered = true;
  box.innerHTML = '<div class="cp-setup-title">Your prices</div>'
    + '<div class="fhint">Some job templates come with a starting customer price per unit. Keep them, or set your own now. You can change them any time in Job Templates, under Company prices.</div>'
    + '<label class="cp-choice"><input type="radio" name="cpMode" value="preset" checked>'
    + '<span>Use the preset prices<span class="cp-choice-sub">Start with the prices listed below.</span></span></label>'
    + '<label class="cp-choice"><input type="radio" name="cpMode" value="own">'
    + '<span>Set my own prices<span class="cp-choice-sub">Change any price below before you finish.</span></span></label>'
    + '<div class="cp-setup-list" id="cpSetupList" hidden>' + CP.listHtml(lines, CP.presetSnapshot(window.NBD_JOB_TEMPLATES)) + '</div>';
  box.addEventListener('change', (e) => {
    if (e.target && e.target.name === 'cpMode') {
      const list = $('cpSetupList');
      if (list) list.hidden = priceMode() !== 'own';
    }
  });
}

// The prices to save, or { error } when a typed price is not a price.
function pricesToSave() {
  const CP = priceTools();
  if (state.prices.already || !state.prices.rendered || !CP) return null;
  const mode = priceMode();
  if (mode === 'preset') return state.prices.readFailed ? null : { mode, values: CP.presetSnapshot(window.NBD_JOB_TEMPLATES) };
  const r = CP.readList($('cpSetupList'));
  if (!r.ok) return { error: 'Fix the highlighted prices: use a number from 0 to 100,000, like 75 or 12.50. Leave a box blank to use the preset.' };
  const values = {};
  Object.keys(r.values).forEach((k) => { if (r.values[k] != null) values[k] = r.values[k]; });
  return { mode, values };
}

async function savePrices(companyKey, plan) {
  if (!plan || plan.error) return true;
  try {
    await setDoc(doc(db, 'catalogCosts', companyKey), {
      jtRetail: plan.values,
      priceSetup: { mode: plan.mode, at: new Date().toISOString() },
    }, { merge: true });
    return true;
  } catch (e) {
    console.warn('company prices save failed:', e);
    // Presets need no write to work (every line already falls back to them),
    // so only a company that typed its own prices is held here to retry.
    return plan.mode !== 'own';
  }
}

// ── the write ─────────────────────────────────────────────────
function buildOverrides() {
  const name = val('obName').replace(/\s+/g, ' ');
  const display = (val('obDisplayName') || name).replace(/\s+/g, ' ');
  const phone = val('obPhone');
  const digits = phoneDigits();
  const email = val('obEmail').toLowerCase();
  const website = val('obWebsite').replace(/^https?:\/\//i, '').replace(/\/$/, '');
  const address = val('obAddress');
  const serviceArea = val('obServiceArea');
  const tagline = val('obTagline');
  const logoUrl = val('obLogoUrl');

  // brand.contact — only the keys the rep actually set (M1: present = "mine").
  const contact = {};
  if (phone)  contact.phone = phone;
  if (email)  { contact.email = email; if (!state.keepAlertEmail) contact.alertEmail = email; }
  if (website) contact.website = website;
  if (address) contact.address = address;
  if (digits) contact.alertSms = '+1' + digits;

  const brand = {
    legalName: name,
    displayName: display,
  };
  // M1: only write colors if the rep actually touched a swatch. An
  // <input type="color"> ALWAYS reports a value, so writing it
  // unconditionally pinned the default #1A3057/#BD5728 (NBD's own orange!)
  // as an explicit tenant override on every finisher — future platform
  // default-color changes would never reach them, and the resolver would
  // treat NBD's palette as "the tenant chose this". Only persist a
  // deliberate choice.
  if (state.colorsTouched) {
    brand.colors = {
      primary: val('obColorPrimary') || '#1A3057',
      accent:  val('obColorAccent')  || '#BD5728',
    };
  }
  // NOTE: brand.seal / brand.docPrefix are deliberately NOT written here. They
  // are the tenant's globally-reserved customer-ID prefix and are set ONLY by
  // the reserveCompanyPrefix callable (finish() below) — direct client writes to
  // them are denied by firestore.rules. This keeps prefixes globally unique so
  // the public referral endpoint can't misroute a lead across tenants.
  if (tagline)   brand.tagline = tagline;
  if (logoUrl)   brand.logoUrl = logoUrl;
  if (Object.keys(contact).length) brand.contact = contact;

  // Letterhead top-levels — what the doc generators and the Settings →
  // Company Profile panel read today. Kept in lockstep with brand.contact.
  const overrides = { brand, businessName: name };
  if (phone)   overrides.businessPhone = phone;
  if (email)   overrides.businessEmail = email;
  if (website) overrides.businessWebsite = website;
  if (address) overrides.businessAddress = address;
  if (serviceArea) overrides.serviceArea = serviceArea;
  return overrides;
}

async function finish() {
  const err1 = validateStep1();
  if (err1) { setStep(1); showErr(err1); return; }
  const err2 = validateStep2();
  if (err2) { setStep(2); showErr(err2); return; }
  const pricePlan = pricesToSave();
  if (pricePlan && pricePlan.error) { showErr(pricePlan.error); return; }

  const btn = $('finishBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  showErr('');
  try {
    const uid = state.user.uid;
    const companyKey = String(state.claims.companyId || uid);
    const overrides = buildOverrides();

    await setDoc(doc(db, 'companyProfile', companyKey), overrides, { merge: true });

    // Provisioning self-heal: if the register-page createCompany call didn't
    // land (offline, App Check hiccup), this account has no companyId claim
    // yet. Retry here — idempotent, and it refuses invited reps server-side.
    // BLOCKING (first-run audit 2026-07-28): this used to swallow its own
    // failure and then write onboarded:true anyway — the wizard never
    // reappeared (the boot gate redirects onboarded users to the dashboard)
    // and the account was PERMANENTLY tenant-less with no remaining repair
    // path. Mirror the prefix-reservation blocking return below instead:
    // hold the rep on the wizard until the tenant actually exists.
    if (!state.claims.companyId) {
      const createCompanyFn = httpsCallable(functions, 'createCompany');
      const ok = await ensureProvisioned(state.user, () => createCompanyFn({
        name: overrides.businessName,
        phone: val('obPhone'),
        serviceArea: val('obServiceArea'),
      }));
      if (!ok) {
        showErr('Could not finish setting up your workspace — check your connection and press Finish again.');
        if (btn) { btn.disabled = false; btn.textContent = 'Finish Setup →'; }
        return; // profile is saved; block onboarded:true until the tenant exists
      }
    }

    // Reserve the tenant's GLOBALLY-UNIQUE customer-ID prefix (seal). This is the
    // ONLY writer of brand.docPrefix/seal — direct client writes to them are
    // rules-denied — and it claims docPrefixes/{SEAL} atomically, so two
    // companies can never share a prefix (which would let the public referral
    // endpoint drop a lead into the wrong tenant's CRM). A blank seal is fine:
    // the tenant then mints under the shared 'NBD' fallback, same as before.
    // Runs AFTER the createCompany self-heal so the companyId claim is settled.
    const seal = val('obSeal').toUpperCase();
    if (seal) {
      try {
        const reserveFn = httpsCallable(functions, 'reserveCompanyPrefix');
        await reserveFn({ seal });
      } catch (e) {
        const code = (e && e.code) || '';
        const taken = code === 'functions/already-exists';
        setStep(2);
        showErr(taken
          ? 'Those initials are already used by another company — pick different ones.'
          : ((e && e.message) || 'Could not reserve your initials. Please try again.'));
        if (btn) { btn.disabled = false; btn.textContent = 'Finish Setup →'; }
        return; // profile is saved; block the dashboard until the prefix is set
      }
    }

    // Company prices, before onboarded:true, so a failed save of typed
    // prices keeps the owner here with their numbers still on the page.
    if (!(await savePrices(companyKey, pricePlan))) {
      showErr('Could not save your prices. Check your connection and press Finish again.');
      if (btn) { btn.disabled = false; btn.textContent = 'Finish Setup →'; }
      return;
    }

    // Mark onboarded ONLY after the prefix is reserved (or intentionally blank).
    // Set earlier, a transient reservation failure would leave the rep onboarded
    // but prefix-less — the wizard wouldn't reappear on reload and they'd mint
    // under the shared 'NBD' fallback instead of their own prefix. Writing it
    // last means a blocked reservation keeps them on the wizard to retry.
    await setDoc(doc(db, 'users', uid), {
      onboarded: true,
      onboardedAt: serverTimestamp(),
      company: overrides.businessName,
    }, { merge: true });

    toDashboard();
  } catch (e) {
    console.warn('onboarding save failed:', e);
    showErr('Could not save your setup — check your connection and try again. Nothing is lost; your answers are still on this page.');
    if (btn) { btn.disabled = false; btn.textContent = 'Finish Setup →'; }
  }
}

async function skip() {
  // Every path below ends in toDashboard(), so nothing re-enables (ST-F71).
  if (state.skipping) return;
  state.skipping = true;
  document.querySelectorAll('[data-action="skip"]').forEach((b) => { b.disabled = true; b.textContent = 'Skipping…'; });
  // Best-effort provisioning BEFORE marking onboarded — a skipper used to
  // become permanently tenant-less (onboarded:true with no createCompany
  // attempt at all). Never blocks the skip: on failure ensureProvisioned
  // leaves the pending marker and the dashboard login-heal retries.
  try {
    if (!state.claims.companyId && state.claims.owner !== true) {
      const createCompanyFn = httpsCallable(functions, 'createCompany');
      // Server requires a 2-80 char name; a 1-char email local-part (j@x.com)
      // would reject as invalid-argument — fall back to the full email.
      const skipName = (state.user.displayName || (state.user.email || '').split('@')[0] || '').trim();
      await ensureProvisioned(state.user, () => createCompanyFn({
        name: (skipName.length >= 2 ? skipName : (state.user.email || 'New Contractor')).slice(0, 80),
      }));
    }
  } catch (_) { /* never trap the rep on this page */ }
  try {
    await setDoc(doc(db, 'users', state.user.uid), {
      onboarded: true,
      onboardedAt: serverTimestamp(),
      onboardingSkipped: true,
    }, { merge: true });
  } catch (_) { /* never trap the rep on this page */ }
  toDashboard();
}

// ── prefill ───────────────────────────────────────────────────
function setIfEmpty(id, value) {
  const el = $(id);
  if (el && !el.value && value) el.value = value;
}

async function prefill() {
  const uid = state.user.uid;
  // The brand (Settings) is read FIRST: a company renamed in Settings keeps
  // its new name on a wizard re-run. users.company is the first-run fallback;
  // Settings never updates it (CRM audit ST-F61, 2026-11-08).
  try {
    const key = String(state.claims.companyId || uid);
    const pSnap = await getDoc(doc(db, 'companyProfile', key));
    if (pSnap.exists()) {
      const p = pSnap.data() || {};
      const b = p.brand || {};
      const c = b.contact || {};
      setIfEmpty('obName', b.legalName || p.businessName || '');
      setIfEmpty('obDisplayName', b.displayName || '');
      setIfEmpty('obPhone', c.phone || p.businessPhone || '');
      setIfEmpty('obEmail', c.email || p.businessEmail || '');
      // A lead-alert inbox set apart from the business email is the tenant's
      // choice — a wizard re-run must not fold it back into the business email.
      state.keepAlertEmail = !!(c.alertEmail && c.alertEmail !== (c.email || p.businessEmail || ''));
      setIfEmpty('obWebsite', c.website || p.businessWebsite || '');
      setIfEmpty('obAddress', c.address || p.businessAddress || '');
      setIfEmpty('obServiceArea', b.serviceArea || p.serviceArea || '');
      if (b.seal && b.seal !== 'NBD') { setIfEmpty('obSeal', b.seal); state.sealTouched = true; }
      setIfEmpty('obTagline', b.tagline || '');
      setIfEmpty('obLogoUrl', b.logoUrl || '');
      // A tenant that previously set colors: prefill + mark touched so a
      // wizard re-run (?redo=1) preserves them instead of dropping the field.
      if (b.colors && (b.colors.primary || b.colors.accent)) {
        const cp = $('obColorPrimary'); if (cp && b.colors.primary) cp.value = b.colors.primary;
        const ca = $('obColorAccent'); if (ca && b.colors.accent) ca.value = b.colors.accent;
        state.colorsTouched = true;
      }
    }
  } catch (_) {}
  try {
    const uSnap = await getDoc(doc(db, 'users', uid));
    if (uSnap.exists()) {
      const u = uSnap.data() || {};
      setIfEmpty('obName', u.company || '');
    }
  } catch (_) {}
  if (!val('obName') && state.user.displayName) setIfEmpty('obName', state.user.displayName);
  // The login email only as a last resort: the profile's own business email
  // wins on a re-run (CRM audit 2026-11-06, ST-F60).
  setIfEmpty('obEmail', state.user.email || '');
  if (!state.sealTouched && !val('obSeal')) {
    const el = $('obSeal');
    if (el) el.value = deriveSeal(val('obName'));
  }
}

// ── boot ──────────────────────────────────────────────────────
function wireEvents() {
  const s1 = $('step1');
  if (s1) s1.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = validateStep1();
    if (err) { showErr(err); return; }
    if (!state.sealTouched && !val('obSeal')) {
      const el = $('obSeal');
      if (el) el.value = deriveSeal(val('obName'));
    }
    setIfEmpty('obDisplayName', val('obName'));
    setStep(2);
  });

  const s2 = $('step2');
  if (s2) s2.addEventListener('submit', (e) => {
    e.preventDefault();
    const err = validateStep2();
    if (err) { showErr(err); return; }
    setStep(3);
  });

  const sealEl = $('obSeal');
  if (sealEl) sealEl.addEventListener('input', () => {
    state.sealTouched = true;
    sealEl.value = sealEl.value.toUpperCase();
  });

  // M1: a color swatch always reports a value, so we only persist colors
  // once the rep deliberately changes one.
  ['obColorPrimary', 'obColorAccent'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('input', () => { state.colorsTouched = true; });
  });

  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest && e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    if (action === 'back') setStep(parseInt(btn.getAttribute('data-to'), 10) || 1);
    else if (action === 'skip') skip();
    else if (action === 'finish') finish();
  });
}

onAuthStateChanged(auth, async (user) => {
  if (!user) { window.location.replace('/pro/login.html'); return; }
  state.user = user;

  // Claims first — the owner redirect below keys on claims.owner === true
  // only (OWNER_EMAILS retired 2026-07-06). nbd-auth's login path heals a
  // missing founder claim (mint + token refresh) before this page is
  // normally reached; a failed read here just means the wizard renders,
  // which only writes the caller's OWN companyProfile doc.
  try {
    const tokenResult = await user.getIdTokenResult();
    state.claims = (tokenResult && tokenResult.claims) || {};
  } catch (_) { state.claims = {}; }

  if (state.claims.owner === true) { toDashboard(); return; }

  // Invited rep — their owner configures the brand, not them.
  if (state.claims.companyId && state.claims.companyId !== user.uid) { toDashboard(); return; }

  // Already onboarded → dashboard, unless explicitly re-running (?redo=1).
  const redo = /[?&]redo=1/.test(window.location.search);
  if (!redo) {
    try {
      const uSnap = await getDoc(doc(db, 'users', user.uid));
      if (uSnap.exists() && (uSnap.data() || {}).onboarded === true) { toDashboard(); return; }
    } catch (_) { /* on read failure, show the wizard — it's harmless */ }
  }

  await prefill();
  await loadPriceState();
  const boot = $('bootMsg');
  if (boot) boot.style.display = 'none';
  setStep(1);
});

wireEvents();
