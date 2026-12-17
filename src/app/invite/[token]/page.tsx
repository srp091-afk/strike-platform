import type { Metadata } from "next";

import { InviteAcceptClient } from "@/components/team/invite-accept-client";

export const metadata: Metadata = {
  title: "Приглашение в команду",
};

export default async function TeamInvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <InviteAcceptClient token={token} />;
}
