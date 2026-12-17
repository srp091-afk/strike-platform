"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Calculator, Inbox, Sparkles, Wand2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { SitesPlansShowcase } from "@/components/billing/sites-plans-showcase";
import { LegalLinks } from "@/components/legal-links";
import { Logo } from "@/components/ui/Logo";

export const SITES_ONBOARDING_STORAGE_KEY = "strike_sites_onboarding_prompt";

const NICHE_EXAMPLES = [
  {
    label: "Подбор недвижимости",
    prompt: "Квиз по подбору инвестиционной недвижимости (апартаменты и виллы): бюджет, цель покупки, формат, срок. С расчётом доходности в превью результата и PDF-каталогом в подарок.",
  },
  {
    label: "Расчёт ремонта",
    prompt: "Квиз для расчёта стоимости ремонта под ключ: площадь, тип объекта, класс отделки, сроки старта. С предварительной сметой по этапам в превью и чек-листом в подарок.",
  },
  {
    label: "Стоматология / Клиника",
    prompt: "Квиз для стоматологической клиники (имплантация и виниры): задача, количество единиц, сроки. С предварительной вилкой цены в превью и сертификатом на диагностику в подарок.",
  },
  {
    label: "B2B аудит / Агентство",
    prompt: "Квиз для маркетингового агентства: текущий бюджет на рекламу, ниша, канал продаж, цель по лидам. С прогнозом заявок и CPL в превью результата.",
  },
  {
    label: "Подбор авто",
    prompt: "Квиз по подбору и пригону авто под ключ: бюджет, тип кузова, приоритеты, сроки. С подборкой лотов и ориентиром цены в превью.",
  },
] as const;

const VALUE_CARDS = [
  {
    icon: Wand2,
    title: "AI-сборка за 60 секунд",
    description: "Опишите нишу в одном предложении — нейросеть напишет оффер, вопросы, обложки и экран результата.",
  },
  {
    icon: Calculator,
    title: "Живой калькулятор с формулами",
    description: "Показывайте клиенту расчёт цены, доходности или сметы прямо перед формой контакта.",
  },
  {
    icon: Inbox,
    title: "Встроенная CRM + Telegram/WhatsApp",
    description: "Все заявки сразу падают в воронку CRM с ответами и метками, а уведомления — в Telegram и на почту.",
  },
  {
    icon: Sparkles,
    title: "Старт с 10 бесплатными заявками",
    description: "Запустите свой первый квиз и получите первых 10 реальных клиентов бесплатно, без привязки карты.",
  },
] as const;

export function SitesLanding({
  isAuthenticated,
  refSource,
  fromSlug,
}: {
  isAuthenticated: boolean;
  refSource?: string | null;
  fromSlug?: string | null;
}) {
  const router = useRouter();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [prompt, setPrompt] = useState("");
  const [submitting, setSubmitting] = useState(false);

  function launchWithPrompt(rawPrompt?: string) {
    if (submitting) return;
    const text = (rawPrompt ?? prompt).trim();
    const effectivePrompt = text || NICHE_EXAMPLES[0].prompt;

    try {
      window.sessionStorage.setItem(
        SITES_ONBOARDING_STORAGE_KEY,
        JSON.stringify({
          prompt: effectivePrompt,
          ref: refSource ?? "badge",
          from: fromSlug ?? "",
          ts: Date.now(),
        }),
      );
    } catch {
      // Ignore unavailable storage in private browsing modes
    }

    const params = new URLSearchParams();
    params.set("prompt", effectivePrompt);
    params.set("autostart", "1");
    if (refSource) params.set("ref", refSource);
    if (fromSlug) params.set("from", fromSlug);

    const target = `/funnels?${params.toString()}`;
    setSubmitting(true);
    if (isAuthenticated) {
      router.push(target);
      return;
    }
    router.push(`/login?next=${encodeURIComponent(target)}`);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    launchWithPrompt();
  }

  function handlePricingSelect() {
    const target = "/dashboard/billing?tab=sites";
    if (isAuthenticated) {
      router.push(target);
      return;
    }
    router.push(`/login?next=${encodeURIComponent(target)}`);
  }

  return (
    <div className="relative isolate min-h-screen overflow-hidden bg-black text-zinc-300">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[620px] bg-[radial-gradient(62%_50%_at_50%_0%,rgba(207,2,52,0.18),transparent_70%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:56px_56px] [mask-image:radial-gradient(70%_55%_at_50%_0%,black,transparent)]"
      />

      <header className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link href="/" aria-label="STRIKE" className="flex items-center">
          <Logo className="text-white" />
        </Link>
        <div className="flex items-center gap-3">
          <a
            href="#pricing"
            className="hidden text-sm font-medium text-zinc-400 transition-colors hover:text-white sm:inline"
          >
            <span>Тарифы</span>
          </a>
          <Link
            href={isAuthenticated ? "/funnels" : "/login?next=%2Ffunnels"}
            className="rounded-lg border border-white/10 bg-white/5 px-3.5 py-1.5 text-sm font-medium text-zinc-200 backdrop-blur transition-colors hover:border-white/25 hover:bg-white/10 hover:text-white"
          >
            <span>{isAuthenticated ? "Мои сайты" : "Войти"}</span>
          </Link>
        </div>
      </header>

      <main>
        <section className="mx-auto w-full max-w-5xl px-4 pb-16 pt-12 text-center sm:px-6 sm:pt-20">
          <p className="mx-auto inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3.5 py-1 text-xs font-medium text-zinc-300 backdrop-blur">
            <span className="size-1.5 rounded-full bg-[#cf0234] shadow-[0_0_8px_rgba(207,2,52,0.9)]" />
            <span>
              {fromSlug
                ? `Сделано на STRIKE AI · 10 бесплатных заявок без карты`
                : "STRIKE Сайты & AI-Квизы · 10 бесплатных заявок без карты"}
            </span>
          </p>

          <h1 className="mx-auto mt-6 max-w-4xl bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text pb-2 text-3xl font-semibold leading-[1.12] tracking-tight text-transparent sm:text-5xl">
            <span>Соберите такой же AI-квиз с калькулятором под ваш бизнес за 60 секунд</span>
          </h1>

          <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-zinc-400">
            <span>
              Опишите задачу обычными словами — искусственный интеллект создаст структуру вопросов, формулы расчёта, дизайн и сразу подключит встроенную CRM. Первые 10 лидов бесплатно.
            </span>
          </p>

          <form onSubmit={handleSubmit} className="mx-auto mt-9 max-w-3xl text-left">
            <div className="rounded-2xl border border-white/15 bg-zinc-950/90 p-2 shadow-[0_24px_80px_-24px_rgba(207,2,52,0.35)] backdrop-blur-xl transition-colors focus-within:border-white/30">
              <textarea
                ref={textareaRef}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                    event.preventDefault();
                    launchWithPrompt();
                  }
                }}
                rows={3}
                placeholder="Опишите ваш бизнес или вставьте ссылку на сайт..."
                className="w-full resize-none border-0 bg-transparent px-4 py-3 text-[15px] leading-relaxed text-white outline-none placeholder:text-zinc-500"
              />
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-3 pt-2.5 pb-1.5">
                <span className="text-xs text-zinc-500">
                  <span>Старт бесплатно · Без привязки банковской карты</span>
                </span>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-[#cf0234] px-5 text-sm font-semibold text-white shadow-[0_0_30px_-6px_rgba(207,2,52,0.85)] transition hover:bg-[#b8022e] active:scale-[0.98] disabled:opacity-70"
                >
                  <span>{submitting ? "Переходим в студию…" : "Сгенерировать бесплатно"}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </form>

          <div className="mx-auto mt-5 flex max-w-3xl flex-wrap items-center justify-center gap-2">
            {NICHE_EXAMPLES.map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => {
                  setPrompt(chip.prompt);
                  textareaRef.current?.focus();
                }}
                className="cursor-pointer rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-white/25 hover:bg-white/10 hover:text-white"
              >
                <span>{chip.label}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="mx-auto w-full max-w-6xl px-4 pb-20 sm:px-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {VALUE_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.title}
                  className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 transition-colors hover:border-white/20"
                >
                  <span className="grid h-10 w-10 place-items-center rounded-xl border border-[#cf0234]/30 bg-[#cf0234]/15 text-[#ff5c84]">
                    <Icon className="h-4 w-4" />
                  </span>
                  <h2 className="mt-4 text-base font-semibold text-white">
                    <span>{card.title}</span>
                  </h2>
                  <p className="mt-1.5 text-xs leading-5 text-zinc-400">
                    <span>{card.description}</span>
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        <section id="pricing" className="mx-auto w-full max-w-6xl scroll-mt-16 px-4 pb-24 sm:px-6">
          <div className="mx-auto mb-10 max-w-2xl text-center">
            <h2 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
              <span>Начните бесплатно, растите с потоком заявок</span>
            </h2>
            <p className="mt-3 text-sm leading-6 text-zinc-400">
              <span>
                Прозрачная лестница роста: протестируйте гипотезу на бесплатном старте и откройте безлимит заявок, свои домены или White-label по мере роста бизнеса.
              </span>
            </p>
          </div>

          <SitesPlansShowcase
            theme="dark"
            lang="ru"
            showFreeCard
            onSelectFree={() => launchWithPrompt(prompt.trim() || NICHE_EXAMPLES[0].prompt)}
            onSelect={handlePricingSelect}
          />
        </section>
      </main>

      <footer className="border-t border-white/10 py-8 text-center text-xs text-zinc-500">
        <LegalLinks lang="ru" />
        <p className="mt-4">&copy; STRIKE. Все права защищены.</p>
      </footer>
    </div>
  );
}
