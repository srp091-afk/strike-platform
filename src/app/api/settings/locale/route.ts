import { revalidatePath } from "next/cache";
import { connection } from "next/server";
import { NextResponse } from "next/server";

import { getAuthenticatedUserId } from "@/lib/auth-user";
import { LOCALE_COOKIE_MAX_AGE, LOCALE_COOKIE_NAME, isAppLocale } from "@/lib/i18n/types";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  await connection();
  const body = (await request.json().catch(() => null)) as { locale?: unknown } | null;
  if (!body || !isAppLocale(body.locale)) {
    return NextResponse.json({ ok: false, error: "Unsupported locale." }, { status: 400 });
  }

  const locale = body.locale;
  let cookieOnly = false;

  try {
    // Strictly keyed to auth.uid(), never effectiveUserId of a delegated workspace.
    const userId = await getAuthenticatedUserId();
    const admin = createSupabaseAdminClient();
    const { error } = await admin.from("profiles").update({ locale }).eq("id", userId);
    if (error) {
      if (/locale/i.test(error.message)) {
        cookieOnly = true;
      } else {
        return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
      }
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  }

  revalidatePath("/", "layout");

  const response = NextResponse.json({ ok: true, locale, cookieOnly }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(LOCALE_COOKIE_NAME, locale, {
    maxAge: LOCALE_COOKIE_MAX_AGE,
    path: "/",
    sameSite: "lax",
  });
  return response;
}
