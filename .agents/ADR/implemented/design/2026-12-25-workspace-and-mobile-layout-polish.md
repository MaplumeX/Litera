# ADR: Desktop and Android workspace layout polish under Soft Native Craft

Status: implemented

## Problem

Even with upgraded tokens and primitives from [the Soft Native Craft design system](2026-12-25-soft-native-craft-system.md), live rendered inspection of Litera's Desktop (`1440×900`) and Android (`.mobile-ui`, `390×844`) pages exposed four structural layout and visual-hierarchy defects:

- **White cards stacked on white background in Guide & Agent workspaces**: `App.tsx` rendered `<main className="bg-page">` (`#ffffff`) for all reader modes, so in Guide and Agent modes both the middle document workspace and the right Book pane floated as white `rounded-xl` cards over a white backdrop, separated only by faint 6% gray hairlines; meanwhile two floating translucent topbar pills sat disconnected above a three-column workbench.
- **Cramped Library cards and heavy Hero proportions**: `ContinueReadingHero` took generous vertical height while reducing secondary in-progress Books to tiny single-character thumbnails; grid Book cards (`minmax(128px, 1fr)`) truncated titles to one line and crowded status badges beside the star toggle.
- **Unframed Reading Stats visualizations and cluttered Settings panels**: `ReadingHeatmap` and `ReadingTimeBars` sat bare on the white canvas without module containers; `SettingsDialog` packed unrelated Appearance preferences into one large border box and used seven disjointed 3-piece stepper rows for typography.
- **Mobile-desktop craft drift**: `MobileContinueHero`, `MobileBookItems`, `MobileReaderPage` bottom island, `AssistantSheet`, and `ChatInput` needed aligned concentric radii, pill CTAs, and diffused surfaces while preserving touch targets (`>= 44–48px`), safe areas, and Android IME offset behavior.

## Decision

Supersede [the workspace style polish decision](../../archived/design/2026-12-24-workspace-style-polish.md) (now frozen in `archived/design/` while carrying forward all of its active invariants: Library `max-w-7xl`, Reading Stats `max-w-5xl`, Guide/Chat `max-w-[68ch]` direct-child scroll measure preserving `content-visibility: auto`, and `ReadingStatsPage` `role="group"` toggle semantics) and apply targeted layout and visual refinement across all Desktop and Android pages:

1. **Desktop Library refinement (`LibraryView`, `LibrarySidebar`, `ContinueReadingHero`, `BookCard`, `LibraryShelfToolbar`)**:
   - Upgrade the main floating Library container to `rounded-2xl` with `shadow-soft`, align the search bar (`rounded-lg`) + `<kbd>` (`rounded-xs`) concentric corners, and add a quiet hairline divider above sidebar utility actions.
   - Retain `.cover-ambient` on `ContinueReadingHero`, tighten vertical proportions, use `rounded-2xl` + `Button shape="pill"` primary CTA, and upgrade secondary in-progress Books to legible compact mini-cards displaying cover, title, and progress bar.
   - Increase grid column minimum from `128px` to `142px`, use `rounded-cover` (`6px`), allow two-line titles (`line-clamp-2`), and refine author/status/star alignment and list-row rhythm.

2. **Desktop Reader & Guide/Agent 3-pane workspace refinement (`App.tsx`, `ReaderSidePanel`, `ChatWorkspace`, `ChatInput`, `GuideWorkspace`, `GuideControlDock`, `GuideBar`, `GuideChapterDigestCard`, `GuideIncompleteStepCard`)**:
   - Use `bg-sidebar` as the window backdrop in Guide and Agent workspace modes (keeping `bg-page` in pure Reader mode) so the left rail sits on the soft base while the middle workspace (`max-w-[68ch]`) and right Book pane float as distinct `rounded-2xl` bright panels.
   - Keep auto-fading floating translucent pills in pure Reader mode with exact concentric corners (`rounded-xl` `14px` outer, `p-1` `4px`, `rounded-md` `10px` inner controls); render a flush integrated workspace header bar in Guide and Agent modes with a centered segmented mode switcher and aligned left/right actions.
   - Align `ChatInput` (`rounded-2xl` outer + circular `Button shape="pill"` send/stop control) and harmonize `GuideBar` / `GuideControlDock` progression pills and pace selector.

3. **Desktop Reading Stats & Settings/Dialogs refinement (`ReadingStatsPage`, `ReadingHeatmap`, `ReadingTimeBars`, `SettingsDialog`, `TypographyPreview`, `TrashDialog`)**:
   - Frame `ReadingHeatmap`, `ReadingTimeBars`, and the Books ranking section inside `rounded-2xl border-border/60 bg-surface-subtle shadow-card` module containers; soften heatmap cells (`rounded-[3px]`) and bar tops (`rounded-t-[6px]`).
   - Group `SettingsDialog` Appearance into three calm grouped cards (Theme & Accent, Fonts & Scale, Language & Reading Behavior), replace the 7 typography steppers with the unified `Stepper` primitive while keeping `w-64` inspector width and `data-typography-stepper` hooks, and frame `TypographyPreview` cleanly.

4. **Android `.mobile-ui` synchronization (`ChoiceChips`, `MobileContinueHero`, `MobileLibraryPage`, `MobileBookItems`, `MobileReaderPage`, `MobileSheet`, `ReaderQuickSettings`)**:
   - Harmonize mobile filter chips (`rounded-full` + `--primary-subtle`), Hero card (`rounded-[1.375rem]`), circular FAB, Reader bottom island (`bg-popover/92` + `ring-border/60`), bottom sheet elevation, and tactile quick steppers to Soft Native Craft while preserving touch targets (`>= 44px`), View Transitions, and IME keyboard offsets.

## Alternatives considered

- **Replace `.cover-ambient` Hero with a neutral light card**: Rejected because the cover-derived ambient wash is a recognizable Litera signature; tightening proportions and upgrading the secondary book strip fixes its visual weight without losing identity.
- **Keep floating header pills in Guide and Agent workspace modes**: Rejected because two detached translucent capsules floating above a three-column workbench broke visual alignment; switching to a flush integrated header in workspace modes while preserving auto-fading floating pills in pure Reader mode serves both contexts cleanly.
- **Polish Desktop first and defer Android `.mobile-ui`**: Rejected to avoid token/radius drift across shared components (`SettingsDialog`, `ReadingStatsPage`, `GuideWorkspace`, `ChatInput`, `TabBar`, `SegmentedControl`).

## Consequences

- Full verification (`npm run build` + `npx vitest run`: 159 test files / 1895 tests) passes cleanly, including updated assertions in `src/App.reader-mode.test.tsx` (`rounded-2xl` floating panes) and `src/App.annotations.test.tsx` (centered workspace mode switcher button order).
- Headless Chromium visual inspection across `1440×900` (Light & Dark Library Grid/List, Stats, Settings Typography & Appearance, Reader, Guide, Agent) and `390×844` (Mobile Library & Reader) confirms concentric corners, clear `--sidebar` vs `--background` separation in Guide/Agent workspaces, zero horizontal overflow, and zero page errors.
- Live interactive Tauri desktop (titlebar drag/macOS traffic lights) and physical Android device (IME lift/predictive back) checks remain PR-review verification items.
