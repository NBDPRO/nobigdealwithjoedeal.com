/**
 * functions/portal-rep.js — who the homeowner portal names as "your rep"
 * (2026-12-22).
 *
 * The portal used to show whoever held the customer when the link was made. A
 * link lives for weeks: by then the customer may belong to somebody else, or
 * that person's account may be turned off. The rep is now read at open time:
 *   1. the customer's current rep (lead.userId; the link's own owner when the
 *      lead carries none);
 *   2. if that person's team account is deactivated, the company's owner;
 *   3. if the company has no owner on file, nobody by name.
 */
'use strict';

const str = (v) => (typeof v === 'string' ? v : '');

async function _isDeactivated(db, companyId, uid) {
  if (!companyId || companyId.includes('/') || uid === companyId) return false;
  const s = await db.collection('companies/' + companyId + '/members').where('uid', '==', uid).get();
  const rows = s.docs.map((d) => d.data() || {});
  return rows.length > 0 && rows.every((m) => m.status === 'deactivated' || m.active === false);
}

/**
 * @param {object} tok  portal_tokens doc data
 * @param {object} lead leads doc data
 * @param {object} [ownerUser] users/{tok.ownerUid} data, when the caller already read it
 * @returns {Promise<{user: object, name: string}>} user = that person's users doc
 *   ({} for nobody); name = their display name or ''. A failed lookup keeps the
 *   link's own owner, as before.
 */
async function portalRepFor(db, tok, lead, ownerUser) {
  const minted = str(tok && tok.ownerUid);
  const companyId = str(lead && lead.companyId);
  const read = async (uid) => {
    if (uid === minted && ownerUser) return ownerUser;
    if (!uid || uid.includes('/')) return {};
    const s = await db.doc('users/' + uid).get();
    return s.exists ? (s.data() || {}) : {};
  };
  let uid = str(lead && lead.userId) || minted;
  try {
    if (await _isDeactivated(db, companyId, uid)) {
      const c = await db.doc('companies/' + companyId).get();
      const co = c.exists ? (c.data() || {}) : {};
      const owner = str(co.ownerId) || str(co.ownerUid);
      uid = owner && owner !== uid ? owner : '';
    }
    const user = await read(uid);
    // lead.repName was written for the rep of that day; it speaks for nobody else.
    return { user, name: str(user.displayName) || (uid && uid === minted ? str(lead && lead.repName) : '') };
  } catch (_) {
    const user = await read(minted).catch(() => ({}));
    return { user, name: str(user.displayName) || str(lead && lead.repName) };
  }
}

module.exports = { portalRepFor };
