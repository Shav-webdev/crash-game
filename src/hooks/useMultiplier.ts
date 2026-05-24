import { useEffect, useState } from "react";
import { multiplierRef, useGame } from "../store/gameStore";

/**
 * Read the hot multiplier value into React, capped at 1 update per frame.
 *
 * Even if WS pushes 20 ticks per second, this component re-renders at most
 * 60 times per second — and only when the phase is "running". When the round
 * isn't running, we don't schedule rAF at all (zero idle cost).
 *
 * Trade-offs:
 *   - Cheaper alternative for very small displays: write directly to a DOM
 *     ref via element.textContent inside rAF, skipping React entirely.
 *   - More accurate alternative for charts: read multiplierRef directly
 *     inside the Canvas rAF loop (which CrashGraph does).
 */
export function useMultiplier(): number {
  const phase = useGame((s) => s.phase);
  const [m, setM] = useState<number>(multiplierRef.current);

  useEffect(() => {
    // Always reflect the latest known value on phase change.
    setM(multiplierRef.current);
    if (phase !== "running") return;

    let raf = 0;
    const loop = () => {
      setM(multiplierRef.current);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  return m;
}
