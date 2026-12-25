# Litera Design System

Single source of truth for Litera's visual language, semantic tokens, concentric radius rules, cross-component conventions, and UI primitive index. Grounded in `src/styles/` (imported by `src/index.css`, Tailwind CSS v4 + Radix UI headless primitives) and aligned with the domain vocabulary in `CONTEXT.md`.

---

## 1 · Product & Brand Context

- **Audience & Usage Context**: Long-form EPUB readers on desktop (Windows / macOS / Linux via Tauri) and Android (`.mobile-ui` shell) who alternate between uninterrupted reading, structured Guided sessions, and freeform assistant Sessions.
- **Voice & Tone**: Calm, book-first, direct, and low-ceremony. Always use the canonical domain terms in `CONTEXT.md` (e.g., *Library*, *Book*, *Reading status*, *Starred*, *Annotations*, *Session*, *Guided session*, *Trash / Recently deleted*, *Mind Map*).
  - **Primary actions**: Short verb phrases — `"Continue reading"` / `"继续阅读"`, `"Import Book"` / `"导入书籍"`, `"Save"` / `"保存"`.
  - **Empty states**: Quiet illustration/icon + clear statement + single primary CTA; hide irrelevant filters or controls when empty.
  - **Errors**: Plain cause + actionable recovery (retry button, dismiss, or settings link); never blame the user or dump unstyled raw JSON.
- **Aesthetic Thesis & Design Signature — *Soft Native Craft***:
  - Tactile, comfortable native desktop & mobile craftsmanship where the chrome recedes smoothly so Book pages and Book covers lead.
  - **Two-layer shell**: `--sidebar` acts as the quiet window base (`#f2f2f5` light / `#101114` dark) across Library, Guide, and Agent workspaces; `--background` (`#ffffff` / `#18191d`) floats on top as `rounded-2xl` (`16px`) panels with diffused `--elevation-soft` depth instead of heavy divider lines.
  - **Strict concentric radii**: Nested corners always satisfy `r_inner = r_outer − padding` (e.g., `16px` panels, `14px` floating pills with `4px` inset + `10px` inner controls, `12px` segmented tracks with `3px` inset + `8px` thumbs, `10px` steppers with `2px` inset + `8px` step buttons).
  - **Color discipline**: Soft neutral chrome everywhere; color enters only through Book covers (including `.cover-ambient` hero washes), one user-selected accent (`data-accent`), and restrained opaque semantic status surfaces (`--*-subtle` / `--*-border`).
  - **Isolated Book page**: `--page` is decoupled from chrome accent changes so reading typography stays undisturbed; Book-page ink and highlight constants live centrally in `src/lib/reader-palette.ts`.
- **What NOT to do**:
  - Never use pure `#000000` for UI surfaces or text; use `#18181c` (light ink), `#18191d` (dark canvas), or `#101114` (dark base/ink on bright fills).
  - Never use raw Tailwind palette classes (`bg-amber-*`, `text-zinc-*`, `bg-blue-*`, etc.) or hardcoded hex values in components; consume semantic tokens from `src/styles/tokens.css`.
  - Never break concentric corner pairing (no `rounded-md` square buttons trapped inside `rounded-2xl` composers or `rounded-xs` icons inside `rounded-2xl` dialogs).
  - Never rely on `transition-all` or animate layout properties (`width` / `height` / `top` / `left` except deliberate progress fill bars); animate `color`, `background-color`, `border-color`, `box-shadow`, `transform`, and `opacity` with `motion-reduce:transition-none`.
  - Never use font weights below `400` (`font-light` / `font-thin`) for UI chrome text.
  - Never use generic AI-template flourishes: unmotivated purple/cyan gradients, rounded cards with thick left-border accent bars, glassmorphism over flat empty pages, or `z-index: 9999`.
  - Never use Tailwind default shadows (`shadow-xs`, `shadow-sm`, `shadow-lg`) where Litera's custom `--elevation-*` tokens apply, because default dark shadows vanish on `#18191d`.
  - Never fix dark-mode contrast defects by stacking ad-hoc `dark:` opacity overrides (`dark:bg-input/30`, `dark:hover:bg-accent/50`) inside components when semantic surface tokens (`--control`, `--control-hover`, `--*-subtle`) own light/dark parity.

---

## 2 · Style Architecture & Semantic Tokens

`src/index.css` is a pure `@import` manifest loading 7 domain sheets under `src/styles/`:

| Sheet | Responsibility |
|---|---|
| `src/styles/tokens.css` | `:root` / `.dark` / `data-accent` semantic tokens, `@theme`, `@theme inline`, concentric radii, diffused elevations, `@property` cover colors, z-index, safe-area & motion tokens |
| `src/styles/base.css` | `@layer base` defaults, global `:focus-visible` ring, pointer cursors, titlebar drag, `html.col-resizing`, `@utility no-scrollbar` |
| `src/styles/surfaces.css` | `.cover-ambient`, `.cover-sheen`, `.generated-cover`, `.reader-range`, `.reader-drawer-in` |
| `src/styles/prose.css` | `.prose` Markdown typography, `.katex-display`, `.mindmap-canvas .markmap` |
| `src/styles/chat.css` | `.chat-typing-dot`, `.message-actions`, `.chat-message-scroll`, `.chat-message-offscreen`, `.assistant-sheet-body` |
| `src/styles/mobile.css` | `.mobile-ui` / `.mobile-shell` IME positioning, mobile keyframes (`m-*`), View Transitions |
| `src/styles/scrollbar.css` | Fine-pointer desktop scrollbar (shared with EPUB Shadow DOM via `src/lib/reader-scrollbar.ts?raw`) |

### 2.1 Color System & Verified Contrast

| Group | Semantic Token | Light (`:root`) | Dark (`.dark`) | Role & Contrast Contract |
|---|---|---|---|---|
| **Shell & Surfaces** | `--sidebar` | `#f2f2f5` | `#101114` | Window base / navigation rail background (`15.84:1` / `16.55:1` primary; `5.08:1` / `6.98:1` muted) |
| | `--background` / `--card` | `#ffffff` | `#18191d` | Elevated main content surface (`17.70:1` / `15.39:1` primary; `5.68:1` / `6.49:1` muted) |
| | `--surface-subtle` | `#f8f8fa` | `#1d1f24` | Quiet grouped Settings/Stats/Guide card surface (`16.69:1` / `14.45:1` primary; `5.35:1` / `6.09:1` muted) |
| | `--control` / `--control-hover` | `#ffffff` / `#f5f5f8` | `#212329` / `#292c34` | Inputs, selects, outline buttons, stepper triggers (`17.70:1` / `13.77:1` primary; `5.68:1` / `5.81:1` muted) |
| | `--popover` | `#ffffff` | `#22242a` | Floating menus, dialogs, notices (lighter surface + bright rim in dark) |
| | `--secondary` / `--muted` | `#eeeef2` | `#272930` | Segmented/Tab/Stepper tracks, inline code bg (`15.30:1` / `12.73:1` primary; `4.91:1` / `5.37:1` muted) |
| | `--accent` | `#ececf0` | `#292b33` | Subtle hover/selection surface (not the brand hue) |
| | `--page` | `#ffffff` | `#18191d` | Reading viewport backdrop (isolated from accent; ink/highlights in `src/lib/reader-palette.ts`) |
| **Text** | `--foreground` | `#18181c` | `#eef0f4` | Primary text (`17.70:1` light / `15.39:1` dark on `--background`) |
| | `--muted-foreground` | `#666670` | `#9a9da8` | Secondary & metadata text (`>= 4.91:1` light / `>= 5.37:1` dark across all surfaces) |
| **Borders** | `--border` | `rgb(24 24 28 / 8%)` | `rgb(255 255 255 / 8%)` | Hairline structural separators |
| | `--input` | `rgb(24 24 28 / 13%)` | `rgb(255 255 255 / 13%)` | Form control borders & unchecked switch track |
| **Accents** (`data-accent`) | `--accent-cobalt` *(default)* | `#3b5bdb` | `#7c93f5` | Primary CTA, active indicator, focus ring (`5.67:1` / `6.61:1`; on subtle `4.93:1` / `5.32:1`) |
| | `--accent-violet` | `#6741d9` | `#a48bf5` | Alternate accent (`6.30:1` / `6.82:1`; on subtle `5.43:1` / `5.49:1`) |
| | `--accent-pine` | `#0b7a63` | `#3fc7a6` | Alternate accent (`5.28:1` / `8.93:1`; on subtle `4.61:1` / `7.02:1`) |
| | `--accent-amber` | `#a64e08` | `#f0a050` | Alternate accent (`5.65:1` / `8.85:1`; on subtle `4.89:1` / `6.95:1`) |
| | `--accent-graphite` | `#27272c` | `#e4e5ea` | Monochrome accent (`14.86:1` / `15.01:1`; on subtle `12.25:1` / `10.92:1`) |
| | `--primary-foreground` | `#ffffff` | `#101114` | Ink on `--primary` solid fill (light = white, dark = deep slate) |
| | `--primary-subtle` / `-border` | `10%` / `22%` mix with `--background` | `10%` / `24%` mix with `--background` | Tinted accent surface & border that follow all 5 accents (`>= 4.61:1` light, `>= 5.32:1` dark) |
| **Semantic Status** | `--destructive` | `#c62820` | `#f87171` | Destructive CTA & error text (`5.15:1` light subtle / `6.10:1` dark subtle) |
| | `--destructive-foreground` | `#ffffff` | `#101114` | Ink on `--destructive` solid fill |
| | `--destructive-subtle` / `-border` | `#fef2f2` / `#fecaca` | `#2a181a` / `#5c272c` | Error `Callout` / `Badge` surface |
| | `--success` | `#15803d` | `#4ade80` | Positive/completed status (`4.79:1` light subtle / `9.12:1` dark subtle) |
| | `--success-subtle` / `-border` | `#f0fdf4` / `#bbf7d0` | `#13261c` / `#1e4b33` | Success `Callout` / `Badge` surface |
| | `--warning` | `#b45309` | `#fbbf24` | Caution / paused / long-range warnings (`4.84:1` light subtle / `9.61:1` dark subtle) |
| | `--warning-subtle` / `-border` | `#fffbeb` / `#fde68a` | `#292012` / `#57411b` | Warning `Callout` / `Badge` surface |
| | `--star` | `#bf7e00` | `#fbbf24` | Starred icon indicator (icon-only, WCAG 1.4.11 UI pass) |
| **Cover Ambient** | `--cover-cta` / `-foreground` | `#ffffff` / `#18181c` | `#ffffff` / `#18181c` | High-contrast pill CTA on `.cover-ambient` hero cards (`17.70:1`) |
| **Data / Mind Map** | `--chart-1..5` | `var(--primary)` + 4 balanced hues | `var(--primary)` + 4 bright dark hues | Equal-perceptual-weight branches for Mind Map; `--stats-mark` aliases `--primary` |

### 2.2 Typography & CJK Rhythm

- **Interface Stack (`--font-sans`)**: `"Geist Variable", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", ui-sans-serif, system-ui, sans-serif`.
- **Assistant Stack (`--font-chat`)**: Defaults to `var(--font-sans)`; independently overridable via `src/lib/ui-chrome-font.ts`.
- **Adjustable Root Scale**: User-configurable `html` root `font-size` (`12px–20px`, default `16px`). Use `rem`-based Tailwind steps (`text-2xs` = `0.6875rem`, `text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`, `text-2xl`) so the entire UI scales proportionally.
- **Weights**: `400` normal body/controls, `500` interactive labels/buttons/tabs, `600` headings/titles. Never `< 400`.
- **Prose & CJK Leading**: Assistant `.prose` uses `line-height: 1.75` for CJK readability; Book page typography is isolated in `src/lib/reader-styles.ts`.

### 2.3 Spacing, Layout Bounds, Control Heights & Platform Split

- **Spacing Scale**: Standard Tailwind `4px` base scale (`1 = 4px`, `2 = 8px`, `3 = 12px`, `4 = 16px`, `6 = 24px`, `8 = 32px`, `12 = 48px`). Outer/group gaps visibly exceed inner label-to-control gaps.
- **Dual-Column Main-Area `max-width` Bounds**:
  - **Library main shelf** (beside fixed-width `LibrarySidebar`): `max-w-7xl` (`1280px`) centered.
  - **Reading stats page** (beside fixed-width sidebar): `max-w-5xl` (`1024px`) centered.
  - **Guide & Chat long-form prose streams** (beside `GuideNavRail` / `SessionList`): `max-w-[68ch]` (`45–75ch` comfortable reading measure) applied directly on scroll container children to preserve `content-visibility: auto`.
- **Control Heights**:
  - Desktop compact toolbar / inline pill: `h-6` (`24px`, `xs`), `h-7` (`28px`, `TabBar` `sm`), `h-8` (`32px`, `sm` / `Stepper`), `h-[34px]` (`NavItem`).
  - Desktop default input / button: `h-9` (`36px`, `default`) and `h-10` (`40px`, `lg`).
  - Mobile touch targets (`.mobile-ui`): minimum `h-9`–`h-11` (`36px–44px`, bottom-bar/sheet rows `>= 44–48px`).
- **Safe Areas & IME**: Mobile layouts consume `--safe-top`, `--safe-bottom`, `--safe-left`, `--safe-right`, `--keyboard-inset`, `--content-bottom`, and `--keyboard-safe-bottom`.

### 2.4 Concentric Radius, Elevation, Borders & Focus

- **Concentric Radius Scale** (`--radius: 0.75rem` / `12px`):
  - `rounded-xs` (`6px`): Micro `<kbd>` shortcut chips inside `12px` search bars (`12 - 6 = 6px`).
  - `rounded-sm` (`8px`): Inner concentric items inside `10–14px` containers (`SegmentedControl` / `TabBar` thumbs, `Stepper` `−/+` triggers, menu items, `xs` buttons, tooltips).
  - `rounded-md` (`10px`): Default controls (`Button`, `Input`, `Textarea`, `Select`, `NavItem`, `Stepper` outer track, Reader pill inner buttons).
  - `rounded-lg` (`12px`): `SegmentedControl` / `TabBar` outer tracks (`12 - 3 = 9/8px`), `Callout`, search bars.
  - `rounded-xl` (`14px`): Reader floating chrome pills (`14 - 4 = 10px`), `Popover`, `DropdownMenu`, `ContextMenu`, `Command`, Chapter recap cards.
  - `rounded-2xl` (`16px`): Top-level floating panels (`LibraryView`, Guide/Agent panes, Book pane), `ContinueReadingHero`, `Dialog`, `AlertDialog`, `Notice`, `ReaderSidePanel`, `ChatInput` composer, Reading Stats & Settings grouped cards.
  - `rounded-cover` (`6px`): Book covers only (soft tactile corner while keeping physical book silhouette).
  - `rounded-full`: Focal primary pill CTAs (`Button shape="pill"`), circular send/close icon buttons, `Badge` pills, progress tracks, switches, mobile CTAs.
- **Elevation (5 Semantic Levels)**:
  - `shadow-control`: Active segmented/tab thumbs, active nav items, switch/slider thumbs, stepper buttons (with subtle top inner highlight).
  - `shadow-card`: Grouped Settings/Stats cards, empty-state icon badges.
  - `shadow-soft`: Top-level floating content panels on `--sidebar`.
  - `shadow-cover` / `shadow-cover-hover`: Book cover resting & hover lift.
  - `shadow-float`: Dialogs, popovers, dropdown/context menus, floating notices, side panels, mobile sheets.
- **3-Tier Button Hierarchy (`Button`)**:
  1. **Primary** (`variant="default"`, `shape="pill"` for focal hero/import/send CTAs; `shape="default"` for form submits): Solid `--primary` fill with subtle top inner highlight — at most one per focal region/dialog.
  2. **Secondary** (`variant="outline"` or `variant="secondary"`): Supporting actions (`outline` uses `bg-control` / `hover:bg-control-hover`).
  3. **Tertiary / Quiet** (`variant="ghost"` or `variant="link"`): Toolbar icons, inline triggers, cancel/dismiss actions.
  4. **Destructive** (`variant="destructive"`): Reserved for confirmation dialogs (`AlertDialog`) or final delete actions; demote initial triggers in menus/lists to `ghost` + `text-destructive`.
- **Focus & Disabled Rules**:
  - `@layer base` (`src/styles/base.css`) enforces `:is(button, a, [role="button"], [role="tab"], select, summary):focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }`.
  - Styled primitives override via `outline-none` + `focus-visible:ring-[2|3px]`.

### 2.5 Layering (`z-index`) & Motion

- **z-index Scale**: `z-0` base, `z-10` sticky headers/inline reader prompts, `z-20` anchored overlays, `z-30` side drawers/sheets, `z-40` floating notices, `z-50` modal dialogs/menus/tooltips/bottom sheets, `z-[var(--z-lightbox)]` (`60`) fullscreen `ImageViewer`, `z-[var(--z-blocking)]` (`70`) window-closing scrim.
- **Motion Tokens**: `--ease-emphasized-decelerate`, `--ease-emphasized-accelerate`, `--ease-standard`; `--motion-fade` / `--motion-feedback` (`200ms`), `--motion-exit` (`230ms`), `--motion-enter` (`320ms`), `--motion-page` (`340ms`). All transitions respect `prefers-reduced-motion`.

---

## 3 · Component Index & State Matrix

### 3.1 Core Primitives (`src/components/ui/`)

| Component | Source | Variants / Sizes | Supported States | Token Bindings |
|---|---|---|---|---|
| **Button** | `src/components/ui/button.tsx` | `default`, `destructive`, `outline`, `secondary`, `ghost`, `link` × `xs`, `sm`, `default`, `lg`, `icon-*` × `shape`: `default`, `pill` | default, hover, active, focus-visible, disabled, aria-invalid | `--primary`, `--destructive`, `--control`, `--control-hover`, `--accent`, `--ring` |
| **Stepper** | `src/components/ui/stepper.tsx` | Unified concentric track (`h-8`, `rounded-md`) + `rounded-sm` `−/+` buttons + inline editable tabular input | default, focus-within, editing (Enter/Escape), min/max disabled | `--muted`, `--control`, `--control-hover`, `--border`, `--ring`, `shadow-control` |
| **Badge** | `src/components/ui/badge.tsx` | `neutral`, `primary`, `success`, `warning`, `destructive` × `xs`, `sm` | default, truncate edge | `--muted`, `--*-subtle`, `--*-border`, status inks |
| **Callout** | `src/components/ui/callout.tsx` | `info`, `success`, `warning`, `destructive` × `compact`, `default` | status/alert role, optional icon/action/dismiss, long wrapping copy | `--*-subtle`, `--*-border`, status inks |
| **TabBar** | `src/components/ui/tab-bar.tsx` | `pill`, `underline` × `sm`, `touch` | selected, idle, hover, disabled, focus-visible, Left/Right/Home/End keys | `--muted`, `--background`, `--primary`, `shadow-control` |
| **EmptyState** | `src/components/ui/empty-state.tsx` | `compact`, `default` × iconTone `primary`, `neutral` | empty + optional icon/description/action/children | `--primary-subtle`, `--primary`, `--surface-subtle`, `shadow-card` |
| **Skeleton** | `src/components/ui/skeleton.tsx` | Utility-sized placeholder | pulse loading (motion-reduce safe), `aria-hidden` | `--muted` |
| **NavItem** | `src/components/ui/nav-item.tsx` | Component + `NAV_ITEM_*` class exports (`h-[34px]`, `rounded-md`) | idle, hover, active (`aria-current="page"`), focus-visible, disabled, count | `--sidebar-accent`, `--primary`, `--muted-foreground`, `shadow-control` |
| **Input** | `src/components/ui/input.tsx` | `h-9`, `rounded-md` | default, placeholder, focus-visible, disabled, aria-invalid | `--control`, `--input`, `--ring`, `--destructive` |
| **Textarea** | `src/components/ui/textarea.tsx` | `min-h-16`, `rounded-md` | default, placeholder, focus-visible, disabled, aria-invalid | `--control`, `--input`, `--ring`, `--destructive` |
| **Select** | `src/components/ui/select.tsx` | Trigger `sm` / `default` (`rounded-md`), Content `rounded-xl`, Item `rounded-sm` | default, hover, open, focus-visible, disabled, aria-invalid | `--control`, `--control-hover`, `--input`, `--popover`, `--accent`, `--ring` |
| **Switch** | `src/components/ui/switch.tsx` | `h-5 w-9` | checked, unchecked, focus-visible, disabled | `--primary`, `--input`, `--background`, `shadow-control` |
| **Slider** | `src/components/ui/slider.tsx` | Horizontal / vertical | default, hover, focus-visible, disabled | `--primary`, `--muted`, `--ring`, `shadow-control` |
| **Label** | `src/components/ui/label.tsx` | Single style | default, peer-disabled | `--foreground` |
| **SegmentedControl** | `src/components/ui/segmented-control.tsx` | `size="default"` (`rounded-lg`/`rounded-sm`) / `"touch"` (`rounded-full`) | selected, idle, hover, focus-visible, keyboard arrows (`radiogroup`) | `--muted`, `--background`, `--foreground`, `shadow-control` |
| **Dialog** | `src/components/ui/dialog.tsx` | Centered modal (`rounded-2xl`) + `.m-page-dialog` mobile full-page | open, closed, circular close button, mobile IME-aware positioning | `--popover`, `shadow-float`, `z-50` |
| **AlertDialog** | `src/components/ui/alert-dialog.tsx` | Confirmation modal (`rounded-2xl`) | open, closed, destructive confirm | `--popover`, `shadow-float`, `z-50` |
| **Popover** | `src/components/ui/popover.tsx` | Anchored floating panel (`rounded-xl`) | open, closed | `--popover`, `shadow-float`, `z-50` |
| **DropdownMenu** | `src/components/ui/dropdown-menu.tsx` | Content `rounded-xl`, Items `rounded-sm`, `default` / `destructive` | open, focus, disabled, checked | `--popover`, `--accent`, `--destructive-subtle`, `shadow-float` |
| **ContextMenu** | `src/components/ui/context-menu.tsx` | Content `rounded-xl`, Items `rounded-sm`, `default` / `destructive` | open, focus, disabled | `--popover`, `--accent`, `--destructive-subtle`, `shadow-float` |
| **Tooltip / Tip** | `src/components/ui/tooltip.tsx` | `Tooltip*` + convenience `Tip` wrapper (`rounded-sm`) | open, closed | `--foreground`/`--background` inverted pill |
| **Command** | `src/components/ui/command.tsx` | Searchable list (`cmdk`, `rounded-xl` / `rounded-sm`) | empty, selected, disabled | `--popover`, `--accent`, `--muted-foreground` |

### 3.2 Shared App Chrome & Mobile Primitives

| Component | Source | Role | States Covered |
|---|---|---|---|
| **Notice / NoticeStack** | `src/components/Notice.tsx` | Desktop floating card (`rounded-2xl`) & mobile toast (`snackbar`), `info` / `error` | info, error, optional action + circular dismiss |
| **Chat EmptyState** | `src/components/chat/EmptyState.tsx` | Session empty state with starter prompts (composes `ui/EmptyState`) | empty, disabled |
| **MobileSheet** | `src/mobile/MobileSheet.tsx` | Radix modal bottom sheet (`rounded-t-[1.75rem]`) with swipe-to-dismiss & IME offset | open, closed, swipe-dismiss |
| **MobileAppBar** | `src/mobile/MobileAppBar.tsx` | Top navigation bar with safe-area padding | default, back/menu, actions |
| **MobileDrawer** | `src/mobile/MobileDrawer.tsx` | Left slide-in Library/Reader navigation drawer | open, closed |

### 3.3 Ongoing Maintenance Notes

- Specialized semantic `<button>` elements (Book cover hit targets, full-row list items, custom gesture bars) intentionally remain native buttons protected by the global `@layer base` `:focus-visible` ring.
- Multi-theme reading paper modes (e.g., Sepia / Paper switches in `reader-styles.ts`) remain intentionally deferred to a dedicated feature decision.
