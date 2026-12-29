'use strict';
/**
 * proposal-touch-templates.js — the four post-proposal touches (2026-12-21,
 * J-045, flag proposalTouches). PURE DATA. No Firestore, no send path.
 *
 * Joe's pick from the 10-step sales process review (J-044): after a proposal
 * goes out, touch the homeowner on days 1, 3, 7 and 14, each with something
 * useful instead of "just checking in". After day 14 the lead leaves the
 * estimate board and the Call Center's Re-engage queue (21 quiet days) takes
 * it, so day 30's "closing the file" wording is not part of this cadence.
 *
 * Extra template keys for the EXISTING fileLeadTextDraft callable
 * (pixel-draft.js), which files one draft_text into the Agent inbox. Joe edits
 * it (adding the photo, review or video link he picks) and sends it himself;
 * the client sends a KEY, never words. The business name and the STOP line are
 * added by buildTextDraft. Same banned-word rules as the other templates
 * (pixel-draft-logic.js FORBIDDEN_IN_TEMPLATE; tested): nothing about a claim,
 * an adjuster, coverage, a price, a deadline or a guarantee. Customer wording:
 * Lincoln (Fact & Compliance) checks it before the flag goes on.
 *
 * The client copy of these lines lives in docs/pro/js/estimate-follow-board.js
 * (TOUCH_LINES); tests/proposal-touches-2026-12-21.test.js pins the two equal.
 */
const CADENCE_DAYS = Object.freeze([1, 3, 7, 14]);

const TEMPLATES = Object.freeze({
  pt_d1: Object.freeze({
    label: 'Proposal touch, day 1: thank you',
    day: 1,
    line: 'Thank you for having me out to look at your roof. If anything in the proposal raises a question, just reply and I will walk you through it.',
    reason: 'Estimate follow-up board: day 1 thank-you after the proposal. Edit it, then send it from your phone.',
  }),
  pt_d3: Object.freeze({
    label: 'Proposal touch, day 3: a job like yours',
    day: 3,
    line: 'If it would help, I can send you photos of a roof we finished that is a lot like yours, along with what that homeowner said about the work.',
    reason: 'Estimate follow-up board: day 3, offer photos or a review from a similar job. Add the photos or review you want to share, then send it from your phone.',
  }),
  pt_d7: Object.freeze({
    label: 'Proposal touch, day 7: how we do the work',
    day: 7,
    line: 'I put together a short look at how we do a roof from start to finish, so you know what to expect on the day. I am happy to send it over if you would like to see it.',
    reason: 'Estimate follow-up board: day 7, offer the how-we-work video or the How we work page. Add the link, then send it from your phone.',
  }),
  pt_d14: Object.freeze({
    label: 'Proposal touch, day 14: pick a time',
    day: 14,
    line: 'I wanted to check in on your roof proposal. If you would like to go over it together, reply with a day that works for you. If you went another direction, no hard feelings, just let me know.',
    reason: 'Estimate follow-up board: day 14, the last touch here. After this the lead moves to the Re-engage queue. Edit it, then send it from your phone.',
  }),
});
const TEMPLATE_KEYS = Object.freeze(Object.keys(TEMPLATES));

module.exports = { CADENCE_DAYS, TEMPLATES, TEMPLATE_KEYS };
