# Power stack skills, second list (2026-12-11)

Ask (Jo, 2026-12-11): "Add all 11 skills" from a screenshot titled "11 great
skills and repos to have your Claude download", then "Check these out too" on a
"7 fastest growing Claude skills on GitHub" screenshot. Every repo was cloned
read-only and read at the source; nothing was installed or run. First list:
[POWER-STACK-SKILLS-2026-12-11](POWER-STACK-SKILLS-2026-12-11.md). Pins, skill
table and local edits: [.claude/skills/THIRD-PARTY.md](../../.claude/skills/THIRD-PARTY.md).

## The 11-item list

| # | Item | Repo | Verdict |
|---|---|---|---|
| 1 | Grill Me | mattpocock/skills | Already in (first list) |
| 2 | Superpowers | obra/superpowers @ `22f0b46` | 10 of its 15 skills in, edited (below) |
| 3 | Office file skills | anthropics/skills @ `c82f95b` | In: `docx`, `pdf`, `pptx`, `xlsx` |
| 4 | Frontend Design | anthropics/skills | In, bound to DESIGN.md and the CSP |
| 5 | Webapp Testing | anthropics/skills | In, local server or emulators only |
| 6 | Deploy to Vercel | vercel-labs/agent-skills @ `5a37a63` | Left out: the site ships through Firebase Hosting on a push to main, and the skill runs `git add .`, commits and pushes or uploads to Vercel |
| 7 | Planning with Files | OthmanAdi/planning-with-files @ `e400c9c` | In, trimmed (below) |
| 8 | Doc Co-authoring | anthropics/skills | In |
| 9 | Skill Creator | anthropics/skills | In; evals only when Jo asks |
| 10 | Awesome Claude Skills | ComposioHQ/awesome-claude-skills @ `be2a406` | Left out: a link list; its own skills need a Composio account or copy Anthropic's |
| 11 | Awesome Opus 5.5 Videos | yihui-dev/awesome-opus5-5-videos @ `92aee2f` | Left out: a gallery of video prompts with tracking links, not a skill |

### Superpowers: what was risky

- `brainstorming` and `writing-plans` save specs and plans under
  `docs/superpowers/`. `docs/` is the live public site, so both now save to
  `documentation/projects/specs|plans/` and link from INDEX.
- `brainstorming`'s Visual Companion starts a local node server and loads a
  remote logo; removed.
- `using-superpowers` tells the model it must run a skill check before every
  reply ("YOU DO NOT HAVE A CHOICE") and its `hooks.json` injects that into
  every session; left out.
- `finishing-a-development-branch` offered a local merge into main; removed.
- `executing-plans` / `subagent-driven-development` keep going without
  check-ins; they now also stop for anything CLAUDE.md needs Jo's OK for.
  Their scripts only write to the git-ignored `.superpowers/`.
- `using-git-worktrees` auto-ran npm/pip/cargo installs; replaced with "run
  only what CLAUDE.md names, ask before installs".
- Duplicates left out: `test-driven-development` (we have `tdd`),
  `systematic-debugging` (`diagnosing-bugs`), `writing-skills`
  (`skill-creator`); `diagnosing-superpowers` is for the plugin itself.

### Planning with Files: what was cut

Its frontmatter registers hooks (UserPromptSubmit, PreToolUse, PostToolUse,
Stop) that run its scripts, a session-catchup script, a `~/.claude/loop.md`
turn-loop and autonomous/gated modes. All removed. What is left is the
three-file method; the files live in a git-ignored `.planning/<date>-<slug>/`
folder rather than the repo root (the repo is public).

## The 7 trending skills (checked, not added)

Not in this PR; Jo picks.

| Name | Repo (confidence) | Verdict |
|---|---|---|
| hallmark | Nutlope/hallmark (high) | Skip: builds new pages from scratch, overlaps `frontend-design`; optional global hook installer and a Together AI API call |
| anatomy | wheresryan22/anatomy (medium-high) | Skip: off-mission; its publish script runs `git push --force` |
| ECC | affaan-m/everything-claude-code (high) | Skip: about 28 hooks, writes state under `~/.claude`, teaches force-with-lease |
| impeccable | pbakaus/impeccable (high) | Skip: hooks, downloads a binary into `~/.impeccable`, telemetry and a daily update check on by default |
| ponytail | DietrichGebert/ponytail (high) | Skip the plugin (hooks, ledger in `~/.config`); CLAUDE.md already borrowed its rules. `ponytail-debt` alone is optional |
| mattpocock/skills | (already pinned) | Worth adding: `handoff` (saving to documentation/projects), `pr`, and `git-guardrails-claude-code` edited to block only force-push and pushes to main. Maybe: `research`, `wizard` |
| security-audit-skill | cloudflare/security-audit-skill @ `b76cf16` (high, MIT) | Worth adding `skills/security-audit`, edited: output outside the repo (default is `~/security-audit-skill/<repo>/`), diff review by default, a full audit (roughly $17 to $51 of tokens) only when Jo asks, never overnight |
