#!/usr/bin/env node
/*
 * template-uploads-2026-12-22.test.js — bringing your own document in (J-055).
 *
 *   word    template-builder-import.js: a real .docx, built here, becomes an editable template
 *   team    functions/pdf-templates.js: who can see, fill and change a PDF template shared with the team
 *
 * The server half runs the real callables with Firebase, Storage and the PDF
 * stamper stubbed through Module._load, so it needs no functions/ deps.
 *
 * Run: node tests/template-uploads-2026-12-22.test.js
 */
'use strict';
const path = require('path');
const Module = require('module');
const { suite, read } = require('./lib/src-kit');
const { r, p, table, docx, zip, asFile } = require('./lib/make-docx');
const B = require('../docs/pro/js/template-builder-core.js');
const IMP = require('../docs/pro/js/template-builder-import.js');

const t = suite('Bring in your own');
const { ok, section } = t;
const open = (body, more, store, name) => IMP.fromFile(asFile(docx(body, more, store), name || 'Our_form.docx'));
const types = (x) => x.template.blocks.map((b) => b.type).join();
const items = (x) => x.template.blocks.filter((b) => b.type === 'fields').reduce((a, b) => a.concat(b.items), []);
const refused = async (file) => { try { await IMP.fromFile(file); return null; } catch (e) { return e; } };

(async () => {
  section('Words');
  {
    const x = await open(p('Welcome aboard', { style: 'Title' }) + p('What to expect', { style: 'Heading1' })
      + p(r('We start ') + r('early', { b: 1 }) + r('.')) + p('Move cars', { num: 1 }) + p('Cover the pool', { num: 1 }) + p('First', { num: 2 }) + p('Second', { num: 2 })
      + p(r('Before we leave', { b: 1 })) + p('We sweep for nails & <screws>.'));
    const b = x.template.blocks;
    ok('the title names the template', x.template.name === 'Welcome aboard');
    ok('headings and a short bold line become headings', b.filter((k) => k.type === 'heading').map((k) => k.text).join('|') === 'What to expect|Before we leave');
    ok('bold, bullets and numbers carry over', b[1].text === 'We start **early**.\n\n- Move cars\n- Cover the pool\n1. First\n2. Second', JSON.stringify(b[1].text));
    ok('special characters read back as typed', b[3].text === 'We sweep for nails & <screws>.');
    ok('an uncompressed file reads the same', (await open(p('Hello there.'), null, true)).template.blocks[0].text === 'Hello there.');
    ok('with no title, the file name is the name', (await open(p('Hello there.'))).template.name === 'Our form');
    ok('it is a new template, not saved yet, that can be saved as is', x.template.id === '' && JSON.stringify(B.sanitizeTemplate(x.template).blocks) === JSON.stringify(b));
    const del = await open(`<w:p><w:r><w:t>Kept.</w:t></w:r><w:del><w:r><w:delText>Gone</w:delText></w:r></w:del><w:ins><w:r><w:t> Added.</w:t></w:r></w:ins></w:p>`);
    ok('tracked deletions stay deleted and insertions stay', del.template.blocks[0].text === 'Kept. Added.');
    const brk = await open(p('One.') + `<w:p>${r({ xml: '<w:br w:type="page"/>' })}</w:p>` + p('Two.'));
    ok('a page break carries over', types(brk) === 'text,pagebreak,text');
  }

  section('Boxes to fill in');
  {
    const x = await open(p('Name: __________  Date: ________') + p('Deductible: $________') + p('Notes: ______________'));
    ok('"Name: ____" lines become boxes of the right kind', items(x).map((f) => f.label + ':' + f.kind).join() === 'Name:text,Date:date,Deductible:money,Notes:long', JSON.stringify(items(x)));
    const under = await open(p(r('Color: ') + r('        ', { u: 1 })));
    ok('an underlined gap is a blank too', items(under).map((f) => f.label).join() === 'Color');
    const s = await open(p('We will be at [Property Address] on ______ and need $______ down, [Dog Name] inside.'));
    const said = s.template.blocks.filter((b) => b.type === 'text')[0].text;
    ok('a detail the record holds fills itself in; the rest are boxes at the top', /\{\{Property address\}\}/.test(said) && /\{\{Dog Name\}\}/.test(said) && items(s).map((f) => f.label + ':' + f.kind).join() === 'Date:date,Amount:money,Dog Name:text', said + JSON.stringify(items(s)));
    ok('every {{detail}} on the page has a box or a record behind it', !B.findProblems(s.template).some((q) => /detail|token/i.test(q.code)), JSON.stringify(B.findProblems(s.template)));
    const mf = await open(`<w:p><w:fldSimple w:instr=" MERGEFIELD Customer_Name "><w:r><w:t>x</w:t></w:r></w:fldSimple>${r(', hello.')}</w:p>`);
    ok('a mail merge field becomes the customer name', mf.template.blocks[0].text === '{{Customer name}}, hello.');
    const cc = await open(`<w:p>${r('Shingle color: ')}<w:sdt><w:sdtPr><w:dropDownList><w:listItem w:displayText="Choose an item."/><w:listItem w:displayText="Gray"/><w:listItem w:displayText="Brown"/></w:dropDownList></w:sdtPr><w:sdtContent>${r('Choose an item.')}</w:sdtContent></w:sdt></w:p>`);
    ok('a Word drop-down keeps its choices', items(cc).length === 1 && items(cc)[0].kind === 'choice' && items(cc)[0].options.join() === 'Gray,Brown', JSON.stringify(items(cc)));
    const tick = await open(p('☐ Tarp the beds') + p('☐ Yes  ☐ No'));
    ok('tick boxes become a checklist', types(tick) === 'checklist' && tick.template.blocks[0].items.join() === 'Tarp the beds,Yes,No');
    const sig = await open(p('Thanks.') + p('Homeowner signature: ____________  Date: ______'));
    ok('a signature line becomes a signature block with its date', types(sig) === 'text,signatures' && sig.template.blocks[1].labels.join() === 'Homeowner', JSON.stringify(sig.template.blocks[1]));
  }

  section('Tables');
  {
    const x = await open(table([['Item', 'Qty', 'Price'], ['Drip edge', '10', '$5'], ['', '', ''], ['Total', '', '']]));
    const b = x.template.blocks[0];
    ok('a table stays a table, with money and count columns and its total', b.type === 'table' && b.columns.map((c) => c.kind).join() === 'text,qty,money' && b.rows.length === 1 && b.blankRows === 1 && b.total === true, JSON.stringify(b));
    ok('a form drawn as a table becomes boxes', items(await open(table([['Crew lead', ''], ['Start time', '']]))).map((f) => f.label).join() === 'Crew lead,Start time');
    const wide = await open(table([Array.from({ length: 9 }, (_, i) => 'H' + i), Array.from({ length: 9 }, (_, i) => 'c' + i)]));
    ok('a table too wide for a page comes across as a list, and says so', types(wide) === 'text' && wide.notes.some((n) => /came across as a list/.test(n)));
  }

  section('What it says and refuses');
  {
    const x = await open(p(r('Hi.') + r({ xml: '<w:drawing/>' })), { 'word/header1.xml': '<x/>' });
    ok('pictures and headers left behind are named', x.notes.some((n) => /^Pictures were left out/.test(n)) && x.notes.some((n) => /top and bottom of the page were left out/.test(n)));
    const contract = await open(p('Roofing Contract', { style: 'Title' }) + p('Contractor agrees to replace the roof.') + p('Customer signature: __________'));
    ok('a contract from Word is stopped the same as a typed one', B.findProblems(contract.template).some((q) => q.level === 'stop'), JSON.stringify(B.findProblems(contract.template)));
    const evil = await open(p(r('<img src=x onerror=alert(1)>')), { 'word/styles.xml': '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + '<styles/>' });
    ok('markup in the file prints as words', !/<img src=x/.test(B.render(evil.template, {})));
    const lol = await open('<w:p><w:r><w:t>a&x;b</w:t></w:r></w:p>');
    ok('an unknown entity is left as text, never fetched', lol.template.blocks[0].text === 'a&x;b');
    const says = async (f, re) => { const e = await refused(f); return !!(e && e.plain && re.test(e.message)); };
    ok('a PDF is sent to PDF Templates', (await refused(asFile(Buffer.from('%PDF'), 'a.pdf'))).pdf === true);
    ok('an old .doc says how to fix it', await says(asFile(Buffer.from('x'), 'a.doc'), /save it as \.docx/));
    ok('a locked file says so', await says(asFile(Buffer.from([0xD0, 0xCF, 0x11, 0xE0]), 'a.docx'), /locked/));
    ok('a file that is no zip says so', await says(asFile(Buffer.from('hello'), 'a.docx'), /isn’t a Word file/));
    ok('a spreadsheet renamed .docx says so', await says(asFile(zip({ 'xl/workbook.xml': '<x/>' }), 'a.docx'), /isn’t a Word document/));
    ok('an empty page says so', await says(asFile(docx(p('   ')), 'a.docx'), /no words/));
    ok('a file over 15 MB is refused before it is read', await says({ name: 'a.docx', size: 16 * 1024 * 1024, arrayBuffer: () => { throw new Error('read it'); } }, /15 MB/));
    ok('a small file that unpacks huge is stopped', await says(asFile(docx(p('a'), { 'word/numbering.xml': ' '.repeat(13 * 1024 * 1024) }), 'a.docx'), /too big/));
    ok('the reader uses no DOM, network or eval', !/innerHTML|DOMParser|fetch\(|XMLHttpRequest|eval\(|new Function/.test(read('docs/pro/js/template-builder-import.js')));
  }

  section('A PDF template shared with the team');
  {
    const docs = new Map();
    const snapOf = (k) => ({ id: k.split('/')[1], exists: docs.has(k), ref: ref(k), data: () => docs.get(k) });
    const ref = (k) => ({ id: k.split('/')[1], get: async () => snapOf(k), set: async (v, o) => { docs.set(k, Object.assign({}, o && o.merge ? docs.get(k) : {}, v)); } });
    const query = (c, w) => ({ where: (f, _o, v) => query(c, w.concat([[f, v]])), get: async () => ({ docs: [...docs.keys()].filter((k) => k.startsWith(c + '/') && w.every(([f, v]) => docs.get(k)[f] === v)).map(snapOf) }) });
    const DB = { doc: ref, collection: (c) => Object.assign(query(c, []), { doc: (id) => ref(c + '/' + id) }), batch: () => { const q = []; return { set: (rf, v, o) => q.push([rf, v, o]), commit: async () => { for (const [rf, v, o] of q) await rf.set(v, o); } }; } };
    class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
    const FN = path.join(__dirname, '..', 'functions'), load = Module._load;
    const stubs = {
      'firebase-functions/v2/https': { onCall: (_o, fn) => fn, HttpsError }, 'firebase-functions/v2': { logger: { warn() {}, error() {}, info() {} } },
      'firebase-admin/firestore': { getFirestore: () => DB, FieldValue: { serverTimestamp: () => ({ toMillis: () => 1 }) } },
      'firebase-admin/storage': { getStorage: () => { throw new Error('past the checks'); } },
      './shared': { callableRateLimit: async () => {}, assertNotViewer: (tok) => { if (tok && tok.role === 'viewer') throw new HttpsError('permission-denied', 'viewer'); } },
      './esign-stamp': { validateFields() {}, winAnsiSafe: (s) => s }, './esign-io': { sha256: () => 'x' },
    };
    Module._load = function (q) { return Object.prototype.hasOwnProperty.call(stubs, q) ? stubs[q] : load.apply(this, arguments); };
    const PDF = require(path.join(FN, 'pdf-templates.js'));
    const as = (uid, token) => (name, data) => PDF[name]({ auth: { uid, token: token || {} }, data: data || {} });
    const denied = async (pr) => { try { await pr; return ''; } catch (e) { return e.code || e.message; } };
    const own = as('own'), mgr = as('mgr', { companyId: 'own', role: 'manager' }), rep = as('rep', { companyId: 'own', role: 'sales_rep' }), view = as('view', { companyId: 'own', role: 'viewer' }), other = as('oth', { companyId: 'coB', role: 'company_admin' });
    const put = (id, uid, more) => docs.set('pdfTemplates/' + id, Object.assign({ ownerUid: uid, companyId: 'own', title: id, sourcePath: `doc-templates/${uid}/${id}/template.pdf`, pages: [{}], pageCount: 1, fields: [{ id: 's', type: 'signature', page: 0, x: 1, y: 1, w: 9, h: 9, required: true, role: 'signer' }] }, more || {}));
    put('tplOwn0001', 'own', { replaces: 'contract' }); put('tplRep0001', 'rep');
    const seen = async (who) => (await who('listPdfTemplates')).templates.map((x) => x.id).sort().join();

    ok('until it is shared, only its owner sees it', await seen(own) === 'tplOwn0001' && await seen(rep) === 'tplRep0001' && await seen(mgr) === '');
    ok('a sales rep can\'t share', await denied(rep('savePdfTemplate', { templateId: 'tplRep0001', shared: true })) === 'permission-denied');
    ok('someone else can\'t share it for the owner', await denied(mgr('savePdfTemplate', { templateId: 'tplOwn0001', shared: true })) === 'permission-denied');
    const saved = await own('savePdfTemplate', { templateId: 'tplOwn0001', shared: true });
    ok('the owner can, and the rest of the template is untouched', saved.template.shared === true && docs.get('pdfTemplates/tplOwn0001').replaces === 'contract' && docs.get('pdfTemplates/tplOwn0001').companyId === 'own');
    const got = (await rep('listPdfTemplates')).templates.find((x) => x.id === 'tplOwn0001');
    ok('a teammate sees it as the team\'s, and their own Roofing Contract row stays as it was', got && got.mine === false && got.shared === true && got.replaces === null);
    ok('another company never sees it', await seen(other) === '');
    ok('a teammate can\'t change it, unshare it or open its PDF', (await Promise.all([rep('savePdfTemplate', { templateId: 'tplOwn0001', title: 'x' }), mgr('savePdfTemplate', { templateId: 'tplOwn0001', shared: false }), rep('getPdfTemplateForOwner', { templateId: 'tplOwn0001' })].map(denied))).every((c) => c === 'permission-denied'));

    docs.set('leads/L1', { userId: 'rep', companyId: 'own' }); docs.set('leads/L2', { userId: 'rep', companyId: 'coZ' }); docs.set('leads/L3', { userId: 'oth', companyId: 'coB' });
    const fill = (who, leadId, templateId) => denied(who('fillPdfTemplate', { templateId: templateId || 'tplOwn0001', leadId, entries: {} }));
    ok('a teammate gets as far as typing the signer for their own customer', await fill(rep, 'L1') === 'invalid-argument');
    ok('…but not for a customer of another company', await fill(rep, 'L2') === 'permission-denied');
    ok('a view-only teammate can\'t fill it', await fill(view, 'L1') === 'permission-denied');
    ok('another company can\'t fill it', await fill(other, 'L3') === 'permission-denied');
    ok('a template that isn\'t shared can\'t be filled by a teammate', await fill(own, 'L1', 'tplRep0001') === 'permission-denied');

    await own('savePdfTemplate', { templateId: 'tplOwn0001', shared: false });
    ok('turning it off takes it back from the team', await seen(rep) === 'tplRep0001' && await fill(rep, 'L1') === 'permission-denied');

    put('tplMgr0001', 'mgr', { shared: true });
    const left = as('mgr', { companyId: 'coB', role: 'manager' });
    await left('savePdfTemplate', { templateId: 'tplMgr0001', title: 'Changed' });
    ok('an edit by someone who has left the company stops the sharing', docs.get('pdfTemplates/tplMgr0001').shared === false && !(await seen(rep)).includes('tplMgr0001'));
    docs.set('companies/gone', { ownerId: 'newowner' }); put('tplGone001', 'gone', { companyId: 'gone' });
    ok('a former owner whose company was handed over can\'t share into it', await denied(as('gone')('savePdfTemplate', { templateId: 'tplGone001', shared: true })) === 'permission-denied');
    Module._load = load;
  }

  section('The PDF Templates page');
  {
    const page = read('docs/pro/js/pdf-templates.js');
    const mineOnly = page.slice(page.indexOf('if (t.mine === false)'), page.indexOf("'Contractor signature line'"));
    ok('a teammate\'s row stops at Fill for a customer', /appendChild\(fillBtn\)/.test(mineOnly) && /return;/.test(mineOnly) && page.indexOf("'Edit fields'") > page.indexOf('if (t.mine === false)'));
    ok('the share box shows only to people who may share', page.indexOf('if (canShare)') > 0 && page.indexOf('if (canShare)') < page.indexOf('Share with my team'));
  }
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
