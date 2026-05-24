import { useState } from "react";
import { multiplierRef, useGame } from "../store/gameStore";
import type { Transport } from "../ws/transport";

/**
 * Bet placement + cash-out panel.
 *
 * Optimistic UI patterns demonstrated:
 *   - placeBet(): immediately enter "placing" state; server ack/reject resolves.
 *   - cashOut(): immediately snapshot the multiplier at click time and enter
 *     "cashing_out". If the server confirms (cashout_ack), we render the win.
 *     If the server rejects because the round already crashed (race condition
 *     from Q2 of your quiz), we revert to "lost". This is the senior pattern:
 *     local UI is responsive, but the server remains authoritative.
 */
export function BetPanel({ transport }: { transport: Transport }) {
  const phase = useGame((s) => s.phase);
  const roundId = useGame((s) => s.roundId);
  const bet = useGame((s) => s.bet);
  const balance = useGame((s) => s.balance);
  const setBet = useGame((s) => s.setBet);
  const [amount, setAmount] = useState(10);

  const canPlaceBet = phase === "betting" && bet.status === "none";
  const canCashOut = phase === "running" && bet.status === "active";

  const placeBet = () => {
    if (!roundId || !canPlaceBet) return;
    if (amount <= 0 || amount > balance) return;
    setBet({ status: "placing", amount });
    transport.send({ type: "place_bet", roundId, amount });
  };

  const cashOut = () => {
    if (!roundId || !canCashOut) return;
    // Snapshot multiplier at the exact click — this is what the user "saw".
    // The server may rule otherwise; cashout_reject reverts the UI.
    const at = multiplierRef.current;
    setBet({ status: "cashing_out", amount: bet.amount, at });
    transport.send({ type: "cash_out", roundId });
  };

  return (
    <div className="bet-panel">
      <div className="balance">
        Balance: <strong>${balance.toFixed(2)}</strong>
      </div>

      <label className="field">
        <span>Stake</span>
        <input
          type="number"
          min={1}
          max={balance}
          value={amount}
          onChange={(e) => setAmount(Number(e.target.value))}
          disabled={bet.status !== "none"}
        />
      </label>

      {canPlaceBet && (
        <button className="btn primary" onClick={placeBet}>
          Place Bet ${amount}
        </button>
      )}
      {bet.status === "placing" && (
        <button className="btn primary" disabled>
          Placing…
        </button>
      )}
      {canCashOut && (
        <button className="btn cashout" onClick={cashOut}>
          Cash Out
        </button>
      )}
      {bet.status === "cashing_out" && (
        <button className="btn cashout" disabled>
          Cashing out @ {bet.at.toFixed(2)}x…
        </button>
      )}
      {bet.status === "cashed_out" && (
        <div className="result win">
          ✓ Won ${bet.payout.toFixed(2)} @ {bet.at.toFixed(2)}x
        </div>
      )}
      {bet.status === "lost" && (
        <div className="result loss">✗ Lost ${bet.amount.toFixed(2)}</div>
      )}
    </div>
  );
}
