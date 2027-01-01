/**
 * tests/material-orders-2026-12-29.test.js: the check before an order is placed, material kits, deliveries
 * in parts and the materials badge (docs/pro/js/material-orders.js, flag materialOrderSteps, off).
 *
 * The rules of each step, that no price can be stored on any of them, and the screen itself run with the real
 * production.js over a small fake DOM (lib/job-panel-world.js). Every job, product and count is
 * made up. The Firestore side (who may write, what is refused) is section 49 of firestore-rules.test.js.
 *
 * Run: node tests/material-orders-2026-12-29.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const M = require('../docs/pro/js/material-orders.js');
const { world } = require('./lib/job-panel-world');
const { ok, section, done } = K.suite('Material orders: check, kits, deliveries, badge');

const TODAY = '2027-03-10', NOW = '2027-03-10T14:00:00.000Z';
const LEAD = { id: 'a', userId: 'owner', companyId: 'co', activeJobId: 'j1', stage: 'materials_ordered', address: '1 Sample St' };
const I = (name, qty, unit, code) => ({ name, qty, unit, code: code || '', store: '' });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const MONEY = /cost|price|cents|total|margin|\$/i;

section('Whole units');
ok('part of a roll is a whole roll, and a whole number stays', M.whole(2.1) === 3 && M.whole(3) === 3 && M.whole('4.0') === 4 && M.whole(2.0000000001) === 2);
ok('junk is nothing', M.whole('') === 0 && M.whole('x') === 0 && M.whole(-4) === 0);
ok('a line keeps five fields, loses a price field and a price typed into its name', same(M.line({ name: 'Ridge cap $40.00 each', qty: 2.2, unit: 'BDL', code: 'RC', store: 'S', cost: 9, price: 4 }), { name: 'Ridge cap each', code: 'RC', qty: 3, unit: 'BDL', store: 'S' }));

section('What changed from the estimate');
{
  const est = [I('Shingles', 60, 'BDL', 'SH'), I('Underlayment', 5, 'ROLL', 'UN'), I('Pipe boot', 2, 'EA', 'PB'), I('Vent', 3, 'EA', 'V')];
  const c = M.compare([I('Shingles, Charcoal', 66, 'BDL', 'SH'), I('Underlayment', 4, 'ROLL', 'UN'), I('Pipe boot', 2, 'EA', 'PB'), I('Sealant', 6, 'TUBE')], est, []);
  ok('more, less, the same and added', c.lines.map((x) => x.state).join() === 'more,less,same,added');
  ok('in words', M.changeText(c.lines[0]) === 'The estimate has 60 BDL.' && M.changeText(c.lines[2]) === '' && M.changeText(c.lines[3]) === 'Not on the estimate.');
  ok('a line of the estimate on no order is named', c.missing.length === 1 && c.missing[0].name === 'Vent' && c.missing[0].qty === 3);
  ok('unless another supplier has it', M.compare([], est, [{ status: 'planned', items: est }]).missing.length === 0);
  ok('a cancelled order does not count', M.compare([], est, [{ status: 'cancelled', items: est }]).missing.length === 4);
  ok('one product split over two orders is no change', M.compare([I('Shingles', 40, 'BDL', 'SH')], est, [{ status: 'ordered', items: [I('Shingles', 20, 'BDL', 'SH')] }]).lines[0].state === 'same');
  ok('one product on two lines of an order is one amount', M.compare([I('Shingles', 40, 'BDL', 'SH'), I('Shingles', 20, 'BDL', 'SH')], est, []).lines.every((x) => x.state === 'same'));
  ok('a line with no code is matched by its name', M.compare([I('pipe boot', 2, 'EA')], est, []).lines[0].state === 'same');
  ok('counted another way says so', M.changeText(M.compare([I('Shingles', 20, 'SQ', 'SH')], est, []).lines[0]) === 'The estimate counts this as 60 BDL.');
  ok('the estimate is rounded up before it is compared', M.compare([I('Drip edge', 13, 'PC', 'D')], [I('Drip edge', 12.4, 'PC', 'D')], []).lines[0].state === 'same');
}

section('Mark as ordered');
{
  const form = (x) => Object.assign({ store: 'Sample Supply', deliveryDate: '2027-03-12', address: '1 Sample St', notes: 'Leave by the garage. Paid $400', lines: [{ name: 'Shingles', qty: '60.2', unit: 'BDL', code: 'SH' }, { name: 'Vent', qty: '0', unit: 'EA' }] }, x);
  const r = M.confirmPatch(form(), LEAD, TODAY, NOW, 'owner');
  ok('it is ordered today, in whole units, without the line set to 0', r.ok && r.order.status === 'ordered' && r.order.orderedDate === TODAY && r.order.items.length === 1 && r.order.items[0].qty === 61);
  ok('with the day, the address, the note and who confirmed it', r.order.deliveryDate === '2027-03-12' && r.order.deliveryAddress === '1 Sample St' && r.order.confirmedAt === NOW && r.order.confirmedBy === 'owner');
  ok('no price is in what is saved', !MONEY.test(JSON.stringify(r.order)), JSON.stringify(r.order));
  ok('no supplier, no lines or a passed day stops it', /supplier/.test(M.confirmPatch(form({ store: ' ' }), LEAD, TODAY, NOW).message) && /nothing on this order/.test(M.confirmPatch(form({ lines: [] }), LEAD, TODAY, NOW).message) && /already passed/.test(M.confirmPatch(form({ deliveryDate: '2027-03-01' }), LEAD, TODAY, NOW).message));
  ok('no delivery day does not', M.confirmPatch(form({ deliveryDate: '' }), LEAD, TODAY, NOW).ok);
}

section('Kits');
{
  const k = M.cleanKit({ name: 'Pipe kit', lines: [{ name: 'Pipe boot', qty: '2', unit: 'EA', per: 'job' }, { name: 'Sealant', qty: '0.25', unit: 'TUBE', per: 'square', price: 9 }, { name: '' }] });
  ok('a kit keeps its name and its lines, and no price', k.ok && k.kit.lines.length === 2 && Object.keys(k.kit.lines[1]).join() === 'name,code,unit,qty,per' && !MONEY.test(JSON.stringify(k.kit)));
  ok('it needs a name, a line and a count', !M.cleanKit({ lines: [{ name: 'x', qty: 1 }] }).ok && !M.cleanKit({ name: 'x', lines: [] }).ok && /how many/.test(M.cleanKit({ name: 'x', lines: [{ name: 'Boot', qty: '' }] }).message));
  ok('twelve lines at most', M.cleanKit({ name: 'x', lines: Array(12).fill({ name: 'a', qty: 1 }) }).ok && !M.cleanKit({ name: 'x', lines: Array(13).fill({ name: 'a', qty: 1 }) }).ok);
  const got = M.addKit([I('Pipe Boot', 1, 'ea'), I('Shingles', 60, 'BDL')], k.kit, 21);
  ok('per job adds to the line that is there, per square is counted by the roof and rounded up', got.length === 3 && got[0].qty === 3 && got[2].name === 'Sealant' && got[2].qty === 6, JSON.stringify(got));
  ok('the order that was passed in is not changed', (() => { const o = [I('Pipe boot', 1, 'EA')]; M.addKit(o, k.kit, 21); return o.length === 1 && o[0].qty === 1; })());
  ok('it says when it needs the roof\'s size, and adds none of a per square line without it', M.bySquare(k.kit) && !M.bySquare({ lines: [k.kit.lines[0]] }) && M.addKit([], k.kit, 0).length === 1);
}

section('Deliveries in parts');
const ORDER = { status: 'ordered', deliveryDate: '2027-03-10', items: [I('Shingles', 60, 'BDL'), I('Vent', 3, 'EA')] };
{
  const p = (came, x) => M.newPart(ORDER, Object.assign({ date: TODAY, by: 'Pat', came }, x), 'd1', TODAY, NOW, 'owner');
  const one = p([{ name: 'Shingles', unit: 'BDL', qty: 40 }, { name: 'Vent', unit: 'EA', qty: 0 }]).part;
  ok('a part holds the day, what came and who took it', one.date === TODAY && one.by === 'Pat' && same(one.came, ['40|BDL|Shingles']));
  const after = M.afterParts(ORDER, [one], { restDue: '2027-03-15' });
  ok('some missing: still ordered, and the rest has its own day', after.status === 'ordered' && after.deliveryDate === '2027-03-15');
  const t = M.tally(Object.assign({}, ORDER, after));
  ok('it says what is missing', same(t.missing.map((m) => [m.name, m.missing]), [['Shingles', 20], ['Vent', 3]]) && !t.all);
  const two = p([{ name: 'Shingles', unit: 'BDL', qty: 22 }, { name: 'Vent', unit: 'EA', qty: 3 }, { name: 'Nails', unit: 'BOX', qty: 1 }]).part;
  const full = Object.assign({}, ORDER, M.afterParts(ORDER, [one, two], {}));
  ok('the rest came: delivered', full.status === 'delivered' && M.tally(full).all);
  ok('more than ordered, and a thing never ordered, are named', M.tally(full).lines[0].over === 2 && same(M.tally(full).extra, [{ name: 'Nails', unit: 'BOX', qty: 1 }]));
  ok('taking a part off opens it again', M.afterParts(full, [one], {}).status === 'ordered');
  ok('two lines of one product fill in order', same(M.tally({ status: 'ordered', items: [I('Shingles', 30, 'BDL'), I('Shingles', 30, 'BDL')], deliveries: [one] }).lines.map((l) => l.came), [30, 10]));
  ok('an order marked delivered by hand is all here', M.tally(Object.assign({}, ORDER, { status: 'delivered' })).all);
  ok('an order with no list is done when someone says so', M.afterParts({ status: 'ordered' }, [one], { all: true }).status === 'delivered' && M.afterParts({ status: 'ordered' }, [one], { all: false }).status === 'ordered');
  ok('nothing typed, a day to come or a ninth part is refused', !p([]).ok && !p([{ name: 'Vent', unit: 'EA', qty: 1 }], { date: '2027-03-11' }).ok && !M.newPart(Object.assign({}, ORDER, { deliveries: Array(8).fill(one) }), { date: TODAY, came: [{ name: 'Vent', qty: 1 }] }, 'x', TODAY, NOW).ok);
}

section('No price gets past the database rules');
{
  const rules = K.read('firestore.rules'), body = (n) => rules.slice(rules.indexOf('function ' + n + '('), rules.indexOf('\n    }\n', rules.indexOf('function ' + n + '(')));
  const re = (src, after) => new RegExp(new RegExp(after + "[^\\n]*?matches\\('([^']+)'\\)").exec(src)[1]);
  const part = body('_orderPart'), kit = body('_kitLine');
  const made = M.newPart(ORDER, { date: TODAY, by: 'Pat | $5', note: 'Two pallets $40', came: [{ name: 'Ridge | cap $9.50', unit: 'BDL', qty: 2.5 }, { name: 'Vent', unit: '', qty: 3 }] }, 'd1', TODAY, NOW, 'owner').part;
  ok('what this file writes for a delivery is what the rules let through', Object.keys(made).every((k) => part.includes("'" + k + "'")) && re(part, 'came\\.join').test(made.came.join('|')) && re(part, 'by \\+').test(made.by + made.note + made.photoId), made.came.join('|'));
  ok('and an empty list too', re(part, 'came\\.join').test(''));
  ok('a dollar amount in what came, or anything that is not "count|unit|name", is not', !re(part, 'came\\.join').test('2|BDL|Ridge $9') && !re(part, 'came\\.join').test('Ridge cap'));
  ok('a kit line has five fields in both places', /hasOnly\(\['name', 'code', 'unit', 'qty', 'per'\]\)/.test(kit) && !re(kit, 'x\\.name').test('Boot $4'));
  ok('the counts agree: parts and kit lines', new RegExp('l\\.size\\(\\) <= ' + M.MAX_PARTS + '\\b').test(body('_orderPartsOk')) && new RegExp('l\\.size\\(\\) <= ' + M.MAX_KIT_LINES + '\\b').test(body('materialKitOk')));
  ok('every part and every kit line is looked at', (body('_orderPartsOk').match(/_orderPartOk\(l, \d+\)/g) || []).length === M.MAX_PARTS && (body('materialKitOk').match(/_kitLineOk\(l, \d+\)/g) || []).length === M.MAX_KIT_LINES);
}

section('The badge');
{
  const o = (x) => Object.assign({ leadId: 'a', jobId: 'j1', items: [I('Vent', 3, 'EA')], status: 'ordered', deliveryDate: '2027-03-20' }, x), D = ['2|EA|Vent'];
  const say = (list, lead, job) => { const s = M.cardState(lead || LEAD, list, job, TODAY); return s ? s.text : ''; };
  ok('ordered, part delivered, delivered', say([o()]) === 'Materials: ordered' && say([o({ deliveries: [{ came: D }] })]) === 'Materials: part delivered' && say([o({ status: 'delivered' })]) === 'Materials: delivered');
  ok('late when the day has passed and it is not all here; not on the day', say([o({ deliveryDate: '2027-03-09' })]) === 'Materials: late' && say([o({ deliveryDate: TODAY })]) === 'Materials: ordered' && say([o({ deliveryDate: '2027-03-09', deliveries: [{ came: D }] })]) === 'Materials: late');
  ok('a delivered order is never late', say([o({ deliveryDate: '2027-03-01', status: 'delivered' })]) === 'Materials: delivered');
  ok('a planned or cancelled order alone says nothing', say([o({ status: 'planned', deliveryDate: '2027-03-01' })]) === '' && say([o({ status: 'cancelled' })]) === '' && say([]) === '');
  ok('one of two orders here is part delivered', say([o({ status: 'delivered' }), o()]) === 'Materials: part delivered' && say([o({ status: 'delivered' }), o({ status: 'planned' })]) === 'Materials: part delivered');
  ok('another customer\'s or another job\'s order is not read', say([o({ leadId: 'b' })]) === '' && say([o({ jobId: 'j2' })]) === '' && say([o({ jobId: 'j2' })], LEAD, 'j2') === 'Materials: ordered');
  ok('a finished, lost or unsigned job has no badge', ['closed', 'install_complete', 'estimate_sent'].every((stage) => say([o()], Object.assign({}, LEAD, { stage })) === '') && say([o()], Object.assign({}, LEAD, { _stageRole: 'lost' })) === '' && M.cardState(undefined, [o()], '', TODAY) === null);
}

section('Off by default');
{
  const prod = K.read('docs/pro/js/production.js'), all = prod.match(/material-orders\.js/g) || [];
  ok('the customer page fetches the file only behind the flag', all.length === 1 && /enabled\('materialOrderSteps'\)\) window\.ScriptLoader\.load\('\/pro\/js\/material-orders\.js/.test(prod));
  ok('no page has a tag for it', !/material-orders\.(js|css)/.test(K.read('docs/pro/customer.html') + K.read('docs/pro/dashboard.html')));
}
(async () => {
  const O = 'leads/job1/jobs/j1/orders/', KITS = 'companies/owner-1/materialKits/';
  const CAT = { find: (c) => ({ S1: { unit: 'SQ', buy: { per: 1 / 3, unit: 'bundles', roofing: 1 }, store: 'S' }, D1: { unit: 'LF', buy: { per: 10, unit: 'pieces' } }, P1: { unit: 'EA' } })[c] };
  const EST = [{ id: 'e1', sq: 22, rows: [{ code: 'S1', desc: 'Sample shingles', quantity: 20, unit: 'SQ', materialTotal: 100 }, { code: 'D1', desc: 'Drip edge', quantity: 124, unit: 'LF', materialTotal: 50 }, { code: 'P1', desc: 'Pipe boot', quantity: 3, unit: 'EA', materialTotal: 30 }] }];
  const JOB = { id: 'job1', userId: 'owner-1', companyId: null, firstName: 'Pat', lastName: 'Example', address: '12 Sample St', stage: 'materials_ordered', activeJobId: 'j1', scheduledDate: '2027-03-15', permitNotRequired: true };
  const PLANNED = { userId: 'owner-1', companyId: null, store: 'Sample Supply', status: 'planned', notes: 'Black boots.', items: [{ name: 'Sample shingles, Charcoal', code: 'S1', qty: 66, unit: 'bundles' }, { name: 'Drip edge', code: 'D1', qty: 12.4, unit: 'pieces' }] };
  const KIT = { name: 'Boot kit', lines: [{ name: 'Pipe boot', code: '', unit: 'EA', qty: 3, per: 'job' }, { name: 'Sealant', code: '', unit: 'TUBE', qty: 0.25, per: 'square' }] };
  const open = async (x) => {
    const w = world(Object.assign({ lead: Object.assign({}, JOB), estimates: EST, flags: { materialOrderSteps: true }, globals: { NBD_XACT_CATALOG: CAT, PhotoEngine: { uploadFromFile: async (lead, file, tags, words) => { w.shot = [lead, file.name, words]; if (w.noPhoto) throw new Error('no signal'); return { id: 'ph1', url: '/a', thumbUrl: '/a' }; } } }, docs: { [O + 'o1']: PLANNED, [KITS + 'k1']: KIT } }, x));
    await w.tick(60);
    return w;
  };
  const P = '#materialOrders', act = (a) => '[data-mo-act="' + a + '"]', box = (n) => '[data-mo="' + n + '"]';

  section('The screen, switched off');
  {
    const w = await open({ flags: {} });
    ok('nothing is fetched and nothing is drawn', w.has('.pr-strip') && !w.has(P) && !w.fetched.length, w.fetched.join());
    await w.click('[data-pr-step="ordered"]'); await w.click('[data-pr-action="new-order"]'); await w.click('[data-pr-action="save-order"]');
    const made = Object.keys(w.docs).filter((k) => /orders\/new/.test(k)).map((k) => w.docs[k]);
    ok('the order form saves "ordered" the way it did', made.length === 1 && made[0].status === 'ordered' && made[0].orderedDate === TODAY);
  }

  section('The screen: check, kit, mark as ordered');
  const w = await open();
  {
    ok('a planned order asks to be checked', /Not ordered yet/.test(w.text(P)) && w.has(act('confirm')));
    await w.click(act('confirm')); await w.tick(30);
    ok('each line in whole units beside the estimate', /The estimate has 60 bundles\./.test(w.text(P)) && /Rounded up from 12\.4\./.test(w.text(P)) && w.el(box('line.1.qty')).value === '13', w.text(P));
    ok('what the estimate has and no order does', /On the estimate and on no order: 3 EA, Pipe bootSupplier/.test(w.text(P)));
    ok('supplier, address and note are filled in, the day is asked for', w.el(box('store')).value === 'Sample Supply' && w.el(box('address')).value === '12 Sample St' && w.el(box('notes')).value === 'Black boots.' && /No delivery day yet/.test(w.text('[data-mo-late]')));
    await w.click(act('add-kit'));
    ok('one tap adds the kit: per job, and per square by the roof on the estimate', w.el(box('line.2.qty')).value === '3' && w.el(box('line.3.qty')).value === '6' && !/on no order/.test(w.text(P)));
    await w.type(box('line.0.qty'), '60');
    ok('a changed line is checked as it is typed', w.text('[data-mo-said="0"]') === '');
    await w.type(box('deliveryDate'), '2027-03-16');
    ok('a delivery after the start day is said, not blocked', /after the start day/.test(w.text('[data-mo-late]')));
    await w.type(box('deliveryDate'), '2027-03-12');
    w.W.__deny = true; await w.click(act('ordered'));
    ok('a save that fails says so and keeps the form', /Not saved: no connection/.test(w.text(P)) && w.el(box('deliveryDate')).value === '2027-03-12' && w.docs[O + 'o1'].status === 'planned');
    w.W.__deny = false; await w.click(act('ordered')); await w.tick(30);
    const d = w.docs[O + 'o1'];
    ok('marked as ordered, today, with the day and the address', d.status === 'ordered' && d.orderedDate === TODAY && d.deliveryDate === '2027-03-12' && d.deliveryAddress === '12 Sample St' && d.items.map((i) => i.qty).join() === '60,13,3,6');
    ok('no price in the order', !MONEY.test(JSON.stringify(d)), JSON.stringify(d));
    ok('and the badge says so', w.text('#materialOrders .pr-head .mo-badge') === 'Materials: ordered');
  }

  section('The screen: it came in parts');
  {
    await w.click(act('delivery'));
    ok('it starts at what is missing, today, and who is signed in', w.el(box('came.0.qty')).value === '60' && w.el(box('date')).value === TODAY && w.el(box('by')).value === 'Pat Sample');
    await w.type(box('came.0.qty'), '40'); await w.type(box('came.3.qty'), '0'); await w.type(box('restDue'), '2027-03-14');
    w.el('[data-mo-photo]').files = [{ name: 'pallet.jpg' }];
    await w.click(act('save-part')); await w.tick(40);
    const d = w.docs[O + 'o1'], p = d.deliveries[0];
    ok('the part is saved with its photo, through the job\'s own photo upload', p.came.join() === '40|bundles|Sample shingles, Charcoal,13|pieces|Drip edge,3|EA|Pipe boot' && p.photoId === 'ph1' && w.shot.join() === 'job1,pallet.jpg,Material delivery');
    ok('the order says what is missing and when it is due', d.status === 'ordered' && d.deliveryDate === '2027-03-14' && /Still missing: 20 bundles, Sample shingles, Charcoal; 6 TUBE, Sealant/.test(w.text(P)) && w.text('#materialOrders .pr-head .mo-badge') === 'Materials: part delivered', w.text(P));
    w.noPhoto = true;
    await w.click(act('delivery')); w.el('[data-mo-photo]').files = [{ name: 'b.jpg' }];
    await w.click(act('save-part')); await w.tick(40);
    ok('a photo that fails does not lose the delivery', w.docs[O + 'o1'].status === 'delivered' && w.docs[O + 'o1'].deliveries.length === 2 && /The delivery is saved\. Its photo is not: no signal/.test(w.text(P)), w.text(P));
    ok('all here: delivered', w.text('#materialOrders .pr-head .mo-badge') === 'Materials: delivered');
    await w.click('[data-mo-act="drop-part"]'); await w.tick(30);
    ok('a delivery written down by mistake can be taken off', w.docs[O + 'o1'].deliveries.length === 1 && w.docs[O + 'o1'].status === 'ordered');
  }

  section('The screen: the order form, kits and a viewer');
  {
    const v = await open();
    await v.click('[data-pr-step="ordered"]'); await v.click('[data-pr-action="new-order"]'); await v.click('[data-pr-action="save-order"]'); await v.tick(60);
    const id = Object.keys(v.docs).find((k) => /orders\/new/.test(k)), made = v.docs[id];
    ok('"Ordered" in the order form is saved as planned, and the check opens', made.status === 'planned' && made.orderedDate === '' && v.has('[data-mo-form="confirm"]') && v.el(box('store')).value === 'ABC Supply', JSON.stringify(made));
    await v.click(act('close')); await v.click('[data-pr-action="edit-order"]'); await v.type('#prOrdNo', '77'); await v.type('#prOrdStatus', 'planned'); await v.click('[data-pr-action="save-order"]'); await v.tick(40);
    ok('editing an order in that form keeps its note', Object.keys(v.docs).some((k) => v.docs[k].orderNumber === '77' && (k !== O + 'o1' || v.docs[k].notes === 'Black boots.')) && v.docs[O + 'o1'].notes === 'Black boots.');
    await v.click(act('kits')); await v.click(act('new-kit')); await v.type(box('kit.name'), 'Nails'); await v.type(box('kit.0.name'), 'Coil nails $9'); await v.click(act('save-kit')); await v.tick(30);
    const kit = v.docs[Object.keys(v.docs).find((k) => k.startsWith(KITS + 'new'))];
    ok('a company saves its own kit, with no price in it', kit && kit.name === 'Nails' && kit.lines[0].name === 'Coil nails' && /Nails/.test(v.text(P)));
    const rep = await open({ claims: { role: 'sales_rep', companyId: 'co' }, docs: { [O + 'o1']: PLANNED, 'companies/co/materialKits/k1': KIT } });
    ok('a sales rep uses kits and does not change them', rep.has(act('add-kit')) && !rep.has(act('kits')));
    const eye = await open({ claims: { role: 'viewer', companyId: 'co' }, docs: { [O + 'o1']: Object.assign({}, PLANNED, { status: 'ordered', deliveryDate: '2027-03-09', deliveries: [{ id: 'd1', date: '2027-03-09', by: 'Pat', came: ['40|bundles|Sample shingles, Charcoal'], note: '', photoId: '' }] }) } });
    ok('a viewer reads it and has nothing to press', /Materials: late/.test(eye.text(P)) && /Still missing: 26 bundles/.test(eye.text(P)) && !eye.has('#materialOrders [data-mo-act]') && !eye.has('#materialOrders input'));
  }

  section('The board');
  {
    const card = (id) => '<div class="k-card" data-id="' + id + '"><div class="kc-tags"></div></div>', dash = card('job1') + card('job2') + '<table><tr class="crm-list-row" data-id="job1"><td class="cl-name"></td></tr></table>';
    const late = Object.assign({}, PLANNED, { status: 'ordered', deliveryDate: '2027-03-09' });
    const b = await open({ dash, lead: [JOB, Object.assign({}, JOB, { id: 'job2', stage: 'closed' })], docs: { [O + 'o1']: late, 'leads/job2/jobs/j1/orders/o1': late } });
    ok('the badge is on the job\'s card and its list row, not on a finished job', b.dom.document.querySelectorAll('.mo-card').map((e) => e.textContent).join() === 'Materials: late,Materials: late' && !b.dom.document.querySelectorAll('.k-card')[1].querySelector('.mo-card'), b.dom.document.body.innerHTML);
    b.W.__observe(); await b.tick();
    ok('drawing again does not add a second one', b.dom.document.querySelectorAll('.mo-card').length === 2);
    const off = await open({ dash, flags: {}, docs: { [O + 'o1']: late } });
    ok('switched off: no badge and nothing fetched', !off.has('.mo-card') && !off.fetched.length);
  }
  done();
})().catch((e) => { console.error(e); process.exitCode = 1; });
