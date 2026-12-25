# ADR: Modular style system foundation, subtle semantic tokens, and shared UI primitives

Status: archived
Archived: 2026-12-25

## Problem

Although [the initial design system contract](../../archived/design/2026-12-24-litera-design-system.md) aligned core WCAG AA contrast and documented Litera's visual language in [DESIGN.md](../../../DESIGN.md), the underlying styling architecture still carried structural friction that caused visual drift across desktop and Android (`.mobile-ui`):

- `src/index.css` had grown to 812 lines mixing unrelated styling domains (semantic tokens, base resets/focus/cursor rules, cover materials, Markdown `.prose`, chat stream performance/hover behavior, markmap overrides, and nearly 200 lines of Android safe-area/IME and View Transitions rules).
- Components lacked explicit semantic tokens for subtle tinted surfaces (`--surface-subtle`), form/button control fills (`--control`, `--control-hover`), and status callout/badge backgrounds (`--*-subtle`, `--*-border`). As a result, `src/components/ui/` primitives relied on scattered `dark:bg-input/30` / `dark:hover:bg-accent/50` alpha patches, and 7+ views hand-rolled `bg-destructive/10 border-destructive/50` banners — where light-mode `#d92d20` over 10% red tint dropped to `4.42:1`, below WCAG AA `4.5:1`. Similarly, light-mode `--accent-amber` (`#b4570a`) over a 10% tint dropped to `4.27:1`.
- Reading surface and highlight hex constants remained scattered across `src/lib/reader-styles.ts`, `src/lib/annotations.ts`, `src/lib/citations.ts`, `src/lib/reader-tts.ts`, and `src/components/chat/MindmapCard.tsx` without a single source of truth.
- `src/components/ui/` lacked high-frequency shared pattern primitives (`Badge`, `Callout`, `TabBar`, `EmptyState`, `Skeleton`, and a `NavItem` component), leading to 5 duplicated `role="tab"` implementations, 7 duplicated error callouts, and fragmented empty/loading states across views.

## Decision

Supersede [the initial design system contract](../../archived/design/2026-12-24-litera-design-system.md) (now frozen in `archived/design/` while all of its active contrast, radius, elevation, layering, and focus guarantees are carried forward here) and establish a modular **Refined Quiet Zinc** foundation:

1. **Split `src/index.css` into 7 focused CSS modules under `src/styles/`**:
   - `src/styles/tokens.css`: `:root`, `.dark`, `:root[data-accent="..."]`, `@theme`, `@theme inline`, `@property --cover-deep/--cover-glow`, motion/z-index/safe-area variables.
   - `src/styles/base.css`: `@layer base` defaults, keyboard `:focus-visible`, pointer cursors, titlebar drag, `html.col-resizing`, `@utility no-scrollbar`.
   - `src/styles/surfaces.css`: editorial material rules (`.cover-ambient`, `.cover-sheen`, `.generated-cover`, `.reader-range`, `.reader-drawer-in`).
   - `src/styles/prose.css`: `.prose` Markdown typography, `.katex-display`, `.mindmap-canvas .markmap`.
   - `src/styles/chat.css`: `.chat-typing-dot`, `.message-actions`, `.chat-message-scroll`, `.chat-message-offscreen`, `.assistant-sheet-body`.
   - `src/styles/mobile.css`: `.mobile-ui` / `.mobile-shell` IME dialog positioning, mobile keyframes (`m-*`), and View Transitions rules.
   - `src/styles/scrollbar.css`: moved from `src/scrollbar.css` and referenced by both `src/index.css` and `src/lib/reader-scrollbar.ts?raw`.
   - `src/index.css` serves solely as a deterministic `@import` manifest (`tailwindcss`, the 7 modules, `@tailwindcss/typography`, and `@custom-variant dark`).

2. **Expand semantic tokens and close light-mode subtle-surface contrast gaps**:
   - Keep the cool neutral zinc shell (`#f4f4f5` / `#ffffff` light; `#0e0f11` / `#17181b` dark) and 5 user-selectable accents (`cobalt`, `violet`, `pine`, `amber`, `graphite`), with `src/styles/tokens.css` as the single token source of truth.
   - Add `--surface-subtle` (`#fafafa` / `#1c1d21`), `--control` (`#ffffff` / `#1f2024`), and `--control-hover` (`#f7f7f8` / `#27282d`).
   - Add opaque subtle status surfaces & borders:
     - `--destructive-subtle` / `--destructive-border`: `#fef2f2` / `#fecaca` (light), `#2a181a` / `#5c272c` (dark)
     - `--success-subtle` / `--success-border`: `#f0fdf4` / `#bbf7d0` (light), `#13261c` / `#1e4b33` (dark)
     - `--warning-subtle` / `--warning-border`: `#fffbeb` / `#fde68a` (light), `#292012` / `#57411b` (dark)
     - `--primary-subtle` / `--primary-border`: derived via `color-mix(in srgb, var(--primary) 10%, var(--background))` and `22%` (light) / `24%` (dark) so all 5 accents stay automatically synchronized.
   - Deepen light `--destructive` from `#d92d20` to `#c62820` (`5.64:1` on white / solid button, `5.15:1` on `#fef2f2`) and light `--accent-amber` from `#b4570a` to `#a64e08` (`5.65:1` on white / solid button, `4.95:1` on 10% subtle tint).
   - Retain all prior baseline contrast, elevation (`--elevation-soft/cover/cover-hover/float`), radius (`--radius: 0.625rem`, `rounded-cover: 4px`), layering (`--z-lightbox: 60`, `--z-blocking: 70`), and `@layer base` `:focus-visible` guarantees.
   - Expose all new tokens in `@theme inline` so components consume semantic Tailwind utilities (`bg-surface-subtle`, `bg-control`, `hover:bg-control-hover`, `bg-destructive-subtle`, `border-destructive-border`, etc.).

3. **Consolidate reading-surface and highlight colors into `src/lib/reader-palette.ts`**:
   - Centralize light/dark Book page ink, footnote reference accent, 5 annotation highlight colors, citation quote highlight, TTS highlight, and Mindmap fallback values in `src/lib/reader-palette.ts`, imported by `reader-styles.ts`, `annotations.ts`, `citations.ts`, `reader-tts.ts`, and `MindmapCard.tsx`.
   - Preserve `--page` decoupling from chrome `data-accent`; multi-theme paper modes (Sepia/Paper) remain deferred to a separate feature decision.

4. **Add 6 shared UI primitives and remove `dark:` opacity patches from `src/components/ui/`**:
   - Add `Badge`, `Callout`, `TabBar` (`role="tablist"` with keyboard arrow/Home/End navigation and `sm` / `touch` sizes, distinct from `SegmentedControl`'s `role="radiogroup"`), generic `EmptyState`, `Skeleton`, and `NavItem` (upgrading `src/components/ui/nav-item.ts` → `nav-item.tsx` while keeping `NAV_ITEM_*` constant exports for backward compatibility).
   - Replace `dark:bg-input/30`, `dark:hover:bg-input/50`, `dark:hover:bg-accent/50`, and `dark:data-[variant=destructive]:focus:bg-destructive/20` in `button.tsx`, `input.tsx`, `textarea.tsx`, `select.tsx`, `dropdown-menu.tsx`, and `context-menu.tsx` with the new semantic surface tokens.
   - Update [DESIGN.md](../../../DESIGN.md) to document the modular CSS layout, new tokens with verified contrast ratios, dual-column `max-width` rules, and the expanded primitive index.

## Alternatives considered

- **Shift the entire palette to warm editorial paper tones**: Rejected in favor of **Refined Quiet Zinc** to preserve brand continuity with Litera's established neutral-zinc floating canvas and avoid unnecessary churn across cover-ambient harmonies.
- **Partial CSS split (extracting only `tokens.css` and `mobile.css`)**: Rejected because cover materials, `.prose` Markdown styling, chat stream rules, and markmap overrides would remain tangled inside `src/index.css`.
- **Merge view tabs into `SegmentedControl`**: Rejected because `SegmentedControl` implements ARIA `role="radiogroup"` for settings choices, whereas view/panel tabs (`ReaderSidePanel`, `GuideNavRail`, `AssistantSheet`, `MobileReaderPage`, `ReadingStatsPage`) require `role="tablist"` / `role="tab"` semantics.
- **Introduce a separate `tokens.json` build step or 9-step raw palette**: Rejected to stay zero-config with Tailwind CSS v4's native CSS-variable `@theme inline` pipeline.
- **Keep dark `--destructive-foreground: #ffffff` with deep crimson fill**: Rejected (carried forward from the superseded record) because inline `text-destructive` fails contrast on `#17181b`; bright coral `#f87171` paired with `#0e0f11` ink passes WCAG AA for both buttons and text.

## Consequences

- `src/index.css` is reduced to a 13-line `@import` manifest loading 7 domain-isolated stylesheets under `src/styles/`, with Shadow DOM scrollbars staying synchronized via `src/styles/scrollbar.css?raw`.
- All 23 verified light/dark semantic foreground/background pairs — including every subtle status banner (`--*-subtle`) and all 5 accents on `--primary-subtle` — pass `check_contrast.py` WCAG AA (`>= 4.5:1`).
- `src/components/ui/` now provides `Badge`, `Callout`, `TabBar`, `EmptyState`, `Skeleton`, and `NavItem` with unit tests, and carries zero legacy `dark:bg-input/*` or `dark:hover:bg-accent/*` opacity workarounds.
- `src/lib/reader-palette.ts` owns all Book-page ink, highlight, and Mindmap fallback hex constants while preserving `--page` isolation from chrome accent selection.
- Full verification (`npm run build` + `npx vitest run`: 158 test files / 1892 tests) passes cleanly; view-level migration and visual polish across Desktop and Mobile workspaces are recorded in [the workspace style polish decision](2026-12-24-workspace-style-polish.md).
