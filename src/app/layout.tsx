import type { Metadata, Viewport } from "next";
import { Anton, Bebas_Neue, Inter, Montserrat, Plus_Jakarta_Sans } from "next/font/google";
import { Suspense } from "react";

import { GoogleTranslatePatch } from "@/components/google-translate-patch";
import { AppSidebarSkeleton } from "@/components/app-sidebar";
import { CookieConsent } from "@/components/CookieConsent";
import { SiteFooterGate } from "@/components/site-footer-gate";
import { SidebarData } from "@/components/sidebar-data";
import { SupportWidgetLoader } from "@/components/support/support-widget-loader";
import { Toaster } from "@/components/ui/toaster";
import { LocaleShell } from "@/lib/i18n/locale-shell";

import "./globals.css";

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  variable: "--font-inter",
  display: "swap",
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin", "latin-ext"],
  variable: "--font-jakarta",
  display: "swap",
});

const anton = Anton({
  weight: "400",
  // @ts-expect-error Anton includes Cyrillic; next/font subset typings lag Google Fonts
  subsets: ["latin", "cyrillic"],
  variable: "--font-anton-face",
  display: "swap",
});

const montserrat = Montserrat({
  subsets: ["latin", "cyrillic"],
  variable: "--font-montserrat-face",
  display: "swap",
});

const bebas = Bebas_Neue({
  weight: "400",
  // @ts-expect-error Bebas Neue includes Cyrillic; next/font subset typings lag Google Fonts
  subsets: ["latin", "cyrillic"],
  variable: "--font-bebas-face",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://www.strikeplatform.io"),
  title: {
    default: "STRIKE",
    template: "%s — STRIKE",
  },
  description: "Платформа для создания и управления ИИ-агентами.",
  openGraph: {
    title: "STRIKE — AI-агенты для продаж и поддержки",
    description: "Создавайте AI-агентов, квалифицируйте лидов и запускайте AI-кампании во всех каналах.",
    url: "https://www.strikeplatform.io",
    siteName: "STRIKE",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "STRIKE",
      },
    ],
    locale: "ru_RU",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "STRIKE — AI-агенты для продаж и поддержки",
    description: "Создавайте AI-агентов, квалифицируйте лидов и запускайте AI-кампании во всех каналах.",
    images: ["/og-image.png"],
  },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/icon.svg", type: "image/svg+xml" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#000000",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ru"
      className={`${inter.variable} ${jakarta.variable} ${anton.variable} ${montserrat.variable} ${bebas.variable} h-full bg-black`}
    >
      <body className="flex min-h-full flex-col bg-black font-sans text-zinc-400">
        <GoogleTranslatePatch />
        {/* AppShell читает usePathname (светлый портал vs тёмные публичные страницы): без Suspense пререндер роутов падает. */}
        <Suspense fallback={null}>
          <LocaleShell
            sidebar={
              <Suspense fallback={<AppSidebarSkeleton />}>
                <SidebarData />
              </Suspense>
            }
            footer={
              <Suspense fallback={null}>
                <SiteFooterGate />
              </Suspense>
            }
            supportWidget={
              <Suspense fallback={null}>
                <SupportWidgetLoader />
              </Suspense>
            }
          >
            {children}
          </LocaleShell>
        </Suspense>
        <Toaster />
        <Suspense fallback={null}>
          <CookieConsent />
        </Suspense>
      </body>
    </html>
  );
}
