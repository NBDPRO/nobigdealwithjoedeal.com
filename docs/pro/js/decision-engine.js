// ============================================================
// NBD Pro — Decision Engine v2
//
// Category-organized scenarios with pre-loaded Ask Joe AI
// prompts. Locked spec from site_wide_spec_20260410.md §AI Tools:
//
//   Categories: Insurance Claims · Sales & Objections ·
//               Crew & Ops · Pricing
//   Each category: 5-10 specific scenarios with pre-loaded prompts
//
// Each scenario includes:
//   id              — unique slug
//   title           — short name ("Adjuster denied my scope")
//   tagline         — one-line situation description
//   situation       — full paragraph describing the problem
//   priority        — high / medium / low
//   timeToResolve   — minutes / hours / days
//   prompt          — pre-written Ask Joe AI prompt (Joe just
//                     fills in the customer/deal specifics)
//   playbook[]      — numbered step-by-step action checklist
//   codeRefs[]      — building code references where relevant
//   relatedScenarios — other scenarios likely to follow
//
// Exposes window.DecisionEngine with query + render helpers.
// ============================================================

(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  // ═════════════════════════════════════════════════════════
  // 1. INSURANCE CLAIMS (10 scenarios)
  // ═════════════════════════════════════════════════════════
  const INSURANCE_CLAIMS = [
    {
      id: 'adjuster-denied-scope',
      title: 'Adjuster denied my scope',
      tagline: 'Full scope denied or flagged as overstated',
      situation: 'Adjuster looked at the damage and denied most or all of the scope. They may say the damage is cosmetic, pre-existing, or below the policy threshold. The homeowner owns the claim: your part is the facts about the roof.',
      priority: 'high',
      timeToResolve: 'hours',
      prompt: `I have an insurance claim where the adjuster just denied [most/all] of my scope at [property address]. The carrier is [carrier name], claim number [claim #], adjuster is [name]. Their stated reason is: [adjuster reason]. I've already [attached photos/measurements/what you have]. The homeowner decides what to do with the claim. Help me put together a damage report the homeowner can use, with:

1. What the photos and measurements show, slope by slope, in plain facts
2. Whether a compatible shingle is still available, and whether the damaged area can be repaired, and what proves it
3. Any code section that applies to this work in this town, only if you are sure of it
4. A short note to the homeowner saying what is in the report and that the next step is theirs`,
      playbook: [
        'Photograph every damaged slope: wide, then close, with a chalked test square',
        'Check two things and keep the proof: is a compatible shingle still available, and can the area be repaired without breaking the shingles around it?',
        'Get the supplier\'s or maker\'s answer on availability in writing',
        'Give the homeowner the report. They own the claim, and they decide whether to send it and whether to ask for a second look',
        'If the homeowner asks for a second look, offer to be there and show what you documented',
        'Do not argue the policy or coverage for them. In Ohio and Kentucky that is not a contractor\'s job'
      ],
      codeRefs: [],
      relatedScenarios: ['partial-approval', 'supplement-denied', 'reinspection-request']
    },
    {
      id: 'partial-approval',
      title: 'Partial approval — need to supplement',
      tagline: 'Adjuster approved some items, denied others',
      situation: 'Adjuster approved part of the scope and left out or cut specific line items. Your job is to show what the work needs and why, item by item.',
      priority: 'high',
      timeToResolve: 'hours',
      prompt: `I got a partial approval on an insurance claim. Approved: [list items]. Denied or underbilled: [list items]. Adjuster is [name] at [carrier]. Help me build a supplement package that:

1. Lists each missing or short item with why the work needs it, and a code section only where one clearly applies
2. Provides photo justification for each item
3. Shows the cost delta with OH&P calculations
4. Drafts a short factual cover note for the homeowner, who decides whether to submit the supplement`,
      playbook: [
        'Open the NBD Pro Supplement Builder (from V2 Estimate Builder)',
        'Add denied items one by one with photos + code refs + reasoning',
        'For under-billed items, use "Modify Quantity" to show original vs new qty',
        'Generate the formal Supplement Letter PDF',
        'Give the supplement letter to the homeowner to submit.',
        'Mark the supplement as "submitted" in the CRM only after the homeowner submits it'
      ],
      codeRefs: ['RCO R905', 'RCO R903'],
      relatedScenarios: ['adjuster-denied-scope', 'supplement-denied', 'discovered-damage']
    },
    {
      id: 'supplement-denied',
      title: 'Supplement got denied',
      tagline: 'Supplement request came back denied or partial',
      situation: 'You submitted a supplement and the carrier came back denying it or partially approving it. You need to check your facts and give the homeowner any missing documentation.',
      priority: 'high',
      timeToResolve: 'hours',
      prompt: `My supplement for claim [claim #] with [carrier] came back [denied/partially approved]. Denied items: [list]. Their stated reason: [reason]. Help me:

1. Read their stated reason and list which facts about the work it leaves open
2. Draft a short factual summary for the homeowner, who decides whether to send it: photos, measurements, maker instructions, and a code section where one clearly applies
3. Write a plain note to the homeowner: what was turned down, what it means for the job, and that the next step on the claim is theirs
4. Say what I should do about the work itself while we wait`,
      playbook: [
        'Read the reason they gave, word for word',
        'Give the homeowner what was missing: photos, measurements, maker instructions, and the code section if one clearly applies. The homeowner decides whether to send it.',
        'Keep it to facts about the work. Do not argue what the policy covers',
        'Tell the homeowner what was turned down and what it means for the job',
        'The homeowner decides what to do next with their insurer. Before doing any extra work, get the homeowner\'s written agreement to the work and its price. On Kentucky insurance jobs, nothing is due at signing; payment waits until the insurer\'s written coverage decision and the cancellation period have passed'
      ],
      codeRefs: ['RCO R905', 'RCO R903.2', 'RCO R1003.20 (crickets)', 'RCO R806 (ventilation)'],
      relatedScenarios: ['partial-approval', 'adjuster-escalation']
    },
    {
      id: 'discovered-damage',
      title: 'Discovered damage during tear-off',
      tagline: 'Crew found damage not visible during inspection',
      situation: 'During the tear-off phase, crew discovered additional damage (rotted decking, failing framing, hidden water damage) that wasn\'t visible during the adjuster inspection.',
      priority: 'high',
      timeToResolve: 'same-day',
      prompt: `My crew just discovered [type of damage] at [property] that wasn\'t visible during the adjuster inspection. Tell the homeowner right away and photograph the damage before it is covered. Help me:

1. Write justification text showing this damage was not accessible during original inspection
2. Identify the code reference that requires repair
3. Calculate the supplement cost (material + labor + OH&P)
4. Generate a short factual note and photo set for the homeowner, who decides whether to send them to the adjuster and whether to ask for a supplement`,
      playbook: [
        'STOP work on that area — do not cover up the damage',
        'Take 20+ photos from multiple angles with measurements visible',
        'Mark the damage with chalk or tape for scale in photos',
        'Open NBD Pro Supplement Builder, add the item with photos',
        'Give the homeowner the photos and the supplement note. The homeowner decides whether to send them.',
        'Ask the homeowner whether they want you there if the adjuster comes back out',
        'Document all attempts to contact in the customer timeline'
      ],
      codeRefs: ['RCO R802 (framing)', 'RCO R803 (sheathing)', 'RCO R905.2.1 (solid deck)'],
      relatedScenarios: ['partial-approval', 'supplement-letter', 'structural-repair']
    },
    {
      id: 'acv-vs-rcv',
      title: 'Customer confused about ACV vs RCV',
      tagline: 'Customer doesn\'t understand the two-check process',
      situation: 'Customer received the ACV check and thinks that\'s all the insurance is paying. They don\'t understand the recoverable depreciation / RCV process.',
      priority: 'medium',
      timeToResolve: 'minutes',
      prompt: `Help me explain ACV vs RCV to a customer named [name] in plain English. Their policy: [carrier, claim #]. ACV amount: [$]. Depreciation: [$]. RCV: [$]. Draft:

1. A simple 3-paragraph explanation they can understand
2. A plain list of the amounts shown on the insurer's documents, stating that the insurer decides if and when it will pay any depreciation
3. A short paragraph stating our own payment schedule from the agreement, and that questions about insurance payments go to the homeowner's insurer or agent.`,
      playbook: [
        'Sit down with the customer and the policy declaration',
        'Say: "Your insurer or agent can explain how actual cash value and replacement cost value apply to your policy."',
        'Explain in general terms only: "ACV means actual cash value. RCV means replacement cost value. Your insurer can tell you how these are calculated for your claim."',
        'Reassure: "Your payments follow the payment schedule in your agreement. After completion, we send the final invoice. Your insurer decides whether it will release any recoverable depreciation."',
        // 2026-09-25 (deposit rule, deposit-rule.js): was "the 50/50 deposit
        // structure" — not the insurance rule.
        'Walk them through the signed agreement so they see the payment schedule. In Ohio: over $2,000, 50% before work begins and the balance when the work is complete; $2,000 or less, all of it when the work is complete. For Ohio jobs over $25,000, show the customer the separate payment schedule for that job. In Kentucky, nothing at signing.',
        'Set expectation: "Your insurer decides how many checks to send and who they are payable to. You pay according to the payment schedule in your agreement."'
      ],
      codeRefs: [],
      relatedScenarios: ['customer-deductible-waiver', 'two-check-process']
    },
    {
      id: 'customer-deductible-waiver',
      title: 'Customer wants deductible waived',
      tagline: 'Customer asks NBD to "absorb" the deductible',
      situation: 'Customer wants us to waive, discount, or absorb their insurance deductible. This is illegal insurance fraud in most states.',
      priority: 'high',
      timeToResolve: 'minutes',
      prompt: `A customer is asking me to waive or absorb their deductible on claim [claim #]. Help me:

1. Explain clearly why this is insurance fraud (OH Revised Code + KY equivalent)
2. Draft a polite but firm response I can text or email
3. Suggest a legitimate alternative (financing or a payment plan for the deductible — never a discount, credit or rebate on an insurance job; KRS 367.628(2) bars them in Kentucky)
4. Document this interaction in the customer record so it\'s traceable`,
      playbook: [
        'Politely but firmly say NO to waiving the deductible',
        'Explain: "That would be insurance fraud and I can lose my license"',
        'Offer alternatives: a payment plan or financing. On an insurance job, no discount, credit, rebate or referral credit against the price — KRS 367.628(2) bars them in Kentucky',
        'Document the conversation in the customer timeline',
        'If they insist, walk away — the risk is not worth it'
      ],
      codeRefs: ['OH Revised Code 2913.47 (Insurance Fraud)', 'KY Revised Statutes 304.47'],
      relatedScenarios: ['customer-wants-to-walk', 'legal-risks']
    },
    {
      id: 'two-check-process',
      title: 'Explaining the two-check process',
      tagline: 'Customer got two insurance checks and has questions',
      situation: 'The insurer sent more than one check, and the customer is unsure what each one is for.',
      priority: 'low',
      timeToResolve: 'minutes',
      prompt: 'Help me explain to a customer, in simple terms, why an insurer may send more than one check and what to do if the mortgage company is on a check. The customer pays according to the payment schedule in their agreement.',
      playbook: [
        'The insurer decides how many checks to send, when, and who they are payable to',
        'The customer pays according to the payment schedule in their agreement',
        'After completion, we send the customer the final invoice. The insurer decides whether it will release any recoverable depreciation',
        'If the mortgage company is on a check, the customer asks the mortgage company what it needs to release the money'
      ],
      codeRefs: [],
      relatedScenarios: ['acv-vs-rcv', 'customer-deductible-waiver']
    },
    {
      id: 'mortgage-company-on-check',
      title: 'Mortgage company is on the check',
      tagline: 'Insurance check has mortgage lender as co-payee',
      situation: 'Insurance check is made out to customer AND mortgage lender. Lender has to endorse before we can deposit.',
      priority: 'medium',
      timeToResolve: 'days',
      prompt: 'Help me handle an insurance claim where the mortgage company is on the check. The mortgage lender is [lender name], loan number [#]. Draft a cover letter to the lender explaining the claim, requesting endorsement, and listing the documentation they typically require (W-9, lien waiver, proof of completion, etc.).',
      playbook: [
        'Call the mortgage company\'s loss draft department (ask customer for number)',
        'Request their "claim packet requirements" — usually W-9, lien waiver, proof of completion',
        'Customer signs the check and sends it to the lender with the packet',
        'Lender inspects the work (they may send their own inspector)',
        'Lender releases funds in installments: 1/3 at start, 1/3 mid-work, 1/3 completion',
        'Track each release in the customer timeline',
        'Expect delays of 2-4 weeks per release'
      ],
      codeRefs: [],
      relatedScenarios: ['two-check-process', 'delayed-payment']
    },
    {
      id: 'reinspection-request',
      title: 'Homeowner wants a second look',
      tagline: 'The homeowner is asking their insurer to come back out',
      situation: 'The homeowner thinks the first visit missed damage and wants their insurer to look again. The homeowner asks for it; you supply the facts and show up.',
      priority: 'medium',
      timeToResolve: 'days',
      prompt: 'A homeowner wants their insurer to take a second look. What I found that the first visit may not have seen: [damage, slope by slope]. Help me write a one-page damage list with photo references that the homeowner can send with their own request. Facts about the roof only: nothing about coverage, the policy or what the insurer should pay.',
      playbook: [
        'Gather the photos that show damage the first visit may not have seen',
        'Put them in order by slope, with a plain caption on each',
        'Write a one-page damage list: where, what, and which photo shows it',
        'Give it to the homeowner. The request to the insurer comes from them',
        'Offer to be on the roof for the second visit and point out what you found',
        'Ask the homeowner to tell you the date so you can be there'
      ],
      codeRefs: [],
      relatedScenarios: ['adjuster-denied-scope', 'adjuster-escalation']
    },
    {
      id: 'adjuster-escalation',
      title: 'Homeowner can\'t get an answer',
      tagline: 'The insurer is slow or silent and the homeowner asks what to do',
      situation: 'The homeowner can\'t get an answer from their insurer and asks you what to do. It is their claim, so every contact about it is theirs to make. You can tell them who to call.',
      priority: 'high',
      timeToResolve: 'days',
      prompt: 'A homeowner can\'t get an answer from their insurer and is asking me what to do. Write a short, plain note I can give them that says: (1) the claim is theirs and I can\'t act for them, (2) who they can contact themselves: their insurer\'s claims line, their agent, their state insurance department, or an attorney or licensed public adjuster they pick, (3) what I can still do: my photos, measurements and estimate, and being there if the insurer comes back out.',
      playbook: [
        'Tell the homeowner plainly: "It\'s your claim, so the calls about it have to come from you"',
        'Give them their options: the insurer\'s claims line, their agent, or their state insurance department (Ohio: insurance.ohio.gov, Kentucky: insurance.ky.gov)',
        'If they want someone to act for them, that is an attorney or a licensed public adjuster they choose. Do not pick one for them or take a fee for it',
        'Make sure they have your photos, measurements and estimate',
        'Protect the roof if it is leaking: a tarp or emergency repair on its own invoice',
        'Check in weekly about the roof, not the claim'
      ],
      codeRefs: ['ORC 3951 (public adjusters)', 'KRS 367.620 to 367.628'],
      relatedScenarios: ['adjuster-denied-scope', 'reinspection-request']
    }
  ];

  // ═════════════════════════════════════════════════════════
  // 2. SALES & OBJECTIONS (10 scenarios)
  // ═════════════════════════════════════════════════════════
  const SALES_OBJECTIONS = [
    {
      id: 'customer-wants-to-wait',
      title: 'Customer wants to wait until spring',
      tagline: 'Roof is damaged but customer wants to delay',
      situation: 'Customer has obvious damage but keeps pushing the decision. Common objection: "Let\'s wait until spring" or "We\'ll deal with it when it rains again."',
      priority: 'high',
      timeToResolve: 'minutes',
      prompt: `A customer with [damage type] at [property] is saying they want to wait until spring. They're probably worried about money or are shopping around. Help me:

1. Draft a 3-part conversation script: acknowledge → educate → offer
2. List the honest reasons not to leave a damaged roof over winter (leaks, wet decking, interior damage, scheduling)
3. Offer a small step they can take now, like a tarp or a dated photo record
4. If they mention insurance: tell them to ask their insurer about any deadline, because it depends on their policy`,
      playbook: [
        'Acknowledge their concern: "I understand, that makes sense"',
        'Be honest about the risk: show them the spots that can leak over winter',
        'If they mention insurance: "Your policy sets the deadline. Your insurer or agent can tell you the date"',
        'On Kentucky insurance jobs, do not offer a discount, rebate or anything else of value tied to the insurance',
        'Mention the manufacturer warranty only in general terms: "The shingle maker\'s warranty says when coverage starts. Ask me for the current warranty for the product you choose."',
        'Final ask: "Can I at least leave you dated photos, so you have them whatever you decide?"',
        'If they still say no: book a follow-up call in 2 weeks'
      ],
      codeRefs: [],
      relatedScenarios: ['customer-shopping-around', 'financing-objection']
    },
    {
      id: 'customer-shopping-around',
      title: 'Customer is shopping around',
      tagline: '"I want to get a couple more quotes"',
      situation: 'Customer wants to get multiple quotes before deciding. This is normal, but it\'s your chance to pre-emptively handle the comparison.',
      priority: 'medium',
      timeToResolve: 'minutes',
      prompt: `A customer said they want to get more quotes. Help me draft a respectful "shopping around" conversation that:

1. Validates their decision
2. Gives them a framework for evaluating contractors (not just price)
3. Pre-emptively handles the "lowest bid" objection
4. Offers to be the FIRST or LAST quote (both have advantages)
5. Leaves them with a concrete follow-up plan`,
      playbook: [
        'Say: "That\'s smart, I\'d do the same thing. Here\'s what to look for:"',
        'Give them a 5-point checklist: license #, insurance, manufacturer certs, reviews, warranty',
        'Warn about storm chasers: "Out-of-state contractors disappear after the job"',
        'Offer to be LAST quote: "Come back to me after you\'ve seen others — I\'ll match or beat in writing"',
        'If they\'re price-focused: offer a "price match within 10%" guarantee',
        'Close with a specific follow-up date: "I\'ll call you Tuesday — what time works?"'
      ],
      codeRefs: [],
      relatedScenarios: ['customer-wants-to-wait', 'price-objection', 'bid-matching']
    },
    {
      id: 'price-objection',
      title: '"Your price is too high"',
      tagline: 'Direct price pushback',
      situation: 'Customer says the price is too high, often after seeing a competing quote.',
      priority: 'high',
      timeToResolve: 'minutes',
      prompt: `A customer said my price is too high compared to [competitor/amount]. Help me:

1. Ask questions to isolate whether it's the overall cost, scope difference, or comparing apples to oranges
2. Draft a scope comparison script showing WHERE the difference is (material tier, labor, warranty, code upgrades)
3. Offer tier alternatives (Standard / Preferred / Elite) so they feel in control
4. Handle the "I saw the same work for half the price" objection without bashing the competitor`,
      playbook: [
        'Ask: "Can I see the other estimate so I can make sure we\'re comparing apples to apples?"',
        'Look for gaps: missing ice & water shield, cheaper shingles, no permit, no warranty',
        'Say: "Let me show you exactly what you\'re getting for the difference"',
        'Offer to drop to the "Standard" tier to match the competing price (same profit for you)',
        'Warn about too-good-to-be-true prices: "If it sounds too cheap, there\'s a reason"',
        'Use the "3 quotes" rule: "If our number is in the middle of 3 real quotes, we\'re fair"',
        'If they won\'t budge, walk away — don\'t damage your brand chasing low margins'
      ],
      codeRefs: [],
      relatedScenarios: ['customer-shopping-around', 'tier-downsell', 'price-match']
    },
    {
      id: 'spouse-decision',
      title: '"I need to talk to my spouse"',
      tagline: 'Decision-maker stall tactic',
      situation: 'Customer says they need to talk to their spouse before deciding. This is either legitimate or a polite way to decline.',
      priority: 'medium',
      timeToResolve: 'minutes',
      prompt: 'A customer says they need to talk to their spouse. Help me handle this without being pushy. Draft:\n\n1. A 2-sentence acknowledgment\n2. Questions to understand if the spouse is truly involved or if this is a stall\n3. An offer to explain the work to the spouse directly (phone, text with photos, or second visit)\n4. A specific follow-up commitment',
      playbook: [
        'Acknowledge: "Of course, this is a big decision"',
        'Ask: "Is there anything I can send them right now to help — photos, video, the estimate?"',
        'Offer a spouse call: "I\'d be happy to explain directly if they have questions"',
        'Book the follow-up NOW: "What\'s the best time for me to follow up — tomorrow at 6?"',
        'Send a photo recap text immediately after you leave',
        'If the spouse says no: ask for 5 minutes on the phone to address their specific concern'
      ],
      codeRefs: [],
      relatedScenarios: ['customer-wants-to-wait', 'follow-up-timing']
    },
    {
      id: 'financing-objection',
      title: '"I can\'t afford it right now"',
      tagline: 'Affordability objection',
      situation: 'Customer can\'t afford the out-of-pocket cost or is worried about financing.',
      priority: 'high',
      timeToResolve: 'minutes',
      prompt: 'A customer can\'t afford an out-of-pocket roof replacement of [$amount]. Help me walk them through the options: checking real offers through our lending-marketplace partner (soft credit pull, rates and terms set by the lender), tax refund timing, home equity line, or insurance-only path if applicable. Never promise a specific rate or 0% — offers vary by credit profile and lender.',
      playbook: [
        'Understand which scenario: cash job vs insurance with deductible issue',
        'Run the financing pre-qual together — soft pull, real offers from multiple lenders in about a minute (good for cash jobs)',
        'Tax refund timing: "If we start in February, you get most of your refund before final payment"',
        'HELOC: lower interest than financing, 30+ year term',
        'For insurance claims: the deductible is always the homeowner\'s to pay — never absorb, waive, rebate or discount any of it, for referrals or anything else (insurance fraud in OH and KY; KRS 367.628(2)(b)). Offer financing or a payment plan instead',
        'Walk them through the math in writing so they can show their family',
        'Never pressure — "Take your time, here are the options"'
      ],
      codeRefs: [],
      relatedScenarios: ['customer-wants-to-wait', 'deductible-waiver', 'payment-plans']
    },
    {
      id: 'new-roof-not-needed',
      title: '"I don\'t need a new roof"',
      tagline: 'Customer denies the damage exists',
      situation: 'Customer looks at the damage you pointed out and says it\'s not that bad, or denies it exists.',
      priority: 'high',
      timeToResolve: 'minutes',
      prompt: 'A customer is refusing to acknowledge damage on their roof. I saw [specific damage]. Help me:\n\n1. Draft an educational script explaining how hail damage progresses over time\n2. Suggest non-pushy ways to help them see the damage (photos, video, drone footage)\n3. Handle the "my roof looks fine from the ground" objection\n4. Leave them with photos and no pressure. Whether to call their insurer is their choice, and I don\'t push it',
      playbook: [
        'Don\'t argue. Say: "You\'re right to be skeptical, let me show you"',
        'Walk them to a ladder spot where they can see close-up',
        'Show them the difference between hail hits and normal wear',
        'Give them the photos: "These are yours. Show them to anyone you like"',
        'If they still deny: "OK, I respect that. Call me if you change your mind"',
        'Leave them a business card with your photo and warranty info'
      ],
      codeRefs: [],
      relatedScenarios: ['customer-wants-to-wait']
    },
    {
      id: 'customer-is-handy',
      title: '"I\'ll DIY it"',
      tagline: 'Customer thinks they can replace it themselves',
      situation: 'Customer wants to replace the roof themselves to save money.',
      priority: 'medium',
      timeToResolve: 'minutes',
      prompt: 'A customer is considering DIY-ing their own roof replacement. Help me respectfully walk them through the risks: warranty voids, insurance policy exclusions, code compliance, safety, time commitment, tool costs. Be honest — don\'t scare them, but give them real data.',
      playbook: [
        'Respect their ambition: "That takes real skills, I\'ve seen people do it"',
        'Walk through the real costs: permit, dumpster, materials, tool rental, own time',
        'Warranty: manufacturers void shingle warranty if not installed by a certified pro',
        'Insurance: most homeowners policies EXCLUDE DIY-caused damage (water intrusion during DIY)',
        'Code: pulling a permit requires an inspection — most DIY fails first inspection',
        'Time: 2 people full-time for 5-7 days plus planning + disposal',
        'Offer compromise: "Hire us for the critical parts (underlayment, flashing, ridge) and save on labor"'
      ],
      codeRefs: ['RCO R105 (Permits)', 'RCO R108 (Inspection)'],
      relatedScenarios: ['financing-objection', 'warranty-importance']
    },
    {
      id: 'door-knock-first-impression',
      title: 'First impression at the door',
      tagline: 'Opening line for cold door-knock',
      situation: 'Cold door-knock after a storm. First 10 seconds determine if you get inside.',
      priority: 'high',
      timeToResolve: 'minutes',
      prompt: 'Help me craft the perfect 30-second door-knock opener for post-storm canvassing in [neighborhood]. Include: name + company, specific reason I\'m at their door (not "pitching" — specific damage/event), what I\'m asking for (2 minutes), no-pressure close.',
      playbook: [
        'Step back from the door after knocking (non-threatening)',
        'Name + company: "Hi, I\'m Joe with No Big Deal, we\'re local in Goshen"',
        'Reason: "I\'m walking the street because we got hit with [storm type] on [date]"',
        'Specific: "I noticed [specific thing about their roof] from the street"',
        'Ask: "Can I do a free 10-minute roof inspection and show you what I see?"',
        'No-pressure close: "No obligation, no pressure — I just want to give you peace of mind"',
        'If no answer, leave a door hanger + photo business card'
      ],
      codeRefs: [],
      relatedScenarios: ['d2d-territory-plan', 'storm-canvassing']
    },
    {
      id: 'referral-ask',
      title: 'Asking for a referral after the job',
      tagline: 'Turning a happy customer into 3 more',
      situation: 'Just finished a job and the customer is thrilled. This is the moment for the referral ask — most contractors miss it.',
      priority: 'medium',
      timeToResolve: 'minutes',
      prompt: 'I just finished a job for [customer]. They\'re happy. Help me craft a natural referral ask that: (1) thanks them first, (2) asks for a specific number (3 neighbors, not "anyone"), (3) offers a concrete incentive that is lawful for this job (on an insurance job, never a credit against their price — KRS 367.628(2) in Kentucky), (4) makes it easy (I\'ll give them a card to hand out, or they can introduce me).',
      playbook: [
        'Wait until they\'ve seen the finished job and said something positive',
        'Thank them: "Thanks for trusting us with this"',
        'Referral ask: "I\'d love to help 3 more families on your street — who do you know?"',
        'Offer (cash jobs): "$100 referral credit for every neighbor whose job is paid in full" — never a credit against an insurance job\'s price (KRS 367.628(2)(c)-(d) in Kentucky)',
        'Make it easy: "Here are 5 cards with my photo and direct line"',
        'Ask permission to mention them: "Can I say \'Jennifer sent me\' when I knock?"',
        'Leave a small thank-you (cookies, a card) within a week — Kentucky bars giving an insured anything worth more than $100 (KRS 367.628(2)(d))'
      ],
      codeRefs: [],
      relatedScenarios: ['review-request', 'referral-program']
    },
    {
      id: 'review-request',
      title: 'Getting a Google review',
      tagline: 'Asking for a review the right way',
      situation: 'Customer finished the job and you need a Google review. Most contractors ask wrong and get 20% conversion. Good ask = 60%.',
      priority: 'medium',
      timeToResolve: 'minutes',
      prompt: 'Help me write a Google review request text message that a customer will actually respond to. Include: personal tone, specific job detail, 1-tap link, frictionless ask, and a fallback if they say no (email?).',
      playbook: [
        'Wait 24-48 hours after job completion (fresh but not pushy)',
        'Text first — higher response than email',
        'Personal opener: "Hey [name], Joe here from NBD"',
        'Specific: "Thank you again for trusting us with your [color] shingles"',
        'Ask: "Would you mind leaving us a quick Google review? Here\'s the 1-tap link: [link]"',
        'Make it easy: pre-fill stars if possible, link direct to your Google review page',
        'If they say no: "No worries! Is there anything I could have done better?"',
        'Track conversion — if under 50%, tweak the message'
      ],
      codeRefs: [],
      relatedScenarios: ['referral-ask', 'reputation-management']
    }
  ];

  // ═════════════════════════════════════════════════════════
  // 3. CREW & OPS (8 scenarios)
  // ═════════════════════════════════════════════════════════
  const CREW_OPS = [
    {
      id: 'crew-no-show',
      title: 'Crew no-show day of install',
      tagline: 'Crew didn\'t show up, customer is at home waiting',
      situation: 'You have a scheduled install, crew was supposed to be onsite at 7am, it\'s 8:30 and they\'re not there and not answering.',
      priority: 'high',
      timeToResolve: 'same-day',
      prompt: `My crew didn't show up for an install at [property] today. Customer is at home expecting us. Help me:

1. Draft an urgent but professional message to the customer
2. Create a quick decision tree: can I get a backup crew in 2 hours? If not, how do I reschedule without losing the customer?
3. Calculate the impact (material on truck, customer trust, schedule cascade)
4. Write a recovery plan I can execute in the next 60 minutes`,
      playbook: [
        'Call the customer IMMEDIATELY — do not text, call personally',
        'Say: "I wanted to be the first to tell you we\'ve had a crew issue this morning"',
        'Never blame the crew publicly — "my team" owns the problem',
        'Have a backup plan ready: reschedule tomorrow, or Plan B crew if you have one',
        'Offer specific compensation on a cash job: 5% off or an upgraded ridge vent. On an insurance job, no discount or credit against the price (KRS 367.628(2) in Kentucky) — offer schedule priority instead',
        'Follow up with a text summary of the call',
        'Address the crew issue separately — never in front of the customer',
        'Document everything in the customer timeline'
      ],
      codeRefs: [],
      relatedScenarios: ['weather-delay', 'customer-trust-recovery']
    },
    {
      id: 'weather-delay',
      title: 'Weather forced a delay',
      tagline: 'Rain or storm mid-install, need to dry in',
      situation: 'Storm rolling in during a tear-off. Need to dry in the roof to protect the interior.',
      priority: 'high',
      timeToResolve: 'minutes',
      prompt: 'A storm is rolling in during a roof tear-off at [property]. Help me: (1) Decide when to stop work and dry in, (2) Draft a short text to the customer explaining the delay, (3) Calculate the additional cost (tarp, extra day labor, wasted underlayment), (4) Set expectations for the reschedule.',
      playbook: [
        'Check radar continuously — know when to stop',
        'Stop with enough time to fully dry-in before rain hits (allow 45 min minimum)',
        'Cover every open area with heavy-duty tarps, weighted with 2x4s',
        'Seal all penetrations with peel-and-stick as you go',
        'Text customer: "Weather is moving in. We\'re stopping at [time] and will be back [date]. Your roof is fully protected."',
        'Send photo of the tarped roof so they feel confident',
        'Reschedule the next weather-clear day — move other jobs if necessary',
        'Document the delay in the customer timeline with photos'
      ],
      codeRefs: ['NRCA Wet Weather Guidelines'],
      relatedScenarios: ['crew-no-show', 'schedule-cascade']
    },
    {
      id: 'material-damaged',
      title: 'Material damaged or wrong delivery',
      tagline: 'Supplier delivered wrong/damaged materials',
      situation: 'Supplier dropped off materials but the color is wrong, or bundles are water-damaged, or the order is short.',
      priority: 'high',
      timeToResolve: 'same-day',
      prompt: 'My supplier delivered [wrong color / damaged / short count] materials for a job at [property]. Help me: (1) Document the problem with photos, (2) Call the supplier with a firm but professional script, (3) Decide whether to proceed with partial material or wait for correct delivery, (4) Update the customer on the delay impact.',
      playbook: [
        'Take photos IMMEDIATELY before any materials are moved',
        'Call the supplier, not the delivery driver: "I need a manager"',
        'Specific ask: "Can you deliver the correct material today, and what\'s your ETA?"',
        'If they can\'t deliver same-day, ask for a credit + rush delivery tomorrow',
        'Decide: proceed with corrected partial, or tarp and restart tomorrow',
        'Never install wrong color or water-damaged materials — warranty voids',
        'Update customer proactively — short text with next steps'
      ],
      codeRefs: ['Manufacturer installation requirements'],
      relatedScenarios: ['weather-delay', 'supplier-issues']
    },
    {
      id: 'underwater-job',
      title: 'Underwater on a job',
      tagline: 'Job is losing money — bid too low',
      situation: 'You realized mid-job that you bid the project too low and are losing money on it. Have to decide whether to cut corners, eat the loss, or negotiate with the customer.',
      priority: 'high',
      timeToResolve: 'hours',
      prompt: `I'm underwater on a job at [property]. Original bid was [$amount], actual cost is tracking toward [$amount]. Help me:

1. Figure out where the overrun came from (material, labor, hidden damage, scope creep)
2. Decide if I should go back to the customer for a change order
3. Draft a respectful change order request if applicable
4. Calculate what I need to recover at minimum to not lose money
5. Lessons learned for the next estimate`,
      playbook: [
        'Never cut corners to make up margin — you\'ll eat it on warranty or reputation',
        'Identify the cause: scope creep (customer added work), hidden damage (discovery), bid error',
        'If scope creep: justify change order with original scope comparison',
        'If hidden damage: supplement the insurance claim if applicable',
        'If bid error: eat the loss, learn from it, update your rates in Settings',
        'Never go back to customer with a vague "we need more money" — specific justification only',
        'After the job, review what went wrong and document in your estimate template'
      ],
      codeRefs: [],
      relatedScenarios: ['discovered-damage', 'pricing-audit', 'change-order']
    },
    {
      id: 'crew-quality-issue',
      title: 'Crew did sloppy work',
      tagline: 'Quality problem on a finished job',
      situation: 'Customer (or your walk-through) identified quality issues on a finished job — bad ridge, wrong nail pattern, leaky flashing.',
      priority: 'high',
      timeToResolve: 'days',
      prompt: 'My crew did sloppy work on a job at [property]. Customer noticed [specific issue]. Help me: (1) Write a same-day apology message, (2) Schedule a fix without blaming the crew publicly, (3) Decide who eats the cost, (4) Document the repair for warranty purposes, (5) Address the crew issue internally.',
      playbook: [
        'Acknowledge the issue immediately — never deflect or make excuses',
        'Apologize specifically: "That\'s not our standard, I\'m going to fix it"',
        'Schedule the fix within 48 hours — no "I\'ll look at it next week"',
        'Send the best crew to do the fix, not the same one who messed up',
        'Photograph the fix for warranty documentation',
        'Offer something extra as goodwill: gutter cleaning or touchup paint (no price credit on an insurance job — KRS 367.628(2) in Kentucky)',
        'Address the crew internally after — training, rebuke, or replacement',
        'Update your QC process so it doesn\'t happen again'
      ],
      codeRefs: ['NBD Labor Warranty Standards'],
      relatedScenarios: ['customer-trust-recovery', 'warranty-claim']
    },
    {
      id: 'schedule-cascade',
      title: 'Schedule cascade from delay',
      tagline: 'One delay is pushing everything back',
      situation: 'A weather or crew delay is cascading — the job that was delayed pushes the next job, which pushes the next.',
      priority: 'high',
      timeToResolve: 'hours',
      prompt: 'I have a schedule cascade from a [reason] delay. Jobs affected: [list]. Help me: (1) Prioritize which customer to reschedule first, (2) Draft a template message I can send to each affected customer, (3) Decide if I need to hire a second crew temporarily, (4) Prevent this from happening again.',
      playbook: [
        'Sort affected customers by urgency (leaks, insurance deadlines, closings)',
        'Call the highest-priority customer first — not email or text',
        'Offer specific new dates — not "next week"',
        'Consider subcontracting to a trusted peer crew for 1-2 jobs',
        'Send a unified update to all affected customers so they know you\'re handling it',
        'Build 20% buffer into your schedule going forward',
        'Document the cause — was it preventable?'
      ],
      codeRefs: [],
      relatedScenarios: ['weather-delay', 'crew-no-show']
    },
    {
      id: 'inspection-fail',
      title: 'Failed a city inspection',
      tagline: 'Inspector failed the roof',
      situation: 'City inspector showed up and failed the installation. Need to fix before passing.',
      priority: 'high',
      timeToResolve: 'days',
      prompt: 'I failed a roof inspection at [property]. Inspector noted: [issue]. Help me: (1) Understand the code reference they cited, (2) Decide if the fix is easy or structural, (3) Schedule the re-inspection ASAP, (4) Inform the customer without damaging trust.',
      playbook: [
        'Get the specific code reference from the inspection report',
        'Look up the code in RCO or KRC to confirm the inspector\'s interpretation',
        'If the inspector is wrong: politely request a supervisor review (rare but happens)',
        'If the inspector is right: schedule the fix immediately',
        'Call the customer: "We\'re addressing one small item the inspector flagged"',
        'Don\'t over-apologize — inspections are normal',
        'Request the re-inspection within 3 business days',
        'Update your QC checklist to catch this issue going forward'
      ],
      codeRefs: ['RCO R108', 'KRC R109'],
      relatedScenarios: ['crew-quality-issue', 'warranty-claim']
    },
    {
      id: 'dumpster-issue',
      title: 'Dumpster problem',
      tagline: 'Dumpster didn\'t arrive or wrong size',
      situation: 'Scheduled dumpster didn\'t arrive, or arrived in the wrong size, blocking the job.',
      priority: 'medium',
      timeToResolve: 'same-day',
      prompt: 'My dumpster [didn\'t arrive / is wrong size] for a job at [property]. Help me: (1) Call the dumpster company with a firm script, (2) Decide if we proceed with manual debris piles, (3) Update the customer on impact.',
      playbook: [
        'Call the dumpster company manager, not dispatch',
        'Specific ask: "I need a 30-yard at [address] within 2 hours"',
        'If they can\'t: have a backup vendor in your contacts (always keep 2)',
        'If you have to proceed: pile debris on a tarp in the driveway, then haul',
        'Tell the customer: "We\'re working around a vendor issue, no impact to your roof"',
        'Never leave debris on the customer\'s lawn overnight',
        'Document the vendor failure and consider switching suppliers if recurrent'
      ],
      codeRefs: [],
      relatedScenarios: ['material-damaged', 'schedule-cascade']
    }
  ];

  // ═════════════════════════════════════════════════════════
  // 4. PRICING (8 scenarios)
  // ═════════════════════════════════════════════════════════
  const PRICING = [
    {
      id: 'price-match',
      title: 'Price matching a competitor',
      tagline: 'Customer wants us to match a lower bid',
      situation: 'Customer brings us a competing quote that\'s lower and asks us to match it.',
      priority: 'medium',
      timeToResolve: 'minutes',
      prompt: 'A customer is asking me to match a competitor\'s bid of [$amount] on their [property] roof. My bid is [$amount]. Help me: (1) Compare scope line by line, (2) Identify where the competitor is cutting corners, (3) Decide if I can match safely or if I should walk, (4) Draft a respectful response either way.',
      playbook: [
        'Ask to see the competitor\'s estimate in writing',
        'Compare scope line by line: shingle brand/tier, underlayment, ice & water, flashing, ventilation, warranty',
        'Red flags: 3-tab shingles, felt underlayment only, no kickout flashing, no permit, no warranty',
        'If the competitor is cutting real scope: refuse to match, educate the customer instead',
        'If the competitor is legit and just priced tight: match or meet in the middle',
        'Never match below your cost basis (see Settings → Estimates for your floor)',
        'If matching: get a written acknowledgment that you\'re dropping to Standard tier'
      ],
      codeRefs: [],
      relatedScenarios: ['price-objection', 'tier-downsell']
    },
    {
      id: 'tier-downsell',
      title: 'Customer wants cheaper option',
      tagline: 'Budget-conscious customer — downsell to Standard tier',
      situation: 'Customer can\'t afford Preferred/Elite tier. Need to downsell to Standard without losing the sale.',
      priority: 'medium',
      timeToResolve: 'minutes',
      prompt: 'A customer is interested but can\'t afford my Preferred tier. Help me present the Standard tier as a respectable option without bashing the Preferred tier, and explain exactly what they\'re giving up (warranty length, impact rating, brand).',
      playbook: [
        'Never say "cheap" — say "Standard tier"',
        'Explain what they get: 30-year shingle, standard warranty, full code compliance',
        'Explain what they\'re giving up: impact rating, extended warranty, designer look',
        'Show the total price difference in absolute dollars, not %',
        'Offer to upgrade specific items: "We can do Standard tier shingles but upgrade the underlayment"',
        'Never pressure — the Standard tier is still a professional installation'
      ],
      codeRefs: [],
      relatedScenarios: ['price-match', 'financing-objection']
    },
    {
      id: 'pricing-audit',
      title: 'Pricing audit — am I charging enough?',
      tagline: 'Review pricing against margin targets',
      situation: 'You suspect you\'re leaving money on the table — not charging enough for certain line items or tiers.',
      priority: 'low',
      timeToResolve: 'hours',
      prompt: 'Help me audit my pricing against industry benchmarks and my margin targets. Current rates: Good [$]/SQ, Better [$]/SQ, Best [$]/SQ. Target margin: [%]. Review: (1) Am I at or above market for Cincinnati? (2) Where am I under-priced? (3) Recommend specific rate changes with expected revenue impact.',
      playbook: [
        'Pull last 10 completed jobs: total revenue, total cost, actual margin',
        'Compare actual margin to target (aim for 30%+ gross margin)',
        'Check per-SQ rates against local benchmarks ($500-$700 range in Cincinnati)',
        'Identify under-priced line items: pipe boots, flashing details, labor adders',
        'Update Settings → Estimates with new rates',
        'Re-run your most recent estimate to see new total',
        'Communicate rate change to crew and any channel partners'
      ],
      codeRefs: [],
      relatedScenarios: ['underwater-job', 'cost-basis-update']
    },
    {
      id: 'change-order',
      title: 'Change order request',
      tagline: 'Customer added scope mid-job',
      situation: 'Customer asked for additional work mid-job that wasn\'t in the original estimate.',
      priority: 'medium',
      timeToResolve: 'hours',
      prompt: 'A customer added scope mid-job: [description]. Original contract was [$]. Help me: (1) Price the change order at retail rates (not wholesale), (2) Draft a formal change order the customer signs before we do the work, (3) Update the total contract amount.',
      playbook: [
        'NEVER do additional work without a signed change order',
        'Price the change at full retail (no discount for mid-job)',
        'Write a 1-page change order: describes the work, new price, signature line',
        'Customer must sign BEFORE the work starts',
        'Take photos of the area before/during/after the change work',
        'Update the estimate total and email the updated version',
        'Track the change in the customer timeline'
      ],
      codeRefs: [],
      relatedScenarios: ['underwater-job', 'customer-trust']
    },
    {
      id: 'cost-basis-update',
      title: 'Supplier raised prices',
      tagline: 'Material cost went up — need to adjust',
      situation: 'Your supplier increased prices on shingles/materials. You need to update your cost basis and potentially your rates.',
      priority: 'medium',
      timeToResolve: 'hours',
      prompt: 'My supplier raised shingle prices by [$] per bundle. Help me: (1) Calculate the new per-SQ cost, (2) Decide how much of the increase to pass through to customers, (3) Update my Estimates settings, (4) Notify the crew about the new pricing.',
      playbook: [
        'Calculate the new per-SQ material cost (bundle price × 3 bundles/SQ)',
        'Update Settings → Estimates → Cost Basis for each tier',
        'Decide pass-through: usually 50-75% in a competitive market',
        'Update the per-SQ tier rates to reflect the new margin target',
        'Re-price any open estimates — let customers know it\'s locked at their current price if signed before [date]',
        'Update the material catalog in the Products view',
        'Send crew an update so they know cost basis changed'
      ],
      codeRefs: [],
      relatedScenarios: ['pricing-audit', 'customer-price-lock']
    },
    {
      id: 'insurance-vs-cash-pricing',
      title: 'Insurance vs cash pricing',
      tagline: 'Different rates for insurance vs cash customers',
      situation: 'Cash customers often get a better rate than insurance customers. Legal question: is this discriminatory?',
      priority: 'medium',
      timeToResolve: 'minutes',
      prompt: 'Help me understand the legality and ethics of charging different rates for insurance vs cash customers in OH/KY. Specifically: (1) Is it legal? (2) If so, what\'s the proper structure? (3) How do I explain the difference to a customer without seeming fraudulent?',
      playbook: [
        'Insurance pricing uses Xactimate-style line-item breakdowns with OH&P',
        'Cash pricing uses per-SQ tier rates without OH&P (customer isn\'t paying for overhead separately)',
        'Both are legal as long as the actual work performed matches the scope',
        'Never inflate an insurance scope just because insurance is paying',
        'Never give a cash discount that\'s less than the insurance bid if same scope',
        'Document pricing methodology in your company SOP',
        'Consult a local insurance attorney if you\'re unsure'
      ],
      codeRefs: ['OH Revised Code 2913.47', 'KY Revised Statutes 304.47'],
      relatedScenarios: ['deductible-waiver', 'pricing-audit']
    },
    {
      id: 'minimum-job-charge',
      title: 'Small repair: minimum visit charge',
      tagline: 'Customer wants a repair priced under your visit minimum',
      situation: 'A customer wants a small repair, and the work itself comes to less than your minimum for one visit.',
      priority: 'low',
      timeToResolve: 'minutes',
      prompt: 'A customer wants a small repair at [property]. The work itself comes to less than my visit minimum of [$]. Help me: (1) Explain in two plain sentences why one visit has a minimum, (2) Offer other small work we could do on the same trip, (3) Suggest what to say if they would rather hire a handyman.',
      playbook: [
        'Your number is in Settings, Estimates, as "Repair Minimum". Use that one, never a number from memory',
        'Some job templates carry their own minimum, and that one wins. Read the total on the estimate before you tell the customer a price',
        'Say: "There is a minimum for one visit. It covers the trip, the crew\'s time and the setup, however small the repair is."',
        'Look for other small work while you are there, so the visit does more for them: "Is there anything else you want us to look at on the same trip?"',
        'A small repair and a small roof have different minimums. Do not use one for the other',
        'If a handyman suits the job better, say so',
        'Going under the minimum is the owner\'s call. Ask before you offer it',
        'A repair the signed workmanship warranty covers is warranty work, not a new repair with a minimum'
      ],
      codeRefs: [],
      relatedScenarios: ['price-objection', 'customer-is-handy']
    },
    {
      id: 'customer-price-lock',
      title: 'Customer wants to lock a price',
      tagline: 'Customer wants to sign now but do the work later',
      situation: 'A customer wants today\'s price but would like the work done in two or three months.',
      priority: 'medium',
      timeToResolve: 'minutes',
      prompt: 'A customer wants my quoted price but would like the work done in [time period]. Our signed contract keeps the price on the signed estimate, and changes it only by a change order they approve in writing. Help me write a short, friendly reply that: (1) Tells them how to keep today\'s price, (2) Asks which weeks suit them, (3) Says the start date is an estimate.',
      playbook: [
        'Signing is what keeps the price: the contract price is the price on the signed estimate. There is no fee and no extra deposit to hold it',
        'After signing, the price changes only by a change order the customer approves in writing, except hidden decking damage, which the agreement charges per sheet up to the number of sheets written there. Do not promise or add a clause that raises it because a supplier did',
        'A quote that is not signed is good until the "valid through" date printed on it. After that, price it again before they sign',
        'Collect only the deposit on the signed estimate, when the agreement says it is due. The estimate works it out for you',
        'Kentucky insurance job: collect nothing at signing',
        'If they want the work months out, check with the owner before they sign, because the price is held until the work is done',
        'Write the weeks they asked for in the job notes, and tell them the start date is an estimate',
        'Before you order materials, check that the product and color they picked can still be bought'
      ],
      codeRefs: [],
      relatedScenarios: ['cost-basis-update', 'customer-shopping-around']
    }
  ];

  // ═════════════════════════════════════════════════════════
  // Combine into categories
  // ═════════════════════════════════════════════════════════

  const CATEGORIES = [
    {
      key: 'insurance',
      label: 'Insurance Claims',
      icon: '📋',
      description: 'What a contractor can document, send and say when the homeowner has a claim',
      color: '#BD5728',
      scenarios: INSURANCE_CLAIMS
    },
    {
      key: 'sales',
      label: 'Sales & Objections',
      icon: '🤝',
      description: 'Closing techniques, objection handling, and referral generation',
      color: '#2ECC8A',
      scenarios: SALES_OBJECTIONS
    },
    {
      key: 'crew',
      label: 'Crew & Ops',
      icon: '👷',
      description: 'No-shows, weather delays, quality issues, and jobsite problems',
      color: '#4A9EFF',
      scenarios: CREW_OPS
    },
    {
      key: 'pricing',
      label: 'Pricing',
      icon: '💰',
      description: 'Rate reviews, price matching, change orders, and cost basis updates',
      color: '#D4A017',
      scenarios: PRICING
    }
  ];

  // ═════════════════════════════════════════════════════════
  // Query helpers
  // ═════════════════════════════════════════════════════════

  function getAllScenarios() {
    return CATEGORIES.flatMap(c => c.scenarios.map(s => Object.assign({ category: c.key, categoryLabel: c.label }, s)));
  }

  function getCategoryScenarios(categoryKey) {
    const cat = CATEGORIES.find(c => c.key === categoryKey);
    return cat ? cat.scenarios : [];
  }

  function findScenario(id) {
    const all = getAllScenarios();
    return all.find(s => s.id === id) || null;
  }

  function searchScenarios(query) {
    query = (query || '').toLowerCase();
    if (!query) return getAllScenarios();
    return getAllScenarios().filter(s =>
      (s.title || '').toLowerCase().includes(query) ||
      (s.tagline || '').toLowerCase().includes(query) ||
      (s.situation || '').toLowerCase().includes(query) ||
      (s.id || '').toLowerCase().includes(query)
    );
  }

  function getHighPriority() {
    return getAllScenarios().filter(s => s.priority === 'high');
  }

  // ═════════════════════════════════════════════════════════
  // Public API
  // ═════════════════════════════════════════════════════════

  // ═════════════════════════════════════════════════════════
  // UI: scenario picker modal
  // ═════════════════════════════════════════════════════════
  // The data + query layer was loaded but never bound to UI — the
  // entire feature was inert. This minimal renderer surfaces the
  // 30+ scenarios as a category-tabbed picker, drops the chosen
  // prompt into Ask Joe (or onto the clipboard as a fallback), and
  // shows the playbook + code refs alongside.

  const _esc = (s) => String(s == null ? '' : s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');

  let _selectedCategoryKey = CATEGORIES[0].key;

  function _modalShell() {
    const existing = document.getElementById('nbd-decision-modal');
    if (existing) existing.remove();
    const overlay = document.createElement('div');
    overlay.id = 'nbd-decision-modal';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);' +
      'z-index:var(--z-modal,9000);display:flex;align-items:center;justify-content:center;padding:20px;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);';
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    return overlay;
  }

  function _renderPicker() {
    const overlay = _modalShell();
    const cat = CATEGORIES.find(c => c.key === _selectedCategoryKey) || CATEGORIES[0];
    overlay.innerHTML = `
      <div role="dialog" aria-label="Decision Engine — Pick a scenario"
           class="dem-bgs-bd1pxsolid-r14px">
        <div class="dem-p18px20px-bb1pxsolid-dflex">
          <div class="dex-ffbarlowco-fs22px-w800">
            DECISION ENGINE
          </div>
          <div class="dex-fs11px-cm-fx1">
            ${getAllScenarios().length} scenarios across ${CATEGORIES.length} categories
          </div>
          <button data-action="close" class="dem-bgtranspar-bd0-cm">×</button>
        </div>

        <div class="dex-p14px20px-dflex-gap8px">
          ${CATEGORIES.map(c => {
            const active = c.key === _selectedCategoryKey;
            return `<button data-cat="${_esc(c.key)}"
              style="padding:8px 14px;border-radius:8px;border:1px solid ${active ? c.color : 'var(--br,rgba(255,255,255,.1))'};
                     background:${active ? c.color + '22' : 'transparent'};color:${active ? c.color : 'var(--t,#E8EAF0)'};
                     font-size:12px;font-weight:700;cursor:pointer;font-family:inherit;letter-spacing:.04em;">
              ${_esc(c.icon || '')} ${_esc(c.label)} <span class="dex-opa6">(${c.scenarios.length})</span>
            </button>`;
          }).join('')}
        </div>

        <div class="dex-p020px8px-fle0">
          <input type="search" id="nbd-decision-search" placeholder="Search scenarios…" autocomplete="off"
                 class="dem-wd100-p10px12px-bgs2">
        </div>

        <div class="dex-p12px20px-fs11px-cm">
          ${_esc(cat.description || '')}
        </div>

        <div id="nbd-decision-list" class="dex-fx1-oveauto-p8px14px1">
          ${_renderScenarioList(cat.scenarios)}
        </div>
      </div>
    `;
    overlay.querySelector('[data-action="close"]').onclick = () => overlay.remove();
    overlay.querySelectorAll('[data-cat]').forEach(b => {
      b.onclick = () => {
        _selectedCategoryKey = b.getAttribute('data-cat');
        _renderPicker();
      };
    });
    const search = overlay.querySelector('#nbd-decision-search');
    if (search) {
      search.addEventListener('input', (e) => {
        const q = e.target.value.trim();
        const list = overlay.querySelector('#nbd-decision-list');
        if (!list) return;
        const scens = q
          ? searchScenarios(q)
          : getCategoryScenarios(_selectedCategoryKey);
        list.innerHTML = _renderScenarioList(scens);
        _bindScenarioClicks(overlay);
      });
    }
    _bindScenarioClicks(overlay);
    document.body.appendChild(overlay);
    // Keyboard contract (js/overlay-a11y.js): Escape closes, focus moves in and comes back.
    if (window.nbdOverlay) window.nbdOverlay.attach(overlay, { close: () => overlay.remove() });
    return overlay;
  }

  function _renderScenarioList(scens) {
    if (!scens || !scens.length) {
      return '<div class="dex-p30px-tacenter-cm">No scenarios match.</div>';
    }
    return scens.map(s => {
      const priColor = s.priority === 'high' ? '#E05252' : s.priority === 'medium' ? '#D4A017' : '#4A9EFF';
      return `<button data-scenario="${_esc(s.id)}" class="dem-dblock-wd100-taleft">
        <div class="dex-dflex-aicenter-gap8px">
          <strong class="dex-fs13px">${_esc(s.title)}</strong>
          ${s.priority ? `<span style="font-size:9px;padding:1px 6px;border-radius:8px;
              background:${priColor}22;color:${priColor};font-weight:700;letter-spacing:.05em;
              text-transform:uppercase;">${_esc(s.priority)}</span>` : ''}
        </div>
        <div class="dex-fs11px-cm">${_esc(s.tagline || '')}</div>
      </button>`;
    }).join('');
  }

  function _bindScenarioClicks(overlay) {
    overlay.querySelectorAll('[data-scenario]').forEach(b => {
      b.onclick = () => _renderScenarioDetail(b.getAttribute('data-scenario'));
    });
  }

  function _renderScenarioDetail(id) {
    const s = findScenario(id);
    if (!s) return;
    const overlay = _modalShell();
    const playbookHtml = (s.playbook || []).map(p => `<li class="dex-mb6px">${_esc(p)}</li>`).join('');
    const codesHtml = (s.codeRefs || []).map(c => `<span class="dem-dinlinebl-p2px7px-m2px4px2p">
      ${_esc(c)}</span>`).join('');
    overlay.innerHTML = `
      <div role="dialog" aria-label="Scenario detail"
           class="dem-bgs-bd1pxsolid-r14px">
        <div class="dem-p16px20px-bb1pxsolid-dflex">
          <button data-action="back" class="dem-bgtranspar-bd0-cm-2">←</button>
          <div class="dex-ffbarlowco-fs18px-w800">
            ${_esc(s.title)}
          </div>
          <button data-action="close" class="dem-bgtranspar-bd0-cm">×</button>
        </div>
        <div class="dex-fx1-oveauto-p18px22px">
          <div class="dex-fs12px-cm-mb14px">${_esc(s.situation || s.tagline || '')}</div>
          ${playbookHtml ? `<h3 class="dex-fs11px-ttuppercas-ls08em">Playbook</h3>
            <ol class="dex-m0-pad20px-fs13px">${playbookHtml}</ol>` : ''}
          ${codesHtml ? `<div class="dex-mt14px"><span class="dex-fs11px-cm-ttuppercas">Code refs:</span>${codesHtml}</div>` : ''}
        </div>
        <div class="dex-p14px20px-bt1pxsolid-dflex">
          <button data-action="ask-joe" class="dem-fx1-minw160px-p11px16px">
            Send to Ask Joe →
          </button>
          <button data-action="copy" class="dem-p11px16px-bgtranspar-bd1pxsolid">
            Copy prompt
          </button>
        </div>
      </div>
    `;
    overlay.querySelector('[data-action="close"]').onclick = () => overlay.remove();
    overlay.querySelector('[data-action="back"]').onclick = () => { overlay.remove(); _renderPicker(); };
    overlay.querySelector('[data-action="ask-joe"]').onclick = () => {
      overlay.remove();
      // If joe view exists, navigate and drop the prompt into the input.
      // We do NOT auto-send: scenario prompts contain mandatory [bracketed]
      // placeholders the rep must fill in before sending.
      const inp = document.getElementById('joeInput');
      if (typeof window.goTo === 'function' && inp) {
        window.goTo('joe');
        setTimeout(() => {
          const i2 = document.getElementById('joeInput');
          if (i2) {
            i2.value = s.prompt || s.tagline || s.title;
            i2.focus();
          }
        }, 120);
        return;
      }
      // Standalone fallback — copy + open ask-joe.html.
      try {
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(s.prompt || s.title);
      } catch (_) {}
      window.location.href = '/pro/ask-joe.html?prompt=' + encodeURIComponent((s.prompt || s.title).slice(0, 1500));
    };
    overlay.querySelector('[data-action="copy"]').onclick = () => {
      try {
        navigator.clipboard.writeText(s.prompt || s.title).then(() => {
          if (typeof window.showToast === 'function') window.showToast('Prompt copied to clipboard', 'success');
        });
      } catch (e) {
        console.warn('clipboard write failed:', e && e.message);
      }
    };
    document.body.appendChild(overlay);
    if (window.nbdOverlay) window.nbdOverlay.attach(overlay, { close: () => overlay.remove() });
  }

  function openPicker() { _renderPicker(); }
  function openScenario(id) { _renderScenarioDetail(id); }

  window.DecisionEngine = {
    CATEGORIES,
    count: getAllScenarios().length,
    getAllScenarios,
    getCategoryScenarios,
    findScenario,
    searchScenarios,
    getHighPriority,
    openPicker,
    openScenario,

    // Stats
    stats: {
      totalScenarios: getAllScenarios().length,
      byCategory: CATEGORIES.map(c => ({ key: c.key, label: c.label, count: c.scenarios.length })),
      highPriority: getAllScenarios().filter(s => s.priority === 'high').length
    }
  };

  console.log(`[DecisionEngine] ${window.DecisionEngine.count} scenarios loaded across ${CATEGORIES.length} categories.`);
})();
