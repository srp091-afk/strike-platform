export type MediaSource = "upload" | "ai";
export type MediaSourceFilter = "all" | MediaSource;
export type MediaType = "image" | "video";
export type MediaTypeFilter = "all" | MediaType;
export type FocalPoint = "center" | "left" | "right" | "top";

export type UserMediaAsset = {
  id: string;
  user_id: string;
  source: MediaSource;
  media_type: MediaType;
  storage_path: string;
  public_url: string;
  original_name: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  prompt: string | null;
  funnel_id: string | null;
  created_at: string;
};

export const MEDIA_LIBRARY_BUCKET = "site-assets";

export const MEDIA_MAX_BYTES: Record<MediaType, number> = {
  image: 10 * 1024 * 1024,
  video: 25 * 1024 * 1024,
};

export const MEDIA_FILE_ACCEPT =
  ".jpg,.jpeg,.jfif,.png,.webp,.mp4,.webm,image/jpeg,image/png,image/webp,video/mp4,video/webm";

export const FOCAL_POINTS: ReadonlyArray<{ id: FocalPoint; label: string }> = [
  { id: "center", label: "Центр" },
  { id: "left", label: "Лево" },
  { id: "right", label: "Право" },
  { id: "top", label: "Верх" },
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type MediaExtensionSpec = {
  mediaType: MediaType;
  mimeType: string;
  normalizedExtension: "jpg" | "png" | "webp" | "mp4" | "webm";
  acceptedMimes: readonly string[];
};

const ALLOWED_MEDIA_EXTENSIONS: Record<string, MediaExtensionSpec> = {
  jpg: {
    mediaType: "image",
    mimeType: "image/jpeg",
    normalizedExtension: "jpg",
    acceptedMimes: ["image/jpeg", "image/jpg", "image/pjpeg"],
  },
  jpeg: {
    mediaType: "image",
    mimeType: "image/jpeg",
    normalizedExtension: "jpg",
    acceptedMimes: ["image/jpeg", "image/jpg", "image/pjpeg"],
  },
  jfif: {
    mediaType: "image",
    mimeType: "image/jpeg",
    normalizedExtension: "jpg",
    acceptedMimes: ["image/jpeg", "image/jpg", "image/pjpeg"],
  },
  png: {
    mediaType: "image",
    mimeType: "image/png",
    normalizedExtension: "png",
    acceptedMimes: ["image/png"],
  },
  webp: {
    mediaType: "image",
    mimeType: "image/webp",
    normalizedExtension: "webp",
    acceptedMimes: ["image/webp"],
  },
  mp4: {
    mediaType: "video",
    mimeType: "video/mp4",
    normalizedExtension: "mp4",
    acceptedMimes: ["video/mp4"],
  },
  webm: {
    mediaType: "video",
    mimeType: "video/webm",
    normalizedExtension: "webm",
    acceptedMimes: ["video/webm"],
  },
};

export type MediaValidationResult =
  | {
      ok: true;
      mediaType: MediaType;
      mimeType: string;
      extension: string;
      normalizedExtension: "jpg" | "png" | "webp" | "mp4" | "webm";
    }
  | {
      ok: false;
      error: string;
    };

/** Validates background image/video extensions (including .jfif), MIME types, and file size limits. */
export function validateMediaFile(input: {
  name: string;
  type?: string | null;
  size: number;
}): MediaValidationResult {
  const fileName = input.name.trim();
  const dotIndex = fileName.lastIndexOf(".");
  const extension = dotIndex >= 0 ? fileName.slice(dotIndex + 1).toLowerCase() : "";
  const spec = ALLOWED_MEDIA_EXTENSIONS[extension];
  if (!spec) {
    return {
      ok: false,
      error: "Неподдерживаемый формат. Разрешены JPG, JPEG, JFIF, PNG, WebP, MP4 и WebM.",
    };
  }

  const rawMime = (input.type ?? "").split(";")[0]!.trim().toLowerCase();
  if (rawMime && rawMime !== "application/octet-stream" && !spec.acceptedMimes.includes(rawMime)) {
    return {
      ok: false,
      error: "Тип файла не соответствует расширению. Загрузите JPG, JFIF, PNG, WebP, MP4 или WebM.",
    };
  }

  if (!Number.isFinite(input.size) || input.size <= 0) {
    return {
      ok: false,
      error: "Файл пустой. Выберите корректное фото или видео.",
    };
  }

  const limit = MEDIA_MAX_BYTES[spec.mediaType];
  if (input.size > limit) {
    return {
      ok: false,
      error:
        spec.mediaType === "video"
          ? "Видео слишком большое (максимум 25 МБ)."
          : "Изображение слишком большое (максимум 10 МБ).",
    };
  }

  return {
    ok: true,
    mediaType: spec.mediaType,
    mimeType: spec.mimeType,
    extension,
    normalizedExtension: spec.normalizedExtension,
  };
}

/** Builds a safe, user-scoped storage key under `<userId>/media-library/<source>/...`. */
export function buildUserMediaStoragePath(input: {
  userId: string;
  source: MediaSource;
  originalName?: string | null;
  normalizedExtension: string;
  timestamp?: number;
  uniqueId?: string;
}): string {
  const userId = input.userId.trim();
  if (!UUID_REGEX.test(userId)) {
    throw new Error("Некорректный идентификатор пользователя для пути хранилища.");
  }

  const ext = input.normalizedExtension.trim().toLowerCase();
  if (!/^(jpg|png|webp|mp4|webm)$/.test(ext)) {
    throw new Error("Недопустимое расширение файла для медиатеки.");
  }

  const leaf = (input.originalName ?? "")
    .split(/[\\/]/)
    .pop() ?? "";
  const baseWithoutExt = leaf.replace(/\.[^.]+$/, "");
  const safeBase =
    baseWithoutExt
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "media";

  const ts = typeof input.timestamp === "number" && Number.isFinite(input.timestamp)
    ? Math.trunc(input.timestamp)
    : Date.now();
  const uidRaw = (input.uniqueId ?? Math.random().toString(36).slice(2, 8))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 12) || "asset";

  return `${userId}/media-library/${input.source}/${ts}-${uidRaw}-${safeBase}.${ext}`;
}

/** Filters user media assets by source (`all`, `upload`, `ai`) and optional media type. */
export function filterMediaAssets(
  assets: readonly UserMediaAsset[],
  filter: { source?: MediaSourceFilter; type?: MediaTypeFilter },
): UserMediaAsset[] {
  const source = filter.source ?? "all";
  const type = filter.type ?? "all";
  return assets.filter((item) => {
    if (source !== "all" && item.source !== source) return false;
    if (type !== "all" && item.media_type !== type) return false;
    return true;
  });
}

/** Normalizes hero background focal point to one of the 4 supported positions. */
export function normalizeFocalPoint(value: unknown): FocalPoint {
  if (value === "left" || value === "right" || value === "top" || value === "center") {
    return value;
  }
  return "center";
}

/** Detects missing `user_media_assets` table errors before the SQL migration has been applied. */
export function isMissingMediaLibraryTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  const code = typeof record.code === "string" ? record.code.trim().toUpperCase() : "";
  if (code === "42P01" || code === "PGRST205") return true;
  const text = [record.message, record.details, record.hint]
    .filter((part): part is string => typeof part === "string")
    .join(" ");
  if (!text) return false;
  return (
    /user_media_assets/i.test(text) &&
    /(does not exist|could not find the table|schema cache|relation)/i.test(text)
  );
}
