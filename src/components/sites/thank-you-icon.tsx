"use client";

import { Calendar, ExternalLink, Globe } from "lucide-react";

import { ContactChannelIcon } from "@/components/sites/contact-channel-icon";
import { isContactChannelIconKey } from "@/lib/sites/contact-channel-icons";
import type { ThankYouActionIconKey } from "@/lib/sites/thank-you";

export function ThankYouIcon({
  icon,
  size = 17,
  className = "",
}: {
  icon: ThankYouActionIconKey;
  size?: number;
  className?: string;
}) {
  if (icon === "none") return null;
  if (isContactChannelIconKey(icon)) return <ContactChannelIcon icon={icon} size={size} className={className} />;
  if (icon === "globe") return <Globe size={size} strokeWidth={1.9} className={className} aria-hidden="true" />;
  if (icon === "external-link") return <ExternalLink size={size} strokeWidth={1.9} className={className} aria-hidden="true" />;
  if (icon === "calendar") return <Calendar size={size} strokeWidth={1.9} className={className} aria-hidden="true" />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      {icon === "facebook" ? (
        <path d="M13.5 22v-8.2h2.8l.5-3.3h-3.3V8.4c0-.95.4-1.7 1.8-1.7h1.6V3.8c-.3 0-1.3-.1-2.4-.1-2.5 0-4.1 1.5-4.1 4.2v2.6H7.6v3.3h2.8V22h3.1Z" />
      ) : null}
      {icon === "tiktok" ? (
        <path d="M16.6 2h-3.2v13.1a2.9 2.9 0 1 1-2.9-2.9c.3 0 .6 0 .8.1V9a6.1 6.1 0 1 0 5.3 6V8.6a7.4 7.4 0 0 0 4.3 1.4V6.8a4.3 4.3 0 0 1-4.3-4.8Z" />
      ) : null}
      {icon === "youtube" ? (
        <path d="M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2C2 8.8 2 12 2 12s0 3.2.4 4.8a2.5 2.5 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8c.4-1.6.4-4.8.4-4.8s0-3.2-.4-4.8ZM10 15V9l5.2 3L10 15Z" />
      ) : null}
    </svg>
  );
}
