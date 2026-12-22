import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { ensureMediaBucket } from "@/lib/media/media-library-server";
import {
  buildSiteAssetStoragePath,
  SITE_ASSET_BUCKET,
  validateSiteAssetFile,
} from "@/lib/sites/site-asset-upload";
import { getOwnedSite } from "@/lib/sites/store";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 30;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("sites");
    if (!gate.ok) return gate.response;
    const userId = gate.access.userId;

    const body = (await request.json().catch(() => null)) as {
      siteId?: unknown;
      kind?: unknown;
      fileName?: unknown;
      mimeType?: unknown;
      size?: unknown;
    } | null;

    if (!body || typeof body !== "object") {
      return Response.json({ error: "Некорректный JSON-запрос." }, { status: 400 });
    }

    const siteId = typeof body.siteId === "string" ? body.siteId.trim() : "";
    const kind = typeof body.kind === "string" ? body.kind.trim() : "";
    const fileName = typeof body.fileName === "string" ? body.fileName.trim() : "";
    const mimeType = typeof body.mimeType === "string" ? body.mimeType.trim() : "";
    const size = typeof body.size === "number" ? body.size : Number(body.size);

    if (!UUID_REGEX.test(siteId)) {
      return Response.json({ error: "Некорректный запрос." }, { status: 400 });
    }

    const check = validateSiteAssetFile({ kind, name: fileName, type: mimeType, size });
    if (!check.ok) {
      return Response.json({ error: check.error }, { status: 400 });
    }

    const site = await getOwnedSite(siteId);
    if (!site || site.siteType !== "quiz") {
      return Response.json({ error: "Квиз не найден." }, { status: 404 });
    }

    const admin = createSupabaseAdminClient();
    await ensureMediaBucket(admin);

    const path = buildSiteAssetStoragePath({
      userId,
      siteId,
      kind: check.kind,
      fileName,
      normalizedExtension: check.normalizedExtension,
      uniqueId: crypto.randomUUID().replace(/-/g, "").slice(0, 8),
    });

    const { data, error } = await admin.storage
      .from(SITE_ASSET_BUCKET)
      .createSignedUploadUrl(path);
    if (error || !data) {
      return Response.json(
        { error: error?.message || "Не удалось подготовить загрузку файла." },
        { status: 500 },
      );
    }

    const { data: publicData } = admin.storage.from(SITE_ASSET_BUCKET).getPublicUrl(path);

    return Response.json({
      bucket: SITE_ASSET_BUCKET,
      path,
      token: data.token,
      signedUrl: data.signedUrl,
      publicUrl: publicData.publicUrl,
      fileName: fileName.slice(0, 180),
      mimeType: check.mimeType,
      group: check.group,
      size,
    });
  } catch (error) {
    const message =
      error instanceof Error && error.message.includes("Нужно войти")
        ? "Нужно войти."
        : error instanceof Error
          ? error.message
          : "Не удалось подготовить загрузку файла.";
    return Response.json(
      { error: message },
      { status: deniedStatus(error, message === "Нужно войти." ? 401 : 500) },
    );
  }
}
