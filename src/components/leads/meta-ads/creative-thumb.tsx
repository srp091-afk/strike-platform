"use client";

import { CreativeRender } from "@/components/creatives/CreativeRender";
import type { MetaAdSourceCreative } from "@/lib/meta/ads-campaign-server";

export const META_AD_CTA_OPTIONS = [
  { value: "LEARN_MORE", label: "Learn More / Подробнее" },
  { value: "SIGN_UP", label: "Sign Up / Записаться" },
  { value: "GET_QUOTE", label: "Get Quote / Узнать цену" },
  { value: "CONTACT_US", label: "Contact Us / Связаться" },
  { value: "BOOK_TRAVEL", label: "Book Now / Забронировать" },
  { value: "APPLY_NOW", label: "Apply Now / Оставить заявку" },
] as const;

export function CreativeThumb({ creative }: { creative: MetaAdSourceCreative }) {
  if (creative.renderedImageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={creative.renderedImageUrl}
        alt={creative.headline}
        className="h-full w-full object-cover"
      />
    );
  }
  const images =
    creative.imageUrls && creative.imageUrls.length > 0
      ? creative.imageUrls
      : creative.imageUrl
        ? [creative.imageUrl]
        : [];
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden [&>*]:!rounded-none">
      <CreativeRender
        styleId={creative.styleId}
        headline={creative.headline || "STRIKE"}
        subheadline={creative.subheadline || undefined}
        bullets={creative.bullets ?? []}
        antiBullets={creative.antiBullets ?? []}
        badge={creative.badge || undefined}
        buttonText={creative.buttonText || "Learn more"}
        images={images}
        accentColor={creative.accentColor || "#FFE600"}
        fontStyle={creative.fontStyle ?? undefined}
        region={creative.region || undefined}
        format={creative.aspectRatio}
      />
    </div>
  );
}
