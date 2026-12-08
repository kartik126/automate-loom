"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Corner,
  DEFAULT_SETTINGS,
  drawFrame,
  H,
  JobMedia,
  Settings,
  W,
  fixedGuides,
} from "@/lib/compositor";
import { RenderClip, renderVideo } from "@/lib/render";
import { canFastRender, FastClip, fastRender } from "@/lib/fastRender";
import { ClipMedia, clipLength, layout, pauseScene, Scene, syncScene } from "@/lib/scene";

type Face = { file: string; label: string };
type ShowItem = { file: string; label: string; kind: "video" | "image" };
type Job = { kind: "image" | "video"; url: string; name: string };
type Mode = "idle" | "preview" | "render";

const SETTINGS_KEY = "pvm.settings";
const FACE_KEY = "pvm.face";
const BAR_KEY = "pvm.bar";
const SHOW_SEL_KEY = "pvm.showcase.selected";
const SHOW_AT_KEY = "pvm.showcase.at"; // per face file: when the clips start

const faceUrl = (file: string) => `/api/faces/${encodeURIComponent(file)}`;
const showUrl = (file: string) => `/api/showcase/${encodeURIComponent(file)}`;
const fmt = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function Maker() {
  const [faces, setFaces] = useState<Face[] | null>(null);
  const [facesDir, setFacesDir] = useState("");
  const [faceFile, setFaceFile] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [job, setJob] = useState<Job | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<Mode>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hiddenWarning, setHiddenWarning] = useState(false);
  const [renderKind, setRenderKind] = useState<"fast" | "realtime">("fast");
  const [lastRender, setLastRender] = useState<string | null>(null);
  const jobFileRef = useRef<File | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const faceRef = useRef<HTMLVideoElement | null>(null);
  const jobMediaRef = useRef<JobMedia>(null);
  const barRef = useRef<HTMLImageElement | null>(null);
  const guideUntilRef = useRef(0);
  const [showGuides, setShowGuides] = useState(true);
  const showGuidesRef = useRef(showGuides);
  useEffect(() => {
    showGuidesRef.current = showGuides;
  }, [showGuides]);
  const dragRef = useRef<"top" | "left" | null>(null);
  // Marking the tab-title / URL areas on the saved bar image.
  const [marking, setMarking] = useState<"titleRect" | "urlRect" | null>(null);
  const markingRef = useRef(marking);
  useEffect(() => {
    markingRef.current = marking;
  }, [marking]);
  const markStartRef = useRef<{ x: number; y: number } | null>(null);
  const markDraftRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const [barInfo, setBarInfo] = useState<{ w: number; h: number } | null>(null);
  // Showcase clips (projects, reviews…)
  const [showItems, setShowItems] = useState<ShowItem[] | null>(null);
  const [showDir, setShowDir] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [showAtMap, setShowAtMap] = useState<Record<string, number>>({});
  const [, setClipVersion] = useState(0); // re-render when a clip's length becomes known
  const clipCacheRef = useRef(new Map<string, ClipMedia>());
  const clipsRef = useRef<ClipMedia[]>([]);
  const showAtRef = useRef(0);

  const settingsRef = useRef(settings);
  const modeRef = useRef(mode);
  const renderCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) =>
    setSettings((s) => ({ ...s, [k]: v }));

  // ---- Settings persistence
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) setSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(raw) });
    } catch {}
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (loaded) localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }, [settings, loaded]);

  // ---- Face list from the faces/ folder
  const loadFaces = useCallback(async () => {
    const res = await fetch("/api/faces", { cache: "no-store" });
    const data: { dir: string; faces: Face[] } = await res.json();
    setFaces(data.faces);
    setFacesDir(data.dir);
    setFaceFile((cur) => {
      if (cur && data.faces.some((f) => f.file === cur)) return cur;
      const saved = localStorage.getItem(FACE_KEY);
      if (saved && data.faces.some((f) => f.file === saved)) return saved;
      return data.faces[0]?.file ?? null;
    });
  }, []);
  useEffect(() => {
    loadFaces().catch((e) => setError(String(e)));
  }, [loadFaces]);

  // ---- Showcase library from the showcase/ folder
  const loadShowcase = useCallback(async () => {
    const res = await fetch("/api/showcase", { cache: "no-store" });
    const data: { dir: string; items: ShowItem[] } = await res.json();
    setShowItems(data.items);
    setShowDir(data.dir);
    setSelected((cur) => cur.filter((f) => data.items.some((i) => i.file === f)));
  }, []);
  useEffect(() => {
    loadShowcase().catch((e) => setError(String(e)));
    try {
      setSelected(JSON.parse(localStorage.getItem(SHOW_SEL_KEY) ?? "[]"));
      setShowAtMap(JSON.parse(localStorage.getItem(SHOW_AT_KEY) ?? "{}"));
    } catch {}
  }, [loadShowcase]);
  useEffect(() => {
    if (loaded) localStorage.setItem(SHOW_SEL_KEY, JSON.stringify(selected));
  }, [selected, loaded]);
  useEffect(() => {
    if (loaded) localStorage.setItem(SHOW_AT_KEY, JSON.stringify(showAtMap));
  }, [showAtMap, loaded]);

  // Load selected clips (once each) and keep them in selection order.
  useEffect(() => {
    if (!showItems) return;
    const cache = clipCacheRef.current;
    for (const file of selected) {
      if (cache.has(file)) continue;
      const item = showItems.find((i) => i.file === file);
      if (!item) continue;
      if (item.kind === "image") {
        const img = new Image();
        img.src = showUrl(file);
        cache.set(file, { kind: "image", el: img });
        img.decode().then(() => setClipVersion((v) => v + 1)).catch(() => {});
      } else {
        const v = document.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.preload = "auto";
        v.src = showUrl(file);
        v.onloadedmetadata = () => setClipVersion((n) => n + 1);
        cache.set(file, { kind: "video", el: v });
      }
    }
    // Pause clips that were deselected.
    cache.forEach((c, file) => {
      if (!selected.includes(file) && c.el instanceof HTMLVideoElement) c.el.pause();
    });
    clipsRef.current = selected.map((f) => cache.get(f)).filter(Boolean) as ClipMedia[];
  }, [selected, showItems]);

  const showcaseAt = faceFile && showAtMap[faceFile] !== undefined ? showAtMap[faceFile] : duration * 0.5;
  useEffect(() => {
    showAtRef.current = showcaseAt;
  }, [showcaseAt]);
  const setShowcaseAt = (t: number) => {
    if (faceFile) setShowAtMap((m) => ({ ...m, [faceFile]: Math.round(t * 10) / 10 }));
  };

  const makeScene = (): Scene => {
    const f = faceRef.current;
    return {
      job: jobMediaRef.current,
      clips: clipsRef.current,
      duration: f && isFinite(f.duration) ? f.duration : 0,
      showcaseAt: showAtRef.current,
      imageSeconds: settingsRef.current.imageSeconds,
      stretch: settingsRef.current.stretch,
    };
  };

  // ---- Preview face element
  useEffect(() => {
    const v = document.createElement("video");
    v.playsInline = true;
    v.preload = "auto";
    v.onended = () => stopPreview();
    faceRef.current = v;
    return () => v.pause();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = faceRef.current;
    if (!v) return;
    if (!faceFile) {
      v.removeAttribute("src");
      setDuration(0);
      return;
    }
    localStorage.setItem(FACE_KEY, faceFile);
    v.src = faceUrl(faceFile);
    v.onloadedmetadata = () => {
      setDuration(v.duration);
      v.currentTime = Math.min(0.5, v.duration / 2);
      setTime(v.currentTime);
    };
  }, [faceFile]);

  // ---- Saved browser-bar image (kept in localStorage)
  const applyBar = useCallback(async (dataUrl: string) => {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    barRef.current = img;
    setBarInfo({ w: img.naturalWidth, h: img.naturalHeight });
    return img;
  }, []);
  useEffect(() => {
    const saved = localStorage.getItem(BAR_KEY);
    if (saved) applyBar(saved).catch(() => localStorage.removeItem(BAR_KEY));
  }, [applyBar]);
  const loadBar = async (file: File) => {
    const dataUrl = await new Promise<string>((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result as string);
      fr.onerror = rej;
      fr.readAsDataURL(file);
    });
    try {
      const img = await applyBar(dataUrl);
      try {
        localStorage.setItem(BAR_KEY, dataUrl);
      } catch {
        setError("Bar image is too large to remember between sessions; crop it to just the top bar.");
      }
      guideUntilRef.current = performance.now() + 1500;
      set("headerPx", img.naturalHeight);
    } catch {
      setError("Couldn't read that image.");
    }
  };

  // ---- Job post (screenshot or recording)
  const loadJob = useCallback(async (file: File) => {
    const kind = file.type.startsWith("image/")
      ? "image"
      : file.type.startsWith("video/")
        ? "video"
        : null;
    if (!kind) return setError("That file isn't an image or a video.");
    setError(null);
    const url = URL.createObjectURL(file);
    jobFileRef.current = file;
    try {
      if (kind === "image") {
        const img = new Image();
        img.src = url;
        await img.decode();
        jobMediaRef.current = { kind, el: img };
      } else {
        const v = document.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.preload = "auto";
        v.src = url;
        await new Promise((r, j) => {
          v.onloadeddata = r;
          v.onerror = j;
        });
        jobMediaRef.current = { kind, el: v };
      }
      setJob((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { kind, url, name: file.name || `pasted.${kind === "image" ? "png" : "mp4"}` };
      });
    } catch {
      URL.revokeObjectURL(url);
      setError("Couldn't read that file.");
    }
  }, []);

  // ---- Capture sent by the Chrome extension: /?inbox=<id>
  const [captureNote, setCaptureNote] = useState<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("inbox");
    if (!id) return;
    window.history.replaceState(null, "", window.location.pathname);
    (async () => {
      const meta: { title?: string; url?: string; jobTitle?: string } = await fetch(
        `/api/inbox/${encodeURIComponent(id)}`,
      ).then((r) => {
        if (!r.ok) throw new Error("Capture not found");
        return r.json();
      });
      const blob = await fetch(`/api/inbox/${encodeURIComponent(id)}?part=image`).then((r) => r.blob());
      const name =
        (meta.jobTitle || "job")
          .replace(/[^\w\s-]/g, "")
          .trim()
          .replace(/\s+/g, "-")
          .slice(0, 80) || "job";
      await loadJob(new File([blob], `${name}.${blob.type === "image/png" ? "png" : "jpg"}`, { type: blob.type }));
      // The capture is the page only, so the tabs come from the saved bar image,
      // with this job's tab title and URL written in.
      setSettings((cur) => ({
        ...cur,
        useBarImage: true,
        tabTitle: meta.title ?? cur.tabTitle,
        tabUrl: (meta.url ?? cur.tabUrl).replace(/^https?:\/\/(www\.)?/, ""),
      }));
      setCaptureNote(
        localStorage.getItem(BAR_KEY)
          ? `Captured “${meta.jobTitle || meta.title || "job"}” from Chrome.`
          : "Captured from Chrome. One-time setup: add a Saved bar image (your tabs + address bar) under Fixed parts.",
      );
    })().catch((e) => setError(`Couldn't load the capture: ${(e as Error).message}`));
  }, [loadJob]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.files ?? []).find(
        (f) => f.type.startsWith("image/") || f.type.startsWith("video/"),
      );
      if (file) {
        e.preventDefault();
        loadJob(file);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [loadJob]);

  // ---- Preview draw loop
  useEffect(() => {
    const ctx = canvasRef.current!.getContext("2d")!;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (modeRef.current === "render") {
        if (renderCanvasRef.current) ctx.drawImage(renderCanvasRef.current, 0, 0);
        return;
      }
      const f = faceRef.current;
      const sc = makeScene();
      const t = f?.currentTime ?? 0;
      syncScene(sc, t, modeRef.current === "preview");
      const sNow = markingRef.current ? { ...settingsRef.current, tabTitle: "", tabUrl: "" } : settingsRef.current;
      drawFrame(ctx, sNow, f, sc, t, barRef.current);
      // Marked text areas on the saved bar (preview only).
      const bar = barRef.current;
      if (bar && sNow.useBarImage && jobMediaRef.current?.kind === "image" && (markingRef.current || (modeRef.current === "idle" && showGuidesRef.current))) {
        const k = W / bar.naturalWidth;
        ctx.save();
        ctx.strokeStyle = "#00c2ff";
        ctx.lineWidth = 3;
        ctx.setLineDash([10, 6]);
        for (const r of [sNow.titleRect, sNow.urlRect]) if (r) ctx.strokeRect(r.x * k, r.y * k, r.w * k, r.h * k);
        const dr = markDraftRef.current;
        if (dr) {
          ctx.setLineDash([]);
          ctx.fillStyle = "rgba(0,194,255,0.2)";
          ctx.fillRect(dr.x, dr.y, dr.w, dr.h);
          ctx.strokeRect(dr.x, dr.y, dr.w, dr.h);
        }
        ctx.restore();
      }
      // Draggable red guides marking the fixed top bar and sidebar (preview only).
      const jm = jobMediaRef.current;
      const showGuides =
        jm?.kind === "image" &&
        ((modeRef.current === "idle" && showGuidesRef.current) || performance.now() < guideUntilRef.current);
      if (showGuides) {
        const { headH, leftW } = fixedGuides(settingsRef.current, jm.el, barRef.current);
        const lx = Math.max(3, leftW);
        ctx.save();
        ctx.strokeStyle = "#ff3b30";
        ctx.lineWidth = 4;
        ctx.setLineDash([18, 10]);
        ctx.beginPath();
        ctx.moveTo(0, Math.max(3, headH));
        ctx.lineTo(W, Math.max(3, headH));
        ctx.moveTo(lx, headH);
        ctx.lineTo(lx, H);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = "600 22px -apple-system, sans-serif";
        ctx.textBaseline = "middle";
        const tag = (text: string, x: number, y: number) => {
          const w = ctx.measureText(text).width + 24;
          ctx.fillStyle = "#ff3b30";
          ctx.beginPath();
          ctx.roundRect(x, y - 17, w, 34, 17);
          ctx.fill();
          ctx.fillStyle = "#fff";
          ctx.fillText(text, x + 12, y + 1);
        };
        tag("↕ drag: bottom of browser bar", W - 420, Math.max(20, headH));
        tag("↔ drag: sidebar edge", lx + 10, headH + (H - headH) / 2);
        ctx.restore();
      }
      if (modeRef.current === "preview" && f) setTime(f.currentTime);
    };
    tick();
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Other videos follow the face video via syncScene() in the draw loop.
  const seek = (t: number) => {
    const f = faceRef.current;
    if (!f) return;
    f.currentTime = t;
    setTime(t);
  };

  function stopPreview() {
    faceRef.current?.pause();
    pauseScene(makeScene());
    setMode((m) => (m === "preview" ? "idle" : m));
  }

  const startPreview = async () => {
    const f = faceRef.current;
    if (!f || !faceFile) return;
    if (f.ended || f.currentTime >= f.duration - 0.05) seek(0);
    await f.play();
    setMode("preview");
  };

  // ---- Render
  const startRender = async () => {
    if (!faceFile) return;
    const audioCtx = new AudioContext(); // must be created before any await
    stopPreview();
    const ac = new AbortController();
    abortRef.current = ac;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    renderCanvasRef.current = canvas;
    setError(null);
    setProgress(0);
    setMode("render");

    const jm = jobMediaRef.current;
    const started = performance.now();
    const realtime = () => {
      setRenderKind("realtime");
      return renderVideo({
        canvas,
        faceUrl: faceUrl(faceFile),
        job:
          jm?.kind === "image"
            ? { kind: "image", el: jm.el }
            : jm?.kind === "video" && job
              ? { kind: "video", url: job.url }
              : null,
        settings,
        onProgress: setProgress,
        signal: ac.signal,
        audioCtx,
        bar: barRef.current,
        clips: selected
          .map((file): RenderClip | null => {
            const c = clipCacheRef.current.get(file);
            if (!c) return null;
            return c.kind === "image" ? c : { kind: "video", url: showUrl(file) };
          })
          .filter((c): c is RenderClip => c !== null),
        showcaseAt,
        imageSeconds: settings.imageSeconds,
      });
    };
    const fast = () => {
      setRenderKind("fast");
      return fastRender({
        canvas,
        faceUrl: faceUrl(faceFile),
        job:
          jm?.kind === "image"
            ? { kind: "image", el: jm.el }
            : jm?.kind === "video" && jobFileRef.current
              ? { kind: "video", src: { blob: jobFileRef.current } }
              : null,
        clips: selected
          .map((file): FastClip | null => {
            const c = clipCacheRef.current.get(file);
            if (!c) return null;
            return c.kind === "image" ? c : { kind: "video", src: { url: showUrl(file) } };
          })
          .filter((c): c is FastClip => c !== null),
        settings,
        bar: barRef.current,
        showcaseAt,
        imageSeconds: settings.imageSeconds,
        onProgress: setProgress,
        signal: ac.signal,
      });
    };
    try {
      let result: { blob: Blob; ext: string };
      if (canFastRender()) {
        try {
          result = await fast();
        } catch (e) {
          if ((e as Error).name === "AbortError") throw e;
          console.warn("Fast render failed, falling back to real time:", e);
          setProgress(0);
          result = await realtime();
        }
      } else {
        result = await realtime();
      }
      const { blob, ext } = result;
      setLastRender(`Rendered in ${((performance.now() - started) / 1000).toFixed(1)}s`);
      const base = job ? job.name.replace(/\.[^.]+$/, "") : "proposal";
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${base}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message ?? String(e));
    } finally {
      if (audioCtx.state !== "closed") audioCtx.close();
      renderCanvasRef.current = null;
      abortRef.current = null;
      setMode("idle");
      seek(0);
    }
  };

  useEffect(() => {
    const onVis = () => {
      if (document.hidden && modeRef.current === "render") setHiddenWarning(true);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  useEffect(() => {
    if (mode === "render") setHiddenWarning(false);
  }, [mode]);

  const toCanvas = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    // canvas uses object-fit: contain, so account for letterboxing
    const scale = Math.min(r.width / W, r.height / H);
    const ox = (r.width - W * scale) / 2;
    const oy = (r.height - H * scale) / 2;
    return { x: (e.clientX - r.left - ox) / scale, y: (e.clientY - r.top - oy) / scale };
  };
  const guideHit = (e: React.PointerEvent<HTMLCanvasElement>): "top" | "left" | null => {
    const jm = jobMediaRef.current;
    if (mode !== "idle" || !showGuides || jm?.kind !== "image") return null;
    const { x, y } = toCanvas(e);
    const { headH, leftW } = fixedGuides(settings, jm.el, barRef.current);
    if (Math.abs(y - headH) < 22) return "top";
    if (y > headH && Math.abs(x - Math.max(3, leftW)) < 22) return "left";
    return null;
  };

  const busy = mode === "render";

  return (
    <div className="app">
      <aside className="panel">
        <h1>Proposal Video Maker</h1>

        <section>
          <div className="row between">
            <h2>1. Intro</h2>
            <button className="link" onClick={() => loadFaces()} disabled={busy}>
              Refresh
            </button>
          </div>
          {faces === null ? (
            <p className="muted">Loading…</p>
          ) : faces.length === 0 ? (
            <p className="muted">
              No intros yet. Put your MP4s in <code>{facesDir}</code> and click Refresh.
            </p>
          ) : (
            <div className="faces">
              {faces.map((f) => (
                <button
                  key={f.file}
                  className={`face ${f.file === faceFile ? "selected" : ""}`}
                  onClick={() => {
                    stopPreview();
                    setFaceFile(f.file);
                  }}
                  disabled={busy}
                  title={f.file}
                >
                  <video src={`${faceUrl(f.file)}#t=0.5`} muted preload="metadata" playsInline />
                  <span>{f.label}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section>
          <h2>2. Screen recording</h2>
          {captureNote && <p className="hint" style={{ marginBottom: 10 }}>{captureNote}</p>}
          <label
            className={`drop ${dragging ? "over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const f = e.dataTransfer.files[0];
              if (f) loadJob(f);
            }}
          >
            <input
              type="file"
              accept="image/*,video/*"
              hidden
              disabled={busy}
              onChange={(e) => e.target.files?.[0] && loadJob(e.target.files[0])}
            />
            {job ? (
              <>
                <strong>{job.name}</strong>
                <span className="muted">
                  {job.kind === "image" ? "Image, scrolls automatically" : "Screen recording"} ·
                  click to replace
                </span>
              </>
            ) : (
              <>
                <strong>Drop your screen recording</strong>
                <span className="muted">or a full-page screenshot · click to choose · or paste with ⌘V</span>
              </>
            )}
          </label>
          {job?.kind === "image" && (
            <>
              <div className="row between">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={settings.cursor}
                    onChange={(e) => set("cursor", e.target.checked)}
                  />
                  Show mouse cursor
                </label>
                <button
                  className="link"
                  onClick={() => set("scrollSeed", Math.floor(Math.random() * 1e9))}
                  disabled={busy}
                >
                  Shuffle scroll
                </button>
              </div>
              {settings.cursor && (
                <Slider label="Cursor size" min={0.5} max={1.6} step={0.05} value={settings.cursorSize} onChange={(v) => set("cursorSize", v)} />
              )}
            </>
          )}
          {job?.kind === "image" && (
            <div className="header-box">
              <div className="row between">
                <strong className="small">Fixed parts</strong>
                <span className="muted small">stay put while the page scrolls</span>
              </div>
              <div className="seg">
                <button
                  className={!settings.useBarImage ? "on" : ""}
                  onClick={() => set("useBarImage", false)}
                >
                  From screenshot
                </button>
                <button
                  className={settings.useBarImage ? "on" : ""}
                  onClick={() => set("useBarImage", true)}
                >
                  Saved bar image
                </button>
              </div>
              {settings.useBarImage && (
                <label className="drop small-drop">
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => e.target.files?.[0] && loadBar(e.target.files[0])}
                  />
                  {barInfo ? (
                    <span>
                      Bar image saved ({barInfo.w}×{barInfo.h}) · click to replace
                    </span>
                  ) : (
                    <span>Choose a screenshot of your browser&apos;s tabs + address bar</span>
                  )}
                </label>
              )}
              {settings.useBarImage && barInfo && (
                <div className="bar-text">
                  <label className="field">
                    <span className="row between">
                      Tab title
                      <button className="link" onClick={() => setMarking(marking === "titleRect" ? null : "titleRect")}>
                        {marking === "titleRect" ? "Cancel" : settings.titleRect ? "Re-mark area" : "Mark area"}
                      </button>
                    </span>
                    <input
                      type="text"
                      value={settings.tabTitle}
                      placeholder="Voice AI Developer – AI Receptionist…"
                      onChange={(e) => set("tabTitle", e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="row between">
                      URL
                      <button className="link" onClick={() => setMarking(marking === "urlRect" ? null : "urlRect")}>
                        {marking === "urlRect" ? "Cancel" : settings.urlRect ? "Re-mark area" : "Mark area"}
                      </button>
                    </span>
                    <input
                      type="text"
                      value={settings.tabUrl}
                      placeholder="upwork.com/jobs/~0221…"
                      onChange={(e) => set("tabUrl", e.target.value)}
                    />
                  </label>
                  {marking ? (
                    <p className="hint">
                      On the preview, drag a box over the {marking === "titleRect" ? "active tab's title text" : "URL text in the address bar"}.
                      Keep it inside the tab / address bar.
                    </p>
                  ) : (
                    (!settings.titleRect || !settings.urlRect) && (
                      <p className="muted small">
                        One-time: click Mark area, then drag a box on the preview over the old text.
                        After that just paste the title and URL for each job.
                      </p>
                    )
                  )}
                </div>
              )}
              <Slider
                label={settings.useBarImage ? "Bar height (crop)" : "Keep top fixed"}
                min={0}
                max={
                  settings.useBarImage
                    ? barInfo?.h ?? 400
                    : Math.min(800, (jobMediaRef.current?.kind === "image" && jobMediaRef.current.el.naturalHeight) || 800)
                }
                step={1}
                value={settings.headerPx}
                onChange={(v) => {
                  guideUntilRef.current = performance.now() + 1500;
                  set("headerPx", v);
                }}
              />
              <Slider
                label="Keep left fixed (site sidebar)"
                min={0}
                max={Math.round(((jobMediaRef.current?.kind === "image" && jobMediaRef.current.el.naturalWidth) || 2000) * 0.4)}
                step={1}
                value={settings.leftPx}
                onChange={(v) => {
                  guideUntilRef.current = performance.now() + 1500;
                  set("leftPx", v);
                }}
              />
              <label className="check">
                <input type="checkbox" checked={showGuides} onChange={(e) => setShowGuides(e.target.checked)} />
                Show guides on preview
              </label>
              <p className="muted small">
                Drag the red lines on the preview: one just under the address bar, one at the
                edge of the site&apos;s sidebar (not into the job text). Only the area right of
                and below them scrolls.
                {settings.useBarImage && " Bar image: for full-page captures without tabs."}
              </p>
            </div>
          )}
          {job?.kind === "video" && (
            <label className="check">
              <input
                type="checkbox"
                checked={settings.stretch}
                onChange={(e) => set("stretch", e.target.checked)}
              />
              Stretch to match intro length
            </label>
          )}
        </section>

        <section>
          <div className="row between">
            <h2>3. Projects &amp; reviews <span className="optional">optional</span></h2>
            <button className="link" onClick={() => loadShowcase()} disabled={busy}>
              Refresh
            </button>
          </div>
          {showItems === null ? (
            <p className="muted">Loading…</p>
          ) : showItems.length === 0 ? (
            <p className="muted">
              Put project demos (MP4) and client review screenshots (PNG/JPG) in{" "}
              <code>{showDir}</code> and click Refresh.
            </p>
          ) : (
            <>
              <p className="muted small" style={{ marginTop: 0 }}>
                Click to add; they play in the order you click. Your face stays on top.
              </p>
              <div className="faces">
                {showItems.map((it) => {
                  const idx = selected.indexOf(it.file);
                  return (
                    <button
                      key={it.file}
                      className={`face ${idx >= 0 ? "selected" : ""}`}
                      disabled={busy}
                      title={it.file}
                      onClick={() =>
                        setSelected((cur) =>
                          cur.includes(it.file) ? cur.filter((f) => f !== it.file) : [...cur, it.file],
                        )
                      }
                    >
                      <div className="thumb">
                        {it.kind === "video" ? (
                          <video src={`${showUrl(it.file)}#t=1`} muted preload="metadata" playsInline />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={showUrl(it.file)} alt="" />
                        )}
                        {idx >= 0 && <b className="badge">{idx + 1}</b>}
                        {it.kind === "image" && <i className="kind">image</i>}
                      </div>
                      <span>{it.label}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {selected.length > 0 && duration > 0 && (
            <ShowcaseTiming
              duration={duration}
              showcaseAt={showcaseAt}
              time={time}
              clips={selected.map((f) => clipCacheRef.current.get(f)).filter(Boolean) as ClipMedia[]}
              imageSeconds={settings.imageSeconds}
              onShowcaseAt={setShowcaseAt}
              onImageSeconds={(v) => set("imageSeconds", v)}
            />
          )}
        </section>

        <details>
          <summary>Face bubble</summary>
          <Slider label="Bubble size" min={180} max={560} step={10} value={settings.bubbleSize} onChange={(v) => set("bubbleSize", v)} />
          <Slider label="Zoom" min={1} max={2.5} step={0.05} value={settings.zoom} onChange={(v) => set("zoom", v)} />
          <Slider label="Face left/right" min={-1} max={1} step={0.05} value={settings.faceX} onChange={(v) => set("faceX", v)} />
          <Slider label="Face up/down" min={-1} max={1} step={0.05} value={settings.faceY} onChange={(v) => set("faceY", v)} />
          <label className="field">
            Position
            <select value={settings.corner} onChange={(e) => set("corner", e.target.value as Corner)}>
              <option value="bottom-left">Bottom left</option>
              <option value="bottom-right">Bottom right</option>
              <option value="top-left">Top left</option>
              <option value="top-right">Top right</option>
            </select>
          </label>
          <button className="link" onClick={() => setSettings((cur) => ({ ...DEFAULT_SETTINGS, scrollSeed: cur.scrollSeed }))}>
            Reset to defaults
          </button>
        </details>

        <section className="actions">
          {busy ? (
            <>
              <div className="progress">
                <div style={{ width: `${progress * 100}%` }} />
              </div>
              <p className="muted">
                Rendering {Math.round(progress * 100)}%.{" "}
                {renderKind === "fast"
                  ? "Fast mode: you can switch tabs while it works."
                  : "Real-time mode: keep this tab visible."}
              </p>
              {hiddenWarning && renderKind === "realtime" && (
                <p className="error">
                  The tab was hidden during rendering, so some frames may have frozen. Cancel and render again.
                </p>
              )}
              <button className="secondary" onClick={() => abortRef.current?.abort()}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <button className="primary" onClick={startRender} disabled={!faceFile || !duration}>
                Render & download
              </button>
              <p className="muted small">
                1920×1080 · 30 fps · MP4
                {duration ? ` · ${fmt(duration)}` : ""}
                {lastRender ? ` · ${lastRender}` : ""}
              </p>
            </>
          )}
          {error && <p className="error">{error}</p>}
        </section>
      </aside>

      <main className="stage">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          onPointerDown={(e) => {
            if (marking) {
              markStartRef.current = toCanvas(e);
              markDraftRef.current = null;
              e.currentTarget.setPointerCapture(e.pointerId);
              return;
            }
            const hit = guideHit(e);
            if (!hit) return;
            dragRef.current = hit;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const c = e.currentTarget;
            if (marking) {
              c.style.cursor = "crosshair";
              const st = markStartRef.current;
              if (st) {
                const p = toCanvas(e);
                markDraftRef.current = {
                  x: Math.min(st.x, p.x),
                  y: Math.min(st.y, p.y),
                  w: Math.abs(p.x - st.x),
                  h: Math.abs(p.y - st.y),
                };
              }
              return;
            }
            if (!dragRef.current) {
              const hit = guideHit(e);
              c.style.cursor = hit === "top" ? "ns-resize" : hit === "left" ? "ew-resize" : "";
              return;
            }
            const jm = jobMediaRef.current;
            if (jm?.kind !== "image") return;
            const { x, y } = toCanvas(e);
            const bar = barRef.current;
            const headSrcW = settings.useBarImage && bar ? bar.naturalWidth : jm.el.naturalWidth;
            if (dragRef.current === "top") set("headerPx", Math.max(0, Math.round(y * (headSrcW / W))));
            else set("leftPx", Math.max(0, Math.round(x * (jm.el.naturalWidth / W))));
          }}
          onPointerUp={(e) => {
            dragRef.current = null;
            if (!marking) return;
            const dr = markDraftRef.current;
            const bar = barRef.current;
            markStartRef.current = null;
            markDraftRef.current = null;
            e.currentTarget.style.cursor = "";
            if (dr && bar && dr.w > 6 && dr.h > 4) {
              const k = bar.naturalWidth / W;
              set(marking, {
                x: Math.round(dr.x * k),
                y: Math.round(dr.y * k),
                w: Math.round(dr.w * k),
                h: Math.round(dr.h * k),
              });
            }
            setMarking(null);
          }}
        />
        <div className="transport">
          <button
            onClick={() => (mode === "preview" ? stopPreview() : startPreview())}
            disabled={busy || !faceFile}
          >
            {mode === "preview" ? "Pause" : "Play preview"}
          </button>
          <input
            type="range"
            min={0}
            max={duration || 1}
            step={0.01}
            value={time}
            disabled={busy || !duration}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <span className="muted">
            {fmt(time)} / {fmt(duration)}
          </span>
        </div>
        {duration > 0 && <TimelineStrip scene={makeScene()} time={time} onSeek={busy ? undefined : seek} />}
      </main>
    </div>
  );
}

function Slider(p: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="field">
      <span className="row between">
        {p.label}
        <span className="muted">{p.value}</span>
      </span>
      <input
        type="range"
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        onChange={(e) => p.onChange(Number(e.target.value))}
      />
    </label>
  );
}

function ShowcaseTiming(p: {
  duration: number;
  showcaseAt: number;
  time: number;
  clips: ClipMedia[];
  imageSeconds: number;
  onShowcaseAt: (t: number) => void;
  onImageSeconds: (v: number) => void;
}) {
  const total = p.clips.reduce((sum, c) => sum + clipLength(c, p.imageSeconds), 0);
  const left = p.duration - p.showcaseAt;
  const hasImage = p.clips.some((c) => c.kind === "image");
  return (
    <div className="header-box" style={{ marginTop: 12 }}>
      <label className="field">
        <span className="row between">
          Start them at
          <strong>{fmt(p.showcaseAt)}</strong>
        </span>
        <input
          type="range"
          min={0}
          max={p.duration}
          step={0.1}
          value={Math.min(p.showcaseAt, p.duration)}
          onChange={(e) => p.onShowcaseAt(Number(e.target.value))}
        />
      </label>
      <button className="link" onClick={() => p.onShowcaseAt(p.time)}>
        Use current preview time ({fmt(p.time)})
      </button>
      {hasImage && (
        <Slider label="Seconds per image" min={2} max={10} step={0.5} value={p.imageSeconds} onChange={p.onImageSeconds} />
      )}
      <p className="muted small" style={{ marginTop: 8 }}>
        Tip: scrub to where you say &ldquo;let me show you…&rdquo; and click the link above. This
        start time is remembered for this intro.
        <br />
        {total > left + 0.05
          ? `Clips run ${fmt(total)} but only ${fmt(left)} is left, so they get cut when your intro ends.`
          : `Clips run ${fmt(total)}; back to the job post at ${fmt(p.showcaseAt + total)}.`}
      </p>
    </div>
  );
}

function TimelineStrip(p: { scene: Scene; time: number; onSeek?: (t: number) => void }) {
  const d = p.scene.duration;
  if (!d) return null;
  const { jobEnd, segs } = layout(p.scene);
  const pct = (t: number) => `${(Math.min(t, d) / d) * 100}%`;
  const lastEnd = segs.length ? segs[segs.length - 1].end : d;
  return (
    <div
      className="timeline"
      onClick={(e) => {
        if (!p.onSeek) return;
        const r = e.currentTarget.getBoundingClientRect();
        p.onSeek(((e.clientX - r.left) / r.width) * d);
      }}
    >
      <div className="seg-job" style={{ left: 0, width: pct(jobEnd) }}>
        Job post
      </div>
      {segs.map((g, i) => (
        <div key={i} className="seg-clip" style={{ left: pct(g.start), width: pct(g.end - g.start) }}>
          {i + 1}
        </div>
      ))}
      {lastEnd < d && (
        <div className="seg-job" style={{ left: pct(lastEnd), width: pct(d - lastEnd) }}>
          Job post
        </div>
      )}
      <div className="playhead" style={{ left: pct(p.time) }} />
    </div>
  );
}
