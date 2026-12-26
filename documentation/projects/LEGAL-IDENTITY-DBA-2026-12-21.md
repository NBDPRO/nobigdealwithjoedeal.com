# Company legal name and d/b/a settings (J-053), 2026-12-21

Joe, 2026-12-21: "Take d/b/a off", then "We can even build a better system in the CRM that allows set up of dbas in the system for auto contract formatting". This note records what was built, where it prints, and what still waits on Joe and the attorney.

## What a company sets

Settings > Company Profile > **Legal name & d/b/a** (built by `docs/pro/js/legal-identity-settings.js` under the Letterhead panel; no new markup in `dashboard.html`, loaded lazily from `tenant-account-ui.js`). It writes `companyProfile.brand`:

| Field | Meaning | NBD default |
|---|---|---|
| `entityName` | the legal name that signs | No Big Deal Solutions LLC |
| `entityType` | `llc`, `corporation`, `partnership`, `sole_proprietor` | `llc` (from clause-set.js) |
| `formationState` | two-letter state it was formed in | KY (from clause-set.js) |
| `signerName`, `signerTitle` | who signs, and as what | Jonathan Deal (from clause-set.js), Managing Member |
| `dbas` | up to 5 `{ name, states }`; states are two-letter codes or `ALL` | none (the older `dbaName` shows as a d/b/a with no state) |
| `dbaPrint` | the switch | absent = **off** |
| `dbaOn` | papers it prints on: `contract`, `cancelNotice`, `forms` | absent = all three (only matters with the switch on) |

None of the new keys has an NBD default in `company-profile.js`, so another company never inherits NBD's values. (Updated 2026-12-26: they were in `_IDENTITY_TOP` until Dec 25, where blanking a key with no default did nothing; they came out to keep the boot pages' byte budget. `tests/legal-identity-dba-2026-12-21.test.js` pins that no default exists.)

## The rule (clause-set.js, both copies)

A d/b/a prints only when **all** hold: `dbaPrint === true`, the paper's kind is in `dbaOn`, and a d/b/a lists the job's state (or `ALL`). An unread state, the older `dbaName`, or a d/b/a equal to the legal name never prints. Otherwise the paper names the legal entity alone.

- `identityFor(brand, isNbd)`, `dbaFor(identity, { state, kind })`, `describeParty`, `partyFor(brand, isNbd, { state, kind })`, `signerLineFor(brand, isNbd)`.
- **PARTY-1 v2** prints `{{party}}`: "No Big Deal Solutions LLC, a Kentucky limited liability company" (plus ", doing business as …" with the switch on). `CLAUSE_SET_VERSION` is `CS-2026-12-21.1`. With the d/b/a on for every state, the text equals the attorney packet's PARTY-1 word for word (the test proves it).
- Callers pass the kind and state: the contract (`_clauseSetV1`, kind `contract`), the cancellation notice seller name (`_cancelPacketOpts`, `cancelNotice`), the phase 5 forms (`p5Ctx`, `forms`), the server clause set (`functions/doc-evidence.js`, `contract`) and through it the e-sign PDF.

## Signer line on signed paper

`NBDDocGen._companySignerLine()` reads `signerLineFor`. NBD's is `NBD_REP_SIGNER` to the byte. Another company that set its signer, title and legal name prints "Sam Oak, Owner, Oaks Roofing LLC" where it printed "Authorized OAKS Representative" (rep line, contract execution line, library and template signer lines). A company that set none keeps the old line.

## Change orders, scopes of work, supplement requests (Joe 2026-12-21: "Yes, match contracts")

Their contractor line was "Contractor — No Big Deal Home Solutions" (the brand). It is now "Contractor — " plus the company signer line, so NBD's reads "Contractor — Jonathan Deal, Managing Member, No Big Deal Solutions LLC". A company that has not set its signer keeps "Contractor — <company>". The supplement request golden (`tests/fixtures/paper-cert-signers-golden.json`) was regenerated on purpose; that line is its only change.

## Not changed (decisions for Joe)

- Flag `docClauseSetV1` stays off; with it off, contracts never printed the d/b/a and still don't.
- Invoices print the brand on the letterhead and no legal party line; no d/b/a line was added there.
- The website footer d/b/a sentence is the Templates thread's removal PR, not this one.
- No Firestore rule change: the fields are tenant config on `companyProfile/{companyId}`, which rules already scope to the owner and company admins.

Tests: `tests/legal-identity-dba-2026-12-21.test.js` (new); d/b/a pins moved in `clause-set-v1-2026-11-18`, `contract-v1-preview-findings-2026-11-18`, `esign-pdf-seller-name-2026-11-18`.
