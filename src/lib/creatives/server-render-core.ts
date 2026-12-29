import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";

import { Resvg } from "@resvg/resvg-js";
import satori, { type Font } from "satori";
import sharp from "sharp";

import { accentTextColor, DEFAULT_ACCENT_COLOR, resolveAccentHex, withAccentAlpha } from "@/lib/accent-color";
import { creativeCanvasSize, resolveCreativeFormat } from "@/lib/creative-format";
import {
  isEditorialBlockStyle,
  isSideFadeStyle,
  isSplitActionStyle,
  isSplitVsStyle,
} from "@/lib/studio-styles";
import type { CreativeFormat } from "@/types/creatives";

export type ServerRenderCreativeInput = {
  styleId?: string | null;
  format?: CreativeFormat | string | null;
  accentColor?: string | null;
  fontStyle?: string | null;
  texts: {
    headline: string;
    subheadline?: string | null;
    bullets?: string[] | null;
    antiBullets?: string[] | null;
    badge?: string | null;
    cta?: string | null;
    overlayText?: string | null;
    region?: string | null;
    beforeLabel?: string | null;
    afterLabel?: string | null;
    ordinaryApproachLabel?: string | null;
    ourStandardLabel?: string | null;
  };
  imageUrl?: string | null;
  imageUrls?: Array<string | null | undefined>;
};

type VNode = {
  type: string;
  props: Record<string, unknown>;
};

type Child = VNode | string | number | null | undefined | false | Child[];

function h(type: string, props: Record<string, unknown> | null, ...children: Child[]): VNode {
  const flat: Array<VNode | string | number> = [];
  for (const child of children) {
    if (Array.isArray(child)) {
      for (const nested of child) {
        if (nested !== null && nested !== undefined && nested !== false) {
          flat.push(nested as VNode | string | number);
        }
      }
    } else if (child !== null && child !== undefined && child !== false) {
      flat.push(child);
    }
  }
  const nextProps: Record<string, unknown> = { ...(props ?? {}) };
  if (flat.length === 1) {
    nextProps.children = flat[0];
  } else if (flat.length > 1) {
    nextProps.children = flat;
  }
  return { type, props: nextProps };
}

function checkIconSvg(color: string, size = 20, strokeWidth = 3): VNode {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: color,
      strokeWidth,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
    h("path", { d: "M20 6 9 17l-5-5" }),
  );
}

function xIconSvg(color: string, size = 20, strokeWidth = 3): VNode {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: color,
      strokeWidth,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
    h("path", { d: "M18 6 6 18" }),
    h("path", { d: "m6 6 12 12" }),
  );
}

function arrowRightSvg(color: string, size = 34, strokeWidth = 3): VNode {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: color,
      strokeWidth,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
    h("path", { d: "M5 12h14" }),
    h("path", { d: "m12 5 7 7-7 7" }),
  );
}

let cachedFontsPromise: Promise<Font[]> | null = null;

async function loadFonts(): Promise<Font[]> {
  if (cachedFontsPromise) return cachedFontsPromise;
  const pending = (async (): Promise<Font[]> => {
    const fontsDir = path.join(process.cwd(), "src", "assets", "fonts");
    const [regular, bold, extraBold] = await Promise.all([
      readFile(path.join(fontsDir, "Inter-Regular.ttf")),
      readFile(path.join(fontsDir, "Inter-Bold.ttf")),
      readFile(path.join(fontsDir, "Inter-ExtraBold.ttf")),
    ]);
    return [
      { name: "Inter", data: regular, weight: 400 as const, style: "normal" as const },
      { name: "Inter", data: bold, weight: 700 as const, style: "normal" as const },
      { name: "Inter", data: extraBold, weight: 800 as const, style: "normal" as const },
    ];
  })().catch((err) => {
    cachedFontsPromise = null;
    throw err;
  });
  cachedFontsPromise = pending;
  return pending;
}

const MAX_REMOTE_IMAGE_BYTES = 15 * 1024 * 1024;
const DATA_URL_RE = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/;

function isBlockedHostnameOrIp(rawHost: string): boolean {
  let host = rawHost.trim().toLowerCase();
  if (!host) return true;
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host.includes("placehold.co")) return true;

  const ipVer = isIP(host);
  if (ipVer === 4) {
    const octets = host.split(".").map((n) => Number.parseInt(n, 10));
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
    return false;
  }
  if (ipVer === 6) {
    if (host === "::1" || host === "::" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
      return true;
    }
    return false;
  }
  return false;
}

async function fetchSafeImageBuffer(src: string): Promise<Buffer | null> {
  const trimmed = src.trim();
  if (!trimmed) return null;

  const dataMatch = DATA_URL_RE.exec(trimmed);
  if (dataMatch?.[1]) {
    try {
      return Buffer.from(dataMatch[1], "base64");
    } catch {
      return null;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (isBlockedHostnameOrIp(parsed.hostname)) return null;

  try {
    const response = await fetch(parsed.toString(), {
      signal: AbortSignal.timeout(10_000),
      headers: { Accept: "image/*" },
    });
    if (!response.ok) return null;
    const contentLen = Number.parseInt(response.headers.get("content-length") ?? "0", 10);
    if (Number.isFinite(contentLen) && contentLen > MAX_REMOTE_IMAGE_BYTES) return null;
    const arr = await response.arrayBuffer();
    if (arr.byteLength === 0 || arr.byteLength > MAX_REMOTE_IMAGE_BYTES) return null;
    return Buffer.from(arr);
  } catch {
    return null;
  }
}

async function prepareImageDataUri(
  src: string | null | undefined,
  width: number,
  height: number,
  options?: { grayscale?: boolean; brightness?: number },
): Promise<string | null> {
  if (!src) return null;
  const buffer = await fetchSafeImageBuffer(src);
  if (!buffer) return null;

  try {
    let pipeline = sharp(buffer, { failOn: "none" }).rotate().resize(width, height, {
      fit: "cover",
      position: "center",
    });
    if (options?.grayscale) {
      pipeline = pipeline.grayscale();
    }
    if (typeof options?.brightness === "number") {
      pipeline = pipeline.modulate({ brightness: options.brightness });
    }
    const jpegBuffer = await pipeline.jpeg({ quality: 88, mozjpeg: false }).toBuffer();
    return `data:image/jpeg;base64,${jpegBuffer.toString("base64")}`;
  } catch {
    return null;
  }
}

function cleanList(items: string[] | null | undefined, fallback: string[], max = 4): string[] {
  const cleaned = (items ?? []).map((item) => item.trim()).filter(Boolean);
  return (cleaned.length > 0 ? cleaned : fallback).slice(0, max);
}

function cleanText(value: string | null | undefined, fallback = ""): string {
  const trimmed = (value ?? "").trim();
  return trimmed || fallback;
}

function buildStyle1Vs(input: {
  width: number;
  height: number;
  stories: boolean;
  accent: string;
  headline: string;
  subheadline: string;
  winItems: string[];
  painItems: string[];
  badge: string;
  cta: string;
  beforeLabel: string;
  afterLabel: string;
  ordinaryLabel: string;
  standardLabel: string;
  beforeUri: string | null;
  afterUri: string | null;
}): VNode {
  const pairCount = Math.min(4, input.winItems.length, input.painItems.length);
  const wins = input.winItems.slice(0, pairCount);
  const pains = input.painItems.slice(0, pairCount);
  const headlineSize = input.headline.length > 26 ? 56 : 66;

  return h(
    "div",
    {
      style: {
        display: "flex",
        flexDirection: "column",
        width: input.width,
        height: input.height,
        backgroundColor: "#000000",
        color: "#FFFFFF",
        fontFamily: "Inter",
        overflow: "hidden",
      },
    },
    // Header
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          textAlign: "center",
          backgroundColor: "#000000",
          paddingLeft: 44,
          paddingRight: 44,
          paddingBottom: 26,
          paddingTop: input.stories ? 96 : 42,
        },
      },
      h(
        "div",
        {
          style: {
            display: "flex",
            fontSize: headlineSize,
            fontWeight: 800,
            lineHeight: 1.02,
            textTransform: "uppercase",
            letterSpacing: "0.01em",
            textAlign: "center",
            color: "#FFFFFF",
          },
        },
        input.headline,
      ),
      input.subheadline
        ? h(
            "div",
            {
              style: {
                display: "flex",
                marginTop: 16,
                fontSize: 30,
                fontWeight: 700,
                lineHeight: 1.25,
                textAlign: "center",
                color: input.accent,
              },
            },
            input.subheadline,
          )
        : null,
    ),
    // Split middle area
    h(
      "div",
      {
        style: {
          display: "flex",
          position: "relative",
          flex: 1,
          width: "100%",
          overflow: "hidden",
        },
      },
      // Two side-by-side photos
      h(
        "div",
        { style: { display: "flex", flexDirection: "row", width: "100%", height: "100%" } },
        // Left (before)
        h(
          "div",
          {
            style: {
              display: "flex",
              position: "relative",
              width: "50%",
              height: "100%",
              backgroundColor: "#1F2937",
              overflow: "hidden",
            },
          },
          input.beforeUri
            ? h("img", {
                src: input.beforeUri,
                width: Math.round(input.width / 2),
                height: input.height,
                style: { width: "100%", height: "100%", objectFit: "cover" },
              })
            : null,
          h("div", {
            style: {
              display: "flex",
              position: "absolute",
              inset: 0,
              backgroundImage: "linear-gradient(to top, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.22) 55%, rgba(0,0,0,0.05) 100%)",
            },
          }),
          h(
            "div",
            {
              style: {
                display: "flex",
                position: "absolute",
                top: 24,
                left: 24,
                backgroundColor: "rgba(0,0,0,0.72)",
                borderRadius: 8,
                paddingLeft: 16,
                paddingRight: 16,
                paddingTop: 6,
                paddingBottom: 6,
                fontSize: 18,
                fontWeight: 700,
                letterSpacing: "0.1em",
                textTransform: "uppercase",
                color: "#D1D5DB",
              },
            },
            input.beforeLabel,
          ),
        ),
        // Right (after)
        h(
          "div",
          {
            style: {
              display: "flex",
              position: "relative",
              width: "50%",
              height: "100%",
              backgroundColor: "#374151",
              overflow: "hidden",
            },
          },
          input.afterUri
            ? h("img", {
                src: input.afterUri,
                width: Math.round(input.width / 2),
                height: input.height,
                style: { width: "100%", height: "100%", objectFit: "cover" },
              })
            : null,
          h("div", {
            style: {
              display: "flex",
              position: "absolute",
              inset: 0,
              backgroundImage: "linear-gradient(to top, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.12) 55%, rgba(0,0,0,0) 100%)",
            },
          }),
          h(
            "div",
            {
              style: {
                display: "flex",
                position: "absolute",
                top: 24,
                right: 24,
                backgroundColor: "rgba(0,0,0,0.72)",
                borderRadius: 8,
                paddingLeft: 16,
                paddingRight: 16,
                paddingTop: 6,
                paddingBottom: 6,
                fontSize: 18,
                fontWeight: 700,
                letterSpacing: "0.1em",
                textTransform: "uppercase",
                color: "#FFFFFF",
              },
            },
            input.afterLabel,
          ),
        ),
      ),
      // Center seam
      h("div", {
        style: {
          display: "flex",
          position: "absolute",
          top: 0,
          bottom: 0,
          left: Math.round(input.width / 2) - 1,
          width: 2,
          backgroundColor: "rgba(255,255,255,0.28)",
        },
      }),
      // Center VS badge
      h(
        "div",
        {
          style: {
            display: "flex",
            position: "absolute",
            top: input.stories ? "36%" : "30%",
            left: Math.round(input.width / 2) - 68,
            width: 136,
            height: 136,
            borderRadius: 999,
            borderWidth: 5,
            borderStyle: "solid",
            borderColor: input.accent,
            backgroundColor: "#000000",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 54,
            fontWeight: 800,
            color: "#FFFFFF",
          },
        },
        "VS",
      ),
      // Bottom comparison cards
      h(
        "div",
        {
          style: {
            display: "flex",
            flexDirection: "row",
            position: "absolute",
            left: 24,
            right: 24,
            bottom: 24,
            gap: 16,
          },
        },
        // Pains card
        h(
          "div",
          {
            style: {
              display: "flex",
              flexDirection: "column",
              flex: 1,
              borderRadius: 20,
              borderWidth: 2,
              borderStyle: "solid",
              borderColor: "rgba(156,163,175,0.5)",
              backgroundColor: "rgba(17,24,39,0.86)",
              padding: 24,
            },
          },
          h(
            "div",
            {
              style: {
                display: "flex",
                justifyContent: "center",
                fontSize: 24,
                fontWeight: 800,
                letterSpacing: "0.08em",
                color: "#EF4444",
                textTransform: "uppercase",
                marginBottom: 18,
              },
            },
            input.ordinaryLabel,
          ),
          h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 14 } },
            ...pains.map((item) =>
              h(
                "div",
                {
                  style: {
                    display: "flex",
                    flexDirection: "row",
                    alignItems: "flex-start",
                    gap: 12,
                  },
                },
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      width: 34,
                      height: 34,
                      flexShrink: 0,
                      borderRadius: 999,
                      backgroundColor: "#DC2626",
                      alignItems: "center",
                      justifyContent: "center",
                      marginTop: 2,
                    },
                  },
                  xIconSvg("#FFFFFF", 18, 3),
                ),
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      flex: 1,
                      fontSize: 24,
                      fontWeight: 400,
                      lineHeight: 1.25,
                      color: "#E5E7EB",
                    },
                  },
                  item,
                ),
              ),
            ),
          ),
        ),
        // Wins card
        h(
          "div",
          {
            style: {
              display: "flex",
              flexDirection: "column",
              flex: 1,
              borderRadius: 20,
              borderWidth: 2,
              borderStyle: "solid",
              borderColor: input.accent,
              backgroundColor: "rgba(0,0,0,0.82)",
              padding: 24,
            },
          },
          h(
            "div",
            {
              style: {
                display: "flex",
                justifyContent: "center",
                fontSize: 24,
                fontWeight: 800,
                letterSpacing: "0.08em",
                color: input.accent,
                textTransform: "uppercase",
                marginBottom: 18,
              },
            },
            input.standardLabel,
          ),
          h(
            "div",
            { style: { display: "flex", flexDirection: "column", gap: 14 } },
            ...wins.map((item) =>
              h(
                "div",
                {
                  style: {
                    display: "flex",
                    flexDirection: "row",
                    alignItems: "flex-start",
                    gap: 12,
                  },
                },
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      width: 34,
                      height: 34,
                      flexShrink: 0,
                      borderRadius: 999,
                      backgroundColor: withAccentAlpha(input.accent, 0.24),
                      alignItems: "center",
                      justifyContent: "center",
                      marginTop: 2,
                    },
                  },
                  checkIconSvg(input.accent, 18, 3),
                ),
                h(
                  "div",
                  {
                    style: {
                      display: "flex",
                      flex: 1,
                      fontSize: 24,
                      fontWeight: 700,
                      lineHeight: 1.25,
                      color: "#FFFFFF",
                    },
                  },
                  item,
                ),
              ),
            ),
          ),
        ),
      ),
    ),
    // Footer
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: input.badge ? "space-between" : "flex-end",
          width: "100%",
          borderTopWidth: 3,
          borderTopStyle: "solid",
          borderTopColor: input.accent,
          backgroundColor: "#000000",
          paddingLeft: 28,
          paddingRight: 28,
          paddingTop: 22,
          paddingBottom: input.stories ? 96 : 22,
          gap: 20,
        },
      },
      input.badge
        ? h(
            "div",
            {
              style: {
                display: "flex",
                flex: 1,
                fontSize: 22,
                fontWeight: 700,
                textTransform: "uppercase",
                color: "#FFFFFF",
                lineHeight: 1.2,
              },
            },
            input.badge,
          )
        : null,
      h(
        "div",
        {
          style: {
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            flexShrink: 0,
            gap: 12,
          },
        },
        h(
          "div",
          {
            style: {
              display: "flex",
              fontSize: 42,
              fontWeight: 800,
              textTransform: "uppercase",
              color: "#FFFFFF",
              letterSpacing: "0.02em",
            },
          },
          input.cta,
        ),
        arrowRightSvg(input.accent, 38, 3),
      ),
    ),
  );
}

function buildStyle2SplitAction(input: {
  width: number;
  height: number;
  stories: boolean;
  accent: string;
  headline: string;
  subheadline: string;
  items: string[];
  badge: string;
  cta: string;
  overlayText: string;
  leftUri: string | null;
  rightUri: string | null;
}): VNode {
  const headlineSize = input.headline.length > 26 ? 58 : 68;
  return h(
    "div",
    {
      style: {
        display: "flex",
        flexDirection: "column",
        width: input.width,
        height: input.height,
        backgroundColor: "#000000",
        color: "#FFFFFF",
        fontFamily: "Inter",
        overflow: "hidden",
      },
    },
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          textAlign: "center",
          paddingTop: input.stories ? 84 : 34,
          paddingBottom: 24,
          paddingLeft: 36,
          paddingRight: 36,
        },
      },
      input.badge
        ? h(
            "div",
            {
              style: {
                display: "flex",
                fontSize: 20,
                fontWeight: 700,
                letterSpacing: "0.14em",
                textTransform: "uppercase",
                color: input.accent,
                marginBottom: 12,
              },
            },
            input.badge,
          )
        : null,
      h(
        "div",
        {
          style: {
            display: "flex",
            fontSize: headlineSize,
            fontWeight: 800,
            lineHeight: 0.98,
            textTransform: "uppercase",
            textAlign: "center",
            color: "#FFFFFF",
          },
        },
        input.headline,
      ),
      input.subheadline
        ? h(
            "div",
            {
              style: {
                display: "flex",
                marginTop: 12,
                fontSize: 24,
                fontWeight: 700,
                textTransform: "uppercase",
                textAlign: "center",
                color: "#FFFFFF",
              },
            },
            input.subheadline,
          )
        : null,
    ),
    h(
      "div",
      { style: { display: "flex", position: "relative", flex: 1, width: "100%", overflow: "hidden" } },
      h(
        "div",
        { style: { display: "flex", flexDirection: "row", width: "100%", height: "100%" } },
        h(
          "div",
          { style: { display: "flex", width: "50%", height: "100%", backgroundColor: "#1F2937", overflow: "hidden" } },
          input.leftUri
            ? h("img", {
                src: input.leftUri,
                width: Math.round(input.width / 2),
                height: input.height,
                style: { width: "100%", height: "100%", objectFit: "cover" },
              })
            : null,
        ),
        h(
          "div",
          { style: { display: "flex", width: "50%", height: "100%", backgroundColor: "#374151", overflow: "hidden" } },
          input.rightUri
            ? h("img", {
                src: input.rightUri,
                width: Math.round(input.width / 2),
                height: input.height,
                style: { width: "100%", height: "100%", objectFit: "cover" },
              })
            : null,
        ),
      ),
      h(
        "div",
        {
          style: {
            display: "flex",
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            paddingLeft: 32,
            paddingRight: 32,
            paddingTop: 64,
            paddingBottom: 24,
            backgroundImage: "linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,0.85) 60%, rgba(0,0,0,0) 100%)",
          },
        },
        h(
          "div",
          {
            style: {
              display: "flex",
              flexDirection: "column",
              width: "100%",
              borderRadius: 18,
              backgroundColor: "rgba(0,0,0,0.82)",
              padding: 24,
            },
          },
          input.overlayText
            ? h(
                "div",
                {
                  style: {
                    display: "flex",
                    justifyContent: "center",
                    textAlign: "center",
                    fontSize: 21,
                    fontWeight: 600,
                    marginBottom: 16,
                    color: "#FFFFFF",
                  },
                },
                input.overlayText,
              )
            : null,
          h(
            "div",
            { style: { display: "flex", flexDirection: "row", flexWrap: "wrap", rowGap: 14, columnGap: 20 } },
            ...input.items.map((item) =>
              h(
                "div",
                {
                  style: {
                    display: "flex",
                    flexDirection: "row",
                    alignItems: "center",
                    width: "48%",
                    gap: 10,
                  },
                },
                checkIconSvg(input.accent, 22, 3),
                h("div", { style: { display: "flex", flex: 1, fontSize: 20, fontWeight: 600, color: "#FFFFFF" } }, item),
              ),
            ),
          ),
        ),
      ),
    ),
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: input.badge ? "space-between" : "flex-end",
          backgroundColor: input.accent,
          paddingLeft: 32,
          paddingRight: 32,
          paddingTop: 22,
          paddingBottom: input.stories ? 96 : 22,
          gap: 18,
        },
      },
      input.badge
        ? h(
            "div",
            {
              style: {
                display: "flex",
                flex: 1,
                fontSize: 20,
                fontWeight: 800,
                color: accentTextColor(input.accent),
                textTransform: "uppercase",
              },
            },
            input.badge,
          )
        : null,
      h(
        "div",
        {
          style: {
            display: "flex",
            flexShrink: 0,
            borderRadius: 14,
            backgroundColor: "#000000",
            paddingLeft: 34,
            paddingRight: 34,
            paddingTop: 18,
            paddingBottom: 18,
            fontSize: 28,
            fontWeight: 800,
            color: "#FFFFFF",
            textTransform: "uppercase",
          },
        },
        input.cta,
      ),
    ),
  );
}

function buildStyle3PremiumDark(input: {
  width: number;
  height: number;
  stories: boolean;
  accent: string;
  headline: string;
  subheadline: string;
  items: string[];
  badge: string;
  cta: string;
  bgUri: string | null;
}): VNode {
  const onAccent = accentTextColor(input.accent);
  const headlineSize = input.headline.length > 26 ? 56 : 68;
  return h(
    "div",
    {
      style: {
        display: "flex",
        position: "relative",
        width: input.width,
        height: input.height,
        backgroundColor: "#000000",
        color: "#FFFFFF",
        fontFamily: "Inter",
        overflow: "hidden",
      },
    },
    input.bgUri
      ? h("img", {
          src: input.bgUri,
          width: input.width,
          height: input.height,
          style: {
            position: "absolute",
            top: 0,
            left: 0,
            width: input.width,
            height: input.height,
            objectFit: "cover",
          },
        })
      : h("div", {
          style: {
            display: "flex",
            position: "absolute",
            inset: 0,
            backgroundColor: "#111827",
          },
        }),
    h("div", {
      style: {
        display: "flex",
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: Math.round(input.height * 0.82),
        backgroundImage:
          "linear-gradient(to top, rgba(0,0,0,0.98) 0%, rgba(0,0,0,0.84) 48%, rgba(0,0,0,0) 100%)",
      },
    }),
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          paddingLeft: 56,
          paddingRight: 56,
          paddingBottom: input.stories ? 180 : 62,
        },
      },
      input.badge
        ? h(
            "div",
            {
              style: {
                display: "flex",
                borderRadius: 8,
                backgroundColor: input.accent,
                color: onAccent,
                paddingLeft: 16,
                paddingRight: 16,
                paddingTop: 8,
                paddingBottom: 8,
                fontSize: 18,
                fontWeight: 800,
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                marginBottom: 24,
              },
            },
            input.badge,
          )
        : null,
      h(
        "div",
        {
          style: {
            display: "flex",
            fontSize: headlineSize,
            fontWeight: 800,
            lineHeight: 1.0,
            textTransform: "uppercase",
            color: "#FFFFFF",
          },
        },
        input.headline,
      ),
      input.subheadline
        ? h(
            "div",
            {
              style: {
                display: "flex",
                marginTop: 22,
                fontSize: 28,
                fontWeight: 400,
                lineHeight: 1.4,
                color: "rgba(255,255,255,0.9)",
              },
            },
            input.subheadline,
          )
        : null,
      h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: 16, marginTop: 32 } },
        ...input.items.map((item) =>
          h(
            "div",
            { style: { display: "flex", flexDirection: "row", alignItems: "center", gap: 16 } },
            h(
              "div",
              {
                style: {
                  display: "flex",
                  width: 34,
                  height: 34,
                  flexShrink: 0,
                  borderRadius: 999,
                  backgroundColor: withAccentAlpha(input.accent, 0.22),
                  borderWidth: 2,
                  borderStyle: "solid",
                  borderColor: input.accent,
                  alignItems: "center",
                  justifyContent: "center",
                },
              },
              checkIconSvg(input.accent, 18, 3),
            ),
            h("div", { style: { display: "flex", fontSize: 26, fontWeight: 600, color: "#FFFFFF" } }, item),
          ),
        ),
      ),
      h(
        "div",
        {
          style: {
            display: "flex",
            marginTop: 42,
            borderRadius: 14,
            backgroundColor: input.accent,
            color: onAccent,
            paddingLeft: 34,
            paddingRight: 34,
            paddingTop: 20,
            paddingBottom: 20,
            fontSize: 24,
            fontWeight: 800,
            textTransform: "uppercase",
          },
        },
        input.cta,
      ),
    ),
  );
}

function buildStyle4SideFade(input: {
  width: number;
  height: number;
  stories: boolean;
  accent: string;
  headline: string;
  subheadline: string;
  items: string[];
  region: string;
  cta: string;
  bgUri: string | null;
}): VNode {
  const onAccent = accentTextColor(input.accent);
  const headlineSize = input.headline.length > 24 ? 54 : 64;
  return h(
    "div",
    {
      style: {
        display: "flex",
        position: "relative",
        width: input.width,
        height: input.height,
        backgroundColor: "#000000",
        color: "#FFFFFF",
        fontFamily: "Inter",
        overflow: "hidden",
      },
    },
    input.bgUri
      ? h("img", {
          src: input.bgUri,
          width: input.width,
          height: input.height,
          style: {
            position: "absolute",
            top: 0,
            left: 0,
            width: input.width,
            height: input.height,
            objectFit: "cover",
          },
        })
      : null,
    h("div", {
      style: {
        display: "flex",
        position: "absolute",
        inset: 0,
        backgroundImage:
          "linear-gradient(to right, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.78) 54%, rgba(0,0,0,0) 100%)",
      },
    }),
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          width: Math.round(input.width * 0.64),
          paddingLeft: 48,
          paddingRight: 36,
          paddingTop: input.stories ? 96 : 56,
          paddingBottom: input.stories ? 120 : 56,
        },
      },
      h(
        "div",
        { style: { display: "flex", flexDirection: "column", justifyContent: "center", flex: 1 } },
        h(
          "div",
          {
            style: {
              display: "flex",
              fontSize: headlineSize,
              fontWeight: 800,
              lineHeight: 0.98,
              textTransform: "uppercase",
              color: "#FFFFFF",
            },
          },
          input.headline,
        ),
        h("div", { style: { display: "flex", height: 3, width: "100%", backgroundColor: "#FFFFFF", marginTop: 24, marginBottom: 24 } }),
        input.subheadline
          ? h("div", { style: { display: "flex", fontSize: 26, fontWeight: 400, lineHeight: 1.35, color: "#FFFFFF" } }, input.subheadline)
          : null,
        h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: 14, marginTop: 32 } },
          ...input.items.map((item) =>
            h(
              "div",
              { style: { display: "flex", flexDirection: "row", alignItems: "center", gap: 14 } },
              h("div", { style: { display: "flex", width: 8, height: 8, flexShrink: 0, borderRadius: 999, backgroundColor: "#FFFFFF" } }),
              h("div", { style: { display: "flex", fontSize: 24, color: "#FFFFFF" } }, item),
            ),
          ),
        ),
      ),
      h(
        "div",
        { style: { display: "flex", flexDirection: "column", alignItems: "flex-start" } },
        input.region
          ? h(
              "div",
              {
                style: {
                  display: "flex",
                  fontSize: 16,
                  fontWeight: 700,
                  letterSpacing: "0.24em",
                  textTransform: "uppercase",
                  color: "rgba(255,255,255,0.8)",
                  marginBottom: 14,
                },
              },
              input.region,
            )
          : null,
        h(
          "div",
          {
            style: {
              display: "flex",
              borderRadius: 10,
              backgroundColor: input.accent,
              color: onAccent,
              paddingLeft: 32,
              paddingRight: 32,
              paddingTop: 18,
              paddingBottom: 18,
              fontSize: 22,
              fontWeight: 800,
              textTransform: "uppercase",
            },
          },
          input.cta,
        ),
      ),
    ),
  );
}

function buildStyle5EditorialBlock(input: {
  width: number;
  height: number;
  stories: boolean;
  accent: string;
  headline: string;
  subheadline: string;
  items: string[];
  badge: string;
  cta: string;
  bgUri: string | null;
}): VNode {
  const onAccent = accentTextColor(input.accent);
  const words = input.headline.trim().split(/\s+/).filter(Boolean);
  const lastWord = words.length > 1 ? words[words.length - 1]! : "";
  const headWords = lastWord ? words.slice(0, -1).join(" ") : input.headline;
  const topHeight = Math.round(input.height * 0.67);
  const headlineSize = input.headline.length > 22 ? 52 : 62;

  return h(
    "div",
    {
      style: {
        display: "flex",
        flexDirection: "column",
        width: input.width,
        height: input.height,
        backgroundColor: "#FFFFFF",
        color: "#000000",
        fontFamily: "Inter",
        overflow: "hidden",
      },
    },
    // Upper floor
    h(
      "div",
      { style: { display: "flex", flexDirection: "row", width: input.width, height: topHeight } },
      h(
        "div",
        {
          style: {
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            width: Math.round(input.width * 0.45),
            height: topHeight,
            backgroundColor: "#000000",
            padding: 40,
          },
        },
        h(
          "div",
          {
            style: {
              display: "flex",
              flexWrap: "wrap",
              fontSize: headlineSize,
              fontWeight: 800,
              lineHeight: 1.0,
              textTransform: "uppercase",
              color: "#FFFFFF",
            },
          },
          headWords,
          lastWord ? h("span", { style: { color: input.accent, marginLeft: 10 } }, lastWord) : null,
        ),
        input.subheadline
          ? h(
              "div",
              {
                style: {
                  display: "flex",
                  marginTop: 26,
                  fontSize: 26,
                  lineHeight: 1.35,
                  color: "#9CA3AF",
                },
              },
              input.subheadline,
            )
          : null,
      ),
      h(
        "div",
        {
          style: {
            display: "flex",
            width: input.width - Math.round(input.width * 0.45),
            height: topHeight,
            backgroundColor: "#D1D5DB",
            overflow: "hidden",
          },
        },
        input.bgUri
          ? h("img", {
              src: input.bgUri,
              width: input.width - Math.round(input.width * 0.45),
              height: topHeight,
              style: { width: "100%", height: "100%", objectFit: "cover" },
            })
          : null,
      ),
    ),
    // Middle benefit strip
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "row",
          flex: 1,
          alignItems: "center",
          justifyContent: "space-between",
          backgroundColor: "#FFFFFF",
          paddingLeft: 28,
          paddingRight: 28,
          paddingTop: 24,
          paddingBottom: 24,
          gap: 16,
        },
      },
      ...input.items.map((item) =>
        h(
          "div",
          {
            style: {
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
              flex: 1,
            },
          },
          h(
            "div",
            {
              style: {
                display: "flex",
                width: 44,
                height: 44,
                borderRadius: 999,
                backgroundColor: withAccentAlpha(input.accent, 0.16),
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 14,
              },
            },
            checkIconSvg(input.accent, 22, 3),
          ),
          h(
            "div",
            {
              style: {
                display: "flex",
                fontSize: 20,
                fontWeight: 700,
                lineHeight: 1.25,
                textAlign: "center",
                color: "#111827",
              },
            },
            item,
          ),
        ),
      ),
    ),
    // Bottom monolith footer
    h(
      "div",
      {
        style: {
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: input.badge ? "space-between" : "flex-end",
          backgroundColor: input.accent,
          paddingLeft: 32,
          paddingRight: 32,
          paddingTop: 24,
          paddingBottom: input.stories ? 84 : 24,
          gap: 20,
        },
      },
      input.badge
        ? h(
            "div",
            {
              style: {
                display: "flex",
                flex: 1,
                fontSize: 28,
                fontWeight: 800,
                textTransform: "uppercase",
                color: onAccent,
              },
            },
            input.badge,
          )
        : null,
      h(
        "div",
        {
          style: {
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            flexShrink: 0,
            borderRadius: 12,
            backgroundColor: "#000000",
            color: "#FFFFFF",
            paddingLeft: 28,
            paddingRight: 28,
            paddingTop: 16,
            paddingBottom: 16,
            fontSize: 22,
            fontWeight: 800,
            textTransform: "uppercase",
          },
        },
        input.cta,
        arrowRightSvg("#FFFFFF", 22, 3),
      ),
    ),
  );
}

export async function renderCreativeToPngBuffer(
  input: ServerRenderCreativeInput,
): Promise<Buffer> {
  const format = resolveCreativeFormat(input.format);
  const { width, height } = creativeCanvasSize(format);
  const stories = format === "9:16";
  const accent = resolveAccentHex(input.accentColor, DEFAULT_ACCENT_COLOR);

  const rawImages = (input.imageUrls?.length ? input.imageUrls : [input.imageUrl])
    .map((url) => (typeof url === "string" ? url.trim() : ""))
    .filter(Boolean);
  const firstSrc = rawImages[0] ?? input.imageUrl ?? null;
  const secondSrc = rawImages[1] ?? firstSrc;

  const headline = cleanText(input.texts.headline, "STRIKE");
  const subheadline = cleanText(input.texts.subheadline);
  const badge = cleanText(input.texts.badge);
  const cta = cleanText(input.texts.cta, "Узнать подробнее");
  const overlayText = cleanText(input.texts.overlayText);
  const region = cleanText(input.texts.region);
  const bullets = cleanList(input.texts.bullets, ["Чёткая система", "Заявки каждый день", "Контроль ROI"], 4);
  const antiBullets = cleanList(input.texts.antiBullets, ["Нет системы", "Слив бюджета", "Хаос в заявках"], 4);

  const fonts = await loadFonts();
  let element: VNode;

  if (isSplitVsStyle(input.styleId)) {
    const halfW = Math.round(width / 2);
    const [beforeUri, afterUri] = await Promise.all([
      prepareImageDataUri(firstSrc, halfW, height, { grayscale: true, brightness: 0.78 }),
      prepareImageDataUri(secondSrc, halfW, height),
    ]);
    element = buildStyle1Vs({
      width,
      height,
      stories,
      accent,
      headline,
      subheadline,
      winItems: bullets,
      painItems: antiBullets,
      badge,
      cta,
      beforeLabel: cleanText(input.texts.beforeLabel, "До"),
      afterLabel: cleanText(input.texts.afterLabel, "После"),
      ordinaryLabel: cleanText(input.texts.ordinaryApproachLabel, "Обычный подход"),
      standardLabel: cleanText(input.texts.ourStandardLabel, "Наш стандарт"),
      beforeUri,
      afterUri,
    });
  } else if (isSplitActionStyle(input.styleId)) {
    const halfW = Math.round(width / 2);
    const [leftUri, rightUri] = await Promise.all([
      prepareImageDataUri(firstSrc, halfW, height, { grayscale: true, brightness: 0.92 }),
      prepareImageDataUri(secondSrc, halfW, height),
    ]);
    element = buildStyle2SplitAction({
      width,
      height,
      stories,
      accent,
      headline,
      subheadline,
      items: bullets,
      badge,
      cta,
      overlayText,
      leftUri,
      rightUri,
    });
  } else if (isSideFadeStyle(input.styleId)) {
    const bgUri = await prepareImageDataUri(firstSrc, width, height);
    element = buildStyle4SideFade({
      width,
      height,
      stories,
      accent,
      headline,
      subheadline,
      items: bullets,
      region,
      cta,
      bgUri,
    });
  } else if (isEditorialBlockStyle(input.styleId)) {
    const photoW = width - Math.round(width * 0.45);
    const photoH = Math.round(height * 0.67);
    const bgUri = await prepareImageDataUri(firstSrc, photoW, photoH);
    element = buildStyle5EditorialBlock({
      width,
      height,
      stories,
      accent,
      headline,
      subheadline,
      items: bullets,
      badge,
      cta,
      bgUri,
    });
  } else {
    // Style3_PremiumDark (and clean fallback for unknown style IDs)
    const bgUri = await prepareImageDataUri(firstSrc, width, height);
    element = buildStyle3PremiumDark({
      width,
      height,
      stories,
      accent,
      headline,
      subheadline,
      items: bullets,
      badge,
      cta,
      bgUri,
    });
  }

  const svg = await satori(element as unknown as Parameters<typeof satori>[0], {
    width,
    height,
    fonts,
  });

  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
  });
  return Buffer.from(resvg.render().asPng());
}
