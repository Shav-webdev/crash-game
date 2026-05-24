import { useMultiplier } from "../hooks/useMultiplier";
import { useGame } from "../store/gameStore";

/**
 * Large multiplier readout above the chart.
 *
 * Uses `useMultiplier` (rAF-batched) so we re-render at most once per frame,
 * not once per WS tick. Combined with React's reconciler skipping when text
 * actually doesn't change, this is essentially free.
 */
export function Multiplier() {
  const phase = useGame((s) => s.phase);
  const m = useMultiplier();

  if (phase === "betting" || phase === "idle") {
    return <div className="multiplier muted">—</div>;
  }
  return (
    <div className={`multiplier ${phase === "crashed" ? "crashed" : ""}`}>
      {m.toFixed(2)}
      <span className="x">x</span>
    </div>
  );
}
