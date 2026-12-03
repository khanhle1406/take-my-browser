import { useEffect, useState, type RefObject } from "react";

export interface CursorAnchorSpec {
  selector: string;
  ax?: number;
  ay?: number;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Measures target elements inside a positioned stage container and writes
 * pixel CSS variables (`--cbu-<key>-x`, `--cbu-<key>-y`) onto the container
 * so CSS keyframe cursors always land dead-center on real DOM controls across
 * every viewport size and responsive breakpoint.
 */
export function useCursorVarAnchors(
  containerRef: RefObject<HTMLElement | null>,
  specs: Record<string, CursorAnchorSpec>,
  deps: readonly unknown[] = [],
  enabled = true
) {
  useEffect(() => {
    if (!enabled) return undefined;
    const container = containerRef.current;
    if (!container) return undefined;

    let rafId = 0;

    const measure = () => {
      const cRect = container.getBoundingClientRect();
      if (cRect.width < 1 || cRect.height < 1) return;

      let firstPoint: Point | null = null;
      for (const [key, spec] of Object.entries(specs)) {
        const el = container.querySelector<HTMLElement>(spec.selector);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        const x = r.left - cRect.left + r.width * (spec.ax ?? 0.5);
        const y = r.top - cRect.top + r.height * (spec.ay ?? 0.5);
        container.style.setProperty(`--cbu-${key}-x`, `${x.toFixed(1)}px`);
        container.style.setProperty(`--cbu-${key}-y`, `${y.toFixed(1)}px`);
        if (!firstPoint) firstPoint = { x, y };
      }

      if (firstPoint) {
        const p0x = Math.max(18, firstPoint.x - 36);
        const p0y = Math.max(18, firstPoint.y - 28);
        container.style.setProperty("--cbu-p0-x", `${p0x.toFixed(1)}px`);
        container.style.setProperty("--cbu-p0-y", `${p0y.toFixed(1)}px`);
      }
    };

    const schedule = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    };

    schedule();

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    if (ro) {
      ro.observe(container);
      for (const spec of Object.values(specs)) {
        const el = container.querySelector<HTMLElement>(spec.selector);
        if (el) ro.observe(el);
      }
    }

    window.addEventListener("resize", schedule, { passive: true });
    const fontsReady = document.fonts?.ready;
    if (fontsReady) {
      void fontsReady.then(schedule);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", schedule);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, enabled, ...deps]);
}

/**
 * Measures the exact pixel point of a single active selector relative to a
 * positioned stage container so a state-driven AgentCursor glides directly
 * onto the active button or badge with zero drift.
 */
export function useActiveCursorPoint(
  containerRef: RefObject<HTMLElement | null>,
  selector: string | null,
  ax = 0.5,
  ay = 0.5,
  deps: readonly unknown[] = [],
  enabled = true
): Point | null {
  const [point, setPoint] = useState<Point | null>(null);

  useEffect(() => {
    if (!enabled || !selector) return undefined;
    const container = containerRef.current;
    if (!container) return undefined;

    let rafId = 0;

    const measure = () => {
      const cRect = container.getBoundingClientRect();
      if (cRect.width < 1 || cRect.height < 1) return;
      const el = container.querySelector<HTMLElement>(selector);
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      const x = Math.round((r.left - cRect.left + r.width * ax) * 10) / 10;
      const y = Math.round((r.top - cRect.top + r.height * ay) * 10) / 10;
      setPoint((prev) => (prev && prev.x === x && prev.y === y ? prev : { x, y }));
    };

    const schedule = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    };

    schedule();

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    if (ro) {
      ro.observe(container);
      const el = container.querySelector<HTMLElement>(selector);
      if (el) ro.observe(el);
    }

    window.addEventListener("resize", schedule, { passive: true });
    const fontsReady = document.fonts?.ready;
    if (fontsReady) {
      void fontsReady.then(schedule);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", schedule);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, selector, ax, ay, enabled, ...deps]);

  return enabled && selector ? point : null;
}
