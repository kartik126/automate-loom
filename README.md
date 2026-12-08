# Proposal Video Maker

Makes a Loom-style proposal video on your own machine: the job post scrolling on screen, with one of your pre-recorded intros in a round face bubble. You can also include project demos and client reviews partway through. Rendering runs in your browser, and nothing is uploaded.

Built with Next.js.

## Run it

```bash
cd proposal-video-maker
npm install      # first time only
npm run dev
```

Open http://localhost:3000 in **Chrome** (or Edge). Chrome records MP4; other browsers fall back to WebM.

## One-time setup

### 1. Your intros → `faces/`

Put your pre-recorded intro videos (MP4 works best) in the `faces/` folder. The file name becomes the label, and a number prefix sets the order:

```
faces/01-ai-agents.mp4
faces/02-automation.mp4
faces/03-voice-agents.mp4
```

### 2. Your projects and reviews → `showcase/` (optional)

Put project demo videos (MP4) and client review screenshots (PNG/JPG) in `showcase/`:

```
showcase/rag-chatbot-demo.mp4
showcase/voice-agent-demo.mp4
showcase/review-5-star-legal-client.png
```

Add or rename files at any time, then click **Refresh** in the app.

To keep these folders somewhere else:

```bash
FACES_DIR=/path/to/intros SHOWCASE_DIR=/path/to/showcase npm run dev
```

### 3. Fixed browser bar and sidebar

When you drop in a job screenshot, a **Fixed parts** box appears. Set it up once:

- **From screenshot** (when your screenshot includes the browser tabs): on the preview, drag the red horizontal line to just under the address bar. Drag the red vertical line to the edge of Upwork's left sidebar, where the white page starts, not into the job text. Only the area to the right of and below the lines scrolls.
- **Saved bar image** (when your screenshot is a full-page capture without tabs): choose a screenshot of your browser's tabs and address bar once, and crop it with **Bar height**. To make the tab title and URL match each job, click **Mark area** next to **Tab title** and drag a box over the active tab's title on the preview, then do the same for **URL**.

### 4. Chrome extension (recommended)

Install the extension in `extension/` once (see [extension/README.md](extension/README.md)). Then, on any Upwork job, click its button or press **Alt+Shift+V**. It captures the whole job post and opens it in the app with the tab title and URL filled in. Use it together with a **Saved bar image** (step 3), because extensions can't capture Chrome's own tabs.

### 5. Face bubble

Under **Face bubble**, set the size, zoom, face position and corner.

All settings are remembered in the browser.

## For each proposal (about 30 seconds with the extension)

**Fast path:** on the Upwork job, press **Alt+Shift+V** → in the app, pick the intro and clips → **Render & download** → upload to Loom.

Step by step:

1. **Pick the intro** that fits the job.
2. **Add the job post** (the extension does this for you):
   - **Screenshot:** drop it in, or paste with `Cmd/Ctrl + V`. It scrolls like a real person would: quick flicks, pauses to read, the occasional scroll back up, with a mouse cursor moving around. Click **Shuffle scroll** for a different take. A tall capture of the whole job page works best.
   - **Screen recording:** record your whole screen scrolling the post, then drop the video in. It fills the frame and plays as you recorded it, with your real cursor. **Stretch to match intro length** speeds it up or slows it down to fit.
3. If you're using a saved bar image, paste the job's **Tab title** and **URL**.
4. **Projects & reviews** (optional): click the clips you want. They play in the order you click, and your face bubble stays on top. Set **Start them at** to the moment in your intro where you say something like "let me show you some of my work". The easy way: scrub the preview there and click **Use current preview time**. This start time is remembered for each intro.
5. Check it with **Play preview**, the scrubber, or the timeline strip under the preview.
6. Click **Render & download**. It renders faster than real time (about 6× in testing: a 30-second video in about 5 seconds), so you can switch tabs while it works.
7. Upload the MP4 to Loom and paste the link into your proposal.

## How the video is laid out

```
0:00 ─ job post (scrolls) ─┬─ clip 1 ─ clip 2 ─ … ─┬─ job post again ─ end of intro
                    "Start them at"          clips finish (if time is left)
```

- The video is as long as the intro you picked, and its audio is your intro's audio. Clips are muted.
- If you add clips, the job post finishes scrolling before they start.
- If the clips run longer than the time left, they're cut when the intro ends. The app warns you about this.
- Each switch fades in from black.

## Notes

- Output: 1920×1080, 30 fps, H.264 MP4. The file is named after the job title or file.
- Rendering uses WebCodecs to decode, draw and encode frame by frame. If the browser can't do that, it falls back to recording in real time, and then you need to keep the tab visible.
- Screens that aren't 16:9 (for example 16:10 Macs) are scaled to fit, with thin black bars.
- Clips are shown full frame, scaled to fit.
- If Loom ever rejects a file, convert it with:
  `ffmpeg -i input.mp4 -c:v libx264 -c:a aac fixed.mp4`

## Code map

| Path | What it does |
| --- | --- |
| `components/Maker.tsx` | The UI: pickers, drop/paste, settings, preview, guides |
| `lib/compositor.ts` | Draws one frame: job post with fixed bar and sidebar, clips, face bubble, tab text replacement |
| `lib/motion.ts` | The natural scroll and cursor path (seeded, so the preview matches the render) |
| `lib/scene.ts` | The timeline (job post → clips → job post) and keeping every video in sync |
| `lib/fastRender.ts` | Fast render: decodes each video frame by frame, draws, and encodes to MP4 (WebCodecs via Mediabunny) |
| `lib/render.ts` | Fallback: plays everything once in real time and records the canvas and the intro's audio |
| `extension/` | Chrome extension: captures the job page and sends it to the app's inbox |
| `lib/media.ts`, `app/api/` | Lists `faces/` and `showcase/` and streams the files, with seeking support. `app/api/inbox` receives captures from the extension |

See [ROADMAP.md](ROADMAP.md) for what's next.
