"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { ModularPlans, type CurrentPlans } from "@/components/billing/modular-plans";
import type { SitesBillingStatus } from "@/components/billing/sites-plans-showcase";
import { toast } from "@/components/ui/toaster";
import { MODULE_BLURBS, type ModuleId } from "@/lib/billing-catalog";
import { PADDLE_PLANS } from "@/lib/paddle-catalog";
import { loadPaddle, openPaddleCheckout } from "@/lib/paddle-client";

/** Светлая витрина модульных тарифов: те же данные и табы, что на /pricing. */
export function BillingPlans({
  current,
  sitesStatus,
  initialModule = "agents",
}: {
  current: CurrentPlans;
  sitesStatus?: SitesBillingStatus;
  initialModule?: ModuleId;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ModuleId>(initialModule);

  useEffect(() => {
    void loadPaddle();
  }, []);

  useEffect(() => {
    if (initialModule === "sites") {
      document.getElementById("plans")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [initialModule]);

  async function choose(key: string) {
    if (pending || (!key.startsWith("agents_") && !key.startsWith("sites_"))) return;
    const priceId = PADDLE_PLANS[key]?.priceId;
    if (!priceId || !priceId.startsWith("pri_")) {
      toast.error("Оплата этого тарифа пока не подключена: не задан Price ID в окружении.");
      return;
    }
    setPending(key);
    try {
      const result = await openPaddleCheckout(priceId);
      if (result === "login") router.push("/login");
      else if (result === "missing") toast.error("Чекаут Paddle пока не настроен. Добавьте NEXT_PUBLIC_PADDLE_CLIENT_TOKEN.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось открыть чекаут.");
    } finally {
      setPending(null);
    }
  }

  return (
    <section id="plans" className="mt-5 scroll-mt-24">
      <div className="mb-6">
        <h2 className="text-lg font-semibold text-[#0b0b0f]"><span>Тарифы</span></h2>
        <p className="mt-1 text-sm text-gray-500"><span>{MODULE_BLURBS[activeTab].ru}</span></p>
      </div>
      <ModularPlans
        theme="light"
        current={current}
        sitesStatus={sitesStatus}
        initialModule={initialModule}
        onActiveChange={setActiveTab}
        onSelect={(key) => void choose(key)}
        pendingKey={pending}
        unavailableModules={["smm", "ads", "bundle"]}
      />
    </section>
  );
}
