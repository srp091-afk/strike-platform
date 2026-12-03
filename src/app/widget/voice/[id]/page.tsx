import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";

import { VoiceWidgetClient } from "@/components/voice/voice-widget-client";
import { loadPublicVoiceAgent, toPublicWidgetConfig } from "@/lib/voice/pipeline";
import { isPlatformHost, matchesAllowedDomain, parseUrlHost, platformHosts } from "@/lib/voice/security";

export const metadata: Metadata = {
  title: "Голосовой ассистент",
  robots: { index: false, follow: false },
};

export default function VoiceWidgetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ embedOrigin?: string }>;
}) {
  return (
    <div className="h-dvh w-full overflow-hidden">
      <style>{"html,body{background:transparent!important}"}</style>
      <Suspense fallback={null}>
        <VoiceWidgetContent params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function VoiceWidgetContent({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ embedOrigin?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const agent = await loadPublicVoiceAgent(id);

  if (!agent || !agent.isActive || !agent.config.widget_enabled) {
    return (
      <div className="grid h-full place-items-center px-6 text-center">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-950/95 px-6 py-5 text-white shadow-xl">
          <p className="text-sm font-medium text-zinc-200">Голосовой виджет недоступен</p>
          <p className="mt-1 text-xs text-zinc-400">Проверьте ссылку или активность агента в кабинете STRIKE.</p>
        </div>
      </div>
    );
  }

  const headerList = await headers();
  const ownHosts = platformHosts(headerList.get("x-forwarded-host") ?? headerList.get("host"));
  const refererHost = parseUrlHost(headerList.get("referer"));
  const queryOriginHost = parseUrlHost(query.embedOrigin);
  const candidate = queryOriginHost ?? refererHost;

  if (
    candidate &&
    !isPlatformHost(candidate, ownHosts) &&
    !matchesAllowedDomain(candidate, agent.config.allowed_domains)
  ) {
    return (
      <div className="grid h-full place-items-center px-6 text-center">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-950/95 px-6 py-5 text-white shadow-xl">
          <p className="text-sm font-medium text-zinc-200">Домен не разрешён</p>
          <p className="mt-1 text-xs text-zinc-400">
            Добавьте этот домен в список разрешённых доменов в настройках голосового агента.
          </p>
        </div>
      </div>
    );
  }

  const initialEmbedOrigin =
    typeof query.embedOrigin === "string" && /^https?:\/\//i.test(query.embedOrigin)
      ? query.embedOrigin
      : null;

  return <VoiceWidgetClient config={toPublicWidgetConfig(agent)} initialEmbedOrigin={initialEmbedOrigin} />;
}
