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
  tagline?: Text2;
  price: number;
  popular?: boolean;
  features: Text2[];
};

export const MODULE_ORDER: ModuleId[] = ["agents", "sites", "smm", "ads", "bundle"];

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
      tagline: {
        ru: "Для запуска AI-продаж и автоматизации заявок",
        en: "For launching AI sales and lead automation",
      },
      price: 49,
      features: [
        { ru: "До 3 AI-агентов и 5 000 SC в месяц", en: "Up to 3 AI agents & 5,000 SC / month" },
        { ru: "Каналы: WhatsApp, Telegram, Instagram и Web-виджет", en: "Channels: WhatsApp, Telegram, Instagram & Web widget" },
        { ru: "Встроенная STRIKE CRM (воронки продаж, проекты и задачи)", en: "Built-in STRIKE CRM (sales pipelines, projects & tasks)" },
        { ru: "Модуль «Лидогенерация» (поиск клиентов и рассылки)", en: "Lead Generation module (lead discovery & outreach)" },
        { ru: "Автоотправка в WhatsApp и дожимы по заявкам с сайта", en: "Automated WhatsApp first-touch & follow-ups for site leads" },
        { ru: "База знаний (Web-to-Knowledge): до 10 файлов и 10 веб-страниц", en: "Knowledge base (Web-to-Knowledge): up to 10 files & 10 web pages" },
      ],
    },
    {
      id: "pro",
      name: "Pro",
      tagline: {
        ru: "Для роста продаж, голоса и глубокой автоматизации",
        en: "For scaling sales, voice AI, and deep automation",
      },
      price: 99,
      popular: true,
      features: [
        { ru: "До 10 AI-агентов и 12 000 SC в месяц", en: "Up to 10 AI agents & 12,000 SC / month" },
        { ru: "Голосовые ИИ-агенты + все текстовые каналы", en: "Voice AI agents + all text channels" },
        { ru: "Встроенная STRIKE CRM, автопередача в проекты и аналитика", en: "Built-in STRIKE CRM, auto project handoff & analytics" },
        { ru: "Модуль «Лидогенерация» и автоворонки в мессенджерах", en: "Lead Generation module & messenger sequences" },
        { ru: "Автоотправка в WhatsApp, дожимы и AI-квалификация лидов", en: "Automated WhatsApp follow-ups & AI lead qualification" },
        { ru: "Глубокая база знаний: до 100 файлов и 100 веб-страниц", en: "Deep knowledge base: up to 100 files & 100 web pages" },
      ],
    },
    {
      id: "agency",
      name: "Agency",
      tagline: {
        ru: "Для агентств, команд и ведения клиентских проектов",
        en: "For agencies, teams, and managing client workspaces",
      },
      price: 249,
      features: [
        { ru: "Безлимит AI-агентов и 35 000 SC в месяц", en: "Unlimited AI agents & 35,000 SC / month" },
        { ru: "Голосовые ИИ-агенты + все каналы и интеграции", en: "Voice AI agents + all channels & integrations" },
        { ru: "STRIKE CRM с командными доступами и аналитикой", en: "STRIKE CRM with team access & analytics" },
        { ru: "Модуль «Лидогенерация» и полная автоматизация продаж", en: "Lead Generation module & full sales automation" },
        { ru: "Максимальная база знаний: до 500 файлов и 500 веб-страниц", en: "Maximum knowledge base: up to 500 files & 500 web pages" },
        { ru: "White-label (веб-виджет без логотипа STRIKE), API и приоритетная поддержка", en: "White-label (unbranded web widget), API & priority support" },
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
  eyebrow: { ru: "Входит в подписку", en: "Included in plan" },
  title: { ru: "Сайты Starter", en: "Websites Starter" },
  detail: { ru: "до 3 сайтов, 3 домена и безлимит заявок", en: "up to 3 sites, 3 domains & unlimited leads" },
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