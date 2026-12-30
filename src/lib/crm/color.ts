/** Pure, browser-safe helpers for CRM pipeline stage HEX colors. */

export const STAGE_COLOR_PALETTE: readonly string[] = [
  "#2563EB", // blue
  "#4F46E5", // indigo
  "#7C3AED", // violet
  "#0284C7", // sky
  "#0891B2", // cyan
  "#0D9488", // teal
  "#059669", // emerald
  "#16A34A", // green
  "#65A30D", // lime
  "#D97706", // amber
  "#EA580C", // orange
  "#CF0234", // strike crimson
  "#E11D48", // rose
  "#DB2777", // pink
  "#475569", // slate
  "#18181B", // graphite
];

const HEX_6_RE = /^[0-9a-f]{6}$/i;
const HEX_3_RE = /^[0-9a-f]{3}$/i;

/**
 * Normalizes a user-typed/pasted hex color string to uppercase `#RRGGBB`.
 * Accepts optional leading `#`, surrounding whitespace, and 3-char shorthand (`f0a` -> `#FF00AA`).
 * Returns `null` when the input is not a valid HEX color.
 */
export function normalizeStageHexColor(input: string | null | undefined): string | null {
  if (typeof input !== "string") return null;
  const cleaned = input.trim().replace(/^#/, "");
  if (HEX_6_RE.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  if (HEX_3_RE.test(cleaned)) {
    const [r, g, b] = cleaned.toUpperCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}
