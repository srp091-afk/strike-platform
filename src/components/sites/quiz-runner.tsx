"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { adaptContactCta, defaultMessengerOptions, resolveContactFieldRequirements, resolveMessengerOptions, sameMessengerOptions } from "@/lib/sites/contact-channels";
import { getContactFormCopy } from "@/lib/sites/contact-form-copy";
import { clearStaleThankYouParam, trackLeadConversion, trackScheduleConversion } from "@/lib/sites/conversion-tracking";
import {
  captureMetaAttributionFromLocation,
  collectClientMetaAttribution,
  generateMetaEventId,
} from "@/lib/meta/client-attribution";
import {
  formatLocalizedBytes,
  formatLocalizedDate,
  formatStepOfTotal,
  formatStepsLeftPrefix,
  getSiteDictionary,
  getSiteDirection,
  normalizeSiteLanguage,
  type SiteLanguage,
} from "@/lib/sites/i18n";
import { contrastInk, quizPalette } from "@/lib/sites/theme";
import { MAX_OPTION_DESCRIPTION_LENGTH, resolveCalculating, stepAllowsMultiple, stepShowsCards, type FileAccept, type QuizConsultant, type QuizGift, type QuizSchema, type QuizStep, type ThemeConfig } from "@/lib/sites/quiz-schema";
import { ANALYTICS_MAX_COMPLETION_MS, shouldTrackQuizEvent } from "@/lib/sites/quiz-analytics";
import { computeQuizResult } from "@/lib/sites/quiz-calculator";
import { CalculationLoader, ResultPreviewCard } from "@/components/sites/result-preview";
import {
  BookingConfirmationCard,
  ExternalBookingEmbed,
  NativeSlotPicker,
} from "@/components/sites/quiz-calendar-booking";
import { ConsultantHost, ExpertSign, noteTone, resolveConsultant } from "@/components/sites/step-consultant";
import type {
  AvailableBookingSlot,
  BookingConfirmationData,
  ExternalBookingEventData,
} from "@/lib/funnels/calendar-booking";
import { getBookingRunnerCopy } from "@/lib/funnels/calendar-booking-copy";
import { answerAcceptAttribute, answerFileSpec, answerFormatLine, ANSWER_FILE_LIMIT } from "@/lib/sites/answer-files";
import { AlertCircle, ArrowLeft, Calendar, Check, FileText, Gift, Loader2, Lock, UploadCloud, X } from "lucide-react";

import { resolveContactChannelIcon, type ContactChannelIconKey } from "@/lib/sites/contact-channel-icons";
import { consultantPortrait } from "@/lib/sites/ai-avatars";
import { ThankYouIcon } from "@/components/sites/thank-you-icon";
import {
  buildSocialLinkHref,
  buildThankYouActionHref,
  clampAutoRedirectDelay,
  formatChannelHintText,
  formatRedirectCountdown,
  formatRedirectEditorPreview,
  getThankYouStrings,
  resolveSubmittedBonus,
  sanitizeExternalUrl,
  type ThankYouActionIconKey,
} from "@/lib/sites/thank-you";
import { ContactChannelIcon } from "@/components/sites/contact-channel-icon";
import { PhoneMaskInput } from "@/components/sites/phone-mask-input";
import { getPhoneCountryByIso, isValidPhoneForCountry, normalizePhoneForSubmit, resolveDefaultPhoneCountry, type PhoneCountry } from "@/lib/sites/phone-mask";
import { QuizCtaButton } from "@/components/sites/cta-button";
import { InlineEditableText } from "@/components/sites/inline-editable-text";
import { RichInlineText, RichTextBlock, richStrongColor } from "@/components/sites/rich-text-block";
import { QuizSiteFooter } from "@/components/sites/quiz-footer";
import { StartScreen, UnlockedGifts } from "@/components/sites/start-screen";
import { parseInlineSegments } from "@/lib/sites/rich-text";

type AnswerFile = { url: string; name: string; size: number; mimeType: string };
type Answer = { optionIds: string[]; text: string; value: number; file?: AnswerFile };
type ContactFieldKey = "name" | "phone" | "email";
type ContactFieldErrors = Partial<Record<ContactFieldKey, string>>;

export function QuizRunner({
  schema,
  theme,
  siteId,
  siteTitle = "",
  siteSlug,
  hideBadge = false,
  live = false,
  screen,
  leadPreviewStep,
  compact = false,
  embedded = false,
  calcPreview = 0,
  onSchemaChange,
}: {
  schema: QuizSchema;
  theme: ThemeConfig;
  siteId?: string;
  siteTitle?: string;
  siteSlug?: string | null;
  hideBadge?: boolean;
  live?: boolean;
  screen?: string;
  leadPreviewStep?: "contact" | "calendar";
  compact?: boolean;
  embedded?: boolean;
  calcPreview?: number;
  onSchemaChange?: (updater: QuizSchema | ((current: QuizSchema) => QuizSchema)) => void;
}) {
  const editable = Boolean(onSchemaChange);
  const language = normalizeSiteLanguage(schema.language);
  const dir = getSiteDirection(language);
  const dict = getSiteDictionary(language);
  const palette = quizPalette(theme);
  const [phase, setPhase] = useState<"start" | "step" | "lead" | "thanks">(schema.startScreen.enabled ? "start" : "step");
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const defaultPhoneCountry = useMemo(
    () => resolveDefaultPhoneCountry(schema.leadScreen.phoneDefaultCountry, language),
    [schema.leadScreen.phoneDefaultCountry, language],
  );
  const [pickedPhoneCountry, setPickedPhoneCountry] = useState<{ iso: string; defaultIso: string; lang: SiteLanguage } | null>(null);
  const phoneCountry = useMemo(() => {
    if (
      pickedPhoneCountry &&
      pickedPhoneCountry.defaultIso === (schema.leadScreen.phoneDefaultCountry ?? "") &&
      pickedPhoneCountry.lang === language
    ) {
      return getPhoneCountryByIso(pickedPhoneCountry.iso) ?? defaultPhoneCountry;
    }
    return defaultPhoneCountry;
  }, [pickedPhoneCountry, schema.leadScreen.phoneDefaultCountry, language, defaultPhoneCountry]);
  function handlePhoneCountryChange(nextCountry: PhoneCountry) {
    setPickedPhoneCountry({
      iso: nextCountry.iso,
      defaultIso: schema.leadScreen.phoneDefaultCountry ?? "",
      lang: language,
    });
  }
  const channels = useMemo(() => resolveMessengerOptions(schema.leadScreen, language), [schema.leadScreen, language]);
  const channelPicked = useRef(false);
  const [messenger, setMessenger] = useState(channels[0]?.id ?? "");
  const [fieldErrors, setFieldErrors] = useState<ContactFieldErrors>({});
  const [submitError, setSubmitError] = useState("");
  const [shakeField, setShakeField] = useState<ContactFieldKey | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ field: ContactFieldKey; nonce: number } | null>(null);
  const focusNonceRef = useRef(0);
  const shakeTimerRef = useRef<number | null>(null);
  const [sending, setSending] = useState(false);
  const submittingRef = useRef(false);
  const leadTrackedRef = useRef(false);
  const scheduleTrackedRef = useRef(false);
  const sentEventsRef = useRef<Set<string>>(new Set());
  const calcTimerRef = useRef<number | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [leadSubStep, setLeadSubStep] = useState<"contact" | "calendar">("contact");
  const [selectedSlot, setSelectedSlot] = useState<AvailableBookingSlot | null>(null);
  const [slotRefreshNonce, setSlotRefreshNonce] = useState(0);
  const [bookingToken, setBookingToken] = useState<string | null>(null);
  const [bookedMeeting, setBookedMeeting] = useState<BookingConfirmationData | null>(null);
  const [bookingSubmitting, setBookingSubmitting] = useState(false);
  const [bookingError, setBookingError] = useState("");
  const [nativeAvailability, setNativeAvailability] = useState({ unavailable: false, hasSlots: true, loading: false });
  const bookingCopy = getBookingRunnerCopy(language);
  const bookingCfg = schema.leadScreen.calendarBooking;
  const bookingSlugOrId = siteSlug || siteId || "";
  const effectiveLeadSubStep: "contact" | "calendar" =
    leadPreviewStep && !live ? leadPreviewStep : leadSubStep;
  const forced = screen === "start" || screen === "lead" || screen === "thanks" ? screen : screen ? "step" : null;
  const shownPhase = forced ?? phase;
  const step = forced && forced === "step" ? schema.steps.find((item) => item.id === screen) ?? schema.steps[index] : schema.steps[index];
  const total = schema.steps.length;
  const progress = shownPhase === "start" ? 0 : shownPhase === "thanks" ? 1 : (Math.min(index, total) + (shownPhase === "lead" ? 1 : 0)) / (total + 1);
  const estimate = useMemo(() => priceOf(schema, answers), [schema, answers]);
  const hasAnswers = Object.keys(answers).length > 0;
  const computed = useMemo(
    () => computeQuizResult(schema, answers, { useSampleFallback: !live && !hasAnswers }),
    [schema, answers, live, hasAnswers],
  );

  function trackFunnelEvent(
    eventType: "start_view" | "quiz_start" | "step_view" | "step_answer" | "preloader_view" | "contact_view",
    options?: {
      stepId?: string;
      stepIndex?: number;
      metadata?: Record<string, unknown>;
      dedupe?: boolean;
    },
  ) {
    if (!siteId || typeof window === "undefined") return;
    if (
      !shouldTrackQuizEvent({
        live,
        editable,
        forced: Boolean(forced),
        embedded,
        inIframe: isInIframe(),
        search: window.location.search,
        userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
      })
    ) {
      return;
    }
    const dedupeKey = `${eventType}:${options?.stepId ?? ""}`;
    if (options?.dedupe !== false) {
      if (sentEventsRef.current.has(dedupeKey)) return;
      sentEventsRef.current.add(dedupeKey);
    }
    void sendEvent(siteId, eventType, {
      stepId: options?.stepId,
      stepIndex: options?.stepIndex,
      metadata: options?.metadata,
    });
  }

  useEffect(() => {
    if (!siteId || !live || editable || forced) return;
    if (ensureFreshQuizSession(siteId)) {
      sentEventsRef.current.clear();
    }
    getQuizSessionStartedAt(siteId);
    getQuizSessionUtm(siteId);
    trackFunnelEvent("start_view", { stepId: "start", stepIndex: 0 });
    if (!schema.startScreen.enabled) {
      trackFunnelEvent("quiz_start", { stepId: "start", stepIndex: 0 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, editable, forced, siteId]);

  useEffect(() => {
    if (!siteId || !live || editable || forced) return;
    if (shownPhase === "step" && step) {
      const stepIdx = schema.steps.findIndex((item) => item.id === step.id);
      trackFunnelEvent("step_view", {
        stepId: step.id,
        stepIndex: stepIdx >= 0 ? stepIdx : index,
      });
    } else if (shownPhase === "lead" && calculating) {
      trackFunnelEvent("preloader_view", {
        stepId: "preloader",
        stepIndex: schema.steps.length,
      });
    } else if (shownPhase === "lead" && !calculating) {
      trackFunnelEvent("contact_view", {
        stepId: "contact",
        stepIndex: schema.steps.length,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, editable, forced, siteId, shownPhase, step?.id, calculating]);

  useEffect(() => {
    return () => {
      if (calcTimerRef.current !== null) {
        window.clearTimeout(calcTimerRef.current);
        calcTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (live && !editable && !forced && phase !== "thanks") {
      clearStaleThankYouParam();
      captureMetaAttributionFromLocation();
    }
    // Only on initial live mount so a reload with ?thank-you=1 cleans the URL without firing Lead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, editable, forced]);

  useEffect(() => {
    setMessenger((current) => {
      const first = channels[0]?.id ?? "";
      if (!channelPicked.current) return first;
      return channels.some((item) => item.id === current) ? current : first;
    });
  }, [channels]);

  useEffect(() => {
    if (!calcPreview) return;
    const startTimer = window.setTimeout(() => setCalculating(true), 0);
    const timer = window.setTimeout(() => setCalculating(false), resolveCalculating(schema.calculatingScreen, language).durationMs);
    return () => {
      window.clearTimeout(startTimer);
      window.clearTimeout(timer);
    };
    // Проигрывание запускает только кнопка в инспекторе, не правка текста.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calcPreview]);

  useEffect(() => {
    if (screen) return;
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (!step || shownPhase !== "step") return;
      if (event.key === "Enter") {
        if (step.type === "file" || step.type === "date") {
          if (stepCanContinue(step, answers[step.id])) goNext(step.type === "file" ? step.options[0]?.id : undefined);
          return;
        }
        goNext(answers[step.id]?.optionIds[0]);
        return;
      }
      if (step.type === "file" || step.type === "date" || step.type === "text_input" || step.type === "range_slider") return;
      const digit = Number(event.key);
      const option = step.options[digit - 1];
      if (digit >= 1 && digit <= 9 && option) choose(option.id, !stepAllowsMultiple(step));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function choose(optionId: string, advance: boolean) {
    if (!step) return;
    const multiple = stepAllowsMultiple(step);
    setAnswers((current) => {
      const previous = current[step.id] ?? { optionIds: [], text: "", value: step.sliderConfig.defaultValue };
      const optionIds = multiple
        ? previous.optionIds.includes(optionId)
          ? previous.optionIds.filter((id) => id !== optionId)
          : [...previous.optionIds, optionId]
        : [optionId];
      return { ...current, [step.id]: { ...previous, optionIds } };
    });
    if (advance && !multiple && !forced) window.setTimeout(() => goNext(optionId), 220);
  }

  function goNext(optionId?: string) {
    if (!step) return;
    const option = step.options.find((item) => item.id === optionId);
    const jump = option?.nextStepId ? schema.steps.findIndex((item) => item.id === option.nextStepId) : -1;
    const next = jump >= 0 ? jump : index + 1;
    const currentAnswer = answers[step.id];
    const effectiveOptionIds = optionId && (!currentAnswer || !currentAnswer.optionIds.includes(optionId) || !stepAllowsMultiple(step))
      ? stepAllowsMultiple(step)
        ? [...(currentAnswer?.optionIds ?? []), optionId]
        : [optionId]
      : (currentAnswer?.optionIds ?? []);
    const optionLabels = effectiveOptionIds
      .map((id) => step.options.find((item) => item.id === id)?.label?.trim() ?? "")
      .filter(Boolean);
    const answerText = currentAnswer?.file
      ? currentAnswer.file.name
      : currentAnswer?.text?.trim() || (step.type === "range_slider" && currentAnswer ? String(currentAnswer.value) : "");
    const stepIdx = schema.steps.findIndex((item) => item.id === step.id);
    trackFunnelEvent("step_answer", {
      stepId: step.id,
      stepIndex: stepIdx >= 0 ? stepIdx : index,
      dedupe: false,
      metadata: {
        ...(effectiveOptionIds.length > 0 ? { optionIds: effectiveOptionIds } : {}),
        ...(optionLabels.length > 0 ? { optionLabels } : {}),
        ...(answerText ? { answerText: answerText.slice(0, 120) } : {}),
      },
    });
    if (next >= schema.steps.length) {
      setPhase("lead");
      const custom = schema.calculatingScreen?.enabled === true;
      const legacy = !custom && schema.resultPreview.enabled && schema.resultPreview.loader.enabled;
      if (!forced && (custom || legacy)) {
        setCalculating(true);
        const wait = custom ? resolveCalculating(schema.calculatingScreen, language).durationMs : schema.resultPreview.loader.durationMs;
        if (calcTimerRef.current !== null) window.clearTimeout(calcTimerRef.current);
        calcTimerRef.current = window.setTimeout(() => {
          calcTimerRef.current = null;
          setCalculating(false);
        }, wait);
      }
    } else setIndex(next);
  }

  useEffect(() => {
    return () => {
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    };
  }, []);

  function clearFieldError(field: ContactFieldKey) {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    setSubmitError("");
  }

  function focusInvalidField(field: ContactFieldKey) {
    focusNonceRef.current += 1;
    const nextNonce = focusNonceRef.current;
    setShakeField(null);
    setFocusRequest({ field, nonce: nextNonce });
    window.requestAnimationFrame(() => {
      setShakeField(field);
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
      shakeTimerRef.current = window.setTimeout(() => setShakeField(null), 280);
    });
  }

  async function submit() {
    const lead = schema.leadScreen;
    const selectedChannel = lead.askMessenger ? (channels.find((item) => item.id === messenger) ?? channels[0] ?? null) : null;
    const contactFields = resolveContactFieldRequirements(lead, selectedChannel);
    const nextErrors: ContactFieldErrors = {};
    if (lead.askName && lead.nameRequired && name.trim().length < 2) {
      nextErrors.name = dict.validationNameRequired;
    }
    if (lead.askPhone) {
      if (lead.phoneMaskEnabled) {
        const hasPhoneInput = phone.replace(/\D/g, "").length > 0;
        if ((lead.phoneRequired || hasPhoneInput) && !isValidPhoneForCountry(phone, phoneCountry)) {
          nextErrors.phone = dict.validationPhoneRequired;
        }
      } else if (lead.phoneRequired && phone.trim().length < 6) {
        nextErrors.phone = dict.validationPhoneRequired;
      }
    }
    if (contactFields.showEmail) {
      const hasEmailInput = email.trim().length > 0;
      if ((contactFields.emailRequired || hasEmailInput) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        nextErrors.email = dict.validationEmailRequired;
      }
    }
    const firstInvalid = (["name", "phone", "email"] as const).find((key) => Boolean(nextErrors[key]));
    if (firstInvalid) {
      setFieldErrors(nextErrors);
      setSubmitError("");
      focusInvalidField(firstInvalid);
      return;
    }

    const isInlineNative = Boolean(
      bookingCfg?.enabled &&
      bookingCfg.provider === "google_native" &&
      bookingCfg.displayMode === "inline",
    );
    if (
      isInlineNative &&
      live &&
      bookingCfg?.optionalSlot === false &&
      !selectedSlot &&
      !nativeAvailability.unavailable &&
      nativeAvailability.hasSlots
    ) {
      setBookingError(bookingCopy.slotRequiredError);
      return;
    }

    setFieldErrors({});
    setBookingError("");
    if (!live || !siteId) {
      if (bookingCfg?.enabled && bookingCfg.displayMode === "after_contact") {
        setLeadSubStep("calendar");
        return;
      }
      if (isInlineNative && bookingCfg && selectedSlot) {
        setBookedMeeting({
          provider: "google_native",
          startAt: selectedSlot.startIso,
          endAt: selectedSlot.endIso,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          title: bookingCfg.eventTitleTemplate || siteTitle,
          durationMinutes: bookingCfg.durationMinutes ?? 30,
        });
      }
      setPhase("thanks");
      return;
    }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSending(true);
    setSubmitError("");
    const submittedPhone = lead.askPhone && lead.phoneMaskEnabled
      ? normalizePhoneForSubmit(phone, phoneCountry)
      : phone;
    const visitorTz = (() => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      } catch {
        return "UTC";
      }
    })();
    const leadEventId = generateMetaEventId();
    const scheduleEventId = isInlineNative && selectedSlot ? generateMetaEventId() : undefined;
    const metaAttribution = collectClientMetaAttribution({
      eventId: leadEventId,
      ...(scheduleEventId ? { scheduleEventId } : {}),
    });
    const payload = {
      siteId,
      name,
      phone: submittedPhone,
      email: contactFields.showEmail ? email.trim() : "",
      messenger: lead.askMessenger ? selectedChannel?.label ?? "" : "",
      answers: schema.steps.map((item) => {
        const answer = answers[item.id];
        return {
          stepId: item.id,
          question: item.title,
          answer: answerLabel(item, answer, language),
          value: answer?.value ?? null,
          optionIds: answer?.optionIds ?? [],
          ...(answer?.file ? { fileUrl: answer.file.url, fileName: answer.file.name, fileSize: answer.file.size, mimeType: answer.file.mimeType } : {}),
        };
      }),
      result: schema.calculator.enabled ? { label: schema.calculator.label, amount: estimate, currency: schema.calculator.currency } : null,
      bonusTitle: resolveSubmittedBonus(schema),
      pageUrl: window.location.href,
      utm: getQuizSessionUtm(siteId),
      referrer: document.referrer,
      device: detectDeviceType(),
      sessionId: getQuizSessionId(siteId),
      elapsedMs: Math.max(0, Date.now() - getQuizSessionStartedAt(siteId)),
      metaAttribution,
      ...(isInlineNative && selectedSlot
        ? { bookingSlot: { startIso: selectedSlot.startIso, timezone: visitorTz } }
        : {}),
    };
    let response: Response;
    try {
      response = await fetch("/api/sites/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    } catch {
      submittingRef.current = false;
      setSending(false);
      setSubmitError(dict.submitError);
      return;
    }
    const respData = (await response.json().catch(() => null)) as {
      ok?: boolean;
      code?: string;
      error?: string;
      bookingToken?: string;
      booking?: BookingConfirmationData;
    } | null;
    setSending(false);
    if (!response.ok) {
      submittingRef.current = false;
      if (response.status === 409 && respData?.code === "SLOT_TAKEN") {
        setSelectedSlot(null);
        setSlotRefreshNonce((n) => n + 1);
        setBookingError(bookingCopy.slotTakenError);
        return;
      }
      setSubmitError(dict.submitError);
      return;
    }
    if (live && !editable && !leadTrackedRef.current) {
      leadTrackedRef.current = true;
      trackLeadConversion({ siteTitle, eventId: leadEventId });
    }
    if (live && !editable && respData?.booking && scheduleEventId && !scheduleTrackedRef.current) {
      scheduleTrackedRef.current = true;
      trackScheduleConversion({ siteTitle, eventId: scheduleEventId });
    }
    // Rotate session after successful submission so any subsequent replay starts fresh
    if (siteId) {
      resetQuizSession(siteId);
      sentEventsRef.current.clear();
    }
    if (respData?.booking) {
      setBookedMeeting(respData.booking);
    }
    if (bookingCfg?.enabled && bookingCfg.displayMode === "after_contact") {
      setBookingToken(respData?.bookingToken ?? null);
      setLeadSubStep("calendar");
      submittingRef.current = false;
      return;
    }
    setPhase("thanks");
  }

  async function submitBookingStep(externalEvent?: ExternalBookingEventData) {
    if (!bookingCfg?.enabled) {
      setPhase("thanks");
      return;
    }
    const visitorTz = (() => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      } catch {
        return "UTC";
      }
    })();

    if (!live || !bookingSlugOrId) {
      setBookedMeeting({
        provider: bookingCfg.provider,
        startAt: selectedSlot?.startIso || externalEvent?.startAt || "",
        endAt: selectedSlot?.endIso || externalEvent?.endAt || null,
        timezone: visitorTz,
        meetUrl: externalEvent?.meetUrl ?? null,
        eventUrl: externalEvent?.eventUrl ?? null,
        title: bookingCfg.eventTitleTemplate || siteTitle,
        durationMinutes: bookingCfg.durationMinutes ?? 30,
      });
      setPhase("thanks");
      return;
    }

    if (bookingCfg.provider === "google_native" && !selectedSlot) {
      setBookingError(bookingCopy.slotRequiredError);
      return;
    }

    setBookingSubmitting(true);
    setBookingError("");

    const submittedPhone = schema.leadScreen.askPhone && schema.leadScreen.phoneMaskEnabled
      ? normalizePhoneForSubmit(phone, phoneCountry)
      : phone;

    const scheduleEventId = generateMetaEventId();
    const leadEventId = !leadTrackedRef.current ? generateMetaEventId() : undefined;
    const metaAttribution = collectClientMetaAttribution({
      eventId: leadEventId ?? scheduleEventId,
      scheduleEventId,
    });

    const payload = {
      ...(bookingToken ? { bookingToken } : {}),
      timezone: visitorTz,
      name: externalEvent?.inviteeName || name,
      email: externalEvent?.inviteeEmail || email,
      phone: submittedPhone,
      messenger: schema.leadScreen.askMessenger ? (channels.find((item) => item.id === messenger)?.label ?? "") : "",
      ...(bookingCfg.provider === "google_native"
        ? { slotStartIso: selectedSlot?.startIso }
        : {
            startAt: externalEvent?.startAt,
            endAt: externalEvent?.endAt,
            meetUrl: externalEvent?.meetUrl,
            eventUrl: externalEvent?.eventUrl,
          }),
      answers: schema.steps.map((item) => {
        const answer = answers[item.id];
        return {
          stepId: item.id,
          question: item.title,
          answer: answerLabel(item, answer, language),
          value: answer?.value ?? null,
          optionIds: answer?.optionIds ?? [],
        };
      }),
      pageUrl: typeof window !== "undefined" ? window.location.href : "",
      utm: siteId ? getQuizSessionUtm(siteId) : {},
      device: detectDeviceType(),
      metaAttribution,
    };

    try {
      const response = await fetch(`/api/funnels/${encodeURIComponent(bookingSlugOrId)}/booking`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        error?: string;
        booking?: BookingConfirmationData;
      } | null;

      if (!response.ok) {
        if (response.status === 409 && data?.code === "SLOT_TAKEN") {
          setSelectedSlot(null);
          setSlotRefreshNonce((n) => n + 1);
          setBookingError(bookingCopy.slotTakenError);
          setBookingSubmitting(false);
          return;
        }
        setBookingError(data?.error || dict.submitError);
        setBookingSubmitting(false);
        return;
      }

      if (data?.booking) setBookedMeeting(data.booking);
      if (live && !editable && !leadTrackedRef.current && leadEventId) {
        leadTrackedRef.current = true;
        trackLeadConversion({ siteTitle, eventId: leadEventId });
      }
      if (live && !editable && !scheduleTrackedRef.current) {
        scheduleTrackedRef.current = true;
        trackScheduleConversion({ siteTitle, eventId: scheduleEventId });
      }
      setPhase("thanks");
    } catch {
      setBookingError(dict.submitError);
    } finally {
      setBookingSubmitting(false);
    }
  }

  function patchStep(stepId: string, updater: (currentStep: QuizStep) => QuizStep) {
    onSchemaChange?.((current) => ({
      ...current,
      steps: current.steps.map((item) => (item.id === stepId ? updater(item) : item)),
    }));
  }

  function patchConsultant(patch: Partial<QuizConsultant>) {
    onSchemaChange?.((current) => ({
      ...current,
      consultant: { ...current.consultant, ...patch },
    }));
  }

  function patchLead(patch: Partial<QuizSchema["leadScreen"]>) {
    onSchemaChange?.((current) => ({
      ...current,
      leadScreen: { ...current.leadScreen, ...patch },
    }));
  }

  function patchThanks(patch: Partial<QuizSchema["thankYouScreen"]>) {
    onSchemaChange?.((current) => ({
      ...current,
      thankYouScreen: { ...current.thankYouScreen, ...patch },
    }));
  }

  function patchGift(giftId: string, patch: Partial<QuizGift>) {
    onSchemaChange?.((current) => ({
      ...current,
      giftsConfig: {
        ...current.giftsConfig,
        items: current.giftsConfig.items.map((item) => (item.id === giftId ? { ...item, ...patch } : item)),
      },
    }));
  }

  function patchChannelLabel(channelId: string, label: string) {
    onSchemaChange?.((current) => {
      const lang = normalizeSiteLanguage(current.language);
      const currentOptions = resolveMessengerOptions(current.leadScreen, lang);
      const nextOptions = currentOptions.map((item) =>
        item.id === channelId ? { ...item, label: label.slice(0, 32) } : item,
      );
      const defaults = defaultMessengerOptions(lang);
      const channelUpdate = sameMessengerOptions(nextOptions, defaults)
        ? { messengerOptions: undefined, messengers: defaults.map((item) => item.id) }
        : { messengerOptions: nextOptions, messengers: nextOptions.map((item) => item.id) };
      return {
        ...current,
        leadScreen: { ...current.leadScreen, ...channelUpdate },
      };
    });
  }

  const resolved = shownPhase === "step" && step ? resolveConsultant(schema.consultant, step, !live) : null;
  const tone = noteTone(theme.preset);
  const shellClass = `${embedded ? "relative flex min-h-full min-w-0 flex-1 flex-col overflow-x-clip" : "relative flex min-h-[100svh] flex-col overflow-x-clip"} quiz-canvas`;
  const canvas = canvasStyle(theme, palette);
  const foot = <QuizSiteFooter schema={schema} theme={theme} phase={shownPhase} embedded={embedded} hideBadge={hideBadge} siteSlug={siteSlug} />;
  const hasCustomFooter = schema.footer?.enabled === true;
  function stage(screenNode: ReactNode) {
    if (!embedded) return <div lang={language} dir={dir} className="@container/quiz overflow-x-clip">{screenNode}{hasCustomFooter || shownPhase === "start" ? foot : null}</div>;
    return (
      <div lang={language} dir={dir} className="@container/quiz relative h-full min-h-0 overflow-x-clip overflow-y-auto">
        <div className="flex min-h-full flex-col">{screenNode}{hasCustomFooter || shownPhase === "start" ? foot : null}</div>
      </div>
    );
  }
  if (shownPhase === "start") {
    return stage(
      <div className={shellClass} style={canvas}>
        <StartScreen
          schema={schema}
          theme={theme}
          siteTitle={siteTitle}
          compact={compact}
          framed={embedded}
          pinnedSplit={embedded && !compact}
          onStart={() => {
            setPhase(schema.steps.length > 0 ? "step" : "lead");
            trackFunnelEvent("quiz_start", { stepId: "start", stepIndex: 0 });
          }}
          onSchemaChange={onSchemaChange}
        />
      </div>,
    );
  }

  const firstGift = schema.giftsConfig.items[0];
  const bonusTitle = schema.giftsConfig.showInProgress
    ? schema.giftsConfig.items.map((item) => item.title.trim()).find(Boolean) ?? null
    : null;

  const shell = (
    <div className={shellClass} style={canvas}>
      <div className="h-1 w-full" style={{ background: palette.line }}>
        <div className="h-full" style={{ width: `${Math.round(progress * 100)}%`, background: palette.accent }} />
      </div>
      <div className={`mx-auto flex w-full flex-1 flex-col px-5 pt-8 @min-[640px]/quiz:pt-14 ${hasCustomFooter ? "pb-8 @min-[640px]/quiz:pb-14" : "pb-2 @min-[640px]/quiz:pb-4"} ${resolved ? "max-w-xl lg:max-w-4xl" : "max-w-xl"}`}>
        {theme.logoUrl ? <img src={theme.logoUrl} alt="" className="mb-8 max-h-8 w-auto max-w-full object-contain sm:max-h-9" /> : null}
        {shownPhase === "step" && step ? (
          <Question
            step={step}
            language={language}
            index={schema.steps.findIndex((item) => item.id === step.id)}
            total={total}
            answer={answers[step.id]}
            palette={palette}
            bonusTitle={bonusTitle}
            onBonusTitleChange={editable && firstGift ? (nextTitle) => patchGift(firstGift.id, { title: nextTitle }) : undefined}
            onChoose={choose}
            siteId={siteId}
            dark={theme.preset === "dark_premium"}
            onText={(value) => setAnswers((current) => ({ ...current, [step.id]: { optionIds: [], text: value, value: 0 } }))}
            onSlide={(value) => setAnswers((current) => ({ ...current, [step.id]: { optionIds: [], text: "", value } }))}
            onFile={(file) => setAnswers((current) => ({ ...current, [step.id]: { optionIds: [], text: file.name, value: 0, file } }))}
            onClearFile={() => setAnswers((current) => ({ ...current, [step.id]: { optionIds: [], text: "", value: 0 } }))}
            onBack={() => { if (index === 0 && schema.startScreen.enabled) setPhase("start"); else setIndex(Math.max(0, index - 1)); }}
            onNext={(optionId) => goNext(optionId)}
            canBack={!forced && (index > 0 || schema.startScreen.enabled)}
            consultant={resolved}
            framed={embedded}
            stepId={step.id}
            tone={tone}
            compact={compact}
            editable={editable}
            onStepChange={(updater) => patchStep(step.id, updater)}
            onConsultantChange={patchConsultant}
          />
        ) : null}
        {shownPhase === "lead" && calculating ? (
          schema.calculatingScreen?.enabled ? (
            <div className="quiz-reveal flex min-h-0 flex-1 flex-col">
              <CalculatingScreen config={schema.calculatingScreen} palette={palette} language={language} />
            </div>
          ) : (
            <CalculationLoader steps={schema.resultPreview.loader.steps} palette={palette} />
          )
        ) : null}
        {shownPhase === "lead" && !calculating ? (
          <div className="quiz-reveal flex min-h-0 flex-1 flex-col">
          <Lead
            schema={schema}
            language={language}
            theme={theme}
            palette={palette}
            result={computed}
            compact={compact}
            editable={editable}
            name={name}
            phone={phone}
            phoneCountry={phoneCountry}
            email={email}
            messenger={messenger}
            fieldErrors={fieldErrors}
            submitError={submitError}
            shakeField={shakeField}
            focusRequest={focusRequest}
            sending={sending}
            live={live}
            siteSlugOrId={bookingSlugOrId}
            leadSubStep={effectiveLeadSubStep}
            selectedSlot={selectedSlot}
            slotRefreshNonce={slotRefreshNonce}
            bookingSubmitting={bookingSubmitting}
            bookingError={bookingError}
            onSelectSlot={(slot) => { setSelectedSlot(slot); setBookingError(""); }}
            onNativeAvailabilityChange={setNativeAvailability}
            onSubmitBooking={(evt) => void submitBookingStep(evt)}
            onSkipBooking={() => setPhase("thanks")}
            onBackFromCalendar={() => setLeadSubStep("contact")}
            onName={(value) => { setName(value); clearFieldError("name"); }}
            onPhone={(value) => { setPhone(value); clearFieldError("phone"); }}
            onPhoneCountryChange={(nextCountry) => { handlePhoneCountryChange(nextCountry); clearFieldError("phone"); }}
            onEmail={(value) => { setEmail(value); clearFieldError("email"); }}
            onMessenger={(value) => {
              channelPicked.current = true;
              setMessenger(value);
              const nextChannel = channels.find((item) => item.id === value) ?? null;
              const nextFields = resolveContactFieldRequirements(schema.leadScreen, nextChannel);
              if (!nextFields.showEmail || (!nextFields.emailRequired && !email.trim())) {
                clearFieldError("email");
              }
            }}
            onBack={() => { setCalculating(false); setPhase("step"); setIndex(Math.max(0, schema.steps.length - 1)); }}
            onSubmit={() => void submit()}
            onLeadChange={patchLead}
            onConsultantChange={patchConsultant}
            onGiftChange={patchGift}
            onChannelLabelChange={patchChannelLabel}
            onPreviewTextChange={(patch) =>
              onSchemaChange?.((current) => ({
                ...current,
                resultPreview: { ...current.resultPreview, ...patch },
              }))
            }
          />
          </div>
        ) : null}
        {shownPhase === "thanks" ? (
          <Thanks
            schema={schema}
            language={language}
            theme={theme}
            palette={palette}
            result={computed}
            compact={compact}
            editable={editable}
            live={live}
            siteTitle={siteTitle}
            booking={bookedMeeting}
            hintChannel={live ? (schema.leadScreen.askMessenger ? channels.find((item) => item.id === messenger) ?? null : null) : (schema.leadScreen.askMessenger ? channels.find((item) => item.id === messenger) ?? channels[0] ?? null : null)}
            onThanksChange={patchThanks}
            onSchemaChange={onSchemaChange}
          />
        ) : null}
      </div>
      {!hasCustomFooter ? foot : null}
    </div>
  );
  return stage(shell);
}

const RAIL = {
  dark: { line: "rgba(255,255,255,0.07)", quiet: "rgba(255,255,255,0.55)", strong: "rgba(255,255,255,0.90)", chip: "rgba(255,255,255,0.04)", chipLine: "rgba(255,255,255,0.08)", track: "rgba(255,255,255,0.15)" },
  light: { line: "rgba(9,9,11,0.07)", quiet: "rgba(9,9,11,0.55)", strong: "rgba(9,9,11,0.90)", chip: "rgba(9,9,11,0.03)", chipLine: "rgba(9,9,11,0.08)", track: "rgba(9,9,11,0.15)" },
  warm: { line: "rgba(28,25,23,0.09)", quiet: "rgba(28,25,23,0.55)", strong: "rgba(28,25,23,0.90)", chip: "rgba(28,25,23,0.04)", chipLine: "rgba(28,25,23,0.10)", track: "rgba(28,25,23,0.15)" },
} as const;

function StepRail({
  index,
  total,
  bonusTitle,
  palette,
  tone,
  language,
  editable = false,
  onBonusTitleChange,
}: {
  index: number;
  total: number;
  bonusTitle: string | null;
  palette: ReturnType<typeof quizPalette>;
  tone: ReturnType<typeof noteTone>;
  language: SiteLanguage;
  editable?: boolean;
  onBonusTitleChange?: (next: string) => void;
}) {
  const dict = getSiteDictionary(language);
  const ink = RAIL[tone];
  const last = index >= total - 1;
  const ahead = Math.max(1, total - index);
  const prefix = last ? dict.lastStepPrefix : formatStepsLeftPrefix(ahead, language);
  const done = total > 0 ? Math.round(((index + 1) / total) * 100) : 0;
  const Icon = last ? Gift : Lock;
  return (
    <div className="mb-6 flex flex-col items-start gap-2 border-b pb-5 @min-[640px]/quiz:mb-7 @min-[640px]/quiz:flex-row @min-[640px]/quiz:items-center @min-[640px]/quiz:justify-between" style={{ borderColor: ink.line }}>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <p className="shrink-0 text-[12px] font-medium tracking-wide" style={{ color: ink.quiet }}><span>{formatStepOfTotal(index + 1, total, language)}</span></p>
        <div className="flex max-w-full flex-wrap items-center gap-1" aria-hidden="true">
          {Array.from({ length: total }, (_, mark) => (
            <span key={mark} className="h-1 w-4 rounded-full" style={{ background: palette.accent, opacity: mark <= index ? 1 : 0.12 }} />
          ))}
        </div>
      </div>
      {bonusTitle ? (
        <div className="inline-flex w-full max-w-full items-center gap-2.5 rounded-full px-3 py-1.5 @min-[640px]/quiz:w-fit" style={{ background: ink.chip, border: `1px solid ${ink.chipLine}` }}>
          <Icon size={13} strokeWidth={1.75} className="shrink-0" color={palette.accent} style={{ opacity: last ? 1 : 0.8 }} />
          <p className="min-w-0 break-words text-[12px] leading-4">
            <span style={{ color: ink.quiet }}>{prefix}</span>
            <InlineEditableText
              inline
              editable={editable && Boolean(onBonusTitleChange)}
              value={bonusTitle}
              placeholder="Название бонуса..."
              ariaLabel="Название бонуса"
              onChange={onBonusTitleChange}
              className="font-medium"
              style={{ color: ink.strong }}
            />
          </p>
          <span className="hidden h-1 w-8 shrink-0 overflow-hidden rounded-full @min-[640px]/quiz:block" aria-hidden="true" style={{ background: ink.track }}>
            <span className="block h-full rounded-full" style={{ width: `${done}%`, background: palette.accent }} />
          </span>
        </div>
      ) : null}
    </div>
  );
}

function Question(props: {
  step: QuizStep;
  language: SiteLanguage;
  index: number;
  total: number;
  answer?: Answer;
  palette: ReturnType<typeof quizPalette>;
  bonusTitle: string | null;
  onBonusTitleChange?: (next: string) => void;
  siteId?: string;
  dark: boolean;
  onChoose: (id: string, advance: boolean) => void;
  onText: (value: string) => void;
  onSlide: (value: number) => void;
  onFile: (file: AnswerFile) => void;
  onClearFile: () => void;
  onBack: () => void;
  onNext: (optionId?: string) => void;
  canBack: boolean;
  consultant: ReturnType<typeof resolveConsultant>;
  framed: boolean;
  stepId: string;
  tone: ReturnType<typeof noteTone>;
  compact: boolean;
  editable?: boolean;
  onStepChange?: (updater: (currentStep: QuizStep) => QuizStep) => void;
  onConsultantChange?: (patch: Partial<QuizConsultant>) => void;
}) {
  const { step, palette, language } = props;
  const editable = Boolean(props.editable && props.onStepChange);
  const dict = getSiteDictionary(language);
  const selected = new Set(props.answer?.optionIds ?? []);
  const multiple = stepAllowsMultiple(step);
  const cards = stepShowsCards(step);
  const manual = step.type === "file" || step.type === "date";
  const needsNext = multiple || step.type === "text_input" || step.type === "range_slider";
  const filled = step.type === "file" ? Boolean(props.answer?.file?.url) : step.type === "date" ? dateComplete(step, props.answer) : false;
  const skip = manual && !step.required && !filled;
  const note = props.consultant ? (
    <ConsultantHost
      resolved={props.consultant}
      palette={palette}
      compact={props.compact}
      framed={props.framed}
      stepId={props.stepId}
      variant="card"
      tone={props.tone}
      language={language}
      editable={editable}
      maxTextLength={step.helper.mode === "ai_avatar" ? 500 : 180}
      onNameChange={props.onConsultantChange ? (name) => props.onConsultantChange!({ name: name.slice(0, 60) }) : undefined}
      onRoleChange={props.onConsultantChange ? (role) => props.onConsultantChange!({ role: role.slice(0, 80) }) : undefined}
      onTextChange={
        props.onStepChange
          ? (next) =>
              props.onStepChange!((currentStep) => {
                if (currentStep.helper.mode === "ai_avatar") {
                  return {
                    ...currentStep,
                    helper: {
                      ...currentStep.helper,
                      aiAvatar: { ...currentStep.helper.aiAvatar, script: next.slice(0, 500) },
                    },
                  };
                }
                const value = next.slice(0, 180);
                const follows =
                  !currentStep.helper.aiAvatar.script.trim() ||
                  currentStep.helper.aiAvatar.script === currentStep.helper.text ||
                  currentStep.helper.aiAvatar.script.trim() === currentStep.helper.text.trim();
                return {
                  ...currentStep,
                  expertTip: value,
                  helper: {
                    ...currentStep.helper,
                    text: value,
                    aiAvatar: {
                      ...currentStep.helper.aiAvatar,
                      script: follows ? value : currentStep.helper.aiAvatar.script,
                    },
                  },
                };
              })
          : undefined
      }
    />
  ) : null;
  const wide = Boolean(note) && !props.compact;
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <StepRail
        index={props.index}
        total={props.total}
        bonusTitle={props.bonusTitle}
        palette={palette}
        tone={props.tone}
        language={language}
        editable={editable}
        onBonusTitleChange={props.onBonusTitleChange}
      />
      <div className={wide ? "flex min-w-0 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(220px,300px)] lg:items-start lg:gap-x-6" : "flex min-w-0 flex-col"}>
      <div className={wide ? "min-w-0 lg:col-start-1 lg:row-start-1" : "min-w-0"}>
      <h2 className="break-words text-[26px] font-semibold tracking-tight @min-[640px]/quiz:text-3xl" style={{ lineHeight: 1.2 }}>
        <InlineEditableText
          multiline
          editable={editable}
          value={step.title}
          placeholder="Введите вопрос..."
          ariaLabel="Заголовок вопроса"
          onChange={(title) => props.onStepChange?.((currentStep) => ({ ...currentStep, title }))}
        />
      </h2>
      {step.subtitle || editable ? (
        <p className="mt-3 break-words leading-6" style={{ color: palette.muted }}>
          <InlineEditableText
            multiline
            editable={editable}
            value={step.subtitle}
            placeholder="Добавить пояснение..."
            ariaLabel="Пояснение к вопросу"
            onChange={(subtitle) => props.onStepChange?.((currentStep) => ({ ...currentStep, subtitle }))}
          />
        </p>
      ) : null}
      {multiple ? <p className="mt-2 text-xs font-medium" style={{ color: palette.muted }}><span>{dict.selectMultipleHint}</span></p> : null}
      </div>
      {note ? <div className={wide ? "mt-5 min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0" : "mt-5 min-w-0"}>{note}</div> : null}
      <div className={wide ? "min-w-0 lg:col-start-1 lg:row-start-2" : "min-w-0"}>
      <div className={note && !wide ? "mt-6" : "mt-8"}>
        {step.type === "text_input" ? (
          editable ? (
            <div className="flex min-h-12 w-full items-center border px-4 text-[16px] @min-[640px]/quiz:text-[15px]" style={{ borderColor: palette.line, borderRadius: palette.radius, color: palette.fg }}>
              <InlineEditableText
                editable
                value={step.placeholder}
                placeholder="Плейсхолдер поля ввода..."
                ariaLabel="Плейсхолдер поля ввода"
                onChange={(placeholder) => props.onStepChange?.((currentStep) => ({ ...currentStep, placeholder }))}
                className="w-full opacity-55"
              />
            </div>
          ) : (
            <input value={props.answer?.text ?? ""} placeholder={step.placeholder} onChange={(event) => props.onText(event.target.value)} className="h-12 w-full border bg-transparent px-4 text-[16px] outline-none @min-[640px]/quiz:text-[15px]" style={{ borderColor: palette.line, borderRadius: palette.radius, color: palette.fg }} />
          )
        ) : null}
        {step.type === "range_slider" ? (
          editable ? (
            <div className="grid gap-3">
              <span className="inline-flex flex-wrap items-baseline gap-1.5 text-2xl font-semibold">
                <span>{props.answer?.value ?? step.sliderConfig.defaultValue}</span>
                <InlineEditableText
                  inline
                  editable
                  value={step.sliderConfig.unit}
                  placeholder="ед."
                  ariaLabel="Единица измерения ползунка"
                  onChange={(unit) =>
                    props.onStepChange?.((currentStep) => ({
                      ...currentStep,
                      sliderConfig: { ...currentStep.sliderConfig, unit },
                    }))
                  }
                />
              </span>
              <QuizRange
                min={step.sliderConfig.min}
                max={step.sliderConfig.max}
                step={step.sliderConfig.step}
                value={props.answer?.value ?? step.sliderConfig.defaultValue}
                color={step.sliderColor || palette.accent}
                track={palette.bg.toLowerCase() === "#0a0a0c" ? "rgba(255,255,255,0.15)" : "rgba(24,24,27,0.12)"}
                onChange={props.onSlide}
              />
            </div>
          ) : (
            <label className="grid gap-3">
              <span className="text-2xl font-semibold">{`${props.answer?.value ?? step.sliderConfig.defaultValue} ${step.sliderConfig.unit}`}</span>
              <QuizRange
                min={step.sliderConfig.min}
                max={step.sliderConfig.max}
                step={step.sliderConfig.step}
                value={props.answer?.value ?? step.sliderConfig.defaultValue}
                color={step.sliderColor || palette.accent}
                track={palette.bg.toLowerCase() === "#0a0a0c" ? "rgba(255,255,255,0.15)" : "rgba(24,24,27,0.12)"}
                onChange={props.onSlide}
              />
            </label>
          )
        ) : null}
        {cards ? (
          <div className="@container/options">
            <div className={`grid grid-cols-2 items-stretch gap-2.5 @min-[640px]/quiz:gap-3 ${props.consultant || props.compact ? "" : "@min-[680px]/options:grid-cols-3"}`}>
              {step.options.map((option) => (
                <OptionCard
                  key={option.id}
                  label={option.label}
                  imageUrl={option.imageUrl}
                  active={selected.has(option.id)}
                  multiple={multiple}
                  palette={palette}
                  onChoose={() => props.onChoose(option.id, !multiple)}
                  editable={editable}
                  onLabelChange={(label) =>
                    props.onStepChange?.((currentStep) => ({
                      ...currentStep,
                      options: currentStep.options.map((entry) => (entry.id === option.id ? { ...entry, label } : entry)),
                    }))
                  }
                />
              ))}
            </div>
          </div>
        ) : null}
        {step.type === "file" ? (
          <FileDrop
            step={step}
            language={language}
            file={props.answer?.file}
            siteId={props.siteId}
            palette={palette}
            dark={props.dark}
            onFile={props.onFile}
            onClear={props.onClearFile}
            editable={editable}
            onHintChange={(next) =>
              props.onStepChange?.((currentStep) => {
                if (!next.trim()) {
                  const rest = { ...currentStep };
                  delete rest.fileHint;
                  return rest;
                }
                return { ...currentStep, fileHint: next };
              })
            }
          />
        ) : null}
        {step.type === "date" ? (
          <DateStep step={step} language={language} value={props.answer?.text ?? ""} palette={palette} dark={props.dark} onChange={props.onText} />
        ) : null}
        {!cards && step.type !== "text_input" && step.type !== "range_slider" && step.type !== "file" && step.type !== "date" ? (
          <div className="grid gap-3">
            {step.options.map((option) => {
              const active = selected.has(option.id);
              const optionStyle = { borderColor: active ? palette.accent : palette.line, background: active ? palette.card : "transparent", borderRadius: palette.radius };
              if (editable) {
                return (
                  <div key={option.id} className="flex items-start gap-3 border px-4 py-4 text-left transition-colors" style={optionStyle}>
                    <PickMark multiple={multiple} active={active} accent={palette.accent} line={palette.line} />
                    <span className="min-w-0 flex-1">
                      <InlineEditableText
                        multiline
                        editable
                        value={option.label}
                        placeholder="Вариант ответа..."
                        ariaLabel="Вариант ответа"
                        onChange={(label) =>
                          props.onStepChange?.((currentStep) => ({
                            ...currentStep,
                            options: currentStep.options.map((entry) => (entry.id === option.id ? { ...entry, label } : entry)),
                          }))
                        }
                        className="block break-words text-base font-medium"
                      />
                      {option.description.trim() ? (
                        <InlineEditableText
                          multiline
                          editable
                          value={option.description}
                          maxLength={MAX_OPTION_DESCRIPTION_LENGTH}
                          placeholder="Описание варианта..."
                          ariaLabel="Описание варианта"
                          onChange={(description) =>
                            props.onStepChange?.((currentStep) => ({
                              ...currentStep,
                              options: currentStep.options.map((entry) => (entry.id === option.id ? { ...entry, description } : entry)),
                            }))
                          }
                          className="mt-1 block break-words text-sm"
                          style={{ color: palette.muted }}
                        />
                      ) : null}
                    </span>
                  </div>
                );
              }
              return (
                <button key={option.id} type="button" onClick={() => props.onChoose(option.id, !multiple)} className="flex items-start gap-3 border px-4 py-4 text-left transition-colors" style={optionStyle}>
                  <PickMark multiple={multiple} active={active} accent={palette.accent} line={palette.line} />
                  <span className="min-w-0">
                    <span className="block break-words text-base font-medium">{option.label}</span>
                    {option.description.trim() ? <span className="mt-1 block break-words text-sm" style={{ color: palette.muted }}>{option.description}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      {props.consultant ? null : step.expertTip ? (
        <p className="mt-4 text-sm" style={{ color: palette.muted }}>
          <InlineEditableText
            multiline
            editable={editable}
            value={step.expertTip}
            maxLength={180}
            placeholder="Подсказка эксперта..."
            ariaLabel="Подсказка эксперта"
            onChange={(expertTip) =>
              props.onStepChange?.((currentStep) => ({
                ...currentStep,
                expertTip,
                helper: { ...currentStep.helper, text: expertTip },
              }))
            }
          />
        </p>
      ) : null}
      {props.canBack || needsNext || manual ? (
        <div className={`mt-4 flex items-center gap-3 ${props.canBack && (needsNext || manual) ? "justify-between" : props.canBack ? "justify-start" : "justify-end"}`}>
          {props.canBack ? <QuietBack color={palette.fg} label={dict.back} onClick={props.onBack} /> : null}
          {manual ? (
            skip ? (
              <button type="button" className="inline-flex min-h-[48px] items-center px-2 text-[15px] font-medium opacity-60 transition-opacity hover:opacity-100" style={{ color: palette.fg }} onClick={() => props.onNext(step.type === "file" ? step.options[0]?.id : undefined)}>
                <span>{dict.skip}</span>
              </button>
            ) : (
              <button type="button" disabled={!filled && step.required} className="inline-flex min-h-[48px] items-center justify-center px-8 text-[15px] font-semibold disabled:opacity-40" style={{ background: palette.accent, color: contrastInk(palette.accent), borderRadius: palette.radius }} onClick={() => props.onNext(step.type === "file" ? step.options[0]?.id : undefined)}>
                <span>{dict.next}</span>
              </button>
            )
          ) : null}
          {needsNext ? (
            <button type="button" className="inline-flex min-h-[48px] items-center justify-center px-8 text-[15px] font-semibold" style={{ background: palette.accent, color: contrastInk(palette.accent), borderRadius: palette.radius }} onClick={() => props.onNext(props.answer?.optionIds[0])}>
              <span>{dict.next}</span>
            </button>
          ) : null}
        </div>
      ) : null}
      </div>
      </div>
    </div>
  );
}

function QuizRange({
  min,
  max,
  step,
  value,
  color,
  track,
  onChange,
}: {
  min: number;
  max: number;
  step: number;
  value: number;
  color: string;
  track: string;
  onChange: (value: number) => void;
}) {
  const span = Math.max(max - min, 1);
  const pct = `${Math.min(100, Math.max(0, ((value - min) / span) * 100))}%`;
  return (
    <input
      type="range"
      className="quiz-range"
      min={min}
      max={max}
      step={step}
      value={value}
      aria-valuetext={`${value}`}
      style={{ "--quiz-slider": color, "--quiz-slider-track": track, "--quiz-slider-pct": pct } as CSSProperties}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  );
}

function FileDrop({
  step,
  language,
  file,
  siteId,
  palette,
  dark,
  onFile,
  onClear,
  editable = false,
  onHintChange,
}: {
  step: QuizStep;
  language: SiteLanguage;
  file?: AnswerFile;
  siteId?: string;
  palette: ReturnType<typeof quizPalette>;
  dark: boolean;
  onFile: (file: AnswerFile) => void;
  onClear: () => void;
  editable?: boolean;
  onHintChange?: (next: string) => void;
}) {
  const dict = getSiteDictionary(language);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState("");
  const accept = step.fileAccept ?? "any";
  const hint = step.fileHint?.trim() || dict.fileDropHint;
  const image = file && /^image\/(jpeg|png|webp)$/.test(file.mimeType);

  async function take(next: File | undefined) {
    if (!next || busy) return;
    const spec = answerFileSpec(next.name, accept);
    if (!spec) {
      setError(dict.fileInvalidFormat);
      return;
    }
    if (next.size > ANSWER_FILE_LIMIT) {
      setError(dict.fileTooLarge);
      return;
    }
    if (!siteId) {
      setError(dict.filePreviewOnly);
      return;
    }
    setBusy(true);
    setError("");
    const body = new FormData();
    body.set("file", next);
    body.set("siteId", siteId);
    body.set("accept", accept);
    const response = await fetch("/api/public/sites/upload-answer-file", { method: "POST", body });
    const payload = (await response.json().catch(() => null)) as { url?: string; name?: string; size?: number; mimeType?: string; error?: string } | null;
    setBusy(false);
    if (!response.ok || !payload?.url) {
      setError(payload?.error || dict.fileUploadError);
      return;
    }
    onFile({ url: payload.url, name: payload.name || next.name, size: payload.size || next.size, mimeType: payload.mimeType || spec.mime });
  }

  if (file) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border px-4 py-3" style={{ borderColor: palette.line, background: palette.card }}>
        {image ? <img src={file.url} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" /> : <FileText className="h-5 w-5 shrink-0" style={{ color: palette.muted }} />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{file.name}</span>
          <span className="mt-0.5 block text-xs" style={{ color: palette.muted }}>{formatLocalizedBytes(file.size, language)}</span>
        </span>
        <button type="button" aria-label={dict.fileRemoveAria} className="grid h-8 w-8 shrink-0 place-items-center rounded-full opacity-60 transition-opacity hover:opacity-100" style={{ color: palette.fg }} onClick={onClear}>
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  if (editable && onHintChange) {
    return (
      <div>
        <div
          className="flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-10 text-center transition-colors"
          style={{
            borderColor: dark ? "rgba(255,255,255,0.22)" : "rgba(24,24,27,0.18)",
            background: "transparent",
          }}
        >
          <UploadCloud className="h-6 w-6" style={{ color: palette.muted }} />
          <span className="mt-3 max-w-sm text-sm font-medium leading-5">
            <InlineEditableText
              multiline
              editable
              value={step.fileHint ?? ""}
              placeholder={dict.fileDropHint}
              ariaLabel="Подпись в зоне загрузки"
              renderDisplay={(val) => val.trim() || dict.fileDropHint}
              onChange={onHintChange}
              className="text-center"
            />
          </span>
          <span className="mt-1.5 text-xs" style={{ color: palette.muted }}>{answerFormatLine(accept, language)}</span>
        </div>
      </div>
    );
  }

  return (
    <div>
      <label
        className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-10 text-center transition-colors"
        style={{
          borderColor: drag ? palette.accent : dark ? "rgba(255,255,255,0.22)" : "rgba(24,24,27,0.18)",
          background: drag ? (dark ? "rgba(255,255,255,0.04)" : "rgba(24,24,27,0.03)") : "transparent",
        }}
        onDragOver={(event) => { event.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(event) => { event.preventDefault(); setDrag(false); void take(event.dataTransfer.files[0]); }}
      >
        {busy ? <Loader2 className="h-6 w-6 animate-spin" style={{ color: palette.muted }} /> : <UploadCloud className="h-6 w-6" style={{ color: palette.muted }} />}
        <span className="mt-3 max-w-sm text-sm font-medium leading-5">{busy ? dict.fileUploading : hint}</span>
        <span className="mt-1.5 text-xs" style={{ color: palette.muted }}>{answerFormatLine(accept, language)}</span>
        <input className="hidden" type="file" accept={answerAcceptAttribute(accept as FileAccept)} disabled={busy} onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ""; void take(picked); }} />
      </label>
      {error ? <p className="mt-3 text-sm" style={{ color: palette.accent }}><span>{error}</span></p> : null}
    </div>
  );
}

function DateStep({
  step,
  language,
  value,
  palette,
  dark,
  onChange,
}: {
  step: QuizStep;
  language: SiteLanguage;
  value: string;
  palette: ReturnType<typeof quizPalette>;
  dark: boolean;
  onChange: (value: string) => void;
}) {
  const dict = getSiteDictionary(language);
  const range = (step.dateMode ?? "single") === "range";
  const future = step.dateMinToday !== false;
  const min = future ? todayIso() : undefined;
  const { start, end } = dateParts(value);
  function commit(nextStart: string, nextEnd: string) {
    const safeStart = !nextStart || (min && nextStart < min) ? "" : nextStart;
    let safeEnd = !nextEnd || (min && nextEnd < min) ? "" : nextEnd;
    if (safeStart && safeEnd && safeEnd < safeStart) safeEnd = safeStart;
    onChange(safeStart || safeEnd ? `${safeStart}|${safeEnd}` : "");
  }
  const chips = future && !range
    ? [
        { label: dict.dateTomorrow, iso: shiftIso(todayIso(), 1) },
        { label: dict.dateInWeek, iso: shiftIso(todayIso(), 7) },
        { label: dict.dateThisMonth, iso: monthEndIso(todayIso()) },
      ]
    : [];
  return (
    <div>
      <div className={range ? "grid gap-3 sm:grid-cols-2" : ""}>
        <DateField label={range ? dict.dateFrom : ""} language={language} value={start} min={min} dark={dark} palette={palette} onChange={(next) => commit(next, end)} />
        {range ? <DateField label={dict.dateTo} language={language} value={end} min={start || min} dark={dark} palette={palette} onChange={(next) => commit(start, next)} /> : null}
      </div>
      {chips.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {chips.map((chip) => (
            <button key={chip.label} type="button" className="rounded-full border px-3 py-1.5 text-[13px] font-medium" style={{ borderColor: start === chip.iso ? palette.accent : palette.line, color: palette.fg }} onClick={() => commit(chip.iso, "")}>
              <span>{chip.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DateField({
  label,
  language,
  value,
  min,
  dark,
  palette,
  onChange,
}: {
  label: string;
  language: SiteLanguage;
  value: string;
  min?: string;
  dark: boolean;
  palette: ReturnType<typeof quizPalette>;
  onChange: (value: string) => void;
}) {
  const dict = getSiteDictionary(language);
  return (
    <label className="relative flex min-h-[56px] cursor-pointer items-center gap-3 border px-4" style={{ borderColor: palette.line, borderRadius: palette.radius, color: palette.fg, colorScheme: dark ? "dark" : "light" }}>
      <Calendar className="h-4 w-4 shrink-0" style={{ color: palette.muted }} />
      <span className="grid min-w-0">
        {label ? <span className="text-[11px] font-medium" style={{ color: palette.muted }}>{label}</span> : null}
        <span className={`text-[16px] font-medium ${value ? "" : "opacity-45"}`}>{value ? formatLocalizedDate(value, language) : dict.dateSelectPlaceholder}</span>
      </span>
      <input type="date" value={value} min={min} aria-label={label || dict.dateAria} className="absolute inset-0 cursor-pointer text-[16px] opacity-0" style={{ colorScheme: dark ? "dark" : "light" }} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function CalculatingScreen({ config, palette, language }: { config: QuizSchema["calculatingScreen"]; palette: ReturnType<typeof quizPalette>; language: SiteLanguage }) {
  const screen = resolveCalculating(config, language);
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const next = Math.min(1, (now - start) / screen.durationMs);
      setProgress(next);
      if (next < 1) frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [screen.durationMs, screen.title, screen.steps.join("|")]);
  const percent = Math.round(progress * 100);
  const active = progress >= 1 ? screen.steps.length : Math.floor(progress * screen.steps.length);
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-16">
      <div className="w-full max-w-[440px]">
        <div className="flex items-center gap-3">
          <div className="h-[3px] min-w-0 flex-1 overflow-hidden rounded-full" style={{ background: palette.line }}>
            <div className="h-full rounded-full" style={{ width: `${percent}%`, background: palette.accent }} />
          </div>
          <span className="w-11 text-right text-[13px] font-medium tabular-nums" style={{ color: palette.fg }}>{percent}%</span>
        </div>
        <h2 className="mt-6 text-[22px] font-semibold tracking-tight sm:text-[26px]"><span>{screen.title}</span></h2>
        <ul className="mt-6 grid gap-3">
          {screen.steps.map((step, index) => {
            const done = index < active;
            const current = index === active;
            return (
              <li key={`${step}-${index}`} className="flex items-center gap-3 text-[14px] leading-5" style={{ opacity: done || current ? 1 : 0.35 }}>
                <span className="grid h-4 w-4 shrink-0 place-items-center">
                  {done ? <Check className="h-3.5 w-3.5" color={palette.accent} strokeWidth={2.4} /> : <span className={`block h-1.5 w-1.5 rounded-full ${current ? "quiz-calc-dot" : ""}`} style={{ background: palette.accent }} />}
                </span>
                <span>{step}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

function QuietBack({ color, label, onClick }: { color: string; label: string; onClick: () => void }) {
  return (
    <button type="button" className="inline-flex cursor-pointer items-center gap-1.5 px-1 py-1.5 text-[13px] font-medium opacity-55 transition-opacity hover:opacity-95" style={{ color }} onClick={onClick}>
      <ArrowLeft className="h-3.5 w-3.5" />
      <span>{label}</span>
    </button>
  );
}

function OptionCard({
  label,
  imageUrl,
  active,
  multiple,
  palette,
  onChoose,
  editable = false,
  onLabelChange,
}: {
  label: string;
  imageUrl: string;
  active: boolean;
  multiple: boolean;
  palette: ReturnType<typeof quizPalette>;
  onChoose: () => void;
  editable?: boolean;
  onLabelChange?: (next: string) => void;
}) {
  const cardStyle = {
    background: palette.card,
    borderRadius: palette.radius,
    border: `1.5px solid ${active ? palette.accent : palette.line}`,
    boxShadow: active ? `0 0 0 3px color-mix(in srgb, ${palette.accent} 18%, transparent)` : undefined,
  };
  if (editable && onLabelChange) {
    return (
      <div className="group flex h-full w-full min-w-0 flex-col items-stretch justify-start overflow-hidden text-left transition-colors" style={cardStyle}>
        <span className="relative block aspect-[4/3] w-full shrink-0 overflow-hidden" style={{ background: palette.line }}>
          {imageUrl.trim() ? <img src={imageUrl} alt="" className="block h-full w-full object-cover" /> : null}
        </span>
        <span className="flex w-full flex-1 items-start gap-2 px-3 py-3">
          <PickMark multiple={multiple} active={active} accent={palette.accent} line={palette.line} />
          <InlineEditableText
            multiline
            editable
            value={label}
            placeholder="Название варианта..."
            ariaLabel="Название варианта"
            onChange={onLabelChange}
            className="min-w-0 flex-1 break-words text-[14px] font-medium leading-snug"
          />
        </span>
      </div>
    );
  }
  return (
    <button type="button" onClick={onChoose} className="group flex h-full w-full min-w-0 cursor-pointer flex-col items-stretch justify-start overflow-hidden text-left transition-colors" style={cardStyle}>
      <span className="relative block aspect-[4/3] w-full shrink-0 overflow-hidden" style={{ background: palette.line }}>
        {imageUrl.trim() ? <img src={imageUrl} alt="" className="block h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" /> : null}
      </span>
      <span className="flex w-full flex-1 items-start gap-2 px-3 py-3">
        <PickMark multiple={multiple} active={active} accent={palette.accent} line={palette.line} />
        <span className="min-w-0 flex-1 break-words text-[14px] font-medium leading-snug">{label}</span>
      </span>
    </button>
  );
}

function PickMark({ multiple, active, accent, line }: { multiple: boolean; active: boolean; accent: string; line: string }) {
  const ink = contrastInk(accent);
  if (multiple) {
    return (
      <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-[4px] border" style={{ borderColor: active ? accent : line, background: active ? accent : "transparent" }}>
        {active ? <Check className="h-3 w-3" color={ink} strokeWidth={2.5} /> : null}
      </span>
    );
  }
  return (
    <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border" style={{ borderColor: active ? accent : line }}>
      {active ? <span className="h-2 w-2 rounded-full" style={{ background: accent }} /> : null}
    </span>
  );
}

function Lead(props: {
  schema: QuizSchema;
  language: SiteLanguage;
  theme: ThemeConfig;
  palette: ReturnType<typeof quizPalette>;
  result: ReturnType<typeof computeQuizResult>;
  name: string;
  phone: string;
  phoneCountry: PhoneCountry;
  email: string;
  messenger: string;
  fieldErrors: ContactFieldErrors;
  submitError: string;
  shakeField: ContactFieldKey | null;
  focusRequest: { field: ContactFieldKey; nonce: number } | null;
  sending: boolean;
  live?: boolean;
  siteSlugOrId?: string;
  leadSubStep?: "contact" | "calendar";
  selectedSlot?: AvailableBookingSlot | null;
  slotRefreshNonce?: number;
  bookingSubmitting?: boolean;
  bookingError?: string;
  onSelectSlot?: (slot: AvailableBookingSlot | null) => void;
  onNativeAvailabilityChange?: (state: { unavailable: boolean; hasSlots: boolean; loading: boolean }) => void;
  onSubmitBooking?: (externalEvent?: ExternalBookingEventData) => void;
  onSkipBooking?: () => void;
  onBackFromCalendar?: () => void;
  compact?: boolean;
  editable?: boolean;
  onName: (value: string) => void;
  onPhone: (value: string) => void;
  onPhoneCountryChange: (country: PhoneCountry) => void;
  onEmail: (value: string) => void;
  onMessenger: (value: string) => void;
  onBack: () => void;
  onSubmit: () => void;
  onLeadChange?: (patch: Partial<QuizSchema["leadScreen"]>) => void;
  onConsultantChange?: (patch: Partial<QuizConsultant>) => void;
  onGiftChange?: (giftId: string, patch: Partial<QuizGift>) => void;
  onChannelLabelChange?: (channelId: string, label: string) => void;
  onPreviewTextChange?: (patch: Partial<{ eyebrow: string; defaultHeadline: string; defaultDescription: string; footnote: string }>) => void;
}) {
  const editable = Boolean(props.editable && props.onLeadChange);
  const dict = getSiteDictionary(props.language);
  const formCopy = getContactFormCopy(props.language);
  const lead = props.schema.leadScreen;
  const bookingCfg = lead.calendarBooking?.enabled ? lead.calendarBooking : null;
  const bookingCopy = getBookingRunnerCopy(props.language);
  const showCalendarOnly = Boolean(bookingCfg && bookingCfg.displayMode === "calendar_only");
  const showAfterContactStep2 = Boolean(
    bookingCfg && bookingCfg.displayMode === "after_contact" && props.leadSubStep === "calendar",
  );
  const showInlineCalendar = Boolean(bookingCfg && bookingCfg.displayMode === "inline");
  const channels = resolveMessengerOptions(lead, props.language);
  const selected = channels.find((item) => item.id === props.messenger) ?? channels[0];
  const contactFields = resolveContactFieldRequirements(lead, lead.askMessenger ? selected ?? null : null);
  const preview = props.schema.resultPreview.enabled;
  const dark = props.theme.preset === "dark_premium";
  const warm = props.theme.preset === "editorial_warm";
  const [focusedField, setFocusedField] = useState<ContactFieldKey | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const plainPhoneInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!props.focusRequest) return;
    const { field } = props.focusRequest;
    const target =
      field === "name"
        ? nameInputRef.current
        : field === "email"
          ? emailInputRef.current
          : !props.schema.leadScreen.phoneMaskEnabled
            ? plainPhoneInputRef.current
            : null;
    if (!target) return;
    try {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {
      // Ignore scroll failures in restricted embed frames.
    }
    target.focus({ preventScroll: true });
  }, [props.focusRequest, props.schema.leadScreen.phoneMaskEnabled]);
  const bonusItems = props.schema.giftsConfig.showInProgress
    ? props.schema.giftsConfig.items.filter((item) => item.title.trim())
    : [];
  const cta = lead.askMessenger ? adaptContactCta(lead.ctaText, selected?.label ?? "", channels) : lead.ctaText;
  const labelColor = dark ? "rgba(244,244,245,0.78)" : warm ? "#44403C" : "#3F3F46";
  const errorColor = dark ? "#F87171" : "#DC2626";
  const placeholderClass = dark
    ? "placeholder:text-white/30"
    : warm
      ? "placeholder:text-[#78716C]/55"
      : "placeholder:text-zinc-400/70";
  const fieldStyleFor = (key: ContactFieldKey): CSSProperties => {
    const hasErr = Boolean(props.fieldErrors[key]);
    const isFocused = focusedField === key;
    return {
      height: 50,
      borderRadius: props.palette.radius,
      color: props.palette.fg,
      background: hasErr
        ? dark
          ? "rgba(239,68,68,0.06)"
          : warm
            ? "rgba(254,242,242,0.75)"
            : "rgba(254,242,242,0.65)"
        : isFocused
          ? dark
            ? "rgba(255,255,255,0.11)"
            : "#FFFFFF"
          : dark
            ? "rgba(255,255,255,0.07)"
            : warm
              ? "#FFFDF9"
              : "#FFFFFF",
      borderColor: hasErr
        ? dark
          ? "rgba(239,68,68,0.8)"
          : warm
            ? "#DC2626"
            : "#EF4444"
        : isFocused
          ? props.palette.accent
          : dark
            ? "rgba(255,255,255,0.2)"
            : warm
              ? "rgba(28,25,23,0.2)"
              : "rgba(212,212,216,0.95)",
      boxShadow: hasErr
        ? dark
          ? "0 0 0 3px rgba(239,68,68,0.20)"
          : "0 0 0 3px rgba(239,68,68,0.15)"
        : isFocused
          ? `0 0 0 3px color-mix(in srgb, ${props.palette.accent} ${dark ? "25%" : "20%"}, transparent)`
          : undefined,
    };
  };
  const inputBaseClass = `studio-plain w-full min-w-0 border px-4 text-[16px] outline-none transition-[background-color,border-color,box-shadow] duration-150 @min-[640px]/quiz:text-[15px] ${
    dark ? "hover:bg-white/[0.09] hover:border-white/35" : warm ? "hover:bg-white hover:border-[#1C1917]/35" : "hover:border-zinc-400"
  } ${placeholderClass}`;
  const nameId = "quiz-contact-name";
  const phoneId = "quiz-contact-phone";
  const emailId = "quiz-contact-email";
  const channelActiveBg = `color-mix(in srgb, ${props.palette.accent} ${dark ? "14%" : "10%"}, transparent)`;
  const channelInactiveBg = dark ? "rgba(255,255,255,0.05)" : warm ? "#FFFDF9" : "#FFFFFF";
  const channelInactiveBorder = dark ? "rgba(255,255,255,0.15)" : warm ? "rgba(28,25,23,0.16)" : "rgba(212,212,216,0.95)";
  const channelInactiveText = dark ? "#E4E4E7" : warm ? "#292524" : "#27272A";
  const renderFieldLabel = (htmlFor: string, text: string, required: boolean) => (
    <label htmlFor={htmlFor} className="inline-flex items-center gap-1 text-xs font-medium tracking-[0.01em]" style={{ color: labelColor }}>
      <span>{text}</span>
      {required ? <span aria-hidden="true" style={{ color: errorColor }}>*</span> : null}
    </label>
  );
  const renderFieldError = (id: string, message?: string) =>
    message ? (
      <p id={id} role="alert" className="flex items-start gap-1.5 text-[12.5px] font-medium leading-snug" style={{ color: errorColor }}>
        <AlertCircle size={14} className="mt-[2px] shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </p>
    ) : null;
  const renderEmailField = () => (
    <div className="grid gap-1.5">
      {renderFieldLabel(emailId, formCopy.labelEmail, contactFields.emailRequired)}
      <input
        ref={emailInputRef}
        id={emailId}
        type="email"
        inputMode="email"
        autoComplete="email"
        aria-invalid={Boolean(props.fieldErrors.email) || undefined}
        aria-describedby={props.fieldErrors.email ? `${emailId}-error` : undefined}
        className={`${inputBaseClass} ${props.shakeField === "email" ? "animate-quiz-shake" : ""}`}
        style={fieldStyleFor("email")}
        placeholder="name@example.com"
        value={props.email}
        onFocus={() => setFocusedField("email")}
        onBlur={() => setFocusedField((current) => (current === "email" ? null : current))}
        onChange={(event) => props.onEmail(event.target.value)}
      />
      {renderFieldError(`${emailId}-error`, props.fieldErrors.email)}
    </div>
  );
  if (bookingCfg && (showCalendarOnly || showAfterContactStep2)) {
    const isNative = bookingCfg.provider === "google_native";
    const skipText = bookingCfg.skipLabel?.trim() || bookingCopy.skipDefault;
    return (
      <div className="flex flex-1 flex-col">
        {preview && showCalendarOnly ? (
          <ResultPreviewCard
            result={props.result}
            theme={props.theme}
            palette={props.palette}
            language={props.language}
            compact={props.compact}
            onBack={props.onBack}
            editable={editable}
            rawPreview={props.schema.resultPreview}
            onPreviewTextChange={props.onPreviewTextChange}
          />
        ) : null}
        <div className={preview && showCalendarOnly ? `mt-6 border-t pt-6 ${dark ? "border-white/10" : "border-black/[0.08]"}` : ""}>
          {isNative ? (
            <NativeSlotPicker
              config={bookingCfg}
              theme={props.theme}
              palette={props.palette}
              language={props.language}
              siteSlugOrId={props.siteSlugOrId}
              live={Boolean(props.live)}
              selectedSlot={props.selectedSlot ?? null}
              onSelect={(slot) => props.onSelectSlot?.(slot)}
              refreshNonce={props.slotRefreshNonce}
              errorMessage={props.bookingError}
              onAvailabilityChange={props.onNativeAvailabilityChange}
            />
          ) : (
            <ExternalBookingEmbed
              config={bookingCfg}
              theme={props.theme}
              palette={props.palette}
              language={props.language}
              live={Boolean(props.live)}
              name={props.name}
              email={contactFields.showEmail ? props.email : ""}
              phone={props.phone}
              onBooked={(event) => props.onSubmitBooking?.(event)}
            />
          )}
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <QuietBack
              color={props.palette.fg}
              label={showAfterContactStep2 ? bookingCopy.step2Back : dict.back}
              onClick={showAfterContactStep2 && props.onBackFromCalendar ? props.onBackFromCalendar : props.onBack}
            />
            {isNative ? (
              <QuizCtaButton
                type="button"
                fluid
                loading={Boolean(props.bookingSubmitting)}
                disabled={Boolean(props.bookingSubmitting)}
                label={props.bookingSubmitting ? bookingCopy.confirming : bookingCopy.confirmButton}
                accent={props.palette.accent}
                radius={props.palette.radius}
                animation={props.schema.startScreen.ctaAnimation}
                onClick={() => props.onSubmitBooking?.()}
                className="min-w-0 flex-1"
              />
            ) : null}
          </div>
          {showAfterContactStep2 && bookingCfg.allowSkip !== false ? (
            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => props.onSkipBooking?.()}
                className="cursor-pointer text-[13px] font-medium underline underline-offset-4 transition hover:opacity-80"
                style={{ color: props.palette.muted }}
              >
                <span>{skipText}</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <form noValidate className="flex flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); if (!editable) props.onSubmit(); }}>
      {preview ? (
        <ResultPreviewCard
          result={props.result}
          theme={props.theme}
          palette={props.palette}
          language={props.language}
          compact={props.compact}
          onBack={props.onBack}
          editable={editable}
          rawPreview={props.schema.resultPreview}
          onPreviewTextChange={props.onPreviewTextChange}
        />
      ) : null}
      <div className={preview ? `mt-7 border-t pt-7 ${dark ? "border-white/10" : "border-black/[0.08]"}` : ""}>
      {preview ? null : (
        <h2 className="break-words text-[26px] font-semibold tracking-tight @min-[640px]/quiz:text-3xl" style={{ lineHeight: 1.2 }}>
          <InlineEditableText
            multiline
            editable={editable}
            value={lead.headline}
            placeholder="Заголовок экрана контакта..."
            ariaLabel="Заголовок экрана контакта"
            onChange={(headline) => props.onLeadChange?.({ headline })}
          />
        </h2>
      )}
      {preview ? (
        <h3 className="break-words text-xl font-semibold tracking-tight">
          <InlineEditableText
            multiline
            editable={editable}
            value={lead.headline}
            placeholder="Заголовок экрана контакта..."
            ariaLabel="Заголовок экрана контакта"
            onChange={(headline) => props.onLeadChange?.({ headline })}
          />
        </h3>
      ) : null}
      {lead.subheadline.trim() || editable ? (
        <div className="mt-3 min-w-0 leading-6" style={{ color: props.palette.muted }}>
          <InlineEditableText
            as="div"
            multiline
            submitOnEnter={false}
            editable={editable}
            value={lead.subheadline}
            placeholder="Добавить подзаголовок..."
            ariaLabel="Подзаголовок экрана контакта"
            onChange={(subheadline) => props.onLeadChange?.({ subheadline })}
            renderDisplay={(val) => (
              <RichTextBlock
                text={val}
                preset={props.theme.preset}
                accentColor={props.palette.accent}
                align="left"
              />
            )}
          />
        </div>
      ) : null}
      <ContactBenefitsBlock
        lead={lead}
        preset={props.theme.preset}
        palette={props.palette}
      />
      {bonusItems.length > 0 ? (
        <p className="mb-5 mt-1.5 text-[13px] leading-5" style={{ color: props.palette.muted }}>
          <Gift size={14} color={props.palette.accent} className="mr-1.5 inline align-[-2px]" />
          <span>{dict.leadBonusPrefix}</span>
          <span className="font-medium" style={{ color: dark ? "#FFFFFF" : "#18181B" }}>
            {bonusItems.map((item, idx) => (
              <span key={item.id}>
                {idx > 0 ? ", " : null}
                <InlineEditableText
                  inline
                  editable={editable && Boolean(props.onGiftChange)}
                  value={item.title}
                  placeholder="Название бонуса..."
                  ariaLabel="Название бонуса"
                  onChange={(title) => props.onGiftChange?.(item.id, { title })}
                />
              </span>
            ))}
          </span>
        </p>
      ) : null}
      <ExpertSign
        consultant={props.schema.consultant}
        palette={props.palette}
        editable={editable}
        onNameChange={props.onConsultantChange ? (name) => props.onConsultantChange!({ name: name.slice(0, 60) }) : undefined}
        onRoleChange={props.onConsultantChange ? (role) => props.onConsultantChange!({ role: role.slice(0, 80) }) : undefined}
      />
      <div className="mt-5 grid gap-4">
        {lead.askName ? (
          <div className="grid gap-1.5">
            {renderFieldLabel(nameId, formCopy.labelName, lead.nameRequired)}
            <input
              ref={nameInputRef}
              id={nameId}
              type="text"
              autoComplete="name"
              aria-invalid={Boolean(props.fieldErrors.name) || undefined}
              aria-describedby={props.fieldErrors.name ? `${nameId}-error` : undefined}
              className={`${inputBaseClass} ${props.shakeField === "name" ? "animate-quiz-shake" : ""}`}
              style={fieldStyleFor("name")}
              placeholder={dict.placeholderName}
              value={props.name}
              onFocus={() => setFocusedField("name")}
              onBlur={() => setFocusedField((current) => (current === "name" ? null : current))}
              onChange={(event) => props.onName(event.target.value)}
            />
            {renderFieldError(`${nameId}-error`, props.fieldErrors.name)}
          </div>
        ) : null}
        {lead.askPhone ? (
          <div className="grid gap-1.5">
            {renderFieldLabel(phoneId, formCopy.labelPhone, lead.phoneRequired)}
            {lead.phoneMaskEnabled ? (
              <PhoneMaskInput
                inputId={phoneId}
                focusNonce={props.focusRequest?.field === "phone" ? props.focusRequest.nonce : undefined}
                value={props.phone}
                country={props.phoneCountry}
                language={props.language}
                placeholder={dict.placeholderPhone}
                preset={props.theme.preset}
                accent={props.palette.accent}
                line={props.palette.line}
                fg={props.palette.fg}
                radius={props.palette.radius}
                hasError={Boolean(props.fieldErrors.phone)}
                ariaDescribedBy={props.fieldErrors.phone ? `${phoneId}-error` : undefined}
                shake={props.shakeField === "phone"}
                onChange={props.onPhone}
                onCountryChange={props.onPhoneCountryChange}
              />
            ) : (
              <input
                ref={plainPhoneInputRef}
                id={phoneId}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                aria-invalid={Boolean(props.fieldErrors.phone) || undefined}
                aria-describedby={props.fieldErrors.phone ? `${phoneId}-error` : undefined}
                className={`${inputBaseClass} ${props.shakeField === "phone" ? "animate-quiz-shake" : ""}`}
                style={fieldStyleFor("phone")}
                placeholder={dict.placeholderPhone}
                value={props.phone}
                onFocus={() => setFocusedField("phone")}
                onBlur={() => setFocusedField((current) => (current === "phone" ? null : current))}
                onChange={(event) => props.onPhone(event.target.value)}
              />
            )}
            {renderFieldError(`${phoneId}-error`, props.fieldErrors.phone)}
          </div>
        ) : null}
        {lead.askEmail ? renderEmailField() : null}
        {lead.askMessenger ? (
          <div className="grid gap-2 pt-1">
            <p className="text-xs font-medium tracking-[0.01em]" style={{ color: labelColor }}>
              <span>{formCopy.labelMessenger}</span>
            </p>
            <div className={`grid gap-2 ${channels.length === 1 ? "grid-cols-1" : channels.length === 2 || channels.length === 4 ? "grid-cols-2" : "grid-cols-2 @min-[420px]/quiz:grid-cols-3"}`}>
              {channels.map((item) => {
                const iconKey = lead.contactChannelIconsEnabled ? resolveContactChannelIcon(item) : "none";
                const showIcon = iconKey !== "none";
                const isActive = props.messenger === item.id;
                const buttonStyle: CSSProperties = {
                  borderColor: isActive ? props.palette.accent : channelInactiveBorder,
                  background: isActive ? channelActiveBg : channelInactiveBg,
                  color: isActive ? (dark ? "#FFFFFF" : props.palette.fg) : channelInactiveText,
                  borderRadius: props.palette.radius,
                  boxShadow: isActive ? `inset 0 0 0 1px color-mix(in srgb, ${props.palette.accent} 30%, transparent)` : undefined,
                };
                const hoverClass = !isActive
                  ? dark
                    ? "hover:border-white/30 hover:bg-white/[0.08]"
                    : warm
                      ? "hover:border-[#1C1917]/30 hover:bg-white"
                      : "hover:border-zinc-400 hover:bg-zinc-50"
                  : "";
                if (editable && props.onChannelLabelChange) {
                  return (
                    <div
                      key={item.id}
                      onClick={() => props.onMessenger(item.id)}
                      className={`flex min-h-12 cursor-pointer items-center justify-center border px-2 text-center text-[14.5px] font-medium transition-colors ${showIcon ? "gap-2 px-2.5" : ""} ${hoverClass}`}
                      style={buttonStyle}
                    >
                      {showIcon ? <ContactChannelIcon icon={iconKey} size={16} className="shrink-0 opacity-90" /> : null}
                      <InlineEditableText
                        inline
                        editable
                        maxLength={32}
                        value={item.label}
                        placeholder="Способ связи"
                        ariaLabel={`Название способа связи: ${item.label}`}
                        onChange={(label) => props.onChannelLabelChange?.(item.id, label)}
                        className="min-w-0 break-words"
                      />
                    </div>
                  );
                }
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isActive}
                    className={`min-h-12 cursor-pointer border text-[14.5px] font-medium transition-[background-color,border-color,color,box-shadow] duration-150 ${showIcon ? "inline-flex items-center justify-center gap-2 px-2.5" : "px-2"} ${hoverClass}`}
                    style={buttonStyle}
                    onClick={() => props.onMessenger(item.id)}
                  >
                    {showIcon ? <ContactChannelIcon icon={iconKey} size={16} className="shrink-0 opacity-90" /> : null}
                    <span className="min-w-0 break-words">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        {!lead.askEmail && contactFields.showEmail ? renderEmailField() : null}
      </div>
      {showInlineCalendar && bookingCfg ? (
        <div className="mt-5">
          {bookingCfg.provider === "google_native" ? (
            <NativeSlotPicker
              config={bookingCfg}
              theme={props.theme}
              palette={props.palette}
              language={props.language}
              siteSlugOrId={props.siteSlugOrId}
              live={Boolean(props.live)}
              selectedSlot={props.selectedSlot ?? null}
              onSelect={(slot) => props.onSelectSlot?.(slot)}
              refreshNonce={props.slotRefreshNonce}
              errorMessage={props.bookingError}
              onAvailabilityChange={props.onNativeAvailabilityChange}
            />
          ) : (
            <ExternalBookingEmbed
              config={bookingCfg}
              theme={props.theme}
              palette={props.palette}
              language={props.language}
              live={Boolean(props.live)}
              name={props.name}
              email={contactFields.showEmail ? props.email : ""}
              phone={props.phone}
              onBooked={(event) => props.onSubmitBooking?.(event)}
            />
          )}
        </div>
      ) : null}
      {props.submitError ? (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[13px] font-medium leading-snug"
          style={{
            borderColor: dark ? "rgba(239,68,68,0.35)" : "rgba(220,38,38,0.28)",
            background: dark ? "rgba(239,68,68,0.1)" : "rgba(254,242,242,0.9)",
            color: errorColor,
          }}
        >
          <AlertCircle size={15} className="mt-[2px] shrink-0" aria-hidden="true" />
          <span>{props.submitError}</span>
        </div>
      ) : null}
      <div className="mt-auto flex items-center gap-4 pt-7">
        {preview ? null : <QuietBack color={props.palette.fg} label={dict.back} onClick={props.onBack} />}
        <QuizCtaButton
          type="submit"
          fluid
          loading={props.sending}
          disabled={props.sending}
          label={props.sending ? dict.submitting : cta}
          rawLabel={lead.ctaText}
          editable={editable}
          onLabelChange={(ctaText) => props.onLeadChange?.({ ctaText })}
          accent={props.palette.accent}
          radius={props.palette.radius}
          animation={props.schema.startScreen.ctaAnimation}
          className="min-w-0 flex-1"
        />
      </div>
      {lead.privacyText.trim() || editable ? (
        <p className="mt-3 text-[12px] leading-relaxed" style={{ color: props.palette.muted }}>
          <InlineEditableText
            multiline
            editable={editable}
            value={lead.privacyText}
            placeholder="Добавить текст согласия..."
            ariaLabel="Текст согласия"
            onChange={(privacyText) => props.onLeadChange?.({ privacyText })}
          />
        </p>
      ) : null}
      </div>
    </form>
  );
}

function Thanks({
  schema,
  language,
  theme,
  palette,
  result,
  compact = false,
  editable = false,
  live = false,
  siteTitle = "",
  booking = null,
  hintChannel = null,
  onThanksChange,
  onSchemaChange,
}: {
  schema: QuizSchema;
  language: SiteLanguage;
  theme: ThemeConfig;
  palette: ReturnType<typeof quizPalette>;
  result: ReturnType<typeof computeQuizResult>;
  compact?: boolean;
  editable?: boolean;
  live?: boolean;
  siteTitle?: string;
  booking?: BookingConfirmationData | null;
  hintChannel?: { id: string; label: string; icon?: ContactChannelIconKey } | null;
  onThanksChange?: (patch: Partial<QuizSchema["thankYouScreen"]>) => void;
  onSchemaChange?: (updater: QuizSchema | ((current: QuizSchema) => QuizSchema)) => void;
}) {
  const canEdit = Boolean(editable && onThanksChange);
  const dict = getSiteDictionary(language);
  const strings = getThankYouStrings(language);
  const thanks = schema.thankYouScreen;
  const action = thanks.primaryAction;
  const channel = schema.giftsConfig.deliveryChannel;
  const centered = thanks.alignment === "center";
  const reveal = channel === "page" && schema.resultPreview.enabled && schema.resultPreview.revealFullResultOnThankYou;
  const held = schema.resultPreview.enabled && !reveal
    ? channel === "messenger"
      ? dict.thanksHeldMessenger
      : channel === "email"
        ? dict.thanksHeldEmail
        : dict.thanksHeldPage
    : "";
  const ink = RAIL[noteTone(theme.preset)];
  const accentInk = contrastInk(palette.accent);
  const customHint = thanks.channelHintTemplate?.trim() ?? "";
  const showHint = thanks.channelHintEnabled === true && (Boolean(hintChannel) || (customHint !== "" && !/\{channel\}/i.test(customHint)));
  const actions = (thanks.actions ?? []).map((item) => ({ item, href: buildThankYouActionHref(item) }));
  const visibleActions = canEdit ? actions : actions.filter((entry) => entry.href);
  const steps = (thanks.nextSteps ?? []).filter((item) => item.trim());
  const socials = (thanks.socialLinks ?? []).map((item) => ({ item, href: buildSocialLinkHref(item) })).filter((entry) => canEdit || entry.href);
  const consultant = schema.consultant;
  const expertName = consultant.name.trim();
  const expertRole = consultant.role.trim();
  const showExpert = thanks.showExpert === true && (expertName || expertRole || (thanks.expertMessage ?? "").trim());
  const portrait = consultantPortrait(consultant);
  const redirectUrl = thanks.autoRedirectEnabled ? sanitizeExternalUrl(thanks.autoRedirectUrl) : null;
  const redirectDelay = clampAutoRedirectDelay(thanks.autoRedirectDelaySec);
  const align = centered ? "items-center text-center" : "items-start text-left";
  const card = { background: palette.card, border: `1px solid ${palette.line}`, borderRadius: Math.min(palette.radius, 20) } as const;
  return (
    <div className={`mx-auto flex w-full max-w-2xl flex-1 flex-col ${align}`}>
      {booking ? (
        <BookingConfirmationCard
          booking={booking}
          theme={theme}
          palette={palette}
          language={language}
          siteTitle={siteTitle}
        />
      ) : null}
      {reveal ? <ResultPreviewCard result={result} theme={theme} palette={palette} language={language} compact={compact} unlocked /> : null}
      {held ? <p className="text-sm font-medium" style={{ color: palette.fg }}><span>{held}</span></p> : null}
      {thanks.showSuccessBadge === true ? (
        <span
          role="img"
          aria-label={strings.successBadgeAria}
          className={`${reveal || schema.resultPreview.enabled ? "mt-6" : ""} mb-5 grid h-12 w-12 place-items-center rounded-full`}
          style={{ background: `color-mix(in srgb, ${palette.accent} 14%, transparent)`, color: palette.accent, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${palette.accent} 30%, transparent)` }}
        >
          <Check size={22} strokeWidth={2.2} />
        </span>
      ) : null}
      <h2 className={`${thanks.showSuccessBadge !== true && (reveal || schema.resultPreview.enabled) ? "mt-6" : ""} break-words text-[28px] font-semibold tracking-tight @min-[640px]/quiz:text-4xl`} style={{ lineHeight: 1.15 }}>
        <InlineEditableText
          multiline
          editable={canEdit}
          value={thanks.headline}
          placeholder="Заголовок экрана «Спасибо»..."
          ariaLabel="Заголовок экрана «Спасибо»"
          onChange={(headline) => onThanksChange?.({ headline })}
        />
      </h2>
      {thanks.subheadline.trim() || canEdit ? (
        <div className={`mt-4 w-full min-w-0 text-lg leading-7 ${centered ? "text-center" : "text-start"}`} style={{ color: palette.muted }}>
          <InlineEditableText
            as="div"
            multiline
            submitOnEnter={false}
            editable={canEdit}
            value={thanks.subheadline}
            placeholder="Добавить текст..."
            ariaLabel="Текст экрана «Спасибо»"
            onChange={(subheadline) => onThanksChange?.({ subheadline })}
            renderDisplay={(val) => (
              <RichTextBlock
                text={val}
                preset={theme.preset}
                accentColor={palette.accent}
                align={centered ? "center" : "left"}
              />
            )}
          />
        </div>
      ) : null}
      {showHint ? (
        <p className="mt-5 inline-flex max-w-full items-center gap-2 rounded-full px-3.5 py-2 text-[13px] font-medium" style={{ background: ink.chip, border: `1px solid ${ink.chipLine}`, color: palette.fg }}>
          {hintChannel ? <ContactChannelIcon icon={resolveContactChannelIcon(hintChannel)} size={15} className="shrink-0" /> : null}
          <span className="min-w-0 break-words">{formatChannelHintText(thanks.channelHintTemplate, hintChannel?.label, language)}</span>
        </p>
      ) : null}
      <div className="w-full max-w-xl text-left">
        <UnlockedGifts schema={schema} palette={palette} onSchemaChange={onSchemaChange} />
      </div>
      {visibleActions.length > 0 ? (
        <div className={`mt-8 flex w-full flex-col gap-2.5 @min-[480px]/quiz:flex-row @min-[480px]/quiz:flex-wrap ${centered ? "@min-[480px]/quiz:justify-center" : ""}`}>
          {visibleActions.map(({ item, href }) => {
            const primary = item.style === "primary";
            const style = primary
              ? { background: palette.accent, color: accentInk, borderRadius: palette.radius, border: "1px solid transparent" }
              : { background: palette.card, color: palette.fg, borderRadius: palette.radius, border: `1px solid ${palette.line}` };
            const className = "inline-flex h-12 w-full items-center justify-center gap-2 px-6 text-sm font-semibold @min-[480px]/quiz:w-auto";
            const content = (
              <>
                {item.icon && item.icon !== "none" ? <ThankYouIcon icon={item.icon} size={17} className="shrink-0" /> : null}
                {canEdit ? (
                  <InlineEditableText
                    inline
                    editable
                    value={item.label}
                    placeholder={dict.openAction}
                    ariaLabel="Текст кнопки действия"
                    renderDisplay={(val) => val || dict.openAction}
                    onChange={(label) =>
                      onThanksChange?.({ actions: (thanks.actions ?? []).map((entry) => (entry.id === item.id ? { ...entry, label } : entry)) })
                    }
                  />
                ) : (
                  <span>{item.label || dict.openAction}</span>
                )}
              </>
            );
            return canEdit || !href ? (
              <div key={item.id} className={className} style={style}>{content}</div>
            ) : (
              <a key={item.id} href={href} target="_blank" rel="noopener noreferrer" className={className} style={style}>{content}</a>
            );
          })}
        </div>
      ) : channel === "page" && action.type !== "none" && action.url ? (
        canEdit ? (
          <div className="mt-8 inline-flex h-12 items-center justify-center px-6 text-sm font-semibold text-[#fff]" style={{ background: palette.accent, borderRadius: palette.radius }}>
            <InlineEditableText
              inline
              editable
              value={action.label}
              placeholder={dict.openAction}
              ariaLabel="Текст кнопки действия"
              renderDisplay={(val) => val || dict.openAction}
              onChange={(label) => onThanksChange?.({ primaryAction: { ...action, label } })}
            />
          </div>
        ) : (
          <a href={action.url} className="mt-8 inline-flex h-12 items-center justify-center px-6 text-sm font-semibold text-[#fff]" style={{ background: palette.accent, borderRadius: palette.radius }}>
            <span>{action.label || dict.openAction}</span>
          </a>
        )
      ) : null}
      {thanks.nextStepsEnabled === true && steps.length > 0 ? (
        <div className="mt-8 w-full max-w-xl p-5 text-left" style={card}>
          <p className="mb-3 text-[11px] font-medium uppercase tracking-[0.14em]" style={{ color: ink.quiet }}>
            <span>{thanks.nextStepsTitle?.trim() || strings.nextStepsDefaultTitle}</span>
          </p>
          <ol className="grid gap-3">
            {steps.map((step, index) => (
              <li key={index} className="flex items-start gap-3 text-sm leading-6">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold" style={{ background: palette.accent, color: accentInk }}>{index + 1}</span>
                <span className="min-w-0 break-words">{step}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {showExpert ? (
        <div className="mt-6 w-full max-w-xl p-4 text-left" style={card}>
          <div className="flex items-center gap-3">
            {portrait ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={portrait} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
            ) : (
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-xs font-medium" style={{ background: ink.chip, border: `1px solid ${ink.chipLine}` }}>
                <span>{(expertName || expertRole || "A").split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase()}</span>
              </span>
            )}
            <p className="min-w-0 flex-1 text-[13px] leading-4">
              {expertName ? <span className="block font-medium">{expertName}</span> : null}
              {expertRole ? <span className="mt-0.5 block text-[11px]" style={{ color: palette.muted }}>{expertRole}</span> : null}
            </p>
          </div>
          {(thanks.expertMessage ?? "").trim() || canEdit ? (
            <p className="mt-3 break-words text-sm leading-6" style={{ color: palette.muted }}>
              <InlineEditableText
                multiline
                editable={canEdit}
                maxLength={280}
                value={thanks.expertMessage ?? ""}
                placeholder="Реплика эксперта..."
                ariaLabel="Реплика эксперта"
                onChange={(expertMessage) => onThanksChange?.({ expertMessage })}
              />
            </p>
          ) : null}
        </div>
      ) : null}
      {thanks.socialLinksEnabled === true && socials.length > 0 ? (
        <div className={`mt-8 flex w-full flex-col gap-3 ${centered ? "items-center" : "items-start"}`}>
          <p className="text-[12px]" style={{ color: ink.quiet }}><span>{thanks.socialLinksTitle?.trim() || strings.socialDefaultTitle}</span></p>
          <div className="flex flex-wrap gap-2">
            {socials.map(({ item, href }) => {
              const icon: ThankYouActionIconKey = item.network === "website" ? "globe" : item.network;
              const className = "grid h-10 w-10 place-items-center rounded-full";
              const style = { background: ink.chip, border: `1px solid ${ink.chipLine}`, color: palette.fg };
              return canEdit || !href ? (
                <span key={item.id} className={className} style={style}><ThankYouIcon icon={icon} size={17} /></span>
              ) : (
                <a key={item.id} href={href} target="_blank" rel="noopener noreferrer" aria-label={item.network} className={className} style={style}>
                  <ThankYouIcon icon={icon} size={17} />
                </a>
              );
            })}
          </div>
        </div>
      ) : null}
      {thanks.autoRedirectEnabled === true ? (
        <AutoRedirectNotice
          url={redirectUrl}
          delaySec={redirectDelay}
          active={live && !canEdit}
          language={language}
          color={ink.quiet}
        />
      ) : null}
    </div>
  );
}

function ContactBenefitsBlock({
  lead,
  preset,
  palette,
}: {
  lead: QuizSchema["leadScreen"];
  preset: ThemeConfig["preset"];
  palette: ReturnType<typeof quizPalette>;
}) {
  if (lead.benefitsEnabled !== true) return null;
  const title = (lead.benefitsTitle ?? "").trim();
  const items = (lead.benefits ?? []).map((item) => item.trim()).filter(Boolean);
  if (!title && items.length === 0) return null;

  const isCard = lead.benefitsStyle === "card";
  const strongColor = richStrongColor(preset);
  const bodyColor =
    preset === "dark_premium"
      ? "rgba(255,255,255,0.82)"
      : preset === "editorial_warm"
        ? "#292524"
        : "#27272A";
  const cardSurface =
    preset === "dark_premium"
      ? { background: "rgba(255,255,255,0.035)", borderColor: "rgba(255,255,255,0.10)" }
      : preset === "editorial_warm"
        ? { background: "rgba(255,253,248,0.75)", borderColor: "rgba(28,25,23,0.12)" }
        : { background: "rgba(9,9,11,0.025)", borderColor: "rgba(9,9,11,0.08)" };

  return (
    <div
      className={
        isCard
          ? "mt-4 w-full min-w-0 rounded-2xl border px-4 py-3.5 text-start"
          : "mt-4 w-full min-w-0 text-start"
      }
      style={isCard ? cardSurface : undefined}
    >
      {title ? (
        <p
          className={`${items.length > 0 ? "mb-2.5" : ""} break-words text-[13px] font-medium leading-5`}
          style={{ color: palette.muted }}
        >
          <RichInlineText segments={parseInlineSegments(title)} strongColor={strongColor} />
        </p>
      ) : null}
      {items.length > 0 ? (
        <ul className="grid min-w-0 gap-2">
          {items.map((item, index) => (
            <li
              key={index}
              className="flex min-w-0 items-start gap-2.5 text-[14px] leading-5"
              style={{ color: bodyColor }}
            >
              <span
                className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full"
                style={{
                  background: `color-mix(in srgb, ${palette.accent} 14%, transparent)`,
                  color: palette.accent,
                }}
                aria-hidden="true"
              >
                <Check size={11} strokeWidth={2.8} />
              </span>
              <span className="min-w-0 break-words">
                <RichInlineText segments={parseInlineSegments(item)} strongColor={strongColor} />
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function AutoRedirectNotice({
  url,
  delaySec,
  active,
  language,
  color,
}: {
  url: string | null;
  delaySec: number;
  active: boolean;
  language: SiteLanguage;
  color: string;
}) {
  const strings = getThankYouStrings(language);
  const running = active && Boolean(url);
  const [left, setLeft] = useState(delaySec);
  const [cancelled, setCancelled] = useState(false);

  useEffect(() => {
    if (!running || cancelled || !url) return;
    const timer = window.setInterval(() => {
      setLeft((value) => {
        if (value <= 1) {
          window.clearInterval(timer);
          window.location.assign(url);
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, cancelled, url]);

  if (!url) {
    return active ? null : (
      <p className="mt-6 text-[12px]" style={{ color }}><span>{formatRedirectEditorPreview(delaySec, "", language)}</span></p>
    );
  }
  if (!running) {
    return <p className="mt-6 text-[12px]" style={{ color }}><span>{formatRedirectEditorPreview(delaySec, url, language)}</span></p>;
  }
  if (cancelled) return null;
  return (
    <p className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]" style={{ color }} aria-live="polite">
      <span>{formatRedirectCountdown(left, language)}</span>
      <a href={url} className="font-medium underline underline-offset-2"><span>{strings.redirectOpenNow}</span></a>
      <button type="button" className="cursor-pointer font-medium underline underline-offset-2" onClick={() => setCancelled(true)}>
        <span>{strings.redirectCancel}</span>
      </button>
    </p>
  );
}

function canvasStyle(theme: ThemeConfig, palette: ReturnType<typeof quizPalette>): CSSProperties {
  return {
    background: palette.bg,
    color: palette.fg,
    fontFamily: palette.font,
    ["--quiz-title" as string]: theme.preset === "dark_premium" ? "#FFFFFF" : palette.fg,
  };
}

function priceOf(schema: QuizSchema, answers: Record<string, Answer>) {
  const impact = schema.steps.reduce((sum, step) => {
    const picked = answers[step.id]?.optionIds ?? [];
    return sum + step.options.filter((option) => picked.includes(option.id)).reduce((inner, option) => inner + option.priceImpact, 0);
  }, 0);
  return Math.max(0, schema.calculator.basePrice + impact);
}

function answerLabel(step: QuizStep, answer?: Answer, language: SiteLanguage = "ru") {
  if (!answer) return "";
  if (step.type === "file") return answer.file?.name ?? "";
  if (step.type === "date") return dateLabel(step, answer.text, language);
  if (step.type === "text_input") return answer.text;
  if (step.type === "range_slider") return `${answer.value || step.sliderConfig.defaultValue} ${step.sliderConfig.unit}`;
  return step.options.filter((option) => answer.optionIds.includes(option.id)).map((option) => option.label).join(", ");
}

function stepCanContinue(step: QuizStep, answer?: Answer) {
  if (step.type === "file") return Boolean(answer?.file?.url) || step.required === false;
  if (step.type === "date") return dateComplete(step, answer) || step.required === false;
  return true;
}

function dateComplete(step: QuizStep, answer?: Answer) {
  const { start, end } = dateParts(answer?.text ?? "");
  if ((step.dateMode ?? "single") === "range") return Boolean(start && end);
  return Boolean(start);
}

function dateLabel(step: QuizStep, value: string, language: SiteLanguage = "ru") {
  const { start, end } = dateParts(value);
  if ((step.dateMode ?? "single") === "range") {
    if (!start || !end) return "";
    return `${formatLocalizedDate(start, language)} — ${formatLocalizedDate(end, language)}`;
  }
  return start ? formatLocalizedDate(start, language) : "";
}

function dateParts(value: string) {
  const [start = "", end = ""] = value.split("|");
  return { start: isoDate(start), end: isoDate(end) };
}

function isoDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

function todayIso() {
  const now = new Date();
  return toIso(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function shiftIso(iso: string, days: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(year!, (month ?? 1) - 1, day);
  date.setDate(date.getDate() + days);
  return toIso(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

function monthEndIso(iso: string) {
  const [year, month] = iso.split("-").map(Number);
  const date = new Date(year!, month ?? 1, 0);
  return toIso(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

function toIso(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function readUtm() {
  const params = new URLSearchParams(window.location.search);
  return {
    utm_source: params.get("utm_source") ?? "",
    utm_medium: params.get("utm_medium") ?? "",
    utm_campaign: params.get("utm_campaign") ?? "",
    utm_content: params.get("utm_content") ?? "",
    utm_term: params.get("utm_term") ?? "",
  };
}

const memorySessionIds = new Map<string, string>();
const memorySessionStarts = new Map<string, number>();
const memorySessionUtms = new Map<string, Record<string, string>>();

function isInIframe(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function detectDeviceType(): "mobile" | "desktop" {
  return typeof window !== "undefined" && window.innerWidth < 768 ? "mobile" : "desktop";
}

function newSessionToken(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function resetQuizSession(siteId?: string): void {
  const scope = siteId || "default";
  try {
    window.sessionStorage.removeItem(`strike-quiz-session:${scope}`);
    window.sessionStorage.removeItem(`strike-quiz-started:${scope}`);
  } catch {
    // Ignore storage failures
  }
  memorySessionIds.delete(scope);
  memorySessionStarts.delete(scope);
}

/** Rotates sessionId and resets startedAt if the previous session is older than 30 minutes or corrupted. */
function ensureFreshQuizSession(siteId?: string): boolean {
  const scope = siteId || "default";
  const startedKey = `strike-quiz-started:${scope}`;
  try {
    const raw = window.sessionStorage.getItem(startedKey);
    if (raw !== null) {
      const started = Number(raw);
      if (!Number.isFinite(started) || started <= 0 || Date.now() - started > ANALYTICS_MAX_COMPLETION_MS) {
        resetQuizSession(siteId);
        return true;
      }
    }
  } catch {
    const started = memorySessionStarts.get(scope);
    if (started && (!Number.isFinite(started) || started <= 0 || Date.now() - started > ANALYTICS_MAX_COMPLETION_MS)) {
      resetQuizSession(siteId);
      return true;
    }
  }
  return false;
}

function getQuizSessionId(siteId?: string): string {
  const scope = siteId || "default";
  const key = `strike-quiz-session:${scope}`;
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    const next = newSessionToken();
    window.sessionStorage.setItem(key, next);
    return next;
  } catch {
    const cached = memorySessionIds.get(scope);
    if (cached) return cached;
    const next = newSessionToken();
    memorySessionIds.set(scope, next);
    return next;
  }
}

function getQuizSessionStartedAt(siteId?: string): number {
  const scope = siteId || "default";
  const key = `strike-quiz-started:${scope}`;
  try {
    const raw = window.sessionStorage.getItem(key);
    const parsed = raw ? Number(raw) : Number.NaN;
    if (Number.isFinite(parsed) && parsed > 0 && Date.now() - parsed <= ANALYTICS_MAX_COMPLETION_MS) {
      return parsed;
    }
    if (raw !== null) {
      resetQuizSession(siteId);
    }
    const now = Date.now();
    window.sessionStorage.setItem(key, String(now));
    return now;
  } catch {
    const cached = memorySessionStarts.get(scope);
    if (cached && Number.isFinite(cached) && cached > 0 && Date.now() - cached <= ANALYTICS_MAX_COMPLETION_MS) return cached;
    const now = Date.now();
    memorySessionStarts.set(scope, now);
    return now;
  }
}

function getQuizSessionUtm(siteId?: string) {
  const scope = siteId || "default";
  const key = `strike-quiz-utm:${scope}`;
  const fromUrl = readUtm();
  const hasUrlUtm = Object.values(fromUrl).some(Boolean);
  if (hasUrlUtm) {
    try {
      window.sessionStorage.setItem(key, JSON.stringify(fromUrl));
    } catch {
      memorySessionUtms.set(scope, fromUrl);
    }
    return fromUrl;
  }
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        return {
          utm_source: typeof obj.utm_source === "string" ? obj.utm_source : "",
          utm_medium: typeof obj.utm_medium === "string" ? obj.utm_medium : "",
          utm_campaign: typeof obj.utm_campaign === "string" ? obj.utm_campaign : "",
          utm_content: typeof obj.utm_content === "string" ? obj.utm_content : "",
          utm_term: typeof obj.utm_term === "string" ? obj.utm_term : "",
        };
      }
      window.sessionStorage.removeItem(key);
    }
  } catch {
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      // ignore storage failures
    }
    const cached = memorySessionUtms.get(scope);
    if (cached) {
      return {
        utm_source: cached.utm_source ?? "",
        utm_medium: cached.utm_medium ?? "",
        utm_campaign: cached.utm_campaign ?? "",
        utm_content: cached.utm_content ?? "",
        utm_term: cached.utm_term ?? "",
      };
    }
  }
  return fromUrl;
}

function sendEvent(
  siteId: string,
  eventType: string,
  options?: {
    stepId?: string;
    stepIndex?: number;
    metadata?: Record<string, unknown>;
  },
) {
  const utm = getQuizSessionUtm(siteId);
  const payload = JSON.stringify({
    siteId,
    eventType,
    stepId: options?.stepId,
    stepIndex: options?.stepIndex,
    sessionId: getQuizSessionId(siteId),
    deviceType: detectDeviceType(),
    utmSource: utm.utm_source || undefined,
    utmMedium: utm.utm_medium || undefined,
    utmCampaign: utm.utm_campaign || undefined,
    metadata: options?.metadata,
  });

  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([payload], { type: "application/json" });
      if (navigator.sendBeacon("/api/sites/event", blob)) return Promise.resolve(null);
    }
  } catch {
    // Fallback to fetch below
  }

  return fetch("/api/sites/event", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: payload,
    keepalive: true,
  }).catch(() => null);
}
