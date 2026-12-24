import type { HighlightColor } from "@/types/library";

// Reading-surface ink, footnote accents, highlight swatches, and mindmap fallbacks live here
// so foliate-js injected CSS and overlay renderers stay aligned with src/styles/tokens.css
// without coupling --page to chrome data-accent switching.
// See ADR 2026-12-24-style-system-foundation.

export const READER_THEME_PALETTE = {
  light: {
    ink: "#18181b",
    noterefAccent: "#3b5bdb",
  },
  dark: {
    ink: "#cfcfd4",
    link: "#7c93f5",
    noterefAccent: "#7c93f5",
    mark: "#f59e0b",
  },
} as const;

export const HIGHLIGHT_COLOR_HEX: Record<HighlightColor, string> = {
  yellow: "#fbbf24",
  green: "#4ade80",
  blue: "#60a5fa",
  pink: "#f472b6",
  orange: "#fb923c",
};

export const QUOTE_HIGHLIGHT_COLOR = "#fbbf24";
export const TTS_HIGHLIGHT_COLOR = "#7dd3fc";

export const MINDMAP_FALLBACK_THEME = {
  accent: "#3b5bdb",
  background: "#ffffff",
  foreground: "#18181b",
  muted: "#f4f4f5",
  mutedForeground: "#6b6b74",
} as const;
