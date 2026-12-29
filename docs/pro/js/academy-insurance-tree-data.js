// Decision-tree DATA for the insurance branch of the Real Deal Academy.
// Extracted from academy-insurance-tree.js (step-4e cleanup).
// Engine logic lives in real-deal-academy.js; the engine shim in
// academy-insurance-tree.js exposes this as window._academyInsuranceTree.
(function() {
  window.NBD_INSURANCE_TREE = [
    // ============================================================================
    // PHASE 1: PROSPECTING & FIRST CONTACT (6 nodes)
    // ============================================================================

    {
      id: 'ins_01_storm_territory',
      branch: 'insurance',
      phase: 'prospecting',
      phaseLabel: 'Prospecting & First Contact',
      phaseNumber: 1,
      title: 'Storm Event & Territory Selection',
      subtitle: 'Identifying neighborhoods hit by hail/wind and targeting your efforts',
      icon: '🌪️',
      content: `<div class="rda-content">
        <p>The foundation of insurance restoration work is knowing where the storms are hitting. You can't knock doors in neighborhoods that didn't experience storm damage—you'll face rejection, skepticism, and waste time. This is about being systematic and data-driven in your territory selection.</p>

        <p><strong>Weather Intelligence:</strong> Storm season changes by region. In Texas, hail season peaks April through June. In other areas, it's different. Subscribe to hail tracking services (Hail Report, Storm Shield, others) and set up alerts for your service area. When a storm hits, you'll get notifications within hours. Check the path, intensity, and estimated damage radius.</p>

        <p><strong>Hail Maps & Damage Prediction:</strong> Use tools that show historical hail paths and intensity. High-impact hail (golf ball size or larger) guarantees roof damage. Quarter-to-half-inch hail may not show cosmetic damage but often leaves structural vulnerability. Wind damage is trickier—straight-line winds of 60+ mph cause obvious damage; lower speeds may be subtle.</p>

        <p><strong>The Street Walk:</strong> Before you knock a single door, do a windshield survey. Drive slowly through the affected area and look for visible signs: missing shingles, dark streaks (hail hits), roof patches, or obvious repair activity. This tells you the damage was real and significant. Take photos of affected houses—this becomes your proof when you talk to skeptical homeowners.</p>

        <p><strong>Information Gaps:</strong> Some neighborhoods will have obvious damage on a few houses but not others. This is normal—hail is spotty. Some homes are hit hard; others a block away are untouched. Use the ones you can see to open conversations with neighbors: "I noticed your neighbor's roof took a hit. Have you looked at yours lately?"</p>

        <p><strong>Territory Exclusions:</strong> Stay away from areas you've already worked unless significant time has passed. Avoid homeowners who've explicitly said no (do-not-knock lists). Respect recent denials—if someone filed and got denied 2 weeks ago, they're not going to be receptive yet.</p>
      </div>`,
      checklist: [
        'Set up storm alert subscriptions for your service area',
        'Analyze historical hail paths and frequency maps',
        'Identify storm-impacted neighborhoods within 48 hours of event',
        'Do a windshield survey: drive affected areas and document visible damage',
        'Take geotagged photos of damaged roofs for reference',
        'Cross-reference with your do-not-knock list',
        'Prioritize neighborhoods with highest visible damage concentration',
        'Create a territory map with storm impact zones'
      ],
      proTips: [
        `The first 5-7 days after a storm is your goldilocks zone—damage is fresh and homeowners haven\'t been hammered by other contractors yet`,
        'Hail damage is cumulative: a roof with existing wear plus new hail damage is suddenly a problem',
        'Large hail (golf ball+) often comes with wind damage too—look for both types',
        `Use the visible damage on one house as your conversation opener: "I was working two houses down, saw your neighbor's damage..."`
      ],
      commonMistakes: [
        `Knocking in areas where there was minimal/no damage—you'll get slammed with objections`,
        'Waiting too long after a storm; homeowners talk to dozens of contractors by day 10',
        `Not doing the windshield survey; you look foolish asking about storm damage when there's no evidence`,
        'Ignoring the do-not-knock list and harassing people who already said no'
      ],
      nextNodes: ['ins_02_door_knock'],
      prevNodes: [],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '2-3 hours',
      difficulty: 'beginner'
    },

    {
      id: 'ins_02_door_knock',
      branch: 'insurance',
      phase: 'prospecting',
      phaseLabel: 'Prospecting & First Contact',
      phaseNumber: 1,
      title: 'The Door Knock',
      subtitle: 'Opening the conversation and establishing credibility without sounding like a salesman',
      icon: '🚪',
      content: `<div class="rda-content">
        <p>The door knock is where most new reps fail. They come across as pushy, salesy, or insincere. Homeowners have been burned before. Your job is to be helpful, non-threatening, and genuinely interested in them—not in closing a deal.</p>

        <p><strong>The Approach & Timing:</strong> Walk up slowly, confidently. Dress professionally but not like a suit—polo with your company name is ideal. Show you work here, you're not some random dude. Don't sprint to the door; give them time to notice you and not be startled. Smile. Stand slightly back from the door—not intimidating, but not inside their space either.</p>

        <p><strong>The Opening (Not a Script, a Framework):</strong> Your goal is to be conversational and sincere. Something like: "Hi there, I'm [name] with [company]. We've been working on a couple of houses right down the street—they took some damage from that recent hail storm. I'm just stopping by to see if you guys got hit at all. Have you had a chance to get up and check your roof?" This isn't a canned pitch. It's genuine. You're already working nearby (true), and you're asking a real question.</p>

        <p><strong>Body Language Matters:</strong> Keep your hands visible. Don't point at their roof or look threatening. Make eye contact. Nod when they talk. If they seem closed off, don't push—offer your card and leave. The ones who are interested will keep talking.</p>

        <p><strong>The Neighbor Approach:</strong> This is gold. "I just finished helping your neighbor two doors down. They had some significant damage from that storm. Have you looked at yours?" This immediately establishes you're working in their area (social proof), and you're not a random storm chaser. It disarms a lot of skepticism.</p>

        <p><strong>Reading the Door:</strong> Some people will open the door and listen. Some will be cautious. Some will ask you to leave. Honor that. If someone says "not interested," don't argue. Say "No problem—if you change your mind, give us a call" and leave. Fast. Don't hover, don't try one more pitch.</p>
      </div>`,
      checklist: [
        'Dress professionally with company branding visible',
        'Arrive at door slowly and confidently',
        'Lead with the neighbor approach when possible',
        'Ask open-ended questions: "Have you had a chance to check your roof?"',
        'Listen more than you talk',
        `Offer a business card if they\'re not interested`,
        'Document doors where you got meetings scheduled',
        'Have your phone ready to note homeowner contact info'
      ],
      proTips: [
        `The best pitch isn't really a pitch—it's a genuine question with real interest in their answer`,
        `Timing: Weekday evenings or Saturday mornings are best; don't knock on Sunday mornings or very late at night`,
        `If someone is skeptical, don't sell—just offer: "I'll do a free inspection, take 20 minutes, and you'll know for sure if there's damage"`,
        'The neighbor who just signed with you is your best referral for the next house over'
      ],
      commonMistakes: [
        'Coming across as pushy or salesy—people smell desperation',
        'Launching into your full pitch instead of having a conversation',
        'Not respecting "no"—the person who says no today might say yes in 6 months if you left them alone',
        'Dressing inappropriately or looking unprofessional—first impression matters',
        'Knocking on doors where people have explicitly said no (checking do-not-knock list)'
      ],
      nextNodes: ['ins_03_reading_homeowner'],
      prevNodes: ['ins_01_storm_territory'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '5-10 min per door',
      difficulty: 'beginner'
    },

    {
      id: 'ins_03_reading_homeowner',
      branch: 'insurance',
      phase: 'prospecting',
      phaseLabel: 'Prospecting & First Contact',
      phaseNumber: 1,
      title: 'Reading the Homeowner',
      subtitle: 'Identifying personality types and adjusting your approach accordingly',
      icon: '🎭',
      content: `<div class="rda-content">
        <p>Every homeowner is different. Some are excited about a new roof. Some are overwhelmed by the process. Some are hostile to contractors. Your job is to read the room in the first 30 seconds and adjust your approach. This skill separates good reps from great ones.</p>

        <p><strong>The Skeptic:</strong> They've heard pitches before. They're guarded. Don't oversell. Be factual: "You had a hail storm come through. I can check the damage and you'll know for sure. Takes 20 minutes, no obligation." They respect directness and respect that you're not wasting their time. Offer specifics: "I'll look at the roof, take photos, and write down what I see. You can share that with your insurance company if you decide to file."</p>

        <p><strong>The Eager Homeowner:</strong> They're excited about getting their roof done. They may have already looked and seen damage themselves. With these folks, you can be enthusiastic too, but temper expectations: "Great—we're going to do a thorough inspection, and then I'll go through what I found and what the work would cost." They need clear facts, not a push.</p>

        <p><strong>The Overwhelmed One:</strong> They're dealing with a lot—maybe their roof is just one of many problems from the storm. They're stressed. Don't add to it. Be calm, clear, and reassuring: "Here's what we'll do: I'll inspect today, write a detailed report, and we'll go through it together. Then you can take your time and decide what you want to do."</p>

        <p><strong>The Hostile One:</strong> Some people have had a bad experience before. They're defensive. Don't take it personally. Keep your voice calm and your demeanor respectful. "I get it—not all contractors are created equal. I'm here to help you do this right. Let me show you what the damage looks like, and you decide if you want to move forward." Sometimes they'll come around; sometimes they won't. That's okay.</p>

        <p><strong>The Do-Not-Knock Decision:</strong> Some homeowners will be rude, dismissive, or explicitly say they never want to see you again. Honor that. Add them to your do-not-knock list immediately. Harassing someone who's said no is a lawsuit waiting to happen and damages your reputation. Move on.</p>
      </div>`,
      checklist: [
        'Observe body language in first 30 seconds',
        'Listen to how they respond to your opening',
        'Identify which personality type they seem to be',
        'Adjust your pitch accordingly (direct, enthusiastic, calm, or respectful)',
        'Ask clarifying questions about their situation',
        'Note any red flags or signs of hostility',
        'Add hostile/no-interest people to do-not-knock list immediately',
        `Document the homeowner's personality type for follow-up strategy`
      ],
      proTips: [
        `The best homeowners are usually curious and open—they're already thinking about their roof`,
        'If someone is very stressed, sometimes the best thing you can do is listen and be calm. That builds trust',
        'Skeptics often become your best customers once they trust you—earn it by being straightforward',
        `Hostile people often stem from a bad experience. You can't fix that instantly. Sometimes walking away is the right move`
      ],
      commonMistakes: [
        `Treating all homeowners the same; one-size-fits-all pitch doesn't work`,
        'Ignoring hostile signals and pushing harder; this escalates the situation',
        `Not respecting boundaries; if someone says no, don't keep knocking`,
        `Assuming skepticism means they're not a good prospect; skeptics can be your best customers`
      ],
      nextNodes: ['ins_04_free_inspection_pitch'],
      prevNodes: ['ins_02_door_knock'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '2-3 min at door',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_04_free_inspection_pitch',
      branch: 'insurance',
      phase: 'prospecting',
      phaseLabel: 'Prospecting & First Contact',
      phaseNumber: 1,
      title: 'The Free Inspection Pitch',
      subtitle: 'Offering value without being pushy and reframing as a diagnostic, not a sales tool',
      icon: '🔍',
      content: `<div class="rda-content">
        <p>The free inspection is your gateway. It gets you on the roof, it positions you as the expert, and it starts a relationship. But you have to frame it right. This isn't a sales pitch—it's a diagnostic. You're answering a question for them: "Is there damage or not?"</p>

        <p><strong>The Framing:</strong> "Here's what I'd suggest: let me do a free inspection. It takes about 20 minutes, and I'll go through the whole roof systematically. I'll take photos, write down what I find, and give you a detailed report. Then you'll know for sure if there's damage. You can share that with your insurance company if you decide to file, use another contractor, or file it in your records. Either way, you'll have the information. Sound fair?" This positions you as helpful, not salesy.</p>

        <p><strong>Handling "I Already Have a Roofer":</strong> This is one of the most common objections. Don't argue. Say: "That's great—you're in good hands then. If you ever want a second opinion or they're backed up, feel free to reach out. Here's my card." Sometimes that person will call you back in 2 weeks when they're still waiting. Sometimes they won't. Either way, you didn't burn a bridge.</p>

        <p><strong>No Money Down:**</strong> You're not asking for a deposit, a signature, or a credit card to schedule. This isn't a sales call. It's a free service. The only ask is their time and permission to be on the roof. That's it. This removes all friction and resistance.</p>

        <p><strong>Documentation of Permission:</strong> You still need a simple inspection agreement that says you have permission to inspect the property. Keep it one page. It doesn't obligate them to anything—it just covers you legally. "This inspection agreement simply documents that you authorized me to inspect your roof and property on [date]." Most people sign without hesitation.</p>

        <p><strong>Setting Expectations:</strong> Be clear: "I'll inspect today and get you a report within 48 hours. If there is damage and you decide to move forward, then we'll talk about next steps. But right now, we're just fact-finding. You're not committing to anything." This reduces psychological pressure and makes people more likely to say yes.</p>
      </div>`,
      checklist: [
        'Lead with the diagnostic framing, not the sale',
        'Explain the inspection clearly: 20 minutes, photos, detailed report',
        'Emphasize "you own the report"—they can use it however they want',
        'Have a simple one-page inspection agreement ready',
        'Get verbal permission for roof access clearly on record',
        `Explain there's no obligation and no cost`,
        'Schedule the inspection within 48 hours',
        'Confirm their contact info (phone, email, best time to reach them)'
      ],
      proTips: [
        'The best inspections happen when homeowners are home and can walk the roof with you; they see the damage firsthand',
        'If they say "Let me think about it," get their contact info and follow up the same day: "Just wanted to check in—did you have any questions?"',
        `The inspection agreement builds goodwill; it shows you're professional and above-board`,
        'Take the inspection seriously. If you find damage, your thorough report is already a sales tool. If you find minimal damage, be honest—it builds trust'
      ],
      commonMistakes: [
        'Overselling the benefits of an inspection; keep it simple and factual',
        'Not having an inspection agreement ready; this looks unprepared',
        `Pushing for a signature before they've agreed to the inspection`,
        'Staying too long at the door explaining; get to the point, offer the value, and close'
      ],
      nextNodes: ['ins_05_objections_door'],
      prevNodes: ['ins_03_reading_homeowner'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '3-5 min at door',
      difficulty: 'beginner'
    },

    {
      id: 'ins_05_objections_door',
      branch: 'insurance',
      phase: 'prospecting',
      phaseLabel: 'Prospecting & First Contact',
      phaseNumber: 1,
      title: 'Handling Objections at the Door',
      subtitle: 'Top 10 objections and professional responses that don\'t sound defensive',
      icon: '⚡',
      content: `<div class="rda-content">
        <p>Objections are normal. They're not rejections—they're just hesitations or concerns. Your job is to acknowledge them, answer them directly, and move forward. Don't argue. Don't get defensive. Stay calm and helpful.</p>

        <p><strong>Objection #1: "I'm not interested."</strong> Response: "No problem. Have you looked at your roof recently since the storm?" If no: "That's what I'm offering—a fresh look to see if there's damage. If there isn't, great, you'll know for sure. If there is, you'll have all the information. How about next Tuesday?"</p>

        <p><strong>Objection #2: "We already have a roofer / contractor."</strong> Response: "That's great—sounds like you're being proactive. If you ever want a second opinion or they're backed up, give us a call. Here's my card." Don't push. Some will call back.</p>

        <p><strong>Objection #3: "We already filed a claim."</strong> Response: "Thanks for telling me. If you want a written estimate for the work itself, I'm glad to put one together. Here's my number either way."</p>

        <p><strong>Objection #4: "I don't trust contractors."</strong> Response: "I respect that. A lot of people have had bad experiences. Here's what I suggest: let me inspect the roof, give you a detailed report, and you can check our reviews, ask your neighbors, whatever you need to do. You won't make any decisions today. Deal?" Respect their skepticism. Earn trust by being patient and transparent.</p>

        <p><strong>Objection #5: "This sounds like a sales pitch."</strong> Response: "I get it. Here's the deal: I don't benefit from inspecting your roof unless you decide to move forward. I'm just checking if there's damage. If there isn't, I move on. If there is, then we talk about next steps. Fair?"</p>

        <p><strong>Objection #6: "How do I know you're legit?"</strong> Response: "Great question. You can check us out: [website], [insurance certificate], [reviews]. Here's a card. Or, ask your neighbors—we've been working in this area since [date/reference]. I can also give you references if you want."</p>

        <p><strong>Objection #7: "I can't afford a new roof."</strong> Response: "I understand. Let's find out what it needs first. It may be a repair and not a whole roof. The look is free, and you'll have the price in writing before you decide anything."</p>

        <p><strong>Objection #8: "The roof looks fine to me."</strong> Response: "That's actually really common. Hail damage isn't always obvious from the ground. A lot of damage is on the back side of shingles or on the ridges. Takes an expert eye up close. Let me take a look—might surprise you either way."</p>

        <p><strong>Objection #9: "I need to talk to my spouse / family first."</strong> Response: "Totally understand. When would be a good time to do the inspection when you can both be home? Or I can do it whenever and just provide the report, and you two can go through it together." Make it easy.</p>

        <p><strong>Objection #10: "I'll call you if I need you."</strong> Response: "Great. I'll leave you my card. If you'd like me to take a look, I have time Tuesday or Wednesday." Try for commitment; if you don't get it, leave the card and follow up in a few days.</p>
      </div>`,
      checklist: [
        'Stay calm and not defensive with any objection',
        'Repeat back what they said to show you understand',
        'Provide a direct answer that addresses their concern',
        `Don't oversell; offer the free inspection as the solution`,
        'Always try to move toward scheduling, not away',
        'If they refuse, leave a card and follow up in 3-5 days',
        'Track objections to identify patterns in your territory',
        'Document their specific concern for future outreach'
      ],
      proTips: [
        `The best response to an objection is often just to listen, then ask a clarifying question: "What's your main concern?"`,
        `Don't over-explain. Answer the objection and move forward. If they're still not interested, move on`,
        `Objections often hide real concerns. "I need to talk to my spouse" might mean "I need to think about this" or "I'm not convinced yet"`,
        `If you get the same objection from 10 people in a row, maybe it's how you're opening, not how you're closing`
      ],
      commonMistakes: [
        'Getting defensive or argumentative; this kills the deal and ruins your reputation',
        `Not listening to the actual objection; you launch into a prepared response that doesn't fit`,
        `Continuing to push after they've said no multiple times; this annoys people`,
        'Not tracking your success rate with objections; you should be measuring what works'
      ],
      nextNodes: ['ins_06_schedule_inspection'],
      prevNodes: ['ins_04_free_inspection_pitch'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '2-5 min per objection',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_06_schedule_inspection',
      branch: 'insurance',
      phase: 'prospecting',
      phaseLabel: 'Prospecting & First Contact',
      phaseNumber: 1,
      title: 'Getting on the Roof / Scheduling the Inspection',
      subtitle: 'Signing the inspection agreement and coordinating logistics',
      icon: '📋',
      content: `<div class="rda-content">
        <p>You've cleared the objections and they're interested in an inspection. Now you need to lock in a time and get legal protection. This is straightforward but important.</p>

        <p><strong>The Inspection Agreement:</strong> This is a one-page document that documents their permission for you to inspect the property. It should include: property address, date of inspection, homeowner name and contact info, and a simple statement like "I authorize [Company Name] to conduct a roof inspection and take photographs of my property on [date] for damage assessment purposes." That's it. Not complicated. Keep it simple and non-threatening. Most people sign without hesitation once they understand it's just permission, not an obligation.</p>

        <p><strong>Scheduling the Appointment:</strong> Be specific. "How about Tuesday at 2 PM?" Give them options—don't make them work too hard. "I'm available Tuesday at 1 or 3, or Wednesday morning at 10. Which works best?" Write down the time, the address, and their phone number. Confirm it back to them: "So I'll see you Tuesday at 2 PM at [address]. My number is [phone]—if anything changes, just text or call."</p>

        <p><strong>Roof Access Logistics:</strong> Find out how you'll access the roof. Do they have a ladder? Is there a gate? Any dogs? Are there delicate plants you need to avoid? This shows you're thoughtful and careful, and it prevents problems on inspection day. "Do you have a ladder, or should I bring mine?" Most people will say they have one; some will appreciate you offering.</p>

        <p><strong>Weather & Timing:</strong> Don't schedule an inspection on a day when it's supposed to rain or when the roof will be wet. Wet roofs are slippery and harder to inspect properly. Clear days are best. If the weather is bad, reschedule: "Weather doesn't look good for Tuesday—how about we move to Wednesday when it clears up?"</p>

        <p><strong>Communication Before the Appointment:</strong> The day before, send a text or call to confirm: "Hi [name], just confirming our inspection tomorrow at 2 PM. Looking forward to it." This reduces no-shows and keeps you top of mind. If they cancel, offer to reschedule immediately rather than let the lead go cold.</p>

        <p><strong>Showing Up On Time:**</strong> Be early. Not crazy early (like 30 minutes), but 5-10 minutes early shows respect for their time. Bring your tools, camera, measuring tape, and clipboard. Look professional. This is their first time seeing you as a professional, and you want to make a good impression.</p>
      </div>`,
      checklist: [
        'Have inspection agreement form ready to sign',
        'Use specific times: "Tuesday at 2 PM" not "sometime Tuesday"',
        'Confirm address, phone number, and best way to reach them',
        'Ask about ladder access and roof entry points',
        'Ask about any hazards (dogs, plants, structures)',
        `Check weather forecast; don't schedule on rain days`,
        'Enter appointment into your CRM/calendar immediately',
        'Send a text or call the day before to confirm',
        'Arrive 5-10 minutes early on inspection day'
      ],
      proTips: [
        'Early morning or late afternoon inspections are best—sun position helps you see damage better',
        `If they don't have a ladder, bring yours; showing up prepared builds confidence`,
        `The inspection agreement builds trust; it shows you're professional and operating above-board`,
        `Inspections take longer than you think; pad your schedule. Don't rush from one to the next`
      ],
      commonMistakes: [
        'Not confirming the day before; no-shows are painful',
        `Scheduling too close together; you'll be late and stressed`,
        'Not having the inspection agreement ready; this looks unprofessional',
        'Trying to inspect in bad light or wet conditions; your photos will be poor'
      ],
      nextNodes: ['ins_07_roof_inspection_fundamentals'],
      prevNodes: ['ins_05_objections_door'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '3-5 min',
      difficulty: 'beginner'
    },

    // ============================================================================
    // PHASE 2: INSPECTION & DAMAGE ASSESSMENT (5 nodes)
    // ============================================================================

    {
      id: 'ins_07_roof_inspection_fundamentals',
      branch: 'insurance',
      phase: 'inspection',
      phaseLabel: 'Inspection & Damage Assessment',
      phaseNumber: 2,
      title: 'Roof Inspection Fundamentals',
      subtitle: 'Safety, tools, and systematic inspection methodology',
      icon: '🏠',
      content: `<div class="rda-content">
        <p>An inspection is more than just looking at a roof. It's a systematic, documented assessment that will be presented to an insurance adjuster and potentially used in a legal process. You need to be thorough, methodical, and safe.</p>

        <p><strong>Safety First:</strong> Never cut corners on safety. If a roof is steep or wet, use fall protection. If it's icy or covered in moss, wait for better conditions or take extra precautions. One injury ends your career. Your safety is not negotiable. Tell the homeowner: "This looks steep/slippery—I'm going to take my time and be careful." They'll respect that. If conditions are genuinely unsafe, reschedule.</p>

        <p><strong>Tools You Need:</strong> A measuring tape (at least 25 feet), a piece of chalk (white or yellow), a good camera (phone is fine, but consider a backup), binoculars (for details you can't reach), a clip board, paper, and a pen. Consider bringing a small hammer or hail spike to demonstrate impact marks. These are your toolkit. Use them consistently on every inspection.</p>

        <p><strong>Systematic Inspection Pattern:</strong> Don't wander randomly. Start at the ridge and work down one slope methodically, section by section. Go up, over, and down. Check all four sides if it's a pitched roof. Check every valley. Check where the roof meets walls, dormers, or structures. Check all transitions and flashings. This ensures you don't miss anything. Take notes on your clipboard as you go: "South slope: multiple hail hits, ridge cap damaged, valley shows granule loss."</p>

        <p><strong>The Ridge & Hips:</strong> These are the most exposed areas. They take the first hit in a hail storm. Spend time here. Look for cracking in ridge caps, tears, splits, or granule loss. Document carefully. Hip ridges often get missed by adjusters, but they're critical to document.</p>

        <p><strong>Valleys & Transitions:</strong> Valleys are where water flows. Damage here is serious. Look for splits, tears, or loosening in valley flashing. Any gap here is a future leak. Document with close-up photos and measurements.</p>

        <p><strong>Field Shingles:</strong> Walk the entire roof and look at shingle surfaces. Hail hits create dimples, bruises, or punctures. Wind damage creates lifted tabs, exposed nails, or missing shingles. Use your chalk to circle hail hits—this helps you count and document them. Take photos of each area with and without chalk circles.</p>

        <p><strong>Timing & Efficiency:</strong> A typical inspection takes 20-45 minutes depending on roof size and complexity. Don't rush; don't linger. You're being thorough but efficient. The homeowner should see you working seriously, not wasting time.</p>
      </div>`,
      checklist: [
        'Assess roof safety before going up (angle, weather, condition)',
        'Bring all necessary tools: tape, chalk, camera, binoculars, clipboard',
        `Brief the homeowner on what you'll be looking for`,
        'Start at ridge, work systematically down each slope',
        'Inspect all four sides if applicable',
        'Check every valley, transition, and flashing carefully',
        'Use chalk to circle and count hail hits',
        'Take photos during inspection (before you leave)',
        'Document dimensions: ridge length, roof area, slope angle',
        'Maintain safety throughout—no shortcuts'
      ],
      proTips: [
        'The ridge and hips are your money areas—hail and wind damage shows up there first and worst',
        'Binoculars let you see details from the ground; use them to verify before climbing',
        'Chalk circles serve two purposes: they help you count and they make damage obvious in photos',
        'If the homeowner is interested and safe, invite them to walk the roof with you; seeing damage firsthand makes them invested'
      ],
      commonMistakes: [
        'Rushing the inspection; you miss damage and look unprofessional',
        `Not being systematic; you get confused about which slope you've checked`,
        'Not documenting as you go; you rely on memory and miss details',
        'Ignoring safety; one slip ruins your business'
      ],
      nextNodes: ['ins_08_storm_vs_wear'],
      prevNodes: ['ins_06_schedule_inspection'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '30-45 min',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_08_storm_vs_wear',
      branch: 'insurance',
      phase: 'inspection',
      phaseLabel: 'Inspection & Damage Assessment',
      phaseNumber: 2,
      title: 'Identifying Storm Damage vs. Wear',
      subtitle: 'How to tell recent hail/wind damage from age-related wear, and what adjusters want to see',
      icon: '🔍',
      content: `<div class="rda-content">
        <p>This is the critical skill that separates amateur inspectors from professionals. Adjusters are trained to spot the difference between legitimate storm damage and wear-and-tear. You need to be able to distinguish as well—and articulate it clearly in your documentation.</p>

        <p><strong>Hail Damage Indicators:</strong> Fresh hail hits create impact marks on shingles. Look for: dimples or bruises (shingles show a depressed mark without necessarily tearing), cracks emanating from the impact point, or punctures through the shingle. The key: hail damage is usually concentrated in an area (the hail path) and sudden. You'll see damaged shingles next to pristine ones. The damage also looks recent—the underlying wood or base is exposed and hasn't oxidized yet.</p>

        <p><strong>Old Damage vs. New Damage:</strong> If a shingle has been broken/missing for months, the area around it shows weathering. Exposed wood oxidizes, gets darker, or shows moss/algae growth. If it's fresh hail damage, the exposed areas are light-colored and bright. This is a key tell. Adjusters use this. Take photos that clearly show the freshness of the damage.</p>

        <p><strong>Granule Loss from Hail vs. Age:</strong> Every roof loses granules with age. But hail-caused granule loss has a pattern. It's concentrated where hail hit. Old granule loss from age is more uniform across the roof. In your report, you'll note: "Granule loss concentrated on south ridge and east slope where hail hit; rest of roof shows normal age-related granule loss." This distinction matters.</p>

        <p><strong>Wind Damage Patterns:</strong> Wind damage often lifts shingle tabs, exposes nails, or tears shingles away from the roof. You'll see a directional pattern—wind usually comes from one direction and affects that side more. Hail is non-directional. Documentation: "South and west-facing slopes show lifted tabs consistent with wind damage from the reported southwest storm direction."</p>

        <p><strong>Roof Age & Context:</strong> A 12-year-old roof will have more wear than a 3-year-old roof. Adjusters know this. In your report, note the roof age and material type. "Architectural asphalt shingles, approximately 10 years old, showing normal wear plus fresh storm damage." This contextualizes the damage and builds credibility.</p>

        <p><strong>Secondary Damage Indicators:</strong> If a roof has been leaking from an old damage point, you'll see water staining, mold, or moss growth around that area. Fresh storm damage won't show these signs yet. Use this to explain why something looks old versus new: "This missing shingle on the west slope (old damage) shows algae and discoloration. The hail-hit shingles on the south slope (new damage) are exposed but fresh, no oxidation yet."</p>

        <p><strong>Photographic Proof:</strong> Your photos need to show the freshness and pattern. Take photos with a reference object (a coin, ruler, or your hand) near damage so scale is clear. Take wide shots showing the damage pattern. Take close-ups showing the impact marks or fresh breaks. Adjusters will scrutinize these.</p>
      </div>`,
      checklist: [
        'Document roof age and material type in your notes',
        'Look for impact marks, cracks, punctures from hail',
        'Assess color of exposed areas (bright=fresh, dark=old)',
        'Look for directional patterns (wind vs. non-directional hail)',
        'Check for granule loss concentration vs. uniform wear',
        'Note secondary damage indicators (water stains, algae, etc.)',
        'Take reference photos showing damage scale',
        'Photograph wide shots of damage patterns',
        'Take close-ups of impact marks and fresh breaks',
        'Document the date of inspection and date of reported storm'
      ],
      proTips: [
        `Adjusters are experts at spotting age-related wear; don't try to pass off old damage as storm damage—it will backfire`,
        'Fresh damage has bright, exposed areas. Old damage shows oxidation and discoloration. Use lighting to your advantage in photos',
        'Take photos at different angles and times of day; sun position affects how damage shows up',
        'When in doubt, document what you see objectively: "Multiple hail impacts on south slope, concentrated in 30-foot section, consistent with hail path pattern"'
      ],
      commonMistakes: [
        'Trying to document old damage as storm damage; this kills your credibility',
        'Not noting roof age and material; context matters to adjusters',
        `Taking photos that don't show freshness or impact clarity`,
        'Making assumptions about damage age without visual evidence'
      ],
      nextNodes: ['ins_09_documenting_everything'],
      prevNodes: ['ins_07_roof_inspection_fundamentals'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '15-20 min',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_09_documenting_everything',
      branch: 'insurance',
      phase: 'inspection',
      phaseLabel: 'Inspection & Damage Assessment',
      phaseNumber: 2,
      title: 'Documenting Everything',
      subtitle: 'Photo protocol, chalk marking, damage reporting, and GPS tagging',
      icon: '📸',
      content: `<div class="rda-content">
        <p>Documentation is everything. Your inspection is only valuable if it's documented professionally and thoroughly. An adjuster will rely heavily on your photos and written report. Get this right.</p>

        <p><strong>Photo Structure:</strong> Take three types of photos: (1) Wide shots showing overall damage pattern and roof area, (2) Medium shots showing sections with damage and context, (3) Close-ups showing specific damage marks. For a typical roof, you might take 50-100 photos. This sounds like a lot, but you're covering every side, every section, and every damage type. Better to have too many than too few.</p>

        <p><strong>Photo Sequence:</strong> Start with a wide overview of the house. Then work systematically: south slope wide, south slope sections, north slope wide, north slope sections, east/west slopes, valleys, flashing, and ridge. Keep it logical so anyone reading your report can follow along. Number your photos or note them in a list so you can reference "Photo 23: South ridge cap damage" in your report.</p>

        <p><strong>Lighting & Angles:</strong> Take photos from multiple angles. Sun position matters—sometimes shadow shows damage better, sometimes direct sun does. Take photos both with and without chalk marks so the adjuster can see raw damage and documented damage. Time of day affects how details show. If possible, shoot early morning or late afternoon when sun is lower and shadows help show damage relief.</p>

        <p><strong>Chalk Marking Protocol:</strong> Use white or bright yellow chalk to circle or mark hail hits. This serves multiple purposes: (1) it helps you count, (2) it makes damage obvious in photos, (3) it shows the adjuster and homeowner exactly what you're documenting. Don't go crazy—mark significant damage clusters, not every single minor hit. Typically, mark 10-50 impact areas depending on damage extent.</p>

        <p><strong>Reference Objects:</strong> In close-up photos, place a common object for scale: a coin, a ruler, your hand, or a business card. This shows the adjuster the actual size of damage. A 1-inch hail hit looks different from a quarter-inch hit, and scale matters. "South ridge cap: 1-inch hail impact, 3 feet west of the peak" is specific and credible.</p>

        <p><strong>GPS Tagging:</strong> Modern phones automatically tag photos with location and time. Make sure this is enabled. This metadata is part of your professional documentation. It proves when and where the photos were taken. Some software will also note the GPS coordinates in your report, which builds credibility.</p>

        <p><strong>Written Damage Report:</strong> Accompany photos with written notes. Not a full novel—clear, concise descriptions: "South slope: multiple hail impacts concentrated in 40-foot section, ranging from 0.75 to 1 inch diameter, concentrated along ridge and upper third of slope. Ridge cap shows cracking and displacement. Underlying deck appears sound." This is professional and specific.</p>

        <p><strong>Roof Dimensions & Coverage Area:</strong> Measure or estimate roof dimensions. Count the ridge length. Get an approximate square footage (you can calculate from house dimensions). This makes sure you're calculating material costs correctly later. Note: "Roof dimensions approximately 35 feet x 50 feet (1,750 sq ft), 7/12 pitch, 4 slopes."</p>
      </div>`,
      checklist: [
        'Take 50-100 photos per typical inspection (more for large/complex roofs)',
        'Include wide shots, medium shots, and close-ups',
        'Use chalk to mark and circle damage areas',
        'Include reference objects (coin, ruler, hand) in close-up photos',
        'Take photos from multiple angles and in good lighting',
        'Enable GPS tagging on your camera/phone',
        'Document roof dimensions: ridge length, estimated square footage, pitch',
        'Write clear, concise descriptions of damage by area',
        'Number or reference photos in your written report',
        'Include date and storm information in header of report'
      ],
      proTips: [
        `Take way more photos than you think you need; you can always delete later, but you can't retake them after you leave the roof`,
        `Chalk marks in photos are visual proof to the homeowner and adjuster; they're not cheating—they're professional documentation`,
        'Late afternoon sun (2-4 PM) often shows damage detail better than midday sun',
        'Save all photos with consistent naming: "Address_Date_SlideLocation_01.jpg"—this keeps things organized'
      ],
      commonMistakes: [
        'Taking too few photos and missing damage; better to have extras',
        `Not including reference objects; the adjuster can't judge scale`,
        'Unclear photo order; the adjuster wastes time trying to understand your documentation',
        'Not writing corresponding notes; great photos with no context are less valuable'
      ],
      nextNodes: ['ins_10_interior_inspection'],
      prevNodes: ['ins_08_storm_vs_wear'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '20-30 min',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_10_interior_inspection',
      branch: 'insurance',
      phase: 'inspection',
      phaseLabel: 'Inspection & Damage Assessment',
      phaseNumber: 2,
      title: 'Interior Inspection',
      subtitle: 'Checking attics, ceilings, and walls for water intrusion and secondary damage',
      icon: '🏘️',
      content: `<div class="rda-content">
        <p>The interior tells the story of water intrusion. Even if the roof looks relatively okay, water may have found its way inside. Interior damage often means more extensive repairs. This part of the inspection is critical—and many new reps skip it or do it superficially.</p>

        <p><strong>The Attic Inspection:</strong> Go up into the attic with a flashlight. Look at the underside of the roof deck. Are there water stains? Discoloration? Soft spots in insulation? Recent rain or moisture? This is proof of water intrusion. Even small stains can be significant. Document with photos. Note the location relative to roof damage: "Water stains on south slope deck, approximately 8 feet from east gable, consistent with location of hail damage on exterior."</p>

        <p><strong>Mold Indicators:</strong> If you see mold (dark, fuzzy growth), document it but don't diagnose it. Say: "I see discoloration that may indicate mold. You should have a mold specialist inspect." Mold can change the repair scope, and it creates liability concerns for you. Report it, document it, move on.</p>

        <p><strong>Wood Rot & Structural Damage:</strong> Look at the wood framing. Is it soft? Discolored? Deteriorating? Press gently with a tool—sound wood resists, rotten wood gives. Document any concerns. This feeds into scope later (new decking, structural repair). Note: "Rafter near hail impact area shows soft spots, consistent with prior water intrusion."</p>

        <p><strong>Insulation Damage:</strong> If insulation is wet, compressed, or contaminated, it may need replacement. Document the area. "Fiberglass insulation below south slope shows compression and water damage, approximately 15 sq ft." This is often an add-on to roof jobs.</p>

        <p><strong>Ceiling & Wall Inspection (Downstairs):</strong> Walk the house and look at ceilings and walls for water stains, paint bubbling, or drywall damage. Take photos. Even old stains can be documented as evidence of prior water intrusion from the roof. "Master bedroom: water stain on ceiling near northeast wall, suggests roof water intrusion into that area." These stains justify interior repair costs.</p>

        <p><strong>Getting Permission & Safety:</strong> Ask permission before going into the attic. It can be hot, dusty, and dangerous if you're not careful. Use a flashlight and watch for nails. Don't step on insulation—step on joists. If it's too cramped or unsafe, document what you can see from the attic opening and move on.</p>

        <p><strong>Connecting Interior to Exterior:**</strong> This is important for your documentation. Interior damage didn't happen randomly—it corresponds to exterior damage. Your job is to connect the dots: "South slope exterior shows hail damage with cracked shingles. Interior attic space below shows recent water staining on deck. This suggests water intrusion from the roof damage." Write what you saw and keep it factual.</p>
      </div>`,
      checklist: [
        'Ask permission before accessing attic',
        'Use flashlight and inspect carefully',
        'Look for water stains, discoloration, soft spots',
        'Check insulation condition (wet, compressed, moldy?)',
        'Document wood framing condition',
        'Photo document any concerning findings',
        'Walk entire house checking ceilings and walls for stains',
        'Note locations relative to roof damage',
        'Connect interior findings to exterior damage',
        'If mold suspected, recommend specialist inspection'
      ],
      proTips: [
        'Water stains on the underside of a roof deck are gold—they show that water got in',
        `Interior damage often doesn't show until after water has been there a while; document what you see and suggest homeowner monitor for further damage`,
        'Mold should be flagged but not diagnosed by you; let the adjuster or a specialist assess',
        'Older water stains are still valuable evidence; they show the roof has been vulnerable for some time'
      ],
      commonMistakes: [
        'Skipping the interior inspection; you can miss damage that belongs in the repair',
        'Not connecting interior to exterior damage; the adjuster has to guess the relationship',
        `Diagnosing mold; you're not qualified—just document and recommend specialist`,
        'Taking poor interior photos; use flash and multiple angles'
      ],
      nextNodes: ['ins_11_inspection_report'],
      prevNodes: ['ins_09_documenting_everything'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '15-20 min',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_11_inspection_report',
      branch: 'insurance',
      phase: 'inspection',
      phaseLabel: 'Inspection & Damage Assessment',
      phaseNumber: 2,
      title: 'The Inspection Report',
      subtitle: 'Building a professional damage assessment document for insurance review',
      icon: '📄',
      content: `<div class="rda-content">
        <p>The inspection report is your flagship document. The homeowner will show it to their insurance company. The adjuster will review it. It might end up in an appraisal or legal proceeding. This needs to be professional, thorough, and credible.</p>

        <p><strong>Report Structure:</strong> (1) Header with company name, contact info, date, property address, (2) Executive Summary (1-2 paragraphs describing the storm, damage, and scope), (3) Property Information (roof age, materials, dimensions, condition prior to storm), (4) Damage Assessment (detailed by roof area), (5) Interior Findings, (6) Attached Photos with captions, (7) Recommendations. This structure is professional and easy to follow.</p>

        <p><strong>The Executive Summary:</strong> "On [date], a hail storm impacted [address] with hail up to [size] and winds of approximately [speed]. Inspection on [date] identified multiple areas of roof damage. Estimated scope: [brief description]." Keep it factual, not sensational. The adjuster will verify your claims.</p>

        <p><strong>Property Information Section:</strong> "Roof material: Architectural asphalt shingles by [manufacturer if identifiable]. Age: approximately 10 years. Roof dimensions: approximately 1,800 sq ft, 7/12 pitch. Prior condition: [good/fair/poor]." This contextualizes everything. A 2-year-old roof with storm damage has a different story than a 15-year-old roof with storm damage.</p>

        <p><strong>Damage Assessment by Area:</strong> Break down by roof section: "South Slope (40% of roof): Multiple hail impacts ranging from 0.75 to 1.25 inches diameter, concentrated along ridge and upper third. Ridge cap shows cracking and separation. Approximately [number] square feet affected. Repair required: full slope replacement." Do this for each roof area. Be specific on square footage.</p>

        <p><strong>Interior Findings:</strong> "Attic inspection revealed water staining on underside of south slope deck, consistent with roof damage location. No active moisture detected. Insulation below damage area shows compression and staining. Recommend insulation replacement for affected area." Factual, professional, tied to exterior damage.</p>

        <p><strong>Photo Captions:**</strong> Each photo needs a caption. "Photo 12: South ridge cap—1-inch hail impact with cracking visible." "Photo 34: Attic underside below south slope—water staining on deck." Captions make your photos meaningful instead of just visual content.</p>

        <p><strong>Tone & Language:</strong> Write professionally but conversationally. "The roof sustained significant damage from hail" is better than "The roof evidenced damage" or "The roof got totally wrecked." Be credible, not sensational. Adjusters are trained to spot exaggeration. Stick to facts and evidence.</p>

        <p><strong>Recommendations Section:</strong> "Based on findings, recommend: (1) Complete re-roof of affected slopes due to extent of damage and age of roof, (2) Insulation replacement in affected attic area, (3) Deck repair/replacement if damage exists underneath shingles (to be confirmed during tear-off)." This gives direction without making promises.</p>

        <p><strong>Professional Presentation:</strong> Use a template if you have one. Include your company logo. Number pages. Proofread. Bad spelling and grammar makes you look unprofessional. If the homeowner is taking this to an adjuster, you want it to represent your company well.</p>
      </div>`,
      checklist: [
        'Create report within 48 hours of inspection',
        'Include company header with contact information',
        'Write executive summary (1-2 paragraphs)',
        'Document property information: materials, age, dimensions',
        'Break down damage assessment by roof section',
        'Include square footage for each damaged area',
        'Document interior findings with connection to exterior damage',
        'Caption every photo with specific location and damage type',
        'Maintain professional, factual tone throughout',
        'Proofread before delivery',
        'Include clear recommendations for next steps'
      ],
      proTips: [
        `Include photos on the same pages as descriptions; don't dump all photos at the end`,
        'Be specific on square footage; "some damage" is vague; "324 sq ft of south slope" is credible',
        'Connect interior to exterior: this narrative shows cause-and-effect and justifies scope',
        'Frame recommendations as guidance, not final quotes; the adjuster and homeowner will make final decisions'
      ],
      commonMistakes: [
        'Over-selling damage; stick to facts or lose credibility',
        'Poor photo captions; great photos without context are less valuable',
        `Not documenting square footage; the adjuster can't estimate cost without specifics`,
        'Sloppy presentation; spelling errors and poor formatting make you look unprofessional'
      ],
      nextNodes: ['ins_12_educate_homeowner'],
      prevNodes: ['ins_10_interior_inspection'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '45-60 min',
      difficulty: 'intermediate'
    },

    // ============================================================================
    // PHASE 3: ESTIMATE & THE HOMEOWNER'S DECISION (3 nodes)
    // ============================================================================

    {
      id: 'ins_12_educate_homeowner',
      branch: 'insurance',
      phase: 'filing',
      phaseLabel: 'Estimate & the Homeowner\'s Decision',
      phaseNumber: 3,
      title: 'Talking About Price and Insurance',
      subtitle: 'Give them your estimate, and leave the insurance decision to them',
      icon: '📚',
      content: `<div class="rda-content">
        <p>You have inspected the roof and written it up. Now give the homeowner your estimate: the work and what it costs. Insurance may come up. You do not know what their insurer will do, so don't say you do.</p>

        <p><strong>Before there is a claim, say this:</strong> "Here is our estimate for the work and what it costs. You may have insurance that can handle this, but it's up to you whether to submit it, and coverage depends on your policy." Use those words, then stop and let them think.</p>

        <p><strong>If they ask what insurance will pay:</strong> "Our price for this work is the amount in your estimate. I can't tell you what your insurance will pay. Your agreement for the work is with us."</p>

        <p><strong>If they ask how their policy works:</strong> Deductibles, depreciation, coverage and deadlines all depend on the policy. "Your insurer or agent can answer that. I don't want to guess."</p>

        <p><strong>What you can explain:</strong> The damage you found, the work you recommend, your price, your schedule and what your written agreement says.</p>

        <p><strong>Where the line is:</strong> Never tell a homeowner what insurance will or won't pay, that their deductible is all they will owe, or that they should file. Never offer to waive, cover or discount a deductible.</p>
      </div>`,
      checklist: [
        'Give the homeowner your written estimate',
        'Go through the scope and the price line by line',
        'Use the set wording if insurance comes up',
        'Send policy questions to their insurer or agent',
        'Leave the decision with them'
      ],
      proTips: [
        `Saying 'I don't know what your insurer will do' is honest, and homeowners trust it`,
        'Your photos and your estimate are what you bring. Talk about those',
        'If they read their policy to you, listen, but do not interpret it for them'
      ],
      commonMistakes: [
        'Saying what insurance will pay, even as a guess',
        'Explaining what their policy covers',
        'Doing deductible math for them at the kitchen table'
      ],
      nextNodes: ['ins_13_should_they_file'],
      prevNodes: ['ins_11_inspection_report'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '15-20 min',
      difficulty: 'beginner'
    },

    {
      id: 'ins_13_should_they_file',
      branch: 'insurance',
      phase: 'filing',
      phaseLabel: 'Estimate & the Homeowner\'s Decision',
      phaseNumber: 3,
      title: 'The Homeowner Decides',
      subtitle: 'Whether to file is their call. You give them the facts about the roof',
      icon: '🤔',
      content: `<div class="rda-content">
        <p>Some homeowners file. Some pay for the work themselves. Some wait. That choice is theirs, and pushing it either way is not your job.</p>

        <p><strong>If they ask "Should I file?":</strong> "That's up to you. I can show you what I found and what the repair costs. Your agent can tell you how a claim works under your policy."</p>

        <p><strong>Don't work out a payout for them:</strong> No depreciation math, no net benefit, no opinion on whether a claim is worth it. You would be guessing, and they would remember the number.</p>

        <p><strong>Don't use a deadline to push them:</strong> If they ask how long they have, their insurer or agent can give them the date from their policy.</p>

        <p><strong>If they decide not to file:</strong> Your estimate still stands. Talk about schedule and payment the way you would on any other job.</p>

        <p><strong>If they decide to file:</strong> They make the call. Give them a copy of your photos and your estimate if they ask for it.</p>
      </div>`,
      checklist: [
        'Show the damage and the repair cost',
        'Send claim and policy questions to their agent',
        'Write down what they decided',
        'Protect the roof if it is leaking, on its own written agreement'
      ],
      proTips: [
        'A homeowner who feels no pressure is more likely to hire you, whichever way they pay',
        'Offer dated photos either way, so they have a record'
      ],
      commonMistakes: [
        'Telling someone a claim is or is not worth filing',
        'Offering a gift, a discount or an upgrade tied to filing',
        'Warning that time is running out'
      ],
      nextNodes: ['ins_14_filing_claim_together'],
      prevNodes: ['ins_12_educate_homeowner'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '10-15 min',
      difficulty: 'beginner'
    },

    {
      id: 'ins_14_filing_claim_together',
      branch: 'insurance',
      phase: 'filing',
      phaseLabel: 'Estimate & the Homeowner\'s Decision',
      phaseNumber: 3,
      title: 'Before and After They File',
      subtitle: 'What goes in the folder, what stays out, and when you can talk to the adjuster',
      icon: '📞',
      content: `<div class="rda-content">
        <p>Think of a line. Before the homeowner files, you give them your own estimate and nothing about filing. After they file, you can give the adjuster facts about your own work.</p>

        <p><strong>What goes in the folder before a claim:</strong> Your estimate, your photos, information about your company and, if they want to hire you, your agreement.</p>

        <p><strong>What stays out:</strong> Claim forms, blank claim emails, claim worksheets and scripts for calling an insurer.</p>

        <p><strong>After they file:</strong> Ask for two things and write both down. "When you've filed, let me know the date and your claim number. If you'd like me there when the adjuster comes out, tell me the day." Nobody contacts the adjuster until the date is written down.</p>

        <p><strong>Your agreement:</strong> It is between the homeowner and your company, for the work and the price in it. Never ask them to sign their insurance benefits over to you. On a Kentucky insurance job, nothing is due at signing.</p>
      </div>`,
      checklist: [
        'Check the folder: no claim forms, claim emails or claim worksheets',
        'Record the date the homeowner filed',
        'Record the claim number they give you',
        'Ask whether they want you there for the adjuster visit'
      ],
      proTips: [
        'Record the filing date the day you hear it, because everything after depends on it',
        'The homeowner makes every call to their insurer'
      ],
      commonMistakes: [
        'Coaching the homeowner on what to say to their insurer',
        'Calling the insurer for them',
        'Contacting the adjuster before the homeowner has filed'
      ],
      nextNodes: ['ins_16_preparing_for_adjuster'],
      prevNodes: ['ins_13_should_they_file'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '15-20 min',
      difficulty: 'beginner'
    },

    // ============================================================================
    // PHASE 4: ADJUSTER MEETING (6 nodes)
    // ============================================================================

    {
      id: 'ins_16_preparing_for_adjuster',
      branch: 'insurance',
      phase: 'adjuster',
      phaseLabel: 'Adjuster Meeting',
      phaseNumber: 4,
      title: 'Preparing for the Adjuster',
      subtitle: 'Organizing documentation, knowing roof specs, and understanding expectations',
      icon: '📋',
      content: `<div class="rda-content">
        <p>Go to the adjuster visit only after the homeowner has filed and has asked you to be there. The adjuster inspection is a critical moment. This is where insurance formally assesses the damage and decides what they'll cover. You want to be prepared and professional. A good adjuster meeting sets the tone for the entire claim.</p>

        <p><strong>Before the Adjuster Arrives:</strong> Pull together everything: your inspection report, all photos (organized by roof section), roof measurements, material specifications, any written notes you took. Have these ready to show. Organization matters. An adjuster can tell within 5 minutes if you're thorough or sloppy.</p>

        <p><strong>Roof Specifications:**</strong> Know your facts cold. "This roof is approximately 1,800 square feet, 7/12 pitch, 4 slopes. Material is architectural asphalt shingles, [brand] if identifiable, approximately 10 years old." You should be able to state these without fumbling. Adjusters use these specs to calculate scope and pricing.</p>

        <p><strong>Material Identification:</strong> Try to identify the shingle brand and style from what's visible or by asking the homeowner if they have documentation. "These are Owens Corning Duration shingles, likely in the Driftwood or Charcoal color." This helps the adjuster spec the replacement materials. If you can't identify it, say so: "Unable to identify shingle brand from current condition; recommend checking with existing installer or homeowner records."</p>

        <p><strong>Xactimate Familiarity:**</strong> Many adjusters use Xactimate software to generate estimates. You don't need to be an expert, but understand the basics. Xactimate breaks down roofs by measurement, material, and scope. Know what "square" means (100 sq ft of roofing). Know what "RSF" (roof square feet) means. If the adjuster mentions "Xactimate estimate," you understand what they're talking about.</p>

        <p><strong>Damage Documentation Protocol:**</strong> Have your photos organized in the same order you documented them. "South slope overview, then south slope sections 1-5 with close-ups. North slope overview, sections, etc." This makes it easy for the adjuster to follow along as you walk the roof. You're telling a story with your documentation.</p>

        <p><strong>Notes for the Homeowner:**</strong> Coach the homeowner: "The adjuster is going to be on the roof for 30-60 minutes. I'll be there showing them the damage. You don't need to be on the roof—that's my job. But have water and snacks available, be friendly if they come inside, and answer any questions they have. You're not arguing with them; you're cooperating."</p>

        <p><strong>Timing & Logistics:**</strong> Schedule the adjuster meeting for a day when the roof will be dry and the light will be good. Early morning or mid-afternoon is better than late afternoon when shadows obscure damage. Weather-dependent: don't schedule the day after a heavy rain.</p>
      </div>`,
      checklist: [
        'Organize all inspection documents and photos by roof section',
        'Know roof specifications: dimensions, pitch, material, age',
        'Prepare your inspection report for sharing with adjuster',
        'Identify shingle brand and style if possible',
        'Understand basic Xactimate terminology (square, RSF, etc.)',
        'Plan roof access and confirm ladder availability',
        'Schedule for clear, dry weather conditions',
        'Confirm adjuster appointment time with homeowner',
        'Brief homeowner on their role during inspection',
        'Charge your camera/phone and bring backup battery'
      ],
      proTips: [
        `Your inspection report is your credibility document; make sure it's thorough and professional`,
        `Photos organized by sequence beat photos in a random order; show you're systematic`,
        'Adjusters are evaluating both the damage AND you; be professional, punctual, and prepared',
        `If you're unsure about something, say so: "Let me check that measurement" is better than guessing`
      ],
      commonMistakes: [
        'Showing up unprepared; you look unprofessional',
        'Not having documentation organized; the adjuster wastes time sorting through your photos',
        'Not knowing basic specs; you lose credibility',
        `Scheduling in bad weather or poor lighting; damage won't show well`
      ],
      nextNodes: ['ins_17_meeting_adjuster_roof'],
      prevNodes: ['ins_14_filing_claim_together'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '1-2 hours prep',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_17_meeting_adjuster_roof',
      branch: 'insurance',
      phase: 'adjuster',
      phaseLabel: 'Adjuster Meeting',
      phaseNumber: 4,
      title: 'Meeting the Adjuster on the Roof',
      subtitle: 'Professional protocol, showing what you documented, and leaving the claim to the homeowner',
      icon: '🤝',
      content: `<div class="rda-content">
        <p>This is your moment. How you interact with the adjuster will influence their perception of the damage and their estimate. You are there to show what you documented. You do not represent the homeowner on the claim.</p>

        <p><strong>The Tone:</strong> Be respectful, professional, and collaborative. "Hi, I'm [name]. I've inspected this roof thoroughly and documented the damage. I want to walk through what I found and show you what concerns me." This is professional. You're not confrontational. You're showing expertise and concern for the property.</p>

        <p><strong>The Role Distinction:</strong> You're not arguing with the adjuster. They're the authority on what their insurance company will cover. Your job is to show them the damage clearly and explain why you believe certain items need repair. Then they decide. "I believe the ridge cap is damaged here because of this hail impact and this cracking. It will need replacement. Does that match what you're seeing?"</p>

        <p><strong>Walking the Roof:**</strong> Lead them systematically through the damage just as you inspected it. Start at one point and walk the entire roof methodically. Point out major damage areas. Use your chalk marks if they're still visible. "See these chalk circles? These are the hail impacts I documented. This area has approximately 45 impacts in a 30-foot section." Let them see and photograph as you go.</p>

        <p><strong>Showing Without Telling:**</strong> This is crucial. Don't say "this shingle needs to be replaced." Instead: "Here's a hail impact. The shingle has a crack here and here. Water will get in at these points. What do you recommend for this area?" Let the adjuster do their job. When you tell them what to write, you put them in a defensive position. When you show them damage and ask their opinion, they're more likely to agree.</p>

        <p><strong>Taking Notes:**</strong> Bring a clipboard and take notes on what the adjuster includes and excludes. "South slope ridge cap—approved for replacement. South slope field shingles—partial damage, 200 sq ft approved." Later, you'll compare their estimate to your findings. If your work needs something that is not there, write it up as a supplement about your own scope.</p>

        <p><strong>Questions to Ask (Strategically):</strong> "Do you see this damage the same way I do?" "What's your recommendation for this area?" "Are you including the ridge cap in your estimate?" These are genuine questions that show you're engaged and seeking their expert opinion. They're not adversarial.</p>

        <p><strong>What to Avoid:</strong> Don't argue. Don't say "that's not what I found" if they disagree. Don't become emotional or defensive. If you disagree with their assessment, say: "I see it differently, but I understand your decision. Can you walk me through your reasoning?" This is respectful and shows professionalism. Disagreement doesn't mean confrontation.</p>
      </div>`,
      checklist: [
        'Introduce yourself professionally when adjuster arrives',
        'Walk the roof systematically, starting at one area',
        'Point out major damage clusters and patterns',
        'Reference your chalk marks if visible',
        'Ask questions that invite their analysis, not that assume conclusions',
        'Let them take their own photos and measurements',
        'Take notes on what they approve and exclude',
        `Show them damage but don't tell them what to write`,
        'Be respectful of their authority and expertise',
        'Avoid arguing or becoming defensive if they disagree'
      ],
      proTips: [
        `Show the damage clearly and let the adjuster decide; what goes in their estimate is up to them`,
        `Adjusters are trained to catch exaggeration; stick to facts and they'll trust you`,
        `If the adjuster is taking extensive notes, that's good—it means they're documenting thoroughly`,
        `If your scope and theirs differ, write down the difference and keep it factual`
      ],
      commonMistakes: [
        'Being aggressive or confrontational; this makes adjusters defensive',
        'Telling the adjuster what to include instead of showing damage and asking their opinion',
        `Not taking notes; you won't remember what they approved`,
        'Arguing about their assessment; this kills the relationship'
      ],
      nextNodes: ['ins_18_during_inspection'],
      prevNodes: ['ins_16_preparing_for_adjuster'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '30-60 min',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_18_during_inspection',
      branch: 'insurance',
      phase: 'adjuster',
      phaseLabel: 'Adjuster Meeting',
      phaseNumber: 4,
      title: 'During the Inspection',
      subtitle: 'Real-time engagement, counting test squares, noting exclusions, and staying alert',
      icon: '📸',
      content: `<div class="rda-content">
        <p>While the adjuster is on the roof, you're actively engaged. You're taking notes, you're watching what they're measuring and photographing, and you're staying alert for missed damage or disagreements.</p>

        <p><strong>Test Squares:**</strong> Adjusters often count "test squares"—a predetermined area (usually a 10x10 ft section or less) to count damage and extrapolate to the whole roof. You should be counting along with them. "I count 23 hail impacts in this test square" is an objective fact. If you count 23 and they count 15, that's a material difference. Note this and be ready to discuss. "I counted 23 impacts in this area. What number are you using for your estimate?"</p>

        <p><strong>Exclusions & Denials on the Spot:**</strong> Listen carefully. If the adjuster says something like "I'm not including the drip edge because it's pre-existing," note it. "So you're not approving drip edge replacement on the east slope. I have it listed as damaged in my report. Can you explain your reasoning?" They may have a valid reason, or they may have missed it. Either way, write it down.</p>

        <p><strong>Materials & Specs:**</strong> Watch what materials they're specifying. If you identified the shingles as brand X and they're using brand Y in their estimate, that's a difference. Different shingles have different costs and lifespans. Note it. "I documented these as Owens Corning shingles. Your estimate shows GAF. Is that correct?" They may adjust it.</p>

        <p><strong>Roof Measurements:**</strong> They're likely getting their own measurements with a laser or measuring wheel. Let them. If they're getting different dimensions than you, don't argue. They have tools. Your dimensions were estimates; theirs are more accurate. Their measured dimensions will be what the estimate is based on.</p>

        <p><strong>The Professional Photographer:**</strong> You're also documenting the adjuster inspection. Take photos of them on the roof, of test squares, of areas of disagreement. Give the homeowner copies. "Here's a photo of the test square we counted together, with the date and the count."</p>

        <p><strong>Keeping Notes Organized:**</strong> Your clipboard should have columns: Roof Section | Your Finding | Adjuster Approval | Items Excluded | Notes. As you walk the roof, fill this in. This creates a comparison document. Later, you'll use this to compare the two scopes line by line.</p>

        <p><strong>Tone During Differences:**</strong> If you disagree on damage assessment, stay calm and factual. "I'm seeing hail damage here on the east slope field shingles. You're not including it. Help me understand the reason." Genuinely listen to their explanation. Maybe they're right. Maybe they'll reconsider. Either way, you're documenting the discussion for later reference.</p>
      </div>`,
      checklist: [
        'Count test squares along with the adjuster',
        'Note exact number of hail impacts in test area',
        'Listen for exclusions and reasons for denial',
        'Verify material specifications in their assessment',
        'Note roof measurements and compare to yours',
        'Take photos of adjuster inspection process',
        'Document test square locations and counts',
        'Create a comparison sheet: what you found vs. what they approve',
        'Note any items they exclude and their stated reason',
        'Ask clarifying questions about material specs and measurements'
      ],
      proTips: [
        `Test square counts are objective facts; if the numbers differ, write down both`,
        'Adjusters usually spend more time on the most damaged areas; less time on minor damage. Stay alert for what they might skip',
        'Photos of the adjuster inspection are valuable documentation, especially if you disagree on findings',
        'Stay factual during the inspection; do not argue about what the policy covers'
      ],
      commonMistakes: [
        'Arguing about test square counts on the roof; you look defensive',
        `Not taking notes; you'll forget what was approved and excluded`,
        'Not taking photos; you have no evidence of the inspection later',
        'Pointing out things the adjuster missed without tact; they feel criticized'
      ],
      nextNodes: ['ins_19_adjuster_decision'],
      prevNodes: ['ins_17_meeting_adjuster_roof'],
      isFork: true,
      forkLabel: 'What was the adjuster\'s decision?',
      forkOptions: [
        { label: 'Full Approval', nodeId: 'ins_20_full_approval' },
        { label: 'Partial Approval', nodeId: 'ins_24_partial_approval' },
        { label: 'Denied', nodeId: 'ins_28_denied' },
        { label: 'Needs Re-inspection', nodeId: 'ins_17_meeting_adjuster_roof' }
      ],
      estimatedTime: '30-60 min',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_19_adjuster_decision',
      branch: 'insurance',
      phase: 'adjuster',
      phaseLabel: 'Adjuster Meeting',
      phaseNumber: 4,
      title: 'FORK: Adjuster\'s Decision',
      subtitle: 'Major decision point: Full Approval, Partial, Denied, or Re-inspection',
      icon: '⚖️',
      content: `<div class="rda-content">
        <p>After the roof inspection, the adjuster will issue an estimate. This is the critical moment. The adjuster's decision determines your path forward.</p>

        <p><strong>What to Expect:</strong> The adjuster will either (1) Fully approve your damage assessment and issue an estimate matching your scope, (2) Partially approve—some items approved, some excluded, (3) Deny the entire claim, or (4) Request a re-inspection with additional information.</p>

        <p><strong>Timeline for Estimate:**</strong> You might get the estimate within 24-48 hours, or it might take 1-2 weeks depending on the insurance company's workload. Ask the adjuster: "What's your timeline for issuing the estimate?" and "How will you send it to the homeowner?"</p>

        <p><strong>Your Next Steps Depend on the Outcome:</strong> Whatever the insurer decides, your scope and your price are still the ones in your estimate. We'll walk through each path.</p>
      </div>`,
      checklist: [
        'Ask adjuster for timeline on estimate delivery',
        'Ask how estimate will be communicated (email, mail, phone)',
        'Get adjuster contact info for follow-up questions',
        'Plan to review estimate within 24 hours of receipt',
        'Prepare analysis comparing estimate to your findings',
        'Go over your own scope and price with the homeowner'
      ],
      proTips: [
        `Don't expect the estimate the same day; adjusters have multiple inspections and it takes time to process`,
        `Get the adjuster's phone number in case you need clarification on the estimate`,
        'The insurer\'s number may be different from yours. Your price is still the amount in your estimate'
      ],
      commonMistakes: [
        'Expecting an estimate immediately after the inspection',
        `Not getting the adjuster's contact info; you may need to follow up`
      ],
      nextNodes: ['ins_20_full_approval', 'ins_24_partial_approval', 'ins_28_denied'],
      prevNodes: ['ins_18_during_inspection'],
      isFork: true,
      forkLabel: 'What was the adjuster\'s decision?',
      forkOptions: [
        { label: 'Full Approval', nodeId: 'ins_20_full_approval' },
        { label: 'Partial Approval', nodeId: 'ins_24_partial_approval' },
        { label: 'Denied', nodeId: 'ins_28_denied' }
      ],
      estimatedTime: '1-2 weeks',
      difficulty: 'intermediate'
    },

    // ============================================================================
    // PHASE 5A: APPROVED — MOVING FORWARD (4 nodes)
    // ============================================================================

    {
      id: 'ins_20_full_approval',
      branch: 'insurance',
      phase: 'approved',
      phaseLabel: 'Approved — Moving Forward',
      phaseNumber: 5,
      title: 'Full Approval: Reading the Insurance Scope',
      subtitle: `Check the insurer's scope against your own, item by item`,
      icon: '✅',
      content: `<div class="rda-content">
        <p>The homeowner shares the insurer's estimate with you. Read it to see whether it describes the same work you quoted. You are checking scope, not the policy.</p>

        <p><strong>Quantities:</strong> Compare the roof area, ridge, valley and edge lengths with your own measurements. Write down any difference.</p>

        <p><strong>Materials:</strong> Compare the shingle and accessories listed with the ones in your estimate. If the homeowner picked something different, your agreement should say so and show the price.</p>

        <p><strong>What is in your scope and not in theirs:</strong> List the items, why the work needs each one and what each costs. Those facts can go in a supplement.</p>

        <p><strong>Your price:</strong> "Our price for this work is the amount in your estimate. I can't tell you what your insurance will pay. Your agreement for the work is with us."</p>

        <p><strong>Payments from the insurer:</strong> The insurer decides what it pays and when. If the homeowner asks about depreciation or held-back money, send them to their insurer or agent. What they owe you, and when, is in your agreement.</p>
      </div>`,
      checklist: [
        'Compare quantities with your measurements',
        'Compare materials with your estimate',
        'List work in your scope that theirs leaves out',
        'Go over your own scope and price with the homeowner'
      ],
      proTips: [
        'A side-by-side list is easier for a homeowner to follow than two estimates',
        'Hidden damage found later goes in writing before you do the extra work'
      ],
      commonMistakes: [
        'Telling the homeowner what the insurer owes them',
        'Explaining what the policy should pay',
        'Starting work before the scope and price are in writing'
      ],
      nextNodes: ['ins_21_supplement_strategy'],
      prevNodes: ['ins_19_adjuster_decision'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '30-45 min',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_21_supplement_strategy',
      branch: 'insurance',
      phase: 'approved',
      phaseLabel: 'Approved — Moving Forward',
      phaseNumber: 5,
      title: 'Supplements: Documenting Added Work',
      subtitle: 'What your own work needs, why it needs it, and what it costs',
      icon: '📝',
      content: `<div class="rda-content">
        <p>A supplement is a written record of work that the first scope did not include. It covers your work and your cost. It is not an argument about the claim.</p>

        <p><strong>The line to open with:</strong> "This supplement documents the additional work and [company]'s cost to perform it, including our overhead."</p>

        <p><strong>When:</strong> Only after the homeowner has filed, and the date they filed is written down.</p>

        <p><strong>What goes in it:</strong> Each added item, the quantity, your price, a photo and one plain sentence on why the work needs it. Give a code section only where you are sure it applies in that town.</p>

        <p><strong>Who gets it:</strong> Give it to the homeowner. They decide whether it goes to their insurer.</p>

        <p><strong>If the insurer pays less than your price:</strong> "We can document and submit our scope and costs for the work. Any decision or dispute about the settlement of your claim is between you and your insurer."</p>
      </div>`,
      checklist: [
        'Confirm the homeowner has filed and the date is recorded',
        'List each added item with quantity, price and photo',
        'Say in one sentence why the work needs it',
        'Give the supplement to the homeowner',
        'Log the date and what you gave them'
      ],
      proTips: [
        'Extra roof layers, damaged decking and code items are easier to show with a dated photo',
        'Keep the price the same as the one you gave the homeowner'
      ],
      commonMistakes: [
        'Writing about what the policy covers',
        'Adding items the work does not need',
        'Promising the homeowner that a supplement will be approved'
      ],
      nextNodes: ['ins_22_material_selection'],
      prevNodes: ['ins_20_full_approval'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '1-2 hours',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_22_material_selection',
      branch: 'insurance',
      phase: 'approved',
      phaseLabel: 'Approved — Moving Forward',
      phaseNumber: 5,
      title: 'Material Selection & Ordering',
      subtitle: 'Working with homeowner on color/style and managing upgrade upsells',
      icon: '🏗️',
      content: `<div class="rda-content">
        <p>Once the homeowner has decided to go ahead, it's time to select materials. This is where you discuss options, upsells, and finalize what's going on the roof. You want the homeowner happy with their choice and you want to have materials ordered in advance.</p>

        <p><strong>Shingle Selection:</strong> Start with the shingle in your estimate, then show the other options. "This is the shingle in your estimate. I can also price an impact-resistant one. Here are the options and what each costs. If you want to know whether a shingle changes your premium, ask your agent." This is an upsell, but it's presented as value, not pressure.</p>

        <p><strong>Color & Style:**</strong> Have samples. Let the homeowner see shingle colors and styles in different light. "Let me bring samples to your house so you can see them in natural light. What color is closest to what you'd like?" Color matters—it affects curb appeal and resale value. Take time with this decision. Don't rush it.</p>

        <p><strong>Upgrade Options:**</strong> Beyond shingles, discuss: ice & water shield (higher coverage percentage), premium underlayment, ridge vent upgrades, hip and ridge starter strips (vs. cut shingles). These are legitimate upgrades that add value. "The base estimate includes standard underlayment. Upgrading to synthetic underlayment adds $400 but lasts significantly longer and is more water-resistant. Worth considering." Present options, let them decide.</p>

        <p><strong>Code Compliance:**</strong> Be clear: "Current building code requires ice & water shield on all valleys and 3 feet up from the eaves. It's in our estimate for $X." Show them the line and the reason for it.</p>

        <p><strong>Ordering & Lead Times:**</strong> Once materials are selected, order quickly. Shingles have lead times—sometimes 2-4 weeks depending on color and availability. Order early so materials are on site before the work starts. Talk to your supplier: "I need [X] bundles of [specific shingle] in [color], plus underlayment, drip edge, and flashing. What's your lead time?" Build lead time into your scheduling.</p>

        <p><strong>Material Holding & Inventory:**</strong> Some suppliers will hold material for a short time. Some charge storage fees. Know your supplier's policies. Don't order materials weeks in advance if you're not ready; they may not hold them. Coordinate material delivery with your work schedule: "Materials should arrive 2-3 days before we start work."</p>

        <p><strong>The Upgrade Conversation:**</strong> When discussing upgrades, present them as value propositions, not upsells. "The basic estimate covers a standard roof. For an additional $600, you can get impact-resistant shingles with a 30-year warranty. Many homeowners make this upgrade for peace of mind." Present it factually and let them decide. Don't pressure.</p>
      </div>`,
      checklist: [
        'Confirm the material listed in your agreement',
        'Prepare shingle samples in multiple colors',
        'Discuss basic vs. premium shingle options',
        'Present upgrade options (underlayment, ventilation, etc.)',
        'Explain which items the local code requires',
        'Get homeowner material selection in writing',
        'Confirm upgrade costs and get approval',
        'Order materials 2-3 weeks before scheduled work',
        'Confirm lead times with supplier',
        'Schedule material delivery for start of work'
      ],
      proTips: [
        'Impact-resistant shingles are a smart upsell; many homeowners opt for them once they understand the benefits',
        'Color selection in person beats color selection online; samples in natural light look different than on a computer',
        'Material lead times can kill schedules; order early and confirm delivery dates',
        'Premium materials often justify themselves with better warranty and durability; position as value, not expense'
      ],
      commonMistakes: [
        'Ordering materials too early; they may be damaged or misplaced before the job starts',
        'Not discussing upgrades; homeowners are often willing to pay for quality but you have to present it',
        'Ordering wrong material; verify color and specification before placing large orders',
        'Not getting homeowner approval on upgrades before ordering; you eat the cost if they say no'
      ],
      nextNodes: ['ins_23_schedule_install'],
      prevNodes: ['ins_21_supplement_strategy'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '1-2 hours',
      difficulty: 'beginner'
    },

    {
      id: 'ins_23_schedule_install',
      branch: 'insurance',
      phase: 'approved',
      phaseLabel: 'Approved — Moving Forward',
      phaseNumber: 5,
      title: 'Scheduling the Install',
      subtitle: 'Crew coordination, permits, material delivery, weather windows, and homeowner communication',
      icon: '📅',
      content: `<div class="rda-content">
        <p>Material is ordered. The agreement is signed. Now you need to coordinate all the moving parts: crew availability, permit requirements, material delivery, weather, and homeowner expectations. This requires logistics planning.</p>

        <p><strong>Permit Requirements:</strong> Check with your local municipality. Some areas require permits for roof replacement; some don't. If required, pull the permit before scheduling the job. Permit timelines vary—could be 1-2 weeks or could be same-day. Find out the timeline and get it done. "Permit is required for this job. Estimated time: 5-7 days. I'll pull it this week, and we can schedule the work once it's approved."</p>

        <p><strong>Crew Coordination:**</strong> Do you have a crew available? For an insurance job, you likely need 3-4 roofers plus a crew lead. That's 2-3 days of work depending on roof size and complexity. Block the dates on your calendar. "I need a crew of 4 roofers available [date range]. Is that possible?" Confirm availability before committing to the homeowner.</p>

        <p><strong>Material Delivery Timing:**</strong> Coordinate with your supplier. "Can you deliver materials on [date]? I need everything on site before the crew starts the next morning." Material sitting on the roof for a week isn't ideal—it can get damaged or accessed by scavengers. Deliver 1-2 days before work starts.</p>

        <p><strong>Weather Windows:**</strong> Check the 10-day forecast. You need 2-3 consecutive dry days for a roofing job. Rain stops work, extends timeline, and creates safety issues. "I can schedule you for [date], but let me confirm the forecast. I want to make sure we have good weather."</p>

        <p><strong>Dumpster & Logistics:**</strong> You'll need a dumpster for the old roof tear-off and debris. Coordinate this: size, delivery date, pickup date. "I'll arrange a 20-yard dumpster to be delivered the morning of work. We'll load it as we go and have it picked up after cleanup."</p>

        <p><strong>Homeowner Notification:**</strong> Schedule a pre-work meeting with the homeowner. "Here's when we're starting: [date]. The work will take approximately 2-3 days. Here's what to expect: noise, activity, potentially some small debris in the yard despite cleanup efforts. Here's my cell phone if anything comes up. We'll do our best to work efficiently and keep disruption minimal." Set expectations clearly.</p>

        <p><strong>Neighbors & HOAs:**</strong> If there's an HOA or close neighbors, consider a courtesy notice. "We'll be doing roofing work on [date] at [address]. Work will run from 8 AM to 4 PM approximately. Apologies for any inconvenience." This prevents complaints to the HOA or police.</p>

        <p><strong>Confirming Everything:**</strong> A week before the job, confirm: (1) Crew availability, (2) Material delivery, (3) Permit (if needed), (4) Dumpster order, (5) Weather forecast, (6) Homeowner confirmation. "Everything is confirmed for your roof replacement on [date]. Crew arrives at 7 AM. Materials are delivering the day before. Should be done in 2-3 days weather permitting. Any questions?"</p>
      </div>`,
      checklist: [
        'Verify permit requirements with local municipality',
        'Apply for permit if required',
        'Confirm crew availability for scheduled dates',
        'Coordinate material delivery for 1-2 days before work',
        'Order dumpster for old roof debris',
        'Check 10-day weather forecast',
        'Schedule pre-work meeting with homeowner',
        'Provide homeowner with start date and timeline',
        'Give homeowner your contact info for issues',
        'Confirm everything (crew, materials, permits) one week before'
      ],
      proTips: [
        'Never schedule a roof without confirming crew first; double bookings are disasters',
        'Material delivery timing is critical; arrive too early and it sits, too late and you delay the crew',
        'Weather is unpredictable; always have a backup date in mind',
        'Homeowner communication reduces complaints; set expectations clearly'
      ],
      commonMistakes: [
        `Scheduling without confirming crew; you commit to homeowner but can't fulfill`,
        'Not checking permit requirements; you start work and get shut down',
        'Ordering dumpster wrong size; it fills up or is too small',
        `Not checking weather; you schedule in the middle of a rain forecast and waste the crew's time`
      ],
      nextNodes: ['ins_32_pre_production_checklist'],
      prevNodes: ['ins_22_material_selection'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '2-3 hours',
      difficulty: 'intermediate'
    },

    // ============================================================================
    // PHASE 5B: PARTIAL APPROVAL — SUPPLEMENT PROCESS (4 nodes)
    // ============================================================================

    {
      id: 'ins_24_partial_approval',
      branch: 'insurance',
      phase: 'supplement',
      phaseLabel: 'Partial Approval — Supplement Process',
      phaseNumber: 5,
      title: `Comparing the Adjuster's Scope`,
      subtitle: 'Line by line: the work in their scope and the work in yours',
      icon: '🔍',
      content: `<div class="rda-content">
        <p>The insurer's scope has some of your items and not others. Your job is to show the homeowner, plainly, how the two scopes differ. What the insurer does about it is between the two of them.</p>

        <p><strong>The comparison sheet:</strong> Four columns: your item, their item, the difference and why the work needs it. Leave out any opinion about what should have been approved.</p>

        <p><strong>If the reason for an item is not clear:</strong> The homeowner can ask their insurer. You can answer questions about your own work.</p>

        <p><strong>Shingles:</strong> Write down two facts and keep the proof: is a compatible shingle still available, and can the damaged area be repaired without breaking the shingles around it?</p>

        <p><strong>What to tell the homeowner:</strong> "Our price for this work is the amount in your estimate. I can't tell you what your insurance will pay. Your agreement for the work is with us."</p>
      </div>`,
      checklist: [
        'Make the four-column comparison',
        'Add a photo for each item that is different',
        'Record shingle availability and repairability, with proof',
        'Go over it with the homeowner'
      ],
      proTips: [
        'Write it so the homeowner can read it without you there',
        'A short list of real differences is stronger than a long one'
      ],
      commonMistakes: [
        'Telling the homeowner that the insurer is wrong',
        'Calling the adjuster to argue an item',
        'Promising that the missing items will be added'
      ],
      nextNodes: ['ins_25_writing_supplement'],
      prevNodes: ['ins_19_adjuster_decision'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '1-2 hours',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_25_writing_supplement',
      branch: 'insurance',
      phase: 'supplement',
      phaseLabel: 'Partial Approval — Supplement Process',
      phaseNumber: 5,
      title: 'Writing the Supplement',
      subtitle: 'Facts about your work, your cost and the photos that show it',
      icon: '📋',
      content: `<div class="rda-content">
        <p>A supplement should be short, factual and easy to check. It describes your work. It does not say what the insurer owes.</p>

        <p><strong>The opening line:</strong> "This supplement documents the additional work and [company]'s cost to perform it, including our overhead."</p>

        <p><strong>Each item:</strong> Description, quantity, unit, unit price and total. Add your overhead and profit as their own lines, so each part can be read by itself.</p>

        <p><strong>The reason:</strong> One sentence. For example: 'Two layers of old shingles were found at tear-off. Removing the second layer added labor and dump fees. See photo 14.'</p>

        <p><strong>Code items:</strong> Name the section only if you are sure that it applies in that town.</p>

        <p><strong>Shingles:</strong> Stick to compatibility, availability and repairability, and attach the proof.</p>

        <p><strong>What stays out:</strong> Opinions about coverage, the policy, the adjuster or the settlement.</p>
      </div>`,
      checklist: [
        'Open with the set line',
        'List each item with quantity and price',
        'Show overhead and profit on their own lines',
        'Attach a photo for each item',
        'Proofread it'
      ],
      proTips: [
        'If you can take a photo of it, you can explain it in one sentence',
        'Use the same prices you gave the homeowner'
      ],
      commonMistakes: [
        'Asking for more coverage',
        'Citing a code section you have not checked',
        'Writing in anger'
      ],
      nextNodes: ['ins_26_submitting_supplement'],
      prevNodes: ['ins_24_partial_approval'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '1-2 hours',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_26_submitting_supplement',
      branch: 'insurance',
      phase: 'supplement',
      phaseLabel: 'Partial Approval — Supplement Process',
      phaseNumber: 5,
      title: 'Handing Over the Supplement',
      subtitle: 'Who gets it, what to log and what to say',
      icon: '📬',
      content: `<div class="rda-content">
        <p>Give the finished supplement to the homeowner. It is their claim, and they decide whether to send it to their insurer.</p>

        <p><strong>What to say:</strong> "Here is the added work and what it costs. It's your claim, so sending it is up to you."</p>

        <p><strong>If the adjuster asks you a question:</strong> Answer it if it is about your own work: what you did, why and what it cost. Send anything about the policy or the settlement back to the homeowner.</p>

        <p><strong>Log it:</strong> The date, the version, what was in it and who you gave it to. Do the same each time you update it.</p>

        <p><strong>The work itself:</strong> Before you do extra work, get the homeowner's written approval of the work and the price.</p>
      </div>`,
      checklist: [
        'Give the homeowner the supplement and the photos',
        'Log the date, the version and who received it',
        'Get written approval before doing extra work',
        'Tell the homeowner about any change to your own schedule'
      ],
      proTips: [
        'Number the versions so nobody works from an old one',
        'Check in about the job, not the claim'
      ],
      commonMistakes: [
        'Chasing the insurer for a decision',
        'Doing extra work without written approval',
        'Losing track of which version went out'
      ],
      nextNodes: ['ins_27_negotiation_tactics'],
      prevNodes: ['ins_25_writing_supplement'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '2-3 hours (over multiple days)',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_27_negotiation_tactics',
      branch: 'insurance',
      phase: 'supplement',
      phaseLabel: 'Partial Approval — Supplement Process',
      phaseNumber: 5,
      title: 'If the Insurer Pays Less',
      subtitle: `Keep to your scope and your price. The settlement is the homeowner's`,
      icon: '🤝',
      content: `<div class="rda-content">
        <p>Sometimes the insurer's number stays below your price. You do not negotiate it. Never negotiate a claim for a homeowner. If the homeowner wants someone to represent them on the claim, that is a licensed public adjuster or an attorney they choose.</p>

        <p><strong>What to say:</strong> "We can document and submit our scope and costs for the work. Any decision or dispute about the settlement of your claim is between you and your insurer."</p>

        <p><strong>If they ask what it means for the job:</strong> "Our price for this work is the amount in your estimate. I can't tell you what your insurance will pay. Your agreement for the work is with us."</p>

        <p><strong>If they want to change the job:</strong> You can offer a different scope or a different price. Put it in a written change order with the homeowner before the work starts.</p>

        <p><strong>Never do these:</strong> Waive or absorb a deductible, take over the claim, invoke anything in their policy, or ask them to sign their benefits over to you.</p>
      </div>`,
      checklist: [
        'Use the set wording',
        'Offer a written change order if the scope or price changes',
        'Have the homeowner approve the change in writing before work starts'
      ],
      proTips: [
        'A calm, plain answer keeps the job. An argument with an insurer does not',
        'If they want someone to act for them, they choose that person themselves'
      ],
      commonMistakes: [
        'Bargaining with the adjuster',
        'Splitting the difference without a written change order',
        'Telling the homeowner what they are owed'
      ],
      nextNodes: ['ins_32_pre_production_checklist'],
      prevNodes: ['ins_26_submitting_supplement'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '2-4 hours (over multiple contacts)',
      difficulty: 'advanced'
    },

    // ============================================================================
    // PHASE 5C: DENIED — THE HOMEOWNER DECIDES (4 nodes)
    // ============================================================================

    {
      id: 'ins_28_denied',
      branch: 'insurance',
      phase: 'appeal',
      phaseLabel: 'Denied — The Homeowner Decides',
      phaseNumber: 5,
      title: 'When a Claim Is Denied',
      subtitle: 'What to say, and what is still yours to do',
      icon: '❌',
      content: `<div class="rda-content">
        <p>The homeowner tells you that the insurer turned the claim down. They may be upset. Listen first.</p>

        <p><strong>What to say:</strong> "I'm sorry, that's frustrating. We can document and submit our scope and costs for the work. Any decision or dispute about the settlement of your claim is between you and your insurer."</p>

        <p><strong>Don't judge the denial:</strong> You can't say whether it was right, because that depends on their policy. Don't tell them it can be won.</p>

        <p><strong>What is still yours:</strong> The roof. If it is leaking, offer a tarp or an emergency repair on its own written agreement. Your estimate for the work still stands.</p>
      </div>`,
      checklist: [
        'Listen before you talk',
        'Use the set wording',
        'Check whether the roof needs protecting now',
        'Ask if they want a copy of your photos and estimate'
      ],
      proTips: [
        'How you act on a bad day is what they tell the neighbors'
      ],
      commonMistakes: [
        'Saying that the insurer is wrong',
        'Offering to fight it for them',
        'Disappearing because the claim was denied'
      ],
      nextNodes: ['ins_29_building_appeal'],
      prevNodes: ['ins_19_adjuster_decision'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '1-2 hours',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_29_building_appeal',
      branch: 'insurance',
      phase: 'appeal',
      phaseLabel: 'Denied — The Homeowner Decides',
      phaseNumber: 5,
      title: 'What You Can Give the Homeowner',
      subtitle: 'Photos, measurements and facts about the roof',
      icon: '📑',
      content: `<div class="rda-content">
        <p>If the homeowner asks for a second look, the request comes from them. You can give them facts to go with it.</p>

        <p><strong>A one-page damage list:</strong> Where on the roof, what you saw and which photo shows it. Nothing about coverage.</p>

        <p><strong>Shingle facts:</strong> Whether a compatible shingle is still available, in writing from the supplier or maker, and whether the area can be repaired without breaking the shingles around it.</p>

        <p><strong>If the insurer comes back out:</strong> If the homeowner asks you to, be there and point out what you documented.</p>
      </div>`,
      checklist: [
        'Write the one-page damage list',
        'Attach dated photos, in order by slope',
        'Attach any letter from the supplier or maker',
        'Give it all to the homeowner'
      ],
      proTips: [
        'Only include tests, repair attempts and letters that really happened'
      ],
      commonMistakes: [
        'Writing the request to the insurer yourself',
        'Adding anything you did not see',
        'Saying what the insurer should pay'
      ],
      nextNodes: ['ins_30_escalation_options'],
      prevNodes: ['ins_28_denied'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '3-5 hours',
      difficulty: 'advanced'
    },

    {
      id: 'ins_30_escalation_options',
      branch: 'insurance',
      phase: 'appeal',
      phaseLabel: 'Denied — The Homeowner Decides',
      phaseNumber: 5,
      title: 'Who the Homeowner Can Call',
      subtitle: 'Their options, in plain words. They pick, and they make the call',
      icon: '📞',
      content: `<div class="rda-content">
        <p>A homeowner who disagrees with their insurer may ask you what to do. It is their claim, so every call about it is theirs. You can tell them who is out there.</p>

        <p><strong>Their insurer or agent:</strong> For questions about the decision or the policy.</p>

        <p><strong>Their state insurance department:</strong> Ohio and Kentucky both take questions and complaints from policyholders.</p>

        <p><strong>An attorney or a licensed public adjuster:</strong> Someone the homeowner chooses and pays. Don't pick one for them, and don't take a fee for sending them.</p>

        <p><strong>What to say:</strong> "It's your claim, so I can't act for you on it. Those are the people who can help. You'll have my photos and my estimate."</p>
      </div>`,
      checklist: [
        'Name the options without steering them',
        'Make sure they have your photos and estimate',
        'Offer to protect the roof while they decide'
      ],
      proTips: [
        'Ask about the roof when you check in, not the claim'
      ],
      commonMistakes: [
        'Filing a complaint for them',
        'Recommending a public adjuster who pays you',
        'Threatening an insurer'
      ],
      nextNodes: ['ins_31_when_to_walk_away'],
      prevNodes: ['ins_29_building_appeal'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '2-4 hours initial, ongoing depending on path',
      difficulty: 'advanced'
    },

    {
      id: 'ins_31_when_to_walk_away',
      branch: 'insurance',
      phase: 'appeal',
      phaseLabel: 'Denied — The Homeowner Decides',
      phaseNumber: 5,
      title: 'Your Next Step on the Job',
      subtitle: 'Keep the estimate open, protect the roof and stay in touch',
      icon: '🚪',
      content: `<div class="rda-content">
        <p>Whatever the insurer decides, the homeowner still has a roof that you looked at. Give them a clear next step that does not depend on a claim.</p>

        <p><strong>Offer the work on its own:</strong> "Our price for this work is the amount in your estimate. I can't tell you what your insurance will pay. Your agreement for the work is with us. If you'd like to go ahead, I can walk you through the schedule and the payment terms."</p>

        <p><strong>Offer something smaller:</strong> If a full replacement is not possible right now, price the repair that keeps the water out.</p>

        <p><strong>If they are not ready:</strong> Leave the dated photos and your number. Ask when they would like you to check back.</p>
      </div>`,
      checklist: [
        'Offer the work at your written price',
        'Price a smaller repair if it would hold',
        'Leave dated photos',
        'Set a date to check back'
      ],
      proTips: [
        'An honest repair today is often the replacement you do later'
      ],
      commonMistakes: [
        'Dropping the homeowner when there is no claim',
        'Cutting your price to a number you cannot build for'
      ],
      nextNodes: [],
      prevNodes: ['ins_30_escalation_options'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '1-2 hours decision time',
      difficulty: 'advanced'
    },

    // ============================================================================
    // PHASE 6: PRODUCTION & INSTALLATION (5 nodes)
    // ============================================================================

    {
      id: 'ins_32_pre_production_checklist',
      branch: 'insurance',
      phase: 'production',
      phaseLabel: 'Production & Installation',
      phaseNumber: 6,
      title: 'Pre-Production Checklist',
      subtitle: 'Permits, materials, crew assignments, dumpster, homeowner prep, neighbor notification',
      icon: '✅',
      content: `<div class="rda-content">
        <p>You're 24-48 hours from starting the job. This is the final preparation phase. Everything needs to be locked in: permits, materials on site, crew briefed, dumpster ready, homeowner prepared, and neighbors notified if needed.</p>

        <p><strong>Permit Status:</strong> Confirm permit is approved and posted (if required). "Permit #12345 is approved and will be posted by the city. Work can proceed." If permit isn't ready, delay the job rather than work without it. Working without permits creates liability and potential stop-work orders.</p>

        <p><strong>Materials on Site:**</strong> Confirm materials arrived and are in good condition. Walk through the delivery: shingles count correct, underlayment present, drip edge, flashing, fasteners, ice & water shield (if approved/supplemented). "Material delivery confirmed: 18 bundles of Owens Corning architectural in Driftwood, 400 sq ft underlayment, drip edge, flashing, 2 cases of roofing nails."</p>

        <p><strong>Crew Assignment & Briefing:**</strong> Confirm crew is available and brief them on the job. "Crew: 4 roofers + 1 lead assigned to [address], [start date]. This is an insurance job—quality is critical. Scope is [description]. We'll be here 2-3 days. Safety first, quality throughout, clean up as you go." Get crew buy-in.</p>

        <p><strong>Dumpster Status:</strong> Confirm dumpster is on order for pickup date. "20-yard dumpster ordered for delivery [date] morning, pickup [date] after cleanup. Placement in [driveway/street]."</p>

        <p><strong>Homeowner Confirmation:**</strong> Call or visit homeowner 24 hours before start. "Hi [name], confirming we're starting on your roof tomorrow at 7 AM. Crew will be here until around 4 PM. It'll be loud and busy. We'll do our best to minimize mess. Any last-minute questions?" Confirm they're ready.</p>

        <p><strong>Neighbor Notification (if needed):</strong> If you're in a residential area with close neighbors, consider a courtesy note or visit. "We'll be doing roofing work on [address] tomorrow and the next day. Work runs 7 AM to 4 PM. Apologies for any inconvenience. Questions? Call [number]."</p>

        <p><strong>Safety Equipment Check:</strong> Make sure all crew has necessary safety gear: fall protection, hard hats, gloves, safety glasses. Check ladders, scaffolding, and equipment. "Safety briefing: we use fall protection on all roofs over 6/12 pitch. Harnesses checked and secure. No exceptions."</p>

        <p><strong>Weather Final Check:</strong> Check 24-hour forecast. If rain is predicted, confirm it won't stop the job. "Forecast shows 10% chance of rain—should be fine. If conditions change, we'll move dates."</p>
      </div>`,
      checklist: [
        'Confirm permit approval and posting status',
        'Verify all materials arrived and are undamaged',
        'Count and inspect all material shipments',
        'Brief crew on job details and expectations',
        'Confirm dumpster is ordered and scheduled',
        'Call homeowner 24 hours before start',
        'Notify neighbors if appropriate',
        'Check all safety equipment',
        'Run safety briefing for crew',
        'Final weather check 24 hours before'
      ],
      proTips: [
        'Material arrival day-before is ideal; not too early, not too late',
        'A 15-minute crew briefing prevents misunderstandings and safety issues',
        'Homeowner confirmation call shows professionalism; it also prevents them from scheduling something else that interferes',
        'Neighbor notification prevents complaints to HOA or police about the noise'
      ],
      commonMistakes: [
        'Starting without permits; this is a legal liability',
        'Materials arriving too early or too late; timing matters',
        'Not briefing crew; they show up confused about scope',
        'Not confirming with homeowner; they schedule something that interferes'
      ],
      nextNodes: ['ins_33_installation_day'],
      prevNodes: ['ins_23_schedule_install', 'ins_27_negotiation_tactics'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '1-2 hours',
      difficulty: 'beginner'
    },

    {
      id: 'ins_33_installation_day',
      branch: 'insurance',
      phase: 'production',
      phaseLabel: 'Production & Installation',
      phaseNumber: 6,
      title: 'Installation Day',
      subtitle: 'Quality control, step-by-step execution, tear-off through ridge cap completion',
      icon: '🏗️',
      content: `<div class="rda-content">
        <p>This is the actual work. You're tearing off an old roof and installing a new one. This is where your inspection knowledge becomes production knowledge. Quality matters: the homeowner is watching, and your reputation is on the line.</p>

        <p><strong>Tear-Off Phase:</strong> Crew starts by removing old roof materials. This is loud, dusty, and physically demanding. Proper tear-off exposes the deck so you can assess for damage. Key points: (1) Use tarps to protect landscaping, (2) Ensure all old material is removed completely, (3) Inspect deck during tear-off—you may find rot or damage not visible from above, (4) Document any new damage discovered with photos, (5) Have materials ready to start new installation same day (don't leave deck exposed overnight if possible).</p>

        <p><strong>Deck Inspection During Tear-Off:</strong> This is when you discover issues. Soft spots, rot, water damage, prior repairs—all become visible when the old roof is off. Document with photos and notes. "South slope, 8 feet from east end: 3x4 foot area of soft decking, consistent with prior water damage from the hail-damaged area identified in inspection." Show the homeowner, and write it up as added work.</p>

        <p><strong>Deck Repair/Replacement:</strong> If damage is found, repair or replace decking as needed. Get the homeowner's written approval of the work and the price before you go on. "We found soft decking here. This section needs to be replaced. Here are the photos and what it costs."</p>

        <p><strong>Installation Sequence:</strong> (1) Deck preparation and sweeping, (2) Drip edge installation (if applicable), (3) Ice & water shield installation on valleys and high-risk areas, (4) Underlayment installation (felt or synthetic), (5) Field shingle installation—start at eaves, work up, ensuring proper nail placement and overlap, (6) Valley flashing (if new valleys), (7) Ridge cap installation, (8) Pipe jacks and vents, (9) Cleanup and final inspection.</p>

        <p><strong>Quality Control During Installation:</strong> You're overseeing the work. Check: (1) Proper nail placement—4 nails per shingle in the manufacturer's nail zone, not too high or low, (2) Proper overlap and alignment—shingles line up, rows are straight, (3) No buckling or waviness—indicates improper installation or deck issues, (4) Flashing installed correctly—sealant applied, overlaps correct, no gaps, (5) Ridge cap properly sealed—ensures water shedding at peak, (6) No exposed nails or fasteners—everything covered.</p>

        <p><strong>Common Installation Mistakes to Catch:**</strong> Nails driven too deep (splits shingle), not enough nails (shingle lifts in wind), improper overlap (water finds way in), flashing not sealed (leaks), ridge cap loosely installed (fails in wind). Your role is to catch these before they become problems.</p>

        <p><strong>Photography During Installation:**</strong> Take photos as you go. "Day 1: tear-off complete, deck visible, soft spot identified south slope." "Day 2: ice & water shield and underlayment installed, beginning field shingles." "Day 3: ridge cap complete, final cleanup." These photos document the work and provide before/after evidence.</p>
      </div>`,
      checklist: [
        'Arrive early to set up staging area and protect landscaping',
        'Oversee tear-off—ensure complete removal of old material',
        'Inspect deck during tear-off for damage/rot',
        'Document any new damage found with photos and notes',
        'Get written approval for deck repairs',
        'Oversee installation sequence: drip edge, underlayment, shingles, flashing, ridge',
        'Check nail placement and fastener specifications',
        'Verify shingle overlap and alignment throughout',
        'Inspect flashing installation and sealing',
        'Photograph work progress daily',
        'Address any quality issues immediately'
      ],
      proTips: [
        'Deck inspection during tear-off is critical; soft spots or rot become visible and must be addressed',
        'Proper nail placement is THE most common quality issue; check constantly',
        'Photos during installation document the work and provide proof of quality for insurance if needed',
        'Crew will try to cut corners to speed up; your oversight prevents this'
      ],
      commonMistakes: [
        'Not inspecting deck carefully; you miss damage that belongs in the repair',
        'Not catching nail placement issues; shingles fail prematurely in wind',
        'Leaving deck exposed overnight; rain can cause additional damage',
        'Not photographing work; you have no documentation of quality later'
      ],
      nextNodes: ['ins_34_managing_crew'],
      prevNodes: ['ins_32_pre_production_checklist'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '16-24 hours (2-3 days)',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_34_managing_crew',
      branch: 'insurance',
      phase: 'production',
      phaseLabel: 'Production & Installation',
      phaseNumber: 6,
      title: 'Managing the Crew',
      subtitle: 'Communication, quality checks, problem-solving, change orders, and handling surprises',
      icon: '👥',
      content: `<div class="rda-content">
        <p>Managing the crew is as important as doing the work. You need to keep them motivated, on schedule, and producing quality. You also need to handle problems that arise—and problems always arise.</p>

        <p><strong>Daily Briefing:</strong> Start each day with a 10-minute crew briefing. "Here's the plan for today: finish underlayment on south slope, install field shingles on north slope, start ridge cap. Safety reminder: we're using fall protection on everything over 6/12. Lunch at noon. We'll wrap by 4 PM. Any questions?" A clear plan prevents confusion.</p>

        <p><strong>Quality Checks:</strong> Watch the work. Every couple hours, walk the roof and spot-check quality. "Let me verify nail placement on this section... good, that looks right. But this area—the overlap seems short. Let me re-check the spec... yes, needs more overlap. Can you redo this section?" Catch issues early before they become bigger problems.</p>

        <p><strong>Communication:**</strong> Keep your crew informed. "Weather looks okay but we're going to push hard today to get ahead of the forecast. Tomorrow might be a lighter day." "I discovered soft decking—we're replacing that section. Will add 4-6 hours to the timeline. Budget accordingly." Transparency keeps crew engaged.</p>

        <p><strong>Problem-Solving During Work:**</strong> Issues arise. Old roof has additional rot. Weather window closes sooner. Crew member gets sick. Address these as they happen. "Found more deck rot than expected—we'll need to budget X more hours. That could extend timeline to 4 days instead of 3. The homeowner has approved the supplemental scope, so we have green light."</p>

        <p><strong>Change Orders:</strong> If scope changes mid-job, get approval before expanding work. "During tear-off, we found that the fascia is rotted and needs replacement. That's not in the current scope. Here's the price to replace it. Do you want us to do it now?" Document every change and who approved it.</p>

        <p><strong>Safety Management:</strong> You're responsible for crew safety. No shortcuts on fall protection, no rushing on dangerous slopes, no working in unsafe conditions. "We're not working in rain—it's too slippery and risky. We'll wait for conditions to improve." Crew might grumble, but safety is non-negotiable.</p>

        <p><strong>Homeowner Interaction:**</strong> Crew members represent your company. Brief them: "Be professional with the homeowner. Answer reasonable questions. If they have concerns, let me know. Don't make promises or commitments—I handle that." Set expectations for professional behavior.</p>

        <p><strong>End-of-Day Debrief:**</strong> At the end of each day, briefly review progress. "We got X done today. Tomorrow we're starting Y. On track for completion on schedule." This keeps everyone aligned and accountable.</p>
      </div>`,
      checklist: [
        'Conduct daily morning briefing',
        'Clearly communicate daily plan and expectations',
        'Check quality every 1-2 hours',
        'Address quality issues immediately',
        'Document any problems or deviations',
        'Keep homeowner informed of progress',
        'Handle crew members professionally',
        'Address safety issues immediately',
        'Process change orders with approval',
        'Debrief daily on progress and next day'
      ],
      proTips: [
        'Crew responds better to clear direction and recognition; praise good work',
        'Address quality issues immediately; delaying makes them worse',
        'Document everything—photos of problems, notes on changes, homeowner approval',
        `Crew safety is your responsibility; don't let schedule pressure override safety`
      ],
      commonMistakes: [
        'Unclear briefing; crew is confused about what to do',
        'Not checking quality; problems compound throughout the day',
        'Not addressing crew issues; morale suffers',
        'Not handling changes properly; scope creep and disputes later'
      ],
      nextNodes: ['ins_35_final_inspection'],
      prevNodes: ['ins_33_installation_day'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: 'ongoing during installation',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_35_final_inspection',
      branch: 'insurance',
      phase: 'production',
      phaseLabel: 'Production & Installation',
      phaseNumber: 6,
      title: 'Final Inspection',
      subtitle: 'Your inspection, code inspection if required, homeowner walkthrough, photo documentation',
      icon: '✓',
      content: `<div class="rda-content">
        <p>Installation is complete. Now you need to verify quality, ensure code compliance, and get final approval. This is the handoff moment.</p>

        <p><strong>Your Professional Inspection:</strong> Walk the entire roof systematically. Check: (1) All field shingles properly nailed and overlapped, (2) Ridge cap properly installed and sealed, (3) Valleys clean and flashing properly sealed, (4) All drip edge and flashing installed correctly, (5) Penetrations (vent pipes, etc.) properly sealed, (6) No debris on roof or in gutters, (7) Chimney flashing sealed, (8) Soffit and fascia in good condition. Take photos of completed work—this is your quality proof.</p>

        <p><strong>Code Inspection (if Required):</strong> Some jurisdictions require final code inspection before the job is complete. Schedule this before crew leaves. The inspector verifies: proper materials, proper installation method, code-compliant spacing and overlap. If required, don't skip it—it's part of your permit. "Code inspection is scheduled for [date]. Inspector will verify everything meets code. Should pass without issues."</p>

        <p><strong>Homeowner Walkthrough:**</strong> Walk the job with the homeowner. "Here's the new roof. Let me show you the key points: new ridge cap here, valleys properly sealed, ice and water shield installed for additional protection, drip edge all around the perimeter. Everything is code-compliant and manufacturer-approved. Do you have any questions?" Let them see the quality work. Address any concerns they have.</p>

        <p><strong>Before/After Photos:**</strong> Document the completed work with professional photos: wide shots showing the entire roof, medium shots of major sections, close-ups of key details (ridge cap, valley flashing, etc.). These photos are your portfolio and your proof of quality.</p>

        <p><strong>Warranty Documentation:**</strong> Prepare manufacturer warranty documentation for the new shingles. Most shingles come with 20-30 year warranties. Provide homeowner with: warranty certificate, details of what's covered, how to file a warranty claim, contact information for manufacturer. "Your new shingles come with a 30-year warranty against manufacturing defects. Here's the paperwork."</p>

        <p><strong>Workmanship Warranty:**</strong> Provide your own workmanship warranty. NBD backs every job with a written labor warranty by package — Standard 5 years (non-transferable), Preferred 10 years (transfers to one subsequent owner), Elite 20 years (fully transferable with an annual courtesy inspection). "Your written workmanship warranty and the manufacturer material warranty for your package are spelled out clearly in your estimate."</p>

        <p><strong>Final Signoff:**</strong> Have homeowner sign a completion form. "Work completed on [date]. Quality inspected and approved. Homeowner accepts the work as completed per the work agreement." This is your final documentation.</p>
      </div>`,
      checklist: [
        'Conduct your own professional final inspection',
        'Verify all shingles, flashing, and materials properly installed',
        'Schedule code inspection if required',
        'Pass code inspection (address any issues)',
        'Conduct walkthrough with homeowner',
        'Address any homeowner concerns',
        'Take before/after photos for documentation',
        'Provide warranty documentation from manufacturer',
        'Provide your workmanship warranty',
        'Get homeowner sign-off on completion'
      ],
      proTips: [
        'Final inspection catches issues before homeowner moves in; better to fix now than fight later',
        'Code inspection can be stressful, but proper installation passes easily',
        'Photo documentation is valuable for your portfolio and for any future disputes',
        'Warranty documentation shows professionalism and protects both you and homeowner'
      ],
      commonMistakes: [
        `Skipping code inspection if required; you're liable if found later`,
        'Not walking through with homeowner; they feel excluded from the process',
        'Not taking final photos; you have no documentation of quality',
        'Not providing warranty documentation; homeowner feels abandoned'
      ],
      nextNodes: ['ins_36_cleanup_professionalism'],
      prevNodes: ['ins_34_managing_crew'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '2-3 hours',
      difficulty: 'beginner'
    },

    {
      id: 'ins_36_cleanup_professionalism',
      branch: 'insurance',
      phase: 'production',
      phaseLabel: 'Production & Installation',
      phaseNumber: 6,
      title: 'Cleanup & Professionalism',
      subtitle: 'Magnetic sweeping, gutter cleaning, yard inspection, leaving better than you found it',
      icon: '🧹',
      content: `<div class="rda-content">
        <p>Installation is done and inspected. Now comes cleanup—the part that separates professional contractors from amateur operations. Cleanup is where homeowners notice you, and it's the last impression you leave.</p>

        <p><strong>Magnetic Sweep:</strong> Use a magnet to sweep the entire yard and driveway for nails and fasteners. This is mandatory, not optional. One nail in a tire is a disaster. Do multiple passes. You're looking for stray nails, screws, and metal debris. "Magnetic sweep complete—entire yard and driveway scanned twice. No fasteners visible."</p>

        <p><strong>Gutter Cleaning:</strong> Remove all debris from gutters, fascia, and downspouts. Roof installation creates granule debris and other material. Clean it all out. "Gutters cleaned, downspouts clear, no debris in flow."</p>

        <p><strong>Yard Inspection:</strong> Walk the perimeter of the property. Check: (1) All old roofing material removed and hauled away, (2) Landscaping undamaged (or documented if damaged by unavoidable accident), (3) Driveway clean, (4) Deck/patio clean, (5) No nails or debris visible. Document the cleanup with photos.</p>

        <p><strong>Dumpster Removal:</strong> Ensure dumpster is picked up on schedule. Don't leave a dumpster sitting in the homeowner's driveway longer than necessary. "Dumpster pickup scheduled for [date]. Will be removed by end of day."</p>

        <p><strong>Landscaping Restoration:**</strong> If you damaged any plants or landscaping, restore or replace it. This is part of cleanup. "We damaged the ornamental grasses near the west corner. We're replacing them with equivalent plants. Should be done by [date]."</p>

        <p><strong>Final Homeowner Inspection with You:**</strong> Walk the property one more time with the homeowner. "Let me show you the cleanup. We've swept for nails—no fasteners should be left. Gutters are clean. Everything has been removed. If you find anything we missed, just let me know and we'll fix it immediately."</p>

        <p><strong>The Lasting Impression:</strong> This is your final moment with the homeowner. A clean job and professional handoff leaves them feeling like they made a great decision. A messy job with debris everywhere leaves them wondering if the work on the roof is any good. Cleanup matters more than people think.</p>
      </div>`,
      checklist: [
        'Conduct magnetic sweep of entire yard (multiple passes)',
        'Remove all debris from gutters and downspouts',
        'Walk property perimeter checking for damage/debris',
        'Photograph cleanup for documentation',
        'Schedule dumpster pickup on time',
        'Address any landscaping damage immediately',
        'Final walkthrough with homeowner',
        'Document cleanup completion',
        'Leave property in better condition than found'
      ],
      proTips: [
        'Magnetic sweep is boring but essential; one nail in a tire ruins your reputation',
        'Gutter cleaning prevents clogging issues that homeowner will blame on your installation',
        'Photo documentation of cleanup proves professionalism',
        'Going above and beyond on cleanup (planting new flowers, power washing, etc.) creates wow moments'
      ],
      commonMistakes: [
        'Skipping magnetic sweep; nails left behind create liability and bad reputation',
        'Not cleaning gutters; debris clogs and homeowner blames you',
        'Leaving dumpster too long; homeowner gets frustrated',
        'Not addressing landscaping damage; homeowner feels disrespected'
      ],
      nextNodes: ['ins_37_completion_packet'],
      prevNodes: ['ins_35_final_inspection'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '2-4 hours',
      difficulty: 'beginner'
    },

    // ============================================================================
    // PHASE 7: CLOSE-OUT & COLLECTION (4 nodes)
    // ============================================================================

    {
      id: 'ins_37_completion_packet',
      branch: 'insurance',
      phase: 'closeout',
      phaseLabel: 'Close-Out & Collection',
      phaseNumber: 7,
      title: 'Certificate of Completion',
      subtitle: 'Building the completion packet with photos, warranty, material specs, final invoice',
      icon: '🏆',
      content: `<div class="rda-content">
        <p>Installation is done. Cleanup is complete. Now you need to close out the job officially. This means building a completion packet for the homeowner. If their insurer asks for proof that the work is done, they can send it from there.</p>

        <p><strong>Completion Packet Contents:</strong> (1) Completion certificate from your company, (2) Before/after photos (roof during tear-off, completed roof), (3) Material specifications document (what was installed), (4) Manufacturer warranty information, (5) Your workmanship warranty, (6) Final invoice showing line items and total cost, (7) Proof of permits and code inspection (if applicable), (8) Homeowner sign-off on completion.</p>

        <p><strong>The Completion Certificate:</strong> A simple document: "[Company Name] certifies that roofing work at [address] has been completed on [date] per the signed work agreement. Work includes: [brief scope]. All work performed per applicable building code. Quality inspected and approved. Signed: [your name/title], [date]." Professional, factual, official.</p>

        <p><strong>Before/After Photos:</strong> Select 5-10 key photos: (1) House exterior before tear-off, (2) Tear-off in progress showing old material, (3) Deck exposed (showing inspection), (4) New underlayment/ice & water shield, (5) Field shingles installation, (6) Ridge cap complete, (7) Final completed roof (wide shot), (8) Final completed roof (detail shots), (9) Cleanup complete. Organize chronologically. These photos tell the story of the job.</p>

        <p><strong>Material Specifications:</strong> Document what was actually installed. "Roof covering: 18 bundles architectural asphalt shingles, Owens Corning Duration, Driftwood color. Underlayment: 400 sq ft synthetic, 30-pound. Ice & water shield: 800 sq ft, 36-inch width. Drip edge: 350 linear feet. Fasteners: #1 roofing nails, per manufacturer spec. Ridge cap: Owens Corning matching bundle." Be specific. This proves you installed what you promised.</p>

        <p><strong>Final Invoice Breakdown:</strong> Show line-item costs that match the signed agreement and any written change orders. Example: "Roof tear-off (1,800 sq ft): $3,600. New roof installation (1,800 sq ft): $7,200. Drip edge (350 LF): $525. Ice & water shield (800 sq ft): $200. Labor (8 days × $400): $3,200. Total: $14,725." This matches the signed agreement. If homeowner paid for upgrades, show those separately: "Ice & water shield perimeter (homeowner upgrade): $300."</p>

        <p><strong>Warranty Documents:**</strong> Include original manufacturer warranty for the shingles (you got this in the bundle or from supplier). Also include your workmanship warranty. "Installation warranty: as written in your signed agreement. Covers repair or replacement of any materials if installation defect is discovered."</p>

        <p><strong>Permits & Code Inspection:**</strong> Include copies of permit approval and final code inspection (if applicable). This documents compliance.</p>

        <p><strong>Homeowner Sign-Off:**</strong> A simple form: "I, [homeowner name], accept the roofing work as completed per the work agreement. Work completed on [date]. Homeowner signature: _________________ Date: _______"</p>
      </div>`,
      checklist: [
        'Prepare completion certificate from your company',
        'Organize before/after photos chronologically',
        'Document material specifications in detail',
        'Prepare final invoice with line-item breakdown',
        'Include manufacturer warranty documents',
        'Include your workmanship warranty',
        'Gather permit and code inspection copies',
        'Prepare homeowner sign-off form',
        'Package everything professionally',
        'Give the packet to the homeowner'
      ],
      proTips: [
        'Photo organization is powerful; chronological sequence tells the job story',
        'Material specs show quality; being specific builds confidence',
        'Warranty documentation shows you stand behind your work',
        `Professional presentation matters; this is homeowner's permanent record`
      ],
      commonMistakes: [
        'Incomplete documentation; you miss something homeowner or insurance asks for later',
        `Poor quality photos; they don't show the work well`,
        'No warranty information; homeowner feels unsupported',
        'Disorganized packet; looks unprofessional'
      ],
      nextNodes: ['ins_38_collecting_holdback'],
      prevNodes: ['ins_36_cleanup_professionalism'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '2-3 hours',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_38_collecting_holdback',
      branch: 'insurance',
      phase: 'closeout',
      phaseLabel: 'Close-Out & Collection',
      phaseNumber: 7,
      title: 'Collecting What the Agreement Says',
      subtitle: 'Your payment schedule is in the agreement. Insurance payments are between the homeowner and their insurer',
      icon: '💰',
      content: `<div class="rda-content">
        <p>The job is done and the packet is in the homeowner's hands. What they owe you, and when, is in the signed agreement.</p>

        <p><strong>If they are waiting on their insurer:</strong> "Your insurer decides what it pays and when, so I can't give you a date. Your payment schedule is in our agreement."</p>

        <p><strong>What you can give them:</strong> The final invoice, the completion photos and the completion certificate. They send their insurer whatever it asks for.</p>

        <p><strong>What you don't do:</strong> Tell them how much is coming, call the insurer to push for a payment, or ask for an insurance check to be signed over to you.</p>

        <p><strong>Kentucky insurance jobs:</strong> Nothing is due until the insurer's written coverage decision and the cancellation period have passed. Follow the agreement.</p>
      </div>`,
      checklist: [
        'Send the final invoice',
        'Give the homeowner the completion photos and certificate',
        'Check the payment schedule in the agreement',
        'Record each payment the day it comes in'
      ],
      proTips: [
        'Send the invoice the day the job is finished, while the new roof is fresh in their mind'
      ],
      commonMistakes: [
        'Promising when an insurance payment will arrive',
        'Calling the insurer about their check',
        'Quoting an amount that is not in the agreement'
      ],
      nextNodes: ['ins_39_final_payment_warranty'],
      prevNodes: ['ins_37_completion_packet'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '2-4 weeks',
      difficulty: 'beginner'
    },

    {
      id: 'ins_39_final_payment_warranty',
      branch: 'insurance',
      phase: 'closeout',
      phaseLabel: 'Close-Out & Collection',
      phaseNumber: 7,
      title: 'Final Payment & Warranty Delivery',
      subtitle: 'Collecting remaining balance, warranty registration, lien waiver, and professional closure',
      icon: '✔️',
      content: `<div class="rda-content">
        <p>You've completed the work. Now you're collecting final payment and delivering warranties. This is the administrative close-out.</p>

        <p><strong>Collecting Remaining Balance:**</strong> Collect the balance shown in the signed agreement and any written change orders. "Here's your final invoice. The balance is the one in our agreement. What's the easiest way for you to pay it?"</p>

        <p><strong>Payment Methods:</strong> Offer multiple options: check, credit card, bank transfer, cash. "You can mail a check, or I can pick it up. Whatever is most convenient for you." Make collection easy.</p>

        <p><strong>Lien Waiver:**</strong> In many states, contractors are required to provide a lien waiver—a document stating you've been paid and you're not claiming a lien against the property. Once homeowner pays in full, you provide this: "Lien waiver for [property address]: I hereby certify that I have been paid in full for all labor and materials provided for the roofing work at [address], and I waive any right to file a lien against the property. Signed: [your name/company], [date]." This protects homeowner and releases your claim on the property.</p>

        <p><strong>Warranty Registration:</strong> Some manufacturers require warranty registration for extended coverage. "Your shingles come with a 30-year warranty from the manufacturer. To maximize coverage, I'll register the warranty on your behalf. This requires your address and the shingle color/model—I have that. Warranty should be activated within 30 days."</p>

        <p><strong>Warranty Documentation Handoff:**</strong> (1) Original manufacturer warranty certificate, (2) Your company's workmanship warranty, (3) Care & maintenance guidelines (provided by manufacturer), (4) Emergency contact info (yours and manufacturer's), (5) Claim procedures if warranty work is needed. Package these professionally. "Here's your warranty packet. It includes the manufacturer warranty, our workmanship warranty, and contact information if you ever need warranty service. Keep this somewhere safe."</p>

        <p><strong>Final Invoice & Receipt:**</strong> Provide a final invoice showing all amounts paid. "Contract total: $12,000. Payments received: $12,000. Balance: $0. PAID IN FULL." This is your final record.</p>

        <p><strong>Professional Closure:**</strong> A final conversation: "Your roof project is complete, it's paid, and everything is documented. You have the written labor warranty for your package, the NBD Pledge, and the manufacturer's warranty on the materials. If anything comes up, give me a call. And please don't hesitate to refer us to neighbors or friends—we appreciate your business."</p>
      </div>`,
      checklist: [
        `Calculate homeowner's remaining balance`,
        'Present final invoice clearly',
        'Collect remaining payment',
        'Obtain signed lien waiver if required',
        'Register manufacturer warranty if applicable',
        'Prepare warranty documentation packet',
        'Provide emergency contact information',
        'Deliver all documentation to homeowner',
        'Final walkthrough if needed',
        'Document job closure in CRM'
      ],
      proTips: [
        `Lien waivers protect homeowner and show you're professional; always provide these`,
        'Warranty registration ensures homeowner gets extended coverage; do this proactively',
        'Final documentation packet is impressive; it shows you care about long-term satisfaction',
        'Professional closure conversation sets up referral request'
      ],
      commonMistakes: [
        'Not collecting remaining homeowner balance; you absorb the cost',
        'Not providing lien waiver; creates legal uncertainty',
        'Not registering warranty; homeowner loses extended coverage',
        'Not delivering warranty documentation; homeowner feels abandoned'
      ],
      nextNodes: ['ins_40_asking_referral'],
      prevNodes: ['ins_38_collecting_holdback'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '1-2 hours',
      difficulty: 'beginner'
    },

    {
      id: 'ins_40_asking_referral',
      branch: 'insurance',
      phase: 'closeout',
      phaseLabel: 'Close-Out & Collection',
      phaseNumber: 7,
      title: 'The Handoff',
      subtitle: 'Warranty delivery, maintenance tips, and setting up for referrals',
      icon: '🤝',
      content: `<div class="rda-content">
        <p>The work is done, payment is collected, but your relationship with the homeowner doesn't have to end. A graceful handoff sets up future referrals and positions you for repeat business.</p>

        <p><strong>Maintenance Tips Document:**</strong> Provide a simple maintenance guide. "Your new roof requires minimal maintenance. Here are recommendations: (1) Inspect roof annually after major storms, (2) Clear gutters twice per year, (3) Trim overhanging branches to prevent debris, (4) Do not pressure wash—can damage shingles, (5) Contact us if you notice any missing shingles or damage." This positions you as helpful and forward-thinking.</p>

        <p><strong>Seasonal Inspection Offer:**</strong> "I'd like to check on your roof annually after storm season—just to make sure everything is holding up well. No cost, just a quick inspection to catch any issues early. Sound good?" This stays in touch and catches problems before they become big.</p>

        <p><strong>Emergency Contact:**</strong> Make sure homeowner has your contact info and knows how to reach you. "If anything comes up—a leak, missing shingle, or any concern—just call. I'm here for you. Here's my cell number." Accessible support builds loyalty.</p>

        <p><strong>The Referral Ask:**</strong> This is the moment. You've delivered quality work, the homeowner is satisfied. Now ask for the referral. "I really appreciate the opportunity to work on your home. If you know neighbors or friends who need roofing work, I'd love to help them too. Feel free to give them my contact info or have them reach out directly. I take great care of all my customers." This is direct and respectful. Not pushy—just clear about what you'd like.</p>

        <p><strong>Referral Program Option:**</strong> Some contractors offer referral incentives. "If you refer someone who becomes a customer, I'll give you $100 off any future service or donate $100 to your favorite charity. Referrals are the best form of compliment I can get." This incentivizes referrals while staying professional.</p>

        <p><strong>Google Review Request:**</strong> "I'd also appreciate an honest review on Google. It helps other homeowners find us and decide if we're the right fit. Here's the link—takes just a minute. Whatever you say, I appreciate your business." Make it easy with a direct link. Most satisfied customers will leave a review if you ask.</p>

        <p><strong>Final Moment:**</strong> The handoff is your last face-to-face moment with the homeowner. Make it count. "Thank you for trusting us with your home. We take pride in our work and our relationships with customers. You're not just a job to us—you're part of our network. Stay safe and enjoy your new roof."</p>
      </div>`,
      checklist: [
        'Provide maintenance tips document',
        'Offer seasonal inspection service',
        'Confirm homeowner has your emergency contact',
        'Make the referral ask directly and respectfully',
        'Explain referral program if you have one',
        'Request Google review with direct link',
        'Leave professional impression at final moment',
        'Note homeowner in CRM for follow-up contact'
      ],
      proTips: [
        'Referral request is most effective right after delivery when satisfaction is high',
        'Simple, respectful ask works better than pushy sales pitch',
        'Google reviews are powerful; ask for them and most satisfied customers will comply',
        'Annual check-in maintains relationship and positions you for future work'
      ],
      commonMistakes: [
        'Not asking for referral; you leave money on the table',
        'Asking for referral too early (before trust is built) or too late (after homeowner has moved on)',
        'Not making it easy for homeowners to refer; give them language and links',
        'Not following up; referral relationships need maintenance'
      ],
      nextNodes: ['ins_41_asking_referral_strategy'],
      prevNodes: ['ins_39_final_payment_warranty'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '30-45 min',
      difficulty: 'beginner'
    },

    // ============================================================================
    // PHASE 8: POST-JOB GROWTH (4 nodes)
    // ============================================================================

    {
      id: 'ins_41_asking_referral_strategy',
      branch: 'insurance',
      phase: 'growth',
      phaseLabel: 'Post-Job Growth',
      phaseNumber: 8,
      title: 'Asking for the Referral',
      subtitle: 'Timing, approach, and the "neighbor strategy" for systematic referrals',
      icon: '📱',
      content: `<div class="rda-content">
        <p>The referral is your most valuable lead source. Insurance jobs create cascading referrals—one neighbor sees the work, tells another, who tells another. You need a system for capturing these.</p>

        <p><strong>Timing the Ask:**</strong> The best time to ask for referral is right after delivery, while satisfaction is highest. Not during the job (they're stressed), not a week later (they've moved on). During final walkthrough or completion conversation: "I'm really glad with how this turned out. I'd love to help your neighbors too. Know anyone who needs roofing work?" This is while you're in the conversation and momentum is high.</p>

        <p><strong>The Neighbor Strategy (Most Powerful):</strong> "I've been working in this neighborhood and have done 3-4 roofs on your street. If you notice neighbors discussing roof damage or repairs, would you mind mentioning my name? Or, if you're comfortable, I can stop by a couple of houses and offer a free inspection—no pressure. I've already helped some of your neighbors and they're happy with the work." This leverages proximity and social proof. Most homeowners will grant permission for you to knock nearby.</p>

        <p><strong>Direct Referral Ask:**</strong> "Do you have any neighbors or friends you think I should talk to about roofing? I'm doing great work in this area and I'd like to help more people. Here's my card—feel free to give my info to anyone you think could benefit." Direct and clear.</p>

        <p><strong>Incentive-Based Referral:**</strong> "For every referral that becomes a customer, I'll send you a $50 Amazon gift card. Just have them mention your name when they call, and once they sign with me, you get the gift card." This incentivizes referrals without feeling cheap. Most contractors do some version of this.</p>

        <p><strong>The "Cooling Off" Follow-Up:**</strong> Don't rely on single ask. Put homeowner in your CRM for follow-up. 3-6 months later: "Hi [name], I was in your neighborhood last week doing another roof and thought of you. Everything holding up well? Just checking in. Also, if you've had a chance to chat with neighbors, I'd appreciate any referrals you think would be a good fit." Stay top of mind.</p>

        <p><strong>Making Referral Easy:**</strong> Provide homeowner with language and tools. "Here's what you can say to your neighbors: '[Name] just did our roof and did a great job. If you need work, here's his number: [number].' Feel free to text that to anyone you think needs help." Make it word-for-word easy.</p>

        <p><strong>Systematic Territory Building:**</strong> In a neighborhood with 5 completed jobs, you have 5 referral sources. That's powerful. "I'm focusing on [neighborhood] because I've built relationships there and homeowners are happy with my work. Those happy customers often refer neighbors. It's how I build my business."</p>
      </div>`,
      checklist: [
        'Ask for referral during final walkthrough or completion',
        'Explain neighbor strategy clearly',
        'Provide homeowner with referral language/script',
        'If offering incentive, explain program clearly',
        'Get permission to approach nearby neighbors',
        'Add homeowner to CRM for follow-up',
        'Create system for tracking referrals',
        'Follow up in 3-6 months with "checking in" message',
        'Reward referrals (thank you note, gift, discount on future service)'
      ],
      proTips: [
        'Neighbor strategy compounds—one house in a neighborhood becomes 3-5 houses as referrals build',
        'Most homeowners are happy to refer if asked directly',
        'Incentive programs work; people respond to clear rewards',
        `Follow-up is key; don't do single ask and forget`
      ],
      commonMistakes: [
        'Not asking at all; you leave money on the table',
        'Asking too late; homeowner has moved on mentally',
        'Making referral too complicated; simplify the ask',
        `Not tracking referrals; you don't know which sources work`
      ],
      nextNodes: ['ins_42_review_request'],
      prevNodes: ['ins_40_asking_referral'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '15-30 min',
      difficulty: 'beginner'
    },

    {
      id: 'ins_42_review_request',
      branch: 'insurance',
      phase: 'growth',
      phaseLabel: 'Post-Job Growth',
      phaseNumber: 8,
      title: 'Review Request',
      subtitle: 'Timing the Google review ask, making it easy, and responding professionally',
      icon: '⭐',
      content: `<div class="rda-content">
        <p>Google reviews are the modern referral source. Potential customers check reviews before calling. You need to systematically ask for reviews from satisfied customers.</p>

        <p><strong>Timing the Ask:**</strong> Similar to referrals: ask during or right after completion when satisfaction is highest. "Before I leave, I'd love an honest review on Google. It takes just a minute and really helps other homeowners find us. Here's the link—super easy." Ask once, make it easy, move on.</p>

        <p><strong>Making It Ridiculously Easy:**</strong> Don't say "search for us on Google and leave a review." Instead, provide a direct link. "Here's the link to our review page: [link]. Just click, write a sentence or two about your experience, and submit. That's it." Text them the link. Email them the link. Some contractors put it on a card. Whatever makes it easiest.</p>

        <p><strong>What to Ask For:**</strong> "I'd love an honest review of your experience. What did we do well? What could we improve? Honesty is appreciated—it helps us get better." This invites authentic feedback, not just 5-star worship. Honest positive reviews are more credible than all 5-stars.</p>

        <p><strong>The Ask Itself:**</strong> "Google reviews mean a lot to us and help other homeowners decide if we're the right fit. Would you be willing to leave us a review? Takes about a minute. Here's the link." Direct, simple, respectful.</p>

        <p><strong>Response Strategy:**</strong> (1) Monitor your reviews regularly. (2) When you get a 5-star review, thank them: "Thank you for the review! We appreciate your business." (3) When you get a critical review, respond professionally: "We appreciate your feedback. This isn't our standard and we'd like to make it right. Can you reach out so we can discuss?" Show that you take feedback seriously. (4) Never argue with a reviewer. Respond with grace and offer to resolve.</p>

        <p><strong>Review Targets:**</strong> Aim for 1 review per job. That might be ambitious, but it's the goal. 10 reviews is 10 jobs. 30 reviews is 30 jobs of positive proof. Reviews compound over time and become a major marketing asset.</p>

        <p><strong>What Good Reviews Say:**</strong> "Professional crew, high quality, on time, clean." "[Contractor name] explained the work and the price clearly. Honest." "Would recommend without hesitation." These are gold because they address what potential customers care about: professionalism, process, recommendation.</p>

        <p><strong>Follow-Up for Non-Reviews:**</strong> If you don't get a review right away, follow up once: "Hi [name], just checking—were you able to leave that review? Happy to help if you had any questions." But don't be pushy. If someone doesn't want to review, respect that.</p>
      </div>`,
      checklist: [
        'Ask for review at completion/walkthrough',
        'Provide direct link (not generic "Google us")',
        'Keep link in email signature and cards',
        'Send follow-up email with link if not asked verbally',
        'Monitor reviews regularly',
        'Thank positive reviews professionally',
        'Respond to critical reviews with grace and offer to resolve',
        'Track review count as KPI',
        'Aim for 1 review per job',
        'Never argue with reviewer'
      ],
      proTips: [
        'Direct link increases review rate 5-10x over generic ask',
        'Most satisfied customers will review if you ask directly and make it easy',
        'Professional response to critical reviews shows character; many potential customers appreciate this',
        `Reviews are your best marketing; they're authentic and trustworthy`
      ],
      commonMistakes: [
        'Not asking for reviews; you miss easy credibility building',
        'Asking but not making it easy; generic "Google us" gets ignored',
        'Arguing with negative reviewers; this makes you look bad',
        'Not monitoring reviews; you miss opportunities to respond'
      ],
      nextNodes: ['ins_43_repeat_customer_pipeline'],
      prevNodes: ['ins_41_asking_referral_strategy'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '15-30 min',
      difficulty: 'beginner'
    },

    {
      id: 'ins_43_repeat_customer_pipeline',
      branch: 'insurance',
      phase: 'growth',
      phaseLabel: 'Post-Job Growth',
      phaseNumber: 8,
      title: 'Repeat Customer Pipeline',
      subtitle: 'Adding to CRM for annual check-ins, storm season outreach, and maintenance programs',
      icon: '🔄',
      content: `<div class="rda-content">
        <p>The homeowner you just completed a roof for is your best future customer. They trust you, they know your quality, and they might need future work. Build a system for staying in touch and capturing repeat business.</p>

        <p><strong>CRM Setup:**</strong> Add every completed customer to your CRM with key info: name, address, phone, email, completion date, roof type, materials, special notes. "John Smith, 123 Main Street, completed full roof 7/15/2024, Owens Corning architectural, customer satisfied, has referral leads." This becomes your customer database.</p>

        <p><strong>Annual Check-In:**</strong> Every year on the anniversary of their roof completion, reach out. "Hi [name], it's been a year since we finished your roof. Just checking in—everything holding up well? Any concerns or questions? I'd love to do a free inspection if you want peace of mind." This stays top-of-mind and catches issues early.</p>

        <p><strong>Storm Season Re-Contact:**</strong> When major storms hit, reach out to your database. "A big storm came through the area last night. I wanted to check if you got hit at all and offer a free inspection. Better to check now than wait for problems to show up." This positions you as helpful and proactive. Some will have damage and hire you; all will appreciate the concern.</p>

        <p><strong>Maintenance Programs:**</strong> Some contractors offer maintenance plans: annual gutter cleaning, inspections, small repairs. "We offer a maintenance program: $200/year includes annual roof inspection, gutter cleaning, and 10% discount on repairs. Keeps your roof in top shape. Interested?" This creates recurring revenue and ongoing customer contact.</p>

        <p><strong>New Roof Estimate Calls:**</strong> When homeowners ask about new roofs or repairs (not just insurance), you already have their trust. Conversion rate is much higher than cold calls. This is your gold mine.</p>

        <p><strong>Lifetime Customer Value:**</strong> Think long-term. One roof job today could lead to: gutters next year, maintenance program, fascia repair, new roof in 15 years, referrals. The lifetime value of a satisfied customer is significant.</p>

        <p><strong>Segmentation:**</strong> In your CRM, segment customers: (1) Recent customers (0-2 years): reach out for maintenance/upgrades, (2) Medium customers (2-5 years): annual check-ins, (3) Long-term customers (5+ years): they're soon due for re-roofing, maintenance programs, (4) Referral customers: top tier, highest value.</p>

        <p><strong>Communication Cadence:**</strong> Don't overwhelm them, but stay in touch. Suggested: annual check-in on roof anniversary, storm-triggered outreach if applicable, seasonal maintenance reminders (gutters in fall), occasional newsletter or update. 2-4 contacts per year is right.</p>
      </div>`,
      checklist: [
        'Set up CRM system with customer database',
        'Input all completed customers with key information',
        'Schedule annual check-in reminder for each customer',
        'Create storm season outreach template',
        'Develop maintenance program offering (if applicable)',
        'Set up segmentation by customer age/value',
        'Create communication cadence plan',
        'Automate reminders for outreach (or calendar)',
        'Track repeat customer conversion rate',
        'Use data to optimize outreach strategy'
      ],
      proTips: [
        'Repeat customers are 5-10x easier to sell to than cold prospects; invest in retention',
        'Annual check-ins cost almost nothing but show care and maintain relationship',
        'Storm-triggered outreach is timely and helpful; customers appreciate proactive concern',
        'Maintenance programs create recurring revenue and customer touchpoints'
      ],
      commonMistakes: [
        'Not systematizing repeat customer outreach; you rely on memory',
        'Not staying in touch; customer forgets you and calls competitor when they need work',
        'Over-communicating or being pushy; you annoy customers',
        `Not tracking repeat customer success; you don't know if the system works`
      ],
      nextNodes: ['ins_44_building_business'],
      prevNodes: ['ins_42_review_request'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: '1-2 hours setup, ongoing management',
      difficulty: 'intermediate'
    },

    {
      id: 'ins_44_building_business',
      branch: 'insurance',
      phase: 'growth',
      phaseLabel: 'Post-Job Growth',
      phaseNumber: 8,
      title: 'Building the Business',
      subtitle: 'Leveraging completed jobs for marketing, portfolio, case studies, and growth',
      icon: '📈',
      content: `<div class="rda-content">
        <p>Each completed job is a marketing asset. Professional contractors turn their work into portfolio, case studies, marketing content, and business growth. Don't let your work sit behind closed doors—leverage it.</p>

        <p><strong>Yard Signs & Curb Appeal:**</strong> Get permission from homeowner to put a yard sign while the work is fresh. "Would you be okay with a 'Real Deal Roofing' yard sign in your front yard for a week or two? Helps us generate leads and I'll come take it down." Most homeowners say yes. The sign is free marketing to every neighbor who drives by.</p>

        <p><strong>Before/After Portfolio:**</strong> Create a before/after portfolio on your website showing completed work. "See our recent projects." Include 3-5 before/after photos per project, address, completion date, testimonial if available. This is your visual proof of quality. Professional portfolio converts more than promises.</p>

        <p><strong>Case Study Development:**</strong> For significant or interesting jobs, write a brief case study. "Hail damaged a 10-year-old roof. We documented it, wrote the estimate and replaced the roof in two days." Case studies tell your story better than generic descriptions.</p>

        <p><strong>Testimonial Requests:**</strong> Ask satisfied customers for written testimonials. "Would you be willing to write a brief review of your experience? Something like: 'What was the biggest challenge and how did we solve it? Would you recommend us?' We use these on our website and marketing." Most will comply and it's more powerful than a Google review.</p>

        <p><strong>Social Media Content:**</strong> Share before/after photos on Facebook/Instagram. "Hail damage roof replacement in [neighborhood]. Customer satisfied! If you need roof repair or replacement, DM us." Keep it professional but present your work. Social media content doesn't need to be fancy—real work is more authentic than stock photos.</p>

        <p><strong>Video Content:**</strong> Consider short videos: roof inspection walkthrough, installation process, homeowner testimonial. Videos humanize your business and show actual work (not just sales pitch). "Here's a time-lapse of our roof replacement process." People engage with video more than photos.</p>

        <p><strong>Local Marketing Leverage:**</strong> Completed jobs in a neighborhood are your local proof. "I've completed 6 roofs in [neighborhood] in the last year. Ask your neighbors—they'll tell you about our quality." This builds reputation in territory and generates referrals.</p>

        <p><strong>Growth Metrics:**</strong> Track: (1) Referral percentage (% of jobs from referrals), (2) Review rate (reviews per job), (3) Repeat customer rate (% of customers who do repeat business), (4) Average job value (growing over time as skills improve), (5) Crew efficiency (time per square foot improving), (6) Profit margin (improving with experience). These metrics show your business growth.</p>
      </div>`,
      checklist: [
        'Get permission for yard signs',
        'Photograph before/after professionally',
        'Create website portfolio section',
        'Write 1-2 case studies per quarter',
        'Request testimonials from satisfied customers',
        'Share content on social media monthly',
        'Develop video content strategy',
        'Track referral source data',
        'Monitor and improve conversion metrics',
        'Build reputation in key territories'
      ],
      proTips: [
        'Yard signs are free marketing; permission is easy to ask and most say yes',
        'Before/after photos are your strongest marketing tool; invest in professional photography',
        'Case studies show not just the work but your process and problem-solving',
        'Referrals compound as reputation grows; each job creates 2-3 referral leads on average'
      ],
      commonMistakes: [
        'Not documenting work; you complete jobs but leave no marketing record',
        `Not asking for testimonials or reviews; these are goldmines you're leaving on table`,
        `Not leveraging social media; it's free and authentic marketing`,
        'Not building local reputation; you treat each job as isolated instead of territory building'
      ],
      nextNodes: [],
      prevNodes: ['ins_43_repeat_customer_pipeline'],
      isFork: false,
      forkLabel: '',
      forkOptions: [],
      estimatedTime: 'ongoing',
      difficulty: 'intermediate'
    }
  ];
})();
