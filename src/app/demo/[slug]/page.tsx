import { Clock, ShieldAlert, VolumeX } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { AgentDemoClient } from "@/components/demo/agent-demo-client";
import { DemoPoweredBadge } from "@/components/demo/demo-powered-badge";
import { evaluateDemoAvailability, loadVoiceAgentByDemoSlug, type DemoUnavailableReason } from "@/lib/voice/demo";

export const metadata: Metadata = {
  title: "Демо голосового ИИ-агента — STRIKE",
  description: "Интерактивная демонстрация голосового ИИ-агента на платформе STRIKE.",
  robots: { index: false, follow: false },
};

const UNAVAILABLE_COPY: Record<DemoUnavailableReason, { title: string; subtitle: string }> = {
  not_found: {
    title: "Демо-ссылка не найдена",
    subtitle: "Проверьте адрес или запросите актуальную ссылку у владельца агента.",
  },
  disabled: {
    title: "Публичное демо отключено",
    subtitle: "Владелец временно закрыл доступ к этой демонстрационной странице.",
  },
  expired: {
    title: "Срок действия демо-ссылки истёк",
    subtitle: "Обратитесь к представителю компании или менеджеру STRIKE, чтобы получить новую ссылку.",
  },
  limit_reached: {
    title: "Лимит времени этого демо исчерпан",
    subtitle: "Отведённый лимит демонстрационных минут для этой ссылки завершён.",
  },
};

export default function AgentDemoSlugPage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<div className="fixed inset-0 bg-[#050507]" />}>
      <AgentDemoSlugContent params={params} />
    </Suspense>
  );
}

async function AgentDemoSlugContent({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug } = await params;

  const agent = await loadVoiceAgentByDemoSlug(slug);
  const availability = await evaluateDemoAvailability(agent);

  if (availability.ok) {
    return <AgentDemoClient demo={availability.publicDemo} />;
  }

  const isLight = availability.theme === "light";
  const copy = UNAVAILABLE_COPY[availability.reason];
  const Icon =
    availability.reason === "expired"
      ? Clock
      : availability.reason === "limit_reached"
        ? VolumeX
        : ShieldAlert;

  return (
    <div
      className={
        isLight
          ? "fixed inset-0 z-30 flex flex-col items-center justify-between bg-gradient-to-b from-[#ffffff] to-[#f8fafc] px-4 py-10 text-[#0f172a]"
          : "fixed inset-0 z-30 flex flex-col items-center justify-between bg-[#050507] px-4 py-10 text-white"
      }
    >
      <div className="flex min-h-10 items-center justify-center">
        {availability.logoUrl || availability.brandName ? (
          <div className="flex items-center gap-3">
            {availability.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={availability.logoUrl}
                alt={availability.brandName || "Логотип"}
                className="max-h-9 w-auto max-w-[140px] rounded-md object-contain"
              />
            ) : null}
            {availability.brandName ? (
              <span className="text-base font-semibold tracking-tight">{availability.brandName}</span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div
        className={
          isLight
            ? "w-full max-w-md rounded-3xl border border-slate-200 bg-white px-7 py-8 text-center shadow-lg"
            : "w-full max-w-md rounded-3xl border border-white/10 bg-zinc-950/90 px-7 py-8 text-center shadow-2xl"
        }
      >
        <div
          className="mx-auto grid size-12 place-items-center rounded-2xl border"
          style={{
            borderColor: `${availability.accentColor}40`,
            backgroundColor: `${availability.accentColor}15`,
            color: availability.accentColor,
          }}
        >
          <Icon className="size-5" />
        </div>
        <h1 className={isLight ? "mt-4 text-lg font-semibold text-slate-900" : "mt-4 text-lg font-semibold text-white"}>
          {copy.title}
        </h1>
        <p className={isLight ? "mt-2 text-sm leading-6 text-slate-600" : "mt-2 text-sm leading-6 text-zinc-400"}>
          {copy.subtitle}
        </p>
      </div>

      <div>
        {availability.showPoweredBy ? (
          <DemoPoweredBadge theme={availability.theme} accentColor={availability.accentColor} />
        ) : null}
      </div>
    </div>
  );
}
