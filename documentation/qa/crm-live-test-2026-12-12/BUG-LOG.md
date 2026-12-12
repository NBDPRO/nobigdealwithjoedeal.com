# CRM live test, 2026-12-12: bug log

Joe's live test of the CRM and its bot connectors on 2026-12-12. The CRM bugs (TASK 1) and the bot connectors (TASK 2) go out as two separate draft PRs; each PR owns its own section of this note. Public-repo note: no key values, key prefixes, uids or customer details here.

## Bot connectors (TASK 2)

**Report:** six of the eight house-bot CRM connectors (Chief of Staff, Marcus, Frank, Quinn, Theo, Tucker) fail with `MCP error -32000: Connection closed` after OAuth discovery. Dana and Priya work. `/api/mcp` takes only a static `Authorization: Bearer nbdk_…` key and has no OAuth. With no key it answered 401 with no `WWW-Authenticate` header, and `/.well-known/oauth-*` returned the HTML 404 page.

### Step 1: the read-only check

**Not run against production from this session.** The cloud session has no Firestore credentials (no ADC, no service account), and none were added, so `agent_keys`, `agent_settings` and `feature_flags/global` could not be read here. The PR adds [`scripts/agent-keys-health.js`](../../../scripts/agent-keys-health.js), a read-only check that writes nothing (there is no `--apply`) and never prints a key, a key prefix or a full hash. Run it on the PC with ADC:

```
node scripts/agent-keys-health.js
```

Per house bot it shows each key's `active`, `createdBy` (shortened), whether `keyCreatorAllowed` still passes, platform / label, `createdAt`, `lastUsedAt`, `revokedAt`, and whether any key would connect; then the company switch, `paused`, `pausedPlatforms`, `pausedBots` and `feature_flags/global.agentMcpDisabled`.

**What the repo's own records already say (unverified against prod until the script runs):**

- [BOTS-AGENTS-SCHEDULES-REVIEW-2026-11-22](../../audit/BOTS-AGENTS-SCHEDULES-REVIEW-2026-11-22.md), progress 2026-11-25: "The six Grok office-twin keys were revoked on 2026-11-25, with Joe's approval." The six office bots are exactly CoS, Marcus, Tucker, Quinn, Frank and Theo. "The six Claude bot keys are untouched." Dana and Priya are the Grok content team, whose keys were not revoked.
- `tests/agent-door-hardening-2026-11-25.test.js` §F pins the same fact: a revoked key gets a 401.
- [NEXT_SESSION-2026-10-02-part4](../../projects/NEXT_SESSION-2026-10-02-part4.md): the Grok Bot app's built-in remote connector can't attach a key; its working path is an `mcp-remote` wrapper that adds the Bearer header.

**Diagnosis (code-verified):** "Connection closed after OAuth discovery" is what `mcp-remote` does after a **401**: it starts OAuth discovery, finds none, and exits, so the host reports the stdio server as closed. Nothing else in the door produces that pattern:

- The kill switches can't. `pausedBots`, `pausedPlatforms`, `paused` and `agentMcpDisabled` are checked only on `tools/call` (`functions/agent-mcp.js` handleRpc) and answer a 200 with a tool error; `initialize` and `tools/list` still work.
- The company switch (`agent_settings.enabled === false`) answers 403, the plan gate 402, and a creator-check outage 503. None is a 401.
- A 401 comes only from: no key or a malformed header, a key that is not in `agent_keys`, `active !== true`, a creator who fails `keyCreatorAllowed` (disabled, viewer, or moved company), or a bot / scope mismatch.

So the six connectors are presenting keys that the door refuses, most likely the six Grok office-twin keys revoked on 2026-11-25. If the script shows those six connectors' keys active and allowed, the next suspect is a connector config that sends no header (the Windows `mcp-remote` space bug: write `Authorization:Bearer ${CRM_KEY}` with no space after the colon, as the Bots & API page's example does). The missing `WWW-Authenticate` header and the HTML 404 did not cause the failure; they only made it look like an OAuth problem.

### Step 2: the server change (draft PR)

| Item | Status | What changed |
|---|---|---|
| `WWW-Authenticate: Bearer realm="nbd-crm"` on 401 | fixed | Every 401 from `/api/mcp` carries it. When a key was sent and refused it adds `error="invalid_token"` (RFC 6750 §3.1), so the client log says the key was rejected, not that OAuth is missing. |
| JSON 404 for `/.well-known/oauth-*` | fixed | `firebase.json` rewrites `/.well-known/oauth-*` and `/.well-known/oauth-*/**` to `crmMcp`, which answers `404 {"error":"not_found", …}` with a line saying to send the bot key as a Bearer header. It reads no key, and works with the env kill switch on. `/.well-known/atproto-did` keeps its own rule. Takes effect on the next deploy after merge. |
| Tests | fixed | `tests/agent-mcp-auth-challenge-2026-12-12.test.js` (node bucket): both 401 forms, all 8 house bots get 200 and exactly their role tools from `tools/list`, the four discovery paths, the rewrites, and no OAuth endpoints. 12 of its 29 checks fail on the old code. |
| No OAuth server | as asked | None built. |
| "All 8 connectors load" | not reproduced here | Needs the connector-side change below, then a live check after the merge and deploy. |

### What Joe changes on his side

Each failing connector must send a key that is active today, as the header `Authorization: Bearer <key>`. For the six office bots: in Settings → Bots & API, make a new key for each one (platform Grok, label e.g. "Grok office"), and paste it into that connector's own key secret, keeping each bot's unique server name and secret name. With `mcp-remote` the arg is `--header` then `Authorization:Bearer ${CRM_KEY}` (no space after the colon), with `CRM_KEY` in the connector's env. Or, if the Grok office twins stay retired as decided on 2026-11-25, remove those six connectors from the Grok app; the office team runs as the Claude routines, whose keys are untouched.
