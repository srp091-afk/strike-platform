"use client";

import {
  ArrowUpRight,
  Bot,
  Building2,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  FileText,
  FolderKanban,
  ListChecks,
  Loader2,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Phone,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  User,
  UserCheck,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CrmApiError, crmFetch, formatTaskDueShort, formatWhen, sourceAppearance, taskTypeLabel, trafficLightInfo } from "@/components/crm/crm-api";
import { CustomFieldsEditor } from "@/components/crm/custom-fields-editor";
import { DealChecklistPanel } from "@/components/crm/deal-checklist-panel";
import { DealPaymentsPanel } from "@/components/crm/deal-payments-panel";
import { DeleteDealModal } from "@/components/crm/delete-deal-modal";
import {
  HandoffDealModal,
  type HandoffModalConfirmPayload,
} from "@/components/crm/handoff-deal-modal";
import { TaskCompleteModal } from "@/components/crm/task-complete-modal";
import { useHideSupportWidget } from "@/components/support/use-hide-support-widget";
import { toast } from "@/components/ui/toaster";
import { DealComposer, type DealComposerHandle } from "@/components/crm/timeline/deal-composer";
import { DealTaskStickyBar } from "@/components/crm/timeline/deal-task-sticky-bar";
import { DealTimeline } from "@/components/crm/timeline/deal-timeline";
import {
  computeProjectDeadlineState,
  filterPipelinesByKind,
  todayIsoDate,
} from "@/lib/crm/projects";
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
import {
  formatCurrencyOptionLabel,
  getCurrencySelectCodes,
} from "@/lib/crm/normalize";
import { humanizeDetailKey } from "@/lib/crm/csv";
import { type CrmContact, type CrmDeal, type CrmPipeline, type CrmStage } from "@/lib/crm/types";
import { formatMoney } from "@/lib/crm/normalize";
import { formatDealDate, localizeDefaultCrmLabel } from "@/lib/i18n";
import { formatBookingDateTime } from "@/lib/funnels/calendar-booking";
import { useI18n } from "@/lib/i18n/locale-provider";
import { canClaimUnassignedDeal, type CrmScope } from "@/lib/team-permissions";

type DealDrawerProps = {
  deal: CrmDeal;
  pipeline: CrmPipeline;
  allPipelines?: CrmPipeline[];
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
  onOpenRelatedDeal?: (dealId: string) => void;
  onHandoffCreated?: (project: CrmDeal) => void;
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
  allPipelines = [],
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
  onOpenRelatedDeal,
  onHandoffCreated,
  telephonyEnabled = false,
}: DealDrawerProps) {
  useHideSupportWidget(true);
  const { locale, t } = useI18n();
  const effectivePipeline = useMemo(
    () => allPipelines.find((p) => p.id === deal.pipelineId) ?? pipeline,
    [allPipelines, deal.pipelineId, pipeline],
  );
  const isProject = effectivePipeline.kind === "projects";
  const sameKindPipelines = useMemo(
    () =>
      filterPipelinesByKind(
        allPipelines.length > 0 ? allPipelines : [effectivePipeline],
        effectivePipeline.kind,
      ),
    [allPipelines, effectivePipeline],
  );
  const projectPipelines = useMemo(
    () =>
      filterPipelinesByKind(
        allPipelines.length > 0 ? allPipelines : [effectivePipeline],
        "projects",
      ),
    [allPipelines, effectivePipeline],
  );
  const [drawerRightMode, setDrawerRightMode] = useState<"timeline" | "checklist" | "payments">("timeline");
  const [manualHandoffOpen, setManualHandoffOpen] = useState(false);
  const [manualHandoffError, setManualHandoffError] = useState("");
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [switchingPipeline, setSwitchingPipeline] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [hydratedDeal, setHydratedDeal] = useState<CrmDeal | null>(null);
  const [startDateDraft, setStartDateDraft] = useState(deal.projectStartDate ?? "");
  const [dueDateDraft, setDueDateDraft] = useState(deal.projectDueDate ?? "");
  const cached = timelineCache.get(deal.id);
  const cachedTasks = dealTasksCache.get(deal.id);
  const [title, setTitle] = useState(deal.title);
  const [amount, setAmount] = useState(deal.amount > 0 ? String(deal.amount) : "");
  const currency = deal.currency || "USD";
  const currencyCodes = useMemo(() => getCurrencySelectCodes(currency), [currency]);
  const [tagDraft, setTagDraft] = useState("");
  const [tagInputOpen, setTagInputOpen] = useState(false);
  const [attributionOpen, setAttributionOpen] = useState(false);
  const answersTouchedRef = useRef(false);
  const hasLoadedTimelineOnceRef = useRef(Boolean(cached));
  const [answersOpen, setAnswersOpen] = useState(() => {
    const a = deal.answers ?? {};
    const itemsLen = a.items?.length ?? 0;
    const extractedLen = Object.keys(a.extractedData ?? {}).length;
    return (
      itemsLen > 0 ||
      extractedLen > 0 ||
      Boolean(a.resultText) ||
      Boolean(a.eventReason) ||
      Boolean(a.booking)
    );
  });

  const activeDeal = useMemo<CrmDeal>(() => {
    const base = hydratedDeal ?? deal;
    const hasKeys = (obj: Record<string, unknown> | undefined | null) =>
      Boolean(obj && Object.keys(obj).length > 0);
    const dealUtm = deal.utm ?? {};
    const baseUtm = base.utm ?? {};
    const dealAnswers = deal.answers ?? {};
    const baseAnswers = base.answers ?? {};
    const dealCustom = deal.customFields ?? {};
    const baseCustom = base.customFields ?? {};
    const mergedContact: CrmContact | null = deal.contact
      ? {
          ...(base.contact ?? deal.contact),
          ...deal.contact,
          telegramHandle: base.contact?.telegramHandle ?? deal.contact.telegramHandle ?? null,
          instagramHandle: base.contact?.instagramHandle ?? deal.contact.instagramHandle ?? null,
          tags: Array.isArray(deal.contact.tags)
            ? deal.contact.tags
            : Array.isArray(base.contact?.tags)
              ? base.contact.tags
              : [],
          customFields: hasKeys(deal.contact.customFields)
            ? deal.contact.customFields
            : base.contact?.customFields ?? {},
        }
      : base.contact ?? null;
    return {
      ...base,
      ...deal,
      userId: deal.userId || base.userId || "",
      utm: hasKeys(dealUtm) ? dealUtm : baseUtm,
      answers: hasKeys(dealAnswers as Record<string, unknown>) ? dealAnswers : baseAnswers,
      notes: deal.notes ?? base.notes ?? null,
      customFields: hasKeys(dealCustom) ? dealCustom : baseCustom,
      tags: Array.isArray(deal.tags)
        ? deal.tags
        : Array.isArray(base.tags)
          ? base.tags
          : [],
      contact: mergedContact,
    };
  }, [deal, hydratedDeal]);

  const safeUtm = activeDeal.utm ?? {};
  const safeAnswers = activeDeal.answers ?? {};
  const safeTags = useMemo(
    () => (Array.isArray(activeDeal.tags) ? activeDeal.tags : []),
    [activeDeal.tags],
  );
  const safeCustomFields = activeDeal.customFields ?? {};
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletingDeal, setDeletingDeal] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const copyEmailTimerRef = useRef<number | null>(null);
  const tagInputRef = useRef<HTMLInputElement | null>(null);
  const [callingPhone, setCallingPhone] = useState(false);
  const [callStatusMsg, setCallStatusMsg] = useState("");

  const [contactName, setContactName] = useState(deal.contact?.name ?? "");
  const [contactPhone, setContactPhone] = useState(deal.contact?.phone ?? "");
  const [contactEmail, setContactEmail] = useState(deal.contact?.email ?? "");
  const [contactCompany, setContactCompany] = useState(deal.contact?.company ?? "");
  const [contactAddress, setContactAddress] = useState(deal.contact?.address ?? "");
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
      if (copyEmailTimerRef.current !== null) {
        window.clearTimeout(copyEmailTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!tagInputOpen) return;
    tagInputRef.current?.focus();
  }, [tagInputOpen]);

  useEffect(() => {
    if (!actionsMenuOpen) return;
    function onDocMouseDown(event: MouseEvent) {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(event.target as Node)) {
        setActionsMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [actionsMenuOpen]);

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
    }, 1500);
  }

  async function handleCopyEmail() {
    const clean = contactEmail.trim();
    if (!clean) return;
    const ok = await copyTextWithFallback(clean);
    if (!ok) return;
    setCopiedEmail(true);
    if (copyEmailTimerRef.current !== null) {
      window.clearTimeout(copyEmailTimerRef.current);
    }
    copyEmailTimerRef.current = window.setTimeout(() => {
      setCopiedEmail(false);
      copyEmailTimerRef.current = null;
    }, 1500);
  }

  async function handleConfirmDeleteDeal() {
    if (deletingDeal) return;
    setDeletingDeal(true);
    try {
      await onDeleteDeal(deal.id);
      timelineCache.delete(deal.id);
      dealTasksCache.delete(deal.id);
      setDeleteModalOpen(false);
      toast.success(t("crm.deals.dealDeleted", { title: deal.title }));
    } catch (err) {
      setDeletingDeal(false);
      const message =
        err instanceof CrmApiError && err.status === 403
          ? err.message
          : t("crm.errors.deleteDeal");
      toast.error(message);
    }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (deletingDeal || deleteModalOpen || manualHandoffOpen || editingTitle) return;
      if (actionsMenuOpen) {
        event.stopPropagation();
        setActionsMenuOpen(false);
        return;
      }
      onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, deletingDeal, deleteModalOpen, manualHandoffOpen, editingTitle, actionsMenuOpen]);

  // Hydrate full deal details on demand (Kanban/List transport omits answers, utm, notes, customFields)
  useEffect(() => {
    const controller = new AbortController();
    void crmFetch<{ deal: CrmDeal }>(`/api/crm/deals/${deal.id}`, {
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted || !res.deal) return;
        setHydratedDeal(res.deal);
        if (!answersTouchedRef.current) {
          const a = res.deal.answers ?? {};
          const hasAnyAnswers =
            (a.items?.length ?? 0) > 0 ||
            Object.keys(a.extractedData ?? {}).length > 0 ||
            Boolean(a.resultText) ||
            Boolean(a.eventReason) ||
            Boolean(a.booking);
          if (hasAnyAnswers) setAnswersOpen(true);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as { name?: string })?.name === "AbortError") return;
      });
    return () => controller.abort();
  }, [deal.id]);

  useEffect(() => {
    const controller = new AbortController();
    void crmFetch<CrmTasksPageResult>(
      `/api/crm/tasks?dealId=${encodeURIComponent(deal.id)}&bucket=all&limit=25`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        const fetchedAt = Date.now();
        setOpenTasks(res.tasks);
        setTasksLoaded(true);
        setNowMs(fetchedAt);
        setCachedDealTasks(deal.id, res.tasks, fetchedAt);
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as { name?: string })?.name === "AbortError") return;
      });
    return () => controller.abort();
  }, [deal.id, timelineRefreshNonce]);

  useEffect(() => {
    const controller = new AbortController();
    const delayMs = hasLoadedTimelineOnceRef.current ? 200 : 0;
    const runFetch = () => {
      void crmFetch<CrmTimelineResponse>(
        `/api/crm/deals/${deal.id}/timeline?filter=all&limit=250`,
        { signal: controller.signal },
      )
        .then((res) => {
          if (controller.signal.aborted) return;
          hasLoadedTimelineOnceRef.current = true;
          setAllTimelineItems(res.items);
          setLinkedConversation(res.linkedConversation);
          setSuggestedConversation(res.suggestedConversation);
          setLatestAiSummary(res.latestAiSummary);
          setCachedTimeline(deal.id, res);
          setTimelineError("");
          setTimelineLoading(false);
        })
        .catch((err) => {
          if (controller.signal.aborted || (err as { name?: string })?.name === "AbortError") return;
          setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errLoadTimeline"));
          setTimelineLoading(false);
        });
    };

    if (delayMs === 0) {
      runFetch();
      return () => controller.abort();
    }
    const timer = window.setTimeout(runFetch, delayMs);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [deal.id, deal.stageId, deal.amount, deal.lostReason, timelineRefreshNonce, t]);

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

  const activeStages = effectivePipeline.stages.filter((s) => s.stageType === "active");
  const wonStages = effectivePipeline.stages.filter((s) => s.stageType === "won");
  const lostStages = effectivePipeline.stages.filter((s) => s.stageType === "lost");
  const currentStage = effectivePipeline.stages.find((s) => s.id === deal.stageId) ?? null;
  const currentActiveIndex =
    currentStage?.stageType === "active"
      ? activeStages.findIndex((s) => s.id === deal.stageId)
      : currentStage?.stageType === "won"
        ? activeStages.length
        : -1;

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
  const tgHandle = activeDeal.contact?.telegramHandle?.replace(/^@/, "");
  const telegramUrl = tgHandle
    ? `https://t.me/${tgHandle}`
    : digits
      ? `https://t.me/+${digits}`
      : "";

  const src = sourceAppearance(activeDeal.source, locale);
  const formattedDealDate = formatDealDate(activeDeal.createdAt, locale);
  const utmEntries = Object.entries(safeUtm).filter(([, value]) => Boolean(value));
  const answerItems = safeAnswers.items ?? [];
  const extractedEntries = Object.entries(safeAnswers.extractedData ?? {});
  const answersCount =
    (answerItems.length > 0 ? answerItems.length : extractedEntries.length) +
    (safeAnswers.resultText ? 1 : 0) +
    (safeAnswers.eventReason ? 1 : 0) +
    (safeAnswers.booking ? 1 : 0);
  const hasFormAnswers = answersCount > 0;
  const attributionCount =
    utmEntries.length + (safeAnswers.pageUrl ? 1 : 0) + (safeAnswers.bonusTitle ? 1 : 0);

  async function commitContactField(patch: {
    name?: string;
    phone?: string | null;
    email?: string | null;
    company?: string | null;
    address?: string | null;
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
          name: contactName.trim() || contactPhone.trim() || contactEmail.trim() || t("crm.deals.noName"),
          phone: contactPhone.trim() || null,
          email: contactEmail.trim() || null,
          company: contactCompany.trim() || null,
          address: contactAddress.trim() || null,
        };
        if (!payload.phone && !payload.email && !contactName.trim() && !payload.company && !payload.address) return;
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
    if (!clean) {
      setTagInputOpen(false);
      return;
    }
    if (safeTags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setTagDraft("");
      setTagInputOpen(false);
      return;
    }
    const nextTags = [...safeTags, clean].slice(0, 20);
    setTagDraft("");
    setTagInputOpen(false);
    void onSaveDeal(deal.id, { tags: nextTags }, (item) => ({ ...item, tags: nextTags }));
  }

  function removeTag(tag: string) {
    const nextTags = safeTags.filter((t) => t !== tag);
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
      setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errSaveNote"));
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
      setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errCreateTask"));
      return false;
    }
  }

  async function handleQuickPresetTask(presetKey: DealTaskPresetKey) {
    if (taskBarBusy) return;
    setTimelineError("");
    const now = Date.now();
    const preset = buildTaskPreset(presetKey, new Date(now));
    const localizedTitle =
      preset.key === "in_3d" ? t("crm.drawer.presetTitleFollowUp") : t("crm.drawer.presetTitleCall");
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
      title: localizedTitle,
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
          title: localizedTitle,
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
      setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errCreateTask"));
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
      setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errCompleteTask"));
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
      setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errRescheduleTask"));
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
        err instanceof Error ? err.message : t("crm.drawer.errSaveVoice"),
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
      setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errUploadFile"));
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
      setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errSendReply"));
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
      setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errLinkConv"));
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
      setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errDeleteActivity"));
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
      setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errRetranscribe"));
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
      setTimelineError(err instanceof Error ? err.message : t("crm.drawer.errAiSummary"));
    } finally {
      setGeneratingSummary(false);
    }
  }

  async function handleManualHandoffConfirm(payload: HandoffModalConfirmPayload) {
    if (handoffBusy || projectPipelines.length === 0) return;
    setHandoffBusy(true);
    setManualHandoffError("");
    try {
      const res = await crmFetch<{
        created: boolean;
        alreadyExists: boolean;
        project: CrmDeal;
        linkedProject?: {
          id: string;
          title: string;
          pipelineId: string;
          pipelineName: string | null;
          stageId: string;
          stageName: string | null;
          stageColor: string | null;
        };
      }>(`/api/crm/deals/${deal.id}/handoff`, {
        method: "POST",
        body: JSON.stringify({
          targetPipelineId: payload.targetPipelineId,
          targetStageId: payload.targetStageId,
          amount: payload.amount,
          ownerId: payload.ownerId,
          ownerName: payload.ownerName,
        }),
      });
      const targetPipe = projectPipelines.find((p) => p.id === res.project.pipelineId);
      const targetStage = targetPipe?.stages.find((s) => s.id === res.project.stageId);
      onPatchDealLocal?.(deal.id, (curr) => ({
        ...curr,
        amount: payload.amount,
        ownerId: payload.ownerId,
        ownerName: payload.ownerName ?? curr.ownerName,
        linkedProject: res.linkedProject ?? {
          id: res.project.id,
          title: res.project.title,
          pipelineId: res.project.pipelineId,
          pipelineName: targetPipe?.name ?? null,
          stageId: res.project.stageId,
          stageName: targetStage?.name ?? null,
          stageColor: targetStage?.color ?? null,
        },
      }));
      setAmount(payload.amount > 0 ? String(payload.amount) : "");
      setManualHandoffOpen(false);
      onHandoffCreated?.(res.project);
      toast.success(
        res.alreadyExists
          ? t("crm.projects.handoffAlreadyExists")
          : t("crm.projects.handoffManualToast", { title: res.project.title }),
        {
          action: onOpenRelatedDeal
            ? {
                label: t("crm.projects.openProjectLink"),
                onClick: () => onOpenRelatedDeal(res.project.id),
              }
            : undefined,
        },
      );
      bumpTimeline();
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("crm.projects.errHandoff");
      setManualHandoffError(msg);
      toast.error(msg);
    } finally {
      setHandoffBusy(false);
    }
  }

  async function handleSwitchPipeline(nextPipelineId: string) {
    if (!nextPipelineId || nextPipelineId === deal.pipelineId || switchingPipeline) return;
    const targetPipe = sameKindPipelines.find((p) => p.id === nextPipelineId);
    if (!targetPipe) return;
    const firstActive =
      targetPipe.stages.find((s) => s.stageType === "active") ?? targetPipe.stages[0];
    setSwitchingPipeline(true);
    try {
      const saved = await onSaveDeal(deal.id, {
        pipelineId: targetPipe.id,
        ...(firstActive ? { stageId: firstActive.id } : {}),
      });
      if (saved) {
        bumpTimeline();
        toast.success(
          t("crm.drawer.pipelineSwitchedToast", {
            pipeline: localizeDefaultCrmLabel(targetPipe.name, locale),
          }),
        );
      }
    } finally {
      setSwitchingPipeline(false);
    }
  }

  function commitTitle() {
    setEditingTitle(false);
    const clean = title.trim();
    if (!clean || clean === deal.title) {
      setTitle(deal.title);
      return;
    }
    void onSaveDeal(deal.id, { title: clean }, (item) => ({ ...item, title: clean }));
  }

  const deadlineState = useMemo(() => {
    const todayIso = nowMs ? todayIsoDate(new Date(nowMs)) : todayIsoDate();
    return computeProjectDeadlineState(
      dueDateDraft || deal.projectDueDate || null,
      Boolean(currentStage && currentStage.stageType !== "active"),
      todayIso,
    );
  }, [dueDateDraft, deal.projectDueDate, currentStage, nowMs]);

  return (
    <div className="fixed inset-0 z-[80] flex justify-end">
      <button
        type="button"
        aria-label={t("crm.drawer.close")}
        className="absolute inset-0 bg-neutral-950/35 backdrop-blur-[1px]"
        onClick={() => {
          if (!deletingDeal) onClose();
        }}
      />

      <aside className="studio-ink relative flex h-full w-full max-w-[1000px] flex-col overflow-hidden bg-[#ffffff] text-neutral-950 shadow-2xl">
        {/* Шапка карточки */}
        <header className="flex items-start justify-between gap-4 border-b border-neutral-200/75 px-6 py-4">
          <div className="min-w-0 flex-1 pr-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${src.tone}`}
              >
                <span>{src.label}</span>
              </span>
              {deal.sourceLabel ? (
                <span className="text-[12px] text-neutral-500">{deal.sourceLabel}</span>
              ) : null}
              {deal.sourceDealId ? (
                <button
                  type="button"
                  onClick={() => onOpenRelatedDeal?.(deal.sourceDealId!)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-neutral-200 bg-neutral-50 px-2.5 py-0.5 text-[11px] font-medium text-neutral-800 transition-colors hover:border-neutral-300 hover:bg-neutral-100"
                >
                  <span>
                    {t("crm.projects.fromDealBadge", {
                      title: deal.sourceDealTitle || t("crm.deals.colDeal"),
                    })}
                  </span>
                  <ArrowUpRight className="h-3 w-3 shrink-0 text-neutral-500" aria-hidden="true" />
                </button>
              ) : null}
              {currentStage?.stageType === "won" ? (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                  <span>{t("crm.filters.statusWon")}</span>
                </span>
              ) : null}
              {currentStage?.stageType === "lost" ? (
                <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-[#cf0234]">
                  <span>
                    {deal.lostReason
                      ? `${t("crm.filters.statusLost")}: ${localizeDefaultCrmLabel(deal.lostReason, locale)}`
                      : t("crm.filters.statusLost")}
                  </span>
                </span>
              ) : null}
            </div>

            {editingTitle ? (
              <textarea
                rows={2}
                autoFocus
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                onBlur={commitTitle}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    commitTitle();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setTitle(deal.title);
                    setEditingTitle(false);
                  }
                }}
                className="studio-plain -mx-1.5 mt-1 w-full resize-none rounded-lg border border-neutral-300 bg-[#ffffff] px-1.5 py-0.5 font-sans text-[19px] font-semibold leading-[1.28] tracking-[-0.02em] text-neutral-950 outline-none ring-2 ring-neutral-900/5"
              />
            ) : (
              <h2
                title={title}
                tabIndex={0}
                onClick={() => setEditingTitle(true)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setEditingTitle(true);
                  }
                }}
                className="-mx-1.5 mt-1 cursor-text break-words line-clamp-2 rounded-lg border border-transparent px-1.5 py-0.5 font-sans text-[19px] font-semibold leading-[1.28] tracking-[-0.02em] text-neutral-950 transition-colors hover:bg-neutral-100/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900/15"
              >
                {title}
              </h2>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {wonStages.map((stage) => {
              const stageLabel = localizeDefaultCrmLabel(stage.name, locale);
              const isSelected = deal.stageId === stage.id;
              return (
                <button
                  key={stage.id}
                  type="button"
                  title={stageLabel}
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (stage.id !== deal.stageId) onMoveDeal(deal, stage);
                  }}
                  className={`inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-all ${
                    isSelected
                      ? "border-emerald-600 bg-emerald-600 text-[#ffffff] shadow-sm"
                      : "border-emerald-200/90 bg-emerald-50/70 text-emerald-700 hover:border-emerald-300 hover:bg-emerald-100/80"
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                  <span>{stageLabel}</span>
                </button>
              );
            })}

            {lostStages.map((stage) => {
              const stageLabel = localizeDefaultCrmLabel(stage.name, locale);
              const isSelected = deal.stageId === stage.id;
              return (
                <button
                  key={stage.id}
                  type="button"
                  title={stageLabel}
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (stage.id !== deal.stageId) onMoveDeal(deal, stage);
                  }}
                  className={`inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-all ${
                    isSelected
                      ? "border-rose-600 bg-rose-600 text-[#ffffff] shadow-sm"
                      : "border-neutral-200 bg-[#ffffff] text-neutral-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                  }`}
                >
                  <XCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                  <span>{stageLabel}</span>
                </button>
              );
            })}

            {wonStages.length > 0 || lostStages.length > 0 ? (
              <span className="mx-1 hidden h-5 w-px bg-neutral-200 sm:block" aria-hidden="true" />
            ) : null}

            <div className="flex shrink-0 items-center gap-1">
              {canDeleteDeals ? (
                <div ref={actionsMenuRef} className="relative">
                  <button
                    type="button"
                    aria-label={t("crm.drawer.moreActions")}
                    aria-haspopup="menu"
                    aria-expanded={actionsMenuOpen}
                    onClick={() => setActionsMenuOpen((prev) => !prev)}
                    className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                  {actionsMenuOpen ? (
                    <div
                      role="menu"
                      className="animate-in absolute right-0 z-30 mt-1.5 w-48 rounded-xl border border-neutral-200/90 bg-[#ffffff] p-1 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.2)]"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setActionsMenuOpen(false);
                          setDeleteModalOpen(true);
                        }}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-neutral-700 transition-colors hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" />
                        <span>{t("crm.drawer.deleteDeal")}</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <button
                type="button"
                aria-label={t("crm.drawer.close")}
                disabled={deletingDeal}
                onClick={onClose}
                className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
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
                    ? "bg-emerald-600 text-[#ffffff]"
                    : "bg-strike text-[#ffffff]"
                }`}
              >
                <span>{currentStage.stageType === "won" ? t("crm.filters.statusWon") : t("crm.filters.statusLost")}</span>
              </span>
              {currentStage.stageType === "lost" && deal.lostReason ? (
                <span className="font-medium text-neutral-900">
                  <span>{localizeDefaultCrmLabel(deal.lostReason, locale)}</span>
                </span>
              ) : null}
              {deal.closedAt ? (
                <span className="text-[12px] text-neutral-500">
                  <span>{t("crm.drawer.closedAtLabel", { when: formatWhen(deal.closedAt, nowMs, locale) })}</span>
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
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 text-[12px] font-medium text-neutral-900 shadow-2xs transition-colors hover:border-neutral-300 hover:text-[#cf0234]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t("crm.drawer.reopenButton")}</span>
            </button>
          </div>
        ) : null}

        {/* Цельная однострочная полоса рабочих этапов воронки */}
        <div className="border-b border-neutral-200/80 bg-neutral-50/60 px-6 py-2.5">
          <div className="flex w-full items-stretch gap-1 rounded-xl bg-neutral-100/85 p-1 ring-1 ring-inset ring-neutral-200/80">
            {activeStages.map((stage, index) => {
              const stageLabel = localizeDefaultCrmLabel(stage.name, locale);
              const isCurrent = currentStage?.stageType === "active" && index === currentActiveIndex;
              const isPassed = currentActiveIndex > index;
              return (
                <button
                  key={stage.id}
                  type="button"
                  title={stageLabel}
                  aria-current={isCurrent ? "step" : undefined}
                  onClick={() => {
                    if (stage.id !== deal.stageId) onMoveDeal(deal, stage);
                  }}
                  className={`relative flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900/15 ${
                    isCurrent
                      ? "bg-neutral-950 text-[#ffffff] shadow-[0_1px_3px_rgba(0,0,0,0.16)]"
                      : isPassed
                        ? "bg-neutral-900/[0.06] text-neutral-700 hover:bg-neutral-900/[0.1] hover:text-neutral-950"
                        : "bg-[#ffffff]/65 text-neutral-500 hover:bg-[#ffffff] hover:text-neutral-900"
                  }`}
                >
                  {isPassed ? (
                    <Check className="h-3 w-3 shrink-0 text-emerald-600" strokeWidth={2.5} aria-hidden="true" />
                  ) : (
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${isCurrent ? "ring-1 ring-[#ffffff]/35" : ""}`}
                      style={{ backgroundColor: stage.color || "#a1a1aa" }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{stageLabel}</span>
                  {isPassed ? (
                    <span
                      className="pointer-events-none absolute inset-x-2 bottom-0 h-[2px] rounded-full opacity-75"
                      style={{ backgroundColor: stage.color || "#10b981" }}
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* Двухколоночный корпус Карточки 2.0 */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[348px_1fr] lg:overflow-hidden">
          {/* Левая колонка: спокойный Property List в стиле Linear / Attio */}
          <div className="scrollbar-crm flex flex-col divide-y divide-neutral-200/60 border-b border-neutral-200/70 bg-neutral-50/55 lg:overflow-y-auto lg:border-b-0 lg:border-r">
            {/* Воронка, бюджет и ответственный */}
            <section className="space-y-4 px-6 py-5">
              {sameKindPipelines.length >= 2 ? (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                    <span>{t("crm.drawer.pipelineLabel")}</span>
                  </p>
                  <select
                    aria-label={t("crm.drawer.pipelineLabel")}
                    disabled={switchingPipeline}
                    value={effectivePipeline.id}
                    onChange={(event) => void handleSwitchPipeline(event.target.value)}
                    className="mt-1.5 h-9 w-full cursor-pointer rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 font-sans text-[13px] font-medium text-neutral-900 outline-none transition-colors hover:border-neutral-300 focus:border-neutral-400 focus:ring-2 focus:ring-neutral-900/5 disabled:opacity-60"
                  >
                    {sameKindPipelines.map((pipe) => (
                      <option key={pipe.id} value={pipe.id}>
                        {localizeDefaultCrmLabel(pipe.name, locale)}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                  <span>{t("crm.drawer.budgetLabel")}</span>
                </p>
                <div className="-mx-2 mt-1 flex items-center gap-1.5 rounded-xl border border-transparent px-2 py-1 transition hover:bg-neutral-200/45 focus-within:border-neutral-300 focus-within:bg-[#ffffff] focus-within:ring-2 focus-within:ring-neutral-900/5">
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
                      void onSaveDeal(deal.id, { amount: nextAmount }, (item) => {
                        if (!item.paymentSummary) {
                          return { ...item, amount: nextAmount };
                        }
                        const paidTotal = item.paymentSummary.paidTotal;
                        const remainingAmount = Math.max(
                          0,
                          Math.round((nextAmount - paidTotal) * 100) / 100,
                        );
                        const hasContractAmount = nextAmount > 0;
                        const paidPct = hasContractAmount
                          ? Math.min(100, Math.round((paidTotal / nextAmount) * 100))
                          : null;
                        const unallocatedAmount = hasContractAmount
                          ? Math.max(
                              0,
                              Math.round((nextAmount - item.paymentSummary.plannedTotal) * 100) / 100,
                            )
                          : 0;
                        return {
                          ...item,
                          amount: nextAmount,
                          paymentSummary: {
                            ...item.paymentSummary,
                            contractAmount: nextAmount,
                            hasContractAmount,
                            remainingAmount: hasContractAmount ? remainingAmount : 0,
                            paidPct,
                            unallocatedAmount,
                          },
                        };
                      });
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                    }}
                    className="studio-plain min-w-0 flex-1 border-0 bg-transparent font-sans text-[24px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-neutral-950 outline-none placeholder:text-neutral-300"
                  />
                  <select
                    aria-label={t("crm.newDealModal.currencyLabel")}
                    value={currency}
                    onChange={(event) => {
                      const next = event.target.value;
                      void onSaveDeal(deal.id, { currency: next }, (item) => ({
                        ...item,
                        currency: next,
                      }));
                    }}
                    className="h-7 shrink-0 cursor-pointer rounded-lg border border-transparent bg-transparent px-1.5 text-[12.5px] font-medium text-neutral-500 outline-none transition hover:bg-neutral-200/60 hover:text-neutral-900"
                  >
                    {currencyCodes.map((code) => (
                      <option key={code} value={code}>
                        {formatCurrencyOptionLabel(code)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                    <span>{t("crm.drawer.ownerLabel")}</span>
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
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-strike px-2.5 py-1 text-[11px] font-medium text-[#ffffff] transition hover:bg-[#b5022d]"
                    >
                      <UserCheck className="h-3 w-3" />
                      <span>{t("crm.drawer.claimDeal")}</span>
                    </button>
                  ) : null}
                </div>
                <div className="-mx-2 mt-1 flex items-center gap-2 rounded-lg border border-transparent px-2 py-1 transition hover:bg-neutral-200/45 focus-within:border-neutral-300 focus-within:bg-[#ffffff] focus-within:ring-2 focus-within:ring-neutral-900/5">
                  <UserCheck className="h-[15px] w-[15px] shrink-0 text-neutral-400" />
                  <select
                    aria-label={t("crm.drawer.ownerLabel")}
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
                    className="h-7 w-full cursor-pointer border-0 bg-transparent text-[13.5px] font-medium text-neutral-900 outline-none"
                  >
                    <option value="">{t("crm.drawer.unassigned")}</option>
                    {teamMembers.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {formattedDealDate ? (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                    <span>{t("crm.drawer.dealDateLabel")}</span>
                  </p>
                  <div className="mt-1 flex items-center gap-2 py-0.5 text-[13.5px] font-medium tabular-nums text-neutral-800">
                    <Calendar className="h-[15px] w-[15px] shrink-0 text-neutral-400" aria-hidden="true" />
                    <span>{formattedDealDate}</span>
                  </div>
                </div>
              ) : null}

              {deal.agentName || deal.conversationId ? (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                    <span>{t("crm.drawer.aiAgentLabel")}</span>
                  </p>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 py-0.5">
                    {deal.agentName ? (
                      <span className="inline-flex min-w-0 items-center gap-1.5 text-[13.5px] font-medium text-neutral-800">
                        <Bot className="h-[15px] w-[15px] shrink-0 text-neutral-400" aria-hidden="true" />
                        <span className="truncate">{deal.agentName}</span>
                      </span>
                    ) : null}
                    {deal.conversationId ? (
                      <Link
                        href={`/chats?chat=${deal.conversationId}`}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 py-1 text-[11.5px] font-medium text-neutral-700 transition-colors hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-950"
                      >
                        <MessageCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{t("crm.drawer.openChat")}</span>
                      </Link>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Сроки проекта (для воронок реализации) */}
              {isProject ? (
                <div className="space-y-2 border-t border-neutral-200/70 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                      <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t("crm.projects.datesSectionTitle")}</span>
                    </p>
                    {deadlineState.state !== "none" ? (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium tabular-nums ${
                          deadlineState.state === "overdue"
                            ? "bg-rose-50 text-[#cf0234]"
                            : deadlineState.state === "due_soon"
                              ? "bg-amber-50 text-amber-800"
                              : deadlineState.state === "completed"
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-neutral-200/70 text-neutral-700"
                        }`}
                      >
                        {deadlineState.state === "completed"
                          ? t("crm.projects.deadlineCompleted")
                          : deadlineState.state === "overdue"
                            ? t("crm.projects.deadlineOverdue", {
                                days: Math.abs(deadlineState.daysDelta ?? 0),
                              })
                            : deadlineState.daysDelta === 0
                              ? t("crm.projects.deadlineToday")
                              : t("crm.projects.deadlineDaysLeft", {
                                  days: deadlineState.daysDelta ?? 0,
                                })}
                      </span>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="grid gap-1">
                      <span className="text-[11px] font-medium text-neutral-500">
                        {t("crm.projects.startDateLabel")}
                      </span>
                      <input
                        type="date"
                        value={startDateDraft}
                        onChange={(e) => {
                          const next = e.target.value;
                          setStartDateDraft(next);
                          void onSaveDeal(
                            deal.id,
                            { projectStartDate: next || null },
                            (item) => ({ ...item, projectStartDate: next || null }),
                          );
                        }}
                        className="h-8 rounded-lg border border-neutral-200 bg-[#ffffff] px-2 text-[12px] tabular-nums text-neutral-900 outline-none focus:border-neutral-400"
                      />
                    </label>
                    <label className="grid gap-1">
                      <span className="text-[11px] font-medium text-neutral-500">
                        {t("crm.projects.dueDateLabel")}
                      </span>
                      <input
                        type="date"
                        value={dueDateDraft}
                        onChange={(e) => {
                          const next = e.target.value;
                          setDueDateDraft(next);
                          void onSaveDeal(
                            deal.id,
                            { projectDueDate: next || null },
                            (item) => ({ ...item, projectDueDate: next || null }),
                          );
                        }}
                        className="h-8 rounded-lg border border-neutral-200 bg-[#ffffff] px-2 text-[12px] tabular-nums text-neutral-900 outline-none focus:border-neutral-400"
                      />
                    </label>
                  </div>
                </div>
              ) : null}

              {/* Двусторонняя связь сделки с проектом реализации */}
              {!isProject && (deal.linkedProject || (projectPipelines.length > 0 && currentStage?.stageType === "won")) ? (
                <div className="space-y-2 border-t border-neutral-200/70 pt-3">
                  <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                    <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t("crm.projects.handoffSectionTitle")}</span>
                  </p>
                  {deal.linkedProject ? (
                    <button
                      type="button"
                      onClick={() => onOpenRelatedDeal?.(deal.linkedProject!.id)}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-[#ffffff] px-3 py-2 text-left transition-colors hover:border-neutral-300 hover:bg-neutral-50"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[12.5px] font-semibold text-neutral-950">
                          {deal.linkedProject.title}
                        </p>
                        {(() => {
                          const pipeNameRaw =
                            deal.linkedProject.pipelineName ??
                            allPipelines.find((p) => p.id === deal.linkedProject!.pipelineId)?.name ??
                            null;
                          const localizedPipe = pipeNameRaw
                            ? localizeDefaultCrmLabel(pipeNameRaw, locale)
                            : null;
                          const localizedStage = deal.linkedProject.stageName
                            ? localizeDefaultCrmLabel(deal.linkedProject.stageName, locale)
                            : null;
                          const parts = [
                            t("crm.projects.inRealizationPrefix"),
                            localizedPipe,
                            localizedStage,
                          ].filter(Boolean);
                          return (
                            <p className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-neutral-500">
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
                                style={{ backgroundColor: deal.linkedProject.stageColor || "#737373" }}
                                aria-hidden="true"
                              />
                              <span className="truncate">{parts.join(" · ")}</span>
                            </p>
                          );
                        })()}
                      </div>
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={handoffBusy}
                      onClick={() => {
                        setManualHandoffError("");
                        setManualHandoffOpen(true);
                      }}
                      className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-neutral-900 px-3 text-[12.5px] font-medium text-[#ffffff] transition-colors hover:bg-neutral-800 disabled:opacity-50"
                    >
                      {handoffBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{t("crm.projects.handoffButton")}</span>
                    </button>
                  )}
                </div>
              ) : null}
            </section>

            {dealFieldDefinitions.length > 0 ? (
              <div className="px-6 py-4">
                <CustomFieldsEditor
                  definitions={dealFieldDefinitions}
                  values={safeCustomFields}
                  onSavePatch={async (patch) => {
                    setHydratedDeal((prev) =>
                      prev
                        ? { ...prev, customFields: { ...(prev.customFields ?? {}), ...patch } }
                        : prev,
                    );
                    await onSaveDeal(
                      deal.id,
                      { customFields: patch },
                      (item) => ({
                        ...item,
                        customFields: { ...(item.customFields ?? {}), ...patch },
                      }),
                    );
                  }}
                />
              </div>
            ) : null}

            {/* Контакт — чистый Property List без двойных рамок */}
            <section className="space-y-3 px-6 py-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                  <span>{t("crm.drawer.sectionContact")}</span>
                </p>
                {contactSaving ? (
                  <span className="text-[11px] text-neutral-400"><span>{t("common.saving")}</span></span>
                ) : null}
              </div>

              {deal.isLockedByPlan ? (
                <div className="space-y-2.5 rounded-xl border border-rose-200/90 bg-rose-50/50 p-3.5">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#cf0234]">
                    <Lock className="h-3 w-3" />
                    <span>{t("crm.deals.lockedLimitBadge")}</span>
                  </span>
                  <div className="select-none space-y-1 text-[13px] text-neutral-500 blur-[3.5px]" aria-hidden="true">
                    <p>+7 (999) 555-35-35</p>
                    <p>client@example.com</p>
                  </div>
                  <p className="text-[12px] leading-5 text-neutral-600">
                    <span>{t("crm.drawer.lockedDescription")}</span>
                  </p>
                  <Link
                    href="/dashboard/billing?tab=sites"
                    className="inline-flex h-9 w-full items-center justify-center rounded-xl bg-strike px-3 text-[12.5px] font-semibold text-[#ffffff] transition hover:bg-[#b8022e]"
                  >
                    <span>{t("crm.deals.unlockContactsCta")}</span>
                  </Link>
                </div>
              ) : (
                <>
                  <div className="-mx-2 space-y-0.5">
                    <label className="group flex items-center gap-2 rounded-lg border border-transparent px-2 py-1 transition hover:bg-neutral-200/45 focus-within:border-neutral-300 focus-within:bg-[#ffffff] focus-within:ring-2 focus-within:ring-neutral-900/5">
                      <User className="h-[15px] w-[15px] shrink-0 text-neutral-400" aria-hidden="true" />
                      <input
                        value={contactName}
                        placeholder={t("crm.drawer.fieldName")}
                        aria-label={t("crm.drawer.fieldName")}
                        onChange={(event) => setContactName(event.target.value)}
                        onBlur={() => {
                          if (contactName.trim() !== (deal.contact?.name ?? "")) {
                            void commitContactField({ name: contactName.trim() });
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                        }}
                        className="studio-plain h-7 min-w-0 flex-1 border-0 bg-transparent text-[14px] font-medium text-neutral-900 outline-none placeholder:text-neutral-400"
                      />
                    </label>

                    <div className="group flex items-center gap-2 rounded-lg border border-transparent px-2 py-1 transition hover:bg-neutral-200/45 focus-within:border-neutral-300 focus-within:bg-[#ffffff] focus-within:ring-2 focus-within:ring-neutral-900/5">
                      <Phone className="h-[15px] w-[15px] shrink-0 text-neutral-400" aria-hidden="true" />
                      <input
                        value={contactPhone}
                        placeholder={t("crm.drawer.fieldPhone")}
                        aria-label={t("crm.drawer.fieldPhone")}
                        onChange={(event) => setContactPhone(event.target.value)}
                        onBlur={() => {
                          if (contactPhone.trim() !== (deal.contact?.phone ?? "")) {
                            void commitContactField({ phone: contactPhone.trim() || null });
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                        }}
                        className="studio-plain h-7 min-w-0 flex-1 border-0 bg-transparent text-[14px] tabular-nums text-neutral-900 outline-none placeholder:text-neutral-400"
                      />
                      {contactPhone.trim() ? (
                        <button
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => void handleCopyPhone()}
                          aria-label={copiedPhone ? t("crm.drawer.copied") : t("crm.drawer.copyPhone")}
                          title={copiedPhone ? t("crm.drawer.copied") : t("crm.drawer.copyPhone")}
                          className={`grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-md transition-all ${
                            copiedPhone
                              ? "bg-emerald-50 text-emerald-600 opacity-100"
                              : "text-neutral-400 opacity-0 hover:bg-neutral-200/70 hover:text-neutral-800 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                          }`}
                        >
                          {copiedPhone ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      ) : null}
                    </div>

                    <div className="group flex items-center gap-2 rounded-lg border border-transparent px-2 py-1 transition hover:bg-neutral-200/45 focus-within:border-neutral-300 focus-within:bg-[#ffffff] focus-within:ring-2 focus-within:ring-neutral-900/5">
                      <Mail className="h-[15px] w-[15px] shrink-0 text-neutral-400" aria-hidden="true" />
                      <input
                        value={contactEmail}
                        placeholder={t("crm.drawer.fieldEmail")}
                        aria-label={t("crm.drawer.fieldEmail")}
                        onChange={(event) => setContactEmail(event.target.value)}
                        onBlur={() => {
                          if (contactEmail.trim() !== (deal.contact?.email ?? "")) {
                            void commitContactField({ email: contactEmail.trim() || null });
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                        }}
                        className="studio-plain h-7 min-w-0 flex-1 border-0 bg-transparent text-[14px] text-neutral-900 outline-none placeholder:text-neutral-400"
                      />
                      {contactEmail.trim() ? (
                        <button
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => void handleCopyEmail()}
                          aria-label={copiedEmail ? t("crm.drawer.copied") : t("crm.drawer.copyEmail")}
                          title={copiedEmail ? t("crm.drawer.copied") : t("crm.drawer.copyEmail")}
                          className={`grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-md transition-all ${
                            copiedEmail
                              ? "bg-emerald-50 text-emerald-600 opacity-100"
                              : "text-neutral-400 opacity-0 hover:bg-neutral-200/70 hover:text-neutral-800 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                          }`}
                        >
                          {copiedEmail ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      ) : null}
                    </div>

                    <label className="group flex items-center gap-2 rounded-lg border border-transparent px-2 py-1 transition hover:bg-neutral-200/45 focus-within:border-neutral-300 focus-within:bg-[#ffffff] focus-within:ring-2 focus-within:ring-neutral-900/5">
                      <Building2 className="h-[15px] w-[15px] shrink-0 text-neutral-400" aria-hidden="true" />
                      <input
                        value={contactCompany}
                        placeholder={t("crm.drawer.fieldCompany")}
                        aria-label={t("crm.drawer.fieldCompany")}
                        onChange={(event) => setContactCompany(event.target.value)}
                        onBlur={() => {
                          if (contactCompany.trim() !== (deal.contact?.company ?? "")) {
                            void commitContactField({ company: contactCompany.trim() || null });
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                        }}
                        className="studio-plain h-7 min-w-0 flex-1 border-0 bg-transparent text-[14px] text-neutral-900 outline-none placeholder:text-neutral-400"
                      />
                    </label>

                    <label className="group flex items-center gap-2 rounded-lg border border-transparent px-2 py-1 transition hover:bg-neutral-200/45 focus-within:border-neutral-300 focus-within:bg-[#ffffff] focus-within:ring-2 focus-within:ring-neutral-900/5">
                      <MapPin className="h-[15px] w-[15px] shrink-0 text-neutral-400" aria-hidden="true" />
                      <input
                        value={contactAddress}
                        placeholder={t("crm.drawer.fieldAddress")}
                        aria-label={t("crm.drawer.fieldAddress")}
                        onChange={(event) => setContactAddress(event.target.value)}
                        onBlur={() => {
                          if (contactAddress.trim() !== (deal.contact?.address ?? "")) {
                            void commitContactField({ address: contactAddress.trim() || null });
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                        }}
                        className="studio-plain h-7 min-w-0 flex-1 border-0 bg-transparent text-[14px] text-neutral-900 outline-none placeholder:text-neutral-400"
                      />
                    </label>
                  </div>

                  {/* Единый ряд вертикальных мини-плиток связи: Звонок / WhatsApp / Telegram */}
                  <div className="space-y-1.5 pt-1">
                    <div className="grid grid-cols-3 gap-2">
                      {contactPhone.trim() ? (
                        telephonyEnabled ? (
                          <button
                            type="button"
                            disabled={callingPhone}
                            title={t("crm.drawer.call")}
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
                                  setCallStatusMsg(t("crm.drawer.callStatusStarted"));
                                  bumpTimeline();
                                })
                                .catch((err) => {
                                  setCallStatusMsg(
                                    err instanceof Error ? err.message : t("crm.drawer.callStatusError"),
                                  );
                                })
                                .finally(() => setCallingPhone(false));
                            }}
                            className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-neutral-200/90 bg-[#ffffff] px-1.5 py-2.5 text-neutral-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-950 disabled:opacity-50"
                          >
                            <Phone className="h-4 w-4 shrink-0 text-neutral-700" strokeWidth={1.85} aria-hidden="true" />
                            <span className="whitespace-nowrap text-[11px] font-medium leading-none">
                              {callingPhone ? t("crm.drawer.dialing") : t("crm.drawer.callShort")}
                            </span>
                          </button>
                        ) : (
                          <a
                            href={`tel:${contactPhone.replace(/\s+/g, "")}`}
                            title={t("crm.drawer.call")}
                            className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-neutral-200/90 bg-[#ffffff] px-1.5 py-2.5 text-neutral-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-950"
                          >
                            <Phone className="h-4 w-4 shrink-0 text-neutral-700" strokeWidth={1.85} aria-hidden="true" />
                            <span className="whitespace-nowrap text-[11px] font-medium leading-none">
                              {t("crm.drawer.callShort")}
                            </span>
                          </a>
                        )
                      ) : (
                        <span
                          title={t("crm.drawer.addPhoneToCall")}
                          className="pointer-events-none flex flex-col items-center justify-center gap-1.5 rounded-xl border border-neutral-200/90 bg-[#ffffff] px-1.5 py-2.5 text-neutral-700 opacity-45 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                        >
                          <Phone className="h-4 w-4 shrink-0 text-neutral-700" strokeWidth={1.85} aria-hidden="true" />
                          <span className="whitespace-nowrap text-[11px] font-medium leading-none">
                            {t("crm.drawer.callShort")}
                          </span>
                        </span>
                      )}

                      {digits ? (
                        <a
                          href={`https://wa.me/${digits}`}
                          target="_blank"
                          rel="noreferrer"
                          title={t("crm.drawer.writeWhatsapp")}
                          className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-neutral-200/90 bg-[#ffffff] px-1.5 py-2.5 text-neutral-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-950"
                        >
                          <MessageCircle className="h-4 w-4 shrink-0 text-emerald-600" strokeWidth={1.85} aria-hidden="true" />
                          <span className="whitespace-nowrap text-[11px] font-medium leading-none">
                            {t("crm.drawer.whatsapp")}
                          </span>
                        </a>
                      ) : (
                        <span
                          title={t("crm.drawer.addPhoneForWhatsapp")}
                          className="pointer-events-none flex flex-col items-center justify-center gap-1.5 rounded-xl border border-neutral-200/90 bg-[#ffffff] px-1.5 py-2.5 text-neutral-700 opacity-45 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                        >
                          <MessageCircle className="h-4 w-4 shrink-0 text-emerald-600" strokeWidth={1.85} aria-hidden="true" />
                          <span className="whitespace-nowrap text-[11px] font-medium leading-none">
                            {t("crm.drawer.whatsapp")}
                          </span>
                        </span>
                      )}

                      {telegramUrl ? (
                        <a
                          href={telegramUrl}
                          target="_blank"
                          rel="noreferrer"
                          title={t("crm.drawer.writeTelegram")}
                          className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-neutral-200/90 bg-[#ffffff] px-1.5 py-2.5 text-neutral-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-950"
                        >
                          <Send className="h-4 w-4 shrink-0 text-sky-600" strokeWidth={1.85} aria-hidden="true" />
                          <span className="whitespace-nowrap text-[11px] font-medium leading-none">
                            {t("crm.drawer.telegram")}
                          </span>
                        </a>
                      ) : (
                        <span
                          title={t("crm.drawer.addPhoneOrTg")}
                          className="pointer-events-none flex flex-col items-center justify-center gap-1.5 rounded-xl border border-neutral-200/90 bg-[#ffffff] px-1.5 py-2.5 text-neutral-700 opacity-45 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                        >
                          <Send className="h-4 w-4 shrink-0 text-sky-600" strokeWidth={1.85} aria-hidden="true" />
                          <span className="whitespace-nowrap text-[11px] font-medium leading-none">
                            {t("crm.drawer.telegram")}
                          </span>
                        </span>
                      )}
                    </div>
                    {callStatusMsg ? (
                      <p className="text-[11.5px] text-neutral-600">
                        <span>{callStatusMsg}</span>
                      </p>
                    ) : null}
                  </div>
                </>
              )}
            </section>

            {/* Теги */}
            <section className="px-6 py-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                <span>{t("crm.drawer.sectionTags")}</span>
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {safeTags.map((tag) => (
                  <span
                    key={tag}
                    className="group/tag inline-flex items-center gap-1 rounded-full bg-neutral-200/65 px-2.5 py-1 text-xs font-medium text-neutral-700 transition hover:bg-neutral-200"
                  >
                    <span>{tag}</span>
                    <button
                      type="button"
                      aria-label={t("crm.drawer.removeTagAria", { tag })}
                      onClick={() => removeTag(tag)}
                      className="cursor-pointer rounded-full text-neutral-400 opacity-70 transition hover:text-neutral-900 group-hover/tag:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}

                {tagInputOpen ? (
                  <input
                    ref={tagInputRef}
                    value={tagDraft}
                    maxLength={40}
                    placeholder={t("crm.drawer.tagNamePlaceholder")}
                    onChange={(event) => setTagDraft(event.target.value)}
                    onBlur={addTag}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        addTag();
                      } else if (event.key === "Escape") {
                        event.stopPropagation();
                        setTagDraft("");
                        setTagInputOpen(false);
                      }
                    }}
                    className="h-7 w-28 rounded-full border border-neutral-300 bg-[#ffffff] px-2.5 text-xs text-neutral-900 outline-none placeholder:text-neutral-400 focus:ring-2 focus:ring-neutral-900/5"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setTagInputOpen(true)}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-dashed border-neutral-300/90 px-2.5 text-xs font-medium text-neutral-500 transition hover:border-neutral-400 hover:bg-[#ffffff] hover:text-neutral-900"
                  >
                    <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{t("crm.drawer.addTag")}</span>
                  </button>
                )}
              </div>
            </section>

            {/* Аккордеон: Ответы формы / квиза */}
            {hasFormAnswers ? (
              <section>
                <button
                  type="button"
                  aria-expanded={answersOpen}
                  onClick={() => {
                    answersTouchedRef.current = true;
                    setAnswersOpen((prev) => !prev);
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 px-6 py-3.5 text-left transition-colors hover:bg-neutral-100/80"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[12.5px] font-medium text-neutral-800">
                      {t("crm.drawer.sectionAnswers")}
                    </span>
                    <span className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-neutral-200/70 px-1.5 text-[10.5px] font-semibold tabular-nums text-neutral-600">
                      {answersCount}
                    </span>
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-neutral-400 transition-transform duration-150 ${answersOpen ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                </button>
                {answersOpen ? (
                  <div className="space-y-3 px-6 pb-5 pt-1">
                    {safeAnswers.booking ? (
                      <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-3">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                          <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{t("funnelBooking.runner.crmBookingLabel")}</span>
                        </div>
                        <p className="mt-1 text-[13px] font-medium text-neutral-900">
                          {safeAnswers.booking.startAt
                            ? formatBookingDateTime(
                                safeAnswers.booking.startAt,
                                safeAnswers.booking.timezone || "UTC",
                                locale,
                              )
                            : safeAnswers.booking.title || safeAnswers.booking.provider}
                          {safeAnswers.booking.timezone ? (
                            <span className="ml-1.5 text-xs font-normal text-neutral-500">
                              {safeAnswers.booking.timezone}
                            </span>
                          ) : null}
                        </p>
                        {safeAnswers.booking.meetUrl ? (
                          <a
                            href={safeAnswers.booking.meetUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 underline underline-offset-2 hover:text-emerald-900"
                          >
                            <span>{t("funnelBooking.runner.openMeetButton")}</span>
                          </a>
                        ) : safeAnswers.booking.eventUrl ? (
                          <a
                            href={safeAnswers.booking.eventUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 underline underline-offset-2 hover:text-emerald-900"
                          >
                            <span>{t("funnelBooking.runner.openEventButton")}</span>
                          </a>
                        ) : null}
                      </div>
                    ) : null}
                    {safeAnswers.eventReason ? (
                      <div>
                        <p className="text-xs text-neutral-500"><span>{t("crm.drawer.eventReasonLabel")}</span></p>
                        <p className="mt-0.5 break-words text-[13px] font-medium text-neutral-900">
                          {safeAnswers.eventReason}
                        </p>
                      </div>
                    ) : null}
                    {safeAnswers.resultText ? (
                      <div>
                        <p className="text-xs text-neutral-500"><span>{t("crm.drawer.resultLabel")}</span></p>
                        <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] font-medium text-neutral-900">
                          {safeAnswers.resultText}
                        </p>
                      </div>
                    ) : null}
                    {answerItems.map((item, idx) => {
                      const label = item.questionTitle ? humanizeDetailKey(item.questionTitle) : "";
                      return (
                        <div key={`${item.questionId}-${idx}`}>
                          {label ? (
                            <>
                              <p className="text-xs text-neutral-500">{label}</p>
                              <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] font-medium text-neutral-900">
                                {item.answerText || "—"}
                              </p>
                            </>
                          ) : (
                            <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-neutral-800">
                              {item.answerText || "—"}
                            </p>
                          )}
                          {item.fileUrl ? (
                            <a
                              href={item.fileUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-[#cf0234] hover:underline"
                            >
                              <FileText className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{item.fileName || t("crm.drawer.fileFallback")}</span>
                            </a>
                          ) : null}
                        </div>
                      );
                    })}
                    {answerItems.length === 0 &&
                      extractedEntries.map(([key, value]) => (
                        <div key={key}>
                          <p className="text-xs text-neutral-500">{humanizeDetailKey(key)}</p>
                          <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] font-medium text-neutral-900">
                            {value}
                          </p>
                        </div>
                      ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            {/* Аккордеон: Источник и UTM */}
            <section>
              <button
                type="button"
                aria-expanded={attributionOpen}
                onClick={() => setAttributionOpen((prev) => !prev)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 px-6 py-3.5 text-left transition-colors hover:bg-neutral-100/80"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[12.5px] font-medium text-neutral-800">
                    {t("crm.drawer.sectionSource")}
                  </span>
                  {attributionCount > 0 ? (
                    <span className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-neutral-200/70 px-1.5 text-[10.5px] font-semibold tabular-nums text-neutral-600">
                      {attributionCount}
                    </span>
                  ) : null}
                </span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-neutral-400 transition-transform duration-150 ${attributionOpen ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </button>
              {attributionOpen ? (
                <div className="space-y-2 px-6 pb-5 pt-1 text-xs">
                  <div className="flex items-start justify-between gap-3">
                    <span className="shrink-0 text-neutral-500"><span>{t("crm.deals.colSource")}</span></span>
                    <span className="min-w-0 break-all text-right font-medium text-neutral-900">
                      {safeAnswers.siteId ? (
                        <Link
                          href={`/funnels/${safeAnswers.siteId}`}
                          className="underline-offset-2 hover:underline"
                        >
                          {deal.sourceLabel || src.label}
                        </Link>
                      ) : (
                        deal.sourceLabel || src.label
                      )}
                    </span>
                  </div>
                  {safeAnswers.bonusTitle ? (
                    <div className="flex items-start justify-between gap-3">
                      <span className="shrink-0 text-neutral-500"><span>{t("crm.drawer.bonusLabel")}</span></span>
                      <span className="min-w-0 break-words text-right font-medium text-neutral-900">
                        {safeAnswers.bonusTitle}
                      </span>
                    </div>
                  ) : null}
                  {safeAnswers.pageUrl ? (
                    <div className="flex items-start justify-between gap-3">
                      <span className="shrink-0 text-neutral-500"><span>{t("crm.drawer.pageUrlLabel")}</span></span>
                      <span className="min-w-0 break-all text-right font-medium text-neutral-800">
                        {safeAnswers.pageUrl}
                      </span>
                    </div>
                  ) : null}
                  {utmEntries.map(([key, value]) => (
                    <div key={key} className="flex items-start justify-between gap-3">
                      <span className="shrink-0 font-mono text-[11px] text-neutral-500">{key}</span>
                      <span className="min-w-0 break-all text-right font-medium text-neutral-900">
                        {value}
                      </span>
                    </div>
                  ))}
                  {attributionCount === 0 ? (
                    <p className="text-neutral-400"><span>{t("crm.drawer.noUtm")}</span></p>
                  ) : null}
                </div>
              ) : null}
            </section>
          </div>

          {/* Правая колонка: вкладки (Лента | Чек-лист | Оплаты) + единый таймлайн + композер */}
          <div className="flex min-h-[460px] flex-col overflow-hidden bg-[#ffffff]">
            <div className="flex shrink-0 items-center gap-1 border-b border-neutral-200/80 bg-neutral-50/50 px-5 py-2">
              <button
                type="button"
                onClick={() => setDrawerRightMode("timeline")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] transition-colors ${
                  drawerRightMode === "timeline"
                    ? "bg-[#ffffff] font-medium text-neutral-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-neutral-200/80"
                    : "text-neutral-500 hover:text-neutral-900"
                }`}
              >
                <span>{t("crm.drawer.filterFeed")}</span>
              </button>
              <button
                type="button"
                onClick={() => setDrawerRightMode("checklist")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] transition-colors ${
                  drawerRightMode === "checklist"
                    ? "bg-[#ffffff] font-medium text-neutral-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-neutral-200/80"
                    : "text-neutral-500 hover:text-neutral-900"
                }`}
              >
                <ListChecks className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t("crm.projects.tabChecklist")}</span>
                {deal.checklistProgress && deal.checklistProgress.total > 0 ? (
                  <span className="rounded-full bg-neutral-100 px-1.5 py-0.5 text-[10.5px] font-semibold leading-none tabular-nums text-neutral-600">
                    {deal.checklistProgress.done}/{deal.checklistProgress.total}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                onClick={() => setDrawerRightMode("payments")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] transition-colors ${
                  drawerRightMode === "payments"
                    ? "bg-[#ffffff] font-medium text-neutral-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-neutral-200/80"
                    : "text-neutral-500 hover:text-neutral-900"
                }`}
              >
                <Wallet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t("crm.projects.tabPayments")}</span>
                {deal.paymentSummary && (deal.paymentSummary.paidTotal > 0 || deal.paymentSummary.plannedTotal > 0) ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold leading-none tabular-nums ${
                      deal.paymentSummary.paidTotal > 0
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-neutral-100 text-neutral-600"
                    }`}
                  >
                    {deal.paymentSummary.hasContractAmount && deal.paymentSummary.paidPct !== null
                      ? `${deal.paymentSummary.paidPct}%`
                      : deal.paymentSummary.paidTotal > 0
                        ? formatMoney(deal.paymentSummary.paidTotal, deal.currency)
                        : formatMoney(deal.paymentSummary.plannedTotal, deal.currency)}
                  </span>
                ) : null}
              </button>
            </div>

            {drawerRightMode === "checklist" ? (
              <DealChecklistPanel
                dealId={deal.id}
                pipeline={effectivePipeline}
                onProgressChange={(progress) => {
                  onPatchDealLocal?.(deal.id, (curr) => ({
                    ...curr,
                    checklistProgress: progress,
                  }));
                }}
              />
            ) : drawerRightMode === "payments" ? (
              <DealPaymentsPanel
                dealId={deal.id}
                contractAmount={deal.amount}
                currency={deal.currency}
                onCurrencyChange={async (nextCurrency) => {
                  await onSaveDeal(deal.id, { currency: nextCurrency }, (item) => ({
                    ...item,
                    currency: nextCurrency,
                  }));
                }}
                onSummaryChange={(summary) => {
                  onPatchDealLocal?.(deal.id, (curr) => ({
                    ...curr,
                    paymentSummary: summary,
                  }));
                }}
              />
            ) : (
              <>
                {openTasks[0] && taskBarState.kind !== "overdue" ? (
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-neutral-200/80 bg-neutral-50/70 px-5 py-2.5">
                    <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                          trafficLightInfo(openTasks[0].dueAt, nowMs, locale).dotClass
                        }`}
                      />
                      <span className="truncate font-medium text-neutral-900">
                        {taskTypeLabel(openTasks[0].type, locale)}: {openTasks[0].title}
                      </span>
                      <span className="shrink-0 text-neutral-500">
                        · {formatTaskDueShort(openTasks[0].dueAt, nowMs, locale)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCompletingTask(openTasks[0]!)}
                      className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-neutral-200 bg-[#ffffff] px-2.5 text-[11.5px] font-medium text-neutral-900 hover:border-neutral-300"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      <span>{t("crm.drawer.completeTask")}</span>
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
              </>
            )}
          </div>
        </div>
      </aside>

      {manualHandoffOpen && projectPipelines.length > 0 ? (
        <HandoffDealModal
          mode="manual"
          deal={deal}
          sourcePipeline={effectivePipeline}
          projectPipelines={projectPipelines}
          teamMembers={teamMembers}
          defaultOwnerId={actorId ?? null}
          submitting={handoffBusy}
          error={manualHandoffError}
          onCancel={() => {
            if (!handoffBusy) {
              setManualHandoffOpen(false);
              setManualHandoffError("");
            }
          }}
          onConfirm={handleManualHandoffConfirm}
        />
      ) : null}

      {deleteModalOpen ? (
        <DeleteDealModal
          dealTitle={deal.title}
          deleting={deletingDeal}
          onCancel={() => {
            if (!deletingDeal) setDeleteModalOpen(false);
          }}
          onConfirm={() => void handleConfirmDeleteDeal()}
        />
      ) : null}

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
