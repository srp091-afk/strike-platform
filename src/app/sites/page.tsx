import type { Metadata } from "next";
import { connection } from "next/server";

import { SitesLanding } from "@/components/sites/sites-landing";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export const metadata: Metadata = {
  title: "Создать AI-квиз и калькулятор для сайта — STRIKE",
  description:
    "Соберите AI-квиз с живым калькулятором и встроенной CRM за 60 секунд. Первые 10 заявок бесплатно без карты.",
};

export default async function SitesPublicPage({
  searchParams,
}: {
  searchParams: Promise<{ ref?: string; from?: string }>;
}) {
  await connection();
  const params = await searchParams;
  let isAuthenticated = false;

  try {
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.auth.getUser();
    isAuthenticated = Boolean(data.user);
  } catch {
    isAuthenticated = false;
  }

  return (
    <SitesLanding
      isAuthenticated={isAuthenticated}
      refSource={typeof params.ref === "string" ? params.ref.slice(0, 64) : null}
      fromSlug={typeof params.from === "string" ? params.from.slice(0, 80) : null}
    />
  );
}
