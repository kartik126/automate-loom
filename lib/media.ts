import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

export const VIDEO_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

export const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export const FACES_DIR = process.env.FACES_DIR
  ? path.resolve(process.env.FACES_DIR)
  : path.join(process.cwd(), "faces");

export const SHOWCASE_DIR = process.env.SHOWCASE_DIR
  ? path.resolve(process.env.SHOWCASE_DIR)
  : path.join(process.cwd(), "showcase");

/** Job-page captures sent by the Chrome extension. */
export const INBOX_DIR = path.join(process.cwd(), ".inbox");

/** "02-ai-agents.mp4" -> "ai agents" */
export function labelFor(file: string): string {
  return path
    .basename(file, path.extname(file))
    .replace(/^\d+[-_. ]+/, "")
    .replace(/[-_]+/g, " ")
    .trim();
}

export async function listMedia(dir: string, types: Record<string, string>) {
  let files: string[] = [];
  try {
    files = await readdir(dir);
  } catch {
    // folder missing: empty list
  }
  return files
    .filter((f) => !f.startsWith(".") && types[path.extname(f).toLowerCase()])
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((file) => ({
      file,
      label: labelFor(file),
      kind: VIDEO_TYPES[path.extname(file).toLowerCase()] ? ("video" as const) : ("image" as const),
    }));
}

/** Streams a file from `dir`, with Range support so videos can seek. */
export async function serveMedia(
  req: Request,
  dir: string,
  file: string,
  types: Record<string, string>,
): Promise<Response> {
  const name = path.basename(file); // no path traversal
  const type = types[path.extname(name).toLowerCase()];
  if (!type) return new Response("Not found", { status: 404 });

  const filePath = path.join(dir, name);
  let size: number;
  try {
    size = (await stat(filePath)).size;
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const headers: Record<string, string> = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
  };

  const match = /bytes=(\d*)-(\d*)/.exec(req.headers.get("range") ?? "");
  if (match && (match[1] || match[2])) {
    let start = match[1] ? Number(match[1]) : size - Number(match[2]);
    let end = match[1] && match[2] ? Number(match[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(end, size - 1);
    if (start > end) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    const stream = createReadStream(filePath, { start, end });
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 206,
      headers: {
        ...headers,
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Content-Length": String(end - start + 1),
      },
    });
  }

  const stream = createReadStream(filePath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    headers: { ...headers, "Content-Length": String(size) },
  });
}
