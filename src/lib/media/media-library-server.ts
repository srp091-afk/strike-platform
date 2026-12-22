import "server-only";

import {
  buildUserMediaStoragePath,
  isMissingMediaLibraryTableError,
  MEDIA_LIBRARY_BUCKET,
  MEDIA_MAX_BYTES,
  validateMediaFile,
  type MediaSource,
  type MediaSourceFilter,
  type MediaType,
  type MediaTypeFilter,
  type UserMediaAsset,
} from "@/lib/media/media-library";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const BUCKET_ALLOWED_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/svg+xml",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/zip",
];

let bucketSynced = false;

export class MediaLibraryError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "MediaLibraryError";
    this.status = status;
  }
}

export async function ensureMediaBucket(admin = createSupabaseAdminClient()): Promise<void> {
  if (bucketSynced) return;
  const existing = await admin.storage.getBucket(MEDIA_LIBRARY_BUCKET);
  if (existing.data) {
    const allowed = Array.isArray(existing.data.allowed_mime_types)
      ? existing.data.allowed_mime_types
      : [];
    const missingMime =
      allowed.length > 0 &&
      (!allowed.includes("image/gif") || !allowed.includes("image/svg+xml"));
    const limitTooLow =
      typeof existing.data.file_size_limit === "number" &&
      existing.data.file_size_limit < MEDIA_MAX_BYTES.video;
    if (missingMime || limitTooLow) {
      const updated = await admin.storage.updateBucket(MEDIA_LIBRARY_BUCKET, {
        public: true,
        fileSizeLimit: MEDIA_MAX_BYTES.video,
        allowedMimeTypes: BUCKET_ALLOWED_MIMES,
      });
      if (updated.error) {
        console.warn("[media-library] updateBucket failed:", updated.error.message);
      }
    }
    bucketSynced = true;
    return;
  }
  const created = await admin.storage.createBucket(MEDIA_LIBRARY_BUCKET, {
    public: true,
    fileSizeLimit: MEDIA_MAX_BYTES.video,
    allowedMimeTypes: BUCKET_ALLOWED_MIMES,
  });
  if (created.error && !/already exists|duplicate/i.test(created.error.message)) {
    throw new MediaLibraryError(created.error.message, 500);
  }
  bucketSynced = true;
}

export async function listUserMediaAssets(
  userId: string,
  options: { source?: MediaSourceFilter; type?: MediaTypeFilter; limit?: number } = {},
): Promise<{ assets: UserMediaAsset[]; migrationPending: boolean }> {
  const admin = createSupabaseAdminClient();
  let query = admin
    .from("user_media_assets")
    .select("id, user_id, source, media_type, storage_path, public_url, original_name, mime_type, size_bytes, prompt, funnel_id, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(options.limit ?? 120);

  if (options.source && options.source !== "all") {
    query = query.eq("source", options.source);
  }
  if (options.type && options.type !== "all") {
    query = query.eq("media_type", options.type);
  }

  const { data, error } = await query;
  if (error) {
    if (isMissingMediaLibraryTableError(error)) {
      return { assets: [], migrationPending: true };
    }
    throw new MediaLibraryError(error.message, 500);
  }

  return {
    assets: (data ?? []) as UserMediaAsset[],
    migrationPending: false,
  };
}

export async function recordUserMediaAsset(input: {
  userId: string;
  source: MediaSource;
  mediaType: MediaType;
  storagePath: string;
  publicUrl: string;
  originalName?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  prompt?: string | null;
  funnelId?: string | null;
}): Promise<{ asset: UserMediaAsset | null; migrationPending: boolean }> {
  const admin = createSupabaseAdminClient();
  const safeFunnelId = input.funnelId && UUID_REGEX.test(input.funnelId) ? input.funnelId : null;
  const { data, error } = await admin
    .from("user_media_assets")
    .insert({
      user_id: input.userId,
      source: input.source,
      media_type: input.mediaType,
      storage_path: input.storagePath,
      public_url: input.publicUrl,
      original_name: input.originalName ? input.originalName.slice(0, 180) : null,
      mime_type: input.mimeType ?? null,
      size_bytes: typeof input.sizeBytes === "number" && Number.isFinite(input.sizeBytes) ? input.sizeBytes : null,
      prompt: input.prompt ? input.prompt.slice(0, 500) : null,
      funnel_id: safeFunnelId,
    })
    .select("id, user_id, source, media_type, storage_path, public_url, original_name, mime_type, size_bytes, prompt, funnel_id, created_at")
    .single();

  if (error) {
    if (isMissingMediaLibraryTableError(error)) {
      console.warn("[media-library] user_media_assets table missing; apply 20261214_user_media_library.sql");
      return { asset: null, migrationPending: true };
    }
    console.error("[media-library] record failed:", error.message);
    return { asset: null, migrationPending: false };
  }

  return {
    asset: data as UserMediaAsset,
    migrationPending: false,
  };
}

export async function uploadAndRecordUserMedia(input: {
  userId: string;
  file: File;
  funnelId?: string | null;
}): Promise<{
  asset: UserMediaAsset | null;
  url: string;
  mediaType: MediaType;
  mimeType: string;
  fileName: string;
  migrationPending: boolean;
}> {
  const validation = validateMediaFile({
    name: input.file.name,
    type: input.file.type,
    size: input.file.size,
  });
  if (!validation.ok) {
    throw new MediaLibraryError(validation.error, 400);
  }

  const admin = createSupabaseAdminClient();
  await ensureMediaBucket(admin);

  const storagePath = buildUserMediaStoragePath({
    userId: input.userId,
    source: "upload",
    originalName: input.file.name,
    normalizedExtension: validation.normalizedExtension,
    uniqueId: crypto.randomUUID().replace(/-/g, "").slice(0, 8),
  });

  const buffer = Buffer.from(await input.file.arrayBuffer());
  const upload = await admin.storage.from(MEDIA_LIBRARY_BUCKET).upload(storagePath, buffer, {
    contentType: validation.mimeType,
    cacheControl: "31536000",
    upsert: false,
  });
  if (upload.error) {
    throw new MediaLibraryError(upload.error.message, 500);
  }

  const { data } = admin.storage.from(MEDIA_LIBRARY_BUCKET).getPublicUrl(storagePath);
  const publicUrl = data.publicUrl;
  const fileName = input.file.name.slice(0, 180);

  const recorded = await recordUserMediaAsset({
    userId: input.userId,
    source: "upload",
    mediaType: validation.mediaType,
    storagePath,
    publicUrl,
    originalName: fileName,
    mimeType: validation.mimeType,
    sizeBytes: input.file.size,
    funnelId: input.funnelId,
  });

  return {
    asset: recorded.asset,
    url: publicUrl,
    mediaType: validation.mediaType,
    mimeType: validation.mimeType,
    fileName,
    migrationPending: recorded.migrationPending,
  };
}

export async function createSignedUserMediaUpload(input: {
  userId: string;
  fileName: string;
  mimeType?: string | null;
  size: number;
  funnelId?: string | null;
}): Promise<{
  bucket: string;
  path: string;
  token: string;
  signedUrl: string;
  publicUrl: string;
  mediaType: MediaType;
  mimeType: string;
  fileName: string;
  funnelId: string | null;
}> {
  const validation = validateMediaFile({
    name: input.fileName,
    type: input.mimeType,
    size: input.size,
  });
  if (!validation.ok) {
    throw new MediaLibraryError(validation.error, 400);
  }

  const admin = createSupabaseAdminClient();
  await ensureMediaBucket(admin);

  const storagePath = buildUserMediaStoragePath({
    userId: input.userId,
    source: "upload",
    originalName: input.fileName,
    normalizedExtension: validation.normalizedExtension,
    uniqueId: crypto.randomUUID().replace(/-/g, "").slice(0, 8),
  });

  const { data, error } = await admin.storage
    .from(MEDIA_LIBRARY_BUCKET)
    .createSignedUploadUrl(storagePath);
  if (error || !data) {
    throw new MediaLibraryError(error?.message || "Не удалось подготовить загрузку файла.", 500);
  }

  const { data: publicData } = admin.storage.from(MEDIA_LIBRARY_BUCKET).getPublicUrl(storagePath);

  return {
    bucket: MEDIA_LIBRARY_BUCKET,
    path: storagePath,
    token: data.token,
    signedUrl: data.signedUrl,
    publicUrl: publicData.publicUrl,
    mediaType: validation.mediaType,
    mimeType: validation.mimeType,
    fileName: input.fileName.slice(0, 180),
    funnelId: input.funnelId && UUID_REGEX.test(input.funnelId) ? input.funnelId : null,
  };
}

export async function completeSignedUserMediaUpload(input: {
  userId: string;
  path: string;
  originalName?: string | null;
  mimeType: string;
  sizeBytes: number;
  mediaType: MediaType;
  funnelId?: string | null;
}): Promise<{
  asset: UserMediaAsset | null;
  url: string;
  mediaType: MediaType;
  mimeType: string;
  fileName: string;
  migrationPending: boolean;
}> {
  const cleanPath = String(input.path ?? "").trim();
  const expectedPrefix = `${input.userId}/media-library/upload/`;
  if (!cleanPath.startsWith(expectedPrefix) || cleanPath.includes("..") || cleanPath.includes("\\")) {
    throw new MediaLibraryError("Некорректный путь загруженного файла.", 400);
  }

  const slashIndex = cleanPath.lastIndexOf("/");
  const folder = cleanPath.slice(0, slashIndex);
  const leaf = cleanPath.slice(slashIndex + 1);
  if (!leaf) {
    throw new MediaLibraryError("Некорректное имя загруженного файла.", 400);
  }

  const admin = createSupabaseAdminClient();
  const { data: listed, error: listError } = await admin.storage
    .from(MEDIA_LIBRARY_BUCKET)
    .list(folder, { search: leaf, limit: 10 });
  if (listError) {
    throw new MediaLibraryError(listError.message, 500);
  }
  if (!listed?.some((item) => item.name === leaf)) {
    throw new MediaLibraryError("Файл не найден в хранилище. Повторите загрузку.", 404);
  }

  const { data: publicData } = admin.storage.from(MEDIA_LIBRARY_BUCKET).getPublicUrl(cleanPath);
  const publicUrl = publicData.publicUrl;
  const fileName = (input.originalName || leaf).slice(0, 180);
  const safeMediaType: MediaType = input.mediaType === "video" ? "video" : "image";

  const recorded = await recordUserMediaAsset({
    userId: input.userId,
    source: "upload",
    mediaType: safeMediaType,
    storagePath: cleanPath,
    publicUrl,
    originalName: fileName,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    funnelId: input.funnelId,
  });

  return {
    asset: recorded.asset,
    url: publicUrl,
    mediaType: safeMediaType,
    mimeType: input.mimeType,
    fileName,
    migrationPending: recorded.migrationPending,
  };
}

export async function deleteUserMediaAsset(
  userId: string,
  assetId: string,
): Promise<{ deleted: true; id: string; publicUrl: string } | { deleted: false }> {
  if (!UUID_REGEX.test(userId) || !UUID_REGEX.test(assetId)) {
    throw new MediaLibraryError("Некорректный идентификатор медиафайла.", 400);
  }

  const admin = createSupabaseAdminClient();
  const { data: row, error: fetchError } = await admin
    .from("user_media_assets")
    .select("id, user_id, storage_path, public_url")
    .eq("id", assetId)
    .eq("user_id", userId)
    .maybeSingle();

  if (fetchError) {
    if (isMissingMediaLibraryTableError(fetchError)) {
      throw new MediaLibraryError(
        "Медиатека ещё не активирована в БД (примените миграцию 20261214_user_media_library.sql).",
        503,
      );
    }
    throw new MediaLibraryError(fetchError.message, 500);
  }

  if (!row) {
    return { deleted: false };
  }

  if (typeof row.storage_path === "string" && row.storage_path.startsWith(`${userId}/`)) {
    const removed = await admin.storage.from(MEDIA_LIBRARY_BUCKET).remove([row.storage_path]);
    if (removed.error) {
      console.warn("[media-library] storage remove failed:", removed.error.message);
    }
  }

  const { error: deleteError } = await admin
    .from("user_media_assets")
    .delete()
    .eq("id", assetId)
    .eq("user_id", userId);

  if (deleteError) {
    throw new MediaLibraryError(deleteError.message, 500);
  }

  return {
    deleted: true,
    id: row.id,
    publicUrl: row.public_url,
  };
}
