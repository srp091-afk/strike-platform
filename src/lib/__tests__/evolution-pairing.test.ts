import assert from "node:assert/strict";
import { test } from "node:test";

import {
  PAIRING_CLOSE_GRACE_MS,
  evaluatePairingPollState,
  fetchPairingCodeWithRetry,
  formatPairingCode,
  normalizeEvolutionState,
  normalizeWhatsAppPhone,
} from "@/lib/evolution-pairing";

test("normalizeWhatsAppPhone cleans formatting and validates E.164 length", () => {
  assert.deepEqual(normalizeWhatsAppPhone("+421 952 629 905"), { ok: true, digits: "421952629905" });
  assert.deepEqual(normalizeWhatsAppPhone("00421 (952) 629-905"), { ok: true, digits: "421952629905" });
  assert.deepEqual(normalizeWhatsAppPhone("+7-999-123-45-67"), { ok: true, digits: "79991234567" });
  assert.deepEqual(normalizeWhatsAppPhone("421952629905@s.whatsapp.net"), { ok: true, digits: "421952629905" });

  assert.deepEqual(normalizeWhatsAppPhone(""), { ok: false, errorCode: "empty" });
  assert.deepEqual(normalizeWhatsAppPhone("  +  "), { ok: false, errorCode: "empty" });
  assert.deepEqual(normalizeWhatsAppPhone("123456789"), { ok: false, errorCode: "invalid_length" });
  assert.deepEqual(normalizeWhatsAppPhone("1234567890123456"), { ok: false, errorCode: "invalid_length" });
  assert.deepEqual(normalizeWhatsAppPhone("0952629905"), { ok: false, errorCode: "invalid_length" });
});

test("formatPairingCode formats 8-character codes as XXXX-XXXX", () => {
  assert.equal(formatPairingCode("ab12cd34"), "AB12-CD34");
  assert.equal(formatPairingCode("ab12-cd34"), "AB12-CD34");
  assert.equal(formatPairingCode(" 1234 5678 "), "1234-5678");
  assert.equal(formatPairingCode("SHORT"), "SHORT");
});

test("normalizeEvolutionState maps unknown values to close", () => {
  assert.equal(normalizeEvolutionState("open"), "open");
  assert.equal(normalizeEvolutionState("OPEN"), "open");
  assert.equal(normalizeEvolutionState("connecting"), "connecting");
  assert.equal(normalizeEvolutionState("close"), "close");
  assert.equal(normalizeEvolutionState(""), "close");
  assert.equal(normalizeEvolutionState("refused"), "close");
});

test("fetchPairingCodeWithRetry retries on empty initial connect without failing", async () => {
  const sleepCalls: number[] = [];
  let pollCalls = 0;

  const code = await fetchPairingCodeWithRetry({
    initialConnect: async () => "",
    getState: async () => "connecting",
    pollConnecting: async () => {
      pollCalls += 1;
      if (pollCalls === 1) return { pairingCode: "", state: "connecting" };
      return { pairingCode: "ABCD1234", state: "connecting" };
    },
    maxRetries: 3,
    retryDelayMs: 1000,
    sleep: async (ms) => {
      sleepCalls.push(ms);
    },
  });

  assert.equal(code, "ABCD1234");
  assert.equal(pollCalls, 2);
  assert.deepEqual(sleepCalls, [1000, 1000]);
});

test("fetchPairingCodeWithRetry returns immediately when initial response has code", async () => {
  let stateChecks = 0;
  let pollChecks = 0;

  const code = await fetchPairingCodeWithRetry({
    initialConnect: async () => "WXYZ5678",
    getState: async () => {
      stateChecks += 1;
      return "connecting";
    },
    pollConnecting: async () => {
      pollChecks += 1;
      return { pairingCode: "", state: "connecting" };
    },
  });

  assert.equal(code, "WXYZ5678");
  assert.equal(stateChecks, 0);
  assert.equal(pollChecks, 0);
});

test("fetchPairingCodeWithRetry stops immediately when instance is close", async () => {
  let pollCalls = 0;
  await assert.rejects(
    () =>
      fetchPairingCodeWithRetry({
        initialConnect: async () => "",
        getState: async () => "close",
        pollConnecting: async () => {
          pollCalls += 1;
          return { pairingCode: "AAAA1111", state: "connecting" };
        },
        sleep: async () => {},
      }),
    /Не удалось получить код связывания/,
  );
  assert.equal(pollCalls, 0);
});

test("fetchPairingCodeWithRetry throws EvolutionAlreadyOpen when state turns open", async () => {
  await assert.rejects(
    () =>
      fetchPairingCodeWithRetry({
        initialConnect: async () => "",
        getState: async () => "open",
        pollConnecting: async () => ({ pairingCode: "", state: "open" }),
        sleep: async () => {},
      }),
    (error: unknown) => error instanceof Error && error.name === "EvolutionAlreadyOpen",
  );
});

test("evaluatePairingPollState handles open, rotating pairingCode, grace period, and 401 logout close", () => {
  assert.deepEqual(
    evaluatePairingPollState({ state: "open", pairingCode: "ABCD1234", elapsedMs: 12000 }),
    { phase: "connected", pairingCode: null },
  );

  assert.deepEqual(
    evaluatePairingPollState({ state: "connecting", pairingCode: "qwer9876", elapsedMs: 46000 }),
    { phase: "connecting", pairingCode: "QWER-9876" },
  );

  // Close inside initial grace period before we ever saw connecting -> keep waiting
  assert.deepEqual(
    evaluatePairingPollState({ state: "close", elapsedMs: 2000, sawConnecting: false }),
    { phase: "connecting", pairingCode: null },
  );

  // Close after grace period -> expired
  assert.deepEqual(
    evaluatePairingPollState({ state: "close", elapsedMs: PAIRING_CLOSE_GRACE_MS, sawConnecting: false }),
    { phase: "expired", pairingCode: null },
  );

  // Close after having seen connecting (e.g. 401 LOGOUT after 5 rotations) -> immediately expired
  assert.deepEqual(
    evaluatePairingPollState({ state: "close", elapsedMs: 1000, sawConnecting: true }),
    { phase: "expired", pairingCode: null },
  );
});
