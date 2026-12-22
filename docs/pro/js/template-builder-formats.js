/**
 * template-builder-formats.js — the ready-made formats on /pro/template-builder
 * (2026-12-22, J-055).
 *
 * Starting points a company opens, changes and saves as its own. The wording is
 * shared by every company, so nothing here names one: the company, the customer
 * and the date are {{details}} the CRM fills in.
 *
 * Kept out on purpose: contracts, estimates and anything a customer signs to hire
 * the company (Roofing Contract and PDF Templates carry the state cancellation
 * forms), insurance wording, warranty lengths, prices, and promises about dates.
 * tests/template-builder-2026-12-22.test.js holds every format to that.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.NBDTemplateFormats = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  var H = function (text) { return { type: 'heading', text: text }; };
  var T = function (text) { return { type: 'text', text: text }; };
  var N = function (text) { return { type: 'note', text: text }; };
  var F = function (columns, items) {
    return { type: 'fields', columns: columns, items: items.map(function (x) { return { label: x[0], kind: x[1] || 'text', auto: x[2] || '', options: x[3] || [], required: x[4] === true }; }) };
  };
  var C = function (items, o) { return Object.assign({ type: 'checklist', items: items }, o || {}); };
  var TB = function (columns, o) { return Object.assign({ type: 'table', columns: columns.map(function (c) { return { label: c[0], kind: c[1] || 'text' }; }) }, o || {}); };
  var CUSTOMER = [['Customer', 'text', 'customer name', null, true], ['Property', 'text', 'property address', null, true]];
  var FIELD = { header: 'plain', headings: 'simple', spacing: 'tight', ink: 'saver' };

  return [
    { id: 'blank', name: 'Blank page', category: 'Start fresh', desc: 'Your header and footer, and nothing else.', look: {}, blocks: [T('')] },

    { id: 'welcome', name: 'What to expect on work day', category: 'For the customer', desc: 'A letter that goes out before the crew shows up.', look: {},
      blocks: [
        T('Hi {{first name}},\n\nHere is what work day looks like at {{property address}}, so there are no surprises.'),
        F(2, [['Planned start', 'date'], ['Crew arrives around', 'text'], ['Who to call that day', 'text', 'your name'], ['Phone that day', 'text', 'company phone']]),
        H('Before we get there'),
        C(['Move cars out of the driveway and away from the house', 'Take down anything loose on the walls or in the attic', 'Move patio furniture, grills and potted plants away from the house', 'Keep kids and pets inside or away from the work area', 'Show us an outdoor outlet we can use']),
        H('While we work'),
        T('- It will be loud, mostly in the morning.\n- Materials may be dropped off the day before.\n- Weather can move the date. If it does, we will call you.'),
        H('Before we leave'),
        T('We clean up, run a magnet for nails, and walk the job with you if you are home.'),
        N('**Questions?** Call or text {{company phone}}, or email {{company email}}.')
      ] },

    { id: 'about', name: 'About us', category: 'For the customer', desc: 'Who you are and how you work. It can print with your estimates.', look: { showDate: false },
      blocks: [
        T('Hi {{first name}},\n\nThis page is about the people who would be working at {{property address}}.'),
        H('Who we are'),
        T('Write here: how you got started, the work you do, and where you do it.'),
        H('How we work'),
        T('- Your price is written down before any work starts.\n- If something changes, you hear about it before we go on.\n- We walk the finished job with you.'),
        H('Good questions for any contractor'),
        T('- Who will be on my property, and who is in charge?\n- What happens if you find damage nobody could see?\n- Can I call someone you have worked for?'),
        N('**Reach us:** {{company phone}} or {{company email}}')
      ] },

    { id: 'neighbor', name: 'Neighbor heads-up', category: 'For the customer', desc: 'A note for the houses next door before a noisy day.', look: { header: 'band', headings: 'line', size: 'large' },
      blocks: [
        T('Hi neighbor,\n\nWe are {{company name}}, and we will be working near you soon.'),
        F(2, [['Where', 'text', 'property address'], ['Work', 'text'], ['Starts', 'date'], ['About how long', 'text']]),
        T('It may be loud during the day, and there may be a truck or a trailer on the street. We pick up as we go.'),
        N('**If something is in your way, call us:** {{company phone}}')
      ] },

    { id: 'picks', name: 'Material and color picks', category: 'For the customer', desc: 'What the customer chose, written down before you order.', look: {},
      blocks: [
        F(2, CUSTOMER.concat([['Date picked', 'date'], ['Went over it with', 'text', 'your name']])),
        H('Picks'),
        TB([['Item'], ['Brand and line'], ['Color'], ['Notes']], { rows: [{ c: ['Shingles'] }, { c: ['Drip edge'] }, { c: ['Vents'] }, { c: ['Gutters'] }, { c: ['Siding'] }], blankRows: 5 }),
        N('Colors on a screen or a printed sheet can look different from the real thing. Look at a real sample in daylight before you decide.'),
        H('These are my picks'),
        { type: 'signatures', labels: ['Customer'] }
      ] },

    { id: 'photos', name: 'Photo update', category: 'For the customer', desc: 'A few pictures and a short note on how it is going.', look: { headings: 'line' },
      blocks: [
        F(2, CUSTOMER),
        T('Hi {{first name}}, here is where things stand as of {{today}}.'),
        F(1, [['What got done', 'long'], ['What is next', 'long']]),
        H('Photos'),
        { type: 'photos', slots: 4, columns: 2 },
        T('Questions? Call or text {{company phone}}.')
      ] },

    { id: 'walkthrough', name: 'Final walk-through', category: 'For the customer', desc: 'Walk the finished job together and list anything left.', look: {},
      blocks: [
        F(2, CUSTOMER.concat([['Walk-through date', 'date'], ['Walked with', 'text', 'your name']])),
        H('We looked at'),
        C(['Work matches what was planned', 'Yard, driveway and gutters are cleaned up', 'Magnet run for nails', 'No damage to plants, siding or windows', 'Leftover materials are gone or left where the customer asked'], { answers: 'yesno' }),
        H('Still to do'),
        TB([['What'], ['Where'], ['Done by']], { blankRows: 4 }),
        H('Photos'),
        { type: 'photos', slots: 4, columns: 2 },
        H('We walked the job together'),
        { type: 'signatures', labels: ['Customer', 'Company'] }
      ] },

    { id: 'visit', name: 'Site visit notes', category: 'In the field', desc: 'Everything to write down at the first visit.', look: FIELD,
      blocks: [
        F(2, CUSTOMER.concat([['Phone', 'text', 'customer phone'], ['Visit date', 'date'], ['Who was there', 'text'], ['Best way to reach them', 'choice', '', ['Text', 'Call', 'Email']]])),
        H('What they told us'),
        F(1, [['In their words', 'long'], ['What matters most to them', 'long']]),
        H('The house'),
        F(2, [['Stories', 'text'], ['Roof age', 'text'], ['Layers', 'text'], ['Pitch', 'text'], ['Power for tools', 'choice', '', ['Yes', 'No']], ['Room for a trailer', 'choice', '', ['Yes', 'No']]]),
        H('Looked at'),
        C(['Shingles or roof surface', 'Flashing and pipe boots', 'Vents', 'Gutters and downspouts', 'Siding and trim', 'Soffit and fascia', 'Attic', 'Ceilings and walls inside'], { columns: 2 }),
        F(1, [['What we saw', 'long'], ['Next step', 'text']])
      ] },

    { id: 'workorder', name: 'Crew work order', category: 'In the field', desc: 'Tells the crew what to do and where.', look: FIELD,
      blocks: [
        F(2, [['Customer', 'text', 'customer name'], ['Address', 'text', 'property address', null, true], ['Work date', 'date', '', null, true], ['Start time', 'text'], ['Crew lead', 'text'], ['Office contact', 'text', 'your name']]),
        H('The work'),
        F(1, [['What to do', 'long', '', null, true], ['Watch out for', 'long']]),
        H('On the truck'),
        TB([['Item'], ['Quantity', 'qty'], ['Notes']], { blankRows: 5 }),
        H('Before you leave'),
        C(['Before, during and after photos taken', 'Ground, gutters and driveway cleaned', 'Magnet run', 'Tarps and ladders loaded', 'Customer told we are done']),
        F(1, [['Notes for the office', 'long']])
      ] },

    { id: 'materials', name: 'Material list', category: 'In the field', desc: 'What to order, how many, and what it comes to.', look: FIELD,
      blocks: [
        F(2, [['Job', 'text', 'customer name'], ['Deliver to', 'text', 'property address'], ['Needed by', 'date'], ['Supplier', 'text'], ['Order number', 'text'], ['Ordered by', 'text', 'your name']]),
        TB([['Item'], ['Color or size'], ['Quantity', 'qty'], ['Amount', 'money']], { blankRows: 12, total: true }),
        F(1, [['Delivery notes', 'long']])
      ] },

    { id: 'daylog', name: 'Daily job log', category: 'In the field', desc: 'Who was there, what got done, what held you up.', look: FIELD,
      blocks: [
        F(2, [['Job', 'text', 'customer name'], ['Address', 'text', 'property address'], ['Date', 'date'], ['Weather', 'text']]),
        H('Crew'),
        TB([['Name'], ['In'], ['Out'], ['Hours', 'qty']], { blankRows: 5 }),
        H('The day'),
        F(1, [['What got done', 'long'], ['Problems or delays', 'long'], ['Plan for tomorrow', 'long']]),
        { type: 'photos', slots: 4, columns: 2 }
      ] },

    { id: 'aftercare', name: 'Looking after your new roof', category: 'For the customer', desc: 'Simple upkeep tips to leave behind after the job.', look: { header: 'center', headings: 'line', spacing: 'roomy' },
      blocks: [
        T('Hi {{first name}}, thanks for having us at {{property address}}. A few small habits help a roof last.'),
        H('Twice a year'),
        C(['Look at the roof from the ground after a big storm', 'Clear leaves and sticks from the gutters', 'Trim branches that touch or hang over the roof', 'Look at the ceilings upstairs for new stains']),
        H('Best left alone'),
        T('- Pressure washing the shingles\n- Walking on the roof when it is wet, icy or very hot\n- Nailing lights or a dish through the shingles'),
        N('**See something that looks off?** Take a picture and text it to {{company phone}}. It is easier to look at early.')
      ] }
  ];
});
