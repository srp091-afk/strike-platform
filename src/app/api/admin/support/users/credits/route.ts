import { connection } from "next/server";

import {
  formatAdminCreditsHistoryRow,
  validateAdminCreditAdjustment,
  type AdminCreditAdjustInput,
  type AdminCreditTransaction,
} from "@/lib/admin-credits";
import { isValidAdminUserId } from "@/lib/admin/sites-access";
import { PlatformAdminError, requirePlatformAdmin } from "@/lib/support/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const NO_STORE = { "Cache-Control": "no-store" } as const;

function errorStatus(error: unknown): number {
  return error instanceof PlatformAdminError ? error.status : 500;
}

function isMissingRpcError(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const message = error.message ?? "";
  return (
    code === "PGRST202" ||
    code === "42883" ||
    /admin_adjust_strike_credits/i.test(message) && /(could not find|does not exist|schema cache)/i.test(message)
  );
}

async function readUserBalance(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
): Promise<{ exists: boolean; balance: number; error?: string }> {
  const { data, error } = await admin
    .from("profiles")
    .select("id, strike_credits")
    .eq("id", userId)
    .maybeSingle();

  if (error) return { exists: false, balance: 0, error: error.message };
  if (!data) return { exists: false, balance: 0 };

  const raw = Number((data as { strike_credits?: unknown }).strike_credits ?? 0);
  return {
    exists: true,
    balance: Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0,
  };
}

async function loadRecentScTransactions(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
  limit = 5,
): Promise<AdminCreditTransaction[]> {
  const full = await admin
    .from("billing_transactions")
    .select("id, created_at, kind, description, method, payment_method, credits, lemon_order_id, admin_user_id")
    .eq("user_id", userId)
    .not("credits", "is", null)
    .neq("credits", 0)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (!full.error && full.data) {
    return full.data
      .map((row) => formatAdminCreditsHistoryRow(row as Record<string, unknown>))
      .filter((item): item is AdminCreditTransaction => item !== null);
  }

  if (full.error && /admin_user_id|payment_method/i.test(full.error.message)) {
    const fallback = await admin
      .from("billing_transactions")
      .select("id, created_at, kind, description, method, credits, lemon_order_id")
      .eq("user_id", userId)
      .not("credits", "is", null)
      .neq("credits", 0)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (!fallback.error && fallback.data) {
      return fallback.data
        .map((row) => formatAdminCreditsHistoryRow(row as Record<string, unknown>))
        .filter((item): item is AdminCreditTransaction => item !== null);
    }
  }

  return [];
}

async function recordFallbackLedgerRow(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  input: {
    userId: string;
    orderId: string;
    delta: number;
    description: string;
  },
): Promise<AdminCreditTransaction | null> {
  const baseRow = {
    user_id: input.userId,
    lemon_order_id: input.orderId,
    kind: "topup",
    description: input.description,
    amount_usd: 0,
    method: "Admin",
    status: "paid",
    credits: input.delta,
  };

  let inserted = await admin
    .from("billing_transactions")
    .insert({ ...baseRow, payment_method: "Admin", amount: 0, currency: "SC" })
    .select("id, created_at, kind, description, method, payment_method, credits, lemon_order_id")
    .maybeSingle();

  if (inserted.error && /payment_method|amount|currency/i.test(inserted.error.message)) {
    inserted = await admin
      .from("billing_transactions")
      .insert(baseRow)
      .select("id, created_at, kind, description, method, credits, lemon_order_id")
      .maybeSingle();
  }

  if (inserted.error || !inserted.data) {
    if (inserted.error) {
      console.error("[admin-credits] fallback ledger insert", inserted.error.message);
    }
    return null;
  }

  return formatAdminCreditsHistoryRow(inserted.data as Record<string, unknown>);
}

export async function GET(request: Request) {
  await connection();
  try {
    await requirePlatformAdmin();
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get("userId") ?? "";
    if (!isValidAdminUserId(userId)) {
      return Response.json(
        { ok: false, error: "Некорректный UID пользователя." },
        { status: 400, headers: NO_STORE },
      );
    }

    const admin = createSupabaseAdminClient();
    const trimmedId = userId.trim();
    const [wallet, transactions] = await Promise.all([
      readUserBalance(admin, trimmedId),
      loadRecentScTransactions(admin, trimmedId, 5),
    ]);

    if (wallet.error) {
      return Response.json({ ok: false, error: wallet.error }, { status: 500, headers: NO_STORE });
    }
    if (!wallet.exists) {
      return Response.json(
        { ok: false, error: "Пользователь не найден." },
        { status: 404, headers: NO_STORE },
      );
    }

    return Response.json(
      { ok: true, creditsBalance: wallet.balance, transactions },
      { headers: NO_STORE },
    );
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Не удалось загрузить историю SC." },
      { status: errorStatus(error), headers: NO_STORE },
    );
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const adminSession = await requirePlatformAdmin();
    const body = (await request.json().catch(() => null)) as AdminCreditAdjustInput | null;
    if (!body || typeof body !== "object") {
      return Response.json({ ok: false, error: "Некорректный JSON." }, { status: 400, headers: NO_STORE });
    }

    const preliminary = validateAdminCreditAdjustment(body);
    if (!preliminary.ok) {
      return Response.json({ ok: false, error: preliminary.error }, { status: 400, headers: NO_STORE });
    }

    const { userId, mode, amount, delta, reason } = preliminary;
    const admin = createSupabaseAdminClient();

    const { data: authData, error: authErr } = await admin.auth.admin.getUserById(userId);
    if (authErr || !authData?.user) {
      return Response.json(
        { ok: false, error: "Пользователь не найден." },
        { status: 404, headers: NO_STORE },
      );
    }

    const wallet = await readUserBalance(admin, userId);
    if (wallet.error) {
      return Response.json({ ok: false, error: wallet.error }, { status: 500, headers: NO_STORE });
    }
    if (!wallet.exists) {
      return Response.json(
        { ok: false, error: "Профиль пользователя не найден." },
        { status: 404, headers: NO_STORE },
      );
    }

    const validatedWithBalance = validateAdminCreditAdjustment(body, wallet.balance);
    if (!validatedWithBalance.ok) {
      return Response.json(
        { ok: false, error: validatedWithBalance.error },
        { status: 400, headers: NO_STORE },
      );
    }

    const orderId = `admin_sc_${crypto.randomUUID()}`;
    let creditsBalance = wallet.balance;
    let createdTransaction: AdminCreditTransaction | null = null;

    const rpcResult = await admin.rpc("admin_adjust_strike_credits", {
      p_user_id: userId,
      p_admin_id: adminSession.userId,
      p_delta: delta,
      p_order_id: orderId,
      p_description: reason,
    });

    if (!rpcResult.error) {
      const row = (Array.isArray(rpcResult.data) ? rpcResult.data[0] : rpcResult.data) as {
        new_balance?: unknown;
        transaction_id?: unknown;
        created_at?: unknown;
      } | null;
      const newBalance = Number(row?.new_balance);
      if (newBalance === -2) {
        return Response.json(
          { ok: false, error: "Профиль пользователя не найден." },
          { status: 404, headers: NO_STORE },
        );
      }
      if (newBalance === -1) {
        return Response.json(
          { ok: false, error: "Недостаточно SC на балансе для списания." },
          { status: 400, headers: NO_STORE },
        );
      }
      if (!Number.isFinite(newBalance) || newBalance < 0) {
        return Response.json(
          { ok: false, error: "Не удалось обновить баланс SC." },
          { status: 500, headers: NO_STORE },
        );
      }

      creditsBalance = Math.round(newBalance);
      createdTransaction = {
        id: typeof row?.transaction_id === "string" ? row.transaction_id : orderId,
        createdAt: typeof row?.created_at === "string" ? row.created_at : new Date().toISOString(),
        kind: "admin_adjustment",
        description: reason,
        method: "Admin",
        delta,
        isManualAdmin: true,
        adminUserId: adminSession.userId,
      };
    } else if (isMissingRpcError(rpcResult.error)) {
      // Zero-downtime fallback before 20261237_admin_strike_credits_rpc.sql is applied:
      // reuse existing atomic RPCs (grant_strike_credits / spend_strike_credits).
      if (mode === "add") {
        const grant = await admin.rpc("grant_strike_credits", {
          p_user_id: userId,
          p_order_id: orderId,
          p_credits: amount,
        });
        if (grant.error) {
          return Response.json({ ok: false, error: grant.error.message }, { status: 500, headers: NO_STORE });
        }
        const refreshed = await readUserBalance(admin, userId);
        if (refreshed.error) {
          return Response.json({ ok: false, error: refreshed.error }, { status: 500, headers: NO_STORE });
        }
        creditsBalance = refreshed.balance;
      } else {
        const spend = await admin.rpc("spend_strike_credits", {
          p_user_id: userId,
          p_credits: amount,
          p_order_id: orderId,
          p_description: reason,
        });
        if (spend.error) {
          return Response.json({ ok: false, error: spend.error.message }, { status: 500, headers: NO_STORE });
        }
        const remaining = Number(spend.data);
        if (remaining === -1) {
          return Response.json(
            { ok: false, error: "Недостаточно SC на балансе для списания." },
            { status: 400, headers: NO_STORE },
          );
        }
        creditsBalance = Number.isFinite(remaining) ? Math.max(0, Math.round(remaining)) : wallet.balance;
      }

      createdTransaction = await recordFallbackLedgerRow(admin, {
        userId,
        orderId,
        delta,
        description: reason,
      });
    } else {
      return Response.json({ ok: false, error: rpcResult.error.message }, { status: 500, headers: NO_STORE });
    }

    const transactions = await loadRecentScTransactions(admin, userId, 5);
    return Response.json(
      {
        ok: true,
        creditsBalance,
        delta,
        transaction: createdTransaction,
        transactions,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Не удалось обновить баланс SC." },
      { status: errorStatus(error), headers: NO_STORE },
    );
  }
}
