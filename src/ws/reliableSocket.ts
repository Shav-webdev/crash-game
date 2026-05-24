import type { ClientMsg, ServerMsg } from "./messages";
import type { Transport } from "./transport";

/**
 * Production-style WebSocket client with:
 *   - exponential backoff + jitter on disconnect
 *   - heartbeat ping every 20s to keep proxies / load balancers from killing
 *     idle connections
 *   - send buffer (messages queued while disconnected are flushed on reconnect)
 *   - listener fan-out (same interface as MockServer)
 *
 * NOT WIRED INTO THE APP — kept as a reference / study aid. To use, replace
 * `new MockServer()` in `useGameSocket.ts` with:
 *
 *   new ReliableSocket("wss://your-backend/crash");
 *
 * Talk track for the interview:
 *   "Reconnect with exponential backoff + jitter so 1k clients don't all
 *    reconnect at the same millisecond. Heartbeat detects dead links the OS
 *    hasn't surfaced yet. Outbound messages buffer while reconnecting so a
 *    cash-out click during a flap isn't silently dropped."
 */
export class ReliableSocket implements Transport {
  private ws: WebSocket | null = null;
  private retries = 0;
  private heartbeat: number | null = null;
  private listeners = new Set<(msg: ServerMsg) => void>();
  private sendBuffer: ClientMsg[] = [];
  private closedByUser = false;

  constructor(private readonly url: string) {}

  start(): void {
    this.closedByUser = false;
    this.connect();
  }

  stop(): void {
    this.closedByUser = true;
    this.clearHeartbeat();
    this.ws?.close();
    this.ws = null;
  }

  on(listener: (msg: ServerMsg) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(msg: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else {
      this.sendBuffer.push(msg);
    }
  }

  // --- internals ---

  private connect() {
    if (this.closedByUser) return;
    this.ws = new WebSocket(this.url);

    this.ws.onopen = () => {
      this.retries = 0;
      this.startHeartbeat();
      // Flush queued messages from the disconnect window.
      for (const m of this.sendBuffer) this.ws!.send(JSON.stringify(m));
      this.sendBuffer = [];
    };

    this.ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data) as ServerMsg;
        for (const l of this.listeners) l(msg);
      } catch {
        // ignore malformed frames (or surface to telemetry)
      }
    };

    this.ws.onclose = () => {
      this.clearHeartbeat();
      if (this.closedByUser) return;
      // Exponential backoff with jitter: 0–1s * 2^n, capped at 30s.
      const base = Math.min(1000 * 2 ** this.retries++, 30_000);
      const jitter = Math.random() * base * 0.3;
      window.setTimeout(() => this.connect(), base + jitter);
    };

    this.ws.onerror = () => {
      // onerror always fires before onclose for connection-level errors —
      // we let onclose handle the reconnect to avoid double-scheduling.
      this.ws?.close();
    };
  }

  private startHeartbeat() {
    this.clearHeartbeat();
    this.heartbeat = window.setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        // Cheap empty frame; in production this would be { type: "ping" } and
        // the server replies with { type: "pong" } so we can detect dead links.
        this.ws.send(JSON.stringify({ type: "ping" }));
      }
    }, 20_000);
  }

  private clearHeartbeat() {
    if (this.heartbeat !== null) {
      window.clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }
}
