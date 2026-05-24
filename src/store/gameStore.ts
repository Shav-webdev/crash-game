import { create } from "zustand";

/**
 * Cold-path state: everything that changes at a HUMAN-perceivable rate.
 * (phase changes, bets placed, history pushed, balance updated).
 *
 * The HOT value — the multiplier — lives outside React in `multiplierRef`
 * below. Hot-path values never go through setState, because at 50ms ticks
 * we'd trigger ~20 reconciliations per second per consumer. Instead, the
 * Canvas + Multiplier components read from the ref inside their own rAF
 * loop, so render frequency is bounded by the display (60–144Hz).
 *
 * This is the same hot/cold split you'd defend in interview Q5/Q10 of the
 * test you just took.
 */

export type Phase = "idle" | "betting" | "running" | "crashed";

export type HistoryEntry = {
  roundId: string;
  crashedAt: number;
};

export type BetState =
  | { status: "none" }
  | { status: "placing"; amount: number }
  | { status: "active"; amount: number }
  | { status: "cashing_out"; amount: number; at: number }
  | { status: "cashed_out"; amount: number; at: number; payout: number }
  | { status: "lost"; amount: number };

export interface GameState {
  phase: Phase;
  roundId: string | null;
  bettingEndsAt: number | null;
  bet: BetState;
  balance: number;
  history: HistoryEntry[];

  setPhase: (p: Phase) => void;
  setRound: (id: string, bettingEndsAt: number) => void;
  setBet: (b: BetState) => void;
  pushHistory: (h: HistoryEntry) => void;
  setBalance: (b: number) => void;
}

export const useGame = create<GameState>((set) => ({
  phase: "idle",
  roundId: null,
  bettingEndsAt: null,
  bet: { status: "none" },
  balance: 1000,
  history: [],

  setPhase: (phase) => set({ phase }),
  setRound: (roundId, bettingEndsAt) => set({ roundId, bettingEndsAt }),
  setBet: (bet) => set({ bet }),
  pushHistory: (h) =>
    set((s) => ({ history: [h, ...s.history].slice(0, 20) })),
  setBalance: (balance) => set({ balance }),
}));

/**
 * HOT PATH — written by WebSocket "tick" messages, read by rAF render loops.
 *
 * Plain mutable object (not state, not ref'd to a component). The rendering
 * pipeline (Canvas + Multiplier hook) reads this every animation frame.
 *
 * Why a module-level object instead of a React ref?
 *   - We need a single source of truth shared across components.
 *   - useRef would couple the value to a component lifecycle.
 *   - React Context would broadcast — exactly what we're trying to avoid.
 */
export const multiplierRef = { current: 1.0 };
