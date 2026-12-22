import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import type { MediaType } from "@/lib/media/media-library";
import { completeSignedUserMediaUpload, MediaLibraryError } from "@/lib/media/media-library-server";
import { getOwnedSite } from "@/lib/sites/store";

export const maxDuration = 30;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  await connection();
  try {
    const userId = await getEffectiveUserId();
    const body = (await request.json().catch(() => null)) as {
      path?: unknown;
      originalName?: unknown;
      mimeType?: unknown;
      sizeBytes?: unknown;
      mediaType?: unknown;
      funnelId?: unknown;
    } | null;

    if (!body || typeof body !== "object") {
      return Response.json({ error: "Некорректный JSON-запрос." }, { status: 400 });
    }

    const path = typeof body.path === "string" ? body.path.trim() : "";
    const originalName = typeof body.originalName === "string" ? body.originalName.trim() : null;
    const mimeType = typeof body.mimeType === "string" ? body.mimeType.trim() : "application/octet-stream";
    const sizeBytes = typeof body.sizeBytes === "number" ? body.sizeBytes : Number(body.sizeBytes);
    const mediaType: MediaType = body.mediaType === "video" ? "video" : "image";

    const rawFunnelId = typeof body.funnelId === "string" ? body.funnelId.trim() : "";
    let verifiedFunnelId: string | null = null;
    if (rawFunnelId) {
      if (!UUID_REGEX.test(rawFunnelId)) {
        return Response.json({ error: "Некорректный идентификатор воронки." }, { status: 400 });
      }
      const site = await getOwnedSite(rawFunnelId);
      if (site) {
        verifiedFunnelId = site.id;
      }
    }

    const result = await completeSignedUserMediaUpload({
      userId,
      path,
      originalName,
      mimeType,
      sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
      mediaType,
      funnelId: verifiedFunnelId,
    });

    return Response.json(result, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error && error.message.includes("Нужно войти")
        ? "Нужно войти."
        : error instanceof Error
          ? error.message
          : "Не удалось сохранить файл в медиатеке.";
    const status =
      error instanceof MediaLibraryError
        ? error.status
        : deniedStatus(error, message === "Нужно войти." ? 401 : 500);
    return Response.json({ error: message }, { status });
  }
}
