export type MediaSource = "upload" | "ai";
export type MediaSourceFilter = "all" | MediaSource;
export type MediaType = "image" | "video";
export type MediaTypeFilter = "all" | MediaType;
export type FocalPoint =
  | "top-left"
  | "top"
  | "top-right"
  | "left"
  | "center"
  | "right"
  | "bottom-left"
  | "bottom"
  | "bottom-right";

export type FocalPointMeta = {
  id: FocalPoint;
  label: string;
  x: 0 | 0.5 | 1;
  y: 0 | 0.5 | 1;
  objectPosition: string;
};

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
  ".jpg,.jpeg,.jfif,.png,.webp,.gif,.mp4,.webm,image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm";

export const FOCAL_POINTS: ReadonlyArray<FocalPointMeta> = [
  { id: "top-left", label: "Сверху слева", x: 0, y: 0, objectPosition: "20% 18%" },
  { id: "top", label: "Сверху", x: 0.5, y: 0, objectPosition: "50% 18%" },
  { id: "top-right", label: "Сверху справа", x: 1, y: 0, objectPosition: "80% 18%" },
  { id: "left", label: "Слева", x: 0, y: 0.5, objectPosition: "25% 50%" },
  { id: "center", label: "Центр", x: 0.5, y: 0.5, objectPosition: "50% 50%" },
  { id: "right", label: "Справа", x: 1, y: 0.5, objectPosition: "75% 50%" },
  { id: "bottom-left", label: "Снизу слева", x: 0, y: 1, objectPosition: "20% 82%" },
  { id: "bottom", label: "Снизу", x: 0.5, y: 1, objectPosition: "50% 82%" },
  { id: "bottom-right", label: "Снизу справа", x: 1, y: 1, objectPosition: "80% 82%" },
];

const FOCAL_POINT_MAP = new Map<FocalPoint, FocalPointMeta>(
  FOCAL_POINTS.map((item) => [item.id, item]),
);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type MediaExtensionSpec = {
  mediaType: MediaType;
  mimeType: string;
  normalizedExtension: "jpg" | "png" | "webp" | "gif" | "mp4" | "webm";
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
  gif: {
    mediaType: "image",
    mimeType: "image/gif",
    normalizedExtension: "gif",
    acceptedMimes: ["image/gif"],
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

const MIME_TO_EXTENSION: Record<string, keyof typeof ALLOWED_MEDIA_EXTENSIONS> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/pjpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

export type MediaValidationResult =
  | {
      ok: true;
      mediaType: MediaType;
      mimeType: string;
      extension: string;
      normalizedExtension: "jpg" | "png" | "webp" | "gif" | "mp4" | "webm";
    }
  | {
      ok: false;
      error: string;
    };

/** Validates background image/video extensions (including .jfif and .gif), MIME types, and file size limits. */
export function validateMediaFile(input: {
  name: string;
  type?: string | null;
  size: number;
}): MediaValidationResult {
  const fileName = input.name.trim();
  const rawMime = (input.type ?? "").split(";")[0]!.trim().toLowerCase();
  const dotIndex = fileName.lastIndexOf(".");
  let extension = dotIndex >= 0 ? fileName.slice(dotIndex + 1).toLowerCase() : "";
  if (!extension && rawMime && MIME_TO_EXTENSION[rawMime]) {
    extension = MIME_TO_EXTENSION[rawMime];
  }
  const spec = ALLOWED_MEDIA_EXTENSIONS[extension];
  if (!spec) {
    return {
      ok: false,
      error: "Неподдерживаемый формат. Разрешены JPG, JPEG, JFIF, PNG, WebP, GIF, MP4 и WebM.",
    };
  }

  if (rawMime && rawMime !== "application/octet-stream" && !spec.acceptedMimes.includes(rawMime)) {
    return {
      ok: false,
      error: "Тип файла не соответствует расширению. Загрузите JPG, JFIF, PNG, WebP, GIF, MP4 или WebM.",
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
  if (!/^(jpg|png|webp|gif|mp4|webm)$/.test(ext)) {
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

/** Normalizes hero background focal point to one of the 9 supported 3x3 positions. */
export function normalizeFocalPoint(value: unknown): FocalPoint {
  if (typeof value === "string" && FOCAL_POINT_MAP.has(value as FocalPoint)) {
    return value as FocalPoint;
  }
  return "center";
}

/** Converts a focal point to a CSS `object-position` value for hero images/videos. */
export function focalPointToObjectPosition(value: unknown): string {
  const id = normalizeFocalPoint(value);
  return FOCAL_POINT_MAP.get(id)?.objectPosition ?? "50% 50%";
}

/** Returns the human-readable Russian label for a focal point. */
export function getFocalPointLabel(value: unknown): string {
  const id = normalizeFocalPoint(value);
  return FOCAL_POINT_MAP.get(id)?.label ?? "Центр";
}

/** Returns normalized `[0..1]` pad coordinates `(x, y)` for a focal point. */
export function focalPointToNormalizedCoords(value: unknown): { x: number; y: number } {
  const id = normalizeFocalPoint(value);
  const meta = FOCAL_POINT_MAP.get(id);
  return meta ? { x: meta.x, y: meta.y } : { x: 0.5, y: 0.5 };
}

/** Snaps normalized `[0..1]` pointer coordinates `(nx, ny)` to the nearest 3x3 focal point. */
export function focalPointFromNormalizedCoords(nx: number, ny: number): FocalPoint {
  const x = Number.isFinite(nx) ? Math.min(1, Math.max(0, nx)) : 0.5;
  const y = Number.isFinite(ny) ? Math.min(1, Math.max(0, ny)) : 0.5;

  const col = x < 1 / 3 ? "left" : x > 2 / 3 ? "right" : "center";
  const row = y < 1 / 3 ? "top" : y > 2 / 3 ? "bottom" : "center";

  if (row === "center") return col;
  if (col === "center") return row;
  return `${row}-${col}` as FocalPoint;
}

/** Steps a focal point across the 3x3 grid by `(dx, dy)` for keyboard arrow navigation. */
export function stepFocalPoint(current: FocalPoint, dx: -1 | 0 | 1, dy: -1 | 0 | 1): FocalPoint {
  const { x, y } = focalPointToNormalizedCoords(current);
  const col = Math.min(2, Math.max(0, Math.round(x * 2) + dx));
  const row = Math.min(2, Math.max(0, Math.round(y * 2) + dy));
  return FOCAL_POINTS[row * 3 + col]?.id ?? "center";
}

export type MediaErrorContext = "upload" | "generate" | "delete" | "load";
export type MediaErrorInput =
  | number
  | string
  | Error
  | { status?: number | null; serverMessage?: string | null; error?: unknown }
  | null
  | undefined;

function extractMediaErrorInfo(input: MediaErrorInput): {
  status: number | null;
  rawText: string;
  isNetworkError: boolean;
} {
  if (typeof input === "number") {
    return {
      status: Number.isFinite(input) && input >= 100 ? Math.trunc(input) : null,
      rawText: "",
      isNetworkError: false,
    };
  }
  if (typeof input === "string") {
    return { status: null, rawText: input.trim(), isNetworkError: false };
  }
  if (input instanceof Error) {
    const isNetworkError =
      input.name === "TypeError" ||
      input.name === "AbortError" ||
      input.name === "TimeoutError" ||
      /failed to fetch|networkerror|load failed|err_network|timeout|aborted|econnreset|etimedout/i.test(
        input.message,
      );
    return { status: null, rawText: input.message.trim(), isNetworkError };
  }
  if (input && typeof input === "object") {
    const record = input as { status?: unknown; serverMessage?: unknown; error?: unknown };
    const status =
      typeof record.status === "number" && Number.isFinite(record.status) && record.status >= 100
        ? Math.trunc(record.status)
        : null;
    let rawText = typeof record.serverMessage === "string" ? record.serverMessage.trim() : "";
    let isNetworkError = false;
    if (!rawText && record.error instanceof Error) {
      rawText = record.error.message.trim();
      isNetworkError =
        record.error.name === "TypeError" ||
        record.error.name === "AbortError" ||
        record.error.name === "TimeoutError";
    } else if (!rawText && typeof record.error === "string") {
      rawText = record.error.trim();
    }
    return { status, rawText, isNetworkError };
  }
  return { status: null, rawText: "", isNetworkError: false };
}

function isCleanHumanMessage(text: string): boolean {
  if (!text || text.length > 220) return false;
  if (/<html|<!doctype|<body|<script|syntaxerror|typeerror|function_|at\s+\S+\s+\(/i.test(text)) {
    return false;
  }
  return /[а-яё]/i.test(text);
}

/** Translates HTTP statuses (such as 413), proxy errors, and network failures into clear Russian guidance. */
export function formatMediaErrorMessage(
  statusOrError: MediaErrorInput,
  context?: MediaErrorContext,
): string;
export function formatMediaErrorMessage(
  statusOrError: unknown,
  context?: MediaErrorContext,
): string;
export function formatMediaErrorMessage(
  statusOrError: unknown,
  context: MediaErrorContext = "upload",
): string {
  const { status, rawText, isNetworkError } = extractMediaErrorInfo(statusOrError as MediaErrorInput);

  if (
    status === 413 ||
    /\b413\b|payload too large|entity too large|content too large|body exceeded|function_payload_too_large|request entity too large/i.test(
      rawText,
    )
  ) {
    return "Файл слишком большой для загрузки за один запрос (превышен лимит сервера). Допустимый размер: до 10 МБ для фото и до 25 МБ для видео. Сожмите файл или выберите файл меньшего размера.";
  }

  if (status === 401 || /нужно войти|unauthorized/i.test(rawText)) {
    return "Сессия истекла или требуется вход в аккаунт. Обновите страницу и войдите снова.";
  }

  if (status === 403 || /нет доступа|forbidden/i.test(rawText)) {
    return "Недостаточно прав для этого действия в текущем профиле.";
  }

  if (status === 415 || /unsupported media type/i.test(rawText)) {
    return "Формат файла не поддерживается. Разрешены JPG, JPEG, JFIF, PNG, WebP, GIF, MP4 и WebM.";
  }

  if (status === 429 || /rate limit|too many requests|throttl/i.test(rawText)) {
    return "Слишком много запросов. Подождите 20–30 секунд и попробуйте снова.";
  }

  if (status === 404) {
    return context === "delete"
      ? "Файл не найден — возможно, он уже был удалён."
      : "Не удалось найти ресурс. Обновите страницу и попробуйте снова.";
  }

  if (
    isNetworkError ||
    /failed to fetch|networkerror|load failed|err_network|timeout|aborted|econnreset|etimedout/i.test(rawText)
  ) {
    return "Потеряно соединение с сервером или истекло время ожидания. Проверьте интернет и попробуйте снова.";
  }

  if (status === 503) {
    if (isCleanHumanMessage(rawText)) return rawText;
    return "Сервис временно недоступен (код 503). Попробуйте повторить через минуту.";
  }

  if (status !== null && status >= 500) {
    if (isCleanHumanMessage(rawText)) return rawText;
    const actionLabel =
      context === "generate"
        ? "при генерации фона"
        : context === "delete"
          ? "при удалении файла"
          : context === "load"
            ? "при загрузке библиотеки"
            : "при загрузке файла";
    return `Ошибка сервера ${actionLabel} (код ${status}). Попробуйте ещё раз чуть позже.`;
  }

  if (
    rawText &&
    rawText.length <= 220 &&
    !/<html|<!doctype|<body|<script|syntaxerror|typeerror|function_|at\s+\S+\s+\(/i.test(rawText)
  ) {
    return rawText;
  }

  const fallbackByContext: Record<MediaErrorContext, string> = {
    upload: "Не удалось загрузить файл. Проверьте формат (JPG, JFIF, PNG, WebP, GIF, MP4, WebM) и размер файла.",
    generate: "Не удалось сгенерировать фон. Попробуйте ещё раз.",
    delete: "Не удалось удалить файл из библиотеки.",
    load: "Не удалось загрузить библиотеку фонов.",
  };
  return status !== null ? `${fallbackByContext[context]} (код ${status})` : fallbackByContext[context];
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
