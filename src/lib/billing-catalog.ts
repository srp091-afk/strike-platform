/** Каталог модульных тарифов STRIKE и пакетов STRIKE Credits (SC). Единый источник для /pricing и /dashboard/billing. */

import { PAID_SITES_PLAN_IDS, SITES_PLANS } from "@/lib/billing/sites-plans";
import { TIER_LIMITS } from "@/lib/config/pricing";

export type ModuleId = "agents" | "smm" | "ads" | "sites" | "bundle";
export type Lang = "en" | "ru";
export type Text2 = Record<Lang, string>;

export type Tier = {
  /** Значение в profiles.tier_* (для bundle — не используется). */
  id: string;
  name: string;
  price: number;
  popular?: boolean;
  features: Text2[];
};

export const MODULE_ORDER: ModuleId[] = ["agents", "smm", "ads", "sites", "bundle"];

export const MODULE_LABELS: Record<ModuleId, Text2> = {
  agents: { ru: "AI-Агенты", en: "AI Agents" },
  smm: { ru: "SMM-Студия", en: "SMM Studio" },
  ads: { ru: "Ads & Креативы", en: "Ads & Creatives" },
  sites: { ru: "Сайты", en: "Websites" },
  bundle: { ru: "Бандл STRIKE Business", en: "STRIKE Business Bundle" },
};

export const MODULE_BLURBS: Record<ModuleId, Text2> = {
  agents: { ru: "Автоматизируйте диалоги и продажи с помощью AI-агентов.", en: "Automate conversations and sales with AI agents." },
  smm: { ru: "Контент-план, AI-видео и публикации для ваших проектов.", en: "Content plans, AI video and publishing for your projects." },
  ads: { ru: "Рекламные кампании и креативы, сгенерированные AI.", en: "AI-generated ad campaigns and creatives." },
  sites: { ru: "AI-квизы, лендинги, живой калькулятор и поток заявок с сайта прямо в CRM.", en: "AI quizzes, landing pages, live calculators, and leads straight into CRM." },
  bundle: { ru: "Всё включено на общем балансе STRIKE Credits.", en: "Everything included on one shared STRIKE Credits balance." },
};

const sc = (n: string): Text2 => ({ ru: `${n} SC в месяц`, en: `${n} SC / month` });

/** Сколько AI-агентов можно создать на тарифе. Agency без потолка. */
export const AGENT_LIMITS = {
  start: TIER_LIMITS.start.maxAgents,
  pro: TIER_LIMITS.pro.maxAgents,
  agency: TIER_LIMITS.agency.maxAgents,
} as const;

export const TIERS: Record<Exclude<ModuleId, "bundle">, Tier[]> = {
  agents: [
    {
      id: "start",
      name: "Start",
      price: 49,
      features: [
        { ru: "3 AI-агента", en: "3 AI agents" },
        sc("5 000"),
        { ru: "Текстовые каналы (Мессенджеры, соцсети и Web)", en: "Text channels (messengers, social networks and Web)" },
        { ru: "Базовый Web-to-Knowledge (до 10 страниц/файлов)", en: "Basic Web-to-Knowledge (up to 10 pages/files)" },
      ],
    },
    {
      id: "pro",
      name: "Pro",
      price: 99,
      popular: true,
      features: [
        { ru: "10 AI-агентов", en: "10 AI agents" },
        sc("12 000"),
        { ru: "Голосовые ИИ-агенты", en: "Voice AI agents" },
        { ru: "Глубокий Web-to-Knowledge (до 100 страниц)", en: "Deep Web-to-Knowledge (up to 100 pages)" },
      ],
    },
    {
      id: "agency",
      name: "Agency",
      price: 249,
      features: [
        { ru: "Безлимитные AI-агенты", en: "Unlimited AI agents" },
        sc("35 000"),
        { ru: "White-label (веб-виджет без логотипа)", en: "White-label (web widget without a logo)" },
        { ru: "Приоритетная поддержка и API", en: "Priority support and API" },
      ],
    },
  ],
  smm: [
    { id: "start", name: "Start", price: 19, features: [{ ru: "1 проект", en: "1 project" }, sc("1 000")] },
    {
      id: "creator",
      name: "Creator",
      price: 39,
      popular: true,
      features: [{ ru: "3 проекта", en: "3 projects" }, { ru: "AI-видео", en: "AI video" }, sc("3 000")],
    },
    { id: "agency", name: "Agency", price: 89, features: [{ ru: "10 проектов", en: "10 projects" }, sc("8 000")] },
  ],
  ads: [
    { id: "start", name: "Start", price: 29, features: [{ ru: "3 рекламных проекта", en: "3 ad projects" }, sc("1 500")] },
    {
      id: "pro",
      name: "Pro",
      price: 59,
      popular: true,
      features: [{ ru: "10 проектов", en: "10 projects" }, { ru: "Экспорт в ZIP", en: "ZIP export" }, sc("4 000")],
    },
    { id: "agency", name: "Agency", price: 149, features: [{ ru: "Безлимит проектов", en: "Unlimited projects" }, sc("12 000")] },
  ],
  sites: PAID_SITES_PLAN_IDS.map((id) => {
    const spec = SITES_PLANS[id];
    return {
      id: spec.id,
      name: spec.name,
      price: spec.monthlyPriceUsd,
      ...(spec.popular ? { popular: true } : {}),
      features: spec.features,
    };
  }),
};

export const AGENTS_INCLUDED_SITES_BONUS = {
  badge: { ru: "Включено", en: "Included" },
  title: { ru: "Сайты Starter включены", en: "Websites Starter included" },
  detail: { ru: "до 3 сайтов, безлимит заявок и 3 домена", en: "up to 3 sites, unlimited leads & 3 domains" },
} as const;

export const BUNDLE: Tier = {
  id: "bundle",
  name: "STRIKE Business",
  price: 179,
  features: [
    { ru: "AI-Агенты Pro: до 10 агентов (включая голосовых)", en: "AI Agents Pro: up to 10 agents (incl. voice)" },
    { ru: "Сайты Pro: до 10 сайтов, безлимит заявок и 10 доменов", en: "Websites Pro: up to 10 sites, unlimited leads & 10 domains" },
    { ru: "SMM Creator: 3 проекта и AI-видео", en: "SMM Creator: 3 projects & AI video" },
    { ru: "Ads Pro: до 10 рекламных проектов и экспорт в ZIP", en: "Ads Pro: up to 10 ad projects & ZIP export" },
    { ru: "15 000 SC в месяц на общий баланс", en: "15,000 SC / month on one shared balance" },
  ],
};

export const BUNDLE_SAVING: Text2 = { ru: "Экономия ~30%", en: "Save ~30%" };

export type TopUp = { credits: number; usd: number; benefit?: string };

/** Базовый курс 100 SC = $1. Скидочные пакеты начисляют больше, чем центы оплаты. */
export const TOP_UPS: TopUp[] = [
  { credits: 1000, usd: 10, benefit: "100 SC = $1" },
  { credits: 5000, usd: 45, benefit: "−10%" },
  { credits: 15000, usd: 120, benefit: "−20%" },
];

/** Сколько SC начислить за оплаченный Flex-заказ. Сумма в центах. */
export function creditsForTopUpCents(totalCents: number): number {
  const cents = Math.round(totalCents);
  const pack = TOP_UPS.find((item) => Math.round(item.usd * 100) === cents);
  return pack ? pack.credits : cents;
}

export function formatSc(value: number): string {
  return value.toLocaleString("ru-RU").replace(/\u00a0/g, " ");
}

/** Ключ тарифа для чекаута и env-переменной (agents_pro, smm_creator, bundle). */
export function planKey(module: ModuleId, tierId: string): string {
  return module === "bundle" ? "bundle" : `${module}_${tierId}`;
}

export function tierLabel(tier: string): string {
  if (tier === "trial") return "Trial";
  return tier.charAt(0).toUpperCase() + tier.slice(1);
}