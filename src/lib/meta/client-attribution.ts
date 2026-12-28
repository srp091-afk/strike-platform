const SESSION_STORAGE_KEY = "strike_meta_attribution_v1";
const FBCLID_RE = /^[A-Za-z0-9._-]{4,256}$/;
const FBP_RE = /^fb\.[0-9]{1,4}\.[0-9]{8,20}\.[A-Za-z0-9._-]{1,160}$/;
const FBC_RE = /^fb\.[0-9]{1,4}\.[0-9]{8,20}\.[A-Za-z0-9._-]{4,256}$/;

type StoredMetaAttribution = {
  fbclid: string;
  fbc: string;
  capturedAt: number;
};

export type ClientMetaAttributionPayload = {
  eventId: string;
  scheduleEventId?: string;
  fbp: string | null;
  fbc: string | null;
  fbclid: string | null;
  eventSourceUrl: string;
};

function readCookieValue(name: string): string | null {
  if (typeof document === "undefined" || typeof document.cookie !== "string") return null;
  const prefix = `${name}=`;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(prefix)) continue;
    const rawVal = trimmed.slice(prefix.length).trim();
    if (!rawVal) return null;
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return null;
}

function readStoredAttribution(): StoredMetaAttribution | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredMetaAttribution> | null;
    if (
      parsed &&
      typeof parsed.fbclid === "string" &&
      FBCLID_RE.test(parsed.fbclid) &&
      typeof parsed.fbc === "string" &&
      FBC_RE.test(parsed.fbc) &&
      typeof parsed.capturedAt === "number" &&
      Number.isFinite(parsed.capturedAt)
    ) {
      return {
        fbclid: parsed.fbclid,
        fbc: parsed.fbc,
        capturedAt: parsed.capturedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredAttribution(data: StoredMetaAttribution): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or private mode restrictions.
  }
}

function buildFbcClient(fbclid: string, timestampMs: number): string {
  return `fb.1.${Math.floor(timestampMs)}.${fbclid}`;
}

/**
 * Captures `?fbclid=...` (preserving exact casing) into sessionStorage without writing
 * any third-party cookies (respecting CookieConsent).
 */
export function captureMetaAttributionFromLocation(): void {
  if (typeof window === "undefined") return;
  try {
    const params = new URLSearchParams(window.location.search);
    const rawFbclid = params.get("fbclid")?.trim() ?? "";
    if (!rawFbclid || !FBCLID_RE.test(rawFbclid)) return;

    const existing = readStoredAttribution();
    if (existing && existing.fbclid === rawFbclid) {
      return;
    }

    const cookieFbcRaw = readCookieValue("_fbc");
    const cookieFbc = cookieFbcRaw && FBC_RE.test(cookieFbcRaw) ? cookieFbcRaw : null;
    const matchesCookie = Boolean(cookieFbc && cookieFbc.endsWith(`.${rawFbclid}`));
    const now = Date.now();
    const fbc = matchesCookie && cookieFbc ? cookieFbc : buildFbcClient(rawFbclid, now);

    writeStoredAttribution({
      fbclid: rawFbclid,
      fbc,
      capturedAt: now,
    });
  } catch {
    // Ignore malformed URLs or restricted environments.
  }
}

export function generateMetaEventId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // fallback below
  }
  const rand = Math.random().toString(16).slice(2, 14);
  return `ev_${Date.now().toString(36)}_${rand}`;
}

export function collectClientMetaAttribution(options?: {
  eventId?: string;
  scheduleEventId?: string;
}): ClientMetaAttributionPayload {
  const eventId = options?.eventId?.trim() || generateMetaEventId();
  const scheduleEventId = options?.scheduleEventId?.trim() || undefined;

  if (typeof window === "undefined") {
    return {
      eventId,
      ...(scheduleEventId ? { scheduleEventId } : {}),
      fbp: null,
      fbc: null,
      fbclid: null,
      eventSourceUrl: "",
    };
  }

  captureMetaAttributionFromLocation();

  const rawFbp = readCookieValue("_fbp");
  const fbp = rawFbp && FBP_RE.test(rawFbp) ? rawFbp : null;

  const rawFbc = readCookieValue("_fbc");
  const cookieFbc = rawFbc && FBC_RE.test(rawFbc) ? rawFbc : null;

  const stored = readStoredAttribution();
  const fbclid = stored?.fbclid ?? null;
  const fbc = cookieFbc ?? stored?.fbc ?? null;

  return {
    eventId,
    ...(scheduleEventId ? { scheduleEventId } : {}),
    fbp,
    fbc,
    fbclid,
    eventSourceUrl: window.location.href.slice(0, 1000),
  };
}
