import type { Metadata } from "next";
import Script from "next/script";
import { notFound } from "next/navigation";

import { LandingView } from "@/components/landing-view";
import { CustomCodeInjector } from "@/components/sites/custom-code-injector";
import { MetaAttributionCapture } from "@/components/sites/meta-attribution-capture";
import { PoweredByStrikeBadge } from "@/components/sites/quiz-footer";
import { QuizRunner } from "@/components/sites/quiz-runner";
import { SiteLanguageSync } from "@/components/sites/site-language-sync";
import { getLanding } from "@/lib/landings";
import {
  extractMetadataOther,
  parseCustomCode,
  resolvePublishedCustomCode,
  sanitizeGa4Id,
  sanitizeMetaPixelId,
  sanitizeYandexMetrikaId,
  type CustomTagAttributes,
} from "@/lib/sites/custom-code";
import { getSiteDictionary, getSiteDirection, getSiteLanguageConfig, normalizeSiteLanguage } from "@/lib/sites/i18n";
import type { SiteRecord } from "@/lib/sites/store";

export function siteMetadata(site: SiteRecord | null): Metadata {
  if (!site) return { title: getSiteDictionary("ru").siteFallbackTitle };
  const langConfig = getSiteLanguageConfig(site.language);
  const { headCode } = resolvePublishedCustomCode(site);
  const customMetaOther = site.status === "published" ? extractMetadataOther(headCode) : {};
  return {
    title: site.seo.title || site.title,
    description: site.seo.description || site.subtitle,
    openGraph: {
      locale: langConfig.intlLocale.replace("-", "_"),
      ...(site.seo.ogImageUrl ? { images: [site.seo.ogImageUrl] } : {}),
    },
    ...(Object.keys(customMetaOther).length > 0 ? { other: customMetaOther } : {}),
  };
}

export function PublishedSite({
  site,
  live,
  hideBadge = false,
  siteSlug,
}: {
  site: SiteRecord;
  live: boolean;
  hideBadge?: boolean;
  siteSlug?: string | null;
}) {
  const language = normalizeSiteLanguage(site.language);
  const dir = getSiteDirection(language);
  const dict = getSiteDictionary(language);
  const resolvedSlug = siteSlug ?? site.subdomain ?? site.slug;
  if (!live || site.status === "paused") {
    return (
      <main lang={language} dir={dir} className="grid min-h-screen place-items-center bg-[#fafafa] px-6 text-center text-[#09090b]">
        <SiteLanguageSync lang={language} />
        <div>
          <h1 className="text-3xl font-semibold"><span>{site.status === "paused" ? dict.sitePaused : dict.siteUnpublished}</span></h1>
          <p className="mt-3 text-sm text-[#52525b]"><span>{site.title}</span></p>
        </div>
        {!hideBadge ? <PoweredByStrikeBadge preset="light_minimal" floating siteSlug={resolvedSlug} /> : null}
      </main>
    );
  }
  if (site.siteType === "quiz" && site.published) {
    return (
      <>
        <SiteLanguageSync lang={language} />
        <MetaAttributionCapture />
        <Pixels site={site} />
        <CustomSiteCode site={site} />
        <QuizRunner
          schema={site.published}
          theme={site.theme}
          siteId={site.id}
          siteTitle={site.title}
          siteSlug={resolvedSlug}
          hideBadge={hideBadge}
          live
        />
      </>
    );
  }
  if (site.siteType === "landing") {
    return (
      <>
        <MetaAttributionCapture />
        <Pixels site={site} />
        <CustomSiteCode site={site} />
        <LandingBridge id={site.id} />
        {!hideBadge ? <PoweredByStrikeBadge preset="light_minimal" floating siteSlug={resolvedSlug} /> : null}
      </>
    );
  }
  notFound();
}

function Pixels({ site }: { site: SiteRecord }) {
  const metaId = sanitizeMetaPixelId(site.analytics.metaPixelId);
  const ga4 = sanitizeGa4Id(site.analytics.ga4Id);
  const ymId = sanitizeYandexMetrikaId(site.analytics.yandexMetrikaId);
  return (
    <>
      {metaId ? (
        <>
          <Script id={`meta-pixel-${metaId}`} strategy="afterInteractive">{`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');window.__strikeMetaPixelInited=window.__strikeMetaPixelInited||{};if(!window.__strikeMetaPixelInited['${metaId}']){window.__strikeMetaPixelInited['${metaId}']=true;fbq('init','${metaId}');fbq('track','PageView');}`}</Script>
          <noscript>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              height={1}
              width={1}
              style={{ display: "none" }}
              src={`https://www.facebook.com/tr?id=${metaId}&ev=PageView&noscript=1`}
              alt=""
            />
          </noscript>
        </>
      ) : null}
      {ga4 ? <Script src={`https://www.googletagmanager.com/gtag/js?id=${ga4}`} strategy="afterInteractive" /> : null}
      {ga4 ? <Script id={`ga4-${ga4}`} strategy="afterInteractive">{`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${ga4}');`}</Script> : null}
      {ymId ? <Script id={`ym-${ymId}`} data-metrika={ymId} strategy="afterInteractive">{`(function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};m[i].l=1*new Date();k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})(window,document,'script','https://mc.yandex.ru/metrika/tag.js','ym');ym(${Number(ymId)},'init',{clickmap:true,trackLinks:true,accurateTrackBounce:true});`}</Script> : null}
    </>
  );
}

const HTML_TO_REACT_ATTR: Record<string, string> = {
  crossorigin: "crossOrigin",
  referrerpolicy: "referrerPolicy",
  fetchpriority: "fetchPriority",
  "http-equiv": "httpEquiv",
  imagesizes: "imageSizes",
  imagesrcset: "imageSrcSet",
  hreflang: "hrefLang",
  charset: "charSet",
  class: "className",
};

function toReactTagProps(attrs: CustomTagAttributes): Record<string, string> {
  const props: Record<string, string> = {};
  for (const [key, value] of Object.entries(attrs)) {
    const reactKey = HTML_TO_REACT_ATTR[key] ?? key;
    if (reactKey === "dangerouslySetInnerHTML" || reactKey === "children" || reactKey === "key" || reactKey === "ref") {
      continue;
    }
    props[reactKey] = value;
  }
  return props;
}

function CustomSiteCode({ site }: { site: SiteRecord }) {
  const { headCode, footerCode } = resolvePublishedCustomCode(site);
  if (!headCode && !footerCode) return null;

  const parsedHead = parseCustomCode(headCode);
  const parsedFooter = parseCustomCode(footerCode);

  // `<meta name="..." content="...">` уже отдаётся в SSR `<head>` через `siteMetadata().other`.
  const extraHeadMetas = parsedHead.metas.filter(
    (node) => Boolean(node.attrs.property || node.attrs["http-equiv"]) || !node.attrs.name,
  );

  return (
    <>
      {extraHeadMetas.map((node, index) => (
        <meta key={`custom-meta-${index}`} {...toReactTagProps(node.attrs)} />
      ))}
      {parsedHead.links.map((node, index) => {
        const props = toReactTagProps(node.attrs);
        if (node.attrs.rel?.toLowerCase() === "stylesheet" && node.attrs.href) {
          return <link key={`custom-link-${index}`} {...props} precedence="default" />;
        }
        return <link key={`custom-link-${index}`} {...props} />;
      })}
      {parsedHead.styles.map((node, index) => (
        <style
          key={`custom-head-style-${index}`}
          {...toReactTagProps(node.attrs)}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: node.css }}
        />
      ))}
      {parsedHead.noscripts.map((node, index) => (
        <noscript
          key={`custom-head-noscript-${index}`}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: node.html }}
        />
      ))}
      {parsedHead.scripts.length > 0 ? (
        <CustomCodeInjector
          siteId={site.id}
          position="head"
          scripts={parsedHead.scripts}
        />
      ) : null}

      {parsedFooter.styles.map((node, index) => (
        <style
          key={`custom-footer-style-${index}`}
          {...toReactTagProps(node.attrs)}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: node.css }}
        />
      ))}
      {parsedFooter.noscripts.map((node, index) => (
        <noscript
          key={`custom-footer-noscript-${index}`}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: node.html }}
        />
      ))}
      {parsedFooter.scripts.length > 0 || parsedFooter.htmlBlocks.length > 0 ? (
        <CustomCodeInjector
          siteId={site.id}
          position="footer"
          scripts={parsedFooter.scripts}
          htmlBlocks={parsedFooter.htmlBlocks}
        />
      ) : null}
    </>
  );
}

async function LandingBridge({ id }: { id: string }) {
  const landing = await getLanding(id);
  if (!landing) notFound();
  const language = normalizeSiteLanguage(landing.document.language);
  const dir = getSiteDirection(language);
  return (
    <main lang={language} dir={dir} className="min-h-screen" style={{ background: landing.document.theme.background }}>
      <SiteLanguageSync lang={language} />
      <LandingView landing={landing} />
    </main>
  );
}
