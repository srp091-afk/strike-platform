"use client";

import type { ReactNode } from "react";
import useSWR from "swr";

import { AgentManager } from "@/components/agent-manager";
import { CreditsBanner } from "@/components/credits-banner";
import type { AgentRecord } from "@/lib/agent-models";
import type { AgentTier } from "@/lib/config/pricing";
import { jsonFetcher, useClientReady } from "@/lib/swr";

type AgentsResponse = {
  agents: AgentRecord[];
  greenDefaults: { instanceId: string; apiToken: string };
  whatsappProvider?: "evolution" | "green";
  agentAccess?: {
    isAdmin: boolean;
    tier?: AgentTier;
    maxAgents: number | null;
    allowVoiceAgents?: boolean;
    allowWhiteLabel?: boolean;
    maxKnowledgeFiles?: number | null;
    maxWebPages?: number;
  };
};

function ManagerSkeleton() {
  return (
    <div className="grid gap-3.5">
      {Array.from({ length: 3 }, (_, index) => (
        <div key={index} className="h-32 animate-pulse rounded-2xl border border-neutral-200/80 bg-neutral-100/80" />
      ))}
    </div>
  );
}

export function AgentsPageClient({
  initialAgentId,
  initialConnectChannel,
  creditsExhausted = false,
  creditsBanner,
}: {
  initialAgentId?: string;
  initialConnectChannel?: "whatsapp" | "telegram" | "widget";
  creditsExhausted?: boolean;
  creditsBanner?: ReactNode;
} = {}) {
  const ready = useClientReady();
  const { data, error, isLoading, mutate } = useSWR<AgentsResponse>("/api/agents", jsonFetcher, {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });

  return (
    <div className="mx-auto w-full max-w-7xl px-6 py-10">
      <header className="max-w-2xl">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-500">Настройка</p>
        <h1 className="mt-1 font-sans text-[26px] font-semibold tracking-[-0.015em] leading-snug text-neutral-900">
          Агенты
        </h1>
        <p className="mt-1.5 text-sm leading-6 text-neutral-500">
          Создавайте и настраивайте текстовых и голосовых ИИ-агентов для продаж, квалификации и поддержки.
        </p>
      </header>
      <div className="mt-8">
        {creditsBanner ?? <CreditsBanner show={creditsExhausted} />}
        {!ready ? null : isLoading && !data ? (
          <ManagerSkeleton />
        ) : (
          <AgentManager
            agents={data?.agents ?? []}
            initialEditingId={initialAgentId}
            initialConnectChannel={initialConnectChannel}
            greenDefaults={data?.greenDefaults ?? { instanceId: "", apiToken: "" }}
            evolutionWhatsApp={data?.whatsappProvider === "evolution"}
            agentAccess={data?.agentAccess}
            loadError={error ? error.message : null}
            onSaved={() => {
              void mutate();
            }}
          />
        )}
      </div>
    </div>
  );
}
