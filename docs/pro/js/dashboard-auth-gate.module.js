// Centralized Auth Gate (extracted from inline <script type="module"> in
// dashboard.html for CSP compliance — see hotfix(csp) commit).
//
// Dashboard does its own heavy Firebase init in
// dashboard-bootstrap.module.js — NBDAuth just provides the access gate
// and exposes window.NBDAuth for plan badges / feature checks. Module
// scripts are implicitly deferred so this still runs in document order
// before the bootstrap module.
import { NBDAuth } from '/pro/js/nbd-auth.js';

window._nbdAuth = NBDAuth.init({
  // 'free', NOT 'foundation' (2026-07-05): the dashboard IS the free-tier
  // product — pricing.html sells Free as "basic CRM pipeline + D2D tracker
  // + drawing tool", and billing-gate.js soft-gates features/limits inside
  // it. With 'foundation' here, every free signup (no subscriptions doc ⇒
  // plan 'free') and every expired code-trial (plan 'lite') hit the
  // full-screen upgrade wall — which has no "continue on free" path — and
  // could never reach the product they were promised. Auth is still
  // required: the not-signed-in branch redirects to login regardless of
  // requiredPlan. Premium-only pages (vault, AI tools, analytics) keep
  // their own higher gates.
  requiredPlan: 'free',
  onReady: (user) => {
    console.log('NBDAuth gate passed — plan:', NBDAuth.userPlan);
    // ── Trial countdown banner ──
    // Dismissals were permanent (this.parentElement.remove()) which made
    // the warning vanish for the entire session if Joe accidentally
    // tapped × on a small screen. We now scope the suppression to the
    // current calendar day (sessionStorage), so each day's first dashboard
    // load re-surfaces the banner — and the user can still dismiss it
    // again until tomorrow.
    const _trialDismissKey = 'nbd_trial_banner_dismissed_' + new Date().toISOString().slice(0,10);
    const _trialDismissedToday = (() => { try { return sessionStorage.getItem(_trialDismissKey) === '1'; } catch { return false; } })();
    const _dismissTrial = (btn) => {
      try { sessionStorage.setItem(_trialDismissKey, '1'); } catch {}
      const b = btn?.closest?.('#trial-banner') || document.getElementById('trial-banner');
      if (b) b.remove();
    };
    window._nbdDismissTrial = _dismissTrial;
    // A rep or manager cannot buy the plan (Jo 2026-12-20): no link to pricing for them, just who to ask.
    // One copy of the link (the two banners used to carry the same long style string each).
    const _up = (t) => NBDAuth.askOwner?.() || '<a href="/pro/pricing.html" style="color:var(--t);background:var(--orange);padding:5px 14px;border-radius:5px;font-size:11px;font-weight:700;text-decoration:none;white-space:nowrap;">' + t + '</a>';
    if (NBDAuth.isTrialUser && !NBDAuth.isTrialExpired) {
      const days = NBDAuth.trialDaysLeft;
      // Always show when ≤ 2 days, regardless of dismissal — too critical
      // to suppress. Otherwise honour the per-day dismissal. days >= 0
      // guards the "trial end unknown" sentinel (-1): a trialing sub whose
      // end date couldn't be resolved must not render "-1 days left".
      if (days >= 0 && days <= 7 && (days <= 2 || !_trialDismissedToday)) {
        const urgency = days <= 2 ? 'trial-urgent' : 'trial-warning';
        const msg = days <= 2
          ? `⚠️ Your Pro trial ends in ${days} day${days===1?'':'s'}! Your data is safe — upgrade now to keep all features.`
          : `Your Pro trial has ${days} days left. Upgrade — plans start at $99/mo — to keep full access.`;
        const banner = document.createElement('div');
        banner.id = 'trial-banner';
        banner.className = urgency;
        banner.innerHTML = `<span>${msg}</span>${_up('Upgrade Now →')}<button data-action="call" data-fn="_nbdDismissTrial" data-pass-el style="background:none;border:none;color:var(--m);cursor:pointer;font-size:14px;padding:0 4px;">✕</button>`;
        document.body.prepend(banner);
      }
    } else if (NBDAuth.isTrialExpired) {
      const banner = document.createElement('div');
      banner.id = 'trial-banner';
      banner.className = 'trial-expired';
      banner.innerHTML = `<span>⚡ Your Pro trial has ended. You're on the Free plan (10 leads/month). Upgrade to unlock everything.</span>${_up('Upgrade — Starter $99/mo →')}`;
      document.body.prepend(banner);
    }
  }
});
