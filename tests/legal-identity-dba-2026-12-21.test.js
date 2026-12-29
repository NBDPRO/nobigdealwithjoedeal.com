/**
 * legal-identity-dba-2026-12-21.test.js — J-053 (Joe 2026-12-21: "Take d/b/a off" and "build a better system in the
 * CRM that allows set up of dbas in the system for auto contract formatting").
 *
 *   A  clause-set.js identityFor / dbaFor / describeParty / partyFor / signerLineFor: the d/b/a prints only with the
 *      switch on, on a ticked paper, in a state the d/b/a lists. Everything else names the legal entity alone.
 *   B  NBD stays as it is: its signer line is NBDDocGen.NBD_REP_SIGNER to the byte; no d/b/a by default.
 *   C  company-profile.js: NBD's merged brand reads as its identity, and another company never inherits it.
 *   D  Signed paper (the real generator): a company that sets its signer prints "<signer>, <title>, <entity>"
 *      instead of "Authorized <seal> Representative"; one that has not keeps the old line.
 *   D2 Lincoln 2026-12-22: a signed-in company with no legal name never prints NBD's signer (change order, scope,
 *      supplement, completion, work authorization, lien waiver); the NBD account and pre-sign-in are unchanged.
 *   E  The Settings panel's pure half: parse, collect (and its refusals), previews.
 *   F  The lazy panel is loaded.
 *
 * Run: node tests/legal-identity-dba-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('./helpers/clause-v1-harness');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + detail : '')); }
}
function section(n) { console.log('\n' + n); }
const read = (p) => fs.readFileSync(path.join(H.ROOT, p), 'utf8').replace(/\r\n/g, '\n');

const CS = require('../functions/clause-set.js');
const LIS = require('../docs/pro/js/legal-identity-settings.js');
const NBD_LLC = 'No Big Deal Solutions LLC';
const NBD_DBA = 'No Big Deal Home Solutions';

section('A. identity, d/b/a and the party line');
{
  const nbd = CS.identityFor({}, true);
  ok('NBD defaults: the LLC, LLC, Kentucky, Jonathan Deal, Managing Member', nbd.entity === NBD_LLC && nbd.entityType === 'llc'
    && nbd.formationState === 'KY' && nbd.signer === 'Jonathan Deal' && nbd.signerTitle === 'Managing Member', JSON.stringify(nbd));
  ok('NBD defaults: printing off, no d/b/a list', nbd.dbaPrint === false && nbd.dbas.length === 0);
  ok('another company gets none of NBD\'s identity', JSON.stringify(CS.identityFor({ legalName: 'Oaks Roofing' }, false))
    === JSON.stringify({ isNbd: false, entity: 'Oaks Roofing', entityType: '', formationState: '', signer: '', signerTitle: '', dbas: [], dbaPrint: false, dbaOn: CS.DBA_KINDS }));
  ok('the older single dbaName is listed with no state', JSON.stringify(CS.dbaListOf({ dbaName: NBD_DBA })) === JSON.stringify([{ name: NBD_DBA, states: [] }]));

  const on = (extra) => Object.assign({ dbaPrint: true, dbas: [{ name: NBD_DBA, states: ['KY'] }] }, extra || {});
  const dba = (brand, opts) => CS.dbaFor(CS.identityFor(brand, true), opts);
  ok('switch off: no d/b/a, even with a state listed', dba(on({ dbaPrint: false }), { state: 'KY', kind: 'contract' }) === '');
  ok('switch on, KY job, KY listed: the d/b/a', dba(on(), { state: 'KY', kind: 'contract' }) === NBD_DBA);
  ok('switch on, OH job, only KY listed: none', dba(on(), { state: 'OH', kind: 'contract' }) === '');
  ok('switch on, state not read: none (fail closed)', dba(on(), { state: '', kind: 'contract' }) === '' && dba(on(), {}) === '');
  ok('switch on, ALL listed: every state, an unread one too', dba(on({ dbas: [{ name: NBD_DBA, states: ['ALL'] }] }), { state: 'OH' }) === NBD_DBA
    && dba(on({ dbas: [{ name: NBD_DBA, states: ['ALL'] }] }), { state: '' }) === NBD_DBA);
  ok('switch on, the kind of paper not ticked: none', dba(on({ dbaOn: ['forms'] }), { state: 'KY', kind: 'cancelNotice' }) === ''
    && dba(on({ dbaOn: ['forms'] }), { state: 'KY', kind: 'forms' }) === NBD_DBA);
  ok('the older dbaName never prints, even with the switch on', dba({ dbaPrint: true, dbaName: NBD_DBA }, { state: 'KY' }) === '');
  ok('a dbaPrint that is not exactly true is off', dba(on({ dbaPrint: 'yes' }), { state: 'KY' }) === '' && dba(on({ dbaPrint: 1 }), { state: 'KY' }) === '');
  ok('a d/b/a equal to the legal name is never printed twice', dba(on({ dbas: [{ name: NBD_LLC, states: ['ALL'] }] }), { state: 'KY' }) === '');
  ok('junk states and names are dropped; at most five d/b/a names', CS.dbaListOf({ dbas: [{ name: ' A ', states: ['ky', 'XX', 'ky'] }, { name: '', states: ['OH'] }, null,
    { name: 'B' }, { name: 'C' }, { name: 'D' }, { name: 'E' }, { name: 'F' }] }).map((d) => d.name + ':' + d.states.join('/')).join(',') === 'A:KY,B:,C:,D:,E:');

  const p = CS.partyFor({}, true, { state: 'KY', kind: 'contract' });
  ok('NBD party line: the LLC alone, "a Kentucky limited liability company"', p.nameLine === NBD_LLC && p.dba === ''
    && p.description === NBD_LLC + ', a Kentucky limited liability company' && p.signerLabel === NBD_LLC + ' - By: Jonathan Deal, Managing Member', JSON.stringify(p));
  const pOn = CS.partyFor(on(), true, { state: 'KY', kind: 'contract' });
  ok('d/b/a on: "<LLC> d/b/a <name>" and "..., doing business as <name>"', pOn.nameLine === NBD_LLC + ' d/b/a ' + NBD_DBA
    && pOn.description === NBD_LLC + ', a Kentucky limited liability company, doing business as ' + NBD_DBA);
  const oaks = CS.partyFor({ legalName: 'Oaks', entityName: 'Oaks Roofing LLC', entityType: 'llc', formationState: 'oh', signerName: 'Sam Oak', signerTitle: 'Owner' }, false);
  ok('another company: "an Ohio limited liability company", its own signer', oaks.description === 'Oaks Roofing LLC, an Ohio limited liability company'
    && oaks.byLine === 'By: Sam Oak, Owner' && !/No Big Deal|Jonathan/.test(JSON.stringify(oaks)));
  ok('a sole proprietor or an unset type prints the name alone', CS.partyFor({ entityName: 'Pat Roofs', entityType: 'sole_proprietor', formationState: 'KY' }, false).description === 'Pat Roofs'
    && CS.partyFor({ entityName: 'Pat Roofs', formationState: 'KY' }, false).description === 'Pat Roofs');
  ok('a company with no signer keeps the blank "By:" line', CS.partyFor({ entityName: 'X LLC', signerTitle: 'Owner' }, false).byLine === 'By: ______________, Owner');
}

section('B. NBD stays as it is');
{
  const REP = H.docs({}).win.NBDDocGen.NBD_REP_SIGNER;
  ok('NBD signer line from its identity is NBD_REP_SIGNER to the byte', !!REP && CS.signerLineFor({}, true) === REP, CS.signerLineFor({}, true));
  ok('NBD with the merged defaults (dbaName on the brand) still prints no d/b/a', CS.partyFor({ legalName: NBD_DBA, entityName: NBD_LLC, dbaName: NBD_DBA, signerTitle: 'Managing Member' }, true, { state: 'KY' }).nameLine === NBD_LLC);
  ok('another company with no signer, title or legal name gets no signer line', CS.signerLineFor({ legalName: 'Oaks' }, false) === '' && CS.signerLineFor({ entityName: 'Oaks LLC', signerTitle: 'Owner' }, false) === '');
  ok('another company with all three gets "<signer>, <title>, <entity>"', CS.signerLineFor({ entityName: 'Oaks Roofing LLC', signerName: 'Sam Oak', signerTitle: 'Owner' }, false) === 'Sam Oak, Owner, Oaks Roofing LLC');
  ok('clause-set.js: the server copy is the browser copy', read('docs/pro/js/clause-set.js') === read('functions/clause-set.js') && read('docs/pro/js/clause-set-text.js') === read('functions/clause-set-text.js'));
  const txt = require('../functions/clause-set-text.js').CLAUSES['PARTY-1'];
  ok('PARTY-1 v2 prints {{party}} for NBD and for another company; no d/b/a typed in', txt.version === 2 && txt.parts.every((x) => x.text.indexOf('**{{party}}**') !== -1) && !/doing business as|d\/b\/a/.test(JSON.stringify(txt)));
}

section('C. company-profile.js defaults and tenant blanking');
{
  const env = H.docs({});
  const D = env.win.NBD_COMPANY_PROFILE_DEFAULTS.brand;
  ok('NBD defaults set no d/b/a switch or list (boot bytes: identityFor fills NBD\'s own identity)', !('dbaPrint' in D) && !('dbas' in D) && !('dbaOn' in D));
  const merged = CS.identityFor(D, true);
  ok('NBD\'s merged brand reads as the LLC, LLC, Kentucky, Jonathan Deal, Managing Member, no d/b/a printing', merged.entity === NBD_LLC && merged.entityType === 'llc'
    && merged.formationState === 'KY' && merged.signer === 'Jonathan Deal' && merged.signerTitle === 'Managing Member' && merged.dbaPrint === false, JSON.stringify(merged));
  // 2026-12-25: the six identity fields left _IDENTITY_TOP (boot byte budget). Blanking only matters for a key NBD
  // defaults, and none of the six is defaulted, so another company never inherits NBD's values.
  ok('NBD defaults set none of the new identity fields, so another company cannot inherit them', ['entityType', 'formationState', 'signerName', 'dbas', 'dbaPrint', 'dbaOn'].every((k) => !(k in D)));
}

section('D. signed paper through the real generator');
{
  const v = H.VARIANTS.oh_cash;
  const nbd = H.docs({});
  const nbdCo = H.render(nbd, 'renderCertificateOfCompletion', v, {});
  ok('NBD completion certificate: Jonathan Deal, Managing Member, No Big Deal Solutions LLC', nbdCo.indexOf('Jonathan Deal, Managing Member, No Big Deal Solutions LLC') !== -1);
  const base = { legalName: 'Oaks Roofing', seal: 'OAKS', colors: {}, contact: { email: 'a@oaks.test', phone: '(513) 555-0100' } };
  const unset = H.docs({ brand: Object.assign({}, base) });
  const coUnset = H.render(unset, 'renderCertificateOfCompletion', v, {});
  ok('a company that has not set its signer keeps "Authorized OAKS Representative"', coUnset.indexOf('Authorized OAKS Representative') !== -1 && !/Jonathan Deal|No Big Deal Solutions/.test(coUnset));
  const set = H.docs({ brand: Object.assign({}, base, { entityName: 'Oaks Roofing LLC', signerName: 'Sam Oak', signerTitle: 'Owner' }) });
  const coSet = H.render(set, 'renderCertificateOfCompletion', v, {});
  ok('a company that set its signer: "Sam Oak, Owner, Oaks Roofing LLC" on the completion certificate', coSet.indexOf('Sam Oak, Owner, Oaks Roofing LLC') !== -1 && coSet.indexOf('Authorized OAKS Representative') === -1);
  const ctSet = H.render(set, 'renderContract', v, {});
  ok('...and "Contractor - Sam Oak, Owner, Oaks Roofing LLC" on the contract', ctSet.indexOf('Contractor - Sam Oak, Owner, Oaks Roofing LLC') !== -1, (ctSet.match(/Contractor - [^<]{0,60}/) || [''])[0]);
  // Joe 2026-12-21 ("Yes, match contracts"): change orders, scopes of work and supplement requests sign the same way.
  const NBD_LINE = 'Contractor — Jonathan Deal, Managing Member, No Big Deal Solutions LLC';
  ['renderChangeOrder', 'renderScopeOfWork', 'renderSupplementRequest'].forEach((m) => {
    const hN = H.render(nbd, m, v, {}), hU = H.render(unset, m, v, {}), hS = H.render(set, m, v, {});
    ok(m + ': NBD signs "' + NBD_LINE + '", not the brand', hN.indexOf(NBD_LINE) !== -1 && hN.indexOf('Contractor — No Big Deal Home Solutions') === -1);
    ok(m + ': a company with no signer set keeps "Contractor — <company>"', /Contractor — Oaks Roofing</.test(hU) && !/Jonathan Deal/.test(hU), (hU.match(/Contractor — [^<]{0,60}/) || [''])[0]);
    ok(m + ': a company with its signer set signs "Contractor — Sam Oak, Owner, Oaks Roofing LLC"', hS.indexOf('Contractor — Sam Oak, Owner, Oaks Roofing LLC') !== -1);
  });
  const odd = H.docs({ brand: Object.assign({}, base, { entityName: 'A<b>&C LLC', signerName: 'Sam', signerTitle: 'Owner' }) });
  const hOdd = H.render(odd, 'renderChangeOrder', v, {});
  ok('the signer line from Settings is escaped on the paper', hOdd.indexOf('Contractor — Sam, Owner, A&lt;b&gt;&amp;C LLC') !== -1 && hOdd.indexOf('A<b>') === -1);
  ok('the generator answers the same signer line clause-set.js does', set.win.NBDDocGen._companySignerLine() === 'Sam Oak, Owner, Oaks Roofing LLC' && nbd.win.NBDDocGen._companySignerLine() === CS.signerLineFor({}, true));
}

section('D2. a signed-in company with no legal name never prints NBD\'s signer (Lincoln 2026-12-22)');
{
  const v = H.VARIANTS.oh_cash;
  const signIn = (env, uid) => { env.win._user = { uid }; env.win._userClaims = { companyId: uid, user_id: uid }; return env; };
  const libEnv = (uid) => { const e = H.docs({}); H.load(e, 'docs/pro/js/document-generator-library.js'); return uid ? signIn(e, uid) : e; };
  const other = libEnv('otherCompany1');
  ok('the gate: a signed-in non-NBD account with NBD\'s default brand is not NBD', other.win.NBDDocGen._nbdGate().isNbd === false);
  ['renderChangeOrder', 'renderScopeOfWork', 'renderSupplementRequest', 'renderCertificateOfCompletion', 'renderWorkAuthorization'].forEach((m) => {
    const h = H.render(other, m, v, {});
    ok(m + ': no "Jonathan Deal" and no "No Big Deal Solutions LLC"', !/Jonathan Deal|No Big Deal Solutions LLC/.test(h), (h.match(/.{30}(Jonathan Deal|No Big Deal Solutions LLC).{10}/) || [''])[0]);
  });
  const lw = String(other.win.NBDDocGen.getHTML('lien_waiver', { homeownerName: 'Jane Smith', address: H.OH_ADDR, amount: '1000', companyProfile: H.profileFor(other.win, H.BIZ_ADDR) }));
  ok('lien waiver (library repLine): no "Jonathan Deal" and no "No Big Deal Solutions LLC"', !/Jonathan Deal|No Big Deal Solutions LLC/.test(lw), (lw.match(/.{30}(Jonathan Deal|No Big Deal Solutions LLC).{10}/) || [''])[0]);
  const owner = libEnv('1phDvAVXHSg82wDLegAbQFq14Ci1');
  ok('the NBD platform account still signs "Jonathan Deal, Managing Member, No Big Deal Solutions LLC"', owner.win.NBDDocGen._nbdGate().isNbd === true
    && H.render(owner, 'renderChangeOrder', v, {}).indexOf('Contractor — Jonathan Deal, Managing Member, No Big Deal Solutions LLC') !== -1);
  const pre = libEnv(null);
  ok('before sign-in nothing changes (NBD paper)', pre.win.NBDDocGen._nbdGate().isNbd === true);
  // 2026-12-25: #3576 marks another company's resolved brand with notPlatform; the gate honours it even before sign-in.
  const marked = H.docs({ brand: Object.defineProperty({ colors: {} }, 'notPlatform', { value: true }) });
  ok('a brand marked notPlatform with no legal name is not NBD', marked.win.NBDDocGen._nbdGate().isNbd === false);
}

section('E. the Settings panel (pure half)');
{
  const N = CS.STATE_NAMES;
  const ps = LIS.parseStates('ky, Oh ;all  zz', N);
  ok('states: two-letter codes and ALL, case-free, junk reported', ps.states.join(',') === 'KY,OH,ALL' && ps.bad.join(',') === 'zz');
  const good = LIS.collect({ entityName: ' No Big Deal Solutions LLC ', entityType: 'llc', formationState: 'ky', signerName: 'Jonathan Deal', signerTitle: 'Managing Member',
    dbaPrint: false, dbaOn: ['contract', 'nope'], dbas: [{ name: NBD_DBA, states: '' }, { name: '', states: '' }] }, N);
  ok('collect: trims, keeps known values, drops empty rows, switch off', good.errors.length === 0 && good.brand.entityName === NBD_LLC && good.brand.formationState === 'KY'
    && good.brand.dbas.length === 1 && good.brand.dbas[0].states.length === 0 && good.brand.dbaPrint === false && good.brand.dbaOn.join() === 'contract', JSON.stringify(good));
  ok('collect: a bad state refuses the save', LIS.collect({ dbas: [{ name: 'X', states: 'KY, Kentucky' }] }, N).errors.length === 1);
  ok('collect: states with no name refuse the save', LIS.collect({ dbas: [{ name: '', states: 'KY' }] }, N).errors.length === 1);
  ok('collect: switch on with no state listed refuses the save', LIS.collect({ dbaPrint: true, dbaOn: ['contract'], dbas: [{ name: 'X', states: '' }] }, N).errors.length === 1);
  ok('collect: switch on with no paper ticked refuses the save', LIS.collect({ dbaPrint: true, dbaOn: [], dbas: [{ name: 'X', states: 'KY' }] }, N).errors.length === 1);
  ok('collect: an unknown business type is not stored', LIS.collect({ entityType: 'llp' }, N).brand.entityType === '');
  const pv = LIS.previews({ dbaPrint: true, dbas: [{ name: NBD_DBA, states: ['KY'] }] }, true);
  ok('previews: Kentucky names the d/b/a, any other state names the LLC alone', pv.length === 2 && pv[0].label === 'Kentucky' && /doing business as/.test(pv[0].text)
    && pv[1].label === 'Any other state' && pv[1].text === NBD_LLC + ', a Kentucky limited liability company', JSON.stringify(pv));
  ok('previews: switch off, the LLC alone everywhere', LIS.previews({ dbas: [{ name: NBD_DBA, states: ['KY'] }] }, true).every((x) => !/doing business/.test(x.text)));
  const src = read('docs/pro/js/legal-identity-settings.js');
  ok('the panel has no inline handler or style attribute', !/\son[a-z]+=|style="/i.test(src));
}

section('F. wiring (the kind and state each caller passes are proven by the paper tests: esign-pdf-seller-name, contract-v1-preview-findings)');
{
  ok('tenant-account-ui.js loads the panel lazily', /legal-identity-settings\.js\?v=1/.test(read('docs/pro/js/tenant-account-ui.js')));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
