import { io } from "next/cache";

import { AppSidebar } from "@/components/app-sidebar";
import { readAccountSwitcher } from "@/lib/account-context";
import { canUseModule, readAccess } from "@/lib/access";
import { getAccountProfile } from "@/lib/auth-user";
import { ASSISTANT_PRO_HREF, canUseAssistantPro } from "@/lib/assistant-pro";
import { lockedModuleHrefs } from "@/lib/config/pricing";
import { readNotificationStates } from "@/lib/notification-reads";
import { buildNotificationFeed } from "@/lib/notifications/feed";
import { readCabinetNotices } from "@/lib/read-cabinet-notices";
import { listNewCrmCreatedAt } from "@/lib/crm/leads";
import { countPendingApprovals } from "@/lib/proactive/load";
import { readStrikeWallet } from "@/lib/strike-credits";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";
import { readPlatformAdminSupportNotices } from "@/lib/support/notifications";
import {
  ALL_WORKSPACE_SECTIONS,
  canAccessSection,
  resolveTeamPermissions,
} from "@/lib/team-permissions";

export async function SidebarData() {
  await io();
  const account = await getAccountProfile();
  const switcher = account
    ? await readAccountSwitcher().catch(() => null)
    : null;

  const permissions =
    switcher?.permissions ?? resolveTeamPermissions({ isOwner: true });
  const activeAccountId = switcher?.activeAccountId ?? "";
  const accounts = switcher?.accounts ?? [];
  const isSeatOnly = switcher?.isSeatOnly ?? false;

  const walletUserId = activeAccountId || account?.id || "";
  const gate = account && walletUserId ? await readAccess(walletUserId) : null;

  const allowCabinetNotices =
    permissions.role === "owner" || permissions.role === "full_delegate";

  const [wallet, adminStatus, cabinetNotices, assistantOpen] = await Promise.all([
    walletUserId && permissions.canSeeCreditsBalance
      ? readStrikeWallet(walletUserId).catch(() => null)
      : Promise.resolve(null),
    account ? getPlatformAdminStatus().catch(() => null) : Promise.resolve(null),
    walletUserId && allowCabinetNotices
      ? readCabinetNotices(walletUserId, account?.id)
      : Promise.resolve([]),
    canAccessSection(permissions, "ai-tasks")
      ? canUseAssistantPro()
      : Promise.resolve(false),
  ]);

  const supportNotices = adminStatus?.isAdmin
    ? await readPlatformAdminSupportNotices(20)
    : [];

  const mergedFeed = buildNotificationFeed([...supportNotices, ...cabinetNotices]);
  const noticeCabinetId = allowCabinetNotices || adminStatus?.isAdmin ? walletUserId : "";
  const { readKeys, dismissedKeys } =
    account?.id && noticeCabinetId && mergedFeed.length > 0
      ? await readNotificationStates(
          account.id,
          noticeCabinetId,
          mergedFeed.map((notice) => notice.id),
        )
      : { readKeys: [], dismissedKeys: [] };

  const notices = buildNotificationFeed(mergedFeed, {
    cabinetId: noticeCabinetId,
    dismissedKeys: new Set(dismissedKeys),
  });

  const taskCount =
    assistantOpen && walletUserId ? await countPendingApprovals(walletUserId) : 0;
  const crmOpen = Boolean(
    gate && canUseModule(gate, "crm") && canAccessSection(permissions, "crm"),
  );
  const crmCreatedAt =
    crmOpen && walletUserId ? await listNewCrmCreatedAt(walletUserId).catch(() => []) : [];
  const lockedHrefs = gate ? [...lockedModuleHrefs(gate.allowedModules)] : [];
  if (!assistantOpen && canAccessSection(permissions, "ai-tasks") && !lockedHrefs.includes(ASSISTANT_PRO_HREF)) {
    lockedHrefs.push(ASSISTANT_PRO_HREF);
  }

  return (
    <AppSidebar
      account={account}
      clients={accounts}
      activeAccountId={activeAccountId}
      isSeatOnly={isSeatOnly}
      allowedSections={
        account ? [...permissions.allowedSections] : [...ALL_WORKSPACE_SECTIONS]
      }
      canAccessBilling={permissions.canAccessBilling}
      canSeeCreditsBalance={permissions.canSeeCreditsBalance}
      lockedHrefs={lockedHrefs}
      wallet={wallet}
      notices={notices}
      noticeCabinetId={noticeCabinetId}
      readNoticeKeys={readKeys}
      dismissedNoticeKeys={dismissedKeys}
      taskCount={taskCount}
      crmUserId={walletUserId}
      crmCreatedAt={crmCreatedAt}
      isPlatformAdmin={Boolean(adminStatus?.isAdmin)}
    />
  );
}
