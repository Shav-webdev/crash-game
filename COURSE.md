# Real-Time iGaming Frontend — Interview-Eve Deep Dive

A focused course for a Senior React Developer interview with a build-from-scratch test task. Built around three areas: **real-time / WebSockets**, **rendering performance**, and **animations (Canvas/WebGL)**. Each module explains the concept, then applies it — usually by extending the `crash-game` scaffold in this folder.

---

## How to use this tonight

You have one evening. Don't try to read everything. Follow the time-boxed plan, do the drills out loud (explain to an empty room — that rehearses interview delivery), and skim the cheat sheets last thing before bed and first thing in the morning.

The single most important realization: **a senior is not someone who knows more APIs. A senior is someone who reaches for the right architecture under time pressure and can explain the trade-off.** This course drills the *why*, because the test task tomorrow rewards judgment, not trivia.

---

## Tonight's plan (≈ 5 hours)

If you have less time, do Block 1, Block 5, and the cheat sheets — skip the rest.

| Block | Time | What |
|---|---|---|
| 1 | 45 min | **Module 1 — WebSockets.** Read, then do Drill 1 (auto-reconnect already in scaffold — trace it). |
| 2 | 60 min | **Module 2 — Rendering performance.** Read, then do Drill 2 (render-count audit on the scaffold). |
| 3 | 45 min | **Module 3 — Animations.** Read, then do Drill 3 (frame-rate-independent multiplier). |
| 4 | 45 min | **Module 4 — Test-task playbook.** Read carefully. Pre-stage your Vite template (Drill 4). |
| 5 | 30 min | **Module 5 — Rapid-fire Q&A.** Answer each out loud. |
| 6 | 30 min | **Run the scaffold.** `npm run dev`, open DevTools Performance, record a round, look at the flame chart. |
| — | 15 min | Skim **cheat sheets**. Sleep. |

**Tomorrow morning, 20 min:** re-skim cheat sheets + the test-task playbook checklist. Have the Vite template and a `ReliableSocket` snippet ready to paste.

---

## The mental model for the whole domain

A real-time game UI has exactly two kinds of data, and almost every senior decision flows from telling them apart:

**Cold data** changes at human speed — a few times per round. Game phase, your bet, balance, round history. This belongs in React state / a store. Reconciliation cost is irrelevant here.

**Hot data** changes at machine speed — every 30–100ms. The multiplier, positions, live odds. This must *not* go through React state. It lives in a ref or external store and is read inside a `requestAnimationFrame` loop, so render frequency is bounded by the *display* (60–144Hz), not by the *network* (could be 1000Hz).

Everything else — WebSocket batching, Canvas rendering, memoization, selectors — is machinery in service of that one split. If you internalize this, you can derive the right answer to almost any question they throw at you tomorrow.

```
network ticks  ──▶  hot path (ref) ──▶ rAF loop ──▶ Canvas / 1 DOM write
   (≈20/s)                                              (≤ display Hz)

round events   ──▶  cold path (store) ──▶ selectors ──▶ React components
   (≈5/round)                                            (only changed slices)
```

---

# Module 1 — Real-time / WebSockets

## 1.1 What a WebSocket actually is

A WebSocket is a **single, long-lived, full-duplex TCP connection** between browser and server. "Full-duplex" means both sides can send at any time without the other asking — unlike HTTP request/response.

It starts life as an HTTP request. The browser sends a normal GET with upgrade headers:

```
GET /crash HTTP/1.1
Host: game.example.com
Connection: Upgrade
Upgrade: websocket
Sec-WebSocket-Key: <random base64>
Sec-WebSocket-Version: 13
```

The server replies `101 Switching Protocols`, and from then on the same TCP socket carries WebSocket **frames** instead of HTTP. After the handshake there is no per-message HTTP overhead — a frame is as little as 2 bytes of header. That is why WS wins for high-frequency updates.

Frame types you should be able to name: **text**, **binary**, **ping**, **pong**, **close**. Ping/pong are *control frames* — the heartbeat mechanism is built into the protocol, though browsers don't expose ping directly so apps usually send their own application-level ping.

## 1.2 The browser API — and its gaps

```ts
const ws = new WebSocket("wss://game.example.com/crash");
ws.onopen    = () => { /* ready to send */ };
ws.onmessage = (e) => { /* e.data is string or Blob/ArrayBuffer */ };
ws.onclose   = (e) => { /* e.code, e.reason, e.wasClean */ };
ws.onerror   = () => { /* fires right before onclose on failure */ };
ws.send(JSON.stringify(msg));
ws.close(1000, "done");
```

`readyState` is one of `CONNECTING (0)`, `OPEN (1)`, `CLOSING (2)`, `CLOSED (3)`.

**What the browser does NOT give you — and a senior must add:**

- **No reconnection.** A dropped connection stays dropped. You implement reconnect.
- **No heartbeat enforcement.** A "half-open" socket (peer vanished, no FIN/RST received) can look `OPEN` for minutes. You implement app-level ping/pong with a timeout.
- **No send queue.** Calling `send()` while not `OPEN` throws. You implement a buffer.
- **No message ordering guarantees across reconnects.** You implement sequence numbers / snapshots.

That gap list *is* the senior interview answer. If they ask "how do you make WebSockets production-ready," you recite it.

## 1.3 Reconnection — exponential backoff with jitter

When the connection drops, you must reconnect — but naively retrying instantly hammers a server that may already be struggling. The pattern:

```ts
// delay = min(base * 2^attempt, cap)  +  random jitter
const base = Math.min(1000 * 2 ** attempt, 30_000);
const jitter = Math.random() * base * 0.3;
setTimeout(connect, base + jitter);
```

Two ideas, both worth saying out loud:

- **Exponential backoff** — 1s, 2s, 4s, 8s… capped at ~30s. Gives a recovering server breathing room.
- **Jitter** — without randomness, 10,000 clients that all dropped at the same instant (server restart) reconnect at the *exact* same millisecond, creating a thundering-herd spike that knocks the server over again. Jitter spreads them out.

Reset the attempt counter to 0 on a successful `onopen`.

## 1.4 Heartbeat — detecting dead connections

TCP can take minutes to notice a peer is gone. For a game where 2 seconds of staleness loses money, that's unacceptable. Solution: application ping.

Every ~20s the client sends `{ type: "ping" }`. The server replies `{ type: "pong" }`. If no pong arrives within, say, 5s, the client treats the connection as dead and forces a reconnect. This catches half-open sockets that still report `readyState === OPEN`.

20s is also short enough to keep NAT/proxy/load-balancer idle timeouts (often 30–60s) from silently dropping a quiet connection.

## 1.5 Backpressure and batching — the heart of high-frequency UI

The server pushes a multiplier every 30–100ms. You cannot afford one React commit per message. Two distinct strategies, and **knowing which to use when is the senior signal:**

**Coalescing — when you only care about the latest value.**
The multiplier from 150ms ago is worthless. Keep only the newest; let rAF read it.

```ts
let latest = null;
ws.onmessage = (e) => { latest = JSON.parse(e.data); }; // overwrite

function frame() {            // runs ≤ 60×/s
  if (latest) { render(latest); latest = null; }
  requestAnimationFrame(frame);
}
```

N messages collapse into 1 render per frame. The crash-game scaffold uses exactly this — the multiplier is a single overwritten value in `multiplierRef`.

**Batching — when every message matters.**
An order book, a bet feed, a chat log — you can't drop entries. Buffer them, flush once per frame:

```ts
const buffer = [];
let scheduled = false;
ws.onmessage = (e) => {
  buffer.push(JSON.parse(e.data));
  if (!scheduled) {
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      store.applyBatch(buffer.splice(0)); // ONE commit for all
    });
  }
};
```

This is what `utils/rafBatch.ts` in the scaffold implements generically.

**Send-side backpressure.** `ws.bufferedAmount` tells you how many bytes you've queued but the network hasn't drained. If it grows unbounded, you're producing faster than the link can carry — drop or down-sample outbound messages.

## 1.6 State synchronization — server is always authoritative

This was Q2 of your screening test, and it's the concept most likely to be probed tomorrow.

The server owns the truth: the multiplier value, the crash time, whether your cash-out landed. The client **never** computes a game-critical value and trusts it. The client may *interpolate visually* between ticks for smoothness, but the moment money is involved, the server decides.

The correct UX pattern is **optimistic UI with reconciliation**:

1. User clicks Cash Out at the 2.10x they see. UI immediately shows "cashing out @ 2.10x" — responsive, no waiting.
2. Client sends `cash_out`; the multiplier value at click time is a *snapshot of what the user saw*, not a claim.
3. Server responds. `cashout_ack` → render the win. `cashout_reject` (round already crashed at 2.08x) → revert to "lost".

The client is fast *and* honest. Never block the UI waiting for the server, and never let the client's optimistic guess become the final record.

**Reconnect resync.** After a reconnect you've missed messages. Two mechanisms:
- **Snapshot** — server sends full current state on connect (phase, roundId, time elapsed). Client replays the in-flight round.
- **Sequence numbers** — every message carries an incrementing `seq`. On reconnect the client sends its last `seq`; the server replays the gap. Detecting a gap mid-stream (`seq` jumped) also tells you to request a resync.

## 1.7 WebSocket vs the alternatives

Be ready to justify the choice:

- **WebSocket** — bidirectional, binary-capable, lowest per-message overhead. Right for games: the client sends bets, the server streams ticks.
- **SSE (Server-Sent Events)** — one-way server→client, text only, but auto-reconnects and carries a built-in event ID for resume. Great for a pure feed (notifications, live scores) where the client never pushes.
- **Long polling** — a fallback, not a choice. High latency and overhead.
- **WebTransport** — newer, over HTTP/3/QUIC, supports unreliable datagrams (good for positional updates where a dropped packet doesn't matter). Worth name-dropping as "what's next."
- **Socket.IO** — a library *on top of* WebSocket. Adds reconnection, rooms, fallbacks, acknowledgements. Convenient, but it's not raw WS and adds payload overhead — know the difference.

## 1.8 Binary protocols

JSON is fine to start, but at thousands of messages per second the parse cost and byte size matter. Senior-level options: send `ArrayBuffer` frames encoded with **MessagePack** or **Protocol Buffers** (compact, schema'd). Parsing large binary payloads can be moved to a **Web Worker** so the main thread stays free for rendering. Mention this as an optimization, not a default — premature for a test task.

## Drill 1 — trace and extend the scaffold's socket (≈20 min)

1. Open `src/ws/reliableSocket.ts`. Read it top to bottom. Out loud, explain: why jitter, why the heartbeat interval is 20s, why `sendBuffer` exists.
2. Open `src/ws/mockServer.ts`. Find where ticks are emitted (the 50ms `setInterval`). This is your "server."
3. **Extend it:** add an `auto_cashout` feature. In `BetPanel.tsx`, add an input for a target multiplier. In the WS tick handler in `useGameSocket.ts`, when `multiplierRef.current >= target` and the bet is active, call `transport.send({ type: "cash_out", roundId })`. Decide and be able to justify: trigger from the WS handler (responsive, fires the instant a tick crosses the target) or from a rAF loop (smoother but up to one frame late). The honest answer: WS handler, because cash-out timing is money-critical and you want the earliest authoritative tick.
4. Say the sentence: *"Server authoritative, client optimistic, reconcile on ack."*

---

# Module 2 — Rendering performance

## 2.1 The React render model — when does a component re-render?

You must be able to answer this cleanly. A component re-renders when **any one** of these is true:

1. Its own state changes (`useState` / `useReducer` setter called with a new value).
2. Its parent re-renders (by default — *every* child re-renders when the parent does, regardless of props).
3. A Context it consumes gets a new value.
4. Its hook subscriptions fire (e.g. a Zustand selector's slice changed).

The one people get wrong: **props changing does not cause a re-render — the parent re-rendering does.** A child re-renders because its parent did; the props are just along for the ride. `React.memo` is what makes props matter: it skips the child's re-render *if* props are shallow-equal.

## 2.2 Render phase vs commit phase

React works in two phases:

- **Render phase** — React calls your components, builds a new virtual tree, diffs it against the old one (reconciliation). Pure, no DOM touched. In concurrent React this phase is **interruptible** — React can pause, do something more urgent, and resume.
- **Commit phase** — React applies the diff to the real DOM and runs `useLayoutEffect` then `useEffect`. Synchronous, not interruptible.

"Re-render" means the render phase ran. It does **not** necessarily mean the DOM changed — if the diff is empty, commit does nothing. But the render phase itself still costs CPU, and at 60×/s that cost is the whole problem.

## 2.3 Reconciliation and keys

Reconciliation is React's diff algorithm. It compares the new tree to the old one element by element. Same type → update props in place. Different type → destroy and rebuild the subtree. For lists, **keys** tell React which item is which across renders. A stable, unique key (an id, never the array index for dynamic lists) lets React move a DOM node instead of rebuilding it. Index-as-key on a reordering list causes wrong state to stick to wrong rows — a classic bug.

## 2.4 Controlling re-renders — the toolbox

- **`React.memo(Component)`** — wraps a component; skips re-render when props are shallow-equal to last time. Accepts a custom comparator as a second arg.
- **`useMemo(fn, deps)`** — caches the *return value* of an expensive computation between renders.
- **`useCallback(fn, deps)`** — caches a *function reference* so it stays stable. Needed when you pass a callback to a memoized child, or use a function in another hook's deps.
- **Stable references** — the silent killer. `<Child options={{ a: 1 }} />` creates a brand-new object every render, so `React.memo` on `Child` never helps — props are never "equal." This was Q7 of your screening test. Fix: hoist the object out, or `useMemo` it.
- **State colocation** — push state *down* to the smallest component that needs it. A state change high in the tree re-renders everything below; the same state low in the tree re-renders almost nothing.
- **Children as props** — a component that re-renders often can take `{children}`; the children, created by the parent, don't re-render with it.

A warning: memoization is not free. `React.memo` does a props comparison every render; `useMemo`/`useCallback` allocate and compare deps. For cheap components, memoizing can be *slower* than just re-rendering. Measure. Don't sprinkle.

## 2.5 React 18 — what changed and why it matters here

- **Automatic batching** — multiple `setState` calls in the same tick are batched into one render, *even inside promises, timeouts, and native event handlers* (React 17 only batched inside React event handlers). For WS handlers this is a free win: three `setState`s in one `onmessage` = one render.
- **`flushSync(fn)`** — opts *out* of batching, forcing a synchronous commit. Necessary in rare cases (you must read updated DOM immediately). **Overusing it under high-frequency traffic is an anti-pattern** — it forces urgent synchronous commits that fight the scheduler for paint/animation/input time. That was Q8 of your screening test.
- **`useTransition` / `useDeferredValue`** — mark updates as low-priority so React can interrupt them to keep typing/clicking responsive.
- **`useSyncExternalStore`** — the official hook for subscribing to an external store safely under concurrent rendering (prevents "tearing," where two components read different values of the same store in one paint). Q4 of your screening test. Zustand, Redux, Jotai all use it internally.

## 2.6 External stores + selectors vs Context — the decisive choice

This was Q10, and it's the architecture question most likely to come up tomorrow.

**Context is a broadcast.** When a Context Provider's value changes, **every** component consuming that Context re-renders — even ones that only read a slice that didn't change. There is no partial subscription. Context is built for low-frequency, rarely-changing values: theme, locale, current user.

**An external store with selectors is a subscription.** Each component subscribes to a *slice* via a selector (`useGameStore(s => s.balance)`). When the store changes, it runs each subscriber's selector and re-renders only those whose selected value actually changed. Invalidation scope shrinks from "all consumers" to "consumers of the changed slice."

For a game with the multiplier, dozens of player bets, balances, and a leaderboard all updating constantly, Context would re-render the whole tree on every change. Selector-based stores (Zustand, Jotai atoms, Redux + `useSelector`) keep invalidation surgical.

> *Interview line:* "Context fans out invalidation to every consumer; a selector-based store fans it out only to consumers of the slice that changed. At real-time update rates that difference decides whether the app holds 60fps."

## 2.7 The browser event loop — required background

Performance questions assume you know this. One "tick" of the loop:

1. Pull **one macrotask** off the task queue and run it to completion (a `setTimeout` callback, a click handler, a parsed network message).
2. **Drain the entire microtask queue** — every `Promise.then`, `queueMicrotask`, `await` continuation. New microtasks queued during this step also run, before moving on.
3. If a render is due: run **`requestAnimationFrame`** callbacks, then style → layout → paint.
4. If idle time remains: run `requestIdleCallback` callbacks.

Consequences worth stating: microtasks always run before the next paint, so an infinite microtask chain *blocks rendering*. `setTimeout(fn, 0)` yields to the browser (lets a paint happen); `Promise.resolve().then(fn)` does not. rAF callbacks run right before paint — that's why animation belongs there.

## 2.8 Virtualization

A leaderboard with 10,000 rows must not put 10,000 nodes in the DOM. **Windowing / virtualization** (react-window, @tanstack/react-virtual) renders only the ~20 rows visible in the viewport plus a small buffer, and translates them as you scroll. DOM node count stays constant regardless of dataset size. This is the standard answer to "how would you render a huge live list."

## 2.9 Profiling — name the tools

- **React DevTools Profiler** — records commits, shows which components rendered, how long each took, and *why* it rendered ("Why did this render?" must be enabled in settings).
- **Chrome DevTools Performance panel** — records a flame chart of the main thread. Look for **long tasks** (>50ms blocks, flagged with a red triangle), forced **layout/reflow** (purple), and dropped frames. The frame budget is **16.67ms at 60fps**, 8.33ms at 120fps — a frame that overruns is "jank."
- **`performance.now()`** — high-resolution timing for ad-hoc measurement.
- **Memory tab** — heap snapshots and allocation timelines to find leaks.

## 2.10 Memory and GC pressure

This was Q9 of your screening test. In a long-running real-time app, sloppy allocation is a slow killer. Recreating a full array on every one of thousands of updates (`[...arr, item]` per message) churns the heap; the garbage collector runs more often, and GC pauses *are* dropped frames. Senior habits: normalize state so an update touches one entry, not the whole collection; reuse objects/typed arrays on the hot path; cap unbounded buffers and history arrays; and always remove event listeners, intervals, and rAF handles in effect cleanup — a leaked `setInterval` in a component that mounts every round is a textbook leak.

## Drill 2 — render-count audit on the scaffold (≈30 min)

1. In each component (`Multiplier`, `History`, `BetPanel`, `PhaseBadge`), add `console.log("render", "<name>")` as the first line of the function body.
2. Run `npm run dev` and watch the console through a full round.
3. Predict *before looking*: during the running phase, which components log every frame? (`Multiplier` does — it's the hot readout. `History` and `BetPanel` should not — their slices don't change mid-run.)
4. Open React DevTools → Profiler → record a round. Confirm your prediction. Use "Why did this render?" on anything surprising.
5. **Break it on purpose:** in `App.tsx`, pass an inline object prop to `<History items={{}} />` (after adding the prop) and wrap `History` in `React.memo`. Observe it *still* re-renders every commit — because `{}` is a new reference each time. Then `useMemo` the object and watch it stop. That is Q7 made tangible.
6. Be able to say: *"Hot values bypass React state; cold slices use selectors; memo only helps with stable references."*

---

# Module 3 — Animations (Canvas / WebGL / rAF)

## 3.1 The browser rendering pipeline

Every visual update flows through these stages, in order:

**JavaScript → Style → Layout → Paint → Composite**

- **JavaScript** — your code changes something.
- **Style** — the browser recalculates which CSS rules apply.
- **Layout (reflow)** — computes geometry: position and size of every box. Expensive. Triggered by `width`, `height`, `top`, `left`, `margin`, `font-size`, reading `offsetWidth`, etc.
- **Paint** — fills in pixels: colors, text, shadows, borders. Triggered by `color`, `background`, `box-shadow`, etc.
- **Composite** — the GPU assembles painted layers into the final image. Triggered by `transform` and `opacity`.

The senior insight: **the further down the pipeline you can stay, the cheaper the frame.** Animating `transform` and `opacity` skips Layout *and* Paint entirely — the GPU just re-composites existing layers. Animating `left`/`top`/`width` forces Layout + Paint on every single frame.

```css
/* Bad — Layout + Paint every frame */
.box { transition: left 300ms; }  .box.move { left: 200px; }

/* Good — Composite only, GPU-driven */
.box { transition: transform 300ms; }  .box.move { transform: translateX(200px); }
```

**Layout thrashing** is the related trap: in a loop, *writing* a style then *reading* a geometry property (`offsetHeight`) forces the browser to flush Layout synchronously, over and over. Fix: batch all reads, then all writes.

## 3.2 requestAnimationFrame

`requestAnimationFrame(callback)` schedules `callback` to run **once, right before the next repaint**. To animate continuously you re-schedule inside the callback.

```ts
let last = performance.now();
function loop(now: number) {        // now = high-res timestamp, passed in
  const dt = (now - last) / 1000;   // seconds since last frame
  last = now;
  position += velocity * dt;        // frame-rate INDEPENDENT
  draw(position);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
```

Why rAF beats `setInterval(fn, 16)`:

- It's **synced to the display refresh** — 16.67ms on a 60Hz screen, 6.94ms on 144Hz. No tearing, no wasted frames.
- It **pauses in background tabs** — saves battery and CPU.
- It hands you a **high-resolution timestamp**, so you can compute `dt`.

**The `dt` trick is essential.** If you move by a fixed amount per frame, your animation runs twice as fast on a 120Hz monitor as on 60Hz. Multiplying by `dt` (elapsed time) makes motion identical on any refresh rate. Expect to be asked why an animation "looks faster on some machines" — this is the answer.

## 3.3 CSS animation vs JavaScript animation

- **CSS transitions/animations** — declarative, run on the compositor thread, keep going even if the main thread is briefly busy. Best for discrete state changes: a button hover, a panel sliding in, a flash on value change. Cheap and smooth.
- **JS animation (rAF)** — imperative, full control. Required when each frame depends on logic — a value driven by live network data, physics, a curve that responds to input. The crash multiplier curve *must* be JS: its shape comes from server ticks, not a fixed keyframe.
- **Web Animations API (`element.animate()`)** — a middle ground: JS-controlled but runs on the compositor like CSS. Good for programmatic but still keyframe-style motion.

Rule of thumb for tomorrow: known start/end state → CSS. Frame-by-frame logic → rAF.

## 3.4 Canvas 2D

`<canvas>` is a single DOM element you draw pixels into imperatively. One node, no per-shape reconciliation — that's why it wins for a chart that redraws continuously.

```ts
const ctx = canvas.getContext("2d");
ctx.clearRect(0, 0, w, h);     // wipe last frame
ctx.beginPath();
ctx.moveTo(x0, y0);
ctx.lineTo(x1, y1);
ctx.stroke();
```

It's **immediate mode**: nothing is retained. Each frame you clear and redraw the whole scene. The browser does not remember your shapes — there are no "objects" to update, just pixels.

**`devicePixelRatio` — do not skip this.** A CSS-sized canvas on a Retina display is blurry unless you scale the backing store:

```ts
const dpr = window.devicePixelRatio || 1;
canvas.width  = cssWidth  * dpr;   // backing store in device pixels
canvas.height = cssHeight * dpr;
canvas.style.width  = cssWidth  + "px";   // displayed size in CSS pixels
canvas.style.height = cssHeight + "px";
ctx.scale(dpr, dpr);               // draw in CSS-pixel coordinates
```

The crash-game `CrashGraph.tsx` does exactly this — read it.

Canvas 2D is CPU-rasterized for path work. It comfortably handles a few hundred draw calls per frame. Past that — thousands of sprites or particles — you move to WebGL.

## 3.5 WebGL

WebGL talks directly to the GPU. You almost never write raw WebGL (verbose: shaders in GLSL, buffers, attributes) — you use a library:

- **PixiJS** — 2D WebGL renderer. The right tool for a particle trail on the crash curve, thousands of animated coins, a slot reel. Retained-mode: you create sprite objects, the library batches draw calls.
- **Three.js** — 3D. A roulette wheel in perspective, a 3D dice roll.

The one-liner: **"Canvas 2D is CPU-rasterized — great up to a few hundred draw calls per frame. WebGL is GPU-accelerated and batches tens of thousands. I'd reach for PixiJS when a 2D scene outgrows Canvas, Three.js for 3D."**

## 3.6 OffscreenCanvas + Web Workers

The advanced move. `OffscreenCanvas` lets canvas rendering run **inside a Web Worker**, off the main thread. You call `canvas.transferControlToOffscreen()` and hand the result to a worker. The render loop then can't be stalled by React, GC, or heavy JS on the main thread — the animation stays at 60fps no matter what the UI is doing. Name-drop this as "how I'd guarantee frame stability under heavy main-thread load." It's an optimization, not a default — too much for a test task unless they ask.

## 3.7 Interpolation — smoothing a low-frequency feed

If the server sends a position every 100ms but you render at 60fps, you have ~6 frames between each datapoint. Snapping looks jerky. **Interpolation** fills the gap: each frame, ease the rendered value toward the latest target.

```ts
// linear interpolation — move 20% of the remaining distance each frame
rendered += (target - rendered) * 0.2;
```

This is the legitimate, non-cheating use of client-side prediction: it's *visual smoothing only*, never a source of truth. The authoritative value is still the server's. Good thing to mention when they ask how you'd make a 10Hz feed look like 60fps.

## 3.8 Frame budget — the number to know

**60fps = 16.67ms per frame.** That budget covers *everything*: your JS, style, layout, paint, composite. In practice keep your JS work under ~8–10ms to leave room for the browser. Miss the budget and the frame drops — that's **jank**. 120Hz halves the budget to 8.33ms. When they ask "how do you know if your animation is fast enough," the answer is: record in the Performance panel and check that frames stay inside the budget with no long tasks.

## Drill 3 — animation work on the scaffold (≈30 min)

1. Open `src/components/CrashGraph.tsx`. Find the rAF loop. Confirm it reads `multiplierRef.current` directly — never React state. Explain out loud why a `setState` in this loop would be a disaster.
2. Find the `devicePixelRatio` block. Explain what breaks without it (blurry curve on a Mac).
3. **Add interpolation:** the server ticks every 50ms but you draw every ~16ms. Introduce a `renderedM` variable and each frame do `renderedM += (multiplierRef.current - renderedM) * 0.25`, then draw `renderedM` instead of the raw value. The curve should visibly smooth out.
4. **Add a CSS flash:** in `History.tsx`, when a new round chip appears, give it a one-shot CSS `@keyframes` animation on `transform: scale()` and `opacity` — not on `width`/`margin`. Say why: compositor-only, no layout.
5. Say the sentence: *"transform and opacity composite; everything else pays layout or paint."*

---

# Module 4 — The test-task playbook

Tomorrow they hand you a blank editor. The task is almost certainly a crash/aviator clone, a live odds/betting widget, or a live leaderboard — all variants you can build with the crash-game architecture. This module is how to *run the session*, not what to build.

## 4.1 First 10 minutes — do not write code yet

Juniors open the editor and start typing. Seniors clarify, then plan. Before any code:

**Ask clarifying questions.** It signals seniority and prevents building the wrong thing:
- "Should I build a mock server, or is one provided?"
- "Is the WebSocket protocol defined, or do I design the message contract?"
- "What's the priority — feature completeness, code quality, or performance? If I run short on time, what should I cut?"
- "Any constraints on libraries and state management, or my choice?"
- "Is there an expected time budget?"

**State your plan out loud / in the README.** "I'll build a transport layer behind an interface, a Zustand store for cold state, a ref for the hot multiplier, and a Canvas component with its own rAF loop. I'll start with the data flow, then the chart, then betting, then polish." This *is* the architecture decision they want to hear.

## 4.2 Time budgeting (assume a 3–4 hour task)

| Phase | Share | Focus |
|---|---|---|
| Setup + architecture | 10% | Vite scaffold, folder structure, message types |
| Data layer | 25% | Transport, mock server, store, hot/cold wiring |
| Core rendering | 30% | Canvas chart + rAF, multiplier display |
| Interaction | 20% | Bet / cash-out with optimistic UI |
| Polish + README | 15% | Edge cases, a test or two, README with trade-offs |

If you fall behind, cut polish and one feature — never cut the architecture. A clean, well-structured app that does 80% beats a messy one that does 100%.

## 4.3 What earns senior marks

- **Layered architecture** — transport / store / hooks / components as separate concerns. Not everything in `App.tsx`.
- **The hot/cold split, visibly** — a comment like `// hot path: multiplier in a ref, never state` tells the reviewer you know exactly why.
- **TypeScript done properly** — discriminated unions for messages, `strict: true`, no `any`.
- **Optimistic UI with reconciliation** — the cash-out flow, done right.
- **Reconnection logic** — even a basic backoff. Kill the mock server and show it recovers.
- **A README** — how to run, an architecture sketch, trade-offs made, and "what I'd do next with more time." This single file can lift an average submission to a strong one.
- **One or two tests** — a pure function or a reducer. Signals you test by habit.
- **Cleanup** — every `setInterval`, listener, and rAF cancelled in effect cleanup. Reviewers grep for this.

## 4.4 What sinks a submission

Multiplier in React state. Re-rendering a whole list per tick. `setInterval` instead of rAF for animation. Animating `left`/`top`. Inline object/function props into memoized children. `any` everywhere. No cleanup (leaked timers). One 400-line component. No README. Bluffing a library you don't know instead of using one you do.

## 4.5 Communication during the task

If it's live or screen-shared, **narrate your reasoning** — "I'm putting the multiplier in a ref because at 50ms ticks, state would force ~20 renders a second." They are hiring for judgment; let them hear it. If you hit a bug, talk through your debugging instead of going silent. If you make a trade-off to save time, say so and note it in the README: "Skipped virtualization — history is capped at 20; with thousands of rows I'd add react-window."

## 4.6 Pre-stage tonight

Have these ready so you spend zero time on boilerplate tomorrow:
- A Vite React+TS project you can scaffold from memory: `npm create vite@latest app -- --template react-ts`
- The `ReliableSocket` class from `src/ws/reliableSocket.ts` — know it well enough to rewrite the shape from memory.
- The discriminated-union message-type pattern from `src/ws/messages.ts`.
- The Canvas + rAF + `devicePixelRatio` skeleton from `CrashGraph.tsx`.
- The hot/cold store pattern from `gameStore.ts`.

## Drill 4 — dry run (≈15 min)

From an empty folder, scaffold a Vite React+TS app, install `zustand`, create the folder structure (`ws/ store/ hooks/ components/ utils/`), and write just the `messages.ts` discriminated union and an empty `Transport` interface. Time yourself. The goal: under 10 minutes of setup tomorrow, fully on autopilot.

---

# Module 5 — Rapid-fire Q&A

Answer each out loud before reading the answer. If you can't, re-read the relevant module.

**Q: Multiplier updates every 30ms, UI must be 60fps. How?**
Store the latest value in a ref (or external store); drive rendering from a `requestAnimationFrame` loop that reads the ref. Never `setState` per message — that's ~33 renders/sec. Coalesce: keep only the newest value.

**Q: Why not put the multiplier in React state?**
Each `setState` triggers a render-phase pass and reconciliation. At 30ms intervals that's ~33×/sec per subscriber. The ref + rAF approach bounds rendering to the display refresh and skips reconciliation for the hot value entirely.

**Q: Client shows 2.10x, server rejects because it crashed at 2.08x. Correct design?**
Server is authoritative. The client renders optimistically — shows the cash-out immediately — but treats the server response as final. On `cashout_reject`, revert. Never let the client's optimistic value become the record of truth.

**Q: WebSocket disconnects. What happens and what do you do?**
The browser does nothing automatically. I implement reconnection with exponential backoff plus jitter, an app-level heartbeat to detect half-open sockets, a send buffer for messages issued while down, and a snapshot or sequence-number resync on reconnect.

**Q: Context vs external store for live game state?**
Context broadcasts — every consumer re-renders on any change. An external store with selectors lets each component subscribe to a slice, so only consumers of the changed slice re-render. For high-frequency game state, the store; Context is for theme/locale/user.

**Q: `transform` vs `left` for animation?**
`transform` is composite-only — GPU re-composites existing layers, no layout or paint. `left` triggers layout and paint every frame. Always animate `transform`/`opacity`.

**Q: Why `requestAnimationFrame` over `setInterval`?**
rAF syncs to display refresh (no tearing, no wasted frames), pauses in background tabs, and provides a high-res timestamp for frame-rate-independent `dt` math.

**Q: 10,000-row live leaderboard — how do you render it?**
Virtualize — render only the ~20 visible rows (react-window). Normalize state so an update touches one entry. Batch WS updates per frame. Sort/project once per frame, not per event.

**Q: Canvas vs SVG vs DOM for a continuously updating chart?**
Canvas. SVG/DOM create a node per shape — thousands of nodes plus reconciliation per frame is fatal. Canvas is one element; you redraw pixels imperatively in a rAF loop.

**Q: `useSyncExternalStore` — what's it for?**
Safely subscribing React components to an external mutable store under concurrent rendering, preventing tearing (components in one paint reading different store values).

**Q: `flushSync` — why is overusing it bad?**
It forces synchronous, non-interruptible commits, opting out of batching. Under high-frequency traffic it fights React's scheduler for paint/animation/input time and destroys responsiveness.

**Q: Server sends 10 updates per second, you want 60fps motion. How?**
Interpolate. Each frame, ease the rendered value toward the latest server value (`rendered += (target - rendered) * k`). Visual smoothing only — the server value stays authoritative.

**Q: How do you know your animation is fast enough?**
Record in the Chrome Performance panel. Frames must stay inside the 16.67ms budget (60fps) with no long tasks and no forced synchronous layout.

**Q: A `setInterval` started in a component that mounts every round — what's wrong?**
If it's not cleared in the effect cleanup, every round leaks another live interval. Memory and CPU climb, frame stability degrades. Always return a cleanup that clears timers, listeners, and rAF handles.

---

# Cheat sheets

## Numbers
- 60fps → **16.67ms** per frame · 120fps → 8.33ms · 144Hz → 6.94ms
- Long task threshold: **50ms**
- Multiplier tick in this domain: **30–100ms**
- Backoff cap: ~**30s** · Heartbeat: ~**20s**

## Rendering pipeline
`JS → Style → Layout → Paint → Composite`
- `transform`, `opacity` → Composite only (cheap, GPU)
- `width/height/top/left/margin` → Layout + Paint (expensive)
- `color/background/box-shadow` → Paint

## Event loop, one tick
`1 macrotask → drain ALL microtasks → rAF callbacks → style/layout/paint → (idle) requestIdleCallback`
- Microtasks: Promises, `queueMicrotask`, `await` continuations
- Macrotasks: `setTimeout`, events, message parsing

## When a component re-renders
own state change · parent re-renders · consumed Context changed · store selector slice changed. (Props alone do **not** — `React.memo` makes props matter.)

## Re-render control
`React.memo` (skip if props shallow-equal) · `useMemo` (cache value) · `useCallback` (cache fn ref) · stable references · colocate state · children-as-props.

## Hot vs cold
- Hot (30–100ms): ref / external store → rAF → Canvas. Never React state.
- Cold (per round): store → selectors → components.

## WebSocket production checklist
reconnect (backoff + jitter) · heartbeat ping/pong · send buffer · snapshot/seq resync · coalesce or batch per frame · `bufferedAmount` for send backpressure · binary (MessagePack/protobuf) if volume is high.

## Canvas must-dos
`devicePixelRatio` scaling · `clearRect` each frame · rAF loop reads a ref, not state · cancel rAF on cleanup · `dt`-based math for frame-rate independence.

## Test-task order
clarify → state plan → setup (10%) → data layer (25%) → rendering (30%) → interaction (20%) → polish + README (15%). Cut polish and a feature before architecture.

## One-liners to land
- "Server authoritative, client optimistic, reconcile on ack."
- "Hot values bypass React state; cold slices use selectors."
- "Context broadcasts; selector stores subscribe."
- "transform and opacity composite; everything else pays layout or paint."
- "React for state and controls; Canvas for pixels."
- "Coalesce when only the latest matters; batch when every message matters."

---

# After the interview — the longer path

Once tomorrow is done, if you want to go deeper into this industry: build the extension exercises in `README.md` (auto-cashout, OffscreenCanvas + Worker, virtualized history, WebGL curve via PixiJS, Playwright E2E with a deterministic mock). Then build a second game in this `Games/` folder — a live roulette wheel (Three.js, 3D, RNG-driven) or a sports live-odds board (high-frequency list, virtualization, bet slip). Each one exercises a different corner of the same skill set. Add the iGaming domain layer last: provably-fair RNG, regulatory basics (licensing jurisdictions, responsible-gaming features, KYC touchpoints), and money-handling precision (never floats for currency — integer minor units). That domain knowledge is what turns a strong React developer into a strong *iGaming* React developer.

Good luck tomorrow. You've got the architecture in your hands — now make it muscle memory.

