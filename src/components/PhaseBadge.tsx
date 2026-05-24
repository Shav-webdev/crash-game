import { useEffect, useState } from "react";
import { useGame } from "../store/gameStore";

/**
 * Phase indicator with a betting countdown.
 *
 * The countdown uses a 100ms interval — cheap, and not on the hot path.
 * If you wanted a smooth ms-precise countdown bar you'd use rAF instead.
 */
export function PhaseBadge() {
  const phase = useGame((s) => s.phase);
  const bettingEndsAt = useGame((s) => s.bettingEndsAt);
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (phase !== "betting") return;
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [phase]);

  if (phase === "betting" && bettingEndsAt) {
    const sec = Math.max(0, (bettingEndsAt - now) / 1000);
    return (
      <span className="phase betting">
        Betting open · {sec.toFixed(1)}s
      </span>
    );
  }
  if (phase === "running") return <span className="phase running">Running</span>;
  if (phase === "crashed") return <span className="phase crashed">Crashed</span>;
  return <span className="phase idle">Connecting…</span>;
}
