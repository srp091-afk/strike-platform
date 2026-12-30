"use client";

import {
  Bell,
  CheckCheck,
  CreditCard,
  Globe,
  MessageSquareWarning,
  Settings,
  Trash2,
  WifiOff,
  Workflow,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  applyDismiss,
  applyMarkAllRead,
  applyMarkRead,
  computeNotificationState,
  formatNoticeRelativeTime,
  noticeDismissKey,
  noticeReadKey,
  type CabinetNotice,
  type NoticeCategory,
} from "@/lib/notifications/feed";
import { useI18n } from "@/lib/i18n/locale-provider";
import { cn } from "@/lib/utils";

type NoticeSyncPayload = {
  cabinetId: string;
  readKeys: string[];
  dismissedKeys: string[];
};

const syncListeners = new Set<(payload: NoticeSyncPayload) => void>();
const CACHE_PREFIX = "strike:notices:v1:";

type PanelBox = { top: number; left: number; width: number };
type FilterTab = "all" | "unread";

function readLocalCache(cabinetId: string): { read: string[]; dismissed: string[] } {
  if (!cabinetId || typeof window === "undefined") return { read: [], dismissed: [] };
  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${cabinetId}`);
    if (!raw) return { read: [], dismissed: [] };
    const parsed = JSON.parse(raw) as { read?: unknown; dismissed?: unknown };
    return {
      read: Array.isArray(parsed.read)
        ? parsed.read.filter((v): v is string => typeof v === "string").slice(-150)
        : [],
      dismissed: Array.isArray(parsed.dismissed)
        ? parsed.dismissed.filter((v): v is string => typeof v === "string").slice(-150)
        : [],
    };
  } catch {
    return { read: [], dismissed: [] };
  }
}

function writeLocalCache(cabinetId: string, readKeys: Set<string>, dismissedKeys: Set<string>) {
  if (!cabinetId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      `${CACHE_PREFIX}${cabinetId}`,
      JSON.stringify({
        read: [...readKeys].slice(-150),
        dismissed: [...dismissedKeys].slice(-150),
      }),
    );
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

function persistKeys(keys: string[]) {
  if (keys.length === 0) return;
  const unique = [...new Set(keys)].slice(0, 60);
  void fetch("/api/notices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ keys: unique }),
    keepalive: true,
  }).catch(() => undefined);
}

function CategoryIcon({
  category,
  tone,
}: {
  category: NoticeCategory;
  tone: "warning" | "info";
}) {
  const Icon =
    category === "support"
      ? MessageSquareWarning
      : category === "crm"
        ? Workflow
        : category === "channel"
          ? WifiOff
          : category === "billing"
            ? CreditCard
            : category === "site"
              ? Globe
              : Bell;

  return (
    <span
      className={cn(
        "mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border",
        tone === "warning"
          ? "border-rose-200/70 bg-rose-50/50 text-rose-700"
          : "border-neutral-200/80 bg-neutral-50 text-neutral-600",
      )}
    >
      <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
    </span>
  );
}

export function NoticeBell({
  notices,
  cabinetId,
  readKeys,
  dismissedKeys = [],
  className,
}: {
  notices: CabinetNotice[];
  cabinetId: string;
  readKeys: readonly string[];
  dismissedKeys?: readonly string[];
  compact?: boolean;
  className?: string;
}) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<FilterTab>("all");
  const [box, setBox] = useState<PanelBox | null>(null);
  const [localRead, setLocalRead] = useState<Set<string>>(() => new Set(readKeys));
  const [localDismissed, setLocalDismissed] = useState<Set<string>>(() => new Set(dismissedKeys));

  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  // Hydrate cached keys per cabinetId on client mount / cabinet switch.
  useEffect(() => {
    const cached = readLocalCache(cabinetId);
    const timer = window.setTimeout(() => {
      setLocalRead((prev) => {
        const next = new Set(prev);
        for (const key of cached.read) next.add(key);
        return next;
      });
      setLocalDismissed((prev) => {
        const next = new Set(prev);
        for (const key of cached.dismissed) next.add(key);
        return next;
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [cabinetId]);

  useEffect(() => {
    function onSync(payload: NoticeSyncPayload) {
      if (payload.cabinetId !== cabinetId) return;
      if (payload.readKeys.length > 0) {
        setLocalRead((curr) => {
          const next = new Set(curr);
          for (const key of payload.readKeys) next.add(key);
          return next;
        });
      }
      if (payload.dismissedKeys.length > 0) {
        setLocalDismissed((curr) => {
          const next = new Set(curr);
          for (const key of payload.dismissedKeys) next.add(key);
          return next;
        });
      }
    }
    syncListeners.add(onSync);
    return () => {
      syncListeners.delete(onSync);
    };
  }, [cabinetId]);

  const mergedRead = useMemo(() => {
    const set = new Set(readKeys);
    for (const key of localRead) set.add(key);
    return set;
  }, [readKeys, localRead]);

  const mergedDismissed = useMemo(() => {
    const set = new Set(dismissedKeys);
    for (const key of localDismissed) set.add(key);
    return set;
  }, [dismissedKeys, localDismissed]);

  const { visibleNotices, unreadNotices, unreadCount, readCount, isRead } = useMemo(
    () => computeNotificationState(notices, cabinetId, mergedRead, mergedDismissed),
    [notices, cabinetId, mergedRead, mergedDismissed],
  );

  const displayedNotices = filter === "unread" ? unreadNotices : visibleNotices;

  function broadcastAndPersist(nextRead: Set<string>, nextDismissed: Set<string>, keysToSend: string[]) {
    writeLocalCache(cabinetId, nextRead, nextDismissed);
    const readDelta = keysToSend.filter((k) => !k.startsWith("dismiss:"));
    const dismissDelta = keysToSend.filter((k) => k.startsWith("dismiss:"));
    for (const listener of syncListeners) {
      listener({ cabinetId, readKeys: readDelta, dismissedKeys: dismissDelta });
    }
    persistKeys(keysToSend);
  }

  function handleMarkOneRead(notice: CabinetNotice) {
    if (!cabinetId || isRead(notice)) return;
    const nextRead = applyMarkRead(mergedRead, cabinetId, [notice.id]);
    const key = noticeReadKey(cabinetId, notice.id);
    setLocalRead(nextRead);
    broadcastAndPersist(nextRead, mergedDismissed, [key]);
  }

  function handleMarkAllRead() {
    if (!cabinetId || unreadNotices.length === 0) return;
    const nextRead = applyMarkAllRead(mergedRead, cabinetId, visibleNotices);
    const keys = unreadNotices.map((notice) => noticeReadKey(cabinetId, notice.id));
    setLocalRead(nextRead);
    broadcastAndPersist(nextRead, mergedDismissed, keys);
  }

  function handleDismissOne(notice: CabinetNotice) {
    if (!cabinetId) return;
    const { readKeys: nextRead, dismissedKeys: nextDismissed } = applyDismiss(
      mergedRead,
      mergedDismissed,
      cabinetId,
      [notice.id],
    );
    const keys = [
      noticeReadKey(cabinetId, notice.id),
      noticeDismissKey(cabinetId, notice.id),
    ];
    setLocalRead(nextRead);
    setLocalDismissed(nextDismissed);
    broadcastAndPersist(nextRead, nextDismissed, keys);
  }

  function handleClearRead() {
    if (!cabinetId) return;
    const readItems = visibleNotices.filter((notice) => isRead(notice));
    if (readItems.length === 0) return;
    const ids = readItems.map((notice) => notice.id);
    const { readKeys: nextRead, dismissedKeys: nextDismissed } = applyDismiss(
      mergedRead,
      mergedDismissed,
      cabinetId,
      ids,
    );
    const keys = readItems.flatMap((notice) => [
      noticeReadKey(cabinetId, notice.id),
      noticeDismissKey(cabinetId, notice.id),
    ]);
    setLocalRead(nextRead);
    setLocalDismissed(nextDismissed);
    broadcastAndPersist(nextRead, nextDismissed, keys);
  }

  function place(height = 460) {
    const button = buttonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const margin = 12;
    const width = Math.min(380, window.innerWidth - margin * 2);
    const besideSidebar = rect.left < window.innerWidth * 0.55;
    let left = besideSidebar ? rect.right + 8 : rect.right - width;
    left = Math.min(Math.max(margin, left), window.innerWidth - margin - width);
    let top = besideSidebar ? rect.top : rect.bottom + 8;
    if (top + height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - margin - height);
    }
    setBox({ top, left, width });
  }

  useLayoutEffect(() => {
    if (!open) return;
    const height = panelRef.current?.offsetHeight ?? 460;
    place(height);
  }, [open, displayedNotices.length, filter]);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onMove() {
      place(panelRef.current?.offsetHeight ?? 460);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open]);

  const panel =
    open && box && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-label={t("shell.notices.title")}
            style={{ top: box.top, left: box.left, width: box.width }}
            className="studio-ink fixed z-[80] w-[380px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-neutral-200 bg-[#ffffff] text-neutral-950 shadow-xl"
          >
            {/* Шапка */}
            <div className="border-b border-neutral-100 px-4 pb-3 pt-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="font-sans text-[13.5px] font-semibold tracking-[-0.01em] text-neutral-950">
                    <span>{t("shell.notices.title")}</span>
                  </h3>
                  {unreadCount > 0 ? (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-50 px-1.5 font-sans text-[11px] font-semibold tabular-nums text-rose-700">
                      {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center gap-1">
                  {unreadCount > 0 ? (
                    <button
                      type="button"
                      onClick={handleMarkAllRead}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 font-sans text-[11.5px] font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-950"
                    >
                      <CheckCheck className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>{t("shell.notices.markAllRead")}</span>
                    </button>
                  ) : null}
                  {readCount > 0 ? (
                    <button
                      type="button"
                      onClick={handleClearRead}
                      title={t("shell.notices.clearRead")}
                      aria-label={t("shell.notices.clearRead")}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 font-sans text-[11.5px] font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      {unreadCount === 0 ? <span>{t("shell.notices.clearRead")}</span> : null}
                    </button>
                  ) : null}
                  <Link
                    href="/settings?tab=notifications"
                    onClick={() => setOpen(false)}
                    title={t("shell.notices.settingsTooltip")}
                    aria-label={t("shell.notices.settingsTooltip")}
                    className="grid size-7 shrink-0 place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700"
                  >
                    <Settings className="h-[15px] w-[15px]" strokeWidth={1.75} aria-hidden="true" />
                  </Link>
                </div>
              </div>

              <div className="mt-2.5 inline-flex items-center gap-0.5 rounded-lg bg-neutral-100/80 p-0.5 ring-1 ring-inset ring-neutral-200/70">
                {(
                  [
                    ["all", t("shell.notices.filterAll")],
                    ["unread", t("shell.notices.filterUnread")],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFilter(id)}
                    className={cn(
                      "cursor-pointer rounded-[6px] px-2.5 py-1 font-sans text-[12px] font-medium transition-all",
                      filter === id
                        ? "bg-[#ffffff] text-neutral-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                        : "text-neutral-500 hover:text-neutral-800",
                    )}
                  >
                    <span>{label}</span>
                    {id === "unread" && unreadCount > 0 ? (
                      <span className="ml-1.5 text-[11px] tabular-nums text-neutral-400">
                        {unreadCount}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            </div>

            {/* Список */}
            <div className="scrollbar-crm max-h-[420px] overflow-y-auto">
              {displayedNotices.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
                  <div className="grid size-10 place-items-center rounded-xl border border-neutral-200/80 bg-neutral-50 text-neutral-400">
                    <Bell className="size-4" strokeWidth={1.75} aria-hidden="true" />
                  </div>
                  <p className="mt-3 font-sans text-[13px] font-medium text-neutral-700">
                    <span>
                      {filter === "unread"
                        ? t("shell.notices.emptyUnread")
                        : t("shell.notices.empty")}
                    </span>
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-neutral-100">
                  {displayedNotices.map((notice) => {
                    const read = isRead(notice);
                    const timeLabel = formatNoticeRelativeTime(notice.createdAt, locale);
                    return (
                      <li
                        key={notice.id}
                        className={cn(
                          "group relative flex items-start transition-colors hover:bg-neutral-50/90",
                          read && "opacity-75 hover:opacity-100",
                        )}
                      >
                        <Link
                          href={notice.href}
                          onClick={() => {
                            handleMarkOneRead(notice);
                            setOpen(false);
                          }}
                          className="flex min-w-0 flex-1 items-start gap-3 px-4 py-3 pr-9"
                        >
                          <CategoryIcon category={notice.category} tone={notice.tone} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <span
                                className={cn(
                                  "min-w-0 font-sans text-[13px] font-medium leading-snug tracking-[-0.01em]",
                                  notice.tone === "warning"
                                    ? "text-rose-700"
                                    : "text-neutral-900",
                                )}
                              >
                                {notice.title}
                              </span>
                              <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                                {timeLabel ? (
                                  <span className="font-sans text-[11px] tabular-nums text-neutral-400">
                                    {timeLabel}
                                  </span>
                                ) : null}
                                {!read ? (
                                  <span
                                    aria-hidden="true"
                                    className="size-1.5 shrink-0 rounded-full bg-strike"
                                  />
                                ) : null}
                              </div>
                            </div>
                            <p className="mt-0.5 line-clamp-2 font-sans text-xs leading-relaxed text-neutral-500">
                              <span>{notice.detail}</span>
                            </p>
                          </div>
                        </Link>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            handleDismissOne(notice);
                          }}
                          aria-label={t("shell.notices.dismissAria")}
                          title={t("shell.notices.dismissAria")}
                          className="absolute right-2.5 top-2.5 grid size-6 cursor-pointer place-items-center rounded-md text-neutral-400 opacity-0 transition-all hover:bg-neutral-200/70 hover:text-neutral-700 focus:opacity-100 group-hover:opacity-100"
                        >
                          <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={
          unreadCount > 0
            ? t("shell.notices.ariaCount", { count: unreadCount })
            : t("shell.notices.aria")
        }
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((current) => {
            const next = !current;
            if (next) place();
            return next;
          });
        }}
        className="relative grid size-8 cursor-pointer place-items-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
      >
        <Bell className="size-[18px]" strokeWidth={1.75} />
        {unreadCount > 0 ? (
          <span className="absolute right-0.5 top-0.5 grid min-w-4 place-items-center rounded-full bg-strike px-1 text-[10px] font-semibold leading-4 tabular-nums text-[#ffffff]">
            <span>{unreadCount > 9 ? "9+" : unreadCount}</span>
          </span>
        ) : null}
      </button>
      {panel}
    </div>
  );
}
