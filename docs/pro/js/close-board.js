/**
 * NBD Pro — Close Board v1
 * Customer-facing shareable deal rooms
 * Generate unique estimate links → homeowner views tiers, signs, schedules
 * Stores deal room data in Firestore, generates standalone HTML for sharing
 */

(function() {
  'use strict';

  // ============================================================================
  // CONSTANTS
  // ============================================================================

  const DEAL_COLLECTION = 'deal_rooms';
  // Per-account key prefix: rows live under 'nbd_deal_rooms:<uid>' (see
  // STORAGE). The bare prefix is the pre-2026-09-18 device-global key, read
  // once to migrate and then removed. Keep the 'nbd_' prefix: it is what puts
  // these keys on NBDAuth.purgeAccountStorage()'s sign-out / account-switch
  // purge (tests/close-board-per-uid-storage-2026-09-18.test.js runs it).
  const DEAL_STORAGE_KEY = 'nbd_deal_rooms';
  // Financing (2026-12-02, Reg Z 12 CFR 1026.24(d), Joe: "drop it for now"): the
  // deal page prints NO monthly payment. It once printed the shared Acorn
  // band's low–high range as "$X–$Y/mo" (2026-10-03), then labelled it
  // (2026-10-15); a payment figure needs the APR, term and down payment shown
  // with it and this page cannot show the APR. The band is now only the source
  // of the lender name, disclaimer and the "Check my rate" link.
  function financingBand() {
    const b = window.NBD_FINANCING_BAND;
    return (b && typeof b.range === 'function' && typeof b.fmtWhole === 'function') ? b : null;
  }
  // "Check my rate" (Acorn's own words: customers "check personalized rates
  // with no credit score impact"; "Prequalification is a soft credit check
  // and will not impact their score"; a hard inquiry only when they choose
  // and proceed with a lender — acornfinance.com, read 2026-10-15). Acorn's
  // public pages document no amount parameter, so the link is the dealer
  // link as-is (no prefill).
  const CHECK_RATE_NOTE = 'Checking your rate is a soft credit check through Acorn Finance and does not affect your credit score. A lender runs a hard credit check only if you choose an offer and proceed.';

  const DEAL_STATUS = {
    DRAFT: 'draft',
    SENT: 'sent',
    VIEWED: 'viewed',
    ACCEPTED: 'accepted',
    SIGNED: 'signed',
    SCHEDULED: 'scheduled',
    EXPIRED: 'expired'
  };

  const STATUS_COLORS = {
    draft: 'var(--m)',
    sent: 'var(--blue)',
    viewed: '#ffab00',
    accepted: 'var(--green)',
    signed: '#2ECC8A',
    scheduled: 'var(--orange)',
    expired: 'var(--red)'
  };

  // Customer-facing tier name (GBB audit, 2026-09-09: this deal room is what
  // a homeowner actually opens and signs from — it must show the marketed
  // name, not the internal good/better/best jargon). Reads the single source
  // of truth in estimate-config.js when loaded (always true on dashboard.html,
  // where deals are created); the inline fallback matches it exactly in case
  // this ever runs before that script, per this file's own established
  // "config may fail to load" pattern.
  function tierDisplayLabel(key) {
    const cfg = window.NBD_ESTIMATE_CONFIG;
    if (cfg && typeof cfg.tierLabel === 'function') return cfg.tierLabel(key);
    return ({ economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' })[key] || key;
  }
  // Five tiers, cheapest first (estimate-config.js TIER_ORDER, 2026-10-02).
  // The tiers THIS company offers (2026-10-04, tenant-ready) — NBD's five, or
  // a company's own list from Settings → Business rules (tenant-rules.js).
  function dealTiers() {
    const cfg = window.NBD_ESTIMATE_CONFIG;
    if (cfg && typeof cfg.tierOrder === 'function') return cfg.tierOrder();
    return (cfg && Array.isArray(cfg.TIER_ORDER)) ? cfg.TIER_ORDER.slice() : ['economy', 'good', 'better', 'best', 'beyond'];
  }
  // The packages the homeowner's page shows, in the order it shows them
  // (2026-12-16, Joe): the company's proposal order and package choice from
  // tenant-rules.js presentTiers. Prices are untouched. Without that file the
  // page prints exactly as before.
  function presentDealTiers(keys) {
    const TR = window.NBDTenantRules;
    return (TR && typeof TR.presentTiers === 'function') ? TR.presentTiers(keys) : keys;
  }

  // Each tier's OWN warranty sentence (2026-10-03). The page used to put a
  // flat "Lifetime Workmanship Warranty" badge above every tier, but Economy
  // is a 1-year labor warranty plus the shingle maker's limited warranty, with
  // no system warranty (Jo, 2026-10-02) — so the badge promised an Economy
  // buyer a lifetime warranty the paperwork does not give. The badge is gone;
  // each card prints estimate-config.js tierWarrantyText(tier), the sentence
  // every generator prints. The fallback mirrors it for a page built before
  // that config loads (this file's established pattern).
  function tierDisplayWarrantyText(key) {
    const cfg = window.NBD_ESTIMATE_CONFIG;
    if (cfg && typeof cfg.tierWarrantyText === 'function') return cfg.tierWarrantyText(key);
    return ({
      economy: '1-year written workmanship (labor) warranty; does not transfer on sale of property; the shingle manufacturer\'s standard limited warranty applies; no system warranty.',
      good: '5-year written workmanship (labor) warranty; does not transfer on sale of property; GAF System Plus warranty included — GAF\'s manufacturer warranty on the GAF shingles and qualifying GAF accessories (GAF terms apply).',
      better: '10-year written workmanship (labor) warranty; transferable to one subsequent owner within 30 days of sale; GAF System Plus warranty included — GAF\'s manufacturer warranty on the GAF shingles and qualifying GAF accessories (GAF terms apply).',
      best: '20-year written workmanship (labor) warranty; fully transferable — follows the property through all subsequent owners; annual courtesy inspection included; GAF System Plus warranty included — GAF\'s manufacturer warranty on the GAF shingles and qualifying GAF accessories (GAF terms apply).',
      beyond: '20-year written workmanship (labor) warranty; fully transferable — follows the property through all subsequent owners; annual courtesy inspection included; plus TAMKO\'s HailGuard hail warranty on the shingles (manufacturer terms apply).'
    })[key] || '';
  }

  // The warranty a deal's package cards print (2026-10-07, audit H4). A $500
  // shingle-patch repair printed the Preferred card's "10-year … transferable
  // … GAF System Plus" sentence, because every card printed its TIER's roofing
  // warranty whatever the job was. A repair (or a gutter or other Job Template
  // job) carries its JOB TYPE's warranty instead, from
  // NBDCustomerEstimateRows.estimateWarranty — the sentence the estimate and
  // contract print: '' = the job carries none (an unticked repair), so the
  // card prints no warranty line. null = roofing: the tier sentence above.
  function dealWarrantyText(deal, key) {
    if (deal && typeof deal.jobWarranty === 'string') return deal.jobWarranty;
    // GAF System Plus only on a GAF roof (2026-12-22): a TAMKO deal's cards
    // promised it. TAMKO Shield is in Preferred and Elite on a TAMKO job.
    const text = tierDisplayWarrantyText(key), maker = deal && deal.roofMaker;
    if (!maker || maker === 'gaf' || !/GAF System Plus/.test(text)) return text;
    const shield = (maker === 'tamko' && key !== 'good') ? '; TAMKO Shield enhanced system warranty included — TAMKO\'s manufacturer warranty on the TAMKO shingles and qualifying TAMKO accessories (TAMKO terms apply)' : '';
    return text.replace(/;\s*GAF System Plus[^;.]*/, shield);
  }
  // estimateData.jobType → the job-type sentence, or null for roofing.
  // Fails closed: with the rows helper missing, a repair or a non-roof Job
  // Template job prints no warranty rather than a roofing tier's.
  // Work with one price (a repair, gutters): no packages to choose from.
  function _isOnePrice(estimateData) {
    const jt = (estimateData && estimateData.jobType) || {};
    return jt.priceMode !== 'per-sq' && (jt.workKind === 'repair' || jt.tierApplies === false);
  }
  const SCOPE_WORDS = 'Scope exactly as written in your estimate.';
  function _jobWarrantyOf(estimateData) {
    const jt = estimateData && estimateData.jobType;
    if (!jt || typeof jt !== 'object') return null;
    const CER = window.NBDCustomerEstimateRows;
    if (!CER || typeof CER.estimateWarranty !== 'function') {
      return (jt.workKind === 'repair' || (jt.warrantyKind && jt.warrantyKind !== 'roof')) ? '' : null;
    }
    const w = CER.estimateWarranty(jt);
    return (w && typeof w.text === 'string') ? w.text : null;
  }

  // The package cards as this page prints them, for Kitchen-Table Presentation
  // (layouts/present-logic.js, 2026-12-27): one source for the names, the words
  // and the warranty sentence. o: { prices: { tier: dollars }, jobType, roofMaker }.
  function homeownerCards(o) {
    const pr = (o && o.prices) || {};
    const deal = { jobWarranty: _jobWarrantyOf(o), roofMaker: (o && o.roofMaker) || null };
    return presentDealTiers(dealTiers().filter(t => Number(pr[t]) > 0)).map(t => ({
      tier: t, label: tierDisplayLabel(t), price: Number(pr[t]), text: TIER_DESCRIPTIONS[t] || '', warranty: dealWarrantyText(deal, t)
    }));
  }

  // Per-tier card copy (2026-09-25). The cards promised scope no tier price
  // buys: Best was "Complete roof system with full deck replacement and
  // gutters", Better "adds ice & water shield, hip caps, pipe boots, partial
  // deck repair". A tier price changes the shingle line, never the scope,
  // and a homeowner signs from this page — so the cards say only that, and
  // the scope is whatever the estimate says. Upgrades (gutters, ice & water,
  // decking) get their own priced lines, never a tier card
  // (documentation/projects/UPGRADES-ADDONS-DESIGN-2026-09-25.md).
  const TIER_DESCRIPTIONS = Object.freeze({
    // NBD's words (Joe, 2026-12-22); another company keeps its own.
    get economy() {
      const tr = window.NBDTenantRules;
      return (tr && tr.isPlatformTenant() ? 'Economy shingles, three colors to pick from' : 'Economy-grade architectural shingle (never a 3-tab)') + '. Scope exactly as written in your estimate.';
    },
    good:   'Standard shingle line. Scope exactly as written in your estimate.',
    better: 'Upgraded shingle line. Scope exactly as written in your estimate.',
    best:   'Top shingle line. Scope exactly as written in your estimate.',
    beyond: 'TAMKO HailGuard — the only shingle with a manufacturer hail warranty. Scope exactly as written in your estimate.'
  });
  // An empty { tierKey: {label, price, description, lineItems} } map.
  function blankTiers(priceFor) {
    const out = {};
    dealTiers().forEach(t => {
      out[t] = { label: tierDisplayLabel(t), price: (priceFor ? priceFor(t) : 0) || 0, lineItems: [], description: TIER_DESCRIPTIONS[t] };
    });
    return out;
  }

  // ============================================================================
  // STATE
  // ============================================================================

  let dealRooms = [];
  // The account dealRooms was loaded for, or null before any account is
  // known. dealRooms only ever holds this account's rows and is only ever
  // written back to this account's key.
  let _dealRoomsUid = null;
  let activeDeal = null;
  let currentTab = 'active'; // 'active' | 'create' | 'analytics'

  // ============================================================================
  // HELPERS
  // ============================================================================

  // Quotes too — used in attributes (alt="…"); security audit 2026-09-29.
  function esc(s) { return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function fmtCurrency(n) { return '$' + (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  // A bare 'YYYY-MM-DD' (the install date) is a local day — new Date() reads it
  // as UTC midnight, which is the evening before in Eastern time.
  function fmtDate(d) {
    if (!d) return '—';
    const ymd = typeof d === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
    const dt = ymd ? new Date(+ymd[1], +ymd[2] - 1, +ymd[3]) : new Date(d);
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function timeAgo(d) {
    if (!d) return '';
    const diff = Date.now() - new Date(d).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return mins + 'm ago';
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + 'h ago';
    return Math.floor(hrs / 24) + 'd ago';
  }
  function generateId() { return 'dr_' + Date.now().toString(36) + Math.random().toString(36).substr(2, 6); }

  // The booked dollar value of a deal. A remote acceptance writes acceptedTier +
  // acceptedPrice (the server's price snapshot, deal-acceptance.js) — NOT
  // selectedTier, which stays null. So reading d.selectedTier silently priced
  // every non-'better' close at the 'better' tier. Prefer the authoritative
  // acceptedPrice, then the accepted tier's current price, then 'better', then 0.
  function dealValue(d) {
    if (!d) return 0;
    const ap = Number(d.acceptedPrice);
    if (d.acceptedPrice != null && !isNaN(ap)) return ap;
    const tierKey = d.acceptedTier || d.selectedTier || 'better';
    return (d.tiers && d.tiers[tierKey] && Number(d.tiers[tierKey].price)) || 0;
  }

  // Closed = the homeowner accepted (or later signed / scheduled). Mirrors the
  // server's DONE_STATUSES (functions/deal-acceptance.js): no new accept link is
  // minted for these, so the card drops Text / Email / Copy.
  // Server-owned fields of a homeowner acceptance (deal-acceptance.js).
  const ACCEPTANCE_KEYS = ['acceptedTier', 'acceptedPrice', 'acceptedFinancing', 'acceptedSignature', 'acceptedAt', 'acceptedVia', 'acceptedEvidence', 'acceptedAddOns', 'acceptedColor'];

  function _isClosedDeal(d) {
    return !!(d && [DEAL_STATUS.ACCEPTED, DEAL_STATUS.SIGNED, DEAL_STATUS.SCHEDULED].includes(d.status));
  }

  // Whether the homeowner ever opened the deal link. The server stamps viewedAt
  // (getDealRoom) on first open, then overwrites status to 'accepted' on accept —
  // so status==='viewed' undercounts, and viewCount is never incremented at all.
  // Treat viewedAt OR any post-sent status as evidence of a view.
  function wasViewed(d) {
    return !!(d && (d.viewedAt || d.viewCount > 0 ||
      [DEAL_STATUS.VIEWED, DEAL_STATUS.ACCEPTED, DEAL_STATUS.SIGNED, DEAL_STATUS.SCHEDULED].includes(d.status)));
  }

  // "👁 Viewed 3× · 12 min" (2026-10-02): getDealRoom counts real opens (not
  // link-preview bots) and dealRoomReadPing adds time on page. Older deals
  // have only viewedAt, so they read plain "Viewed".
  function viewBadge(d) {
    const n = Number(d && d.viewCount) || 0;
    const s = Math.floor(Number(d && d.readSeconds) || 0);
    const read = s >= 60 ? Math.round(s / 60) + ' min' : (s > 0 ? s + ' sec' : '');
    return '👁 Viewed' + (n > 1 ? ' ' + n + '×' : '') + (read ? ' · ' + read : '');
  }
  function viewTitle(d) {
    const t = d && d.lastViewedAt;
    const ms = t && typeof t.toMillis === 'function' ? t.toMillis() : (t && t.seconds ? t.seconds * 1000 : 0);
    return ms ? 'Last opened ' + new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Opened';
  }

  // ============================================================================
  // STORAGE
  // ============================================================================

  // Per-account cache (2026-09-18, deferred from the PR #1663 review). Deal
  // rooms used to live under ONE device-global key, so on a shared device the
  // next rep's board listed the previous rep's deals (customer names,
  // addresses, prices) and any edits that had not synced — and could never
  // clear them, because the owner rule refuses B's delete of A's deal. The
  // account-switch purge in dashboard-bootstrap only helps when nbd_last_uid
  // names the prior account, and it never reached this module's in-memory
  // array.
  //
  // Rows now live under 'nbd_deal_rooms:<uid>'. dealRooms is tagged with the
  // account it was loaded for: when a different account is signed in, the
  // board reloads from that account's key, and a save never writes one
  // account's rows under another's key. With no account known, nothing is
  // read — there is no way to tell whose rows they would be.
  function _currentUid() { return (window._user && window._user.uid) || null; }
  function _dealStorageKey(uid) { return DEAL_STORAGE_KEY + ':' + uid; }
  function _parseRows(raw) {
    try {
      const rows = JSON.parse(raw || '[]');
      return Array.isArray(rows) ? rows.filter(d => d && d.id) : [];
    } catch (e) { return []; }
  }

  // The legacy device-global key: hand this account only the rows that
  // provably belong to it. A stamped row (userId, set by a sync or a hydrate)
  // belongs to exactly that account. An unstamped row — a never-synced draft
  // — names its creator only through repEmail (createDealRoom stamps the
  // signed-in rep's email), so it moves only when it names this rep AND
  // nothing on the device points at a second account: no row stamped or
  // created by anyone else, no other account's per-account key. Everything
  // else is dropped with the key. A dropped row that was ever synced is still
  // on the server, and hydrate restores it for its owner; a dropped draft is
  // lost — the same trade the account-switch purge already makes.
  function _legacyRowsFor(uid, raw) {
    const rows = _parseRows(raw);
    const email = String((window._user && window._user.email) || '').trim().toLowerCase();
    const namesMe = (e) => !!email && String(e || '').trim().toLowerCase() === email;
    let otherAccount = rows.some(d => (d.userId && d.userId !== uid) || (d.repEmail && !namesMe(d.repEmail)));
    try {
      for (let i = 0; !otherAccount && i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf(DEAL_STORAGE_KEY + ':') === 0 && k !== _dealStorageKey(uid)) otherAccount = true;
      }
    } catch (e) { otherAccount = true; }
    return rows.filter(d => (d.userId ? d.userId === uid : !otherAccount && namesMe(d.repEmail)));
  }

  function loadDealRooms() {
    const uid = _currentUid();
    _dealRoomsUid = uid;
    dealRooms = [];
    if (!uid) return;
    let stored = [];
    let legacy = null;
    try {
      stored = _parseRows(localStorage.getItem(_dealStorageKey(uid)));
      legacy = localStorage.getItem(DEAL_STORAGE_KEY);
    } catch (e) { /* storage unavailable: an empty board, never someone else's */ }
    // A row stamped for another account never belongs in this one's cache.
    dealRooms = stored.filter(d => !d.userId || d.userId === uid);
    if (legacy != null) {
      const have = new Set(dealRooms.map(d => d.id));
      _legacyRowsFor(uid, legacy).forEach(d => { if (!have.has(d.id)) { have.add(d.id); dealRooms.push(d); } });
    }
    // Persist the migration / the purge. The legacy key goes only once this
    // account's rows are safely under its own key; a failed write leaves it
    // for the next load to retry.
    if ((legacy != null || dealRooms.length !== stored.length) && saveDealRooms() && legacy != null) {
      try { localStorage.removeItem(DEAL_STORAGE_KEY); } catch (e) { /* retried next load */ }
    }
  }

  // Writes dealRooms to the key of the account it was loaded for — never to
  // whoever is signed in now, if that is a different account. Returns whether
  // the write landed.
  function saveDealRooms() {
    const uid = _currentUid();
    if (!_dealRoomsUid || (uid && uid !== _dealRoomsUid)) return false;
    try { localStorage.setItem(_dealStorageKey(_dealRoomsUid), JSON.stringify(dealRooms)); return true; }
    catch (e) { console.error('Deal rooms save error:', e); return false; }
  }

  // Every entry point reads deals through this: when a different account is
  // signed in than the one dealRooms holds (a same-tab account switch, or the
  // first call after auth resolved), reload from that account's key first.
  function _dealRoomsForCurrentUser() {
    const uid = _currentUid();
    if (uid && uid !== _dealRoomsUid) loadDealRooms();
    return dealRooms;
  }
  function _findDeal(dealId) { return _dealRoomsForCurrentUser().find(d => d.id === dealId); }

  // Also save to Firestore if available.
  //
  // A delete wins over a sync (2026-09-22, a #1663 residual). updateDeal
  // fires this without awaiting it, and the write is only ISSUED after the
  // SDK import resolves. Firestore applies a client's writes in the order
  // they are issued, so a sync whose setDoc was issued before deleteDeal's
  // deleteDoc is harmless (the delete lands last). But a sync still waiting
  // on the import when the rep deleted the deal — or one fired by an edit or
  // a send while the delete was in flight — issued setDoc(merge) AFTER the
  // deleteDoc, and setDoc(merge) creates a missing doc: the deal came back
  // on the next hydrate, and because deleteDeal does not burn the
  // deal_accept_tokens, the homeowner's /deal/<token> link became acceptable
  // again. Two guards, both checked right before the write with no await in
  // between (so the issue order is what they judge):
  //   1. An id this tab is deleting (in flight) or has deleted is not
  //      written. A sync held back by an in-flight delete is replayed only
  //      if that delete fails (the deal stays, and so must its edit).
  //   2. A deal the server has confirmed (userId stamped by an acked write or
  //      by hydrate) is written with updateDoc, which fails on a missing doc,
  //      instead of setDoc(merge), which recreates it — so a deal deleted on
  //      ANOTHER device cannot be brought back by a stale edit here either.
  //      Only an unconfirmed deal (the first save, or a retry of one) uses
  //      setDoc(merge), since creating the doc is what that write is for.
  // Resolves true when the write landed.
  function _dealIsGone(id) { return _dealDeletesInFlight.has(id) || _dealsDeletedHere.has(id); }
  async function syncDealToFirestore(deal) {
    if (!window._db || !window._user) return false;
    try {
      const { setDoc, updateDoc, doc } = await import('/assets/vendor/firebase/10.12.2/firebase-firestore.js');
      const uid = window._user.uid;
      // Checked AFTER the import await, with nothing awaited between it and
      // the write: that await is the window the race lived in.
      if (_dealIsGone(deal.id)) {
        if (_dealDeletesInFlight.has(deal.id)) _dealSyncsHeldForDelete.add(deal.id);
        return false;
      }
      const ref = doc(window._db, DEAL_COLLECTION, deal.id);
      const data = {
        ...deal,
        userId: uid,
        // R3-12: companyId is write-once in firestore.rules. A deal the server
        // already holds keeps the companyId it carries (a sync that ran before
        // the claims loaded would otherwise send the uid and be refused).
        companyId: deal.companyId || window._userClaims?.companyId || uid,
        updatedAt: new Date().toISOString()
      };
      // The homeowner's acceptance is server-written (deal-acceptance.js) and
      // locked by firestore.rules once the deal closes. Never echo it back:
      // after a reload the local copy holds acceptedAt as a plain
      // {seconds, nanoseconds} map, and writing that would be a change.
      ACCEPTANCE_KEYS.forEach(k => { delete data[k]; });
      if (deal.userId === uid) await updateDoc(ref, data);
      else await setDoc(ref, data, { merge: true });
      // The server now holds this deal. Stamp that on the LOCAL copy too:
      // deleteDeal reads deal.userId as "a deal_rooms doc exists", and only
      // such deals must wait for a confirmed server delete (a never-synced
      // draft has nothing server-side to delete). Hydrated deals already carry
      // userId from the remote doc.
      if (deal.userId !== uid) { deal.userId = uid; saveDealRooms(); }
      return true;
    } catch (e) { console.error('Deal Firestore sync error:', e); return false; }
  }

  // Hydrate from Firestore so the board reflects SERVER state — most importantly
  // a REMOTE homeowner acceptance (submitDealAcceptance flips deal_rooms/{id}.
  // status → 'accepted'), and deals created/sent on another device. Without
  // this the board read localStorage only, so a real remote close showed as
  // still-open, Closed Value never moved, and the deal was invisible on any
  // other device. Server is authoritative for the deal lifecycle; local-only
  // drafts (never synced) are preserved. Re-renders when it returns.
  //
  // It is authoritative for REMOVALS too (2026-09-18 review of the
  // server-confirmed delete): a deal this user's server copy once confirmed
  // that a fresh server read no longer returns was deleted elsewhere (another
  // device, or this one in an earlier session), so it is pruned here. Without
  // that, the local copy — which carries userId from an earlier hydrate — sat
  // on the board forever: deleteDeal treats it as on-server, deleteDoc on the
  // missing doc is permission-denied (the owner rule reads userId off a null
  // resource), and it answered "the customer's link is still live" to every
  // tap. deleteDeal must NOT shortcut that case itself: App Check and token
  // failures can surface as permission-denied too.
  //
  // Prune only what (1) was confirmed BEFORE the read started — a sync that
  // lands mid-read stamps userId on a doc the snapshot may predate; (2) this
  // user's query can speak for — another account's row is not in it (the
  // cache is per-account now and loadDealRooms drops rows stamped for another
  // uid, but the query still judges only this uid's); (3) is not being deleted
  // right now — deleteDeal owns it until its delete settles; and only (4) from
  // a SERVER snapshot: offline, getDocs resolves from the local cache, which
  // is no evidence the server lost anything.
  const _dealsDeletedHere = new Set();
  function _isConfirmedBy(d, uid) {
    // deleteDeal's "on the server" test, narrowed to this user's rows: userId
    // stamped by a sync or a hydrate, or a minted acceptUrl on a row that
    // predates the local stamp.
    return !!(d && d.id && (d.userId === uid || (!d.userId && d.acceptUrl)));
  }
  async function hydrateFromFirestore() {
    if (!window._db || !window._user) return;
    // The rep's remembered packet choice (New Deal form default).
    try { if (window.NBDDealPacket && typeof window.NBDDealPacket.load === 'function') window.NBDDealPacket.load(); } catch (_) {}
    const uid = window._user.uid;
    const confirmedBeforeRead = _dealRoomsForCurrentUser().filter(d => _isConfirmedBy(d, uid)).map(d => d.id);
    try {
      const { getDocs, query, collection, where } = await import('/assets/vendor/firebase/10.12.2/firebase-firestore.js');
      const snap = await getDocs(query(
        collection(window._db, DEAL_COLLECTION),
        where('userId', '==', uid)
      ));
      // The account changed while the read was in flight: this is the
      // previous account's snapshot, and merging it would put their deals on
      // (and under the key of) the account now signed in.
      if (_currentUid() !== uid || _dealRoomsUid !== uid) return;
      const byId = {};
      dealRooms.forEach(d => { if (d && d.id) byId[d.id] = d; });
      const returned = new Set();
      snap.forEach(docSnap => {
        const remote = docSnap.data() || {};
        const id = remote.id || docSnap.id;
        returned.add(id);
        // A read that started before this device's delete landed still has
        // the doc; merging it would resurrect a deal whose link is dead.
        if (_dealsDeletedHere.has(id)) return;
        // Server overrides any local copy (it has the latest status/acceptance);
        // server-only deals get added.
        byId[id] = Object.assign({}, byId[id] || {}, remote, { id });
      });
      let pruned = 0;
      if (snap.metadata && snap.metadata.fromCache === false) {
        confirmedBeforeRead.forEach(id => {
          if (!returned.has(id) && !_dealDeletesInFlight.has(id) && byId[id]) { delete byId[id]; pruned++; }
        });
      }
      if (snap.empty && !pruned) return;
      dealRooms = Object.values(byId);
      saveDealRooms();
      // Don't clobber a rep mid-typing in the New Deal form — hydrate only needs
      // to refresh the active/analytics views (the create tab re-renders to the
      // active list on submit anyway).
      if (currentTab !== 'create') render();
    } catch (e) { console.error('Close Board hydrate error:', e); }
  }

  // ============================================================================
  // DEAL ROOM CRUD
  // ============================================================================

  function _dealLinkDays() {
    const p = window._companyProfile || {};
    const n = Math.floor(Number(p.salesLinks && p.salesLinks.dealLinkDays));
    return Number.isFinite(n) && n > 0 ? Math.min(90, n) : 30;
  }

  // Packet choice → deal fields. deal-packet.js when loaded (it is, in this
  // bundle); the same rule inline otherwise, so a deal never lacks a packet.
  function _packetFields(packet, photoIds) {
    const DP = window.NBDDealPacket;
    if (DP && typeof DP.dealFields === 'function') return DP.dealFields(packet, photoIds);
    const pk = packet === 'paperwork' ? 'paperwork' : 'full';
    const ids = pk === 'full' && Array.isArray(photoIds)
      ? photoIds.filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(id)).slice(0, 6) : [];
    return { packet: pk, packetPhotoIds: ids };
  }
  // The full packet's "What's included": line NAMES only (never a cost or a
  // quantity), de-duplicated, at most 43: 40 lines (a list that stops early says less than was sold)
  // and the 3 roof details the builder adds after them (estimate-v2-ui.js _scopeNames).
  function _scopeSummary(list) {
    const out = [];
    (Array.isArray(list) ? list : []).forEach(n => {
      const s = String(n == null ? '' : n).replace(/\s+/g, ' ').trim().slice(0, 80);
      if (s && out.indexOf(s) === -1 && out.length < 43) out.push(s);
    });
    return out;
  }

  // The same list with the numbers the rep chose to show (estimate-line-view.js rows, already worded), or null: names
  // only. Never cut short: lines that stop early would not add up to the price.
  function _scopeLines(list) {
    if (!Array.isArray(list) || !list.length || list.length > 300) return null;
    const s = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
    return list.map(r => ({ k: s(r && r.k, 10), desc: s(r && r.desc, 200), qty: s(r && r.qty, 24), rate: s(r && r.rate, 24), amount: s(r && r.amount, 24) }));
  }
  function _scopeLinesHtml(list) {
    return '<style>.scope-nums li{display:flex;justify-content:space-between;gap:12px;}.scope-nums small{display:block;color:#c9ccd2;}.scope-nums b{white-space:nowrap;}.scope-nums .sum{font-weight:700;}</style><ul class="scope-list scope-nums">' + list.map(r => {
      const q = [r.qty, r.rate ? 'at ' + r.rate : ''].filter(Boolean).join(' ');
      return '<li' + (r.k === 'line' ? '' : ' class="sum"') + '><span>' + esc(r.desc) + (q ? '<small>' + esc(q) + '</small>' : '') + '</span>' + (r.amount ? '<b>' + esc(r.amount) + '</b>' : '') + '</li>';
    }).join('') + '</ul>';
  }

  function createDealRoom(opts) {
    const deal = {
      id: generateId(),
      status: DEAL_STATUS.DRAFT,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      // Company setting since 2026-10-03 (Settings → Sales links), default 30 —
      // the same number createDealAcceptToken gives the accept link.
      expiresAt: new Date(Date.now() + _dealLinkDays() * 24 * 60 * 60 * 1000).toISOString(),

      // Customer info
      customerName: opts.customerName || '',
      customerEmail: opts.customerEmail || '',
      customerPhone: opts.customerPhone || '',
      address: opts.address || '',

      // Lead reference
      leadId: opts.leadId || null,
      estimateId: opts.estimateId || null,

      // Pricing tiers
      tiers: opts.tiers || blankTiers(),
      // The estimate's deposit inputs (review R2-2-5) — see _depositBasisOf.
      depositBasis: opts.depositBasis || null,
      payTerms: 'contract',   // made since 2026-12-27; see _dealPayTerms
      // Which price and address of the estimate this was made from (held-tax.js heldTaxKey): the server makes no link for
      // a deal whose estimate was corrected after it (functions/deal-acceptance.js).
      ...(typeof opts.madeFromKey === 'string' ? { madeFromKey: opts.madeFromKey } : {}),

      // What the homeowner's link carries (2026-10-04): 'full' (default —
      // photos, scope summary, reviews) or 'paperwork' (tiers, terms,
      // signature). Photos by /photos doc ID only; getDealRoom serves them
      // through the deal link (functions/deal-packet-logic.js).
      ..._packetFields(opts.packet, opts.packetPhotoIds),
      scopeSummary: _scopeSummary(opts.scopeSummary),
      scopeLines: _scopeLines(opts.scopeLines),
      roofMinNote: String(opts.roofMinNote || '').slice(0, 500),
      // The approved cover note (2026-12-29); a deal without one has no such field.
      ...(opts.coverNote ? { coverNote: String(opts.coverNote).slice(0, 900) } : {}),

      // Product details
      selectedProducts: opts.selectedProducts || [],
      shingleColor: opts.shingleColor || '',
      // No deal-wide warranty (2026-10-03): the tiers differ in DURATION
      // since Economy (1-year labor), so the page prints each tier's own
      // warranty on its card (tierDisplayWarrantyText). The field is kept
      // for an explicitly passed value only; nothing renders it.
      warranty: opts.warranty || '',
      // The job type's warranty sentence (dealWarrantyText): a string for a
      // repair or other Job Template job ('' = none), null for roofing.
      jobWarranty: typeof opts.jobWarranty === 'string' ? opts.jobWarranty : null,
      onePrice: opts.onePrice === true,
      roofMaker: typeof opts.roofMaker === 'string' ? opts.roofMaker : null,   // dealWarrantyText

      // Insurance
      insuranceClaim: opts.insuranceClaim || false,
      insuranceCarrier: opts.insuranceCarrier || '',
      claimNumber: opts.claimNumber || '',
      deductible: opts.deductible || 0,

      // Signature
      signedAt: null,
      signatureData: null,
      selectedTier: null,
      selectedFinancing: null,
      scheduledDate: null,

      // Tracking
      viewCount: 0,
      lastViewedAt: null,
      sentAt: null,
      sentVia: null, // 'sms' | 'email' | 'link'

      // Rep info
      repName: opts.repName || window._user?.displayName || (_dealBrand().isNbd ? NBD_REP_LABEL : ''),
      // The company phone from the brand when the caller has none, so the
      // page's Call / Text buttons have a number (createFromEstimate passes none).
      repPhone: opts.repPhone || _brandContact('phone'),
      // The company's contact email, not the address the rep signs in with.
      repEmail: opts.repEmail || _brandContact('email') || window._user?.email || '',
      repPhoto: opts.repPhoto || '',

      // Notes
      notes: opts.notes || ''
    };

    // Into the signed-in account's list: after an account switch, dealRooms
    // may still hold the previous account's rows until something reloads it.
    _dealRoomsForCurrentUser().unshift(deal);
    saveDealRooms();
    syncDealToFirestore(deal);
    return deal;
  }

  function updateDeal(dealId, updates) {
    const deal = _findDeal(dealId);
    if (deal) {
      Object.assign(deal, updates, { updatedAt: new Date().toISOString() });
      saveDealRooms();
      syncDealToFirestore(deal);
    }
    return deal;
  }

  // Server-confirmed delete (2026-09-18). This used to filter the deal out of
  // memory + localStorage and re-render FIRST, then try the Firestore delete
  // only if _db/_user were set and swallow any error. When that delete was
  // skipped or failed, the deal_rooms doc survived: hydrateFromFirestore
  // merged it back on the next load and — worse — the homeowner's
  // /deal/<token> link stayed live and acceptable, because getDealRoom and
  // submitDealAcceptance only check that the deal doc exists. So a deal the
  // rep "deleted" could still be signed.
  //
  // Now a deal the server has confirmed disappears only after deleteDoc
  // resolves. "On the server" = deal.userId (stamped by a successful
  // syncDealToFirestore or carried in by hydrate) or deal.acceptUrl
  // (createDealAcceptToken requires the doc, and it means a customer link is
  // live). A never-synced draft may still be removed locally: it has no
  // server doc, the owner rule reads resource.data.userId off a null
  // resource, so deleting it is DENIED — that permission-denied is the
  // expected answer for a draft, not a failure. Offline, deleteDoc stays
  // pending and the deal stays visible, which is the fail-closed outcome.
  // Resolves true when the deal was removed, false when it was kept.
  const _dealDeletesInFlight = new Set();
  // Syncs syncDealToFirestore held back because a delete of that deal was in
  // flight. Replayed when the delete fails (the deal is kept, with its edit);
  // dropped when it succeeds (the edit belonged to a deleted deal).
  const _dealSyncsHeldForDelete = new Set();
  async function deleteDeal(dealId) {
    const deal = _findDeal(dealId);
    if (!deal || _dealDeletesInFlight.has(dealId)) return false;
    // A signed / accepted deal is a record (firestore.rules denies the delete).
    if (_isClosedDeal(deal)) {
      if (window.showToast) window.showToast('A signed deal is kept on record — it can\'t be deleted.', 'info');
      return false;
    }
    const onServer = !!(deal.userId || deal.acceptUrl);
    if (window._db && window._user) {
      if (window.showToast) window.showToast('Deleting…', 'info');
      _dealDeletesInFlight.add(dealId);
      let kept = false;
      try {
        const { deleteDoc, doc } = await import('/assets/vendor/firebase/10.12.2/firebase-firestore.js');
        await deleteDoc(doc(window._db, DEAL_COLLECTION, dealId));
      } catch (e) {
        if (onServer || !e || e.code !== 'permission-denied') {
          console.error('Deal delete (Firestore) error:', e);
          if (window.showToast) window.showToast("Could not delete this deal — the customer's link is still live. Check your connection and try again.", 'error');
          kept = true;
          return false;
        }
        // Never-synced draft: no server doc to delete. Safe to drop locally.
      } finally {
        _dealDeletesInFlight.delete(dealId);
        const held = _dealSyncsHeldForDelete.delete(dealId);
        if (kept && held) syncDealToFirestore(deal);
      }
    } else if (onServer) {
      if (window.showToast) window.showToast('Still signing in — try again in a moment. The deal was not deleted.', 'error');
      return false;
    }
    // Filter by the deal's own id AFTER the await, so a concurrent change to
    // dealRooms (hydrate, a second delete) cannot drop the wrong row.
    _dealsDeletedHere.add(deal.id);
    dealRooms = dealRooms.filter(d => d.id !== deal.id);
    saveDealRooms();
    render();
    if (window.showToast) window.showToast('Deal room deleted', 'success');
    return true;
  }

  // Destructive — confirm before removing a deal room from every device.
  // Batch 2 (iOS PWA): native confirm() always returns true in PWA standalone
  // mode (see standalone-compat.js), so on the installed app this guard was
  // auto-answering YES and the deal vanished on the first tap. nbdConfirm
  // returns a real Promise<boolean> via a modal in PWA mode and falls back to
  // native confirm on desktop. Only caller is the delegated data-cb-action
  // dispatcher, which ignores the return value — safe to make async.
  async function confirmDeleteDeal(dealId) {
    const deal = _findDeal(dealId);
    const name = (deal && deal.customerName) || 'this deal';
    const _ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
    if (await _ask('Delete the deal room for ' + name + '?\nThis removes it from all your devices and cannot be undone.')) {
      deleteDeal(dealId);
    }
  }

  // ============================================================================
  // DEAL ROOM FROM ESTIMATE
  // ============================================================================

  // The open deal already made for this saved estimate, if any (not accepted /
  // signed / scheduled). "Send to homeowner" and "Sign on this phone" reuse it
  // so a second tap refreshes one deal instead of stacking duplicates.
  function findOpenDealForEstimate(estimateId) {
    if (!estimateId) return null;
    return _dealRoomsForCurrentUser().find(d => d && d.estimateId === estimateId && !_isClosedDeal(d)) || null;
  }

  // The estimate's deposit inputs, snapshotted onto the deal (review R2-2-5):
  // what deposit-rule.js fromEstimate reads off a saved estimate — mode, the
  // claim's deductible + ACV, a stored rep override, the job address. The
  // caller passes them as estimateData.depositBasis (estimate-v2-ui.js) or
  // on the estimate itself (a saved estimate doc). null = nothing to snapshot.
  function _num(v) { const n = Number(v); return (v == null || v === '' || !isFinite(n)) ? null : n; }
  function _depositBasisOf(estimateData) {
    const src = (estimateData && estimateData.depositBasis) || estimateData || {};
    const claim = (src.claim && typeof src.claim === 'object') ? src.claim : {};
    const mode = src.mode || src.jobMode || '';
    const ov = src.depositPlan && src.depositPlan.override;
    // An estimate on the payment terms from before 2026-12-27 keeps them on
    // its deal page too (deposit-rule.js payTermsOf).
    const DR = window.NBDDepositRule;
    const basis = {
      mode: String(mode || ''),
      claim: { deductible: _num(claim.deductible), acv: _num(claim.acv) },
      addr: String(src.addr || src.address || ''),
      depositPlan: ov ? { override: { pct: _num(ov.pct), amountCents: _num(ov.amountCents) } } : null,
      depositPctOverride: _num(src.depositPctOverride != null ? src.depositPctOverride : src.depositOverridePct),
      // Ohio ORC 4722.04 inputs (2026-10-11), read back by fromEstimate.
      specialOrderAmount: _num(src.specialOrderAmount),
      constructionLoan: src.constructionLoan === true,
      ...(src.taxToConfirm === true ? { taxToConfirm: true } : {}),   // no sales tax in these prices yet (deposit-rule.js taxWaits)
      ...(DR && DR.topCents && DR.topCents(src) > 0 ? { topCents: DR.topCents(src) } : {}),
    };
    const any = basis.mode || basis.claim.deductible != null || basis.claim.acv != null || basis.depositPlan || basis.depositPctOverride != null;
    if (!any) return null;
    if (DR && DR.payTermsOf) basis.payTerms = DR.payTermsOf(src);
    // The deposit its papers already ask for, so the deal page asks the same (deposit-rule.js _kept).
    const st = src.depositStamp || src.depositPlan;
    if (st && st.mode === 'cash' && _num(st.depositCents) != null) {
      basis.depositStamp = { mode: 'cash', totalCents: _num(st.totalCents), depositCents: _num(st.depositCents),
        ohio: (st.ohio && st.ohio.reduced) ? { reduced: true, milestoneCents: _num(st.ohio.milestoneCents) } : null };
    }
    return basis;
  }
  // The payment terms a deal page states ('prior' = before 2026-12-27, else
  // 'contract'): its estimate's own when the list has it with a stamped plan,
  // else what the deal was made on. A deal with neither mark was made before
  // that date, so re-sharing it never moves its homeowner to other terms.
  function _dealPayTerms(deal) {
    const DR = window.NBDDepositRule;
    const est = (deal && deal.estimateId && Array.isArray(window._estimates))
      ? window._estimates.find(e => e && e.id === deal.estimateId) : null;
    if (est && est.depositPlan && est.depositPlan.rule && DR && DR.payTermsOf) return DR.payTermsOf(est);
    return (deal && deal.depositBasis && deal.depositBasis.payTerms) || (deal && deal.payTerms) || 'prior';
  }
  // The basis a deal page prices its tiers from: the snapshot, else (a deal
  // made before it, or from no estimate) the deal's own claim fields.
  function _dealDepositBasis(deal, dealMode) {
    const b = deal && deal.depositBasis;
    const payTerms = _dealPayTerms(deal);
    const claimDed = _num(deal && deal.deductible);
    if (b && typeof b === 'object') {
      const claim = Object.assign({}, b.claim || {});
      if (!(Number(claim.deductible) > 0) && claimDed > 0) claim.deductible = claimDed;
      return Object.assign({}, b, { mode: b.mode || dealMode, claim, payTerms });
    }
    return { payTerms, mode: dealMode, claim: { deductible: claimDed > 0 ? claimDed : null }, addr: (deal && deal.address) || '' };
  }

  function createFromEstimate(estimateData, leadData) {
    // Pull pricing from current estimate
    const tiers = blankTiers(t => estimateData?.prices?.[t]);
    const _names = estimateData?.shingleNames || {};
    dealTiers().forEach(t => { if (_names[t]) tiers[t].description = String(_names[t]).slice(0, 80) + '. ' + SCOPE_WORDS; });
    // The saved estimate this deal is for (2026-10-03: the deal used to carry
    // no estimate id, and "Create Deal Room" never saved the estimate at all).
    const estimateId = estimateData?.id || leadData?.estimateId || null;

    // Pull line items if available
    if (typeof window.getLineItems === 'function') {
      const items = window.getLineItems();
      // One scope for every tier (2026-09-25). These filters used to drop
      // ice & water, hip caps, pipe boots, decking and gutters from the lower
      // tiers — the data twin of the card copy TIER_DESCRIPTIONS replaced. The
      // tier price never removed that scope, so no tier's list may either.
      dealTiers().forEach(t => { tiers[t].lineItems = items.slice(); });
    }

    // Get product names from library
    let selectedProducts = [];
    if (window._productLib) {
      const products = window._productLib.getProducts();
      const shingle = products.find(p => p.id === 'shingle_001');
      if (shingle) selectedProducts.push({ name: shingle.name, manufacturer: shingle.manufacturer });
    }

    // Lead field names as the lead form writes them: firstName/lastName (no
    // `name`), insCarrier, deductibleOrOwedByHO. Reading name/insuranceCarrier/
    // deductible alone made every deal "Unnamed" with no claim details.
    const _nm = ((leadData?.firstName || '') + ' ' + (leadData?.lastName || '')).trim() || leadData?.name || '';
    const _carrier = leadData?.insCarrier || leadData?.insuranceCarrier || '';
    // An insurance job with no carrier typed yet is still an insurance job
    // (the estimate builder passes its own classification) — the deal page's
    // Kentucky notices and deposit rule key on it.
    const _isIns = !!_carrier || leadData?.insuranceClaim === true;
    // The packet chosen at send time (2026-10-04). Absent → the default
    // full packet; a re-send carries the new choice onto the same deal.
    const _packet = _packetFields(estimateData?.packet, estimateData?.packetPhotoIds);
    const _scope = _scopeSummary(estimateData?.scopeSummary);
    const _lines = _scopeLines(estimateData?.scopeLines);
    // The deposit inputs (R2-2-5); a refresh keeps an older snapshot when the
    // caller passes none.
    const _depBasis = _depositBasisOf(estimateData);
    const _jobWarranty = _jobWarrantyOf(estimateData);
    // Same estimate, still open → refresh that deal in place.
    const existing = findOpenDealForEstimate(estimateId);
    if (existing) {
      return updateDeal(existing.id, {
        ..._packet,
        scopeSummary: _scope,
        scopeLines: _lines,
        roofMinNote: String(estimateData?.roofMinNote || '').slice(0, 500),
        ...(estimateData?.coverNote || existing.coverNote ? { coverNote: String(estimateData?.coverNote || '').slice(0, 900) } : {}),
        customerName: _nm || existing.customerName,
        customerEmail: leadData?.email || existing.customerEmail || '',
        customerPhone: leadData?.phone || existing.customerPhone || '',
        address: leadData?.address || existing.address || '',
        // The estimate may have been attached to a customer since the first send.
        leadId: leadData?.id || existing.leadId || null,
        tiers,
        ...(typeof estimateData?.madeFromKey === 'string' ? { madeFromKey: estimateData.madeFromKey } : {}),
        depositBasis: _depBasis || existing.depositBasis || null,
        jobWarranty: _jobWarranty,
        onePrice: _isOnePrice(estimateData),
        roofMaker: estimateData?.roofMaker || null,
        insuranceClaim: _isIns,
        insuranceCarrier: _carrier,
        claimNumber: leadData?.claimNumber || '',
        deductible: leadData?.deductibleOrOwedByHO || leadData?.deductible || 0
      }) || existing;
    }
    const deal = createDealRoom({
      estimateId,
      customerName: _nm,
      customerEmail: leadData?.email || '',
      customerPhone: leadData?.phone || '',
      address: leadData?.address || '',
      leadId: leadData?.id || null,
      tiers,
      madeFromKey: estimateData?.madeFromKey,
      packet: _packet.packet,
      packetPhotoIds: _packet.packetPhotoIds,
      scopeSummary: _scope,
      scopeLines: _lines,
      roofMinNote: estimateData?.roofMinNote,
      coverNote: estimateData?.coverNote,
      depositBasis: _depBasis,
      jobWarranty: _jobWarranty,
      onePrice: _isOnePrice(estimateData),
      roofMaker: estimateData?.roofMaker,
      selectedProducts,
      insuranceClaim: _isIns,
      insuranceCarrier: _carrier,
      claimNumber: leadData?.claimNumber || '',
      deductible: leadData?.deductibleOrOwedByHO || leadData?.deductible || 0
    });

    return deal;
  }

  // ============================================================================
  // SHAREABLE DEAL PAGE GENERATOR
  // ============================================================================

  // Full white-label (2026-07-19): the deal room is generated REP-side, so
  // the tenant brand is baked at generation time via window._brand() (same
  // lazy-gate pattern as photo-report.js). NBD (or unconfigured) keeps every
  // literal byte-identical — incl. the legal authorization sentence, which
  // previously named No Big Deal for EVERY tenant's homeowner.
  function _dealBrand() {
    let b = {};
    try { if (typeof window._brand === 'function') b = window._brand() || {}; } catch (_) {}
    const isNbd = (!b.legalName && !b.notPlatform) || b.legalName === 'No Big Deal Home Solutions';
    const tones = _accentTones((!isNbd && b.colors && /^#[0-9a-f]{3,8}$/i.test(b.colors.accent || '')) ? b.colors.accent : '');
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const logo = (!isNbd && typeof b.logoUrl === 'string' && /^https:\/\//i.test(b.logoUrl)) ? b.logoUrl : '';
    const accent = (!isNbd && b.colors && /^#[0-9a-f]{3,8}$/i.test(b.colors.accent || '')) ? b.colors.accent : '#BD5728';
    return {
      isNbd,
      // What belongs to NBD alone (its Acorn dealer link, its Google reviews):
      // the account, not the name, which a company that has not set its own
      // still shows as NBD's.
      isPlatform: isNbd && _isPlatformAccount(),
      accentText: tones.text,
      accentInk: tones.ink,
      name: isNbd ? 'No Big Deal Home Solutions' : b.legalName,
      nameEsc: isNbd ? 'No Big Deal Home Solutions' : esc(b.legalName),
      logoHtml: isNbd
        ? 'NO BIG DEAL <span>HOME SOLUTIONS</span>'
        : (logo
          ? '<img src="' + esc(logo) + '" alt="' + esc(b.legalName) + '" style="max-height:48px;max-width:240px;display:inline-block;">'
          : esc(b.legalName)),
      accent,
      // The insurance line on the trust row and the footer (2026-10-07). It
      // claimed a licence for every company; NBD has no OH/KY registration
      // number behind that word (Jo, 2026-10-05), so NBD says "Fully insured".
      // Another company has no configured trust line to read, so it gets the
      // neutral "Insured" and no licence claim made on its behalf.
      insured: isNbd ? 'Fully insured' : 'Insured',
      insuredTitle: isNbd ? 'Fully Insured' : 'Insured',
    };
  }

  // Is the signed-in account NBD's own (company-profile.js)? Without that file,
  // the brand name decides, as before.
  function _isPlatformAccount() {
    try { return typeof window._isNbdPlatformTenant === 'function' ? window._isNbdPlatformTenant() === true : true; } catch (_) { return false; }
  }

  // The company's accent on this dark page: `text` is light enough to read on
  // the cards (4.5:1), `ink` is the text colour on an accent button.
  function _accentTones(accent) {
    let h = String(accent || '').replace('#', '');
    if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('');
    if (!/^[0-9a-f]{6}/i.test(h)) return { text: '#DD875F', ink: '#fff' };
    const rgb = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    const lum = (c) => { const v = c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const card = lum([0x1e, 0x20, 0x28]);
    let c = rgb;
    for (let i = 1; i <= 20 && ratio(lum(c), card) < 4.5; i++) c = rgb.map(x => Math.round(x + (255 - x) * i / 20));
    return {
      text: '#' + c.map(x => x.toString(16).padStart(2, '0')).join(''),
      ink: ratio(1, lum(rgb)) >= 4.5 || ratio(1, lum(rgb)) >= ratio(lum([0x12, 0x22, 0x3d]), lum(rgb)) ? '#fff' : '#12223D',
    };
  }

  // The company's own phone / email from its profile (brand.contact), or ''.
  // A company that has set no brand of its own still resolves to NBD's
  // defaults there, which are not its contact details.
  function _brandContact(key) {
    try {
      const b = (typeof window._brand === 'function') ? window._brand() : null;
      if (!b || ((!b.legalName || b.legalName === 'No Big Deal Home Solutions') && !_isPlatformAccount())) return '';
      const v = b.contact && b.contact[key];
      return typeof v === 'string' ? v.trim() : '';
    } catch (_) { return ''; }
  }

  // The name on the page's rep bar. A deal saved with no rep name carries
  // "Your NBD Rep", which is NBD's own wording.
  function _repNameFor(deal, BRAND) {
    const n = String(deal.repName || '').trim();
    return (n && (BRAND.isNbd || n !== NBD_REP_LABEL)) ? n : '';
  }

  const NBD_REP_LABEL = 'Your NBD Rep';

  // Call / Text buttons for the rep's phone (2026-10-03): it was plain text a
  // homeowner had to copy. '' when there is no dialable number.
  function repContactButtons(phone) {
    const digits = String(phone || '').replace(/[^\d+]/g, '');
    if (digits.replace(/\D/g, '').length < 7) return '';
    return `<div class="rep-actions"><a class="rep-btn" href="tel:${esc(digits)}" aria-label="Call ${esc(phone)}">📞 Call</a>` +
      `<a class="rep-btn" href="sms:${esc(digits)}" aria-label="Text ${esc(phone)}">💬 Text</a></div>`;
  }

  // The full packet's extra sections. The photos are a MARKER only: getDealRoom
  // (functions/deal-acceptance.js) swaps it for <img src="/deal/<token>/
  // photo/<n>"> on the served page. The rep's own preview (blob URL, no
  // token) shows no photos — never a Storage URL, here or anywhere.
  const PHOTO_MARKER = '<!--nbd:deal-photos-->';
  function _fullPacketHtml(deal, BRAND) {
    const scope = _scopeSummary(deal.scopeSummary);
    const lines = _scopeLines(deal.scopeLines);
    const scopeHtml = (scope.length || lines)
      ? '<div class="section-title">What\'s Included</div>' + (lines ? _scopeLinesHtml(lines) : '') + (!scope.length ? '' : '<ul class="scope-list">' +
        scope.map(s => '<li>✓ ' + esc(s) + '</li>').join('') + '</ul>')
      : '';
    // Reviews / trust: facts only. The reviews page is NBD's own (/review —
    // the live Google reviews widget); another tenant's page names none.
    const reviews = BRAND.isPlatform
      ? '<a class="trust-link" href="https://nobigdealwithjoedeal.com/review" target="_blank" rel="noopener noreferrer">⭐ Read our Google reviews</a>'
      : '';
    // A repair or other job-type deal whose job carries no workmanship
    // warranty (an unticked repair) prints no warranty row at all.
    const _noWarranty = deal.jobWarranty === '';
    const trust = '<div class="section-title">Why Homeowners Choose Us</div><div class="trust">' +
      '<div class="trust-row">✓ ' + esc(BRAND.insured) + '</div>' +
      (_noWarranty ? '' : '<div class="trust-row">✓ ' + (deal.onePrice === true ? 'This work carries its own written warranty' : 'Every package above carries its own written warranty') + '</div>') +
      '<div class="trust-row">✓ Questions? Call or text ' + esc(_repNameFor(deal, BRAND) || 'your rep') + ' any time</div>' +
      reviews + '</div>';
    return PHOTO_MARKER + scopeHtml + trust;
  }

  function generateDealPageHTML(deal) {
    // Every tier the rep PRICED, cheapest first (five since 2026-10-02). An
    // unpriced tier never shows — it would be a $0 package the homeowner
    // could pick (deal-acceptance.js now refuses that too). A three-tier deal
    // saved before 2026-10-02 renders exactly as before.
    const _dt = deal.tiers || {};
    // Then the company's proposal order / package choice (presentDealTiers).
    const pricedTiers = presentDealTiers(dealTiers().filter(t => _dt[t] && Number(_dt[t].price) > 0));
    // One price: no package name, no star, nothing "recommended" (2026-12-28). A repair
    // went out as "Choose Your Roof Package" with two or three prices for the same work.
    const _one = deal.onePrice === true && pricedTiers.length === 1;
    const _recommended = !_one && pricedTiers.indexOf('better') !== -1 ? 'better' : null;
    const _stars = { economy: '○', good: '☆', better: '★★', best: '★★★', beyond: '★★★★' };
    const BRAND = _dealBrand();
    // The band carries NBD's own Acorn dealer link. No other company has a
    // financing link of its own in its profile yet, so its page offers none.
    const _band = BRAND.isPlatform ? financingBand() : null;
    const _repName = _repNameFor(deal, BRAND);
    // The company's contact email first: a deal made before 2026-12-22 stored
    // the address its rep signs in with.
    const _repEmail = _brandContact('email') || deal.repEmail || '';
    // Packet (2026-10-04): a full packet adds the inspection photos (the
    // marker — getDealRoom fills it through the deal link; no photo URL is
    // ever written into this page), the scope summary and reviews / trust.
    // Paperwork only is the tiers, the terms and the signature.
    const _packet = _packetFields(deal.packet).packet;
    const _fullPacket = _packet === 'full' ? _fullPacketHtml(deal, BRAND) : '';
    // Deposit per tier (2026-09-25) — deposit-rule.js, the same answer the
    // quote, contract and invoice give: cash under $2,000 none, $2,000+ 50%
    // at signing, Ohio insurance the agreement's schedule. The deal page
    // named no deposit at all, and its insurance box said "you typically only
    // pay your deductible" — true of the homeowner's pocket, but silent on
    // the ACV payment the rule asks for up front.
    const _depRule = window.NBDDepositRule || null;
    const _dealMode = deal.insuranceClaim ? 'insurance' : 'cash';
    // The lead for the Kentucky hold (2026-10-03): the deal's own claim fields
    // over the linked lead's. A claim NUMBER with no carrier left _dealMode
    // 'cash' while the KY notices below (classify on claimNumber) printed —
    // so the page asked a 50% deposit on a KY insurance job (KRS 367.626).
    let _linked = null;
    try {
      _linked = deal.leadId
        ? ((window._leadDoc && window._leadDoc.id === deal.leadId) ? window._leadDoc
          : ((Array.isArray(window._leads) && window._leads.find(l => l && l.id === deal.leadId)) || null))
        : null;
    } catch (_) { _linked = null; }
    const _depLead = Object.assign({}, _linked || {}, {
      address: deal.address || (_linked && _linked.address) || '',
      claimNumber: deal.claimNumber || (_linked && _linked.claimNumber) || '',
      insCarrier: deal.insuranceCarrier || (_linked && (_linked.insCarrier || _linked.insuranceCarrier)) || ''
    });
    // ONE deposit path (review R2-2-5, 2026-10-06): deposit-rule.js
    // fromEstimate on the linked estimate's own inputs (its mode, claim
    // deductible + ACV, a stored rep override — snapshotted onto the deal as
    // depositBasis when it was made from the estimate), exactly as the
    // estimate, contract and invoice ask it. It priced each tier with
    // compute({ mode from deal.insuranceClaim, deductible }) — no ACV, no
    // override — so an Ohio claim with an $8,000 ACV said "$1,000 due at
    // signing" here and $8,000 on the contract and invoice. A deal made
    // before the snapshot reads its own claim fields (the old behaviour).
    const _basis = _dealDepositBasis(deal, _dealMode);
    const _tierPlan = (price) => (_depRule && Number(price) > 0)
      ? _depRule.fromEstimate(_basis, { totalCents: Math.round(Number(price) * 100), address: deal.address || _basis.addr || '', lead: _depLead })
      : null;
    const depositLine = (price) => {
      const p = _tierPlan(price);
      if (!p) return '';
      // Ohio ORC 4722.04 (2026-10-11): when the cap held the deposit down, the
      // next payment is stated beside it, never left to a balance surprise.
      const _next = (p.ohio && p.ohio.reduced && p.ohio.milestoneCents > 0)
        ? `<div class="tier-deposit-next">Then ${esc(_depRule.fmtCents(p.ohio.milestoneCents))} when your materials are delivered or work begins</div>` : '';
      return `<div class="tier-deposit">${esc(p.label)}: <strong>${esc(p.valueText)}</strong></div>${_next}`;
    };
    const _insPlan = ['better', 'good', 'best', 'economy', 'beyond'].map(t => _dt[t] && _tierPlan(_dt[t].price)).find(Boolean) || null;

    // Kentucky SB 153 (2026-09-27). The homeowner signs and ACCEPTS here, so
    // for a Kentucky insurance deal (or an insurance deal whose state cannot
    // be read — fail closed) this page is a contract entry: it carries the two
    // KRS 367.624(3) notices before the signature pad and the detachable
    // NOTICE OF CANCELLATION in duplicate after it, completed with the
    // contractor's address from the Company Profile. No address → the page is
    // refused (the caller toasts the reason) rather than printed with a blank.
    const _KY = window.NBDJurisdiction || null;
    const _kyJ = _KY ? _KY.classify({
      address: deal.address, insuranceClaim: deal.insuranceClaim === true,
      insuranceCarrier: deal.insuranceCarrier, claimNumber: deal.claimNumber
    }) : null;
    let kyCss = '', kyNotices = '', kyForms = '';
    if (_kyJ && _kyJ.kyInsurance) {
      const _cp = (window._legal ? window._legal() : window._companyProfile) || {};
      // brand.contact.mailingAddress only (Jo, 2026-09-27) — never the letterhead address.
      let _brandSrc = null;
      try { _brandSrc = window._brand ? window._brand() : null; } catch (_) { _brandSrc = null; }
      const _addr = _KY.contractorMailingAddress(_brandSrc) || _KY.contractorMailingAddress(_cp);
      if (!_addr) {
        const err = new Error(_KY.MSG.addressRequired);
        err.code = 'ky-address-required';
        throw err;
      }
      let _email = deal.repEmail || '';
      try { const _b = window._brand ? window._brand() : null; _email = (_b && _b.contact && _b.contact.email) || _email; } catch (_) {}
      kyCss = _KY.STATUTORY_CSS;
      kyNotices = '<div style="background:#fff;color:#111;border-radius:10px;padding:14px;margin:16px 0;">' +
        '<div style="font-size:12px;margin-bottom:8px;color:#333;">' + esc(BRAND.name) + ' · Mailing address: ' + esc(_addr) + '</div>' +
        _KY.kyNoticesHtml() + '</div>';
      kyForms = '<div style="background:#fff;color:#111;border-radius:10px;padding:14px;margin-top:20px;">' +
        _KY.kyCancellationFormsHtml({ transactionDate: new Date(), timeZone: _KY.resolveTimeZone(_cp), physicalAddress: _addr, email: _email, fax: _cp.businessFax || '' }) +
        '</div>';
    }

    // The 3-day right to cancel (2026-10-04). Accepting here IS signing the
    // contract at the homeowner's home, so EVERY deal page — any state, cash
    // or insurance — carries the FTC 429.1(a) statement beside the signature
    // pad and the Notice of Right to Cancel with the two completed FTC
    // forms after it (on a Kentucky insurance deal the packet also carries
    // the KRS 367.624(4) forms, replacing kyForms above). The server re-dates
    // the packet to the day the page is opened and again on acceptance
    // (functions/deal-acceptance.js), so the dates are the signing day's.
    let cxlStatement = '', cxlPacket = '';
    if (_KY && typeof _KY.cancelPacketHtml === 'function') {
      const _cpx = (window._legal ? window._legal() : window._companyProfile) || {};
      let _bx = null;
      try { _bx = window._brand ? window._brand() : null; } catch (_) { _bx = null; }
      cxlStatement = '<div class="cxl-box">' + _KY.ftcStatementHtml() +
        '<div class="nbd-statutory">By signing, you acknowledge receiving the Notice of Right to Cancel below and two completed copies of the Notice of Cancellation form.</div></div>';
      cxlPacket = _KY.cancelPacketHtml({
        transactionDate: new Date(),
        timeZone: _KY.resolveTimeZone(_cpx),
        sellerName: BRAND.name,
        sellerAddress: _KY.contractorMailingAddress(_bx) || _KY.contractorMailingAddress(_cpx),
        email: (_bx && _bx.contact && _bx.contact.email) || deal.repEmail || '',
        fax: _cpx.businessFax || '',
        homeownerName: deal.customerName || '',
        propertyAddress: deal.address || '',
        state: (_kyJ && _kyJ.state) || '',
        kyInsurance: !!(_kyJ && _kyJ.kyInsurance),
        kyNoticesInDocument: !!kyNotices
      });
      kyForms = '';
    }

    return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Your Roof Estimate — ${BRAND.nameEsc}</title>
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@400;600;700;800&family=Barlow:wght@400;500;600;700&display=swap" rel="stylesheet">
${kyCss}
<style>
/* Standalone generated page: define the token locally so the color-mix
   glow below resolves (visual audit 2026-07-19 — var(--orange) was
   undefined here, the declaration was invalid, glow never rendered). */
:root{--orange:${BRAND.accent};}
:root{--accent-text:${BRAND.accentText};--accent-ink:${BRAND.accentInk};}
:focus-visible{outline:3px solid #fff;outline-offset:2px;}
*{margin:0;padding:0;box-sizing:border-box;}
body{font-family:'Barlow',sans-serif;background:#0d0f14;color:#e5e7eb;min-height:100vh;}
.logo,.customer,.addr,.rep-name,.rep-contact,.tier-name,.tier-desc,.tier-price,.ins-detail,.scope-list li,.trust-row,.sign-lead,.success-sub,.footer{overflow-wrap:anywhere;}
.hero{background:linear-gradient(135deg,#1a1d23 0%,#0d0f14 100%);padding:40px 20px 30px;text-align:center;border-bottom:2px solid var(--orange);}
.logo{font-family:'Barlow Condensed',sans-serif;font-size:28px;font-weight:800;letter-spacing:.04em;}
.logo span{color:var(--accent-text);}
.addr{font-size:14px;color:#8b8e96;margin-top:8px;}
.customer{font-size:18px;font-weight:600;margin-top:12px;}
.rep-bar{display:flex;align-items:center;justify-content:center;gap:12px;margin-top:16px;padding:12px 20px;background:#1e2028;border-radius:10px;max-width:400px;margin-left:auto;margin-right:auto;}
.rep-bar>div{min-width:0;}
.rep-name{font-size:13px;font-weight:600;}
.rep-contact{font-size:13px;color:#c9ccd2;margin-top:2px;}
.rep-actions{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:8px;}
.rep-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:96px;padding:0 16px;border-radius:10px;background:var(--orange);color:var(--accent-ink);font-size:15px;font-weight:700;text-decoration:none;}
.finance-disc{font-size:13px;color:#c9ccd2;line-height:1.5;margin-top:8px;}
.finance-disc a{color:var(--accent-text);font-weight:700;}
.container{max-width:600px;margin:0 auto;padding:20px;}
.section-title{font-family:'Barlow Condensed',sans-serif;font-size:15px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--accent-text);margin:24px 0 12px;}
.tier-cards{display:flex;flex-direction:column;gap:12px;}
.tier{background:#1e2028;border:2px solid #2a2d35;border-radius:14px;padding:20px;cursor:pointer;transition:all .2s;position:relative;overflow:hidden;}
.tier:hover{border-color:color-mix(in srgb, var(--orange) 25%, transparent);}
.tier.selected{border-color:var(--orange);box-shadow:0 0 20px color-mix(in srgb, var(--orange) 20%, transparent);}
.tier.recommended::before{content:'RECOMMENDED';position:absolute;top:10px;right:-28px;background:var(--orange);color:var(--accent-ink);font-size:9px;pointer-events:none;font-weight:700;padding:2px 30px;transform:rotate(45deg);letter-spacing:.08em;}
.tier-name{font-family:'Barlow Condensed',sans-serif;font-size:20px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;}
.tier-price{font-size:28px;font-weight:700;color:var(--accent-text);margin:8px 0;}
.check-rate-btn{display:flex;align-items:center;justify-content:center;min-height:44px;text-align:center;margin-top:12px;padding:13px;border-radius:10px;background:var(--orange);color:var(--accent-ink);font-weight:700;font-size:15px;text-decoration:none;}
.check-rate-note{font-size:13px;color:#c9ccd2;line-height:1.5;margin-top:6px;text-align:center;}
.tier-desc{font-size:14px;color:#c9ccd2;margin-top:8px;line-height:1.5;}
.tier-warranty{font-size:13px;line-height:1.5;color:var(--accent-text);margin-top:6px;font-weight:600;}
.tier-deposit{font-size:13px;color:#e5e7eb;margin-top:6px;}
.tier-items{margin-top:12px;border-top:1px solid #2a2d35;padding-top:10px;}
.tier-item{display:flex;justify-content:space-between;padding:4px 0;font-size:12px;color:#8b8e96;border-bottom:1px solid #1a1d2310;}
.finance-section{margin-top:20px;}
.finance-opt{display:flex;align-items:center;gap:10px;padding:12px;background:#1e2028;border:2px solid #2a2d35;border-radius:10px;margin-bottom:8px;cursor:pointer;transition:all .2s;}
.finance-opt:hover{border-color:var(--orange)40;}
.finance-opt.selected{border-color:var(--orange);background:var(--orange)10;}
.finance-label{font-size:13px;font-weight:600;flex:1;}
.finance-payment{font-size:14px;font-weight:700;color:var(--accent-text);}
.insurance-box{background:#1e2028;border:1px solid #2a2d35;border-radius:10px;padding:16px;margin-top:16px;}
.ins-label{font-size:11px;font-weight:700;color:var(--accent-text);text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px;}
.ins-detail{font-size:13px;color:#e5e7eb;}
.sign-section{margin-top:24px;text-align:center;}
.sign-canvas-wrap{background:#fff;border-radius:10px;margin:12px auto 0;max-width:400px;height:120px;position:relative;}
.sign-canvas{width:100%;height:100%;border-radius:10px;cursor:crosshair;}
.sign-clear{min-height:44px;padding:0 16px;background:none;border:none;color:#e5e7eb;font:inherit;font-size:14px;text-decoration:underline;cursor:pointer;}
.sign-lead{font-size:14px;line-height:1.5;color:#c9ccd2;margin-bottom:8px;}
.sign-btn{max-width:100%;padding:16px 28px;background:var(--orange);color:var(--accent-ink);border:none;border-radius:12px;font-size:16px;font-weight:700;font-family:'Barlow Condensed',sans-serif;letter-spacing:.06em;text-transform:uppercase;cursor:pointer;margin-top:12px;transition:all .2s;}
.sign-btn:hover{filter:brightness(1.15);}
.sign-btn:disabled{background:#3a3d46;color:#c9ccd2;cursor:not-allowed;}
.schedule-section{margin-top:20px;text-align:center;}
.schedule-label{display:block;font-size:14px;color:#c9ccd2;margin-bottom:8px;}
.schedule-note{font-size:13px;line-height:1.5;color:#c9ccd2;margin-top:8px;}
.schedule-input{padding:12px;background:#1e2028;border:1px solid #2a2d35;border-radius:8px;color:#e5e7eb;color-scheme:dark;font-size:16px;min-height:44px;font-family:'Barlow',sans-serif;width:100%;max-width:300px;}
.footer{text-align:center;padding:30px 20px;font-size:13px;color:#c9ccd2;border-top:1px solid #2a2d35;margin-top:30px;}
.success-overlay{display:none;position:fixed;top:0;right:0;bottom:0;left:0;background:rgba(10,11,14,.97);z-index:100;align-items:center;justify-content:center;flex-direction:column;gap:16px;padding:24px;}
.success-overlay.show{display:flex;}
.success-icon{font-size:60px;}
.success-text{font-size:22px;font-weight:700;font-family:'Barlow Condensed',sans-serif;}
.success-sub{font-size:14px;line-height:1.5;color:#c9ccd2;max-width:320px;text-align:center;}
.deal-photos{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;}
.deal-photo{margin:0;background:#1e2028;border-radius:10px;overflow:hidden;}
.deal-photo img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;background:#2a2d35;}
.deal-photo figcaption{font-size:12px;color:#c9ccd2;padding:6px 8px;line-height:1.4;}
.deal-photo.is-broken{display:none;}
.scope-list{list-style:none;background:#1e2028;border:1px solid #2a2d35;border-radius:10px;padding:10px 14px;}
.scope-list li{font-size:13px;color:#e5e7eb;padding:5px 0;border-bottom:1px solid #2a2d35;}
.scope-list li:last-child{border-bottom:none;}
.trust{background:#1e2028;border:1px solid #2a2d35;border-radius:10px;padding:12px 14px;}
.trust-row{font-size:13px;color:#e5e7eb;padding:4px 0;}
.trust-link{display:flex;align-items:center;justify-content:center;min-height:44px;margin-top:8px;border-radius:10px;border:1px solid var(--orange);color:var(--accent-text);font-weight:700;font-size:14px;text-decoration:none;}
.cxl-box{background:#fff;color:#111;border-radius:10px;padding:14px;margin:16px 0;text-align:left;}
@media(max-width:500px){.tier-price{font-size:22px;}.tier-name{font-size:17px;}}
</style>
</head><body data-packet="${_packet}">

<div class="hero">
  <div class="logo">${BRAND.logoHtml}</div>
  <div class="customer">${esc(deal.customerName) || 'Homeowner'}</div>
  <div class="addr">${esc(deal.address)}</div>
  <div class="rep-bar">
    <div>
      <div class="rep-name">${esc(_repName || BRAND.name)}</div>
      ${_repEmail ? `<div class="rep-contact">${esc(_repEmail)}</div>` : ''}
      ${repContactButtons(deal.repPhone)}
    </div>
  </div>
</div>

<div class="container">${deal.coverNote ? `
  <p class="tier-desc">${esc(deal.coverNote)}</p>` : ''}
  <div class="section-title">${_one ? 'Your Price' : 'Choose Your Roof Package'}</div>
  <div class="tier-cards">
    ${pricedTiers.map(t => `
    <div class="tier${t === _recommended ? ' recommended' : ''}" id="tier-${t}" data-deal-tier="${t}">
      <div class="tier-name">${_one ? 'Your Project' : `${_stars[t] || ''} ${esc(tierDisplayLabel(t))}`}</div>
      <div class="tier-price">${fmtCurrency(_dt[t].price)}</div>
      <div class="tier-desc">${esc(_one ? SCOPE_WORDS : (_dt[t].description || TIER_DESCRIPTIONS[t] || ''))}</div>
      ${dealWarrantyText(deal, t) ? `<div class="tier-warranty">🛡️ ${esc(dealWarrantyText(deal, t))}</div>` : ''}
      ${depositLine(_dt[t].price)}
    </div>`).join('')}
  </div>${deal.roofMinNote ? `
  <div class="tier-desc">${esc(deal.roofMinNote)}</div>` : ''}
  ${_fullPacket}

  ${deal.insuranceClaim ? `
  <div class="insurance-box">
    <div class="ins-label">📋 Insurance Claim Info</div>
    <div class="ins-detail">Carrier: <strong>${esc(deal.insuranceCarrier)}</strong></div>
    ${deal.claimNumber ? `<div class="ins-detail">Claim #: ${esc(deal.claimNumber)}</div>` : ''}
    ${deal.deductible ? `<div class="ins-detail">Your deductible: <strong>${fmtCurrency(deal.deductible)}</strong></div>` : ''}
    <div style="font-size:13px;line-height:1.5;color:#c9ccd2;margin-top:8px;">You manage your claim with your insurer; we provide our estimate and documentation. ${esc(_insPlan && _insPlan.terms ? _insPlan.terms : '')}</div>
  </div>
  ` : ''}

  <div class="section-title">${_band ? 'Financing Options' : 'Payment'}</div>
  <div class="finance-section" id="financeOpts"></div>
  ${_band ? `<div class="finance-disc">Financing is through the ${esc(_band.lender)} marketplace, subject to credit approval. The lender sets the rate and terms. Not an offer of credit.</div>
  <a class="check-rate-btn" href="${esc(_band.preQualUrl)}" target="_blank" rel="noopener noreferrer" data-deal-action="checkRate">Check my rate</a>
  <div class="check-rate-note">${esc(CHECK_RATE_NOTE)}</div>` : ''}

  <div class="section-title">Sign & Schedule</div>
  ${kyNotices}
  ${cxlStatement}
  <div class="sign-section">
    ${_one ? `<p class="sign-lead">By signing below, you authorize ${BRAND.nameEsc} to proceed with the work in this estimate.</p>` : `<p class="sign-lead">By signing below, you authorize ${BRAND.nameEsc} to proceed with the selected roof package.</p>`}
    <div class="sign-canvas-wrap">
      <canvas id="sigCanvas" class="sign-canvas" role="img" aria-label="Signature box. Draw your signature with a finger or a mouse."></canvas>
    </div>
    <button type="button" class="sign-clear" data-deal-action="clearSig">Clear signature</button>
    <div class="schedule-section">
      <label class="schedule-label" for="schedDate">Preferred installation date (optional)</label>
      <input type="date" id="schedDate" class="schedule-input" min="${new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)}" aria-describedby="schedNote">
      <p class="schedule-note" id="schedNote">This is a request. We'll confirm the date with you.</p>
    </div>
    <button type="button" class="sign-btn" id="submitBtn" data-deal-action="submit" disabled>✓ ACCEPT & SIGN</button>
  </div>
  ${kyForms}
  ${cxlPacket}

  <div class="footer">
    <div>${BRAND.nameEsc} · ${esc(BRAND.insuredTitle)}</div>
    <div style="margin-top:4px;">This estimate is valid until ${fmtDate(deal.expiresAt)}</div>
  </div>
</div>

<div class="success-overlay" id="successOverlay">
  <div class="success-icon">🎉</div>
  <div class="success-text">You're All Set!</div>
  <div class="success-sub">We've received your selection and signature. Your rep${_repName ? ' ' + esc(_repName) : ''} will be in touch shortly to confirm your installation date.</div>
</div>

<script type="application/json" id="nbd-deal-data">${
    // Data island, not executable script — CSP does not block JSON blocks.
    // Escape < so lead-sourced strings can never close the tag early.
    JSON.stringify({
      prices: Object.fromEntries(pricedTiers.map(t => [t, _dt[t].price])),
    }).replace(/</g, '\\u003c')
  }</script>
<script src="https://nobigdealwithjoedeal.com/pro/deal-room.js?v=11"><\/script>
</body></html>`;
  }

  // ============================================================================
  // SHARE FUNCTIONS
  // ============================================================================

  // generateDealPageHTML throws for a Kentucky insurance deal with no business
  // address on the Company Profile (2026-09-27). Callers use this: the rep
  // gets the reason, and nothing half-complete is shared.
  function _dealHtmlOrToast(deal) {
    try { return generateDealPageHTML(deal); }
    catch (e) {
      if (e && e.code === 'ky-address-required') {
        if (window.showToast) window.showToast(e.message, 'error');
        return null;
      }
      throw e;
    }
  }

  function generateShareableLink(deal) {
    // Generate the HTML and store as a data URL or blob URL
    const html = _dealHtmlOrToast(deal);
    if (html == null) return null;
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);

    // Also try Firebase Storage if available
    if (window._storage) {
      uploadDealPage(deal, html);
    }

    return url;
  }

  async function uploadDealPage(deal, html) {
    if (!window._storage || !window._user) return null;
    try {
      const { ref, uploadString, getDownloadURL } = await import('/assets/vendor/firebase/10.12.2/firebase-storage.js');
      const storageRef = ref(window._storage, `deal_rooms/${window._user.uid}/${deal.id}.html`);
      await uploadString(storageRef, html, 'raw', { contentType: 'text/html' });
      const downloadUrl = await getDownloadURL(storageRef);
      deal.shareUrl = downloadUrl;
      saveDealRooms();
      syncDealToFirestore(deal);
      return downloadUrl;
    } catch (e) {
      console.error('Deal page upload error:', e);
      return null;
    }
  }

  // async since 2026-09-06: the filename carries a tenant-resolved prefix and
  // company-profile hydration must be awaited (company-profile.js
  // _tenantFilePrefix). Only reachable via the deal-room buttons and the
  // CloseBoard.preview export, whose sole consumers (estimate-v2-ui,
  // rep-os) use createFromEstimate/getDeals — nothing awaits this.
  async function openDealPreview(dealId) {
    const deal = _findDeal(dealId);
    if (!deal) return;
    const html = _dealHtmlOrToast(deal);
    if (html == null) return;
    // CB fix: the deal preview is INTERACTIVE (pick tier, choose financing,
    // sign, ACCEPT). Its inline <script> + onclick handlers are dead inside the
    // NBDDocViewer srcdoc sandbox (no allow-same-origin + the dashboard's strict
    // CSP), which left every preview control inert. Open it as a blob-URL tab
    // instead — a top-level document with no inherited CSP, so it behaves exactly
    // like the customer's shared link. The doc viewer stays as a visual-only
    // fallback if the popup is blocked.
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    if (w) {
      // Free the blob once the new tab has had time to load the document.
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 60000);
      return;
    }
    // Popup blocked — fall back to the (script-sandboxed) doc viewer so the rep
    // can at least see the layout. Release the blob URL we won't use.
    try { URL.revokeObjectURL(url); } catch (_) {}
    if (window.NBDDocViewer && typeof window.NBDDocViewer.open === 'function') {
      const slug = String(deal.customerName || dealId || 'deal').replace(/[^A-Za-z0-9]+/g, '-').substring(0, 40);
      // Tenant-resolved prefix — '' when the brand is not hydrated, never 'NBD'.
      const _dealBase = 'Deal-' + slug + '-' + new Date().toISOString().split('T')[0] + '.pdf';
      const _dealName = window._tenantFileName ? await window._tenantFileName(_dealBase) : _dealBase;
      window.NBDDocViewer.open({
        html: html,
        title: 'Deal Preview — ' + (deal.customerName || 'Deal #' + dealId),
        filename: _dealName
      });
    }
  }

  // A deal text queued offline (sms-outbox.js) is stamped SENT when the outbox
  // actually sends it, and only if the deal has not moved on in the meantime.
  // The send can happen in another tab or on a page load before this file is
  // loaded (it comes with its view, via ScriptLoader), so the outbox keeps a
  // receipt and hands it over here through onSent() whenever this loads.
  const DEAL_SMS_SOURCE = 'deal-sms';
  function _applyDealSmsReceipt(d) {
    if (!d || typeof d.sourceRef !== 'string' || !d.sourceRef) return false;
    // Drained before init() ran: the board's deals are still in localStorage.
    if (!dealRooms.length) loadDealRooms();
    const deal = dealRooms.find(x => x.id === d.sourceRef);
    if (!deal || (deal.status && deal.status !== DEAL_STATUS.DRAFT)) return false;
    updateDeal(deal.id, { status: DEAL_STATUS.SENT, sentAt: new Date().toISOString(), sentVia: 'sms' });
    if (currentTab !== 'create') render();
    return true;
  }
  function _registerDealSmsReceipts() {
    const ob = window.NBDSmsOutbox;
    if (!ob || typeof ob.onSent !== 'function') return false;
    ob.onSent(DEAL_SMS_SOURCE, _applyDealSmsReceipt);
    return true;
  }
  if (!_registerDealSmsReceipts() && typeof window.addEventListener === 'function') {
    window.addEventListener('nbd:sms-outbox-ready', _registerDealSmsReceipts, { once: true });
  }

  // integrations/sms.a2pApproved as last reported by createDealAcceptToken.
  // false until the server says otherwise — a missing answer means phone.
  let _serverSmsOk = false;
  // Jo-tapped shares awaiting a fresh tap (Safari drops the share sheet's
  // user activation while the link is minted): dealId → message.
  const _phonePending = Object.create(null);

  // Send the deal link from Jo's own phone. SENT is stamped ONLY when the
  // share sheet resolved or Jo confirmed the Messages hand-off went out, and
  // only escalated from draft (a viewed deal never regresses), with
  // sentVia 'phone' → "shared from your phone".
  async function _shareDealFromPhone(dealId, deal, msg, shareUrl) {
    if (!window.NBDPhoneShare) {
      if (window.showToast) window.showToast('Sharing is still loading — try again', 'error');
      return;
    }
    // NBDPhoneShare asks the server "ok to text?" first (STOP / Do Not Text /
    // consent / hours — review R2-3-2) and logs the send on the lead.
    const res = await window.NBDPhoneShare.share(Object.assign({
      text: msg, phone: deal.customerPhone, title: 'Roof estimate',
      noRetry: !!_phonePending[dealId], source: 'deal_link',
    }, _dealTextWho(deal)));
    if (res.needsTap) {
      _phonePending[dealId] = msg;
      if (window.showToast) window.showToast('Link ready — tap 📱 Text again to send it from your phone', 'info');
      return;
    }
    delete _phonePending[dealId];
    if (!res.shared) return;
    const cur = _findDeal(dealId) || deal;
    updateDeal(dealId, Object.assign(
      { sentAt: new Date().toISOString(), sentVia: 'phone' },
      (!cur.status || cur.status === DEAL_STATUS.DRAFT) ? { status: DEAL_STATUS.SENT } : {}
    ));
    if (window.showToast) window.showToast('Shared from your phone ✓', 'success');
  }

  // Who a deal text is about, for the server check: the deal's lead, or (a
  // deal with no customer card) the number's own lists only.
  function _dealTextWho(deal) {
    return deal && deal.leadId ? { leadId: deal.leadId } : { recipient: 'number' };
  }

  async function sendViaSMS(dealId) {
    const deal = _findDeal(dealId);
    if (!deal || !deal.customerPhone) {
      if (window.showToast) window.showToast('No phone number for this customer', 'error');
      return;
    }
    // Ask "ok to text?" while the link is minted, so the share sheet still
    // has the tap when it opens.
    if (!_serverSmsOk && window.NBDPhoneShare && typeof window.NBDPhoneShare.precheck === 'function') {
      window.NBDPhoneShare.precheck(Object.assign({ phone: deal.customerPhone }, _dealTextWho(deal)));
    }
    // Second tap after Safari refused the first share: the link is already
    // minted and the message written — share it now, inside this tap.
    if (_phonePending[dealId]) {
      return _shareDealFromPhone(dealId, deal, _phonePending[dealId], '');
    }

    // Upload + mint a single-use accept link (/deal/<token>) the homeowner
    // can actually accept from — not the raw Storage URL.
    const term = await _askLastDay(deal);
    if (!term) return;
    const shareUrl = await getDealAcceptLink(deal, term.validThrough);

    if (shareUrl) {
      // Certification finding: outbound SMS/email named NBD while the linked
      // page was tenant-branded (dead fallback chain on dashboard). Use the
      // same resolver as the generated page.
      const brand = _dealBrand().name;
      const msg = `Hi ${deal.customerName || 'there'}! Here's your roof estimate from ${brand}. View your options, compare packages, and sign digitally: ${shareUrl}`
        // NBD's own texts are signed Joe's way (2026-12-29); another company's never carry it.
        + (_dealBrand().isPlatform ? ' Joe Deal / No Big Deal Home Solutions.' : '');
      // 2026-10-03: while the server's Twilio number is not A2P-registered
      // (integrations/sms.a2pApproved, default false) a server text is
      // "accepted" and never delivered — 0 of 23 in 45 days, all stamped
      // SENT. So the link goes from Jo's own phone (share sheet, or Messages
      // with the text written), and the deal is marked sent ONLY when he
      // actually sent it — labelled "shared from your phone".
      if (!_serverSmsOk || !(window.NBDComms && typeof window.NBDComms.sendSMS === 'function')) {
        return _shareDealFromPhone(dealId, deal, msg, shareUrl);
      }
      // A2P approved: the server number delivers, so the platform send is back.
      const result = await window.NBDComms.sendSMS({
        to: deal.customerPhone,
        message: msg,
        leadId: deal.leadId || null,
        source: DEAL_SMS_SOURCE,
        sourceRef: dealId,
      });
      // Offline: stored in the outbox, NOT sent. No SENT stamp (it feeds
      // close-rate analytics) until the outbox actually sends it — see
      // _applyDealSmsReceipt above. NBDComms already toasted.
      if (result && result.success && result.mode === 'queued') {
        return;
      }
      if (result && result.success) {
        updateDeal(dealId, { status: DEAL_STATUS.SENT, sentAt: new Date().toISOString(), sentVia: 'sms' });
        return;
      }
    } else {
      // Fallback: copy link
      if (window.showToast) window.showToast('Upload failed — preview the deal and share manually', 'warning');
    }
  }

  async function sendViaEmail(dealId) {
    const deal = _findDeal(dealId);
    if (!deal || !deal.customerEmail) {
      if (window.showToast) window.showToast('No email for this customer', 'error');
      return;
    }

    const term = await _askLastDay(deal);
    if (!term) return;
    const shareUrl = await getDealAcceptLink(deal, term.validThrough);

    // Fail CLOSED without a link, exactly like sendViaSMS and copyDealLink.
    // This used to send anyway with "View your options here: [Link will be
    // available shortly]" and then stamp the deal SENT (synced to Firestore,
    // counted in close-rate analytics): the homeowner got an estimate email
    // with no way to view or sign it. getDealAcceptLink has already toasted
    // why it failed; nothing is sent and the deal stays as it was.
    if (!shareUrl) {
      if (window.showToast) window.showToast('Could not create the accept link — preview the deal and share manually', 'warning');
      return;
    }

    // Certification finding: outbound SMS/email named NBD while the linked

    // page was tenant-branded (dead fallback chain on dashboard). Use the

    // same resolver as the generated page.

    const brand = _dealBrand().name;
    const subject = `Your Roof Estimate — ${brand}`;
    const body = `Hi ${deal.customerName || 'there'},\n\nThank you for giving us the opportunity to earn your business! I've put together your personalized roof estimate.\n\nView your options here: ${shareUrl}\n\nYou can compare packages${_dealBrand().isPlatform ? ', see financing options,' : ''} and digitally sign — all from your phone.\n\nBest,\n${deal.repName || ''}\n${brand}\n${deal.repPhone || ''}`;

    if (window.NBDComms && typeof window.NBDComms.sendEmail === 'function') {
      // The server only sends to an address on a customer record, so a deal
      // with no customer would be refused (422) and the rep would read
      // "Platform email failed". Say why, and go straight to the mail app.
      const noCustomer = !deal.leadId;
      if (noCustomer && window.showToast) window.showToast('This deal has no customer, so it cannot be sent from the app. Opening your mail app.', 'info');
      const result = await window.NBDComms.sendEmail({
        to: deal.customerEmail,
        subject: subject,
        body: body,
        leadId: deal.leadId || null,
        kind: 'proposal', // transactional: the estimate/accept link for this deal
        forceHandoff: noCustomer,
      });
      if (result && result.success) {
        updateDeal(dealId, { status: DEAL_STATUS.SENT, sentAt: new Date().toISOString(), sentVia: 'email' });
        return;
      }
    } else {
      window.open(`mailto:${deal.customerEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, '_self');
      updateDeal(dealId, { status: DEAL_STATUS.SENT, sentAt: new Date().toISOString(), sentVia: 'email' });
    }
  }

  // What the server's answer to "make a link" means to a rep (not the raw code).
  const LINK_ERRORS = {
    'permission-denied': 'You do not have permission to make a link for this estimate.',
    'not-found': 'The saved deal could not be found. Save the estimate and try again.',
    'unavailable': 'No connection, so the link was not made. Try again when you have signal.',
    'deadline-exceeded': 'No connection, so the link was not made. Try again when you have signal.',
    'resource-exhausted': 'Too many links in a short time. Wait a minute and try again.',
  };

  // What the last refusal of "make a link" told the rep, by deal: { retry, text }.
  // retry is false when asking again cannot change the answer (the deal is accepted,
  // the estimate is a teammate's, no permission); the builder keeps those words on its line.
  const _linkRefusal = {};
  function linkRefusal(dealId) { return _linkRefusal[String(dealId)] || null; }

  // The add-ons a new link really carries, for Kitchen-Table Presentation
  // (layouts/present-logic.js, 2026-12-27): the rep can change deal.choices
  // later and the link does not follow. `report` is the server's; it says how
  // many it kept, not which, so when it dropped any, none are listed.
  function addOnsOnLink(deal, acceptUrl, report) {
    const sent = (deal.choices && Array.isArray(deal.choices.addOns)) ? deal.choices.addOns : [];
    const all = !!report && !report.blocked && Number(report.addOns) === sent.length;
    return { acceptUrl, items: all ? sent.map(a => ({ name: String((a && a.name) || ''), cents: Math.round(Number(a && a.cents)) || 0 })) : [] };
  }

  // How long the quote and its link are good for (send-term.js), asked before a
  // link goes out. → { validThrough } or null when the rep backed out or the
  // quote could not be read. No quote on the deal: the Sales Links setting.
  async function _askLastDay(deal, send) {
    try {
      if (!window.NBDSendTerm && window.ScriptLoader) {
        await window.ScriptLoader.load('js/send-term.js?v=1');
        if (!window.NBDSendTerm) throw new Error('send-term.js did not load');
      }
      if (!window.NBDSendTerm) return { validThrough: '' };
      return await window.NBDSendTerm.askForEstimate(deal.estimateId, { days: _dealLinkDays(), send: send });
    } catch (e) {
      console.warn('[close-board] quote date read failed:', e && (e.code || e.name));
      if (window.showToast) window.showToast('Could not read the quote, so no link was made. Check your connection and try again.', 'error');
      return null;
    }
  }

  // Build the first-party ACCEPT link for a deal: upload the interactive HTML
  // to Storage, then mint a single-use token via createDealAcceptToken. The
  // homeowner opens /deal/<token> (served same-origin by getDealRoom) and can
  // actually ACCEPT — submitDealAcceptance records tier + signature + date and
  // notifies the rep. Returns the /deal/<token> URL, or null on failure.
  // lastDay: the last day the rep picked for the quote and this link, or '' for the quote's own.
  async function getDealAcceptLink(deal, lastDay) {
    if (deal && deal.id != null) delete _linkRefusal[String(deal.id)];
    if (!window._user) {
      if (window.showToast) window.showToast('Sign in required to create a share link', 'error');
      return null;
    }
    // The link is only worth making when the server can read the deal AND its
    // page; both used to be fire-and-forget, so a rep with no signal got a
    // link whose page was empty (2026-12-10). Each failure says which step.
    let synced = false;
    try { synced = await syncDealToFirestore(deal); } catch (_) {}
    if (!synced) {
      if (window.showToast) window.showToast('The deal could not be saved, so no link was made. Check your connection and try again.', 'error');
      return null;
    }
    const html = _dealHtmlOrToast(deal);
    if (html == null) return null;
    if (!(await uploadDealPage(deal, html))) { // → deal_rooms/<uid>/<dealId>.html
      if (window.showToast) window.showToast('The estimate page did not upload, so no link was made. Check your connection and try again.', 'error');
      return null;
    }
    // Load the Functions SDK ourselves when no other feature has yet. This
    // used to bail with "Sign in required" whenever window._functions /
    // _httpsCallable were unset — and nothing sets them at dashboard boot
    // (only lazily, from unrelated features), so in a fresh session Text,
    // Email and Copy all failed for a signed-in rep. Same lazy pattern as
    // session-revoke.js getCallable(), INCLUDING the emulator connect: a local
    // emulator run that skipped it would mint tokens against PRODUCTION.
    if (!window._httpsCallable || !window._functions) {
      try {
        const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
        window._functions = window._functions || mod.getFunctions();
        try {
          const emu = await import('./nbd-emulator-connect.js');
          await emu.connectEmulatorsIfLocal({ functions: window._functions }); // no-op in prod
        } catch (_) { /* prod path: module absent or already connected */ }
        window._httpsCallable = window._httpsCallable || mod.httpsCallable;
      } catch (e) {
        console.error('Functions SDK load failed:', e);
        if (window.showToast) window.showToast('Could not load the link service — try again', 'error');
        return null;
      }
    }
    try {
      const fn = window._httpsCallable(window._functions, 'createDealAcceptToken');
      const ask = lastDay ? { dealId: deal.id, validThrough: lastDay } : { dealId: deal.id };
      const res = window.NBDSendTerm ? await window.NBDSendTerm.sending(fn, ask) : await fn(ask);
      const acceptUrl = res && res.data && res.data.acceptUrl;
      // integrations/sms.a2pApproved, read server-side (default false).
      _serverSmsOk = !!(res && res.data && res.data.a2pApproved === true);
      // The server says when the add-ons could not go on this link.
      const blocked = res && res.data && res.data.choices && res.data.choices.blocked;
      if (blocked && window.showToast) _loadChoices().catch(() => null).then((C) => window.showToast('The link is ready without add-ons. ' + ((C && C.why(blocked)) || ''), 'warning'));
      if (acceptUrl) {
        deal.acceptUrl = acceptUrl;
        deal.linkedAddOns = addOnsOnLink(deal, acceptUrl, res.data.choices);
        // This link's own last day, so the board and the page name the same one.
        const until = Number(res.data.expiresAt);
        if (until > 0) {
          deal.expiresAt = new Date(until).toISOString();
          if (deal.status === DEAL_STATUS.EXPIRED) deal.status = DEAL_STATUS.SENT;
          syncDealToFirestore(deal);
        }
        saveDealRooms();
      }
      return acceptUrl || null;
    } catch (e) {
      console.error('createDealAcceptToken failed:', e);
      // An accepted deal gets no new link (deal-acceptance.js DONE_STATUSES) —
      // say so, rather than "try again", which never succeeds. Every other
      // answer names its own cause (SDK codes arrive as "functions/<code>").
      const code = String((e && e.code) || '').replace(/^functions\//, '');
      const done = code === 'failed-precondition';
      const said = LINK_ERRORS[code] || 'The link could not be made. Try again.';
      const text = done ? (e.message || 'This deal is already accepted.') : said;
      _linkRefusal[String(deal.id)] = { retry: !(done || code === 'permission-denied'), text: text };
      if (window.showToast) window.showToast(text, done ? 'info' : 'error');
      return null;
    }
  }

  async function copyDealLink(dealId) {
    const deal = _findDeal(dealId);
    if (!deal) return;
    const term = await _askLastDay(deal, 'Make the link');
    if (!term) return;
    if (window.showToast) window.showToast('Creating accept link…', 'info');
    const url = await getDealAcceptLink(deal, term.validThrough);
    if (!url) return; // getDealAcceptLink already surfaced the failure
    // Mark the first share as Sent so Analytics counts a copied link like
    // SMS/email do (sentAt is the close-rate denominator). Escalate status only
    // from draft so a viewed/accepted deal is never regressed to 'sent'.
    if (!deal.sentAt) {
      updateDeal(dealId, Object.assign(
        { sentAt: new Date().toISOString(), sentVia: 'link' },
        deal.status === DEAL_STATUS.DRAFT ? { status: DEAL_STATUS.SENT } : {}
      ));
    }
    // Success only when the link really reached the clipboard; otherwise show
    // the link itself so the rep can still send it (review R4-7-10).
    const copied = await _copyText(url);
    if (window.showToast) {
      window.showToast(copied ? 'Accept link copied!' : 'Couldn\'t copy — accept link: ' + url, copied ? 'success' : 'info');
    }
  }

  // true only when the text really reached the clipboard: the async API, then
  // the legacy execCommand copy (portal-link-helpers.js copyForLead's layers).
  // A missing navigator.clipboard is not a copy.
  async function _copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try { await navigator.clipboard.writeText(text); return true; } catch (_) { /* fall through */ }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (_) { return false; }
  }

  // ============================================================================
  // UI RENDERING
  // ============================================================================

  function setTab(tab) {
    currentTab = tab;
    render();
  }

  function render() {
    const container = document.getElementById('view-closeboard');
    if (!container) return;
    const scroll = container.querySelector('.view-scroll') || container;
    _dealRoomsForCurrentUser();

    // Lapse past-expiry, non-closed deals to 'expired' so the Active list/count
    // stop carrying them forever — nothing else transitions them (no server
    // cron). Display-only and idempotent on every paint.
    const _now = Date.now();
    dealRooms.forEach(d => {
      if (d && d.expiresAt && new Date(d.expiresAt).getTime() < _now &&
          ![DEAL_STATUS.ACCEPTED, DEAL_STATUS.SIGNED, DEAL_STATUS.SCHEDULED, DEAL_STATUS.EXPIRED].includes(d.status)) {
        d.status = DEAL_STATUS.EXPIRED;
      }
    });

    const tabBtn = (id, label, icon) => {
      const active = currentTab === id;
      return `<button data-cb-action="setTab" data-cb-id="${id}" style="padding:8px 16px;border:none;border-radius:8px;background:${active ? 'var(--orange,#BD5728)' : 'var(--s2,#1e2028)'};color:${active ? '#fff' : 'var(--m,#8b8e96)'};font-size:12px;font-weight:${active ? '700' : '500'};font-family:'Barlow Condensed',sans-serif;cursor:pointer;letter-spacing:.03em;transition:all .15s;">${icon} ${label}</button>`;
    };

    // The Active tab LISTS every non-expired deal (closed ones stay visible),
    // but the Active Deals stat counts only OPEN ones — an accepted deal is in
    // Signed / Closed Value, and Rep OS already counted it that way.
    const active = dealRooms.filter(d => d.status !== DEAL_STATUS.EXPIRED);
    const openCount = active.filter(d => !_isClosedDeal(d)).length;
    // A remote homeowner acceptance lands as status 'accepted' (deal-acceptance.js);
    // count it as closed alongside signed/scheduled so Closed Value actually moves.
    const signed = dealRooms.filter(d => d.status === DEAL_STATUS.ACCEPTED || d.status === DEAL_STATUS.SIGNED || d.status === DEAL_STATUS.SCHEDULED);
    const totalValue = signed.reduce((s, d) => s + dealValue(d), 0);

    let html = `
      <div class="cbr-pad-top">
        <div class="cbr-head">
          <div>
            <div class="cbr-title">📋 CLOSE BOARD</div>
            <div class="cbr-m12-mt2">Shareable deal rooms — one link to close</div>
          </div>
          <button data-cb-action="createNew" class="cbr-btn-new">
            + NEW DEAL
          </button>
        </div>

        <!-- Stats -->
        <div class="cb-stats-row cbr-scroll-row">
          <div class="ui-stat">
            <div class="cbr-v22-blue">${openCount}</div>
            <div class="cbr-label">Active Deals</div>
          </div>
          <div class="ui-stat">
            <div class="cbr-v22-orange">${dealRooms.filter(wasViewed).length}</div>
            <div class="cbr-label">Viewed</div>
          </div>
          <div class="ui-stat">
            <div class="cbr-v22-green">${signed.length}</div>
            <div class="cbr-label">Signed</div>
          </div>
          <div class="ui-stat">
            <div class="cbr-v22-green">${fmtCurrency(totalValue)}</div>
            <div class="cbr-label">Closed Value</div>
          </div>
        </div>

        <!-- Tabs -->
        <div class="cbr-row6-mb">
          ${tabBtn('active', 'Active Deals', '📋')}
          ${tabBtn('create', 'New Deal', '➕')}
          ${tabBtn('analytics', 'Analytics', '📊')}
        </div>
      </div>

      <div class="cbr-pad-body">
    `;

    if (currentTab === 'active') {
      html += renderActiveDeals();
    } else if (currentTab === 'create') {
      html += renderCreateForm();
    } else if (currentTab === 'analytics') {
      html += renderAnalytics();
    }

    html += '</div>';
    scroll.innerHTML = html;

    // NEW-C2: bind the New-Deal insurance toggle on every paint. render()
    // replaces innerHTML, so #cb-insurance is a fresh node each time — binding
    // here attaches exactly one listener (no accumulation) and survives tab
    // round-trips, unlike the one-shot setTimeout bind in init() which fired
    // before the create form existed on the default 'active' tab.
    const insToggle = scroll.querySelector('#cb-insurance');
    if (insToggle) {
      insToggle.addEventListener('change', () => {
        const fields = scroll.querySelector('#cb-ins-fields');
        if (fields) fields.style.display = insToggle.checked ? 'block' : 'none';
      });
    }

    // Delegated click handler — replaces previously-inline onclick handlers
    // that were silently no-op'd by prod CSP `script-src-attr 'none'`. The
    // CSP blocks inline event-handler attributes even when injected via
    // innerHTML, so the buttons rendered above need a property-based
    // handler attached to the container.
    scroll.onclick = function (ev) {
      const target = ev.target.closest('[data-cb-action]');
      if (!target) return;
      const action = target.dataset.cbAction;
      const id = target.dataset.cbId;
      const fn = window.CloseBoard && window.CloseBoard[action];
      if (typeof fn === 'function') {
        try { id ? fn(id) : fn(); }
        catch (e) { console.error('[close-board] dispatch failed for ' + action + ':', e); }
      } else {
        console.warn('[close-board] unknown action:', action);
      }
    };
  }

  // "shared from your phone" is the honest label for a link Jo sent himself
  // (2026-10-03) — the CRM saw him tap share, not a delivery receipt.
  function sentViaLabel(via) {
    return via === 'phone' ? '📤 shared from your phone' : '📤 via ' + via;
  }

  function renderActiveDeals() {
    if (dealRooms.length === 0) {
      return `
        <div class="cbr-empty">
          <div class="cbr-empty-icon">📋</div>
          <div class="cbr-name">No Deal Rooms Yet</div>
          <div class="cbr-m12-mt4">Create a deal from any estimate to generate a shareable link.</div>
        </div>
      `;
    }

    return dealRooms.map(d => `
      <div class="cbr-card cbr-card-mb">
        <div class="cbr-between-top">
          <div class="cbr-flex1">
            <div class="cbr-h14">${esc(d.customerName) || 'Unnamed'}</div>
            <div class="cbr-m11-mt2">${esc(d.address) || 'No address'}</div>
            <div class="cbr-actions">
              <span style="font-size:10px;padding:2px 8px;border-radius:10px;background:${STATUS_COLORS[d.status] || 'var(--m)'}20;color:${STATUS_COLORS[d.status] || 'var(--m)'};font-weight:600;text-transform:uppercase;">${esc(d.status)}</span>
              <span class="cbr-pill cbr-pill-t">${fmtCurrency(dealValue(d))}</span>
              ${wasViewed(d) ? `<span class="cbr-pill cbr-pill-m" title="${esc(viewTitle(d))}">${esc(viewBadge(d))}</span>` : ''}
              ${d.sentVia ? `<span class="cbr-pill cbr-pill-m">${esc(sentViaLabel(d.sentVia))}</span>` : ''}
            </div>
          </div>
          <div class="cbr-col4">
            <button data-cb-action="preview" data-cb-id="${esc(d.id)}" class="cbr-act cbr-act-blue">👁 Preview</button>
            ${_isClosedDeal(d) ? '' : `<button data-cb-action="sendSMS" data-cb-id="${esc(d.id)}" class="cbr-act cbr-act-green">📱 Text</button>
            <button data-cb-action="sendEmail" data-cb-id="${esc(d.id)}" class="cbr-act cbr-act-orange">📧 Email</button>
            <button data-cb-action="copyLink" data-cb-id="${esc(d.id)}" class="cbr-act cbr-act-plain">🔗 Copy</button>
            <button data-cb-action="choices" data-cb-id="${esc(d.id)}" class="cbr-act cbr-act-plain">🎨 Add-ons & color</button>`}
            ${_isClosedDeal(d)
              ? `<span title="A signed deal is kept on record" class="cbr-act cbr-act-static">🔒 On record</span>`
              : `<button data-cb-action="remove" data-cb-id="${esc(d.id)}" class="cbr-act cbr-act-ghost">🗑 Delete</button>`}
          </div>
        </div>
        <div class="cbr-m10-mt8">Created ${timeAgo(d.createdAt)}${_isClosedDeal(d) ? '' : ' · Expires ' + fmtDate(d.expiresAt)}${d.scheduledInstallDate ? ' · 🔨 ' + (d.status === DEAL_STATUS.SCHEDULED ? 'Install ' : 'Asked for ') + esc(fmtDate(d.scheduledInstallDate)) : ''}</div>
        ${_pickedLine(d) ? `<div class="cbr-m12-mt4">${esc(_pickedLine(d))}</div>` : ''}
      </div>
    `).join('');
  }

  // What the homeowner picked online, on a signed deal.
  function _pickedLine(d) {
    const a = Array.isArray(d && d.acceptedAddOns) ? d.acceptedAddOns : [];
    return [a.length ? 'Add-ons: ' + a.map((x) => x.name).join(', ') : '', d && d.acceptedColor ? 'Color: ' + d.acceptedColor : ''].filter(Boolean).join(' · ');
  }
  // The add-ons & color sheet, fetched on the first tap. The two upgrade files
  // are the estimates bundle's; the loader runs each file once.
  let _choicesLoad = null;
  function _loadChoices() {
    if (window.NBDDealChoices) return Promise.resolve(window.NBDDealChoices);
    if (!window.ScriptLoader) return Promise.reject(new Error('no loader'));
    if (!_choicesLoad) {
      _choicesLoad = Promise.all(['css/deal-choices.css?v=1', 'js/upgrade-library.js?v=3', 'js/upgrade-pricing.js?v=3', 'js/shingle-colors.js?v=1', 'js/deal-choices.js?v=1']
        .map((f) => window.ScriptLoader.load(f))).then(() => window.NBDDealChoices);
      _choicesLoad.catch(() => { _choicesLoad = null; });
    }
    return _choicesLoad;
  }
  async function editChoices(dealId) {
    const C = await _loadChoices().catch(() => null);
    if (!C) { if (window.showToast) window.showToast('Add-ons did not load. Check your connection and tap again.', 'error'); return; }
    const deal = _findDeal(dealId);
    if (!deal || _isClosedDeal(deal)) return;
    C.open(deal, (choices) => {
      const had = !!deal.acceptUrl;
      updateDeal(dealId, { choices });
      if (window.showToast) window.showToast(had ? 'Saved. Send the link again so the customer sees the change.' : 'Saved. The customer sees it on the link you send.', 'success');
    });
  }

  // The rep's last packet choice (userSettings/{uid}.dealPacket via deal-packet.js).
  function _rememberedPacket() {
    const DP = window.NBDDealPacket;
    return DP && typeof DP.current === 'function' ? DP.current() : 'full';
  }

  function renderCreateForm() {
    return `
      <div class="cbr-card cbr-card-16">
        <div class="cbr-h14-mb">Create New Deal Room</div>

        <div class="cbr-mb10">
          <label class="ui-caps-label">Customer Name</label>
          <input class="ui-field-md" id="cb-name" type="text" placeholder="John Smith">
        </div>
        <div class="cbr-row8-mb">
          <div class="cbr-flex1">
            <label class="ui-caps-label">Phone</label>
            <input class="ui-field-md" id="cb-phone" type="tel" placeholder="(555) 123-4567">
          </div>
          <div class="cbr-flex1">
            <label class="ui-caps-label">Email</label>
            <input class="ui-field-md" id="cb-email" type="email" placeholder="john@email.com">
          </div>
        </div>
        <div class="cbr-mb10">
          <label class="ui-caps-label">Address</label>
          <input class="ui-field-md" id="cb-addr" type="text" placeholder="123 Main St, Cincinnati, OH">
        </div>

        <div class="cbr-h12">Pricing Tiers</div>
        <div class="cbr-wrap8">
          ${dealTiers().map(t => `
          <div class="cbr-third">
            <label class="cbr-m10">${esc(tierDisplayLabel(t))} ($)</label>
            <input class="ui-field-xs" id="cb-${t}" type="number" inputmode="decimal" placeholder="${({ economy: '6500', good: '8000', better: '11000', best: '15000', beyond: '17500' })[t] || ''}">
          </div>`).join('')}
        </div>

        <div class="cbr-mb10">
          <label class="cbr-check-row">
            <input id="cb-insurance" type="checkbox" class="cbr-accent">
            <span class="cbr-t12">Insurance claim</span>
          </label>
        </div>
        <div id="cb-ins-fields" style="display:none;margin-bottom:10px;">
          <div class="cbr-row8">
            <input id="cb-carrier" type="text" placeholder="Insurance carrier" class="cbr-input cbr-input-grow">
            <input id="cb-deductible" type="number" placeholder="Deductible $" class="cbr-input cbr-input-120">
          </div>
        </div>

        <div class="cbr-mb10" role="radiogroup" aria-label="What the homeowner gets">
          <div class="cbr-h12">What to send</div>
          ${['full', 'paperwork'].map(p => `
          <label class="cbr-check-row">
            <input type="radio" name="cb-packet" id="cb-packet-${p}" value="${p}" class="cbr-accent"${_rememberedPacket() === p ? ' checked' : ''}>
            <span class="cbr-t12">${p === 'full' ? 'Full packet — estimate, photos, scope, warranty, reviews' : 'Paperwork only — estimate, terms, signature (no photos)'}</span>
          </label>`).join('')}
        </div>

        <button data-cb-action="submitCreate" class="cbr-btn-create">
          CREATE DEAL ROOM
        </button>
      </div>
    `;
  }

  function renderAnalytics() {
    const total = dealRooms.length;
    const sent = dealRooms.filter(d => d.sentAt).length;
    const viewed = dealRooms.filter(wasViewed).length;
    const signed = dealRooms.filter(d => d.status === DEAL_STATUS.ACCEPTED || d.status === DEAL_STATUS.SIGNED || d.status === DEAL_STATUS.SCHEDULED).length;
    const closeRate = sent > 0 ? Math.round(signed / sent * 100) : 0;

    return `
      <div class="cbr-mt4">
        <div class="cbr-g2">
          <div class="ui-stat-box">
            <div class="cbr-big">${total}</div>
            <div class="cbr-label-tight">Total Deals</div>
          </div>
          <div class="ui-stat-box">
            <div class="cbr-big cbr-c-blue">${sent}</div>
            <div class="cbr-label-tight">Sent</div>
          </div>
          <div class="ui-stat-box">
            <div class="cbr-big cbr-c-amber">${viewed}</div>
            <div class="cbr-label-tight">Viewed</div>
          </div>
          <div class="ui-stat-box">
            <div class="cbr-big cbr-c-green">${closeRate}%</div>
            <div class="cbr-label-tight">Close Rate</div>
          </div>
        </div>

        <div class="cbr-caps11">Conversion Funnel</div>
        <div class="cbr-card">
          ${['Created → Sent', 'Sent → Viewed', 'Viewed → Signed'].map((label, i) => {
            const vals = [
              [total, sent],
              [sent, viewed],
              [viewed, signed]
            ][i];
            const pct = vals[0] > 0 ? Math.round(vals[1] / vals[0] * 100) : 0;
            return `
              <div class="cbr-mb10">
                <div class="cbr-kv">
                  <span>${label}</span>
                  <span class="cbr-b">${pct}% (${vals[1]}/${vals[0]})</span>
                </div>
                <div class="cbr-bar">
                  <div style="height:100%;width:${pct}%;background:var(--orange);border-radius:3px;transition:width .3s;"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  // ============================================================================
  // FORM HANDLERS
  // ============================================================================

  function submitCreateForm() {
    const name = document.getElementById('cb-name')?.value?.trim();
    const phone = document.getElementById('cb-phone')?.value?.trim();
    const email = document.getElementById('cb-email')?.value?.trim();
    const addr = document.getElementById('cb-addr')?.value?.trim();
    const tierPrice = {};
    dealTiers().forEach(t => { tierPrice[t] = parseFloat(document.getElementById('cb-' + t)?.value) || 0; });
    const isInsurance = document.getElementById('cb-insurance')?.checked;
    const carrier = document.getElementById('cb-carrier')?.value?.trim();
    const deductible = parseFloat(document.getElementById('cb-deductible')?.value) || 0;

    if (!name) {
      if (window.showToast) window.showToast('Customer name is required', 'error');
      return;
    }
    if (!dealTiers().some(t => tierPrice[t] > 0)) {
      if (window.showToast) window.showToast('Enter at least one tier price', 'error');
      return;
    }

    const packet = document.getElementById('cb-packet-paperwork')?.checked ? 'paperwork' : 'full';
    if (window.NBDDealPacket && typeof window.NBDDealPacket.remember === 'function') window.NBDDealPacket.remember(packet);

    const deal = createDealRoom({
      customerName: name,
      customerPhone: phone,
      customerEmail: email,
      address: addr,
      packet,
      tiers: blankTiers(t => tierPrice[t]),
      insuranceClaim: isInsurance,
      insuranceCarrier: carrier,
      deductible
    });

    if (window.showToast) window.showToast('Deal room created for ' + name, 'success');
    currentTab = 'active';
    render();
  }

  // ============================================================================
  // INIT & PUBLIC API
  // ============================================================================

  let _awaitingUser = false;
  let _awaitTimer = null;
  // Cancel a live waitForUser chain. _awaitingUser alone is not enough: it is
  // only cleared INSIDE the poll, so a re-entrant init() that finds a user and
  // takes the fast path below would leave the 250ms chain running, and its next
  // tick would hydrate a second time — a duplicate Firestore read plus a second
  // repaint. init() is re-entrant in practice: goTo('closeboard') calls it on
  // every navigation to the board.
  function _stopAwaitingUser() {
    _awaitingUser = false;
    if (_awaitTimer !== null) { clearTimeout(_awaitTimer); _awaitTimer = null; }
  }
  function init() {
    loadDealRooms();
    render();
    // Pull server state so remote homeowner acceptances + deals from another
    // device appear and reflect their real status. Async; re-renders on return.
    if (_currentUid()) { _stopAwaitingUser(); hydrateFromFirestore(); return; }
    // dashboard.html#closeboard runs init() from DOMContentLoaded, which can
    // beat the auth callback that publishes window._user. Until it does there
    // is no account key to read, so the board is empty; wait for the user
    // (as D2D does), then load, paint and hydrate.
    if (_awaitingUser) return;
    _awaitingUser = true;
    let tries = 0;
    (function waitForUser() {
      if (_currentUid()) {
        // Via the helper so the (already-fired) timer handle is nulled too,
        // leaving no stale id behind for a later _stopAwaitingUser() to clear.
        _stopAwaitingUser();
        _dealRoomsForCurrentUser();
        // Same guard hydrateFromFirestore() uses: never repaint over a rep
        // who is mid-way through the New Deal form. render() rebuilds the
        // scroll container's innerHTML, and renderCreateForm() emits fresh
        // inputs with no value attribute, so an unconditional repaint here
        // silently blanked every field they had typed — no toast, no warning.
        // This poll is exactly when it happens: init() runs from
        // DOMContentLoaded before auth publishes window._user, so the rep can
        // reach "+ NEW DEAL" and start typing while the 250ms chain is still
        // waiting. hydrateFromFirestore() below re-renders on its own once
        // the data lands, under the same guard.
        if (currentTab !== 'create') render();
        hydrateFromFirestore();
        return;
      }
      if (++tries >= 120) { _stopAwaitingUser(); return; }
      _awaitTimer = setTimeout(waitForUser, 250);
    })();
    // Insurance toggle is bound inside render() (it reattaches on every paint,
    // surviving tab switches); the old one-shot setTimeout bind here fired
    // before the create form existed on the default 'active' tab and is removed.
  }

  function createNew() {
    currentTab = 'create';
    render();
  }

  // The estimate builder's "Send to homeowner" shares the accept link from the
  // phone's own share sheet / Messages / Mail (nothing sends from the server).
  // Stamp the first share like copyDealLink does: sentAt is the close-rate
  // denominator, and only a draft is escalated to Sent.
  function markShared(dealId, via) {
    const deal = _findDeal(dealId);
    if (!deal) return null;
    if (deal.sentAt) return deal;
    return updateDeal(dealId, Object.assign(
      { sentAt: new Date().toISOString(), sentVia: via || 'link' },
      deal.status === DEAL_STATUS.DRAFT ? { status: DEAL_STATUS.SENT } : {}
    ));
  }

  window.CloseBoard = {
    init,
    render,
    setTab,
    createNew,
    createFromEstimate,
    findOpenDealForEstimate,
    homeownerCards,
    brandContact: _brandContact,
    // Upload the page + mint the single-use /deal/<token> accept link (null on
    // failure; the reason is already toasted).
    getAcceptLink: getDealAcceptLink,
    addOnsOnLink,
    linkRefusal: linkRefusal,
    markShared,
    submitCreate: submitCreateForm,
    preview: openDealPreview,
    sendSMS: sendViaSMS,
    sendEmail: sendViaEmail,
    copyLink: copyDealLink,
    choices: editChoices,
    remove: confirmDeleteDeal,
    updateDeal,
    deleteDeal,
    getDeals: () => _dealRoomsForCurrentUser(),
    generatePageHTML: generateDealPageHTML
  };

})();
