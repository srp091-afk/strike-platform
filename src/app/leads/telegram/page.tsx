import type { Metadata } from "next";

import { TelegramHubClient } from "@/components/leads/telegram/telegram-hub-client";

export const metadata: Metadata = {
  title: "Telegram — Лидогенерация",
};

export default function LeadsTelegramPage() {
  return <TelegramHubClient />;
}
