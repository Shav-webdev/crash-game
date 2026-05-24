import { useEffect, useMemo } from "react";
import { MockServer } from "../ws/mockServer";
import type { Transport } from "../ws/transport";
import { multiplierRef, useGame } from "../store/gameStore";

/**
 * Wires the transport (server -> client messages) into the store.
 *
 * Note how each message branches into either:
 *   - a HOT path write (multiplierRef) for `tick`, OR
 *   - a COLD path setState for everything else (phase, history, bet, balance).
 *
 * Returns the transport so components can call .send() for client -> server.
 */
export function useGameSocket(): Transport {
  // Stable identity — created once per hook owner.
  const server = useMemo<Transport>(() => new MockServer(), []);

  useEffect(() => {
    const unsubscribe = server.on((msg) => {
      const s = useGame.getState();
      console.log({s, msg});
      switch (msg.type) {
        case "round_start": {
          s.setPhase("betting");
          s.setRound(msg.roundId, msg.bettingEndsAt);
          s.setBet({ status: "none" });
          multiplierRef.current = 1.0;
          break;
        }

        case "running": {
          s.setPhase("running");
          // Promote "placing" -> "active" on round start.
          if (s.bet.status === "placing") {
            s.setBet({ status: "active", amount: s.bet.amount });
          }
          break;
        }

        case "tick": {
          // HOT PATH — no setState. rAF consumers will pick this up
          // on the next animation frame.
          multiplierRef.current = msg.multiplier;
          break;
        }

        case "crashed": {
          s.setPhase("crashed");
          multiplierRef.current = msg.final;
          s.pushHistory({ roundId: msg.roundId, crashedAt: msg.final });
          // If we were holding a bet that didn't cash out, it's lost.
          if (s.bet.status === "active" || s.bet.status === "cashing_out") {
            s.setBet({ status: "lost", amount: s.bet.amount });
            s.setBalance(s.balance - s.bet.amount);
          }
          break;
        }

        case "bet_ack": {
          // Already reflected optimistically; nothing else to do here.
          // In production we'd reconcile server timestamps / IDs.
          break;
        }

        case "bet_reject": {
          s.setBet({ status: "none" });
          break;
        }

        case "cashout_ack": {
          if (
            s.bet.status === "cashing_out" ||
            s.bet.status === "active"
          ) {
            s.setBet({
              status: "cashed_out",
              amount: s.bet.amount,
              at: msg.multiplier,
              payout: msg.payout,
            });
            // Net: subtract stake, add payout.
            s.setBalance(s.balance - s.bet.amount + msg.payout);
          }
          break;
        }

        case "cashout_reject": {
          // Server denied (e.g., already crashed). Revert optimistic UI.
          if (s.bet.status === "cashing_out") {
            s.setBet({ status: "lost", amount: s.bet.amount });
            s.setBalance(s.balance - s.bet.amount);
          }
          break;
        }
      }
    });

    server.start();
    return () => {
      unsubscribe();
      server.stop();
    };
  }, [server]);

  return server;
}
