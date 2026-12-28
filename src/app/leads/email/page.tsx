import type { Metadata } from "next";

import { EmailHubClient } from "@/components/leads/email/email-hub-client";

export const metadata: Metadata = {
  title: "Email — Лидогенерация",
};

export default function LeadsEmailPage() {
  return <EmailHubClient />;
}
