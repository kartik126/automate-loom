import { IMAGE_TYPES, serveMedia, SHOWCASE_DIR, VIDEO_TYPES } from "@/lib/media";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  return serveMedia(req, SHOWCASE_DIR, (await params).file, { ...VIDEO_TYPES, ...IMAGE_TYPES });
}
