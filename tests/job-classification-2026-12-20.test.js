#!/usr/bin/env node
/**
 * job-classification-2026-12-20.test.js — J-041: Job Type split into
 * Funding, Work Type, Trades and Loss Cause (Jo's locked spec, 2026-12-20).
 *
 * Locks: the pipeline-track derivation (and the crm-stages copy equal to it),
 * the Warranty applies defaults (never looser than #3562), the new required
 * fields, Insurance + Upgrade treated as insurance everywhere it is decided,
 * the additive migration map (section 6), the dry-run report (no writes, no
 * --apply, ids only by default), and the stage-gate sheet's new pickers.
 *
 * Run: node tests/job-classification-2026-12-20.test.js   (no deps, no DOM)
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const JC = require(path.join(ROOT, 'docs/pro/js/job-classification.js'));
const K = require(path.join(ROOT, 'functions/ky-insurance-law.js'));
const KB = require(path.join(ROOT, 'docs/pro/js/ky-insurance-law.js'));
const DRY = require(path.join(ROOT, 'scripts/job-classification-dry-run.js'));
const MAP = require(path.join(ROOT, 'scripts/job-classification-map.js'));

let src = fs.readFileSync(path.join(ROOT, 'docs/pro/js/crm-stages.js'), 'utf8');
src = src.replace(/export\s+function\s+/g, 'function ').replace(/export\s+const\s+/g, 'const ');
src += '\nthis.__out = { S, missingRequiredFields, warrantyCertRequired, effectiveWarrantyApplies, trackFromClassification, inferJobType, TRADES, tradeLabel, JOB_TYPE_META, WARRANTY_DEFAULT_ON, WARRANTY_DEFAULT_OFF, INSURANCE_FUNDING };';
const sandbox = { console, window: {} };
vm.runInNewContext(src, sandbox, { filename: 'crm-stages.js' });
const CS = sandbox.__out;

console.log('\nJ-041 JOB CLASSIFICATION');

console.log('\n— values and labels (spec §3) —');
ok('Funding values', eq(JC.FUNDING.map((o) => o.value), ['insurance_claim', 'retail', 'financed', 'insurance_plus_upgrade', 'warranty_no_charge']));
ok('Funding labels say Retail and Insurance + Upgrade', JC.fundingLabel('retail') === 'Retail' && JC.fundingLabel('insurance_plus_upgrade') === 'Insurance + Upgrade' && JC.fundingLabel('warranty_no_charge') === 'Warranty / No-Charge');
ok('Work Type values', eq(JC.WORK_TYPES.map((o) => o.value), ['full_replacement', 'partial_replacement', 'repair', 'maintenance', 'emergency_tarp', 'roof_check', 'warranty_callback', 'new_construction']));
ok('Work Type label is "Roof Check"', JC.workTypeLabel('roof_check') === 'Roof Check');
ok('Trades values', eq(JC.TRADES.map((o) => o.value), ['roofing', 'siding', 'gutters', 'fascia_soffit', 'windows_doors', 'fire_water_restoration', 'other']));
ok('crm-stages TRADES = job-classification TRADES', eq(CS.TRADES.map((t) => t.value), JC.TRADES.map((t) => t.value)));
ok('Loss Cause values', eq(JC.LOSS_CAUSES.map((o) => o.value), ['hail', 'wind', 'hail_and_wind', 'age_wear', 'leak_water', 'tree_impact', 'fire', 'other']));
ok('Property values, default Residential', eq(JC.PROPERTY_CLASSES.map((o) => o.value), ['residential', 'commercial', 'multi_family_hoa']) && JC.propertyLabel('') === 'Residential');
ok('old trade values still read: roof, paint, skylights', CS.tradeLabel('roof') === 'Roofing' && CS.tradeLabel('paint') === 'Paint' && CS.tradeLabel('skylights') === 'Skylights' && JC.tradeLabel('windows') === 'Windows / Doors');
ok('cash track labelled Retail', CS.JOB_TYPE_META.cash.label === 'Retail');
const jcSrc = fs.readFileSync(path.join(ROOT, 'docs/pro/js/job-classification.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'scripts/job-classification-map.js'), 'utf8');
ok('no "Roof Inspection" label and no "matching" anywhere in the new lists', !/label:\s*'[^']*Roof Inspection/i.test(jcSrc) && !/matching/i.test(jcSrc));

console.log('\n— pipeline track (spec §4) —');
const T = (f, w, cur) => JC.deriveTrack(f, w, cur);
ok('insurance_claim → insurance', T('insurance_claim', 'full_replacement') === 'insurance');
ok('insurance_plus_upgrade → insurance (even with a repair)', T('insurance_plus_upgrade', 'repair') === 'insurance');
ok('warranty_callback work → warranty', T('retail', 'warranty_callback') === 'warranty');
ok('warranty_no_charge funding → warranty', T('warranty_no_charge', 'repair') === 'warranty');
ok('financed → finance', T('financed', 'full_replacement') === 'finance');
ok('retail repair / maintenance / tarp / roof check → service', ['repair', 'maintenance', 'emergency_tarp', 'roof_check'].every((w) => T('retail', w) === 'service'));
ok('retail replacement / new construction → cash (Retail)', ['full_replacement', 'partial_replacement', 'new_construction'].every((w) => T('retail', w) === 'cash'));
ok('both blank → jobType kept as it is', T('', '', 'finance') === 'finance' && T('', '', '') === '' && T(null, undefined, undefined) === '');
const Fs = [''].concat(JC.FUNDING.map((o) => o.value));
const Ws = [''].concat(JC.WORK_TYPES.map((o) => o.value));
let same = true;
Fs.forEach((f) => Ws.forEach((w) => { ['', 'cash', 'insurance'].forEach((c) => { if (JC.deriveTrack(f, w, c) !== CS.trackFromClassification(f, w, c)) same = false; }); }));
ok('crm-stages trackFromClassification equals deriveTrack on every combination', same);
ok('crm-stages default lists equal job-classification', eq(CS.WARRANTY_DEFAULT_ON, JC.WARRANTY_ON) && eq(CS.WARRANTY_DEFAULT_OFF, JC.WARRANTY_OFF) && eq(CS.INSURANCE_FUNDING, JC.INSURANCE_FUNDING));
ok('inferJobType reads Funding + Work Type when jobType is blank', CS.inferJobType({ fundingType: 'insurance_plus_upgrade' }) === 'insurance' && CS.inferJobType({ fundingType: 'retail', workType: 'repair' }) === 'service');
ok('inferJobType keeps a stored jobType', CS.inferJobType({ jobType: 'cash', fundingType: 'insurance_claim' }) === 'cash');

console.log('\n— Warranty applies defaults (spec §5) —');
ok('default ON for replacement and new construction', JC.warrantyDefault('full_replacement') === true && JC.warrantyDefault('partial_replacement') === true && JC.warrantyDefault('new_construction') === true);
ok('default OFF for repair-like work and callbacks', ['repair', 'maintenance', 'emergency_tarp', 'roof_check', 'warranty_callback'].every((w) => JC.warrantyDefault(w) === false));
ok('no Work Type → no default', JC.warrantyDefault('') === null);
const E = CS.effectiveWarrantyApplies;
ok('replacement, never touched → counts as ticked', E({ workType: 'full_replacement' }) === true);
ok('replacement, a person unticked it → unticked', E({ workType: 'full_replacement', warrantyApplies: false, warrantyAppliesManual: true }) === false);
ok('repair, never touched → the stored box (unticked)', E({ workType: 'repair' }) === false);
ok('repair with a stored tick from #3562 → still ticked (never looser)', E({ workType: 'repair', warrantyApplies: true }) === true);
ok('no Work Type → the stored box, as before', E({ warrantyApplies: true }) === true && E({}) === false);
const closedRetail = (extra) => Object.assign({ id: 'L1', stage: 'closed', jobType: 'cash', jobValue: 5000, contractFiledAt: 'x', permitFiledAt: 'x', scheduledDate: '2026-12-01' }, extra);
ok('Retail full replacement with no estimate needs the warranty cert at Closed', CS.missingRequiredFields(closedRetail({ fundingType: 'retail', workType: 'full_replacement', trades: ['roofing'] }), { estimates: [] }).includes('warrantyCertFiledAt'));
ok('... unless a person unticked Warranty applies', !CS.missingRequiredFields(closedRetail({ fundingType: 'retail', workType: 'full_replacement', trades: ['roofing'], warrantyApplies: false, warrantyAppliesManual: true }), { estimates: [] }).includes('warrantyCertFiledAt'));
const svc = { id: 'L2', stage: 'closed', jobType: 'service', fundingType: 'retail', workType: 'repair', trades: ['roofing'], contractFiledAt: 'x', permitFiledAt: 'x', scheduledDate: '2026-12-01' };
ok('a Retail repair closes without a warranty cert', !CS.missingRequiredFields(svc, { estimates: [] }).includes('warrantyCertFiledAt'));
ok('a warranty callback never needs a new cert, even ticked', CS.warrantyCertRequired({ id: 'L3', jobType: 'warranty', workType: 'warranty_callback', warrantyApplies: true, warrantyAppliesManual: true }, { estimates: [] }) === false);
ok('#3562 unchanged without the new fields: unticked repair estimate on cash closes', !CS.missingRequiredFields(closedRetail({ trades: ['roof'] }), { estimates: [{ id: 'e', leadId: 'L1', workKind: 'repair', rows: [] }] }).includes('warrantyCertFiledAt'));

console.log('\n— required fields (spec §3.1–3.3) —');
const m = (lead) => CS.missingRequiredFields(lead, { estimates: [] });
ok('Contract Signed asks for Funding', m({ stage: 'contract_signed', jobType: 'cash', jobValue: 100 }).includes('fundingType'));
ok('Service Approved asks for Funding', m({ stage: 'service_approved', jobType: 'service', jobValue: 100 }).includes('fundingType'));
ok('Funding set → not asked', !m({ stage: 'contract_signed', jobType: 'cash', jobValue: 100, fundingType: 'retail' }).includes('fundingType'));
ok('an estimate stage asks for Work Type and Trades', ['estimate_sent_cash', 'estimate_submitted', 'service_quoted'].every((st) => { const r = m({ stage: st, jobType: st === 'service_quoted' ? 'service' : st === 'estimate_submitted' ? 'insurance' : 'cash', jobValue: 1, estimateAmount: 1, deductibleOrOwedByHO: 0 }); return r.includes('workType') && r.includes('trades'); }));
ok('empty trades [] counts as missing; one trade is enough', m({ stage: 'estimate_sent_cash', jobType: 'cash', jobValue: 1, workType: 'repair', trades: [] }).includes('trades') && !m({ stage: 'estimate_sent_cash', jobType: 'cash', jobValue: 1, workType: 'repair', trades: ['gutters'] }).includes('trades'));
ok('stages before an estimate ask for none of them', m({ stage: 'inspected', jobType: 'cash' }).length === 0);

console.log('\n— Insurance + Upgrade is insurance (ky-insurance-law, both copies) —');
[K, KB].forEach((L, i) => {
  const tag = i ? 'browser' : 'server';
  ok(tag + ': isInsurance on Funding insurance_plus_upgrade', L.isInsurance({ fundingType: 'insurance_plus_upgrade' }) === true);
  ok(tag + ': isInsurance on Funding insurance_claim', L.isInsurance({ fundingType: 'insurance_claim' }) === true);
  ok(tag + ': Retail alone is not insurance', L.isInsurance({ fundingType: 'retail' }) === false);
  ok(tag + ': claim panel is full for Insurance + Upgrade on a cash track', L.claimPanelMode({ jobType: 'cash', fundingType: 'insurance_plus_upgrade' }) === 'full');
});
ok('the two ky-insurance-law copies are byte-identical', fs.readFileSync(path.join(ROOT, 'functions/ky-insurance-law.js'), 'utf8') === fs.readFileSync(path.join(ROOT, 'docs/pro/js/ky-insurance-law.js'), 'utf8'));
const depSrc = fs.readFileSync(path.join(ROOT, 'functions/deposit-rule.js'), 'utf8');
ok('deposit rule passes fundingType to isInsurance', /fundingType: lead\.fundingType/.test(depSrc));

console.log('\n— migration map (spec §6, additive) —');
const P = (rec, est) => MAP.proposeClassification(rec, { estimate: est });
let r = P({ jobType: 'insurance', subType: 'storm_hail', damageType: 'Roof - Hail' }, { workKind: 'replacement' });
ok('insurance + replacement estimate → insurance_claim / full_replacement / hail / roofing', r.proposed.fundingType === 'insurance_claim' && r.proposed.workType === 'full_replacement' && r.proposed.lossCause === 'hail' && eq(r.proposed.trades, ['roofing']) && !r.review.length);
ok('legacyJobType keeps the original exactly', r.proposed.legacyJobType === 'insurance' && P({ jobType: 'Insurance' }).proposed.legacyJobType === 'Insurance');
ok('jobType, subType and damageType are never proposed', !('jobType' in r.proposed) && !('subType' in r.proposed) && !('damageType' in r.proposed));
r = P({ jobType: 'insurance' }, { tier: 'Better' });
ok('insurance + a roof tier → full_replacement', r.proposed.workType === 'full_replacement');
r = P({ jobType: 'insurance', damageType: 'Roof Replacement' });
ok('insurance with no estimate → Work Type left for review (hint named)', !r.proposed.workType && r.review.some((x) => /Work Type/.test(x) && /Full Replacement/.test(x)));
r = P({ jobType: 'cash', subType: 'partial' });
ok('cash partial → retail / partial_replacement', r.proposed.fundingType === 'retail' && r.proposed.workType === 'partial_replacement');
r = P({ jobType: 'cash', damageType: 'Gutter Cleaning' });
ok('cash, no sub-type → Work Type from damage type (maintenance)', r.proposed.workType === 'maintenance' && eq(r.proposed.trades, ['gutters']));
r = P({ jobType: 'finance', subType: 'in_house' }, { workKind: 'repair' });
ok('finance → financed, lenderKind from sub-type, repair from estimate', r.proposed.fundingType === 'financed' && r.proposed.lenderKind === 'in_house' && r.proposed.workType === 'repair');
r = P({ jobType: 'warranty', subType: 'workmanship' });
ok('warranty → warranty_no_charge / warranty_callback (sub-type kept as is)', r.proposed.fundingType === 'warranty_no_charge' && r.proposed.workType === 'warranty_callback');
r = P({ jobType: 'warranty', amountPaid: 250 });
ok('warranty that shows a payment → Retail, flagged', r.proposed.fundingType === 'retail' && r.review.length === 1);
r = P({ jobType: 'service', subType: 'inspection' });
ok('service inspection → retail / roof_check', r.proposed.fundingType === 'retail' && r.proposed.workType === 'roof_check');
r = P({ jobType: 'service', subType: 'repair', claimNumber: 'ABC123' });
ok('service with a claim number → Funding left for review', !r.proposed.fundingType && r.proposed.workType === 'repair' && r.review.some((x) => /Funding/.test(x)));
r = P({ jobType: 'repair' });
ok('repair → retail / repair', r.proposed.fundingType === 'retail' && r.proposed.workType === 'repair');
r = P({ jobType: '', insCarrier: 'State Farm', damageType: 'Storm Damage' });
ok('blank type + carrier → insurance_claim; Storm Damage cause left for review', r.proposed.fundingType === 'insurance_claim' && !r.proposed.lossCause && r.review.some((x) => /Storm damage/.test(x)));
r = P({ jobType: '', loanAmount: 12000 });
ok('blank type + loan → financed', r.proposed.fundingType === 'financed');
r = P({ jobType: '', notes: 'Category: Roof Repair or Maintenance · ZIP 45202' });
ok('blank type, no signs → Retail (Jo, 2026-12-20), not listed for Funding; Work Type from the Thumbtack Category line', r.proposed.fundingType === 'retail' && r.proposed.workType === 'repair' && !r.review.some((x) => /Funding/.test(x)));
r = P({ jobType: 'gutterz' });
ok('an unknown job type is listed for review, never guessed', r.review.some((x) => /Unknown job type/.test(x)) && r.proposed.legacyJobType === 'gutterz');
ok('subType → Loss Cause table', ['storm_hail', 'storm_wind', 'storm_combo', 'fire', 'water', 'other'].map((s) => P({ jobType: 'insurance', subType: s }).proposed.lossCause).join() === 'hail,wind,hail_and_wind,fire,leak_water,other');
r = P({ jobType: 'cash', subType: 'repair', trades: ['roof', 'paint'], damageType: 'Full Exterior' });
ok('trades only added: roof → roofing, paint kept, siding + gutters added', eq(r.proposed.trades, ['roofing', 'paint', 'siding', 'gutters']));
r = P({ jobType: 'cash', subType: 'repair', fundingType: 'insurance_claim', workType: 'repair' });
ok('a field a person set is never proposed; a disagreement is a conflict', !r.proposed.fundingType && r.conflicts.some((x) => /fundingType/.test(x)));
r = P({ jobType: 'cash', fundingType: 'insurance_claim' });
ok('old Job Type changed by hand after Funding → flagged', r.conflicts.some((x) => /jobType is cash/.test(x)));
const rec = { jobType: 'insurance', subType: 'storm_wind', damageType: 'Roof - Wind' };
const first = P(rec, { workKind: 'replacement' });
const second = P(Object.assign({}, rec, first.proposed), { workKind: 'replacement' });
ok('running it twice proposes nothing new (idempotent)', Object.keys(second.proposed).length === 0 && !second.conflicts.length, JSON.stringify(second));
ok('damage type with no rule → listed for review', P({ jobType: 'cash', subType: 'repair', damageType: 'Hole in the wall' }).review.some((x) => /maps to nothing/.test(x)));

console.log('\n— dry-run report —');
ok('--apply / --write are refused', ['--apply', '--write', '--yes'].every((f) => { try { DRY.parseArgs([f]); return false; } catch (e) { return /dry run only/.test(e.message); } }));
const input = {
  leads: [
    { id: 'a1', companyId: 'c1', firstName: 'Pat', lastName: 'Lee', phone: '5135550100', email: 'p@example.com', jobType: 'insurance', subType: 'storm_hail', primaryEstimateId: 'e1' },
    { id: 'a2', companyId: 'c1', firstName: 'Sam', lastName: 'Ray', jobType: '', damageType: 'Storm Damage' },
    { id: 'b1', companyId: 'c2', jobType: 'cash' },
  ],
  jobs: [{ id: 'j1', leadId: 'a1', jobType: 'insurance', subType: 'storm_hail' }],
  estimates: [{ id: 'e1', leadId: 'a1', workKind: 'replacement' }],
};
const rep = DRY.analyze(input, { company: 'c1' });
ok('reads leads and their jobs for one company', rep.leads === 2 && rep.jobs === 1 && rep.records === 3);
ok('the primary estimate decides Work Type', rep.rows[0].proposed.workType === 'full_replacement');
ok('counts by old job type', rep.byOldJobType.insurance === 2 && rep.byOldJobType['(blank)'] === 1);
const md = DRY.toMarkdown(rep, { source: 'test', at: 'now' });
ok('report says nothing was written', /Nothing was written/.test(md));
ok('report lists the record left for review by id', /leads\/a2/.test(md) && /Left blank for review/.test(md));
ok('no names, phone or email unless --names; never phone or email', !/Pat|Sam|5135550100|example\.com/.test(md));
const mdN = DRY.toMarkdown(DRY.analyze(input, { company: 'c1', names: true }), { source: 'test' });
ok('--names adds first name + last initial only', /Sam R\./.test(mdN) && !/Ray|5135550100|example\.com/.test(mdN));
const dsrc = fs.readFileSync(path.join(ROOT, 'scripts/job-classification-dry-run.js'), 'utf8');
ok('the script has no write call', !/\.(set|update|add|delete|commit)\(/.test(dsrc.replace(/\.add\(e\)/g, '')));

console.log('\n— stage-gate sheet pickers —');
global.window = { NBDJobClass: JC };
const SGS = require(path.join(ROOT, 'docs/pro/js/stage-gate-sheet.js'));
delete global.window;
const fields = SGS.planFields({}, ['fundingType', 'workType', 'trades'], {});
ok('Funding / Work Type are single picks, Trades a multi-pick', fields.map((f) => f.kind).join() === 'choice,choice,multi');
let res = SGS.buildPatch({ jobType: 'cash', trades: ['roof'] }, 'estimate_sent_cash', fields, { fundingType: 'insurance_plus_upgrade', workType: 'full_replacement', trades: ['gutters'] });
ok('patch carries the picks, trades added to what was there', res.ok && res.patch.fundingType === 'insurance_plus_upgrade' && eq(res.patch.trades, ['roof', 'gutters']));
ok('patch sets the derived track', res.patch.jobType === 'insurance');
res = SGS.buildPatch({}, 'estimate_sent_cash', fields, { fundingType: 'nope', workType: 'repair', trades: ['gutters'] });
ok('a value off the list is refused', !res.ok && res.field === 'fundingType');
res = SGS.buildPatch({}, 'estimate_sent_cash', fields, { fundingType: 'retail', workType: 'repair', trades: [] });
ok('no trade picked is refused', !res.ok && res.field === 'trades');

console.log('\n9. Migrate (the write step: dry by default, guarded, backed up)');
const MIG = require(path.join(ROOT, 'scripts/job-classification-migrate.js'));
const throwsMsg = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
ok('--apply without --expect is refused', throwsMsg(() => MIG.parseArgs(['--rest', 'p', '--company', 'c', '--backup', 'b.json', '--apply']), /--expect/));
ok('no --backup is refused', throwsMsg(() => MIG.parseArgs(['--rest', 'p', '--company', 'c']), /--backup/));
ok('no --company is refused', throwsMsg(() => MIG.parseArgs(['--rest', 'p', '--backup', 'b.json']), /--company/));
ok('dry by default', MIG.parseArgs(['--rest', 'p', '--company', 'c', '--backup', 'b.json']).apply === false);
ok('toValue: null, string, array, boolean', JSON.stringify(MIG.toValue(null)) === '{"nullValue":null}' && MIG.toValue('retail').stringValue === 'retail'
  && MIG.toValue(['roofing']).arrayValue.values[0].stringValue === 'roofing' && MIG.toValue(true).booleanValue === true);
const mkRec = (o, name) => { Object.defineProperty(o, '_name', { value: name }); Object.defineProperty(o, '_updateTime', { value: 't1' }); return o; };
const mIn = { leads: [mkRec({ id: 'L1', companyId: 'c1', jobType: '', trades: ['roof'] }, 'n/L1'), mkRec({ id: 'L2', companyId: 'c1', jobType: 'cash', fundingType: 'retail', workType: 'repair', trades: ['roofing'], legacyJobType: 'cash' }, 'n/L2')],
  jobs: [mkRec({ id: 'j1', leadId: 'L1', jobType: '' }, 'n/L1/j1')], estimates: [] };
const mRep = DRY.analyze(mIn, { company: 'c1' });
const byPath = { 'leads/L1': mIn.leads[0], 'leads/L2': mIn.leads[1], 'leads/L1/jobs/j1': mIn.jobs[0] };
const writes = MIG.plan(mRep, byPath);
ok('a record with nothing to add is not written', !writes.some((w) => w.path === 'leads/L2'));
ok('jobs are written before leads', writes[0].isJob === true && writes[writes.length - 1].isJob === false);
const wL1 = writes.find((w) => w.path === 'leads/L1');
ok('no job type, no claim or loan → Retail; legacy kept; trade alias normalized', wL1.write.fundingType === 'retail' && wL1.write.legacyJobType === '' && eq(wL1.write.trades, ['roofing']));
ok('backup keeps each old value, absent marked', wL1.before.fundingType.$absent === true && eq(wL1.before.trades, ['roof']));
ok('only the write keys, never jobType / subType / damageType', writes.every((w) => Object.keys(w.write).every((k) => MIG.WRITE_KEYS.includes(k))));
ok('precondition and doc name carried', wL1.name === 'n/L1' && wL1.updateTime === 't1');
ok('a pending referral on a paid lead is a risk', eq(MIG.referralRisks([{ id: 'a', referralRewardStatus: 'pending', paidInFull: true }, { id: 'b', referralRewardStatus: 'pending', stage: 'lead' }], []), ['a']));
ok('... or on a closed job of that lead', eq(MIG.referralRisks([{ id: 'b', referralRewardStatus: 'pending', stage: 'lead' }], [{ leadId: 'b', stage: 'closed' }]), ['b']));
ok('no referral, no risk', MIG.referralRisks([{ id: 'c', paidInFull: true }], []).length === 0);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
