import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import type { MediaSourceFilter, MediaTypeFilter } from "@/lib/media/media-library";
import { listUserMediaAssets, MediaLibraryError } from "@/lib/media/media-library-server";

export async function GET(request: Request) {
  await connection();
  try {
    const userId = await getEffectiveUserId();
    const { searchParams } = new URL(request.url);
    const rawSource = searchParams.get("source");
    const rawType = searchParams.get("type");

    const source: MediaSourceFilter =
      rawSource === "upload" || rawSource === "ai" ? rawSource : "all";
    const type: MediaTypeFilter =
      rawType === "image" || rawType === "video" ? rawType : "all";

    const result = await listUserMediaAssets(userId, { source, type });
    return Response.json(result);
  } catch (error) {
    const message =
      error instanceof Error && error.message.includes("Нужно войти")
        ? "Нужно войти."
        : error instanceof Error
          ? error.message
          : "Не удалось загрузить медиатеку.";
    const status =
      error instanceof MediaLibraryError
        ? error.status
        : deniedStatus(error, message === "Нужно войти." ? 401 : 500);
    return Response.json({ error: message }, { status });
  }
}
