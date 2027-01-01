/**
 * functions/portal-link-life.js: how long a customer's project page link lasts (2026-12-29,
 * flag PORTAL_LINK_JOB_LIFE_ENABLED, off). documentation/runbooks/PORTAL-LINK-LIFE.md.
 *
 * Either way a customer has ONE link (J-127 item 4, 2026-12-30): asking for it again hands back the one they hold,
 * good for at least the days asked for, so "Turn off link" leaves no older copy working and the date the CRM shows is
 * the date of the link in their messages. (Before that, every tap made another one.)
 * Off: the link lasts the 30 to 90 days it was asked for. On: it keeps working until 90 days after the job closes.
 *
 * Nothing about how a link is CHECKED changes: portal_tokens.expiresAt is still the only end date and
 * portal-authz.js still decides. This file only moves that date, and only on a link that opens right now, so a link
 * that has expired, was revoked or used up its opens never comes back. It moves when the customer opens the page
 * (portal.js), when the job's stage changes (portal-moments.js) and when somebody asks for the link again:
 *
 *   job signed and not closed   180 days from now (each opening and each stage change starts the 180 again)
 *   job closed                  90 days after it closed, or its first end date when that is later
 *   lost, in Trash, archived    back to its first end date
 *   not signed yet              nothing moves
 *
 * `floorAt` holds the date no change may go below: the end date the link was made with, raised to 90 days after a
 * close. So a link already in somebody's hands never ends earlier than it does today, and a second job that is lost
 * does not cut short the 90 days the first one earned.
 *
 * HARD CAP: two years from the day the link was made, whatever the job does. A link is a key with no login; a job
 * that nobody ever closes must not keep one alive for good. After that the next tap makes a new link.
 *
 * A link counts its opens (maxUses, 100). A longer life needs more of them: 100 more when it runs low, 1,000 at most.
 */
'use strict';

const { Timestamp } = require('firebase-admin/firestore');
const HP = require('./homeowner-progress');
const { isSale, isLost, canonicalStageKey } = require('./stage-roles');
const { portalLinkRefusal, leadIsGone } = require('./portal-authz');
const { TOKEN_READ_LIMIT } = require('./portal-after-signing');

const DAY = 86_400_000;
const OPEN_DAYS = 180, AFTER_CLOSE_DAYS = 90, CAP_DAYS = 730;
const USES_STEP = 100, USES_LOW = 25, USES_CAP = 1000;
const WORTH_WRITING = 7 * DAY;   // an open job's date is not rewritten for less

const flagOf = (env) => !!env && env.PORTAL_LINK_JOB_LIFE_ENABLED === 'true';
const on = () => flagOf(process.env);
const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : (t instanceof Date ? t.getTime() : null));

/** Pure. 'open' | 'closed' | 'ended' | 'unsigned' */
function jobState(lead) {
  const l = lead || {};
  if (leadIsGone(lead) || l.archived === true || isLost(l)) return 'ended';
  const key = canonicalStageKey(l._stageKey || l.stage);
  if (key === 'closed') return 'closed';
  // Warranty and service jobs are not sales, but they have a page and a customer following it.
  const step = HP.STAGE_TO_STEP[HP.stageKeyFor(l)];
  return isSale(l) || (step && step !== 'inspection' && step !== 'estimate') ? 'open' : 'unsigned';
}

/**
 * When the job closed: the day it reached Closed. closedAt is NOT it (stage-roles.js: that is the day it was SOLD).
 * null = the record does not say.
 */
const closedOn = (lead) => ms((lead || {}).stageStartedAt);

/**
 * Pure. What this link's dates should become now, or null to leave it alone.
 * → { expiresAtMs, floorAtMs, maxUses }
 */
function nextLife(tok, lead, nowMs, flagOn) {
  if (!tok || tok.purpose === 'preview') return null;
  const cur = ms(tok.expiresAt), minted = ms(tok.mintedAt), had = ms(tok.floorAt);
  // Trash and a lost lead still shorten a link this file made longer, so only the link itself is checked first.
  if (cur === null || minted === null || (!flagOn && had === null)) return null;
  if (portalLinkRefusal(tok, Object.assign({}, lead, { deleted: false, isDeleted: false }), nowMs)) return null;
  const cap = minted + CAP_DAYS * DAY, state = jobState(lead), uses = Number(tok.uses) || 0;
  let floor = had === null ? cur : had, end = cur;
  if (state === 'ended') end = Math.min(cur, floor);
  else if (state === 'closed') {
    const day = closedOn(lead);
    if (day === null) return null;
    floor = Math.max(floor, Math.min(day + AFTER_CLOSE_DAYS * DAY, cap));
    end = floor;
  } else if (state === 'open' && flagOn) end = Math.max(cur, Math.min(nowMs + OPEN_DAYS * DAY, cap));
  else return null;
  const low = state !== 'ended' && end > nowMs && typeof tok.maxUses === 'number' && tok.maxUses - uses < USES_LOW;
  const maxUses = low ? Math.max(tok.maxUses, Math.min(USES_CAP, uses + USES_STEP)) : tok.maxUses;
  const moved = end < cur || end - cur > (state === 'closed' ? 0 : WORTH_WRITING) || (had !== null && floor !== had);
  return moved || maxUses !== tok.maxUses ? { expiresAtMs: end, floorAtMs: floor, maxUses } : null;
}

const patchOf = (n) => Object.assign({ expiresAt: Timestamp.fromMillis(n.expiresAtMs) },
  typeof n.floorAtMs === 'number' ? { floorAt: Timestamp.fromMillis(n.floorAtMs) } : {},
  typeof n.maxUses === 'number' ? { maxUses: n.maxUses } : {});

/** Move one link's date. The link is read again inside the transaction: a revoke that got there first wins. */
async function touch(db, token, lead, nowMs) {
  const ref = db.doc(`portal_tokens/${token}`);
  return db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const n = nextLife(s.exists ? s.data() : null, lead, nowMs, on());
    if (n) tx.update(ref, patchOf(n));
    return n;
  });
}

const tokensOf = async (db, leadId) => (await db.collection('portal_tokens').where('leadId', '==', leadId).limit(TOKEN_READ_LIMIT).get()).docs;

const db_ = () => require('firebase-admin/firestore').getFirestore();

/** Every lead write. Reads nothing unless the stage moved, or it went to or came back from Trash or the archive. → links moved */
async function onLeadChange(leadId, before, after) {
  if (!on()) return 0;
  const b = before || {}, a = after || {};
  const same = (f) => (b[f] === undefined ? null : b[f]) === (a[f] === undefined ? null : a[f]);
  if (['stage', '_stageKey', 'stageRole', 'deleted', 'isDeleted', 'archived'].every(same)) return 0;
  if (jobState(a) === 'unsigned') return 0;
  let n = 0;
  for (const d of await tokensOf(db_(), leadId)) {
    if (nextLife(d.data(), a, Date.now(), true) && await touch(db_(), d.id, a, Date.now())) n++;
  }
  return n;
}

/**
 * The customer's one link: the live one they already have, good for at least the days asked for, else a new one.
 * The caller has checked who is asking. → { token, expiresAt: Timestamp }
 * With the flag off nothing here ties the link to the job: its date moves to the days asked for and no floor is kept.
 */
async function linkFor(db, leadId, lead, mintedBy, ttlDaysIn) {
  const now = Date.now(), want = now + Math.min(90, Math.max(1, Number(ttlDaysIn) || 30)) * DAY;
  const usable = (t) => !!t && t.purpose !== 'preview' && !!lead.userId && t.ownerUid === lead.userId
    && !portalLinkRefusal(t, lead, now) && ms(t.expiresAt) !== null && ms(t.mintedAt) !== null && want <= ms(t.mintedAt) + CAP_DAYS * DAY;
  const best = (await tokensOf(db, leadId)).filter((d) => usable(d.data()))
    .sort((x, y) => ms(y.data().expiresAt) - ms(x.data().expiresAt))[0];
  if (best) {
    const out = await db.runTransaction(async (tx) => {
      const ref = db.doc(`portal_tokens/${best.id}`), s = await tx.get(ref), t = s.exists ? s.data() : null;
      if (!usable(t)) return null;   // revoked or used up a moment ago
      // As good as the new link this tap used to make: the days asked for, whatever the job does next.
      const asked = Object.assign({}, t, { expiresAt: Timestamp.fromMillis(Math.max(ms(t.expiresAt), want)),
        floorAt: Timestamp.fromMillis(Math.max(ms(t.floorAt) === null ? ms(t.expiresAt) : ms(t.floorAt), want)) });
      const uses = Number(t.uses) || 0, room = typeof t.maxUses === 'number' ? Math.max(t.maxUses, Math.min(USES_CAP, uses + USES_STEP)) : t.maxUses;
      const n = on() || ms(t.floorAt) !== null
        ? nextLife(asked, lead, now, on()) || { expiresAtMs: ms(asked.expiresAt), floorAtMs: ms(asked.floorAt) }
        : { expiresAtMs: ms(asked.expiresAt) };
      tx.update(ref, patchOf(Object.assign({}, n, { maxUses: room })));
      return { token: best.id, expiresAt: Timestamp.fromMillis(n.expiresAtMs) };
    });
    if (out) return out;
  }
  const made = await require('./portal-token-mint').writePortalToken(db, leadId, lead, mintedBy, ttlDaysIn);
  const n = await touch(db, made.token, lead, Date.now());
  return n ? { token: made.token, expiresAt: Timestamp.fromMillis(n.expiresAtMs) } : made;
}

module.exports = { on, jobState, closedOn, nextLife, touch, onLeadChange, linkFor, OPEN_DAYS, AFTER_CLOSE_DAYS, CAP_DAYS, USES_CAP };
