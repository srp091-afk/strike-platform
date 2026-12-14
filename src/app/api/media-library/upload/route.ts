import { connection } from "next/server";

import { deniedStatus, getEffectiveUserId } from "@/lib/account-context";
import { MediaLibraryError, uploadAndRecordUserMedia } from "@/lib/media/media-library-server";
import { getOwnedSite } from "@/lib/sites/store";

export const maxDuration = 60;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  await connection();
  try {
    const userId = await getEffectiveUserId();
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return Response.json({ error: "Файл не передан." }, { status: 400 });
    }

    const rawFunnelId = String(form.get("funnelId") ?? form.get("siteId") ?? "").trim();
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

    const result = await uploadAndRecordUserMedia({
      userId,
      file,
      funnelId: verifiedFunnelId,
    });
    return Response.json(result, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error && error.message.includes("Нужно войти")
        ? "Нужно войти."
        : error instanceof Error
          ? error.message
          : "Не удалось загрузить файл.";
    const status =
      error instanceof MediaLibraryError
        ? error.status
        : deniedStatus(error, message === "Нужно войти." ? 401 : 500);
    return Response.json({ error: message }, { status });
  }
}
