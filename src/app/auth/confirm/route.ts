import { type EmailOtpType } from "@supabase/auth-js";
import { NextResponse, type NextRequest } from "next/server";

import { classifyAuthErrorCode, resolveAuthOrigin, safeNextPath } from "@/lib/auth-redirect";
import { syncAuthenticatedUserProfile } from "@/lib/auth-user";
import { createSupabaseServerClient } from "@/lib/supabase-server";

const OTP_TYPES = new Set<EmailOtpType>([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const origin = resolveAuthOrigin(request);
  const tokenHash = requestUrl.searchParams.get("token_hash");
  const type = requestUrl.searchParams.get("type");
  const code = requestUrl.searchParams.get("code");
  const next = safeNextPath(
    requestUrl.searchParams.get("next") ?? requestUrl.searchParams.get("redirect_to"),
    origin,
    "/",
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

  try {
    const supabase = await createSupabaseServerClient();

    if (code && !tokenHash) {
      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) {
        if (type !== "recovery" && type !== "email_change") {
          const { data: existing } = await supabase.auth.getUser();
          if (existing.user) {
            return NextResponse.redirect(new URL(next, origin));
          }
        }
        console.error("Auth confirm error:", error.message);
        const normalized = classifyAuthErrorCode(error);
        return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(normalized)}`, origin));
      }
      if (data.user) {
        try {
          await syncAuthenticatedUserProfile(data.user);
        } catch (syncError) {
          console.error("Auth confirm profile sync error:", syncError);
        }
      }
      return NextResponse.redirect(new URL(next, origin));
    }

    if (!tokenHash || !type || !OTP_TYPES.has(type as EmailOtpType)) {
      return NextResponse.redirect(new URL("/login?error=no_token", origin));
    }

    const { data, error } = await supabase.auth.verifyOtp({
      type: type as EmailOtpType,
      token_hash: tokenHash,
    });

    if (error) {
      if (type !== "recovery" && type !== "email_change") {
        const { data: existing } = await supabase.auth.getUser();
        if (existing.user) {
          return NextResponse.redirect(new URL(next, origin));
        }
      }
      console.error("Auth confirm error:", error.message);
      const normalized = classifyAuthErrorCode(error);
      return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(normalized)}`, origin));
    }

    if (data.user) {
      try {
        await syncAuthenticatedUserProfile(data.user);
      } catch (syncError) {
        console.error("Auth confirm profile sync error:", syncError);
      }
    }

    return NextResponse.redirect(new URL(next, origin));
  } catch (caught) {
    console.error("Auth confirm unexpected error:", caught);
    return NextResponse.redirect(new URL("/login?error=confirm_failed", origin));
  }
}
