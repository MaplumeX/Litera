# ADR: Workspace style migration and Refined Quiet Zinc visual polish

Status: archived
Archived: 2026-12-25

## Problem

Even with a modular CSS foundation and shared UI primitives in [the style system foundation](../../archived/design/2026-12-24-style-system-foundation.md), existing feature views across Desktop and Android (`.mobile-ui`) still carried legacy styling drift:

- Four view tab bars (`GuideNavRail`, `ReaderSidePanel`, `MobileReaderPage`, `AssistantSheet`) hand-rolled incompatible tab markup, and `ReadingStatsPage` used off-scale `rounded-[5px]` period buttons.
- Seven views (`GuideWorkspace`, `GuideChapterDigestCard`, `GuideMemoryPanel`, `ChatWorkspace`, `ChatPanel`, `AssistantMessage`, `AgentConfigForm`) duplicated inline `bg-destructive/10 border-destructive/*` error banners alongside ad-hoc warning and success banners with inconsistent padding and borders.
- Fifteen legacy arbitrary font-size classes (`text-[0.9375rem]`, `text-[0.8125rem]`, `text-[1.375rem]`, `text-[1.75rem]`, `text-[10px]`) bypassed the proportional `rem` scale documented in [DESIGN.md](../../../DESIGN.md).
- Dual-column workspaces (`LibraryView`, `GuideWorkspace`, `ChatWorkspace`, `ReadingStatsPage`) lacked consistent main-column `max-width` discipline and quiet editorial hierarchy across long-form prose (`45–75ch`), chapter cards, empty states, and status surfaces.

## Decision

Migrate desktop and mobile feature views onto the shared primitives and semantic tokens established by [the style system foundation](../../archived/design/2026-12-24-style-system-foundation.md), while applying targeted **Refined Quiet Zinc** visual polish:

1. **Enforce dual-column `max-width` and readable prose measure**:
   - Bound Library main content to `max-w-7xl` and `ReadingStatsPage` main content to `max-w-5xl`.
   - Bound Guide and Chat workspace message/document streams to `max-w-[68ch]` (`45–75ch` optimal reading measure) via `[&>*]:mx-auto [&>*]:w-full [&>*]:max-w-[68ch]` directly on the scroll container, keeping scrollbars pinned to the outer edge and preserving direct-child `content-visibility: auto` message wrappers.
2. **Consolidate repeated view patterns onto shared primitives**:
   - Migrate all 4 `role="tablist"` view tab bars (`GuideNavRail`, `ReaderSidePanel`, `MobileReaderPage`, `AssistantSheet`) to `TabBar` (`sm` desktop / `touch` mobile). Keep `ReadingStatsPage`'s period toggle as `role="group"` + `aria-pressed` (preserving its toggle-group ARIA contract) while aligning it to `rounded-lg bg-muted p-0.5` + `rounded-md` + `shadow-soft`.
   - Migrate all 7 inline error banners (plus unconfigured warning banners in `GuideWorkspace`, `ChatWorkspace`, `ChatPanel`, the success banner in `AgentConfigForm`, and load-error banners in `LibraryView`, `ReadingStatsPage`, `MobileLibraryPage`) to `Callout`.
   - Migrate status chips (`BookStatusMenu` via `badgeVariants`, `GuideIncompleteStepCard` via `Badge`), sidebar navigation (`LibrarySidebar`, `SettingsDialog` via `NavItem`), and empty states (`LibraryView`, `TrashDialog`, `MobileLibraryPage`, and `chat/EmptyState` composing `ui/EmptyState`).
   - Replace translucent `bg-muted/15` / `bg-muted/20` / `bg-muted/50` recessed card surfaces in Guide (`GuideChapterDigestCard`, `GuideIncompleteStepCard`, `GuideMemoryPanel`) and Stats (`StatTile`) with opaque `bg-surface-subtle` for crisp light/dark separation.
3. **Eliminate arbitrary font-size and radius drift across Desktop & Mobile**:
   - Replace all 15 legacy `text-[...]` classes (`text-[0.9375rem]` → `text-sm`/`text-base`, `text-[0.8125rem]` → `text-xs`, `text-[1.375rem]` → `text-xl`, `text-[1.75rem]` → `text-2xl`/`sm:text-3xl`, `text-[10px]` → `text-2xs`) and `rounded-[5px]` while preserving Android touch targets (`>= 40–44px`), IME handling, and View Transitions.
   - Keep semantic `<button>` elements for specialized hit areas (cover cards, full-row list items, custom gesture bars) rather than forcing all 161 native buttons into `<Button>`.
4. **Update [DESIGN.md](../../../DESIGN.md) and retire resolved debt**:
   - Update the primitive status matrix and clear the migrated items from the tracked debt section.

## Alternatives considered

- **Replace all 161 native `<button>` elements with `<Button>` across 59 files**: Rejected as high-churn with significant risk to touch ergonomics, card/row semantics, and existing test selectors without commensurate visual gain.
- **Convert `ReadingStatsPage`'s period buttons from `role="group"` + `aria-pressed` into `TabBar` (`role="tablist"`)**: Rejected during implementation because the period controls act as a toggle-button filter group verified by `ReadingStatsPage.test.tsx`; aligning their radius/surface tokens achieves visual parity without altering ARIA semantics.
- **Wrap `ChatWorkspace` / `ChatPanel` / `GuideWorkspace` messages in an extra inner `max-w-[68ch]` `<div>`**: Rejected because `ChatWorkspace.test.tsx` and `.chat-message-offscreen` expect message rows to remain direct children of the scroll container; applying `[&>*]:mx-auto [&>*]:w-full [&>*]:max-w-[68ch]` on the scroll container achieves the same measure cleanly.
- **Skip `.mobile-ui` migration and polish Desktop only**: Rejected because desktop and mobile share `src/styles/*` and several workspace components; leaving mobile behind would keep 12 of the 15 arbitrary font-size violations alive and fork the visual grammar.

## Consequences

- Zero legacy `text-[0.9375rem]`, `text-[0.8125rem]`, `text-[1.375rem]`, `text-[1.75rem]`, `text-[10px]`, `rounded-[5px]`, `transition-all`, or ad-hoc `bg-destructive/10` error banners remain in `src/`.
- Desktop and mobile views consume unified `TabBar`, `Callout`, `Badge`, `NavItem`, and `EmptyState` primitives backed by WCAG AA semantic tokens.
- Full verification (`npm run build` + `npx vitest run`: 158 test files / 1892 tests) passes cleanly, and headless Chromium visual inspection via `shoot.py --strict` against compiled `dist/assets/*.css` passes 10/10 (`1440px` and `400px` × `default`, `dark`, `empty`, `loading`, `error`) with zero overflow or runtime errors.
- Because the full app requires Tauri IPC (`__TAURI_INTERNALS__`), live interactive Tauri desktop/Android visual review remains a PR-review check rather than pure `vite preview` headless capture.
