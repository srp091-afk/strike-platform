import type { CrmContactWithStats } from "@/lib/crm/types";
import type { CrmScope, InviteRole, TeamPermissions, TeamRole } from "@/lib/team-permissions";

export const CRM_TASK_TYPES = [
  "call",
  "meeting",
  "proposal",
  "follow_up",
  "other",
] as const;

export type CrmTaskType = (typeof CRM_TASK_TYPES)[number];

export const CRM_TASK_BUCKETS = [
  "overdue",
  "today",
  "tomorrow",
  "week",
  "all",
  "completed",
] as const;

export type CrmTaskBucket = (typeof CRM_TASK_BUCKETS)[number];

export type CrmTaskTrafficLight = "overdue" | "no_task" | "scheduled";

export type CrmTask = {
  id: string;
  userId: string;
  dealId: string | null;
  contactId: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  type: CrmTaskType;
  title: string;
  description: string | null;
  dueAt: string;
  completedAt: string | null;
  resultNote: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  dealTitle: string | null;
  stageName: string | null;
  stageColor: string | null;
  dealAmount: number | null;
  dealCurrency: string | null;
  contactName: string | null;
  contactPhone: string | null;
};

export type CrmTaskCounts = {
  overdue: number;
  today: number;
  tomorrow: number;
  week: number;
  allOpen: number;
  completed?: number;
};

export type CrmTasksPageResult = {
  tasks: CrmTask[];
  counts: CrmTaskCounts;
  hasMore: boolean;
  nextOffset: number | null;
};

export const CRM_FIELD_ENTITY_TYPES = ["deal", "contact"] as const;
export type CrmFieldEntityType = (typeof CRM_FIELD_ENTITY_TYPES)[number];

export const CRM_FIELD_TYPES = [
  "text",
  "number",
  "select",
  "date",
  "checkbox",
] as const;
export type CrmFieldType = (typeof CRM_FIELD_TYPES)[number];

export type CrmFieldDefinition = {
  id: string;
  userId: string;
  entityType: CrmFieldEntityType;
  fieldKey: string;
  label: string;
  fieldType: CrmFieldType;
  options: string[];
  position: number;
  isRequired: boolean;
  createdAt: string;
};

export type CrmTeamMember = {
  userId: string;
  name: string;
  email: string;
  role: "owner" | "member";
  teamRole?: TeamRole;
  crmScope?: CrmScope;
  canExportCsv?: boolean;
  sipExtension?: string | null;
};

export type CrmTeamInvite = {
  id: string;
  email: string;
  displayName: string | null;
  role: InviteRole;
  crmScope: CrmScope;
  canExportCsv: boolean;
  addToRoundRobin: boolean;
  sipExtension: string | null;
  status: "pending" | "accepted" | "revoked" | "expired";
  expiresAt: string;
  createdAt: string;
};

export type CrmRoundRobinMember = {
  userId: string;
  name: string;
  email: string;
  active: boolean;
};

export type CrmTeamSettings = {
  userId: string;
  roundRobinEnabled: boolean;
  roundRobinMembers: CrmRoundRobinMember[];
  roundRobinCursor: number;
  defaultCurrency: string;
  updatedAt: string;
};

export type CrmTeamResponse = {
  members: CrmTeamMember[];
  settings: CrmTeamSettings;
  canManageSettings: boolean;
  canManageTeam?: boolean;
  isPlatformAdmin?: boolean;
  actorId?: string;
  permissions?: TeamPermissions;
};

export type CrmDuplicateGroup = {
  key: string;
  reason: "phone" | "email" | "telegram" | "instagram";
  matchValue: string;
  contacts: CrmContactWithStats[];
};

export type CrmMergeContactsResult = {
  primaryContact: CrmContactWithStats;
  movedDeals: number;
  movedTasks: number;
  movedActivities: number;
  deletedCount: number;
};
