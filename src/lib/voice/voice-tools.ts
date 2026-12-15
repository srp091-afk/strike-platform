import "server-only";

import { runCalendarTool } from "@/lib/google-calendar";
import { runPaymentTool } from "@/lib/payments";
import {
  dispatchVoiceBookingCreated,
  dispatchVoicePaymentCreated,
} from "@/lib/voice/integrations-dispatch";
import { captureVoiceLead } from "@/lib/voice/lead-capture";
import {
  executeVoiceToolCallWithHandlers,
  VOICE_TOOL_TIMEOUT_MS,
  type ExecutedVoiceToolResult,
  type VoiceToolAgentContext,
  type VoiceToolSessionContext,
} from "@/lib/voice/voice-tools-runtime";
import type { VoiceTranscriptEntry } from "@/lib/voice/types";
import { runYclientsTool } from "@/lib/yclients";

export { VOICE_TOOL_TIMEOUT_MS, type ExecutedVoiceToolResult, type VoiceToolAgentContext };

export async function executeVoiceToolCall(input: {
  name: string;
  argsRaw: string;
  agent: VoiceToolAgentContext;
  session: VoiceToolSessionContext;
  transcript: VoiceTranscriptEntry[];
  preferredLanguage?: string | null;
}): Promise<ExecutedVoiceToolResult> {
  return executeVoiceToolCallWithHandlers(input, {
    captureLead: captureVoiceLead,
    runCalendar: runCalendarTool,
    runYclients: runYclientsTool,
    runPayment: runPaymentTool,
    dispatchBookingCreated: dispatchVoiceBookingCreated,
    dispatchPaymentCreated: dispatchVoicePaymentCreated,
    timeoutMs: VOICE_TOOL_TIMEOUT_MS,
  });
}
