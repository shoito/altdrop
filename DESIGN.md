---
version: alpha
name: altdrop
description: Visual identity for altdrop, an organisation-internal instant hosting service for short-lived static sites. Every site is a page put up for colleagues to open, with the date it comes down stamped beside it.
colors:
  primary: "#0065BD"
  primary-hover: "#00539E"
  primary-tint: "#E4EFF9"
  secondary: "#646D76"
  tertiary: "#8A5300"
  tertiary-tint: "#FAEFD8"
  neutral: "#F3F5FA"
  surface: "#FFFFFF"
  on-surface: "#2D3133"
  border: "#D7DCE2"
  border-strong: "#AEB8C0"
  error: "#B3261E"
  error-tint: "#FBE9E7"
typography:
  display:
    fontFamily: IBM Plex Mono
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: -0.02em
  h1:
    fontFamily: IBM Plex Mono
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.01em
  h2:
    fontFamily: IBM Plex Sans
    fontSize: 15px
    fontWeight: 600
    lineHeight: 1.3
  body-md:
    fontFamily: IBM Plex Sans
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.6
  body-sm:
    fontFamily: IBM Plex Sans
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.5
  label-caps:
    fontFamily: IBM Plex Mono
    fontSize: 11px
    fontWeight: 500
    lineHeight: 1
    letterSpacing: 0.12em
  data-md:
    fontFamily: IBM Plex Mono
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.4
  data-sm:
    fontFamily: IBM Plex Mono
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.4
  address:
    fontFamily: IBM Plex Mono
    fontSize: 20px
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: 0.04em
  button:
    fontFamily: IBM Plex Sans
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1
rounded:
  sm: 3px
  md: 6px
  lg: 10px
  full: 9999px
spacing:
  base: 4px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 40px
  gutter: 16px
  margin: 24px
  content-max: 1080px
components:
  dropzone:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.secondary}"
    rounded: "{rounded.lg}"
    padding: 40px
  dropzone-over:
    backgroundColor: "{colors.primary-tint}"
    textColor: "{colors.primary}"
  link-slip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.address}"
    rounded: "{rounded.md}"
    padding: 16px
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: 8px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: 8px
  button-secondary-hover:
    backgroundColor: "{colors.neutral}"
  button-danger:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.error}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: 8px
  button-danger-hover:
    backgroundColor: "{colors.error-tint}"
  badge:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.secondary}"
    typography: "{typography.label-caps}"
    rounded: "{rounded.full}"
    padding: 4px
  banner-notice:
    backgroundColor: "{colors.tertiary-tint}"
    textColor: "{colors.tertiary}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.sm}"
    padding: 12px
  table-header:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.secondary}"
    typography: "{typography.label-caps}"
    padding: 12px
  cell-expiring:
    backgroundColor: "{colors.tertiary-tint}"
    textColor: "{colors.tertiary}"
    typography: "{typography.data-md}"
  progress-track:
    backgroundColor: "{colors.neutral}"
    rounded: "{rounded.full}"
    height: 6px
  progress-bar:
    backgroundColor: "{colors.primary}"
    rounded: "{rounded.full}"
---

# altdrop — Visual Identity

## Overview

altdrop turns a folder of HTML into a URL your colleagues can open, and takes it down thirty days later. Nothing here is permanent, and the interface should never pretend otherwise.

It exists for the pages that are worth showing but not worth hosting: a preview, a demo, a PoC, an HTML file an AI assistant just produced. Today those arrive in a chat thread as an attachment nobody can really open — the browser downloads the file instead of rendering it — and standing up a real site for something that matters for two days is out of all proportion to the errand. altdrop closes that gap: drop the folder, get an address, paste the address.

The audience is inside a single organisation — developers, designers and PMs showing something to colleagues who will look at it once or twice. Everyone is already signed in with the same Google Workspace account, so the link reaches exactly the right people and nobody else; that is the whole access model, and the design never needs to explain sharing settings. They arrive with a specific errand and want to leave with a URL. They are comfortable with monospaced identifiers, byte counts and timestamps; treating that data as something to hide behind friendly language would slow them down, not help them.

So the register is **clerical, not corporate**: a noticeboard kept by someone meticulous, where every posting carries the date it comes down. Precise, quick, quietly confident. Dense enough that the whole board fits on one screen, never cramped. The one thing the design must always make legible is **time remaining** — a site that expires tomorrow should be impossible to miss, and a site with four weeks left should not shout.

Avoid decoration that implies permanence or celebration. No hero imagery, no gradients, no illustration, no congratulatory language on publish. The reward for uploading is an address and the date it expires, and that is the whole payoff.

## Colors

The palette is bright office paper and a single confident blue. Where the previous scheme leaned dim and indigo, this one is lighter and cooler: white does most of the work, a pale blue-grey separates the page from the cards, and colour appears only where it carries meaning. The blue is corporate rather than playful — this is a tool people use between two other tasks, not somewhere they linger.

- **Ledger Paper (#F3F5FA):** A pale cool grey that fills the page and backs table headers. Deliberately close to white: the page should feel airy, and the separation from the cards is carried by the hairline, not by tone.
- **Manifest Ink (#2D3133):** A warm charcoal for all primary text and identifiers. Never pure black — this ink has been mixed, not printed by a laser. Its warmth is what keeps the cool background from reading as cold.
- **Signal Blue (#0065BD):** The single interactive colour. Links, the primary action, the progress bar and the drag-over state. Reserved strictly for things the person can act on, so its presence always means "this responds".
- **Expiry Amber (#8A5300):** The clock. Expiry warnings, the redeploy banner, and any row within three days of deletion. This colour means *time*, never *error* — the two must not be confused.
- **Void Red (#B3261E):** Destruction and failure only: delete, rejected uploads, error messages.
- **Counter Slate (#646D76):** Secondary text — owners, timestamps, byte counts, helper copy.
- **Rule (#D7DCE2):** Hairlines. Every boundary in the product is drawn with this, one pixel, no exceptions. It is a shade stronger than the tone gap it sits in, because with a page this light the hairline is the only thing holding the layers apart.

Every foreground pairing was measured against both Ledger Paper and white. The lowest is Counter Slate on Ledger Paper at 4.82:1; Signal Blue reaches 5.35:1, Expiry Amber 5.80:1, and white on Signal Blue 5.84:1 — all above the 4.5:1 AA threshold for normal text.

## Typography

Two faces from the same engineered family, used for opposite jobs.

- **Display and headings — IBM Plex Mono, 600.** Monospace is the risk this design takes, and it is taken on purpose: every primary object in altdrop *is* an identifier (`q9m8rxu9eym0ao62ar09`), so setting the headings in the same voice as the data makes the page read as a typed form rather than a marketing surface. Kept tight (-0.02em) and small — 28px at most — so it stays clerical instead of theatrical.
- **Body and controls — IBM Plex Sans, 400/500/600.** Everything a human reads in sentences: instructions, help text, button labels, error messages. Its neutrality is what lets the mono carry personality.
- **Data — IBM Plex Mono, 400.** Site IDs, URLs, dates, sizes, file counts. Anything a machine produced or that a person may need to compare character by character is monospaced, so columns align without effort.
- **Labels — IBM Plex Mono, 500, uppercase, 0.12em.** Table headers and eyebrows. Letterspaced capitals evoke the pre-printed field names on a form.

Never set body copy in mono, and never set an identifier in sans. The split is the system: **sans is what altdrop says, mono is what altdrop holds.**

## Layout

A single fixed-max-width column of 1080px, centred, with 24px page margins that collapse to 16px below 640px. The dashboard is one screen: an upload panel above a ledger of sites. There is no sidebar and no second level of navigation, because there is no second place to go.

Spacing follows a 4px scale (4 / 8 / 16 / 24 / 40). Related controls sit 8px apart, groups within a card 16px, cards from each other 24px. Table rows use 12px vertical padding — tight enough that twenty sites fit without scrolling, loose enough to scan.

The ledger is a table, not cards. A table lets a person compare expiry dates down a column, which is the single most common thing they do here; cards would destroy that alignment. Columns run in the order a person needs them: what it is, where it is, when it was taken in, when it dies, how big it is, what you can do about it. **Owner is shown only in the admin view (`/all`)** — in a person's own ledger every row is theirs, so the column would cost width and say nothing.

The table is used only at widths where its columns fit. Below 720px the ledger stacks into one block per site, ordered title → time remaining → URL → actions, and each field carries its own printed label in place of the header row. This does not contradict the rule above: column alignment is worth having only when the columns are actually on screen, and a horizontal scroller buys alignment by hiding the expiry and the row actions off the right edge — trading away the one thing this design must always keep readable. When the columns cannot all be seen, stop pretending to be a table.

## Elevation & Depth

The design is flat and stays flat. Hierarchy comes from **tonal layers and hairlines**: white surfaces on Ledger Paper, separated by 1px Rule. There is no shadow on cards, panels, tables or buttons.

Exactly one shadow exists in the product, and it appears only while a file is being dragged over the drop zone (`0 4px 16px rgba(45, 49, 51, 0.12)`). Reserving elevation for that one moment makes the drop target feel like it has physically lifted to receive the file, and the effect only works because nothing else competes with it.

## Shapes

Corners are nearly square: 3px on controls, 6px on panels and banners, 10px on the drop zone. The intent is a form printed on card stock — trimmed and clean, not rounded and soft.

Two things are fully round (`full`), and only these two: **status badges** — the "アップロード中" marker and any future state chip — and the **progress track and bar**, where a round cap reads as a filling gauge. Because no control and no container is ever round, a pill always means "this is a state or a measurement, never something you click".

## Components

**Drop zone.** The largest object on the page and the only one with a dashed 2px Rule border — dashed because it is an opening, not an edge. Idle it is white with Counter Slate copy; on drag-over it fills with Signal Blue tint, the border goes solid Signal Blue, and the single shadow appears. It contains one line of instruction and two secondary buttons (folder / zip or HTML), never a primary button — the primary action is the drop itself.

**Link slip.** The signature element. When a site publishes, the result is not a toast that disappears; it is a persistent block inside the upload panel with a dashed top rule echoing the drop zone, the URL set in `address` mono at 20px, a copy button, and the expiry stamped beside it in `label-caps`. It stays until dismissed, because that address is the entire reason the person came — they are about to paste it somewhere.

**Ledger table.** Header row in Ledger Paper with `label-caps`; body rows separated by 1px Rule, white. Identifier-ish columns (URL, created, expiry, size) are mono; the title column is sans. **The expiry cell is the design's alarm**: it shows a relative countdown, and within three days it takes the Expiry Amber tint and weight. On the final day the cell keeps its amber tint but the text goes Void Red — the one place red and amber appear together, because the site is hours from being lost rather than merely running down. Nothing else in a row may use amber or red, or the alarm stops working.

**Buttons.** Three variants, all 3px corners and 13px sans. *Primary* is solid Signal Blue with white text and appears at most once per view. *Secondary* is white with a Rule border and Manifest Ink text — the default for row actions like extend and redeploy. *Danger* is white with Void Red text, and takes red fill only on hover. Row actions are small (8px vertical padding) and sit in a single trailing column so the eye can run down them.

**Badge.** The only pill. Ledger Paper fill, Counter Slate `label-caps`, no border.

**Banner.** Expiry Amber tint with a 1px Expiry Amber border, used for the redeploy mode notice. Errors use the same shape in Void Red tint. Both are inline in the panel they concern; altdrop has no global notification area.

**Mark (favicon).** Two shapes on a Signal Blue square with a 3px radius: a Ledger Paper page for the thing put up, and a Signal Blue bar low inside it, filling only part of the width, for the time it has left. Nothing else — at 16px only two shapes survive. **The meaning is carried by the bar being part-filled, not by its colour.** The mark uses brand colours only, Signal Blue on Ledger Paper at 5.35:1; status colours never appear in it. An earlier version set the bar in Expiry Amber, which failed twice over: amber marks an *exceptional* state — a site inside its last three days — so a permanently amber mark quietly wears out the alarm the ledger depends on, and at 16px the dark amber reads as a smudge rather than as time. Shipped as `favicon.svg` with a 32px PNG fallback and a 180px apple-touch icon.

**Progress.** A 6px full-round track in Ledger Paper with a Signal Blue bar. During upload it shows real byte progress; during extraction it is indeterminate, because the server cannot report progress on that step and a fake percentage would be a lie.

## Do's and Don'ts

- Do set every identifier, URL, timestamp and byte count in IBM Plex Mono; do set every sentence in IBM Plex Sans
- Don't use Expiry Amber for errors. Void Red appears in the expiry column only on the final day, where the site is about to be lost — everywhere else red means failure and amber means time
- Do keep Signal Blue exclusively for interactive elements, so its presence always signals "actionable"
- Don't add a second shadow; elevation belongs to the drag-over state alone
- Do limit each view to one primary button
- Don't round anything to a pill except a status badge or the progress bar
- Do write the expiry as a countdown ("あと 3 日"), not only as a date — the remaining time is the decision-relevant fact
- Don't congratulate on publish; show the address and the expiry and get out of the way
- Don't place Expiry Amber directly on Signal Blue — the two are within 1.08:1 of each other. Amber belongs on white or Ledger Paper
- Don't build identity out of status colour. The mark uses Signal Blue and Ledger Paper only; Expiry Amber and Void Red earn their force by being rare, and spending them on decoration spends the alarm
- Do make marketing assets obey the product's own state rules. A promotional card showing a site with 30 days left must render that site exactly as the ledger would — a neutral badge, not amber, because amber means the last three days and nothing else
- Do keep the dashboard to a single column with no sidebar; if a feature seems to need a second navigation level, it probably belongs in the row actions
- Do maintain WCAG AA (4.5:1) for all text, and keep focus rings visible — a 2px Signal Blue outline at 2px offset
- Don't introduce imagery, gradients or illustration; the product's texture is paper, ink and hairlines
