# ADR: Soft Native Craft visual language, concentric radii, and refined UI primitives

Status: implemented

## Problem

Although [the style system foundation](../../archived/design/2026-12-24-style-system-foundation.md) unified Litera's 7 CSS modules, semantic status tokens, and shared primitives under **Refined Quiet Zinc**, real rendered inspection across Desktop (`1440×900`) and Android (`390×844`) revealed persistent visual roughness that made the interface feel flat and pieced together rather than genuinely polished and comfortable:

- **Broken corner concentricity**: `ChatInput` paired a `rounded-2xl` (`16px`) outer shell with a `rounded-md` (`8px`) send button; Reader floating chrome pills (`14px`) mixed `10px` mode buttons and `8px` icon buttons inside one capsule; `LibraryView` search (`10px`) held a `4px` `<kbd>` badge; `Dialog` close buttons used `rounded-xs`; desktop `ContinueReadingHero` used a boxy `8px` primary CTA while mobile used `rounded-full`.
- **Flat, dry tactile feel**: Primary and outline buttons, active `SegmentedControl` / `TabBar` thumbs, and `NavItem` pills lacked subtle inner highlight rims and diffused dual-layer depth, making interactive surfaces feel bare.
- **Disjointed typography stepper controls**: `SettingsDialog` assembled seven numeric controls out of three separate `rounded-md` boxes (`−`, `<Input>`, `+`) instead of a cohesive unified `Stepper` primitive.
- **Weak surface separation in multi-pane workspaces**: `--sidebar` (`#f4f4f5`) and `--surface-subtle` (`#fafafa`) sat too close to `#ffffff` in light mode, leaving recessed cards, segmented tracks, and floating panels with minimal perceptual step.

## Decision

Supersede [the style system foundation](../../archived/design/2026-12-24-style-system-foundation.md) (now frozen in `archived/design/` while all of its active invariants — the 7-module `src/styles/` architecture, `src/lib/reader-palette.ts` centralization, `--page` decoupling from chrome accents, `TabBar` vs `SegmentedControl` ARIA separation, zero `dark:` opacity patches, and WCAG AA `>= 4.5:1` contrast — are carried forward here) and establish **Soft Native Craft**:

1. **Refine light/dark semantic surface tones and dual-layer elevations (`src/styles/tokens.css`, `src/styles/surfaces.css`)**:
   - Light mode: `--sidebar: #f2f2f5`, `--background`/`--card`: `#ffffff`, `--surface-subtle`: `#f8f8fa`, `--muted`/`--secondary`: `#eeeef2`, `--control`/`--control-hover`: `#ffffff`/`#f5f5f8`, `--foreground`: `#18181c`, `--muted-foreground`: `#666670`, `--border`: `rgb(24 24 28 / 8%)`, `--input`: `rgb(24 24 28 / 13%)`.
   - Dark mode: `--sidebar: #101114`, `--background`/`--card`: `#18191d`, `--surface-subtle`: `#1d1f24`, `--muted`/`--secondary`: `#272930`, `--control`/`--control-hover`: `#212329`/`#292c34`, `--popover`: `#22242a`, `--foreground`: `#eef0f4`, `--muted-foreground`: `#9a9da8`, `--border`: `rgb(255 255 255 / 8%)`, `--input`: `rgb(255 255 255 / 13%)`.
   - Retain all 5 user-selectable accents (`cobalt`, `violet`, `pine`, `amber`, `graphite` with dark ink `#101114` on dark fills) and opaque `--*-subtle` / `--*-border` status tokens.
   - Expose 5 semantic elevation tokens (`--elevation-control`, `--elevation-card`, `--elevation-soft`, `--elevation-cover`/`-hover`, `--elevation-float`), pairing dark-mode raised surfaces with `1px` bright hairline rims (`rgb(255 255 255 / 7%–10%)`).

2. **Enforce a concentric radius scale (`@theme inline`)**:
   - `--radius-xs: 6px`, `--radius-sm: 8px`, `--radius-md: 10px`, `--radius-lg: 12px`, `--radius-xl: 14px`, `--radius-2xl: 16px`, `--radius-cover: 6px`, plus `rounded-full` for pill CTAs, switches, and circular icon buttons.
   - Nested controls follow `r_inner = r_outer − padding` (`14px − 4px = 10px` Reader pills, `12px − 3px = 9px/8px` segmented/tab tracks, `10px − 2px = 8px` steppers, `12px − 6px = 6px` search shortcut chips).

3. **Upgrade `src/components/ui/*` visual craft while preserving Radix UI + Tailwind v4 headless foundations**:
   - Add `shape?: "default" | "pill"` and tactile highlight/shadow depth to `Button`.
   - Add a unified `Stepper` primitive (`src/components/ui/stepper.tsx`) with unit tests (`src/components/ui/stepper.test.tsx`).
   - Align `Input`, `Textarea`, `Select`, `Switch`, `Slider`, `SegmentedControl`, `TabBar`, `NavItem`, `Callout`, `EmptyState`, `Dialog`, `AlertDialog`, `Popover`, `DropdownMenu`, `ContextMenu`, `Command`, `Tooltip`, and `Notice` to Soft Native Craft concentric radii and diffused shadows.
   - Update [DESIGN.md](../../../DESIGN.md) as the authoritative reference for Soft Native Craft.

## Alternatives considered

- **Editorial Paper & Ink (warm paper + serif display titles)** and **Swiss Tactile Studio (high-density 1px Linear grid + monospace metadata)**: Rejected after user clarification that Litera should pursue mainstream, comfortable, refined craftsmanship (radii, component tactility, calm hierarchy) rather than an eccentric or heavily stylized niche theme.
- **Migrate headless primitives to Base UI (`@base-ui/react`) or adopt an opinionated UI kit (Mantine / Ant Design / HeroUI)**: Rejected because Radix UI is already unstyled and deeply verified across 159 test files and Android IME/gesture handling; visual polish lives entirely in `src/styles/` and `src/components/ui/*`.
- **Uniform `10px` corners on all desktop buttons (no pill primary CTAs)**: Rejected in favor of `Button shape="pill"` on focal primary CTAs (Continue reading, Send, Import) so visual hierarchy is immediately scannable and harmonizes with Android pill CTAs.

## Consequences

- All verified light/dark foreground/background pairs — including all 5 accents on solid fills and `--primary-subtle` — pass `check_contrast.py` at WCAG AA (`>= 4.5:1`).
- `src/components/ui/` now provides `Stepper` and `Button shape="pill"` alongside concentric radii and tactile dual-layer elevations without breaking any ARIA contract or existing test.
- Full verification (`npm run build` + `npx vitest run`: 159 test files / 1895 tests) passes cleanly; view-level layout and workspace alignment are recorded in [the workspace and mobile layout polish](2026-12-25-workspace-and-mobile-layout-polish.md).
