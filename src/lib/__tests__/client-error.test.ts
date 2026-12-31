import assert from "node:assert/strict";

import {
  CLIENT_ERROR_MAX_COMPONENT_STACK,
  CLIENT_ERROR_MAX_MESSAGE,
  CLIENT_ERROR_MAX_STACK,
  CLIENT_ERROR_MAX_URL,
  createClientErrorRateLimiter,
  formatClientErrorLogLine,
  sanitizeClientErrorPayload,
  shouldIgnoreClientError,
} from "@/lib/client-error";

let passed = 0;
function pass(name: string) {
  passed += 1;
  console.log(`PASS: ${name}`);
}

// 1. Validation & empty / invalid rejection
{
  assert.equal(sanitizeClientErrorPayload(null), null);
  assert.equal(sanitizeClientErrorPayload(undefined), null);
  assert.equal(sanitizeClientErrorPayload("boom"), null);
  assert.equal(sanitizeClientErrorPayload([]), null);
  assert.equal(sanitizeClientErrorPayload({}), null);
  assert.equal(sanitizeClientErrorPayload({ message: "   " }), null);
  assert.equal(sanitizeClientErrorPayload({ message: 123 }), null);
  pass("rejects non-object and empty payloads");
}

// 2. Ignore filter (AbortError / ResizeObserver loop)
{
  assert.equal(shouldIgnoreClientError("The operation was aborted.", "AbortError"), true);
  assert.equal(shouldIgnoreClientError("AbortError: signal is aborted without reason"), true);
  assert.equal(
    shouldIgnoreClientError("ResizeObserver loop completed with undelivered notifications."),
    true,
  );
  assert.equal(shouldIgnoreClientError("Cannot read properties of undefined", "TypeError"), false);

  assert.equal(
    sanitizeClientErrorPayload({ name: "AbortError", message: "aborted", source: "window-error" }),
    null,
  );
  assert.equal(
    sanitizeClientErrorPayload({
      message: "ResizeObserver loop limit exceeded",
      source: "window-error",
    }),
    null,
  );
  pass("filters AbortError and ResizeObserver loop noise");
}

// 3. Truncation, control chars stripping, and source normalization
{
  const result = sanitizeClientErrorPayload({
    source: "error-boundary",
    name: "TypeError\u0000\u0007",
    message: `line1\nline2 ${"x".repeat(CLIENT_ERROR_MAX_MESSAGE + 100)}`,
    stack: `Error: boom\n${"a".repeat(CLIENT_ERROR_MAX_STACK + 500)}`,
    componentStack: `in DealDrawer\n${"b".repeat(CLIENT_ERROR_MAX_COMPONENT_STACK + 500)}`,
    digest: "3924910282",
    url: `https://www.strikeplatform.io/crm?q=${"z".repeat(CLIENT_ERROR_MAX_URL + 100)}`,
  });
  assert.ok(result);
  assert.equal(result.source, "error-boundary");
  assert.equal(result.name, "TypeError");
  assert.equal(result.message.length, CLIENT_ERROR_MAX_MESSAGE);
  assert.ok(!result.message.includes("\n"));
  assert.equal(result.stack.length, CLIENT_ERROR_MAX_STACK);
  assert.equal(result.componentStack.length, CLIENT_ERROR_MAX_COMPONENT_STACK);
  assert.equal(result.digest, "3924910282");
  assert.equal(result.url.length, CLIENT_ERROR_MAX_URL);

  const fallbackSource = sanitizeClientErrorPayload({
    source: "unknown-source",
    message: "Something broke",
  });
  assert.ok(fallbackSource);
  assert.equal(fallbackSource.source, "window-error");
  assert.equal(fallbackSource.name, "Error");
  pass("truncates oversized fields and normalizes source");
}

// 4. Rate limiter (10 per minute per user)
{
  const limiter = createClientErrorRateLimiter(3, 60_000);
  const t0 = 1_700_000_000_000;
  assert.equal(limiter.check("user-a", t0), true);
  assert.equal(limiter.check("user-a", t0 + 1000), true);
  assert.equal(limiter.check("user-a", t0 + 2000), true);
  assert.equal(limiter.check("user-a", t0 + 3000), false);
  // Independent user is allowed
  assert.equal(limiter.check("user-b", t0 + 3000), true);
  // After window expires, allowed again
  assert.equal(limiter.check("user-a", t0 + 60_001), true);
  assert.equal(limiter.check(""), false);
  pass("enforces per-user sliding window rate limit");
}

// 5. Log line formatting (single line with ISO UTC timestamp)
{
  const sanitized = sanitizeClientErrorPayload({
    source: "unhandled-rejection",
    name: "TypeError",
    message: "Cannot read properties of undefined",
    stack: "TypeError: boom\n    at DealDrawer (chunk.js:1:2)",
    digest: "abc123",
    url: "https://www.strikeplatform.io/crm",
  });
  assert.ok(sanitized);
  const line = formatClientErrorLogLine({
    timestampIso: "2026-12-31T10:00:00.000Z",
    userId: "user-1",
    payload: sanitized,
  });
  assert.ok(line.startsWith("[CLIENT_ERROR] 2026-12-31T10:00:00.000Z "));
  assert.ok(line.includes("user=user-1"));
  assert.ok(line.includes("source=unhandled-rejection"));
  assert.ok(line.includes("url=https://www.strikeplatform.io/crm"));
  assert.ok(line.includes("digest=abc123"));
  assert.ok(line.includes("msg=Cannot read properties of undefined"));
  assert.ok(line.includes("stack=TypeError: boom | at DealDrawer (chunk.js:1:2)"));
  assert.ok(!line.includes("\n"));
  pass("formats single-line structured log with ISO UTC timestamp");
}

console.log(`\nALL ${passed} CLIENT ERROR TESTS PASSED`);
