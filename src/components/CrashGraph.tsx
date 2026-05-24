import { useEffect, useRef } from "react";
import { multiplierRef, useGame } from "../store/gameStore";

const W = 800;
const H = 400;
const PAD = 40;

/**
 * Canvas chart of the multiplier curve.
 *
 * Hot-path design:
 *   - The rAF loop reads `multiplierRef.current` directly. The component
 *     itself does not subscribe to per-tick state, so React never reconciles
 *     this subtree during a round.
 *   - We record curve points sparingly (~50ms apart) to bound array growth
 *     for long rounds.
 *   - On Retina displays we scale by devicePixelRatio so lines are crisp.
 */
export function CrashGraph() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const phase = useGame((s) => s.phase);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dpr = window.devicePixelRatio || 1;
    console.log({dpr})
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const points: { t: number; m: number }[] = [];
    const startedAt = performance.now();
    let raf = 0;

    const render = () => {
      const t = (performance.now() - startedAt) / 1000;
      const m = multiplierRef.current;

      // Record at most ~20 points/sec.
      const lastPoint = points[points.length - 1];
      if (!lastPoint || t - lastPoint.t > 0.05) {
        points.push({ t, m });
      }

      ctx.clearRect(0, 0, W, H);
      drawGrid(ctx);
      drawCurve(ctx, points, m, phase);

      // Stop rAF once we've drawn the final "crashed" frame.
      if (phase === "running") {
        raf = requestAnimationFrame(render);
      }
    };

    if (phase === "running" || phase === "crashed") {
      raf = requestAnimationFrame(render);
    } else {
      ctx.clearRect(0, 0, W, H);
      drawGrid(ctx);
      drawIdle(ctx, phase);
    }

    return () => cancelAnimationFrame(raf);
  }, [phase]);

  return <canvas ref={canvasRef} className="crash-canvas" />;
}

// ---- pure drawing helpers ----

function drawGrid(ctx: CanvasRenderingContext2D) {
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 10; i++) {
    const y = PAD + ((H - 2 * PAD) / 10) * i;
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(W - PAD, y);
    ctx.stroke();
  }
  for (let i = 0; i <= 10; i++) {
    const x = PAD + ((W - 2 * PAD) / 10) * i;
    ctx.beginPath();
    ctx.moveTo(x, PAD);
    ctx.lineTo(x, H - PAD);
    ctx.stroke();
  }
}

function drawCurve(
  ctx: CanvasRenderingContext2D,
  points: { t: number; m: number }[],
  currentM: number,
  phase: "idle" | "betting" | "running" | "crashed",
) {
  if (points.length < 2) return;

  // Auto-scaling axes: always show full range with a little headroom.
  const maxT = Math.max(points[points.length - 1]!.t, 5);
  const maxM = Math.max(currentM, 2);

  const toX = (t: number) => PAD + ((W - 2 * PAD) * t) / maxT;
  const toY = (m: number) =>
    H - PAD - ((H - 2 * PAD) * (m - 1)) / Math.max(maxM - 1, 0.0001);

  // Fill area under curve.
  ctx.beginPath();
  ctx.moveTo(toX(points[0]!.t), H - PAD);
  for (const p of points) ctx.lineTo(toX(p.t), toY(p.m));
  ctx.lineTo(toX(points[points.length - 1]!.t), H - PAD);
  ctx.closePath();
  const gradient = ctx.createLinearGradient(0, PAD, 0, H - PAD);
  gradient.addColorStop(0, "rgba(0, 200, 255, 0.35)");
  gradient.addColorStop(1, "rgba(0, 200, 255, 0)");
  ctx.fillStyle = gradient;
  ctx.fill();

  // Curve line.
  ctx.beginPath();
  ctx.moveTo(toX(points[0]!.t), toY(points[0]!.m));
  for (const p of points) ctx.lineTo(toX(p.t), toY(p.m));
  ctx.strokeStyle = phase === "crashed" ? "#ff3366" : "#00c8ff";
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();

  // Crashed overlay.
  if (phase === "crashed") {
    ctx.fillStyle = "rgba(255, 51, 102, 0.12)";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#ff3366";
    ctx.font = "bold 56px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`CRASHED @ ${currentM.toFixed(2)}x`, W / 2, H / 2);
  }
}

function drawIdle(
  ctx: CanvasRenderingContext2D,
  phase: "idle" | "betting" | "running" | "crashed",
) {
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.font = "20px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const text =
    phase === "betting" ? "Place your bet…" : "Waiting for next round…";
  ctx.fillText(text, W / 2, H / 2);
}
