import type { PointerEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { detectDesktopOs, usesCustomWindowControls } from "@/lib/platform";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export const TITLEBAR_DRAG_THRESHOLD_PX = 4;
export const MACOS_TRAFFIC_LIGHT_INSET_CLASS = "pl-[84px]";
const DOUBLE_CLICK_WINDOW_MS = 500;
const DOUBLE_CLICK_DISTANCE_SQ_PX = 100; // 10px

type TitlebarDragSession = {
  pointerId: number;
  startX: number;
  startY: number;
  dragging: boolean;
};

type LastPointerDown = {
  time: number;
  x: number;
  y: number;
};

interface TitlebarClassOptions {
  /** Rule under the bar; off where tone alone separates it from content. */
  bordered?: boolean;
  /** Leave room for the macOS traffic lights; off for a bar that does not
      start at the window's left edge. */
  trafficLightInset?: boolean;
}

export function titlebarClassName({
  bordered = true,
  trafficLightInset = true,
}: TitlebarClassOptions = {}): string {
  const needsMacInset = trafficLightInset && detectDesktopOs() === "macos";
  return cn(
    "flex h-12 shrink-0 items-center gap-3",
    bordered && "border-b",
    needsMacInset ? `${MACOS_TRAFFIC_LIGHT_INSET_CLASS} min-h-[48px] pr-4` : "px-4",
  );
}

export function useMacFullscreen(override?: boolean): boolean {
  const isMac = detectDesktopOs() === "macos";
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (override !== undefined || !isMac) {
      setFullscreen(false);
      return;
    }

    let disposed = false;
    let unlisten: (() => void) | undefined;
    let win: ReturnType<typeof getCurrentWindow>;
    try {
      win = getCurrentWindow();
    } catch {
      return;
    }

    const sync = () => {
      if (!win || typeof win.isFullscreen !== "function") return;
      try {
        void Promise.resolve(win.isFullscreen()).then(
          (value) => {
            if (!disposed) setFullscreen(Boolean(value));
          },
          () => {},
        );
      } catch {
        // Ignore unavailable window API in tests or non-Tauri contexts.
      }
    };

    sync();

    if (win && typeof win.onResized === "function") {
      try {
        void Promise.resolve(win.onResized(sync)).then(
          (fn) => {
            if (disposed) fn?.();
            else unlisten = fn;
          },
          () => {},
        );
      } catch {
        // Ignore unavailable listener API in tests or non-Tauri contexts.
      }
    }

    window.addEventListener("resize", sync);
    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener("resize", sync);
    };
  }, [isMac, override]);

  return override !== undefined ? override : isMac && fullscreen;
}

export function shouldStartTitlebarDrag(dx: number, dy: number): boolean {
  return dx * dx + dy * dy >= TITLEBAR_DRAG_THRESHOLD_PX * TITLEBAR_DRAG_THRESHOLD_PX;
}

export function useTitlebarWindowDrag() {
  const sessionRef = useRef<TitlebarDragSession | null>(null);
  // Track double-click ourselves: Windows WebView2 may report detail=1 for the
  // second pointerdown when pointer capture was set on the first click.
  const lastDownRef = useRef<LastPointerDown | null>(null);

  const onPointerDown = useCallback((event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const now = Date.now();
    const last = lastDownRef.current;
    if (
      last !== null &&
      now - last.time < DOUBLE_CLICK_WINDOW_MS &&
      (event.clientX - last.x) ** 2 + (event.clientY - last.y) ** 2 <
        DOUBLE_CLICK_DISTANCE_SQ_PX
    ) {
      event.preventDefault();
      sessionRef.current = null;
      // Reset so a triple-click does not trigger maximize twice.
      lastDownRef.current = null;
      void getCurrentWindow().toggleMaximize();
      return;
    }
    lastDownRef.current = { time: now, x: event.clientX, y: event.clientY };
    sessionRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }, []);

  const onPointerMove = useCallback((event: PointerEvent<HTMLElement>) => {
    const session = sessionRef.current;
    if (!session || session.dragging || event.pointerId !== session.pointerId) return;
    if (!shouldStartTitlebarDrag(event.clientX - session.startX, event.clientY - session.startY)) {
      return;
    }
    session.dragging = true;
    void getCurrentWindow().startDragging();
  }, []);

  const endSession = useCallback((event: PointerEvent<HTMLElement>) => {
    const session = sessionRef.current;
    if (!session || event.pointerId !== session.pointerId) return;
    sessionRef.current = null;
  }, []);

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: endSession,
    onPointerCancel: endSession,
  };
}

export function WindowControls() {
  const { t } = useT();
  if (!usesCustomWindowControls()) return null;

  return (
    <div className="flex items-center gap-0.5 text-muted-foreground">
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t("window.minimize")}
        onClick={() => void getCurrentWindow().minimize()}
      >
        <Minus />
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t("window.maximize")}
        onClick={() => void getCurrentWindow().toggleMaximize()}
      >
        <Square />
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t("window.close")}
        className="hover:bg-destructive/90 hover:text-white"
        // close() raises CloseRequested so App can flush; destroy() would skip it.
        onClick={() => void getCurrentWindow().close()}
      >
        <X />
      </Button>
    </div>
  );
}
