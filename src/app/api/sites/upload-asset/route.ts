import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { ensureMediaBucket, recordUserMediaAsset } from "@/lib/media/media-library-server";
import {
  buildSiteAssetStoragePath,
  SITE_ASSET_BUCKET,
  validateSiteAssetFile,
} from "@/lib/sites/site-asset-upload";
import { getOwnedSite } from "@/lib/sites/store";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  await connection();
  try {
    const gate = await guardModuleRoute("sites");
    if (!gate.ok) return gate.response;
    const userId = gate.access.userId;
    const form = await request.formData();
    const file = form.get("file");
    const siteId = String(form.get("siteId") ?? "");
    const kind = String(form.get("kind") ?? "");
    if (!(file instanceof File)) return Response.json({ error: "Файл не передан." }, { status: 400 });
    if (!UUID.test(siteId)) return Response.json({ error: "Некорректный запрос." }, { status: 400 });

    const check = validateSiteAssetFile({
      kind,
      name: file.name,
      type: file.type,
      size: file.size,
    });
    if (!check.ok) return Response.json({ error: check.error }, { status: 400 });

    const site = await getOwnedSite(siteId);
    if (!site || site.siteType !== "quiz") return Response.json({ error: "Квиз не найден." }, { status: 404 });

    const admin = createSupabaseAdminClient();
    await ensureMediaBucket(admin);

    const path = buildSiteAssetStoragePath({
      userId,
      siteId,
      kind: check.kind,
      fileName: file.name,
      normalizedExtension: check.normalizedExtension,
      uniqueId: crypto.randomUUID().replace(/-/g, "").slice(0, 8),
    });

    const upload = await admin.storage
      .from(SITE_ASSET_BUCKET)
      .upload(path, Buffer.from(await file.arrayBuffer()), {
        contentType: check.mimeType,
        cacheControl: "31536000",
        upsert: false,
      });
    if (upload.error) return Response.json({ error: upload.error.message }, { status: 500 });
    const { data } = admin.storage.from(SITE_ASSET_BUCKET).getPublicUrl(path);

    let asset = null;
    if (check.kind === "hero_media" && (check.group === "image" || check.group === "video")) {
      const recorded = await recordUserMediaAsset({
        userId,
        source: "upload",
        mediaType: check.group,
        storagePath: path,
        publicUrl: data.publicUrl,
        originalName: file.name.slice(0, 180),
        mimeType: check.mimeType,
        sizeBytes: file.size,
        funnelId: siteId,
      });
      asset = recorded.asset;
    }

    return Response.json({
      url: data.publicUrl,
      fileName: file.name.slice(0, 180),
      size: file.size,
      mimeType: check.mimeType,
      asset,
    });
  } catch (error) {
    const message =
      error instanceof Error && error.message.includes("Нужно войти")
        ? "Нужно войти."
        : error instanceof Error
          ? error.message
          : "Не удалось загрузить файл.";
    return Response.json(
      { error: message },
      { status: deniedStatus(error, message === "Нужно войти." ? 401 : 500) },
    );
  }
}
