import { JobMedia, playbackRateFor, VideoLike } from "./compositor";

/** A project demo, client review, etc. shown full screen while the face keeps talking. */
export type ClipMedia =
  | { kind: "video"; el: VideoLike; duration?: number } // duration: when el isn't a <video>
  | { kind: "image"; el: HTMLImageElement };

export interface Scene {
  job: JobMedia;
  clips: ClipMedia[];
  duration: number; // face video length
  showcaseAt: number; // when the clips start
  imageSeconds: number; // how long each image clip shows
  stretch: boolean; // fit a job screen recording to the job-post part
}

export interface ClipSeg {
  start: number;
  end: number;
  clip: ClipMedia;
}

export interface Layout {
  jobEnd: number; // the job post fills [0, jobEnd], then the clips play
  segs: ClipSeg[];
}

export function clipLength(c: ClipMedia, imageSeconds: number) {
  if (c.kind === "image") return imageSeconds;
  return mediaDuration(c);
}

export function mediaDuration(m: { el: unknown; duration?: number }): number {
  if (m.duration !== undefined) return m.duration;
  return m.el instanceof HTMLVideoElement && Number.isFinite(m.el.duration) ? m.el.duration : 0;
}

/** Job post first, then the clips back to back, then the job post again if time is left. */
export function layout(sc: Scene): Layout {
  const d = sc.duration || 0;
  if (!sc.clips.length) return { jobEnd: d, segs: [] };
  const jobEnd = Math.min(Math.max(0, sc.showcaseAt), d);
  const segs: ClipSeg[] = [];
  let t = jobEnd;
  for (const clip of sc.clips) {
    if (t >= d) break;
    const len = clipLength(clip, sc.imageSeconds);
    if (len <= 0) continue;
    segs.push({ start: t, end: Math.min(t + len, d), clip });
    t += len;
  }
  return { jobEnd, segs };
}

function syncVideo(v: HTMLVideoElement, local: number, play: boolean) {
  if (!Number.isFinite(v.duration)) return;
  const target = Math.min(Math.max(0, local), Math.max(0, v.duration - 0.05));
  if (play) {
    if (v.paused) {
      if (Math.abs(v.currentTime - target) > 0.1) v.currentTime = target;
      v.play().catch(() => {});
    } else if (Math.abs(v.currentTime - target) > 0.35) {
      v.currentTime = target; // drifted: catch up
    }
  } else {
    if (!v.paused) v.pause();
    if (!v.seeking && Math.abs(v.currentTime - target) > 0.04) v.currentTime = target;
  }
}

/** Keeps every video in the scene at the right point for time `t`. Call every frame. */
export function syncScene(sc: Scene, t: number, playing: boolean) {
  const { jobEnd, segs } = layout(sc);
  if (sc.job?.kind === "video" && sc.job.el instanceof HTMLVideoElement) {
    const v = sc.job.el;
    const rate = playbackRateFor(v.duration, jobEnd, sc.stretch);
    if (v.playbackRate !== rate) v.playbackRate = rate;
    syncVideo(v, Math.min(t, jobEnd) * rate, playing && t < jobEnd);
  }
  const active = new Set<HTMLVideoElement>();
  for (const g of segs) {
    if (g.clip.kind !== "video" || !(g.clip.el instanceof HTMLVideoElement)) continue;
    const on = t >= g.start && t < g.end;
    if (on) active.add(g.clip.el);
    // The same file can appear only once, but guard anyway.
    if (!on && active.has(g.clip.el)) continue;
    syncVideo(g.clip.el, t - g.start, playing && on);
  }
}

export function pauseScene(sc: Scene) {
  if (sc.job?.kind === "video" && sc.job.el instanceof HTMLVideoElement) sc.job.el.pause();
  for (const c of sc.clips) if (c.kind === "video" && c.el instanceof HTMLVideoElement) c.el.pause();
}
