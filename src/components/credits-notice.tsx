import { io } from "next/cache";

import { CreditsBanner } from "@/components/credits-banner";
import { getEffectiveUserId } from "@/lib/account-context";
import { AGENT_REPLY_MIN_SC } from "@/lib/credits-policy";
import { readStrikeWallet } from "@/lib/strike-credits";

export async function creditsAreExhausted() {
  try {
    const wallet = await readStrikeWallet(await getEffectiveUserId());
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
