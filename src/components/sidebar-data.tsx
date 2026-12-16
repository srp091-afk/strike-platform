import { io } from "next/cache";

import { AppSidebar } from "@/components/app-sidebar";
import { readAccountSwitcher } from "@/lib/account-context";
import { canUseModule, readAccess } from "@/lib/access";
import { getAccountProfile } from "@/lib/auth-user";
import { ASSISTANT_PRO_HREF, canUseAssistantPro } from "@/lib/assistant-pro";
import { lockedModuleHrefs } from "@/lib/config/pricing";
import { noticeReadKey } from "@/lib/cabinet-notices";
import { readNotificationReads } from "@/lib/notification-reads";
import { readCabinetNotices } from "@/lib/read-cabinet-notices";
import { listNewCrmCreatedAt } from "@/lib/crm/leads";
import { countPendingApprovals } from "@/lib/proactive/load";
import { readStrikeWallet } from "@/lib/strike-credits";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";
import { readPlatformAdminSupportNotices } from "@/lib/support/notifications";

export async function SidebarData() {
  await io();
  const account = await getAccountProfile();
  const access = account ? await readAccountSwitcher() : { activeAccountId: "", accounts: [] };
  const gate = account ? await readAccess(access.activeAccountId) : null;
  const walletUserId = access.activeAccountId || account?.id || "";
  const wallet = walletUserId ? await readStrikeWallet(walletUserId).catch(() => null) : null;
  const adminStatus = account ? await getPlatformAdminStatus().catch(() => null) : null;
  const [cabinetNotices, supportNotices] = await Promise.all([
    walletUserId ? readCabinetNotices(walletUserId) : Promise.resolve([]),
    adminStatus?.isAdmin ? readPlatformAdminSupportNotices(15) : Promise.resolve([]),
  ]);
  const notices = [...supportNotices, ...cabinetNotices];
  const readKeys = account?.id
    ? await readNotificationReads(account.id, notices.map((notice) => noticeReadKey(walletUserId, notice.id)))
    : [];
  const assistantOpen = await canUseAssistantPro();
  const taskCount = assistantOpen && walletUserId ? await countPendingApprovals(walletUserId) : 0;
  const crmOpen = Boolean(gate && canUseModule(gate, "crm"));
  const crmCreatedAt = crmOpen && walletUserId ? await listNewCrmCreatedAt(walletUserId).catch(() => []) : [];
  const lockedHrefs = gate ? [...lockedModuleHrefs(gate.allowedModules)] : [];
  if (!assistantOpen && !lockedHrefs.includes(ASSISTANT_PRO_HREF)) lockedHrefs.push(ASSISTANT_PRO_HREF);
  return (
    <AppSidebar
      account={account}
      clients={access.accounts}
      activeAccountId={access.activeAccountId}
      lockedHrefs={lockedHrefs}
      wallet={wallet}
      notices={notices}
      noticeCabinetId={walletUserId}
      readNoticeKeys={readKeys}
      taskCount={taskCount}
      crmUserId={walletUserId}
      crmCreatedAt={crmCreatedAt}
      isPlatformAdmin={Boolean(adminStatus?.isAdmin)}
    />
  );
}
