import type { TranslationKey } from "@/lib/i18n";

export const CRM_GUIDE_SEEN_KEY = "strike_crm_guide_seen_v1";

export const CRM_GUIDE_STEP_IDS = [
  "overview",
  "pipeline",
  "dealCard",
  "closing",
  "tasks",
  "filtersAndRoutine",
] as const;

export type CrmGuideStepId = (typeof CRM_GUIDE_STEP_IDS)[number];

export type CrmGuideStepMeta = {
  id: CrmGuideStepId;
  navTitleKey: TranslationKey;
  titleKey: TranslationKey;
  subtitleKey: TranslationKey;
  pointKeys: readonly [TranslationKey, TranslationKey, TranslationKey];
  tipKey: TranslationKey;
  actionTab?: "deals" | "tasks";
  actionLabelKey?: TranslationKey;
};

export const CRM_GUIDE_STEPS: readonly CrmGuideStepMeta[] = [
  {
    id: "overview",
    navTitleKey: "crm.guide.steps.overview.navTitle",
    titleKey: "crm.guide.steps.overview.title",
    subtitleKey: "crm.guide.steps.overview.subtitle",
    pointKeys: [
      "crm.guide.steps.overview.points.p1",
      "crm.guide.steps.overview.points.p2",
      "crm.guide.steps.overview.points.p3",
    ],
    tipKey: "crm.guide.steps.overview.tip",
    actionTab: "deals",
    actionLabelKey: "crm.guide.steps.overview.action",
  },
  {
    id: "pipeline",
    navTitleKey: "crm.guide.steps.pipeline.navTitle",
    titleKey: "crm.guide.steps.pipeline.title",
    subtitleKey: "crm.guide.steps.pipeline.subtitle",
    pointKeys: [
      "crm.guide.steps.pipeline.points.p1",
      "crm.guide.steps.pipeline.points.p2",
      "crm.guide.steps.pipeline.points.p3",
    ],
    tipKey: "crm.guide.steps.pipeline.tip",
  },
  {
    id: "dealCard",
    navTitleKey: "crm.guide.steps.dealCard.navTitle",
    titleKey: "crm.guide.steps.dealCard.title",
    subtitleKey: "crm.guide.steps.dealCard.subtitle",
    pointKeys: [
      "crm.guide.steps.dealCard.points.p1",
      "crm.guide.steps.dealCard.points.p2",
      "crm.guide.steps.dealCard.points.p3",
    ],
    tipKey: "crm.guide.steps.dealCard.tip",
  },
  {
    id: "closing",
    navTitleKey: "crm.guide.steps.closing.navTitle",
    titleKey: "crm.guide.steps.closing.title",
    subtitleKey: "crm.guide.steps.closing.subtitle",
    pointKeys: [
      "crm.guide.steps.closing.points.p1",
      "crm.guide.steps.closing.points.p2",
      "crm.guide.steps.closing.points.p3",
    ],
    tipKey: "crm.guide.steps.closing.tip",
  },
  {
    id: "tasks",
    navTitleKey: "crm.guide.steps.tasks.navTitle",
    titleKey: "crm.guide.steps.tasks.title",
    subtitleKey: "crm.guide.steps.tasks.subtitle",
    pointKeys: [
      "crm.guide.steps.tasks.points.p1",
      "crm.guide.steps.tasks.points.p2",
      "crm.guide.steps.tasks.points.p3",
    ],
    tipKey: "crm.guide.steps.tasks.tip",
    actionTab: "tasks",
    actionLabelKey: "crm.guide.steps.tasks.action",
  },
  {
    id: "filtersAndRoutine",
    navTitleKey: "crm.guide.steps.filtersAndRoutine.navTitle",
    titleKey: "crm.guide.steps.filtersAndRoutine.title",
    subtitleKey: "crm.guide.steps.filtersAndRoutine.subtitle",
    pointKeys: [
      "crm.guide.steps.filtersAndRoutine.points.p1",
      "crm.guide.steps.filtersAndRoutine.points.p2",
      "crm.guide.steps.filtersAndRoutine.points.p3",
    ],
    tipKey: "crm.guide.steps.filtersAndRoutine.tip",
  },
];

export function clampGuideStepIndex(index: number): number {
  const max = CRM_GUIDE_STEPS.length - 1;
  if (!Number.isFinite(index)) return 0;
  return Math.min(max, Math.max(0, Math.floor(index)));
}

export function getPrevGuideStepIndex(index: number): number {
  return clampGuideStepIndex(clampGuideStepIndex(index) - 1);
}

export function getNextGuideStepIndex(index: number): number {
  return clampGuideStepIndex(clampGuideStepIndex(index) + 1);
}

export function isFirstGuideStep(index: number): boolean {
  return clampGuideStepIndex(index) === 0;
}

export function isLastGuideStep(index: number): boolean {
  return clampGuideStepIndex(index) === CRM_GUIDE_STEPS.length - 1;
}

export function getGuideStepById(id: CrmGuideStepId): CrmGuideStepMeta {
  return CRM_GUIDE_STEPS.find((step) => step.id === id) ?? CRM_GUIDE_STEPS[0]!;
}
