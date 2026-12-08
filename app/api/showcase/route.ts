import { IMAGE_TYPES, listMedia, SHOWCASE_DIR, VIDEO_TYPES } from "@/lib/media";

export const dynamic = "force-dynamic";

export async function GET() {
  const items = await listMedia(SHOWCASE_DIR, { ...VIDEO_TYPES, ...IMAGE_TYPES });
  return Response.json({ dir: SHOWCASE_DIR, items });
}
