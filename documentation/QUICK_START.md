# Quick Start — orientation for a new session

> **Restored 2026-08-18.** PR #1236 (a seed-companies cleanup) moved this file
> to `archive/legacy/` unchanged. That looks like a mis-sweep: this file has no
> seed-companies content, `CLAUDE.md` names it as a read-first doc, and nothing
> — not even `archive/legacy/README.md` — pointed at the archived copy, so the
> read-first chain was simply broken. Note the 2026-08-10 header below: the
> LEGACY orientation guide was archived then; this is its replacement, not it.

> **Rewritten 2026-08-10** (site-wide audit): the previous content here was
> the original multi-tenant bolt-on integration guide from the legacy era —
> it walked through wiring files (`pro/js/company-admin.js`,
> `pro/js/nbd-auth-enhancement.js`, …) that no longer exist anywhere in the
> repo, and linked companion docs that now live in
> [archive/legacy/](archive/legacy/README.md). It was actively misleading as
> a "read-first" note. This is the current orientation.

## The read-first chain (in order)

1. [../CLAUDE.md](../CLAUDE.md) — session ground rules: Joe's firm limits,
   hard invariants (strict CSP, generator-owned marker regions, cost privacy,
   cents-only money math), the pre-push check, and the vault-logging convention.
2. [INDEX.md](INDEX.md) — the map of this knowledge base (about 400 KB: search
   it, don't read it whole). Its "Standing notes" section names the **current
   session handoff**. Check that handoff's date (2026-12-25: it was five weeks
   old); open pull requests show what is in flight now.
3. [projects/WEEKLY_CADENCE.md](projects/WEEKLY_CADENCE.md) — the standing
   weekly checklist, Jo's one-off queue, and the ranked agent-session
   backlog (pick one per session).

## What this repo is

- `docs/` **is** the Firebase Hosting root — what's committed is what
  ships, publicly, and the repo itself is public. Marketing site at the
  root, multi-tenant contractor CRM under `docs/pro/`, admin tools under
  `docs/admin/`.
- `functions/` — Cloud Functions (see
  [../functions/FUNCTIONS_INDEX.md](../functions/FUNCTIONS_INDEX.md), the
  CI-enforced taxonomy).
- `site-src/partials/` — the generator-owned sources for the
  `<!-- nbd:partial -->` regions stamped across ~186 pages. Never hand-edit
  inside marker regions; edit the partial and restamp.
- `tests/` + `scripts/` — the gate suite. `tests/ci-manifest.json` is the
  suite registry; every gate is cheap and most run in plain Node.
- Architecture overview: [ARCHITECTURE.md](ARCHITECTURE.md) ·
  multi-tenant design:
  [architecture/MULTI-TENANT-ARCHITECTURE.md](architecture/MULTI-TENANT-ARCHITECTURE.md).

## Importers

Moved here from `CLAUDE.md` on 2026-12-25.

- `docs/pro/js/data-import.js`: CSV lead import (from another CRM or a spreadsheet)
- `docs/pro/js/hd-import.js`: Home Depot Pro Xtra purchases as job expenses
- `functions/call-center.js` + `call-center-logic.js`: call recordings (Cube ACR,
  a shared Drive folder) filed as `phone_calls`, matched to leads, every 30 min
- `scripts/import-catalog-costs.js`, `import-cost-rotation.js`,
  `import-job-template-costs.js`: one company's cost book / cost basis /
  job-template costs (admin, run by hand)
- `scripts/import-drive-docs-to-crm.js`: Drive documents into the CRM
  (admin; `scripts/audit-imported-docs-placement.js` checks placement)

## Before you push anything

Run `node scripts/pr-preflight.js`: it picks the gates your changed files need
(see [runbooks/PARALLEL-PR-HYGIENE.md](runbooks/PARALLEL-PR-HYGIENE.md)).

## Sandbox quirks (remote/CI sessions)

See the "Environment notes" section of the current handoff — persistent
learnings (authed-e2e can't run in the sandbox, `npm install` not `npm ci`
in `tests/`, scrub the proxy env for emulator suites) are kept current
there, not here.
