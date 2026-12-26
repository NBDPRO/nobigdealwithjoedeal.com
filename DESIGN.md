# DESIGN.md — how NBD looks, for anyone (or any AI) building UI here

Read this before touching a page or screen. It describes the design system
**as the code actually has it** (extracted 2026-10-01, with file paths), and
the rules CI enforces. If this file and the code disagree, the code and its
tests win. Fix this file in the same PR.

There are **three visual systems**. Find out which one you're in before you
pick a color.

| Surface | Where | Look |
|---|---|---|
| Marketing site | `docs/*.html` (not `docs/pro/`) | Navy and orange, Bebas Neue display with Montserrat body, light pages with navy chrome |
| NBD Pro, customer-facing | `docs/pro/portal.html`, `estimate-view.html`, documents and PDFs | Warm paper (`nbd-brand.css`), Barlow Condensed with Barlow, **not theme-aware** |
| NBD Pro, rep dashboard | `docs/pro/dashboard.html`, `customer.html`, other app views | Themeable (`theme-system.css`, about 60 `[data-theme]` palettes); default `nbd-original` is dark navy |

`/sites/**` and `/tools/**` are a separate B2B system (orange `#C8541A`).
Leave them alone unless the task is about them.

## Color

**The brand orange is `#BD5728`.** Hover and deep: `#A14A22`. Light:
`#DD875F`.
- These were re-measured from the logo in 2026-09.
- `#E8720C` and `#F08030` are the old oranges. Never reintroduce them.
- `tests/marketing-polish-contract.test.js` pins this.

### Marketing site

There's **no shared token file**. Each page declares its own `:root`. Copy the
homepage block (`docs/index.html` ~38–51) exactly:

| Token | Value | Use |
|---|---|---|
| `--navy` | `#1a3057` | Brand navy |
| `--navy-dark` | `#12223d` | Nav, hero, body text on light |
| `--navy-mid` / `--navy-light` | `#1a3260` / `#243f7a` | Gradients, hovers |
| `--orange` / `--orange-dark` / `--orange-light` | `#bd5728` / `#a14a22` / `#dd875f` | CTAs, accents |
| `--off-white` | `#f5f3ef` | Section backgrounds |
| `--gray` | `#5d6673` | Muted text. Never `#6b7280` (the contract test fails) |
| `--light-gray` | `#e8e5e0` | Lines, cards |

### NBD Pro, customer-facing

From `docs/pro/css/nbd-brand.css`, scoped to `.nbd-brand` and
`[data-nbd-brand="true"]`:

- `--nbd-bg #faf8f5`, `--nbd-bg-elevated #fff`, `--nbd-ink #1a1612`,
  `--nbd-ink-muted #6b6357`, `--nbd-orange #BD5728` ("never change"),
  `--nbd-orange-deep #A14A22`.
- Status: success `#16a34a`, warn `#d97706`, danger `#dc2626`, info
  `#2563eb`. Each has a `-soft` variant at 10% opacity.
- `tests/visual/brand-tokens.spec.js` requires:
  - the portal and estimate view load `nbd-brand.css`;
  - they carry `data-nbd-brand="true"` and `class="nbd-brand"`;
  - the body renders `#faf8f5` on `#1a1612` in Barlow.

### Rep dashboard

Use the **short theme tokens**, never literals, so every theme works:
- `--orange` (accent), `--bg`;
- surfaces `--s`, `--s2`, `--s3`;
- `--br` (border), `--t` (text), `--m` (muted);
- `--green`, `--red`, `--gold`, `--blue`.

Some themes are light (paper, ghost, lofi, typewriter, ink). Test a new
screen in `nbd-original` **and** one light theme. `tests/theme-contrast.test.js`
and `crm-theme-contract.test.js` guard this.

## Type

- **Marketing:** fonts are self-hosted (`docs/assets/css/nbd-fonts.css`).
  - Display: **Bebas Neue**.
  - Body: **Montserrat**.
  - Accent: Dancing Script, sparingly.
  - Section titles: Bebas `clamp(2rem, 3.5vw, 3rem)`, letter-spacing `.03em`.
  - Buttons and labels: 700–800 weight, uppercase, about `.85rem`, `.06em`
    tracking.
  - Eyebrows: `.72rem`, 800 weight, `.16em` tracking.
- **NBD Pro:** **Barlow Condensed** (display, logo) with **Barlow** (body).
  - Brand scale: 11/13/15/18/22/28/36/48px.
  - Dashboard scale: `--fs-2xs`…`--fs-4xl` (9–24px).
- Don't add a new font family. The CSP only admits Google Fonts or
  self-hosted fonts, and an unloaded face silently falls back. The 2026-08
  sweep found `.qlf-btn` asking for a Barlow Condensed that page never loaded.

## Space, shape, motion

- **Marketing:**
  - Radii are **8px** and **100px** (pills) only. The contract enforces this.
  - Sections are `padding: 80px 40px`.
  - Content max-width: 1200 for hubs, 1000 for areas, 900 for service pages.
- **NBD Pro:**
  - 4px grid: `--nbd-space-*`, `--sp-*`.
  - Radii: 4/8/12/18/999 (brand) and `--r-xs`…`--r-2xl` (dashboard).
  - Shadows: `--nbd-shadow-sm/md/lg`, warm and low.
  - Motion timings: `--t-fast/mid/slow` (legacy); new work uses the
    `--ui-dur-*` tokens in "Motion" below. Respect `prefers-reduced-motion`
    and `data-motion="reduce"`.
  - The type, space, radius, line and elevation scales new work uses are
    in "Foundation tokens" below.
- **Breakpoints:**
  - **768px** is the mobile breakpoint; the sticky CTA bar collapses there.
  - The nav collapses at **1024px** (contract-enforced).
  - 640 and 480px also recur.
  - Phones are tested at **412 and 360px**.

## Appearance engine (how reskins work)

The rep dashboard's look is set by four settings on `<html>`, each
independent of the others:

| Setting | Controls | Set by |
|---|---|---|
| `data-theme` | Colors (the token line in `theme-system.css`, plus the theme's registry entry in `theme-engine.js`) | `ThemeEngine.apply()` |
| `data-density` | Spacing | prefs boot |
| `data-shape` | Corner radius, elevation, motion character | `shape-preboot.js` before paint; `dashboard-ui-prefs-boot.js` |
| `data-motion="reduce"` | The app's own reduced-motion switch, alongside the OS setting | Comfort tab |

**Wallpapers and effects** are overlay types in `docs/pro/js/theme-overlays.js`
(`overlayLibrary`). A theme names one in its registry entry
(`overlay: { type, … }`). Every overlay must:

1. honor reduced motion (draw one still frame, no loop);
2. pause while the tab is hidden;
3. cap its frame rate;
4. fall back to static CSS when its tech isn't available.

`shader-gradient` (WebGL, 2026-10-01) is the reference implementation.

**A full reskin** is three pieces:

1. a theme registry entry;
2. its token line;
3. a CSS block scoped to `:root[data-theme="<id>"]`, for glass, glow, label
   style and so on.

Never restyle another theme from that block. The pilot is **Live Ops**
(`liveops`): an indigo/cyan WebGL wallpaper, frosted glowing cards and
uppercase mono labels. The plan is in
`documentation/projects/RESKIN-PLAN-2026-10-01.md`.

**My Skin** (2026-10-01) layers a user's *own* pictures over any theme: a
wallpaper, a card texture, a corner mascot and an optional accent.
- Images live in `skins/{uid}/{slot}`, which only that user can read
  (`storage.rules`).
- They're re-encoded through a canvas on upload and read with `getBlob`.
  They are never a token URL, never in the repo and never shown to anyone
  else.
- This is how licensed or personal art (game characters, a team logo) gets
  on someone's screen without the product shipping it.
- Code: `my-skin-logic.js` (pure rules), `my-skin.js` (I/O) and
  `my-skin.css`, which is all gated on `html.my-skin*` classes.

The CSP blocks CDNs, so any animation or graphics library is vendored under
`docs/`. Prefer hand-written WebGL or CSS (see `CLAUDE.md` "Code taste").

## Foundation tokens (rep dashboard, 2026-10-05)

The shared layer lives at the bottom of `docs/pro/css/ui-primitives.css`
(the "FOUNDATION" block). It's loaded by `dashboard.html` and `customer.html`,
and every token is prefixed `--ui-`. Colour inside it comes only from theme
tokens through `color-mix`, so every theme inherits it with no per-theme line.
`tests/ui-foundation-2026-10-05.test.js` guards it.

| Role | Tokens | Rule |
|---|---|---|
| Type | `--ui-fs-display` 28 · `title` 20 · `heading` 16 · `body` 14 · `body-sm` 13 · `caption` 12 · `label` 11 | Classes `.ui-display`, `.ui-title`, `.ui-heading`, `.ui-body`, `.ui-caption`, `.ui-eyebrow`. Condensed face for display/title only; anything read as a sentence is Barlow. |
| Numbers | `.ui-num`, `.ui-money`, `.ui-num-lg` | Money and counts use tabular figures (`td`, `th`, stats and badges get them automatically). |
| Space | `--ui-space-1…12` (4, 8, 12, 16, 20, 24, 32, 40, 48) | Inside a component 4·8·12; between components 16·24; between sections 32·48. |
| Radius | `--ui-radius-xs` 4 badge · `sm` 6 chip/input · `md` 8 button/card · `lg` 12 panel/sheet · `pill` | One radius per role, never per screen. |
| Lines | `--ui-line-hair` (items in a card) · `--ui-line-divider` (groups) · `--ui-line-strong` (hover/selected edge) | A border has to separate something. |
| Elevation | `--ui-elev-0…3` (flat · resting card · raised/hover/popover · sheet/modal) | The shadow ink follows `--bg`, so one ladder works in light and dark. The default Shape now sets `--elevation-card` to level 1. |
| Focus | `--ui-focus`, `--ui-focus-ring` | Accent pulled toward `--t` so it clears 3:1 on dark and light; every control that didn't define a ring gets this one. |
| Accent text | `--ui-accent-text` | Accent pulled halfway to `--t`. Use it whenever the accent is the TEXT colour (an active tab, a tag, a link-button): brand orange as text on navy is 2.8:1, this is 4.85:1. Filled buttons keep `--orange` with `--accent-fg`. |
| Danger text | `--ui-danger-text` | `--red` pulled halfway to `--t`. Use it whenever red is the TEXT colour (an expired certificate, an error line): plain red as text on navy is under 4.5:1, this clears 4.5:1 on every theme. Red fills, borders and dots keep `--red`. |
| Status text | `--ui-success-text`, `--ui-warn-text`, `--ui-info-text` | `--green`, `--gold` and `--blue` pulled halfway to `--t`, the same move. Use them whenever a status colour is the TEXT colour (a chip, a trend arrow, a tile value): plain green reads 3.1:1, gold 3.0:1 and blue 3.5:1 as small text on the light themes. Fills, borders and dots keep the plain token. (UI sweep, 2026-10-24.) |

Primitives built on them: `.ui-surface`, `.ui-surface-raised`, `.ui-badge`
(`.is-accent/-success/-warn/-danger/-info`), `.ui-chip` (`.is-on`),
`.ui-btn-quiet` (the third button tier under `.btn-orange` and `.btn-ghost`),
`.ui-table` (`.is-num` cells), `.ui-empty` (icon, title, body, action),
`.ui-skel` (skeleton), `.ui-enter`, `.ui-stagger`, `.ui-reorder`.

## Motion

Motion explains a change; it never decorates. All durations are tokens:

| Job | Token | Value | Easing |
|---|---|---|---|
| Press (`:active`) | `--ui-dur-press` | 80ms, scale `--ui-press-scale` .97 | `--ui-ease` |
| Hover / focus colour, border, shadow | `--ui-dur-hover` | 140ms | `--ui-ease` |
| A card, row or panel arriving | `--ui-dur-enter` | 220ms, rises `--ui-enter-y` 6px | `--ui-ease-enter` (decelerate) |
| Leaving | `--ui-dur-exit` | 160ms (leaving is faster than arriving) | `--ui-ease-exit` (accelerate) |
| Sheets, drawers, route changes | `--ui-dur-sheet` | 300ms | `--ui-ease-enter` |
| List re-sort / row move | `--ui-dur-reorder` | 200ms | `--ui-ease` |
| Stagger between list items | `--ui-stagger` | 30ms, capped at 6 steps | — |

- **Both switches turn it off.** `prefers-reduced-motion: reduce` and the
  Comfort tab's `data-motion="reduce"` set every `--ui-dur-*` to 0, the press
  scale to 1 and the enter travel to 0, and drop `.ui-enter` / `.ui-stagger`
  / the skeleton shimmer. Never write a duration literal that skips this.
- Animate `opacity` and `transform` only. Never `transition: all` (it animates
  every incidental change; the 2026-07 `.k-card` jiggle post-mortem).
- No bounce or overshoot on working UI. `--ease-out` (the overshoot curve in
  `dashboard-app.css`) is for celebration moments only.
- Loops are for loading (the skeleton shimmer) and wallpapers that follow the
  overlay rules above. Nothing else loops.

## Never do (per surface)

**Everywhere**
- No Inter-on-zinc grey "default SaaS" look. Our faces are Barlow / Barlow
  Condensed (Pro) and Bebas / Montserrat (marketing); our neutrals are navy-
  tinted, not zinc.
- No purple gradients (or any decorative gradient that isn't the brand's).
- No equal 16px padding on everything. Use the rhythm on purpose: tight
  inside, looser between, widest between sections.
- No three identical feature cards unless the content really is three equal
  things.
- No new accent colour, no new font family (brand proofs go to Jo as static
  pages first).

**Rep dashboard (`docs/pro/dashboard.html`, `customer.html`, views)**
- No hex literals where a token exists; no colour that skips `color-mix` from
  a theme token.
- No more than one filled orange (primary) button per region. Secondary is
  `.btn-ghost`; everything else is `.ui-btn-quiet` or a chip.
- No small caps for sentences. `.ui-eyebrow` is for 1–3 word labels.
- No money or counts without tabular figures.
- No empty state that is just an emoji and a sentence: use `.ui-empty` with
  the one action that fixes it.
- No hard-coded shadow: use `--ui-elev-*` (or the Shape role tokens).
- No duration literal and no `transition: all`.
- No text under 11px on a phone, and no tap target under 44px.
  The 44px floor for every button-like control in a view lives at the end of
  `dashboard-app.css` (`@media (max-width:600px)`); a new control gets it for
  free, and a compact exception needs its own `!important` like the board cards.
- Controls inherit the page font: `button,input,select,textarea{font-family:inherit}`
  sits in `dashboard-app.css`, `customer.html` and the Success Tracker, so an
  un-classed button never renders in the OS font (the 2026-10-25 sweep found
  5,682 such elements on one view). `tests/dashboard-font-consistency-2026-10-25.test.js`
  pins both rules.

**The browse and compare Product Library (`product-catalog.css`, 2026-12-26)**
- The one screen with a look of its own: a light catalog with a blue header, asked for by Joe
  for J-073. Its hex values live in one `.is-catalog` block, set on the theme tokens, and stop
  at `.pct` and `.pct-over`. "Use my company theme" drops the block.
- Don't take that blue anywhere else. No supplier's name, logo or pictures on it.

**NBD Pro, customer-facing (portal, estimate view, documents)**
- Don't theme it: it stays on `nbd-brand.css` (warm paper, Barlow).
- Don't use the rep dashboard's `--ui-*` tokens there; that sheet isn't loaded.

**Marketing site**
- Radii are 8px and pills only; no third radius.
- Never `#6b7280` grey, never the old oranges.

## Components (reuse; don't fork)

- **Marketing:**
  - Buttons: `.btn-primary` (orange), `.btn-secondary` (navy outline),
    `.btn-ghost` (on dark), `.btn-cal`, `.nav-cta`.
  - Other classes: `.eyebrow`, `.sec-title`, `.ico`, `.mobile-cta-strip`.
  - The 2026-08 sweep found `.btn-primary` with 9 paddings and 2 radii.
    Match the homepage's.
- **NBD Pro brand:** `.nbd-card`, `.nbd-card-flat`, `.nbd-btn` with
  `-primary` and `-ghost`, `.nbd-pill` with orange/success/warn/danger/info/
  neutral variants, `.nbd-eyebrow`, `.nbd-kv`, `.nbd-photo-grid`.
- **Dashboard:**
  - Buttons: `.btn`, `.btn-orange`, `.btn-ghost`, `.btn-red`, `.btn-green`,
    `.btn-sm`.
  - `.modal`, which becomes a **bottom sheet on phones**.
  - `.toast-*`.
  - `.logo-mark`: the orange "NBD" badge used in small headers instead of
    the wordmark.

## Logos and icons

- **Two favicon marks, assigned by path**
  (`documentation/audit/FAVICON-NORMALIZATION-2026-09-13.md`, enforced by
  `scripts/normalize-favicons.js --check` and `tests/favicon-contract.test.js`):
  - Homeowner pages: `/favicon.svg` and the apple-touch icon.
  - Pro, admin and tools pages: `/pro/favicon.svg`.
  - The portal, estimate view, sign and invoice pages use the **homeowner**
    mark.
- **Wordmarks:**
  - `nbd-logo.png` (white text, for navy chrome).
  - `nbd-logo-light-bg.png` (navy text, for light backgrounds and documents).
- PDFs use the square icon. Masters are in `brand/logo-pack-2026-09/`.

## Rules CI will fail you on

1. **No inline JS.** No `<script>` bodies and no `on*=` attributes
   (`script-src-attr 'none'`). New JS is an external file under
   `docs/assets/js/` or `docs/pro/js/`, loaded with `defer`.
2. **Generator-owned regions:** never hand-edit between `<!-- nbd:partial … -->`,
   `BLOG-*`, `OURWORK-*` or `TOWN*:START/END` markers. Edit the source and
   restamp it (see `CLAUDE.md`).
3. **Phones first.** Jo runs the business from an iPhone.
   - Tap targets must be **44px** or more (`--tap-min`).
   - Nothing may scroll sideways at 412 or 360px (`tests/e2e/phone-fit.spec.js`).
   - New screens need a phone-width check before they ship.
4. **Visual baselines:** login, register, pricing and landing are compared at
   1280, 768 and 375px (`tests/e2e/visual-regression.spec.js`).
5. **Escape every user-supplied value** that reaches `innerHTML`. Lead fields
   come from public forms.
6. **Copy rules** live in `documentation/brand/VOICE_BIBLE.md`. Also follow
   the Kentucky claim-wording rules: never "we handle or negotiate your
   claim" (`tests/claim-wording.test.js`).

## Before you call a UI change done

- Matches its surface's tokens: no new hex literals where a token exists.
- Checked at 412px or less, in `nbd-original` and one light theme, if it's
  a dashboard screen.
- Uses an existing component class rather than a near-copy.
- Adds no inline `style="…"` attributes. `tests/inline-style-ratchet-2026-10-01.test.js`
  caps the count so it only goes down, which is how screens become skinnable.
  A red theme gate prints the line to change and the fix
  (`theme-qa` suggests a passing shade; `crm-theme-contract` names the token).
- A marketing page that shows Bebas Neue or Montserrat above the fold
  preloads them, as `index.html` and `book/index.html` do (every public page that
  links `nbd-fonts.css` now does: `scripts/add-font-preloads.js` stamped them, `build-projects.mjs`
  emits them, and `tests/perf-watch-2026-10-02.test.js` fails a page without them). A late font swap
  is a layout shift (`/book` was at CLS 0.118; ~290 pages were at 0.10-0.29 until 2026-10-26). The weekly page-speed watch
  (`.github/workflows/perf-watch.yml`) goes red past CLS 0.1. See
  [PERF-WATCH-2026-10-02](documentation/audit/PERF-WATCH-2026-10-02.md).
- The gates in `CLAUDE.md` pass (partials, site integrity, inline-script
  check, plus the visual and phone specs if they cover the page).
