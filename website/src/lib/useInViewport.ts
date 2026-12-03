import { useEffect, useRef, useState } from "react";

/**
 * Pause self-contained card demos when scrolled off-screen (matching ramp.com's
 * IntersectionObserver + freezeOnOffscreen pattern) while remaining active
 * regardless of OS `prefers-reduced-motion`.
 */
export function useInViewport<T extends Element = HTMLDivElement>(threshold = 0.15) {
  const ref = useRef<T>(null);
  const [isIntersecting, setIsIntersecting] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver !== "function") return undefined;

    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsIntersecting(entry ? entry.isIntersecting : true);
      },
      { threshold }
    );
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [threshold]);

  return { ref, isIntersecting };
}
