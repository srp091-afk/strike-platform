import { isValidAdminUserId } from "@/lib/admin/sites-access";

export const MIN_ADMIN_CREDIT_AMOUNT = 1;
export const MAX_ADMIN_CREDIT_AMOUNT = 10_000_000;
export const MAX_ADMIN_CREDIT_REASON_LENGTH = 200;
export const ADMIN_CREDIT_PRESETS = [500, 1_000, 5_000, 10_000, 50_000] as const;

export const DEFAULT_ADMIN_ADD_REASON = "Ручное начисление администратором";
export const DEFAULT_ADMIN_DEDUCT_REASON = "Ручное списание администратором";

export type AdminCreditMode = "add" | "deduct";

export type AdminCreditTransaction = {
  id: string;
  createdAt: string;
  kind: string;
  description: string;
  method: string;
  delta: number;
  isManualAdmin: boolean;
  adminUserId: string | null;
};

export type AdminCreditAdjustInput = {
  userId?: unknown;
  mode?: unknown;
  amount?: unknown;
  reason?: unknown;
};

export function parseAdminCreditMode(
  value: unknown,
): { ok: true; value: AdminCreditMode } | { ok: false; error: string } {
  if (value === "add" || value === "deduct") {
    return { ok: true, value };
  }
  return { ok: false, error: "Допустимые режимы операции: add (начислить) или deduct (списать)." };
}

export function parseAdminCreditAmount(
  value: unknown,
): { ok: true; value: number } | { ok: false; error: string } {
  let numeric: number;
  if (typeof value === "number") {
    numeric = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim().replace(/\s+/g, "");
    if (!/^\d+$/.test(trimmed)) {
      return {
        ok: false,
        error: `Сумма должна быть целым числом от ${MIN_ADMIN_CREDIT_AMOUNT} до ${MAX_ADMIN_CREDIT_AMOUNT}.`,
      };
    }
    numeric = Number(trimmed);
  } else {
    return {
      ok: false,
      error: `Сумма должна быть целым числом от ${MIN_ADMIN_CREDIT_AMOUNT} до ${MAX_ADMIN_CREDIT_AMOUNT}.`,
    };
  }

  if (
    !Number.isFinite(numeric) ||
    !Number.isSafeInteger(numeric) ||
    numeric < MIN_ADMIN_CREDIT_AMOUNT ||
    numeric > MAX_ADMIN_CREDIT_AMOUNT
  ) {
    return {
      ok: false,
      error: `Сумма должна быть целым числом от ${MIN_ADMIN_CREDIT_AMOUNT} до ${MAX_ADMIN_CREDIT_AMOUNT}.`,
    };
  }

  return { ok: true, value: numeric };
}

export function normalizeAdminCreditReason(reason: unknown, mode: AdminCreditMode): string {
  if (typeof reason !== "string") {
    return mode === "add" ? DEFAULT_ADMIN_ADD_REASON : DEFAULT_ADMIN_DEDUCT_REASON;
  }
  const normalized = reason.replace(/\s+/g, " ").trim().slice(0, MAX_ADMIN_CREDIT_REASON_LENGTH);
  if (!normalized) {
    return mode === "add" ? DEFAULT_ADMIN_ADD_REASON : DEFAULT_ADMIN_DEDUCT_REASON;
  }
  return normalized;
}

export function computeNextCreditsBalance(input: {
  currentBalance: number;
  mode: AdminCreditMode;
  amount: number;
}): { ok: true; delta: number; nextBalance: number } | { ok: false; error: string } {
  const safeCurrent = Math.max(0, Math.floor(Number.isFinite(input.currentBalance) ? input.currentBalance : 0));
  const delta = input.mode === "add" ? input.amount : -input.amount;
  const nextBalance = safeCurrent + delta;
  if (input.mode === "deduct" && input.amount > safeCurrent) {
    return {
      ok: false,
      error: `Недостаточно SC для списания: на балансе ${safeCurrent} SC, запрошено ${input.amount} SC.`,
    };
  }
  return { ok: true, delta, nextBalance };
}

export function validateAdminCreditAdjustment(
  input: AdminCreditAdjustInput,
  currentBalance?: number,
):
  | {
      ok: true;
      userId: string;
      mode: AdminCreditMode;
      amount: number;
      delta: number;
      reason: string;
      nextBalance: number | null;
    }
  | { ok: false; error: string } {
  if (!isValidAdminUserId(input.userId)) {
    return { ok: false, error: "Некорректный UID пользователя." };
  }
  const modeResult = parseAdminCreditMode(input.mode);
  if (!modeResult.ok) return modeResult;

  const amountResult = parseAdminCreditAmount(input.amount);
  if (!amountResult.ok) return amountResult;

  const reason = normalizeAdminCreditReason(input.reason, modeResult.value);

  if (currentBalance !== undefined) {
    const balanceResult = computeNextCreditsBalance({
      currentBalance,
      mode: modeResult.value,
      amount: amountResult.value,
    });
    if (!balanceResult.ok) return balanceResult;
    return {
      ok: true,
      userId: input.userId.trim(),
      mode: modeResult.value,
      amount: amountResult.value,
      delta: balanceResult.delta,
      reason,
      nextBalance: balanceResult.nextBalance,
    };
  }

  return {
    ok: true,
    userId: input.userId.trim(),
    mode: modeResult.value,
    amount: amountResult.value,
    delta: modeResult.value === "add" ? amountResult.value : -amountResult.value,
    reason,
    nextBalance: null,
  };
}

export function formatAdminCreditsHistoryRow(row: Record<string, unknown>): AdminCreditTransaction | null {
  const rawCredits = Number(row.credits);
  if (!Number.isFinite(rawCredits) || rawCredits === 0) return null;

  const kind = typeof row.kind === "string" && row.kind.trim() ? row.kind.trim() : "unknown";
  const method =
    (typeof row.payment_method === "string" && row.payment_method.trim()) ||
    (typeof row.method === "string" && row.method.trim()) ||
    "SC";
  const orderId = typeof row.lemon_order_id === "string" ? row.lemon_order_id : "";
  const isManualAdmin =
    kind === "admin_adjustment" ||
    method.toLowerCase() === "admin" ||
    orderId.startsWith("admin_sc_");

  return {
    id: String(row.id ?? ""),
    createdAt: typeof row.created_at === "string" ? row.created_at : new Date().toISOString(),
    kind,
    description: typeof row.description === "string" ? row.description : "",
    method,
    delta: Math.round(rawCredits),
    isManualAdmin,
    adminUserId: typeof row.admin_user_id === "string" ? row.admin_user_id : null,
  };
}
