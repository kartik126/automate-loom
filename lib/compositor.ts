import { cursorAt, drawCursor, getPlan, scrollAt } from "./motion";
import { ClipMedia, layout, Scene } from "./scene";

export const W = 1920;
export const H = 1080;
export const FPS = 30;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Corner = "bottom-left" | "bottom-right" | "top-left" | "top-right";

export interface Settings {
  bubbleSize: number; // diameter in output pixels
  zoom: number; // 1 = face video just covers the circle
  faceX: number; // -1..1, pans the face inside the bubble
  faceY: number; // -1..1
  corner: Corner;
  stretch: boolean; // fit a screen recording to the intro length
  cursor: boolean; // fake mouse pointer on screenshots
  cursorSize: number;
  scrollSeed: number; // change for a different scroll take
  headerPx: number; // top rows (source px) of the header source that stay fixed
  useBarImage: boolean; // header comes from the saved browser-bar image
  leftPx: number; // left columns (screenshot px) that stay fixed, e.g. a site's sidebar
  // Replace text on the saved bar image, per job. Rects are in bar-image pixels.
  titleRect: Rect | null;
  urlRect: Rect | null;
  tabTitle: string;
  tabUrl: string;
  imageSeconds: number; // how long an image clip (e.g. a review) stays on screen
}

export const DEFAULT_SETTINGS: Settings = {
  bubbleSize: 340,
  zoom: 1.15,
  faceX: 0,
  faceY: 0,
  corner: "bottom-left",
  stretch: true,
  cursor: true,
  cursorSize: 1,
  scrollSeed: 1,
  headerPx: 0,
  useBarImage: false,
  leftPx: 0,
  titleRect: null,
  urlRect: null,
  tabTitle: "",
  tabUrl: "",
  imageSeconds: 4,
};

/** Anything a video frame can come from: a playing <video> or a decoded frame on a canvas. */
export type VideoLike = HTMLVideoElement | HTMLCanvasElement | OffscreenCanvas;

/** Width/height of a frame source, or [0, 0] if it has no frame yet. */
export function frameSize(el: VideoLike | HTMLImageElement): [number, number] {
  if (el instanceof HTMLVideoElement) return el.readyState >= 2 ? [el.videoWidth, el.videoHeight] : [0, 0];
  if (el instanceof HTMLImageElement) return [el.naturalWidth, el.naturalHeight];
  return [el.width, el.height];
}

export type JobMedia =
  | { kind: "image"; el: HTMLImageElement }
  | { kind: "video"; el: VideoLike; duration?: number }
  | null;

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

/** Speed for a screen recording so it lasts as long as the intro. */
export function playbackRateFor(jobDuration: number, faceDuration: number, stretch: boolean) {
  if (!stretch || !(jobDuration > 0) || !(faceDuration > 0)) return 1;
  return Math.min(16, Math.max(0.0625, jobDuration / faceDuration));
}

const FADE = 0.3; // seconds, fade-in when the screen switches

export function drawFrame(
  ctx: CanvasRenderingContext2D,
  s: Settings,
  face: VideoLike | null,
  scene: Scene,
  t: number,
  bar: HTMLImageElement | null = null,
) {
  ctx.save();
  const full = { x: 0, y: 0, w: W, h: H };
  const { jobEnd, segs } = layout(scene);
  const seg = segs.find((g) => t >= g.start && t < g.end);
  let since: number; // seconds since the current shot started
  if (seg) {
    drawClip(ctx, seg.clip);
    since = t - seg.start;
  } else {
    drawJob(ctx, s, scene.job, full, Math.min(t, jobEnd), jobEnd, bar);
    const back = segs.length ? segs[segs.length - 1].end : Infinity; // back to the job post
    since = t >= back ? t - back : Infinity;
  }
  if (since < FADE) {
    ctx.fillStyle = `rgba(0,0,0,${1 - since / FADE})`;
    ctx.fillRect(0, 0, W, H);
  }
  if (face && frameSize(face)[0] > 0) drawBubble(ctx, s, face);
  ctx.restore();
}

function drawClip(ctx: CanvasRenderingContext2D, clip: ClipMedia) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  const el = clip.el;
  const [w, h] = frameSize(el);
  if (!w || !h) return;
  const k = Math.min(W / w, H / h);
  ctx.drawImage(el, (W - w * k) / 2, (H - h * k) / 2, w * k, h * k);
}

/** Where the fixed regions end, in output pixels: header height and sidebar width. */
export function fixedGuides(s: Settings, img: HTMLImageElement, bar: HTMLImageElement | null) {
  if (!img.naturalWidth) return { headH: 0, leftW: 0 };
  const fromBar = s.useBarImage && bar && bar.naturalWidth > 0;
  const src = fromBar ? bar! : img;
  const px = Math.min(Math.max(0, s.headerPx), src.naturalHeight, fromBar ? Infinity : img.naturalHeight - 1);
  const leftPx = Math.min(Math.max(0, s.leftPx), img.naturalWidth - 1);
  return { headH: px * (W / src.naturalWidth), leftW: leftPx * (W / img.naturalWidth) };
}

function drawJob(
  ctx: CanvasRenderingContext2D,
  s: Settings,
  job: JobMedia,
  c: { x: number; y: number; w: number; h: number },
  t: number,
  duration: number,
  bar: HTMLImageElement | null,
) {
  ctx.fillStyle = job ? "#000" : "#1b1c24";
  ctx.fillRect(c.x, c.y, c.w, c.h);

  if (!job) {
    ctx.fillStyle = "#6f7385";
    ctx.font = `500 34px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Drop or paste your screen recording", c.x + c.w / 2, c.y + c.h / 2);
    ctx.textAlign = "left";
    return;
  }

  if (job.kind === "image") {
    const img = job.el;
    if (!img.naturalWidth) return;

    // Fixed header (tabs + address bar): from the saved bar image, or the
    // screenshot's own top rows. Only the page below it scrolls.
    const fromBar = s.useBarImage && bar && bar.naturalWidth > 0;
    const headSrc = fromBar ? bar! : img;
    const headPx = Math.min(Math.max(0, s.headerPx), headSrc.naturalHeight, fromBar ? Infinity : img.naturalHeight - 1);
    const headH = headPx * (c.w / headSrc.naturalWidth);
    const pageTop = fromBar ? 0 : headPx; // where the page starts in the screenshot
    const scale = c.w / img.naturalWidth;
    // Fixed sidebar: the screenshot's left columns, shown as they are at the top.
    const leftPx = Math.min(Math.max(0, s.leftPx), img.naturalWidth - 1);
    const leftW = leftPx * scale;
    const page = { x: c.x + leftW, y: c.y + headH, w: c.w - leftW, h: c.h - headH };

    const pageSrcH = img.naturalHeight - pageTop;
    const visibleSrcH = Math.min(pageSrcH, page.h / scale);
    const maxScroll = (pageSrcH - visibleSrcH) * scale; // output pixels
    const plan = duration > 0 ? getPlan(maxScroll, duration, s.scrollSeed, page.w, page.h) : null;
    const y = plan ? Math.min(maxScroll, Math.max(0, scrollAt(plan, t))) : 0;
    ctx.drawImage(img, leftPx, pageTop + y / scale, img.naturalWidth - leftPx, visibleSrcH, page.x, page.y, page.w, visibleSrcH * scale);
    if (leftPx > 0) ctx.drawImage(img, 0, pageTop, leftPx, visibleSrcH, c.x, page.y, leftW, visibleSrcH * scale);
    if (headH > 0) {
      ctx.drawImage(headSrc, 0, 0, headSrc.naturalWidth, headPx, c.x, c.y, c.w, headH);
      if (fromBar) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(c.x, c.y, c.w, headH);
        ctx.clip();
        drawBarText(ctx, s, bar!, c.w / bar!.naturalWidth, c.x, c.y);
        ctx.restore();
      }
    }
    if (plan && s.cursor) {
      const p = cursorAt(plan, t);
      drawCursor(ctx, page.x + p.x, page.y + p.y, s.cursorSize);
    }
    return;
  }

  const v = job.el;
  const [vw, vh] = frameSize(v);
  if (!vw || !vh) return;
  const scale = Math.min(c.w / vw, c.h / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  ctx.drawImage(v, c.x + (c.w - dw) / 2, c.y + (c.h - dh) / 2, dw, dh);
}

function drawBubble(ctx: CanvasRenderingContext2D, s: Settings, face: VideoLike) {
  const D = s.bubbleSize;
  const r = D / 2;
  const m = 56;
  const cx = s.corner.endsWith("right") ? W - m - r : m + r;
  const cy = s.corner.startsWith("bottom") ? H - m - r : m + r;

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  const [fw, fh] = frameSize(face);
  const sc = Math.max(D / fw, D / fh) * s.zoom;
  const dw = fw * sc;
  const dh = fh * sc;
  const dx = cx - dw / 2 + s.faceX * ((dw - D) / 2);
  const dy = cy - dh / 2 + s.faceY * ((dh - D) / 2);
  ctx.drawImage(face, dx, dy, dw, dh);
  ctx.restore();

  ctx.lineWidth = 6;
  ctx.strokeStyle = "#fff";
  ctx.beginPath();
  ctx.arc(cx, cy, r - 3, 0, Math.PI * 2);
  ctx.stroke();
}

// ---- Replacing the tab title / URL on the saved bar image

interface Region {
  bg: [number, number, number];
  fg: string;
  font: number; // source px
  left: number; // source px
  mid: number; // source px
}

const regionCache = new WeakMap<HTMLImageElement, Map<string, Region>>();

/** Reads the marked area: background colour, text colour, size and position. */
function analyzeRegion(img: HTMLImageElement, r: Rect): Region {
  let byImg = regionCache.get(img);
  if (!byImg) regionCache.set(img, (byImg = new Map()));
  const key = `${r.x},${r.y},${r.w},${r.h}`;
  const hit = byImg.get(key);
  if (hit) return hit;

  const w = Math.max(1, Math.round(r.w));
  const h = Math.max(1, Math.round(r.h));
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const x = cv.getContext("2d", { willReadFrequently: true })!;
  x.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;

  // Background = most common colour.
  const counts = new Map<number, number>();
  for (let i = 0; i < d.length; i += 4) {
    const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let bgKey = 0;
  let best = -1;
  counts.forEach((n, k) => {
    if (n > best) {
      best = n;
      bgKey = k;
    }
  });
  let br = 0, bgc = 0, bb = 0, bn = 0;
  for (let i = 0; i < d.length; i += 4) {
    const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
    if (k === bgKey) {
      br += d[i];
      bgc += d[i + 1];
      bb += d[i + 2];
      bn++;
    }
  }
  const bg: [number, number, number] = [br / bn, bgc / bn, bb / bn].map(Math.round) as [number, number, number];

  // Text = pixels clearly different from the background.
  let minX = w, minY = h, maxY = -1, far = 0;
  let fg = "#1f1f1f";
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const i = (py * w + px) * 4;
      const dist = Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]);
      if (dist > 90) {
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      if (dist > far) {
        far = dist;
        fg = `rgb(${d[i]},${d[i + 1]},${d[i + 2]})`;
      }
    }
  }
  const sy = r.h / h;
  const sx = r.w / w;
  const region: Region =
    maxY < 0
      ? { bg, fg, font: r.h * 0.5, left: r.x + 4, mid: r.y + r.h / 2 }
      : {
          bg,
          fg,
          font: ((maxY - minY + 1) * sy) / 0.8,
          left: r.x + minX * sx,
          mid: r.y + ((minY + maxY + 1) / 2) * sy,
        };
  byImg.set(key, region);
  return region;
}

function drawBarText(
  ctx: CanvasRenderingContext2D,
  s: Settings,
  bar: HTMLImageElement,
  scale: number,
  ox: number,
  oy: number,
) {
  const items: [Rect | null, string][] = [
    [s.titleRect, s.tabTitle],
    [s.urlRect, s.tabUrl],
  ];
  for (const [rect, text] of items) {
    if (!rect || !text.trim()) continue;
    const a = analyzeRegion(bar, rect);
    const x = ox + rect.x * scale;
    const y = oy + rect.y * scale;
    const w = rect.w * scale;
    const h = rect.h * scale;
    const bg = `rgb(${a.bg.join(",")})`;

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = a.fg;
    ctx.font = `400 ${a.font * scale}px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillText(text.trim(), ox + a.left * scale, oy + a.mid * scale + a.font * scale * 0.04);
    // Fade the end like Chrome does with long titles.
    const fade = Math.min(28, w * 0.2);
    const g = ctx.createLinearGradient(x + w - fade, 0, x + w, 0);
    g.addColorStop(0, `rgba(${a.bg.join(",")},0)`);
    g.addColorStop(1, bg);
    ctx.fillStyle = g;
    ctx.fillRect(x + w - fade, y, fade, h);
    ctx.restore();
  }
}
