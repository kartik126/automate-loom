import { drawFrame, FPS, JobMedia, Settings } from "./compositor";
import { ClipMedia, pauseScene, Scene, syncScene } from "./scene";

const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1.640028,mp4a.40.2",
  "video/mp4;codecs=avc1.4d0028,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm",
];

export function pickMime(): string {
  return MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
}

export function loadVideo(src: string, muted: boolean): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.playsInline = true;
    v.preload = "auto";
    v.muted = muted;
    v.oncanplaythrough = () => resolve(v);
    v.onerror = () => reject(new Error(`Could not load video: ${src}`));
    v.src = src;
    v.load();
  });
}

export type RenderClip = { kind: "image"; el: HTMLImageElement } | { kind: "video"; url: string };

export type RenderJob =
  | { kind: "image"; el: HTMLImageElement }
  | { kind: "video"; url: string }
  | null;

interface RenderOptions {
  canvas: HTMLCanvasElement;
  faceUrl: string;
  job: RenderJob;
  settings: Settings;
  onProgress: (p: number) => void;
  signal: AbortSignal;
  /** Create this synchronously inside the click handler so Chrome lets it start. */
  audioCtx: AudioContext;
  bar: HTMLImageElement | null;
  clips: RenderClip[];
  showcaseAt: number;
  imageSeconds: number;
}

/**
 * Plays the intro once in real time while drawing every frame to `canvas`,
 * recording the canvas plus the intro's audio. Returns the finished file.
 */
export async function renderVideo(o: RenderOptions): Promise<{ blob: Blob; ext: string }> {
  const ctx = o.canvas.getContext("2d")!;
  const face = await loadVideo(o.faceUrl, false);
  const duration = face.duration;

  let job: JobMedia = null;
  if (o.job?.kind === "image") job = { kind: "image", el: o.job.el };
  if (o.job?.kind === "video") job = { kind: "video", el: await loadVideo(o.job.url, true) };

  // Fresh, muted copies of the clips: the face video carries the audio.
  const clips: ClipMedia[] = await Promise.all(
    o.clips.map(async (c): Promise<ClipMedia> =>
      c.kind === "image" ? c : { kind: "video", el: await loadVideo(c.url, true) },
    ),
  );
  const scene: Scene = {
    job,
    clips,
    duration,
    showcaseAt: o.showcaseAt,
    imageSeconds: o.imageSeconds,
    stretch: o.settings.stretch,
  };

  // Route the intro's audio into the recording (and not to the speakers).
  const audioCtx = o.audioCtx;
  await audioCtx.resume();
  const dest = audioCtx.createMediaStreamDestination();
  audioCtx.createMediaElementSource(face).connect(dest);

  syncScene(scene, 0, false);
  drawFrame(ctx, o.settings, face, scene, 0, o.bar);
  const videoStream = o.canvas.captureStream(FPS);
  const stream = new MediaStream([...videoStream.getVideoTracks(), ...dest.stream.getAudioTracks()]);

  const mimeType = pickMime();
  const rec = new MediaRecorder(stream, {
    mimeType: mimeType || undefined,
    videoBitsPerSecond: 12_000_000,
    audioBitsPerSecond: 192_000,
  });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise<void>((r) => (rec.onstop = () => r()));

  const cleanup = () => {
    face.pause();
    pauseScene(scene);
    stream.getTracks().forEach((t) => t.stop());
    audioCtx.close();
  };

  try {
    rec.start(1000);
    await face.play();

    await new Promise<void>((resolve, reject) => {
      let raf = 0;
      const tick = () => {
        if (o.signal.aborted) {
          cancelAnimationFrame(raf);
          reject(new DOMException("Render cancelled", "AbortError"));
          return;
        }
        syncScene(scene, face.currentTime, true);
        drawFrame(ctx, o.settings, face, scene, face.currentTime, o.bar);
        o.onProgress(Math.min(1, face.currentTime / duration));
        if (face.ended) return resolve();
        raf = requestAnimationFrame(tick);
      };
      tick();
    });

    // Let the final frame land in the recording.
    await new Promise((r) => setTimeout(r, 150));
    rec.stop();
    await stopped;
  } catch (e) {
    if (rec.state !== "inactive") rec.stop();
    cleanup();
    throw e;
  }
  cleanup();

  const type = rec.mimeType || mimeType || "video/webm";
  return { blob: new Blob(chunks, { type }), ext: type.includes("mp4") ? "mp4" : "webm" };
}
