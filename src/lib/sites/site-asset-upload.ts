export const SITE_ASSET_BUCKET = "site-assets";

export const SITE_ASSET_KINDS = [
  "hero_media",
  "gift_cover",
  "gift_file",
  "logo",
  "option_image",
  "match_image",
  "consultant_avatar",
  "consultant_video",
  "trust_avatar",
] as const;

export type SiteAssetKind = (typeof SITE_ASSET_KINDS)[number];
export type SiteAssetGroup = "image" | "video" | "file";

export const SITE_ASSET_LIMITS: Record<SiteAssetGroup, number> = {
  image: 10 * 1024 * 1024,
  video: 25 * 1024 * 1024,
  file: 20 * 1024 * 1024,
};

type SiteAssetFileSpec = {
  group: SiteAssetGroup;
  mimeType: string;
  normalizedExtension: string;
  acceptedMimes: readonly string[];
};

export const SITE_ASSET_FILES: Record<string, SiteAssetFileSpec> = {
  jpg: {
    group: "image",
    mimeType: "image/jpeg",
    normalizedExtension: "jpg",
    acceptedMimes: ["image/jpeg", "image/jpg", "image/pjpeg"],
  },
  jpeg: {
    group: "image",
    mimeType: "image/jpeg",
    normalizedExtension: "jpg",
    acceptedMimes: ["image/jpeg", "image/jpg", "image/pjpeg"],
  },
  jfif: {
    group: "image",
    mimeType: "image/jpeg",
    normalizedExtension: "jpg",
    acceptedMimes: ["image/jpeg", "image/jpg", "image/pjpeg"],
  },
  png: {
    group: "image",
    mimeType: "image/png",
    normalizedExtension: "png",
    acceptedMimes: ["image/png"],
  },
  webp: {
    group: "image",
    mimeType: "image/webp",
    normalizedExtension: "webp",
    acceptedMimes: ["image/webp"],
  },
  gif: {
    group: "image",
    mimeType: "image/gif",
    normalizedExtension: "gif",
    acceptedMimes: ["image/gif"],
  },
  avif: {
    group: "image",
    mimeType: "image/avif",
    normalizedExtension: "avif",
    acceptedMimes: ["image/avif"],
  },
  svg: {
    group: "image",
    mimeType: "image/svg+xml",
    normalizedExtension: "svg",
    acceptedMimes: ["image/svg+xml"],
  },
  mp4: {
    group: "video",
    mimeType: "video/mp4",
    normalizedExtension: "mp4",
    acceptedMimes: ["video/mp4"],
  },
  webm: {
    group: "video",
    mimeType: "video/webm",
    normalizedExtension: "webm",
    acceptedMimes: ["video/webm"],
  },
  mov: {
    group: "video",
    mimeType: "video/quicktime",
    normalizedExtension: "mov",
    acceptedMimes: ["video/quicktime", "video/x-quicktime"],
  },
  pdf: {
    group: "file",
    mimeType: "application/pdf",
    normalizedExtension: "pdf",
    acceptedMimes: ["application/pdf"],
  },
  docx: {
    group: "file",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    normalizedExtension: "docx",
    acceptedMimes: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
  },
  xlsx: {
    group: "file",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    normalizedExtension: "xlsx",
    acceptedMimes: [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ],
  },
  pptx: {
    group: "file",
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    normalizedExtension: "pptx",
    acceptedMimes: [
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ],
  },
  zip: {
    group: "file",
    mimeType: "application/zip",
    normalizedExtension: "zip",
    acceptedMimes: ["application/zip", "application/x-zip-compressed"],
  },
};

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/pjpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/zip": "zip",
  "application/x-zip-compressed": "zip",
};

const SITE_ASSET_KIND_SET = new Set<string>(SITE_ASSET_KINDS);
const IMAGE_ONLY_KINDS = new Set<string>([
  "gift_cover",
  "logo",
  "option_image",
  "match_image",
  "consultant_avatar",
  "trust_avatar",
]);
const LOGO_EXTENSIONS = new Set(["png", "jpg", "jpeg", "jfif", "webp", "gif", "svg"]);
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isSiteAssetKind(value: unknown): value is SiteAssetKind {
  return typeof value === "string" && SITE_ASSET_KIND_SET.has(value);
}

export type SiteAssetValidationResult =
  | {
      ok: true;
      kind: SiteAssetKind;
      group: SiteAssetGroup;
      mimeType: string;
      extension: string;
      normalizedExtension: string;
      maxBytes: number;
    }
  | {
      ok: false;
      error: string;
    };

/** Validates site/quiz editor asset uploads (type, kind compatibility, and real size limits). */
export function validateSiteAssetFile(input: {
  kind: string;
  name: string;
  type?: string | null;
  size: number;
}): SiteAssetValidationResult {
  if (!isSiteAssetKind(input.kind)) {
    return { ok: false, error: "Некорректный тип загрузки." };
  }

  const fileName = input.name.trim();
  const rawMime = (input.type ?? "").split(";")[0]!.trim().toLowerCase();
  const dotIndex = fileName.lastIndexOf(".");
  let extension = dotIndex >= 0 ? fileName.slice(dotIndex + 1).toLowerCase() : "";
  if (!extension && rawMime && MIME_TO_EXT[rawMime]) {
    extension = MIME_TO_EXT[rawMime];
  }

  const spec = SITE_ASSET_FILES[extension];
  if (!spec) {
    return { ok: false, error: "Этот формат не подходит." };
  }

  if (rawMime && rawMime !== "application/octet-stream" && !spec.acceptedMimes.includes(rawMime)) {
    return { ok: false, error: "Тип файла не соответствует расширению." };
  }

  if (input.kind === "logo" && !LOGO_EXTENSIONS.has(extension)) {
    return { ok: false, error: "Нужен PNG, SVG, WebP, GIF или JPEG." };
  }

  if (IMAGE_ONLY_KINDS.has(input.kind) && spec.group !== "image") {
    return { ok: false, error: "Нужно изображение (JPG, PNG, WebP, GIF)." };
  }

  if (input.kind === "consultant_video" && spec.group !== "video") {
    return { ok: false, error: "Нужно видео MP4, WebM или MOV." };
  }

  if (input.kind === "gift_file" && spec.group !== "file") {
    return { ok: false, error: "Нужен PDF, DOCX, XLSX, PPTX или ZIP." };
  }

  if (input.kind === "hero_media" && spec.group === "file") {
    return { ok: false, error: "Для фона нужно фото или видео." };
  }

  const maxBytes = SITE_ASSET_LIMITS[spec.group];
  if (!Number.isFinite(input.size) || input.size <= 0) {
    return { ok: false, error: "Файл пустой. Выберите корректный файл." };
  }

  if (input.size > maxBytes) {
    return {
      ok: false,
      error:
        spec.group === "video"
          ? "Видео слишком большое (максимум 25 МБ)."
          : spec.group === "file"
            ? "Файл слишком большой (максимум 20 МБ)."
            : "Изображение слишком большое (максимум 10 МБ).",
    };
  }

  return {
    ok: true,
    kind: input.kind,
    group: spec.group,
    mimeType: spec.mimeType,
    extension,
    normalizedExtension: spec.normalizedExtension,
    maxBytes,
  };
}

/** Builds a safe, user- and site-scoped storage key for `site-assets`. */
export function buildSiteAssetStoragePath(input: {
  userId: string;
  siteId: string;
  kind: SiteAssetKind;
  fileName: string;
  normalizedExtension: string;
  timestamp?: number;
  uniqueId?: string;
}): string {
  const userId = input.userId.trim();
  const siteId = input.siteId.trim();
  if (!UUID_REGEX.test(userId) || !UUID_REGEX.test(siteId)) {
    throw new Error("Некорректный идентификатор для пути хранилища.");
  }
  if (!isSiteAssetKind(input.kind)) {
    throw new Error("Некорректный тип файла для пути хранилища.");
  }

  const ext = input.normalizedExtension.trim().toLowerCase();
  if (!/^[a-z0-9]{2,5}$/.test(ext)) {
    throw new Error("Недопустимое расширение файла.");
  }

  const leaf = input.fileName.split(/[\\/]/).pop() ?? "";
  const baseWithoutExt = leaf.replace(/\.[^.]+$/, "");
  const safeBase =
    baseWithoutExt
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "file";

  const ts =
    typeof input.timestamp === "number" && Number.isFinite(input.timestamp)
      ? Math.trunc(input.timestamp)
      : Date.now();
  const uid =
    (input.uniqueId ?? Math.random().toString(36).slice(2, 8))
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 12) || "asset";

  return `${userId}/${siteId}/${input.kind}/${ts}-${uid}-${safeBase}.${ext}`;
}
