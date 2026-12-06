/**
 * tests/call-next-step-card-2026-12-03.test.js - the AI next step on a Call Center card (docs/pro/js/call-center-view.js
 * nextStepRow / runNextStep / saveNextSched, reading docs/pro/js/next-step-logic.js).
 *
 *   - an open noted call with nextStep shows a "Next step" row: the why, a due line, one button
 *   - a handled call, a viewer, or a missing logic module shows no row (the card still works)
 *   - Call back / Follow up on estimate are tel: links; Text back starts from the drafted reply
 *   - each other button opens the CRM's own flow (estimate builder, invoice reminder, lead editor, materials list)
 *   - Schedule inspection: a date box first, then ONE NBDLeadEvents.add, then the call is marked handled
 *   - a review text asks first and only when paid in full; a referral goes through NBDPhoneShare with no dollar amount
 *   - a lead-only action on an unfiled call asks to file it first
 * The screen runs on a FAKED clock (noon New York, 2026-12-03).
 *
 * Run: node tests/call-next-step-card-2026-12-03.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; fails.push(label); }
}
const NOW = Date.parse('2026-12-03T17:00:00Z'); // noon EST
const H = 3600e3;
const ns = (action, extra) => Object.assign({ action, why: 'Because of ' + action + ' on the call.', by: '2026-12-05' }, extra || {});

function boot(opts) {
  const o = opts || {};
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(NOW); }
    static now() { return NOW; }
  }
  const leads = [
    { id: 'PAT', firstName: 'Pat', lastName: 'Lee', phone: '(513) 555-0201' },
    { id: 'DONE', firstName: 'Dee', lastName: 'Done', phone: '(513) 555-0202', reviewRequested: false },
    // Next steps tab: a lead rule (hail 2 days ago), and one quieted by a follow-up date ahead.
    { id: 'STORM', firstName: 'Sam', lastName: 'Storm', phone: '(513) 555-0203', stage: 'inspected', hailHit: { at: NOW - 48 * H, sizeInches: 1.25 } },
    { id: 'QUIET', firstName: 'Quinn', lastName: 'Quiet', stage: 'inspected', followUp: '2026-12-20', hailHit: { at: NOW - 48 * H, sizeInches: 1.25 } },
  ];
  const noted = (id, extra) => Object.assign({ id, userId: 'U', companyId: 'U', bucket: 'customer', direction: 'inbound', status: 'noted', startedAtMs: NOW - 2 * H, durationSec: 100, promises: [], summary: 'sum' }, extra);
  const rowsDb = { phone_text_days: [], phone_calls: [
    noted('c_insp', { leadId: 'PAT', phoneDigits: '5135550201', nextStep: ns('schedule_inspection') }),
    noted('c_done', { leadId: 'PAT', phoneDigits: '5135550201', handledAtMs: NOW - H, nextStep: ns('send_estimate') }),
    noted('c_cb', { leadId: 'PAT', phoneDigits: '5135550201', nextStep: ns('call_back', { by: '2026-12-01' }) }),
    noted('c_fu', { leadId: 'PAT', phoneDigits: '5135550201', nextStep: ns('follow_up_estimate', { by: null }) }),
    noted('c_tb', { leadId: 'PAT', phoneDigits: '5135550201', nextStep: ns('text_back'), replyDraft: { smsHref: 'sms:+15135550201?body=Hi%20Pat' } }),
    noted('c_est', { leadId: 'PAT', phoneDigits: '5135550201', nextStep: ns('send_estimate') }),
    noted('c_est_nolead', { leadId: null, bucket: 'unknown', phoneDigits: '5135550999', nextStep: ns('send_estimate') }),
    noted('c_pay', { leadId: 'PAT', phoneDigits: '5135550201', nextStep: ns('collect_payment') }),
    noted('c_rev', { leadId: 'DONE', phoneDigits: '5135550202', nextStep: ns('ask_review') }),
    noted('c_ref', { leadId: 'DONE', phoneDigits: '5135550202', nextStep: ns('ask_referral') }),
    noted('c_job', { leadId: 'PAT', phoneDigits: '5135550201', nextStep: ns('schedule_job') }),
    noted('c_mat', { leadId: 'PAT', phoneDigits: '5135550201', nextStep: ns('order_materials') }),
    noted('c_none', { leadId: 'PAT', phoneDigits: '5135550201' }),
  ] };
  const calls = [], log = [];
  const listeners = {}; const view = { innerHTML: '' }; const slots = {}; const inputs = {};
  const document = { readyState: 'complete', addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); }, getElementById: () => null, activeElement: null,
    querySelector: (sel) => { if (sel === '#view-calls .view-scroll') return view; const m = /data-cc-next-when="([^"]+)"/.exec(sel); return m ? { value: inputs[m[1]] || '' } : null; },
    querySelectorAll: (sel) => { const m = /status="([^"]+)"/.exec(sel); if (!m) return []; const id = m[1]; return [{ set textContent(v) { slots[id] = v; }, get textContent() { return slots[id]; } }]; } };
  // Compact is the default since 2026-12-03; these checks read the full call card, so the flag is set off (o.compact turns it on).
  const win = { document, NBDTriageDeck: { open() {} }, NBDFlags: { get: (n) => (n === 'callCenterCompact' ? !!o.compact : undefined), enabled: (n) => !!o.compact && n === 'callCenterCompact' }, _userClaims: o.viewer ? { role: 'viewer' } : {}, _user: { uid: 'U' }, _leads: leads, db: {}, collection: (d, n) => n, where: () => null, orderBy: () => null, limit: () => null, query: (c) => c,
    getDocs: async (c) => ({ docs: (rowsDb[c] || []).map((r) => ({ id: r.id, data: () => Object.assign({}, r) })) }), location: { search: '', pathname: '/pro/dashboard.html', hash: '#/calls' },
    _functions: {}, _httpsCallable: (_f, name) => async (data) => { calls.push({ name, data }); return { data: { ok: true } }; },
    localStorage: { getItem: () => null, setItem() {} },
    confirm: () => { log.push('confirm'); return o.confirm !== false; },
    openEstimateV2Builder: (a) => log.push(['estimate', a]),
    editLead: (id) => log.push(['editLead', id]),
    InvoicePipeline: { loadLeadInvoices: async () => (o.invoices || []), isOwedInvoice: (v) => v.status !== 'paid' },
    NBDInvoiceReminder: { open: async (id) => log.push(['reminder', id]) },
    ReviewEngine: { paidInFullFor: (l) => !!o.paid, sendReviewSMS: async (id) => { log.push(['reviewSMS', id]); return true; }, referralLinkFor: async (id) => 'https://example.test/refer?code=' + id },
    NBDPhoneShare: { share: async (a) => { log.push(['share', a]); return { shared: true }; } },
    NBDMaterials: { open: (est, l) => log.push(['materials', est.id, l.id]) },
    NBDLeadEvents: { add: async (id, ev) => { log.push(['event', id, ev]); return 'ev1'; } },
    NBDFollowUpDeck: { setFollowUp: async (l, v) => { log.push(['followUp', l.id, v]); l.followUp = v; return {}; } },
    showToast: (m) => log.push(['toast', m]),
    // the lead write behind ✓ Done / Snooze / Not this (2026-12-03)
    doc: (_db, col, id) => col + '/' + id, updateDoc: async (ref, patch) => { log.push(['update', ref, patch]); }, serverTimestamp: () => 'SERVER_TS',
    _estimates: [{ id: 'E_old', leadId: 'PAT', rows: [{}], updatedAt: NOW - 9 * H }, { id: 'E_new', leadId: 'PAT', rows: [{}], updatedAt: NOW - H }, { id: 'E_other', leadId: 'X', rows: [{}] }],
  };
  if (o.isViewer) win._userClaims = { role: 'viewer' };
  // The installed app (PWA): native confirm() would say YES by itself; nbdConfirm is the real ask.
  if (o.pwa) { win.confirm = () => { log.push('native-confirm'); return true; }; win.nbdConfirm = async () => { log.push('nbdConfirm'); return o.confirm !== false; }; }
  const sandbox = { window: win, document, console, setTimeout, Promise, URLSearchParams, Date: FakeDate, Object, Array, String, Number, JSON, Math, RegExp, isFinite, CSS: { escape: (s) => String(s) }, history: { replaceState() {} } };
  win.history = sandbox.history; vm.createContext(sandbox);
  const files = ['call-center-filters-logic.js', 'call-center-loop-logic.js'].concat(o.noLogic ? [] : ['next-step-logic.js', 'next-step-actions.js'], ['call-center-view.js']);
  files.forEach((f) => vm.runInContext(read('docs/pro/js/' + f), sandbox));
  const button = (attrs) => { const a = Object.assign({}, attrs); const b = { disabled: false, getAttribute: (k) => (k in a ? a[k] : null), setAttribute: (k, v) => { a[k] = String(v); },
    closest: (sel) => { if (sel === '#view-calls') return {}; const keys = (sel.match(/\[([a-z-]+)(?:="([^"]+)")?\]/g) || []).map((x) => /\[([a-z-]+)(?:="([^"]+)")?\]/.exec(x)); return keys.some((k) => k[1] in a && (k[2] == null || a[k[1]] === k[2])) ? b : null; } }; return b; };
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const tap = async (cc, id, arg) => { await Promise.all((listeners.click || []).map((f) => f({ target: button(Object.assign({ 'data-cc': cc, 'data-id': id }, arg ? { 'data-arg': arg } : {})) }))); await flush(); await flush(); };
  const html = () => view.innerHTML;
  const card = (id) => { const i = html().indexOf('data-call-id="' + id + '"'); if (i < 0) return ''; const n = html().indexOf('data-call-id="', i + 10); return html().slice(i, n < 0 ? undefined : n); };
  return { win, CC: win.NBDCallCenter, calls, log, slots, inputs, tap, card, html };
}

(async () => {
  console.log('\n1. the row');
  {
    const t = boot();
    await t.CC.reload(); t.CC.setFilter('all');
    const c = t.card('c_insp');
    ok('an open call shows the Next step row with the why and the due line', /cc-next/.test(c) && />Next step</.test(c) && /Because of schedule_inspection on the call\./.test(c) && /Due Sat/.test(c), c.slice(0, 500));
    ok('...and one button for the action', /data-cc="nextstep" data-id="c_insp" data-arg="schedule_inspection"/.test(c) && /📅 Schedule inspection/.test(c));
    ok('a late step is marked late', /cc-next-late/.test(t.card('c_cb')) && /2 days late/.test(t.card('c_cb')));
    ok('control: a handled call shows no next step', !/cc-next/.test(t.card('c_done')) && /data-call-id="c_done"/.test(t.html()));
    ok('control: a call with no nextStep shows no row', !/cc-next/.test(t.card('c_none')));
    ok('Call back is a tel: link to their number', /<a class="btn btn-orange cc-next-btn cc-reach" href="tel:\+15135550201"[^>]*>📞 Call back</.test(t.card('c_cb')));
    ok('Follow up on estimate is a tel: link too', /href="tel:\+15135550201"[^>]*>🔁 Follow up on estimate</.test(t.card('c_fu')));
    ok('Text back starts from the drafted reply', /href="sms:\+15135550201\?&amp;body=Hi%20Pat"[^>]*>💬 Text back</.test(t.card('c_tb')), t.card('c_tb').slice(0, 600));
  }
  {
    const t = boot({ noLogic: true });
    await t.CC.reload(); t.CC.setFilter('all');
    ok('control: without next-step-logic.js the cards render with no row (guarded)', /data-call-id="c_insp"/.test(t.html()) && !/cc-next/.test(t.html()));
  }
  {
    const t = boot({ isViewer: true });
    await t.CC.reload(); t.CC.setFilter('all');
    ok('control: a viewer never sees a next step', !/cc-next/.test(t.html()));
  }

  console.log('\n2. the buttons open the CRM\'s own flows');
  {
    const t = boot({ invoices: [{ id: 'INV1', status: 'sent' }, { id: 'INV0', status: 'paid' }] });
    await t.CC.reload(); t.CC.setFilter('all');
    await t.tap('nextstep', 'c_est', 'send_estimate');
    ok('Start estimate opens the builder for that customer', JSON.stringify(t.log.pop()) === JSON.stringify(['estimate', { leadId: 'PAT' }]));
    await t.tap('nextstep', 'c_est_nolead', 'send_estimate');
    ok('...on a call filed on nobody it asks to file first and opens nothing', /File this call on a customer first/.test(t.slots.c_est_nolead || '') && t.log.length === 0, t.slots.c_est_nolead);
    await t.tap('nextstep', 'c_pay', 'collect_payment');
    ok('Collect payment opens the reminder for the unpaid invoice (not the paid one)', JSON.stringify(t.log.pop()) === JSON.stringify(['reminder', 'INV1']));
    await t.tap('nextstep', 'c_job', 'schedule_job');
    ok('Schedule the job opens the customer editor (job date + window)', JSON.stringify(t.log.pop()) === JSON.stringify(['editLead', 'PAT']));
    await t.tap('nextstep', 'c_mat', 'order_materials');
    ok('Order materials opens the list from the NEWEST saved estimate of that customer', JSON.stringify(t.log.pop()) === JSON.stringify(['materials', 'E_new', 'PAT']));
    ok('none of these called the server', t.calls.length === 0, JSON.stringify(t.calls));
  }
  {
    const t = boot({ invoices: [] });
    await t.CC.reload(); t.CC.setFilter('all');
    await t.tap('nextstep', 'c_pay', 'collect_payment');
    ok('Collect payment with nothing owed says so and opens nothing', /No unpaid invoice on Pat Lee/.test(t.slots.c_pay || '') && t.log.length === 0, t.slots.c_pay);
  }

  console.log('\n3. schedule: a time first, then one calendar write, then handled');
  {
    const t = boot();
    await t.CC.reload(); t.CC.setFilter('all');
    await t.tap('nextstep', 'c_insp', 'schedule_inspection');
    const c = t.card('c_insp');
    ok('the tap shows a date box prefilled from the by-date, and writes nothing yet', /type="datetime-local" data-cc-next-when="c_insp" value="2026-12-05T10:00"/.test(c) && t.log.length === 0 && t.calls.length === 0, c.slice(0, 700));
    t.inputs.c_insp = '';
    await t.tap('nextsave', 'c_insp', 'schedule_inspection');
    ok('Save with no time says so and writes nothing', /Pick a date and time first/.test(t.slots.c_insp || '') && t.log.length === 0);
    t.inputs.c_insp = '2026-12-05T14:30';
    await t.tap('nextsave', 'c_insp', 'schedule_inspection');
    const ev = t.log.filter((x) => x[0] === 'event');
    ok('Save writes ONE event on the lead with the time, a titled name and the why', ev.length === 1 && ev[0][1] === 'PAT' && ev[0][2].when === '2026-12-05T14:30' && ev[0][2].title === 'Inspection · Pat Lee' && /schedule_inspection/.test(ev[0][2].notes) && ev[0][2].source === 'call-next-step', JSON.stringify(ev));
    ok('...then marks the call handled (one callCenterAction)', t.calls.length === 1 && t.calls[0].data.action === 'handled' && t.calls[0].data.id === 'c_insp', JSON.stringify(t.calls));
    ok('...and says it is on the calendar; the row is gone', /Inspection is on the calendar/.test(t.slots.c_insp || '') && !/cc-next/.test(t.card('c_insp')), t.slots.c_insp);
  }
  {
    const t = boot();
    await t.CC.reload(); t.CC.setFilter('all');
    await t.tap('nextstep', 'c_insp', 'schedule_inspection');
    const open = /data-cc-next-when="c_insp"/.test(t.card('c_insp'));
    await t.tap('nextcancel', 'c_insp');
    ok('Cancel closes the box, brings the button back, and writes nothing', open && !/data-cc-next-when/.test(t.card('c_insp')) && /data-cc="nextstep" data-id="c_insp"/.test(t.card('c_insp')) && t.log.length === 0 && t.calls.length === 0);
  }

  console.log('\n4. review and referral asks keep their gates');
  {
    const t = boot({ paid: false });
    await t.CC.reload(); t.CC.setFilter('all');
    await t.tap('nextstep', 'c_rev', 'ask_review');
    ok('not paid in full: no text, and it says why', !t.log.some((x) => x[0] === 'reviewSMS') && /has not paid in full/.test(t.slots.c_rev || ''), t.slots.c_rev);
  }
  {
    const t = boot({ paid: true, confirm: false });
    await t.CC.reload(); t.CC.setFilter('all');
    await t.tap('nextstep', 'c_rev', 'ask_review');
    ok('paid, but the user says No at the confirm: nothing sent', t.log.includes('confirm') && !t.log.some((x) => x[0] === 'reviewSMS'));
  }
  {
    const t = boot({ paid: true, pwa: true, confirm: false });
    await t.CC.reload(); t.CC.setFilter('all');
    await t.tap('nextstep', 'c_rev', 'ask_review');
    ok('installed app: the ask goes through nbdConfirm (never the auto-YES native confirm); No sends nothing', t.log.includes('nbdConfirm') && !t.log.includes('native-confirm') && !t.log.some((x) => x[0] === 'reviewSMS'), JSON.stringify(t.log));
  }
  {
    const t = boot({ paid: true });
    await t.CC.reload(); t.CC.setFilter('all');
    await t.tap('nextstep', 'c_rev', 'ask_review');
    ok('paid and confirmed: ONE review text to that customer', t.log.includes('confirm') && t.log.filter((x) => x[0] === 'reviewSMS').length === 1 && t.log.find((x) => x[0] === 'reviewSMS')[1] === 'DONE' && /Review link texted to Dee Done/.test(t.slots.c_rev || ''));
    await t.tap('nextstep', 'c_ref', 'ask_referral');
    const sh = t.log.filter((x) => x[0] === 'share');
    ok('referral goes through NBDPhoneShare (consent-checked, the user sends it)', sh.length === 1 && sh[0][1].leadId === 'DONE' && sh[0][1].phone === '+15135550202' && /refer\?code=DONE/.test(sh[0][1].url), JSON.stringify(sh));
    ok('...and the text names no dollar amount (Kentucky insurance-job cap)', sh.length === 1 && !/\$|\d+\s*dollars/i.test(sh[0][1].text));
  }

  console.log('\n5. the Next steps tab: everyone, ranked, one tap each');
  {
    const t = boot();
    await t.CC.reload(); t.CC.setFilter('nextsteps');
    const h = t.html();
    ok('the tab is there with a count of people (Pat by call, Dee by call, Sam by rule)', /data-arg="nextsteps"[^>]*>Next steps <span class="cc-count">3</s.test(h), (h.match(/data-arg="nextsteps"[^<]*<[^<]*/) || [''])[0]);
    ok('a person with open calls gets ONE row, from their best call (the late call back)', /data-cc-nrow="c_cb"/.test(h) && !/data-cc-nrow="c_(insp|fu|tb|est|pay|job|mat)"/.test(h), h.slice(0, 300));
    ok('a lead rule gets a row with a stand-in id and its own why', /data-cc-nrow="L:STORM"/.test(h) && /Hail \(1\.25 in\)/.test(h));
    ok('control: a follow-up date ahead keeps a lead off the list', !/QUIET/.test(h));
    ok('call steps rank above rule steps', h.indexOf('data-cc-nrow="c_cb"') > -1 && h.indexOf('data-cc-nrow="c_cb"') < h.indexOf('data-cc-nrow="L:STORM"'));
    await t.tap('nextstep', 'L:STORM', 'schedule_inspection');
    ok('a rule row opens the same date box', /data-cc-next-when="L:STORM"/.test(t.html()) && t.log.length === 0);
    t.inputs['L:STORM'] = '2026-12-06T09:00';
    await t.tap('nextsave', 'L:STORM', 'schedule_inspection');
    const ev = t.log.filter((x) => x[0] === 'event');
    ok('Save writes ONE event on that lead', ev.length === 1 && ev[0][1] === 'STORM' && ev[0][2].title === 'Inspection · Sam Storm' && /Hail/.test(ev[0][2].notes), JSON.stringify(ev));
    ok('...sets their follow-up to that day (so the rule goes quiet) and marks no call handled', JSON.stringify(t.log.find((x) => x[0] === 'followUp')) === JSON.stringify(['followUp', 'STORM', '2026-12-06']) && t.calls.length === 0, JSON.stringify(t.log));
    ok('...and the row leaves the list', !/L:STORM/.test(t.html()) && /Next steps <span class="cc-count">2</.test(t.html()));
  }
  {
    const t = boot({ isViewer: true });
    await t.CC.reload();
    ok('control: a viewer has no Next steps tab', !/data-arg="nextsteps"/.test(t.html()));
  }

  console.log('\n5b. the Next steps row: Done, Snooze, Not this, open in place (2026-12-03)');
  {
    const t = boot();
    await t.CC.reload(); t.CC.setFilter('nextsteps');
    const row = (id) => { const h = t.html(), i = h.indexOf('data-cc-nrow="' + id + '"'); if (i < 0) return ''; const n = h.indexOf('data-cc-nrow="', i + 10); return h.slice(i, n < 0 ? undefined : n); };
    const r = row('L:STORM');
    ok('a row has its action, ✓ Done, Snooze and Not this', /data-cc="nextstep" data-id="L:STORM"/.test(r) && /data-cc="ndone" data-id="L:STORM"/.test(r) && /data-cc="nsnooze" data-id="L:STORM"/.test(r) && /data-cc="nskip" data-id="L:STORM"/.test(r), r.slice(0, 400));
    ok('...the name is plain text inside the row button, not a link', /<span class="pc-who">Sam Storm<\/span>/.test(r) && !/customer\.html/.test(r));
    ok('...and the stage and phone are on the row', /cc-nrow-meta[^<]*\(513\) 555-0203/.test(r));
    await t.tap('nopen', 'c_cb');
    const o = row('c_cb');
    ok('tapping a row opens the customer in place: page link and their calls as full cards', /customer\.html\?id=PAT"/.test(o) && /Calls \(\d+\)/.test(o) && o.indexOf('data-call-id="c_cb"') > -1 && o.indexOf('data-call-id="c_cb"') === o.indexOf('data-call-id=') && /data-cc="nopen" data-id="c_cb" aria-expanded="true"/.test(o));
    await t.tap('nopen', 'c_cb');
    ok('...and tapping again closes it', !/customer\.html\?id=PAT"/.test(row('c_cb')));
    await t.tap('nskip', 'L:STORM');
    let up = t.log.filter((x) => x[0] === 'update');
    ok('Not this: ONE lead write, a 30-day hold on that action only', up.length === 1 && up[0][1] === 'leads/STORM' && up[0][2].nextStepHold.action === 'schedule_inspection' && up[0][2].nextStepHold.kind === 'skip' && up[0][2].nextStepHold.untilMs === NOW + 30 * 24 * H && !('lastContactedAt' in up[0][2]), JSON.stringify(up));
    ok('...and the row leaves the list, with Undo offered', !/data-cc-nrow="L:STORM"/.test(t.html()) && t.log.some((x) => x[0] === 'toast' && x[1] && typeof x[1].undoAction === 'function'));
    t.log.length = 0;
    await t.tap('ndone', 'c_cb');
    up = t.log.filter((x) => x[0] === 'update');
    ok('Done: holds that step 7 days and stamps the contact', up.length === 1 && up[0][1] === 'leads/PAT' && up[0][2].nextStepHold.action === 'call_back' && up[0][2].nextStepHold.kind === 'done' && up[0][2].lastContactedAt === 'SERVER_TS', JSON.stringify(up));
    ok('...and marks the open call behind the row handled', t.calls.some((c) => c.name === 'callCenterAction' && c.data.id === 'c_cb' && c.data.action === 'handled'), JSON.stringify(t.calls));
    t.log.length = 0;
    const dee = /data-cc-nrow="(c_rev|c_ref)"/.exec(t.html());
    await t.tap('nsnooze', dee && dee[1]);
    ok('Snooze opens Tomorrow / 3 days / 1 week and writes nothing yet', /data-cc="nsnoozeset"[^>]*data-arg="3">3 days/.test(t.html()) && !t.log.some((x) => x[0] === 'update'));
    await t.tap('nsnoozeset', dee && dee[1], '3');
    up = t.log.filter((x) => x[0] === 'update');
    ok('...picking 3 days sets the follow-up date and holds every step until then', up.length === 1 && up[0][1] === 'leads/DONE' && up[0][2].followUp === '2026-12-06' && up[0][2].nextStepHold.action === '*' && up[0][2].nextStepHold.kind === 'snooze', JSON.stringify(up));
    ok('...and Dee leaves the list', !/data-cc-nrow="c_re[vf]"/.test(t.html()));
  }
  {
    const t = boot({ compact: true });
    await t.CC.reload(); t.CC.setFilter('all');
    ok('compact rows show the person\'s next step as one line', /class="cc-row-next[^"]*"><b>[^<]*Call back<\/b>/.test(t.html()), t.html().slice(0, 600));
    t.CC.setFilter('nextsteps');
    ok('on Next steps the Sort / Filter bar is not shown (it does not apply)', !/data-cc="sheet" data-arg="filter"/.test(t.html()));
  }
  {
    const t = boot({ compact: true });
    t.win.NBDFlags = undefined;
    await t.CC.reload();
    ok('with no flag set at all the Call Center opens compact (the default since 2026-12-03)', /cc-wrap cc-compact/.test(t.html()));
  }

  console.log('\n6. wiring');
  {
    const view = read('docs/pro/js/call-center-view.js'), css = read('docs/pro/css/phone-calls.css'), loader = read('docs/pro/js/script-loader.js');
    ok('the view fetches next-step-logic.js itself on open (the callcenter bundle is unchanged)', /next-step-logic\.js\?v=\d+/.test(view) && /loadNextStep\(\)/.test(view) && !/next-step-logic/.test(loader));
    ok('the stylesheet has the row and 44px buttons', /\.cc-next \{/.test(css) && /\.cc-next-btn \{[^}]*min-height: 44px/.test(css));
    ok('no inline handlers in the new markup', !/nextStep[\s\S]{0,4000}on(click|change)=/.test(view));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
