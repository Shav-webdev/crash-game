# Crash Game — Senior React Practice Project

A reference implementation of an Aviator-style "crash" game built with React 18 + TypeScript + Vite + Zustand. It runs entirely in the browser using a mock authoritative server, so there's nothing to spin up beyond `npm install`.

The point of this repo is not the game — it's a deliberate showcase of the patterns a Senior React Developer is expected to know cold in a real-time iGaming role: WebSocket transport with reconnection, hot/cold path separation, Canvas rendering on `requestAnimationFrame`, optimistic UI with server reconciliation, and selector-based state subscriptions instead of broadcast Context.

## Run it

```bash
npm install
npm run dev
# open http://localhost:5173
```

Other scripts: `npm run build`, `npm run typecheck`.

## What you'll see

A 5s betting window → multiplier running phase → crash → repeat. Place a bet during the betting window, watch the multiplier climb, click **Cash Out** before it crashes to win `stake × multiplier`. Round history is color-coded at the bottom.

The chart is drawn on Canvas via `requestAnimationFrame`. The multiplier text updates at most once per frame. The store doesn't know the multiplier exists.

## Architecture

```
┌──────────────────┐   server msgs    ┌────────────────────┐
│   MockServer     │ ──────────────▶  │  useGameSocket     │
│  (authoritative  │                  │  (router/reducer)  │
│   round loop)    │ ◀──────────────  │                    │
└──────────────────┘   client msgs    └─────────┬──────────┘
                                                │
                          ┌─────────────────────┼─────────────────┐
                          │                     │                 │
                          ▼ HOT (every 50ms)    ▼ COLD (rare)     │
                  ┌───────────────┐   ┌────────────────────┐      │
                  │ multiplierRef │   │ Zustand store      │      │
                  │ (plain object)│   │ phase, bet,        │      │
                  └───────┬───────┘   │ history, balance   │      │
                          │           └──────────┬─────────┘      │
                          │                      │                │
              read inside rAF              selector subscriptions │
                          │                      │                │
                          ▼                      ▼                │
                  ┌───────────────┐   ┌────────────────────┐      │
                  │ CrashGraph    │   │ BetPanel ◀─────────┼──────┘
                  │ (Canvas+rAF)  │   │ History            │   send()
                  │ Multiplier    │   │ PhaseBadge         │
                  └───────────────┘   └────────────────────┘
```

## File map

| File | Role |
|---|---|
| `src/ws/messages.ts` | Wire protocol — discriminated unions for client/server messages |
| `src/ws/transport.ts` | `Transport` interface — what every WS implementation must offer |
| `src/ws/mockServer.ts` | In-browser authoritative round loop (betting → running → crashed) |
| `src/ws/reliableSocket.ts` | Reference real-WS client with exponential backoff + heartbeat + send buffer |
| `src/store/gameStore.ts` | Zustand cold store + module-level `multiplierRef` for the hot path |
| `src/hooks/useGameSocket.ts` | Wires server messages into store / hot ref |
| `src/hooks/useMultiplier.ts` | Reads hot ref into React, rAF-batched (max once per frame) |
| `src/utils/rafBatch.ts` | Generic per-frame coalescer for high-frequency event streams |
| `src/components/CrashGraph.tsx` | Canvas chart, rAF render loop, DPR-aware |
| `src/components/Multiplier.tsx` | Big numeric readout, GPU layer via `will-change: transform` |
| `src/components/BetPanel.tsx` | Optimistic place-bet / cash-out + server reconciliation |
| `src/components/History.tsx` | Recent rounds chip list (cap 20) |
| `src/components/PhaseBadge.tsx` | Phase indicator + betting countdown |

## Patterns demonstrated — and how to talk about them

### 1. Hot path / cold path separation

The multiplier ticks every 50ms. If we routed those through React state, the entire subtree subscribing to it would reconcile ~20 times/sec.

**Cold path** (Zustand store): `phase`, `bet`, `history`, `balance`. Updated when the round transitions or a bet event happens — a few times per round.

**Hot path** (`multiplierRef`): a module-level mutable object. WS handlers write to it; the Canvas `rAF` loop and `useMultiplier` read from it. React's reconciler is bypassed entirely for the value.

> *Interview line:* "I keep ultra-hot values out of React state. The multiplier lives in a module ref, the Canvas loop reads it inside `requestAnimationFrame`, and the only React touch is once-per-frame in the text display via a rAF-batched `setState`."

### 2. Authoritative server, optimistic client

`MockServer` is the source of truth for the multiplier and the crash time. The client never extrapolates the multiplier for game-critical decisions.

`BetPanel` shows the optimistic pattern: clicking Cash Out immediately renders `cashing_out @ 2.10x`, but the actual win/loss is decided by `cashout_ack` / `cashout_reject` from the server. This is exactly Q2 of the screening test.

> *Interview line:* "Backend remains authoritative. The frontend renders a snapshot of what the user saw at click time, then reconciles on the server response — if the server rules a late cash-out is a loss, we revert."

### 3. WebSocket transport behind an interface

`Transport` is the surface every implementation exposes. `MockServer` implements it; `ReliableSocket` implements it. Swapping in a real backend is one line in `useGameSocket.ts`. Nothing else changes.

`ReliableSocket` shows the senior touches:
- Exponential backoff with jitter (1s, 2s, 4s … capped at 30s, plus randomness)
- Heartbeat every 20s to keep proxies from killing idle connections
- Send buffer — messages issued while disconnected are flushed on reconnect, so a cash-out click during a flap isn't silently dropped

> *Interview line:* "Backoff with jitter so a thousand clients don't all reconnect at the same millisecond. Heartbeat detects half-open links the OS hasn't surfaced. A send buffer keeps user actions during a flap from being lost."

### 4. Canvas rendering inside rAF

`CrashGraph` is a single `<canvas>` element. The render loop runs in `requestAnimationFrame`, reads `multiplierRef.current`, draws grid + curve + crashed overlay. React only re-runs the `useEffect` when `phase` changes — once per round, not per tick.

Key details:
- `devicePixelRatio` scaling so it's not blurry on Retina
- Point buffer capped at one record per ~50ms (bounds memory for long rounds)
- `dt`-based math via `performance.now()` for frame-rate independence
- Loop is cancelled in cleanup

> *Interview line:* "React owns state and UI controls. Canvas owns pixels. Crossing that boundary on every tick is what kills performance."

### 5. Selector-based subscriptions, not Context

Every component subscribes to its slice via Zustand selectors (`useGame(s => s.phase)`). When `bet` changes, `History` doesn't re-render. If we'd put all of this in a Context, every consumer would invalidate on every change. This is Q10 of the screening test.

> *Interview line:* "Context fans out invalidation to all consumers. Selector-based stores fan it out only to consumers of the changed slice. At hundreds of updates per second the difference is decisive."

### 6. rAF batching for bursty streams

`utils/rafBatch.ts` is a generic coalescer: push N events, the flush callback fires once per frame with the batch. The crash game itself doesn't strictly need it (we only coalesce the multiplier, which is a single value — we just overwrite), but it's the right tool for a live leaderboard or order book where you can't drop messages but you also can't dispatch on every one.

> *Interview line:* "For bursty streams I batch events into a per-frame buffer and dispatch once on the next rAF. That collapses 100 messages into 1 store commit."

### 7. Browser rendering pipeline awareness

CSS animations animate `transform` and `opacity` only — both run on the compositor, no layout/paint. `will-change` on the multiplier overlay promotes it to its own GPU layer.

> *Interview line:* "Layout → Paint → Composite is the pipeline. I keep animations on the compositor by animating only transform and opacity, and I use `will-change` sparingly — every promoted layer costs memory."

## Concepts to extend on (study TODOs)

These are great prompts to practice on top of this scaffold — both as muscle memory and as "what would you do next?" answers in the interview.

1. **Auto-cashout** — let the user enter a target multiplier (e.g., 2.0x) and have the client send `cash_out` automatically when `multiplierRef.current >= target`. Decide: trigger inside the WS tick handler, or inside a rAF loop? (rAF is smoother, WS handler is more responsive.)

2. **Reconnect resilience** — swap `MockServer` with `ReliableSocket`, point it at a Node WS server you write in `server/` (use `ws` package), and test killing the server mid-round. The UI should recover state from a `snapshot` message on reconnect.

3. **Round snapshot on connect** — add a `snapshot` server message that includes current phase, roundId, and time remaining. Replay any in-flight round on reconnect instead of starting from scratch.

4. **Virtualized history** — replace the 20-item cap with a virtualized list (react-window) showing 1000+ rounds. Measure scroll FPS.

5. **WebGL renderer** — port `CrashGraph` to PixiJS for the curve and a particle trail. Compare frame timings in Chrome Performance.

6. **OffscreenCanvas** — move the curve render loop into a Web Worker via `OffscreenCanvas`. The main thread stays free for React even under heavy load.

7. **Unit tests** — pure functions like `multiplierAt` and the state transitions in `useGameSocket` are easy targets. Add Vitest + a couple of tests.

8. **E2E test with mocked WS** — Playwright + a deterministic mock server (fixed crash time). Assert that the optimistic cash-out reverts on `cashout_reject`.

9. **Network panel discipline** — open DevTools → Performance → record a round → confirm <16ms frame times, no long tasks, no layout thrashing. Take a screenshot for your portfolio.

10. **Memo audit** — wrap each component in `React.memo`, log every render, then verify only the components whose subscribed slice changed actually re-rendered. Document what you see.

## What to mention in the interview

Pull the talking points from the section above. If the recruiter asks you to walk through "a real-time UI you built", you can describe this exact project as a personal practice piece — the architecture decisions are real and defensible.

If they give you a test task that's a crash/aviator clone or a live odds widget, this scaffold IS the answer. Copy the directory, rename, and adapt.

## Stack

- **React 18.3** — concurrent renderer, strict mode on
- **TypeScript 5.6** — `strict: true`, `noUncheckedIndexedAccess: true`
- **Vite 5** — dev server + build
- **Zustand 4.5** — selector-based external store
- No CSS framework — vanilla CSS variables, ~200 lines

## License

MIT — use it however you want for your own practice and interviews.
