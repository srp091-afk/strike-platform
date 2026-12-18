export const DEFAULT_ROOT_DOMAIN = "strikeplatform.io";

export function getRootDomain(): string {
  const raw = process.env.NEXT_PUBLIC_ROOT_DOMAIN?.trim();
  if (!raw) return DEFAULT_ROOT_DOMAIN;
  const cleaned = raw
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^\.+|\.+$/g, "");
  return cleaned || DEFAULT_ROOT_DOMAIN;
}

export function isLocalHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  return (
    clean === "localhost" ||
    clean === "127.0.0.1" ||
    clean === "::1" ||
    clean === "[::1]" ||
    clean.endsWith(".localhost")
  );
}

function configuredOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return "";
  try {
    return new URL(raw).origin;
  } catch {
    return "";
  }
}

function getLocalOrigin(): string | null {
  const configured = configuredOrigin();
  if (configured) {
    try {
      const host = new URL(configured).hostname;
      return isLocalHost(host) ? configured : null;
    } catch {
      return null;
    }
  }
  if (typeof window !== "undefined" && isLocalHost(window.location.hostname)) {
    return window.location.origin;
  }
  if (process.env.NODE_ENV === "development") {
    return "http://localhost:3000";
  }
  return null;
}

export function siteSubdomainsEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_SITE_SUBDOMAINS_ENABLED === "false") return false;
  return getLocalOrigin() === null;
}

/** Origin for a link that opens without a wildcard subdomain. */
export function publicSiteOrigin(): string {
  return getLocalOrigin() ?? `https://${getRootDomain()}`;
}

export function getPublicSiteUrl(subdomain: string): string {
  const slug = subdomain.trim().toLowerCase();
  if (siteSubdomainsEnabled()) return `https://${slug}.${getRootDomain()}`;
  return `${publicSiteOrigin()}/s/${slug}`;
}

export function getPublicSiteDisplayUrl(subdomain: string): string {
  const slug = subdomain.trim().toLowerCase();
  if (siteSubdomainsEnabled()) return `https://${slug}.${getRootDomain()}`;
  return `${publicSiteOrigin().replace(/^https?:\/\//, "")}/s/${slug}`;
}

export async function copyText(value: string) {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Clipboard API can be blocked; the textarea path below still copies.
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "true");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.focus();
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  } catch {
    return false;
  }
}
