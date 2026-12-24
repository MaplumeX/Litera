# ADR: Litera design system contract and token alignment

Status: archived
Archived: 2026-12-24

## Problem

Litera's UI grew organically on top of Tailwind CSS v4, shadcn/ui (`new-york`), and semantic CSS variables in `src/index.css`. While the core visual language stayed disciplined (neutral zinc chrome, floating content layer over a muted window base, cover-driven color, and one selectable accent), the absence of a written design-system contract caused steady drift as desktop Reading, Guided sessions, and the Android `.mobile-ui` shell expanded:

- Dark-mode `--destructive` (`oklch(0.704 0.191 22.216)`) paired with `--destructive-foreground: #ffffff` yielded only `2.89:1` contrast, forcing `Button` to patch around it with `text-white dark:bg-destructive/60`.
- Light-mode `--star` (`#e0a100`) fell below WCAG 1.4.11 `3:1` non-text UI contrast (`2.27:1` on white).
- Newer components in `guide/`, `chat/`, and `mobile/` introduced raw Tailwind palette classes (`bg-amber-500/85`, `text-zinc-900`), default Tailwind shadows (`shadow-xs`, `shadow-lg`) that lose their hairline edge in dark mode, `transition-all`, arbitrary `z-[60]` / `z-[100]` values, and `#000000` fallback hex in `MindmapCard`.
- Over 140 native `<button>` elements relied on inconsistent browser focus outlines instead of a guaranteed `:focus-visible` ring.
- Contributors and agents had no single reference documenting token roles, elevation rules, radius hierarchy, desktop vs. mobile control heights, or the existing primitive index.

## Decision

Establish [DESIGN.md](../../../DESIGN.md) as the canonical design-system contract grounded directly in `src/index.css` and `src/components/ui/`, and close the immediate token and styling drifts in place:

1. **Keep `src/index.css` (`:root` / `.dark` + `@theme inline`) as the single token source of truth**, rather than introducing a parallel build step or separate `tokens.json` pipeline.
2. **Fix semantic token contrast at the token layer**:
   - Set dark-mode `--destructive: #f87171` and `--destructive-foreground: #0e0f11` (`6.93:1` on solid destructive buttons, `6.42:1` on `--background`, `5.39:1` on `--muted`), matching the dark-mode ink convention already used by `--primary` / `--primary-foreground: #0e0f11`. Remove the `text-white dark:bg-destructive/60` workaround from `src/components/ui/button.tsx`.
   - Darken light-mode `--star` to `#bf7e00` (`3.39:1` on `#ffffff`, `3.08:1` on `#f4f4f5`) so Starred icons meet WCAG 1.4.11 non-text contrast while remaining warm gold.
   - Add semantic `--cover-cta` (`#ffffff`) and `--cover-cta-foreground` (`#18181b`) tokens for high-contrast buttons resting on `.cover-ambient` cards across light and dark modes, replacing raw `bg-white text-zinc-900`.
3. **Standardize elevation, layering, motion, and keyboard focus**:
   - Define `--z-lightbox: 60` and `--z-blocking: 70` in `src/index.css` above the standard `z-10..z-50` layers and bind `ImageViewer` and the window-closing scrim in `App.tsx` to them.
   - Add a `@layer base` `:focus-visible` rule (`outline: 2px solid var(--ring); outline-offset: 2px`) for native interactive elements (`button`, `a`, `[role="button"]`, `[role="tab"]`, `select`, `summary`), naturally overridden by utility-layer rings on styled primitives.
   - Replace remaining `transition-all` (`button.tsx`, `GuideRangePicker.tsx`), raw `bg-amber-500/85` (`GuideRangePicker.tsx`), `#000000` / off-palette fallbacks (`MindmapCard.tsx`), and stray `shadow-xs` / `shadow-lg` (`GuideNavRail.tsx`, `AssistantSheet.tsx`, `switch.tsx`, `App.tsx`) with semantic tokens and `--elevation-*` utilities.
4. **Document conventions and tracked debt in [DESIGN.md](../../../DESIGN.md)**:
   - Record brand tone, surface/text/accent/status contrast tables, typography & CJK leading, desktop vs. `.mobile-ui` control heights, radius & elevation hierarchy, z-index & motion scales, explicit anti-pattern bans, and a component/state matrix covering `src/components/ui/` and shared chrome primitives.

## Alternatives considered

- **Introduce a separate 9-step raw palette (`neutral-100..900`, `primary-100..900`) and `tokens.json` pipeline**: Rejected because Litera already runs Tailwind CSS v4 + shadcn/ui with 5 user-switchable accents and CSS-variable `@theme inline` mapping. Adding a parallel raw-ramp layer would duplicate shadcn's semantic surface model without improving day-to-day authoring or visual fidelity.
- **Keep dark `--destructive-foreground: #ffffff` and darken `--destructive` to deep crimson (`#b91c1c`)**: Rejected because `text-destructive` is used across dozens of inline error messages on `--background` (`#17181b`), where a dark crimson fill fails text contrast (`< 3.5:1`). Using `#f87171` with `--destructive-foreground: #0e0f11` passes WCAG AA for both filled buttons (`6.93:1`) and inline error text (`6.42:1`), and matches all five `--accent-*` dark tokens.
- **Refactor all 161 native `<button>` elements across 59 files into `<Button>` immediately**: Rejected as high-churn and risky for layout/test regressions across `guide/` and `mobile/`. Establishing the `@layer base` `:focus-visible` rule eliminates the immediate accessibility gap with zero visual breakage, while `DESIGN.md` tracks primitive consolidation (`Badge`, `Skeleton`, `Callout`, shared `TabBar`) for incremental cleanup.

## Consequences

- Every semantic foreground/background pair in `:root` and `.dark` (including all 5 accents and destructive buttons/text) passes `check_contrast.py` WCAG AA (`>= 4.5:1` for text, `>= 3.0:1` for UI icons).
- Dark-mode destructive buttons now render with near-black ink (`#0e0f11`) on bright coral-red (`#f87171`), visually consistent with primary buttons in dark mode rather than a dimmed translucent red.
- Future UI work and reviews have a single authoritative checklist in [DESIGN.md](../../../DESIGN.md); changes to core tokens, elevation, radius, or primitive contracts should update both `src/index.css` and `DESIGN.md` in the same change.
- Remaining debt (consolidating repeated tab bars/native buttons, adding shared `Badge` / `Skeleton` / `Callout` primitives, and retiring 15 legacy `text-[...]` arbitrary font sizes) is explicitly recorded in `DESIGN.md` rather than left implicit.
