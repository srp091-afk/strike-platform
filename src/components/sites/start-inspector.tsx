"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, FileUp, Film, ImagePlus, Link2, Loader2, RotateCcw, Sparkles, Trash2, Upload } from "lucide-react";

import { BackgroundMediaLibrary } from "@/components/sites/background-media-library";
import { FocalPointJoystick } from "@/components/sites/focal-point-joystick";
import { StudioSelect, StudioToggle } from "@/components/sites/studio-controls";
import { toast as appToast } from "@/components/ui/toaster";
import {
  formatMediaErrorMessage,
  MEDIA_FILE_ACCEPT,
  normalizeFocalPoint,
  validateMediaFile,
  type UserMediaAsset,
} from "@/lib/media/media-library";
import { stripMarkers } from "@/lib/sites/quiz-polish";
import { shouldShowDeliveryFields } from "@/lib/sites/thank-you";

import { resolveCtaAnimation, type CtaAnimation, type DeliveryChannel, type GiftType, type HeroContrastMode, type QuizGift, type QuizSchema, type StartLayout, type ThemePreset, type TrustBadgePosition, type TrustBadgeVariant } from "@/lib/sites/quiz-schema";

const field = "h-10 w-full min-w-0 max-w-full rounded-xl border border-[#e4e4e7] bg-[#fff] px-3 text-sm text-[#09090b] outline-none";

const BULLET_ICONS = [
  ["check", "Галочка"],
  ["clock", "Срок"],
  ["home", "Объект"],
  ["map", "Место"],
  ["shield", "Защита"],
  ["star", "Оценка"],
  ["wallet", "Бюджет"],
] as const;

const TRUST_VARIANTS: { id: TrustBadgeVariant; label: string }[] = [
  { id: "avatars", label: "Люди" },
  { id: "brands", label: "Бренды" },
  { id: "rating", label: "Рейтинг" },
  { id: "dot", label: "Минимум" },
];

const TRUST_POSITIONS: { id: TrustBadgePosition; label: string }[] = [
  { id: "below_cta", label: "Под кнопкой" },
  { id: "top_header", label: "Сверху" },
];

const HERO_CONTRAST: { id: HeroContrastMode; label: string }[] = [
  { id: "theme", label: "По теме" },
  { id: "dark", label: "Тёмный кадр" },
  { id: "light", label: "Светлый кадр" },
];

const CTA_MOTION: { id: CtaAnimation; label: string }[] = [
  { id: "sheen", label: "Блик" },
  { id: "glow", label: "Свечение" },
  { id: "pulse", label: "Импульс" },
  { id: "beam", label: "Контур" },
  { id: "none", label: "Выкл" },
];

const LAYOUTS: { id: StartLayout; label: string }[] = [
  { id: "cinematic_hero", label: "Cinematic Hero" },
  { id: "editorial_split", label: "Editorial Split" },
  { id: "spotlight_center", label: "Spotlight Center" },
  { id: "swiss_minimal", label: "Swiss Minimal" },
];

export function StartInspector({
  siteId,
  title,
  preset,
  draft,
  focus,
  onChange,
}: {
  siteId: string;
  title: string;
  preset: ThemePreset;
  draft: QuizSchema;
  focus?: "gifts" | "start";
  onChange: (draft: QuizSchema) => void;
}) {
  const start = draft.startScreen;
  const headlineRef = useRef<HTMLTextAreaElement>(null);
  const heroFileRef = useRef<HTMLInputElement>(null);
  const trustFileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [bgError, setBgError] = useState("");
  const [wish, setWish] = useState("");
  const [urlInputOpen, setUrlInputOpen] = useState(false);
  const [mediaAssets, setMediaAssets] = useState<UserMediaAsset[]>([]);
  const [mediaLoading, setMediaLoading] = useState(true);
  const [mediaMigrationPending, setMediaMigrationPending] = useState(false);
  const [deletingAssetId, setDeletingAssetId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadLibrary() {
      try {
        const response = await fetch("/api/media-library");
        const payload = (await response.json().catch(() => null)) as {
          assets?: UserMediaAsset[];
          migrationPending?: boolean;
        } | null;
        if (!cancelled && response.ok && payload) {
          setMediaAssets(Array.isArray(payload.assets) ? payload.assets : []);
          setMediaMigrationPending(Boolean(payload.migrationPending));
        }
      } catch {
        // Ignore transient background fetch error on initial mount.
      } finally {
        if (!cancelled) setMediaLoading(false);
      }
    }
    void loadLibrary();
    return () => {
      cancelled = true;
    };
  }, []);

  function patch(next: Partial<QuizSchema["startScreen"]>) {
    onChange({ ...draft, startScreen: { ...start, ...next } });
  }

  async function improve() {
    setBusy("ai");
    setError("");
    const response = await fetch("/api/sites/improve-start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, language: draft.language, startScreen: start, giftsConfig: draft.giftsConfig }),
    });
    const body = (await response.json()) as { startScreen?: QuizSchema["startScreen"]; giftsConfig?: QuizSchema["giftsConfig"]; error?: string };
    setBusy("");
    if (!response.ok || !body.startScreen || !body.giftsConfig) {
      setError(body.error || "Не удалось улучшить текст.");
      return;
    }
      onChange({
        ...draft,
        startScreen: {
          ...start,
          ...body.startScreen,
          ctaAnimation: resolveCtaAnimation(start.ctaAnimation),
          media: start.media,
          brand: start.brand,
          layout: start.layout,
          trustBadgePosition: start.trustBadgePosition,
          trustBadgeVariant: start.trustBadgeVariant,
          trustBadgeRating: start.trustBadgeRating,
          trustBadgeAvatars: start.trustBadgeAvatars,
          heroContrastMode: start.heroContrastMode,
        },
        giftsConfig: {
          ...body.giftsConfig,
          deliveryChannel: draft.giftsConfig.deliveryChannel,
          messengerUrl: draft.giftsConfig.messengerUrl ?? null,
          emailNote: draft.giftsConfig.emailNote ?? null,
          items: body.giftsConfig.items.map((item, index) => ({
            ...item,
            fileUrl: draft.giftsConfig.items[index]?.fileUrl ?? null,
            fileName: draft.giftsConfig.items[index]?.fileName ?? null,
            coverUrl: draft.giftsConfig.items[index]?.coverUrl ?? null,
            coverFileName: draft.giftsConfig.items[index]?.coverFileName ?? null,
            actionUrl: item.type === "link" ? item.actionUrl : draft.giftsConfig.items[index]?.actionUrl ?? null,
          })),
        },
      });
  }

  function prependMediaAsset(asset: UserMediaAsset | null | undefined) {
    if (!asset) return;
    setMediaAssets((current) => [asset, ...current.filter((item) => item.id !== asset.id)]);
  }

  async function handleHeroFileUpload(file: File) {
    const check = validateMediaFile({ name: file.name, type: file.type, size: file.size });
    if (!check.ok) {
      setBgError(check.error);
      appToast.error(check.error);
      return;
    }

    setBusy("hero_media");
    setBgError("");
    setError("");
    try {
      const body = new FormData();
      body.set("file", file);
      body.set("funnelId", siteId);
      const response = await fetch("/api/media-library/upload", { method: "POST", body });
      const payload = (await response.json().catch(() => null)) as {
        url?: string;
        mediaType?: "image" | "video";
        asset?: UserMediaAsset | null;
        migrationPending?: boolean;
        error?: string;
      } | null;

      if (!response.ok || !payload?.url) {
        const message = formatMediaErrorMessage(
          { status: response.status, serverMessage: payload?.error },
          "upload",
        );
        setBgError(message);
        appToast.error(message);
        return;
      }

      patch({
        media: {
          ...start.media,
          type: payload.mediaType === "video" ? "video" : "image",
          url: payload.url,
        },
      });
      if (payload.migrationPending) setMediaMigrationPending(true);
      prependMediaAsset(payload.asset);
      appToast.success("Фон загружен");
    } catch (caughtError) {
      const message = formatMediaErrorMessage(caughtError, "upload");
      setBgError(message);
      appToast.error(message);
    } finally {
      setBusy("");
    }
  }

  async function generateBackground() {
    setBusy("hero_ai");
    setBgError("");
    setError("");
    try {
      const response = await fetch("/api/sites/generate-hero-image", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          siteId,
          nichePrompt: `${title}. ${stripMarkers(start.headline)} ${stripMarkers(start.subheadline.text)}`.trim(),
          theme: preset,
          layout: start.layout,
          wish,
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        url?: string;
        asset?: UserMediaAsset | null;
        migrationPending?: boolean;
        error?: string;
      } | null;
      if (!response.ok || !body?.url) {
        const message = formatMediaErrorMessage(
          { status: response.status, serverMessage: body?.error },
          "generate",
        );
        setBgError(message);
        appToast.error(message);
        return;
      }
      patch({
        media: {
          ...start.media,
          type: "image",
          url: body.url,
          focalPoint: start.layout === "cinematic_hero" ? "right" : start.media.focalPoint,
        },
      });
      if (body.migrationPending) setMediaMigrationPending(true);
      prependMediaAsset(body.asset);
      appToast.success("Фон сгенерирован и сохранён в библиотеку");
    } catch (caughtError) {
      const message = formatMediaErrorMessage(caughtError, "generate");
      setBgError(message);
      appToast.error(message);
    } finally {
      setBusy("");
    }
  }

  async function handleDeleteMediaAsset(asset: UserMediaAsset) {
    setDeletingAssetId(asset.id);
    setBgError("");
    try {
      const response = await fetch(`/api/media-library/${asset.id}`, { method: "DELETE" });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !payload?.ok) {
        const message = formatMediaErrorMessage(
          { status: response.status, serverMessage: payload?.error },
          "delete",
        );
        setBgError(message);
        appToast.error(message);
        return;
      }
      setMediaAssets((current) => current.filter((item) => item.id !== asset.id));
      if (start.media.url === asset.public_url) {
        patch({ media: { ...start.media, type: "none", url: null } });
      }
      appToast.success("Файл удалён из библиотеки");
    } catch (caughtError) {
      const message = formatMediaErrorMessage(caughtError, "delete");
      setBgError(message);
      appToast.error(message);
    } finally {
      setDeletingAssetId(null);
    }
  }

  return (
    <div className="grid grid-cols-1 min-w-0 gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-semibold"><span>Стартовый экран</span></p>
        <button type="button" className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap text-xs text-[#cf0234]" disabled={busy === "ai"} onClick={() => void improve()}>
          <Sparkles size={12} className="shrink-0" />
          <span>{busy === "ai" ? "Пишем" : "Улучшить с ИИ"}</span>
        </button>
      </div>
      {error ? <p className="text-xs text-[#cf0234]"><span>{error}</span></p> : null}
      <StudioToggle label="Показывать" checked={start.enabled} onChange={(enabled) => patch({ enabled })} />

      <Section title="Стиль" open={focus !== "gifts"}>
        <div className="grid grid-cols-2 min-w-0 gap-2">
          {LAYOUTS.map((item) => (
            <button key={item.id} type="button" className={`rounded-xl border p-2 text-left ${start.layout === item.id ? "border-[#09090b]" : "border-[#e4e4e7]"}`} onClick={() => patch({ layout: item.id })}>
              <LayoutGlyph layout={item.id} />
              <span className="mt-1 block text-[10px]">{item.label}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="Фон" open={focus !== "gifts"}>
        <div className="grid gap-1">
          <p className="text-xs text-[#52525b]"><span>Кадр</span></p>
          <div className="inline-flex flex-wrap rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
            {HERO_CONTRAST.map((item) => (
              <button key={item.id} type="button" className={`cursor-pointer rounded-md px-2 py-1 ${start.heroContrastMode === item.id ? "bg-[#fff] font-medium text-[#09090b]" : "text-[#71717a]"}`} onClick={() => patch({ heroContrastMode: item.id })}>
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
        <input
          ref={heroFileRef}
          type="file"
          accept={MEDIA_FILE_ACCEPT}
          className="hidden"
          disabled={busy === "hero_media" || busy === "hero_ai"}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void handleHeroFileUpload(file);
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy === "hero_media" || busy === "hero_ai"}
            onClick={() => heroFileRef.current?.click()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1.5 text-xs font-medium text-[#09090b] transition hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy === "hero_media" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            <span>{busy === "hero_media" ? "Загрузка…" : "Загрузить фото или видео"}</span>
          </button>
          <button type="button" className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#09090b] px-2.5 py-1.5 text-xs font-medium text-[#fff] transition hover:bg-[#27272a] disabled:cursor-not-allowed disabled:opacity-60" disabled={busy === "hero_ai" || busy === "hero_media"} onClick={() => void generateBackground()}>
            {busy === "hero_ai" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{busy === "hero_ai" ? "Генерируем фон" : "✨ Сгенерировать фон с ИИ"}</span>
          </button>
        </div>
        {bgError ? <p className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-[#b91c1c]"><span>{bgError}</span></p> : null}
        <input className={field} placeholder="Пожелание: тёмная минималистичная ванная комната" value={wish} onChange={(event) => setWish(event.target.value)} />

        {start.media.url ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="h-7 w-11 shrink-0 overflow-hidden rounded-md border border-[#e4e4e7] bg-[#18181b]">
                {start.media.type === "video" ? (
                  <div className="grid h-full w-full place-items-center text-white">
                    <Film className="h-3.5 w-3.5" />
                  </div>
                ) : (
                  <img src={start.media.url} alt="" className="h-full w-full object-cover" />
                )}
              </div>
              <div className="min-w-0">
                <p className="truncate text-[11.5px] font-medium text-[#09090b]">
                  <span>{start.media.type === "video" ? "Активный фон · Видео" : "Активный фон · Фото"}</span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => patch({ media: { ...start.media, type: "none", url: null } })}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#71717a] transition hover:bg-[#e4e4e7]/60 hover:text-[#cf0234]"
            >
              <Trash2 className="h-3 w-3" />
              <span>Убрать фон</span>
            </button>
          </div>
        ) : null}

        <div>
          <button
            type="button"
            onClick={() => setUrlInputOpen((value) => !value)}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[#71717a] transition hover:text-[#09090b]"
          >
            <Link2 className="h-3 w-3" />
            <span>Вставить ссылку URL</span>
            <ChevronDown className={`h-3 w-3 transition-transform ${urlInputOpen ? "rotate-180" : ""}`} />
          </button>
          {urlInputOpen ? (
            <input
              className={`${field} mt-1.5`}
              placeholder="https://… (URL фото или видео)"
              value={start.media.url ?? ""}
              onChange={(event) => {
                const url = event.target.value.trim();
                patch({ media: { ...start.media, url: url || null, type: !url ? "none" : /\.(mp4|webm)(\?|$)/i.test(url) ? "video" : "image" } });
              }}
            />
          ) : null}
        </div>

        {start.media.url ? (
          <>
            <label className="grid gap-1 text-xs text-[#52525b]">
              <span>{`Интенсивность фона ${start.media.overlayOpacity}%`}</span>
              <input type="range" min={30} max={85} value={start.media.overlayOpacity} onChange={(event) => patch({ media: { ...start.media, overlayOpacity: Number(event.target.value) } })} />
            </label>
            <FocalPointJoystick
              value={normalizeFocalPoint(start.media.focalPoint)}
              previewUrl={start.media.url}
              previewType={start.media.type}
              onChange={(focalPoint) => patch({ media: { ...start.media, focalPoint } })}
            />
          </>
        ) : null}

        <BackgroundMediaLibrary
          assets={mediaAssets}
          loading={mediaLoading}
          migrationPending={mediaMigrationPending}
          activeUrl={start.media.url}
          deletingId={deletingAssetId}
          onSelect={(asset) => {
            setBgError("");
            patch({
              media: {
                ...start.media,
                type: asset.media_type,
                url: asset.public_url,
              },
            });
          }}
          onDelete={handleDeleteMediaAsset}
        />
      </Section>

      <Section title="Текст" open={focus !== "gifts"}>
        <label className="grid gap-1 text-xs text-[#52525b]">
          <span>Заголовок</span>
          <textarea ref={headlineRef} className={`${field} h-20 py-2`} value={start.headline} onChange={(event) => patch({ headline: event.target.value })} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="rounded-lg border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-xs text-[#09090b] hover:bg-[#f4f4f5]" onClick={() => patch({ headline: wrapAccent(start.headline, headlineRef.current) })}><span>Выделить акцент</span></button>
          <div className="inline-flex rounded-lg bg-[#f4f4f5] p-0.5 text-xs">
            {(["badge", "accent_text", "underline"] as const).map((item) => (
              <button key={item} type="button" className={`rounded-md px-2.5 py-1 ${start.highlightStyle === item ? "bg-[#fff] font-medium text-[#09090b]" : "text-[#71717a]"}`} onClick={() => patch({ highlightStyle: item })}>
                <span>{item === "badge" ? "Плашка" : item === "accent_text" ? "Цвет" : "Линия"}</span>
              </button>
            ))}
          </div>
        </div>
        <ToggleText label="Подзаголовок" value={start.subheadline} onChange={(subheadline) => patch({ subheadline })} />
        <ToggleText label="Надзаголовок" value={start.eyebrow} onChange={(eyebrow) => patch({ eyebrow })} />
        <StudioToggle label="Бейдж доверия" checked={start.trustBadge.show} onChange={(show) => patch({ trustBadge: { ...start.trustBadge, show } })} />
        {start.trustBadge.show ? (
          <div className="grid grid-cols-1 min-w-0 gap-2">
            <input className={field} placeholder="4.9 Google" value={start.trustBadge.primaryText} onChange={(event) => patch({ trustBadge: { ...start.trustBadge, primaryText: event.target.value } })} />
            <input className={field} placeholder="Вторая строка" value={start.trustBadge.secondaryText ?? ""} onChange={(event) => patch({ trustBadge: { ...start.trustBadge, secondaryText: event.target.value } })} />
            <div className="grid gap-1">
              <p className="text-xs text-[#52525b]"><span>Оформление</span></p>
              <div className="inline-flex flex-wrap rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
                {TRUST_VARIANTS.map((item) => (
                  <button key={item.id} type="button" className={`rounded-md px-2 py-1 ${start.trustBadgeVariant === item.id ? "bg-[#fff] font-medium text-[#09090b]" : "text-[#71717a]"}`} onClick={() => patch({ trustBadgeVariant: item.id })}>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-1">
              <p className="text-xs text-[#52525b]"><span>Позиция</span></p>
              <div className="inline-flex rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
                {TRUST_POSITIONS.map((item) => (
                  <button key={item.id} type="button" className={`rounded-md px-2 py-1 ${start.trustBadgePosition === item.id ? "bg-[#fff] font-medium text-[#09090b]" : "text-[#71717a]"}`} onClick={() => patch({ trustBadgePosition: item.id })}>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
            {start.trustBadgeVariant === "rating" ? (
              <input className={field} placeholder="4.9" maxLength={8} value={start.trustBadgeRating} onChange={(event) => patch({ trustBadgeRating: event.target.value.slice(0, 8) })} />
            ) : null}
            {start.trustBadgeVariant === "avatars" || start.trustBadgeVariant === "brands" ? (
              <TrustFaces
                kind={start.trustBadgeVariant}
                urls={start.trustBadgeAvatars}
                busy={busy === "trust_avatar"}
                onUpload={() => trustFileRef.current?.click()}
                onRemove={(index) => patch({ trustBadgeAvatars: start.trustBadgeAvatars.filter((_, item) => item !== index) })}
                onReset={() => patch({ trustBadgeAvatars: [] })}
              />
            ) : null}
            <input
              ref={trustFileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file || start.trustBadgeAvatars.length >= 4) return;
                void upload(siteId, "trust_avatar", file, setBusy, setError, (asset) => {
                  patch({ trustBadgeAvatars: [...start.trustBadgeAvatars, asset.url].slice(0, 4) });
                });
              }}
            />
          </div>
        ) : null}
      </Section>

      <Section title="Буллиты">
        <StudioToggle label="Показывать" checked={start.bullets.show} onChange={(show) => patch({ bullets: { ...start.bullets, show } })} />
        <div className="grid grid-cols-2 min-w-0 gap-2">
          <StudioSelect ariaLabel="Маркеры" value={start.bullets.iconStyle} onChange={(iconStyle) => patch({ bullets: { ...start.bullets, iconStyle: iconStyle as QuizSchema["startScreen"]["bullets"]["iconStyle"] } })} options={[{ value: "check", label: "Галочки" }, { value: "icon", label: "Иконки" }, { value: "number", label: "Цифры" }]} />
          <StudioSelect ariaLabel="Сетка" value={start.bullets.layout} onChange={(layout) => patch({ bullets: { ...start.bullets, layout: layout as QuizSchema["startScreen"]["bullets"]["layout"] } })} options={[{ value: "auto", label: "Авто" }, { value: "grid_2", label: "2×2" }, { value: "stack", label: "Список" }]} />
        </div>
        <p className="text-[11px] text-[#71717a]"><span>**текст** делает цифры жирными.</span></p>
        {start.bullets.items.map((item, index) => (
          <div key={item.id} className="flex min-w-0 items-center gap-2">
            {start.bullets.iconStyle === "icon" ? (
              <div className="w-24 shrink-0">
                <StudioSelect ariaLabel="Иконка пункта" value={item.icon || "check"} onChange={(icon) => patch({ bullets: { ...start.bullets, items: start.bullets.items.map((entry, entryIndex) => entryIndex === index ? { ...entry, icon } : entry) } })} options={BULLET_ICONS.map(([id, label]) => ({ value: id, label }))} />
              </div>
            ) : null}
            <input className={field} value={item.text} onChange={(event) => patch({ bullets: { ...start.bullets, items: start.bullets.items.map((entry, entryIndex) => entryIndex === index ? { ...entry, text: event.target.value } : entry) } })} />
            <button type="button" className="shrink-0 text-xs text-[#cf0234]" onClick={() => patch({ bullets: { ...start.bullets, items: start.bullets.items.filter((entry) => entry.id !== item.id) } })}><span>Удалить</span></button>
          </div>
        ))}
        {start.bullets.items.length < 6 ? (
          <button type="button" className="text-left text-xs text-[#cf0234]" onClick={() => patch({ bullets: { ...start.bullets, show: true, items: [...start.bullets.items, { id: `b-${Math.random().toString(36).slice(2, 7)}`, text: "Новый пункт", icon: "check" }] } })}>
            <span>+ Пункт</span>
          </button>
        ) : null}
      </Section>

      <Section title="Кнопка">
        <input className={field} value={start.ctaText} onChange={(event) => patch({ ctaText: event.target.value })} />
        <ToggleText label="Подпись под кнопкой" value={start.ctaMicroText} onChange={(ctaMicroText) => patch({ ctaMicroText })} />
        <CtaMotionPicker value={resolveCtaAnimation(start.ctaAnimation)} onChange={(ctaAnimation) => patch({ ctaAnimation })} />
      </Section>

      <Section title="Бонусы и подарки" open={focus === "gifts"}>
        <GiftsEditor siteId={siteId} draft={draft} onChange={onChange} busy={busy} setBusy={setBusy} setError={setError} />
      </Section>
    </div>
  );
}

function GiftsEditor({
  siteId,
  draft,
  onChange,
  busy,
  setBusy,
  setError,
}: {
  siteId: string;
  draft: QuizSchema;
  onChange: (draft: QuizSchema) => void;
  busy: string;
  setBusy: (value: string) => void;
  setError: (value: string) => void;
}) {
  const gifts = draft.giftsConfig;
  function patch(next: Partial<QuizSchema["giftsConfig"]>) {
    onChange({ ...draft, giftsConfig: { ...gifts, ...next } });
  }
  function update(id: string, next: Partial<QuizGift>) {
    patch({ items: gifts.items.map((item) => item.id === id ? { ...item, ...next } : item) });
  }
  return (
    <div className="grid grid-cols-1 min-w-0 gap-3">
      <StudioToggle label="Показывать на старте" checked={gifts.showOnStart} onChange={(showOnStart) => patch({ showOnStart })} />
      <StudioToggle label="Напоминать на шагах" checked={gifts.showInProgress} onChange={(showInProgress) => patch({ showInProgress })} />
      <StudioToggle label="Выдавать на экране «Спасибо»" checked={gifts.showOnThankYou} onChange={(showOnThankYou) => patch({ showOnThankYou })} />
      {shouldShowDeliveryFields(gifts) ? <DeliveryFields gifts={gifts} onChange={patch} /> : null}
      <input className={field} value={gifts.sectionLabel} onChange={(event) => patch({ sectionLabel: event.target.value })} />
      {gifts.items.map((item) => {
        const coverBusy = busy === `cover-${item.id}`;
        const coverName = resolveCoverFileName(item);
        const coverAccept = "image/png,image/webp,image/jpeg,image/svg+xml,image/avif";
        return (
          <div key={item.id} className="grid grid-cols-1 min-w-0 gap-2 rounded-xl border border-[#e4e4e7] p-3">
            <StudioSelect ariaLabel="Тип бонуса" value={item.type} onChange={(type) => update(item.id, { type: type as GiftType })} options={[{ value: "file", label: "Файл / PDF" }, { value: "link", label: "Ссылка / Каталог" }, { value: "discount", label: "Скидка / Расчёт" }]} />
            <input className={field} placeholder="Название" value={item.title} onChange={(event) => update(item.id, { title: event.target.value })} />
            <input className={field} placeholder="Короткое описание" value={item.subtitle} onChange={(event) => update(item.id, { subtitle: event.target.value })} />
            {item.type === "link" ? <input className={field} placeholder="https://" value={item.actionUrl ?? ""} onChange={(event) => update(item.id, { actionUrl: event.target.value || null })} /> : null}
            <input className={field} placeholder="Текст кнопки на экране «Спасибо»" value={item.actionLabel} onChange={(event) => update(item.id, { actionLabel: event.target.value })} />
            {item.type === "file" ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <UploadButton icon="file" label={busy === `file-${item.id}` ? "Загрузка" : item.fileName ? "Заменить файл" : "Загрузить файл"} busy={busy === `file-${item.id}`} onFile={(file) => void upload(siteId, "gift_file", file, setBusy, setError, (asset) => update(item.id, { fileUrl: asset.url, fileName: asset.fileName }), `file-${item.id}`)} />
                {item.fileName ? <span className="truncate text-[#52525b]">{item.fileName}</span> : null}
              </div>
            ) : null}
            {item.coverUrl ? (
              <div className="rounded-xl border border-[#e4e4e7] bg-[#fafafa] p-2.5">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[#e4e4e7] bg-[repeating-conic-gradient(#e4e4e7_0%_25%,#ffffff_0%_50%)] bg-[length:8px_8px] p-1">
                    <img src={item.coverUrl} alt="" className="h-full w-full object-contain" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                      <span>Обложка загружена</span>
                    </span>
                    <p className="mt-0.5 truncate text-[11.5px] text-[#52525b]" title={coverName}>
                      <span>{coverName}</span>
                    </p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#e4e4e7]/80 pt-2 text-xs">
                  <UploadButton
                    icon="image"
                    compact
                    accept={coverAccept}
                    label={coverBusy ? "Загрузка…" : "Заменить"}
                    busy={coverBusy}
                    onFile={(file) =>
                      void upload(
                        siteId,
                        "gift_cover",
                        file,
                        setBusy,
                        setError,
                        (asset) => update(item.id, { coverUrl: asset.url, coverFileName: asset.fileName || file.name }),
                        `cover-${item.id}`,
                      )
                    }
                  />
                  <button
                    type="button"
                    onClick={() => update(item.id, { coverUrl: null, coverFileName: null })}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#71717a] transition hover:bg-[#e4e4e7]/60 hover:text-[#cf0234]"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Убрать</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <UploadButton
                  icon="image"
                  accept={coverAccept}
                  label={coverBusy ? "Загрузка…" : "Загрузить обложку"}
                  busy={coverBusy}
                  onFile={(file) =>
                    void upload(
                      siteId,
                      "gift_cover",
                      file,
                      setBusy,
                      setError,
                      (asset) => update(item.id, { coverUrl: asset.url, coverFileName: asset.fileName || file.name }),
                      `cover-${item.id}`,
                    )
                  }
                />
                <span className="text-[#71717a]">Без обложки нарисуется карточка документа</span>
              </div>
            )}
          </div>
        );
      })}
      {gifts.items.length < 3 ? (
        <button type="button" className="text-left text-xs text-[#cf0234]" onClick={() => patch({ items: [...gifts.items, { id: `g-${Math.random().toString(36).slice(2, 7)}`, type: "file", title: "Новый бонус", subtitle: "", coverUrl: null, coverFileName: null, fileUrl: null, fileName: null, actionUrl: null, actionLabel: "Скачать PDF" }] })}>
          <span>+ Добавить бонус</span>
        </button>
      ) : null}
    </div>
  );
}

function CtaMotionPicker({ value, onChange }: { value: CtaAnimation; onChange: (value: CtaAnimation) => void }) {
  return (
    <div className="grid grid-cols-1 min-w-0 gap-1.5">
      <p className="text-[11px] font-medium text-[#52525b]"><span>Анимация кнопки</span></p>
      <div className="grid grid-cols-3 min-w-0 gap-1 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
        {CTA_MOTION.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`rounded-md px-1 py-1.5 ${value === item.id ? "bg-[#fff] font-medium text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.04)]" : "text-[#71717a]"}`}
            onClick={() => onChange(item.id)}
          >
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Section({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="min-w-0 rounded-xl border border-[#e4e4e7] px-3 py-2">
      <summary className="cursor-pointer text-xs font-semibold"><span>{title}</span></summary>
      <div className="mt-3 grid grid-cols-1 min-w-0 gap-2">{children}</div>
    </details>
  );
}

function ToggleText({ label, value, onChange }: { label: string; value: { show: boolean; text: string }; onChange: (value: { show: boolean; text: string }) => void }) {
  return (
    <div className="grid grid-cols-1 min-w-0 gap-1">
      <StudioToggle label={label} checked={value.show} onChange={(show) => onChange({ ...value, show })} />
      {value.show ? <input className={field} value={value.text} onChange={(event) => onChange({ ...value, text: event.target.value })} /> : null}
    </div>
  );
}

function LayoutGlyph({ layout }: { layout: StartLayout }) {
  if (layout === "editorial_split") return <span className="grid h-8 grid-cols-2 gap-0.5"><span className="bg-[#f4f4f5]" /><span className="bg-[#d4d4d8]" /></span>;
  if (layout === "spotlight_center") return <span className="grid h-8 place-items-center bg-[#18181b]"><span className="h-1 w-6 bg-[#fff]" /></span>;
  if (layout === "swiss_minimal") return <span className="grid h-8 content-center gap-1 bg-[#fafafa] px-1"><span className="h-px w-4 bg-[#09090b]" /><span className="h-1 w-8 bg-[#09090b]" /></span>;
  return <span className="relative grid h-8 items-center bg-[#18181b] px-1"><span className="h-1 w-7 bg-[#fff]" /></span>;
}

function resolveCoverFileName(item: QuizGift): string {
  if (item.coverFileName?.trim()) return item.coverFileName.trim();
  if (!item.coverUrl) return "";
  try {
    const clean = item.coverUrl.split(/[?#]/)[0] ?? "";
    const last = clean.split("/").pop() ?? "";
    const decoded = decodeURIComponent(last).replace(/^\d{10,}-/, "").trim();
    return decoded || "Файл загружен";
  } catch {
    return "Файл загружен";
  }
}

function UploadButton({
  label,
  busy,
  onFile,
  icon,
  accept,
  compact = false,
}: {
  label: string;
  busy: boolean;
  onFile: (file: File) => void;
  icon?: "upload" | "file" | "image";
  accept?: string;
  compact?: boolean;
}) {
  const Icon = icon === "file" ? FileUp : icon === "image" ? ImagePlus : Upload;
  return (
    <label
      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#e4e4e7] text-[#09090b] transition hover:bg-[#f4f4f5] ${
        compact ? "bg-white px-2.5 py-1 text-[11px] font-medium" : "bg-[#fafafa] px-2.5 py-1.5 text-xs"
      } ${busy ? "pointer-events-none opacity-60" : ""}`}
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
      <span>{label}</span>
      <input className="hidden" type="file" accept={accept} disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) onFile(file); event.target.value = ""; }} />
    </label>
  );
}

const DELIVERY: { id: DeliveryChannel; label: string }[] = [
  { id: "page", label: "На странице" },
  { id: "messenger", label: "В мессенджер" },
  { id: "email", label: "На email" },
];

export function DeliveryFields({ gifts, onChange }: { gifts: QuizSchema["giftsConfig"]; onChange: (next: Partial<QuizSchema["giftsConfig"]>) => void }) {
  return (
    <div className="grid grid-cols-1 min-w-0 gap-2">
      <p className="text-xs text-[#52525b]"><span>Способ выдачи</span></p>
      <div className="grid grid-cols-3 min-w-0 gap-1 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px]">
        {DELIVERY.map((item) => (
          <button key={item.id} type="button" className={`rounded-md px-1 py-1.5 ${gifts.deliveryChannel === item.id ? "bg-[#fff] font-medium text-[#09090b]" : "text-[#71717a]"}`} onClick={() => onChange({ deliveryChannel: item.id })}>
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      {gifts.deliveryChannel === "messenger" ? (
        <input className={field} placeholder="https://wa.me/… или https://t.me/…" value={gifts.messengerUrl ?? ""} onChange={(event) => onChange({ messengerUrl: event.target.value.trim() || null })} />
      ) : null}
      {gifts.deliveryChannel === "email" ? (
        <textarea className={`${field} h-20 py-2`} placeholder="Проверьте «Входящие» или папку «Спам» — отправили расчёт и файл." value={gifts.emailNote ?? ""} onChange={(event) => onChange({ emailNote: event.target.value.slice(0, 180) || null })} />
      ) : null}
    </div>
  );
}

function TrustFaces({
  kind,
  urls,
  busy,
  onUpload,
  onRemove,
  onReset,
}: {
  kind: TrustBadgeVariant;
  urls: string[];
  busy: boolean;
  onUpload: () => void;
  onRemove: (index: number) => void;
  onReset: () => void;
}) {
  const slots = urls.length > 0 ? urls : ["", "", "", ""];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex">
        {slots.map((url, index) => (
          <button
            key={`${url}-${index}`}
            type="button"
            className="relative h-7 w-7 overflow-hidden rounded-full border border-[#e4e4e7] bg-[#f4f4f5]"
            style={{ marginLeft: index === 0 ? 0 : -8 }}
            disabled={!url}
            onClick={() => url && onRemove(index)}
            aria-label={url ? "Убрать изображение" : "Стандартный кружок"}
          >
            {url ? <img src={url} alt="" className={`h-full w-full ${kind === "brands" ? "object-contain p-1" : "object-cover"}`} /> : <span className="text-[10px] text-[#a1a1aa]">{index + 1}</span>}
          </button>
        ))}
      </div>
      <button type="button" className="inline-flex items-center gap-1 rounded-lg border border-[#e4e4e7] bg-[#fff] px-2 py-1 text-[11px] text-[#09090b] disabled:opacity-50" disabled={busy || urls.length >= 4} onClick={onUpload}>
        {busy ? <Loader2 size={12} className="animate-spin" /> : <ImagePlus size={12} />}
        <span>{urls.length >= 4 ? "4 из 4" : "Загрузить"}</span>
      </button>
      {urls.length > 0 ? (
        <button type="button" className="inline-flex items-center gap-1 text-[11px] text-[#71717a]" onClick={onReset}>
          <RotateCcw size={12} />
          <span>Сбросить</span>
        </button>
      ) : null}
    </div>
  );
}

function wrapAccent(value: string, input: HTMLTextAreaElement | null) {
  const start = input?.selectionStart ?? value.length;
  const end = input?.selectionEnd ?? value.length;
  if (start === end) return `${value}${value ? " " : ""}==акцент==`;
  return `${value.slice(0, start)}==${value.slice(start, end)}==${value.slice(end)}`;
}

async function upload(
  siteId: string,
  kind: string,
  file: File,
  setBusy: (value: string) => void,
  setError: (value: string) => void,
  apply: (asset: { url: string; fileName: string; mimeType: string }) => void,
  key = kind,
) {
  setBusy(key);
  setError("");
  try {
    const body = new FormData();
    body.set("file", file);
    body.set("siteId", siteId);
    body.set("kind", kind);
    const response = await fetch("/api/sites/upload-asset", { method: "POST", body });
    const payload = (await response.json().catch(() => null)) as { url?: string; fileName?: string; mimeType?: string; error?: string } | null;
    if (!response.ok || !payload?.url || !payload.fileName || !payload.mimeType) {
      setError(formatMediaErrorMessage({ status: response.status, serverMessage: payload?.error }, "upload"));
      return;
    }
    apply({ url: payload.url, fileName: payload.fileName, mimeType: payload.mimeType });
  } catch (caughtError) {
    setError(formatMediaErrorMessage(caughtError, "upload"));
  } finally {
    setBusy("");
  }
}
