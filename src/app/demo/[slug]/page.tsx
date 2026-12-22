import { Clock, ShieldAlert, VolumeX } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";

import { AgentDemoClient } from "@/components/demo/agent-demo-client";
import { DemoBrandHeader } from "@/components/demo/demo-brand-header";
import { DemoPoweredBadge } from "@/components/demo/demo-powered-badge";
import { TextAgentDemoClient } from "@/components/demo/text-agent-demo-client";
import { loadPublicTextAgentByDemoSlug } from "@/lib/demo/text-demo";
import { evaluateDemoAvailability, loadVoiceAgentByDemoSlug, type DemoUnavailableReason } from "@/lib/voice/demo";
import {
  DEFAULT_DEMO_LANGUAGE,
  getDemoDictionary,
  getDemoDirection,
  parseDemoLangParam,
  resolveDemoLangFromAcceptLanguage,
  type DemoUiDictionary,
} from "@/lib/voice/demo-i18n";

export const metadata: Metadata = {
  title: "AI Agent Demo — STRIKE",
  description: "Interactive AI agent demonstration powered by STRIKE.",
  robots: { index: false, follow: false },
};

function getUnavailableCopy(
  reason: DemoUnavailableReason,
  dict: DemoUiDictionary,
): { title: string; subtitle: string } {
  switch (reason) {
    case "not_found":
      return { title: dict.unavailableNotFoundTitle, subtitle: dict.unavailableNotFoundSubtitle };
    case "disabled":
      return { title: dict.unavailableDisabledTitle, subtitle: dict.unavailableDisabledSubtitle };
    case "expired":
      return { title: dict.unavailableExpiredTitle, subtitle: dict.unavailableExpiredSubtitle };
    case "limit_reached":
      return { title: dict.unavailableLimitReachedTitle, subtitle: dict.unavailableLimitReachedSubtitle };
  }
}

export default function AgentDemoSlugPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<div className="fixed inset-0 bg-[#050507]" />}>
      <AgentDemoSlugContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function AgentDemoSlugContent({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  await connection();
  const [{ slug }, resolvedSearchParams] = await Promise.all([params, searchParams]);
  const initialLang = parseDemoLangParam(resolvedSearchParams?.lang);

  const voiceAgent = await loadVoiceAgentByDemoSlug(slug);
  if (voiceAgent) {
    const availability = await evaluateDemoAvailability(voiceAgent);
    if (availability.ok) {
      return <AgentDemoClient demo={availability.publicDemo} initialLang={initialLang} />;
    }
    return renderUnavailableScreen({
      reason: availability.reason,
      theme: availability.theme,
      accentColor: availability.accentColor,
      brandName: availability.brandName,
      logoUrl: availability.logoUrl,
      showPoweredBy: availability.showPoweredBy,
      initialLang,
    });
  }

  const textAvailability = await loadPublicTextAgentByDemoSlug(slug);
  if (textAvailability.ok) {
    return <TextAgentDemoClient demo={textAvailability.publicDemo} initialLang={initialLang} />;
  }

  return renderUnavailableScreen({
    reason: textAvailability.reason,
    theme: "dark",
    accentColor: textAvailability.accentColor,
    brandName: textAvailability.brandName,
    logoUrl: textAvailability.logoUrl,
    showPoweredBy: textAvailability.showPoweredBy,
    initialLang,
  });
}

async function renderUnavailableScreen(input: {
  reason: DemoUnavailableReason;
  theme: "dark" | "light";
  accentColor: string;
  brandName: string;
  logoUrl: string | null;
  showPoweredBy: boolean;
  initialLang: ReturnType<typeof parseDemoLangParam>;
}) {
  const reqHeaders = await headers();
  const unavailableLang =
    input.initialLang ??
    resolveDemoLangFromAcceptLanguage(reqHeaders.get("accept-language")) ??
    DEFAULT_DEMO_LANGUAGE;
  const dict = getDemoDictionary(unavailableLang);
  const dir = getDemoDirection(unavailableLang);

  const isLight = input.theme === "light";
  const copy = getUnavailableCopy(input.reason, dict);
  const Icon =
    input.reason === "expired"
      ? Clock
      : input.reason === "limit_reached"
        ? VolumeX
        : ShieldAlert;

  return (
    <div
      className={
        isLight
          ? "fixed inset-0 z-30 flex flex-col items-center justify-between bg-gradient-to-b from-[#ffffff] to-[#f8fafc] px-4 pt-20 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-[#0f172a]"
          : "fixed inset-0 z-30 flex flex-col items-center justify-between bg-[#050507] px-4 pt-20 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-white"
      }
    >
      <DemoBrandHeader
        logoUrl={input.logoUrl}
        brandName={input.brandName}
        theme={input.theme}
        logoAltFallback={dict.logoAltFallback}
      />

      <div aria-hidden />

      <div
        dir={dir}
        className={
          isLight
            ? "w-full max-w-md rounded-3xl border border-slate-200 bg-white px-7 py-8 text-center shadow-lg"
            : "w-full max-w-md rounded-3xl border border-white/10 bg-zinc-950/90 px-7 py-8 text-center shadow-2xl"
        }
      >
        <div
          className="mx-auto grid size-12 place-items-center rounded-2xl border"
          style={{
            borderColor: `${input.accentColor}40`,
            backgroundColor: `${input.accentColor}15`,
            color: input.accentColor,
          }}
        >
          <Icon className="size-5" />
        </div>
        <h1
          className={
            isLight
              ? "mt-4 font-sans text-lg font-semibold tracking-normal text-slate-900"
              : "mt-4 font-sans text-lg font-semibold tracking-normal text-white"
          }
        >
          {copy.title}
        </h1>
        <p className={isLight ? "mt-2 text-sm leading-6 text-slate-600" : "mt-2 text-sm leading-6 text-zinc-400"}>
          {copy.subtitle}
        </p>
      </div>

      <div>
        {input.showPoweredBy ? <DemoPoweredBadge theme={input.theme} /> : null}
      </div>
    </div>
  );
}
