# Power stack skills vetting (2026-12-11)

Ask (Jo, 2026-12-11): add "the four horsemen" from a reel to the Claude Code
power stack: garrytan/gstack, cursor/plugins `pstack/`, Andrej Karpathy, and
mattpocock/skills. Read only; nothing from any pack was installed or run.
Result: 10 markdown skills vendored under `.claude/skills/`, pinned, with the
list, pins, licences and local edits in
[.claude/skills/THIRD-PARTY.md](../../.claude/skills/THIRD-PARTY.md).

## Which Karpathy repo

The reel shows only Karpathy's profile, no repo. The pack meant is almost
certainly forrestchang/andrej-karpathy-skills: a CLAUDE.md/skill of four rules
drawn from Karpathy's post on LLM coding mistakes, and the one these reels pass
around. Karpathy has no Claude Code skills repo of his own that I know of. We
already adopted it on 2026-10-05 (root CLAUDE.md "Change discipline"), so it
is pinned in the manifest but not copied again.

## Findings per pack

**gstack** (MIT, v1.110.3, 2905d06): a large framework, ~75 skills plus a
6,262-line `setup`, a compiled headless browser and ~250 helper scripts.
Risks found: `setup` registers a PreToolUse destructive-command hook in the
global `~/.claude/settings.json` by default and can add a SessionStart
auto-update hook (`--team`); skills run `` !`…` `` shell lines on load that
call `gstack-update-check` (raw.githubusercontent.com, api.github.com);
opt-in telemetry to a Supabase project (`supabase/config.sh`); local usage log
with repo names; `setup-browser-cookies` imports real-browser cookies; `ship`
pushes without asking for routine work and `land-and-deploy` merges. Only the
two "QM sandbox" skills are self-contained markdown: taken (`gstack-review`,
`gstack-plan`), with the helper-binary step swapped for the skill's own git
fallback.

**pstack** (MIT, Lauren Tan, v0.15.51, cursor/plugins 8b41f68): 60 skills, no
hooks, no MCP config, no telemetry; ships a Claude Code build under
`harness/pstack/claude-code`. Not related to gstack. Risks: `poteto-mode`
says external actions "proceed without asking", its playbooks merge
(`gh pr merge --squash`) and `--force-with-lease`; `setup-pstack` writes to
`~/.claude/rules/`; `statechart` scripts download toolchains. Taken:
`blast-radius`, `principle-prove-it-works`, `principle-fix-root-causes`.

**Matt Pocock skills** (MIT, v1.3.2, de544d8): clean. No hooks, no network
calls in skills, no install step needed for markdown use. Many skills assume
an issue tracker configured by `setup-matt-pocock-skills`. Taken:
`diagnosing-bugs`, `tdd`, `codebase-design`, `grilling`, `grill-me`.

**Karpathy guidelines** (MIT per plugin.json, no LICENSE file, 2c60614): one
markdown skill, no scripts. Already in CLAUDE.md.

## Fit with the house rules

Everything taken is read/plan/debug/test guidance. Nothing pushes, merges,
force-pushes, sends messages or touches hooks/settings, so it sits inside Jo's
draft-only, no-merge-without-OK and never-force-push rules. Skills that broke
those rules were left out (list in THIRD-PARTY.md). `.gitignore` now ignores
`.claude/*` except `.claude/skills/`, so `settings.local.json` stays out of git.

## Not done

- No `.claude/settings.json` deny rules (e.g. `git push --force`). gstack's
  `careful` pattern list would be a good source; that is a settings change
  for every session, so it waits for Jo.
