import { FACES_DIR, serveMedia, VIDEO_TYPES } from "@/lib/media";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  return serveMedia(req, FACES_DIR, (await params).file, VIDEO_TYPES);
}
