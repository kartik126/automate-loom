# Chrome extension: Capture job

One click on an Upwork job page captures the whole job post and opens it in Proposal Video Maker. The job's tab title and URL are filled in for you.

## Install (once)

1. Start the app: `npm run dev` in the project folder (it must run on http://localhost:3000).
2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose this `extension` folder.
5. Optional: pin it with the puzzle-piece icon so the button is always visible.

The shortcut is **Alt+Shift+V** (Option+Shift+V on a Mac). You can change it at `chrome://extensions/shortcuts`.

## Use

1. Open the job on Upwork.
2. Click the extension button or press **Alt+Shift+V**. The page scrolls by itself for a few seconds while it captures.
3. The app opens (or your open app tab switches) with the job loaded and the tab title and URL filled in. Pick the intro and clips, then click **Render & download**.

The badge shows `…` while capturing, `✓` when done, and `!` on failure. Hover over the button to see the error.

## Good to know

- An extension can capture only the page, not Chrome's own tabs and address bar. The app adds those from your **Saved bar image** (set it up once under **Fixed parts**), with this job's title and URL written in.
- Keep **Keep left fixed** set to Upwork's sidebar edge so the sidebar stays put while the job scrolls.
- Using another port? Change `APP` at the top of `background.js`, and `host_permissions` in `manifest.json` to match, then reload the extension.
- After editing the extension's files, click the reload icon on its card in `chrome://extensions`.
- Captures are stored in the project's `.inbox/` folder. Only the last 20 are kept, and the folder is ignored by git.
