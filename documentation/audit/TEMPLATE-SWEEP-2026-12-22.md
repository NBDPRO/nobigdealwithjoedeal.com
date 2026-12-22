# Template sweep, 2026-12-22 (J-056)

Ask (Joe, 2026-12-22): keep sweeping the templates for issues, bugs, room for
improvement and upgrades. Every template was rendered with made-up customers and
the output read: generated documents, the eight server PDFs, estimates and quote
formats, all 108 job templates (2,960 builds), invoices, receipts, reports, and
the texts and emails. Tenants tried: NBD, a second company, and a company with no
name or contact set.

Not covered: the live CRM (its bot check refuses a cloud browser), real customer
records, real sends, the customer portal (its own sweep), the PDF Templates page.

## Fixed in this PR

Money and terms on customer paper:

- Receipt PDF printed $0 received and the wrong balance (read the wrong field).
- Invoice lost a round-up over $12.50, and re-multiplied rounded rates, so it
  disagreed with the quote.
- A paid deposit invoice filed a receipt saying the job was paid in full; the
  final receipt left the deposit out; overpaid receipts did not add up.
- Ohio jobs over $25,000 with the next payment not released: the invoice email,
  text and reminder asked for the whole balance. One `chargeDueNow` in
  `deposit-rule.js` now feeds the pay link, email, text, reminder and PDF, and
  sending waits for the release.
- Quick Quote and on-screen option cards ignored the Ohio 10% deposit rule and
  other companies' own deposit rule.
- Supplement letter printed raw material cost and did not add up.
- GAF System Plus printed on metal, flat, cedar and non-GAF shingle roofs.

Job Templates: the last customer's job no longer carries onto the next quote;
moving or removing a line keeps each item's own price; deck replacement is a real
percent; typed measurements survive adding a template; redeck, two-layer and steep
templates ask for measurements; copies keep company prices; deleted templates stay
deleted; Send follows the crew margin floor and carries quantities.

Paper and layout: first page no longer blank on server PDFs; totals print once;
PAID stamp clear of the amount; photo captions readable; untagged photos kept and
not called BEFORE; inspection PDF uses the rep's picks, captions and address;
saved reports no longer cut off; Print Invoice prints one clean invoice; long-form
dates; accented names keep their letters; our own address in the letterhead.

Privacy and identity: the Customer Report no longer prints notes, to-dos or call
text; other companies' reps no longer text as Joe; signing emails carry the
sender's company; a stranger's text in the name box is no longer mailed.

Tests: `template-sweep-{documents,invoices,jt,reports}-2026-12-22.test.js`,
including one quote checked to the cent on every paper.

## Found, not fixed (needs a decision or its own PR)

- Job template quantities: measurements change nothing on 91 of 108 templates;
  TPO, mod-bit and cedar mix the real roof size with fixed quantities; no dumpster
  line at 15 SQ or less; insurance mode bills eave ice and water twice and has no
  hip cap line; 99 optional lines start ticked.
- `jt_se_supplement_docs` prints "carrier submission" on customer paper.
- Kentucky jobs print an Ohio permit line (18 templates).
- Other companies' contracts print NBD's workmanship years as their own.
- `tenant-rules.js` `_shingle()` can match a tear-off line first.
- Stage emails can send "[pending]" placeholders; wording review.
- Quick Quote signature block wording.
- Storm report email writes about storms when none were found.
- Rep text and email templates live in one browser only.
- NBD signs messages under five different names.
- The warranty certificate wizard has no way in.
- Long paper ends with a page holding only badges (receipt page 3).

A template whose lines were moved in the editor before this fix keeps the wrong
pairing it was saved with; it cannot be detected.
