# Henry can draft a roof estimate (J-110, 2026-12-29)

One bot key the owner picks may DRAFT a full roof replacement estimate. The CRM works out every price. Nothing it
makes can be sent, signed or accepted, and it is off on every key until the owner switches it on.

## How the price stays the owner's price

There is no second pricing engine. `functions/estimate-engine.js` loads the Estimate Builder's own browser files into a
private window (a fresh one per call), applies the roof facts, and reads the prices back. The file list is
`functions/estimate-engine-files.json`. `scripts/copy-estimate-engine.js` copies those files from `docs/pro/js` into
`functions/estimate-engine/` as the functions `predeploy` step (gitignored, never committed). The deploy decision script
counts them as function inputs, so a pricing change reaches the server with the same push. Cost: a push that touches
only those files now also redeploys functions (about 16 minutes).

The bot sends facts about the roof through `docs/pro/js/estimate-agent-draft.js` (byte-identical copy in `functions/`).
There is no field for a price, rate, tax, discount or deposit; one that looks like money is refused in words. If Company
Prices cannot be read, or any package has no saved rate, it stops. It never falls back to the starter rates.

## The three tools

| Tool | What it does |
|---|---|
| `find_job` | One exact ID (lead, customer, job, estimate, invoice or draft) to the customer, jobs, latest estimate, waiting drafts. An unknown ID is a clear not-found. |
| `draft_estimate` | Makes a draft on an existing lead, or changes one that is still waiting. |
| `draft_estimate_pdf` | A private link to a PDF preview: 30 minutes, 20 opens, DRAFT on every page, nothing to sign. |

## Where a draft lives

In the Agent inbox (`agent_inbox`, kind `estimate_draft`), not in `estimates`. More than twenty places read `estimates`
(sending, signing, billing, counting), and a bot's draft must not reach any of them. The owner taps **Open in the
Estimate Builder**: the same facts go into the owner's own builder, which prices them again and says so if the total
moved. Saving it there is the approval.

The inbox row and the key's switch are in `docs/pro/js/estimate-agent-ui.js`, fetched only when a draft is waiting or
Settings opens, so the dashboard's first load stays under its size limit.

## The permission

`agent_keys/{hash}.grants: ['estimate_draft']`, written only by `saveAgentSettings({ keyGrant })` called by the
company's owner (the switch on the key row in Settings, Bots & API). Read from the key's own record on every call. It can
be given only to NBD's Henry key (`marcus`). Never to another house bot, a company's own bot or a personal key. A new key
starts without it.

## Not covered, on purpose

- Insurance jobs, repairs, gutters and siding. They are priced line by line or are the owner's call; the tool refuses them.
- Valley style, boot and drip edge colors, photos: the owner picks them in the builder.
- A paper number that is only on a Drive document and not in the CRM is not found by `find_job`.

Workmanship terms on a draft come from the same builder files, so the two-year Economy term (J-101) shows on drafts as
soon as that change is live.

## To switch it on

1. The pull request is merged and deployed (owner's OK).
2. Settings, Bots & API, Henry's key: tick **This key may draft roof estimates**.
3. To take it back: untick it. It stops on the next call, and open PDF links die with it.

Tests: `tests/henry-draft-estimate-2026-12-29.test.js`.
