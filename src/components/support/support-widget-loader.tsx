import { io } from "next/cache";

import { getAccountProfile } from "@/lib/auth-user";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";
import { getSupportSettings } from "@/lib/support/server";
import { SupportWidget } from "@/components/support/support-widget";

export async function SupportWidgetLoader() {
  await io();
  const account = await getAccountProfile();
  if (!account) return null;

  const [adminStatus, settings] = await Promise.all([
    getPlatformAdminStatus(),
    getSupportSettings().catch(() => null),
  ]);

  const enabled = settings ? settings.enabled : true;
  if (!enabled && !adminStatus.isAdmin) {
    return null;
  }

  return <SupportWidget isAdmin={adminStatus.isAdmin} widgetEnabled={enabled} />;
}
