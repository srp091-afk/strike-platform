import type { ReactNode } from "react";

import { AppShell } from "@/components/app-shell";
import { LocaleProvider } from "@/lib/i18n/locale-provider";
import { getServerLocale } from "@/lib/i18n/server";

export async function LocaleShell({
  sidebar,
  footer,
  supportWidget,
  children,
}: {
  sidebar: ReactNode;
  footer: ReactNode;
  supportWidget?: ReactNode;
  children: ReactNode;
}) {
  const initialLocale = await getServerLocale();

  return (
    <LocaleProvider initialLocale={initialLocale}>
      <AppShell sidebar={sidebar} footer={footer} supportWidget={supportWidget}>
        {children}
      </AppShell>
    </LocaleProvider>
  );
}
