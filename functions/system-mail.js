/**
 * system-mail.js — how NBD Pro's own automated DIGESTS are labelled, so Jo's
 * mail rules can file them without touching real customer mail (2026-12-10).
 *
 * Two hooks, both on every system digest:
 *   - the subject starts with SYSTEM_PREFIX, "[NBD Pro System]" — the rule to
 *     write is "Subject contains [NBD Pro System]";
 *   - the From display name is SYSTEM_NAME, "NBD Pro System" — the same
 *     verified address as every other NBD mail (a new local-part would need
 *     its own Resend verification and could hurt deliverability), so a rule
 *     on "From contains NBD Pro System" works too.
 * SYSTEM_EMAIL_FROM (non-secret env, optional) swaps in a genuinely separate
 * address, but only one Jo has already verified with Resend.
 *
 * What gets it: the morning brief, the afternoon calls email, the health digest
 * (the queue worker relabels kind 'health_digest'). What does NOT: real-time
 * New Lead and Thursday call emails, customer mail, and the alarms (backup did
 * not run, AI paused, "your phone did not get the alert") — an alarm filed
 * into a folder is an alarm nobody sees.
 *
 * Pure: no I/O, no email send, so nothing here belongs in
 * email-suppression.js's SEND_PATHS.
 */
'use strict';

const SYSTEM_PREFIX = '[NBD Pro System]';
const SYSTEM_NAME = 'NBD Pro System';

/** Prefix a subject once. Idempotent; an empty subject becomes just the prefix. */
function systemSubject(subject) {
  const s = String(subject == null ? '' : subject).trim();
  if (s.indexOf(SYSTEM_PREFIX) === 0) return s;
  return s ? SYSTEM_PREFIX + ' ' + s : SYSTEM_PREFIX;
}

const BARE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const NAMED = /^(?:"?[^"<>]*"?\s*)?<([^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+)>$/;

/**
 * The From header for a system digest. `configured` is the sender the caller
 * would have used anyway (the EMAIL_FROM secret, or its fallback). An
 * unparseable value is returned exactly as given: a label is never worth a
 * rejected send.
 */
function systemFrom(configured, env) {
  const override = String((env && env.SYSTEM_EMAIL_FROM) || '').trim();
  if (override && (BARE.test(override) || NAMED.test(override))) return override;
  const base = String(configured == null ? '' : configured).trim();
  const named = NAMED.exec(base);
  if (named) return SYSTEM_NAME + ' <' + named[1] + '>';
  if (BARE.test(base)) return SYSTEM_NAME + ' <' + base + '>';
  return base;
}

/** True when a subject already carries the system prefix. */
const isSystemSubject = (subject) => String(subject == null ? '' : subject).trim().indexOf(SYSTEM_PREFIX) === 0;

module.exports = { SYSTEM_PREFIX, SYSTEM_NAME, systemSubject, systemFrom, isSystemSubject };
