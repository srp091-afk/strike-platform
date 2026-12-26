import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DEFAULT_ADMIN_ADD_REASON,
  DEFAULT_ADMIN_DEDUCT_REASON,
  MAX_ADMIN_CREDIT_AMOUNT,
  MAX_ADMIN_CREDIT_REASON_LENGTH,
  computeNextCreditsBalance,
  formatAdminCreditsHistoryRow,
  normalizeAdminCreditReason,
  parseAdminCreditAmount,
  parseAdminCreditMode,
  validateAdminCreditAdjustment,
} from "@/lib/admin-credits";

const VALID_UID = "7178cc93-b4dc-4c94-8a57-6158e108cd0d";

test("parseAdminCreditMode accepts add/deduct and rejects invalid values", () => {
  assert.deepEqual(parseAdminCreditMode("add"), { ok: true, value: "add" });
  assert.deepEqual(parseAdminCreditMode("deduct"), { ok: true, value: "deduct" });
  assert.equal(parseAdminCreditMode("set").ok, false);
  assert.equal(parseAdminCreditMode("").ok, false);
  assert.equal(parseAdminCreditMode(null).ok, false);
  assert.equal(parseAdminCreditMode(1).ok, false);
});

test("parseAdminCreditAmount enforces positive safe integers within bounds", () => {
  assert.deepEqual(parseAdminCreditAmount(1), { ok: true, value: 1 });
  assert.deepEqual(parseAdminCreditAmount(500), { ok: true, value: 500 });
  assert.deepEqual(parseAdminCreditAmount(MAX_ADMIN_CREDIT_AMOUNT), { ok: true, value: MAX_ADMIN_CREDIT_AMOUNT });
  assert.deepEqual(parseAdminCreditAmount("1 000"), { ok: true, value: 1000 });
  assert.deepEqual(parseAdminCreditAmount("50000"), { ok: true, value: 50000 });

  for (const invalid of [0, -1, -500, 12.5, "12.5", "0", "-10", "abc", "", "   ", Number.NaN, Number.POSITIVE_INFINITY, MAX_ADMIN_CREDIT_AMOUNT + 1, true, null]) {
    assert.equal(parseAdminCreditAmount(invalid).ok, false, `Expected ${String(invalid)} to be rejected`);
  }
});

test("computeNextCreditsBalance calculates add/deduct and blocks negative balances", () => {
  assert.deepEqual(computeNextCreditsBalance({ currentBalance: 196, mode: "add", amount: 1000 }), {
    ok: true,
    delta: 1000,
    nextBalance: 1196,
  });
  assert.deepEqual(computeNextCreditsBalance({ currentBalance: 1000, mode: "deduct", amount: 400 }), {
    ok: true,
    delta: -400,
    nextBalance: 600,
  });
  assert.deepEqual(computeNextCreditsBalance({ currentBalance: 500, mode: "deduct", amount: 500 }), {
    ok: true,
    delta: -500,
    nextBalance: 0,
  });

  const overDeduct = computeNextCreditsBalance({ currentBalance: 196, mode: "deduct", amount: 500 });
  assert.equal(overDeduct.ok, false);
});

test("normalizeAdminCreditReason applies defaults, trims, and caps length", () => {
  assert.equal(normalizeAdminCreditReason(undefined, "add"), DEFAULT_ADMIN_ADD_REASON);
  assert.equal(normalizeAdminCreditReason("   ", "add"), DEFAULT_ADMIN_ADD_REASON);
  assert.equal(normalizeAdminCreditReason("", "deduct"), DEFAULT_ADMIN_DEDUCT_REASON);
  assert.equal(normalizeAdminCreditReason("  Бонус   за   тест  ", "add"), "Бонус за тест");

  const longReason = "а".repeat(MAX_ADMIN_CREDIT_REASON_LENGTH + 50);
  assert.equal(normalizeAdminCreditReason(longReason, "add").length, MAX_ADMIN_CREDIT_REASON_LENGTH);
});

test("validateAdminCreditAdjustment validates uid, mode, amount, reason, and balance", () => {
  assert.equal(
    validateAdminCreditAdjustment({ userId: "invalid-uuid", mode: "add", amount: 500 }).ok,
    false,
  );

  const validAdd = validateAdminCreditAdjustment(
    { userId: VALID_UID, mode: "add", amount: 500, reason: "  Компенсация  " },
    196,
  );
  assert.deepEqual(validAdd, {
    ok: true,
    userId: VALID_UID,
    mode: "add",
    amount: 500,
    delta: 500,
    reason: "Компенсация",
    nextBalance: 696,
  });

  const blockedDeduct = validateAdminCreditAdjustment(
    { userId: VALID_UID, mode: "deduct", amount: 500 },
    196,
  );
  assert.equal(blockedDeduct.ok, false);
});

test("formatAdminCreditsHistoryRow normalizes non-zero credit entries and skips zero rows", () => {
  assert.equal(formatAdminCreditsHistoryRow({ id: "t0", credits: 0, kind: "subscription" }), null);
  assert.equal(formatAdminCreditsHistoryRow({ id: "t0", credits: null, kind: "topup" }), null);

  const adminTx = formatAdminCreditsHistoryRow({
    id: "t1",
    created_at: "2026-12-26T14:00:00.000Z",
    kind: "admin_adjustment",
    description: "Бонус",
    method: "Admin",
    payment_method: "Admin",
    credits: 1000,
    lemon_order_id: "admin_sc_abc",
    admin_user_id: VALID_UID,
  });
  assert.deepEqual(adminTx, {
    id: "t1",
    createdAt: "2026-12-26T14:00:00.000Z",
    kind: "admin_adjustment",
    description: "Бонус",
    method: "Admin",
    delta: 1000,
    isManualAdmin: true,
    adminUserId: VALID_UID,
  });

  const fallbackAdminTx = formatAdminCreditsHistoryRow({
    id: "t2",
    created_at: "2026-12-26T14:05:00.000Z",
    kind: "topup",
    description: "Корректировка",
    method: "Admin",
    credits: -200,
    lemon_order_id: "admin_sc_def",
  });
  assert.equal(fallbackAdminTx?.isManualAdmin, true);
  assert.equal(fallbackAdminTx?.delta, -200);
});
