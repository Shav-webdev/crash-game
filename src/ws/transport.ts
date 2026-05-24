import type { ClientMsg, ServerMsg } from "./messages";

/**
 * Abstraction over the transport (real WebSocket OR mock in-browser server).
 *
 * Keeping this interface narrow lets us swap transports without touching
 * store / hooks / components. The senior signal here is: write your app
 * against an interface, not against `window.WebSocket`.
 */
export interface Transport {
  /** Send a client -> server message. */
  send(msg: ClientMsg): void;
  /** Subscribe to server -> client messages. Returns an unsubscribe fn. */
  on(listener: (msg: ServerMsg) => void): () => void;
  /** Start the connection / round loop. */
  start(): void;
  /** Tear down — clear timers, close socket. */
  stop(): void;
}
