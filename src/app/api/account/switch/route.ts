import { connection, NextResponse } from "next/server";

import { ACCOUNT_COOKIE } from "@/lib/account-context";
import { getAuthenticatedUserId } from "@/lib/auth-user";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function noStoreCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

export async function POST(request: Request) {
  await connection();

  let sessionId: string;
  try {
    sessionId = await getAuthenticatedUserId();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Требуется авторизация." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const body = (await request.json().catch(() => null)) as { accountId?: unknown } | null;
  const accountId = typeof body?.accountId === "string" ? body.accountId.trim() : "";

  if (!accountId || accountId === sessionId) {
    const response = NextResponse.json(
      { ok: true, activeAccountId: sessionId, isDelegated: false },
      { headers: { "Cache-Control": "no-store" } },
    );
    response.cookies.set(ACCOUNT_COOKIE, "", noStoreCookieOptions(0));
    return response;
  }

  if (!UUID_PATTERN.test(accountId)) {
    return NextResponse.json(
      { ok: false, error: "Нет доступа к этому аккаунту." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("account_delegations")
    .select("id")
    .eq("owner_id", accountId)
    .eq("delegate_id", sessionId)
    .maybeSingle();

  if (error || !data) {
    return NextResponse.json(
      { ok: false, error: "Нет доступа к этому аккаунту." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const response = NextResponse.json(
    { ok: true, activeAccountId: accountId, isDelegated: true },
    { headers: { "Cache-Control": "no-store" } },
  );
  response.cookies.set(ACCOUNT_COOKIE, accountId, noStoreCookieOptions(60 * 60 * 24 * 30));
  return response;
}
