/** Unified, browser-safe niche pipeline templates for STRIKE CRM (sales & projects). */

import { normalizeStageHexColor } from "@/lib/crm/color";
import type { CrmPipelineKind, CrmStageType } from "@/lib/crm/types";

export type PipelineTemplateLocale = "ru" | "en" | "sk";

export type PipelineTemplateKey =
  | "sales_general"
  | "sales_construction"
  | "sales_b2b"
  | "sales_clinic"
  | "sales_agency"
  | "sales_manufacturing"
  | "projects_construction"
  | "projects_manufacturing"
  | "projects_agency"
  | "projects_clinic"
  | "projects_b2b"
  | "projects_general";

type LocalizedText = Record<PipelineTemplateLocale, string>;

type TemplateStageDef = {
  color: string;
  stageType: CrmStageType;
  name: LocalizedText;
};

export type PipelineTemplateDefinition = {
  key: PipelineTemplateKey;
  kind: CrmPipelineKind;
  name: LocalizedText;
  description: LocalizedText;
  stages: TemplateStageDef[];
  lostReasons: Record<PipelineTemplateLocale, string[]>;
  defaultChecklist?: Record<PipelineTemplateLocale, string[]>;
};

export type ResolvedPipelineTemplateStage = {
  name: string;
  color: string;
  stageType: CrmStageType;
};

export type ResolvedPipelineTemplate = {
  key: PipelineTemplateKey;
  kind: CrmPipelineKind;
  name: string;
  description: string;
  stages: ResolvedPipelineTemplateStage[];
  lostReasons: string[];
  defaultChecklist: string[];
};

export type IncomingPipelineStageInput = {
  name: string;
  color?: string | null;
  stageType?: CrmStageType | string | null;
  stage_type?: CrmStageType | string | null;
  is_won?: boolean;
  is_lost?: boolean;
  position?: number;
};

export const PIPELINE_TEMPLATES: ReadonlyArray<PipelineTemplateDefinition> = [
  // -------------------------------------------------------------------------
  // SALES (6 templates)
  // -------------------------------------------------------------------------
  {
    key: "sales_general",
    kind: "sales",
    name: {
      ru: "Универсальные продажи (Базовый)",
      en: "General Sales (Default)",
      sk: "Univerzálny predaj (Základný)",
    },
    description: {
      ru: "Классическая воронка от новой заявки до успешной сделки.",
      en: "Classic pipeline from new lead to closed-won deal.",
      sk: "Klasická pipeline od nového dopytu po úspešný obchod.",
    },
    lostReasons: {
      ru: ["Дорого", "Выбрали конкурента", "Не отвечает", "Нецелевой лид", "Отложили покупку"],
      en: ["Too expensive", "Chose competitor", "No response", "Unqualified lead", "Postponed"],
      sk: ["Príliš drahé", "Vybrali konkurenciu", "Neodpovedá", "Necielený dopyt", "Odložené"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Новая", en: "New", sk: "Nová" } },
      { color: "#D97706", stageType: "active", name: { ru: "В работе", en: "In Progress", sk: "V práci" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "Квалифицирован", en: "Qualified", sk: "Kvalifikovaný" } },
      { color: "#0891B2", stageType: "active", name: { ru: "Предложение / КП", en: "Proposal Sent", sk: "Ponuka odoslaná" } },
      { color: "#16A34A", stageType: "won", name: { ru: "Сделка (Успешно)", en: "Won", sk: "Úspešné" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Отказ", en: "Lost", sk: "Zamietnuté" } },
    ],
  },
  {
    key: "sales_construction",
    kind: "sales",
    name: {
      ru: "Строительство и ремонт",
      en: "Construction & Renovation",
      sk: "Stavba a rekonštrukcia",
    },
    description: {
      ru: "Консультация, выезд на замер, смета и заключение договора.",
      en: "Consultation, site visit, estimate, and contract deposit.",
      sk: "Konzultácia, obhliadka a zameranie, rozpočet a záloha.",
    },
    lostReasons: {
      ru: ["Дорого", "Выбрали другую бригаду", "Отложили ремонт", "Не отвечает", "Нецелевой объект"],
      en: ["Budget mismatch", "Chose another contractor", "Renovation postponed", "No response", "Out of scope"],
      sk: ["Rozpočet nesedí", "Vybrali inú firmu", "Odložená rekonštrukcia", "Neodpovedá", "Mimo rozsahu"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Новая заявка", en: "New Inquiry", sk: "Nový dopyt" } },
      { color: "#0891B2", stageType: "active", name: { ru: "Консультация", en: "Consultation", sk: "Konzultácia" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "Выезд и замер", en: "Site Visit & Survey", sk: "Obhliadka a zameranie" } },
      { color: "#D97706", stageType: "active", name: { ru: "Смета и КП", en: "Estimate & Quote", sk: "Rozpočet a ponuka" } },
      { color: "#16A34A", stageType: "won", name: { ru: "Договор и аванс", en: "Contract & Deposit", sk: "Zmluva a záloha" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Отказ", en: "Lost", sk: "Zamietnuté" } },
    ],
  },
  {
    key: "sales_b2b",
    kind: "sales",
    name: {
      ru: "B2B и оптовые продажи",
      en: "B2B & Wholesale",
      sk: "B2B a veľkoobchod",
    },
    description: {
      ru: "Квалификация, демо, коммерческое предложение и согласование договора.",
      en: "Qualification, demo, quote, contract review, and payment.",
      sk: "Kvalifikácia, demo, cenová ponuka, schválenie zmluvy a platba.",
    },
    lostReasons: {
      ru: ["Нет бюджета", "Выбрали конкурента", "Нет ЛПР", "Отложили проект", "Не отвечает"],
      en: ["No budget", "Chose competitor", "No decision maker", "Postponed", "No response"],
      sk: ["Bez rozpočtu", "Vybrali konkurenciu", "Chýba decision maker", "Odložené", "Neodpovedá"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Входящий лид", en: "Inbound Lead", sk: "Prichádzajúci lead" } },
      { color: "#6366F1", stageType: "active", name: { ru: "Квалификация", en: "Qualification", sk: "Kvalifikácia" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "Демо / Встреча", en: "Demo / Meeting", sk: "Demo / Stretnutie" } },
      { color: "#0891B2", stageType: "active", name: { ru: "Коммерческое предложение", en: "Proposal", sk: "Cenová ponuka" } },
      { color: "#D97706", stageType: "active", name: { ru: "Согласование договора", en: "Contract Review", sk: "Schválenie zmluvy" } },
      { color: "#16A34A", stageType: "won", name: { ru: "Оплачено", en: "Paid", sk: "Zaplatené" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Отказ", en: "Lost", sk: "Zamietnuté" } },
    ],
  },
  {
    key: "sales_clinic",
    kind: "sales",
    name: {
      ru: "Клиники и бьюти",
      en: "Clinics & Beauty",
      sk: "Kliniky a krása",
    },
    description: {
      ru: "От обращения и записи до визита и оплаты плана лечения.",
      en: "From inquiry and booking to visit and treatment plan payment.",
      sk: "Od dopytu a rezervácie po návštevu a úhradu plánu.",
    },
    lostReasons: {
      ru: ["Не пришёл", "Дорого", "Выбрал другую клинику", "Перенёс на потом", "Не отвечает"],
      en: ["No-show", "Price too high", "Chose another clinic", "Postponed", "No response"],
      sk: ["Neprišiel", "Príliš drahé", "Vybral inú kliniku", "Odložené", "Neodpovedá"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Новое обращение", en: "New Inquiry", sk: "Nový dopyt" } },
      { color: "#0891B2", stageType: "active", name: { ru: "Консультация", en: "Consultation", sk: "Konzultácia" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "Записан на приём", en: "Booked", sk: "Objednaný" } },
      { color: "#D97706", stageType: "active", name: { ru: "Визит состоялся", en: "Visited", sk: "Návšteva prebehla" } },
      { color: "#16A34A", stageType: "won", name: { ru: "План лечения / Оплата", en: "Treatment / Paid", sk: "Plán / Zaplatené" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Отказ / Не пришёл", en: "Lost / No-show", sk: "Zrušené / Neprišiel" } },
    ],
  },
  {
    key: "sales_agency",
    kind: "sales",
    name: {
      ru: "Услуги, агентства и дизайн",
      en: "Services, Agency & Design",
      sk: "Služby, agentúry a dizajn",
    },
    description: {
      ru: "Бриф, созвон, расчёт стоимости, переговоры и подписание договора.",
      en: "Brief, discovery call, quote, negotiation, and signed contract.",
      sk: "Brief, call, nacenenie, rokovanie a podpis zmluvy.",
    },
    lostReasons: {
      ru: ["Дорого", "Не совпали сроки", "Выбрали другое агентство", "Поставили на паузу", "Не отвечает"],
      en: ["Too expensive", "Timeline mismatch", "Chose another agency", "On hold", "No response"],
      sk: ["Príliš drahé", "Termíny nesedia", "Vybrali inú agentúru", "Pozastavené", "Neodpovedá"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Новый запрос", en: "New Request", sk: "Nová požiadavka" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "Бриф и созвон", en: "Brief & Call", sk: "Brief a hovor" } },
      { color: "#0891B2", stageType: "active", name: { ru: "Расчёт и КП", en: "Quote & Proposal", sk: "Kalkulácia a ponuka" } },
      { color: "#D97706", stageType: "active", name: { ru: "Переговоры", en: "Negotiation", sk: "Rokovanie" } },
      { color: "#16A34A", stageType: "won", name: { ru: "Подписан договор", en: "Contract Signed", sk: "Zmluva podpísaná" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Отказ", en: "Lost", sk: "Zamietnuté" } },
    ],
  },
  {
    key: "sales_manufacturing",
    kind: "sales",
    name: {
      ru: "Производство и мебель на заказ",
      en: "Custom Manufacturing & Furniture",
      sk: "Výroba a nábytok na mieru",
    },
    description: {
      ru: "ТЗ и замеры, расчёт, согласование образцов и предоплата.",
      en: "Specs, measurements, costing, sample approval, and deposit.",
      sk: "Zadanie, zameranie, nacenenie, schválenie vzoriek a záloha.",
    },
    lostReasons: {
      ru: ["Дорого", "Долгий срок изготовления", "Выбрали конкурента", "Нет нужного материала", "Не отвечает"],
      en: ["Price too high", "Lead time too long", "Chose competitor", "Material unavailable", "No response"],
      sk: ["Príliš drahé", "Dlhá dodacia doba", "Vybrali konkurenciu", "Materiál nedostupný", "Neodpovedá"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Заявка", en: "Inquiry", sk: "Dopyt" } },
      { color: "#0891B2", stageType: "active", name: { ru: "ТЗ и замеры", en: "Specs & Survey", sk: "Zadanie a zameranie" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "Расчёт стоимости", en: "Cost Estimate", sk: "Kalkulácia ceny" } },
      { color: "#D97706", stageType: "active", name: { ru: "Согласование образцов", en: "Sample Approval", sk: "Schválenie vzoriek" } },
      { color: "#16A34A", stageType: "won", name: { ru: "Предоплата получена", en: "Deposit Received", sk: "Záloha prijatá" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Отказ", en: "Lost", sk: "Zamietnuté" } },
    ],
  },

  // -------------------------------------------------------------------------
  // PROJECTS / REALIZATION (6 templates)
  // -------------------------------------------------------------------------
  {
    key: "projects_construction",
    kind: "projects",
    name: {
      ru: "Строительство и ремонт",
      en: "Construction & Renovation",
      sk: "Stavba a rekonštrukcia",
    },
    description: {
      ru: "От замера и закупки материалов до сдачи объекта и финального расчёта.",
      en: "From site survey and materials to handover and final settlement.",
      sk: "Od zamerania a nákupu materiálu po odovzdanie a vyúčtovanie.",
    },
    lostReasons: {
      ru: ["Отмена клиентом", "Отказ после замера", "Изменение бюджета", "Другое"],
      en: ["Cancelled by client", "Declined after survey", "Budget change", "Other"],
      sk: ["Zrušené klientom", "Odmietnuté po zameraní", "Zmena rozpočtu", "Iné"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Подготовка и замер", en: "Prep & Measurement", sk: "Príprava a zameranie" } },
      { color: "#D97706", stageType: "active", name: { ru: "Закупка материалов", en: "Materials Procurement", sk: "Nákup materiálu" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "Выполнение работ", en: "Execution", sk: "Realizácia prác" } },
      { color: "#0891B2", stageType: "active", name: { ru: "Приёмка / Сдача", en: "Inspection & Handover", sk: "Prebierka / Odovzdanie" } },
      { color: "#0D9488", stageType: "active", name: { ru: "Финальный расчёт", en: "Final Settlement", sk: "Konečné vyúčtovanie" } },
      { color: "#16A34A", stageType: "won", name: { ru: "Завершён", en: "Completed", sk: "Dokončené" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Отменён", en: "Cancelled", sk: "Zrušené" } },
    ],
    defaultChecklist: {
      ru: [
        "Замер выполнен",
        "Смета и договор подписаны",
        "Аванс получен",
        "Материалы заказаны",
        "Акт сдачи подписан",
        "Финальный расчёт закрыт",
      ],
      en: [
        "Site measurement completed",
        "Estimate and contract signed",
        "Deposit received",
        "Materials ordered",
        "Handover act signed",
        "Final payment settled",
      ],
      sk: [
        "Zameranie vykonané",
        "Rozpočet a zmluva podpísané",
        "Záloha prijatá",
        "Materiál objednaný",
        "Preberací protokol podpísaný",
        "Konečné vyúčtovanie uzavreté",
      ],
    },
  },
  {
    key: "projects_manufacturing",
    kind: "projects",
    name: {
      ru: "Производство и монтаж",
      en: "Production & Installation",
      sk: "Výroba a montáž",
    },
    description: {
      ru: "Техзадание, закупка сырья, производство, ОТК, доставка и монтаж.",
      en: "Specs, materials, production, QC, delivery, and installation.",
      sk: "Zadanie, nákup surovín, výroba, kontrola kvality a montáž.",
    },
    lostReasons: {
      ru: ["Отмена заказа", "Нет сырья", "Нарушение сроков", "Другое"],
      en: ["Order cancelled", "Materials unavailable", "Deadline issue", "Other"],
      sk: ["Zrušená objednávka", "Nedostatok materiálu", "Termínový problém", "Iné"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Техзадание", en: "Specifications", sk: "Technické zadanie" } },
      { color: "#D97706", stageType: "active", name: { ru: "Закупка сырья", en: "Raw Materials", sk: "Nákup surovín" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "В производстве", en: "In Production", sk: "Vo výrobe" } },
      { color: "#0891B2", stageType: "active", name: { ru: "Контроль качества", en: "Quality Control", sk: "Kontrola kvality" } },
      { color: "#0D9488", stageType: "active", name: { ru: "Доставка и монтаж", en: "Delivery & Install", sk: "Dodanie a montáž" } },
      { color: "#16A34A", stageType: "won", name: { ru: "Сдан клиенту", en: "Delivered", sk: "Odovzdané klientovi" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Отменён", en: "Cancelled", sk: "Zrušené" } },
    ],
    defaultChecklist: {
      ru: [
        "ТЗ и чертежи подтверждены",
        "Предоплата внесена",
        "Сырьё и комплектующие закуплены",
        "Изделие прошло контроль качества",
        "Доставка и монтаж выполнены",
        "Окончательный расчёт получен",
      ],
      en: [
        "Specifications confirmed",
        "Deposit received",
        "Materials procured",
        "Quality control passed",
        "Delivery and install completed",
        "Final payment received",
      ],
      sk: [
        "Zadanie a výkresy potvrdené",
        "Záloha prijatá",
        "Suroviny nakúpené",
        "Kontrola kvality prebehla",
        "Dodanie a montáž dokončené",
        "Konečná platba prijatá",
      ],
    },
  },
  {
    key: "projects_agency",
    kind: "projects",
    name: {
      ru: "Дизайн, IT и агентства",
      en: "Design, IT & Agencies",
      sk: "Dizajn, IT a agentúry",
    },
    description: {
      ru: "Онбординг, прототип, разработка, ревью и запуск проекта.",
      en: "Onboarding, prototype, build, revisions, and launch handover.",
      sk: "Onboarding, prototyp, vývoj, úpravy a spustenie projektu.",
    },
    lostReasons: {
      ru: ["Отмена клиентом", "Пауза на стороне клиента", "Изменение ТЗ", "Другое"],
      en: ["Cancelled by client", "Client on hold", "Scope change", "Other"],
      sk: ["Zrušené klientom", "Pozastavené klientom", "Zmena zadania", "Iné"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Онбординг и бриф", en: "Onboarding & Brief", sk: "Onboarding a brief" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "Концепция / Прототип", en: "Concept / Prototype", sk: "Koncept / Prototyp" } },
      { color: "#0891B2", stageType: "active", name: { ru: "Разработка / Дизайн", en: "Design / Dev", sk: "Dizajn / Vývoj" } },
      { color: "#D97706", stageType: "active", name: { ru: "Правки и ревью", en: "Review & Revisions", sk: "Úpravy a revízia" } },
      { color: "#0D9488", stageType: "active", name: { ru: "Запуск / Передача", en: "Launch & Handover", sk: "Spustenie / Odovzdanie" } },
      { color: "#16A34A", stageType: "won", name: { ru: "Проект сдан", en: "Delivered", sk: "Projekt odovzdaný" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Отменён", en: "Cancelled", sk: "Zrušené" } },
    ],
    defaultChecklist: {
      ru: [
        "Бриф и доступы получены",
        "Предоплата получена",
        "Концепция согласована",
        "Правки внесены и приняты",
        "Финальные файлы / релиз переданы",
        "Окончательная оплата получена",
      ],
      en: [
        "Brief and access received",
        "Prepayment received",
        "Concept approved",
        "Revisions completed",
        "Final assets / release delivered",
        "Final payment received",
      ],
      sk: [
        "Brief a prístupy prijaté",
        "Záloha prijatá",
        "Koncept schválený",
        "Úpravy zapracované",
        "Finálne podklady odovzdané",
        "Konečná platba prijatá",
      ],
    },
  },
  {
    key: "projects_clinic",
    kind: "projects",
    name: {
      ru: "Клиники и курс процедур",
      en: "Clinics & Treatment Courses",
      sk: "Kliniky a liečebné kúry",
    },
    description: {
      ru: "Первичный осмотр, диагностика, курс лечения и контрольный визит.",
      en: "Initial exam, diagnostics, ongoing treatment, and follow-up visit.",
      sk: "Vstupné vyšetrenie, diagnostika, liečba a kontrolná návšteva.",
    },
    lostReasons: {
      ru: ["Пациент прервал курс", "Медицинские противопоказания", "Переезд", "Другое"],
      en: ["Patient stopped course", "Contraindications", "Relocated", "Other"],
      sk: ["Pacient prerušil kúru", "Kontraindikácie", "Presťahovanie", "Iné"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Первичный осмотр", en: "Initial Exam", sk: "Vstupné vyšetrenie" } },
      { color: "#0891B2", stageType: "active", name: { ru: "Диагностика", en: "Diagnostics", sk: "Diagnostika" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "В процессе лечения", en: "In Treatment", sk: "Prebieha liečba" } },
      { color: "#D97706", stageType: "active", name: { ru: "Контрольный визит", en: "Follow-up Visit", sk: "Kontrolná návšteva" } },
      { color: "#16A34A", stageType: "won", name: { ru: "Курс завершён", en: "Course Completed", sk: "Kúra dokončená" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Прервано", en: "Interrupted", sk: "Prerušené" } },
    ],
  },
  {
    key: "projects_b2b",
    kind: "projects",
    name: {
      ru: "B2B внедрение и поставки",
      en: "B2B Onboarding & Supply",
      sk: "B2B nasadenie a dodávky",
    },
    description: {
      ru: "Документация, комплектация, отгрузка/внедрение, обучение и акт.",
      en: "Documentation, setup, rollout, client training, and sign-off.",
      sk: "Dokumentácia, príprava, nasadenie, školenie a protokol.",
    },
    lostReasons: {
      ru: ["Отмена контракта", "Задержка на стороне клиента", "Изменение требований", "Другое"],
      en: ["Contract cancelled", "Client-side delay", "Requirements changed", "Other"],
      sk: ["Zmluva zrušená", "Zdržanie u klienta", "Zmena požiadaviek", "Iné"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Старт и документация", en: "Kickoff & Docs", sk: "Štart a dokumentácia" } },
      { color: "#D97706", stageType: "active", name: { ru: "Комплектация / Настройка", en: "Prep & Setup", sk: "Príprava / Nastavenie" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "Отгрузка / Внедрение", en: "Rollout / Shipping", sk: "Nasadenie / Expedícia" } },
      { color: "#0891B2", stageType: "active", name: { ru: "Обучение и приёмка", en: "Training & Acceptance", sk: "Školenie a prebierka" } },
      { color: "#16A34A", stageType: "won", name: { ru: "Акт подписан", en: "Signed Off", sk: "Protokol podpísaný" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Отменён", en: "Cancelled", sk: "Zrušené" } },
    ],
  },
  {
    key: "projects_general",
    kind: "projects",
    name: {
      ru: "Универсальный проект (Базовый)",
      en: "General Project (Default)",
      sk: "Univerzálny projekt (Základný)",
    },
    description: {
      ru: "Универсальные этапы ведения любого клиентского проекта.",
      en: "Simple, universal workflow for delivering any client project.",
      sk: "Jednoduchý univerzálny postup pre realizáciu projektov.",
    },
    lostReasons: {
      ru: ["Отмена клиентом", "Пауза на стороне клиента", "Изменение бюджета", "Другое"],
      en: ["Cancelled by client", "Client on hold", "Budget change", "Other"],
      sk: ["Zrušené klientom", "Pozastavené klientom", "Zmena rozpočtu", "Iné"],
    },
    stages: [
      { color: "#2563EB", stageType: "active", name: { ru: "Запуск", en: "Kickoff", sk: "Štart" } },
      { color: "#7C3AED", stageType: "active", name: { ru: "В работе", en: "In Progress", sk: "V práci" } },
      { color: "#D97706", stageType: "active", name: { ru: "На проверке", en: "In Review", sk: "Na kontrole" } },
      { color: "#0891B2", stageType: "active", name: { ru: "Сдача клиенту", en: "Handover", sk: "Odovzdanie klientovi" } },
      { color: "#16A34A", stageType: "won", name: { ru: "Завершён", en: "Completed", sk: "Dokončené" } },
      { color: "#E11D48", stageType: "lost", name: { ru: "Отменён", en: "Cancelled", sk: "Zrušené" } },
    ],
  },
];

function resolveLocale(locale: string | undefined): PipelineTemplateLocale {
  if (locale === "en" || locale === "sk") return locale;
  return "ru";
}

function materializeTemplate(
  def: PipelineTemplateDefinition,
  locale?: string,
): ResolvedPipelineTemplate {
  const loc = resolveLocale(locale);
  return {
    key: def.key,
    kind: def.kind,
    name: def.name[loc],
    description: def.description[loc],
    stages: def.stages.map((s) => ({
      name: s.name[loc],
      color: s.color,
      stageType: s.stageType,
    })),
    lostReasons: [...def.lostReasons[loc]],
    defaultChecklist: def.defaultChecklist ? [...def.defaultChecklist[loc]] : [],
  };
}

export function listPipelineTemplatesByKind(
  kind: CrmPipelineKind,
  locale?: string,
): ResolvedPipelineTemplate[] {
  return PIPELINE_TEMPLATES.filter((t) => t.kind === kind).map((t) =>
    materializeTemplate(t, locale),
  );
}

export function getPipelineTemplateByKey(
  key: string | null | undefined,
  locale?: string,
): ResolvedPipelineTemplate | null {
  if (!key) return null;
  const found = PIPELINE_TEMPLATES.find((t) => t.key === key);
  return found ? materializeTemplate(found, locale) : null;
}

export function getDefaultPipelineTemplateKey(kind: CrmPipelineKind): PipelineTemplateKey {
  return kind === "projects" ? "projects_general" : "sales_general";
}

export function getDefaultStagesForPipelineKind(
  kind: CrmPipelineKind,
  locale?: string,
): ResolvedPipelineTemplateStage[] {
  const tpl = getPipelineTemplateByKey(getDefaultPipelineTemplateKey(kind), locale);
  if (tpl) return tpl.stages;
  return materializeTemplate(PIPELINE_TEMPLATES[0]!, locale).stages;
}

function resolveIncomingStageType(input: IncomingPipelineStageInput): CrmStageType {
  if (input.is_won === true) return "won";
  if (input.is_lost === true) return "lost";
  const raw = input.stageType ?? input.stage_type;
  if (raw === "won" || raw === "lost" || raw === "active") return raw;
  return "active";
}

export function resolveIncomingPipelineStages(input: {
  kind: CrmPipelineKind;
  stages?: ReadonlyArray<IncomingPipelineStageInput>;
  templateKey?: string | null;
  locale?: string;
}): Array<{ name: string; color: string; stage_type: CrmStageType; position: number }> {
  const loc = resolveLocale(input.locale);

  if (Array.isArray(input.stages) && input.stages.length > 0) {
    const ordered = [...input.stages].sort((a, b) => {
      const pa = typeof a.position === "number" && Number.isFinite(a.position) ? a.position : 0;
      const pb = typeof b.position === "number" && Number.isFinite(b.position) ? b.position : 0;
      return pa - pb;
    });

    return ordered.slice(0, 25).map((stage, idx) => ({
      name:
        (typeof stage.name === "string" ? stage.name.trim().slice(0, 80) : "") ||
        `${loc === "en" ? "Stage" : loc === "sk" ? "Fáza" : "Этап"} ${idx + 1}`,
      color: normalizeStageHexColor(stage.color) ?? "#2563EB",
      stage_type: resolveIncomingStageType(stage),
      position: idx,
    }));
  }

  const fromTemplate = input.templateKey ? getPipelineTemplateByKey(input.templateKey, loc) : null;
  const sourceStages =
    fromTemplate && fromTemplate.kind === input.kind
      ? fromTemplate.stages
      : getDefaultStagesForPipelineKind(input.kind, loc);

  return sourceStages.map((stage, idx) => ({
    name: stage.name,
    color: normalizeStageHexColor(stage.color) ?? "#2563EB",
    stage_type: stage.stageType,
    position: idx,
  }));
}

/**
 * Maps a template's stages onto existing pipeline stage IDs by `stageType` + index,
 * preserving IDs so existing deals keep valid references whenever possible.
 */
export function applyTemplateStagesPreservingIds(
  templateStages: ReadonlyArray<ResolvedPipelineTemplateStage>,
  existingStages: ReadonlyArray<{ id?: string; stageType: CrmStageType }>,
): Array<{
  key: string;
  id?: string;
  name: string;
  color: string;
  stageType: CrmStageType;
}> {
  const buckets: Record<CrmStageType, Array<string>> = {
    active: [],
    won: [],
    lost: [],
  };
  for (const st of existingStages) {
    if (st.id) buckets[st.stageType].push(st.id);
  }
  const usedIndex: Record<CrmStageType, number> = {
    active: 0,
    won: 0,
    lost: 0,
  };
  const now = Date.now();
  return templateStages.map((stage, idx) => {
    const bucket = buckets[stage.stageType];
    const reusedId = bucket[usedIndex[stage.stageType]];
    usedIndex[stage.stageType] += 1;
    return {
      key: reusedId ?? `tpl-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      ...(reusedId ? { id: reusedId } : {}),
      name: stage.name,
      color: stage.color,
      stageType: stage.stageType,
    };
  });
}
