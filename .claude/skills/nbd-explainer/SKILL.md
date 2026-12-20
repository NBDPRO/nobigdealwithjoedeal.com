---
name: nbd-explainer
description: Make a 9:16 homeowner-education explainer short (Reels, Shorts, TikTok) for No Big Deal Home Solutions with explainroo, in NBD's locked brand look and inside Ohio UPPA and Kentucky KRS 367.628 rules. Use when Joe asks for an NBD explainer, a roofing/siding/gutter education video, a short or reel on a home-exterior topic, or "run the nbd-explainer skill on <topic>".
---

# NBD explainer shorts (explainroo)

One episode = one homeowner-education idea, 110 to 130 words, a 9:16 MP4 with
a local voice, word-timed motion graphics in the NBD look, and a soft music
bed. Service area: Greater Cincinnati, SW Ohio and Northern Kentucky.

Files in this skill:

- `brand/nbd-look.json`: the explainroo look (off-white sheet, navy ink,
  orange accent, Bebas Neue display, Montserrat body).
- `brand/nbd-kit.js`: scene helpers (`stage`, `hook`, `beat`, `chip`,
  `shingles` diagram, `closing` CTA card). Palette constants live in `NBD`.
- `compliance-check.mjs`: the brand and compliance gate. A FAIL stops the
  episode.
- `examples/seal-strips/`: the first episode (seal strips and wind creases),
  a working template for `script.md`, `scenes.js` and `video.json`, with the
  job photos it uses listed in `photos.md`.
- `examples/ice-water-shield/`: the second episode (ice dams and ice and water
  shield), built on the `eave` cross-section.

Run explainroo as `npx --yes explainroo …` (no global install).

## HARD COMPLIANCE RULES (every episode, no exceptions)

These apply to the narration, every word on screen, captions, the title,
the cover and the post text.

1. **Homeowner education and contractor inspection voice ONLY.** Strict Ohio
   UPPA (R.C. 3951.01(B), 3951.02) and Kentucky KRS 367.628 (2026 SB 153).
   - Never claim to handle, negotiate or manage an insurance claim.
   - Never advertise meeting the adjuster or adjuster meetings.
   - No assignment of benefits (AOB), no deductible waivers, no rebates,
     no "we'll cover your deductible" in any form.
   - No outcome promises: nothing about getting a claim approved, paid,
     covered, a free roof, or a guaranteed result.
   - Insurance may only come up as general homeowner education ("your policy
     is between you and your insurer"). When in doubt, leave insurance out.
2. **Never use the word "matching"** (or match, mismatch). Frame every
   repair-or-replace decision around **shingle compatibility, availability
   and repairability**.
3. **Never use "Licensed" or "Licensed & Insured".**
4. **Never mention Yelp.**
5. **Never show or say prices, costs, margins or warranty durations.** No
   dollar figures, no "per square", no "free", no "lifetime", no "X-year
   warranty".
6. **CTA, always:** `nobigdealwithjoedeal.com/inspect` (phone:
   859-420-7382), both in the script and on the closing card.
7. Inspection and repair language stays honest: say what an inspection looks
   for and what usually happens, never that a fix is easy or certain.

`compliance-check.mjs` catches the common slips, but it is a backstop. Read
the script and every on-screen string against these rules yourself before
the voice step and again before the final render.

## Steps

### 0. Environment (once per machine)

1. `npx --yes explainroo docs` and read it.
2. `npx --yes explainroo doctor` must show Node.js v20.11+, ffmpeg and Chrome
   or Chromium as `ready`.
3. Install only what is missing. `npx --yes explainroo doctor --fetch` gets
   the local Kokoro voice runtime, the voice model and the Whisper
   speech-check model into explainroo's own cache (user level, about 860 MB).
   For Chrome, `npx playwright install chromium-headless-shell` (user level)
   or set `EXPLAINROO_CHROME`. In a cloud session, run explainroo with
   `NODE_USE_ENV_PROXY=1`, because Node's own downloader skips the proxy
   without it. Where Playwright's browser download is switched off, get
   Chrome with `npx @puppeteer/browsers install chrome-headless-shell@stable
   --path ~/.cache/cft` (user level, from Google's Chrome for Testing) and
   point `EXPLAINROO_CHROME` at it. **Ask Joe before any sudo, apt, winget,
   brew or other system-level install.**
4. If a download is refused by the network (a cloud session can block
   huggingface.co or the Chrome download host), stop and tell Joe which host
   and which part. Do not try other hosts. Render on his own PC instead.

### 1. Create the project

Work outside the repo so renders are never committed (in a cloud session:
`/mnt/project-files/nbd-explainer/videos/<slug>`). Then:

```bash
npx --yes explainroo init <dir>/<slug> --format vertical-short --size reels --title "<Title>"
cd <dir>/<slug>
rm format.js format.md
cp <repo>/.claude/skills/nbd-explainer/brand/nbd-kit.js .
cp <repo>/.claude/skills/nbd-explainer/brand/nbd-look.json assets/
mkdir -p assets/fonts
cp <repo>/docs/assets/fonts/bebas-neue-400-latin.woff2 <repo>/docs/assets/fonts/montserrat-400-latin.woff2 assets/fonts/
cp <repo>/.claude/skills/nbd-explainer/examples/seal-strips/video.json .
```

Then edit `video.json`: `title`, and the `heard` entry stays as is. Keep
`"theme": "assets/nbd-look.json"`, `"size": "reels"` (9:16),
`"captions": false`, `"sfx": true`, `"watermark": false` and the `brand` and
`fonts` blocks. The kit draws the captions itself: call `captions(s)` last in
every scene (big Bebas Neue words, navy with a white outline, keywords and the
spoken word in orange; a URL or phone number in Montserrat, lower case).
Never use `"captions": "bold"`: explainroo draws bold captions in Inter with
yellow keywords, off brand. If you ever need explainroo's own captions, use
`"captions": true`; the look's `caption` block colors them white, navy and
orange.

### 2. Script (`script.md`)

- **110 to 130 words** (count shown words; the URL and phone each count as
  one). Check with `npx --yes explainroo voice . --estimate` too.
- **One clear homeowner-education idea per sentence.** Short sentences, 6 to
  14 words, everyday words, a technical word explained the first time.
- **Contractor voice only:** an owner who inspects roofs explaining what he
  sees. First line is the hook (stakes or the question), no greeting.
- Scenes: `hook {lead=0}` → 3 or 4 teaching scenes → a mid-video turn
  ("Here's the part that matters.") → `cta {hold=1.5}`.
- A `[#marker]` before every picture change, at most 2 seconds apart.
- `*stars*` on one or two keywords per sentence (orange in on-screen text).
- Say the URL and phone with `{shown|spoken}`:
  `{nobigdealwithjoedeal.com/inspect|no big deal with joe deal dot com slash inspect}`
  and `{859-420-7382|eight five nine, four two zero, seven three eight two}`.
- No dashes between phrases, no filler ("just", "really", "simply").

Run `node <repo>/.claude/skills/nbd-explainer/compliance-check.mjs .` now.
Fix every FAIL before you make the voice.

### 3. Voice first, with word timestamps

`npx --yes explainroo voice .` makes the narration with **Kokoro, free and
local** (voice `am_michael`, set in `video.json`), and Whisper writes a
timestamp for every word. No key, no account, nothing leaves the machine.
Fix any word the speech check could not confirm with `{shown|spoken}` and run
it again. A short common word it mishears (it heard "melts snow"
as "melts no") needs the sentence reworded. A homophone it nearly matches
("eave" as "eve", "ceiling" as "sealing") goes in `video.json` under `heard`. `npx --yes explainroo words .` lists each word's time for cueing.
A paid voice (ElevenLabs, Cartesia) needs Joe's yes first, because it costs
money and sends the script out.

### 4. Visuals (`scenes.js`)

Code-rendered 9:16 motion graphics, one function per scene, every element
timed to a spoken word or `[#marker]`. Build from `nbd-kit.js`:

- `stage(s)` first in every scene: flat off-white `#f5f3ef` with a faint
  drafting grid.
- `hook(s, 'Title with *keyword*')`: Bebas Neue, navy, orange keyword, with a
  navy kicker pill above it, there on frame 0 (it is the cover).
- `roof(s, { w, y, state })`: the detailed roof close-up (four courses in a
  slight perspective, granule texture, keyways and course shadows). `state()`
  drives one tab from 0 to 1: `xray` (seal strips show through), `seal`,
  `lift` (glue strings stretch and snap), `wind` (the tab flutters, wind
  streaks run across), `fold`, `crease`, `crack`, `water` (drops run through).
  Use `s.p('#marker', dur)` for each. `roofTabY(w, y)` gives the tab's y for a
  camera punch, and `magnifier(s, { x, y, r, state })` shows the same roof in
  a lens for "up close" moments. `shingles` is the old flat diagram, kept for
  simple frames. Draw new pictures the same way: real detail and motion in
  navy on off-white, orange only for the one thing the sentence is about.
- `beat(s, icon, label)` and `chip(s, text)` (`accent: true` for the orange
  one) for one fact per cue; `closing(s, title, lines)` for the CTA: a navy
  house, a Bebas Neue title and one chip per line. A line `{ text, at, mark }`
  draws an orange underline under its chip at `mark`.
- **Never use `s.short.hook`, `s.short.sticker` or `s.short.payoff`.**
  explainroo draws them in Inter with fixed blue, yellow and red colors. The
  kit's `hook`, `chip` and `closing` replace them.
- Keep the picture changing at least every 2 seconds: a new element on a cue,
  or `s.short.punch` in `s.camera([...])` (zoom 1.03 to 1.15). A punch also
  recenters the frame on its point, so aim it at the thing that matters or at
  `s.cy`, never at an edge. Don't zoom while the URL shows, because it is
  nearly as wide as the frame: use `mark`.
- Fill the content area: the main picture about 80 to 90% of `s.safe.w` wide,
  captions at the bottom, one chip or icon row between them.
- `eave(s, { w, y, state })`: a side view of the roof edge (deck, shingle
  courses, overhang, gutter, wall and warm attic). `state()` drives `heat`,
  `snow`, `run` (melt), `freeze` (ice dam and icicles), `pool`, `back` (water
  creeping up under the shingles), `leak` (drops into the attic), `shield`
  (the orange membrane along the deck) and `seal` (nails ringed by it). It
  returns `cold` and `warm` anchors for labels. Use it for ice dams, ice and
  water shield, drip edge, ventilation and other edge topics.
- `photo(s, src, { y, w, at, out, label, overlap })`: a real job photo from
  `assets/photos/` in a white card with a navy rule and a slow push-in, with a
  label chip under it. Show one where the script names a real place or a real
  failure, for a beat or two, then go back to the diagram.

### Real job photos

1. Start with the site's published project photos in
   `docs/assets/images/projects/` (`docs/assets/data/projects.json` describes
   each one in its `alt`): they are Joe's own jobs, already EXIF-stripped and
   cleared for public pages. Drive originals are often 5 to 11 MB, too large to
   bring in through the Drive connector in a cloud session.
2. Look at every photo before you use it. Leave out any with a face, house
   number, street sign, plate, customer name, or another company's brand name
   or logo (printed underlayment counts). A neighbor's house in an aerial
   counts too.
3. Copy them into the episode's `assets/photos/` with a plain name, list them
   in a `photos.md` beside the scenes (see the examples), and say in the report
   which three you used and where they came from. Nothing posts before
   Lincoln's check.
- Style: clean editorial motion graphics. Flat fills, thin rules, no
  gradients, no photos, no stock art, no emoji.
- **Locked palette only:** navy `#1a3057` (dark `#12223d`), orange
  `#bd5728`, off-white `#f5f3ef`, white `#ffffff`, grey `#4c4c4d`, rule
  `#dfe2e7`. Never `#e8720c` or `#f08030` (retired oranges). Named colors
  `blue`, `orange`, `ink`, `gray` map to the palette through the look.
- Words stay inside `s.safe`; text at least 48 px.

### 5. Music bed

`"music": { "style": "calm", "volume": 0.3 }` in `video.json`: explainroo's
own free music, ducked under the voice. `"sfx": true` (pops and whooshes on each cue). Only use another
music file if Joe owns the rights, and put its credit in the post text.

### 6. Visual check before the final render

1. `node <repo>/.claude/skills/nbd-explainer/compliance-check.mjs .`: must
   pass.
2. `npx --yes explainroo check .`: fix every error and warning.
3. `npx --yes explainroo sheet . --large` makes the contact sheet
   (`out/sheet.jpg`), and `npx --yes explainroo still . hook@0` the cover.
   Open both and look like a viewer. Reject and fix:
   - clipped or cut-off text, text under the captions or off `s.safe`;
   - any off-brand color, wrong font (Bebas Neue display, Montserrat body);
   - a visual that appears before or after its word (mistimed), or more than
     2 seconds with no change;
   - anything that breaks a HARD COMPLIANCE RULE.
4. Re-run the sheet after every fix.

### 7. Render and verify

`npx --yes explainroo render .` writes the final 9:16 MP4 in `out/`, with
subtitles and a cover. Then `npx --yes explainroo verify .` must end in
"passed". Copy the MP4 and `out/sheet.jpg` to
`/mnt/project-files/nbd-explainer/` (cloud) or Joe's NBD video folder.

### 8. Report to Joe

The MP4 path, the contact sheet, the length, what `verify` said, and
anything you could not check. Never post or upload a video
(`publish`, `share`, Metricool, social) without Joe's yes on that exact post.
