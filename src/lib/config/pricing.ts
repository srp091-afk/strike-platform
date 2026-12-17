/** Лимиты и права доступа по тарифам. CRM, Агенты и Сайты (Free) открыты всем тарифам; SMM и Ads открываются оплатой модуля, бандлом или is_admin; Лидогенерация открыта с Start. */
export type AgentTier = "trial" | "start" | "pro" | "agency";
export type AccessModule = "agents" | "smm" | "ads" | "sites" | "crm" | "leads";

export type ProfileAccess = {
  tier_agents: AgentTier;
  tier_smm?: string | null;
  tier_ads?: string | null;
  tier_sites?: string | null;
  is_bundle_active?: boolean;
  is_admin: boolean;
};

export type AgentTierLimits = {
  maxAgents: number;
  allowVoiceAgents: boolean;
  allowWhiteLabel: boolean;
  maxKnowledgeFiles: number;
  maxWebPages: number;
  maxWebSubpagesPerRequest: number;
};

export const TIER_LIMITS = {
  trial: { maxAgents: 1, allowedModules: ["agents", "crm", "sites"] },
  start: { maxAgents: 3, allowedModules: ["agents", "crm", "leads", "sites"] },
  pro: { maxAgents: 10, allowedModules: ["agents", "crm", "leads", "sites"] },
  agency: { maxAgents: Infinity, allowedModules: ["agents", "crm", "leads", "sites"] },
} as const satisfies Record<AgentTier, { maxAgents: number; allowedModules: readonly AccessModule[] }>;

const AGENT_TIER_FEATURES: Record<AgentTier, AgentTierLimits> = {
  trial: {
    maxAgents: 1,
    allowVoiceAgents: false,
    allowWhiteLabel: false,
    maxKnowledgeFiles: 5,
    maxWebPages: 5,
    maxWebSubpagesPerRequest: 4,
  },
  start: {
    maxAgents: 3,
    allowVoiceAgents: false,
    allowWhiteLabel: false,
    maxKnowledgeFiles: 10,
    maxWebPages: 10,
    maxWebSubpagesPerRequest: 9,
  },
  pro: {
    maxAgents: 10,
    allowVoiceAgents: true,
    allowWhiteLabel: false,
    maxKnowledgeFiles: 100,
    maxWebPages: 100,
    maxWebSubpagesPerRequest: 14,
  },
  agency: {
    maxAgents: Infinity,
    allowVoiceAgents: true,
    allowWhiteLabel: true,
    maxKnowledgeFiles: 500,
    maxWebPages: 500,
    maxWebSubpagesPerRequest: 20,
  },
};

export function getAgentTierLimits(tier: AgentTier, isAdmin = false): AgentTierLimits {
  if (isAdmin) {
    return {
      maxAgents: Number.POSITIVE_INFINITY,
      allowVoiceAgents: true,
      allowWhiteLabel: true,
      maxKnowledgeFiles: Number.POSITIVE_INFINITY,
      maxWebPages: 500,
      maxWebSubpagesPerRequest: 20,
    };
  }
  return AGENT_TIER_FEATURES[normalizeAgentTier(tier)];
}

export const MODULE_HREFS: Record<Exclude<AccessModule, "agents">, string> = {
  smm: "/smm",
  ads: "/ads",
  sites: "/funnels",
  crm: "/crm",
  leads: "/leads",
};

const ALL_MODULES: AccessModule[] = ["agents", "smm", "ads", "sites", "crm", "leads"];
const UNPAID_MODULE_TIERS = new Set(["", "free", "none", "trial", "inactive", "null"]);

export function isPaidModuleTier(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return !UNPAID_MODULE_TIERS.has(value.trim().toLowerCase());
}

export function normalizeAgentTier(value: unknown): AgentTier {
  return value === "start" || value === "pro" || value === "agency" || value === "trial" ? value : "trial";
}

export function resolveAccess(profile: ProfileAccess) {
  const tier = normalizeAgentTier(profile.tier_agents);
  const limits = getAgentTierLimits(tier, Boolean(profile.is_admin));
  if (profile.is_admin) {
    return {
      isAdmin: true,
      tier,
      maxAgents: Number.POSITIVE_INFINITY,
      allowedModules: [...ALL_MODULES],
      limits,
    };
  }

  const modules = new Set<AccessModule>(TIER_LIMITS[tier].allowedModules);
  if (profile.is_bundle_active === true) {
    for (const mod of ALL_MODULES) modules.add(mod);
  } else {
    if (isPaidModuleTier(profile.tier_smm)) modules.add("smm");
    if (isPaidModuleTier(profile.tier_ads)) modules.add("ads");
    if (isPaidModuleTier(profile.tier_sites)) modules.add("sites");
  }

  return {
    isAdmin: false,
    tier,
    maxAgents: limits.maxAgents,
    allowedModules: Array.from(modules),
    limits,
  };
}

export function moduleAllowed(allowedModules: readonly AccessModule[], module: AccessModule) {
  return allowedModules.includes(module);
}

export function lockedModuleHrefs(allowedModules: readonly AccessModule[]) {
  return (Object.entries(MODULE_HREFS) as [Exclude<AccessModule, "agents">, string][])
    .filter(([module]) => !moduleAllowed(allowedModules, module))
    .map(([, href]) => href);
}
