import { isSiteLanguage, type SiteLanguage } from "@/lib/sites/i18n";

export const MAX_CONTACT_BENEFITS = 5;
export const MAX_CONTACT_BENEFIT_LENGTH = 160;
export const MAX_CONTACT_BENEFITS_TITLE_LENGTH = 140;

export type ContactBenefitsStyle = "list" | "card";
export type ContactBenefitsTemplateId = "estimate" | "discount" | "audit";

export type ContactBenefitsPreset = {
  title: string;
  items: readonly [string, string, string];
};

export const CONTACT_BENEFITS_TEMPLATE_OPTIONS: readonly {
  id: ContactBenefitsTemplateId;
  label: string;
}[] = [
  { id: "estimate", label: "Смета и расчёт" },
  { id: "discount", label: "Расчёт + Скидка" },
  { id: "audit", label: "Разбор и план" },
];

export function resolveContactBenefitsLanguage(language?: unknown): SiteLanguage {
  if (typeof language !== "string") return "en";
  const normalized = language.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  return isSiteLanguage(normalized) ? normalized : "en";
}

export const CONTACT_BENEFITS_TEMPLATES: Record<
  SiteLanguage,
  Record<ContactBenefitsTemplateId, ContactBenefitsPreset>
> = {
  ru: {
    estimate: {
      title: "Оставьте контактные данные и получите:",
      items: [
        "Консультация профильного эксперта",
        "Смета в **3 вариантах** под ваш бюджет",
        "Реальные сроки и план работ",
      ],
    },
    discount: {
      title: "Оставьте контактные данные и получите:",
      items: [
        "Персональный расчёт стоимости",
        "Подбор оптимального решения",
        "Скидка **10%** на заказ",
      ],
    },
    audit: {
      title: "Оставьте контактные данные и получите:",
      items: [
        "Экспертный разбор вашей задачи",
        "**3 варианта** решения с расчётом",
        "Пошаговый план действий",
      ],
    },
  },
  en: {
    estimate: {
      title: "Leave your contact details to receive:",
      items: [
        "Consultation with a dedicated specialist",
        "Estimate in **3 options** tailored to your budget",
        "Realistic timeline and work plan",
      ],
    },
    discount: {
      title: "Leave your contact details to receive:",
      items: [
        "Personalized cost estimate",
        "Tailored recommendation for your needs",
        "**10% off** your order",
      ],
    },
    audit: {
      title: "Leave your contact details to receive:",
      items: [
        "Expert review of your project",
        "**3 solution options** with cost breakdown",
        "Step-by-step action plan",
      ],
    },
  },
  ka: {
    estimate: {
      title: "დატოვეთ საკონტაქტო მონაცემები და მიიღეთ:",
      items: [
        "პროფილური ექსპერტის კონსულტაცია",
        "ხარჯთაღრიცხვა **3 ვარიანტში** თქვენი ბიუჯეტის მიხედვით",
        "რეალური ვადები და სამუშაო გეგმა",
      ],
    },
    discount: {
      title: "დატოვეთ საკონტაქტო მონაცემები და მიიღეთ:",
      items: [
        "ღირებულების პერსონალური გათვლა",
        "ოპტიმალური გადაწყვეტის შერჩევა",
        "**10%-იანი ფასდაკლება** შეკვეთაზე",
      ],
    },
    audit: {
      title: "დატოვეთ საკონტაქტო მონაცემები და მიიღეთ:",
      items: [
        "თქვენი ამოცანის ექსპერტული გარჩევა",
        "გადაწყვეტის **3 ვარიანტი** გათვლით",
        "ნაბიჯ-ნაბიჯ სამოქმედო გეგმა",
      ],
    },
  },
  uk: {
    estimate: {
      title: "Залиште контактні дані та отримайте:",
      items: [
        "Консультацію профільного експерта",
        "Кошторис у **3 варіантах** під ваш бюджет",
        "Реальні терміни та план робіт",
      ],
    },
    discount: {
      title: "Залиште контактні дані та отримайте:",
      items: [
        "Персональний розрахунок вартості",
        "Підбір оптимального рішення",
        "Знижку **10%** на замовлення",
      ],
    },
    audit: {
      title: "Залиште контактні дані та отримайте:",
      items: [
        "Експертний розбір вашої задачі",
        "**3 варіанти** рішення з розрахунком",
        "Покроковий план дій",
      ],
    },
  },
  de: {
    estimate: {
      title: "Hinterlassen Sie Ihre Kontaktdaten und erhalten Sie:",
      items: [
        "Beratung durch einen Fachexperten",
        "Kostenvoranschlag in **3 Varianten** für Ihr Budget",
        "Realistische Zeitplanung und Ablaufplan",
      ],
    },
    discount: {
      title: "Hinterlassen Sie Ihre Kontaktdaten und erhalten Sie:",
      items: [
        "Persönliche Preisberechnung",
        "Auswahl der optimalen Lösung",
        "**10 % Rabatt** auf Ihren Auftrag",
      ],
    },
    audit: {
      title: "Hinterlassen Sie Ihre Kontaktdaten und erhalten Sie:",
      items: [
        "Fachliche Analyse Ihres Anliegens",
        "**3 Lösungsoptionen** mit Kalkulation",
        "Schritt-für-Schritt-Aktionsplan",
      ],
    },
  },
  es: {
    estimate: {
      title: "Deja tus datos de contacto y recibe:",
      items: [
        "Asesoría con un especialista del sector",
        "Presupuesto en **3 opciones** adaptado a tu presupuesto",
        "Plazos reales y plan de trabajo",
      ],
    },
    discount: {
      title: "Deja tus datos de contacto y recibe:",
      items: [
        "Cálculo personalizado de costes",
        "Selección de la solución óptima",
        "**10 % de descuento** en tu pedido",
      ],
    },
    audit: {
      title: "Deja tus datos de contacto y recibe:",
      items: [
        "Análisis experto de tu proyecto",
        "**3 opciones** de solución con cálculo",
        "Plan de acción paso a paso",
      ],
    },
  },
  fr: {
    estimate: {
      title: "Laissez vos coordonnées pour recevoir :",
      items: [
        "Un conseil d'un expert métier",
        "Un devis en **3 options** adapté à votre budget",
        "Des délais réalistes et un plan de réalisation",
      ],
    },
    discount: {
      title: "Laissez vos coordonnées pour recevoir :",
      items: [
        "Une estimation personnalisée du coût",
        "La sélection de la solution optimale",
        "**10 % de réduction** sur votre commande",
      ],
    },
    audit: {
      title: "Laissez vos coordonnées pour recevoir :",
      items: [
        "Une analyse experte de votre projet",
        "**3 options** de solution chiffrées",
        "Un plan d'action étape par étape",
      ],
    },
  },
  tr: {
    estimate: {
      title: "İletişim bilgilerinizi bırakın ve şunları alın:",
      items: [
        "Alanında uzman danışmanlık",
        "Bütçenize uygun **3 farklı seçenekli** teklif",
        "Gerçekçi teslim süreleri ve iş planı",
      ],
    },
    discount: {
      title: "İletişim bilgilerinizi bırakın ve şunları alın:",
      items: [
        "Size özel maliyet hesaplaması",
        "En uygun çözümün belirlenmesi",
        "Siparişinizde **%10 indirim**",
      ],
    },
    audit: {
      title: "İletişim bilgilerinizi bırakın ve şunları alın:",
      items: [
        "İhtiyacınızın uzman analizi",
        "Fiyatlandırmalı **3 çözüm seçeneği**",
        "Adım adım uygulama planı",
      ],
    },
  },
  pl: {
    estimate: {
      title: "Zostaw dane kontaktowe, a otrzymasz:",
      items: [
        "Konsultację ze specjalistą z branży",
        "Wycenę w **3 wariantach** dopasowaną do budżetu",
        "Realne terminy i harmonogram prac",
      ],
    },
    discount: {
      title: "Zostaw dane kontaktowe, a otrzymasz:",
      items: [
        "Indywidualną kalkulację kosztów",
        "Dobór optymalnego rozwiązania",
        "**10% rabatu** na zamówienie",
      ],
    },
    audit: {
      title: "Zostaw dane kontaktowe, a otrzymasz:",
      items: [
        "Ekspercką analizę Twojego zadania",
        "**3 warianty** rozwiązania z wyceną",
        "Plan działania krok po kroku",
      ],
    },
  },
  it: {
    estimate: {
      title: "Lascia i tuoi recapiti per ricevere:",
      items: [
        "Consulenza di uno specialista del settore",
        "Preventivo in **3 opzioni** su misura per il tuo budget",
        "Tempistiche reali e piano di lavoro",
      ],
    },
    discount: {
      title: "Lascia i tuoi recapiti per ricevere:",
      items: [
        "Calcolo personalizzato dei costi",
        "Scelta della soluzione ottimale",
        "**10% di sconto** sul tuo ordine",
      ],
    },
    audit: {
      title: "Lascia i tuoi recapiti per ricevere:",
      items: [
        "Analisi esperta del tuo progetto",
        "**3 opzioni** di soluzione con preventivo",
        "Piano d'azione passo dopo passo",
      ],
    },
  },
  sk: {
    estimate: {
      title: "Zanechajte kontaktné údaje a získate:",
      items: [
        "Konzultáciu s odborníkom na danú oblasť",
        "Cenovú ponuku v **3 variantoch** podľa vášho rozpočtu",
        "Reálne termíny a harmonogram prác",
      ],
    },
    discount: {
      title: "Zanechajte kontaktné údaje a získate:",
      items: [
        "Osobnú kalkuláciu ceny",
        "Výber najvhodnejšieho riešenia",
        "Zľavu **10 %** na objednávku",
      ],
    },
    audit: {
      title: "Zanechajte kontaktné údaje a získate:",
      items: [
        "Odborný rozbor vašej požiadavky",
        "**3 varianty** riešenia s kalkuláciou",
        "Presný plán krokov",
      ],
    },
  },
  cs: {
    estimate: {
      title: "Zanechte kontaktní údaje a získáte:",
      items: [
        "Konzultaci s odborníkem v oboru",
        "Cenovou nabídku ve **3 variantách** podle vašeho rozpočtu",
        "Reálné termíny a harmonogram prací",
      ],
    },
    discount: {
      title: "Zanechte kontaktní údaje a získáte:",
      items: [
        "Osobní kalkulaci ceny",
        "Výběr optimálního řešení",
        "Slevu **10 %** na objednávku",
      ],
    },
    audit: {
      title: "Zanechte kontaktní údaje a získáte:",
      items: [
        "Odborný rozbor vašeho zadání",
        "**3 varianty** řešení včetně kalkulace",
        "Přehledný plán krok za krokem",
      ],
    },
  },
  pt: {
    estimate: {
      title: "Deixe os seus dados de contacto e receba:",
      items: [
        "Consultoria de um especialista na área",
        "Orçamento em **3 opções** ajustado ao seu orçamento",
        "Prazos reais e plano de trabalho",
      ],
    },
    discount: {
      title: "Deixe os seus dados de contacto e receba:",
      items: [
        "Cálculo personalizado de custos",
        "Seleção da solução ideal",
        "**10% de desconto** na sua encomenda",
      ],
    },
    audit: {
      title: "Deixe os seus dados de contacto e receba:",
      items: [
        "Análise especializada do seu projeto",
        "**3 opções** de solução com orçamento",
        "Plano de ação passo a passo",
      ],
    },
  },
  ar: {
    estimate: {
      title: "اترك بيانات التواصل الخاصة بك واحصل على:",
      items: [
        "استشارة مع خبير متخصص",
        "عرض سعر بـ **3 خيارات** تناسب ميزانيتك",
        "جدول زمني واقعي وخطة عمل",
      ],
    },
    discount: {
      title: "اترك بيانات التواصل الخاصة بك واحصل على:",
      items: [
        "حساب تكلفة مخصص لك",
        "اختيار الحل الأمثل لاحتياجاتك",
        "خصم **10%** على طلبك",
      ],
    },
    audit: {
      title: "اترك بيانات التواصل الخاصة بك واحصل على:",
      items: [
        "تحليل احترافي لمشروعك",
        "**3 خيارات** للحل مع التكلفة",
        "خطة عمل خطوة بخطوة",
      ],
    },
  },
  nl: {
    estimate: {
      title: "Laat je contactgegevens achter en ontvang:",
      items: [
        "Advies van een specialist",
        "Offerte in **3 opties** passend bij jouw budget",
        "Realistische planning en werkplan",
      ],
    },
    discount: {
      title: "Laat je contactgegevens achter en ontvang:",
      items: [
        "Persoonlijke kostenberekening",
        "Selectie van de optimale oplossing",
        "**10% korting** op je bestelling",
      ],
    },
    audit: {
      title: "Laat je contactgegevens achter en ontvang:",
      items: [
        "Deskundige analyse van jouw vraagstuk",
        "**3 oplossingsopties** met berekening",
        "Stappenplan voor uitvoering",
      ],
    },
  },
  sv: {
    estimate: {
      title: "Lämna dina kontaktuppgifter så får du:",
      items: [
        "Rådgivning av en branschexpert",
        "Offert i **3 alternativ** anpassade efter din budget",
        "Realistisk tidsplan och arbetsplan",
      ],
    },
    discount: {
      title: "Lämna dina kontaktuppgifter så får du:",
      items: [
        "Personlig prisberäkning",
        "Rekommendation av optimal lösning",
        "**10 % rabatt** på din beställning",
      ],
    },
    audit: {
      title: "Lämna dina kontaktuppgifter så får du:",
      items: [
        "Expertgenomgång av ditt projekt",
        "**3 lösningsalternativ** med kostnadsberäkning",
        "Steg-för-steg-handlingsplan",
      ],
    },
  },
};

export function getContactBenefitsTemplate(
  id: ContactBenefitsTemplateId,
  language?: unknown,
): { title: string; items: string[] } {
  const lang = resolveContactBenefitsLanguage(language);
  const preset = CONTACT_BENEFITS_TEMPLATES[lang][id];
  return { title: preset.title, items: [...preset.items] };
}
