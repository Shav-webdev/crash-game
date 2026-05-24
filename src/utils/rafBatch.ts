/**
 * rAF coalescer — fold N events occurring within a single frame into 1 commit.
 *
 * Use case: a leaderboard / order book receives 100 updates between frames.
 * You don't want 100 store dispatches; you want one batched apply.
 *
 * Example:
 *
 *   const batcher = createRafBatcher<BetUpdate>((batch) => {
 *     store.applyBetBatch(batch);
 *   });
 *
 *   ws.on("bet", batcher.push);  // fires anywhere from 1–1000 times/sec
 */
export function createRafBatcher<T>(flush: (batch: T[]) => void): {
  push: (item: T) => void;
  cancel: () => void;
} {
  let buffer: T[] = [];
  let raf: number | null = null;

  const run = () => {
    raf = null;
    const batch = buffer;
    buffer = [];
    if (batch.length > 0) flush(batch);
  };

  return {
    push(item: T) {
      buffer.push(item);
      if (raf === null) raf = requestAnimationFrame(run);
    },
    cancel() {
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
      buffer = [];
    },
  };
}
