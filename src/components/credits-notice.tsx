import { io } from "next/cache";

import { CreditsBanner } from "@/components/credits-banner";
import { getWorkspaceContext } from "@/lib/account-context";
import { AGENT_REPLY_MIN_SC } from "@/lib/credits-policy";
import { readStrikeWallet } from "@/lib/strike-credits";

export async function creditsAreExhausted() {
  try {
    const ctx = await getWorkspaceContext();
    if (!ctx.permissions.canSeeCreditsBalance) return false;
    const wallet = await readStrikeWallet(ctx.effectiveUserId);
    return wallet.credits < AGENT_REPLY_MIN_SC;
  } catch {
    return false;
  }
}

export async function CreditsBannerGate() {
  await io();
  const exhausted = await creditsAreExhausted();
  return <CreditsBanner show={exhausted} />;
}
