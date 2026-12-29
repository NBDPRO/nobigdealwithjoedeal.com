# Grok bots that can't reach the CRM: what to check, bot by bot

**Written 2026-12-17.** Grok's own notes say five of the Legends bots' CRM connectors failed as of 2026-12-14: Ben Franklin (finance), Henry Ford (ops), Lincoln (fact & compliance), Edison (opportunities) and Dale Carnegie (customer care). JFK (Chief of Staff) and others work.

## What the repo shows

**No code cause.** Each of the five bots is still a house bot, and a fresh key for any of them gets in. CoS (JFK) runs on the same login code, and that code (`functions/agent-mcp.js`) has not changed since #3460 (2026-12-12). The Legends rename was only in Grok and AGENTS.md. The CRM still knows the bots by their old ids, which is fine: a key carries the id, not the name. (2026-12-27: the cards on Settings → Bots & API now show the Legends names too. The ids did not change.) The tests in [the Dec 12 bug log](../qa/crm-live-test-2026-12-12/BUG-LOG.md) ("Bot connectors") log in with a fresh key for all 8 house bots and get each bot's role tools back.

**The likely cause is the keys.** The six Grok office-twin keys (CoS, Marcus, Tucker, Quinn, Frank, Theo) were revoked on 2026-11-25, with Joe's OK ([bots review](../audit/BOTS-AGENTS-SCHEDULES-REVIEW-2026-11-22.md), progress 2026-11-25). A revoked key gets a 401, and `mcp-remote` turns a 401 into "MCP error -32000: Connection closed". JFK working now most likely means CoS got a new key after Dec 12 and the other five didn't. Nobody has read production to confirm this. This note is the check.

## The five bots

| Legends name | CRM bot id | Card on Settings → Bots & API |
|---|---|---|
| Ben Franklin (finance) | `frank` | Ben Franklin · Business Finance |
| Henry Ford (ops) | `marcus` | Henry Ford · NBD Ops |
| Lincoln (fact & compliance) | `quinn` | Lincoln · Fact & Compliance |
| Edison (opportunities) | `theo` | Edison · New Opportunities |
| Dale Carnegie (customer care) | `tucker` | Dale Carnegie · Customer Care |

## Step 1: look (read-only, changes nothing)

On the PC with Google sign-in (`gcloud auth application-default login`), run:

```
node scripts/agent-keys-health.js
```

It writes nothing and never prints a key. For each bot it shows each key's `active`, whether its maker still passes the check, `platform`, `createdAt`, `lastUsedAt` and `revokedAt`, then the company switch and the pauses. Or open Settings → Bots & API: each bot card lists its keys with "made" and "last used".

## Step 2: what to do, per bot

Do this for each of `frank`, `marcus`, `quinn`, `theo` and `tucker`.

1. **No active key** (the expected case): on that bot's card pick **Runs on Grok**, press **New key** (or **Create key**) and copy the key. It is shown once. Paste it into that Grok bot's connector as its `CRM_KEY` secret. The connector's args must read `--header` then `Authorization:Bearer ${CRM_KEY}`, with no space after the colon (the Windows `mcp-remote` bug). Keep one key per bot: never share one key between two bots.
2. **Active key, still fails:** the connector probably isn't sending it. After the Legends rename, check that the secret name in the connector's `env` is exactly the one its `args` uses (`${CRM_KEY}`), and that each bot has its own server name. If you can, have Grok capture the exact error text (step 3).
3. **Key refused for its maker:** if the script says the key's maker no longer passes (account disabled, made a viewer, or moved company), revoke that key and make a new one while signed in as the owner.
4. **Tools load but every call says "paused":** look at `agent_settings/{NBD company id}` in the Firebase console. Take `grok` out of `pausedPlatforms` or the bot's id out of `pausedBots`, but only if you mean to turn the bot back on. Other keys' pauses are a separate decision.
5. **Retired on purpose:** if the Grok office twins stay retired (the 2026-11-25 decision), remove these five connectors from the Grok app instead. The office team runs as the Claude routines, whose keys were not touched.

## Step 3: if it still fails, capture this

Have Grok (or Joe) copy, for one failing bot:

- the exact error text from the Grok connector log, word for word
- the HTTP status from `/api/mcp`, and the `WWW-Authenticate` header if one comes back. `error="invalid_token"` means a key arrived and was refused (revoked, unknown, or its maker failed the check). No `error=` means no key arrived (header missing or malformed). 403 means bots are switched off for the company, 402 means the plan check, 429 means the 150-calls-an-hour limit per key, and 503 means the connection is switched off or the server couldn't check the key just then.
- when it happened, so it can be matched to the `crmMcp` logs

Never paste the key itself anywhere: not in chat, the Board or AI files.
