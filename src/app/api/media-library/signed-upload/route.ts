import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { createSignedUserMediaUpload, MediaLibraryError } from "@/lib/media/media-library-server";
import { getOwnedSite } from "@/lib/sites/store";

export const maxDuration = 30;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  await connection();
  try {
    const userId = await getEffectiveUserId();
    const body = (await request.json().catch(() => null)) as {
      fileName?: unknown;
      mimeType?: unknown;
      size?: unknown;
      funnelId?: unknown;
      siteId?: unknown;
    } | null;

    if (!body || typeof body !== "object") {
      return Response.json({ error: "Некорректный JSON-запрос." }, { status: 400 });
    }

    const fileName = typeof body.fileName === "string" ? body.fileName.trim() : "";
    const mimeType = typeof body.mimeType === "string" ? body.mimeType.trim() : "";
    const size = typeof body.size === "number" ? body.size : Number(body.size);

    const rawFunnelId = String(body.funnelId ?? body.siteId ?? "").trim();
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

    const signed = await createSignedUserMediaUpload({
      userId,
      fileName,
      mimeType,
      size,
      funnelId: verifiedFunnelId,
    });

    return Response.json(signed, { status: 200 });
  } catch (error) {
    const message =
      error instanceof Error && error.message.includes("Нужно войти")
        ? "Нужно войти."
        : error instanceof Error
          ? error.message
          : "Не удалось подготовить загрузку файла.";
    const status =
      error instanceof MediaLibraryError
        ? error.status
        : deniedStatus(error, message === "Нужно войти." ? 401 : 500);
    return Response.json({ error: message }, { status });
  }
}
