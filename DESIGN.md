---
name: OpenRound
description: Free, local-first, subscription-CLI AI Coding Interview Simulator in a unified daylight studio.
colors:
  cobalt-primary: "#1d4ed8"
  cobalt-deep: "#1e40af"
  cobalt-tint: "#eff6ff"
  cobalt-selection: "#dbeafe"
  cobalt-focus-ring: "#93c5fd"
  indigo-copilot: "#4338ca"
  forest-success: "#15803d"
  ochre-warning: "#b45309"
  crimson-danger: "#b91c1c"
  daylight-canvas: "#f7f9fc"
  pure-surface: "#ffffff"
  cool-stone: "#f1f5f9"
  hairline-subtle: "#dde4ee"
  hairline-control: "#cbd5e1"
  slate-ink: "#0f172a"
  slate-body: "#334155"
  slate-muted: "#475569"
typography:
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.35
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.4
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
spacing:
  xs: "6px"
  sm: "12px"
  md: "20px"
  lg: "32px"
components:
  button-primary:
    backgroundColor: "{colors.cobalt-primary}"
    textColor: "{colors.pure-surface}"
    rounded: "{rounded.md}"
    padding: "10px 18px"
  button-primary-hover:
    backgroundColor: "{colors.cobalt-deep}"
  button-secondary:
    backgroundColor: "{colors.pure-surface}"
    textColor: "{colors.slate-body}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  surface-panel:
    backgroundColor: "{colors.pure-surface}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.lg}"
    padding: "20px 24px"
---

# Design System: OpenRound

## Overview

**Creative North Star: "The Daylight Engineering Desk"**

OpenRound is built for focused technical thinking under timed interview pressure in daytime dorm rooms, libraries, and home desks. Every surface—from session configuration to the multi-file CodeMirror 6 workspace, test runner console, and live 1-on-1 camera call rail—shares one calm, high-contrast daylight visual language.

Rather than relying on dark-mode developer clichés, glowing borders, or nested card stacks, the interface uses clean architectural paper planes (`#ffffff` over `#f7f9fc`) divided by 1px structural hairlines (`#dde4ee`). Color enters strictly where it performs operational work: primary actions, live call status, test pass/fail signals, and AI Copilot ownership boundaries.

**Key Characteristics:**
- Unified daylight palette across app shell, code editor, test output, and video call tiles.
- WCAG AA+ contrast floor (`>= 4.5:1` on all labels, placeholders, and code tokens).
- Structural hairline divisions (`divide-y` / `divide-x`) instead of nested card containers.
- Tabular numerals (`font-variant-numeric: tabular-nums`) on timers, scores, and execution metrics.

## Colors

Restrained daylight neutrals paired with authoritative Cobalt Ink for primary actions and high-contrast semantic state pairs.

### Primary
- **Cobalt Ink** (`#1d4ed8` / hover `#1e40af` / tint `#eff6ff`): Primary actions, selected workspace tabs, active configuration pills, and live audio equalizer bars.

### Secondary
- **Indigo Assist** (`#4338ca`): Reserved exclusively for AI Copilot mode indicators and patch-apply affordances so candidates never confuse Copilot assistance with the AI Interviewer.

### Tertiary
- **Forest Pass** (`#15803d`), **Ochre Caution** (`#b45309`), and **Crimson Fail** (`#b91c1c`): Semantic test, mic, timer, and readiness signals paired with 95%-lightness tints.

### Neutral
- **Daylight Canvas** (`#f7f9fc`): Page ground behind structured panels.
- **Pure Surface** (`#ffffff`) & **Cool Stone** (`#f1f5f9`): Primary workspace planes, code editor canvas, and recessed toolbars/gutters.
- **Slate Ink** (`#0f172a`), **Slate Body** (`#334155`), & **Slate Muted** (`#475569`): Three-tier text hierarchy maintaining `>= 6.8:1` contrast even on muted metadata.

### Named Rules
**The Zero-Dark-Island Rule.** Code editors, test consoles, and inactive camera stages stay in the daylight palette (`#ffffff` and `#f1f5f9`), never dropping into black islands on a light page.

**The Functional Color Rule.** Saturated color appears only on primary actions, active selections, and live operational states (mic active, test pass/fail, timer urgency).

## Typography

**Body & UI Font:** System sans stack (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`)
**Code & Measurement Font:** System monospace stack (`ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace`)

**Character:** Workhorse native UI legibility paired with crisp monospace reserved strictly for code, file paths, CLI commands, timers, and numeric scores.

### Hierarchy
- **Headline** (`700`, `1.5rem`, `1.25` line-height): Page and scorecard titles, never preceded by eyebrows or kickers.
- **Title** (`600`, `1rem`, `1.35` line-height): Panel headers and rubric category titles.
- **Body** (`400`, `0.875rem`, `1.55` line-height): Problem briefs, spoken captions, and rubric evidence capped at `65–72ch`.
- **Label / Mono** (`600`, `0.75rem`, `1.4` line-height): File tabs, CLI commands, and `tabular-nums` timers/scores.

### Named Rules
**The Honest Monospace Rule.** Monospace is used only for source code, filenames, terminal commands, and numeric measurements—never as decorative tech styling on prose labels.

## Layout

Setup, Lobby, and Scorecard views center within `1152px–1280px` containers with `24px` horizontal padding. The Interview Room occupies a full-viewport (`100vw x 100vh`) balanced 3-pane studio: `325px` collapsible Problem Brief & File Explorer on the left, flexible CodeMirror 6 editor + `208px` Visible Test Console in the center, and a `385px` Live 1-on-1 Video/Voice Call rail on the right.

## Elevation & Depth

Surfaces sit nearly flat at rest, relying on 1px `#dde4ee` structural borders and tonal shifts between `#f7f9fc`, `#f1f5f9`, and `#ffffff`.

### Shadow Vocabulary
- **Panel Rest** (`box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04)`): Top-level workspace containers in Lobby, Setup, and Scorecard.
- **Modal Overlay** (`box-shadow: 0 10px 28px rgba(15, 23, 42, 0.09), 0 2px 6px rgba(15, 23, 42, 0.05)`): Active grading dialog.

## Shapes

Clean `8px` (`rounded-lg`) interactive controls inside `12px` (`rounded-xl`) top-level panels, with `9999px` pills reserved for live status badges.

## Components

### Buttons
- **Shape:** Gently rounded (`8px` radius), minimum `36px–44px` target height.
- **Primary:** Cobalt Ink (`#1d4ed8`) background, `#ffffff` 600-weight label, `#1e40af` hover, `2px` offset focus-visible ring.
- **Secondary:** `#ffffff` surface, `1px solid #cbd5e1` border, `#334155` text, `#f8fafc` hover.

### Panels & Divided Lists
- **Corner Style:** `12px` outer radius on top-level panels only.
- **Background:** `#ffffff` divided internally by `1px solid #e2e8f0` hairlines instead of nested cards.

### Inputs & Selects
- **Style:** `1px solid #cbd5e1` on `#ffffff`, `8px` radius, `#64748b` accessible placeholder, shifting to `#1d4ed8` border on focus.

### Live 1-on-1 Call Rail (Signature Component)
Twin-tile vertical call stage pairing the AI Staff Engineer presence card (reactive equalizer + live spoken captions) above the candidate's mirrored 16:9 webcam self-view and a 4-button accessible call dock (`Mic`, `Cam`, `Audio`, `Captions`).

## Do's and Don'ts

### Do:
- **Do** keep every surface—including the CodeMirror editor and test runner console—in the high-contrast daylight palette.
- **Do** divide related sections inside a panel with 1px hairlines rather than wrapping cards inside cards.
- **Do** apply `tabular-nums` to countdown timers, scores, and latency readouts.

### Don't:
- **Don't** place kicker or eyebrow badges above headings.
- **Don't** use dark themes, neon-on-black borders, gradient text, or decorative monospace labels.
- **Don't** render the AI Interviewer as a text-chat window; keep the live spoken call stage primary.
