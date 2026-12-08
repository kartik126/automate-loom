/**
 * Faster-than-real-time rendering with WebCodecs (via Mediabunny).
 *
 * Instead of playing everything and screen-recording the canvas, this decodes
 * each video frame by frame, draws the exact same compositor frame for every
 * output timestamp, and encodes it straight to MP4. It doesn't depend on
 * playback, so it keeps going when the tab is in the background.
 */
import {
  ALL_FORMATS,
  AudioBufferSink,
  AudioBufferSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  canEncodeAudio,
  canEncodeVideo,
  Input,
  InputVideoTrack,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  UrlSource,
  WrappedCanvas,
} from "mediabunny";
import { drawFrame, FPS, H, JobMedia, playbackRateFor, Settings, VideoLike, W } from "./compositor";
import { ClipMedia, layout, Scene } from "./scene";

export type MediaSrc = { url: string } | { blob: Blob };

export type FastClip = { kind: "image"; el: HTMLImageElement } | { kind: "video"; src: MediaSrc };

export interface FastRenderOptions {
  canvas: HTMLCanvasElement;
  faceUrl: string;
  job: { kind: "image"; el: HTMLImageElement } | { kind: "video"; src: MediaSrc } | null;
  clips: FastClip[];
  settings: Settings;
  bar: HTMLImageElement | null;
  showcaseAt: number;
  imageSeconds: number;
  onProgress: (p: number) => void;
  signal: AbortSignal;
}

export function canFastRender() {
  return typeof VideoEncoder !== "undefined" && typeof VideoDecoder !== "undefined";
}

const open = (src: MediaSrc) =>
  new Input({
    source: "url" in src ? new UrlSource(src.url) : new BlobSource(src.blob),
    formats: ALL_FORMATS,
  });

/** Pulls decoded frames for one video, at a precomputed list of increasing timestamps. */
class FrameFeed {
  private iter: AsyncGenerator<WrappedCanvas | null, void, unknown>;
  last: VideoLike | null = null;
  constructor(track: InputVideoTrack, timestamps: number[]) {
    this.iter = new CanvasSink(track, { poolSize: 2 }).canvasesAtTimestamps(timestamps);
  }
  async next() {
    const r = await this.iter.next();
    if (!r.done && r.value) this.last = r.value.canvas;
    return this.last;
  }
  async close() {
    await this.iter.return(undefined);
  }
}

// Yield to the event loop without timers (timers are throttled in background tabs).
const yieldNow = () =>
  new Promise<void>((r) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => r();
    ch.port2.postMessage(0);
  });

export async function fastRender(o: FastRenderOptions): Promise<{ blob: Blob; ext: string }> {
  if (!(await canEncodeVideo("avc", { width: W, height: H, quality: QUALITY_HIGH }))) {
    throw new Error("This browser can't encode H.264 with WebCodecs");
  }
  const inputs: Input[] = [];
  const feeds: FrameFeed[] = [];
  const track = async (src: MediaSrc) => {
    const input = open(src);
    inputs.push(input);
    const v = await input.getPrimaryVideoTrack();
    if (!v) throw new Error("A video has no video track");
    return { input, v, duration: await v.computeDuration() };
  };

  let output: Output | null = null;
  try {
    // ---- Open everything and work out the timeline.
    const face = await track({ url: o.faceUrl });
    const duration = face.duration;

    let jobVideo: Awaited<ReturnType<typeof track>> | null = null;
    const proxyCanvas = (): HTMLCanvasElement => document.createElement("canvas"); // replaced per frame
    let job: JobMedia = null;
    if (o.job?.kind === "image") job = { kind: "image", el: o.job.el };
    if (o.job?.kind === "video") {
      jobVideo = await track(o.job.src);
      job = { kind: "video", el: proxyCanvas(), duration: jobVideo.duration };
    }

    const clipTracks: (Awaited<ReturnType<typeof track>> | null)[] = [];
    const clips: ClipMedia[] = [];
    for (const c of o.clips) {
      if (c.kind === "image") {
        clipTracks.push(null);
        clips.push({ kind: "image", el: c.el });
      } else {
        const t = await track(c.src);
        clipTracks.push(t);
        clips.push({ kind: "video", el: proxyCanvas(), duration: t.duration });
      }
    }

    const scene: Scene = {
      job,
      clips,
      duration,
      showcaseAt: o.showcaseAt,
      imageSeconds: o.imageSeconds,
      stretch: o.settings.stretch,
    };
    const { jobEnd, segs } = layout(scene);
    const jobRate = jobVideo ? playbackRateFor(jobVideo.duration, jobEnd, o.settings.stretch) : 1;
    const frames = Math.max(1, Math.round(duration * FPS));
    const clamp = (t: number, d: number) => Math.min(Math.max(0, t), Math.max(0, d - 0.001));

    // What each video needs to show on each frame.
    type Need = { feed: "job" | number; ts: number };
    const plan: Need[][] = [];
    const faceTs: number[] = [];
    const jobTs: number[] = [];
    const clipTs: number[][] = clips.map(() => []);
    for (let i = 0; i < frames; i++) {
      const t = i / FPS;
      const need: Need[] = [];
      faceTs.push(clamp(t, duration));
      const seg = segs.find((g) => t >= g.start && t < g.end);
      if (seg) {
        const k = clips.indexOf(seg.clip);
        if (clipTracks[k]) {
          const ts = clamp(t - seg.start, clipTracks[k]!.duration);
          clipTs[k].push(ts);
          need.push({ feed: k, ts });
        }
      } else if (jobVideo) {
        const ts = clamp(Math.min(t, jobEnd) * jobRate, jobVideo.duration);
        jobTs.push(ts);
        need.push({ feed: "job", ts });
      }
      plan.push(need);
    }

    const faceFeed = new FrameFeed(face.v, faceTs);
    feeds.push(faceFeed);
    const jobFeed = jobVideo ? new FrameFeed(jobVideo.v, jobTs) : null;
    if (jobFeed) feeds.push(jobFeed);
    const clipFeeds = clipTracks.map((t, k) => (t ? new FrameFeed(t.v, clipTs[k]) : null));
    clipFeeds.forEach((f) => f && feeds.push(f));

    // ---- Output: H.264 video plus the face video's audio.
    output = new Output({
      format: new Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new BufferTarget(),
    });
    const videoSource = new CanvasSource(o.canvas, { codec: "avc", bitrate: QUALITY_HIGH });
    output.addVideoTrack(videoSource, { frameRate: FPS });

    const audioTrack = await face.input.getPrimaryAudioTrack();
    let audioSource: AudioBufferSource | null = null;
    if (audioTrack) {
      const opts = { numberOfChannels: audioTrack.numberOfChannels, sampleRate: audioTrack.sampleRate, bitrate: QUALITY_HIGH };
      const codec = (await canEncodeAudio("aac", opts)) ? "aac" : "opus";
      audioSource = new AudioBufferSource({ codec, bitrate: QUALITY_HIGH });
      output.addAudioTrack(audioSource);
    }
    await output.start();

    const ctx = o.canvas.getContext("2d")!;
    const aborted = () => {
      if (o.signal.aborted) throw new DOMException("Render cancelled", "AbortError");
    };

    const audioDone = (async () => {
      if (!audioTrack || !audioSource) return;
      for await (const { buffer } of new AudioBufferSink(audioTrack).buffers(0, duration)) {
        aborted();
        await audioSource.add(buffer);
      }
      audioSource.close();
    })();

    const prof = { decode: 0, draw: 0, encode: 0 };
    const videoDone = (async () => {
      for (let i = 0; i < frames; i++) {
        aborted();
        const t = i / FPS;
        let t0 = performance.now();
        const faceFrame = await faceFeed.next();
        for (const n of plan[i]) {
          if (n.feed === "job") {
            const f = await jobFeed!.next();
            if (f && job?.kind === "video") job.el = f;
          } else {
            const f = await clipFeeds[n.feed]!.next();
            const c = clips[n.feed];
            if (f && c.kind === "video") c.el = f;
          }
        }
        let t1 = performance.now();
        prof.decode += t1 - t0;
        drawFrame(ctx, o.settings, faceFrame, scene, t, o.bar);
        t0 = performance.now();
        prof.draw += t0 - t1;
        await videoSource.add(t, 1 / FPS);
        t1 = performance.now();
        prof.encode += t1 - t0;
        o.onProgress((i + 1) / frames);
        if (i % 8 === 0) await yieldNow();
      }
      videoSource.close();
    })();

    await Promise.all([videoDone, audioDone]);
    console.debug("[fastRender] ms per frame", {
      decode: +(prof.decode / frames).toFixed(2),
      draw: +(prof.draw / frames).toFixed(2),
      encode: +(prof.encode / frames).toFixed(2),
    });
    await output.finalize();
    const buf = (output.target as BufferTarget).buffer!;
    return { blob: new Blob([buf], { type: "video/mp4" }), ext: "mp4" };
  } catch (e) {
    if (output && output.state !== "finalized" && output.state !== "canceled") {
      await output.cancel().catch(() => {});
    }
    throw e;
  } finally {
    await Promise.all(feeds.map((f) => f.close().catch(() => {})));
    inputs.forEach((i) => i.dispose());
  }
}
