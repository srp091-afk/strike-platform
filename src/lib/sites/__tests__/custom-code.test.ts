import assert from "node:assert/strict";

import {
  extractMetadataOther,
  hashCustomCode,
  MAX_CUSTOM_CODE_LENGTH,
  parseCustomCode,
  resolvePublishedCustomCode,
  sanitizeGa4Id,
  sanitizeMetaPixelId,
  sanitizeYandexMetrikaId,
} from "@/lib/sites/custom-code";
import { blankQuiz, emptySeo, parseAnalytics, parseQuizSchema } from "@/lib/sites/quiz-schema";
import { buildClonedSitePayload, type SourceSiteRow } from "@/lib/sites/transfer-site";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  const META_PIXEL_SNIPPET = `<!-- Meta Pixel Code -->
<meta name="facebook-domain-verification" content="abc123verifytoken" />
<script>
!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '123456789012345');
fbq('track', 'PageView');
</script>
<noscript><img height="1" width="1" style="display:none"
src="https://www.facebook.com/tr?id=123456789012345&ev=PageView&noscript=1"
/></noscript>
<!-- End Meta Pixel Code -->`;

  const FOOTER_SNIPPET = `<div id="custom-chat-root" data-bot="support"></div>
<script src="https://cdn.example.com/widget.js" defer data-env="prod"></script>
<script>
  window.MY_WIDGET = { ready: true, tag: "<!-- not a comment -->" };
</script>`;

  // 1. Pixel ID sanitizers
  {
    assert.equal(sanitizeMetaPixelId("123456789012345"), "123456789012345");
    assert.equal(sanitizeMetaPixelId("  987654321  "), "987654321");
    assert.equal(sanitizeMetaPixelId("abc123"), "");
    assert.equal(sanitizeMetaPixelId("<script>alert(1)</script>"), "");
    assert.equal(sanitizeMetaPixelId("123"), "");

    assert.equal(sanitizeGa4Id("G-ABCD1234"), "G-ABCD1234");
    assert.equal(sanitizeGa4Id("  G-TEST_01  "), "G-TEST_01");
    assert.equal(sanitizeGa4Id("bad id!"), "");

    assert.equal(sanitizeYandexMetrikaId("98765432"), "98765432");
    assert.equal(sanitizeYandexMetrikaId(" 123456 "), "123456");
    assert.equal(sanitizeYandexMetrikaId("9876abc"), "");
    assert.equal(sanitizeYandexMetrikaId("12"), "");
    pass("sanitizeMetaPixelId, sanitizeGa4Id, and sanitizeYandexMetrikaId validate strictly and trim whitespace");
  }

  // 2. parseQuizSchema backward compatibility & lossless custom code roundtrip
  {
    const legacy = parseQuizSchema({ steps: [] });
    assert.equal(legacy.customHeadCode, undefined);
    assert.equal(legacy.customFooterCode, undefined);

    const blankOnly = parseQuizSchema({
      ...blankQuiz("Test"),
      customHeadCode: "   \n\t  ",
      customFooterCode: "",
    });
    assert.equal(blankOnly.customHeadCode, undefined);
    assert.equal(blankOnly.customFooterCode, undefined);

    const withSnippets = parseQuizSchema({
      ...blankQuiz("Test"),
      customHeadCode: META_PIXEL_SNIPPET,
      customFooterCode: FOOTER_SNIPPET,
    });
    assert.equal(withSnippets.customHeadCode, META_PIXEL_SNIPPET);
    assert.equal(withSnippets.customFooterCode, FOOTER_SNIPPET);

    const oversized = "a".repeat(MAX_CUSTOM_CODE_LENGTH + 500);
    const capped = parseQuizSchema({
      ...blankQuiz("Test"),
      customHeadCode: oversized,
      customFooterCode: oversized,
    });
    assert.equal(capped.customHeadCode?.length, MAX_CUSTOM_CODE_LENGTH);
    assert.equal(capped.customFooterCode?.length, MAX_CUSTOM_CODE_LENGTH);
    pass("parseQuizSchema keeps backward compatibility, preserves snippets verbatim, and enforces 20k limit");
  }

  // 3. parseAnalytics backward compatibility & 20k limit
  {
    const legacy = parseAnalytics({});
    assert.equal(legacy.headCode, "");
    assert.equal(legacy.customHeadCode, "");
    assert.equal(legacy.customFooterCode, "");

    const oversized = `<script>${"x".repeat(MAX_CUSTOM_CODE_LENGTH)}</script>`;
    const parsed = parseAnalytics({
      headCode: oversized,
      customHeadCode: META_PIXEL_SNIPPET,
      customFooterCode: FOOTER_SNIPPET,
    });
    assert.equal(parsed.headCode.length, MAX_CUSTOM_CODE_LENGTH);
    assert.equal(parsed.customHeadCode, META_PIXEL_SNIPPET);
    assert.equal(parsed.customFooterCode, FOOTER_SNIPPET);
    pass("parseAnalytics supports customHeadCode/customFooterCode and raises headCode limit to 20k");
  }

  // 4. parseCustomCode handles full Meta Pixel snippet, external/inline scripts, links, styles, meta, noscript, HTML widgets
  {
    const parsed = parseCustomCode(`${META_PIXEL_SNIPPET}
<link rel="stylesheet" href="https://cdn.example.com/custom.css?a=1&amp;b=2" crossorigin="anonymous" />
<style>.custom-badge { color: red; }</style>
<meta property="fb:app_id" content="999888777" />`);

    assert.equal(parsed.metas.length, 2);
    assert.deepEqual(parsed.metas[0].attrs, {
      name: "facebook-domain-verification",
      content: "abc123verifytoken",
    });
    assert.deepEqual(parsed.metas[1].attrs, {
      property: "fb:app_id",
      content: "999888777",
    });

    assert.equal(parsed.links.length, 1);
    assert.equal(parsed.links[0].attrs.rel, "stylesheet");
    assert.equal(parsed.links[0].attrs.href, "https://cdn.example.com/custom.css?a=1&b=2");
    assert.equal(parsed.links[0].attrs.crossorigin, "anonymous");

    assert.equal(parsed.styles.length, 1);
    assert.equal(parsed.styles[0].css, ".custom-badge { color: red; }");

    assert.equal(parsed.scripts.length, 1);
    assert.equal(parsed.scripts[0].src, undefined);
    assert.ok(parsed.scripts[0].content.includes("fbq('init', '123456789012345');"));
    assert.ok(parsed.scripts[0].content.includes("fbq('track', 'PageView');"));

    assert.equal(parsed.noscripts.length, 1);
    assert.ok(parsed.noscripts[0].html.includes("facebook.com/tr?id=123456789012345"));
    assert.equal(parsed.htmlBlocks.length, 0);

    const footerParsed = parseCustomCode(FOOTER_SNIPPET);
    assert.equal(footerParsed.htmlBlocks.length, 1);
    assert.equal(footerParsed.htmlBlocks[0].html, '<div id="custom-chat-root" data-bot="support"></div>');
    assert.equal(footerParsed.scripts.length, 2);
    assert.equal(footerParsed.scripts[0].src, "https://cdn.example.com/widget.js");
    assert.equal(footerParsed.scripts[0].attrs.defer, "");
    assert.equal(footerParsed.scripts[0].attrs["data-env"], "prod");
    assert.ok(footerParsed.scripts[1].content.includes("<!-- not a comment -->"));
    pass("parseCustomCode accurately separates comments, meta, link, style, noscript, scripts, and HTML widgets without corrupting script bodies");
  }

  // 5. extractMetadataOther and malformed input resilience
  {
    const other = extractMetadataOther(`
      <meta name="facebook-domain-verification" content="verify-1" />
      <meta name="facebook-domain-verification" content="verify-2" />
      <meta name="google-site-verification" content="gsite-ok" />
      <meta property="og:title" content="Ignored because property" />
      <meta http-equiv="refresh" content="0;url=https://evil.example" />
      <meta name="__proto__" content="blocked" />
    `);
    assert.deepEqual(other["facebook-domain-verification"], ["verify-1", "verify-2"]);
    assert.equal(other["google-site-verification"], "gsite-ok");
    assert.equal(other["og:title"], undefined);
    assert.equal(other["refresh"], undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(other, "__proto__"), false);

    // Unclosed comment / unclosed script / stray angle brackets must not hang or throw
    const malformed = parseCustomCode(`<!-- unclosed comment`);
    assert.equal(malformed.scripts.length, 0);
    const unclosedScript = parseCustomCode(`<script>console.log(1 < 2)`);
    assert.equal(unclosedScript.scripts.length, 1);
    assert.equal(unclosedScript.scripts[0].content, "console.log(1 < 2)");
    const stray = parseCustomCode(`< div <meta name="a" content="b">`);
    assert.equal(stray.metas.length, 1);
    assert.ok(hashCustomCode("abc").length === 8);
    assert.equal(hashCustomCode("abc"), hashCustomCode("abc"));
    pass("extractMetadataOther handles duplicates, skips property/http-equiv/proto, and parseCustomCode resists malformed markup");
  }

  // 6. resolvePublishedCustomCode respects published status and legacy fallback
  {
    assert.deepEqual(
      resolvePublishedCustomCode({
        status: "draft",
        published: { customHeadCode: META_PIXEL_SNIPPET, customFooterCode: FOOTER_SNIPPET },
        analytics: { headCode: "<script>legacy()</script>" },
      }),
      { headCode: "", footerCode: "" },
    );

    assert.deepEqual(
      resolvePublishedCustomCode({
        status: "published",
        published: { customHeadCode: META_PIXEL_SNIPPET, customFooterCode: FOOTER_SNIPPET },
        analytics: { headCode: "<script>legacy()</script>" },
      }),
      { headCode: META_PIXEL_SNIPPET, footerCode: FOOTER_SNIPPET },
    );

    assert.deepEqual(
      resolvePublishedCustomCode({
        status: "published",
        published: {},
        analytics: { headCode: "<script>legacy()</script>", customFooterCode: "<!-- ft -->" },
      }),
      { headCode: "<script>legacy()</script>", footerCode: "<!-- ft -->" },
    );
    pass("resolvePublishedCustomCode enforces published status and falls back cleanly for legacy sites");
  }

  // 7. transfer-site clears customHeadCode/customFooterCode when includeIntegrations=false and preserves when true
  {
    const schema = blankQuiz("Transfer Test");
    schema.customHeadCode = META_PIXEL_SNIPPET;
    schema.customFooterCode = FOOTER_SNIPPET;

    const source: SourceSiteRow = {
      id: "site-src",
      user_id: "user-1",
      slug: "src-site",
      title: "Source",
      status: "published",
      draft_schema: schema,
      published_schema: schema,
      analytics_config: {
        metaPixelId: "1234567890",
        ga4Id: "G-12345",
        yandexMetrikaId: "99887766",
        tiktokPixelId: "",
        headCode: "",
        customHeadCode: META_PIXEL_SNIPPET,
        customFooterCode: FOOTER_SNIPPET,
        syncLeads: true,
        whatsapp: "",
        telegram: "",
      },
      seo_config: emptySeo("Source"),
    };

    const safeClone = buildClonedSitePayload(source, {
      recipientUserId: "user-2",
      newSlug: "src-site-copy",
      includeIntegrations: false,
    });
    const safeDraft = safeClone.draft_schema as typeof schema;
    assert.equal(safeDraft.customHeadCode, undefined);
    assert.equal(safeDraft.customFooterCode, undefined);
    assert.equal((safeClone.analytics_config as { customHeadCode: string }).customHeadCode, "");
    assert.equal((safeClone.analytics_config as { customFooterCode: string }).customFooterCode, "");

    const fullClone = buildClonedSitePayload(source, {
      recipientUserId: "user-2",
      newSlug: "src-site-copy-2",
      includeIntegrations: true,
    });
    const fullDraft = fullClone.draft_schema as typeof schema;
    assert.equal(fullDraft.customHeadCode, META_PIXEL_SNIPPET);
    assert.equal(fullDraft.customFooterCode, FOOTER_SNIPPET);
    assert.equal((fullClone.analytics_config as { customHeadCode: string }).customHeadCode, META_PIXEL_SNIPPET);
    assert.equal((fullClone.analytics_config as { customFooterCode: string }).customFooterCode, FOOTER_SNIPPET);
    pass("buildClonedSitePayload clears customHeadCode/customFooterCode when includeIntegrations=false and preserves them when true");
  }

  console.log(`\nALL ${passed} CUSTOM CODE TESTS PASSED`);
}

runTests();
