"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Download, MessagesSquare, Trash } from "lucide-react";

import { deleteChat, replyToChat, setChatBotActive } from "@/app/chats/actions";
import { ChannelIcon } from "@/components/channel-icons";
import { useHideSupportWidget } from "@/components/support/use-hide-support-widget";
import {
  ChatMessageList,
  ChatReplyComposer,
  ChatThreadRow,
  ProviderMark,
} from "@/components/chat-inbox-parts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { activeAccountHeader } from "@/lib/active-account";
import type { ChatAgentOption, ChatMessage, ChatThread } from "@/lib/chat-types";
import {
  DEFAULT_CONVERSATIONS_LIMIT,
  describeChatBotStatus,
  mergeConversationPages,
} from "@/lib/chats-core";
import { generateChatHtml } from "@/lib/export-chat";
import { useI18n } from "@/lib/i18n/locale-provider";
import { channelLabel } from "@/lib/integration-catalog";
import { cn } from "@/lib/utils";

const SEARCH_DEBOUNCE_MS = 280;

export function ChatInbox({
  agents,
  initialAgentId,
  initialThreads,
  initialHasMore = false,
  initialNextOffset = null,
  initialMessages,
  initialSelectedId,
  loadError,
}: {
  agents: ChatAgentOption[];
  initialAgentId: string;
  initialThreads: ChatThread[];
  initialHasMore?: boolean;
  initialNextOffset?: number | null;
  initialMessages: ChatMessage[];
  initialSelectedId: string | null;
  loadError: string | null;
}) {
  const { locale, t } = useI18n();
  const [agentId, setAgentId] = useState(initialAgentId);
  const [threads, setThreads] = useState(initialThreads);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [nextOffset, setNextOffset] = useState<number | null>(initialNextOffset);
  const [loadingMore, setLoadingMore] = useState(false);
  const [messages, setMessages] = useState(initialMessages);
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  const [pinnedSelected, setPinnedSelected] = useState<ChatThread | null>(
    () => initialThreads.find((thread) => thread.id === initialSelectedId) ?? null,
  );
  const [error, setError] = useState(loadError);
  const [savingBotIds, setSavingBotIds] = useState<ReadonlySet<string>>(() => new Set());
  const [deleting, setDeleting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [sending, setSending] = useState(false);

  const removedRef = useRef(new Set<string>());
  /** Optimistic botActive overrides that polls must not clobber until the server catches up. */
  const botOverrideRef = useRef<Map<string, boolean>>(new Map());
  const toggleSeqByIdRef = useRef<Map<string, number>>(new Map());
  const agentIdRef = useRef(agentId);
  const selectedIdRef = useRef(selectedId);
  const threadsRef = useRef(threads);
  const debouncedQueryRef = useRef(debouncedQuery);
  const hasMoreRef = useRef(hasMore);
  const nextOffsetRef = useRef(nextOffset);
  const loadingMoreRef = useRef(loadingMore);
  const loadedExtraPagesRef = useRef(false);
  const searchInitializedRef = useRef(false);
  const lastServerCreatedAtRef = useRef<string | null>(
    initialMessages[initialMessages.length - 1]?.createdAt ?? null,
  );
  const pollInFlightRef = useRef(false);
  const pollAbortRef = useRef<AbortController | null>(null);
  const threadAbortRef = useRef<AbortController | null>(null);
  const agentAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const threadSeqRef = useRef(0);
  const agentSeqRef = useRef(0);
  const listSeqRef = useRef(0);
  const listContainerRef = useRef<HTMLUListElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLLIElement | null>(null);

  const selected = useMemo(() => {
    if (!selectedId) return null;
    return threads.find((thread) => thread.id === selectedId) ?? (pinnedSelected?.id === selectedId ? pinnedSelected : null);
  }, [threads, selectedId, pinnedSelected]);
  useHideSupportWidget(Boolean(selected));

  const botStatus = useMemo(
    () => (selected ? describeChatBotStatus(selected.botActive, selected.pausedReason, locale) : null),
    [selected, locale],
  );
  const isSelectedBotSaving = Boolean(selected && savingBotIds.has(selected.id));

  useEffect(() => {
    agentIdRef.current = agentId;
  }, [agentId]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    threadsRef.current = threads;
  }, [threads]);

  useEffect(() => {
    debouncedQueryRef.current = debouncedQuery;
  }, [debouncedQuery]);

  useEffect(() => {
    hasMoreRef.current = hasMore;
  }, [hasMore]);

  useEffect(() => {
    nextOffsetRef.current = nextOffset;
  }, [nextOffset]);

  useEffect(() => {
    loadingMoreRef.current = loadingMore;
  }, [loadingMore]);

  useEffect(() => {
    if (initialSelectedId) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.get("chat")) return;
    url.searchParams.delete("chat");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, [initialSelectedId]);

  useEffect(() => {
    return () => {
      pollAbortRef.current?.abort();
      threadAbortRef.current?.abort();
      agentAbortRef.current?.abort();
      searchAbortRef.current?.abort();
      loadMoreAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!initialSelectedId || initialMessages.length > 0) return;
    const initialThread = initialThreads.find((thread) => thread.id === initialSelectedId);
    if (!initialThread?.lastMessageAt) return;

    const seq = ++threadSeqRef.current;
    const controller = new AbortController();
    threadAbortRef.current = controller;

    void fetchThreadMessages(initialSelectedId, { signal: controller.signal })
      .then((payload) => {
        if (controller.signal.aborted || seq !== threadSeqRef.current) return;
        setMessages(payload.messages);
        lastServerCreatedAtRef.current = payload.messages[payload.messages.length - 1]?.createdAt ?? null;
        setError(null);
      })
      .catch((failure) => {
        if (controller.signal.aborted || isAbortError(failure)) return;
        setError(failure instanceof Error ? failure.message : t("chats.errLoadDialog"));
      })
      .finally(() => {
        if (threadAbortRef.current === controller) threadAbortRef.current = null;
      });
    // Only on initial mount if initialSelectedId has no preloaded messages yet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  function withBotOverrides(list: ChatThread[]) {
    const overrides = botOverrideRef.current;
    if (overrides.size === 0) return list;
    return list.map((thread) => {
      const override = overrides.get(thread.id);
      if (override === undefined) return thread;
      if (thread.botActive === override) {
        overrides.delete(thread.id);
        return thread;
      }
      return {
        ...thread,
        botActive: override,
        pausedReason: override ? null : thread.pausedReason,
      };
    });
  }

  function applyInbox(payload: InboxPayload, conversationId: string | null) {
    const incomingThreads = payload.conversations
      ? withBotOverrides(payload.conversations.filter((thread) => !removedRef.current.has(thread.id)))
      : null;

    let mergedThreads: ChatThread[] | null = null;
    if (incomingThreads) {
      const keepTail = loadedExtraPagesRef.current;
      mergedThreads = mergeConversationPages(threadsRef.current, incomingThreads, "poll", keepTail);
      threadsRef.current = mergedThreads;
      setThreads(mergedThreads);
      const freshSelected = selectedIdRef.current
        ? mergedThreads.find((thread) => thread.id === selectedIdRef.current) ?? null
        : null;
      if (freshSelected) setPinnedSelected(freshSelected);
      if (!keepTail) {
        const nextMore = Boolean(payload.hasMore);
        const nextOff = payload.nextOffset ?? null;
        hasMoreRef.current = nextMore;
        nextOffsetRef.current = nextOff;
        setHasMore(nextMore);
        setNextOffset(nextOff);
      }
    }

    const visibleInIncoming =
      conversationId && incomingThreads
        ? incomingThreads.some((thread) => thread.id === conversationId)
        : Boolean(conversationId);
    const visible =
      Boolean(debouncedQueryRef.current) ||
      visibleInIncoming ||
      Boolean(conversationId && mergedThreads?.some((thread) => thread.id === conversationId));

    if (conversationId && !visible && !loadedExtraPagesRef.current) {
      selectedIdRef.current = null;
      lastServerCreatedAtRef.current = null;
      setSelectedId(null);
      setPinnedSelected(null);
      setMessages([]);
      writeChatUrl(agentIdRef.current, null);
      return;
    }

    if (conversationId && payload.messages) {
      const incoming = payload.messages;
      if (payload.incremental) {
        if (incoming.length > 0) {
          lastServerCreatedAtRef.current = incoming[incoming.length - 1]?.createdAt ?? lastServerCreatedAtRef.current;
          setMessages((current) => mergeMessages(current, incoming));
        }
      } else {
        lastServerCreatedAtRef.current = incoming[incoming.length - 1]?.createdAt ?? null;
        setMessages(incoming);
      }
    }
  }

  useEffect(() => {
    if (!searchInitializedRef.current) {
      searchInitializedRef.current = true;
      if (debouncedQuery === "") return;
    }

    pollAbortRef.current?.abort();
    searchAbortRef.current?.abort();
    loadMoreAbortRef.current?.abort();

    const seq = ++listSeqRef.current;
    const reqAgentSeq = agentSeqRef.current;
    const controller = new AbortController();
    searchAbortRef.current = controller;

    loadedExtraPagesRef.current = false;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setSearching(true);

    void fetchInbox(agentIdRef.current, null, {
      query: debouncedQuery,
      limit: DEFAULT_CONVERSATIONS_LIMIT,
      offset: 0,
      signal: controller.signal,
    })
      .then((payload) => {
        if (controller.signal.aborted || seq !== listSeqRef.current || reqAgentSeq !== agentSeqRef.current) return;
        const nextThreads = withBotOverrides(
          (payload.conversations ?? []).filter((thread) => !removedRef.current.has(thread.id)),
        );
        const nextMore = Boolean(payload.hasMore);
        const nextOff = payload.nextOffset ?? null;
        hasMoreRef.current = nextMore;
        nextOffsetRef.current = nextOff;
        setThreads(nextThreads);
        const freshSelected = selectedIdRef.current
          ? nextThreads.find((thread) => thread.id === selectedIdRef.current) ?? null
          : null;
        if (freshSelected) setPinnedSelected(freshSelected);
        setHasMore(nextMore);
        setNextOffset(nextOff);
        setError(null);
      })
      .catch((failure) => {
        if (controller.signal.aborted || isAbortError(failure)) return;
        setError(failure instanceof Error ? failure.message : t("chats.errSearch"));
      })
      .finally(() => {
        if (searchAbortRef.current === controller) {
          searchAbortRef.current = null;
          setSearching(false);
        }
      });
  }, [debouncedQuery, t]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMoreRef.current || nextOffsetRef.current === null) return;

    loadMoreAbortRef.current?.abort();
    const seq = listSeqRef.current;
    const reqAgentSeq = agentSeqRef.current;
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;

    loadingMoreRef.current = true;
    setLoadingMore(true);

    try {
      const payload = await fetchInbox(agentIdRef.current, null, {
        query: debouncedQueryRef.current,
        limit: DEFAULT_CONVERSATIONS_LIMIT,
        offset: nextOffsetRef.current,
        signal: controller.signal,
      });
      if (controller.signal.aborted || seq !== listSeqRef.current || reqAgentSeq !== agentSeqRef.current) return;

      const incoming = withBotOverrides(
        (payload.conversations ?? []).filter((thread) => !removedRef.current.has(thread.id)),
      );
      loadedExtraPagesRef.current = true;
      const nextMore = Boolean(payload.hasMore);
      const nextOff = payload.nextOffset ?? null;
      hasMoreRef.current = nextMore;
      nextOffsetRef.current = nextOff;
      setThreads((current) => mergeConversationPages(current, incoming, "append"));
      setHasMore(nextMore);
      setNextOffset(nextOff);
      setError(null);
    } catch (failure) {
      if (controller.signal.aborted || isAbortError(failure)) return;
      setError(failure instanceof Error ? failure.message : t("chats.errLoadMore"));
    } finally {
      if (loadMoreAbortRef.current === controller) {
        loadMoreAbortRef.current = null;
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [t]);

  useEffect(() => {
    if (!hasMore || loadingMore || searching) return;
    const sentinel = loadMoreSentinelRef.current;
    const root = listContainerRef.current;
    if (!sentinel || !root || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMore();
        }
      },
      { root, rootMargin: "120px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, searching, loadMore]);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      if (pollInFlightRef.current || document.visibilityState !== "visible") return;
      pollInFlightRef.current = true;
      const controller = new AbortController();
      pollAbortRef.current = controller;

      const reqAgentId = agentIdRef.current;
      const reqSelectedId = selectedIdRef.current;
      const reqAgentSeq = agentSeqRef.current;
      const reqThreadSeq = threadSeqRef.current;
      const reqListSeq = listSeqRef.current;
      const messagesAfter = reqSelectedId ? lastServerCreatedAtRef.current : null;

      try {
        const payload = await fetchInbox(reqAgentId, reqSelectedId, {
          query: debouncedQueryRef.current,
          limit: DEFAULT_CONVERSATIONS_LIMIT,
          offset: 0,
          messagesAfter,
          signal: controller.signal,
        });
        if (
          cancelled ||
          controller.signal.aborted ||
          reqAgentSeq !== agentSeqRef.current ||
          reqThreadSeq !== threadSeqRef.current ||
          reqListSeq !== listSeqRef.current
        ) {
          return;
        }
        applyInbox(payload, reqSelectedId);
        setError(null);
      } catch (failure) {
        if (cancelled || controller.signal.aborted || isAbortError(failure)) return;
        setError(failure instanceof Error ? failure.message : t("chats.errRefresh"));
      } finally {
        if (pollAbortRef.current === controller) pollAbortRef.current = null;
        pollInFlightRef.current = false;
      }
    }

    const timer = window.setInterval(() => {
      void refresh();
    }, 4000);

    function onVisibilityChange() {
      if (document.visibilityState === "visible") void refresh();
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      pollAbortRef.current?.abort();
      pollAbortRef.current = null;
      pollInFlightRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectAgent = useCallback(
    async (nextAgentId: string) => {
      if (nextAgentId === agentIdRef.current) return;

      pollAbortRef.current?.abort();
      threadAbortRef.current?.abort();
      agentAbortRef.current?.abort();
      searchAbortRef.current?.abort();
      loadMoreAbortRef.current?.abort();

      const seq = ++agentSeqRef.current;
      threadSeqRef.current += 1;
      listSeqRef.current += 1;

      const controller = new AbortController();
      agentAbortRef.current = controller;

      const current =
        threads.find((thread) => thread.id === selectedIdRef.current) ??
        (pinnedSelected?.id === selectedIdRef.current ? pinnedSelected : null);
      const keep = Boolean(current && (nextAgentId === "all" || current.agentId === nextAgentId));
      const nextSelected = keep ? selectedIdRef.current : null;

      agentIdRef.current = nextAgentId;
      selectedIdRef.current = nextSelected;
      loadedExtraPagesRef.current = false;
      loadingMoreRef.current = false;
      setLoadingMore(false);
      setAgentId(nextAgentId);

      if (!keep) {
        lastServerCreatedAtRef.current = null;
        setSelectedId(null);
        setPinnedSelected(null);
        setMessages([]);
      }
      writeChatUrl(nextAgentId, nextSelected);

      try {
        const payload = await fetchInbox(nextAgentId, nextSelected, {
          query: debouncedQueryRef.current,
          limit: DEFAULT_CONVERSATIONS_LIMIT,
          offset: 0,
          signal: controller.signal,
        });
        if (controller.signal.aborted || seq !== agentSeqRef.current) return;

        const nextThreads = withBotOverrides(
          (payload.conversations ?? []).filter((thread) => !removedRef.current.has(thread.id)),
        );
        const nextMore = Boolean(payload.hasMore);
        const nextOff = payload.nextOffset ?? null;
        hasMoreRef.current = nextMore;
        nextOffsetRef.current = nextOff;
        setThreads(nextThreads);
        if (nextSelected) {
          const freshSelected = nextThreads.find((thread) => thread.id === nextSelected) ?? null;
          if (freshSelected) setPinnedSelected(freshSelected);
        }
        setHasMore(nextMore);
        setNextOffset(nextOff);

        if (nextSelected && (nextThreads.some((thread) => thread.id === nextSelected) || debouncedQueryRef.current)) {
          const nextMessages = payload.messages ?? [];
          lastServerCreatedAtRef.current = nextMessages[nextMessages.length - 1]?.createdAt ?? null;
          setMessages(nextMessages);
        } else if (nextSelected) {
          selectedIdRef.current = null;
          lastServerCreatedAtRef.current = null;
          setSelectedId(null);
          setPinnedSelected(null);
          setMessages([]);
          writeChatUrl(nextAgentId, null);
        }
        setError(null);
      } catch (failure) {
        if (controller.signal.aborted || isAbortError(failure)) return;
        setError(failure instanceof Error ? failure.message : t("chats.errLoadDialog"));
      } finally {
        if (agentAbortRef.current === controller) agentAbortRef.current = null;
      }
    },
    [threads, pinnedSelected, t],
  );

  const openThread = useCallback(
    async (id: string) => {
      pollAbortRef.current?.abort();
      threadAbortRef.current?.abort();
      const seq = ++threadSeqRef.current;
      const controller = new AbortController();
      threadAbortRef.current = controller;

      selectedIdRef.current = id;
      lastServerCreatedAtRef.current = null;
      setSelectedId(id);
      const found = threads.find((thread) => thread.id === id) ?? null;
      if (found) setPinnedSelected(found);
      setMessages([]);
      writeChatUrl(agentIdRef.current, id);

      try {
        const payload = await fetchThreadMessages(id, { signal: controller.signal });
        if (controller.signal.aborted || seq !== threadSeqRef.current) return;
        lastServerCreatedAtRef.current = payload.messages[payload.messages.length - 1]?.createdAt ?? null;
        setMessages(payload.messages);
        setError(null);
      } catch (failure) {
        if (controller.signal.aborted || isAbortError(failure)) return;
        setError(failure instanceof Error ? failure.message : t("chats.errOpenDialog"));
      } finally {
        if (threadAbortRef.current === controller) threadAbortRef.current = null;
      }
    },
    [threads, t],
  );

  async function toggleBot(active: boolean) {
    if (!selected || deleting) return;
    const conversationId = selected.id;
    const previous = selected.botActive;
    const previousReason = selected.pausedReason ?? null;
    if (previous === active) return;

    const seq = (toggleSeqByIdRef.current.get(conversationId) ?? 0) + 1;
    toggleSeqByIdRef.current.set(conversationId, seq);
    botOverrideRef.current.set(conversationId, active);
    const optimisticPatch = {
      botActive: active,
      pausedReason: active ? null : previousReason,
    };
    setThreads((current) => applyBotStateToList(current, conversationId, optimisticPatch));
    setPinnedSelected((current) => (current?.id === conversationId ? { ...current, ...optimisticPatch } : current));
    setSavingBotIds((current) => {
      const next = new Set(current);
      next.add(conversationId);
      return next;
    });
    setError(null);

    try {
      const result = await setChatBotActive(conversationId, active);
      if (toggleSeqByIdRef.current.get(conversationId) !== seq) return;
      if (!result.ok) {
        botOverrideRef.current.delete(conversationId);
        const rollbackPatch = { botActive: previous, pausedReason: previousReason };
        setThreads((current) => applyBotStateToList(current, conversationId, rollbackPatch));
        setPinnedSelected((current) => (current?.id === conversationId ? { ...current, ...rollbackPatch } : current));
        setError(result.error);
      }
    } catch (failure) {
      if (toggleSeqByIdRef.current.get(conversationId) !== seq) return;
      botOverrideRef.current.delete(conversationId);
      const rollbackPatch = { botActive: previous, pausedReason: previousReason };
      setThreads((current) => applyBotStateToList(current, conversationId, rollbackPatch));
      setPinnedSelected((current) => (current?.id === conversationId ? { ...current, ...rollbackPatch } : current));
      setError(failure instanceof Error ? failure.message : t("chats.errToggleBot"));
    } finally {
      if (toggleSeqByIdRef.current.get(conversationId) === seq) {
        setSavingBotIds((current) => {
          if (!current.has(conversationId)) return current;
          const next = new Set(current);
          next.delete(conversationId);
          return next;
        });
      }
    }
  }

  const handleSendReply = useCallback(
    async (conversationId: string, text: string): Promise<boolean> => {
      if (deleting) return false;
      setSending(true);
      setError(null);
      try {
        const result = await replyToChat(conversationId, text);
        if (!result.ok) {
          setError(result.error);
          return false;
        }
        setMessages((current) => [
          ...current,
          { id: result.messageId, role: "assistant", content: text, createdAt: new Date().toISOString() },
        ]);
        botOverrideRef.current.set(conversationId, false);
        const replyPatch = { botActive: false, pausedReason: null, preview: text };
        setThreads((current) => applyBotStateToList(current, conversationId, replyPatch));
        setPinnedSelected((current) =>
          current?.id === conversationId ? { ...current, ...replyPatch } : current,
        );
        return true;
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : t("chats.errSendReply"));
        return false;
      } finally {
        setSending(false);
      }
    },
    [deleting, t],
  );

  function exportSelectedChat() {
    if (!selected) return;
    const agent = agents.find((item) => item.id === selected.agentId) ?? null;
    const html = generateChatHtml(selected, messages, agent, {
      locale,
      origin: window.location.origin,
    });
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `dialog_${selected.id}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function removeSelected() {
    if (!selected || deleting) return;
    const id = selected.id;
    setDeleting(true);
    const result = await deleteChat(id);
    setDeleting(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }

    removedRef.current.add(id);
    selectedIdRef.current = null;
    lastServerCreatedAtRef.current = null;
    threadSeqRef.current += 1;
    setThreads((current) => current.filter((thread) => thread.id !== id));
    setPinnedSelected(null);
    setMessages([]);
    setSelectedId(null);
    setConfirmOpen(false);
    writeChatUrl(agentId, null);
  }

  return (
    <div>
      {error ? (
        <p className="mb-4 rounded-xl border border-red-900/60 bg-red-950/50 px-4 py-3 text-sm text-red-200">{error}</p>
      ) : null}

      <div className="grid overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-sm lg:h-[calc(100dvh-11.25rem)] lg:min-h-[32rem] lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <aside className="flex min-h-80 min-w-0 flex-col overflow-hidden border-b border-zinc-800 lg:h-full lg:min-h-0 lg:border-r lg:border-b-0">
          <AgentFilter agents={agents} value={agentId} onChange={(next) => void selectAgent(next)} />
          <div className="shrink-0 px-4 pt-3">
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("chats.searchPlaceholder")}
              aria-label={t("chats.searchAria")}
            />
          </div>
          <p className="shrink-0 px-5 py-3 text-[10px] font-semibold uppercase tracking-widest text-zinc-400">
            {searching ? t("chats.searching") : t("chats.inbox")}
          </p>
          {threads.length === 0 ? (
            <p className="px-5 pb-6 text-sm leading-6 text-zinc-400">
              {debouncedQuery ? t("chats.emptySearch") : t("chats.emptyList")}
            </p>
          ) : (
            <ul ref={listContainerRef} className="min-h-0 flex-1 overflow-y-auto">
              {threads.map((thread) => (
                <ChatThreadRow
                  key={thread.id}
                  thread={thread}
                  active={thread.id === selected?.id}
                  onOpen={openThread}
                />
              ))}
              {hasMore ? (
                <li ref={loadMoreSentinelRef} className="px-4 py-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void loadMore()}
                    disabled={loadingMore || searching}
                    className="w-full"
                  >
                    {loadingMore ? t("chats.loadingMore") : t("chats.loadMore")}
                  </Button>
                </li>
              ) : null}
            </ul>
          )}
        </aside>

        <section className="flex min-h-[28rem] min-w-0 flex-col overflow-hidden lg:h-full lg:min-h-0">
          {selected && botStatus ? (
            <>
              <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-5 py-4">
                <div className="flex min-w-0 items-center gap-3">
                  <ProviderMark provider={selected.provider} />
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-semibold">{selected.title}</h2>
                    <p className="truncate text-xs text-zinc-400">
                      {channelLabel(selected.provider)}
                      {selected.provider === "widget" && selected.operatorName ? ` · ${t("chats.operatorPrefix", { name: selected.operatorName })}` : ""}
                      {selected.handle && selected.handle !== selected.title ? ` · ${selected.handle}` : ""}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <label
                    className={cn(
                      "flex items-center gap-3 text-sm transition-colors",
                      botStatus.tone === "active"
                        ? "text-zinc-300"
                        : botStatus.tone === "paused"
                          ? "text-amber-300"
                          : "text-zinc-400",
                    )}
                  >
                    <span key={botStatus.tone}>{botStatus.label}</span>
                    <Switch
                      checked={selected.botActive}
                      disabled={deleting}
                      onCheckedChange={(checked) => void toggleBot(checked)}
                      aria-busy={isSelectedBotSaving}
                      aria-label={botStatus.ariaLabel}
                      className={cn(isSelectedBotSaving && "opacity-70")}
                    />
                  </label>
                  <Button type="button" variant="outline" size="sm" onClick={exportSelectedChat} disabled={deleting}>
                    <Download className="size-4" strokeWidth={2} />
                    {t("chats.export")}
                  </Button>
                  <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
                    <AlertDialogTrigger asChild>
                      <Button type="button" variant="ghost" className="text-red-500" aria-label={t("chats.deleteAria")}>
                        <Trash className="size-4" strokeWidth={2} />
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>{t("chats.deleteTitle")}</AlertDialogTitle>
                        <AlertDialogDescription>
                          {t("chats.deleteDescription")}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel disabled={deleting}>{t("common.cancel")}</AlertDialogCancel>
                        <AlertDialogAction disabled={deleting} onClick={(event) => {
                          event.preventDefault();
                          void removeSelected();
                        }}>
                          {deleting ? t("common.deleting") : t("common.delete")}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </header>
              {!selected.botActive ? (
                selected.pausedReason === "bot_detected" ? (
                  <p className="shrink-0 border-b border-amber-500/30 bg-amber-950/35 px-5 py-2 text-xs text-amber-200">
                    {t("chats.pausedBotDetectedBanner")}
                  </p>
                ) : (
                  <p className="shrink-0 border-b border-zinc-800 bg-zinc-900 px-5 py-2 text-xs text-zinc-300">
                    {t("chats.pausedManualBanner")}
                  </p>
                )
              ) : null}
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-black/40 px-5 py-5">
                <ChatMessageList
                  messages={messages}
                  provider={selected.provider}
                  operatorName={selected.operatorName}
                  contactTitle={selected.title}
                />
              </div>
              {selected.provider !== "widget" && selected.provider !== "unknown" ? (
                <ChatReplyComposer
                  key={selected.id}
                  conversationId={selected.id}
                  disabled={deleting}
                  sending={sending}
                  onSend={handleSendReply}
                />
              ) : null}
            </>
          ) : (
            <div className="grid flex-1 place-items-center px-6 text-center">
              <div>
                <MessagesSquare className="mx-auto size-6 text-zinc-600" strokeWidth={1.75} />
                <p className="mt-3 text-sm text-zinc-400">{t("chats.selectPrompt")}</p>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function AgentFilter({
  agents,
  value,
  onChange,
}: {
  agents: ChatAgentOption[];
  value: string;
  onChange: (agentId: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = agents.find((agent) => agent.id === value) ?? null;

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function choose(next: string) {
    setOpen(false);
    onChange(next);
  }

  return (
    <div className="shrink-0 border-b border-zinc-800 px-4 py-3">
      <span id="chat-agent-filter-label" className="mb-2 block text-[10px] font-semibold uppercase tracking-widest text-zinc-400">
        {t("chats.agentFilter")}
      </span>
      <div ref={rootRef} className="relative">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="flex w-full items-center gap-2 rounded-xl border border-zinc-800 bg-black px-3 py-2.5 text-left text-sm text-white outline-none transition-colors hover:border-zinc-600 focus:border-white"
        >
          <span className="min-w-0 flex-1">
            {selected ? <AgentOptionLabel agent={selected} /> : <span className="font-medium">{t("chats.allAgents")}</span>}
          </span>
          <ChevronDown className={cn("size-4 shrink-0 text-zinc-400 transition-transform", open && "rotate-180")} />
        </button>
        {open ? (
          <ul
            role="listbox"
            aria-labelledby="chat-agent-filter-label"
            className="absolute top-full right-0 left-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 py-1"
          >
            <li>
              <FilterOption selected={value === "all"} onClick={() => choose("all")}>
                {t("chats.allAgents")}
              </FilterOption>
            </li>
            {agents.map((agent) => (
              <li key={agent.id}>
                <FilterOption selected={value === agent.id} onClick={() => choose(agent.id)}>
                  <AgentOptionLabel agent={agent} />
                </FilterOption>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

function FilterOption({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={cn(
        "flex w-full px-3 py-2.5 text-left text-sm text-zinc-200",
        selected ? "bg-white/10 font-medium text-white" : "hover:bg-white/5",
      )}
    >
      {children}
    </button>
  );
}

function AgentOptionLabel({ agent }: { agent: ChatAgentOption }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="truncate font-medium">{agent.name}</span>
      {agent.channels.length > 0 ? (
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {agent.channels.map((channel) => (
            <span key={channel.provider} className="inline-flex max-w-28 items-center gap-1 text-[11px] text-zinc-400">
              <ChannelIcon provider={channel.provider} className="size-3.5 shrink-0" />
              {channel.label ? <span className="truncate">{channel.label}</span> : null}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  );
}

type InboxPayload = {
  conversations?: ChatThread[];
  hasMore?: boolean;
  nextOffset?: number | null;
  messages?: ChatMessage[];
  activeConversationId?: string | null;
  incremental?: boolean;
  error?: string;
};

type MessagesPayload = {
  messages?: ChatMessage[];
  incremental?: boolean;
  error?: string;
};

async function fetchInbox(
  agentId: string,
  conversationId: string | null,
  options?: {
    query?: string;
    limit?: number;
    offset?: number;
    messagesAfter?: string | null;
    signal?: AbortSignal;
  },
) {
  const params = new URLSearchParams({ agentId });
  if (options?.limit) params.set("limit", String(options.limit));
  if (typeof options?.offset === "number" && options.offset > 0) params.set("offset", String(options.offset));
  if (options?.query) params.set("q", options.query);
  if (conversationId) {
    params.set("conversation", conversationId);
    if (options?.messagesAfter) params.set("messagesAfter", options.messagesAfter);
  }
  const accountId = activeAccountHeader();
  const response = await fetch(`/api/chats?${params}`, {
    cache: "no-store",
    credentials: "same-origin",
    headers: accountId ? { "x-account-id": accountId } : undefined,
    signal: options?.signal,
  });
  const payload = (await response.json()) as InboxPayload;
  if (!response.ok) throw new Error(payload.error || "Не удалось загрузить чаты.");
  return payload;
}

async function fetchThreadMessages(
  conversationId: string,
  options?: { after?: string | null; signal?: AbortSignal },
) {
  const params = new URLSearchParams();
  if (options?.after) params.set("after", options.after);
  const queryString = params.toString();
  const url = `/api/chats/${encodeURIComponent(conversationId)}/messages${queryString ? `?${queryString}` : ""}`;
  const accountId = activeAccountHeader();
  const response = await fetch(url, {
    cache: "no-store",
    credentials: "same-origin",
    headers: accountId ? { "x-account-id": accountId } : undefined,
    signal: options?.signal,
  });
  const payload = (await response.json()) as MessagesPayload;
  if (!response.ok) throw new Error(payload.error || "Не удалось открыть диалог.");
  return {
    messages: payload.messages ?? [],
    incremental: Boolean(payload.incremental),
  };
}

function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  if (incoming.length === 0) return current;
  const existingIds = new Set(current.map((item) => item.id));
  const appended = incoming.filter((item) => !existingIds.has(item.id));
  if (appended.length === 0) return current;
  return [...current, ...appended];
}

function isAbortError(failure: unknown) {
  return (failure instanceof DOMException || failure instanceof Error) && failure.name === "AbortError";
}

function writeChatUrl(agentId: string, conversationId: string | null) {
  const url = new URL(window.location.href);
  url.searchParams.set("agentId", agentId);
  if (conversationId) url.searchParams.set("chat", conversationId);
  else url.searchParams.delete("chat");
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

function applyBotStateToList(
  list: ChatThread[],
  conversationId: string,
  patch: Partial<Pick<ChatThread, "botActive" | "pausedReason" | "preview">>,
) {
  return list.map((thread) => (thread.id === conversationId ? { ...thread, ...patch } : thread));
}
