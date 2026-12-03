import "server-only";

import {
  batchUpdateCells,
  GoogleSheetsError,
  isGoogleSheetsConfigured,
  normalizeColumnLetter,
  normalizePhone,
  readSheetColumns,
  type SheetCellUpdate,
} from "@/lib/google-sheets";
import { getCampaign } from "@/lib/outreach";
import { normalizeSchedule } from "@/lib/outreach-schedule";
import {
  OUTREACH_MAX_ROWS,
  readGoogleSheetsConfig,
  type GoogleSheetsDateFormat,
  type GoogleSheetsSyncConfig,
} from "@/lib/outreach-types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const WORKER_SYNC_TIMEOUT_MS = 8000;

export type SyncContactInput = {
  phone: string;
  status: "success" | "error";
  sentAt?: string | null;
  error?: string | null;
};

export type SyncPlanResult = {
  updates: SheetCellUpdate[];
  updated: number;
  skippedOtherSender: number;
  skippedNoChanges: number;
  notFound: number;
};

export type SyncSummary = {
  updated: number;
  skippedOtherSender: number;
  skippedNoChanges: number;
  notFound: number;
  totalProcessed: number;
  lastSyncAt: string;
};

export function formatDateInTimeZone(
  input: Date | string,
  timezone: string,
  format: GoogleSheetsDateFormat,
): string {
  const date = typeof input === "string" ? new Date(input) : input;
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const safeZone = normalizeSchedule({ timezone }).timezone;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: safeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(safeDate);

  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const dd = pick("day");
  const mm = pick("month");
  const yyyy = pick("year");
  const yy = yyyy.slice(-2);
  const rawHour = pick("hour");
  const hh = rawHour === "24" ? "00" : rawHour;
  const min = pick("minute");

  if (format === "DD.MM.YYYY") return `${dd}.${mm}.${yyyy}`;
  if (format === "DD.MM.YYYY HH:mm") return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
  return `${dd}.${mm}.${yy}`;
}

function configuredColumns(config: GoogleSheetsSyncConfig): string[] {
  const candidates = [
    config.columns.phone,
    config.columns.date,
    config.columns.status,
    config.columns.sender,
    config.columns.comment,
  ];
  return Array.from(
    new Set(candidates.map((col) => normalizeColumnLetter(col)).filter((col): col is string => col !== null)),
  );
}

function buildPhoneRowMap(phoneValues: string[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  // Строка 1 (index 0) — заголовки листа; данные начинаются со 2-й строки (index 1).
  for (let index = 1; index < phoneValues.length; index += 1) {
    const digits = normalizePhone(phoneValues[index]);
    if (digits.length < 6) continue;
    const rowNumber = index + 1;
    const list = map.get(digits);
    if (list) list.push(rowNumber);
    else map.set(digits, [rowNumber]);
  }
  return map;
}

export function planSheetUpdatesForContacts(params: {
  config: GoogleSheetsSyncConfig;
  timezone: string;
  columnsData: Record<string, string[]>;
  contacts: SyncContactInput[];
}): SyncPlanResult {
  const { config, timezone, columnsData, contacts } = params;
  const phoneCol = normalizeColumnLetter(config.columns.phone);
  if (!phoneCol) {
    return {
      updates: [],
      updated: 0,
      skippedOtherSender: 0,
      skippedNoChanges: 0,
      notFound: contacts.length,
    };
  }

  const dateCol = normalizeColumnLetter(config.columns.date);
  const statusCol = normalizeColumnLetter(config.columns.status);
  const senderCol = normalizeColumnLetter(config.columns.sender);
  const commentCol = normalizeColumnLetter(config.columns.comment);

  const senderLabel = (config.values.sender_label ?? "").trim();
  const statusSent = (config.values.status_sent ?? "").trim();
  const statusError = (config.values.status_error ?? "").trim();

  const phoneRowMap = buildPhoneRowMap(columnsData[phoneCol] ?? []);
  const cellOverlay = new Map<string, string>();
  const updatesByKey = new Map<string, SheetCellUpdate>();

  const readCell = (col: string | null, row: number): string => {
    if (!col) return "";
    const key = `${col}:${row}`;
    if (cellOverlay.has(key)) return cellOverlay.get(key) ?? "";
    const values = columnsData[col] ?? [];
    return String(values[row - 1] ?? "");
  };

  const stageWrite = (col: string | null, row: number, value: string): boolean => {
    if (!col) return false;
    const current = readCell(col, row);
    if (current.trim() === value.trim() && current === value) return false;
    const key = `${col}:${row}`;
    cellOverlay.set(key, value);
    updatesByKey.set(key, { row, col, value });
    return true;
  };

  let updated = 0;
  let skippedOtherSender = 0;
  let skippedNoChanges = 0;
  let notFound = 0;

  for (const contact of contacts) {
    const targetDigits = normalizePhone(contact.phone);
    if (targetDigits.length < 6) {
      notFound += 1;
      continue;
    }

    const candidates = phoneRowMap.get(targetDigits);
    if (!candidates || candidates.length === 0) {
      notFound += 1;
      continue;
    }

    let chosenRow: number | null = null;
    if (senderCol && senderLabel) {
      const targetSenderLower = senderLabel.toLowerCase();
      const matchedSenderRow = candidates.find(
        (row) => readCell(senderCol, row).trim().toLowerCase() === targetSenderLower,
      );
      if (matchedSenderRow !== undefined) {
        chosenRow = matchedSenderRow;
      } else {
        const emptySenderRow = candidates.find((row) => readCell(senderCol, row).trim() === "");
        if (emptySenderRow !== undefined) {
          chosenRow = emptySenderRow;
        } else if (config.rules.strict_sender_match) {
          skippedOtherSender += 1;
          continue;
        } else {
          chosenRow = candidates[0];
        }
      }
    } else {
      chosenRow = candidates[0];
    }

    let rowChanged = false;

    if (dateCol && contact.status === "success") {
      const existingDate = readCell(dateCol, chosenRow).trim();
      if (existingDate === "" || config.rules.overwrite_existing_date) {
        const formatted = formatDateInTimeZone(
          contact.sentAt || new Date(),
          timezone,
          config.values.date_format,
        );
        if (existingDate !== formatted && stageWrite(dateCol, chosenRow, formatted)) {
          rowChanged = true;
        }
      }
    }

    if (statusCol) {
      const nextStatus = contact.status === "success" ? statusSent : statusError;
      if (nextStatus) {
        const existingStatus = readCell(statusCol, chosenRow).trim();
        const isExistingErrorStatus =
          contact.status === "success" &&
          statusError !== "" &&
          existingStatus.toLowerCase() === statusError.toLowerCase();
        const canWriteStatus =
          existingStatus === "" || config.rules.overwrite_existing_status || isExistingErrorStatus;
        if (canWriteStatus && existingStatus !== nextStatus && stageWrite(statusCol, chosenRow, nextStatus)) {
          rowChanged = true;
        }
      }
    }

    if (senderCol && senderLabel) {
      const existingSender = readCell(senderCol, chosenRow).trim();
      if ((existingSender === "" || !config.rules.strict_sender_match) && existingSender !== senderLabel) {
        if (stageWrite(senderCol, chosenRow, senderLabel)) {
          rowChanged = true;
        }
      }
    }

    if (commentCol && contact.status === "error" && config.values.write_error_to_comment) {
      const errorText = String(contact.error ?? "").replace(/\s+/g, " ").trim().slice(0, 280);
      if (errorText) {
        const existingComment = readCell(commentCol, chosenRow).trim();
        if (existingComment === "" && stageWrite(commentCol, chosenRow, errorText)) {
          rowChanged = true;
        }
      }
    }

    if (rowChanged) updated += 1;
    else skippedNoChanges += 1;
  }

  return {
    updates: Array.from(updatesByKey.values()),
    updated,
    skippedOtherSender,
    skippedNoChanges,
    notFound,
  };
}

async function persistSyncMeta(
  campaignId: string,
  userId: string,
  config: GoogleSheetsSyncConfig,
  patch: { last_sync_at?: string | null; last_sync_error: string | null },
) {
  try {
    const nextConfig: GoogleSheetsSyncConfig = {
      ...config,
      last_sync_at: patch.last_sync_at !== undefined ? patch.last_sync_at : (config.last_sync_at ?? null),
      last_sync_error: patch.last_sync_error,
    };
    await createSupabaseAdminClient()
      .from("outreach_campaigns")
      .update({ google_sheets_config: nextConfig })
      .eq("id", campaignId)
      .eq("user_id", userId);
  } catch {
    // Ошибка сохранения статуса синхронизации не должна ломать основной поток.
  }
}

export async function syncCampaignToGoogleSheets(userId: string, campaignId: string): Promise<SyncSummary> {
  const campaign = await getCampaign(userId, campaignId);
  if (!campaign) {
    throw new GoogleSheetsError("Кампания не найдена.", 404);
  }
  const config = campaign.google_sheets_config;
  if (!config?.enabled) {
    throw new GoogleSheetsError("Синхронизация с Google Таблицей отключена.", 400);
  }
  if (!isGoogleSheetsConfigured()) {
    throw new GoogleSheetsError("Интеграция с Google Таблицами не настроена на сервере.", 503);
  }
  if (!config.spreadsheet_id || !config.sheet_name || !config.columns.phone) {
    throw new GoogleSheetsError("Заполните ссылку на таблицу, лист и колонку с телефоном.", 400);
  }
  if (!campaign.contact_column) {
    throw new GoogleSheetsError("В кампании не выбрана колонка с телефоном/контактом.", 400);
  }

  const supabase = createSupabaseAdminClient();
  const { data: rows, error } = await supabase
    .from("outreach_logs")
    .select("contact_data, strike_status, strike_sent_time, strike_error")
    .eq("campaign_id", campaignId)
    .in("strike_status", ["success", "error"])
    .order("row_index", { ascending: true })
    .limit(OUTREACH_MAX_ROWS);

  if (error) {
    throw new GoogleSheetsError(error.message, 500);
  }

  const contacts: SyncContactInput[] = (rows ?? []).map((row) => {
    const data =
      row.contact_data && typeof row.contact_data === "object" && !Array.isArray(row.contact_data)
        ? (row.contact_data as Record<string, unknown>)
        : {};
    const phone = String(data[campaign.contact_column!] ?? "");
    return {
      phone,
      status: row.strike_status === "error" ? "error" : "success",
      sentAt: typeof row.strike_sent_time === "string" ? row.strike_sent_time : null,
      error: typeof row.strike_error === "string" ? row.strike_error : null,
    };
  });

  try {
    const colsToRead = configuredColumns(config);
    const columnsData = await readSheetColumns(config.spreadsheet_id, config.sheet_name, colsToRead);
    const plan = planSheetUpdatesForContacts({
      config,
      timezone: campaign.timezone,
      columnsData,
      contacts,
    });
    if (plan.updates.length > 0) {
      await batchUpdateCells(config.spreadsheet_id, config.sheet_name, plan.updates);
    }

    const lastSyncAt = new Date().toISOString();
    await persistSyncMeta(campaignId, userId, config, {
      last_sync_at: lastSyncAt,
      last_sync_error: null,
    });

    return {
      updated: plan.updated,
      skippedOtherSender: plan.skippedOtherSender,
      skippedNoChanges: plan.skippedNoChanges,
      notFound: plan.notFound,
      totalProcessed: contacts.length,
      lastSyncAt,
    };
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "Ошибка синхронизации с Google Таблицей.";
    await persistSyncMeta(campaignId, userId, config, { last_sync_error: message });
    throw caught;
  }
}

export async function syncSingleOutreachContactToSheets(params: {
  campaignId: string;
  userId: string;
  config: GoogleSheetsSyncConfig | null;
  timezone: string;
  phone: string;
  status: "success" | "error";
  sentAt?: string | null;
  error?: string | null;
}): Promise<void> {
  const { campaignId, userId, timezone, phone, status, sentAt, error } = params;
  const config = readGoogleSheetsConfig(params.config);
  if (!config?.enabled || !config.spreadsheet_id || !config.sheet_name || !config.columns.phone) return;
  if (!isGoogleSheetsConfigured()) return;
  if (normalizePhone(phone).length < 6) return;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutGuard = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Таймаут синхронизации Google Таблицы (8 с)")), WORKER_SYNC_TIMEOUT_MS);
  });

  try {
    await Promise.race([
      (async () => {
        const colsToRead = configuredColumns(config);
        const columnsData = await readSheetColumns(config.spreadsheet_id, config.sheet_name, colsToRead, {
          timeoutMs: WORKER_SYNC_TIMEOUT_MS,
        });
        const plan = planSheetUpdatesForContacts({
          config,
          timezone,
          columnsData,
          contacts: [{ phone, status, sentAt, error }],
        });
        if (plan.updates.length > 0) {
          await batchUpdateCells(config.spreadsheet_id, config.sheet_name, plan.updates, {
            timeoutMs: WORKER_SYNC_TIMEOUT_MS,
          });
        }
        await persistSyncMeta(campaignId, userId, config, {
          last_sync_at: new Date().toISOString(),
          last_sync_error: null,
        });
      })(),
      timeoutGuard,
    ]);
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "Ошибка синхронизации с Google Таблицей";
    console.error(`[outreach-sheets] ${campaignId}: ${message}`);
    await persistSyncMeta(campaignId, userId, config, { last_sync_error: message });
  } finally {
    clearTimeout(timer);
  }
}
