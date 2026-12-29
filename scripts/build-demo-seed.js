#!/usr/bin/env node
/*
 * build-demo-seed.js — writes docs/pro/demo-sdk/sample-company.json, the seed
 * for the browser-only sample account (Pro demo phase 2, wave 1, 2026-10-06).
 *
 * The company, owner, story customer, carrier, roof and tier prices come from
 * the SAME `SAMPLE` object the guided story uses (docs/pro/js/sandbox-story.js),
 * read straight out of that file, so the story and the account never disagree.
 * Everything else here is invented: names, street names (Sample / Example /
 * Placeholder streets), 555-01xx phone numbers, @example.com emails.
 *
 * Retail prices only. No cost, margin or contractor fields — the seed ships
 * under docs/, so tests/catalog-cost-privacy.test.js applies to it.
 * Kentucky insurance jobs carry no deposit or "due at signing" amount.
 *
 * Dates are RELATIVE ({"__ts": {"days": -3}} etc.) and resolved in the browser
 * by docs/pro/demo-sdk/_store.js, so "today", "overdue" and "this week" always
 * look current.
 *
 * Wave 1 seeds what the dashboard and customer card read: the company, the
 * owner, a subscription, ~25 leads across the pipeline, tasks, notes and
 * estimates. Wave 2 adds the brand, business rules, line items and photos.
 * Wave 3 adds the door-knocking map and Storm Center (knocks on the houses of
 * docs/pro/demo-sdk/basemap.js's invented neighbourhood, the story's hail
 * swath as a territory + Storm Center zone, sample storm reports and one
 * sample alert, all under "offline") and the Agent inbox (bot drafts).
 * Wave 4 adds invoices and payments (deposits from the REAL deposit-rule.js,
 * Kentucky insurance jobs held by the REAL ky-insurance-law.js), a sample
 * Stripe payout account (test mode, so pay links are minted by the sample
 * account's canned answer and say they are samples), the subcontractor
 * roster, material orders and the production fields the job card's
 * production strip reads.
 *
 *   node scripts/build-demo-seed.js          write the file
 *   node scripts/build-demo-seed.js --check  exit 1 if the file is stale
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const STORY = path.join(ROOT, 'docs', 'pro', 'js', 'sandbox-story.js');
const OUT = path.join(ROOT, 'docs', 'pro', 'demo-sdk', 'sample-company.json');
const SEED_VERSION = 11; // 2 = wave 2 (brand, business rules, line items, photos); 3 = wave 3 (D2D, storm, Agent inbox); 4 = wave 4 (invoices, payments, production); 5 = tool pages (AI Usage); 6 = Success Tracker sample week; 7 = the Home game card on, with an avatar; 8 = the owner's Roof Rep row (character wave 22); 9 = sample estimates in the builders' field shape (addr, sq, roofType, tierName, sentAt, signedAt); 10 = two leads called this morning (lastContactedAt), one with no follow-up (NBD OS Shutdown); 11 = the team's leaderboard rows (NBD OS P2 Team: the owner's Team widget, the Leaderboard page)
const DEPOSIT_RULE = path.join(ROOT, 'docs', 'pro', 'js', 'deposit-rule.js');
const KY_LAW = path.join(ROOT, 'docs', 'pro', 'js', 'ky-insurance-law.js');
const BASEMAP = path.join(ROOT, 'docs', 'pro', 'demo-sdk', 'basemap.js');
const UID = 'demo-owner';

function readSample() {
  const src = fs.readFileSync(STORY, 'utf8');
  const m = /var SAMPLE = (\{[\s\S]*?\n {2}\});/.exec(src);
  if (!m) throw new Error('build-demo-seed: could not find `var SAMPLE = {...};` in sandbox-story.js');
  return vm.runInNewContext('(' + m[1] + ')', Object.create(null), { timeout: 1000 });
}

const ts = (days, hour) => ({ __ts: { days, hour: hour == null ? 10 : hour } });
const date = (days) => ({ __date: { days } });
const digits = (p) => String(p).replace(/\D/g, '').replace(/^1/, '').slice(-10);

function build() {
  const S = readSample();
  const owner = 'Sam Sample';
  const [storyStreet] = [S.street];
  const cityParts = /^(.*), ([A-Z]{2}) (\d{5})$/.exec(S.cityLine);
  const preferred = S.tiers.find((t) => t.key === 'better') || S.tiers[1];

  // [first, last, street, city, state, zip, stage, jobType, damage, source, carrier, jobValue$, createdDaysAgo, followUpDays|null, lat, lng, note]
  const ROWS = [
    ['Jordan', 'Avery', storyStreet, cityParts[1], cityParts[2], cityParts[3], 'estimate_submitted', 'insurance', 'Roof - Hail', 'door_knock', S.carrier, preferred.priceCents / 100, 9, 1, 39.0751, -84.4466,
      `Door knock in ${S.zone} after the storm. ${S.squares} squares, ${S.pitch} pitch. Hail bruising on the north and west slopes. Three options sent; homeowner deciding before the carrier decision date.`],
    ['Maya', 'Brooks', '37 Example Hollow Ln', 'Florence', 'KY', '41042', 'new', 'insurance', 'Roof - Hail', 'storm_alert', 'Sample Mutual Insurance', 0, 1, 0, 38.9989, -84.6266, 'Storm alert lead. Wants someone to look before calling the carrier.'],
    ['Devon', 'Price', '905 Placeholder Pike', 'Mason', 'OH', '45040', 'new', 'cash', 'Roof - Age', 'website', '', 0, 0, null, 39.3601, -84.3099, 'Website form: 22-year-old roof, a few shingles in the yard after the wind.'],
    ['Rita', 'Okafor', '12 Sample Orchard Dr', 'Union', 'KY', '41091', 'new', 'insurance', 'Roof - Wind', 'door_knock', 'Example Home & Auto', 0, 2, -1, 38.9459, -84.6805, 'Missing ridge caps on the back. Not home on the first knock; left a door hanger.'],
    ['Glen', 'Hartley', '480 Example Meadow Rd', 'Loveland', 'OH', '45140', 'contacted', 'cash', 'Gutters', 'referral', '', 0, 6, 2, 39.2689, -84.2638, 'Referred by a past sample customer. Gutters pulling away on the front.'],
    ['Priya', 'Nair', '2210 Placeholder Ave', 'Fort Mitchell', 'KY', '41017', 'contacted', 'insurance', 'Roof - Hail', 'storm_alert', 'Sample Mutual Insurance', 0, 5, 0, 39.0595, -84.5474, 'Called back after the storm alert text. Inspection to book this week.'],
    ['Owen', 'Castillo', '66 Sample Creek Ct', 'Milford', 'OH', '45150', 'inspected', 'insurance', 'Roof - Hail', 'door_knock', 'Example Home & Auto', 15800, 12, 1, 39.1753, -84.2944, 'Inspection done: hail on all slopes, two cracked vent boots. Photo report sent.'],
    ['Hannah', 'Wolfe', '318 Example Ridge Way', 'Independence', 'KY', '41051', 'inspected', 'cash', 'Roof - Age', 'website', '', 13900, 10, 3, 38.9431, -84.5441, 'Original 3-tab, curling. Wants Preferred pricing and a start date before winter.'],
    ['Marcus', 'Feld', '1501 Placeholder Rd', 'Batavia', 'OH', '45103', 'claim_filed', 'insurance', 'Roof - Hail', 'door_knock', 'Sample Mutual Insurance', 18900, 18, 2, 39.0770, -84.1769, 'Claim filed. Waiting on the adjuster to call with a date.'],
    ['Lena', 'Ortiz', '77 Sample Bluff Rd', 'Covington', 'KY', '41011', 'adjuster_meeting_scheduled', 'insurance', 'Roof - Wind', 'referral', 'Example Home & Auto', 16400, 16, 4, 39.0837, -84.5086, 'Adjuster meeting set. Bring the photo report and the ladder.'],
    ['Theo', 'Barnes', '940 Example Point Dr', 'West Chester', 'OH', '45069', 'scope_received', 'insurance', 'Roof - Hail', 'storm_alert', 'Sample Mutual Insurance', 21300, 24, 1, 39.3328, -84.4083, 'Scope in. Two line items missing (starter, drip edge): supplement to write.'],
    ['Nadia', 'Kerr', '25 Placeholder Ln', 'Erlanger', 'KY', '41018', 'supplement_requested', 'insurance', 'Roof - Hail', 'door_knock', 'Sample Mutual Insurance', 19650, 30, 3, 39.0167, -84.6008, 'Supplement sent for ice and water at the valleys. Follow up Thursday.'],
    ['Caleb', 'Ross', '612 Sample Valley Rd', 'Anderson Township', 'OH', '45244', 'estimate_sent_cash', 'cash', 'Roof - Age', 'website', '', 14300, 8, 2, 39.0851, -84.3516, 'Retail estimate sent: Standard, Preferred, Elite. Leaning Preferred.'],
    ['Ivy', 'Chen', '19 Example Grove Ct', 'Burlington', 'KY', '41005', 'negotiating', 'cash', 'Siding', 'referral', '', 11200, 14, 0, 39.0276, -84.7241, 'Siding on two elevations. Asked about financing; sent the monthly options.'],
    ['Ruben', 'Diaz', '233 Placeholder Blvd', 'Fairfield', 'OH', '45014', 'prequal_sent', 'finance', 'Roof - Age', 'website', '', 16100, 11, 2, 39.3454, -84.5603, 'Financing pre-qualification link sent.'],
    // Grace's lead is 28 days old (not older than Reports' default 30-day window): the Reports funnel counts leads
    // CREATED in the window that reached a stage, so the one signed sample lead has to be inside it for Signed to read 1.
    ['Grace', 'Holm', '81 Sample Terrace', 'Fort Wright', 'KY', '41011', 'contract_signed', 'insurance', 'Roof - Hail', 'door_knock', 'Example Home & Auto', 20400, 28, 3, 39.0517, -84.5341, 'Signed. Kentucky insurance job: nothing collected at signing; deductible after the carrier decision.'],
    ['Ezra', 'Lane', '402 Example Hill Rd', 'Blue Ash', 'OH', '45242', 'materials_ordered', 'cash', 'Roof - Age', 'referral', '', 17600, 40, 2, 39.2320, -84.3783, 'Materials ordered for delivery Tuesday. Preferred, Charcoal.'],
    ['Sofia', 'Marsh', '57 Sample Lake Dr', 'Hebron', 'KY', '41048', 'crew_scheduled', 'insurance', 'Roof - Hail', 'storm_alert', 'Sample Mutual Insurance', 18200, 45, 4, 39.0659, -84.7010, 'Crew scheduled. Weather looks clear; dumpster drop the day before.'],
    ['Ben', 'Albright', '1180 Placeholder Way', 'Montgomery', 'OH', '45242', 'install_in_progress', 'cash', 'Roof - Age', 'website', '', 15400, 50, 0, 39.2281, -84.3541, 'Tear-off day one done. Two sheets of decking replaced, photos logged.'],
    ['Clara', 'Voss', '344 Example Bend', 'Alexandria', 'KY', '41001', 'install_complete', 'insurance', 'Roof - Wind', 'door_knock', 'Example Home & Auto', 14900, 58, 1, 38.9595, -84.3880, 'Install complete. Final photos and the completion certificate to send.'],
    ['Felix', 'Grant', '15 Sample Commons', 'Lebanon', 'OH', '45036', 'final_payment', 'cash', 'Roof - Age', 'referral', '', 13800, 66, 2, 39.4353, -84.2030, 'Final invoice sent. Half paid at start, balance due on completion.'],
    ['June', 'Park', '700 Placeholder Ct', 'Edgewood', 'KY', '41017', 'closed', 'insurance', 'Roof - Hail', 'storm_alert', 'Sample Mutual Insurance', 19100, 90, null, 39.0187, -84.5777, 'Paid in full. Review request and warranty registration done.'],
    ['Arlo', 'Hughes', '29 Example Square', 'Loveland', 'OH', '45140', 'closed', 'cash', 'Gutters', 'website', '', 3200, 75, null, 39.2706, -84.2719, 'Seamless gutters and guards. Paid in full.'],
    ['Wes', 'Tran', '1312 Sample Pass', 'Cold Spring', 'KY', '41076', 'lost', 'insurance', 'Roof - Hail', 'door_knock', 'Example Home & Auto', 17800, 38, null, 39.0137, -84.4380, 'Went with another contractor after the scope came in.'],
    ['Nora', 'Quinn', '88 Placeholder Hollow', 'Milford', 'OH', '45150', 'service_quoted', 'cash', 'Repair', 'referral', '', 650, 3, 1, 39.1762, -84.2901, 'Leak at the chimney flashing. Repair quoted.']
  ];

  const docs = {};
  const add = (p, d) => { if (docs[p]) throw new Error('duplicate seed path ' + p); docs[p] = d; };

  add('users/' + UID, {
    uid: UID, email: 'owner@sample-roofing.example', displayName: owner, role: 'company_admin',
    companyId: UID, company: S.company, phone: '(859) 555-0100', calcomUsername: '', calcomEventSlug: 'roof-inspection',
    isSample: true, createdAt: ts(-120)
  });
  // The Home game card is opt-in (game-card.js reads userSettings.game); the
  // sample owner has it on, with an avatar, so a visitor sees the card and the
  // avatar editor on Home (2026-10-25). The canned getGameCard supplies the week.
  add('userSettings/' + UID, {
    game: { enabled: true, avatar: { skin: 1, hair: 'curly', hairColor: 1, eyes: 'happy', hat: 'cap', hatColor: 2, beard: 'none', shirt: 2, top: 'hoodie', vest: 'none' } },
    isSample: true,
  });
  // The owner's Roof Rep row (2026-10-25, character wave 22): the dashboard's Leaderboard view and the Team Leaderboard
  // widget read roofRepScores for each rep's look (team-names.js), so the sample owner's row shows the same face as the
  // game card instead of initials. Numbers are the game's own shape (firestore.rules keys); the week is not current,
  // so weekXp counts for nothing this week.
  add('roofRepScores/' + UID, {
    xp: 1240, level: 5, title: 'Installer', weekKey: '2026-W40', weekXp: 0, bestDay: 180, days: 12, cleanDays: 9, collected: 38600,
    badges: { ladder: 1, tools: 1 }, name: owner, companyId: UID, at: ts(-1), isSample: true,
    avatar: { skin: 1, hair: 'curly', hairColor: 1, eyes: 'happy', hat: 'cap', hatColor: 2, beard: 'none', shirt: 2, top: 'hoodie', vest: 'none', eyeColor: 1, build: 'regular' },
  });
  // The team's leaderboard rows (2026-11-09, NBD OS P2 Team): what functions/leaderboard-aggregate.js writes every
  // 30 minutes, so the owner's Team widget and the Leaderboard page show a team with no network. The two teammates
  // are invented (Example / Placeholder names) and exist only here; dayKey/weekKey resolve to today, so the rows
  // always read as current (team-board-logic.js compares the week by its Monday). Counts only, no money.
  // tz is the viewer's own zone (__tzLocal), the zone __date resolves in: a fixed Eastern made a viewer west of
  // it late in the evening, or on Sunday night, see the rows as not counted yet.
  const tzLocal = { __tzLocal: true };
  const lbRow = (uid, name, today, week) => ({
    companyId: UID, uid, name, tz: tzLocal, tzSet: true, dayKey: date(0), weekKey: date(0),
    today: { doors: today[0], appts: today[1], estimates: today[2], deals: today[3] },
    week: { doors: week[0], appts: week[1], estimates: week[2], deals: week[3] }, isSample: true,
  });
  add('leaderboard/' + UID, lbRow(UID, owner, [6, 1, 1, 0], [31, 4, 3, 1]));
  add('leaderboard/sample-rep-riley', lbRow('sample-rep-riley', 'Riley Example', [11, 2, 1, 1], [42, 6, 4, 2]));
  add('leaderboard/sample-rep-jordan', lbRow('sample-rep-jordan', 'Jordan Placeholder', [3, 0, 0, 0], [18, 2, 1, 0]));
  add('subscriptions/' + UID, { plan: 'growth', status: 'active', isSample: true, currentPeriodEnd: ts(25) });
  add('companies/' + UID, {
    name: S.company, ownerId: UID, ownerUid: UID, plan: 'growth', seatLimit: 5, isSample: true, createdAt: ts(-120)
  });
  add('companies/' + UID + '/members/' + UID, { uid: UID, role: 'company_admin', displayName: owner, email: 'owner@sample-roofing.example', status: 'active', joinedAt: ts(-120) });
  add('companyProfile/' + UID, {
    timeZone: tzLocal,   // NBD OS P2: Settings > Company Profile > Time zone shows it set (the viewer's zone, as the team rows)
    companyName: S.company, companyId: UID, ownerName: owner, phone: '(859) 555-0100', email: 'office@sample-roofing.example',
    address: '100 Sample Way, Fort Thomas, KY 41075', serviceStates: ['KY', 'OH'], website: '', docPrefix: 'SMP',
    displayName: S.company, legalName: S.company + ' (sample)',
    contact: { phone: '(859) 555-0100', email: 'office@sample-roofing.example', address: '100 Sample Way, Fort Thomas, KY 41075' },
    // The new-owner setup checklist is for a real account; the sample one
    // opens straight onto its work.
    setupChecklist: { hidden: true },
    // Wave 2 (2026-10-06): the sample company's OWN brand. Without it the
    // profile deep-merges NBD's defaults and every generated document would
    // wear NBD's name, phone and GAF/TAMKO numbers (company-profile.js
    // _isNbdBrand). No logo, no credential badges: a sample company has none.
    brand: {
      legalName: S.company, displayName: S.company, tagline: '', logoUrl: '', affiliates: [],
      contact: {
        phone: '(859) 555-0100', email: 'office@sample-roofing.example', website: '',
        address: '100 Sample Way, Fort Thomas, KY 41075', mailingAddress: '100 Sample Way, Fort Thomas, KY 41075',
        alertEmail: '', alertSms: ''
      }
    },
    businessAddress: '100 Sample Way, Fort Thomas, KY 41075',
    // The story's three packages, through the real per-company rules
    // (tenant-rules.js): GAF System Plus on Standard and up, every price
    // marked as a sample. Deposit: the same 50%-at-$2,000 cash rule NBD uses,
    // so a retail job shows its deposit; Kentucky insurance jobs still take
    // nothing at signing (deposit-rule.js keys that to the property's state,
    // which no company setting can switch off).
    businessRules: {
      tiers: {
        enabled: S.tiers.map((t) => t.key),
        labels: Object.fromEntries(S.tiers.map((t) => [t.key, t.label])),
        notes: Object.fromEntries(S.tiers.map((t) => [t.key, t.shingle + ' · System Plus · sample price'])),
        warranty: Object.fromEntries(S.tiers.map((t) => [t.key, S.systemPlus + ' on the ' + t.label + ' package (sample). Workmanship warranty terms are as stated in your written agreement.']))
      },
      deposit: { noDepositUnderCents: 200000, depositPct: 50, roundToCents: 2500 }
    },
    // Per-square package prices = the story's prices over its 26 squares.
    pricing: { addonPrices: {}, tierRates: Object.fromEntries(S.tiers.map((t) => [t.key, Math.round(t.priceCents / 100 / S.squares)])) },
    isSample: true, updatedAt: ts(-30)
  });

  ROWS.forEach((r, i) => {
    const [first, last, street, city, state, zip, stage, jobType, damage, source, carrier, value, ago, fu, lat, lng, note] = r;
    const id = 'sample-lead-' + String(i + 1).padStart(2, '0');
    const area = state === 'KY' ? '859' : '513';
    const phone = '(' + area + ') 555-01' + String(10 + i).padStart(2, '0');
    const lead = {
      firstName: first, lastName: last, name: first + ' ' + last,
      address: street + ', ' + city + ', ' + state + ' ' + zip,
      city, state, zip, lat, lng,
      phone, phoneDigits: digits(phone), email: first.toLowerCase() + '.' + last.toLowerCase() + '@example.com',
      stage, jobType, damageType: damage, source, jobValue: value,
      userId: UID, companyId: UID, deleted: false, isSample: true,
      customerId: 'SMP-' + String(1001 + i),
      createdAt: ts(-ago, 9 + (i % 7)), updatedAt: ts(-Math.max(0, Math.min(ago, 2)), 11), stageStartedAt: ts(-Math.min(ago, 3), 12),
      notes: note
    };
    if (fu !== null) lead.followUp = date(fu);
    // v10 (NBD OS Shutdown, 2026-11-09): the owner called two new leads this morning. Maya has her
    // follow-up date; Devon (the website lead, no follow-up yet) is the one the evening Shutdown lists.
    if (i === 1 || i === 2) { lead.lastContactedAt = ts(0, 8 + i); lead.lastContactType = 'call'; }
    if (carrier) { lead.insuranceCarrier = carrier; lead.insCarrier = carrier; lead.claimNumber = 'SAMPLE-' + (4100 + i); }
    if (stage === 'lost') { lead.lostReason = 'Went with someone else'; lead.lostReasonKey = 'competitor'; lead.lostAt = ts(-6); }
    if (i === 0) {
      lead.deductible = S.deductible; lead.squares = S.squares; lead.pitch = S.pitch;
      lead.carrierDecisionDate = S.decisionDate; lead.stormZone = S.zone; lead.hailHit = true;
      // Wave 2: the contract's "Description of Work" reads lead.scopeOfWork.
      lead.scopeOfWork = 'Tear off the existing shingles to the deck and install a new ' + preferred.shingle + ' roof system (' +
        preferred.label + ' package) on ' + S.squares + ' squares at ' + S.pitch + ' pitch: ' + preferred.items.join(', ').toLowerCase() + '.';
    }
    add('leads/' + id, lead);
    add('notes/sample-note-' + String(i + 1).padStart(2, '0'), {
      leadId: id, userId: UID, companyId: UID, text: note, type: 'note', author: owner, isSample: true, createdAt: ts(-Math.min(ago, 5), 15)
    });
  });

  // Tasks on the leads that need a next step (leads/{id}/tasks, like tasks.js writes).
  const TASKS = [
    [1, 'Call Jordan about the three roof options', 0], [1, 'Check the carrier decision date', 3],
    [2, 'Book the inspection', 0], [6, 'Book the inspection', 1], [9, 'Call the adjuster for a meeting date', -1],
    [11, 'Write the supplement: starter and drip edge', 0], [12, 'Follow up on the supplement', 2],
    [16, 'Send the materials order', 1], [18, 'Confirm the dumpster drop', 3], [21, 'Send the completion certificate', 0]
  ];
  TASKS.forEach(([n, text, due], k) => {
    const leadId = 'sample-lead-' + String(n).padStart(2, '0');
    add('leads/' + leadId + '/tasks/sample-task-' + String(k + 1).padStart(2, '0'), {
      leadId, userId: UID, companyId: UID, text, done: false, dueDate: date(due), isSample: true, createdAt: ts(-2, 9)
    });
  });

  // Estimates: the story's good/better/best on Jordan Avery, plus three more.
  // Each carries the fields the builders write and the Estimates list, its
  // status band and Reports read (estimate-v2-ui.js, estimates.js: addr, sq,
  // roofType, tierName, sentAt, signedAt) beside the older address / squares /
  // status ones. Without them (seed 8) every card read "No address · — · — SQ",
  // the band counted 0 sent / 0 signed (estimate-analytics.js classifies on
  // sentAt and signedAt, not on status) and Reports showed a $0 average ticket
  // beside an 89% close rate. sq is the square count the retail package's
  // per-square rate implies for the total, so sq x rate stays the price.
  const tiersOut = S.tiers.map((t) => ({ key: t.key, label: t.label, product: t.shingle, total: t.priceCents / 100, includes: t.items.slice() }));
  add('estimates/sample-est-01', {
    leadId: 'sample-lead-01', userId: UID, companyId: UID, isSample: true,
    owner: 'Jordan Avery', address: S.street + ', ' + S.cityLine, name: 'Roof replacement: three options',
    package: 'Better', selectedTier: 'better', total: preferred.priceCents / 100, grandTotal: preferred.priceCents / 100,
    squares: S.squares, pitch: S.pitch, tiers: tiersOut, warrantyNote: S.systemPlus + ' (Standard and up)',
    status: 'sent', createdAt: ts(-2, 14), updatedAt: ts(-2, 14),
    addr: S.street + ', ' + S.cityLine, sq: S.squares, roofType: 'Hip & Gable', tierName: preferred.label, sentAt: ts(-2, 14)
  });
  [[7, 15800, 'Better', 'Hip'], [13, 14300, 'Better', 'Gable'], [16, 20400, 'Best', 'Hip & Gable']].forEach(([n, total, pkg, roofType], k) => {
    const L = ROWS[n - 1];
    const address = L[2] + ', ' + L[3] + ', ' + L[4] + ' ' + L[5];
    const tier = S.tiers.find((t) => t.key === pkg.toLowerCase());
    add('estimates/sample-est-0' + (k + 2), {
      leadId: 'sample-lead-' + String(n).padStart(2, '0'), userId: UID, companyId: UID, isSample: true,
      owner: L[0] + ' ' + L[1], address, name: 'Roof replacement',
      package: pkg, total, grandTotal: total, status: n === 16 ? 'accepted' : 'sent', createdAt: ts(-5 - k, 13), updatedAt: ts(-4 - k, 13),
      tier: pkg.toLowerCase(), lineItems: [{ description: 'Roof replacement, ' + pkg + ' package (sample price)', qty: 1, unit: 'job', rate: total, total }],
      addr: address, sq: Number((total / (tier.priceCents / 100 / S.squares)).toFixed(2)), roofType, tierName: tier.label, sentAt: ts(-4 - k, 13),
      // Grace Holm's contract was signed the day her lead entered contract_signed (stageStartedAt: 3 days ago, noon).
      ...(n === 16 ? { signedAt: ts(-3, 12) } : {})
    });
  });

  // Wave 2: Jordan's estimate carries its scope as classic line items (retail
  // only) so the contract / proposal generators fill from it, like a real
  // saved estimate does (doc-preflight.js mapEstimateLineItems).
  Object.assign(docs['estimates/sample-est-01'], {
    tier: preferred.key, mode: 'insurance',
    lineItems: [{
      description: 'Roof replacement, ' + preferred.label + ' package: ' + preferred.shingle + ', ' + preferred.items.join(', ').toLowerCase() + ' (sample price)',
      qty: S.squares, unit: 'SQ', rate: Math.round(preferred.priceCents / 100 / S.squares), total: preferred.priceCents / 100
    }]
  });
  docs['leads/sample-lead-01'].primaryEstimateId = 'sample-est-01';

  // Wave 2: sample job photos. Simple drawings committed under
  // docs/pro/demo-sdk/media/ (no real customer photo, no camera metadata,
  // nothing fetched from another site). {"__media": file} resolves to this
  // origin's URL in the browser (_store.js), because the CRM only renders
  // photo URLs that are absolute.
  const PHOTOS = [
    [1, 'roof-front.svg', 'Before', 'Property', '', '', 'Front elevation', 'Front of the house before work'],
    [1, 'hail-hits.svg', 'Before', 'Damage', 'Hail', '3', 'North slope', 'Hail bruising on the north slope, marked in chalk'],
    [1, 'test-square.svg', 'Before', 'Damage', 'Hail', '3', 'West slope', 'Ten-by-ten test square, west slope'],
    [1, 'vent-boot.svg', 'Before', 'Damage', 'Hail', '2', 'Rear slope', 'Cracked pipe boot on the rear slope'],
    [1, 'gutter-dent.svg', 'Before', 'Damage', 'Hail', '1', 'Front gutter', 'Dented gutter and downspout'],
    [7, 'roof-front.svg', 'Before', 'Property', '', '', 'Front elevation', 'Front of the house'],
    [7, 'hail-hits.svg', 'Before', 'Damage', 'Hail', '3', 'All slopes', 'Hail on all slopes'],
    [7, 'vent-boot.svg', 'Before', 'Damage', 'Hail', '2', 'Rear slope', 'Two cracked vent boots'],
    [4, 'ridge-cap.svg', 'Before', 'Damage', 'Wind', '2', 'Back ridge', 'Missing ridge caps on the back'],
    [20, 'roof-front.svg', 'Before', 'Property', '', '', 'Front elevation', 'Before the new roof'],
    [20, 'roof-after.svg', 'After', 'Completed', '', '', 'Front elevation', 'New roof, install complete']
  ];
  PHOTOS.forEach(([n, file, phase, category, damage, sev, where, caption], k) => {
    const leadId = 'sample-lead-' + String(n).padStart(2, '0');
    const when = ts(-Math.min(ROWS[n - 1][12], 6) + (phase === 'After' ? 5 : 0), 11);
    add('photos/sample-photo-' + String(k + 1).padStart(2, '0'), {
      leadId, userId: UID, companyId: UID, isSample: true,
      url: { __media: file }, storagePath: 'sample/' + file, filename: file, type: 'image/svg+xml',
      phase, category, damageType: damage, severity: sev, location: where,
      caption: caption + ' (sample drawing)', createdAt: when, date: when, uploadedAt: when
    });
  });

  const offline = addWave3({ S, ROWS, docs, add, owner });
  addWave4({ S, ROWS, docs, add });
  addToolPages({ add });
  addTrackerWeek({ add });

  return {
    '//': 'GENERATED by scripts/build-demo-seed.js from docs/pro/js/sandbox-story.js SAMPLE. Do not edit by hand; run `node scripts/build-demo-seed.js`. All people, streets, phones and emails are invented. Retail prices only.',
    version: SEED_VERSION,
    company: { name: S.company, bot: S.bot },
    user: { uid: UID, email: 'owner@sample-roofing.example', displayName: owner },
    claims: { companyId: UID, role: 'company_admin' },
    offline,
    docs
  };
}

// ── Wave 3: the door-knocking map, Storm Center and the Agent inbox ──────
function readBasemap() {
  const ctx = Object.create(null);
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(BASEMAP, 'utf8'), ctx, { timeout: 2000 });
  if (!ctx.NBD_DEMO_BASEMAP) throw new Error('build-demo-seed: basemap.js did not define NBD_DEMO_BASEMAP');
  return ctx.NBD_DEMO_BASEMAP;
}
function readStoryDraft() {
  const m = /var DRAFT = '([^'\n]*)';/.exec(fs.readFileSync(STORY, 'utf8'));
  if (!m) throw new Error('build-demo-seed: could not find `var DRAFT = \'...\';` in sandbox-story.js');
  return m[1];
}
// Deterministic 0..1 from a string (FNV-1a), so the seed never changes between runs.
function unit(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 100000) / 100000;
}
const round6 = (n) => Math.round(n * 1e6) / 1e6;

function addWave3({ S, ROWS, docs, add, owner }) {
  const B = readBasemap();
  const houses = B.houses();
  const city = 'Fort Thomas, KY 41075';
  const full = (h) => h.address + ', ' + city;
  const jordanStreet = S.street; // "214 Sample Ridge Rd"
  const jordan = houses.find((h) => h.address === jordanStreet);
  if (!jordan) throw new Error('build-demo-seed: basemap.js has no house at ' + jordanStreet + ' (the story customer must live on the sample map)');

  // The story customer's pin sits on her house on the sample map.
  docs['leads/sample-lead-01'].lat = jordan.lat;
  docs['leads/sample-lead-01'].lng = jordan.lng;

  // The storm: the story's "Fort Thomas north" hail swath, ten days ago (Jordan
  // was knocked the day after). An ellipse SW→NE over the neighbourhood.
  const cLat = 39.0752, cLng = -84.4468, a = 0.0105, b = 0.0042, rot = 38 * Math.PI / 180;
  const kLng = 1 / Math.cos(cLat * Math.PI / 180);
  const swath = []; // [lat, lng]
  for (let i = 0; i < 24; i++) {
    const t = (i / 24) * Math.PI * 2;
    const x = Math.cos(t) * a, y = Math.sin(t) * b;
    swath.push([round6(cLat + x * Math.sin(rot) + y * Math.cos(rot)), round6(cLng + (x * Math.cos(rot) - y * Math.sin(rot)) * kLng)]);
  }
  swath.push(swath[0].slice());
  if (!B.inRing([jordan.lat, jordan.lng], swath)) throw new Error('build-demo-seed: the sample hail swath must cover the story customer');
  const ringLngLat = swath.map((p) => [p[1], p[0]]);
  const lats = swath.map((p) => p[0]), lngs = swath.map((p) => p[1]);
  const bounds = { north: Math.max(...lats), south: Math.min(...lats), east: Math.max(...lngs), west: Math.min(...lngs) };
  const STORM_DAYS = -10;
  const hail = [
    [0.00, 0.000, 1.75], [0.0020, 0.0035, 1.50], [-0.0018, -0.0030, 1.50], [0.0042, 0.0062, 1.25], [-0.0040, -0.0068, 1.25],
    [0.0009, -0.0012, 1.75], [0.0062, 0.0090, 1.00], [-0.0060, -0.0095, 1.00], [0.0028, 0.0010, 1.25]
  ].map(([dLat, dLng, size], i) => ({
    lat: round6(cLat + dLat), lng: round6(cLng + dLng), sizeInches: size,
    at: { __iso: { days: STORM_DAYS, hour: 17, minute: 10 + i * 3 } },
    source: 'Sample storm report (not real NWS data)'
  }));
  hail.forEach((h) => { if (!B.inRing([h.lat, h.lng], swath)) throw new Error('build-demo-seed: sample hail report outside the swath at ' + h.lat + ',' + h.lng); });
  const maxHail = Math.max(...hail.map((h) => h.sizeInches));

  // The rep (the sample owner) and the storm territory D2D draws.
  add('reps/' + UID, { userId: UID, name: owner, initials: 'SS', companyId: UID, isSample: true, createdAt: ts(-120) });
  const ZONE_ID = 'sz_sample_fort_thomas';
  add('territories/sample-territory-01', {
    name: '🌩️ ' + S.zone + ' (sample hail swath)', type: 'polygon', assignedRep: null,
    geoJSON: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ringLngLat] }, properties: {} },
    bounds, priority: maxHail >= 1.5 ? 'CRITICAL' : 'HIGH', stormZoneId: ZONE_ID,
    stormHail: { maxSizeInches: maxHail, hits: hail.length },
    companyId: UID, userId: UID, isSample: true, createdAt: ts(STORM_DAYS + 1, 8), updatedAt: ts(STORM_DAYS + 1, 8)
  });

  // Door knocks on the sample map's houses. Jordan's door is the appointment
  // that became the story's lead; the rest are a believable week of knocking
  // inside the swath (some doors twice).
  const DISPO = [ // [key, share]
    ['not_home', 0.30], ['left_material', 0.10], ['storm_damage', 0.12], ['interested', 0.10], ['not_interested', 0.10],
    ['come_back', 0.05], ['callback', 0.04], ['ins_has_claim', 0.04], ['ins_needs_file', 0.04], ['appointment', 0.03],
    ['tenant', 0.03], ['do_not_knock', 0.03], ['vacant', 0.02]
  ];
  const pick = (u) => { let acc = 0; for (const [k, w] of DISPO) { acc += w; if (u < acc) return k; } return 'not_home'; };
  const NOTE = {
    not_home: 'Nobody home.', left_material: 'Left a door hanger with the storm date.', storm_damage: 'Hail hits on the gutters and a soft metal vent. Wants a full look.',
    interested: 'Interested in an inspection, asked us to come back with times.', not_interested: 'Not interested right now.',
    come_back: 'Asked us to come back Saturday morning.', callback: 'Asked for a call this evening.', ins_has_claim: 'Already filed a claim; adjuster not out yet.',
    ins_needs_file: 'Damage on the north slope. Talked about how a claim works; their call.', appointment: 'Inspection booked.',
    tenant: 'Renter: left the owner a note.', do_not_knock: 'Asked not to be knocked again.', vacant: 'Looks vacant.'
  };
  const inSwath = houses.filter((h) => h !== jordan && B.inRing([h.lat, h.lng], swath));
  const chosen = inSwath.filter((h) => unit('knock:' + h.address) < 0.17);
  const knocks = [];
  const knock = (h, disposition, daysAgo, hour, attempt, extra) => {
    const id = 'sample-knock-' + String(knocks.length + 1).padStart(2, '0');
    const fu = DISPOSITIONS_FOLLOW_UP[disposition];
    const k = Object.assign({
      userId: UID, repId: UID, repName: owner, companyId: UID, isSample: true,
      address: full(h), lat: h.lat, lng: h.lng, disposition,
      homeowner: '', phone: '', email: '', smsConsent: false, notes: NOTE[disposition] || '',
      stage: disposition === 'appointment' ? 'appointment' : /^ins_/.test(disposition) ? 'insurance' : 'knock',
      attemptNumber: attempt, convertedToLead: false, estimateValue: 0, closedDealValue: 0, insCarrier: '', claimNumber: '',
      photoUrls: [], photoPaths: [], followUpTime: '',
      addrConfidence: 'verified', addrConfirmed: true, addrHouseNumber: String(h.number), addrSources: [], addrRoundTripMeters: 0, addrNeedsReverify: false,
      createdAt: ts(-daysAgo, hour), updatedAt: ts(-daysAgo, hour), addrVerifiedAt: ts(-daysAgo, hour)
    }, extra || {});
    if (fu) { k.followUpDate = ts(-daysAgo + fu, 10); k.followUpSource = 'disposition'; }
    add('knocks/' + id, k);
    knocks.push(k);
  };
  knock(jordan, 'appointment', 9, 11, 1, {
    homeowner: S.customer, notes: 'Hail bruising on the north and west slopes. Inspection booked; became the lead.',
    convertedToLead: true, leadId: 'sample-lead-01', insCarrier: S.carrier
  });
  chosen.forEach((h, i) => {
    const u = unit('dispo:' + h.address);
    const daysAgo = 1 + Math.floor(unit('day:' + h.address) * 8);
    const hour = 10 + Math.floor(unit('hour:' + h.address) * 9);
    const d = pick(u);
    // Every fourth "not home" door was knocked again later and answered.
    if (d === 'not_home' && i % 4 === 0 && daysAgo > 2) {
      knock(h, 'not_home', daysAgo, hour, 1);
      knock(h, unit('again:' + h.address) < 0.5 ? 'interested' : 'storm_damage', daysAgo - 2, Math.min(19, hour + 1), 2);
    } else knock(h, d, daysAgo, hour, 1);
  });

  // Storm reports for the D2D "Storms" layer (/api/storm-report shape) and the
  // hail lookup (getHailHistory shape): this storm, plus older sample ones.
  const reports = hail.map((h) => ({ type: 'hail', lat: h.lat, lon: h.lng, date: h.at, magnitude: h.sizeInches, city: 'Fort Thomas (sample)' }))
    .concat([
      { type: 'wind', lat: 39.0790, lon: -84.4420, date: { __iso: { days: STORM_DAYS, hour: 17, minute: 4 } }, magnitude: 60, city: 'Fort Thomas (sample)' },
      { type: 'wind', lat: 39.0705, lon: -84.4540, date: { __iso: { days: STORM_DAYS, hour: 17, minute: 2 } }, magnitude: 58, city: 'Fort Thomas (sample)' },
      { type: 'hail', lat: 38.9989, lon: -84.6266, date: { __iso: { days: -210, hour: 15 } }, magnitude: 1.0, city: 'Florence (sample)' },
      { type: 'hail', lat: 39.3328, lon: -84.4083, date: { __iso: { days: -420, hour: 18 } }, magnitude: 1.25, city: 'West Chester (sample)' },
      { type: 'wind', lat: 39.1753, lon: -84.2944, date: { __iso: { days: -75, hour: 16 } }, magnitude: 65, city: 'Milford (sample)' }
    ]);

  // Storm Center keeps its zones in this browser (localStorage), so the zone
  // ships here and docs/pro/demo-sdk/offline.js puts it in place on first load.
  const zone = {
    id: ZONE_ID, alertId: null, name: '🌩️ ' + S.zone + ' (sample)', event: 'Observed Hail', severity: 'Severe', score: 80,
    damageProb: 0.6, hailSize: maxHail, windSpeed: 60, polygon: swath, center: [cLat, cLng],
    areaDesc: hail.length + ' sample hail reports up to ' + maxHail.toFixed(2) + '" (sample data, not real NWS reports)',
    createdAt: { __iso: { days: STORM_DAYS + 1, hour: 8 } }, alertExpires: null, status: 'canvassing',
    knockCount: knocks.filter((k) => B.inRing([k.lat, k.lng], swath)).length, leadCount: 1, estimatedRoofs: 0,
    assignedReps: [], canvassPlan: null, notes: 'Sample zone: the story\'s storm.', source: 'd2d-rep', isSample: true
  };
  // ~200 homes / sq mi, the Storm Center's own estimate.
  zone.estimatedRoofs = Math.round(Math.abs(swath.reduce((s, p, i) => {
    const q = swath[(i + 1) % swath.length]; return s + p[1] * q[0] - q[1] * p[0];
  }, 0) / 2) * 69 * 53 * 200);

  // One sample weather alert for today, a few miles south-east, so Storm
  // Center's alert list, map polygon and "Create Zone" have something to show.
  // Clearly marked: it is not a real National Weather Service warning.
  const alertRing = [[-84.4330, 39.0050], [-84.3700, 39.0050], [-84.3600, 38.9550], [-84.4250, 38.9450], [-84.4330, 39.0050]];
  const nwsAlert = {
    type: 'Feature', id: 'sample-alert-01',
    geometry: { type: 'Polygon', coordinates: [alertRing] },
    properties: {
      id: 'sample-alert-01', event: 'Severe Thunderstorm Warning',
      headline: 'SAMPLE ALERT (not a real warning): Severe Thunderstorm Warning for Campbell County, KY',
      description: 'Sample data for the sample account, not issued by the National Weather Service. A storm capable of 1.25 inch hail and 60 mph wind gusts over Cold Spring and Alexandria.',
      severity: 'Severe', certainty: 'Likely', urgency: 'Immediate', areaDesc: 'Campbell, KY (sample)',
      sent: { __isoNow: { minutes: -40 } }, effective: { __isoNow: { minutes: -40 } }, expires: { __isoNow: { minutes: 80 } },
      senderName: 'Sample data (not the National Weather Service)', geocode: { UGC: ['KYC037'] }
    }
  };

  // ── Agent inbox: what the sample company's own bots filed ──────────────
  // Bot names are the sample company's own (never NBD's bots). Drafts wait for
  // the owner; in the sample account "send" shows what would go out and that
  // nothing was sent (firebase-functions.js agentDraftAction).
  const BOT = { follow: S.bot, office: 'Office helper', check: 'Fact checker', social: 'Social helper' };
  const inbox = (n, d) => add('agent_inbox/sample-inbox-' + String(n).padStart(2, '0'), Object.assign({
    companyId: UID, status: 'pending', verified: false, isSample: true, keyId: 'sample-key', dueDate: null, leadId: null, title: '', createdAt: ts(-1, 7 + n)
  }, d));
  inbox(1, { kind: 'draft_text', bot: BOT.follow, botId: 'follow_up', leadId: 'sample-lead-01', text: readStoryDraft(),
    reason: 'Jordan has had the three roof options since Wednesday and has not replied.', consentOnFile: true });
  inbox(2, { kind: 'draft_email', bot: BOT.follow, botId: 'follow_up', leadId: 'sample-lead-13', title: 'Your three roof options from ' + S.company,
    text: 'Hi Caleb,\n\nThanks again for having us out. Your estimate has the Standard, Preferred and Elite packages side by side, each with the GAF System Plus Limited Warranty. ' +
      'If you have questions about any of them, reply here or call me at (859) 555-0100.\n\nSam\n' + S.company,
    reason: 'Retail estimate sent 8 days ago, no reply yet.', from: 'info', fromAddress: 'office@sample-roofing.example' });
  inbox(3, { kind: 'reminder', bot: BOT.office, botId: 'office', leadId: 'sample-lead-10', title: 'Adjuster meeting prep', dueDate: date(1),
    text: 'Bring the photo report and the ladder to Lena Ortiz\'s adjuster meeting.', verified: true, verifiedBy: BOT.check });
  inbox(4, { kind: 'note', bot: BOT.office, botId: 'office', leadId: 'sample-lead-16', title: '',
    text: 'Kentucky insurance job: nothing is collected at signing. The deductible is due after the carrier\'s decision, as the contract says.', verified: true, verifiedBy: BOT.check });
  inbox(5, { kind: 'report', bot: BOT.office, botId: 'office', title: 'Storm follow-up: Fort Thomas north (sample)',
    text: 'Since the storm: ' + knocks.length + ' doors knocked in the swath, ' + knocks.filter((k) => /storm_damage|interested|appointment|ins_/.test(k.disposition)).length +
      ' worth a second visit, 1 inspection booked (Jordan Avery). Sample numbers from the sample account.' });
  inbox(6, { kind: 'social_draft', bot: BOT.social, botId: 'social', title: S.company + ' · Facebook', platform: 'facebook', brand: null, mediaUrl: null, scheduledFor: null,
    text: 'Hail came through Fort Thomas last week. If you are not sure what it did to your roof, we can take a look and show you photos of what we find. ' + S.company + ', (859) 555-0100.',
    reason: 'Recent storm in your service area.' });

  return {
    '//': 'Answers the sample account gives instead of calling other sites (docs/pro/demo-sdk/offline.js). Sample data, not real reports.',
    home: { lat: jordan.lat, lng: jordan.lng, accuracy: 12, label: S.street + ', ' + S.cityLine },
    city, swath, swathBounds: bounds, hail, reports, stormZones: [zone], nwsAlerts: [nwsAlert]
  };
}
// Days to the follow-up a disposition sets (d2d-tracker-core-2026b.js DISPOSITIONS autoFollowUp).
const DISPOSITIONS_FOLLOW_UP = { ins_has_claim: 2, ins_needs_file: 1, storm_damage: 1, interested: 3, come_back: 2, callback: 1, revisit: 1, not_home: 1, left_material: 3, ins_denied: 3, vacant: 7 };

// ── Wave 4: invoices, payments and the production strip ──────────────────
// Every deposit comes from the REAL deposit rule (docs/pro/js/deposit-rule.js):
// cash under $2,000 none, $2,000 and up 50% at signing (rounded to $25), and a
// Kentucky insurance job nothing at signing (KRS 367.626, via the REAL
// ky-insurance-law.js). Payments on a Kentucky insurance job are dated after
// the carrier's written decision AND the 5-business-day window; the build
// fails if one is not. Retail prices only. Payments keep `amount` in dollars,
// like the CRM's payments[] (collected-revenue.js sums it that way).
function addWave4({ S, ROWS, docs, add }) {
  const R = require(DEPOSIT_RULE);
  // The sample company is not NBD: its own deposit rule, never NBD's contract dates.
  const own = Object.assign({}, R.DEFAULTS, { INSURANCE_SCHEDULE: 0 });
  const KY = require(KY_LAW);
  const lead = (n) => docs['leads/sample-lead-' + String(n).padStart(2, '0')];
  const id = (n) => 'sample-lead-' + String(n).padStart(2, '0');
  const atDays = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(10, 0, 0, 0); return d; };
  const ymdDays = (days) => { const d = atDays(days); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  // A Stripe payout account for the sample company, in TEST mode (never
  // livemode): with it the CRM offers "Pay online" links, which the sample
  // account mints itself (docs/pro/demo-sdk/endpoints.js) as links to a page
  // that says it is a sample. demo-mode.js turns on the CRM's own test-mode
  // switch for this account only.
  add('connectAccounts/' + UID, {
    accountId: 'acct_sample_account', chargesEnabled: true, detailsSubmitted: true, payoutsEnabled: true, livemode: false,
    companyId: UID, isSample: true, note: 'Sample payout account (test mode). Nothing is charged and nothing is paid out.', updatedAt: ts(-60)
  });

  // Decision dates for the Kentucky insurance jobs that are paid or partly
  // paid (written decision on file, window long past). Grace Holm (signed,
  // no decision yet) keeps none: her pay link stays held.
  // The window is the 5th Kentucky BUSINESS day after the decision (weekends and
  // federal holidays skipped, ky-insurance-law.js kyWindowEnd), so a payment 10
  // calendar days later is only released on some dates (a Labor Day or Columbus
  // Day weekend inside the gap made `Unit suites` fail from 2026-10-14 UTC).
  // Keep every payment at least 18 days after its decision: 5 business days
  // plus two weekends plus two holidays is at most 11 calendar days.
  const DECISION = { 22: -92, 20: -52, 18: -15 };
  Object.keys(DECISION).forEach((n) => { lead(+n).carrierDecisionAt = date(DECISION[n]); });
  [16, 18, 20, 22].forEach((n) => { if (!lead(n).deductible) lead(n).deductible = 1000; });

  const pay = (k, amount, days, method, payer, reference) => ({
    amount, at: ts(days, 11), method, payer, reference: reference + ' (sample)',
    recordedBy: UID, recordedAt: ts(days, 12), paymentId: 'sample-pay-' + k
  });
  let payN = 0;
  const INV = [
    // [lead, total$, invoice created (days), sent (days|null), payments [[amount, days, method, payer, ref]], pay link?]
    [21, 13800, -52, -3, [[null, -50, 'check', 'homeowner', 'Check #1042']], false, 'Final invoice: deposit paid at signing, balance due on completion.'],
    [17, 17600, -14, -14, [[null, -12, 'zelle', 'homeowner', 'Zelle conf. 88213']], false, ''],
    [19, 15400, -22, -22, [[null, -20, 'check', 'homeowner', 'Check #2210']], true, ''],
    [23, 3200, -74, -74, [[null, -72, 'check', 'homeowner', 'Check #518'], ['rest', -60, 'cash', 'homeowner', 'Receipt 0091']], false, ''],
    [22, 19100, -78, -78, [[12400, -70, 'check', 'insurance', 'Carrier ACV check'], [1000, -70, 'check', 'homeowner', 'Deductible, check #771'], ['rest', -40, 'check', 'insurance', 'Carrier depreciation release']], false, ''],
    [20, 14900, -32, -32, [[9800, -30, 'check', 'insurance', 'Carrier ACV check'], [1000, -30, 'check', 'homeowner', 'Deductible, check #305']], true, 'Depreciation release from the carrier due after the final photos.'],
    [16, 20400, -2, null, [], false, '']
  ];
  INV.forEach(([n, total, created, sent, payments, link, notes], k) => {
    const L = lead(n);
    const invId = 'sample-inv-' + String(k + 1).padStart(2, '0');
    const insurance = L.jobType === 'insurance';
    const plan = R.fromEstimate({ total, mode: insurance ? 'insurance' : 'cash' }, { totalCents: total * 100, config: own, lead: Object.assign({}, L, { carrierDecisionAt: null }) });
    const ky = !!plan.kyHold;
    if (insurance && L.state === 'KY' && (!ky || plan.depositCents !== 0)) throw new Error('build-demo-seed: ' + invId + ' is a Kentucky insurance job; the deposit rule must ask nothing at signing');
    const depositDollars = plan.depositCents / 100;
    let paidCents = 0;
    const entries = payments.map(([amt, days, method, payer, ref]) => {
      const dollars = amt === null ? depositDollars : amt === 'rest' ? (total * 100 - paidCents) / 100 : amt;
      if (!(dollars > 0)) throw new Error('build-demo-seed: ' + invId + ' has a payment of ' + dollars);
      if (ky) {
        // Never ask a Kentucky insurance homeowner for money before the
        // decision + window: every payment is after the release day.
        const decided = L.carrierDecisionAt && L.carrierDecisionAt.__date ? ymdDays(L.carrierDecisionAt.__date.days) : '';
        if (!KY.kyPaymentsReleased(decided, atDays(days))) throw new Error('build-demo-seed: ' + invId + ' takes a payment on day ' + days + ' before the Kentucky window has run');
      }
      paidCents += Math.round(dollars * 100);
      return pay(++payN, dollars, days, method, payer, ref);
    });
    if (paidCents > total * 100) throw new Error('build-demo-seed: ' + invId + ' is overpaid');
    const balanceCents = total * 100 - paidCents;
    const status = balanceCents === 0 ? 'paid' : paidCents > 0 ? 'partial' : (sent == null ? 'draft' : 'sent');
    const lastAt = entries.length ? entries[entries.length - 1].at : null;
    const estimate = Object.keys(docs).find((p) => /^estimates\//.test(p) && docs[p].leadId === id(n));
    const pkg = insurance ? 'Roof replacement: insurance scope' : 'Roof replacement, Preferred package';
    const inv = {
      leadId: id(n), estimateId: estimate ? estimate.split('/')[1] : null, customerId: L.customerId,
      customerName: L.name, customerEmail: L.email, customerPhone: L.phone, description: pkg + ' (sample)',
      status, items: [{ description: pkg + ' (sample price)', quantity: 1, unitPrice: total, total }],
      subtotal: total, tax: 0, taxRate: 0, total, supplementTotal: 0,
      depositAmount: depositDollars, depositPaid: paidCents >= plan.depositCents && paidCents > 0,
      amountPaid: paidCents / 100, balanceDue: balanceCents / 100, payments: entries,
      stripeInvoiceId: link ? 'plink_sample_' + invId : null,
      stripePaymentLink: link ? { __here: '/pro/explore/sample-pay?invoice=' + invId + '&amount=' + (balanceCents / 100).toFixed(2) } : null,
      dueDate: ts((sent == null ? created : sent) + 7), sentAt: sent == null ? null : ts(sent, 9), paidAt: balanceCents === 0 ? lastAt : null,
      lastPaymentAt: lastAt, viewedAt: null, notes,
      depositTerms: plan.summary || '', depositRepNote: '', kyInsuranceHold: ky, emergencyServices: false,
      terms: R.netTermsText() + (plan.summary ? ' ' + plan.summary : ''),
      createdAt: ts(created, 9), updatedAt: ts(entries.length ? payments[payments.length - 1][1] : created, 12),
      createdBy: UID, companyId: UID, jobId: null, isSample: true
    };
    add('invoices/' + invId, inv);
    // The payment timeline notes the CRM writes with every payment (one note per payment).
    entries.forEach((e) => {
      add('notes/sample-paynote-' + e.paymentId.split('-').pop(), {
        leadId: id(n), userId: UID, companyId: UID, type: 'payment', source: 'payment', invoiceId: invId, paymentId: e.paymentId,
        amount: e.amount, method: e.method, isSample: true, createdBy: UID, createdAt: e.at, loggedAt: e.recordedAt,
        text: 'Payment received: $' + e.amount.toLocaleString('en-US', { minimumFractionDigits: 2 }) + ' by ' + e.method + (e.payer === 'insurance' ? ' from the insurance carrier' : '') + ' (' + e.reference + '), invoice ' + invId + '.'
      });
    });
  });

  // ── the production strip ────────────────────────────────────────────
  // The subcontractor roster (independent subs who carry their own
  // insurance; never "our crew" or employees) and the jobs in production.
  const SUBS = [
    ['sample-sub-01', 'Ridge Line Roofing (sample sub)', 'Roofing', '(513) 555-0190', 'crew@ridge-line.example', 200],
    ['sample-sub-02', 'Gutter Works (sample sub)', 'Gutters', '(859) 555-0191', 'office@gutter-works.example', 12],
    ['sample-sub-03', 'Northside Siding (sample sub)', 'Siding', '(513) 555-0192', '', -5]
  ];
  SUBS.forEach(([sid, name, trade, phone, email, exp]) => add('companies/' + UID + '/subs/' + sid, {
    name, trade, phone, email, insuranceExpiry: date(exp), notes: 'Independent subcontractor: carries their own insurance. Sample roster entry.',
    active: true, companyId: UID, isSample: true, createdAt: ts(-90)
  }));
  const subName = (sid) => SUBS.find((s) => s[0] === sid)[1];
  const PROD = [
    // [lead, permit ['filed'|'none'|null, days, number, city], sub, start days, end days|null, orders [[store, ordered, delivery, status, number]]]
    [17, ['filed', -6, 'BA-2026-0412', 'Blue Ash'], 'sample-sub-01', 4, 5, [['ABC Supply', -3, 2, 'ordered', 'SO-55120']]],
    [18, ['none', -9, '', 'Hebron'], 'sample-sub-01', 2, null, [['ABC Supply', -6, -1, 'delivered', 'ABC-90314'], ['Home Depot', -2, 1, 'ordered', 'HD-4471']]],
    [19, ['filed', -14, 'MT-2026-0988', 'Montgomery'], 'sample-sub-01', -1, 1, [['ABC Supply', -9, -3, 'delivered', 'SO-54987']]],
    [20, ['none', -38, '', 'Alexandria'], 'sample-sub-01', -25, null, [['ABC Supply', -30, -26, 'delivered', 'ABC-89977']]],
    [21, ['filed', -60, 'LB-2026-0310', 'Lebanon'], 'sample-sub-01', -40, -39, [['ABC Supply', -48, -42, 'delivered', 'SO-53880']]],
    [16, [null], null, null, null, []]
  ];
  const ITEMS = [
    ['Architectural shingles', 'SQ', 26], ['Starter strip', 'bundle', 3], ['Hip and ridge cap', 'bundle', 4], ['Synthetic underlayment', 'roll', 6],
    ['Ice and water shield', 'roll', 3], ['Drip edge', 'piece', 24], ['Pipe boots', 'each', 3], ['Coil nails', 'box', 4]
  ];
  PROD.forEach(([n, permit, sid, start, end, orders]) => {
    const L = lead(n);
    if (permit[0] === 'filed') Object.assign(L, { permitFiledAt: { __iso: { days: permit[1], hour: 9 } }, permitNotRequired: false, permitNumber: permit[2] + ' (sample)', permitCity: permit[3] });
    if (permit[0] === 'none') Object.assign(L, { permitNotRequired: true, permitNotRequiredAt: { __iso: { days: permit[1], hour: 9 } }, permitCity: permit[3] });
    if (sid) Object.assign(L, { subId: sid, crew: subName(sid) });
    if (start != null) {
      L.scheduledDate = date(start); L.scheduledStart = '07:00';
      if (end != null) L.scheduledEndDate = date(end);
    }
    orders.forEach(([store, ordered, delivery, status, number], k) => {
      add('leads/' + id(n) + '/jobs/j1/orders/sample-order-' + n + '-' + (k + 1), {
        store, orderNumber: number + ' (sample)', orderedDate: date(ordered), deliveryDate: date(delivery), status,
        notes: 'Sample order. Quantities only: prices stay in the price book.', userId: UID, companyId: UID, isSample: true,
        items: ITEMS.map(([name, unit, qty]) => ({ name, unit, qty, code: '', store })), createdAt: ts(ordered, 9)
      });
    });
  });
}

// ── Tool pages (2026-10-24): what the sample account's tool screens read ──
// AI Usage (/pro/analytics.html) lists the signed-in user's api_usage docs,
// the shape functions/handlers/ai.js writes per successful claudeProxy call.
// A month of the owner's own usage; deterministic (unit()), sample-flagged.
function addToolPages({ add }) {
  const FEATURES = [
    // [feature, model, share of calls, typical input tokens, typical output tokens]
    ['ask-joe', 'claude-haiku-4-5-20251001', 0.45, 1800, 420],
    ['smart-followup', 'claude-haiku-4-5-20251001', 0.2, 900, 260],
    ['decision-engine', 'claude-haiku-4-5-20251001', 0.15, 1200, 640],
    ['rep-coach', 'claude-sonnet-4-6', 0.12, 2600, 900],
    ['rep-report', 'claude-sonnet-4-6', 0.08, 3400, 1200]
  ];
  let n = 0;
  for (let day = 0; day >= -29; day--) {
    // 0 to 4 calls a day, a few more on weekdays; today always has one.
    const calls = day === 0 ? 2 : Math.floor(unit('calls:' + day) * 4) + ((-day % 7) < 5 ? 1 : 0);
    for (let c = 0; c < calls; c++) {
      const r = unit('pick:' + day + ':' + c);
      let acc = 0;
      const f = FEATURES.find((x) => (acc += x[2]) >= r) || FEATURES[0];
      const jitter = (k) => 0.7 + unit(k + ':' + day + ':' + c) * 0.6;
      n++;
      add('api_usage/sample-usage-' + String(n).padStart(3, '0'), {
        uid: UID, companyId: UID, feature: f[0], model: f[1], plan: 'growth', leadId: null,
        inputTokens: Math.round(f[3] * jitter('in')), outputTokens: Math.round(f[4] * jitter('out')),
        isSample: true, timestamp: ts(day, 8 + Math.floor(unit('hour:' + day + ':' + c) * 10))
      });
    }
  }
}

// ── Success Tracker (2026-10-24): the owner's last six days ──────────────
// /pro/daily-success reads users/{uid}/ds_pages (ds-firebase-sync.js pulls
// them on sign-in), one doc per day page in app.js mkPage()'s shape. Today is
// left out on purpose: the tracker makes today's page itself, blank, for the
// visitor to fill in. Floors use the default ids (qs1-qs5, getDefaultFloors);
// one missed floor six days ago, so the streak reads 5, not a perfect run.
function addTrackerWeek({ add }) {
  const WORKOUTS = [
    ['Push', [['Bench Press', 4, 8, 185], ['OHP', 3, 8, 115], ['Dips', 3, 12, 0]]],
    ['Pull', [['Deadlift', 3, 5, 275], ['Barbell Row', 4, 8, 155], ['Pull-Ups', 3, 10, 0]]],
    ['Legs', [['Squat', 4, 6, 225], ['Hip Thrust', 3, 10, 205], ['Walking lunges', 3, 12, 40]]]
  ];
  const MEALS = [
    ['Eggs and oatmeal', 38, 52, 18], ['Chicken rice bowl', 52, 64, 14], ['Steak, potatoes, green beans', 58, 48, 24], ['Greek yogurt and berries', 24, 22, 4]
  ];
  const WINS = ['Signed a full re-roof', 'Two inspections booked off one street', 'Got the supplement approved', 'Finished the crew schedule early', 'Best door day this month', 'Closed out the gutter job, paid same day'];
  for (let day = -6; day <= -1; day++) {
    const i = day + 6;
    const doors = 45 + Math.floor(unit('doors:' + day) * 40);
    const contacts = Math.round(doors * (0.28 + unit('contacts:' + day) * 0.12));
    const appts = Math.max(1, Math.round(contacts * 0.18));
    const closes = unit('close:' + day) > 0.55 ? 1 : 0;
    const w = WORKOUTS[i % WORKOUTS.length];
    const data = {
      'floormet-qs1': '1', 'floormet-qs2': '1', 'floormet-qs3': day === -6 ? '0' : '1', 'floormet-qs4': '1', 'floormet-qs5': '1',
      'l-win': WINS[i], 'l-fo': 'Follow up on every inspection within a day',
      'fit-focus': w[0], 'fit-dur': String(50 + Math.floor(unit('dur:' + day) * 25)), 'fit-int': String(7 + Math.floor(unit('int:' + day) * 3)), 'fit-rate': String(7 + Math.floor(unit('rate:' + day) * 3)),
      'bm-wt': (192.4 - i * 0.3).toFixed(1),
      's-hours': String(8 + Math.floor(unit('hours:' + day) * 3)), 's-territory': 'Sample neighborhood ' + (1 + (i % 3)),
      ['habit-' + (i % 8) + '-' + (i % 7)]: '1', ['habit-1-' + (i % 7)]: '1'
    };
    MEALS.forEach((m, mi) => {
      data['diet-m' + mi + '-name'] = m[0];
      data['diet-m' + mi + '-p'] = String(m[1]); data['diet-m' + mi + '-c'] = String(m[2]); data['diet-m' + mi + '-f'] = String(m[3]);
      data['diet-m' + mi + '-cal'] = String(m[1] * 4 + m[2] * 4 + m[3] * 9);
    });
    if (closes) data['s-revenue'] = String(9000 + Math.floor(unit('rev:' + day) * 8) * 1000);
    const id = 'sample-day-' + (i + 1);
    add('users/' + UID + '/ds_pages/' + id, {
      id, dk: date(day), suf: 1, name: '', mt: 1, isSample: true, data,
      kpi: { doors, contacts, appts, closes, noshow: unit('noshow:' + day) > 0.8 ? 1 : 0 },
      exercises: w[1].map(([name, sets, reps, weight]) => ({ name, sets: String(sets), reps: String(reps), weight: weight ? String(weight) : 'BW', notes: '' })),
      objections: [], commissions: []
    });
  }
}

function main() {
  const json = JSON.stringify(build(), null, 1) + '\n';
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') : '';
    if (cur !== json) { console.error('build-demo-seed: ' + path.relative(ROOT, OUT) + ' is stale. Run: node scripts/build-demo-seed.js'); process.exit(1); }
    console.log('build-demo-seed: up to date');
    return;
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, json);
  console.log('build-demo-seed: wrote ' + path.relative(ROOT, OUT) + ' (' + Object.keys(JSON.parse(json).docs).length + ' docs)');
}

if (require.main === module) main();
module.exports = { build, readSample };
