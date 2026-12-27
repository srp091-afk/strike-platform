import "server-only";

import { getEffectiveUserId } from "@/lib/account-context";
import { getAuthenticatedUserId } from "@/lib/auth-user";
import {
  isMissingLandingsCrmConfigColumnError,
  normalizeSiteCrmConfig,
  serializeSiteCrmConfig,
  validateSiteCrmConfigForUser,
  type SiteCrmConfig,
} from "@/lib/crm/site-routing";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import {
  isSectionType,
  readDocument,
  type LandingDocument,
  type LandingListItem,
  type LandingRecord,
} from "@/lib/landing-types";
import { readCardPreview } from "@/lib/sites/site-preview";

export { isSectionType, readDocument };
export type { LandingListItem };

const TRANSLIT: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "h",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "sch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

export function slugifyLanding(value: string) {
  const latin = value
    .trim()
    .toLowerCase()
    .split("")
    .map((char) => TRANSLIT[char] ?? char)
    .join("");
  const slug = latin
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "landing";
}

/** List cards with a light start-screen preview. Full schemas stay on the server. */
export async function listLandingsPreview(): Promise<LandingListItem[]> {
  const supabase = createSupabaseAdminClient();
  const userId = await getEffectiveUserId();
  const previewColumns = "id, slug, title, subtitle, created_at, site_type, subdomain, status, views_count, leads_count, theme_config, draft_schema, published_schema, bullets, agents(name)";
  const withSites = await supabase
    .from("landings")
    .select(`${previewColumns}, image_url`)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (!withSites.error) {
    return (withSites.data ?? []).map((row) => mapLandingPreview(row as Record<string, unknown>));
  }

  const withoutImage = await supabase
    .from("landings")
    .select(previewColumns)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (!withoutImage.error) {
    return (withoutImage.data ?? []).map((row) => mapLandingPreview(row as Record<string, unknown>));
  }

  const withStatus = await supabase
    .from("landings")
    .select("id, slug, title, subtitle, created_at, agents(name), status:bullets->>status")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (!withStatus.error) {
    return (withStatus.data ?? []).map((row) => mapLandingPreview(row as Record<string, unknown>));
  }

  const basic = await supabase
    .from("landings")
    .select("id, slug, title, subtitle, created_at, agents(name)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (basic.error) throw new Error(basic.error.message);
  return (basic.data ?? []).map((row) => mapLandingPreview(row as Record<string, unknown>));
}

const LANDING_COLUMNS =
  "id, slug, title, subtitle, image_url, agent_id, capture_mode, welcome_message, success_message, bullets, crm_config, created_at, agents(name)";

const LANDING_COLUMNS_LEGACY =
  "id, slug, title, subtitle, image_url, agent_id, capture_mode, welcome_message, success_message, bullets, created_at, agents(name)";

export async function listLandings(): Promise<LandingRecord[]> {
  const supabase = createSupabaseAdminClient();
  let { data, error } = await supabase
    .from("landings")
    .select(LANDING_COLUMNS)
    .order("created_at", { ascending: false });

  if (error && isMissingLandingsCrmConfigColumnError(error.message)) {
    ({ data, error } = (await supabase
      .from("landings")
      .select(LANDING_COLUMNS_LEGACY)
      .order("created_at", { ascending: false })) as unknown as { data: typeof data; error: typeof error });
  }

  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => mapLanding(row));
}

function mapLandingPreview(row: Record<string, unknown>): LandingListItem {
  const agent = Array.isArray(row.agents) ? row.agents[0] : row.agents;
  const agentName =
    agent && typeof agent === "object" && "name" in agent && typeof agent.name === "string" ? agent.name : null;
  const statusRaw = typeof row.status === "string" ? row.status : null;
  const siteType = row.site_type === "quiz" || row.site_type === "multipage" || row.site_type === "store" || row.site_type === "bio" ? row.site_type : "landing";

  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    subtitle: String(row.subtitle ?? ""),
    createdAt: String(row.created_at ?? ""),
    agentName,
    status: statusRaw === "published" || statusRaw === "paused" ? statusRaw : "draft",
    siteType,
    subdomain: typeof row.subdomain === "string" ? row.subdomain : null,
    slug: typeof row.slug === "string" ? row.slug : "",
    views: Number(row.views_count ?? 0) || 0,
    leads: Number(row.leads_count ?? 0) || 0,
    preview: readCardPreview(row, String(row.title ?? ""), siteType),
  };
}

export async function getLanding(id: string): Promise<LandingRecord | null> {
  const supabase = createSupabaseAdminClient();
  let { data, error } = await supabase
    .from("landings")
    .select(LANDING_COLUMNS)
    .eq("id", id)
    .maybeSingle();

  if (error && isMissingLandingsCrmConfigColumnError(error.message)) {
    ({ data, error } = (await supabase
      .from("landings")
      .select(LANDING_COLUMNS_LEGACY)
      .eq("id", id)
      .maybeSingle()) as unknown as { data: typeof data; error: typeof error });
  }

  if (error) throw new Error(error.message);
  return data ? mapLanding(data) : null;
}

export async function getLandingBySlug(slug: string): Promise<LandingRecord | null> {
  const supabase = createSupabaseAdminClient();
  let { data, error } = await supabase
    .from("landings")
    .select(LANDING_COLUMNS)
    .eq("slug", slug)
    .maybeSingle();

  if (error && isMissingLandingsCrmConfigColumnError(error.message)) {
    ({ data, error } = (await supabase
      .from("landings")
      .select(LANDING_COLUMNS_LEGACY)
      .eq("slug", slug)
      .maybeSingle()) as unknown as { data: typeof data; error: typeof error });
  }

  if (error) throw new Error(error.message);
  return data ? mapLanding(data) : null;
}

export async function saveLanding(input: {
  id?: string;
  title: string;
  subtitle: string;
  imageUrl?: string | null;
  preset?: "dark_premium" | "light_minimal" | "editorial_warm";
  agentId: string | null;
  captureMode: "chat" | "quiz";
  welcomeMessage: string;
  successMessage: string;
  crmConfig?: SiteCrmConfig;
  document: LandingDocument;
}) {
  const supabase = createSupabaseAdminClient();
  const row: Record<string, unknown> = {
    title: input.title.slice(0, 160),
    subtitle: input.subtitle.slice(0, 280),
    agent_id: input.agentId,
    capture_mode: input.captureMode,
    welcome_message: input.welcomeMessage.slice(0, 1000),
    success_message: input.successMessage.slice(0, 1000),
    bullets: input.document,
  };
  if (input.crmConfig !== undefined) {
    const ownerUserId = await getEffectiveUserId();
    const validated = await validateSiteCrmConfigForUser(supabase, ownerUserId, input.crmConfig);
    row.crm_config = serializeSiteCrmConfig(validated);
  }
  if (input.imageUrl !== undefined) row.image_url = input.imageUrl;
  if (input.preset) {
    row.theme_config = {
      preset: input.preset,
      accentColor: input.document.theme.accent,
      fontFamily: "Inter",
      borderRadius: 16,
      logoUrl: "",
    };
  }

  if (input.id) {
    let { data, error } = await supabase
      .from("landings")
      .update(row)
      .eq("id", input.id)
      .select(LANDING_COLUMNS)
      .single();
    if (error && isMissingLandingsCrmConfigColumnError(error.message)) {
      delete row.crm_config;
      ({ data, error } = (await supabase
        .from("landings")
        .update(row)
        .eq("id", input.id)
        .select(LANDING_COLUMNS_LEGACY)
        .single()) as unknown as { data: typeof data; error: typeof error });
    }
    if (error || !data) throw new Error(error?.message ?? "Не удалось сохранить воронку.");
    return mapLanding(data);
  }

  const slug = await uniqueSlug(input.title);
  const userId = await getAuthenticatedUserId();
  let { data, error } = await supabase
    .from("landings")
    .insert({ ...row, slug, user_id: userId })
    .select(LANDING_COLUMNS)
    .single();
  if (error && isMissingLandingsCrmConfigColumnError(error.message)) {
    delete row.crm_config;
    ({ data, error } = (await supabase
      .from("landings")
      .insert({ ...row, slug, user_id: userId })
      .select(LANDING_COLUMNS_LEGACY)
      .single()) as unknown as { data: typeof data; error: typeof error });
  }
  if (error || !data) throw new Error(error?.message ?? "Не удалось создать воронку.");
  return mapLanding(data);
}

async function uniqueSlug(title: string) {
  const supabase = createSupabaseAdminClient();
  const base = slugifyLanding(title);
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const slug = attempt === 0 ? base : `${base}-${attempt + 1}`;
    const { data, error } = await supabase.from("landings").select("id").eq("slug", slug).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

function mapLanding(row: Record<string, unknown>): LandingRecord {
  const agent = Array.isArray(row.agents) ? row.agents[0] : row.agents;
  const agentName =
    agent && typeof agent === "object" && "name" in agent && typeof agent.name === "string" ? agent.name : null;

  return {
    id: String(row.id),
    slug: String(row.slug),
    title: String(row.title ?? ""),
    subtitle: String(row.subtitle ?? ""),
    imageUrl: typeof row.image_url === "string" ? row.image_url : null,
    agentId: typeof row.agent_id === "string" ? row.agent_id : null,
    agentName,
    captureMode: row.capture_mode === "quiz" ? "quiz" : "chat",
    welcomeMessage: String(row.welcome_message ?? ""),
    successMessage: String(row.success_message ?? ""),
    crmConfig: normalizeSiteCrmConfig(row.crm_config),
    document: readDocument(row.bullets),
    createdAt: String(row.created_at ?? ""),
  };
}
