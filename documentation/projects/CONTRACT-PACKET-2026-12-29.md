# Several papers behind one signing link (contract packet), 2026-12-29

Build plan ADD-05. Context: [SIGN-LINK-PANEL-2026-11-18](SIGN-LINK-PANEL-2026-11-18.md).

- **Flag:** `contractPacket`, per person (`feature_flags/_default` or `feature_flags/{uid}`), **default OFF**, read strictly by
  `createSignPacket` and by the customer page. A link already sent keeps working if the flag goes off.
- **What it is.** The office ticks 2 to 8 unsigned papers already generated for the customer (customer page, under Generated
  Documents). They get one link. The homeowner sees the list, opens each paper whole, and signs each on its own.
- **A packet is only a list.** Every paper in it is an ordinary signing link (`doc_sign_tokens`) made by `createSignRequest`'s
  own code with all of its send checks, served by `getSignDocument` and signed through `submitSignature`. So each paper keeps
  its own signature, digest, evidence and signed copy, and a contract's Notice of Right to Cancel is dated and filed as today.
  `sign_packets/{packetToken}` (admin SDK only) holds the order, the names and which papers are required.
- **All or none.** Every paper is checked before any link is made or any older link is turned off. One contract at most. A
  paper with no place for the homeowner to sign is refused.
- **They end together,** at the earliest day any one of them would (14 days, a contract 30, never past the quote's last day).
  Turning one off, a newer link for one of them, a newer contract link, or a new packet ends every unsigned paper. A signed
  paper is never touched.
- **Complete** when every required paper is signed and its signed copy is stored. It is read from the papers' own links and
  rows, never from the packet's own word.
- **Consent.** When `docEvidenceFoundation` asks for the electronic-signing tick, the box stays as the signer left it, in sight,
  on every paper of the sitting. The server still wants it with each signature and records it with each.
- **Not in it:** no email is sent by the server (the panel offers the code, Text link and Copy link); uploaded PDFs
  (`esign_envelopes`) can't be added; the attic form a re-roof contract waits for has to be signed before the packet is made.

Guard: `tests/contract-packet-2026-12-29.test.js`.
