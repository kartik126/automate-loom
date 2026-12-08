// Proposal Video Maker – Capture job
//
// Click the toolbar button (or press Alt+Shift+V) on a job page. It scrolls
// through the page, screenshots each screenful, stitches them into one tall
// image, and opens it in the app with the tab title and URL filled in.

const APP = "http://localhost:3000"; // change if you run the app on another port
const SETTLE_MS = 600; // wait after each scroll; Chrome also allows only ~2 captures a second
const MAX_SHOTS = 25;

chrome.action.onClicked.addListener(async (tab) => {
  const tabId = tab.id;
  try {
    await badge(tabId, "…", "#7c6cff", "Capturing…");
    await captureAndSend(tab);
    await badge(tabId, "✓", "#28c840", "Sent to Proposal Video Maker");
    setTimeout(() => badge(tabId, "", "#000", "Make proposal video for this job (Alt+Shift+V)"), 4000);
  } catch (e) {
    console.error(e);
    await badge(tabId, "!", "#ff3b30", `Failed: ${e.message}`);
  }
});

async function badge(tabId, text, color, title) {
  try {
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
    await chrome.action.setTitle({ tabId, title });
  } catch {}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function inPage(tabId, func, args = []) {
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return res.result;
}

async function captureAndSend(tab) {
  const tabId = tab.id;
  const m = await inPage(tabId, pagePrepare);
  const shots = [];
  try {
    const viewH = m.bottom - m.top;
    const maxScroll = Math.max(0, m.scrollHeight - m.clientHeight);
    const positions = [];
    for (let y = 0; y < maxScroll && positions.length < MAX_SHOTS - 1; y += viewH) positions.push(y);
    positions.push(maxScroll);

    for (const pos of positions) {
      const actual = await inPage(tabId, pageScrollTo, [pos]);
      if (shots.length && actual === shots[shots.length - 1].y) continue;
      await sleep(SETTLE_MS);
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
      shots.push({ y: actual, dataUrl });
    }
  } finally {
    await inPage(tabId, pageRestore).catch(() => {});
  }

  const blob = await stitch(m, shots);

  const form = new FormData();
  form.append("image", blob, "job.jpg");
  form.append("meta", JSON.stringify({ title: m.title, url: m.url, jobTitle: m.jobTitle }));
  let res;
  try {
    res = await fetch(`${APP}/api/inbox`, { method: "POST", body: form, headers: { "X-PVM": "1" } });
  } catch {
    throw new Error(`Can't reach ${APP}. Is the app running (npm run dev)?`);
  }
  if (!res.ok) throw new Error(`App returned ${res.status}`);
  const { id } = await res.json();

  // Reuse an open app tab if there is one.
  const target = `${APP}/?inbox=${id}`;
  const [appTab] = await chrome.tabs.query({ url: `${APP}/*` });
  if (appTab) {
    await chrome.tabs.update(appTab.id, { url: target, active: true });
    await chrome.windows.update(appTab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: target });
  }
}

/** Places each screenful at its scroll offset in one tall image. */
async function stitch(m, shots) {
  const bitmaps = await Promise.all(
    shots.map(async (s) => createImageBitmap(await (await fetch(s.dataUrl)).blob())),
  );
  const first = bitmaps[0];
  const dpr = first.width / m.vw;
  const below = m.vh - m.bottom; // fixed area under the scrolling part (rare)
  const totalCss = Math.min(m.top + m.scrollHeight + below, 30000 / dpr);
  const canvas = new OffscreenCanvas(first.width, Math.round(totalCss * dpr));
  const ctx = canvas.getContext("2d");

  // Whole first screen: browser-side areas outside the scroller (sidebar, header).
  ctx.drawImage(first, 0, 0);
  const sy = Math.round(m.top * dpr);
  const sh = Math.round((m.bottom - m.top) * dpr);
  shots.forEach((s, i) => {
    ctx.drawImage(bitmaps[i], 0, sy, first.width, sh, 0, Math.round((m.top + s.y) * dpr), first.width, sh);
  });
  if (below > 0) {
    const last = bitmaps[bitmaps.length - 1];
    const bh = Math.round(below * dpr);
    ctx.drawImage(last, 0, last.height - bh, first.width, bh, 0, canvas.height - bh, first.width, bh);
  }
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.95 });
}

// ---- These run inside the page (serialized by chrome.scripting).

function pagePrepare() {
  // Find what actually scrolls: the document, or a big inner panel (Upwork uses one on some layouts).
  const docEl = document.scrollingElement || document.documentElement;
  let best = docEl;
  let bestRange = docEl.scrollHeight - docEl.clientHeight;
  for (const el of document.querySelectorAll("body *")) {
    const range = el.scrollHeight - el.clientHeight;
    if (range <= bestRange || range < 50) continue;
    const oy = getComputedStyle(el).overflowY;
    if (!/(auto|scroll|overlay)/.test(oy)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < innerWidth * 0.4 || r.height < innerHeight * 0.4) continue;
    best = el;
    bestRange = range;
  }
  const isDoc = best === docEl;
  window.__pvm = { el: best, orig: best.scrollTop };

  const style = document.createElement("style");
  style.id = "__pvm_style";
  style.textContent =
    "*{scroll-behavior:auto!important;scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important}";
  document.documentElement.appendChild(style);
  best.scrollTop = 0;

  const r = isDoc ? { top: 0, bottom: innerHeight } : best.getBoundingClientRect();
  const cleanTitle = document.title.replace(/\s+[-|–]\s+Upwork\s*$/i, "");
  return {
    top: Math.max(0, r.top),
    bottom: Math.min(innerHeight, r.bottom),
    scrollHeight: best.scrollHeight,
    clientHeight: isDoc ? innerHeight : best.clientHeight,
    vw: innerWidth,
    vh: innerHeight,
    title: document.title,
    url: location.href,
    jobTitle: (document.querySelector("h1")?.innerText || cleanTitle.split(" - ")[0] || "").trim(),
  };
}

function pageScrollTo(y) {
  const { el } = window.__pvm;
  el.scrollTop = y;
  return el.scrollTop;
}

function pageRestore() {
  const p = window.__pvm;
  if (p) p.el.scrollTop = p.orig;
  document.getElementById("__pvm_style")?.remove();
  delete window.__pvm;
}
