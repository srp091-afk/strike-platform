import { Lock } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";

import { PageFrame } from "@/components/page-frame";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getAccountProfile } from "@/lib/auth-user";
import { getDictionary } from "@/lib/i18n";
import { getServerLocale } from "@/lib/i18n/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { requireWorkspaceSection } from "@/lib/workspace-guard";

import { listOwnedDelegations } from "./access-actions";
import { AccessPanel } from "./access-panel";
import { DelegatedSettingsBanner } from "./delegated-banner";
import { PreferencesPanel } from "./preferences-panel";
import { SecurityPanel } from "./security-panel";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = {
  title: "Settings",
};

type SettingsTab = "profile" | "security" | "notifications" | "access";

function resolveSettingsTab(raw: string | string[] | undefined): SettingsTab {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (
    value === "profile" ||
    value === "security" ||
    value === "notifications" ||
    value === "access"
  ) {
    return value;
  }
  return "profile";
}

export default function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<div className="mx-auto max-w-6xl px-6 py-10"><div className="h-64 max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 shadow-sm" /></div>}>
      <SettingsContent searchParams={searchParams} />
    </Suspense>
  );
}

async function SettingsContent({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  await io();
  const [locale, resolvedParams] = await Promise.all([getServerLocale(), searchParams]);
  const dict = getDictionary(locale);
  const initialTab = resolveSettingsTab(resolvedParams.tab);

  return (
    <PageFrame
      eyebrow={dict.settings.eyebrow}
      title={dict.settings.title}
      description={dict.settings.description}
    >
      <SettingsData initialTab={initialTab} />
    </PageFrame>
  );
}

async function SettingsData({ initialTab }: { initialTab: SettingsTab }) {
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
  const isSeatOnly = Boolean(workspace?.isSeatOnly);

  let clientEmail = "";
  let accessRows: Awaited<ReturnType<typeof listOwnedDelegations>> = {
    rows: [],
    error: null,
  };

  if (isDelegated && workspace) {
    const admin = createSupabaseAdminClient();
    const { data } = await admin.auth.admin.getUserById(workspace.effectiveUserId);
    clientEmail = data.user?.email?.trim() || workspace.effectiveUserId;
  } else {
    accessRows = await listOwnedDelegations();
  }

  return (
    <>
      {isDelegated ? (
        <DelegatedSettingsBanner
          clientEmail={clientEmail}
          ownEmail={account.email}
          ownAccountId={account.id}
          isSeatOnly={isSeatOnly}
        />
      ) : null}
      <Tabs key={initialTab} defaultValue={initialTab} className="max-w-2xl">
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
          <TabsTrigger value="access" className="shrink-0 gap-1.5">
            {isDelegated ? <Lock aria-hidden className="size-3.5 text-zinc-400" strokeWidth={2} /> : null}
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
          <AccessPanel
            key={isDelegated ? `delegated-${workspace?.effectiveUserId}` : accessRows.rows.map((row) => row.id).join()}
            initialRows={accessRows.rows}
            loadError={accessRows.error}
            isDelegated={isDelegated}
            clientEmail={clientEmail}
            ownAccountId={account.id}
            isSeatOnly={isSeatOnly}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
