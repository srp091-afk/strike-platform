export const CRM_ACTIVITY_TYPES = [
  "note_text",
  "note_voice",
  "file",
  "stage_change",
  "deal_created",
  "call",
  "ai_summary",
  "task_created",
  "task_done",
  "automation_notice",
] as const;

export type CrmActivityType = (typeof CRM_ACTIVITY_TYPES)[number];

export const CRM_ATTACHMENT_KINDS = ["file", "voice_note"] as const;
export type CrmAttachmentKind = (typeof CRM_ATTACHMENT_KINDS)[number];

export const CRM_TIMELINE_TABS = [
  "feed",
  "chats",
  "calls",
  "notes",
  "files",
  "events",
] as const;
export type CrmTimelineTab = (typeof CRM_TIMELINE_TABS)[number];

export const CRM_TIMELINE_FILTERS = [
  "all",
  "feed",
  "chats",
  "calls",
  "notes",
  "files",
  "events",
  "system",
] as const;
export type CrmTimelineFilter = (typeof CRM_TIMELINE_FILTERS)[number];

export type CrmAttachment = {
  id: string;
  userId: string;
  dealId: string;
  activityId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
  kind: CrmAttachmentKind;
  durationSec: number | null;
  transcript: string | null;
  signedUrl: string | null;
  createdAt: string;
};

export type CrmAiSummarySections = {
  need: string;
  objections: string;
  agreements: string;
  nextStep: string;
};

export type CrmActivityRecord = {
  id: string;
  userId: string;
  dealId: string;
  contactId: string | null;
  type: CrmActivityType;
  body: string;
  metadata: Record<string, unknown>;
  authorId: string | null;
  authorName: string | null;
  createdAt: string;
  attachments: CrmAttachment[];
};

export type CrmLinkedConversation = {
  id: string;
  agentId: string | null;
  provider: string;
  contactName: string;
  contactHandle: string;
  externalChatId: string;
  lastMessageAt: string | null;
};

export type CrmTimelineItem =
  | {
      id: string;
      kind: "activity";
      activityType: CrmActivityType;
      body: string;
      metadata: Record<string, unknown>;
      authorId: string | null;
      authorName: string | null;
      createdAt: string;
      attachments: CrmAttachment[];
    }
  | {
      id: string;
      kind: "chat_message";
      conversationId: string;
      provider: string;
      role: "user" | "assistant" | "system";
      body: string;
      createdAt: string;
    }
  | {
      id: string;
      kind: "call";
      sessionId: string | null;
      durationSec: number;
      recordingUrl: string | null;
      transcript: Array<{ role: "user" | "assistant"; text: string }>;
      plainTranscript?: string | null;
      direction?: "inbound" | "outbound" | null;
      status?: string | null;
      phone?: string | null;
      provider?: string | null;
      aiSummary?: {
        summary: string;
        sentiment: "positive" | "neutral" | "negative";
        nextStep: string;
      } | null;
      summary: string;
      createdAt: string;
      authorName: string | null;
    };

export type CrmTimelineCounts = Record<CrmTimelineFilter, number>;

export type CrmTimelineResponse = {
  items: CrmTimelineItem[];
  linkedConversation: CrmLinkedConversation | null;
  suggestedConversation: CrmLinkedConversation | null;
  latestAiSummary: {
    id: string;
    createdAt: string;
    authorName: string | null;
    sections: CrmAiSummarySections;
  } | null;
  countsByFilter: CrmTimelineCounts;
};

export type CrmAuthor = {
  id: string | null;
  name: string | null;
};
