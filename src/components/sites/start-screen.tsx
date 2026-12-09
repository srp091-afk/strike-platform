"use client";

import { ArrowUpRight, Check, CheckCircle2, Clock, Download, Home, Lock, Mail, MapPin, Shield, Star, Unlock, Wallet } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { QuizCtaButton } from "@/components/sites/cta-button";
import { TRUST_PORTRAITS } from "@/lib/sites/ai-avatars";
import { formatStepsLeft, getSiteDictionary, normalizeSiteLanguage, replaceMicroQuestionCount, type SiteLanguage } from "@/lib/sites/i18n";
import type { DeliveryChannel, HeroContrastMode, QuizGift, QuizSchema, StartBullet, ThemeConfig, ThemePreset } from "@/lib/sites/quiz-schema";
import { stripMarkers, tightenHeadline } from "@/lib/sites/quiz-polish";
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
}) {
  const fill = framed ? "min-h-full" : "min-h-[100svh]";
  const palette = quizPalette(theme);
  const start = schema.startScreen;
  const frame = heroFrame(theme, start.heroContrastMode);
  const gifts = schema.giftsConfig.showOnStart ? schema.giftsConfig.items : [];
  const tone = startInk(frame);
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
    />
  );

  if (start.layout === "editorial_split") {
    if (compact) return <EditorialMobile palette={palette} theme={frame} start={start} siteTitle={siteTitle} fill={fill} content={editorialCopy} />;
    if (pinnedSplit) return <EditorialDesktop palette={palette} theme={frame} start={start} siteTitle={siteTitle} fill={fill} framed content={editorialCopy} />;
    return (
      <div className="@container/stage w-full">
        <div className="@min-[760px]/stage:hidden">
          <EditorialMobile
            palette={palette}
            theme={frame}
            start={start}
            siteTitle={siteTitle}
            fill={fill}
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
              />
            )}
          />
        </div>
        <div className="hidden @min-[760px]/stage:block"><EditorialDesktop palette={palette} theme={frame} start={start} siteTitle={siteTitle} fill={fill} framed={framed} content={editorialCopy} /></div>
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
}: {
  palette: QuizPalette;
  theme: ThemeConfig;
  start: QuizSchema["startScreen"];
  siteTitle: string;
  fill: string;
  framed?: boolean;
  content: ReactNode;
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
        <BrandMark start={start} theme={theme} siteTitle={siteTitle} className="left-5 top-5" light />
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
}: {
  palette: QuizPalette;
  theme: ThemeConfig;
  start: QuizSchema["startScreen"];
  siteTitle: string;
  fill: string;
  content: ReactNode;
}) {
  return (
    <div className={`relative flex ${fill} w-full flex-col overflow-hidden`} style={{ background: architectural(theme), color: startInk(theme).fg, fontFamily: palette.font }}>
      <div className="relative h-[168px] shrink-0 overflow-hidden">
        <Media start={start} theme={theme} />
        <BrandMark start={start} theme={theme} siteTitle={siteTitle} className="left-4 top-4" light />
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
  const position = start.media.focalPoint === "left" ? "30% center" : start.media.focalPoint === "right" ? "72% center" : start.media.focalPoint === "top" ? "center 18%" : "center center";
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
}) {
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
  const trust = trustVisible(start) ? <TrustBadge start={start} theme={theme} /> : null;
  const trustOnTop = start.trustBadgePosition === "top_header";
  const brandInCopy = start.layout !== "editorial_split";
  const brandName = stripMarkers(start.brand.name || siteTitle);
  const brandVisible = brandInCopy && start.brand.show && Boolean(brandName || start.brand.logoUrl || theme.logoUrl);
  return (
    <div className={`min-w-0 max-w-full ${centered ? "text-center" : "text-left"}`} style={{ color: tone.fg }}>
      {brandVisible || (trust && trustOnTop) ? (
        <div className={`mb-4 flex flex-wrap items-center gap-3 ${centered ? "justify-center" : ""}`}>
          {brandVisible ? <BrandMark start={start} theme={theme} siteTitle={siteTitle} /> : null}
          {trust && trustOnTop ? (
            <>
              {brandVisible ? <span className="h-3 w-px shrink-0" style={{ background: tone.line }} aria-hidden /> : null}
              {trust}
            </>
          ) : null}
        </div>
      ) : null}
      {start.eyebrow.show && start.eyebrow.text ? (
        <p className="inline-flex max-w-full rounded-full px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.16em]" style={{ color: tone.fg, border: `1px solid ${tone.line}` }}>
          <span className="min-w-0 break-words">{start.eyebrow.text}</span>
        </p>
      ) : null}
      <h1 className={`max-w-full break-words font-semibold tracking-[-0.03em] ${headlineLead} ${headlineSize}`} style={{ color: tone.headline, lineHeight: badgeLead ? "calc(1.36em + 8px)" : 1.15 }}>
        <Headline text={tightenHeadline(start.headline)} style={start.highlightStyle} accent={palette.accent} ink={ink} />
      </h1>
      {start.subheadline.show && start.subheadline.text ? (
        <p className={`mt-3 max-w-xl break-words text-sm leading-6 ${centered ? "mx-auto" : ""} ${compact ? "" : editorial ? "@min-[1200px]/stage:text-base" : "md:text-base"}`} style={{ color: tone.muted }}>
          <Marks text={start.subheadline.text} />
        </p>
      ) : null}
      {start.bullets.show && start.bullets.items.length > 0 ? (
        <ul className={`mt-4 min-w-0 ${grid ? (editorial ? "grid grid-cols-1 gap-2 @min-[1200px]/stage:grid-cols-2 @min-[1200px]/stage:gap-x-4" : "grid grid-cols-2 gap-x-4 gap-y-2") : "grid gap-2"} ${centered && !grid ? "mx-auto max-w-md text-left" : ""}`}>
          {start.bullets.items.map((item, index) => (
            <li key={item.id} className="flex min-w-0 items-start gap-2 text-[13px] leading-5">
              <BulletMark item={item} index={index} style={start.bullets.iconStyle} accent={palette.accent} />
              <span className="min-w-0 break-words"><Marks text={item.text} /></span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className={ctaRow(sideBySide, centered, compact, editorial)}>
        <QuizCtaButton
          label={start.ctaText || dict.startCta}
          accent={palette.accent}
          radius={palette.radius}
          animation={start.ctaAnimation}
          compact={compact}
          editorial={editorial && !compact}
          onClick={onStart}
        />
        {gifts.length === 1 && !centered ? (
          <GiftCard gift={gifts[0]!} dark={tone.dark} locked label={schema.giftsConfig.sectionLabel} width={compact ? "full" : "aside"} language={lang} />
        ) : null}
      </div>
      {start.ctaMicroText.show && start.ctaMicroText.text ? (
        <p className="mt-2 break-words text-[11px]" style={{ color: tone.muted }}><span>{liveMicro(start.ctaMicroText.text, schema.steps.length, lang)}</span></p>
      ) : null}
      {trust && !trustOnTop ? <div className={`mt-5 flex ${centered ? "justify-center" : ""}`}>{trust}</div> : null}
      {gifts.length > 1 || (gifts.length === 1 && centered) ? (
        <div className={`mt-3 min-w-0 ${compact || editorial ? "grid gap-2 @min-[1200px]/stage:grid-cols-2" : gifts.length > 2 ? "grid grid-cols-3 gap-2" : "grid grid-cols-2 gap-2"}`}>
          {gifts.map((gift) => <GiftCard key={gift.id} gift={gift} dark={tone.dark} locked label={schema.giftsConfig.sectionLabel} language={lang} />)}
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
}: {
  start: QuizSchema["startScreen"];
  theme: ThemeConfig;
  siteTitle: string;
  className?: string;
  light?: boolean;
}) {
  if (!start.brand.show) return null;
  const logo = start.brand.logoUrl || theme.logoUrl;
  const name = stripMarkers(start.brand.name || siteTitle);
  if (!logo && !name) return null;
  return (
    <div className={`flex max-w-full items-center ${className ?? ""} ${light ? "absolute" : ""}`}>
      {logo ? (
        <img src={logo} alt={name || "Logo"} className="max-h-8 w-auto max-w-full object-contain sm:max-h-9" />
      ) : (
        <span className="text-xs font-medium tracking-wide" style={light ? { color: "#F4F4F5" } : undefined}>{name}</span>
      )}
    </div>
  );
}

function trustVisible(start: QuizSchema["startScreen"]) {
  return start.trustBadge.show && Boolean(start.trustBadge.primaryText);
}

function TrustBadge({ start, theme }: { start: QuizSchema["startScreen"]; theme: ThemeConfig }) {
  const tone = startInk(theme);
  const variant = start.trustBadgeVariant;
  const secondary = start.trustBadge.secondaryText;
  return (
    <div className="inline-flex max-w-full items-center gap-2.5">
      {variant === "avatars" || variant === "brands" ? <FaceStack start={start} theme={theme} kind={variant} /> : null}
      {variant === "rating" ? <RatingStars /> : null}
      {variant === "dot" ? <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: "#34D399", boxShadow: "0 0 0 4px rgba(52,211,153,0.22)" }} /> : null}
      <span className="min-w-0 text-left">
        <span className="block text-[13px] font-medium leading-4" style={{ color: tone.fg }}>
          {variant === "rating" ? <span className="mr-1.5 font-semibold">{start.trustBadgeRating || "4.9"}</span> : null}
          <Marks text={start.trustBadge.primaryText} />
        </span>
        {secondary ? (
          <span className="mt-0.5 block text-[12px] leading-4" style={{ color: tone.fg, opacity: 0.65 }}>
            <Marks text={secondary} />
          </span>
        ) : null}
      </span>
    </div>
  );
}

function RatingStars() {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5" aria-hidden>
      {Array.from({ length: 5 }, (_, index) => <Star key={index} size={13} fill="#F5B301" color="#F5B301" strokeWidth={0} />)}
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

export function GiftCard({ gift, dark, locked, action, label, channel = "page", width = "full", language = "ru" }: { gift: QuizGift; dark: boolean; locked?: boolean; action?: boolean; label?: string; channel?: DeliveryChannel; width?: "full" | "aside"; language?: SiteLanguage }) {
  const direct = action && channel === "page";
  const aside = width === "aside";
  return (
    <div className={aside ? "inline-flex w-full min-w-0 max-w-full items-center gap-3.5 rounded-2xl px-4 py-2.5 backdrop-blur-md sm:w-fit sm:max-w-[340px]" : "flex min-w-0 items-center gap-3 rounded-2xl px-3 py-2 backdrop-blur-md"} style={glass(dark)}>
      <Cover gift={gift} dark={dark} />
      <div className={aside ? "min-w-0" : "min-w-0 flex-1"}>
        {label ? <p className="mb-1 text-[10px] uppercase tracking-[0.08em] opacity-55"><span>{label}</span></p> : null}
        <p className="truncate text-xs font-medium"><span>{gift.title}</span></p>
        {gift.subtitle ? <p className="truncate text-[11px] opacity-70"><span>{gift.subtitle}</span></p> : null}
        {direct ? <GiftAction gift={gift} language={language} /> : null}
      </div>
      {locked ? <Lock size={13} strokeWidth={1.5} className="shrink-0 opacity-70" /> : <GiftMark gift={gift} channel={channel} />}
    </div>
  );
}

function Cover({ gift, dark }: { gift: QuizGift; dark: boolean }) {
  if (gift.coverUrl) return <img src={gift.coverUrl} alt="" className="h-12 w-9 shrink-0 rounded-sm object-cover" />;
  return (
    <div className="relative h-12 w-9 shrink-0 overflow-hidden rounded-sm" style={{ background: dark ? "#1A1A1E" : "#F4F1EA", border: dark ? "1px solid rgba(255,255,255,0.12)" : "1px solid rgba(9,9,11,0.10)" }}>
      <div className="absolute inset-x-1.5 top-2 h-px" style={{ background: dark ? "rgba(255,255,255,0.35)" : "rgba(9,9,11,0.25)" }} />
      <div className="absolute inset-x-1.5 top-4 h-px opacity-60" style={{ background: dark ? "rgba(255,255,255,0.35)" : "rgba(9,9,11,0.25)" }} />
      <div className="absolute inset-x-1.5 top-6 h-px opacity-40" style={{ background: dark ? "rgba(255,255,255,0.35)" : "rgba(9,9,11,0.25)" }} />
    </div>
  );
}

function GiftAction({ gift, language }: { gift: QuizGift; language: SiteLanguage }) {
  const dict = getSiteDictionary(language);
  if (gift.type === "file" && gift.fileUrl) {
    return (
      <a className="mt-1 inline-flex text-[11px] font-medium underline underline-offset-2" href={gift.fileUrl} download={gift.fileName || undefined} target="_blank" rel="noreferrer">
        <span>{gift.actionLabel || dict.downloadFile}</span>
      </a>
    );
  }
  if (gift.type === "link" && gift.actionUrl) {
    return (
      <a className="mt-1 inline-flex text-[11px] font-medium underline underline-offset-2" href={gift.actionUrl} target="_blank" rel="noreferrer">
        <span>{gift.actionLabel || dict.openCatalog}</span>
      </a>
    );
  }
  return null;
}

export function UnlockedGifts({ schema, palette }: { schema: QuizSchema; palette: QuizPalette }) {
  const lang = normalizeSiteLanguage(schema.language);
  const dict = getSiteDictionary(lang);
  const config = schema.giftsConfig;
  const channel = config.deliveryChannel;
  const gifts = config.showOnThankYou ? config.items : [];
  const hasResult = schema.resultPreview.enabled;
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
          <span>{config.emailNote?.trim() || dict.deliveryEmailFallback}</span>
        </p>
      ) : null}
      {channel === "messenger" && !messenger ? (
        <p className="mb-3 text-sm leading-6" style={{ color: palette.muted }}>
          <span>{dict.deliveryMessengerFallback}</span>
        </p>
      ) : null}
      {gifts.length > 0 ? (
        <div className="grid gap-2">
          {gifts.map((gift) => <GiftCard key={gift.id} gift={gift} dark={dark} channel={channel} action={channel === "page"} language={lang} />)}
        </div>
      ) : null}
      {channel === "messenger" && messenger ? (
        <a className="mt-3 inline-flex h-11 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-[#fff]" href={messenger} target="_blank" rel="noreferrer" style={{ background: palette.accent }}>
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
  const parts = text.split(/(==[^=]+==)/g).filter(Boolean);
  return (
    <>
      {parts.map((part, index) => {
        const marked = part.startsWith("==") && part.endsWith("==");
        const value = marked ? part.slice(2, -2) : part;
        if (!marked) return <span key={index}>{value}</span>;
        if (style === "accent_text") return <span key={index} style={{ color: accent }}>{value}</span>;
        if (style === "underline") return <span key={index} style={{ boxShadow: `inset 0 -0.12em 0 ${accent}` }}>{value}</span>;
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
