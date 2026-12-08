import { FACES_DIR, listMedia, VIDEO_TYPES } from "@/lib/media";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ dir: FACES_DIR, faces: await listMedia(FACES_DIR, VIDEO_TYPES) });
}
