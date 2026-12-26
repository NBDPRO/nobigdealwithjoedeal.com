# Paid-job packet (2026-12-26, J-056)

One PDF for a customer who has paid in full: a cover, the receipt for the whole
job, the warranty certificate and the job photos. Joe asked for it on 2026-12-26.

**Where:** the "Paid-job packet" button on the customer page's Finished-job check,
shown once the job is paid in full. The rep checks the money, the install date and
the photos, then makes the PDF. Nothing is sent to the customer or filed.

## How it's put together

- `functions/job-packet.js`, called by `renderPdf` for template `packet`. It reads
  the customer, invoices, estimates and jobs itself. The page sends only the
  certificate's wording and which photos to use.
- Each part is the paper it already was: `receipt.hbs`, `warranty.hbs` and
  `photoReport.hbs`, unchanged. A wording change there reaches the packet by itself.
- The certificate's words come from `warranty-cert.js` `_wcForPacket`, for the
  estimate that was paid for, read as signed.
- `docs/pro/js/job-packet.js` and `docs/pro/css/job-packet.css` load on the tap.

## When there is no packet

Anything owed, only the deposit billed, a bank payment still clearing, a refund or
correction, payments that don't add up to the invoice, an invoice tied to none of
several jobs, or a company with no name set. The rep gets the reason in one sentence.

## What never goes on it

The claim, the carrier, the job type, the damage type, an unsigned price, or a
payment processor's id. The install date is never guessed. An estimate that names no
package gets no certificate, and neither does one with no warranty.

## Known limits

- The attic wording behind the `docAtticAckV1` flag prints on the Documents tab's
  certificate only, as before. This packet uses the certificate PDF, which has never carried it.
- A photo with only its original upload waits for its metadata-free copy, the same
  rule as the photo report.

Tests: `tests/job-packet-2026-12-26.test.js` and `tests/job-packet-real-pdf-2026-12-26.test.js`
(prints it from the dialog, phone and desktop, and reads every page back).
