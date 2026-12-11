# Power stack: vendored Claude Code skills

Skills in this folder load automatically in any Claude Code session opened on
this repo (overnight `/goal` rounds included). They are plain markdown copied
from four public packs, pinned to the commits below. Nothing from those packs
was installed or run: no setup scripts, no hooks, no plugins, no binaries.

Vetting notes: [POWER-STACK-SKILLS-2026-12-11](../../documentation/audit/POWER-STACK-SKILLS-2026-12-11.md).

## Pins

| Pack | Repo | Commit | Licence |
|---|---|---|---|
| gstack | garrytan/gstack | `2905d06e81e2f6ad499c3eb19a75ae2ddb3cf502` (v1.110.3) | MIT, [LICENSES/gstack-MIT.txt](LICENSES/gstack-MIT.txt) |
| pstack | cursor/plugins, path `pstack/` | `8b41f6814e682e6c9614ab8537724a0dc72bdc3a` (v0.15.51) | MIT, [LICENSES/pstack-MIT.txt](LICENSES/pstack-MIT.txt) |
| Matt Pocock skills | mattpocock/skills | `de544d8daf3a6da0c6e55fee8b0c136bef0b1b8e` (v1.3.2) | MIT, [LICENSES/mattpocock-skills-MIT.txt](LICENSES/mattpocock-skills-MIT.txt) |
| Karpathy guidelines | forrestchang/andrej-karpathy-skills | `2c606141936f1eeef17fa3043a72095b4765b9c2` | MIT (declared in its plugin.json) |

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

The Karpathy pack is one skill, `karpathy-guidelines`. Its four rules (think
before coding, simplicity first, surgical changes, goal-driven execution) are
already the "Change discipline" section of the root `CLAUDE.md` (Repo Lab,
2026-10-05), which loads in every session. It is not copied again here, so
the same rules don't load twice.

## Local edits

Each edited file carries an `NBD local edit` comment at the top.

- `gstack-review`: the upstream skill calls a `gstack-diff-base` binary we
  don't install; replaced with the plain-git fallback the skill itself gives.
- `gstack-plan`: dropped the QM-host shell wording (`execute`, `cd` note).
- `blast-radius`: removed references to pstack skills we didn't take
  (`arena`, `unslop`, `how`, `why`); multi-model fan-out only when asked.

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
- Overlaps resolved: one review skill (`gstack-review`; Claude Code's built-in
  `/code-review` stays available), one TDD skill (Matt Pocock's over pstack's).

## Updating

Re-copy from a newer commit by hand, re-read the diff for new shell lines,
hooks, URLs or "don't ask" wording, then update the pins above.
