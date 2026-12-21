"use client";

import { ArrowUpRight, Check, CheckCircle2, Clock, Download, Home, Lock, Mail, MapPin, Shield, Star, Unlock, Wallet } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { QuizCtaButton } from "@/components/sites/cta-button";
import { InlineEditableText } from "@/components/sites/inline-editable-text";
import { focalPointToObjectPosition } from "@/lib/media/media-library";
import { TRUST_PORTRAITS } from "@/lib/sites/ai-avatars";
import { formatStepsLeft, getSiteDictionary, normalizeSiteLanguage, replaceMicroQuestionCount, type SiteLanguage } from "@/lib/sites/i18n";
import type { DeliveryChannel, HeroContrastMode, QuizGift, QuizSchema, StartBullet, ThemeConfig, ThemePreset } from "@/lib/sites/quiz-schema";
import { stripMarkers } from "@/lib/sites/quiz-polish";
import { contrastInk, quizPalette, type QuizPalette } from "@/lib/sites/theme";

const ICONS = { check: Check, clock: Clock, home: Home, map: MapPin, shield: Shield, star: Star, wallet: Wallet };

export function stepsLeftLabel(count: number, language: SiteLanguage = "ru") {
  return formatStepsLeft(count, language);
}

export function StartScreen({
  schema,
  theme,
  siteTitle,
  compact = false,
  framed = false,
  pinnedSplit = false,
  onStart,
  onSchemaChange,
}: {
  schema: QuizSchema;
  theme: ThemeConfig;
  siteTitle: string;
  compact?: boolean;
  /** Превью в рамке студии: высота от рамки, а не от окна браузера. */
  framed?: boolean;
  /** Студия в режиме Desktop: всегда две колонки, без стопки из-за узкого холста. */
  pinnedSplit?: boolean;
  onStart: () => void;
  onSchemaChange?: (updater: QuizSchema | ((current: QuizSchema) => QuizSchema)) => void;
}) {
  const editable = Boolean(onSchemaChange);
  const fill = framed ? "min-h-full" : "min-h-[100svh]";
  const palette = quizPalette(theme);
  const start = schema.startScreen;
  const frame = heroFrame(theme, start.heroContrastMode);
  const gifts = schema.giftsConfig.showOnStart ? schema.giftsConfig.items : [];
  const tone = startInk(frame);
  const onBrandNameChange = onSchemaChange
    ? (name: string) => onSchemaChange((current) => ({ ...current, startScreen: { ...current.startScreen, brand: { ...current.startScreen.brand, name } } }))
    : undefined;
  const copy = (
    <Copy
      schema={schema}
      theme={frame}
      siteTitle={siteTitle}
      palette={palette}
      tone={tone}
      gifts={gifts}
      compact={compact}
      align={start.layout === "spotlight_center" ? "center" : "left"}
      onStart={onStart}
      onSchemaChange={onSchemaChange}
    />
  );
  const editorialCopy = (
    <Copy
      schema={schema}
      theme={frame}
      siteTitle={siteTitle}
      palette={palette}
      tone={tone}
      gifts={gifts}
      compact={compact}
      align="left"
      onStart={onStart}
      onSchemaChange={onSchemaChange}
    />
  );

  if (start.layout === "editorial_split") {
    if (compact) return <EditorialMobile palette={palette} theme={frame} start={start} siteTitle={siteTitle} fill={fill} content={editorialCopy} editable={editable} onBrandNameChange={onBrandNameChange} />;
    if (pinnedSplit) return <EditorialDesktop palette={palette} theme={frame} start={start} siteTitle={siteTitle} fill={fill} framed content={editorialCopy} editable={editable} onBrandNameChange={onBrandNameChange} />;
    return (
      <div className="@container/stage w-full">
        <div className="@min-[760px]/stage:hidden">
          <EditorialMobile
            palette={palette}
            theme={frame}
            start={start}
            siteTitle={siteTitle}
            fill={fill}
            editable={editable}
            onBrandNameChange={onBrandNameChange}
            content={(
              <Copy
                schema={schema}
                theme={frame}
                siteTitle={siteTitle}
                palette={palette}
                tone={tone}
                gifts={gifts}
                compact
                align="left"
                onStart={onStart}
                onSchemaChange={onSchemaChange}
              />
            )}
          />
        </div>
        <div className="hidden @min-[760px]/stage:block"><EditorialDesktop palette={palette} theme={frame} start={start} siteTitle={siteTitle} fill={fill} framed={framed} content={editorialCopy} editable={editable} onBrandNameChange={onBrandNameChange} /></div>
      </div>
    );
  }
  if (start.layout === "spotlight_center") {
    return (
      <Stage palette={palette} theme={frame} start={start} compact={compact} fill={fill} vignette>
        <div className={`relative z-10 flex flex-1 flex-col justify-center ${compact ? "px-5 pb-16 pt-6" : "px-6 pb-16 pt-8"}`}>
          <div className="mx-auto w-full max-w-2xl">{copy}</div>
        </div>
      </Stage>
    );
  }
  if (start.layout === "swiss_minimal") {
    return (
      <div className={`relative flex ${fill} flex-col justify-center overflow-hidden`} style={{ background: architectural(frame), color: tone.fg, fontFamily: palette.font }}>
        <div className={`mx-auto flex w-full max-w-3xl flex-col ${compact ? "px-5 pb-16 pt-6" : "px-10 pb-16 pt-8"}`}>
          {copy}
        </div>
      </div>
    );
  }
  return (
    <Stage palette={palette} theme={frame} start={start} compact={compact} fill={fill}>
      <div className={`relative z-10 flex flex-1 flex-col justify-center ${compact ? "px-5 pb-16 pt-6" : "px-8 pb-16 pt-8 md:px-12"}`}>
        <div className={compact ? "w-full" : "max-w-3xl"}>{copy}</div>
      </div>
    </Stage>
  );
}

function EditorialDesktop({
  palette,
  theme,
  start,
  siteTitle,
  fill,
  framed = false,
  content,
  editable = false,
  onBrandNameChange,
}: {
  palette: QuizPalette;
  theme: ThemeConfig;
  start: QuizSchema["startScreen"];
  siteTitle: string;
  fill: string;
  framed?: boolean;
  content: ReactNode;
  editable?: boolean;
  onBrandNameChange?: (name: string) => void;
}) {
  return (
    <div className={`@container/stage grid ${fill} w-full grid-cols-2 overflow-hidden`} style={{ background: architectural(theme), color: startInk(theme).fg, fontFamily: palette.font }}>
      <div className={`flex min-w-0 flex-col overflow-x-hidden ${framed ? "min-h-0 overflow-y-auto" : ""}`}>
        <div className="m-auto w-full min-w-0 px-6 pb-16 pt-6 @min-[900px]/stage:px-8 @min-[1200px]/stage:px-10">
          {content}
        </div>
      </div>
      <div className="relative min-h-0 min-w-0 overflow-hidden">
        <Media start={start} theme={theme} />
        <BrandMark start={start} theme={theme} siteTitle={siteTitle} className="left-5 top-5" light editable={editable} onNameChange={onBrandNameChange} />
      </div>
    </div>
  );
}

function EditorialMobile({
  palette,
  theme,
  start,
  siteTitle,
  fill,
  content,
  editable = false,
  onBrandNameChange,
}: {
  palette: QuizPalette;
  theme: ThemeConfig;
  start: QuizSchema["startScreen"];
  siteTitle: string;
  fill: string;
  content: ReactNode;
  editable?: boolean;
  onBrandNameChange?: (name: string) => void;
}) {
  return (
    <div className={`relative flex ${fill} w-full flex-col overflow-hidden`} style={{ background: architectural(theme), color: startInk(theme).fg, fontFamily: palette.font }}>
      <div className="relative h-[168px] shrink-0 overflow-hidden">
        <Media start={start} theme={theme} />
        <BrandMark start={start} theme={theme} siteTitle={siteTitle} className="left-4 top-4" light editable={editable} onNameChange={onBrandNameChange} />
        <div className="absolute inset-x-0 bottom-0 h-16" style={{ background: `linear-gradient(180deg, transparent, ${surfaceBase(theme)})` }} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="m-auto w-full min-w-0 px-5 pb-16 pt-4">{content}</div>
      </div>
    </div>
  );
}

function Stage({
  palette,
  theme,
  start,
  compact,
  fill,
  vignette,
  children,
}: {
  palette: QuizPalette;
  theme: ThemeConfig;
  start: QuizSchema["startScreen"];
  compact: boolean;
  fill: string;
  vignette?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`relative flex ${fill} w-full flex-col overflow-hidden`} style={{ background: architectural(theme), color: startInk(theme).fg, fontFamily: palette.font }}>
      <Media start={start} theme={theme} />
      <Scrim start={start} theme={theme} compact={compact} vignette={vignette} fallback={!start.media.url} />
      {children}
    </div>
  );
}

function Media({ start, theme }: { start: QuizSchema["startScreen"]; theme: ThemeConfig }) {
  const position = focalPointToObjectPosition(start.media.focalPoint);
  if (start.media.url && start.media.type === "video") {
    return <video className="absolute inset-0 h-full w-full object-cover" style={{ objectPosition: position }} src={start.media.url} autoPlay muted loop playsInline />;
  }
  if (start.media.url && start.media.type === "image") {
    return <img className="absolute inset-0 h-full w-full object-cover" style={{ objectPosition: position }} src={start.media.url} alt="" />;
  }
  return <div className="absolute inset-0" style={{ background: architectural(theme) }} />;
}

function Scrim({
  start,
  theme,
  compact,
  vignette,
  fallback,
}: {
  start: QuizSchema["startScreen"];
  theme: ThemeConfig;
  compact: boolean;
  vignette?: boolean;
  fallback: boolean;
}) {
  if (fallback || start.layout === "swiss_minimal") return null;
  const strength = start.media.overlayOpacity / 100;
  const wash = theme.preset === "dark_premium" ? null : theme.preset === "editorial_warm" ? "246,242,234" : "250,250,250";
  const vertical = wash
    ? `linear-gradient(180deg, rgba(${wash},${veil(0.2 + strength * 0.18)}) 0%, rgba(${wash},${veil(0.58 + strength * 0.28)}) 42%, rgba(${wash},${veil(0.82 + strength * 0.12)}) 100%)`
    : `linear-gradient(180deg, rgba(0,0,0,${(0.28 + strength * 0.18).toFixed(2)}) 0%, rgba(0,0,0,${(0.58 + strength * 0.22).toFixed(2)}) 40%, rgba(0,0,0,${Math.min(0.94, 0.74 + strength * 0.18).toFixed(2)}) 100%)`;
  const horizontal = wash
    ? `linear-gradient(90deg, rgba(${wash},${veil(0.38 + strength * 0.62)}) 0%, rgba(${wash},${veil(0.08 + strength * 0.38)}) 38%, rgba(${wash},${veil(strength * 0.06)}) 100%)`
    : `linear-gradient(90deg, rgba(0,0,0,${strength.toFixed(2)}) 0%, rgba(0,0,0,${(strength * 0.62).toFixed(2)}) 42%, rgba(0,0,0,${(strength * 0.18).toFixed(2)}) 100%)`;
  const radial = wash
    ? `radial-gradient(ellipse at center, rgba(${wash},${veil(0.42 + strength * 0.5)}) 0%, rgba(${wash},${veil(0.12 + strength * 0.28)}) 46%, rgba(${wash},${veil(strength * 0.05)}) 100%)`
    : `radial-gradient(ellipse at center, rgba(0,0,0,${(strength * 0.35).toFixed(2)}) 0%, rgba(0,0,0,${strength.toFixed(2)}) 78%)`;
  if (compact) return <div className="absolute inset-0" style={{ background: vertical }} aria-hidden />;
  return (
    <>
      <div className="absolute inset-0 md:hidden" style={{ background: vertical }} aria-hidden />
      <div className="absolute inset-0 hidden md:block" style={{ background: vignette ? radial : horizontal }} aria-hidden />
    </>
  );
}

function Copy({
  schema,
  theme,
  siteTitle,
  palette,
  tone,
  gifts,
  compact,
  align,
  onStart,
  onSchemaChange,
}: {
  schema: QuizSchema;
  theme: ThemeConfig;
  siteTitle: string;
  palette: QuizPalette;
  tone: StartInk;
  gifts: QuizGift[];
  compact: boolean;
  align: "left" | "center";
  onStart: () => void;
  onSchemaChange?: (updater: QuizSchema | ((current: QuizSchema) => QuizSchema)) => void;
}) {
  const editable = Boolean(onSchemaChange);
  const start = schema.startScreen;
  const lang = normalizeSiteLanguage(schema.language);
  const dict = getSiteDictionary(lang);
  const centered = align === "center";
  const editorial = start.layout === "editorial_split" && !compact;
  const ink = contrastInk(palette.accent);
  const grid = bulletGrid(start.bullets, compact);
  const sideBySide = !compact && gifts.length === 1 && !centered;
  const badgeLead = start.highlightStyle === "badge";
  const headlineLead = badgeLead ? "" : "leading-[1.15]";
  const headlineSize = compact
    ? "mt-3 text-[28px] leading-[1.15]"
    : editorial
      ? "mt-3 text-[clamp(1.35rem,3.4cqw,3.5rem)] leading-[1.15]"
      : "mt-3 text-[28px] leading-[1.15] @min-[640px]/quiz:text-5xl";

  function patchStart(updater: (current: QuizSchema["startScreen"]) => QuizSchema["startScreen"]) {
    onSchemaChange?.((current) => ({ ...current, startScreen: updater(current.startScreen) }));
  }

  function patchGifts(updater: (current: QuizSchema["giftsConfig"]) => QuizSchema["giftsConfig"]) {
    onSchemaChange?.((current) => ({ ...current, giftsConfig: updater(current.giftsConfig) }));
  }

  const isRatingTrust = start.trustBadgeVariant === "rating";
  const trust = trustVisible(start, editable) ? (
    <TrustBadge
      start={start}
      theme={theme}
      align={align}
      position={start.trustBadgePosition}
      editable={editable}
      onPrimaryChange={(primaryText) => patchStart((s) => ({ ...s, trustBadge: { ...s.trustBadge, primaryText } }))}
      onSecondaryChange={(secondaryText) => patchStart((s) => ({ ...s, trustBadge: { ...s.trustBadge, secondaryText } }))}
      onRatingChange={(trustBadgeRating) => patchStart((s) => ({ ...s, trustBadgeRating }))}
    />
  ) : null;
  const trustOnTop = start.trustBadgePosition === "top_header";
  const brandInCopy = start.layout !== "editorial_split";
  const brandName = stripMarkers(start.brand.name || siteTitle);
  const brandVisible = brandInCopy && start.brand.show && (Boolean(brandName || start.brand.logoUrl || theme.logoUrl) || editable);
  return (
    <div className={`min-w-0 max-w-full ${centered ? "text-center" : "text-left"}`} style={{ color: tone.fg }}>
      {brandVisible || (trust && trustOnTop) ? (
        isRatingTrust && trust && trustOnTop ? (
          <div className={`mb-3.5 flex min-w-0 max-w-full flex-col gap-2.5 ${centered ? "items-center" : "items-start"}`}>
            {brandVisible ? (
              <BrandMark
                start={start}
                theme={theme}
                siteTitle={siteTitle}
                editable={editable}
                onNameChange={(name) => patchStart((s) => ({ ...s, brand: { ...s.brand, name } }))}
              />
            ) : null}
            {trust}
          </div>
        ) : (
          <div className={`mb-4 flex min-w-0 max-w-full flex-wrap items-center gap-3 ${centered ? "justify-center" : ""}`}>
            {brandVisible ? (
              <BrandMark
                start={start}
                theme={theme}
                siteTitle={siteTitle}
                editable={editable}
                onNameChange={(name) => patchStart((s) => ({ ...s, brand: { ...s.brand, name } }))}
              />
            ) : null}
            {trust && trustOnTop ? (
              <>
                {brandVisible ? <span className="h-3 w-px shrink-0" style={{ background: tone.line }} aria-hidden /> : null}
                {trust}
              </>
            ) : null}
          </div>
        )
      ) : null}
      {start.eyebrow.show && (start.eyebrow.text || editable) ? (
        <p className="inline-flex max-w-full rounded-full px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.16em]" style={{ color: tone.fg, border: `1px solid ${tone.line}` }}>
          <InlineEditableText
            inline
            editable={editable}
            value={start.eyebrow.text}
            placeholder="Надзаголовок..."
            ariaLabel="Надзаголовок"
            onChange={(text) => patchStart((s) => ({ ...s, eyebrow: { ...s.eyebrow, text } }))}
            className="min-w-0 break-words"
          />
        </p>
      ) : null}
      <h1 className={`max-w-full break-words font-semibold tracking-[-0.03em] ${headlineLead} ${headlineSize}`} style={{ color: tone.headline, lineHeight: badgeLead ? "calc(1.36em + 8px)" : 1.15 }}>
        <InlineEditableText
          multiline
          editable={editable}
          value={start.headline}
          placeholder="Главный заголовок..."
          ariaLabel="Главный заголовок"
          renderDisplay={(val) => <Headline text={val} style={start.highlightStyle} accent={palette.accent} ink={ink} />}
          onChange={(headline) => patchStart((s) => ({ ...s, headline }))}
        />
      </h1>
      {start.subheadline.show && (start.subheadline.text || editable) ? (
        <p className={`mt-3 max-w-xl break-words text-sm leading-6 ${centered ? "mx-auto" : ""} ${compact ? "" : editorial ? "@min-[1200px]/stage:text-base" : "md:text-base"}`} style={{ color: tone.muted }}>
          <InlineEditableText
            multiline
            editable={editable}
            value={start.subheadline.text}
            placeholder="Добавить подзаголовок..."
            ariaLabel="Подзаголовок"
            renderDisplay={(val) => <Marks text={val} />}
            onChange={(text) => patchStart((s) => ({ ...s, subheadline: { ...s.subheadline, text } }))}
          />
        </p>
      ) : null}
      {start.bullets.show && start.bullets.items.length > 0 ? (
        <ul className={`mt-4 min-w-0 ${grid ? (editorial ? "grid grid-cols-1 gap-2 @min-[1200px]/stage:grid-cols-2 @min-[1200px]/stage:gap-x-4" : "grid grid-cols-2 gap-x-4 gap-y-2") : "grid gap-2"} ${centered && !grid ? "mx-auto max-w-md text-left" : ""}`}>
          {start.bullets.items.map((item, index) => (
            <li key={item.id} className="flex min-w-0 items-start gap-2 text-[13px] leading-5">
              <BulletMark item={item} index={index} style={start.bullets.iconStyle} accent={palette.accent} />
              <InlineEditableText
                multiline
                editable={editable}
                value={item.text}
                placeholder="Пункт списка..."
                ariaLabel="Пункт списка"
                renderDisplay={(val) => <Marks text={val} />}
                onChange={(text) =>
                  patchStart((s) => ({
                    ...s,
                    bullets: {
                      ...s.bullets,
                      items: s.bullets.items.map((entry) => (entry.id === item.id ? { ...entry, text } : entry)),
                    },
                  }))
                }
                className="min-w-0 flex-1 break-words"
              />
            </li>
          ))}
        </ul>
      ) : null}
      <div className={ctaRow(sideBySide, centered, compact, editorial)}>
        <QuizCtaButton
          label={start.ctaText || dict.startCta}
          rawLabel={start.ctaText}
          editable={editable}
          onLabelChange={(ctaText) => patchStart((s) => ({ ...s, ctaText }))}
          accent={palette.accent}
          radius={palette.radius}
          animation={start.ctaAnimation}
          compact={compact}
          editorial={editorial && !compact}
          onClick={onStart}
        />
        {gifts.length === 1 && !centered ? (
          <GiftCard
            gift={gifts[0]!}
            dark={tone.dark}
            locked
            label={schema.giftsConfig.sectionLabel}
            width={compact ? "full" : "aside"}
            language={lang}
            editable={editable}
            onLabelChange={(sectionLabel) => patchGifts((g) => ({ ...g, sectionLabel }))}
            onGiftChange={(patch) =>
              patchGifts((g) => ({
                ...g,
                items: g.items.map((entry) => (entry.id === gifts[0]!.id ? { ...entry, ...patch } : entry)),
              }))
            }
          />
        ) : null}
      </div>
      {start.ctaMicroText.show && (start.ctaMicroText.text || editable) ? (
        <p className="mt-2 break-words text-[11px]" style={{ color: tone.muted }}>
          <InlineEditableText
            inline
            editable={editable}
            value={start.ctaMicroText.text}
            placeholder="Подпись под кнопкой..."
            ariaLabel="Подпись под кнопкой"
            renderDisplay={(val) => liveMicro(val, schema.steps.length, lang)}
            onChange={(text) => patchStart((s) => ({ ...s, ctaMicroText: { ...s.ctaMicroText, text } }))}
          />
        </p>
      ) : null}
      {trust && !trustOnTop ? (
        <div className={`${isRatingTrust ? "mt-6 pt-1.5" : "mt-5"} flex min-w-0 max-w-full ${centered ? "justify-center" : ""}`}>
          {trust}
        </div>
      ) : null}
      {gifts.length > 1 || (gifts.length === 1 && centered) ? (
        <div className={`mt-3 min-w-0 ${compact || editorial ? "grid gap-2 @min-[1200px]/stage:grid-cols-2" : gifts.length > 2 ? "grid grid-cols-3 gap-2" : "grid grid-cols-2 gap-2"}`}>
          {gifts.map((gift) => (
            <GiftCard
              key={gift.id}
              gift={gift}
              dark={tone.dark}
              locked
              label={schema.giftsConfig.sectionLabel}
              language={lang}
              editable={editable}
              onLabelChange={(sectionLabel) => patchGifts((g) => ({ ...g, sectionLabel }))}
              onGiftChange={(patch) =>
                patchGifts((g) => ({
                  ...g,
                  items: g.items.map((entry) => (entry.id === gift.id ? { ...entry, ...patch } : entry)),
                }))
              }
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function BrandMark({
  start,
  theme,
  siteTitle,
  className,
  light,
  editable = false,
  onNameChange,
}: {
  start: QuizSchema["startScreen"];
  theme: ThemeConfig;
  siteTitle: string;
  className?: string;
  light?: boolean;
  editable?: boolean;
  onNameChange?: (name: string) => void;
}) {
  if (!start.brand.show) return null;
  const logo = start.brand.logoUrl || theme.logoUrl;
  const name = stripMarkers(start.brand.name || siteTitle);
  if (!logo && !name && !editable) return null;
  return (
    <div className={`flex max-w-full items-center ${className ?? ""} ${light ? "absolute" : ""}`}>
      {logo ? (
        <img src={logo} alt={name || "Logo"} className="max-h-8 w-auto max-w-full object-contain sm:max-h-9" />
      ) : (
        <InlineEditableText
          inline
          editable={editable && Boolean(onNameChange)}
          value={start.brand.name ?? siteTitle}
          placeholder="Название бренда"
          ariaLabel="Название бренда"
          renderDisplay={(val) => stripMarkers(val || siteTitle)}
          onChange={onNameChange}
          className="text-xs font-medium tracking-wide"
          style={light ? { color: "#F4F4F5" } : undefined}
        />
      )}
    </div>
  );
}

function trustVisible(start: QuizSchema["startScreen"], editable = false) {
  return start.trustBadge.show && (Boolean(start.trustBadge.primaryText) || editable);
}

function TrustBadge({
  start,
  theme,
  align = "left",
  position = "below_cta",
  editable = false,
  onPrimaryChange,
  onSecondaryChange,
  onRatingChange,
}: {
  start: QuizSchema["startScreen"];
  theme: ThemeConfig;
  align?: "left" | "center";
  position?: QuizSchema["startScreen"]["trustBadgePosition"];
  editable?: boolean;
  onPrimaryChange?: (next: string) => void;
  onSecondaryChange?: (next: string) => void;
  onRatingChange?: (next: string) => void;
}) {
  const tone = startInk(theme);
  const variant = start.trustBadgeVariant;
  const secondary = start.trustBadge.secondaryText ?? "";
  if (variant === "rating") {
    const centered = align === "center";
    const isTop = position === "top_header";
    const ratingValue = (start.trustBadgeRating ?? "").trim();
    const primary = start.trustBadge.primaryText;
    return (
      <div className={`flex w-full min-w-0 max-w-full flex-col ${centered ? "items-center text-center" : "items-start text-start"}`}>
        <div className="inline-flex max-w-full items-center gap-2">
          <RatingStars size={14} />
          {ratingValue ? (
            <InlineEditableText
              inline
              editable={editable}
              value={start.trustBadgeRating}
              maxLength={8}
              placeholder="4.9"
              ariaLabel="Рейтинг"
              onChange={onRatingChange}
              className="text-sm font-semibold tabular-nums leading-none"
              style={{ color: tone.headline }}
            />
          ) : null}
        </div>
        {primary || editable ? (
          <span
            className={`${isTop ? "mt-1" : "mt-1.5"} block w-full min-w-0 break-words text-sm font-medium leading-snug`}
            style={{ color: tone.fg }}
          >
            <InlineEditableText
              multiline
              editable={editable}
              value={primary}
              placeholder="Основная строка бейджа..."
              ariaLabel="Основная строка бейджа доверия"
              renderDisplay={(val) => <Marks text={val} />}
              onChange={onPrimaryChange}
            />
          </span>
        ) : null}
        {secondary || editable ? (
          <span
            className="mt-0.5 block w-full min-w-0 break-words text-xs leading-snug"
            style={{ color: tone.muted }}
          >
            <InlineEditableText
              multiline
              editable={editable}
              value={secondary}
              placeholder="Вторая строка..."
              ariaLabel="Вторая строка бейджа доверия"
              renderDisplay={(val) => <Marks text={val} />}
              onChange={onSecondaryChange}
            />
          </span>
        ) : null}
      </div>
    );
  }
  return (
    <div className="inline-flex min-w-0 max-w-full items-center gap-2.5">
      {variant === "avatars" || variant === "brands" ? <FaceStack start={start} theme={theme} kind={variant} /> : null}
      {variant === "dot" ? <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "#34D399", boxShadow: "0 0 0 4px rgba(52,211,153,0.22)" }} /> : null}
      <span className="min-w-0 break-words text-left">
        <span className="block break-words text-[13px] font-medium leading-[1.35]" style={{ color: tone.fg }}>
          <InlineEditableText
            inline
            editable={editable}
            value={start.trustBadge.primaryText}
            placeholder="Основная строка бейджа..."
            ariaLabel="Основная строка бейджа доверия"
            renderDisplay={(val) => <Marks text={val} />}
            onChange={onPrimaryChange}
          />
        </span>
        {secondary || editable ? (
          <span className="mt-0.5 block break-words text-[12px] leading-4" style={{ color: tone.fg, opacity: 0.65 }}>
            <InlineEditableText
              inline
              editable={editable}
              value={secondary}
              placeholder="Вторая строка..."
              ariaLabel="Вторая строка бейджа доверия"
              renderDisplay={(val) => <Marks text={val} />}
              onChange={onSecondaryChange}
            />
          </span>
        ) : null}
      </span>
    </div>
  );
}

function RatingStars({ size = 14 }: { size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5" aria-hidden>
      {Array.from({ length: 5 }, (_, index) => <Star key={index} size={size} fill="#F5B301" color="#F5B301" strokeWidth={0} className="shrink-0" />)}
    </span>
  );
}

function FaceStack({ start, theme, kind }: { start: QuizSchema["startScreen"]; theme: ThemeConfig; kind: "avatars" | "brands" }) {
  const uploaded = start.trustBadgeAvatars ?? [];
  const faces = uploaded.length > 0 ? uploaded : kind === "avatars" ? TRUST_PORTRAITS : [];
  const count = faces.length > 0 ? faces.length : 4;
  const dark = theme.preset === "dark_premium";
  const ring = surfaceBase(theme);
  return (
    <span className="inline-flex shrink-0">
      {Array.from({ length: count }, (_, index) => {
        const src = faces[index];
        return (
          <span
            key={src || index}
            className="relative h-7 w-7 shrink-0 overflow-hidden rounded-full ring-2 ring-[var(--face-ring)]"
            style={{
              marginLeft: index === 0 ? 0 : -8,
              zIndex: count - index,
              background: kind === "brands" ? (dark ? "rgba(255,255,255,0.10)" : "#F4F4F5") : "#E7E5E4",
              border: kind === "brands" ? (dark ? "1px solid rgba(255,255,255,0.15)" : "1px solid #E4E4E7") : undefined,
              ["--face-ring" as string]: ring,
            }}
          >
            {src ? (
              <img src={src} alt="" className={kind === "brands" ? "h-full w-full object-contain p-1" : "h-full w-full object-cover"} style={kind === "brands" ? { filter: "grayscale(1)" } : undefined} />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-[11px] font-semibold" style={{ color: dark ? "#F4F4F5" : "#18181B" }}>{BRAND_MARKS[index % BRAND_MARKS.length]}</span>
            )}
          </span>
        );
      })}
    </span>
  );
}

const BRAND_MARKS = ["A", "N", "S", "K"];

export function GiftCard({
  gift,
  dark,
  locked,
  action,
  label,
  channel = "page",
  width = "full",
  language = "ru",
  editable = false,
  onLabelChange,
  onGiftChange,
}: {
  gift: QuizGift;
  dark: boolean;
  locked?: boolean;
  action?: boolean;
  label?: string;
  channel?: DeliveryChannel;
  width?: "full" | "aside";
  language?: SiteLanguage;
  editable?: boolean;
  onLabelChange?: (next: string) => void;
  onGiftChange?: (patch: Partial<QuizGift>) => void;
}) {
  const direct = action && channel === "page";
  const aside = width === "aside";
  return (
    <div className={aside ? "inline-flex w-full min-w-0 max-w-full items-center gap-3.5 rounded-2xl px-4 py-2.5 backdrop-blur-md sm:w-fit sm:max-w-[360px]" : "flex min-w-0 items-center gap-3.5 rounded-2xl px-3.5 py-2.5 backdrop-blur-md"} style={glass(dark)}>
      <Cover gift={gift} dark={dark} />
      <div className={aside ? "min-w-0" : "min-w-0 flex-1"}>
        {label || (editable && onLabelChange) ? (
          <p className="mb-1 text-[10px] uppercase tracking-[0.08em] opacity-55">
            <InlineEditableText
              inline
              editable={editable && Boolean(onLabelChange)}
              value={label ?? ""}
              placeholder="Заголовок бонуса..."
              ariaLabel="Заголовок блока бонусов"
              onChange={onLabelChange}
            />
          </p>
        ) : null}
        <p className={`${editable ? "" : "truncate "}text-xs font-medium`}>
          <InlineEditableText
            editable={editable && Boolean(onGiftChange)}
            value={gift.title}
            placeholder="Название бонуса..."
            ariaLabel="Название бонуса"
            onChange={(title) => onGiftChange?.({ title })}
          />
        </p>
        {gift.subtitle || (editable && onGiftChange) ? (
          <p className={`${editable ? "" : "truncate "}text-[11px] opacity-70`}>
            <InlineEditableText
              editable={editable && Boolean(onGiftChange)}
              value={gift.subtitle}
              placeholder="Короткое описание..."
              ariaLabel="Описание бонуса"
              onChange={(subtitle) => onGiftChange?.({ subtitle })}
            />
          </p>
        ) : null}
        {direct ? (
          <GiftAction
            gift={gift}
            language={language}
            editable={editable && Boolean(onGiftChange)}
            onActionLabelChange={(actionLabel) => onGiftChange?.({ actionLabel })}
          />
        ) : null}
      </div>
      {locked ? <Lock size={13} strokeWidth={1.5} className="shrink-0 opacity-70" /> : <GiftMark gift={gift} channel={channel} />}
    </div>
  );
}

function Cover({ gift, dark }: { gift: QuizGift; dark: boolean }) {
  if (gift.coverUrl) {
    return (
      <img
        src={gift.coverUrl}
        alt={gift.title || ""}
        decoding="async"
        className={`h-12 w-auto max-w-[64px] shrink-0 object-contain sm:h-14 ${
          dark
            ? "drop-shadow-[0_4px_12px_rgba(0,0,0,0.45)]"
            : "drop-shadow-[0_4px_10px_rgba(0,0,0,0.16)]"
        }`}
      />
    );
  }
  return (
    <div className="relative h-12 w-9 shrink-0 overflow-hidden rounded-sm" style={{ background: dark ? "#1A1A1E" : "#F4F1EA", border: dark ? "1px solid rgba(255,255,255,0.12)" : "1px solid rgba(9,9,11,0.10)" }}>
      <div className="absolute inset-x-1.5 top-2 h-px" style={{ background: dark ? "rgba(255,255,255,0.35)" : "rgba(9,9,11,0.25)" }} />
      <div className="absolute inset-x-1.5 top-4 h-px opacity-60" style={{ background: dark ? "rgba(255,255,255,0.35)" : "rgba(9,9,11,0.25)" }} />
      <div className="absolute inset-x-1.5 top-6 h-px opacity-40" style={{ background: dark ? "rgba(255,255,255,0.35)" : "rgba(9,9,11,0.25)" }} />
    </div>
  );
}

function GiftAction({
  gift,
  language,
  editable = false,
  onActionLabelChange,
}: {
  gift: QuizGift;
  language: SiteLanguage;
  editable?: boolean;
  onActionLabelChange?: (next: string) => void;
}) {
  const dict = getSiteDictionary(language);
  if (gift.type === "file" && gift.fileUrl) {
    if (editable && onActionLabelChange) {
      return (
        <span className="mt-1 inline-flex text-[11px] font-medium underline underline-offset-2">
          <InlineEditableText
            inline
            editable
            value={gift.actionLabel}
            placeholder={dict.downloadFile}
            ariaLabel="Текст кнопки файла"
            renderDisplay={(val) => val || dict.downloadFile}
            onChange={onActionLabelChange}
          />
        </span>
      );
    }
    return (
      <a className="mt-1 inline-flex text-[11px] font-medium underline underline-offset-2" href={gift.fileUrl} download={gift.fileName || undefined} target="_blank" rel="noreferrer">
        <span>{gift.actionLabel || dict.downloadFile}</span>
      </a>
    );
  }
  if (gift.type === "link" && gift.actionUrl) {
    if (editable && onActionLabelChange) {
      return (
        <span className="mt-1 inline-flex text-[11px] font-medium underline underline-offset-2">
          <InlineEditableText
            inline
            editable
            value={gift.actionLabel}
            placeholder={dict.openCatalog}
            ariaLabel="Текст кнопки ссылки"
            renderDisplay={(val) => val || dict.openCatalog}
            onChange={onActionLabelChange}
          />
        </span>
      );
    }
    return (
      <a className="mt-1 inline-flex text-[11px] font-medium underline underline-offset-2" href={gift.actionUrl} target="_blank" rel="noreferrer">
        <span>{gift.actionLabel || dict.openCatalog}</span>
      </a>
    );
  }
  return null;
}

export function UnlockedGifts({
  schema,
  palette,
  onSchemaChange,
}: {
  schema: QuizSchema;
  palette: QuizPalette;
  onSchemaChange?: (updater: QuizSchema | ((current: QuizSchema) => QuizSchema)) => void;
}) {
  const editable = Boolean(onSchemaChange);
  const lang = normalizeSiteLanguage(schema.language);
  const dict = getSiteDictionary(lang);
  const config = schema.giftsConfig;
  const channel = config.deliveryChannel;
  const gifts = config.showOnThankYou ? config.items : [];
  const hasResult = schema.resultPreview.enabled;
  if (!config.showOnThankYou && (!hasResult || channel === "page")) return null;
  if (gifts.length === 0 && channel === "page" && !hasResult) return null;
  if (gifts.length === 0 && !hasResult) return null;
  const dark = palette.bg === "#0A0A0C";
  const status = channel === "messenger" ? dict.deliveryStatusMessenger : channel === "email" ? dict.deliveryStatusEmail : dict.deliveryStatusPage;
  const StatusIcon = channel === "email" ? Mail : channel === "messenger" ? ArrowUpRight : CheckCircle2;
  const messenger = httpUrl(config.messengerUrl);
  return (
    <div className="mt-8">
      <p className="mb-3 flex items-center gap-2 text-xs font-medium" style={{ color: palette.accent }}>
        <StatusIcon size={14} strokeWidth={1.5} />
        <span>{status}</span>
      </p>
      {channel === "email" ? (
        <p className="mb-3 rounded-2xl px-3 py-3 text-sm leading-6" style={glass(dark)}>
          <InlineEditableText
            multiline
            editable={editable}
            maxLength={180}
            value={config.emailNote ?? ""}
            placeholder={dict.deliveryEmailFallback}
            ariaLabel="Текст уведомления на email"
            renderDisplay={(val) => val.trim() || dict.deliveryEmailFallback}
            onChange={(val) =>
              onSchemaChange?.((current) => ({
                ...current,
                giftsConfig: { ...current.giftsConfig, emailNote: val.slice(0, 180) || null },
              }))
            }
          />
        </p>
      ) : null}
      {channel === "messenger" && !messenger ? (
        <p className="mb-3 text-sm leading-6" style={{ color: palette.muted }}>
          <span>{dict.deliveryMessengerFallback}</span>
        </p>
      ) : null}
      {gifts.length > 0 ? (
        <div className="grid gap-2">
          {gifts.map((gift) => (
            <GiftCard
              key={gift.id}
              gift={gift}
              dark={dark}
              channel={channel}
              action={channel === "page"}
              language={lang}
              editable={editable}
              onGiftChange={
                onSchemaChange
                  ? (patch) =>
                      onSchemaChange((current) => ({
                        ...current,
                        giftsConfig: {
                          ...current.giftsConfig,
                          items: current.giftsConfig.items.map((entry) => (entry.id === gift.id ? { ...entry, ...patch } : entry)),
                        },
                      }))
                  : undefined
              }
            />
          ))}
        </div>
      ) : null}
      {channel === "messenger" && messenger ? (
        <a
          className="mt-3 inline-flex h-11 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-[#fff]"
          href={messenger}
          target="_blank"
          rel="noreferrer"
          style={{ background: palette.accent }}
          onClick={editable ? (event) => event.preventDefault() : undefined}
        >
          <span>{dict.openMessenger}</span>
          <ArrowUpRight size={16} strokeWidth={1.75} />
        </a>
      ) : null}
    </div>
  );
}

function GiftMark({ gift, channel }: { gift: QuizGift; channel: DeliveryChannel }) {
  if (channel === "email") return <Mail size={13} strokeWidth={1.5} className="shrink-0" />;
  if (channel === "messenger") return <ArrowUpRight size={13} strokeWidth={1.5} className="shrink-0" />;
  if (gift.type === "file") return <Download size={13} strokeWidth={1.5} className="shrink-0" />;
  if (gift.type === "link") return <ArrowUpRight size={13} strokeWidth={1.5} className="shrink-0" />;
  return <Unlock size={13} strokeWidth={1.5} className="shrink-0" />;
}

function httpUrl(value: string | null | undefined) {
  const url = value?.trim() ?? "";
  return /^https?:\/\//i.test(url) ? url : "";
}

function BulletMark({ item, index, style, accent }: { item: StartBullet; index: number; style: QuizSchema["startScreen"]["bullets"]["iconStyle"]; accent: string }) {
  if (style === "number") return <span className="mt-0.5 w-4 shrink-0 text-xs font-semibold" style={{ color: accent }}>{index + 1}</span>;
  const Icon = style === "icon" ? ICONS[(item.icon as keyof typeof ICONS) ?? "check"] ?? Check : Check;
  return <Icon size={14} strokeWidth={1.5} className="mt-0.5 shrink-0" color={accent} />;
}

function Headline({ text, style, accent, ink }: { text: string; style: QuizSchema["startScreen"]["highlightStyle"]; accent: string; ink: string }) {
  const parts = text.split(/(==(?:(?!==)[\s\S])+==)/g).filter(Boolean);
  return (
    <>
      {parts.map((part, index) => {
        const marked = part.startsWith("==") && part.endsWith("==");
        const value = marked ? part.slice(2, -2) : part;
        if (!marked) return <span key={index}>{value}</span>;
        if (style === "accent_text") {
          return (
            <span key={index} className="inline" style={{ color: accent }}>
              {value}
            </span>
          );
        }
        if (style === "underline") {
          return (
            <span
              key={index}
              className="inline box-decoration-clone"
              style={{
                backgroundImage: `linear-gradient(to top, ${accent} 0.12em, transparent 0.12em)`,
                boxDecorationBreak: "clone",
                WebkitBoxDecorationBreak: "clone",
              }}
            >
              {value}
            </span>
          );
        }
        return (
          <span
            key={index}
            className="inline box-decoration-clone rounded-[6px]"
            style={{
              background: accent,
              color: ink,
              boxDecorationBreak: "clone",
              WebkitBoxDecorationBreak: "clone",
              padding: "0.03em 0.2em 0.06em",
              lineHeight: 1,
            }}
          >
            {value}
          </span>
        );
      })}
    </>
  );
}

function Marks({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  return (
    <>
      {parts.map((part, index) => part.startsWith("**") && part.endsWith("**") ? <strong key={index} className="font-semibold">{part.slice(2, -2)}</strong> : <span key={index}>{part}</span>)}
    </>
  );
}

function ctaRow(sideBySide: boolean, centered: boolean, compact: boolean, editorial: boolean) {
  if (compact) return "mt-5 flex min-w-0 flex-col items-stretch gap-3";
  if (sideBySide && editorial) return "mt-5 flex min-w-0 flex-col items-stretch gap-3 @min-[1080px]/stage:flex-row @min-[1080px]/stage:flex-wrap @min-[1080px]/stage:items-center";
  if (sideBySide) return "mt-5 flex min-w-0 flex-col items-stretch gap-3 sm:flex-row sm:flex-wrap sm:items-center";
  if (centered) return "mt-5 flex min-w-0 flex-col items-stretch gap-3 sm:items-center";
  return "mt-5 flex min-w-0 flex-col items-stretch gap-3 sm:items-start";
}

function bulletGrid(bullets: QuizSchema["startScreen"]["bullets"], compact: boolean) {
  if (compact || bullets.layout === "stack") return false;
  if (bullets.layout === "grid_2") return true;
  return bullets.items.length === 4 && bullets.items.every((item) => item.text.length <= 72);
}

function glass(dark: boolean): CSSProperties {
  return dark
    ? { background: "rgba(10,10,12,0.46)", border: "1px solid rgba(255,255,255,0.12)", color: "#F4F4F5" }
    : { background: "rgba(255,255,255,0.74)", border: "1px solid rgba(9,9,11,0.10)", color: "#09090B" };
}

function liveMicro(text: string, count: number, language: SiteLanguage) {
  return replaceMicroQuestionCount(text, count, language);
}

function heroFrame(theme: ThemeConfig, mode: HeroContrastMode | undefined): ThemeConfig {
  return { ...theme, preset: heroPreset(theme.preset, mode ?? "theme") };
}

function heroPreset(preset: ThemePreset, mode: HeroContrastMode): ThemePreset {
  if (mode === "dark") return "dark_premium";
  if (mode === "light") return preset === "editorial_warm" ? "editorial_warm" : "light_minimal";
  return preset;
}

function veil(opacity: number) {
  return Math.min(0.94, Math.max(0, opacity)).toFixed(2);
}

type StartInk = { headline: string; fg: string; muted: string; line: string; dark: boolean };

function startInk(theme: ThemeConfig): StartInk {
  if (theme.preset === "dark_premium") {
    return { headline: "#FFFFFF", fg: "#F4F4F5", muted: "rgba(255,255,255,0.72)", line: "rgba(255,255,255,0.12)", dark: true };
  }
  if (theme.preset === "editorial_warm") {
    return { headline: "#1C1917", fg: "#1C1917", muted: "#57534E", line: "rgba(28,25,23,0.12)", dark: false };
  }
  return { headline: "#09090B", fg: "#09090B", muted: "#52525B", line: "rgba(9,9,11,0.08)", dark: false };
}

function surfaceBase(theme: ThemeConfig) {
  if (theme.preset === "light_minimal") return "#FAFAFA";
  if (theme.preset === "editorial_warm") return "#F6F2EA";
  return "#0B0B0F";
}

function architectural(theme: ThemeConfig) {
  if (theme.preset === "light_minimal") return "#FAFAFA";
  if (theme.preset === "editorial_warm") return "#F6F2EA";
  const glow = accentGlow(theme.accentColor || "#cf0234", 0.16);
  return `radial-gradient(ellipse at 88% 0%, ${glow}, transparent 46%), radial-gradient(ellipse at 50% 0%, rgba(255,255,255,0.05), transparent 36%), #0B0B0F`;
}

function accentGlow(hex: string, alpha: number) {
  const raw = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return `rgba(207,2,52,${alpha})`;
  const channel = (offset: number) => parseInt(raw.slice(offset, offset + 2), 16);
  return `rgba(${channel(0)},${channel(2)},${channel(4)},${alpha})`;
}
