import assert from "node:assert/strict";

import {
  buildAuthRedirectUrl,
  classifyAuthErrorCode,
  DEFAULT_PRODUCTION_ORIGIN,
  formatAuthErrorMessage,
  isLocalHostname,
  parseValidOrigin,
  resolveAuthOrigin,
  safeNextPath,
} from "@/lib/auth-redirect";

function makeRequest(url: string, headers: Record<string, string> = {}) {
  return {
    url,
    headers: new Headers(headers),
  };
}

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. Production VPS scenario behind Nginx -> PM2 on localhost:3010
  {
    const req = makeRequest("https://localhost:3010/auth/confirm?token_hash=abc&type=email", {
      host: "www.strikeplatform.io",
      "x-forwarded-proto": "https",
    });
    const origin = resolveAuthOrigin(req, {
      env: { NEXT_PUBLIC_APP_URL: "https://www.strikeplatform.io" },
      nodeEnv: "production",
    });
    assert.equal(origin, "https://www.strikeplatform.io");
    assert.equal(
      buildAuthRedirectUrl(req, "/funnels?tab=1", {
        env: { NEXT_PUBLIC_APP_URL: "https://www.strikeplatform.io" },
        nodeEnv: "production",
      }).toString(),
      "https://www.strikeplatform.io/funnels?tab=1",
    );
    pass("production VPS request with localhost:3010 internal URL resolves to https://www.strikeplatform.io");
  }

  // 2. Production without NEXT_PUBLIC_APP_URL uses X-Forwarded-Host / Host + X-Forwarded-Proto
  {
    const viaHost = resolveAuthOrigin(
      makeRequest("http://localhost:3010/auth/confirm", {
        host: "www.strikeplatform.io",
        "x-forwarded-proto": "https",
      }),
      { env: {}, nodeEnv: "production" },
    );
    assert.equal(viaHost, "https://www.strikeplatform.io");

    const viaForwarded = resolveAuthOrigin(
      makeRequest("http://localhost:3010/auth/confirm", {
        host: "localhost:3010",
        "x-forwarded-host": "app.strikeplatform.io, proxy.internal",
        "x-forwarded-proto": "https, http",
      }),
      { env: {}, nodeEnv: "production" },
    );
    assert.equal(viaForwarded, "https://app.strikeplatform.io");
    pass("production without env resolves from X-Forwarded-Host or Host");
  }

  // 3. Production with misconfigured NEXT_PUBLIC_APP_URL="http://localhost:3010" ignores local env
  {
    const origin = resolveAuthOrigin(
      makeRequest("https://localhost:3010/auth/confirm", {
        host: "www.strikeplatform.io",
        "x-forwarded-proto": "https",
      }),
      {
        env: { NEXT_PUBLIC_APP_URL: "http://localhost:3010" },
        nodeEnv: "production",
      },
    );
    assert.equal(origin, "https://www.strikeplatform.io");
    pass("production ignores local NEXT_PUBLIC_APP_URL=http://localhost:3010");
  }

  // 4. Production host-spoofing protection
  {
    const spoofedForwarded = resolveAuthOrigin(
      makeRequest("https://localhost:3010/auth/confirm", {
        "x-forwarded-host": "evil.com",
        host: "localhost:3010",
        "x-forwarded-proto": "https",
      }),
      {
        env: { NEXT_PUBLIC_APP_URL: "https://www.strikeplatform.io" },
        nodeEnv: "production",
      },
    );
    assert.equal(spoofedForwarded, "https://www.strikeplatform.io");

    const injectedHost = resolveAuthOrigin(
      makeRequest("http://localhost:3010/auth/confirm", {
        "x-forwarded-host": "evil.com/phish",
        "x-forwarded-proto": "https",
      }),
      { env: {}, nodeEnv: "production" },
    );
    assert.equal(injectedHost, DEFAULT_PRODUCTION_ORIGIN);
    pass("production protects against Host/X-Forwarded-Host spoofing and injection");
  }

  // 5. Production fallback when env missing AND Host is localhost:3010
  {
    const origin = resolveAuthOrigin(
      makeRequest("https://localhost:3010/auth/confirm", {
        host: "localhost:3010",
        "x-forwarded-proto": "https",
      }),
      { env: {}, nodeEnv: "production" },
    );
    assert.equal(origin, DEFAULT_PRODUCTION_ORIGIN);
    assert.equal(origin.includes("localhost"), false);
    assert.equal(origin.includes("3010"), false);
    pass("production never leaks localhost:3010 even when env is missing and Host is localhost:3010");
  }

  // 6. Local development preserves working local origin and port
  {
    const dev3000 = resolveAuthOrigin(
      makeRequest("http://localhost:3000/auth/confirm", {
        host: "localhost:3000",
      }),
      {
        env: { NEXT_PUBLIC_APP_URL: "https://www.strikeplatform.io" },
        nodeEnv: "development",
      },
    );
    assert.equal(dev3000, "http://localhost:3000");

    const dev3005 = resolveAuthOrigin(
      makeRequest("http://localhost:3005/auth/confirm", {
        host: "localhost:3005",
      }),
      {
        env: { NEXT_PUBLIC_APP_URL: "https://www.strikeplatform.io" },
        nodeEnv: "development",
      },
    );
    assert.equal(dev3005, "http://localhost:3005");

    const devFallback = resolveAuthOrigin(
      makeRequest("invalid-url", {}),
      { env: {}, nodeEnv: "development" },
    );
    assert.equal(devFallback, "http://localhost:3000");
    pass("development uses actual local request origin/port even if NEXT_PUBLIC_APP_URL points to prod");
  }

  // 7. safeNextPath normalization & open-redirect / localhost:3010 protection
  {
    const prodOrigin = "https://www.strikeplatform.io";
    assert.equal(safeNextPath("/", prodOrigin), "/");
    assert.equal(safeNextPath("/funnels", prodOrigin), "/funnels");
    assert.equal(safeNextPath("/funnels?tab=1#top", prodOrigin), "/funnels?tab=1#top");
    assert.equal(
      safeNextPath("https://www.strikeplatform.io/funnels?a=1", prodOrigin),
      "/funnels?a=1",
    );

    assert.equal(safeNextPath("http://localhost:3010/funnels", prodOrigin), "/");
    assert.equal(safeNextPath("https://localhost:3010/", prodOrigin), "/");
    assert.equal(safeNextPath("//evil.com", prodOrigin), "/");
    assert.equal(safeNextPath("/\\evil.com", prodOrigin), "/");
    assert.equal(safeNextPath("https://evil.com/phish", prodOrigin), "/");
    assert.equal(safeNextPath("javascript:alert(1)", prodOrigin), "/");
    assert.equal(safeNextPath("relative/path", prodOrigin), "/");
    assert.equal(safeNextPath("/funnels\r\nSet-Cookie: a=b", prodOrigin), "/");
    assert.equal(safeNextPath(null, prodOrigin, "/agents"), "/agents");
    pass("safeNextPath allows safe internal/same-origin paths and blocks localhost:3010 and open redirects");
  }

  // 8. Error classification and Russian UX messages
  {
    assert.equal(classifyAuthErrorCode({ code: "otp_expired", message: "Email link is invalid or has expired" }), "expired_link");
    assert.equal(classifyAuthErrorCode({ message: "Token has expired or is invalid" }), "expired_link");
    assert.equal(classifyAuthErrorCode({ message: "User already registered" }), "expired_link");
    assert.equal(classifyAuthErrorCode({ message: "both auth code and code verifier should be non-empty" }), "pkce_mismatch");
    assert.equal(classifyAuthErrorCode({ message: "unexpected database error" }), "confirm_failed");

    assert.equal(
      formatAuthErrorMessage("no_token"),
      "Ссылка недействительна или устарела. Запросите новую.",
    );
    assert.equal(
      formatAuthErrorMessage("no_code"),
      "Ссылка недействительна или устарела. Запросите новую.",
    );
    assert.equal(
      formatAuthErrorMessage("expired_link"),
      "Ссылка подтверждения устарела или уже была использована. Войдите в аккаунт или запросите новое письмо.",
    );
    assert.equal(
      formatAuthErrorMessage("Email link is invalid or has expired"),
      "Ссылка подтверждения устарела или уже была использована. Войдите в аккаунт или запросите новое письмо.",
    );
    assert.equal(
      formatAuthErrorMessage("pkce_mismatch"),
      "Откройте ссылку в том же браузере, где запрашивали вход, или запросите новую ссылку.",
    );
    assert.equal(
      formatAuthErrorMessage("confirm_failed"),
      "Не удалось подтвердить почту. Попробуйте войти снова или запросите новую ссылку.",
    );
    assert.equal(formatAuthErrorMessage(""), null);
    assert.equal(formatAuthErrorMessage(null), null);
    pass("classifyAuthErrorCode and formatAuthErrorMessage normalize expired, PKCE, and missing token errors");
  }

  // 9. Helper edge checks
  {
    assert.equal(isLocalHostname("localhost"), true);
    assert.equal(isLocalHostname("sub.localhost."), true);
    assert.equal(isLocalHostname("[::1]"), true);
    assert.equal(isLocalHostname("127.0.0.1"), true);
    assert.equal(isLocalHostname("0.0.0.0"), true);
    assert.equal(isLocalHostname("www.strikeplatform.io"), false);
    assert.equal(parseValidOrigin('"https://www.strikeplatform.io/"'), "https://www.strikeplatform.io");
    assert.equal(parseValidOrigin("ftp://www.strikeplatform.io"), null);
    pass("isLocalHostname and parseValidOrigin handle quotes, brackets, and protocols");
  }

  console.log(`\nALL ${passed} AUTH REDIRECT TESTS PASSED`);
}

runTests();
