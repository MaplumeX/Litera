# Litera Design System

Single source of truth for Litera's visual language, semantic tokens, cross-component conventions, and UI primitive index. Grounded in `src/styles/` (imported by `src/index.css`, Tailwind CSS v4 + shadcn/ui `new-york`) and aligned with the domain vocabulary in `CONTEXT.md`.

---

## 1 · Product & Brand Context

- **Audience & Usage Context**: Long-form EPUB readers on desktop (Windows / macOS / Linux via Tauri) and Android (`.mobile-ui` shell) who alternate between uninterrupted reading, structured Guided sessions, and freeform assistant Sessions.
- **Voice & Tone**: Calm, book-first, direct, and low-ceremony. Always use the canonical domain terms in `CONTEXT.md` (e.g., *Library*, *Book*, *Reading status*, *Starred*, *Annotations*, *Session*, *Guided session*, *Trash / Recently deleted*, *Mind Map*).
  - **Primary actions**: Short verb phrases — `"Continue reading"` / `"继续阅读"`, `"Import Book"` / `"导入书籍"`, `"Save"` / `"保存"`.
  - **Empty states**: Quiet illustration/icon + clear statement + single primary CTA; hide irrelevant filters or controls when empty.
  - **Errors**: Plain cause + actionable recovery (retry button, dismiss, or settings link); never blame the user or dump unstyled raw JSON.
- **Aesthetic Thesis & Design Signature — *Refined Quiet Zinc (Quiet Editorial Canvas)***:
  - The interface recedes so Book pages and Book covers lead.
  - **Two-layer shell**: `--sidebar` acts as the quiet window base (`#f4f4f5` light / `#0e0f11` dark); `--background` (`#ffffff` / `#17181b`) floats on top as rounded-xl panels with `--elevation-soft` instead of heavy divider lines.
  - **Color discipline**: Neutral zinc chrome everywhere; color enters only through Book covers (including `.cover-ambient` hero washes), one user-selected accent (`data-accent`), and restrained semantic status surfaces (`--*-subtle` / `--*-border`).
  - **Isolated Book page**: `--page` is decoupled from chrome accent changes so reading typography stays undisturbed; Book-page ink and highlight constants live centrally in `src/lib/reader-palette.ts`.
- **What NOT to do**:
  - Never use pure `#000000` for UI surfaces or text; use `#18181b` (light ink), `#17181b` (dark canvas), or `#0e0f11` (dark base/ink on bright fills).
  - Never use raw Tailwind palette classes (`bg-amber-*`, `text-zinc-*`, `bg-blue-*`, etc.) or hardcoded hex values in components; consume semantic tokens from `src/styles/tokens.css`.
  - Never rely on `transition-all` or animate layout properties (`width` / `height` / `top` / `left` except deliberate progress fill bars); animate `color`, `background-color`, `border-color`, `box-shadow`, `transform`, and `opacity` with `motion-reduce:transition-none`.
  - Never use font weights below `400` (`font-light` / `font-thin`) for UI chrome text.
  - Never use generic AI-template flourishes: unmotivated purple/cyan gradients, rounded cards with thick left-border accent bars, glassmorphism over flat empty pages, or `z-index: 9999`.
  - Never use Tailwind default shadows (`shadow-xs`, `shadow-sm`, `shadow-lg`) where Litera's 4 custom `--elevation-*` shadows apply, because default dark shadows vanish on `#17181b`.
  - Never fix dark-mode contrast defects by stacking ad-hoc `dark:` opacity overrides (`dark:bg-input/30`, `dark:hover:bg-accent/50`) inside components when semantic surface tokens (`--control`, `--control-hover`, `--*-subtle`) own light/dark parity.

---

## 2 · Style Architecture & Semantic Tokens

`src/index.css` is a pure `@import` manifest loading 7 domain sheets under `src/styles/`:

| Sheet | Responsibility |
|---|---|
| `src/styles/tokens.css` | `:root` / `.dark` / `data-accent` semantic tokens, `@theme`, `@theme inline`, `@property` cover colors, z-index, safe-area & motion tokens |
| `src/styles/base.css` | `@layer base` defaults, global `:focus-visible` ring, pointer cursors, titlebar drag, `html.col-resizing`, `@utility no-scrollbar` |
| `src/styles/surfaces.css` | `.cover-ambient`, `.cover-sheen`, `.generated-cover`, `.reader-range`, `.reader-drawer-in` |
| `src/styles/prose.css` | `.prose` Markdown typography, `.katex-display`, `.mindmap-canvas .markmap` |
| `src/styles/chat.css` | `.chat-typing-dot`, `.message-actions`, `.chat-message-scroll`, `.chat-message-offscreen`, `.assistant-sheet-body` |
| `src/styles/mobile.css` | `.mobile-ui` / `.mobile-shell` IME positioning, mobile keyframes (`m-*`), View Transitions |
| `src/styles/scrollbar.css` | Fine-pointer desktop scrollbar (shared with EPUB Shadow DOM via `src/lib/reader-scrollbar.ts?raw`) |

### 2.1 Color System & Verified Contrast

| Group | Semantic Token | Light (`:root`) | Dark (`.dark`) | Role & Contrast Contract |
|---|---|---|---|---|
| **Shell & Surfaces** | `--sidebar` | `#f4f4f5` | `#0e0f11` | Window base / navigation rail background |
| | `--background` / `--card` | `#ffffff` | `#17181b` | Elevated main content surface |
| | `--surface-subtle` | `#fafafa` | `#1c1d21` | Quiet recessed card/section surface (`16.97:1` / `14.40:1` primary; `5.05:1` / `6.09:1` muted) |
| | `--control` / `--control-hover` | `#ffffff` / `#f7f7f8` | `#1f2024` / `#27282d` | Inputs, selects, outline buttons (`17.7:1` / `13.92:1` primary; `5.28:1` / `5.88:1` muted) |
| | `--popover` | `#ffffff` | `#1f2024` | Floating menus, dialogs, notices (lighter surface in dark) |
| | `--secondary` / `--muted` | `#f4f4f5` | `#26272b` | Subtle container fill, segmented tracks, inline code bg |
| | `--accent` | `#f0f0f2` | `#26272b` | Subtle hover/selection surface (not the brand hue) |
| | `--page` | `#ffffff` | `#17181b` | Reading viewport backdrop (isolated from accent; ink/highlights in `src/lib/reader-palette.ts`) |
| **Text** | `--foreground` | `#18181b` | `#ededef` | Primary text (`17.7:1` light / `15.2:1` dark on `--background`) |
| | `--muted-foreground` | `#6b6b74` | `#9a9ba3` | Secondary & metadata text (`5.28:1` / `4.80:1` light; `6.42:1` / `5.39:1` dark) |
| **Borders** | `--border` | `rgb(24 24 27 / 9%)` | `rgb(255 255 255 / 8%)` | Hairline structural separators |
| | `--input` | `rgb(24 24 27 / 14%)` | `rgb(255 255 255 / 12%)` | Form control borders & unchecked switch track |
| **Accents** (`data-accent`) | `--accent-cobalt` *(default)* | `#3b5bdb` | `#7c93f5` | Primary CTA, active indicator, focus ring (`5.67:1` / `6.71:1`; on subtle `4.93:1` / `5.40:1`) |
| | `--accent-violet` | `#6741d9` | `#a48bf5` | Alternate accent (`6.30:1` / `6.93:1`; on subtle `5.43:1` / `5.57:1`) |
| | `--accent-pine` | `#0b7a63` | `#3fc7a6` | Alternate accent (`5.28:1` / `9.07:1`; on subtle `4.61:1` / `7.04:1`) |
| | `--accent-amber` | `#a64e08` | `#f0a050` | Alternate accent (`5.65:1` / `8.99:1`; on subtle `4.95:1` / `6.99:1`) |
| | `--accent-graphite` | `#27272a` | `#e4e4e7` | Monochrome accent (`14.89:1` / `15.11:1`; on subtle `12.28:1` / `10.85:1`) |
| | `--primary-foreground` | `#ffffff` | `#0e0f11` | Ink on `--primary` solid fill (light = white, dark = near-black) |
| | `--primary-subtle` / `-border` | `10%` / `22%` mix with `--background` | `10%` / `24%` mix with `--background` | Tinted accent surface & border that follow all 5 accents (`>= 4.61:1` light, `>= 5.40:1` dark) |
| **Semantic Status** | `--destructive` | `#c62820` | `#f87171` | Destructive CTA & error text (`5.64:1` light btn/text; `6.93:1` dark btn / `6.42:1` dark text) |
| | `--destructive-foreground` | `#ffffff` | `#0e0f11` | Ink on `--destructive` solid fill |
| | `--destructive-subtle` / `-border` | `#fef2f2` / `#fecaca` | `#2a181a` / `#5c272c` | Error `Callout` / `Badge` surface (`5.15:1` light / `6.10:1` dark) |
| | `--success` | `#15803d` | `#4ade80` | Positive/completed status (`5.02:1` / `10.19:1`) |
| | `--success-subtle` / `-border` | `#f0fdf4` / `#bbf7d0` | `#13261c` / `#1e4b33` | Success `Callout` / `Badge` surface (`4.79:1` light / `9.12:1` dark) |
| | `--warning` | `#b45309` | `#fbbf24` | Caution / paused / long-range warnings (`5.02:1` / `10.63:1`) |
| | `--warning-subtle` / `-border` | `#fffbeb` / `#fde68a` | `#292012` / `#57411b` | Warning `Callout` / `Badge` surface (`4.84:1` light / `9.61:1` dark) |
| | `--star` | `#bf7e00` | `#fbbf24` | Starred icon indicator (`3.39:1` on white / `3.08:1` on muted — WCAG 1.4.11 UI pass; icon-only) |
| **Cover Ambient** | `--cover-cta` | `#ffffff` | `#ffffff` | High-contrast CTA surface on `.cover-ambient` hero cards |
| | `--cover-cta-foreground` | `#18181b` | `#18181b` | Ink on `--cover-cta` (`17.72:1`) |
| **Data / Mind Map** | `--chart-1..5` | `var(--primary)` + 4 balanced hues | `var(--primary)` + 4 bright dark hues | Equal-perceptual-weight branches for Mind Map; `--stats-mark` aliases `--primary` |

### 2.2 Typography & CJK Rhythm

- **Interface Stack (`--font-sans`)**: `"Geist Variable", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", ui-sans-serif, system-ui, sans-serif`.
- **Assistant Stack (`--font-chat`)**: Defaults to `var(--font-sans)`; independently overridable via `src/lib/ui-chrome-font.ts`.
- **Adjustable Root Scale**: User-configurable `html` root `font-size` (`12px–20px`, default `16px`). Use `rem`-based Tailwind steps (`text-2xs` = `0.6875rem`, `text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`, `text-2xl`) so the entire UI scales proportionally. Avoid arbitrary `text-[...]` values on new components.
- **Weights**: `400` normal body/controls, `500` interactive labels/buttons/tabs, `600` headings/titles. Never `< 400`.
- **Prose & CJK Leading**: Assistant `.prose` uses `line-height: 1.75` for CJK readability, heading scale `1.4` line-height with `-0.01em` tracking, and normal-style blockquotes without decorative quotation marks.
- **Book Page Typography**: Controlled separately in `src/lib/reader-styles.ts` (font family, weight, line-height, measure, column count) and isolated from chrome styles.

### 2.3 Spacing, Layout Bounds, Control Heights & Platform Split

- **Spacing Scale**: Standard Tailwind `4px` base scale (`1 = 4px`, `2 = 8px`, `3 = 12px`, `4 = 16px`, `6 = 24px`, `8 = 32px`, `12 = 48px`). Outer/group gaps must visibly exceed inner label-to-control gaps.
- **Dual-Column Main-Area `max-width` Bounds**:
  - **Library main shelf** (beside fixed-width `LibrarySidebar`): `max-w-7xl` (`1280px`) centered.
  - **Reading stats page** (beside fixed-width sidebar): `max-w-5xl` (`1024px`) centered.
  - **Guide & Chat long-form prose streams** (beside `GuideNavRail` / `SessionList`): `max-w-[68ch]` (`45–75ch` comfortable reading measure).
- **Control Heights**:
  - Desktop compact toolbar / inline pill: `h-6` (`24px`, `xs`), `h-7` (`28px`, `TabBar` `sm`), or `h-8` (`32px`, `sm` / `NavItem`).
  - Desktop default input / button: `h-9` (`36px`, `default`) and `h-10` (`40px`, `lg`).
  - Mobile touch targets (`.mobile-ui`): minimum `h-9`–`h-11` (`36px–44px`, e.g. `TabBar` / `SegmentedControl` `size="touch"` = `36px`, primary mobile CTA = `40px–44px`, bottom-bar/sheet rows `>= 44px`).
- **Safe Areas & IME**: Mobile layouts consume `--safe-top`, `--safe-bottom`, `--safe-left`, `--safe-right`, `--keyboard-inset`, `--content-bottom`, and `--keyboard-safe-bottom` from `src/styles/tokens.css`.

### 2.4 Radius, Elevation, Borders & Focus

- **Radius Hierarchy** (`--radius: 0.625rem` / `10px`):
  - `rounded-cover` (`4px`): Book covers only (keeps physical book silhouette).
  - `rounded-sm` (`6px`): Micro badges, compact menu indicators.
  - `rounded-md` (`8px`): Buttons, inputs, selects, textareas, segmented/tab pills.
  - `rounded-lg` (`10px`): Sidebar nav items, segmented/tab tracks, inline callouts/cards.
  - `rounded-xl` (`14px`): Top-level floating content panels, dialogs, popovers, notices, Chapter recap cards.
  - `rounded-full`: Avatars, `Badge` pills, progress tracks, switches, mobile pill CTAs.
  - *Avoid introducing `rounded-2xl`, `rounded-3xl`, or arbitrary `rounded-[...]` on new desktop surfaces* (exception: `MobileSheet` top sheet rim `rounded-t-[1.75rem]` and `ChatInput` composer shell `rounded-2xl`).
- **Elevation (4 Semantic Levels)**:
  - `shadow-soft`: Content panels floating on `--sidebar`, active segmented/tab pills, active nav items, switch thumbs. (Dark mode pairs a `1px` `rgb(255 255 255 / 6%)` outer ring with a deep shadow.)
  - `shadow-cover` / `shadow-cover-hover`: Book cover resting & hover lift.
  - `shadow-float`: Dialogs, popovers, context/dropdown menus, floating notices, selection toolbar, mobile sheets. (Dark mode pairs a `1px` `rgb(255 255 255 / 8%)` outer ring with a deep shadow.)
- **Input Depth**: Subtle `1px` `--input` border over `--control` surface (`bg-control`), transitioning to `--ring` border + `3px` `--ring/50` focus halo on `:focus-visible`.
- **3-Tier Button Hierarchy (`Button`)**:
  1. **Primary** (`variant="default"`): Solid `--primary` fill — at most one per focal region/dialog.
  2. **Secondary** (`variant="outline"` or `variant="secondary"`): Supporting actions (`outline` uses `bg-control` / `hover:bg-control-hover`).
  3. **Tertiary / Quiet** (`variant="ghost"` or `variant="link"`): Toolbar icons, inline triggers, cancel/dismiss actions.
  4. **Destructive** (`variant="destructive"`): Reserved for confirmation dialogs (`AlertDialog`) or final delete actions; demote initial triggers in menus/lists to `ghost` + `text-destructive`.
- **Focus & Disabled Rules**:
  - `@layer base` (`src/styles/base.css`) enforces `:is(button, a, [role="button"], [role="tab"], select, summary):focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }` so every native interactive element stays keyboard-discoverable.
  - Styled primitives (`Button`, `Input`, `Select`, `Switch`, `NavItem`, `SegmentedControl`, `TabBar`) override via utility-layer `outline-none` + `focus-visible:ring-[2|3px]`.
  - Disabled controls use `disabled:pointer-events-none disabled:opacity-50` (inputs use `disabled:cursor-not-allowed disabled:opacity-50`).

### 2.5 Layering (`z-index`) & Motion

- **z-index Scale**:
  - `z-0`: Base content.
  - `z-10`: Sticky headers, inline reader prompts (`FinishBookPrompt`, `KosyncPrompt`), progress tooltips.
  - `z-20`: Popovers & anchored overlays.
  - `z-30`: Side drawers & docked sheets (`ReaderSidePanel`, `AssistantSheet`).
  - `z-40`: Floating notices & status pills (`NoticeStack`, `UpdateBanner`).
  - `z-50`: Modal dialogs, context/dropdown menus, tooltips, bottom sheets (`Dialog`, `AlertDialog`, `MobileSheet`, `FootnotePopup`).
  - `z-[var(--z-lightbox)]` (`60`): Fullscreen `ImageViewer` (may open above a `z-50` dialog).
  - `z-[var(--z-blocking)]` (`70`): Window-closing blocking scrim in `App.tsx`.
- **Motion Tokens**:
  - Easings: `--ease-emphasized-decelerate`, `--ease-emphasized-accelerate`, `--ease-standard`.
  - Durations: `--motion-fade` (`200ms`), `--motion-exit` / `--motion-feedback` (`230ms`), `--motion-enter` (`320ms`), `--motion-page` (`340ms`).
  - All transitions and animations must respect `prefers-reduced-motion` (`motion-reduce:transition-none` / `@media (prefers-reduced-motion: no-preference)`).

---

## 3 · Component Index & State Matrix

### 3.1 Core Primitives (`src/components/ui/`)

| Component | Source | Variants / Sizes | Supported States | Token Bindings | Known Gaps / Debt |
|---|---|---|---|---|---|
| **Button** | `src/components/ui/button.tsx` | `default`, `destructive`, `outline`, `secondary`, `ghost`, `link` × `xs`, `sm`, `default`, `lg`, `icon-xs`, `icon-sm`, `icon`, `icon-lg` | default, hover, active, focus-visible, disabled, aria-invalid | `--primary`, `--destructive`, `--control`, `--control-hover`, `--accent`, `--ring` | — |
| **Badge** | `src/components/ui/badge.tsx` | `neutral`, `primary`, `success`, `warning`, `destructive` × `xs`, `sm` | default, truncate edge | `--muted`, `--*-subtle`, `--*-border`, status inks | — |
| **Callout** | `src/components/ui/callout.tsx` | `info`, `success`, `warning`, `destructive` × `compact`, `default` | status/alert role, optional icon/action/dismiss, long wrapping copy | `--*-subtle`, `--*-border`, status inks | — |
| **TabBar** | `src/components/ui/tab-bar.tsx` | `pill`, `underline` × `sm`, `touch` | selected, idle, hover, disabled, focus-visible, Left/Right/Home/End keys | `--muted`, `--background`, `--primary`, `shadow-soft` | — |
| **EmptyState** | `src/components/ui/empty-state.tsx` | `compact`, `default` × iconTone `primary`, `neutral` | empty + optional icon/description/action/children | `--primary-subtle`, `--primary`, `--muted`, `--muted-foreground` | — |
| **Skeleton** | `src/components/ui/skeleton.tsx` | Utility-sized placeholder | pulse loading (motion-reduce safe), `aria-hidden` | `--muted` | Available for >1s async views |
| **NavItem** | `src/components/ui/nav-item.tsx` | Component + `NAV_ITEM_*` class exports | idle, hover, active (`aria-current="page"`), focus-visible, disabled, count | `--sidebar-accent`, `--primary`, `--muted-foreground`, `shadow-soft` | — |
| **Input** | `src/components/ui/input.tsx` | Single size (`h-9`, `text-base md:text-sm`) | default, placeholder, focus-visible, disabled, aria-invalid | `--control`, `--input`, `--ring`, `--destructive`, `--muted-foreground` | No `sm`/`lg` height prop yet |
| **Textarea** | `src/components/ui/textarea.tsx` | `min-h-16` | default, placeholder, focus-visible, disabled, aria-invalid | `--control`, `--input`, `--ring`, `--destructive` | — |
| **Select** | `src/components/ui/select.tsx` | Trigger `sm` / `default` | default, hover, open, focus-visible, disabled, aria-invalid | `--control`, `--control-hover`, `--input`, `--popover`, `--accent`, `--ring` | — |
| **Switch** | `src/components/ui/switch.tsx` | `h-5 w-9` | checked, unchecked, focus-visible, disabled | `--primary`, `--input`, `--background`, `shadow-soft` | — |
| **Slider** | `src/components/ui/slider.tsx` | Horizontal / vertical | default, focus-visible, disabled | `--primary`, `--muted`, `--ring` | Reader progress uses separate `.reader-range` CSS |
| **Label** | `src/components/ui/label.tsx` | Single style | default, peer-disabled | `--foreground` | — |
| **SegmentedControl** | `src/components/ui/segmented-control.tsx` | `size="default"` / `"touch"` (via `SegmentedSizeContext`) | selected, idle, hover, focus-visible, keyboard arrows (`radiogroup`) | `--muted`, `--background`, `--foreground`, `shadow-soft` | Scoped to settings radio choices; use `TabBar` for view tabs |
| **Dialog** | `src/components/ui/dialog.tsx` | Centered modal + `.m-page-dialog` mobile full-page | open, closed, mobile IME-aware positioning | `--popover`, `shadow-float`, `z-50` | — |
| **AlertDialog** | `src/components/ui/alert-dialog.tsx` | Confirmation modal (wraps `Button` variants) | open, closed, destructive confirm | `--popover`, `shadow-float`, `z-50` | — |
| **Popover** | `src/components/ui/popover.tsx` | Anchored floating panel | open, closed | `--popover`, `shadow-float`, `z-50` | — |
| **DropdownMenu** | `src/components/ui/dropdown-menu.tsx` | `default` / `destructive` items, checkbox/radio | open, focus, disabled, checked | `--popover`, `--accent`, `--destructive`, `--destructive-subtle`, `shadow-float` | — |
| **ContextMenu** | `src/components/ui/context-menu.tsx` | `default` / `destructive` items | open, focus, disabled | `--popover`, `--accent`, `--destructive`, `--destructive-subtle`, `shadow-float` | — |
| **Tooltip / Tip** | `src/components/ui/tooltip.tsx` | `Tooltip*` + convenience `Tip` wrapper | open, closed | `--foreground`/`--background` inverted pill | — |
| **Command** | `src/components/ui/command.tsx` | Searchable list (`cmdk`) | empty, selected, disabled | `--popover`, `--accent`, `--muted-foreground` | — |

### 3.2 Shared App Chrome & Mobile Primitives

| Component | Source | Role | States Covered | Known Gaps / Debt |
|---|---|---|---|---|
| **Notice / NoticeStack** | `src/components/Notice.tsx` | Desktop floating card (`card`) & mobile toast (`snackbar`), `info` / `error` | info, error, optional action + dismiss | — |
| **Chat EmptyState** | `src/components/chat/EmptyState.tsx` | Session empty state with starter prompts (composes `ui/EmptyState`) | empty, disabled | — |
| **MobileSheet** | `src/mobile/MobileSheet.tsx` | Radix modal bottom sheet with swipe-to-dismiss & IME offset | open, closed, swipe-dismiss | Uses bespoke `rounded-t-[1.75rem]` rim |
| **MobileAppBar** | `src/mobile/MobileAppBar.tsx` | Top navigation bar with safe-area padding | default, back/menu, actions | — |
| **MobileDrawer** | `src/mobile/MobileDrawer.tsx` | Left slide-in Library navigation drawer | open, closed | — |

### 3.3 Ongoing Maintenance Notes

- Specialized semantic `<button>` elements (Book cover hit targets, full-row list items, custom gesture bars) intentionally remain native buttons protected by the global `@layer base` `:focus-visible` ring rather than being forced into `<Button>`.
- Multi-theme reading paper modes (e.g., Sepia / Paper switches in `reader-styles.ts`) remain intentionally deferred to a dedicated feature decision.
