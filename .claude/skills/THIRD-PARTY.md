# Power stack: vendored Claude Code skills

Skills in this folder load automatically in any Claude Code session opened on
this repo (overnight `/goal` rounds included). They are plain markdown copied
from public packs, pinned to the commits below. Nothing from those packs
was installed or run: no setup scripts, no hooks, no plugins, no binaries.

Vetting notes: [POWER-STACK-SKILLS-2026-12-11](../../documentation/audit/POWER-STACK-SKILLS-2026-12-11.md)
(first four packs, PR #3447) and
[POWER-STACK-SKILLS-2-2026-12-11](../../documentation/audit/POWER-STACK-SKILLS-2-2026-12-11.md)
(the "11 skills and repos" list).

## Pins

| Pack | Repo | Commit | Licence |
|---|---|---|---|
| gstack | garrytan/gstack | `2905d06e81e2f6ad499c3eb19a75ae2ddb3cf502` (v1.110.3) | MIT, [LICENSES/gstack-MIT.txt](LICENSES/gstack-MIT.txt) |
| pstack | cursor/plugins, path `pstack/` | `8b41f6814e682e6c9614ab8537724a0dc72bdc3a` (v0.15.51) | MIT, [LICENSES/pstack-MIT.txt](LICENSES/pstack-MIT.txt) |
| Matt Pocock skills | mattpocock/skills | `de544d8daf3a6da0c6e55fee8b0c136bef0b1b8e` (v1.3.2) | MIT, [LICENSES/mattpocock-skills-MIT.txt](LICENSES/mattpocock-skills-MIT.txt) |
| Karpathy guidelines | forrestchang/andrej-karpathy-skills | `2c606141936f1eeef17fa3043a72095b4765b9c2` | MIT (declared in its plugin.json) |
| Anthropic skills | anthropics/skills | `c82f95bc9d46711013adb11f692bcd915f559ce0` | Apache-2.0, [LICENSES/anthropic-skills-Apache-2.0.txt](LICENSES/anthropic-skills-Apache-2.0.txt) (also `LICENSE.txt` inside each skill that ships one) |
| Superpowers | obra/superpowers | `22f0b463e7a5e579904dd6211a520321035526f7` | MIT, [LICENSES/superpowers-MIT.txt](LICENSES/superpowers-MIT.txt) |
| Planning with Files | OthmanAdi/planning-with-files | `e400c9c974a2c955d3b50ec00e3b5025ecd670ec` (v3.31.0) | MIT, [LICENSES/planning-with-files-MIT.txt](LICENSES/planning-with-files-MIT.txt) |
| claude-code-templates | davila7/claude-code-templates, path `cli-tool/components/` | `e91df4fb103ca249186403051f702418ac5f130b` | MIT, [LICENSES/claude-code-templates-MIT.txt](LICENSES/claude-code-templates-MIT.txt) |

## What each skill adds and how to use it

Skills marked "slash only" never load on their own; type the slash command
(or put it in a `/goal` brief). The others Claude picks up when the task fits.

| Skill | From | Upstream path | Use |
|---|---|---|---|
| `gstack-review` | gstack | `qm/sandbox/skills/gstack-review` | Read-only branch/PR review that reports only bugs worth blocking a merge, each proven with `file:line`. Use: "review this branch". |
| `gstack-plan` | gstack | `qm/sandbox/skills/gstack-plan` | Before building: challenges scope, then architecture, code quality, tests and performance; ends with a build plan. Use: "plan this feature". |
| `blast-radius` | pstack | `pstack/skills/blast-radius` | What a change could break outside the diff, with the one safety fact proven by running code. Slash only: `/blast-radius`. |
| `principle-prove-it-works` | pstack | `pstack/skills/principle-prove-it-works` | Check the real artifact before calling work done. Slash only. |
| `principle-fix-root-causes` | pstack | `pstack/skills/principle-fix-root-causes` | Fix the first wrong decision, not where the symptom surfaced. Slash only. |
| `diagnosing-bugs` | Matt Pocock | `skills/engineering/diagnosing-bugs` | Six-phase debug loop: build a red-capable repro first, then hypotheses, instrument, fix with a regression test, clean up. Use: "debug this". |
| `tdd` | Matt Pocock | `skills/engineering/tdd` | Red-green loop at agreed seams, with test and mocking guidance. Use: "fix this test-first". |
| `codebase-design` | Matt Pocock | `skills/engineering/codebase-design` | Deep-module vocabulary that `tdd` calls for interface questions. |
| `grilling` / `grill-me` | Matt Pocock | `skills/productivity/grilling`, `grill-me` | Interview rounds to stress-test a plan, one numbered question each with a recommended answer. Interactive only; `/grill-me` is slash only. |
| `docx`, `pdf`, `pptx`, `xlsx` | Anthropic | `skills/<name>` | Read, make and edit Word, PDF, PowerPoint and Excel files, with the helper scripts each ships. Use: "make this a Word doc", "fill this PDF form". |
| `frontend-design` | Anthropic | `skills/frontend-design` | Layout, hierarchy and type decisions for new or reshaped UI, inside DESIGN.md and the locked palette. |
| `webapp-testing` | Anthropic | `skills/webapp-testing` | Drive a local build with Playwright: screenshots, console logs, click-through checks. |
| `doc-coauthoring` | Anthropic | `skills/doc-coauthoring` | Structured co-writing of a spec, proposal or decision doc: gather context, draft, then test it on a fresh reader. |
| `skill-creator` | Anthropic | `skills/skill-creator` | Write or improve a skill, with optional evals (token-heavy, only when asked). |
| `brainstorming` | Superpowers | `skills/brainstorming` | Ask, play back and write a short design before building; hands off to `writing-plans`. |
| `writing-plans` | Superpowers | `skills/writing-plans` | Turn a design into a task-by-task plan with exact files, tests and commands. |
| `executing-plans` | Superpowers | `skills/executing-plans` | Carry out a plan yourself, task by task, test-first, with a ledger and one review at the end. |
| `subagent-driven-development` | Superpowers | `skills/subagent-driven-development` | Carry out a plan with one implementer subagent and one reviewer per task (costs more tokens than `executing-plans`). |
| `requesting-code-review` / `receiving-code-review` | Superpowers | `skills/<name>` | Send a read-only reviewer subagent; weigh review feedback on its merits before changing code. |
| `verification-before-completion` | Superpowers | `skills/verification-before-completion` | Run the command and read its output before saying anything is done or passing. |
| `dispatching-parallel-agents` | Superpowers | `skills/dispatching-parallel-agents` | Split independent problems across subagents. |
| `using-git-worktrees` / `finishing-a-development-branch` | Superpowers | `skills/<name>` | Start work in an isolated worktree; at the end, push and open a PR or keep the branch (no local merges here). |
| `planning-with-files` | Planning with Files | `skills/planning-with-files` | Keep `task_plan.md`, `findings.md`, `progress.md` in a git-ignored `.planning/<date>-<slug>/` folder for long tasks. |

The Karpathy pack is one skill, `karpathy-guidelines`. Its four rules (think
before coding, simplicity first, surgical changes, goal-driven execution) are
already the "Change discipline" section of the root `CLAUDE.md` (Repo Lab,
2026-10-05), which loads in every session. It is not copied again here, so
the same rules don't load twice.

## claude-code-templates files (2026-12-20)

Grok vetted the catalog; Jo approved four files on 2026-12-20. Copied by hand
from the pin above. The catalog's `npx claude-code-templates` installer (which
sends usage telemetry by default) was not run. Vetting note:
[CLAUDE-CODE-TEMPLATES-2026-12-20](../../documentation/audit/CLAUDE-CODE-TEMPLATES-2026-12-20.md).

| File here | Upstream path | Use |
|---|---|---|
| `.claude/skills/stripe-integration/SKILL.md` | `skills/development/stripe-integration/SKILL.md` | Stripe guidance: fulfill from webhooks, verify signatures on the raw body, idempotency keys, restricted keys. Loads when the task touches Stripe. |
| `.claude/skills/seo/SKILL.md` | `skills/development/seo/SKILL.md` | Reference SEO checklist for the static site; the repo's own SEO scripts come first. |
| `.claude/agents/code-reviewer.md` | `agents/development-tools/code-reviewer.md` | Read-only reviewer subagent (Read, Glob, Grep only). Hand it the diff; it returns severity-ranked findings and a merge verdict. |
| `.claude/hooks/secret-scanner.py` + `.claude/settings.json` | `hooks/security/secret-scanner.py` + `.json` | Blocks a `git commit` that Claude runs when the files hold a secret shape. Standard-library Python, no network. Hand-typed commits rely on CI's gitleaks. |

Left out: the PR review template (`skills/development/requesting-code-review/code-reviewer.md`;
`requesting-code-review` from Superpowers is already here) and every Firebase
skill in the catalog.

## Local edits

Each edited file carries an `NBD local edit` comment at the top.

- `gstack-review`: the upstream skill calls a `gstack-diff-base` binary we
  don't install; replaced with the plain-git fallback the skill itself gives.
- `gstack-plan`: dropped the QM-host shell wording (`execute`, `cd` note).
- `blast-radius`: removed references to pstack skills we didn't take
  (`arena`, `unslop`, `how`, `why`); multi-model fan-out only when asked.

- Anthropic `docx`, `pdf`, `pptx`, `xlsx`: never install packages into this
  repo; customer paper follows the NBD Document Standard.
- Anthropic `frontend-design`: DESIGN.md, the locked palette and the CSP win
  (no new palette, no CDN fonts, no inline scripts).
- Anthropic `webapp-testing`: local server or emulators only, never prod data.
- Anthropic `skill-creator`: evals (`claude -p` loops) only when Joe asks.
- Superpowers: `superpowers:` plugin names made plain; references to its TDD,
  debugging and skill-writing skills point to this repo's `tdd`,
  `diagnosing-bugs` and `skill-creator`. `brainstorming` and `writing-plans`
  save to `documentation/projects/specs|plans/` (linked from INDEX) instead of
  `docs/superpowers/`, because `docs/` is the public site. `brainstorming`
  lost its Visual Companion (a local node server that loads a remote logo).
  `executing-plans` and `subagent-driven-development` keep going without
  check-ins, but now also stop for anything CLAUDE.md needs Joe's OK for.
  `finishing-a-development-branch` no longer offers a local merge into main.
  `receiving-code-review` replies on GitHub only when Joe asks.
  `using-git-worktrees` no longer auto-runs npm/pip/cargo installs.
- claude-code-templates `stripe-integration`: every `npx`, `skills add` and
  `stripe plugin install` line removed, plus the Stripe Atlas paragraph and
  the "Related Skills" line; NBD notes added (where the Stripe code lives,
  the pinned API version, live charging is Jo's call).
- claude-code-templates `seo`: NBD notes added (marketing copy rules, no
  invented ratings or prices in structured data, CSP and generator regions);
  links to its unvendored sibling skills replaced.
- claude-code-templates `code-reviewer` agent: tools cut to Read, Glob, Grep;
  its shell pre-checks now work from the diff it is handed; NBD hard-rule
  checks added; its list of other catalog agents dropped.
- claude-code-templates `secret-scanner.py`: exact-value allowlist (the
  Firebase web key, a test placeholder, two emulator passwords), loose shapes
  skipped under `tests/` only, Cloudflare shape needs a token assignment,
  the any-UUID shape dropped, runs from the repo root, sees `git -C`, plain
  ASCII output. The full list is in the file's header.
- `planning-with-files`: hooks block, every helper script, the turn-loop
  (`~/.claude/loop.md`) and autonomous/gated modes removed; files go in the
  git-ignored `.planning/` folder instead of the repo root.

## Left out on purpose

- Every gstack top-level skill (`review`, `ship`, `careful`, `qa`, ...): each
  runs shell commands as it loads, needs the gstack binary and Bun, checks
  GitHub for updates, and logs usage; `setup` writes hooks into the global
  `~/.claude/settings.json`; optional telemetry posts to Supabase; `ship` and
  `land-and-deploy` push and merge.
- pstack `poteto-mode` and its playbooks: "external actions proceed without
  asking", auto-merge (`gh pr merge --squash`) and `--force-with-lease` pushes,
  which break the draft-only, no-merge-without-OK and no-force-push rules.
  Also `principle-never-block-on-the-human`, `setup-pstack` (writes to
  `~/.claude/rules/`), and the `statechart` scripts (download toolchains).
- Matt Pocock `code-review`, `to-spec`, `to-tickets`, `triage`, `wayfinder`:
  need an issue tracker set up by `setup-matt-pocock-skills`. `handoff` saves
  to `/tmp`, while this repo's handoffs are `NEXT_SESSION-*.md` notes.
  `git-guardrails-claude-code` installs a hook that blocks every `git push`,
  which would stop the overnight rounds from pushing their branches.
- From the "11 skills" list: `deploy-to-vercel` (vercel-labs/agent-skills;
  this site deploys through Firebase Hosting on a push to main, and the skill
  runs `git add .` + push or uploads to Vercel), ComposioHQ/awesome-claude-skills
  (a link list; its own skills route through a Composio account or copy
  Anthropic's), yihui-dev/awesome-opus5-5-videos (a gallery of video prompts,
  not a skill). Grill Me was already in.
- Superpowers `using-superpowers` (forces a skill check before every reply;
  its hook injects it into every session), `diagnosing-superpowers` (only for
  the plugin itself), `test-driven-development` and `systematic-debugging`
  (duplicates of `tdd` and `diagnosing-bugs`), `writing-skills` (duplicate of
  `skill-creator`), its `hooks/` and the brainstorming server scripts.
- Planning with Files `scripts/`, `hooks/`, `commands/`, `secure-planning/`
  and the copies for other editors.
- Overlaps resolved: one review skill (`gstack-review`; Claude Code's built-in
  `/code-review` stays available), one TDD skill (Matt Pocock's over pstack's).

## Updating

Re-copy from a newer commit by hand, re-read the diff for new shell lines,
hooks, URLs or "don't ask" wording, then update the pins above.
