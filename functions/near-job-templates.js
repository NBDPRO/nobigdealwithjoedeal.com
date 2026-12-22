'use strict';
/**
 * near-job-templates.js — the "Near my jobs" wording (2026-12-17, Stronger Summit
 * row 15 / Q6, flag nearJobsList). PURE DATA. No Firestore, no send path.
 *
 * One extra template key for the EXISTING fileLeadTextDraft callable
 * (pixel-draft.js), which files one draft_text into the Agent inbox. The owner
 * edits it and sends it himself; the client sends a KEY, never words. The
 * business name and the STOP line are added by buildTextDraft. Same banned-word
 * rules as the other templates (pixel-draft-logic.js FORBIDDEN_IN_TEMPLATE;
 * tests/near-jobs-2026-12-17.test.js).
 *
 *   nj_nearby_checkin  the company has a job in production within a few miles of
 *                      an old lead or a past customer. It says only that there
 *                      is a project in the area (no date, no "today", no price,
 *                      no claim words) and offers to look at their roof.
 */
const TEMPLATES = Object.freeze({
  nj_nearby_checkin: Object.freeze({
    label: 'Near my jobs: a project in your area',
    line: 'We have a roof project in your area. If you would like, we can come by and look at your roof while we are nearby. Reply whenever works for you.',
    reason: 'Near my jobs: you have a job within a few miles of this customer. Edit it, then send it from your phone.',
  }),
});
const TEMPLATE_KEYS = Object.freeze(Object.keys(TEMPLATES));

module.exports = { TEMPLATES, TEMPLATE_KEYS };
