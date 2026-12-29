# Token-saving rules and four claude-code-templates files (2026-12-20)

Ask (Jo, 2026-12-20): Grok vetted two GitHub repos, nagisanzenin/nonhuman and
davila7/claude-code-templates. Jo asked for Grok's six nonhuman lines in
CLAUDE.md and for "the 4/5 you think are worth keeping", copied by hand, with
nothing installed and no `npx`. Manifest and pins:
[.claude/skills/THIRD-PARTY.md](../../.claude/skills/THIRD-PARTY.md).

## nonhuman

A single markdown skill. Only Grok's six lines went in, as the "Working lean"
section of [CLAUDE.md](../../CLAUDE.md): batch independent tool calls, grep
before reading, one edit per file, small command output that keeps the failing
line, narrow tests then the full suite before a PR, and never skip security
checks. Its "no comments", "at most one test" and "3-line final reply" rules
were left out because they work against PR review and QA.

> **Update 2026-12-25:** Joe asked for a shorter `CLAUDE.md` for newer models. The five
> token-saving lines and the "Working lean" heading came out; the never-skip-security line
> stays word for word, under "Security and tenants".

## claude-code-templates @ `e91df4f`

MIT licence (Copyright (c) 2025 Daniel (San) Ávila), copied to
`.claude/skills/LICENSES/claude-code-templates-MIT.txt`; each copied file names
its source path and the licence. Files were read from raw GitHub URLs; the
catalog's installer, which sends usage telemetry by default, was not run.

| File | Verdict | What changed |
|---|---|---|
| Stripe integration skill | Kept | Install lines (`npx ... --mcp`, `--setting`, `skills add`, `stripe plugin install`) and the Atlas paragraph removed; NBD notes on `functions/stripe.js`, the pinned API version and live charging |
| Code reviewer agent | Kept, read-only | Tools Read, Glob, Grep (upstream also had Write, Edit, Bash); reviews the diff it is handed; NBD hard-rule checks added |
| Secret scanner hook | Kept | Allowlist and tuning below |
| SEO skill | Kept as reference | NBD marketing rules, CSP and generator-region notes |
| PR review template | Skipped | Superpowers' `requesting-code-review` already covers it |
| Firebase skills | Skipped | Weak, and they tell you to install outside packages |

## Secret scanner tuning

Upstream, run over every file tracked in main, flagged 136 lines, all false
positives:

- 32 Cloudflare hits: git SHAs starting `cf` in `.github/workflows/ci.yml`
  (the pattern was any "cf" plus 37 characters). Now it needs a
  `cf`/`cloudflare` token or key assignment.
- 29 "UUID" hits (low severity): XML schema ids and placeholders. Dropped.
- 55 Google/generic key hits: 54 on the Firebase web `apiKey` (public by
  design and already allowed in `.gitleaks.toml`) and 1 on a fake key in a
  test. Those two exact values are allowlisted; any other Google key still
  blocks.
- 20 password/JWT hits: emulator seed passwords and synthetic fixtures under
  `tests/`. The two emulator passwords are allowlisted by exact value; the loose
  password/JWT/generic shapes are skipped under `tests/` only, as gitleaks does.
  Provider keys are still scanned there.

After tuning: 0 hits on main and on the new files. Planted test keys still
block (exit 2): a Stripe live secret key, an Anthropic key, a non-NBD Google
key under `tests/`, and a `git -C <dir> commit`. `git status` and a file with
only the allowlisted key pass. Two upstream bugs fixed: emoji output could
crash on a Windows console and let the commit through, and paths were read
from the shell's current folder rather than the repo root.

Limits: it only sees commits Claude makes through the Bash tool. A commit typed
by hand is covered by CI's grep step and gitleaks. It needs `python3` on PATH;
on a Windows machine where only `python` or `py` exists the hook errors without
blocking, so CI stays the backstop there.
