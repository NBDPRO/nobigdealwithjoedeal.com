#!/usr/bin/env node
/*
 * template-builder-2026-12-22.test.js — /pro/template-builder (J-055, flag templateBuilder, off by default).
 *
 *   core     what a stored template may hold, and what the printed page may show
 *   formats  the ready-made formats: whole, neutral, and free of wording the company's rules bar
 *   screens  template-builder-ui.js run against a fake page and an in-memory store
 *   page     the shipped page, its module and the flag-gated Library row
 *
 * Who may read and write is in firestore-rules.template-builder.test.js (emulator).
 *
 * Run: node tests/template-builder-2026-12-22.test.js
 */
'use strict';
const vm = require('vm');
const { read, parseTags, sliceFn, loadInVm, esmImports, suite, fire, click, stripJsComments } = require('./lib/src-kit');
const B = require('../docs/pro/js/template-builder-core.js');
const FORMATS = require('../docs/pro/js/template-builder-formats.js');
const { p, docx, asFile } = require('./lib/make-docx');
const { scanText } = require('../docs/pro/js/claim-wording-filter.js');

const t = suite('Template Builder');
const { ok, section } = t;
const plain = (html) => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ');
const OTHER = { legalName: 'Sample Roofing LLC', displayName: 'Sample Roofing', colors: { primary: '#224466', accent: '#aa3311' }, contact: { phone: '555-0100', email: 'office@example.com', website: 'example.com' } };
const tpl = (blocks, over) => B.sanitizeTemplate(Object.assign({ name: 'Test page', blocks }, over || {}));
const codes = (ps) => ps.map((p) => p.level + ':' + p.code);

(async () => {
  section('Stored templates are cleaned');
  {
    const c = B.sanitizeTemplate({
      name: 'A\u0000B', evil: 1, look: { header: 'javascript:alert(1)', size: 'large', showDate: 'yes', extra: 1 },
      blocks: [{ type: 'heading', text: 'Hi', onclick: 'x' }, { type: 'script', text: 'no' }, { type: '__proto__' }, null, { id: 'dup', type: 'text', text: 'a' }, { id: 'dup', type: 'text', text: 'b' }],
    });
    ok('unknown keys, unknown blocks and control characters are dropped', !('evil' in c) && c.name === 'AB' && c.blocks.length === 3 && !('onclick' in c.blocks[0]));
    ok('an unknown look choice falls back, a known one stays', c.look.header === B.DEFAULT_LOOK.header && c.look.size === 'large' && c.look.showDate === B.DEFAULT_LOOK.showDate && !('extra' in c.look));
    ok('two blocks never share an id', c.blocks[1].id !== c.blocks[2].id);
    ok('block count is capped', B.sanitizeTemplate({ blocks: Array(500).fill({ type: 'divider' }) }).blocks.length === B.MAX.blocks);
    const all = B.sanitizeTemplate({ name: 'All', blocks: B.BLOCK_ORDER.map((k) => B.newBlock(k)) });
    const bad = [];
    (function walk(v, path, inArray) {
      if (v === undefined) bad.push(path + ' undefined');
      if (Array.isArray(v)) { if (inArray) bad.push(path + ' array in array'); v.forEach((x, i) => walk(x, path + '[' + i + ']', true)); }
      else if (v && typeof v === 'object') Object.keys(v).forEach((k) => walk(v[k], path + '.' + k, false));
    })([all, ...FORMATS.map((f) => B.sanitizeTemplate(f))].map((x) => ({ x })), '', false);
    ok('what is saved is a shape Firestore takes (no undefined, no array inside an array)', !bad.length, bad.join('\n'));
    const src = B.sanitizeTemplate(FORMATS[1]), before = JSON.stringify(src), copy = B.copyOf(src, { basedOn: 'x' });
    ok('a copy gets its own ids and leaves the original alone', copy.basedOn === 'x' && !copy.blocks.some((b) => src.blocks.some((s) => s.id === b.id)) && JSON.stringify(src) === before);
  }

  section('What prints');
  {
    const x = '<img src=x onerror=alert(1)>"\'';
    const page = tpl([{ type: 'heading', text: x }, { type: 'text', text: x + '\n- ' + x }, { type: 'fields', items: [{ id: 'f1', label: x, kind: 'text' }] },
      { type: 'checklist', items: [x] }, { type: 'table', columns: [{ label: x, kind: 'text' }], rows: [{ c: [x] }] }, { type: 'signatures', labels: [x] }, { type: 'note', text: x }], { name: x });
    const html = B.render(page, { brand: Object.assign({}, OTHER, { legalName: x, displayName: x, tagline: x }), logoSrc: 'javascript:alert(1)', answers: Object.assign(B.startAnswers(page, {}), { fields: { f1: x } }) });
    ok('every typed or stored string is escaped', !/<img src=x/.test(html) && !/javascript:/.test(html) && html.includes('&lt;img src=x'));
    ok('the page holds no script and no inline handler', !/<script|\son[a-z]+=/i.test(html.replace(/&lt;[\s\S]*?&gt;/g, '')));
    const css = B.render(page, { brand: { legalName: 'A', colors: { primary: 'red;}</style><script>', accent: 'url(x)' } } });
    ok('a brand color that is not a color never reaches the page', !css.includes('</style><script>') && !css.includes('url(x)'));

    const p2 = tpl([{ type: 'text', text: 'Dear {{Customer name}}, {{property address}}' }]);
    const d = B.buildDetails({ customer: { firstName: '{{property', lastName: 'address}}', address: '1 Sample St' } });
    const once = plain(B.render(p2, { brand: OTHER, answers: B.startAnswers(p2, d) }));
    ok('details fill in one pass, so a name that looks like a detail prints as typed', once.includes('Dear {{property address}}, 1 Sample St'), once);

    const nice = B.render(tpl([{ type: 'text', text: 'Hello' }]), { brand: OTHER, answers: B.startAnswers(p2, {}) });
    ok('the company\'s own name, contact and color print', nice.includes('Sample Roofing') && nice.includes('555-0100') && nice.includes('#224466'));
    ok('nothing names NBD on another company\'s page', FORMATS.every((f) => B.READY_LOOKS.every((l) => !/no big deal|nbd|joe deal|nobigdeal/i.test(B.render(Object.assign(B.sanitizeTemplate(f), { look: B.sanitizeLook(Object.assign({}, l.look, { showBadges: true, showTagline: true })) }), { brand: OTHER }).replace(/ data-b="[^"]*"/g, ''))))); // block ids are random letters
    ok('photos: only a picture the page itself made goes in', !B.render(tpl([{ id: 'p1', type: 'photos', columns: 2, slots: 2 }]), { brand: OTHER, answers: { photos: { p1: [{ src: 'https://example.com/a.jpg?token=x', caption: '' }] } } }).includes('token='));
  }

  section('Whose brand');
  {
    const NBD = { legalName: 'Platform Co LLC', displayName: 'Platform Co' };
    const of = (o) => B.pageBrand(Object.assign({ platformName: NBD.legalName, loaded: true, isPlatform: false }, o));
    ok('a company with its own name gets its own brand', of({ brand: OTHER }).brand === OTHER);
    ok('a company that never saved a name gets no brand, not the platform\'s', !of({ brand: NBD }).known && JSON.stringify(of({ brand: NBD }).brand) === '{}');
    ok('a profile that did not load gets no brand either', !of({ brand: OTHER, loaded: false }).known);
    ok('the platform\'s own company keeps its brand, loaded or not', of({ brand: NBD, isPlatform: true }).known && of({ brand: NBD, isPlatform: true, loaded: false }).known);
    // Download PDF draws the page inside the CRM, whose rules for these bare tags squashed the letterhead (2026-12-27).
    ok('the page uses no tag the CRM styles by name', FORMATS.every((f) => !/<(header|section|footer|nav|main|article|aside)\b/i.test(B.render(B.sanitizeTemplate(f), { brand: OTHER }))));
    const sheet = B.render(tpl([{ type: 'text', text: 'x' }]), { brand: OTHER });
    ok('one column goes by the page\'s width, not the phone\'s', !/@media[^{]*max-width/.test(sheet) && /@container \(max-width:560px\)/.test(sheet) && /@media screen\{\.tb-sheet\{container-type:inline-size\}\}/.test(sheet));
    ok('a page with no brand still prints', /<h1>Test page<\/h1>/.test(B.render(tpl([{ type: 'text', text: 'x' }]), { brand: {} })));
  }

  section('What gets stopped');
  {
    const has = (p, c, a) => codes(B.findProblems(p, a || null, { claimScan: scanText })).includes(c);
    ok('no name, or nothing on the page', has(tpl([{ type: 'text', text: 'x' }], { name: '' }), 'stop:name') && has(tpl([]), 'stop:empty'));
    ok('a page that reads like a contract', has(tpl([{ type: 'heading', text: 'Roofing Contract' }, { type: 'text', text: 'The Homeowner agrees to pay the contract price.' }, { type: 'signatures', labels: ['Homeowner'] }], { name: 'Roofing Contract' }), 'stop:contract'));
    ok('…but the ready-made pages do not', FORMATS.every((f) => !B.readsLikeContract(B.sanitizeTemplate(f))));
    ok('a promise to handle someone\'s insurance claim', has(tpl([{ type: 'text', text: 'We will negotiate your insurance claim for you.' }]), 'stop:claim'));
    const need = tpl([{ type: 'fields', items: [{ id: 'f1', label: 'Shingle color', kind: 'text', required: true }] }]);
    ok('a required box left empty stops a copy, and stops nothing while editing', has(need, 'stop:required', { fields: {}, details: {}, checks: {}, tables: {}, photos: {} }) && !codes(B.findProblems(need, null, {})).some((c) => /^stop/.test(c)));
  }

  section('Money');
  {
    const b = tpl([{ type: 'table', columns: [{ label: 'Item', kind: 'text' }, { label: 'Amount', kind: 'money' }], total: true }]).blocks[0];
    ok('amounts add up in cents', B.tableTotal(b, [['a', '0.10'], ['b', '$0.20'], ['c', '1,000.05']]) === 100035);
    ok('a word where an amount goes is left out of the total, and no amounts means no total', B.tableTotal(b, [['a', 'TBD'], ['b', '5']]) === 500 && B.tableTotal(b, [['a', 'TBD']]) === null);
  }

  section('Ready-made formats');
  {
    ok('eleven formats plus a blank page', FORMATS.length === 12 && FORMATS[0].id === 'blank' && new Set(FORMATS.map((f) => f.id)).size === 12);
    const lost = FORMATS.filter((f) => f.blocks.length !== B.sanitizeTemplate(f).blocks.length || f.name !== B.sanitizeTemplate(f).name);
    ok('every block survives the cleaner', !lost.length, lost.map((f) => f.id).join());
    const probs = FORMATS.slice(1).map((f) => [f.id, codes(B.findProblems(B.sanitizeTemplate(f), null, { claimScan: scanText }))]).filter((r) => r[1].length);
    ok('none has a problem to fix, but About us can\'t print until the company writes its part', JSON.stringify(probs) === '[["about",["stop:write"]]]', JSON.stringify(probs));
    // Lincoln, 2026-12-25 (J-049 item 12): how a company works is the company's to say, not ours to promise for it.
    const half = B.sanitizeTemplate(FORMATS.find((f) => f.id === 'about'));
    half.blocks.find((x) => /^Write here/.test(x.text || '')).text = 'We started in 2010.';
    ok('writing one of its two parts isn\'t enough', codes(B.findProblems(half, null, { claimScan: scanText })).join() === 'stop:write');
    const words = FORMATS.map((f) => f.id + ': ' + plain(B.render(B.sanitizeTemplate(f), { brand: {} })) + ' ' + f.desc).join('\n');
    const barred = words.match(/licensed|insured|insurance|adjuster|claim|deductible|matching|warrant[a-z]*|guarantee[a-z]*|certified|\$\s?\d|\d+[- ]?years?|no big deal|\bjoe\b|contract\b|—|–/gi);
    ok('no format promises a walk-through or a written price for the company', !/walk the (?:finished )?job with you|price is written down/i.test(words));
    ok('no license, insurance, warranty, price or company wording, and no long dashes', !barred, barred && barred.join());
  }

  section('The screens');
  {
    const saved = [], looks = [], filed = [], status = [];
    const frames = [];
    const store = (over) => Object.assign({
      canEdit: true, fileable: true, brand: () => ({ brand: OTHER, logoSrc: '', badgeArt: null }), userName: () => 'Sam Sample', today: () => 'January 8, 2027', ymd: () => '2027-01-08',
      load: async () => ({ templates: [{ id: 't1', name: 'Saved one', blocks: [{ type: 'text', text: 'Hi {{first name}}' }], status: 'active' }], looks: [] }),
      saveTemplate: async (x) => { saved.push(x); return x.id || 'new1'; }, setStatus: async (id, s) => { status.push([id, s]); }, saveLook: async (n, l) => { looks.push([n, l]); return 'l1'; },
      customers: async () => [{ id: 'L1', firstName: 'Pat', lastName: 'Example', address: '1 Sample St', city: 'Townsville' }], file: async (c, html, m) => { filed.push([c, html, m]); return { href: '/pro/customer.html?id=L1#documentsTab' }; }, claimScan: scanText,
    }, over || {});
    const boot = async (over, globals) => {
      const timers = [];
      const ctx = loadInVm([], Object.assign({ setTimeout: (f) => { timers.push(f); return timers.length; }, clearTimeout() {}, Blob, DecompressionStream, TextDecoder }, globals), { dom: true });
      ctx.document.createTextNode = (s) => { const n = ctx.document.createElement('span'); n.textContent = s; return n; };
      const make = ctx.document.createElement;
      ctx.document.createElement = (tag) => { const n = make(tag); if (tag === 'iframe') frames.push(n); return n; };
      ['core', 'formats', 'import', 'ui'].forEach((f) => vm.runInContext(read('docs/pro/js/template-builder-' + f + '.js'), ctx));
      const host = ctx.document.createElement('main'); ctx.document.body.appendChild(host);
      const app = await ctx.NBDTemplateBuilderUI.mount(host, store(over));
      const all = (sel) => host.querySelectorAll(sel);
      const btn = (text, from) => (from || host).querySelectorAll('button').filter((b) => b.textContent === text)[0];
      const card = (name) => all('.tb-card').filter((c) => (c.querySelector('h3') || {}).textContent === name)[0];
      const type = (label, v) => { const l = all('label').filter((x) => x.textContent === label)[0]; const i = ctx.document.getElementById(l.getAttribute('for')); i.value = v; fire(ctx.__dom, i, 'input'); return i; };
      return { ctx, host, app, all, btn, card, type, press: (b) => click(ctx.__dom, b), tick: () => new Promise((r) => setImmediate(r)) };
    };

    let a = await boot();
    ok('the library shows the saved template and every ready-made format', a.card('Saved one') && FORMATS.every((f) => a.card(f.name)));
    a.press(a.btn('Make it yours', a.card(FORMATS[1].name)));
    ok('making a format yours opens the editor on a copy that is not saved yet', a.host.textContent.includes('Not saved yet') && a.app.state.cur.id === '' && a.app.state.cur.basedOn === FORMATS[1].id);
    a.press(a.btn('← Templates'));
    ok('leaving with unsaved changes asks first', a.host.textContent.includes('aren’t saved') && a.app.state.screen === 'edit');
    a.type('Template name', 'Our welcome page');
    a.press(a.btn('Bold'));
    a.press(a.btn('Save')); await a.tick();
    ok('Save sends the cleaned template with the new name and look', saved.length === 1 && saved[0].name === 'Our welcome page' && saved[0].look.header === 'band' && saved[0].blocks.length === FORMATS[1].blocks.length);
    ok('…and it is in the library afterwards', (a.press(a.btn('← Templates')), !!a.card('Our welcome page')));
    a.press(a.btn('Archive', a.card('Saved one'))); await a.tick();
    ok('Archive changes the status and deletes nothing', JSON.stringify(status) === '[["t1","archived"]]' && !a.card('Saved one') && !!a.btn('Show archived'));

    a = await boot();
    a.press(a.btn('Fill it in', a.card('Saved one'))); await a.tick();
    a.press(a.btn('Save to customer'));
    ok('a copy needs a customer before it can be saved to one', filed.length === 0 && a.host.textContent.includes('Pick a customer first'));
    a.press(a.all('.tb-cust')[0]);
    ok('picking a customer fills in what the record knows', a.app.state.answers.details['first name'] === 'Pat');
    a.type('First name', 'Patricia');
    a.press(a.btn('Save to customer')); await a.tick();
    ok('the saved copy is the page as typed, on that customer', filed.length === 1 && filed[0][0].id === 'L1' && filed[0][1].includes('Hi Patricia') && filed[0][2].name === 'Saved one' && /^Saved one - Pat Example - 2027-01-08\.pdf$/.test(filed[0][2].filename));
    ok('it says nothing was sent', a.host.textContent.includes('Nothing was sent.'));
    ok('the live page can never run a script', frames.length > 0 && frames.every((f) => f.getAttribute('sandbox') && !/allow-scripts/.test(f.getAttribute('sandbox'))));

    const bring = async (f) => { const i = a.all('input').filter((x) => x.getAttribute('type') === 'file')[0]; Object.defineProperty(i, 'files', { value: [f], configurable: true }); fire(a.ctx.__dom, i, 'change'); for (let n = 0; n < 60 && a.app.state.busy; n++) await new Promise((r) => setTimeout(r, 5)); };
    a = await boot({ pdfHref: '/pro/pdf-templates' }); const had = saved.length;
    await bring(asFile(docx(p('Pool care notes', { style: 'Title' }) + p('Pump: ________')), 'pool.docx'));
    ok('a Word file opens in the editor as a new template, nothing saved yet', a.app.state.screen === 'edit' && a.app.state.cur.name === 'Pool care notes' && a.host.textContent.includes('Not saved yet') && saved.length === had);
    ok('it says what to check against the original', a.host.textContent.includes('Check it against the original') && a.host.textContent.includes('Fonts and colors follow your look now.'));
    a.press(a.btn('Save')); await a.tick();
    ok('Save keeps it, and the note about the file goes away', saved.length === had + 1 && saved[had].blocks[0].items[0].label === 'Pump' && a.all('.tb-problems').filter((x) => /against the original/.test(x.textContent)).every((x) => x.hidden));
    a = await boot({ pdfHref: '/pro/pdf-templates' });
    await bring(asFile(Buffer.from('%PDF-1.7'), 'contract.pdf'));
    ok('a PDF points to PDF Templates and stays on the library', a.app.state.screen === 'library' && a.all('.tb-status a').some((x) => x.getAttribute('href') === '/pro/pdf-templates'));

    a = await boot({ canEdit: false });
    ok('someone who can\'t edit can\'t bring a file in', !a.host.textContent.includes('Bring in your own'));
    ok('someone who can\'t edit sees Fill it in and no editing buttons', a.btn('Fill it in') && !a.btn('Edit') && !a.btn('Make it yours') && !a.btn('Archive') && !a.btn('Start'));
    a = await boot({ fileable: false }); a.press(a.btn('Fill it in'));
    ok('a view-only account can print and can\'t save to a customer', a.btn('Print or save PDF') && !a.btn('Save to customer'));
    a = await boot({ load: async () => { throw new Error('offline'); } });
    ok('a failed load says so and still shows the ready-made formats', a.host.textContent.includes('Couldn’t load your saved templates') && !!a.card(FORMATS[1].name));
    a = await boot({ notice: 'Your company name isn’t set yet.' });
    ok('the library says when the company name is missing', a.host.textContent.includes('company name isn’t set'));

    // The tryout of 2026-12-27: what a roofer lost, and no longer loses.
    const TABLE = { id: 't2', name: 'Site list', status: 'active', blocks: [{ type: 'table', columns: [{ label: 'Item', kind: 'text' }, { label: 'Quantity', kind: 'qty' }, { label: 'Notes', kind: 'text' }], rows: [{ c: ['Shingles', '28', 'Driveway'] }, { c: ['Felt', '4', 'Garage'] }, { c: ['Drip edge', '20', ''] }] }] };
    const openTable = async () => { a = await boot({ load: async () => ({ templates: [TABLE], looks: [] }) }); a.press(a.btn('Edit', a.card('Site list'))); a.press(a.all('.tb-open')[0]); };
    const ROWS = 'Rows that are always there, one per line', cells = () => a.app.state.cur.blocks[0].rows.map((r) => r.c.map((x) => x || '').join('/').replace(/\/+$/, '')).join(' ');
    await openTable();
    a.type(ROWS, 'Ridge cap\nShingles\nFelt\nDrip edge');
    ok('a row added at the top leaves the other rows whole', cells() === 'Ridge cap Shingles/28/Driveway Felt/4/Garage Drip edge/20', cells());
    a.type(ROWS, 'Shingle\nFelt\nDrip edge');
    ok('a row retyped keeps its other cells', cells() === 'Shingle/28/Driveway Felt/4/Garage Drip edge/20', cells());
    a.type(ROWS, 'Drip edge\nShingles'); 
    ok('rows put in another order take their cells along, and one taken out is gone', cells() === 'Drip edge/20 Shingles/28/Driveway', cells());
    a.type(ROWS, ''); a.type(ROWS, 'Shingles\nFelt\nDrip edge');
    ok('emptied and typed again, nothing is lost', cells() === 'Shingles/28/Driveway Felt/4/Garage Drip edge/20', cells());
    const say = (x) => a.press(a.all('button').filter((b) => b.getAttribute('aria-label') === x)[0]);
    say('Remove Quantity');
    ok('a column taken out takes only its own words', cells() === 'Shingles/Driveway Felt/Garage Drip edge', cells());
    say('Move Notes up');
    ok('a column moved takes its words along', cells() === 'Driveway/Shingles Garage/Felt /Drip edge', cells());

    a = await boot();
    a.press(a.btn('Fill it in', a.card('Saved one'))); await a.tick();
    a.press(a.btn('← Templates'));
    ok('a form nobody typed in closes without a question', a.app.state.screen === 'library');
    a.press(a.btn('Fill it in', a.card('Saved one'))); await a.tick(); a.type('First name', 'Pat');
    a.press(a.btn('← Templates'));
    ok('a form somebody typed in asks before it goes', a.app.state.screen === 'fill' && a.host.textContent.includes('isn’t saved to a customer yet') && a.app.state.answers.details['first name'] === 'Pat');
    a.press(a.btn('Keep going'));
    ok('Keep going keeps it', a.app.state.screen === 'fill' && !a.host.textContent.includes('isn’t saved to a customer yet'));
    a.press(a.all('.tb-cust')[0]); a.press(a.btn('Save to customer')); await a.tick(); a.press(a.btn('← Templates'));
    ok('once it is saved to the customer, nothing is asked', a.app.state.screen === 'library');

    // The phone's own Back button. `depth` is how many steps the page has put on the browser's history.
    const on = {}; let depth = 0;
    const back = () => { depth--; on.popstate(); };
    a = await boot({}, { addEventListener: (n, f) => { on[n] = f; }, history: { pushState() { depth++; }, back } });
    a.press(a.btn('Edit', a.card('Saved one')));
    ok('opening a template is one step in', depth === 1);
    back();
    ok('Back from an untouched template goes to the list', a.app.state.screen === 'library' && depth === 0);
    a.press(a.btn('Edit', a.card('Saved one'))); a.type('Template name', 'Changed'); back();
    ok('Back with changes stays and asks', a.app.state.screen === 'edit' && a.host.textContent.includes('aren’t saved') && depth === 1 && a.app.state.cur.name === 'Changed');
    a.press(a.btn('Leave without saving'));
    ok('and the page is left where it started', a.app.state.screen === 'library' && depth === 0);
    a.press(a.btn('Edit', a.card('Saved one'))); a.press(a.btn('← Templates'));
    ok('the button on the page takes the step back too', a.app.state.screen === 'library' && depth === 0);
    const closing = () => { let held = false; on.beforeunload({ preventDefault() { held = true; } }); return held; };
    a.press(a.btn('Fill it in', a.card('Saved one'))); await a.tick(); const before = closing(); a.type('First name', 'Pat');
    ok('closing the page with a half filled form asks', !before && closing());
  }

  section('The page');
  {
    const html = read('docs/pro/template-builder.html'), dom = parseTags(html);
    const mod = read('docs/pro/js/template-builder.js'), code = stripJsComments(mod), ui = stripJsComments(read('docs/pro/js/template-builder-ui.js'));
    ok('noindex on the page and in hosting', /<meta name="robots" content="noindex,nofollow">/.test(html) && /pdf-templates\|template-builder\|/.test(read('firebase.json')));
    ok('no inline script or handler', !/<script>|<script(?![^>]*src=)|\son[a-z]+="/i.test(html));
    ok('core, formats, the Word reader, then screens, before the module', ['core.js', 'formats.js', 'import.js', 'ui.js', 'template-builder.js?v'].map((f) => html.indexOf(f)).every((n, i, r) => n > 0 && (!i || n > r[i - 1])));
    ok('company-profile.js has deposit-rule.js ahead of it', html.indexOf('deposit-rule.js') < html.indexOf('js/company-profile.js') && !!dom);
    ok('nothing is written as markup', !/innerHTML|insertAdjacentHTML|document\.write/.test(code + ui));
    ok('no download link is made, and the only server call lists the team\'s PDFs', !/getDownloadURL/.test(code) && (code.match(/httpsCallable\([^)]*\)/g) || []).join() === "httpsCallable(fns, 'listPdfTemplates')");
    ok('the switch is read before the screens open', code.indexOf('flagOn(user.uid)') > 0 && code.indexOf('flagOn(user.uid)') < code.indexOf('.mount('));
  }

  section('The Library row');
  {
    const run = (on) => {
      const ctx = loadInVm([], { NBDFlags: { enabled: (n) => on && n === 'templateBuilder' } }, { dom: true });
      ctx.document.body.innerHTML = '<button class="tl-filter-btn" data-arg="all"><span class="tl-filter-count">1</span></button><button class="tl-filter-btn" data-arg="contracts"><span class="tl-filter-count">1</span></button><div id="tlCategories"><div class="tl-category" data-cat="contracts"><span class="tl-cat-count">1 docs</span><div class="tl-cat-body"><a class="tl-doc-row" href="/pro/pdf-templates"><div class="tl-doc-icon">x</div><div class="tl-doc-info"><div class="tl-doc-name">Your PDF Templates</div><div class="tl-doc-desc">d</div></div></a></div></div></div>';
      const pdf = ctx.document.querySelector('a');
      pdf.cloneNode = () => { const w = ctx.document.createElement('div'); w.innerHTML = '<a class="tl-doc-row" href="/pro/pdf-templates">' + pdf.innerHTML + '</a>'; return w.children[0]; };
      vm.runInContext(sliceFn(read('docs/pro/js/document-generator.js'), '_injectTemplateBuilderRow') + ';window._injectTemplateBuilderRow();window._injectTemplateBuilderRow();', ctx);
      return ctx.document;
    };
    ok('switch off: no row', run(false).querySelectorAll('a').length === 1);
    const d = run(true), rows = d.querySelectorAll('a');
    ok('switch on: one row, above Your PDF Templates, and the count follows', rows.length === 2 && rows[0].getAttribute('href') === '/pro/template-builder' && rows[0].querySelector('.tl-doc-name').textContent === 'Template Builder' && d.querySelector('.tl-cat-count').textContent === '2 docs');
    ok('the filter chips count it too', d.querySelectorAll('.tl-filter-count').map((n) => n.textContent).join() === '2,2');
  }
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
