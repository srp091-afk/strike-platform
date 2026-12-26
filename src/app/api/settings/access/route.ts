import { revalidatePath } from "next/cache";
import { connection } from "next/server";

import { getWorkspaceContext } from "@/lib/account-context";
import { canManageDelegatedAccess } from "@/lib/account-switch";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { getSupabaseUrl } from "@/lib/supabase";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

async function resolveOwnerGuard() {
  let ctx;
  try {
    ctx = await getWorkspaceContext();
  } catch {
    return {
      ok: false as const,
      response: Response.json({ ok: false, error: "Требуется авторизация." }, { status: 401, headers: NO_STORE_HEADERS }),
    };
  }

  const decision = canManageDelegatedAccess({
    authUserId: ctx.sessionUserId,
    effectiveUserId: ctx.effectiveUserId,
  });
  if (!decision.allowed) {
    return {
      ok: false as const,
      response: Response.json(
        {
          ok: false,
          code: decision.code,
          error: "Управление доступами недоступно в кабинете клиента.",
        },
        { status: decision.status, headers: NO_STORE_HEADERS },
      ),
    };
  }

  return { ok: true as const, ownerId: ctx.sessionUserId };
}

async function userIdByEmail(email: string): Promise<string | null> {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  const response = await fetch(
    `${getSupabaseUrl()}/auth/v1/admin/users?filter=${encodeURIComponent(email)}`,
    {
      headers: { Authorization: `Bearer ${key}`, apikey: key },
      cache: "no-store",
    },
  );
  if (!response.ok) return null;
  const payload = (await response.json()) as { users?: { id?: string; email?: string }[] };
  const match = (payload.users ?? []).find((user) => user.email?.trim().toLowerCase() === email);
  return match?.id ?? null;
}

export async function GET() {
  await connection();
  const guard = await resolveOwnerGuard();
  if (!guard.ok) return guard.response;

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("account_delegations")
    .select("id, delegate_email, delegate_id")
    .eq("owner_id", guard.ownerId)
    .order("created_at", { ascending: false });

  if (error) {
    const missing = /account_delegations/.test(error.message);
    return Response.json(
      { ok: false, error: missing ? "Примените миграцию 20261119_account_delegations.sql." : error.message },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  const rows = (data ?? []).map((row) => ({
    id: String(row.id),
    delegateEmail: String(row.delegate_email),
    delegateId: typeof row.delegate_id === "string" ? row.delegate_id : null,
  }));

  return Response.json({ ok: true, rows }, { headers: NO_STORE_HEADERS });
}

export async function POST(request: Request) {
  await connection();
  const guard = await resolveOwnerGuard();
  if (!guard.ok) return guard.response;

  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!EMAIL_PATTERN.test(email)) {
    return Response.json({ ok: false, error: "Введите email." }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const admin = createSupabaseAdminClient();
  const { data: self } = await admin.auth.admin.getUserById(guard.ownerId);
  if (self.user?.email?.trim().toLowerCase() === email) {
    return Response.json(
      { ok: false, error: "Нельзя выдать доступ самому себе." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const delegateId = await userIdByEmail(email);
  const { data, error } = await admin
    .from("account_delegations")
    .insert({
      owner_id: guard.ownerId,
      delegate_email: email,
      delegate_id: delegateId,
    })
    .select("id, delegate_email, delegate_id")
    .single();

  if (error) {
    if (error.code === "23505") {
      return Response.json(
        { ok: false, error: "Доступ для этого email уже выдан." },
        { status: 409, headers: NO_STORE_HEADERS },
      );
    }
    const missing = /account_delegations/.test(error.message);
    return Response.json(
      { ok: false, error: missing ? "Примените миграцию 20261119_account_delegations.sql." : error.message },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  revalidatePath("/settings");
  return Response.json(
    {
      ok: true,
      row: {
        id: String(data.id),
        delegateEmail: String(data.delegate_email),
        delegateId: typeof data.delegate_id === "string" ? data.delegate_id : null,
      },
    },
    { status: 201, headers: NO_STORE_HEADERS },
  );
}

export async function DELETE(request: Request) {
  await connection();
  const guard = await resolveOwnerGuard();
  if (!guard.ok) return guard.response;

  const urlId = new URL(request.url).searchParams.get("id")?.trim() ?? "";
  let id = urlId;
  if (!id) {
    const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
    id = typeof body?.id === "string" ? body.id.trim() : "";
  }

  if (!UUID_PATTERN.test(id)) {
    return Response.json({ ok: false, error: "Запись не найдена." }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("account_delegations")
    .delete()
    .eq("id", id)
    .eq("owner_id", guard.ownerId)
    .select("id");

  if (error) {
    return Response.json({ ok: false, error: error.message }, { status: 500, headers: NO_STORE_HEADERS });
  }
  if (!data?.length) {
    return Response.json({ ok: false, error: "Запись не найдена." }, { status: 404, headers: NO_STORE_HEADERS });
  }

  revalidatePath("/settings");
  revalidatePath("/", "layout");
  return Response.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
