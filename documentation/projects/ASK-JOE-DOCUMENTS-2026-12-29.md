# Ask Joe answers from the company's own documents (switch `askJoeDocuments`), 2026-12-29

Ships off. A company adds its own documents (how we do things, building code notes); Ask Joe searches them, names the
document and section, or says it isn't in them.

| Piece | Where |
| --- | --- |
| Sections, search, the add/edit screen | `docs/pro/js/ask-joe-docs.js`, `docs/pro/css/ask-joe-docs.css` (bundle `askjoedocs`, fetched only with the switch on) |
| The tool, its rules, the switch check, the fence | `functions/ask-joe-tools.js` (`joe-actions-docs-v1`), called by `functions/handlers/ai.js` |
| The words | `companies/{id}/joeDocuments/{d01..d40}` |
| Who reads and writes | `firestore.rules`, "DOCUMENTS ASK JOE CAN USE" |
| Tests | `tests/ask-joe-documents-2026-12-29.test.js`, `tests/firestore-rules.test.js` 29e |

- One switch, read twice: the page shows nothing without it, and the server gives the tool only while it is on for that
  person (`feature_flags/_default` or `feature_flags/{uid}`, the boolean `true`).
- The owner and company admins write. A document is for everyone, or for managers only; the rules decide, so a rep's
  browser never receives a managers document.
- The file is read on the person's device (text, markdown, PDF with real words). Only the words are saved: 60,000
  characters a document, 40 documents.
- The search is keywords, no outside service: at most four sections of 1,200 characters. The server wraps them as
  data (`functions/ai-fence.js`) before the model sees them.
- **No document text belongs in this repository.** It is public, and maker and member rulebooks are not ours to publish.
