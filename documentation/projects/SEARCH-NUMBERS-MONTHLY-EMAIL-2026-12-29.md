# Google search numbers in the monthly marketing email (2026-12-29)

**What it is:** a section in the monthly marketing email (`monthlyMarketingReport`, the 1st, 7:00 AM Eastern) with last month's clicks and times shown on Google, the top searches and the top pages, each against the month before. The code is `functions/search-numbers.js`; `functions/marketing-report.js` prints it under the website pages and money section.

**Switch:** `SEARCH_NUMBERS_ENABLED=true` in `functions/.env.nobigdeal-pro`. Shipped off (not in that file). It also needs the company's property saved. With either missing the email is the same as before, byte for byte, and Google is not called.

## Setup, by hand (the owner)

1. **Turn on the API.** Google Cloud console, project `nobigdeal-pro`, APIs & Services, Library, "Google Search Console API", Enable. It has no charge.
2. **Give the functions read access.** Search Console, pick the site, Settings, Users and permissions, Add user: `717435841570-compute@developer.gserviceaccount.com`, permission **Restricted**. That is read only. There is no key to make or store.
3. **Save the property** on the company: `companyProfile/{companyId}.searchConsoleProperty`, exactly as Search Console names it. A domain property is `sc-domain:example.com`; an address property is `https://www.example.com/` with the last slash. There is no box for it in Settings yet.
4. **Switch it on:** add `SEARCH_NUMBERS_ENABLED=true` to the env file in a PR and deploy.

If step 1, 2 or 3 is wrong, the email still goes out with one line: "Google search numbers could not be read this month." The function log has the status only (403 = step 1 or 2, 404 = the property name).

## How it counts

- Google finishes a day's numbers two or three days late and the email goes out on the 1st. So it counts only finished days, and the same days of the month before. The section prints both date ranges.
- The totals come from the per-day numbers. Google leaves rare searches out of its list, so the top searches do not add up to the total.
- "not listed" means Google gave no row for that search or page the month before. It is not a zero.
- An empty month (no leads, no funnel starts, no storms, no money) still sends no email, as before.

## Searches are strangers' words

- At most 10 searches, 80 characters each, escaped, control characters removed, and a web name is broken up so a mail app does not link it.
- A search that looks like a phone number, an email, a web address or a street address is left out (`looksPersonal`). It leans towards leaving out. It cannot spot a bare person's name.
- Nothing is stored. The numbers go into the one email to the addresses it already goes to.

## Not done

- Only the website's own company gets this email today, so only its property is read. The setting is per company, so another company's report can use the same function later.
- Not tested against the real Search Console: the tests use a stand-in (`tests/search-numbers-monthly-email-2026-12-29.test.js`).
