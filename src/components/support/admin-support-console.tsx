"use client";

import {
  ArrowLeft,
  ArrowUp,
  Bot,
  ChevronDown,
  CloudUpload,
  ExternalLink,
  FileText,
  Globe,
  Inbox,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { SitesQuotaPanel } from "@/components/admin/sites-quota-panel";
import { IconSwitch } from "@/components/sites/studio-controls";
import { SupportMarkdown } from "@/components/support/support-markdown";
import { toast } from "@/components/ui/toaster";
import { AGENT_MODELS } from "@/lib/agent-models";
import {
  DEFAULT_QUICK_PROMPTS_RU,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_STATUS_LABELS,
  SUPPORT_TICKET_STATUSES,
  type SupportAdminTicket,
  type SupportQuickPromptsMap,
  type SupportSettingsRecord,
  type SupportTicketMessageRecord,
  type SupportTicketSource,
  type SupportTicketStatus,
} from "@/lib/support/pure";
import { cn } from "@/lib/utils";

type AdminTab = "agent" | "settings" | "tickets" | "users";

function resolveAdminTabParam(param: string | null): AdminTab | null {
  if (param === "tickets" || param === "settings" || param === "agent") return param;
  if (param === "users" || param === "sites") return "users";
  return null;
}

type AdminAgentState = {
  id: string;
  name: string;
  model: string;
  temperature: number;
  systemPrompt: string;
  isActive: boolean;
};

type KnowledgeFileItem = {
  id: string;
  fileName: string;
  fileSize: number;
  fileUrl: string;
  createdAt: string;
};

type TicketCounts = {
  all: number;
  new: number;
  in_progress: number;
  resolved: number;
};

type SourceCounts = {
  all: number;
  widget: number;
  telegram: number;
};

function TelegramBadgeIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M21.2 4.6 2.9 11.7c-1.2.5-1.2 1.2-.2 1.5l4.7 1.5 10.9-6.9c.5-.3 1-.1.6.2l-8.8 8-.3 4.8c.5 0 .7-.2 1-.5l2.3-2.2 4.8 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.9-1.5-1.6Z"
        fill="currentColor"
      />
    </svg>
  );
}

const DATE_FORMAT = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const SHORT_TIME_FORMAT = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function serializeQuickPromptsText(custom: SupportQuickPromptsMap): string {
  const source = Object.keys(custom).length > 0 ? custom : DEFAULT_QUICK_PROMPTS_RU;
  return JSON.stringify(source, null, 2);
}

export function AdminSupportConsole() {
  const searchParams = useSearchParams();
  const initialTabParam = searchParams.get("tab");
  const initialTicketParam = searchParams.get("ticket");
  const initialTab: AdminTab = resolveAdminTabParam(initialTabParam) ?? "agent";
  const routeQueryKey = `${initialTabParam ?? ""}:${initialTicketParam ?? ""}`;

  const [syncedRouteKey, setSyncedRouteKey] = useState(routeQueryKey);
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [migrationMissing, setMigrationMissing] = useState(false);

  // Tab 1: Agent & Knowledge Base
  const [loadingAgent, setLoadingAgent] = useState(true);
  const [agent, setAgent] = useState<AdminAgentState | null>(null);
  const [savingAgent, setSavingAgent] = useState(false);
  const [kbFiles, setKbFiles] = useState<KnowledgeFileItem[]>([]);
  const [kbStats, setKbStats] = useState({ filesCount: 0, chunksCount: 0 });
  const [uploadingKb, setUploadingKb] = useState(false);
  const [reindexingId, setReindexingId] = useState<string | null>(null);
  const [deletingKbId, setDeletingKbId] = useState<string | null>(null);
  const [kbTextTitle, setKbTextTitle] = useState("");
  const [kbTextContent, setKbTextContent] = useState("");
  const [addingKbText, setAddingKbText] = useState(false);
  const [kbUrl, setKbUrl] = useState("");
  const [kbUrlTitle, setKbUrlTitle] = useState("");
  const [addingKbUrl, setAddingKbUrl] = useState(false);
  const [testQuestion, setTestQuestion] = useState("");
  const [testPathname, setTestPathname] = useState("/agents");
  const [testingAgent, setTestingAgent] = useState(false);
  const [testAnswer, setTestAnswer] = useState<{ answer: string; shouldEscalate: boolean } | null>(null);
  const kbInputRef = useRef<HTMLInputElement>(null);

  // Tab 2: Settings & Telegram Webhook
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [settings, setSettings] = useState<SupportSettingsRecord | null>(null);
  const [quickPromptsJson, setQuickPromptsJson] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingNotify, setTestingNotify] = useState(false);
  const [tgBotTokenInput, setTgBotTokenInput] = useState("");
  const [connectingWebhook, setConnectingWebhook] = useState(false);
  const [disconnectingWebhook, setDisconnectingWebhook] = useState(false);

  // Tab 3: Unified Inbox
  const [loadingTickets, setLoadingTickets] = useState(true);
  const [ticketFilter, setTicketFilter] = useState<"all" | SupportTicketStatus>("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | SupportTicketSource>("all");
  const [tickets, setTickets] = useState<SupportAdminTicket[]>([]);
  const [ticketCounts, setTicketCounts] = useState<TicketCounts>({ all: 0, new: 0, in_progress: 0, resolved: 0 });
  const [sourceCounts, setSourceCounts] = useState<SourceCounts>({ all: 0, widget: 0, telegram: 0 });
  const [totalUnread, setTotalUnread] = useState(0);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(initialTicketParam);
  const [threadMessages, setThreadMessages] = useState<SupportTicketMessageRecord[]>([]);
  const [loadedThreadForId, setLoadedThreadForId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [sendingReply, setSendingReply] = useState(false);
  const [techDetailsOpen, setTechDetailsOpen] = useState(false);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);

  if (routeQueryKey !== syncedRouteKey) {
    setSyncedRouteKey(routeQueryKey);
    const resolvedTab = resolveAdminTabParam(initialTabParam);
    if (resolvedTab) {
      setTab(resolvedTab);
    }
    if (initialTicketParam) {
      setSelectedTicketId(initialTicketParam);
    }
  }

  const selectedTicket = tickets.find((item) => item.id === selectedTicketId) ?? null;

  const fetchTicketsList = useCallback(
    async (status: "all" | SupportTicketStatus, source: "all" | SupportTicketSource) => {
      try {
        const res = await fetch(
          `/api/admin/support/tickets?status=${status}&source=${source}`,
          { credentials: "same-origin" },
        );
        const data = (await res.json().catch(() => null)) as {
          tickets?: SupportAdminTicket[];
          counts?: TicketCounts;
          sourceCounts?: SourceCounts;
          totalUnread?: number;
          migrationMissing?: boolean;
        } | null;
        if (res.ok && data) {
          const list = data.tickets ?? [];
          setTickets(list);
          if (data.counts) setTicketCounts(data.counts);
          if (data.sourceCounts) setSourceCounts(data.sourceCounts);
          if (typeof data.totalUnread === "number") setTotalUnread(data.totalUnread);
          if (data.migrationMissing) setMigrationMissing(true);
        }
      } finally {
        setLoadingTickets(false);
      }
    },
    [],
  );

  const fetchTicketMessages = useCallback(async (ticketId: string) => {
    try {
      const res = await fetch(`/api/admin/support/tickets/${encodeURIComponent(ticketId)}/messages`, {
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => null)) as {
        ticket?: SupportAdminTicket;
        messages?: SupportTicketMessageRecord[];
      } | null;
      if (res.ok && data?.messages) {
        setThreadMessages(data.messages);
        setLoadedThreadForId(ticketId);
        if (data.ticket) {
          setTickets((prev) =>
            prev.map((item) => (item.id === ticketId ? { ...item, unreadCount: 0 } : item)),
          );
          setTotalUnread((curr) => Math.max(0, curr));
        }
      }
    } catch {
      // ignore transient poll error
    }
  }, [setLoadedThreadForId, setThreadMessages, setTickets, setTotalUnread]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [agentRes, kbRes, settingsRes] = await Promise.all([
          fetch("/api/admin/support/agent", { credentials: "same-origin" }),
          fetch("/api/admin/support/knowledge", { credentials: "same-origin" }),
          fetch("/api/admin/support/settings", { credentials: "same-origin" }),
        ]);
        if (!active) return;

        const agentData = (await agentRes.json().catch(() => null)) as {
          agent?: AdminAgentState | null;
          stats?: { filesCount: number; chunksCount: number };
          migrationMissing?: boolean;
        } | null;

        if (agentData?.migrationMissing) setMigrationMissing(true);
        if (agentData?.agent) setAgent(agentData.agent);
        if (agentData?.stats) setKbStats(agentData.stats);

        if (kbRes.ok) {
          const kbData = (await kbRes.json().catch(() => null)) as {
            files?: KnowledgeFileItem[];
            stats?: { filesCount: number; chunksCount: number };
          } | null;
          setKbFiles(kbData?.files ?? []);
          if (kbData?.stats) setKbStats(kbData.stats);
        }

        const settingsData = (await settingsRes.json().catch(() => null)) as {
          settings?: SupportSettingsRecord;
        } | null;
        if (settingsRes.ok && settingsData?.settings) {
          setSettings(settingsData.settings);
          setQuickPromptsJson(serializeQuickPromptsText(settingsData.settings.quickPrompts));
          if (settingsData.settings.migrationMissing) setMigrationMissing(true);
        }
      } finally {
        if (active) {
          setLoadingAgent(false);
          setLoadingSettings(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (active) await fetchTicketsList(ticketFilter, sourceFilter);
    })();
    return () => {
      active = false;
    };
  }, [ticketFilter, sourceFilter, fetchTicketsList]);

  useEffect(() => {
    if (!selectedTicketId) return;
    let active = true;
    void (async () => {
      if (active) await fetchTicketMessages(selectedTicketId);
    })();
    return () => {
      active = false;
    };
  }, [selectedTicketId, fetchTicketMessages]);

  // Авто-опрос единого Inbox каждые 12 секунд, пока открыта вкладка «Обращения» и вкладка браузера активна
  useEffect(() => {
    if (tab !== "tickets") return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      void fetchTicketsList(ticketFilter, sourceFilter);
      if (selectedTicketId) {
        void fetchTicketMessages(selectedTicketId);
      }
    }, 12_000);
    return () => window.clearInterval(timer);
  }, [tab, ticketFilter, sourceFilter, selectedTicketId, fetchTicketsList, fetchTicketMessages]);

  useEffect(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [threadMessages, selectedTicketId]);

  async function refreshTickets(status: "all" | SupportTicketStatus, source: "all" | SupportTicketSource) {
    setLoadingTickets(true);
    await fetchTicketsList(status, source);
  }

  async function saveAgent() {
    if (!agent || savingAgent) return;
    setSavingAgent(true);
    try {
      const res = await fetch("/api/admin/support/agent", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(agent),
      });
      const data = (await res.json().catch(() => null)) as { agent?: AdminAgentState; error?: string } | null;
      if (!res.ok || !data?.agent) {
        toast.error(data?.error || "Не удалось сохранить агента.");
        return;
      }
      setAgent(data.agent);
      toast.success("Системный агент поддержки сохранён");
    } finally {
      setSavingAgent(false);
    }
  }

  async function handleKbFilesUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0 || uploadingKb) return;
    setUploadingKb(true);
    try {
      for (const file of Array.from(fileList)) {
        const body = new FormData();
        body.set("file", file);
        const res = await fetch("/api/admin/support/knowledge", {
          method: "POST",
          credentials: "same-origin",
          body,
        });
        const data = (await res.json().catch(() => null)) as {
          file?: KnowledgeFileItem;
          stats?: { filesCount: number; chunksCount: number };
          error?: string;
        } | null;
        if (!res.ok || !data?.file) {
          toast.error(`${file.name}: ${data?.error || "Ошибка загрузки"}`);
          continue;
        }
        setKbFiles((prev) => [data.file!, ...prev.filter((item) => item.id !== data.file!.id)]);
        if (data.stats) setKbStats(data.stats);
        toast.success(`Файл «${data.file.fileName}» проиндексирован`);
      }
    } finally {
      setUploadingKb(false);
      if (kbInputRef.current) kbInputRef.current.value = "";
    }
  }

  async function handleAddKbText(event: React.FormEvent) {
    event.preventDefault();
    if (addingKbText || !kbTextContent.trim()) return;
    setAddingKbText(true);
    try {
      const res = await fetch("/api/admin/support/knowledge", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "text", title: kbTextTitle, content: kbTextContent }),
      });
      const data = (await res.json().catch(() => null)) as {
        file?: KnowledgeFileItem;
        stats?: { filesCount: number; chunksCount: number };
        error?: string;
      } | null;
      if (!res.ok || !data?.file) {
        toast.error(data?.error || "Не удалось добавить текст.");
        return;
      }
      setKbFiles((prev) => [data.file!, ...prev]);
      if (data.stats) setKbStats(data.stats);
      setKbTextTitle("");
      setKbTextContent("");
      toast.success("Текстовый блок добавлен в базу знаний");
    } finally {
      setAddingKbText(false);
    }
  }

  async function handleAddKbUrl(event: React.FormEvent) {
    event.preventDefault();
    if (addingKbUrl || !kbUrl.trim()) return;
    setAddingKbUrl(true);
    try {
      const res = await fetch("/api/admin/support/knowledge", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "url", url: kbUrl, title: kbUrlTitle }),
      });
      const data = (await res.json().catch(() => null)) as {
        file?: KnowledgeFileItem;
        stats?: { filesCount: number; chunksCount: number };
        pagesFetched?: string[];
        error?: string;
      } | null;
      if (!res.ok || !data?.file) {
        toast.error(data?.error || "Не удалось проиндексировать URL.");
        return;
      }
      setKbFiles((prev) => [data.file!, ...prev]);
      if (data.stats) setKbStats(data.stats);
      setKbUrl("");
      setKbUrlTitle("");
      toast.success(`Страница проиндексирована (${data.pagesFetched?.length ?? 1} разд.)`);
    } finally {
      setAddingKbUrl(false);
    }
  }

  async function handleReindexKb(fileId: string) {
    if (reindexingId) return;
    setReindexingId(fileId);
    try {
      const res = await fetch("/api/admin/support/knowledge", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId }),
      });
      const data = (await res.json().catch(() => null)) as {
        stats?: { filesCount: number; chunksCount: number };
        error?: string;
      } | null;
      if (!res.ok) {
        toast.error(data?.error || "Не удалось переиндексировать файл.");
        return;
      }
      if (data?.stats) setKbStats(data.stats);
      toast.success("Файл переиндексирован");
    } finally {
      setReindexingId(null);
    }
  }

  async function handleDeleteKb(fileId: string) {
    if (deletingKbId) return;
    setDeletingKbId(fileId);
    try {
      const res = await fetch(`/api/admin/support/knowledge?fileId=${encodeURIComponent(fileId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => null)) as {
        stats?: { filesCount: number; chunksCount: number };
        error?: string;
      } | null;
      if (!res.ok) {
        toast.error(data?.error || "Не удалось удалить файл.");
        return;
      }
      setKbFiles((prev) => prev.filter((item) => item.id !== fileId));
      if (data?.stats) setKbStats(data.stats);
      toast.success("Материал удалён из базы знаний");
    } finally {
      setDeletingKbId(null);
    }
  }

  async function handleTestAgent(event: React.FormEvent) {
    event.preventDefault();
    if (!testQuestion.trim() || testingAgent) return;
    setTestingAgent(true);
    setTestAnswer(null);
    try {
      const res = await fetch("/api/admin/support/agent", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: testQuestion.trim(), pathname: testPathname }),
      });
      const data = (await res.json().catch(() => null)) as {
        answer?: string;
        shouldEscalate?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !data?.answer) {
        toast.error(data?.error || "Ошибка тестирования агента.");
        return;
      }
      setTestAnswer({ answer: data.answer, shouldEscalate: Boolean(data.shouldEscalate) });
    } finally {
      setTestingAgent(false);
    }
  }

  async function handleSaveSettings(event?: React.FormEvent) {
    event?.preventDefault();
    if (!settings || savingSettings) return;

    let parsedPrompts: SupportQuickPromptsMap = settings.quickPrompts;
    if (quickPromptsJson.trim()) {
      try {
        parsedPrompts = JSON.parse(quickPromptsJson) as SupportQuickPromptsMap;
      } catch {
        toast.error("Поле «Быстрые вопросы (JSON)» содержит некорректный JSON.");
        return;
      }
    }

    setSavingSettings(true);
    try {
      const res = await fetch("/api/admin/support/settings", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: settings.enabled,
          telegramBotUsername: settings.telegramBotUsername,
          adminNotifyTelegramChatId: settings.adminNotifyTelegramChatId,
          adminNotifyEmail: settings.adminNotifyEmail,
          welcomeMessage: settings.welcomeMessage,
          responseTimeHint: settings.responseTimeHint,
          telegramStartGreeting: settings.telegramStartGreeting,
          quickPrompts: parsedPrompts,
        }),
      });
      const data = (await res.json().catch(() => null)) as { settings?: SupportSettingsRecord; error?: string } | null;
      if (!res.ok || !data?.settings) {
        toast.error(data?.error || "Не удалось сохранить настройки.");
        return;
      }
      setSettings(data.settings);
      setQuickPromptsJson(serializeQuickPromptsText(data.settings.quickPrompts));
      toast.success("Настройки виджета сохранены");
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleConnectWebhook() {
    if (!settings || connectingWebhook) return;
    setConnectingWebhook(true);
    try {
      const res = await fetch("/api/admin/support/telegram/webhook", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          botToken: tgBotTokenInput.trim() || undefined,
          startGreeting: settings.telegramStartGreeting,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        username?: string;
        settings?: SupportSettingsRecord;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok || !data.settings) {
        toast.error(data?.error || "Не удалось подключить Webhook.");
        return;
      }
      setSettings(data.settings);
      setTgBotTokenInput("");
      toast.success(`Telegram-бот @${data.username ?? data.settings.telegramBotUsername} подключён`);
    } finally {
      setConnectingWebhook(false);
    }
  }

  async function handleDisconnectWebhook() {
    if (!settings || disconnectingWebhook) return;
    setDisconnectingWebhook(true);
    try {
      const res = await fetch("/api/admin/support/telegram/webhook", {
        method: "DELETE",
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        settings?: SupportSettingsRecord;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok || !data.settings) {
        toast.error(data?.error || "Не удалось отключить Webhook.");
        return;
      }
      setSettings(data.settings);
      toast.success("Webhook Telegram-бота отключён");
    } finally {
      setDisconnectingWebhook(false);
    }
  }

  async function handleToggleWidgetEnabled(checked: boolean) {
    if (!settings) return;
    const previous = settings.enabled;
    setSettings({ ...settings, enabled: checked });
    try {
      const res = await fetch("/api/admin/support/settings", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: checked }),
      });
      const data = (await res.json().catch(() => null)) as { settings?: SupportSettingsRecord; error?: string } | null;
      if (!res.ok || !data?.settings) {
        setSettings((curr) => (curr ? { ...curr, enabled: previous } : curr));
        toast.error(data?.error || "Не удалось обновить статус виджета.");
        return;
      }
      setSettings(data.settings);
      toast.success(checked ? "Виджет поддержки включён для клиентов" : "Виджет поддержки скрыт от клиентов");
    } catch {
      setSettings((curr) => (curr ? { ...curr, enabled: previous } : curr));
      toast.error("Не удалось обновить статус виджета.");
    }
  }

  async function handleTestNotifications() {
    if (!settings || testingNotify) return;
    setTestingNotify(true);
    try {
      const res = await fetch("/api/admin/support/settings", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          telegramChatId: settings.adminNotifyTelegramChatId,
          email: settings.adminNotifyEmail,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        results?: Array<{ channel: string; ok: boolean; error?: string }>;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        const detail = data?.results?.find((r) => !r.ok)?.error || data?.error || "Не удалось отправить тест.";
        toast.error(detail);
        return;
      }
      toast.success("Тестовое уведомление отправлено");
    } finally {
      setTestingNotify(false);
    }
  }

  async function handleTicketStatusChange(ticketId: string, nextStatus: SupportTicketStatus) {
    if (updatingStatusId) return;
    setUpdatingStatusId(ticketId);
    try {
      const res = await fetch(`/api/admin/support/tickets/${encodeURIComponent(ticketId)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json().catch(() => null)) as { ticket?: SupportAdminTicket; error?: string } | null;
      if (!res.ok || !data?.ticket) {
        toast.error(data?.error || "Не удалось обновить статус.");
        return;
      }
      setTickets((prev) => prev.map((item) => (item.id === ticketId ? data.ticket! : item)));
      void refreshTickets(ticketFilter, sourceFilter);
      toast.success(`Статус тикета ${data.ticket.ticketNumber} обновлён`);
    } finally {
      setUpdatingStatusId(null);
    }
  }

  async function handleSendReply() {
    if (!selectedTicket || sendingReply) return;
    const text = replyDraft.trim();
    if (!text) return;
    setSendingReply(true);
    try {
      const res = await fetch(`/api/admin/support/tickets/${encodeURIComponent(selectedTicket.id)}/reply`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: text }),
      });
      const data = (await res.json().catch(() => null)) as {
        message?: SupportTicketMessageRecord;
        ticket?: SupportAdminTicket;
        error?: string;
      } | null;
      if (!res.ok || !data?.message) {
        toast.error(data?.error || "Не удалось отправить ответ.");
        return;
      }
      setReplyDraft("");
      setThreadMessages((prev) => [...prev, data.message!]);
      if (data.ticket) {
        setTickets((prev) => prev.map((item) => (item.id === data.ticket!.id ? data.ticket! : item)));
      }
      void fetchTicketsList(ticketFilter, sourceFilter);
    } finally {
      setSendingReply(false);
    }
  }

  return (
    <div className="studio-ink mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
      {/* Header */}
      <header className="flex flex-col justify-between gap-4 border-b border-[#e4e4e7] pb-6 sm:flex-row sm:items-end">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#cf0234]">
            <span>Platform Admin</span>
          </p>
          <h1 className="mt-1.5 font-heading text-2xl font-semibold tracking-tight text-[#111113] sm:text-3xl">
            <span>Поддержка платформы · STRIKE Concierge</span>
          </h1>
          <p className="mt-1.5 text-sm text-[#71717a]">
            <span>
              Управление системным ИИ-агентом поддержки, базой знаний, тикетами, пользователями, балансами SC и лимитами.
            </span>
          </p>
        </div>

        <div className="flex items-center gap-3">
          {settings ? (
            <div className="flex items-center gap-2.5 rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3.5 py-2">
              <span className="text-xs font-medium text-[#3f3f46]">
                <span>Виджет для клиентов</span>
              </span>
              <IconSwitch
                checked={settings.enabled}
                label="Включить виджет поддержки"
                accent="strike"
                onChange={(checked) => {
                  void handleToggleWidgetEnabled(checked);
                }}
              />
            </div>
          ) : null}
        </div>
      </header>

      {migrationMissing ? (
        <div className="mt-6 rounded-xl border border-[#cf0234]/30 bg-[#cf0234]/[0.05] px-4 py-3 text-sm text-[#a30128]">
          <span>
            Необходимо выполнить SQL-миграцию{" "}
            <code className="rounded bg-[#ffffff] px-1.5 py-0.5 font-mono text-xs">
              supabase/migrations/20261216_platform_support.sql
            </code>{" "}
            в Supabase SQL Editor.
          </span>
        </div>
      ) : null}

      {/* Navigation Tabs */}
      <div className="mt-6 flex flex-wrap gap-1.5 border-b border-[#e4e4e7] pb-4">
        <button
          type="button"
          onClick={() => setTab("agent")}
          className={cn(
            "inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-[13px] font-medium transition-colors",
            tab === "agent"
              ? "border-[#111113] bg-[#111113] text-[#ffffff]"
              : "border-[#e4e4e7] bg-[#ffffff] text-[#52525b] hover:border-[#d4d4d8] hover:text-[#111113]",
          )}
        >
          <Bot className="size-4" strokeWidth={1.75} />
          <span>ИИ-агент и База знаний</span>
        </button>

        <button
          type="button"
          onClick={() => setTab("settings")}
          className={cn(
            "inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-[13px] font-medium transition-colors",
            tab === "settings"
              ? "border-[#111113] bg-[#111113] text-[#ffffff]"
              : "border-[#e4e4e7] bg-[#ffffff] text-[#52525b] hover:border-[#d4d4d8] hover:text-[#111113]",
          )}
        >
          <Settings2 className="size-4" strokeWidth={1.75} />
          <span>Настройки виджета</span>
        </button>

        <button
          type="button"
          onClick={() => setTab("tickets")}
          className={cn(
            "inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-[13px] font-medium transition-colors",
            tab === "tickets"
              ? "border-[#111113] bg-[#111113] text-[#ffffff]"
              : "border-[#e4e4e7] bg-[#ffffff] text-[#52525b] hover:border-[#d4d4d8] hover:text-[#111113]",
          )}
        >
          <Inbox className="size-4" strokeWidth={1.75} />
          <span>Обращения</span>
          {totalUnread > 0 || ticketCounts.new > 0 ? (
            <span className="rounded-full bg-[#cf0234] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#ffffff]">
              <span>{totalUnread > 0 ? totalUnread : ticketCounts.new}</span>
            </span>
          ) : null}
        </button>

        <button
          type="button"
          onClick={() => setTab("users")}
          className={cn(
            "inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-[13px] font-medium transition-colors",
            tab === "users"
              ? "border-[#111113] bg-[#111113] text-[#ffffff]"
              : "border-[#e4e4e7] bg-[#ffffff] text-[#52525b] hover:border-[#d4d4d8] hover:text-[#111113]",
          )}
        >
          <Users className="size-4" strokeWidth={1.75} />
          <span>Пользователи</span>
        </button>
      </div>

      {/* TAB 4: USERS, SC CREDITS & QUOTAS */}
      {tab === "users" ? <SitesQuotaPanel /> : null}

      {/* TAB 1: AI AGENT & KNOWLEDGE BASE */}
      {tab === "agent" ? (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="space-y-6">
            {/* Agent Config */}
            <section className="rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-heading text-base font-semibold text-[#111113]">
                    <span>Параметры системного агента</span>
                  </h2>
                  <p className="mt-0.5 text-xs text-[#71717a]">
                    <span>Изолирован от клиентов (system_role = platform_support), не списывает SC-кредиты.</span>
                  </p>
                </div>
                {agent ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[#52525b]">
                      <span>{agent.isActive ? "Активен" : "Пауза"}</span>
                    </span>
                    <IconSwitch
                      checked={agent.isActive}
                      label="Активность ИИ-консультанта"
                      accent="strike"
                      onChange={(isActive) => setAgent((prev) => (prev ? { ...prev, isActive } : prev))}
                    />
                  </div>
                ) : null}
              </div>

              {loadingAgent ? (
                <div className="flex items-center gap-2 py-8 text-sm text-[#71717a]">
                  <Loader2 className="size-4 animate-spin text-[#cf0234]" />
                  <span>Загружаем системного агента…</span>
                </div>
              ) : agent ? (
                <div className="mt-5 space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <label className="block space-y-1.5 sm:col-span-1">
                      <span className="block text-xs font-medium text-[#52525b]">Название</span>
                      <input
                        type="text"
                        value={agent.name}
                        onChange={(e) => setAgent({ ...agent, name: e.target.value })}
                        className="h-9 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm text-[#111113] focus:outline-none"
                      />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="block text-xs font-medium text-[#52525b]">Модель LLM</span>
                      <select
                        value={agent.model}
                        onChange={(e) => setAgent({ ...agent, model: e.target.value })}
                        className="h-9 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-sm text-[#111113] focus:outline-none"
                      >
                        {AGENT_MODELS.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.value} ({m.label})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-1.5">
                      <span className="block text-xs font-medium text-[#52525b]">Температура ({agent.temperature})</span>
                      <input
                        type="number"
                        min={0}
                        max={2}
                        step={0.05}
                        value={agent.temperature}
                        onChange={(e) => setAgent({ ...agent, temperature: Number(e.target.value) })}
                        className="h-9 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm text-[#111113] focus:outline-none"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="block text-xs font-medium text-[#52525b]">Системная инструкция</span>
                    <textarea
                      rows={11}
                      value={agent.systemPrompt}
                      onChange={(e) => setAgent({ ...agent, systemPrompt: e.target.value })}
                      className="w-full rounded-xl border border-[#e4e4e7] bg-[#fafafa] px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed text-[#111113] focus:bg-[#ffffff] focus:outline-none"
                    />
                  </label>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={savingAgent}
                      onClick={() => void saveAgent()}
                      className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#cf0234] px-4 text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-[#a30128] disabled:opacity-50"
                    >
                      {savingAgent ? <Loader2 className="size-3.5 animate-spin" /> : null}
                      <span>Сохранить агента</span>
                    </button>
                  </div>
                </div>
              ) : (
                <p className="py-6 text-sm text-[#71717a]">
                  <span>Агент будет создан автоматически после применения миграции.</span>
                </p>
              )}
            </section>

            {/* Quick Test */}
            <section className="rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-5">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-[#cf0234]" strokeWidth={1.75} />
                <h2 className="font-heading text-base font-semibold text-[#111113]">
                  <span>Быстрый тест ответа (с RAG)</span>
                </h2>
              </div>
              <form onSubmit={handleTestAgent} className="mt-3.5 space-y-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_180px]">
                  <input
                    type="text"
                    value={testQuestion}
                    onChange={(e) => setTestQuestion(e.target.value)}
                    placeholder="Например: Как подключить WhatsApp к агенту?"
                    className="h-9 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm text-[#111113] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={testPathname}
                    onChange={(e) => setTestPathname(e.target.value)}
                    placeholder="/agents"
                    className="h-9 rounded-lg border border-[#e4e4e7] bg-[#fafafa] px-3 font-mono text-xs text-[#3f3f46] focus:outline-none"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[#71717a]">Тест использует текущую Базу знаний и не тратит SC.</span>
                  <button
                    type="submit"
                    disabled={testingAgent || !testQuestion.trim()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#111113] px-3.5 text-xs font-medium text-[#ffffff] hover:bg-[#27272a] disabled:opacity-45"
                  >
                    {testingAgent ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                    <span>Проверить</span>
                  </button>
                </div>
              </form>

              {testAnswer ? (
                <div className="mt-4 rounded-xl border border-[#e4e4e7] bg-[#fafafa] p-4">
                  <SupportMarkdown content={testAnswer.answer} />
                  {testAnswer.shouldEscalate ? (
                    <p className="mt-2.5 text-[11px] font-medium text-[#cf0234]">
                      <span>Сигнал эскалации активен: клиенту покажется кнопка «Передать команде →».</span>
                    </p>
                  ) : null}
                </div>
              ) : null}
            </section>
          </div>

          {/* Right Column: Knowledge Base */}
          <div className="space-y-6">
            <section className="rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-heading text-base font-semibold text-[#111113]">
                    <span>База знаний поддержки</span>
                  </h2>
                  <p className="mt-0.5 text-xs text-[#71717a]">
                    <span>
                      Файлов: {kbStats.filesCount} · Векторных чанков: {kbStats.chunksCount}
                    </span>
                  </p>
                </div>
              </div>

              {/* File upload */}
              <div className="mt-4">
                <input
                  ref={kbInputRef}
                  type="file"
                  accept=".pdf,.docx,.txt,.csv,.xlsx"
                  multiple
                  className="sr-only"
                  onChange={(e) => void handleKbFilesUpload(e.target.files)}
                />
                <button
                  type="button"
                  disabled={uploadingKb}
                  onClick={() => kbInputRef.current?.click()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#d4d4d8] bg-[#fafafa] px-4 py-5 text-xs font-medium text-[#3f3f46] transition-colors hover:border-[#111113]/40 hover:text-[#111113] disabled:opacity-50"
                >
                  {uploadingKb ? (
                    <Loader2 className="size-4 animate-spin text-[#cf0234]" />
                  ) : (
                    <CloudUpload className="size-4 text-[#71717a]" />
                  )}
                  <span>{uploadingKb ? "Индексируем файлы…" : "Загрузить PDF, DOCX, TXT, CSV, XLSX (до 10 МБ)"}</span>
                </button>
              </div>

              {/* Add URL */}
              <form onSubmit={handleAddKbUrl} className="mt-4 space-y-2 border-t border-[#e4e4e7] pt-4">
                <p className="text-xs font-medium text-[#3f3f46]">
                  <span>Импорт страницы / документации по URL</span>
                </p>
                <div className="flex gap-2">
                  <input
                    type="url"
                    required
                    value={kbUrl}
                    onChange={(e) => setKbUrl(e.target.value)}
                    placeholder="https://docs.strikeplatform.io/..."
                    className="h-8 flex-1 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-xs text-[#111113] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={addingKbUrl}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-xs font-medium text-[#111113] hover:bg-[#fafafa] disabled:opacity-50"
                  >
                    {addingKbUrl ? <Loader2 className="size-3.5 animate-spin" /> : <Globe className="size-3.5" />}
                    <span>Добавить URL</span>
                  </button>
                </div>
              </form>

              {/* Add text block */}
              <form onSubmit={handleAddKbText} className="mt-4 space-y-2 border-t border-[#e4e4e7] pt-4">
                <p className="text-xs font-medium text-[#3f3f46]">
                  <span>Добавить текстовую заметку / FAQ</span>
                </p>
                <input
                  type="text"
                  value={kbTextTitle}
                  onChange={(e) => setKbTextTitle(e.target.value)}
                  placeholder="Заголовок (например: Тарифы и SC-кредиты)"
                  className="h-8 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-xs text-[#111113] focus:outline-none"
                />
                <textarea
                  rows={4}
                  value={kbTextContent}
                  onChange={(e) => setKbTextContent(e.target.value)}
                  placeholder="Вставьте инструкцию, тарифы или FAQ (минимум 20 символов)…"
                  className="w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 py-2 text-xs leading-relaxed text-[#111113] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={addingKbText || kbTextContent.trim().length < 20}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#111113] px-3 text-xs font-medium text-[#ffffff] hover:bg-[#27272a] disabled:opacity-45"
                >
                  {addingKbText ? <Loader2 className="size-3.5 animate-spin" /> : null}
                  <span>Проиндексировать текст</span>
                </button>
              </form>

              {/* Files list */}
              <div className="mt-5 border-t border-[#e4e4e7] pt-4">
                <p className="mb-2.5 text-xs font-medium text-[#52525b]">
                  <span>Материалы в базе ({kbFiles.length})</span>
                </p>
                {kbFiles.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[#a1a1aa]">
                    <span>Материалы пока не загружены</span>
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {kbFiles.map((file) => (
                      <li
                        key={file.id}
                        className="flex items-center gap-2.5 rounded-xl border border-[#e4e4e7] bg-[#fafafa] px-3 py-2"
                      >
                        <FileText className="size-4 shrink-0 text-[#71717a]" strokeWidth={1.75} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-[#111113]">{file.fileName}</p>
                          <p className="text-[11px] text-[#71717a]">{formatBytes(file.fileSize)}</p>
                        </div>
                        <button
                          type="button"
                          title="Переиндексировать"
                          disabled={reindexingId === file.id}
                          onClick={() => void handleReindexKb(file.id)}
                          className="grid size-7 place-items-center rounded-lg text-[#71717a] hover:bg-[#e4e4e7] hover:text-[#111113] disabled:opacity-40"
                        >
                          <RefreshCw className={cn("size-3.5", reindexingId === file.id && "animate-spin")} />
                        </button>
                        <button
                          type="button"
                          title="Удалить"
                          disabled={deletingKbId === file.id}
                          onClick={() => void handleDeleteKb(file.id)}
                          className="grid size-7 place-items-center rounded-lg text-[#71717a] hover:bg-[#cf0234]/10 hover:text-[#cf0234] disabled:opacity-40"
                        >
                          {deletingKbId === file.id ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="size-3.5" />
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </div>
        </div>
      ) : null}

      {/* TAB 2: WIDGET SETTINGS */}
      {tab === "settings" ? (
        <section className="mt-6 max-w-3xl rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-6">
          {loadingSettings || !settings ? (
            <div className="flex items-center gap-2 py-8 text-sm text-[#71717a]">
              <Loader2 className="size-4 animate-spin text-[#cf0234]" />
              <span>Загружаем настройки…</span>
            </div>
          ) : (
            <form onSubmit={handleSaveSettings} className="space-y-6">
              <div className="flex items-center justify-between gap-4 rounded-xl border border-[#e4e4e7] bg-[#fafafa] p-4">
                <div>
                  <p className="text-sm font-semibold text-[#111113]">
                    <span>Включить виджет «STRIKE Concierge» в кабинете</span>
                  </p>
                  <p className="mt-0.5 text-xs text-[#71717a]">
                    <span>Если выключено, кнопку виджета видят только администраторы в режиме превью.</span>
                  </p>
                </div>
                <IconSwitch
                  checked={settings.enabled}
                  label="Включить виджет поддержки"
                  accent="strike"
                  onChange={(enabled) => setSettings({ ...settings, enabled })}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="block text-xs font-medium text-[#52525b]">Telegram-бот поддержки (username)</span>
                  <input
                    type="text"
                    value={settings.telegramBotUsername}
                    onChange={(e) => setSettings({ ...settings, telegramBotUsername: e.target.value })}
                    placeholder="strikeplatformsupport_bot"
                    className="h-9 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm text-[#111113] focus:outline-none"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="block text-xs font-medium text-[#52525b]">Подсказка времени ответа</span>
                  <input
                    type="text"
                    value={settings.responseTimeHint}
                    onChange={(e) => setSettings({ ...settings, responseTimeHint: e.target.value })}
                    placeholder="Обычно отвечаем в течение 15 минут"
                    className="h-9 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm text-[#111113] focus:outline-none"
                  />
                </label>
              </div>

              {/* Блок подключения Telegram-бота поддержки (Webhook) */}
              <div className="space-y-3 rounded-xl border border-[#e4e4e7] bg-[#fafafa] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[#111113]">
                      <span>Синхронизация Telegram-бота (Webhook)</span>
                    </p>
                    <p className="mt-0.5 text-xs text-[#71717a]">
                      <span>
                        Двусторонняя переписка с @{settings.telegramBotUsername} без ИИ-автоответов: отвечает только
                        оператор из «Обращений».
                      </span>
                    </p>
                  </div>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                      settings.telegramBotConnected
                        ? "border-[#16a34a]/25 bg-[#16a34a]/10 text-[#15803d]"
                        : "border-[#e4e4e7] bg-[#ffffff] text-[#71717a]",
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        settings.telegramBotConnected ? "bg-[#16a34a]" : "bg-[#a1a1aa]",
                      )}
                    />
                    <span>{settings.telegramBotConnected ? "Подключено" : "Не подключено"}</span>
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                  <label className="block space-y-1.5">
                    <span className="block text-xs font-medium text-[#52525b]">
                      Токен бота от @BotFather{" "}
                      {settings.telegramBotTokenSource === "env"
                        ? "(задан через SUPPORT_TELEGRAM_BOT_TOKEN)"
                        : settings.telegramBotConnected
                          ? "(сохранён на сервере)"
                          : ""}
                    </span>
                    <input
                      type="password"
                      value={tgBotTokenInput}
                      onChange={(e) => setTgBotTokenInput(e.target.value)}
                      placeholder={
                        settings.telegramBotConnected
                          ? "•••••••••••••••••••••••• (оставьте пустым, чтобы не менять)"
                          : "123456789:AAH..."
                      }
                      autoComplete="new-password"
                      className="h-9 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm text-[#111113] focus:outline-none"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={connectingWebhook}
                    onClick={() => void handleConnectWebhook()}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#111113] px-3.5 text-xs font-medium text-[#ffffff] transition-colors hover:bg-[#27272a] disabled:opacity-50"
                  >
                    {connectingWebhook ? <Loader2 className="size-3.5 animate-spin" /> : null}
                    <span>{settings.telegramBotConnected ? "Переподключить Webhook" : "Подключить Webhook"}</span>
                  </button>
                  {settings.telegramBotConnected ? (
                    <button
                      type="button"
                      disabled={disconnectingWebhook}
                      onClick={() => void handleDisconnectWebhook()}
                      className="inline-flex h-9 items-center justify-center rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-xs font-medium text-[#cf0234] hover:border-[#cf0234]/40 disabled:opacity-50"
                    >
                      <span>{disconnectingWebhook ? "Отключаем…" : "Отключить"}</span>
                    </button>
                  ) : null}
                </div>

                <label className="block space-y-1.5">
                  <span className="block text-xs font-medium text-[#52525b]">Приветствие бота при /start</span>
                  <textarea
                    rows={2}
                    value={settings.telegramStartGreeting}
                    onChange={(e) => setSettings({ ...settings, telegramStartGreeting: e.target.value })}
                    placeholder="Здравствуйте! Напишите ваш вопрос — команда поддержки STRIKE ответит вам здесь в ближайшее время."
                    className="w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 py-2 text-xs leading-relaxed text-[#111113] focus:outline-none"
                  />
                </label>

                {settings.telegramWebhookConnectedAt ? (
                  <p className="text-[11px] text-[#71717a]">
                    <span>Webhook активен с {DATE_FORMAT.format(new Date(settings.telegramWebhookConnectedAt))}</span>
                  </p>
                ) : null}
              </div>

              <div className="space-y-3 rounded-xl border border-[#e4e4e7] p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-[#111113]">
                      <span>Уведомления о новых обращениях</span>
                    </p>
                    <p className="text-xs text-[#71717a]">
                      <span>Отправляются через @StrikeNotifyBot и Resend при создании тикета.</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={testingNotify}
                    onClick={() => void handleTestNotifications()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-xs font-medium text-[#111113] hover:bg-[#fafafa] disabled:opacity-50"
                  >
                    {testingNotify ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                    <span>Отправить тест</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="block space-y-1.5">
                    <span className="block text-xs font-medium text-[#52525b]">Telegram Chat ID админа</span>
                    <input
                      type="text"
                      value={settings.adminNotifyTelegramChatId ?? ""}
                      onChange={(e) =>
                        setSettings({ ...settings, adminNotifyTelegramChatId: e.target.value || null })
                      }
                      placeholder="Например: 123456789 или -100..."
                      className="h-9 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm text-[#111113] focus:outline-none"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="block text-xs font-medium text-[#52525b]">Email для тикетов</span>
                    <input
                      type="email"
                      value={settings.adminNotifyEmail ?? ""}
                      onChange={(e) => setSettings({ ...settings, adminNotifyEmail: e.target.value || null })}
                      placeholder="support@strikeplatform.io"
                      className="h-9 w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-sm text-[#111113] focus:outline-none"
                    />
                  </label>
                </div>
              </div>

              <label className="block space-y-1.5">
                <span className="block text-xs font-medium text-[#52525b]">Приветственное сообщение</span>
                <textarea
                  rows={2}
                  value={settings.welcomeMessage}
                  onChange={(e) => setSettings({ ...settings, welcomeMessage: e.target.value })}
                  className="w-full rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 py-2 text-sm text-[#111113] focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="block text-xs font-medium text-[#52525b]">
                  Быстрые вопросы по маршрутам (JSON: ключ маршрута → до 3 вопросов)
                </span>
                <textarea
                  rows={10}
                  value={quickPromptsJson}
                  onChange={(e) => setQuickPromptsJson(e.target.value)}
                  className="w-full rounded-xl border border-[#e4e4e7] bg-[#fafafa] px-3.5 py-2.5 font-mono text-xs leading-relaxed text-[#111113] focus:bg-[#ffffff] focus:outline-none"
                />
              </label>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#cf0234] px-4 text-[13px] font-medium text-[#ffffff] transition-colors hover:bg-[#a30128] disabled:opacity-50"
                >
                  {savingSettings ? <Loader2 className="size-3.5 animate-spin" /> : null}
                  <span>Сохранить настройки</span>
                </button>
              </div>
            </form>
          )}
        </section>
      ) : null}

      {/* TAB 3: UNIFIED INBOX (WIDGET + TELEGRAM) */}
      {tab === "tickets" ? (
        <div className="mt-6 space-y-4">
          {/* Top filters: Statuses + Channels + Refresh */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { key: "all", label: "Все", count: ticketCounts.all },
                    { key: "new", label: "Новые", count: ticketCounts.new },
                    { key: "in_progress", label: "В работе", count: ticketCounts.in_progress },
                    { key: "resolved", label: "Решённые", count: ticketCounts.resolved },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setLoadingTickets(true);
                      setTicketFilter(item.key);
                    }}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                      ticketFilter === item.key
                        ? "border-[#111113] bg-[#111113] text-[#ffffff]"
                        : "border-[#e4e4e7] bg-[#ffffff] text-[#52525b] hover:text-[#111113]",
                    )}
                  >
                    <span>{item.label}</span>
                    <span className="opacity-70">{item.count}</span>
                  </button>
                ))}
              </div>

              <div className="h-4 w-px bg-[#e4e4e7] hidden sm:block" aria-hidden="true" />

              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { key: "all", label: "Все каналы", count: sourceCounts.all },
                    { key: "widget", label: "Виджет", count: sourceCounts.widget },
                    { key: "telegram", label: "Telegram", count: sourceCounts.telegram },
                  ] as const
                ).map((ch) => (
                  <button
                    key={ch.key}
                    type="button"
                    onClick={() => {
                      setLoadingTickets(true);
                      setSourceFilter(ch.key);
                    }}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                      sourceFilter === ch.key
                        ? "border-[#cf0234] bg-[#cf0234]/10 text-[#cf0234]"
                        : "border-[#e4e4e7] bg-[#ffffff] text-[#52525b] hover:text-[#111113]",
                    )}
                  >
                    {ch.key === "telegram" ? <TelegramBadgeIcon className="size-3" /> : null}
                    {ch.key === "widget" ? <MessageSquare className="size-3" /> : null}
                    <span>{ch.label}</span>
                    <span className="opacity-70">{ch.count}</span>
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void refreshTickets(ticketFilter, sourceFilter)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-3 text-xs font-medium text-[#3f3f46] hover:bg-[#fafafa]"
            >
              <RefreshCw className={cn("size-3.5", loadingTickets && "animate-spin")} />
              <span>Обновить</span>
            </button>
          </div>

          {loadingTickets && tickets.length === 0 ? (
            <div className="flex items-center gap-2 rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-8 text-sm text-[#71717a]">
              <Loader2 className="size-4 animate-spin text-[#cf0234]" />
              <span>Загружаем обращения…</span>
            </div>
          ) : tickets.length === 0 ? (
            <div className="rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-10 text-center text-sm text-[#71717a]">
              <span>Обращений в этом фильтре пока нет.</span>
            </div>
          ) : (
            <div className="grid min-h-[620px] grid-cols-1 overflow-hidden rounded-2xl border border-[#e4e4e7] bg-[#ffffff] lg:grid-cols-[360px_1fr]">
              {/* Left Column: Ticket & Dialog List */}
              <div
                className={cn(
                  "scrollbar-studio max-h-[680px] overflow-y-auto border-b border-[#e4e4e7] lg:border-b-0 lg:border-r",
                  selectedTicket ? "hidden lg:block" : "block",
                )}
              >
                <ul className="divide-y divide-[#e4e4e7]">
                  {tickets.map((ticket) => {
                    const active = ticket.id === selectedTicket?.id;
                    const identity = ticket.userEmail || ticket.telegramUsername || "Telegram";
                    return (
                      <li key={ticket.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTicketId(ticket.id);
                            setTechDetailsOpen(false);
                          }}
                          className={cn(
                            "w-full px-4 py-3.5 text-left transition-colors",
                            active ? "bg-[#fafafa]" : "bg-[#ffffff] hover:bg-[#fafafa]",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="text-xs font-semibold text-[#111113]">{ticket.ticketNumber}</span>
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium",
                                  ticket.source === "telegram"
                                    ? "border-[#111113]/15 bg-[#111113]/[0.04] text-[#111113]"
                                    : "border-[#e4e4e7] bg-[#fafafa] text-[#52525b]",
                                )}
                              >
                                {ticket.source === "telegram" ? (
                                  <TelegramBadgeIcon className="size-2.5" />
                                ) : (
                                  <MessageSquare className="size-2.5" />
                                )}
                                <span>{ticket.source === "telegram" ? "Telegram" : "Виджет"}</span>
                              </span>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {ticket.unreadCount > 0 ? (
                                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#cf0234] px-1 text-[10px] font-semibold text-[#ffffff]">
                                  <span>{ticket.unreadCount}</span>
                                </span>
                              ) : null}
                              <span className="text-[11px] text-[#a1a1aa]">
                                <span>{SHORT_TIME_FORMAT.format(new Date(ticket.lastMessageAt || ticket.createdAt))}</span>
                              </span>
                            </div>
                          </div>

                          <p className="mt-1.5 truncate text-[13px] font-semibold text-[#111113]">{ticket.userName}</p>
                          <p className="truncate text-[11.5px] text-[#71717a]">{identity}</p>

                          <div className="mt-2 flex items-center justify-between gap-2">
                            <p className="min-w-0 flex-1 truncate text-xs text-[#3f3f46]">{ticket.message}</p>
                            <span
                              className={cn(
                                "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium",
                                ticket.status === "resolved"
                                  ? "bg-[#e4e4e7] text-[#3f3f46]"
                                  : ticket.status === "in_progress"
                                    ? "bg-[#111113] text-[#ffffff]"
                                    : "bg-[#cf0234]/10 text-[#cf0234]",
                              )}
                            >
                              <span>{SUPPORT_STATUS_LABELS[ticket.status]?.ru ?? ticket.status}</span>
                            </span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* Right Column: Conversation & Details */}
              <div className={cn("flex min-h-[620px] flex-col bg-[#ffffff]", !selectedTicket && "hidden lg:flex")}>
                {!selectedTicket ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-sm text-[#71717a]">
                    <Inbox className="size-8 text-[#d4d4d8]" strokeWidth={1.5} />
                    <p>
                      <span>Выберите обращение слева, чтобы прочитать переписку и ответить пользователю.</span>
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Ticket Header */}
                    <div className="shrink-0 border-b border-[#e4e4e7] bg-[#ffffff] px-5 py-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <button
                            type="button"
                            onClick={() => setSelectedTicketId(null)}
                            aria-label="Назад к списку"
                            className="mt-0.5 grid size-7 place-items-center rounded-lg border border-[#e4e4e7] text-[#52525b] hover:text-[#111113] lg:hidden"
                          >
                            <ArrowLeft className="size-3.5" />
                          </button>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-heading text-base font-semibold text-[#111113]">
                                <span>{selectedTicket.userName}</span>
                              </h3>
                              <span className="text-xs font-semibold text-[#cf0234]">
                                <span>{selectedTicket.ticketNumber}</span>
                              </span>
                              <span className="inline-flex items-center gap-1 rounded border border-[#e4e4e7] bg-[#fafafa] px-1.5 py-0.5 text-[10.5px] font-medium text-[#52525b]">
                                {selectedTicket.source === "telegram" ? (
                                  <TelegramBadgeIcon className="size-2.5" />
                                ) : (
                                  <MessageSquare className="size-2.5" />
                                )}
                                <span>{selectedTicket.source === "telegram" ? "Telegram" : "Виджет"}</span>
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-[#71717a]">
                              <span>
                                {[
                                  selectedTicket.userEmail,
                                  selectedTicket.telegramUsername,
                                  SUPPORT_CATEGORY_LABELS[selectedTicket.category]?.ru,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            </p>
                          </div>
                        </div>

                        {/* Status Switcher */}
                        <div className="flex flex-wrap gap-1">
                          {SUPPORT_TICKET_STATUSES.map((st) => (
                            <button
                              key={st}
                              type="button"
                              disabled={updatingStatusId === selectedTicket.id}
                              onClick={() => void handleTicketStatusChange(selectedTicket.id, st)}
                              className={cn(
                                "rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                                selectedTicket.status === st
                                  ? "border-[#cf0234] bg-[#cf0234] text-[#ffffff]"
                                  : "border-[#e4e4e7] bg-[#ffffff] text-[#52525b] hover:text-[#111113]",
                              )}
                            >
                              <span>{SUPPORT_STATUS_LABELS[st].ru}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Collapsible Tech Context & Details */}
                      <div className="mt-3 border-t border-[#f4f4f5] pt-2.5">
                        <button
                          type="button"
                          onClick={() => setTechDetailsOpen((prev) => !prev)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525b] hover:text-[#111113]"
                        >
                          <span>Техконтекст и детали</span>
                          <ChevronDown
                            className={cn("size-3.5 transition-transform", techDetailsOpen && "rotate-180")}
                          />
                        </button>

                        {techDetailsOpen ? (
                          <div className="mt-2.5 space-y-2.5 rounded-xl border border-[#e4e4e7] bg-[#fafafa] p-3 text-xs">
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                              <div>
                                <span className="text-[#71717a]">Раздел:</span>{" "}
                                <span className="font-mono text-[#111113]">{selectedTicket.pageUrl || "—"}</span>
                              </div>
                              <div>
                                <span className="text-[#71717a]">Тариф:</span>{" "}
                                <span className="font-medium text-[#111113]">
                                  {selectedTicket.techContext.tier || "—"}
                                </span>
                              </div>
                              <div>
                                <span className="text-[#71717a]">Баланс SC:</span>{" "}
                                <span className="font-medium text-[#111113]">
                                  {selectedTicket.techContext.strikeCredits ?? 0} SC
                                </span>
                              </div>
                            </div>

                            {selectedTicket.aiSummary ? (
                              <div className="rounded-lg border border-[#e4e4e7] bg-[#ffffff] p-2.5 text-[11.5px] leading-relaxed text-[#3f3f46]">
                                <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#71717a]">
                                  <span>Выжимка диалога с ИИ</span>
                                </p>
                                <p className="whitespace-pre-wrap">{selectedTicket.aiSummary}</p>
                              </div>
                            ) : null}

                            {selectedTicket.attachments.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {selectedTicket.attachments.map((att) => (
                                  <a
                                    key={att.path}
                                    href={att.signedUrl || "#"}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-md border border-[#e4e4e7] bg-[#ffffff] px-2.5 py-1 text-[11px] font-medium text-[#111113] hover:border-[#cf0234]"
                                  >
                                    <span>{att.name}</span>
                                    <ExternalLink className="size-3 text-[#71717a]" />
                                  </a>
                                ))}
                              </div>
                            ) : null}

                            <pre className="overflow-x-auto rounded-lg border border-[#e4e4e7] bg-[#ffffff] p-2 font-mono text-[11px] text-[#52525b]">
                              {JSON.stringify(selectedTicket.techContext, null, 2)}
                            </pre>
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {/* Message Thread */}
                    <div
                      ref={messagesScrollRef}
                      className="scrollbar-studio min-h-0 flex-1 space-y-3 overflow-y-auto bg-[#ffffff] px-5 py-4"
                    >
                      {loadedThreadForId !== selectedTicket.id ? (
                        <div className="flex items-center gap-2 py-8 text-xs text-[#71717a]">
                          <Loader2 className="size-4 animate-spin text-[#cf0234]" />
                          <span>Загружаем переписку…</span>
                        </div>
                      ) : threadMessages.length === 0 ? (
                        <p className="py-6 text-center text-xs text-[#a1a1aa]">
                          <span>Сообщений пока нет.</span>
                        </p>
                      ) : (
                        threadMessages.map((msg) => {
                          const isAdminMsg = msg.senderRole === "admin";
                          return (
                            <div
                              key={msg.id}
                              className={cn("flex flex-col", isAdminMsg ? "items-end" : "items-start")}
                            >
                              <div
                                className={cn(
                                  "max-w-[82%] rounded-xl px-3.5 py-2.5 text-[13px] leading-relaxed",
                                  isAdminMsg
                                    ? "bg-[#111113] text-[#ffffff]"
                                    : "border border-[#e4e4e7] bg-[#f4f4f5] text-[#111113]",
                                )}
                              >
                                <p className="whitespace-pre-wrap">{msg.content}</p>
                                {msg.attachments.length > 0 ? (
                                  <div className="mt-2 flex flex-wrap gap-2">
                                    {msg.attachments.map((att) =>
                                      att.signedUrl ? (
                                        <a
                                          key={att.path}
                                          href={att.signedUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="block overflow-hidden rounded-lg border border-[#e4e4e7]"
                                        >
                                          {/* eslint-disable-next-line @next/next/no-img-element */}
                                          <img
                                            src={att.signedUrl}
                                            alt={att.name}
                                            className="max-h-44 max-w-[240px] object-cover"
                                          />
                                        </a>
                                      ) : null,
                                    )}
                                  </div>
                                ) : null}
                              </div>
                              <span className="mt-1 px-1 text-[10.5px] text-[#a1a1aa]">
                                {isAdminMsg ? "Команда STRIKE" : selectedTicket.userName} ·{" "}
                                {SHORT_TIME_FORMAT.format(new Date(msg.createdAt))}
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Reply Composer */}
                    <div className="shrink-0 border-t border-[#e4e4e7] bg-[#fafafa] px-4 py-3">
                      <div className="flex items-end gap-2 rounded-xl border border-[#e4e4e7] bg-[#ffffff] px-3 py-2 focus-within:border-[#111113]/40">
                        <textarea
                          rows={2}
                          value={replyDraft}
                          disabled={sendingReply}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              void handleSendReply();
                            }
                          }}
                          placeholder={
                            selectedTicket.source === "telegram"
                              ? `Ответить пользователю в Telegram (@${settings?.telegramBotUsername ?? "strikeplatformsupport_bot"})…`
                              : selectedTicket.userEmail
                                ? `Ответить по обращению (копия уйдёт на ${selectedTicket.userEmail})…`
                                : "Напишите ответ по обращению…"
                          }
                          className="min-h-[38px] max-h-32 flex-1 resize-none border-0 bg-transparent p-0 text-[13px] leading-relaxed text-[#111113] placeholder:text-[#a1a1aa] focus:outline-none focus:ring-0"
                        />
                        <button
                          type="button"
                          disabled={sendingReply || !replyDraft.trim()}
                          onClick={() => void handleSendReply()}
                          aria-label="Отправить ответ"
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#cf0234] px-3 text-xs font-medium text-[#ffffff] transition-colors hover:bg-[#a30128] disabled:cursor-not-allowed disabled:bg-[#e4e4e7] disabled:text-[#a1a1aa]"
                        >
                          {sendingReply ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <ArrowUp className="size-3.5" strokeWidth={2} />
                          )}
                          <span>Отправить</span>
                        </button>
                      </div>
                      <p className="mt-1.5 px-1 text-[11px] text-[#a1a1aa]">
                        <span>
                          {selectedTicket.source === "telegram"
                            ? "Enter — отправить сообщение напрямую в Telegram · Shift+Enter — перенос"
                            : "Enter — сохранить ответ в истории тикета и отправить на Email · Shift+Enter — перенос"}
                        </span>
                      </p>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
