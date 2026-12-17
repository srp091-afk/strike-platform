"use client";

import {
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  Lock,
  Mail,
  MessageCircle,
  Phone,
  Plus,
  RotateCcw,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { crmFetch, formatTaskDueShort, formatWhen, sourceAppearance, taskTypeLabel, trafficLightInfo } from "@/components/crm/crm-api";
import { CustomFieldsEditor } from "@/components/crm/custom-fields-editor";
import { TaskCompleteModal } from "@/components/crm/task-complete-modal";
import { DealComposer, type DealComposerHandle } from "@/components/crm/timeline/deal-composer";
import { DealTaskStickyBar } from "@/components/crm/timeline/deal-task-sticky-bar";
import { DealTimeline } from "@/components/crm/timeline/deal-timeline";
import type {
  CrmFieldDefinition,
  CrmTask,
  CrmTaskType,
  CrmTasksPageResult,
  CrmTeamMember,
} from "@/lib/crm/phase3-types";
import {
  buildTaskPreset,
  computeNextOpenTaskAt,
  rescheduleTomorrow,
  resolveDealTaskBarState,
  type DealTaskPresetKey,
} from "@/lib/crm/task-presets";
import {
  computeTimelineCounts,
  filterTimelineItems,
  getChatSummaryForFeed,
} from "@/lib/crm/timeline-filters";
import type {
  CrmAiSummarySections,
  CrmLinkedConversation,
  CrmTimelineItem,
  CrmTimelineResponse,
  CrmTimelineTab,
} from "@/lib/crm/timeline-types";
import { CRM_CURRENCIES, type CrmContact, type CrmDeal, type CrmPipeline, type CrmStage } from "@/lib/crm/types";
import { canClaimUnassignedDeal, type CrmScope } from "@/lib/team-permissions";

type DealDrawerProps = {
  deal: CrmDeal;
  pipeline: CrmPipeline;
  teamMembers?: CrmTeamMember[];
  dealFieldDefinitions?: CrmFieldDefinition[];
  actorId?: string;
  crmScope?: CrmScope;
  canDeleteDeals?: boolean;
  onClose: () => void;
  onSaveDeal: (
    dealId: string,
    patch: Record<string, unknown>,
    optimistic?: (deal: CrmDeal) => CrmDeal,
  ) => Promise<CrmDeal | null>;
  onPatchDealLocal?: (dealId: string, updater: (deal: CrmDeal) => CrmDeal) => void;
  onMoveDeal: (deal: CrmDeal, targetStage: CrmStage) => void;
  onReopenDeal?: (deal: CrmDeal) => void;
  onDeleteDeal: (dealId: string) => Promise<void>;
  onContactUpdated: (contact: CrmContact) => void;
  onTasksChanged?: () => void;
  telephonyEnabled?: boolean;
};

const TIMELINE_CACHE_MAX = 30;
const timelineCache = new Map<string, CrmTimelineResponse>();
const dealTasksCache = new Map<string, { tasks: CrmTask[]; loadedAt: number }>();

function setCachedTimeline(dealId: string, payload: CrmTimelineResponse) {
  if (timelineCache.has(dealId)) {
    timelineCache.delete(dealId);
  } else if (timelineCache.size >= TIMELINE_CACHE_MAX) {
    const oldestKey = timelineCache.keys().next().value;
    if (oldestKey) timelineCache.delete(oldestKey);
  }
  timelineCache.set(dealId, payload);
}

function setCachedDealTasks(dealId: string, tasks: CrmTask[], loadedAt: number) {
  if (dealTasksCache.has(dealId)) {
    dealTasksCache.delete(dealId);
  } else if (dealTasksCache.size >= TIMELINE_CACHE_MAX) {
    const oldestKey = dealTasksCache.keys().next().value;
    if (oldestKey) dealTasksCache.delete(oldestKey);
  }
  dealTasksCache.set(dealId, { tasks, loadedAt });
}

function appendTimelineItems(
  prev: CrmTimelineItem[],
  incoming: CrmTimelineItem[],
): CrmTimelineItem[] {
  if (incoming.length === 0) return prev;
  const seen = new Set(prev.map((item) => item.id));
  const additions = incoming.filter((item) => !seen.has(item.id));
  if (additions.length === 0) return prev;
  return [...prev, ...additions];
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return copied;
}

export function DealDrawer({
  deal,
  pipeline,
  teamMembers = [],
  dealFieldDefinitions = [],
  actorId,
  crmScope = "all",
  canDeleteDeals = true,
  onClose,
  onSaveDeal,
  onPatchDealLocal,
  onMoveDeal,
  onReopenDeal,
  onDeleteDeal,
  onContactUpdated,
  onTasksChanged,
  telephonyEnabled = false,
}: DealDrawerProps) {
  const cached = timelineCache.get(deal.id);
  const cachedTasks = dealTasksCache.get(deal.id);
  const [title, setTitle] = useState(deal.title);
  const [amount, setAmount] = useState(deal.amount > 0 ? String(deal.amount) : "");
  const [currency, setCurrency] = useState(deal.currency || "USD");
  const [tagDraft, setTagDraft] = useState("");
  const [attributionOpen, setAttributionOpen] = useState(false);
  const [answersOpen, setAnswersOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const [callingPhone, setCallingPhone] = useState(false);
  const [callStatusMsg, setCallStatusMsg] = useState("");

  const [contactName, setContactName] = useState(deal.contact?.name ?? "");
  const [contactPhone, setContactPhone] = useState(deal.contact?.phone ?? "");
  const [contactEmail, setContactEmail] = useState(deal.contact?.email ?? "");
  const [contactCompany, setContactCompany] = useState(deal.contact?.company ?? "");
  const [contactSaving, setContactSaving] = useState(false);

  // Timeline state (Карточка 2.0)
  const [timelineFilter, setTimelineFilter] = useState<CrmTimelineTab>("feed");
  const [allTimelineItems, setAllTimelineItems] = useState<CrmTimelineItem[]>(
    () => cached?.items ?? [],
  );
  const [linkedConversation, setLinkedConversation] = useState<CrmLinkedConversation | null>(
    () => cached?.linkedConversation ?? null,
  );
  const [suggestedConversation, setSuggestedConversation] = useState<CrmLinkedConversation | null>(
    () => cached?.suggestedConversation ?? null,
  );
  const [latestAiSummary, setLatestAiSummary] =
    useState<CrmTimelineResponse["latestAiSummary"]>(() => cached?.latestAiSummary ?? null);
  const [timelineLoading, setTimelineLoading] = useState(!cached);
  const [timelineError, setTimelineError] = useState("");
  const [timelineRefreshNonce, setTimelineRefreshNonce] = useState(0);
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [retranscribingId, setRetranscribingId] = useState<string | null>(null);
  const [openTasks, setOpenTasks] = useState<CrmTask[]>(() => cachedTasks?.tasks ?? []);
  const [tasksLoaded, setTasksLoaded] = useState(() => Boolean(cachedTasks));
  const [taskBarBusy, setTaskBarBusy] = useState<string | null>(null);
  const [completingTask, setCompletingTask] = useState<CrmTask | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(() => cachedTasks?.loadedAt ?? null);
  const composerRef = useRef<DealComposerHandle | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  async function handleCopyPhone() {
    const clean = contactPhone.trim();
    if (!clean) return;
    const ok = await copyTextWithFallback(clean);
    if (!ok) return;
    setCopiedPhone(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedPhone(false);
      copyTimerRef.current = null;
    }, 1600);
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const controller = new AbortController();
    void crmFetch<CrmTasksPageResult>(
      `/api/crm/tasks?dealId=${encodeURIComponent(deal.id)}&bucket=all&limit=25`,
      { signal: controller.signal },
    )
      .then((res) => {
        const fetchedAt = Date.now();
        setOpenTasks(res.tasks);
        setTasksLoaded(true);
        setNowMs(fetchedAt);
        setCachedDealTasks(deal.id, res.tasks, fetchedAt);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [deal.id, timelineRefreshNonce]);

  useEffect(() => {
    const controller = new AbortController();
    void crmFetch<CrmTimelineResponse>(
      `/api/crm/deals/${deal.id}/timeline?filter=all&limit=250`,
      { signal: controller.signal },
    )
      .then((res) => {
        setAllTimelineItems(res.items);
        setLinkedConversation(res.linkedConversation);
        setSuggestedConversation(res.suggestedConversation);
        setLatestAiSummary(res.latestAiSummary);
        setCachedTimeline(deal.id, res);
        setTimelineError("");
        setTimelineLoading(false);
      })
      .catch((err) => {
        if ((err as { name?: string }).name === "AbortError") return;
        setTimelineError(err instanceof Error ? err.message : "Не удалось загрузить ленту.");
        setTimelineLoading(false);
      });
    return () => controller.abort();
  }, [deal.id, deal.stageId, deal.amount, deal.lostReason, timelineRefreshNonce]);

  const countsByFilter = useMemo(
    () => computeTimelineCounts(allTimelineItems),
    [allTimelineItems],
  );
  const visibleTimelineItems = useMemo(
    () => filterTimelineItems(allTimelineItems, timelineFilter),
    [allTimelineItems, timelineFilter],
  );
  const chatSummary = useMemo(
    () => getChatSummaryForFeed(allTimelineItems),
    [allTimelineItems],
  );

  const handleChangeTimelineFilter = useCallback((next: CrmTimelineTab) => {
    setTimelineFilter(next);
    composerRef.current?.syncWithTimelineTab(next);
  }, []);

  const activeStages = pipeline.stages.filter((s) => s.stageType === "active");
  const wonStage = pipeline.stages.find((s) => s.stageType === "won") ?? null;
  const lostStage = pipeline.stages.find((s) => s.stageType === "lost") ?? null;
  const currentStage = pipeline.stages.find((s) => s.id === deal.stageId) ?? null;

  const taskBarState = useMemo(() => {
    if (!tasksLoaded || nowMs === null) {
      return { kind: "hidden" } as const;
    }
    return resolveDealTaskBarState(
      {
        stageType: currentStage?.stageType ?? "active",
        closedAt: deal.closedAt,
      },
      openTasks,
      new Date(nowMs),
    );
  }, [tasksLoaded, nowMs, currentStage?.stageType, deal.closedAt, openTasks]);

  const digits = (contactPhone || "").replace(/\D/g, "");
  const tgHandle = deal.contact?.telegramHandle?.replace(/^@/, "");
  const telegramUrl = tgHandle
    ? `https://t.me/${tgHandle}`
    : digits
      ? `https://t.me/+${digits}`
      : "";

  const src = sourceAppearance(deal.source);
  const utmEntries = Object.entries(deal.utm).filter(([, value]) => Boolean(value));
  const answerItems = deal.answers.items ?? [];
  const extractedEntries = Object.entries(deal.answers.extractedData ?? {});
  const hasFormAnswers =
    answerItems.length > 0 ||
    extractedEntries.length > 0 ||
    Boolean(deal.answers.resultText) ||
    Boolean(deal.answers.eventReason);

  async function commitContactField(patch: {
    name?: string;
    phone?: string | null;
    email?: string | null;
    company?: string | null;
  }) {
    if (contactSaving) return;
    setContactSaving(true);
    try {
      if (deal.contactId) {
        const res = await crmFetch<{ contact: CrmContact }>(`/api/crm/contacts/${deal.contactId}`, {
          method: "PATCH",
          body: JSON.stringify(patch),
        });
        onContactUpdated(res.contact);
      } else {
        const payload = {
          name: contactName.trim() || contactPhone.trim() || contactEmail.trim() || "Без имени",
          phone: contactPhone.trim() || null,
          email: contactEmail.trim() || null,
          company: contactCompany.trim() || null,
        };
        if (!payload.phone && !payload.email && !contactName.trim() && !payload.company) return;
        const created = await crmFetch<{ contact: CrmContact }>("/api/crm/contacts", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        await onSaveDeal(
          deal.id,
          { contactId: created.contact.id },
          (current) => ({ ...current, contactId: created.contact.id, contact: created.contact }),
        );
      }
    } finally {
      setContactSaving(false);
    }
  }

  function addTag() {
    const clean = tagDraft.trim().slice(0, 40);
    if (!clean) return;
    if (deal.tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setTagDraft("");
      return;
    }
    const nextTags = [...deal.tags, clean].slice(0, 20);
    setTagDraft("");
    void onSaveDeal(deal.id, { tags: nextTags }, (item) => ({ ...item, tags: nextTags }));
  }

  function removeTag(tag: string) {
    const nextTags = deal.tags.filter((t) => t !== tag);
    void onSaveDeal(deal.id, { tags: nextTags }, (item) => ({ ...item, tags: nextTags }));
  }

  const bumpTimeline = useCallback(() => {
    setTimelineRefreshNonce((n) => n + 1);
  }, []);

  async function handleSendNote(body: string) {
    setTimelineError("");
    try {
      const res = await crmFetch<{ item: CrmTimelineItem }>(`/api/crm/deals/${deal.id}/notes`, {
        method: "POST",
        body: JSON.stringify({ body }),
      });
      const nextItems = appendTimelineItems(allTimelineItems, [res.item]);
      setAllTimelineItems(nextItems);
      const existing = timelineCache.get(deal.id);
      if (existing) {
        setCachedTimeline(deal.id, {
          ...existing,
          items: nextItems,
          countsByFilter: computeTimelineCounts(nextItems),
        });
      }
      bumpTimeline();
      return true;
    } catch (err) {
      setTimelineError(err instanceof Error ? err.message : "Не удалось сохранить заметку.");
      return false;
    }
  }

  async function handleSendTask(input: {
    type: CrmTaskType;
    title: string;
    dueAt: string;
    assigneeId: string | null;
    assigneeName: string | null;
  }) {
    setTimelineError("");
    try {
      const res = await crmFetch<{ task: CrmTask }>("/api/crm/tasks", {
        method: "POST",
        body: JSON.stringify({
          dealId: deal.id,
          contactId: deal.contactId,
          ...input,
        }),
      });
      const updatedTasks = [...openTasks, res.task].sort(
        (a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt),
      );
      const nextDueAt = computeNextOpenTaskAt(updatedTasks);
      const now = Date.now();
      setOpenTasks(updatedTasks);
      setNowMs(now);
      setCachedDealTasks(deal.id, updatedTasks, now);
      onPatchDealLocal?.(deal.id, (item) => ({
        ...item,
        nextTaskAt: nextDueAt,
      }));
      bumpTimeline();
      onTasksChanged?.();
      return true;
    } catch (err) {
      setTimelineError(err instanceof Error ? err.message : "Не удалось создать задачу.");
      return false;
    }
  }

  async function handleQuickPresetTask(presetKey: DealTaskPresetKey) {
    if (taskBarBusy) return;
    setTimelineError("");
    const now = Date.now();
    const preset = buildTaskPreset(presetKey, new Date(now));
    const assigneeId = deal.ownerId ?? actorId ?? null;
    const assigneeMember = assigneeId
      ? teamMembers.find((m) => m.userId === assigneeId) ?? null
      : null;
    const assigneeName = assigneeMember?.name ?? deal.ownerName ?? null;

    const prevTasks = openTasks;
    const prevNextTaskAt = deal.nextTaskAt;
    const tempId = `optimistic-${now}`;
    const optimisticTask: CrmTask = {
      id: tempId,
      userId: deal.userId,
      dealId: deal.id,
      contactId: deal.contactId,
      assigneeId,
      assigneeName,
      type: preset.type,
      title: preset.title,
      description: null,
      dueAt: preset.dueAt,
      completedAt: null,
      resultNote: null,
      createdBy: actorId ?? null,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
      dealTitle: deal.title,
      stageName: currentStage?.name ?? null,
      stageColor: currentStage?.color ?? null,
      dealAmount: deal.amount,
      dealCurrency: deal.currency,
      contactName: deal.contact?.name ?? null,
      contactPhone: deal.contact?.phone ?? null,
    };

    const optimisticList = [...prevTasks, optimisticTask].sort(
      (a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt),
    );
    setTaskBarBusy(`preset:${presetKey}`);
    setNowMs(now);
    setOpenTasks(optimisticList);
    setCachedDealTasks(deal.id, optimisticList, now);
    onPatchDealLocal?.(deal.id, (item) => ({
      ...item,
      nextTaskAt: computeNextOpenTaskAt(optimisticList),
    }));

    try {
      const res = await crmFetch<{ task: CrmTask }>("/api/crm/tasks", {
        method: "POST",
        body: JSON.stringify({
          dealId: deal.id,
          contactId: deal.contactId,
          type: preset.type,
          title: preset.title,
          dueAt: preset.dueAt,
          assigneeId,
          assigneeName,
        }),
      });
      const committed = optimisticList
        .map((t) => (t.id === tempId ? res.task : t))
        .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
      const committedAt = Date.now();
      setNowMs(committedAt);
      setOpenTasks(committed);
      setCachedDealTasks(deal.id, committed, committedAt);
      onPatchDealLocal?.(deal.id, (item) => ({
        ...item,
        nextTaskAt: computeNextOpenTaskAt(committed),
      }));
      bumpTimeline();
      onTasksChanged?.();
    } catch (err) {
      setOpenTasks(prevTasks);
      setCachedDealTasks(deal.id, prevTasks, now);
      onPatchDealLocal?.(deal.id, (item) => ({
        ...item,
        nextTaskAt: prevNextTaskAt,
      }));
      setTimelineError(err instanceof Error ? err.message : "Не удалось создать задачу.");
    } finally {
      setTaskBarBusy(null);
    }
  }

  async function handleCompleteOverdueTask(task: CrmTask) {
    if (taskBarBusy) return;
    setTimelineError("");
    const prevTasks = openTasks;
    const prevNextTaskAt = deal.nextTaskAt;
    const remaining = prevTasks.filter((t) => t.id !== task.id);
    const now = Date.now();

    setTaskBarBusy("complete");
    setNowMs(now);
    setOpenTasks(remaining);
    setCachedDealTasks(deal.id, remaining, now);
    onPatchDealLocal?.(deal.id, (item) => ({
      ...item,
      nextTaskAt: computeNextOpenTaskAt(remaining),
    }));

    try {
      const res = await crmFetch<{ task: CrmTask; nextTaskAt: string | null }>(
        `/api/crm/tasks/${task.id}/complete`,
        {
          method: "POST",
          body: JSON.stringify({}),
        },
      );
      const committedAt = Date.now();
      setNowMs(committedAt);
      setCachedDealTasks(deal.id, remaining, committedAt);
      onPatchDealLocal?.(deal.id, (item) => ({
        ...item,
        nextTaskAt: res.nextTaskAt,
      }));
      bumpTimeline();
      onTasksChanged?.();
    } catch (err) {
      setOpenTasks(prevTasks);
      setCachedDealTasks(deal.id, prevTasks, now);
      onPatchDealLocal?.(deal.id, (item) => ({
        ...item,
        nextTaskAt: prevNextTaskAt,
      }));
      setTimelineError(err instanceof Error ? err.message : "Не удалось завершить задачу.");
    } finally {
      setTaskBarBusy(null);
    }
  }

  async function handleRescheduleTomorrow(task: CrmTask) {
    if (taskBarBusy) return;
    setTimelineError("");
    const prevTasks = openTasks;
    const prevNextTaskAt = deal.nextTaskAt;
    const now = Date.now();
    const nextDueAt = rescheduleTomorrow(new Date(now)).toISOString();
    const optimisticList = prevTasks
      .map((t) => (t.id === task.id ? { ...t, dueAt: nextDueAt } : t))
      .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));

    setTaskBarBusy("reschedule");
    setNowMs(now);
    setOpenTasks(optimisticList);
    setCachedDealTasks(deal.id, optimisticList, now);
    onPatchDealLocal?.(deal.id, (item) => ({
      ...item,
      nextTaskAt: computeNextOpenTaskAt(optimisticList),
    }));

    try {
      const res = await crmFetch<{ task: CrmTask }>(`/api/crm/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ dueAt: nextDueAt }),
      });
      const committed = optimisticList
        .map((t) => (t.id === task.id ? res.task : t))
        .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
      const committedAt = Date.now();
      setNowMs(committedAt);
      setOpenTasks(committed);
      setCachedDealTasks(deal.id, committed, committedAt);
      onPatchDealLocal?.(deal.id, (item) => ({
        ...item,
        nextTaskAt: computeNextOpenTaskAt(committed),
      }));
      bumpTimeline();
      onTasksChanged?.();
    } catch (err) {
      setOpenTasks(prevTasks);
      setCachedDealTasks(deal.id, prevTasks, now);
      onPatchDealLocal?.(deal.id, (item) => ({
        ...item,
        nextTaskAt: prevNextTaskAt,
      }));
      setTimelineError(err instanceof Error ? err.message : "Не удалось перенести задачу.");
    } finally {
      setTaskBarBusy(null);
    }
  }

  async function handleSendVoiceNote(blob: Blob, durationSec: number) {
    setTimelineError("");
    try {
      const form = new FormData();
      form.append("audio", blob, "voice-note.webm");
      form.append("durationSec", String(durationSec));
      const res = await crmFetch<{ item: CrmTimelineItem }>(`/api/crm/deals/${deal.id}/voice-notes`, {
        method: "POST",
        body: form,
      });
      const nextItems = appendTimelineItems(allTimelineItems, [res.item]);
      setAllTimelineItems(nextItems);
      const existing = timelineCache.get(deal.id);
      if (existing) {
        setCachedTimeline(deal.id, {
          ...existing,
          items: nextItems,
          countsByFilter: computeTimelineCounts(nextItems),
        });
      }
      bumpTimeline();
      return true;
    } catch (err) {
      setTimelineError(
        err instanceof Error ? err.message : "Не удалось сохранить голосовую заметку.",
      );
      return false;
    }
  }

  async function handleUploadFiles(files: File[]) {
    if (files.length === 0 || uploadingFiles) return;
    setTimelineError("");
    setUploadingFiles(true);
    try {
      const form = new FormData();
      for (const file of files) {
        form.append("files", file);
      }
      const res = await crmFetch<{ items: CrmTimelineItem[] }>(`/api/crm/deals/${deal.id}/files`, {
        method: "POST",
        body: form,
      });
      const nextItems = appendTimelineItems(allTimelineItems, res.items);
      setAllTimelineItems(nextItems);
      const existing = timelineCache.get(deal.id);
      if (existing) {
        setCachedTimeline(deal.id, {
          ...existing,
          items: nextItems,
          countsByFilter: computeTimelineCounts(nextItems),
        });
      }
      bumpTimeline();
    } catch (err) {
      setTimelineError(err instanceof Error ? err.message : "Не удалось загрузить файл.");
    } finally {
      setUploadingFiles(false);
    }
  }

  async function handleSendChatReply(text: string) {
    setTimelineError("");
    try {
      const res = await crmFetch<{ item: CrmTimelineItem }>(`/api/crm/deals/${deal.id}/reply`, {
        method: "POST",
        body: JSON.stringify({ text }),
      });
      const nextItems = appendTimelineItems(allTimelineItems, [res.item]);
      setAllTimelineItems(nextItems);
      const existing = timelineCache.get(deal.id);
      if (existing) {
        setCachedTimeline(deal.id, {
          ...existing,
          items: nextItems,
          countsByFilter: computeTimelineCounts(nextItems),
        });
      }
      bumpTimeline();
      return true;
    } catch (err) {
      setTimelineError(err instanceof Error ? err.message : "Не удалось отправить ответ.");
      return false;
    }
  }

  async function handleLinkConversation(conversationId: string | null) {
    setTimelineError("");
    try {
      const res = await crmFetch<{
        conversationId: string | null;
        linkedConversation: CrmLinkedConversation | null;
      }>(`/api/crm/deals/${deal.id}/conversation`, {
        method: "PATCH",
        body: JSON.stringify({ conversationId }),
      });
      setLinkedConversation(res.linkedConversation);
      if (conversationId) setSuggestedConversation(null);
      const existing = timelineCache.get(deal.id);
      if (existing) {
        setCachedTimeline(deal.id, {
          ...existing,
          linkedConversation: res.linkedConversation,
          suggestedConversation: conversationId ? null : existing.suggestedConversation,
        });
      }
      bumpTimeline();
    } catch (err) {
      setTimelineError(err instanceof Error ? err.message : "Не удалось привязать диалог.");
    }
  }

  async function handleDeleteActivity(activityId: string) {
    setTimelineError("");
    const prev = allTimelineItems;
    const nextItems = prev.filter((item) => item.id !== activityId);
    setAllTimelineItems(nextItems);
    const existing = timelineCache.get(deal.id);
    if (existing) {
      setCachedTimeline(deal.id, {
        ...existing,
        items: nextItems,
        countsByFilter: computeTimelineCounts(nextItems),
      });
    }
    try {
      await crmFetch(`/api/crm/deals/${deal.id}/activities/${activityId}`, {
        method: "DELETE",
      });
      bumpTimeline();
    } catch (err) {
      setAllTimelineItems(prev);
      if (existing) setCachedTimeline(deal.id, existing);
      setTimelineError(err instanceof Error ? err.message : "Не удалось удалить запись.");
    }
  }

  async function handleRetranscribeVoice(activityId: string) {
    setTimelineError("");
    setRetranscribingId(activityId);
    try {
      await crmFetch<{ item: CrmTimelineItem }>(
        `/api/crm/deals/${deal.id}/activities/${activityId}`,
        {
          method: "PATCH",
          body: JSON.stringify({ action: "retranscribe" }),
        },
      );
      bumpTimeline();
    } catch (err) {
      setTimelineError(err instanceof Error ? err.message : "Не удалось расшифровать аудио.");
    } finally {
      setRetranscribingId(null);
    }
  }

  async function handleGenerateSummary() {
    if (generatingSummary) return;
    setTimelineError("");
    setGeneratingSummary(true);
    try {
      const res = await crmFetch<{
        summary: {
          id: string;
          createdAt: string;
          authorName: string | null;
          sections: CrmAiSummarySections;
        };
      }>(`/api/crm/deals/${deal.id}/ai-summary`, { method: "POST" });
      setLatestAiSummary(res.summary);
      const existing = timelineCache.get(deal.id);
      if (existing) {
        setCachedTimeline(deal.id, {
          ...existing,
          latestAiSummary: res.summary,
        });
      }
    } catch (err) {
      setTimelineError(err instanceof Error ? err.message : "Не удалось создать AI-сводку.");
    } finally {
      setGeneratingSummary(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex justify-end">
      <button
        type="button"
        aria-label="Закрыть карточку сделки"
        className="absolute inset-0 bg-zinc-950/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside className="studio-ink relative flex h-full w-full max-w-[980px] flex-col overflow-hidden bg-white text-zinc-950 shadow-2xl">
        {/* Шапка карточки */}
        <header className="flex items-start justify-between gap-4 border-b border-zinc-200/80 px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${src.tone}`}
              >
                <span>{src.label}</span>
              </span>
              {deal.sourceLabel ? (
                <span className="text-[12px] text-zinc-500">{deal.sourceLabel}</span>
              ) : null}
              {currentStage?.stageType === "won" ? (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                  <span>Успешно</span>
                </span>
              ) : null}
              {currentStage?.stageType === "lost" ? (
                <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-[#cf0234]">
                  <span>{deal.lostReason ? `Отказ: ${deal.lostReason}` : "Отказ"}</span>
                </span>
              ) : null}
            </div>

            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => {
                const clean = title.trim();
                if (!clean || clean === deal.title) {
                  setTitle(deal.title);
                  return;
                }
                void onSaveDeal(deal.id, { title: clean }, (item) => ({ ...item, title: clean }));
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") (event.target as HTMLInputElement).blur();
              }}
              className="mt-1 w-full rounded-lg border border-transparent px-1.5 py-0.5 -mx-1.5 text-[19px] font-semibold tracking-tight text-zinc-950 outline-none transition-colors hover:border-zinc-200 focus:border-zinc-300"
            />
          </div>

          <button
            type="button"
            aria-label="Закрыть"
            onClick={onClose}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Плашка закрытой сделки и возврат в работу */}
        {currentStage && currentStage.stageType !== "active" ? (
          <div
            className={`flex flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5 ${
              currentStage.stageType === "won"
                ? "border-emerald-200/80 bg-emerald-50/60"
                : "border-rose-200/80 bg-rose-50/60"
            }`}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-[12.5px]">
              <span
                className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${
                  currentStage.stageType === "won"
                    ? "bg-emerald-600 text-white"
                    : "bg-[#cf0234] text-white"
                }`}
              >
                <span>{currentStage.stageType === "won" ? "Успешно" : "Отказ"}</span>
              </span>
              {currentStage.stageType === "lost" && deal.lostReason ? (
                <span className="font-medium text-zinc-900">
                  <span>{deal.lostReason}</span>
                </span>
              ) : null}
              {deal.closedAt ? (
                <span className="text-[12px] text-zinc-500">
                  <span>Закрыта {formatWhen(deal.closedAt, nowMs)}</span>
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => {
                if (onReopenDeal) {
                  onReopenDeal(deal);
                } else if (activeStages[0]) {
                  onMoveDeal(deal, activeStages[0]);
                }
              }}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-[12px] font-medium text-zinc-900 shadow-2xs transition-colors hover:border-zinc-300 hover:text-[#cf0234]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Вернуть в работу</span>
            </button>
          </div>
        ) : null}

        {/* Прогресс-бар этапов воронки */}
        <div className="border-b border-zinc-200/80 bg-zinc-50/70 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {activeStages.map((stage) => {
              const isCurrent = deal.stageId === stage.id;
              return (
                <button
                  key={stage.id}
                  type="button"
                  onClick={() => {
                    if (stage.id !== deal.stageId) onMoveDeal(deal, stage);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-all ${
                    isCurrent
                      ? "border-zinc-900 bg-zinc-900 text-white shadow-xs"
                      : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: stage.color }}
                  />
                  <span>{stage.name}</span>
                </button>
              );
            })}

            {wonStage ? (
              <button
                type="button"
                onClick={() => {
                  if (wonStage.id !== deal.stageId) onMoveDeal(deal, wonStage);
                }}
                className={`ml-auto inline-flex items-center rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  deal.stageId === wonStage.id
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                }`}
              >
                <span>{wonStage.name}</span>
              </button>
            ) : null}

            {lostStage ? (
              <button
                type="button"
                onClick={() => {
                  if (lostStage.id !== deal.stageId) onMoveDeal(deal, lostStage);
                }}
                className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  deal.stageId === lostStage.id
                    ? "border-[#cf0234] bg-[#cf0234] text-white"
                    : "border-rose-200 bg-rose-50 text-[#cf0234] hover:bg-rose-100"
                }`}
              >
                <span>{lostStage.name}</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Двухколоночный корпус Карточки 2.0 */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[330px_1fr] lg:overflow-hidden">
          {/* Левая колонка: структура сделки, контакт, атрибуция */}
          <div className="space-y-5 border-b border-zinc-200/80 p-5 lg:overflow-y-auto lg:border-b-0 lg:border-r">
            <section>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <span>Бюджет</span>
              </p>
              <div className="mt-2 flex items-center gap-2">
                <input
                  value={amount}
                  inputMode="decimal"
                  placeholder="0"
                  onChange={(event) => setAmount(event.target.value)}
                  onBlur={() => {
                    const parsed = amount.trim()
                      ? Number(amount.replace(/\s+/g, "").replace(",", "."))
                      : 0;
                    const nextAmount = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
                    if (nextAmount === deal.amount) return;
                    void onSaveDeal(deal.id, { amount: nextAmount }, (item) => ({
                      ...item,
                      amount: nextAmount,
                    }));
                  }}
                  className="h-9 flex-1 rounded-xl border border-zinc-200 bg-white px-3 text-[14px] font-semibold text-zinc-950 outline-none"
                />
                <select
                  aria-label="Валюта"
                  value={currency}
                  onChange={(event) => {
                    const next = event.target.value;
                    setCurrency(next);
                    void onSaveDeal(deal.id, { currency: next }, (item) => ({
                      ...item,
                      currency: next,
                    }));
                  }}
                  className="h-9 rounded-xl border border-zinc-200 bg-white px-2.5 text-[13px] font-medium text-zinc-900 outline-none"
                >
                  {CRM_CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </div>
            </section>

            <section>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  <span>Ответственный</span>
                </p>
                {actorId && canClaimUnassignedDeal({ crmScope, dealOwnerId: deal.ownerId }) ? (
                  <button
                    type="button"
                    onClick={() => {
                      const self = teamMembers.find((m) => m.userId === actorId) ?? null;
                      void onSaveDeal(
                        deal.id,
                        { ownerId: actorId, ownerName: self?.name ?? null },
                        (item) => ({
                          ...item,
                          ownerId: actorId,
                          ownerName: self?.name ?? item.ownerName,
                        }),
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#cf0234] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#b5022d]"
                  >
                    <UserCheck className="h-3 w-3" />
                    <span>Взять в работу</span>
                  </button>
                ) : null}
              </div>
              <div className="mt-2 flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-2.5">
                <UserCheck className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                <select
                  aria-label="Ответственный менеджер"
                  value={deal.ownerId ?? ""}
                  onChange={(e) => {
                    const nextId = e.target.value || null;
                    const member = teamMembers.find((m) => m.userId === nextId) ?? null;
                    void onSaveDeal(
                      deal.id,
                      { ownerId: nextId, ownerName: member?.name ?? null },
                      (item) => ({ ...item, ownerId: nextId, ownerName: member?.name ?? null }),
                    );
                  }}
                  className="h-9 w-full border-0 bg-transparent text-[13px] font-medium text-zinc-900 outline-none"
                >
                  <option value="">Не назначен</option>
                  {teamMembers.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            </section>

            <CustomFieldsEditor
              definitions={dealFieldDefinitions}
              values={deal.customFields}
              onSavePatch={async (patch) => {
                await onSaveDeal(
                  deal.id,
                  { customFields: patch },
                  (item) => ({
                    ...item,
                    customFields: { ...item.customFields, ...patch },
                  }),
                );
              }}
            />

            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  <span>Контакт</span>
                </p>
                {contactSaving ? (
                  <span className="text-[11px] text-zinc-400">Сохранение…</span>
                ) : null}
              </div>

              {deal.isLockedByPlan ? (
                <div className="space-y-2.5 rounded-xl border border-rose-200/90 bg-rose-50/50 p-3.5">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#cf0234]">
                    <Lock className="h-3 w-3" />
                    <span>Лимит 10 бесплатных заявок исчерпан</span>
                  </span>
                  <div className="space-y-1 select-none text-[13px] text-zinc-500 blur-[3.5px]" aria-hidden="true">
                    <p>+7 (999) 555-35-35</p>
                    <p>client@example.com</p>
                  </div>
                  <p className="text-[12px] leading-5 text-zinc-600">
                    <span>Заявка сохранена. Подключите тариф Starter или выше, чтобы мгновенно открыть контакты этого клиента.</span>
                  </p>
                  <Link
                    href="/dashboard/billing?tab=sites"
                    className="inline-flex h-9 w-full items-center justify-center rounded-xl bg-[#cf0234] px-3 text-[12.5px] font-semibold text-white transition hover:bg-[#b8022e]"
                  >
                    <span>Открыть контакты — от $15/мес</span>
                  </Link>
                </div>
              ) : (
                <>
                  <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50/50 p-3">
                    <input
                      value={contactName}
                      placeholder="Имя клиента"
                      onChange={(event) => setContactName(event.target.value)}
                      onBlur={() => {
                        if (contactName.trim() !== (deal.contact?.name ?? "")) {
                          void commitContactField({ name: contactName.trim() });
                        }
                      }}
                      className="h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 text-[13px] font-medium text-zinc-950 outline-none"
                    />
                    <div className="group flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5 focus-within:border-zinc-300">
                      <Phone className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      <input
                        value={contactPhone}
                        placeholder="Телефон"
                        onChange={(event) => setContactPhone(event.target.value)}
                        onBlur={() => {
                          if (contactPhone.trim() !== (deal.contact?.phone ?? "")) {
                            void commitContactField({ phone: contactPhone.trim() || null });
                          }
                        }}
                        className="h-8 min-w-0 flex-1 border-0 bg-transparent text-[13px] text-zinc-900 outline-none"
                      />
                      {contactPhone.trim() ? (
                        <button
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => void handleCopyPhone()}
                          aria-label={copiedPhone ? "Номер скопирован" : "Скопировать номер"}
                          title={copiedPhone ? "Скопировано" : "Скопировать номер"}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] transition-all ${
                            copiedPhone
                              ? "bg-emerald-50 font-medium text-emerald-700 opacity-100"
                              : "text-zinc-400 opacity-0 hover:bg-zinc-100 hover:text-zinc-800 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                          }`}
                        >
                          {copiedPhone ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                              <span>Скопировано</span>
                            </>
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      ) : null}
                    </div>
                    <label className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5">
                      <Mail className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      <input
                        value={contactEmail}
                        placeholder="Email"
                        onChange={(event) => setContactEmail(event.target.value)}
                        onBlur={() => {
                          if (contactEmail.trim() !== (deal.contact?.email ?? "")) {
                            void commitContactField({ email: contactEmail.trim() || null });
                          }
                        }}
                        className="h-8 w-full border-0 bg-transparent text-[13px] text-zinc-900 outline-none"
                      />
                    </label>
                    <label className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5">
                      <Building2 className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      <input
                        value={contactCompany}
                        placeholder="Компания"
                        onChange={(event) => setContactCompany(event.target.value)}
                        onBlur={() => {
                          if (contactCompany.trim() !== (deal.contact?.company ?? "")) {
                            void commitContactField({ company: contactCompany.trim() || null });
                          }
                        }}
                        className="h-8 w-full border-0 bg-transparent text-[13px] text-zinc-900 outline-none"
                      />
                    </label>
                  </div>

                  {digits || telegramUrl || contactPhone ? (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap gap-1.5">
                        {contactPhone ? (
                          telephonyEnabled ? (
                            <button
                              type="button"
                              disabled={callingPhone}
                              onClick={() => {
                                setCallStatusMsg("");
                                setCallingPhone(true);
                                void crmFetch("/api/crm/telephony/call", {
                                  method: "POST",
                                  body: JSON.stringify({
                                    phone: contactPhone,
                                    dealId: deal.id,
                                    contactId: deal.contactId,
                                  }),
                                })
                                  .then(() => {
                                    setCallStatusMsg("Исходящий вызов инициирован…");
                                    bumpTimeline();
                                  })
                                  .catch((err) => {
                                    setCallStatusMsg(
                                      err instanceof Error ? err.message : "Не удалось позвонить.",
                                    );
                                  })
                                  .finally(() => setCallingPhone(false));
                              }}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#cf0234] px-2.5 text-[12px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-50"
                            >
                              <Phone className="h-3.5 w-3.5" />
                              <span>{callingPhone ? "Набор…" : "Позвонить"}</span>
                            </button>
                          ) : (
                            <a
                              href={`tel:${contactPhone.replace(/\s+/g, "")}`}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-zinc-900 px-2.5 text-[12px] font-medium text-white hover:bg-zinc-800"
                            >
                              <Phone className="h-3.5 w-3.5" />
                              <span>Позвонить</span>
                            </a>
                          )
                        ) : null}
                        {digits ? (
                          <a
                            href={`https://wa.me/${digits}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#25D366] px-2.5 text-[12px] font-medium text-white"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            <span>WhatsApp</span>
                          </a>
                        ) : null}
                        {telegramUrl ? (
                          <a
                            href={telegramUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#229ED9] px-2.5 text-[12px] font-medium text-white"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            <span>Telegram</span>
                          </a>
                        ) : null}
                      </div>
                      {callStatusMsg ? (
                        <p className="text-[11.5px] text-zinc-600">
                          <span>{callStatusMsg}</span>
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
            </section>

            <section>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <span>Теги</span>
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {deal.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[12px] text-zinc-800"
                  >
                    <span>{tag}</span>
                    <button
                      type="button"
                      onClick={() => removeTag(tag)}
                      className="text-zinc-400 hover:text-[#cf0234]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="mt-2 flex gap-1.5">
                <input
                  value={tagDraft}
                  placeholder="Добавить тег…"
                  onChange={(event) => setTagDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addTag();
                    }
                  }}
                  className="h-8 flex-1 rounded-lg border border-zinc-200 px-2.5 text-[12.5px] outline-none"
                />
                <button
                  type="button"
                  onClick={addTag}
                  className="grid h-8 w-8 place-items-center rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </section>

            {hasFormAnswers ? (
              <section className="rounded-xl border border-zinc-200/80">
                <button
                  type="button"
                  onClick={() => setAnswersOpen((prev) => !prev)}
                  className="flex w-full items-center justify-between px-3 py-2.5 text-left text-[12.5px] font-medium text-zinc-800"
                >
                  <span>Ответы формы / квиза</span>
                  {answersOpen ? (
                    <ChevronUp className="h-4 w-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-zinc-400" />
                  )}
                </button>
                {answersOpen ? (
                  <div className="space-y-2.5 border-t border-zinc-100 px-3 py-2.5 text-[12px] text-zinc-700">
                    {deal.answers.eventReason ? (
                      <div>
                        <p className="text-[11px] text-zinc-400">Причина передачи</p>
                        <p className="font-medium text-zinc-900">{deal.answers.eventReason}</p>
                      </div>
                    ) : null}
                    {deal.answers.resultText ? (
                      <div>
                        <p className="text-[11px] text-zinc-400">Итог расчёта</p>
                        <p className="whitespace-pre-wrap">{deal.answers.resultText}</p>
                      </div>
                    ) : null}
                    {answerItems.map((item, idx) => (
                      <div key={`${item.questionId}-${idx}`}>
                        <p className="text-[11px] text-zinc-400">{item.questionTitle || "Вопрос"}</p>
                        <p className="text-zinc-900">{item.answerText || "—"}</p>
                        {item.fileUrl ? (
                          <a
                            href={item.fileUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#cf0234]"
                          >
                            <FileText className="h-3 w-3" />
                            <span>{item.fileName || "Файл"}</span>
                          </a>
                        ) : null}
                      </div>
                    ))}
                    {answerItems.length === 0 &&
                      extractedEntries.map(([key, value]) => (
                        <div key={key}>
                          <p className="text-[11px] text-zinc-400">{key}</p>
                          <p className="text-zinc-900">{value}</p>
                        </div>
                      ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            <section className="rounded-xl border border-zinc-200/80">
              <button
                type="button"
                onClick={() => setAttributionOpen((prev) => !prev)}
                className="flex w-full items-center justify-between px-3 py-2.5 text-left text-[12.5px] font-medium text-zinc-800"
              >
                <span>Источник и UTM</span>
                {attributionOpen ? (
                  <ChevronUp className="h-4 w-4 text-zinc-400" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-zinc-400" />
                )}
              </button>
              {attributionOpen ? (
                <div className="space-y-1.5 border-t border-zinc-100 px-3 py-2.5 text-[12px] text-zinc-600">
                  <p>
                    <span className="text-zinc-400">Источник: </span>
                    <span>
                      {deal.answers.siteId ? (
                        <Link
                          href={`/funnels/${deal.answers.siteId}`}
                          className="font-medium text-zinc-900 underline-offset-2 hover:underline"
                        >
                          {deal.sourceLabel || src.label}
                        </Link>
                      ) : (
                        deal.sourceLabel || src.label
                      )}
                    </span>
                  </p>
                  {deal.answers.bonusTitle ? (
                    <p>
                      <span className="text-zinc-400">Бонус: </span>
                      <span>{deal.answers.bonusTitle}</span>
                    </p>
                  ) : null}
                  {deal.answers.pageUrl ? (
                    <p className="truncate">
                      <span className="text-zinc-400">Страница: </span>
                      <span>{deal.answers.pageUrl}</span>
                    </p>
                  ) : null}
                  {utmEntries.map(([key, value]) => (
                    <p key={key}>
                      <span className="text-zinc-400">{key}: </span>
                      <span>{value}</span>
                    </p>
                  ))}
                  {utmEntries.length === 0 && !deal.answers.pageUrl && !deal.answers.bonusTitle ? (
                    <p className="text-zinc-400">UTM-метки отсутствуют.</p>
                  ) : null}
                </div>
              ) : null}
            </section>

            {canDeleteDeals ? (
              <div className="pt-1">
                {confirmDelete ? (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void onDeleteDeal(deal.id)}
                      className="rounded-lg bg-[#cf0234] px-3 py-1.5 text-[12.5px] font-medium text-white"
                    >
                      <span>Подтвердить удаление</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="text-[12.5px] text-zinc-500"
                    >
                      <span>Отмена</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 text-[12.5px] text-zinc-400 hover:text-[#cf0234]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Удалить сделку</span>
                  </button>
                )}
              </div>
            ) : null}
          </div>

          {/* Правая колонка: единый таймлайн событий + док-бар задач + мультимодальный композер */}
          <div className="flex min-h-[460px] flex-col overflow-hidden bg-white">
            {openTasks[0] && taskBarState.kind !== "overdue" ? (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 bg-zinc-50/70 px-5 py-2.5">
                <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      trafficLightInfo(openTasks[0].dueAt, nowMs).dotClass
                    }`}
                  />
                  <span className="truncate font-medium text-zinc-900">
                    {taskTypeLabel(openTasks[0].type)}: {openTasks[0].title}
                  </span>
                  <span className="shrink-0 text-zinc-500">
                    · {formatTaskDueShort(openTasks[0].dueAt, nowMs)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setCompletingTask(openTasks[0]!)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11.5px] font-medium text-zinc-900 hover:border-zinc-300"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Выполнить</span>
                </button>
              </div>
            ) : null}

            <DealTimeline
              filter={timelineFilter}
              items={visibleTimelineItems}
              countsByFilter={countsByFilter}
              latestAiSummary={latestAiSummary}
              linkedConversation={linkedConversation}
              chatSummary={chatSummary}
              suggestedConversation={suggestedConversation}
              loading={timelineLoading}
              generatingSummary={generatingSummary}
              retranscribingId={retranscribingId}
              error={timelineError}
              onChangeFilter={handleChangeTimelineFilter}
              onGenerateSummary={() => void handleGenerateSummary()}
              onLinkSuggestedConversation={(convId) => void handleLinkConversation(convId)}
              onDeleteActivity={(actId) => void handleDeleteActivity(actId)}
              onRetranscribeVoice={(actId) => void handleRetranscribeVoice(actId)}
              onDropFiles={(dropped) => void handleUploadFiles(dropped)}
            />

            <DealTaskStickyBar
              state={taskBarState}
              nowMs={nowMs}
              busyAction={taskBarBusy}
              onSelectPreset={(preset) => void handleQuickPresetTask(preset)}
              onOpenCustomTask={() => composerRef.current?.openTaskComposer()}
              onCompleteTask={(task) => void handleCompleteOverdueTask(task)}
              onRescheduleTomorrow={(task) => void handleRescheduleTomorrow(task)}
            />

            <DealComposer
              composerRef={composerRef}
              dealId={deal.id}
              dealOwnerId={deal.ownerId}
              teamMembers={teamMembers}
              linkedConversation={linkedConversation}
              uploadingFiles={uploadingFiles}
              onSendNote={handleSendNote}
              onSendTask={handleSendTask}
              onSendVoiceNote={handleSendVoiceNote}
              onUploadFiles={handleUploadFiles}
              onSendChatReply={handleSendChatReply}
              onLinkConversation={handleLinkConversation}
            />
          </div>
        </div>
      </aside>

      {completingTask ? (
        <TaskCompleteModal
          task={completingTask}
          teamMembers={teamMembers}
          onClose={() => setCompletingTask(null)}
          onCompleted={(res) => {
            const completedId = completingTask.id;
            const remaining = openTasks.filter((t) => t.id !== completedId);
            const updatedAt = Date.now();
            setCompletingTask(null);
            setOpenTasks(remaining);
            setNowMs(updatedAt);
            setCachedDealTasks(deal.id, remaining, updatedAt);
            onPatchDealLocal?.(deal.id, (item) => ({
              ...item,
              nextTaskAt: res.nextTaskAt,
            }));
            bumpTimeline();
            onTasksChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}
