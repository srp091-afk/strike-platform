import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";

import { PageFrame } from "@/components/page-frame";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getAccountProfile } from "@/lib/auth-user";
import { getDictionary } from "@/lib/i18n";
import { getServerLocale } from "@/lib/i18n/server";
import { requireWorkspaceSection } from "@/lib/workspace-guard";

import { listOwnedDelegations } from "./access-actions";
import { AccessPanel } from "./access-panel";
import { PreferencesPanel } from "./preferences-panel";
import { SecurityPanel } from "./security-panel";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = {
  title: "Settings",
};

export default function SettingsPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-6xl px-6 py-10"><div className="h-64 max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 shadow-sm" /></div>}>
      <SettingsContent />
    </Suspense>
  );
}

async function SettingsContent() {
  await io();
  const locale = await getServerLocale();
  const dict = getDictionary(locale);

  return (
    <PageFrame
      eyebrow={dict.settings.eyebrow}
      title={dict.settings.title}
      description={dict.settings.description}
    >
      <SettingsData />
    </PageFrame>
  );
}

async function SettingsData() {
  const workspace = await requireWorkspaceSection("settings");
  const [account, locale] = await Promise.all([getAccountProfile(), getServerLocale()]);
  const dict = getDictionary(locale);
  if (!account) {
    return (
      <p className="text-sm text-zinc-400">
        <span>{dict.common.authRequired}</span>
      </p>
    );
  }
  const isDelegated = Boolean(
    workspace && workspace.sessionUserId !== workspace.effectiveUserId,
  );
  const access = await listOwnedDelegations();

  return (
    <Tabs defaultValue="profile" className="max-w-2xl">
      <TabsList className="h-auto justify-start overflow-x-auto">
        <TabsTrigger value="profile" className="shrink-0">
          <span>{dict.settings.tabs.profile}</span>
        </TabsTrigger>
        <TabsTrigger value="security" className="shrink-0">
          <span>{dict.settings.tabs.security}</span>
        </TabsTrigger>
        <TabsTrigger value="notifications" className="shrink-0">
          <span>{dict.settings.tabs.notifications}</span>
        </TabsTrigger>
        <TabsTrigger value="access" className="shrink-0">
          <span>{dict.settings.tabs.access}</span>
        </TabsTrigger>
      </TabsList>
      <TabsContent value="profile">
        <SettingsForm
          email={account.email}
          pendingEmail={account.pendingEmail}
          googleName={account.googleName}
          displayName={account.displayName}
        />
      </TabsContent>
      <TabsContent value="security">
        <SecurityPanel
          methods={account.signInMethods}
          isDelegated={isDelegated}
          ownEmail={account.email}
          isPlatformAdmin={Boolean(workspace?.isPlatformAdmin)}
        />
      </TabsContent>
      <TabsContent value="notifications">
        <PreferencesPanel notifications={account.notifications} timezone={account.timezone} />
      </TabsContent>
      <TabsContent value="access">
        <AccessPanel key={access.rows.map((row) => row.id).join()} initialRows={access.rows} loadError={access.error} />
      </TabsContent>
    </Tabs>
  );
}
