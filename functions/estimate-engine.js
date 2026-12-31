'use strict';
/**
 * estimate-engine.js: the Estimate Builder, run on the server for a bot's DRAFT estimate (J-110, 2026-12-29).
 *
 * This is not a second pricing engine. It loads the browser's own builder files (estimate-engine-files.json, copied
 * in at deploy time by scripts/copy-estimate-engine.js) into a private window and applies the roof facts through
 * estimate-agent-draft.js, the same file the owner's browser uses to open the draft. Same files, same steps, same
 * total: tests/henry-draft-estimate-2026-12-29.test.js holds the two together.
 *
 * Every call gets a FRESH window, so one company's prices can never be seen by the next call.
 *
 * It stops, and never falls back to the starter rates in the public code, when the company's profile was not read
 * or any package is missing its saved rate (the same rule as the builder's own "This quote is stopped").
 *
 * No Firestore, no network, no secrets in here. The caller reads the records and passes them in.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const LIST = require('./estimate-engine-files.json');

const DIRS = [path.join(__dirname, 'estimate-engine'), path.join(__dirname, '..', LIST.from)];
const TIER_KEYS = ['economy', 'good', 'better', 'best', 'beyond'];
const RATES_STOP = 'Stopped: the company\'s saved roof prices could not be read, so no price was worked out. Try again in a few minutes, or ask the owner to check Company Prices. Never use old or remembered prices.';

let _scripts = null;
/** The engine's files, compiled once per instance. Throws when any is missing (fail closed). */
function scripts() {
  if (_scripts) return _scripts;
  const dir = DIRS.filter((d) => LIST.files.every((f) => fs.existsSync(path.join(d, f))))[0];
  if (!dir) throw new Error('estimate engine files are not in this deployment');
  _scripts = LIST.files.map((f) => new vm.Script(fs.readFileSync(path.join(dir, f), 'utf8'), { filename: f }));
  return _scripts;
}

/** A page with nothing on it: every element exists, holds what it is given and does nothing. */
function stubDocument() {
  const el = (id) => ({
    id: id || '', tagName: 'DIV', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, disabled: false, checked: false, hidden: false, children: [], options: [],
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    appendChild(c) { return c; }, insertBefore(c) { return c; }, append() {}, prepend() {}, after() {}, before() {}, replaceChildren() {}, insertAdjacentHTML() {}, insertAdjacentElement() {},
    setAttribute() {}, removeAttribute() {}, getAttribute() { return null; }, hasAttribute() { return false; }, addEventListener() {}, removeEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, contains() { return true; }, focus() {}, blur() {}, click() {}, remove() {}, setSelectionRange() {}, scrollIntoView() {},
  });
  const byId = {};
  return {
    head: el(), body: el(), documentElement: el(), activeElement: null, createElement: () => el(), createTextNode: () => el(),
    getElementById: (id) => (byId[id] = byId[id] || el(id)),
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
  };
}

// company-profile.js's own merge of a saved profile over its defaults (deepMerge there): objects merge, all else replaces.
function mergeProfile(base, over) {
  const out = Object.assign({}, base);
  Object.keys(over || {}).forEach((k) => {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
    const v = over[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) out[k] = mergeProfile(out[k], v);
    else if (v !== undefined) out[k] = v;
  });
  return out;
}

/** Why no price may be worked out for this company right now, or ''. */
function ratesStop(profile) {
  const rates = profile && profile.pricing && profile.pricing.tierRates;
  if (!rates || typeof rates !== 'object') return RATES_STOP;
  return TIER_KEYS.every((t) => Number(rates[t]) > 0) ? '' : RATES_STOP;
}

/**
 * A private window with the real builder in it.
 *   profile       companyProfile/{companyId} as read just now
 *   companyId, ownerUid
 *   lead          { id, firstName, lastName, name, address... }: no phone, no email
 *   settings      the owner's saved device settings (userSettings/{uid}.estimateSettingsV2), as their browser loads them
 */
function buildWindow(o) {
  const store = {};
  if (o.settings && typeof o.settings === 'object') store.nbd_est_settings_v3 = JSON.stringify(o.settings);
  const storage = { getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null), setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; } };
  const document = stubDocument();
  const win = {
    document, localStorage: storage, sessionStorage: storage, location: { origin: 'https://server.invalid', hostname: 'server.invalid', href: '', search: '', hash: '', pathname: '/' },
    showToast() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    _estimates: [], _leads: [o.lead], _user: { uid: o.ownerUid }, _userClaims: { companyId: o.companyId, role: 'company_admin' },
  };
  win.window = win;
  const box = vm.createContext({
    window: win, document, localStorage: storage, sessionStorage: storage, location: win.location, navigator: { userAgent: 'nbd-server' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, CSS: { escape: String },
  });
  scripts().forEach((s) => s.runInContext(box));
  // The saved profile, the way the browser holds it. JSON in and out: plain data, nothing shared with this process.
  win._companyProfile = mergeProfile(win._companyProfile || {}, JSON.parse(JSON.stringify(o.profile)));
  win._companyProfileLoaded = true;
  win._resolveCompanyKey = async () => o.companyId;
  return win;
}

/** The counties this company's builder offers: { key: name }. */
function countiesOf(win) {
  const out = {};
  const B = win.EstimateBuilderV2;
  const p = (B && B.PERMIT_COSTS) || {};
  Object.keys(p).forEach((k) => { if (/^[a-z0-9-]+$/.test(k)) out[k] = String((p[k] && p[k].name) || k); });
  const cj = ((win._companyProfile || {}).pricing || {}).customJurisdictions || {};
  Object.keys(cj).forEach((k) => { if (/^[a-z0-9-]+$/.test(k) && cj[k] && cj[k].name) out[k] = String(cj[k].name); });
  return out;
}

/**
 * Facts → the draft, or { error }.
 * → { inputs, total, package, prices, packages: [{ key, name, total }], deposit, county, assumed, math, payload }
 *   math: how the picked package's price was worked out (estimate-agent-draft.js math), for the owner's screen
 *   payload: what the builder itself would send to the PDF renderer for this quote. Customer prices only.
 */
async function priceDraft(o) {
  const stop = ratesStop(o.profile);
  if (stop) return { error: stop };
  const win = buildWindow(o);
  const D = win.NBDEstimateAgentDraft, U = win.EstimateV2UI;
  const B = win.EstimateBuilderV2;
  if (typeof B.ratesStop === 'function' && B.ratesStop()) return { error: RATES_STOP };
  const c = D.cleanInputs(JSON.parse(JSON.stringify(o.inputs || {})), o.have || null);
  if (c.error) return { error: c.error };
  const counties = countiesOf(win);
  if (c.inputs.county && !counties[c.inputs.county]) return { error: 'Unknown county. Use one of: ' + Object.keys(counties).map((k) => k + ' (' + counties[k] + ')').join(', ') + '. Leave it out if none fits.' };
  U.open({ leadId: o.lead.id });
  D.apply(U, c.inputs);
  const r = D.read(U);
  if (!r) return { error: 'The Estimate Builder could not price this roof. Nothing was saved. Ask the owner to build it by hand.' };
  // The builder's own quote, caught where the browser would hand it to the PDF renderer.
  let payload = null;
  win._functions = {};
  win._httpsCallable = (f, name) => async (a) => { if (name === 'renderPdf' && a && a.template === 'estimate') payload = a.payload; return { data: { ok: true, url: 'about:blank' } }; };
  win.NBDDocViewer = { open() {} };
  await U.finalize('retail-quote');
  if (!payload || Number(payload.total) !== r.total) return { error: 'The Estimate Builder could not write this quote. Nothing was saved. Ask the owner to build it by hand.' };
  const label = (t) => { const f = win.NBD_ESTIMATE_CONFIG && win.NBD_ESTIMATE_CONFIG.tierLabel; return String((f && f(t)) || t); };
  return JSON.parse(JSON.stringify({
    inputs: c.inputs, total: r.total, package: r.package, prices: r.prices,
    packages: Object.keys(r.prices).map((k) => ({ key: k, name: label(D.PACKAGES[k]), total: r.prices[k] })),
    deposit: String(((payload.terms || {}).deposit || {}).summary || ''),
    county: c.inputs.county ? counties[c.inputs.county] : '',
    assumed: D.assumptions(c.inputs),
    math: r.math,
    payload,
  }));
}

module.exports = { priceDraft, ratesStop, RATES_STOP, TIER_KEYS, _buildWindow: buildWindow, _scripts: scripts };
