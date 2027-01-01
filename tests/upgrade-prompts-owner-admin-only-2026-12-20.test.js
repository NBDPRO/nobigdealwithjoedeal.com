/**
 * tests/upgrade-prompts-owner-admin-only-2026-12-20.test.js
 *
 * Joe's answer (2026-12-20) to "the portal buttons and the other Upgrade
 * prompts are still shown to a rep": "Yes, hide them from reps."
 *
 * Plan checkout and the billing portal are for the company OWNER, a
 * company_admin and a platform admin only (PR #3510, Jo 2026-12-16). A sales_rep,
 * manager, member or viewer that is offered "Upgrade" or "Manage Subscription"
 * is offered a button the server refuses, so every such prompt in the CRM now
 * says "Ask your owner to upgrade." instead (billing portal: the Billing tab
 * note). ONE definition of who may: NBDAuth.canChangePlan() in
 * docs/pro/js/nbd-auth.js (the same claims rule the Billing tab already used,
 * and the claims half of billingPortalRefusal in functions/shared.js). A user
 * with no role, a solo owner, claims that have not loaded yet, or a page where
 * NBDAuth never loaded all still get the Upgrade control, and so does ANY role on
 * a company keyed by the user's own uid (an owner whose role claim an access code
 * overwrote with member/manager: the server admits them through
 * companies/{id}.ownerId, so wrongly hiding it from them is the worse mistake).
 * Review round 2026-12-23 also pinned: a role claim with stray case or spaces is
 * read the way the server reads it, and a rep on an Enterprise plan.
 *
 * Every site below runs the REAL shipped code (nbd-auth.js through
 * tests/lib/load-nbd-auth.js, the module and the classic scripts in a vm with
 * a small fake DOM) once per kind of user:
 *   A. the predicate itself, and that it agrees with the server's refusal
 *   B. NBDAuth.showUpgradeWall (every gated page: Vault, AI tools, Analytics ...)
 *   C. the trial banners (dashboard-auth-gate.module.js)
 *   D. the Free-plan strip, the lapsed-subscription strip and the lead-limit
 *      toast (dashboard-bootstrap.module.js)
 *   E. the plan-limit modal and the 80% toast (billing-gate.js)
 *   F. the Pro-view toast for an expired trial (dashboard-actions.js goTo)
 *   G. the Billing tab, on the real billing panel markup from dashboard.html;
 *      G2. the same through the tab hook and the deep link
 *   H. the CSV import's "Upgrade your plan to import more" lines (data-import.js)
 * Owner paths are asserted to produce the exact old strings.
 *
 * Invented data only. Run: node tests/upgrade-prompts-owner-admin-only-2026-12-20.test.js
 */
'use strict';

const vm = require('vm');
const K = require('./lib/src-kit');
const { loadNbdAuth } = require('./lib/load-nbd-auth');
const SHARED = require('../functions/shared.js');

const T = K.suite('UPGRADE PROMPTS: only the owner, a company_admin and a platform admin are offered them');
const { ok, section } = T;

const ASK = 'Ask your owner to upgrade.';
const ASK_RESUB = 'Ask your owner to resubscribe.';
const A = loadNbdAuth();

// ── who ─────────────────────────────────────────────────────────────────
const REPS = [
  ['sales_rep', { role: 'sales_rep', companyId: 'co1' }, 'u-rep'],
  ['manager', { role: 'manager', companyId: 'co1' }, 'u-mgr'],
  ['member', { role: 'member', companyId: 'co1' }, 'u-mem'],
  ['viewer', { role: 'viewer', companyId: 'co1' }, 'u-view'],
  ['a rep whose role claim has stray case and spaces', { role: ' Sales_Rep ', companyId: 'co1' }, 'u-rep'],
  // validateAccessCode (functions/handlers/portal.js) gives a code login role member/manager and no companyId; the
  // server's role read trims and lower-cases, so the browser's must too (a role this page cannot read would show them
  // an Upgrade the server refuses, and the same slip on an admin would hide it).
  ['an access-code member (no company claim, role with stray case and spaces)', { role: ' Member ' }, 'u-code'],
];
const UPGRADERS = [
  ['owner (self-signup: company_admin, companyId is their own uid)', { role: 'company_admin', companyId: 'u-own' }, 'u-own'],
  ['company_admin on a company', { role: 'company_admin', companyId: 'co1' }, 'u-adm'],
  ['platform admin', { role: 'admin' }, 'u-plat'],
  ['platform admin with a company', { role: 'admin', companyId: 'co1' }, 'u-plat'],
  ['a company_admin whose role claim has stray case and spaces', { role: ' Company_Admin ', companyId: 'co1' }, 'u-adm'],
  ['a platform admin whose role claim is upper case', { role: 'ADMIN' }, 'u-plat'],
  // validateAccessCode MERGES role member or manager over an existing claim set, and its own comment expects a code
  // configured with an existing owner's email: that owner is then {companyId: their own uid, role: member}. The server
  // admits them (companies/{uid}.ownerId is their uid), so the browser must not hide the Upgrade prompts from them.
  ['an owner whose role claim an access code overwrote (role member, company keyed by their own uid)', { role: 'member', companyId: 'u-own' }, 'u-own'],
  ['the same with role manager', { role: 'manager', companyId: 'u-own' }, 'u-own'],
  ['solo owner with no claims at all', {}, 'u-solo'],
  ['no role, companyId is their own uid', { companyId: 'u-solo' }, 'u-solo'],
  ['a role this page does not know', { role: 'regional_lead' }, 'u-x'],
  ['an unknown role on their own company', { role: 'regional_lead', companyId: 'u-x' }, 'u-x'],
  ['claims not loaded yet', undefined, 'u-late'],
];
const who = (w) => ({ label: w[0], claims: w[1], uid: w[2] });
const as = (w) => { A.win._userClaims = w.claims; A.win._user = w.uid ? { uid: w.uid } : undefined; return w; };
const oneRep = who(REPS[0]);
const oneOwner = who(UPGRADERS[0]);

// ── a small fake document for the sites that build elements ─────────────
function makeDoc() {
  const byId = {};
  const el = (tag) => ({
    tagName: tag, id: '', className: '', innerHTML: '', textContent: '', href: '', style: {}, children: [], attrs: {},
    appendChild(c) { this.children.push(c); return c; },
    // Like the DOM's append(): a string becomes a text node.
    append() { for (const c of arguments) this.children.push(typeof c === 'string' ? { nodeType: 3, textContent: c, children: [] } : c); },
    prepend(c) { this.children.unshift(c); return c; },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener() {}, remove() { this.removed = true; },
  });
  const reg = (c) => { if (c && c.id) byId[c.id] = c; return c; };
  const body = { children: [], appendChild(c) { this.children.push(c); return reg(c); }, prepend(c) { this.children.unshift(c); return reg(c); } };
  return { createElement: el, getElementById: (id) => byId[id] || null, body, documentElement: { style: {} }, addEventListener() {} };
}
const toastLog = () => { const t = []; const fn = (m, k) => t.push([m, k]); fn.log = t; return fn; };
const run = (src, sb) => { vm.createContext(sb); vm.runInContext(src, sb); return sb; };
const hasPricingLink = (html) => /href="\/pro\/pricing\.html"/.test(html);

(async () => {
  // ═════════════════════════════════════════════════════════════════════
  section('A. the one predicate: NBDAuth.canChangePlan()');
  {
    // On a tree without the predicate every line below fails (it does not crash the suite).
    const can = () => (typeof A.NBDAuth.canChangePlan === 'function' ? A.NBDAuth.canChangePlan() : 'NBDAuth.canChangePlan is missing');
    ok('control: NBDAuth.canChangePlan exists', typeof A.NBDAuth.canChangePlan === 'function');
    for (const w of REPS.map(who)) { as(w); ok(w.label + ': may not change the plan', can() === false); }
    for (const w of UPGRADERS.map(who)) { as(w); ok(w.label + ': may', can() === true); }

    // askOwner(verb): the plain line every prompt site shows in place of its Upgrade / Resubscribe control; '' for
    // someone who may, so a site reads  askOwner() || '<the prompt>'.
    const asked = (w, verb) => { as(w); return typeof A.NBDAuth.askOwner === 'function' ? A.NBDAuth.askOwner(verb) : 'NBDAuth.askOwner is missing'; };
    for (const w of REPS.map(who)) ok(w.label + ': askOwner() is "' + ASK + '" and askOwner("resubscribe") is "' + ASK_RESUB + '"', asked(w) === ASK && asked(w, 'resubscribe') === ASK_RESUB);
    for (const w of UPGRADERS.map(who)) ok(w.label + ': askOwner() is empty, so the prompt stays', asked(w) === '' && asked(w, 'resubscribe') === '');

    // The rule is the claims half of what the server enforces. The server also reads companies/{id}.ownerId, which the
    // browser has no claim for; a company keyed by the user's own uid (every self-signup, solo and invited tenant)
    // is owned by that uid, so that is the ownerId the server sees for such a claim set, and null (unknown) for any
    // other. Under that reading the two must agree on every claim set.
    const claimSets = REPS.concat(UPGRADERS.filter((u) => u[1] !== undefined))
      .concat([
        ['a company claim with no role, not their own uid', { companyId: 'co1' }, 'u-old'],
        ['a role that is not a string (an array naming a rep) on a company', { role: ['sales_rep'], companyId: 'co1' }, 'u-x'],
        ['a role that is not a string (an array naming a rep), no company', { role: ['member'] }, 'u-x'],
        ['a role of null on a company', { role: null, companyId: 'co1' }, 'u-x'],
        ['a viewer on a company keyed by their own uid', { role: 'viewer', companyId: 'u-v' }, 'u-v'],
      ]);
    const serverAdmits = (w, ownerId) => SHARED.billingPortalRefusal(Object.assign({ uid: w[2] }, w[1]), ownerId) === null;
    const ownerOf = (w) => (w[1] && w[1].companyId && w[1].companyId === w[2] ? w[2] : null);
    const disagree = claimSets.filter((w) => { as(who(w)); return serverAdmits(w, ownerOf(w)) !== can(); }).map((w) => w[0]);
    ok('the browser predicate agrees with billingPortalRefusal(claims, the owner a uid-keyed company has) on ' + claimSets.length + ' claim sets', disagree.length === 0, disagree.join(' | '));
    // Wrongly hiding Upgrade from an owner is worse than showing it to a rep: for every claim set whose company is keyed
    // by the user's own uid (only an owner or a solo tenant has one), the browser never hides what the server admits,
    // whatever companies/{id}.ownerId turns out to say. (A claim set with NO company claim and a subordinate role is the
    // one shape this cannot cover: it is an access-code login, or an owner whose claims an access code overwrote, and
    // only companies/{uid}.ownerId tells them apart. See the vault note and the owner question.)
    const hides = claimSets.filter((w) => w[1].companyId && w[1].companyId === w[2]).filter((w) => {
      as(who(w));
      return !can() && [null, w[2], 'u-someone-else'].some((o) => serverAdmits(w, o));
    }).map((w) => w[0]);
    ok('no uid-keyed company claim set is hidden from someone the server admits (ownerId unknown, the user, someone else), on ' + claimSets.filter((w) => w[1].companyId && w[1].companyId === w[2]).length + ' claim sets', hides.length === 0, hides.join(' | '));
    // The other direction is allowed on purpose: a former owner demoted on their own uid-keyed company is shown the
    // prompt and the server refuses them.
    as(who(['a former owner demoted to member on their own uid-keyed company', { role: 'member', companyId: 'u-old' }, 'u-old']));
    ok('a former owner demoted on their own uid-keyed company is shown the prompt; the server refuses them (it names a new owner)', can() === true && !serverAdmits(['x', { role: 'member', companyId: 'u-old' }, 'u-old'], 'u-new'));
    as(who(['a company claim with no role, not their own uid', { companyId: 'co1' }, 'u-old']));
    ok('a company claim with no role that is not their own uid is withheld, as on the Billing tab and at the server', can() === false);
    // The window's claims win over the module's own copy (dashboard-bootstrap refreshes window._userClaims with a fresher read).
    A.win._userClaims = { role: 'sales_rep', companyId: 'co1' }; A.win._user = { uid: 'u-rep' };
    const first = can();
    A.win._userClaims = { role: 'company_admin', companyId: 'co1' };
    ok('the live window._userClaims is what is read: it follows a refresh of the claims', first === false && can() === true);

    // Nothing else in the CRM may carry a second copy of the subordinate-role list.
    const files = require('child_process').execFileSync('git', ['ls-files', 'docs'], { cwd: K.ROOT, encoding: 'utf8' }).split('\n')
      .filter((f) => /\.(js|html)$/.test(f));
    const copies = files.filter((f) => /['"]member['"],\s*['"]manager['"],\s*['"]sales_rep['"],\s*['"]viewer['"]/.test(K.read(f)));
    ok('the role list that decides this lives in exactly one browser file (nbd-auth.js)', copies.length === 1 && copies[0] === 'docs/pro/js/nbd-auth.js', copies.join(', '));
  }

  // ═════════════════════════════════════════════════════════════════════
  section('B. NBDAuth.showUpgradeWall (Vault, AI tools, Analytics ... every gated page)');
  {
    const wall = (w) => { as(w); const d = makeDoc(); A.win.document = d; A.NBDAuth.showUpgradeWall('growth'); return d.body.children[0].innerHTML; };
    const OLD_BTN = '<button data-na-action="upgradeCheckout" data-na-id="growth" class="nbd-wall-btn primary">Upgrade to Growth →</button>';
    const OLD_SUB = 'Upgrade to get full access to everything NBD Pro has to offer.';
    for (const w of REPS.map(who)) {
      const h = wall(w);
      ok(w.label + ': no Upgrade button, "' + ASK + '" in its place, the way out stays', !/data-na-action/.test(h) && h.includes(ASK) && h.includes('← Back to Home')
        && !h.includes('Upgrade to Growth') && h.includes('This tool requires the'), h.slice(0, 120));
    }
    for (const w of UPGRADERS.map(who)) {
      const h = wall(w);
      ok(w.label + ': the same wall as always (button, old sentence, no ask line)', h.includes(OLD_BTN) && h.includes(OLD_SUB) && !h.includes(ASK));
    }
    // The owner's wall differs from the rep's in exactly the button and the one sentence.
    const rep = wall(oneRep), own = wall(oneOwner);
    ok('owner wall minus its button and sentence = rep wall minus its ask line (nothing else moved)',
      own.replace(OLD_BTN, '').replace(OLD_SUB, '') === rep.replace(ASK, ''));
  }

  // ═════════════════════════════════════════════════════════════════════
  section('C. the trial banners (dashboard-auth-gate.module.js)');
  {
    const GATE = K.read('docs/pro/js/dashboard-auth-gate.module.js').replace(/^import \{ NBDAuth \} from '[^']+';$/m, 'const NBDAuth = __AUTH;');
    const gate = (w, st, oldAuth) => {
      as(w);
      let opts = null;
      const d = makeDoc();
      // oldAuth: an nbd-auth.js cached from before this change (no askOwner) next to this gate module.
      const auth = Object.assign({ init: (o) => { opts = o; return {}; }, userPlan: 'free', askOwner: oldAuth ? undefined : A.NBDAuth.askOwner }, st);
      run(GATE, { __AUTH: auth, document: d, window: {}, sessionStorage: { getItem: () => null, setItem() {} }, console: { log() {} }, Date });
      opts.onReady({ uid: w.uid });
      return d.body.children.length ? d.body.children[0].innerHTML : '';
    };
    const OLD_LINK = '<a href="/pro/pricing.html" style="color:var(--t);background:var(--orange);padding:5px 14px;border-radius:5px;font-size:11px;font-weight:700;text-decoration:none;white-space:nowrap;">Upgrade Now →</a>';
    const OLD_EXPIRED = '<a href="/pro/pricing.html" style="color:var(--t);background:var(--orange);padding:5px 14px;border-radius:5px;font-size:11px;font-weight:700;text-decoration:none;white-space:nowrap;">Upgrade — Starter $99/mo →</a>';
    const STATES = [
      ['2 days left', { isTrialUser: true, isTrialExpired: false, trialDaysLeft: 2 }, OLD_LINK, 'Your Pro trial ends in 2 days!'],
      ['5 days left', { isTrialUser: true, isTrialExpired: false, trialDaysLeft: 5 }, OLD_LINK, 'Your Pro trial has 5 days left.'],
      ['trial ended', { isTrialUser: true, isTrialExpired: true, trialDaysLeft: 0 }, OLD_EXPIRED, 'Your Pro trial has ended.'],
    ];
    for (const [name, st, oldLink, text] of STATES) {
      for (const w of REPS.map(who)) {
        const h = gate(w, st);
        ok(name + ', ' + w.label + ': the trial message stays, the link to pricing goes, "' + ASK + '" in its place',
          h.includes(text) && !hasPricingLink(h) && h.includes(ASK), h.slice(0, 160));
      }
      for (const w of UPGRADERS.map(who)) {
        const h = gate(w, st);
        ok(name + ', ' + w.label + ': the old link exactly, no ask line', h.includes(oldLink) && h.includes(text) && !h.includes(ASK));
      }
    }
    ok('the dismiss button is still on a rep\'s banner', /_nbdDismissTrial/.test(gate(oneRep, STATES[1][1])));
    for (const [name, st, oldLink] of STATES) {
      let h = null, err = null;
      try { h = gate(oneRep, st, true); } catch (e) { err = e; }
      ok(name + ', an older nbd-auth.js without askOwner: no crash on the dashboard boot, the old link, as before', !err && h.includes(oldLink) && !h.includes(ASK), err ? String(err) : h);
    }
  }

  // ═════════════════════════════════════════════════════════════════════
  const BOOT = K.read('docs/pro/js/dashboard-bootstrap.module.js');
  section('D. dashboard bootstrap: Free-plan strip, lapsed-subscription strip, lead-limit toast');
  {
    const at = (s, from) => BOOT.indexOf(s, from);
    const liteFrom = at("if ((window._userPlan === 'free' || window._userPlan === 'lite')");
    const LITE = BOOT.slice(liteFrom, at('// Lapse lifecycle banner', liteFrom));
    const lapseFrom = at("if (window._subscription && window._subscription.status === 'cancelled'");
    const LAPSE = BOOT.slice(lapseFrom, at('window._user = user;', lapseFrom));
    ok('control: both banner blocks and the lead save are found in the shipped file', liteFrom > 0 && LITE.length > 800 && lapseFrom > 0 && LAPSE.length > 1200 && !!K.sliceFn(BOOT, '_saveLead'));

    const strip = (w, withAuth) => {
      as(w); const d = makeDoc();
      const win = { _userPlan: 'free', _subscription: { plan: 'free', status: 'active' }, NBDAuth: withAuth === false ? undefined : A.NBDAuth };
      run(LITE, { window: win, document: d, setTimeout: (f) => f() });
      return d.body.children[0].innerHTML;
    };
    const OLD_STRIP_LINK = '<a href="/pro/pricing.html" class="dbx-bgorange-caccentfg-p6px16px">Upgrade — Starter $99/mo →</a>';
    for (const w of REPS.map(who)) {
      const h = strip(w);
      ok('Free strip, ' + w.label + ': no pricing link, "' + ASK + '", the plan line stays', !hasPricingLink(h) && h.includes(ASK) && h.includes('NBD Pro Free plan'), h);
    }
    for (const w of UPGRADERS.map(who)) { const h = strip(w); ok('Free strip, ' + w.label + ': the old link exactly', h.includes(OLD_STRIP_LINK) && !h.includes(ASK)); }
    ok('Free strip, NBDAuth not loaded (yet): the Upgrade link, as before', strip(oneRep, false).includes(OLD_STRIP_LINK));

    const lapse = (w, paused, withAuth) => {
      as(w); const d = makeDoc();
      const win = { _subscription: { status: 'cancelled', lapseEnforced: paused, cancelledAt: { toMillis: () => Date.UTC(2026, 11, 1) } }, NBDAuth: withAuth === false ? undefined : A.NBDAuth };
      run(LAPSE, { window: win, document: d, setTimeout: (f) => f(), Date });
      const kids = d.body.children[0].children;
      return { kids, text: kids.map((c) => c.textContent).join(' | '), links: kids.filter((c) => c.href) };
    };
    for (const paused of [false, true]) {
      for (const w of REPS.map(who)) {
        const r = lapse(w, paused);
        ok('lapsed strip' + (paused ? ' (seats paused)' : '') + ', ' + w.label + ': no link to pricing, "' + ASK_RESUB + '", the explanation and the dismiss stay',
          r.links.length === 0 && r.text.includes(ASK_RESUB) && /resubscribe/.test(r.text) && r.kids.some((c) => c.textContent === '✕'), r.text);
      }
      for (const w of UPGRADERS.map(who)) {
        const r = lapse(w, paused);
        ok('lapsed strip' + (paused ? ' (seats paused)' : '') + ', ' + w.label + ': the Resubscribe link, as before',
          r.links.length === 1 && r.links[0].href === '/pro/pricing.html' && r.links[0].textContent === (paused ? 'Resubscribe & restore team →' : 'Resubscribe →') && !r.text.includes(ASK_RESUB), r.text);
      }
    }
    ok('lapsed strip, NBDAuth not loaded (yet): the Resubscribe link, as before', lapse(oneRep, false, false).links.length === 1);

    const SAVE = K.sliceFn(BOOT, '_saveLead');
    const save = async (w, withAuth) => {
      as(w); const toast = toastLog();
      const win = { _userPlan: 'lite', _leads: new Array(10).fill({}), NBDAuth: withAuth === false ? undefined : A.NBDAuth };
      const sb = run(SAVE, { window: win, showToast: toast, console });
      const r = await win._saveLead({});
      return { r, toasts: toast.log, sb };
    };
    const OLD_TOAST = 'Free plan lead limit reached. Upgrade to Starter ($99/mo) for more leads.';
    for (const w of REPS.map(who)) {
      const s = await save(w);
      ok('lead limit, ' + w.label + ': stops the save and tells them to ask the owner',
        s.r === null && s.toasts.length === 1 && s.toasts[0][1] === 'error' && s.toasts[0][0] === 'Free plan lead limit reached. ' + ASK && !/\$99/.test(s.toasts[0][0]), JSON.stringify(s.toasts));
    }
    for (const w of UPGRADERS.map(who)) {
      const s = await save(w);
      ok('lead limit, ' + w.label + ': the old toast, word for word', s.r === null && s.toasts.length === 1 && s.toasts[0][0] === OLD_TOAST && s.toasts[0][1] === 'error', JSON.stringify(s.toasts));
    }
    const noAuth = await save(oneRep, false);
    ok('lead limit, NBDAuth not loaded (yet): the old toast', noAuth.toasts[0][0] === OLD_TOAST);
  }

  // ═════════════════════════════════════════════════════════════════════
  section('E. billing-gate.js: the plan-limit modal and the 80% toast');
  {
    const GATE = K.read('docs/pro/js/billing-gate.js');
    const gate = async (w, withAuth) => {
      as(w); const d = makeDoc(); const toast = toastLog();
      const win = {
        _user: { uid: 'u1' }, db: {}, doc: (_d, c, id) => ({ c, id }),
        getDoc: async () => ({ exists: () => true, data: () => ({ plan: 'free', status: 'active', usage: { leads: 8, reports: 0, aiCalls: 0 } }) }),
        NBDAuth: withAuth === false ? undefined : A.NBDAuth, showToast: toast,
      };
      win.window = win;
      run(GATE, { window: win, document: d, console: { log() {}, error() {}, warn() {} }, setTimeout, Date, showToast: toast });
      await win.NBDBilling.loadSubscription();
      win.NBDBilling.softGate('leads', 'leads');
      win.NBDBilling.showUpgradeModal('leads', 'leads', 10, 10);
      return { toasts: toast.log, card: d.body.children[0].children[0].innerHTML };
    };
    const OLD_SOFT = '2 leads remaining this month. Upgrade for more.';
    for (const w of REPS.map(who)) {
      const g = await gate(w);
      ok('80% toast, ' + w.label + ': "' + ASK + '", not an Upgrade nudge', g.toasts.length === 1 && g.toasts[0][1] === 'warning' && g.toasts[0][0] === '2 leads remaining this month. ' + ASK, JSON.stringify(g.toasts));
      ok('limit modal, ' + w.label + ': says what was used, "' + ASK + '", no plan pitch, no View Plans button, Maybe Later stays',
        g.card.includes('Plan Limit Reached') && g.card.includes('10 of 10') && g.card.includes(ASK) && !/Upgrade to|\$99|View Plans|closeUpgradeAndGoBilling/.test(g.card) && g.card.includes('closeUpgrade'), g.card);
    }
    for (const w of UPGRADERS.map(who)) {
      const g = await gate(w);
      ok('80% toast, ' + w.label + ': the old toast', g.toasts.length === 1 && g.toasts[0][0] === OLD_SOFT);
      ok('limit modal, ' + w.label + ': the plan pitch and View Plans, as before',
        /Upgrade to <strong[^>]*>Starter<\/strong> for 50 leads\/mo — <strong>\$99\/mo<\/strong>/.test(g.card) && g.card.includes('closeUpgradeAndGoBilling') && g.card.includes('View Plans') && !g.card.includes(ASK));
    }
    const g0 = await gate(oneRep, false);
    ok('NBDAuth not loaded (yet): the old toast and the full modal', g0.toasts[0][0] === OLD_SOFT && g0.card.includes('View Plans'));
  }

  // ═════════════════════════════════════════════════════════════════════
  section('F. dashboard-actions.js goTo: a Pro view for an expired trial');
  {
    const GOTO = K.sliceFn(K.read('docs/pro/js/dashboard-actions.js'), 'goTo');
    ok('control: goTo is found in the shipped file', !!GOTO && GOTO.length > 500);
    const go = (w, withAuth, plan) => {
      as(w); const toast = toastLog();
      const win = { _userPlan: plan || 'lite', NBDAuth: withAuth === false ? undefined : A.NBDAuth };
      const sb = run(GOTO, { window: win, PRO_ONLY_VIEWS: ['photos'], showToast: toast, console });
      sb.goTo('photos');
      return toast.log;
    };
    const OLD = 'Upgrade to access this feature — plans start at $99/mo';
    for (const w of REPS.map(who)) { const t = go(w); ok(w.label + ': "' + ASK + '"', t.length === 1 && t[0][0] === ASK && t[0][1] === 'error', JSON.stringify(t)); }
    for (const w of UPGRADERS.map(who)) { const t = go(w); ok(w.label + ': the old toast', t.length === 1 && t[0][0] === OLD && t[0][1] === 'error', JSON.stringify(t)); }
    ok('NBDAuth not loaded (yet): the old toast', go(oneRep, false)[0][0] === OLD);
  }

  // ═════════════════════════════════════════════════════════════════════
  section('G. the Billing tab: portal buttons and pricing links, on the real billing panel');
  {
    const DASH = K.read('docs/pro/dashboard.html');
    const from = DASH.indexOf('<div class="stab-panel dn" id="stab-panel-billing">');
    const PANEL = DASH.slice(from, DASH.indexOf('<!-- /stab-panel-billing -->', from));
    const TAB = K.read('docs/pro/js/dashboard-billing-tab.js');
    const RENDER = K.sliceFn(TAB, 'renderBillingTab');
    ok('control: the real panel and renderBillingTab are found', from > 0 && PANEL.length > 3000 && RENDER.length > 2000, from + ' ' + PANEL.length);

    const PLANS = {
      free: { label: 'Free', price: 0, leads: 25, reports: 5, aiCalls: 50 },
      starter: { label: 'Starter', price: 99, leads: 200, reports: 20, aiCalls: 500 },
      team: { label: 'Team', price: 199, leads: 1000, reports: 100, aiCalls: 2000 },
      growth: { label: 'Growth', price: 299, leads: 5000, reports: 500, aiCalls: 10000 },
      enterprise: { label: 'Enterprise', price: null, leads: Infinity, reports: Infinity, aiCalls: Infinity },
    };
    const STATIC = '#stab-panel-billing a[href="/pro/pricing.html"], #stab-panel-billing [data-billing-action="managePortal"]';
    function paint(w, plan, status, o) {
      as(w);
      const dom = K.makeDom();
      dom.document.body.innerHTML = PANEL;
      const info = { loaded: !(o && o.unloaded), plan, status, isActive: status === 'active', isTrialing: false, isPastDue: false, isCancelled: false, label: PLANS[plan].label, usage: {}, limits: PLANS[plan] };
      const win = { NBDBilling: { PLANS, getPlan: () => info, usagePct: () => 0 }, _userClaims: w.claims, _user: w.uid ? { uid: w.uid } : undefined, NBDAuth: o && o.noAuth ? undefined : A.NBDAuth };
      const sb = { window: win, document: dom.document, console };
      vm.createContext(sb);
      vm.runInContext(RENDER + '\nrenderBillingTab(); renderBillingTab();', sb);   // twice: the second paint finds the note again
      const d = dom.document;
      const cards = d.getElementById('billingPlanCards');
      const note = d.getElementById('billingPlanChangeNote');
      // The three controls written in dashboard.html, not the Change plan / Downgrade buttons the plan cards add.
      const statics = d.querySelectorAll(STATIC).filter((e) => !cards.contains(e));
      return {
        d, cards, note, statics,
        upgrades: d.querySelectorAll('[data-billing-action="checkout"]').length,
        cardPortal: d.querySelectorAll('#billingPlanCards [data-billing-action="managePortal"]').length,
        contact: /Contact sales/.test(cards.innerHTML),
        shownStatics: statics.filter((e) => e.style.display !== 'none').length,
        noteShown: !!note && note.hidden === false,
      };
    }
    const p0 = paint(oneOwner, 'free', 'none');
    ok('control: the panel has exactly the three static targets (View All Plans, Manage Subscription, the pricing-page link)', p0.statics.length === 3, String(p0.statics.length));

    for (const w of REPS.map(who)) {
      const free = paint(w, 'free', 'none');
      ok(w.label + ' on Free: no Upgrade, no Contact sales, the three static portal/pricing controls hidden, the note shown',
        free.upgrades === 0 && !free.contact && free.shownStatics === 0 && free.noteShown, JSON.stringify({ u: free.upgrades, c: free.contact, s: free.shownStatics, n: free.noteShown }));
      const live = paint(w, 'growth', 'active');
      ok(w.label + ' on a live subscription: no Change plan, no Downgrade, no Upgrade, controls hidden, the note shown',
        live.upgrades === 0 && live.cardPortal === 0 && !live.contact && live.shownStatics === 0 && live.noteShown, JSON.stringify({ u: live.upgrades, p: live.cardPortal, s: live.shownStatics, n: live.noteShown }));
    }
    const repLoading = paint(oneRep, 'free', 'none', { unloaded: true });
    ok('a rep sees the portal and pricing controls hidden even while the plan is still loading', repLoading.shownStatics === 0 && !repLoading.noteShown);

    for (const w of UPGRADERS.map(who)) {
      const free = paint(w, 'free', 'none');
      ok(w.label + ' on Free: three Upgrade buttons, Contact sales, the static controls visible, no note',
        free.upgrades === 3 && free.contact && free.shownStatics === 3 && !free.noteShown, JSON.stringify({ u: free.upgrades, c: free.contact, s: free.shownStatics, n: free.noteShown }));
      const live = paint(w, 'growth', 'active');
      ok(w.label + ' on a live subscription: Change plan and Downgrade buttons, static controls visible, no note',
        live.upgrades === 0 && live.cardPortal >= 2 && live.shownStatics === 3 && !live.noteShown, JSON.stringify({ u: live.upgrades, p: live.cardPortal, s: live.shownStatics, n: live.noteShown }));
    }
    // An Enterprise tenant is billed by contract: there is nothing to buy, so no plan-change note and no card actions
    // for anyone, but the panel's own portal and pricing links still follow the predicate.
    const entRep = paint(oneRep, 'enterprise', 'active');
    ok('a rep on an Enterprise plan: no note, no Upgrade / Change plan / Contact sales, the three static controls hidden',
      !entRep.noteShown && entRep.upgrades === 0 && entRep.cardPortal === 0 && !entRep.contact && entRep.shownStatics === 0, JSON.stringify({ n: entRep.noteShown, u: entRep.upgrades, p: entRep.cardPortal, c: entRep.contact, s: entRep.shownStatics }));
    const entOwner = paint(oneOwner, 'enterprise', 'active');
    ok('an owner on an Enterprise plan: no note, the three static controls visible', !entOwner.noteShown && entOwner.shownStatics === 3);
    const noAuth = paint(oneRep, 'free', 'none', { noAuth: true });
    ok('NBDAuth not loaded (yet): Upgrade buttons and the static controls, as before', noAuth.upgrades === 3 && noAuth.shownStatics === 3 && !noAuth.noteShown);
    const platformOwner = paint(who(['platform owner claim', { owner: true, role: 'admin' }, 'u-po']), 'free', 'none');
    ok('the platform-owner claim: no per-card actions and no note, as before', platformOwner.upgrades === 0 && !platformOwner.noteShown && platformOwner.shownStatics === 3);
    ok('the rep note is the one PR #3510 wrote, placed after the plan cards', /Ask the owner or an admin to change the plan\./.test((paint(oneRep, 'free', 'none').note || {}).textContent || ''));
  }

  // ═════════════════════════════════════════════════════════════════════
  section('G2. the Billing tab hook: opening the tab (or a deep link) renders the panel through the same gate');
  {
    const DASH = K.read('docs/pro/dashboard.html');
    const from = DASH.indexOf('<div class="stab-panel dn" id="stab-panel-billing">');
    const PANEL = DASH.slice(from, DASH.indexOf('<!-- /stab-panel-billing -->', from));
    const TAB = K.read('docs/pro/js/dashboard-billing-tab.js');
    const HOOK = K.sliceFn(TAB, '_nbdInstallBillingHook');
    const CODE = [K.sliceFn(TAB, 'renderBillingTab'), HOOK].join('\n');
    ok('control: the hook and the renderer are found', !!HOOK && CODE.length > 3000);
    const STATIC_SEL = '#stab-panel-billing a[href="/pro/pricing.html"], #stab-panel-billing [data-billing-action="managePortal"]';

    // The tab opens (switchSettingsTab('billing')); the subscription read resolves; then we look.
    async function open(w, how, o) {
      as(w);
      const dom = K.makeDom();
      dom.document.body.innerHTML = (how === 'deeplink' ? '<button id="stab-billing" class="stab-active"></button>' : '') + PANEL;
      const info = { loaded: !(o && o.failed), loadFailed: !!(o && o.failed), plan: 'free', status: 'none', isActive: false, isTrialing: false, isPastDue: false, isCancelled: false, label: 'Free', limits: { leads: 25, reports: 5, aiCalls: 50 }, usage: {} };
      const PLANS = { free: { label: 'Free', price: 0, leads: 25, reports: 5, aiCalls: 50 }, starter: { label: 'Starter', price: 99, leads: 200, reports: 20, aiCalls: 500 }, team: { label: 'Team', price: 199, leads: 1000, reports: 100, aiCalls: 2000 }, growth: { label: 'Growth', price: 299, leads: 5000, reports: 500, aiCalls: 10000 }, enterprise: { label: 'Enterprise', price: null, leads: Infinity, reports: Infinity, aiCalls: Infinity } };
      const win = {
        NBDAuth: A.NBDAuth, _userClaims: w.claims, _user: w.uid ? { uid: w.uid } : undefined,
        NBDBilling: { PLANS, getPlan: () => info, usagePct: () => 0, loadSubscription: () => Promise.resolve() },
        switchSettingsTab: () => {},
      };
      const sb = { window: win, document: Object.assign(dom.document, { readyState: 'complete' }), console };
      vm.createContext(sb);
      vm.runInContext(CODE + '\n_nbdInstallBillingHook();', sb);
      if (how !== 'deeplink') win.switchSettingsTab('billing');
      await new Promise((r) => setImmediate(r));   // the subscription read resolves, the panel paints
      const cards = dom.document.getElementById('billingPlanCards');
      const statics = dom.document.querySelectorAll(STATIC_SEL).filter((e) => !cards.contains(e));
      return { shown: statics.filter((e) => e.style.display !== 'none').length, total: statics.length };
    }
    for (const how of ['tab', 'deeplink']) {
      for (const w of REPS.map(who)) {
        const o = await open(w, how);
        ok(w.label + ' (' + how + '): the three static controls are hidden once the plan has loaded', o.total === 3 && o.shown === 0, o.shown + ' of ' + o.total);
      }
      for (const w of UPGRADERS.map(who)) {
        const o = await open(w, how);
        ok(w.label + ' (' + how + '): all three controls are shown', o.total === 3 && o.shown === 3, o.shown + ' of ' + o.total);
      }
    }
    const failed = await open(oneRep, 'tab', { failed: true });
    ok('a rep whose plan read failed: the controls are hidden too (the "plan unknown" paint hides them before it returns)', failed.total === 3 && failed.shown === 0, failed.shown + ' of ' + failed.total);
  }

  // ═════════════════════════════════════════════════════════════════════
  section('H. the CSV import: "Upgrade your plan to import more." is not shown to someone who cannot upgrade');
  {
    const DI = K.read('docs/pro/js/data-import.js');
    const CAPNOTE = K.sliceFn(DI, 'importCapNote');
    const DONE = K.sliceFn(DI, 'renderDoneStep');
    ok('control: importCapNote and renderDoneStep are found in the shipped file', !!CAPNOTE && !!DONE);
    const cap = { unlimited: false, readOnly: false, remaining: 100, allowanceLeft: 400, monthlyLeft: 0 };
    const note = (w, withAuth) => {
      as(w);
      const win = { NBDBilling: { importCapacity: () => cap }, NBDAuth: withAuth === false ? undefined : A.NBDAuth };
      const sb = run(CAPNOTE, { window: win });
      return sb.importCapNote(500).text;
    };
    const OLD_MORE = 'Upgrade your plan to import more.';
    const done = (w, withAuth) => {
      as(w);
      const body = { innerHTML: '', querySelector: () => ({ addEventListener() {} }) };
      const modalEl = { querySelector: () => body };
      const sb = run(DONE, { window: { NBDAuth: withAuth === false ? undefined : A.NBDAuth }, modalEl, closeImport() {} });
      sb.renderDoneStep({ imported: 100, total: 500, skippedDupe: 0, skippedCap: 400, skippedEmpty: 0, failed: 0 });
      return body.innerHTML;
    };
    const OLD_REST = 'Upgrade your plan to import the rest.';
    for (const w of REPS.map(who)) {
      const t = note(w), h = done(w);
      ok('preview, ' + w.label + ': the count stays, "' + ASK + '" in place of the plan pitch', t.includes('Only the first 100 of these 500 rows') && t.includes(ASK) && !t.includes('Upgrade your plan'), t);
      ok('done step, ' + w.label + ': the plan-limit count stays, "' + ASK + '" in place of the plan pitch', h.includes('Not imported') && h.includes('400') && h.includes(ASK) && !h.includes('Upgrade your plan'), h.slice(0, 80));
    }
    for (const w of UPGRADERS.map(who)) {
      const t = note(w), h = done(w);
      ok('preview, ' + w.label + ': the old sentence, nothing new', t.endsWith(OLD_MORE) && !t.includes(ASK), t);
      ok('done step, ' + w.label + ': the old sentence, nothing new', h.includes(OLD_REST) && !h.includes(ASK));
    }
    ok('NBDAuth not loaded (yet): the old sentences', note(oneRep, false).endsWith(OLD_MORE) && done(oneRep, false).includes(OLD_REST));
  }

  T.done();
})().catch((e) => { console.error(e); process.exit(1); });
