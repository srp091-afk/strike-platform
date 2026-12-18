"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Calculator,
  ChevronDown,
  Globe,
  Inbox,
  Rocket,
  SlidersHorizontal,
  Sparkles,
  Wand2,
} from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { SitesPlansShowcase } from "@/components/billing/sites-plans-showcase";
import { LandingFooterExtras } from "@/components/landing/landing-sections";
import { GlowCard, Reveal } from "@/components/landing/landing-ui";
import { LegalLinks } from "@/components/legal-links";
import { Logo } from "@/components/ui/Logo";
import { cn } from "@/lib/utils";

export const SITES_ONBOARDING_STORAGE_KEY = "strike_sites_onboarding_prompt";

const NICHE_EXAMPLES = [
  {
    label: "Подбор недвижимости",
    prompt:
      "Квиз по подбору инвестиционной недвижимости (апартаменты и виллы): бюджет, цель покупки, формат, срок. С расчётом доходности в превью результата и PDF-каталогом в подарок.",
  },
  {
    label: "Расчёт ремонта",
    prompt:
      "Квиз для расчёта стоимости ремонта под ключ: площадь, тип объекта, класс отделки, сроки старта. С предварительной сметой по этапам в превью и чек-листом в подарок.",
  },
  {
    label: "Стоматология / Клиника",
    prompt:
      "Квиз для стоматологической клиники (имплантация и виниры): задача, количество единиц, сроки. С предварительной вилкой цены в превью и сертификатом на диагностику в подарок.",
  },
  {
    label: "B2B аудит / Агентство",
    prompt:
      "Квиз для маркетингового агентства: текущий бюджет на рекламу, ниша, канал продаж, цель по лидам. С прогнозом заявок и CPL в превью результата.",
  },
  {
    label: "Подбор авто",
    prompt:
      "Квиз по подбору и пригону авто под ключ: бюджет, тип кузова, приоритеты, сроки. С подборкой лотов и ориентиром цены в превью.",
  },
] as const;

const HEADER_LINKS = [
  { href: "#features", label: "Возможности" },
  { href: "#how-it-works", label: "Как это работает" },
  { href: "#pricing", label: "Тарифы" },
  { href: "#faq", label: "FAQ" },
] as const;

const VALUE_CARDS = [
  {
    icon: Wand2,
    title: "AI-сборка за 60 секунд",
    description:
      "Опишите нишу в одном предложении — нейросеть напишет оффер, вопросы, обложки и экран результата.",
  },
  {
    icon: Calculator,
    title: "Живой калькулятор с формулами",
    description:
      "Показывайте клиенту расчёт цены, доходности или сметы прямо перед формой контакта.",
  },
  {
    icon: Inbox,
    title: "Встроенная CRM + Telegram/WhatsApp",
    description:
      "Все заявки сразу падают в воронку CRM с ответами и метками, а уведомления — в Telegram и на почту.",
  },
  {
    icon: Sparkles,
    title: "Старт с 10 бесплатными заявками",
    description:
      "Запустите свой первый квиз и получите первых 10 реальных клиентов бесплатно, без привязки карты.",
  },
] as const;

const WORKFLOW_STEPS = [
  {
    icon: Sparkles,
    title: "Опишите нишу или дайте ссылку",
    description:
      "Введите пару предложений о вашем предложении или вставьте URL сайта — AI сам подберёт структуру и вопросы.",
  },
  {
    icon: SlidersHorizontal,
    title: "Настройте тексты прямо на экране",
    description:
      "Кликайте по любому заголовку или варианту ответа прямо в превью, меняйте формулы калькулятора и подключайте бонусы.",
  },
  {
    icon: Rocket,
    title: "Опубликуйте и принимайте заявки",
    description:
      "Запускайте на поддомене вида имя.strikeplatform.io или своём домене — лиды мгновенно придут в CRM и Telegram.",
  },
] as const;

const FAQ_ITEMS = [
  {
    q: "Что входит в бесплатный старт без карты?",
    a: "Вы можете создать до 2 сайтов в кабинете (1 опубликованный) на субдомене STRIKE и получить первые 10 реальных заявок с полностью открытыми контактами и встроенной CRM без привязки банковской карты.",
  },
  {
    q: "Можно ли подключить свой домен и убрать логотип STRIKE?",
    a: "Да. Подключение до 3 собственных доменов с автоматическим SSL открывается уже с тарифа Starter. Полное скрытие бейджа Powered by STRIKE (White-label) и передача копий сайтов клиентам доступны на тарифе Agency.",
  },
  {
    q: "Как работает калькулятор и передача заявок в CRM?",
    a: "Вы задаёте переменные и формулы для вопросов прямо в студии — клиент видит персонализированную смету или прогноз перед заполнением контактов. После отправки заявки все ответы и расчёт попадают в встроенную CRM, Telegram, Email и Google Таблицы.",
  },
  {
    q: "Нужны ли навыки дизайна или программирования?",
    a: "Нет. AI собирает готовую структуру, тексты и визуальный стиль за минуту, а любой текст, кнопку или вопрос вы можете отредактировать в один клик прямо внутри предпросмотра.",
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
  const [openFaq, setOpenFaq] = useState<number | null>(0);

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
    <div className="relative isolate min-h-screen overflow-hidden bg-black text-white">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[720px] bg-[radial-gradient(60%_50%_at_50%_0%,rgba(129,140,248,0.18),transparent_70%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:56px_56px] [mask-image:radial-gradient(70%_55%_at_50%_0%,black,transparent)]"
      />

      <header className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <div className="flex h-16 items-center justify-between gap-4">
          <Link href="/" aria-label="STRIKE" className="flex items-center">
            <Logo className="text-white" />
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            {HEADER_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-zinc-400 transition-colors hover:text-white"
              >
                <span>{item.label}</span>
              </a>
            ))}
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-zinc-400 transition-colors hover:text-white"
            >
              <Globe className="size-3.5" />
              <span>Платформа STRIKE</span>
            </Link>
          </nav>

          <div className="flex items-center gap-3">
            <Link
              href={isAuthenticated ? "/funnels" : "/login?next=%2Ffunnels"}
              className="rounded-lg border border-white/10 bg-white/5 px-3.5 py-1.5 text-sm font-medium text-zinc-200 backdrop-blur transition-colors hover:border-white/20 hover:bg-white/10 hover:text-white"
            >
              <span>{isAuthenticated ? "Мои сайты" : "Войти"}</span>
            </Link>
          </div>
        </div>

        <nav className="flex items-center gap-1 overflow-x-auto pb-2 [scrollbar-width:none] md:hidden [&::-webkit-scrollbar]:hidden">
          {HEADER_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium text-zinc-400 transition-colors hover:text-white"
            >
              <span>{item.label}</span>
            </a>
          ))}
          <Link
            href="/"
            className="shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium text-zinc-400 transition-colors hover:text-white"
          >
            <span>Платформа STRIKE</span>
          </Link>
        </nav>
      </header>

      <main>
        <section className="mx-auto w-full max-w-6xl px-4 pt-16 pb-20 text-center sm:px-6 sm:pt-24 sm:pb-24">
          <Reveal className="mx-auto max-w-4xl">
            <p className="mx-auto inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1 text-xs font-medium tracking-wide text-zinc-300 backdrop-blur">
              <span className="size-1.5 rounded-full bg-strike shadow-[0_0_8px_rgba(207,2,52,0.9)]" />
              <span>AI-конструктор квизов · 10 бесплатных заявок без карты</span>
            </p>

            <h1 className="mx-auto mt-6 max-w-4xl bg-gradient-to-b from-white to-zinc-400 bg-clip-text pb-2 text-4xl leading-[1.12] font-semibold tracking-tight text-balance text-transparent sm:text-6xl">
              <span>Соберите продающий AI-квиз с калькулятором за 60 секунд</span>
            </h1>

            <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-zinc-400 sm:text-lg">
              <span>
                Опишите ваш бизнес обычными словами или вставьте ссылку на сайт — AI соберёт структуру вопросов, формулы расчёта, дизайн и подключит встроенную CRM. Первые 10 лидов бесплатно.
              </span>
            </p>
          </Reveal>

          <form onSubmit={handleSubmit} className="mx-auto mt-10 max-w-3xl text-left">
            <div className="rounded-2xl border border-white/10 bg-[#0b0b0f]/95 p-2 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.85)] backdrop-blur-xl transition-all focus-within:border-white/25 focus-within:shadow-[0_0_48px_-14px_rgba(207,2,52,0.35)]">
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
              <div className="flex flex-col items-stretch justify-between gap-3 border-t border-white/10 px-3 pt-2.5 pb-1.5 sm:flex-row sm:items-center">
                <span className="text-xs text-zinc-500">
                  <span>Старт бесплатно · Без привязки банковской карты</span>
                </span>
                <button
                  type="submit"
                  disabled={submitting}
                  className="group inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-strike px-5 py-2.5 text-sm font-semibold text-white shadow-[0_0_30px_-6px_rgba(207,2,52,0.55)] transition-all duration-200 hover:brightness-110 hover:shadow-[0_0_40px_-4px_rgba(207,2,52,0.65)] active:scale-[0.98] disabled:opacity-70 sm:w-auto"
                >
                  <span>{submitting ? "Переходим в студию…" : "Сгенерировать бесплатно"}</span>
                  <ArrowRight
                    className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
                    strokeWidth={2}
                  />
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
                className="cursor-pointer rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-white/25 hover:bg-white/[0.08] hover:text-white"
              >
                <span>{chip.label}</span>
              </button>
            ))}
          </div>
        </section>

        <section id="features" className="mx-auto w-full max-w-6xl scroll-mt-16 px-4 pb-20 sm:px-6 sm:pb-28">
          <Reveal className="mx-auto max-w-3xl text-center">
            <h2 className="bg-gradient-to-b from-white to-zinc-400 bg-clip-text pb-1 text-3xl leading-tight font-semibold tracking-tight text-balance text-transparent sm:text-4xl">
              <span>Всё для высокой конверсии с первого экрана</span>
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-zinc-400 sm:text-lg">
              <span>
                Не просто анкета, а продуманная воронка: от цепляющего оффера и живого расчёта до мгновенной передачи лида.
              </span>
            </p>
          </Reveal>

          <div className="mt-12 grid items-stretch gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {VALUE_CARDS.map((card, index) => {
              const Icon = card.icon;
              return (
                <Reveal key={card.title} delay={index * 90} className="h-full">
                  <GlowCard
                    icon={<Icon className="size-5" strokeWidth={1.75} />}
                    title={card.title}
                    desc={card.description}
                  />
                </Reveal>
              );
            })}
          </div>
        </section>

        <section id="how-it-works" className="mx-auto w-full max-w-6xl scroll-mt-16 px-4 pb-20 sm:px-6 sm:pb-28">
          <Reveal className="mx-auto max-w-3xl text-center">
            <h2 className="bg-gradient-to-b from-white to-zinc-400 bg-clip-text pb-1 text-3xl leading-tight font-semibold tracking-tight text-balance text-transparent sm:text-4xl">
              <span>От идеи до первых заявок — три шага</span>
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-zinc-400 sm:text-lg">
              <span>Никакого кода и долгой вёрстки. Запуск занимает пару минут.</span>
            </p>
          </Reveal>

          <div className="relative mt-12 grid gap-5 md:grid-cols-3">
            <span
              aria-hidden
              className="pointer-events-none absolute top-[3.25rem] right-[16%] left-[16%] hidden h-px bg-gradient-to-r from-transparent via-white/15 to-transparent md:block"
            />
            {WORKFLOW_STEPS.map((step, index) => {
              const Icon = step.icon;
              return (
                <Reveal key={step.title} delay={index * 110} className="h-full">
                  <GlowCard accent="strike">
                    <div className="relative flex items-center justify-between">
                      <span className="grid size-11 place-items-center rounded-xl border border-strike/25 bg-strike/10 text-strike-soft shadow-[0_0_24px_-6px_rgba(207,2,52,0.7)]">
                        <Icon className="size-5" strokeWidth={1.75} />
                      </span>
                      <span className="bg-gradient-to-b from-white/40 to-white/5 bg-clip-text text-5xl font-semibold text-transparent tabular-nums">
                        0{index + 1}
                      </span>
                    </div>
                    <p className="relative mt-6 text-[10px] font-semibold tracking-widest text-strike-soft uppercase">
                      Шаг {index + 1}
                    </p>
                    <h3 className="relative mt-1 text-lg font-semibold text-white">{step.title}</h3>
                    <p className="relative mt-2 text-sm leading-6 text-zinc-400">{step.description}</p>
                  </GlowCard>
                </Reveal>
              );
            })}
          </div>
        </section>

        <section id="pricing" className="mx-auto w-full max-w-6xl scroll-mt-16 px-4 pb-20 sm:px-6 sm:pb-28">
          <Reveal className="mx-auto mb-12 max-w-2xl text-center">
            <h2 className="bg-gradient-to-b from-white to-zinc-400 bg-clip-text pb-1 text-3xl leading-tight font-semibold tracking-tight text-balance text-transparent sm:text-4xl">
              <span>Начните бесплатно, растите с потоком заявок</span>
            </h2>
            <p className="mx-auto mt-4 text-base leading-7 text-zinc-400">
              <span>
                Прозрачная лестница роста: протестируйте гипотезу на бесплатном старте и откройте безлимит заявок, свои домены или White-label по мере роста бизнеса.
              </span>
            </p>
          </Reveal>

          <SitesPlansShowcase
            theme="dark"
            lang="ru"
            showFreeCard
            onSelectFree={() => launchWithPrompt(prompt.trim() || NICHE_EXAMPLES[0].prompt)}
            onSelect={handlePricingSelect}
          />
        </section>

        <section id="faq" className="mx-auto w-full max-w-6xl scroll-mt-16 px-4 pb-20 sm:px-6 sm:pb-28">
          <Reveal className="mx-auto max-w-3xl text-center">
            <h2 className="bg-gradient-to-b from-white to-zinc-400 bg-clip-text pb-1 text-3xl leading-tight font-semibold tracking-tight text-balance text-transparent sm:text-4xl">
              <span>Частые вопросы</span>
            </h2>
          </Reveal>

          <Reveal className="mx-auto mt-12 max-w-3xl">
            <div className="grid gap-3">
              {FAQ_ITEMS.map((item, index) => {
                const isOpen = openFaq === index;
                return (
                  <div
                    key={item.q}
                    className={cn(
                      "overflow-hidden rounded-2xl border bg-white/[0.03] backdrop-blur-xl transition-colors duration-300",
                      isOpen
                        ? "border-white/25 shadow-[0_0_40px_-16px_rgba(129,140,248,0.5)]"
                        : "border-white/10 hover:border-white/20",
                    )}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaq(isOpen ? null : index)}
                      className="flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left sm:px-6 sm:py-5"
                    >
                      <span className="text-base font-semibold text-white">{item.q}</span>
                      <ChevronDown
                        className={cn(
                          "size-5 shrink-0 text-zinc-400 transition-transform duration-300",
                          isOpen && "rotate-180 text-white",
                        )}
                        strokeWidth={2}
                      />
                    </button>
                    <div
                      className={cn(
                        "grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none",
                        isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                      )}
                    >
                      <div className="overflow-hidden">
                        <p className="px-5 pb-5 text-sm leading-6 text-zinc-400 sm:px-6 sm:text-base sm:leading-7">
                          {item.a}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="border-t border-white/5 py-8 text-center text-xs text-zinc-600">
        <LegalLinks lang="ru" />
        <LandingFooterExtras lang="RU">
          <p className="mt-4">&copy; STRIKE. Все права защищены.</p>
        </LandingFooterExtras>
      </footer>
    </div>
  );
}
