import { NextResponse, type NextRequest } from "next/server";

import { classifyAuthErrorCode, resolveAuthOrigin, safeNextPath } from "@/lib/auth-redirect";
import { syncAuthenticatedUserProfile } from "@/lib/auth-user";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const origin = resolveAuthOrigin(request);
  const code = requestUrl.searchParams.get("code");
  const tokenHash = requestUrl.searchParams.get("token_hash");
  const type = requestUrl.searchParams.get("type");
  const fallbackNext = type === "recovery" ? "/auth/reset-password" : "/";
  const next = safeNextPath(
    requestUrl.searchParams.get("next") ?? requestUrl.searchParams.get("redirect_to"),
    origin,
    fallbackNext,
  );

  const errorParam = requestUrl.searchParams.get("error");
  const errorCode = requestUrl.searchParams.get("error_code");
  const errorDescription = requestUrl.searchParams.get("error_description");
  if (errorParam || errorCode || errorDescription) {
    const normalized = classifyAuthErrorCode({
      code: errorCode,
      message: errorDescription || errorParam,
    });
    return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(normalized)}`, origin));
  }

  if (tokenHash && type) {
    const confirmUrl = new URL("/auth/confirm", origin);
    confirmUrl.search = requestUrl.search;
    confirmUrl.searchParams.set("next", next);
    return NextResponse.redirect(confirmUrl);
  }

  if (!code) {
    return NextResponse.redirect(new URL("/login?error=no_code", origin));
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) {
      if (type !== "recovery" && next !== "/auth/reset-password") {
        const { data: existing } = await supabase.auth.getUser();
        if (existing.user) {
          return NextResponse.redirect(new URL(next, origin));
        }
      }
      console.error("Auth error:", error.message);
      const normalized = classifyAuthErrorCode(error);
      return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(normalized)}`, origin));
    }

    if (data.user) {
      try {
        await syncAuthenticatedUserProfile(data.user);
      } catch (syncError) {
        console.error("Auth callback profile sync error:", syncError);
      }
    }

    return NextResponse.redirect(new URL(next, origin));
  } catch (caught) {
    console.error("Auth callback unexpected error:", caught);
    return NextResponse.redirect(new URL("/login?error=confirm_failed", origin));
  }
}
