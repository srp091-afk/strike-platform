import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { resolveAuthOrigin, safeNextPath } from "@/lib/auth-redirect";
import { apexSiteSlug, hostName, internalSitePath, isAppHost, isCustomSiteHost, subdomainFromHost } from "@/lib/sites/domains";

function rewritePublicSite(url: URL) {
  const res = NextResponse.rewrite(url);
  res.headers.set("Cache-Control", "private, no-cache, no-store, max-age=0, must-revalidate");
  return res;
}

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const { pathname } = request.nextUrl;
  const rawHost = request.headers.get("x-forwarded-host")?.trim() || request.headers.get("host") || "";
  const host = hostName(rawHost);
  if (
    host &&
    !isAppHost(host) &&
    !pathname.startsWith("/_next") &&
    !pathname.startsWith("/api") &&
    pathname !== "/favicon.ico"
  ) {
    const sub = subdomainFromHost(host);
    if (sub) {
      if (!pathname.startsWith("/s/")) {
        const url = request.nextUrl.clone();
        url.pathname = internalSitePath(sub, pathname);
        return rewritePublicSite(url);
      }
    } else if (isCustomSiteHost(host) && !pathname.startsWith("/s-host/")) {
      const url = request.nextUrl.clone();
      const suffix = pathname === "/" ? "" : pathname;
      url.pathname = `/s-host/${host}${suffix}`;
      return rewritePublicSite(url);
    }
  }

  if (isAppHost(host)) {
    const site = apexSiteSlug(pathname);
    if (site) {
      const url = request.nextUrl.clone();
      url.pathname = internalSitePath(site.slug, site.path);
      return rewritePublicSite(url);
    }
  }

  // Supabase при неразрешённом redirectTo возвращает на Site URL (/) с ?code=... или ?token_hash=...&type=...:
  // доводим вход до конца в /auth/callback или /auth/confirm, иначе пользователь оказывается на лендинге без сессии.
  if (pathname === "/" && request.nextUrl.searchParams.has("code")) {
    const origin = resolveAuthOrigin(request);
    const url = new URL("/auth/callback", origin);
    url.search = request.nextUrl.search;
    const safeNext = safeNextPath(
      request.nextUrl.searchParams.get("next") ?? request.nextUrl.searchParams.get("redirect_to"),
      origin,
      "/",
    );
    url.searchParams.set("next", safeNext);
    return NextResponse.redirect(url);
  }

  if (
    pathname === "/" &&
    request.nextUrl.searchParams.has("token_hash") &&
    request.nextUrl.searchParams.has("type")
  ) {
    const origin = resolveAuthOrigin(request);
    const url = new URL("/auth/confirm", origin);
    url.search = request.nextUrl.search;
    const safeNext = safeNextPath(
      request.nextUrl.searchParams.get("next") ?? request.nextUrl.searchParams.get("redirect_to"),
      origin,
      "/",
    );
    url.searchParams.set("next", safeNext);
    return NextResponse.redirect(url);
  }

  // Не трогаем callback и подтверждение email: ссылка из письма приходит без сессии.
  if (pathname.startsWith("/auth/callback") || pathname.startsWith("/auth/confirm")) {
    return response;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isPublic =
    pathname === "/login" ||
    pathname === "/auth/reset-password" ||
    // Публичный лендинг, юридические страницы и манифест PWA.
    pathname === "/" ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    pathname === "/refund" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/robots.txt" ||
    // Публичная маркетинговая страница тарифов и посадочная страница конструктора сайтов.
    pathname === "/pricing" ||
    pathname === "/sites" ||
    pathname === "/api/webhooks" ||
    pathname.startsWith("/api/webhooks/") ||
    // Вебхук Telegram-бота поддержки: публичный вход, защищён X-Telegram-Bot-Api-Secret-Token.
    pathname === "/api/support/telegram/webhook" ||
    // Крон Vercel приходит без сессии, защищён CRON_SECRET внутри роута.
    pathname.startsWith("/api/cron/") ||
    // Вебхук видеодвижка (сервер-сервер): защищён WEBHOOK_SECRET внутри роута.
    pathname === "/api/smm/webhooks/video-ready" ||
    // Воркер очереди рассылок: без сессии, защищён OUTREACH_WORKER_SECRET внутри роута.
    pathname === "/api/leads/worker" ||
    // Публичный веб-виджет: страница в iframe на чужих сайтах и её чат-API.
    pathname === "/widget" ||
    pathname.startsWith("/widget/") ||
    pathname === "/api/widget-chat" ||
    pathname.startsWith("/api/voice/public/") ||
    // Публичное демо голосового агента: ссылку отправляем клиентам без регистрации.
    pathname === "/demo" ||
    pathname.startsWith("/demo/") ||
    pathname.startsWith("/api/demo/") ||
    pathname.startsWith("/l/") ||
    pathname.startsWith("/s/") ||
    pathname.startsWith("/s-host/") ||
    pathname === "/api/sites/submit" ||
    pathname === "/api/sites/event" ||
    pathname === "/api/crm/collect" ||
    pathname.startsWith("/api/crm/collect/") ||
    pathname.startsWith("/api/crm/inbound/") ||
    pathname.startsWith("/api/crm/telephony/webhook/") ||
    pathname.startsWith("/api/v1/crm/") ||
    pathname === "/invite" ||
    pathname.startsWith("/invite/") ||
    pathname.startsWith("/api/team/invite/") ||
    pathname === "/unsubscribe" ||
    pathname.startsWith("/unsubscribe/") ||
    pathname.startsWith("/api/public/email/");

  // Локальный dev-сервер открывает страницы без Google. На production редирект остаётся
  // для всего, кроме явных public routes выше.
  if (!user && !isPublic && process.env.NODE_ENV !== "development") {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  // Если пользователь уже залогинен и идет на /login -> на безопасный ?next или на /agents
  if (user && pathname === "/login") {
    const origin = resolveAuthOrigin(request);
    const safeNext = safeNextPath(request.nextUrl.searchParams.get("next"), origin, "/agents");
    return NextResponse.redirect(new URL(safeNext, origin));
  }

  // Залогиненный пользователь с лендинга уходит сразу в дашборд.
  if (user && pathname === "/") {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return NextResponse.redirect(url);
  }

  if (pathname.startsWith("/widget/voice/")) {
    const agentId = pathname.slice("/widget/voice/".length).split("/")[0] ?? "";
    const csp = await resolveVoiceFrameAncestors(agentId, supabaseUrl);
    response.headers.set("Content-Security-Policy", csp);
    response.headers.set("Permissions-Policy", "microphone=(self)");
  }

  return response;
}

const VOICE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveVoiceFrameAncestors(agentId: string, supabaseUrl: string): Promise<string> {
  const sources = new Set<string>(["'self'"]);
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (siteUrl) {
    try {
      sources.add(new URL(siteUrl).origin);
    } catch {
      // ignore invalid env URL
    }
  }

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceKey && VOICE_UUID_RE.test(agentId)) {
    try {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/voice_agent_configs?agent_id=eq.${encodeURIComponent(agentId)}&select=allowed_domains&limit=1`,
        {
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
          },
          signal: AbortSignal.timeout(2500),
        },
      );
      if (res.ok) {
        const rows = (await res.json()) as Array<{ allowed_domains?: unknown }>;
        const domains = Array.isArray(rows[0]?.allowed_domains) ? rows[0].allowed_domains : [];
        for (const item of domains) {
          if (typeof item !== "string") continue;
          const clean = item.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0]?.split("?")[0] ?? "";
          if (!clean || /\s/.test(clean)) continue;
          sources.add(`https://${clean}`);
          sources.add(`http://${clean}`);
        }
      }
    } catch {
      // При сбое оставляем только 'self'
    }
  }

  return `frame-ancestors ${Array.from(sources).join(" ")}`;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
