import { readFile } from "node:fs/promises";
import path from "node:path";
import { IMAGE_TYPES, INBOX_DIR, serveMedia } from "@/lib/media";

export const dynamic = "force-dynamic";

/** GET /api/inbox/<id> → capture details; GET /api/inbox/<id>?part=image → the page image. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-z0-9]+$/.test(id)) return new Response("Not found", { status: 404 });
  let meta: { image: string };
  try {
    meta = JSON.parse(await readFile(path.join(INBOX_DIR, `${id}.json`), "utf8"));
  } catch {
    return new Response("Not found", { status: 404 });
  }
  if (new URL(req.url).searchParams.get("part") === "image") {
    return serveMedia(req, INBOX_DIR, meta.image, IMAGE_TYPES);
  }
  return Response.json(meta);
}
