# Roadmap

Ideas for getting from "new Upwork job" to "video sent" faster. Videos are still uploaded to Loom by hand.

## Done

- [x] **Chrome extension: capture the job page.** One click on a job page captures the whole post and sends it to the app, with the tab title and URL filled in. See `extension/README.md`.
- [x] **Fast rendering.** Encodes faster than real time with WebCodecs, and keeps going if you switch tabs. Falls back to real-time recording if the browser can't do it.

## Next

### Auto-pick the intro and clips from the job text
The extension already reads the page, so the app can match the job description against keywords for each intro and clip, for example "voice", "receptionist" or "Vapi" → the voice-agents intro plus the voice demo. It preselects them and you confirm. Later this could use an LLM for better matching.

### Presets per niche
Save combinations such as "AI agents", "Voice AI" or "Automation": intro, clips, clip start time, and image duration. One click applies everything.

### A personal on-screen line
An auto-filled caption such as "Hi Sarah, quick video on your AI receptionist project", from the client's name or the job title. It makes a pre-recorded intro feel recorded for that client.

## Later

### Watch Upwork for new jobs
A background job finds new matching jobs (for example through the Upwork connector), captures each one, builds the video, and notifies you so you can review it, upload it to Loom and send. Being first matters on Upwork, so this is the endgame. Capturing logged-in job pages reliably needs testing first.

### Write the proposal text alongside the video
Draft the cover letter from the job post when the video is made, with a placeholder for the Loom link.
