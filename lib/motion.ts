/**
 * Human-looking scroll and cursor motion for a screenshot.
 *
 * The plan is a timeline of segments generated from a seed, so the preview and
 * the render produce exactly the same motion. Change the seed for a new take.
 */

type Ease = (u: number) => number;

const easeOutCubic: Ease = (u) => 1 - Math.pow(1 - u, 3);
const easeInOutSine: Ease = (u) => 0.5 - 0.5 * Math.cos(Math.PI * u);
const easeInOutCubic: Ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

interface ScrollSeg {
  t0: number;
  t1: number;
  from: number;
  to: number;
  ease: Ease;
}

interface CursorMove {
  t0: number;
  t1: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number; // bezier control point, gives the path a natural curve
  cy: number;
}

export interface MotionPlan {
  scroll: ScrollSeg[];
  cursor: CursorMove[];
  start: { x: number; y: number };
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Action =
  | { kind: "move"; dist: number; dur: number; ease: Ease }
  | { kind: "pause"; weight: number; read: boolean };

/**
 * @param maxScroll  how far the page can scroll, in output pixels
 * @param duration   video length in seconds
 * @param W,H        frame size, for cursor placement
 */
export function buildPlan(maxScroll: number, duration: number, seed: number, W: number, H: number): MotionPlan {
  const r = rng(seed);
  const R = (a: number, b: number) => a + (b - a) * r();

  // 1. Decide what happens, in order.
  const acts: Action[] = [{ kind: "pause", weight: R(0.9, 1.5), read: true }];
  // Aim for a beat every few seconds; short pages get smaller flicks.
  const flicks = Math.max(2, duration / 5);
  const avgFlick = Math.min(700, Math.max(180, maxScroll / flicks));
  let pos = 0;
  if (maxScroll > 2) {
    while (pos < maxScroll - 1) {
      // A flick, sometimes two in quick succession.
      const burst = r() < 0.35 ? 2 : 1;
      for (let i = 0; i < burst && pos < maxScroll - 1; i++) {
        const dist = Math.min(maxScroll - pos, R(0.6, 1.4) * avgFlick);
        acts.push({ kind: "move", dist, dur: R(0.45, 0.8), ease: easeOutCubic });
        pos += dist;
        if (i < burst - 1) acts.push({ kind: "pause", weight: R(0.1, 0.25), read: false });
      }
      if (pos >= maxScroll - 1) break;

      // Stop and read.
      acts.push({ kind: "pause", weight: R(0.9, 2.2), read: true });

      // Sometimes a slow nudge while reading.
      if (r() < 0.3) {
        const dist = Math.min(maxScroll - pos, R(50, 130));
        acts.push({ kind: "move", dist, dur: R(0.6, 1.0), ease: easeInOutSine });
        pos += dist;
        acts.push({ kind: "pause", weight: R(0.5, 1.2), read: true });
      }

      // Sometimes scroll back up to re-read something.
      if (r() < 0.3 && pos > 450) {
        const dist = R(140, 340);
        acts.push({ kind: "move", dist: -dist, dur: R(0.45, 0.75), ease: easeInOutCubic });
        pos -= dist;
        acts.push({ kind: "pause", weight: R(0.7, 1.5), read: true });
      }
    }
  }
  acts.push({ kind: "pause", weight: R(1.0, 1.6), read: true });

  // 1b. Long intro for the page? Fill spare time with re-reads (up, pause, back down)
  //     instead of stretching the pauses into long freezes.
  const natural = () =>
    acts.reduce((s, a) => s + (a.kind === "move" ? a.dur : a.weight), 0);
  for (let guard = 0; guard < 40 && natural() < duration * 0.8; guard++) {
    let p = 0;
    const spots: { i: number; pos: number }[] = [];
    acts.forEach((a, i) => {
      if (a.kind === "move") p += a.dist;
      else if (a.read && i > 0 && i < acts.length - 1 && p > 300) spots.push({ i, pos: p });
    });
    if (!spots.length) break; // page too short to scroll back
    const spot = spots[Math.floor(r() * spots.length)];
    const dist = Math.min(spot.pos, R(160, 420));
    acts.splice(
      spot.i + 1,
      0,
      { kind: "move", dist: -dist, dur: R(0.45, 0.75), ease: easeInOutCubic },
      { kind: "pause", weight: R(0.9, 1.8), read: true },
      { kind: "move", dist, dur: R(0.45, 0.8), ease: easeOutCubic },
      { kind: "pause", weight: R(0.7, 1.4), read: true },
    );
  }

  // 2. Fit it to the video length: moves keep their speed, pauses absorb the rest.
  const moveTotal = acts.reduce((s, a) => s + (a.kind === "move" ? a.dur : 0), 0);
  const pauseTotal = acts.reduce((s, a) => s + (a.kind === "pause" ? a.weight : 0), 0);
  let moveScale = 1;
  let pauseScale = (duration - moveTotal) / pauseTotal;
  if (pauseScale < 0.35) {
    // Short intro, long page: speed everything up.
    const k = duration / (moveTotal + 0.35 * pauseTotal);
    moveScale = k;
    pauseScale = 0.35 * k;
  }

  // 3. Lay out the timeline, with cursor moves during the pauses.
  const scroll: ScrollSeg[] = [];
  const cursor: CursorMove[] = [];
  const start = { x: R(0.45, 0.62) * W, y: R(0.4, 0.6) * H };
  let cur = { ...start };
  let t = 0;
  let y = 0;

  const moveCursor = (t0: number, dur: number) => {
    let x1 = 0;
    let y1 = 0;
    for (let tries = 0; tries < 8; tries++) {
      x1 = R(0.3, 0.8) * W;
      y1 = R(0.25, 0.78) * H;
      const d = Math.hypot(x1 - cur.x, y1 - cur.y);
      if (d > 80 && d < 520) break;
    }
    // Control point off to one side of the straight line.
    const mx = (cur.x + x1) / 2;
    const my = (cur.y + y1) / 2;
    const bend = R(-0.25, 0.25);
    cursor.push({
      t0,
      t1: t0 + dur,
      x0: cur.x,
      y0: cur.y,
      x1,
      y1,
      cx: mx - (y1 - cur.y) * bend,
      cy: my + (x1 - cur.x) * bend,
    });
    cur = { x: x1, y: y1 };
  };

  for (const a of acts) {
    if (a.kind === "move") {
      const d = a.dur * moveScale;
      scroll.push({ t0: t, t1: t + d, from: y, to: y + a.dist, ease: a.ease });
      y += a.dist;
      t += d;
    } else {
      const d = a.weight * pauseScale;
      if (a.read && d > 0.6) {
        // One cursor move, or a few for a long pause, spaced out with rests.
        const count = Math.max(1, Math.min(4, Math.floor(d / 1.6)));
        const slot = d / count;
        for (let i = 0; i < count; i++) {
          const dur = Math.min(0.9, slot * R(0.3, 0.5));
          moveCursor(t + i * slot + slot * R(0.1, 0.35), dur);
        }
      }
      t += d;
    }
  }

  return { scroll, cursor, start };
}

export function scrollAt(plan: MotionPlan, t: number): number {
  let y = 0;
  for (const s of plan.scroll) {
    if (t >= s.t1) y = s.to;
    else if (t > s.t0) return s.from + (s.to - s.from) * s.ease((t - s.t0) / (s.t1 - s.t0));
    else break;
  }
  return y;
}

export function cursorAt(plan: MotionPlan, t: number): { x: number; y: number } {
  let p = plan.start;
  for (const m of plan.cursor) {
    if (t >= m.t1) p = { x: m.x1, y: m.y1 };
    else if (t > m.t0) {
      const u = easeInOutCubic((t - m.t0) / (m.t1 - m.t0));
      const v = 1 - u;
      return {
        x: v * v * m.x0 + 2 * v * u * m.cx + u * u * m.x1,
        y: v * v * m.y0 + 2 * v * u * m.cy + u * u * m.y1,
      };
    } else break;
  }
  return p;
}

const cache = new Map<string, MotionPlan>();

export function getPlan(maxScroll: number, duration: number, seed: number, W: number, H: number) {
  const key = `${Math.round(maxScroll)}|${duration.toFixed(3)}|${seed}`;
  let plan = cache.get(key);
  if (!plan) {
    if (cache.size > 20) cache.clear();
    plan = buildPlan(maxScroll, duration, seed, W, H);
    cache.set(key, plan);
  }
  return plan;
}

/** macOS-style arrow pointer with its tip at (x, y). */
export function drawCursor(ctx: CanvasRenderingContext2D, x: number, y: number, size = 1) {
  const s = 1.05 * size;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 22);
  ctx.lineTo(5.2, 17);
  ctx.lineTo(8.8, 25.4);
  ctx.lineTo(12.2, 24);
  ctx.lineTo(8.7, 15.8);
  ctx.lineTo(15.6, 15.8);
  ctx.closePath();
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1.5;
  ctx.fillStyle = "#fff";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
  ctx.shadowColor = "transparent";
  ctx.fillStyle = "#000";
  ctx.fill();
  ctx.restore();
}
