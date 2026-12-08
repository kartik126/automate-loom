import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { INBOX_DIR } from "@/lib/media";

export const dynamic = "force-dynamic";

const KEEP = 20; // keep the last N captures

/**
 * Receives a job-page capture from the Chrome extension.
 * The custom header means ordinary web pages can't post here (it forces a CORS preflight we never allow).
 */
export async function POST(req: Request) {
  if (req.headers.get("x-pvm") !== "1") return new Response("Forbidden", { status: 403 });
  const form = await req.formData();
  const image = form.get("image");
  if (!(image instanceof Blob)) return new Response("Missing image", { status: 400 });
  let meta: Record<string, unknown> = {};
  try {
    meta = JSON.parse(String(form.get("meta") ?? "{}"));
  } catch {}

  const ext = image.type === "image/png" ? "png" : "jpg";
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  await mkdir(INBOX_DIR, { recursive: true });
  await writeFile(path.join(INBOX_DIR, `${id}.${ext}`), Buffer.from(await image.arrayBuffer()));
  await writeFile(path.join(INBOX_DIR, `${id}.json`), JSON.stringify({ ...meta, image: `${id}.${ext}` }));

  // Prune old captures.
  const metas = (await readdir(INBOX_DIR)).filter((f) => f.endsWith(".json")).sort();
  for (const old of metas.slice(0, Math.max(0, metas.length - KEEP))) {
    const base = old.replace(/\.json$/, "");
    for (const f of [`${base}.json`, `${base}.jpg`, `${base}.png`]) {
      await rm(path.join(INBOX_DIR, f), { force: true });
    }
  }
  return Response.json({ id });
}
