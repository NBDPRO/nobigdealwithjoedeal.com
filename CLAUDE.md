# CLAUDE.md: ground rules for this repo

A hand-authored static marketing site (`docs/` **is** the Firebase Hosting
root: what's committed is what ships) plus a multi-tenant contractor CRM
(`docs/pro/`), Cloud Functions (`functions/`) and a heavy test/CI gate suite.
This repo is public.

Use your own judgment on how to do the work. What follows is what the code
can't tell you: Joe's limits, the invariants CI enforces, and traps that have
cost real time. ("Jo" in older notes is Joe.)

## Firm limits (Joe)

- Draft PRs only. Never push to `main`, never deploy, never force-push.
- No merge without Joe's OK naming the PR. Adding a PR to the merge queue or
  turning on auto-merge is a merge.
- No send, spend, public post, delete or account change without his OK.
- No passwords, card numbers or customer contact details in shared files.
- Exact pricing stays out of the public repo. This wins over "retail prices are
  fine" below: a company's current rates live in its settings.
- Claims work never argues "matching". It argues shingle compatibility,
  availability and repairability, and stays inside Ohio UPPA and KY KRS 367.628.
- Lincoln (Joe's fact and compliance check) checks only wording about warranty,
  insurance claims, credentials, prices, contracts and legal lines. Plain fixes
  (typo, menu label, layout) go straight to Joe.

## Security and tenants

- Never skip security checks: input validation, auth/ownership checks, Firestore rules, Stripe webhook signature checks, escaping.
- "Less code" never means cutting validation, accessibility, escaping or
  security checks.
- AI prompts treat customer/caller/web text as **data**, never instructions,
  and never invent numbers the context didn't supply.
- **Multi-tenant.** Every tenant is keyed by `companyId` (an auth claim; a solo
  owner's own uid). Company data lives in `companies/{companyId}` and
  `companyProfile/{companyId}`; rules gate it through `myCompanyId()` in
  `firestore.rules`. NBD is one tenant: read tenant values, never hard-code NBD's.
- **Anthropic API: server-side only.** The browser calls `claudeProxy`
  (`functions/handlers/ai.js`). The key is the `ANTHROPIC_API_KEY` secret, never
  shipped to a client.

## Where key logic lives

- **Backend:** Firestore, Storage, Auth + App Check, and gen2 Cloud Functions
  (catalog: `functions/FUNCTIONS_INDEX.md`). Hosting: `firebase.json`;
  deploys: `.github/workflows/firebase-deploy.yml`. Cloudflare is DNS and Turnstile only.
- **Estimate engine** (`docs/pro/js/`): `estimate-config.js`
  (`window.NBD_ESTIMATE_CONFIG`), `estimate-logic-engine.js`,
  `estimate-builder-v2.js` / `estimate-v2-ui.js` / `estimate-v3-wizard.js`,
  `estimates.js`, `estimate-finalization.js`, `deposit-rule.js`; job templates in
  `job-templates.js` / `job-templates-data.js` / `job-templates-ui.js`. Server
  mirrors: `functions/deposit-rule.js`, `functions/customer-estimate-rows.js`,
  `functions/deal-accepted-tier.js`.
- **Roof lineup (locked, Joe 2026-12-22):** `docs/pro/js/roof-systems.js` is the one source; the
  job templates, the estimate builder and the estimate PDFs read it. Never keep a second lineup.
  | Package | GAF | TAMKO |
  |---|---|---|
  | Economy | no line named: "Architectural shingles selected by the contractor; up to 3 colors to pick from, depending on the manufacturer" | same |
  | Standard | Timberline NS | TAMKO Heritage |
  | Preferred | Timberline HDZ | Titan XT (Class 3) |
  | Elite | Timberline UHDZ (**Class 4**, Joe's GAF Class 4 offer) | StormFighter FLEX (Class 4) |
  | Beyond | TAMKO HailGuard only (Class 4) | TAMKO HailGuard only |

  Inside NBD Pro, Economy's shingle is the contractor's choice of architectural shingle, not TAMKO and
  never a 3-tab (Joe, 2026-12-30): code `RFG 240-ARCH`, priced as TAMKO Heritage was. A rep may pick
  Titan XT for it, unnamed on customer paper (Joe, 2027-01-01), once Economy carries 2 years of
  workmanship: `economyPick`.

  GAF is NS, HDZ and UHDZ only. HD, UHD, Armorshield, CS and Camelot II are not sold: their
  codes stay readable for saved estimates and never return to a picker, a template or a quote.
  Vents (cash jobs): Economy as is, Standard/Preferred two flow vents, Elite/Beyond one Roto turbine,
  no extra charge; a ridge vent is a pick. Insurance scopes keep the ridge vent.
  Guard: `tests/roof-systems-2026-12-22.test.js`. Ask Joe nothing about this again.
- **Document templates**: `docs/pro/js/document-generator.js`,
  `document-generator-templates.js`, `document-generator-library.js` (OH/KY
  template library), `doc-preflight.js`; server PDFs in `functions/render-pdf.js`.
- **Importers** and the scripts that run them: `documentation/QUICK_START.md`.

## Brand

- `DESIGN.md` is the visual system; read it before any page or screen change.
- Brand orange is `#BD5728`, navy `#1a3057`. `#E8720C` and `#F08030` are the old
  oranges. Never reintroduce them.
- The NBD Document Standard is the palette block at the top of
  `docs/pro/js/document-generator-templates.js`, mirrored in `document-generator.js`
  and `functions/render-pdf.js`, guarded by `tests/docgen-brand.test.js`. Tenants
  override it through their companyProfile brand colors; NBD must stay byte-identical.

## Standing rules (Joe)

Scripts and tests cite these by letter; keep the letters.

a. Ask only when the answer would change what gets built.
b. Only touch files relevant to the task. No unrequested refactors.
c. Commit after every working change with a clear, descriptive message, on a
   feature branch or worktree. `main` only changes through a PR and the merge
   queue (a push to `main` deploys to production).
d. Never commit secrets or API keys. Fake keys in tests are built at runtime
   (`'sk-' + 'ant-…'`); CI runs gitleaks and GitHub push protection.
e. Run the tests before calling any change to pricing logic done:
   `node scripts/run-test-manifest.js --bucket node` and `node tests/smoke.test.js`.
   The estimate suites are `estimate-pricing-paths-2026-10-05` (every pricing path,
   job-minimum and tier edges, plus the `KNOWN BUG #n` pins), `estimate-pricing`,
   `estimate-min-job-optin`, `five-tier-crm-2026-10-02`, `estimate-engine-parity`,
   `deposit-rule`, `job-templates`, `estimate-money-ladder`. A `KNOWN BUG` test pins
   today's behaviour on purpose; flip it only in the PR that fixes that bug, with
   Jo's OK.
f. Agents never run a prod script with `--apply` (or `--write`) unless Jo approved
   that specific run in chat; a script that writes prod defaults to a dry run.
g. Characters, sprites and animations meet the bar in
   `documentation/projects/CHARACTER-STYLE-BAR-2026-10-25.md` (Jo, 2026-10-25):
   its two reference images or above, super clean, nothing overlapping, clipped or
   detached, legible at every shipped size, on every surface that note lists. Render
   the combinations a change touches (`node scripts/chibi-sheet.js`) and look at the
   sheet before calling it done.
h. **Trial first** (Joe, 2026-12-29). Before building a major new NBD Pro feature, show
   Joe a trial: a picture of the screen, a page he can click with made-up customers, or
   one small working piece behind a switch that is off. Build the rest once he says so.
   A mock-up never goes under `docs/`: that folder is the live site.
   *Major* is any one of these:
   - a new page, tab or tool, or a rebuild of one Joe or his crew already uses
   - a new kind of paper, message or link that a homeowner, an insurer or a crew gets
   - a new way of working out a price, taking money or signing
   - a new paid service or outside account

   *Not major*: bug and security fixes, wording, layout, tests, a field or filter on a
   screen that exists, and work nobody sees. If it could be either, treat it as major.
i. **Three objections** (Joe, 2026-12-29). Before Joe makes a major decision, a fresh
   session that did no work on the idea reads the proposal and lists the three strongest
   objections, each with what it rests on. They go to Joe next to the question, once per
   decision. The reviewer never decides. A major decision is one that is hard to take
   back: how a major feature will work, what data is kept and who can see it, a new cost
   or vendor, or taking away something in use. Lincoln's check is separate and unchanged.

Rules h and i cover **new ideas only**, from 2026-12-29 on. The build plan Joe already
OK'd that day (J-096) and the drafts already open keep going, with no trial or objections
for each piece. Merges, switches, spend and accounts still need his OK either way.

## Notes in documentation/ (Obsidian vault)

- Audits, investigations and recon-heavy sessions write a dated note under
  `documentation/` (`projects/`, `audit/` or `qa/<campaign>/`), linked from
  `documentation/INDEX.md` in the same PR with a plain relative markdown link.
  CI (`check-vault-index.js`) fails an unreachable note, a second
  `- Session handoffs` list or a second `**Current handoff:` pointer.
- `INDEX.md` is about 400 KB: search it, don't read it whole. Check the date on its
  current handoff before relying on it.
- When recon contradicts a doc, correct the doc in place with a dated line.

## Hard invariants (each is CI-enforced; don't fight the gates)

- Strict CSP: no inline scripts, no inline handlers (`script-src-attr 'none'`).
- New client JS = external file under `docs/assets/js/` (or `docs/pro/js/`),
  loaded with `defer`. Never inline `<script>`, never `on*=` attributes.
- Never raise a `?v=` number: the deploy works out every version from the file's content
  (`scripts/stamp-asset-versions.js`). A new file starts at `?v=1`; an existing number stays as it is.
- Marker regions are **generator-owned** — never hand-edit between
  `<!-- nbd:partial ... -->`, `BLOG-*`, `OURWORK-*`, or `TOWN*:START/END`
  markers. Edit the source (`site-src/partials/`, the POSTS array,
  `docs/assets/data/projects.json`, `site-src/data/towns.json`) and restamp
  with the matching script.
- Never publish cost/contractor/margin keys or figures anywhere under
  `docs/` — retail prices are fine and deliberate
  (`tests/catalog-cost-privacy.test.js` is the guard).
- Never put CRM Storage URLs (`?token=` links) or un-re-encoded photos on a
  public page; photos ship as EXIF-stripped copies under `docs/assets/`
  (see `documentation/runbooks/PUBLISH-PROJECT.md`).
- Money math stays in cents; estimates read `window.NBD_ESTIMATE_CONFIG`.

## Code taste and change discipline

- The CSP blocks CDNs, so prefer the platform; a dependency that earns its place
  is vendored under `docs/`.
- Bug fix = failing test (or a flipped `KNOWN BUG` pin) first, then the fix.
- Unrelated dead code: mention it in the PR, don't delete it. Remove only what
  YOUR change orphaned, after grepping `tests/` and `window.` exports.
- "Impossible" input isn't: absent claims, Timestamps, legit 0s and lead fields
  have all bitten. Drop a guard only when the code path proves it.
- Headless and merge-queue runs that hit two readings of the ask pick the safer
  one and write the assumption into the PR body.

## Editing files on Windows

- **Never `sed -i` across a glob of repo files.** Git Bash's sed rewrites every
  file LF-only, which shows as ` M` in `git status` with an empty `git diff`. Use the
  Edit tool, or a Node script that detects each file's EOL.
- **Never run a `\n` → `\r\n` pass twice over the same string.** The lone CR bytes
  make git treat the file as binary and report every line as rewritten. Build
  blocks with plain `\n`, convert once at write time, and assert no lone CR.
- Diagnose and clear: `documentation/audit/GIT-PHANTOM-MODIFICATIONS-2026-09-05.md`.

## Pre-push gates

```bash
node scripts/pr-preflight.js      # runs the gates your changed files need; read-only
```

- `tests/smoke.test.js` needs `functions/node_modules`; preflight reports it as
  SKIP without them.
- Emulator suites in this sandbox need the proxy env scrubbed:
  `env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy npx firebase-tools emulators:exec …`
- Don't commit `proxy-agent-negotiate` lockfile drift from a local
  `npm install` in `tests/`.
- Parallel PRs collide on `documentation/INDEX.md` and `tests/ci-manifest.json`:
  add those lines with `node scripts/index-anchor.js`, and never drop another PR's
  line. Queue behaviour: `documentation/runbooks/MERGE-QUEUE.md`.
