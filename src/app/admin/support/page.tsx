import type { Metadata } from "next";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AdminSupportConsole } from "@/components/support/admin-support-console";
import { getPlatformAdminStatus } from "@/lib/support/admin-auth";

export const metadata: Metadata = {
  title: "Поддержка платформы — Админ",
};

async function AdminSupportGuard() {
  await io();
  const status = await getPlatformAdminStatus();
  if (!status.authenticated) {
    redirect("/login");
  }
  if (!status.isAdmin) {
    redirect("/agents");
  }
  return <AdminSupportConsole />;
}

export default function AdminSupportPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-6xl px-6 py-10 text-sm text-zinc-500">Загрузка…</div>}>
      <AdminSupportGuard />
    </Suspense>
  );
}
