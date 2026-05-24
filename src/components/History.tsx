import { useGame } from "../store/gameStore";

/**
 * Recent rounds — color-coded by crash multiplier.
 *
 * For a real leaderboard with thousands of entries you'd virtualize this list
 * (react-window) — here we cap to the last 20 in the store, so the DOM cost
 * is negligible.
 */
export function History() {
  const history = useGame((s) => s.history);

  return (
    <div className="history">
      <h3>Recent rounds</h3>
      {history.length === 0 ? (
        <p className="muted">No rounds yet…</p>
      ) : (
        <ul>
          {history.map((h) => (
            <li
              key={h.roundId}
              className={
                h.crashedAt < 1.5
                  ? "low"
                  : h.crashedAt > 5
                    ? "high"
                    : "mid"
              }
            >
              {h.crashedAt.toFixed(2)}x
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
