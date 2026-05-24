import type { ClientMsg, RoundId, ServerMsg } from "./messages";
import type { Transport } from "./transport";

type Phase = "betting" | "running" | "crashed";

/**
 * In-browser fake "server" — authoritative round loop.
 *
 * Why this design:
 *   - The MULTIPLIER originates here, not in the client. Real iGaming systems
 *     are server-authoritative for fairness and anti-cheat. The client must
 *     never compute its own multiplier and use it as truth — at most it
 *     interpolates between ticks for visual smoothness.
 *   - Round phases: betting (5s) -> running (until crash) -> crashed (3s) -> ...
 *   - Tick rate: 50ms (matches "every 50–100ms" in the JD).
 *   - Crash distribution: exponential — short rounds are common, long ones rare.
 *
 * To swap in a real backend later, implement Transport against a real WebSocket
 * (see reliableSocket.ts) — the rest of the app does not change.
 */
export class MockServer implements Transport {
  private listeners = new Set<(msg: ServerMsg) => void>();
  private phase: Phase = "betting";
  private roundId: RoundId = "";
  private startedAt = 0;
  private crashAt = 0; // seconds from startedAt
  private tickInterval: number | null = null;
  private phaseTimeout: number | null = null;
  private running = false;

  // per-round bookkeeping
  private bets = new Map<RoundId, number>();
  private cashedOut = new Set<RoundId>();

  // --- Transport interface ---

  start(): void {
    if (this.running) return;
    this.running = true;
    this.beginBettingPhase();
  }

  stop(): void {
    this.running = false;
    if (this.tickInterval !== null) {
      window.clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
    if (this.phaseTimeout !== null) {
      window.clearTimeout(this.phaseTimeout);
      this.phaseTimeout = null;
    }
  }

  on(listener: (msg: ServerMsg) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(msg: ClientMsg): void {
    switch (msg.type) {
      case "place_bet":
        this.handlePlaceBet(msg);
        return;
      case "cash_out":
        this.handleCashOut(msg);
        return;
    }
  }

  // --- Handlers ---

  private handlePlaceBet(msg: Extract<ClientMsg, { type: "place_bet" }>) {
    if (this.phase !== "betting" || msg.roundId !== this.roundId) {
      this.emit({
        type: "bet_reject",
        roundId: msg.roundId,
        reason: "betting_closed",
      });
      return;
    }
    this.bets.set(msg.roundId, msg.amount);
    this.emit({ type: "bet_ack", roundId: msg.roundId, amount: msg.amount });
  }

  private handleCashOut(msg: Extract<ClientMsg, { type: "cash_out" }>) {
    if (this.phase !== "running" || msg.roundId !== this.roundId) {
      this.emit({
        type: "cashout_reject",
        roundId: msg.roundId,
        reason: "round_not_running",
      });
      return;
    }
    if (this.cashedOut.has(msg.roundId)) {
      this.emit({
        type: "cashout_reject",
        roundId: msg.roundId,
        reason: "already_cashed_out",
      });
      return;
    }
    const m = this.currentMultiplier();
    const amount = this.bets.get(msg.roundId) ?? 0;
    this.cashedOut.add(msg.roundId);
    this.emit({
      type: "cashout_ack",
      roundId: msg.roundId,
      multiplier: m,
      payout: m * amount,
    });
  }

  // --- Phase loop ---

  private beginBettingPhase() {
    if (!this.running) return;
    this.phase = "betting";
    this.roundId = crypto.randomUUID();
    this.cashedOut.clear();
    this.bets.clear();

    const bettingEndsAt = Date.now() + 5000;
    this.emit({
      type: "round_start",
      roundId: this.roundId,
      bettingEndsAt,
    });

    this.phaseTimeout = window.setTimeout(() => this.beginRunningPhase(), 5000);
  }

  private beginRunningPhase() {
    if (!this.running) return;
    this.phase = "running";
    this.startedAt = performance.now();
    // Inverse-CDF sampling from Exp(λ=0.5) → mean crash time ~2s.
    // P(crash > t) = e^(-0.5 t)
    this.crashAt = -Math.log(Math.random()) / 0.5;
    this.emit({
      type: "running",
      roundId: this.roundId,
      startedAt: Date.now(),
    });

    this.tickInterval = window.setInterval(() => {
      if (!this.running) return;
      const t = (performance.now() - this.startedAt) / 1000;
      if (t >= this.crashAt) {
        const final = this.multiplierAt(this.crashAt);
        this.phase = "crashed";
        if (this.tickInterval !== null) {
          window.clearInterval(this.tickInterval);
          this.tickInterval = null;
        }
        this.emit({
          type: "crashed",
          roundId: this.roundId,
          final,
          t: this.crashAt,
        });
        this.phaseTimeout = window.setTimeout(
          () => this.beginBettingPhase(),
          3000,
        );
        return;
      }
      this.emit({
        type: "tick",
        roundId: this.roundId,
        multiplier: this.multiplierAt(t),
        t,
      });
    }, 50);
  }

  // --- Utils ---

  private currentMultiplier(): number {
    const t = (performance.now() - this.startedAt) / 1000;
    return this.multiplierAt(Math.min(t, this.crashAt));
  }

  /** M(t) = e^(0.06 * t * 1000ms / 100ms) — gentle exponential, similar to Aviator. */
  private multiplierAt(t: number): number {
    return Math.exp(0.5 * t);
  }

  private emit(msg: ServerMsg) {
    // Simulate ~5ms network latency so the UI sees async behavior.
    window.setTimeout(() => {
      for (const l of this.listeners) l(msg);
    }, 5);
  }
}
