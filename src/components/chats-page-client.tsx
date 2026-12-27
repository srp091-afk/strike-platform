"use client";

import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";

import { ChatInbox } from "@/components/chat-inbox";
import { CreditsBanner } from "@/components/credits-banner";
import { PageFrame } from "@/components/page-frame";
import type { ChatAgentOption, ChatMessage, ChatThread } from "@/lib/chat-types";
import { useI18n } from "@/lib/i18n/locale-provider";
import { jsonFetcher, useClientReady } from "@/lib/swr";

type AgentsResponse = { agents: ChatAgentOption[] };
type InboxResponse = {
  conversations: ChatThread[];
  hasMore?: boolean;
  nextOffset?: number | null;
  messages: ChatMessage[];
  activeConversationId?: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function InboxSkeleton() {
  return (
    <div className="grid h-[36rem] gap-4 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-sm lg:h-[calc(100dvh-11.25rem)] lg:min-h-[32rem] lg:grid-cols-[20rem_minmax(0,1fr)]">
      <div className="grid gap-2 border-r border-zinc-800 p-3">
        <div className="h-10 animate-pulse rounded-xl bg-gray-100" />
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="h-16 animate-pulse rounded-xl bg-gray-100" />
        ))}
      </div>
      <div className="grid content-start gap-3 p-6">
        <div className="h-8 w-48 animate-pulse rounded-xl bg-gray-100" />
        <div className="h-24 w-2/3 animate-pulse rounded-xl bg-gray-100" />
        <div className="ml-auto h-16 w-1/2 animate-pulse rounded-xl bg-gray-100" />
      </div>
    </div>
  );
}

export function ChatsPageClient({
  creditsExhausted = false,
  creditsBanner,
}: {
  creditsExhausted?: boolean;
  creditsBanner?: ReactNode;
}) {
  const { t } = useI18n();
  const ready = useClientReady();
  const params = useSearchParams();
  const requestedChat = params.get("chat") || params.get("conversation");
  const requestedAgentParam = params.get("agentId") ?? "all";
  const validRequestedAgent =
    requestedAgentParam === "all" || UUID_RE.test(requestedAgentParam) ? requestedAgentParam : "all";

  const agentsQuery = useSWR<AgentsResponse>("/api/agents?view=chat", jsonFetcher, {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });

  const agents = ready ? (agentsQuery.data?.agents ?? []) : [];
  const agentsLoaded = Boolean(agentsQuery.data);
  const agentId =
    agentsLoaded && validRequestedAgent !== "all" && !agents.some((agent) => agent.id === validRequestedAgent)
      ? "all"
      : validRequestedAgent;

  const inboxKey = requestedChat
    ? `/api/chats?agentId=${encodeURIComponent(agentId)}&conversation=${encodeURIComponent(requestedChat)}`
    : `/api/chats?agentId=${encodeURIComponent(agentId)}&includeFirstMessages=1`;

  const inboxQuery = useSWR<InboxResponse>(inboxKey, jsonFetcher, {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });

  const hasInboxData = ready && Boolean(inboxQuery.data || inboxQuery.error);
  const threads = hasInboxData ? (inboxQuery.data?.conversations ?? []) : [];
  const chatBelongs = Boolean(requestedChat && threads.some((thread) => thread.id === requestedChat));
  const selectedId = chatBelongs ? requestedChat : requestedChat ? null : (threads[0]?.id ?? null);

  const messages = requestedChat
    ? selectedId && chatBelongs
      ? (inboxQuery.data?.messages ?? [])
      : []
    : selectedId && (!inboxQuery.data?.activeConversationId || inboxQuery.data.activeConversationId === selectedId)
      ? (inboxQuery.data?.messages ?? [])
      : [];

  const booting = !ready || (!hasInboxData && inboxQuery.isLoading);
  const loadError = inboxQuery.error?.message ?? agentsQuery.error?.message ?? null;

  return (
    <PageFrame
      eyebrow={t("chats.eyebrow")}
      title={t("chats.title")}
      description={t("chats.description")}
      compact
    >
      {creditsBanner ?? <CreditsBanner show={creditsExhausted} />}
      {booting ? (
        <InboxSkeleton />
      ) : (
        <ChatInbox
          agents={agents}
          initialAgentId={agentId}
          initialThreads={threads}
          initialHasMore={Boolean(inboxQuery.data?.hasMore)}
          initialNextOffset={inboxQuery.data?.nextOffset ?? null}
          initialMessages={messages}
          initialSelectedId={selectedId}
          loadError={loadError}
        />
      )}
    </PageFrame>
  );
}
