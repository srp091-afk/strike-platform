import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { io } from "next/cache";

import { FunnelStudio } from "@/components/funnel-studio";
import { readAccess } from "@/lib/access";
import { getEffectiveUserId } from "@/lib/account-context";
import { listAgents } from "@/lib/agents";
import { normalizeLandingPreset } from "@/lib/landing-types";
import { getLanding } from "@/lib/landings";
import { normalizeSiteLanguage } from "@/lib/sites/i18n";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const metadata: Metadata = {
  title: "Конструктор",
};

export default function BuilderPage({
  searchParams,
}: {
  searchParams: Promise<{ prompt?: string | string[]; id?: string | string[]; lang?: string | string[]; preset?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<div className="h-[calc(100dvh-4rem)] bg-black" />}>
      <BuilderData searchParams={searchParams} />
    </Suspense>
  );
}

async function BuilderData({
  searchParams,
}: {
  searchParams: Promise<{ prompt?: string | string[]; id?: string | string[]; lang?: string | string[]; preset?: string | string[] }>;
}) {
  await io();
  const params = await searchParams;
  const prompt = first(params.prompt);
  const id = first(params.id);
  const initialLanguage = normalizeSiteLanguage(first(params.lang));
  const initialPreset = normalizeLandingPreset(first(params.preset) || "light_minimal");

  const [adminStatus, userId] = await Promise.all([
    getPlatformAdminStatus().catch(() => null),
    getEffectiveUserId().catch(() => ""),
  ]);
  const access = userId ? await readAccess(userId).catch(() => null) : null;
  const isAdmin = Boolean(adminStatus?.isAdmin || access?.isAdmin);

  if (!isAdmin) {
    if (!id || !userId) {
      redirect("/funnels");
    }
    const admin = createSupabaseAdminClient();
    const { data: owned } = await admin
      .from("landings")
      .select("id")
      .eq("id", id)
      .eq("user_id", userId)
      .eq("site_type", "landing")
      .maybeSingle();
    if (!owned) {
      redirect("/funnels");
    }
  }

  const [agents, landing] = await Promise.all([listAgents(), id ? getLanding(id) : Promise.resolve(null)]);

  return (
    <FunnelStudio
      agents={agents.filter((agent) => agent.is_active).map((agent) => ({ id: agent.id, name: agent.name }))}
      initialLanding={landing}
      initialPrompt={landing ? "" : prompt}
      initialLanguage={landing?.document.language ?? initialLanguage}
      initialPreset={landing?.document.preset ?? initialPreset}
    />
  );
}

function first(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.trim() ?? "";
}
