import {
  formatVoicePaymentAmount,
  getDefaultActionCardCta,
  normalizeActionCardUrl,
  validateVoiceActionCard,
  type VoiceActionCardData,
  type VoiceActionCardProvider,
} from "@/lib/voice/action-cards";
import type { VoiceSessionBookingRecord, VoiceSessionPaymentRecord } from "@/lib/voice/integrations";
import type { VoiceAgentConfig, VoiceTranscriptEntry } from "@/lib/voice/types";

export const VOICE_TOOL_TIMEOUT_MS = 7000;

export class VoiceToolTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Превышено время ожидания внешнего сервиса (${Math.round(timeoutMs / 1000)} с).`);
    this.name = "VoiceToolTimeoutError";
  }
}

export async function runWithToolTimeout<T>(promise: Promise<T>, timeoutMs = VOICE_TOOL_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new VoiceToolTimeoutError(timeoutMs)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type VoiceToolAgentContext = {
  id: string;
  userId: string;
  name: string;
  telegramChatId: string | null;
  notifyEmailEnabled: boolean;
  notifyEmailAddress: string | null;
  config: VoiceAgentConfig;
  gcalConnected: boolean;
  yclientsConnected: boolean;
  dikidiBookingUrl: string | null;
  paymentsConnected: boolean;
};

export type VoiceToolSessionContext = {
  id: string;
  source?: "widget" | "demo";
  originHost: string | null;
  pageUrl: string | null;
  startedAt?: string;
  language?: string | null;
};

export type VoiceToolHandlers = {
  captureLead: (input: {
    agent: VoiceToolAgentContext;
    session: VoiceToolSessionContext;
    argsRaw: string;
    transcript: VoiceTranscriptEntry[];
  }) => Promise<{ ok: boolean; [key: string]: unknown }>;
  runCalendar: (
    name: string,
    rawArgs: string,
    agentId: string,
    options?: { slotMinutes?: number; bufferMinutes?: number },
  ) => Promise<string>;
  runYclients: (name: string, rawArgs: string, agentId: string) => Promise<string>;
  runPayment: (
    rawArgs: string,
    agentId: string,
    delivery: { channel: string; chatId: string },
  ) => Promise<string>;
  dispatchBookingCreated: (input: {
    agentId: string;
    sessionId: string;
    booking: VoiceSessionBookingRecord;
  }) => Promise<void>;
  dispatchPaymentCreated: (input: {
    agentId: string;
    sessionId: string;
    payment: VoiceSessionPaymentRecord;
  }) => Promise<void>;
  timeoutMs?: number;
};

export type ExecutedVoiceToolResult = {
  toolOutput: string;
  leadCaptured?: boolean;
  actionCard?: VoiceActionCardData;
};

function parseJsonRecord(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function asString(value: unknown, maxLen = 200): string {
  return typeof value === "string" ? value.trim().slice(0, maxLen) : "";
}

function formatReadableDateTime(rawIso: string): string {
  const trimmed = rawIso.trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
  if (!match) return trimmed.slice(0, 40);
  return `${match[1]} · ${match[2]}`;
}

export async function executeVoiceToolCallWithHandlers(
  input: {
    name: string;
    argsRaw: string;
    agent: VoiceToolAgentContext;
    session: VoiceToolSessionContext;
    transcript: VoiceTranscriptEntry[];
    preferredLanguage?: string | null;
  },
  handlers: VoiceToolHandlers,
): Promise<ExecutedVoiceToolResult> {
  const timeoutMs = handlers.timeoutMs ?? VOICE_TOOL_TIMEOUT_MS;
  const lang = input.preferredLanguage ?? input.session.language ?? input.agent.config.language;
  const isEn = typeof lang === "string" && lang.trim().toLowerCase().startsWith("en");

  try {
    if (input.name === "notify_manager") {
      const result = await handlers.captureLead({
        agent: input.agent,
        session: input.session,
        argsRaw: input.argsRaw,
        transcript: input.transcript,
      });
      return {
        toolOutput: JSON.stringify(result),
        leadCaptured: result.ok === true,
      };
    }

    if (input.name === "check_availability" || input.name === "book_slot") {
      if (!input.agent.gcalConnected) {
        return {
          toolOutput: JSON.stringify({
            ok: false,
            error: "Google Calendar не подключён.",
            fallback_instruction: "Предложи клиенту передать заявку менеджеру.",
          }),
        };
      }
      const rawRes = await runWithToolTimeout(
        handlers.runCalendar(input.name, input.argsRaw, input.agent.id, {
          slotMinutes: input.agent.config.integrations.gcal_slot_minutes,
          bufferMinutes: input.agent.config.integrations.gcal_buffer_minutes,
        }),
        timeoutMs,
      );
      const parsed = parseJsonRecord(rawRes);
      if (input.name === "book_slot" && parsed.ok === true) {
        const booked =
          parsed.booked && typeof parsed.booked === "object" && !Array.isArray(parsed.booked)
            ? (parsed.booked as Record<string, unknown>)
            : {};
        const args = parseJsonRecord(input.argsRaw);
        const startStr = asString(args.start_time, 64);
        const clientName = asString(args.client_name, 120);
        const clientContact = asString(args.client_contact, 120);
        const eventId = asString(booked.eventId, 120) || `gcal-${Date.now()}`;
        const summary = asString(booked.summary, 140) || (isEn ? "Meeting confirmed" : "Встреча подтверждена");
        const safeLink = normalizeActionCardUrl(booked.link);
        const dateTimeLabel = formatReadableDateTime(startStr);

        const card = validateVoiceActionCard({
          id: eventId,
          type: "booking_confirmed",
          provider: "google_calendar",
          title: summary,
          subtitle: [dateTimeLabel, clientName].filter(Boolean).join(" · "),
          ...(safeLink ? { url: safeLink } : {}),
          ctaLabel: getDefaultActionCardCta("booking_confirmed", lang),
        });

        void handlers
          .dispatchBookingCreated({
            agentId: input.agent.id,
            sessionId: input.session.id,
            booking: {
              id: eventId,
              provider: "google_calendar",
              title: summary,
              dateTime: dateTimeLabel || startStr,
              ...(clientName ? { clientName } : {}),
              ...(clientContact ? { clientPhone: clientContact } : {}),
              ...(safeLink ? { eventUrl: safeLink } : {}),
              createdAt: new Date().toISOString(),
            },
          })
          .catch(() => undefined);

        return {
          toolOutput: JSON.stringify({
            ok: true,
            confirmed: true,
            dateTime: dateTimeLabel,
            summary,
            instruction: "Подтверди запись клиенту устно, без URL. Карточка записи уже показана на экране.",
          }),
          ...(card ? { actionCard: card } : {}),
        };
      }
      return { toolOutput: rawRes };
    }

    if (
      input.name === "booking_get_services" ||
      input.name === "booking_get_staff" ||
      input.name === "booking_check_slots" ||
      input.name === "booking_create_record"
    ) {
      if (!input.agent.yclientsConnected) {
        return {
          toolOutput: JSON.stringify({
            ok: false,
            error: "YCLIENTS / Altegio не подключён.",
            fallback_instruction: "Предложи клиенту оставить контакты для менеджера.",
          }),
        };
      }
      const rawRes = await runWithToolTimeout(
        handlers.runYclients(input.name, input.argsRaw, input.agent.id),
        timeoutMs,
      );
      const parsed = parseJsonRecord(rawRes);
      if (input.name === "booking_create_record" && parsed.ok === true) {
        const args = parseJsonRecord(input.argsRaw);
        const recordId = asString(parsed.recordId, 120) || `yclients-${Date.now()}`;
        const datetime = asString(parsed.datetime, 64) || asString(args.datetime, 64);
        const fullname = asString(args.fullname, 120);
        const phone = asString(parsed.phone, 40) || asString(args.phone, 40);
        const email = asString(args.email, 120);
        const dateTimeLabel = formatReadableDateTime(datetime);

        const card = validateVoiceActionCard({
          id: recordId,
          type: "booking_confirmed",
          provider: "yclients",
          title: isEn ? "Appointment confirmed" : "Запись подтверждена",
          subtitle: [dateTimeLabel, fullname].filter(Boolean).join(" · "),
        });

        void handlers
          .dispatchBookingCreated({
            agentId: input.agent.id,
            sessionId: input.session.id,
            booking: {
              id: recordId,
              provider: "yclients",
              title: isEn ? "Appointment" : "Онлайн-запись YCLIENTS",
              dateTime: dateTimeLabel || datetime,
              ...(fullname ? { clientName: fullname } : {}),
              ...(phone ? { clientPhone: phone } : {}),
              ...(email ? { clientEmail: email } : {}),
              createdAt: new Date().toISOString(),
            },
          })
          .catch(() => undefined);

        return {
          toolOutput: JSON.stringify({
            ok: true,
            confirmed: true,
            recordId,
            dateTime: dateTimeLabel,
            instruction: "Подтверди клиенту дату, время и имя устно. Карточка подтверждения уже показана на экране.",
          }),
          ...(card ? { actionCard: card } : {}),
        };
      }
      return { toolOutput: rawRes };
    }

    if (input.name === "open_dikidi_booking") {
      const safeUrl = normalizeActionCardUrl(input.agent.dikidiBookingUrl);
      if (!safeUrl) {
        return {
          toolOutput: JSON.stringify({
            ok: false,
            error: "Ссылка DIKIDI не настроена или небезопасна.",
            fallback_instruction: "Предложи клиенту передать заявку менеджеру.",
          }),
        };
      }
      const args = parseJsonRecord(input.argsRaw);
      const serviceName = asString(args.service_name, 100);
      const note = asString(args.note, 140);
      const subtitleParts = [serviceName, note].filter(Boolean);
      const card = validateVoiceActionCard({
        id: `dikidi-${Date.now()}`,
        type: "booking_link",
        provider: "dikidi",
        title: isEn ? "Online booking in DIKIDI" : "Онлайн-запись в DIKIDI",
        subtitle:
          subtitleParts.join(" · ") ||
          (isEn ? "Choose a convenient date and specialist" : "Выберите удобное время и мастера"),
        url: safeUrl,
        ctaLabel: getDefaultActionCardCta("booking_link", lang),
      });
      return {
        toolOutput: JSON.stringify({
          ok: true,
          shown_on_screen: true,
          instruction: "НЕ произноси и НЕ пиши URL. Скажи клиенту, что кнопка онлайн-записи DIKIDI появилась на экране.",
        }),
        ...(card ? { actionCard: card } : {}),
      };
    }

    if (input.name === "create_payment_link") {
      if (!input.agent.paymentsConnected) {
        return {
          toolOutput: JSON.stringify({
            ok: false,
            error: "Платёжные шлюзы не подключены.",
            fallback_instruction: "Предложи клиенту передать заявку менеджеру.",
          }),
        };
      }
      const rawRes = await runWithToolTimeout(
        handlers.runPayment(input.argsRaw, input.agent.id, { channel: "voice", chatId: input.session.id }),
        timeoutMs,
      );
      const parsed = parseJsonRecord(rawRes);
      if (parsed.ok !== true) {
        return {
          toolOutput: JSON.stringify({
            ok: false,
            error: asString(parsed.error, 200) || "Не удалось сформировать ссылку на оплату.",
            fallback_instruction:
              "Вежливо скажи клиенту голосом, что платёжный сервис сейчас временно недоступен, и предложи зафиксировать заявку через менеджера.",
          }),
        };
      }

      const safeUrl = normalizeActionCardUrl(parsed.payment_url);
      if (!safeUrl) {
        return {
          toolOutput: JSON.stringify({
            ok: false,
            error: "Получена небезопасная платёжная ссылка.",
            fallback_instruction: "Предложи клиенту оформить оплату через менеджера.",
          }),
        };
      }

      const providerRaw = asString(parsed.provider, 32);
      const provider: VoiceActionCardProvider =
        providerRaw === "yookassa" || providerRaw === "prodamus" ? providerRaw : "stripe";
      const amount = Number(parsed.amount);
      const currency = asString(parsed.currency, 8) || "RUB";
      const description = asString(parsed.description, 160) || (isEn ? "Order payment" : "Оплата заказа");
      const paymentId = asString(parsed.payment_id, 80) || `pay-${Date.now()}`;
      const amountFormatted = formatVoicePaymentAmount(amount, currency, lang ?? undefined);

      const card = validateVoiceActionCard({
        id: paymentId,
        type: "payment_link",
        provider,
        title: description,
        subtitle:
          provider === "yookassa"
            ? "ЮKassa"
            : provider === "prodamus"
              ? isEn
                ? "Prodamus"
                : "Продамус"
              : "Stripe Checkout",
        amountFormatted,
        url: safeUrl,
        ctaLabel: getDefaultActionCardCta("payment_link", lang),
      });

      void handlers
        .dispatchPaymentCreated({
          agentId: input.agent.id,
          sessionId: input.session.id,
          payment: {
            id: paymentId,
            provider,
            amount,
            currency,
            description,
            paymentUrl: safeUrl,
            status: "pending",
            createdAt: new Date().toISOString(),
          },
        })
        .catch(() => undefined);

      // Важно: не отдаём сырой URL в LLM, чтобы модель никогда не прочитала ссылку вслух.
      return {
        toolOutput: JSON.stringify({
          ok: true,
          shown_on_screen: true,
          payment_id: paymentId,
          amount,
          currency,
          amount_formatted: amountFormatted,
          instruction:
            "НЕ произноси и НЕ пиши URL! Назови сумму словами на языке диалога и скажи клиенту, что кнопка оплаты уже открылась у него на экране.",
        }),
        ...(card ? { actionCard: card } : {}),
      };
    }

    return {
      toolOutput: JSON.stringify({
        ok: false,
        error: `Неизвестный инструмент: ${input.name}`,
      }),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Внешний сервис временно недоступен.";
    return {
      toolOutput: JSON.stringify({
        ok: false,
        error: message,
        fallback_instruction:
          "Вежливо объясни клиенту голосом, что сервис временно недоступен, и предложи зафиксировать заявку и контакты для менеджера.",
      }),
    };
  }
}
