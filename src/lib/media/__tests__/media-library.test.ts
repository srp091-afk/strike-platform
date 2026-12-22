import assert from "node:assert/strict";

import {
  buildUserMediaStoragePath,
  filterMediaAssets,
  focalPointFromNormalizedCoords,
  focalPointToNormalizedCoords,
  focalPointToObjectPosition,
  formatMediaErrorMessage,
  getFocalPointLabel,
  isMissingMediaLibraryTableError,
  MEDIA_MAX_BYTES,
  normalizeFocalPoint,
  stepFocalPoint,
  validateMediaFile,
  type FocalPoint,
  type UserMediaAsset,
} from "@/lib/media/media-library";
import {
  buildSiteAssetStoragePath,
  SITE_ASSET_LIMITS,
  validateSiteAssetFile,
} from "@/lib/sites/site-asset-upload";

function runTests() {
  let passed = 0;
  const pass = (name: string) => {
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. validateMediaFile accepts supported images (.jpg, .jpeg, .jfif, .png, .webp) & videos (.mp4, .webm)
  {
    const jpg = validateMediaFile({ name: "hero.jpg", type: "image/jpeg", size: 120_000 });
    assert.equal(jpg.ok, true);
    if (jpg.ok) {
      assert.equal(jpg.mediaType, "image");
      assert.equal(jpg.mimeType, "image/jpeg");
      assert.equal(jpg.normalizedExtension, "jpg");
    }

    const jpeg = validateMediaFile({ name: "photo.JPEG", type: "image/jpeg", size: 512_000 });
    assert.equal(jpeg.ok, true);

    // .jfif with image/jpeg, image/pjpeg, and empty MIME type (common on Windows / Gemini saves)
    for (const mime of ["image/jpeg", "image/pjpeg", "", "application/octet-stream"]) {
      const jfif = validateMediaFile({ name: "Generated Image.JFIF", type: mime, size: 350_000 });
      assert.equal(jfif.ok, true, `Expected .jfif with MIME "${mime}" to be accepted`);
      if (jfif.ok) {
        assert.equal(jfif.mediaType, "image");
        assert.equal(jfif.mimeType, "image/jpeg");
        assert.equal(jfif.normalizedExtension, "jpg");
      }
    }

    const png = validateMediaFile({ name: "shot.png", type: "image/png", size: 2_000_000 });
    assert.equal(png.ok, true);

    const webp = validateMediaFile({ name: "banner.webp", type: "image/webp", size: 800_000 });
    assert.equal(webp.ok, true);

    const mp4 = validateMediaFile({ name: "loop.mp4", type: "video/mp4", size: 12 * 1024 * 1024 });
    assert.equal(mp4.ok, true);
    if (mp4.ok) assert.equal(mp4.mediaType, "video");

    const webm = validateMediaFile({ name: "clip.webm", type: "video/webm", size: 5 * 1024 * 1024 });
    assert.equal(webm.ok, true);
    if (webm.ok) assert.equal(webm.mediaType, "video");

    pass("validateMediaFile accepts jpg, jpeg, jfif (with empty/jpeg MIME), png, webp, mp4, webm");
  }

  // 2. validateMediaFile rejects unsafe extensions, spoofed MIME types, empty and oversized files
  {
    for (const name of ["xss.svg", "page.html", "script.js", "payload.exe", "shell.php", "doc.pdf", "noext"]) {
      const res = validateMediaFile({ name, type: "", size: 1024 });
      assert.equal(res.ok, false, `Expected ${name} to be rejected`);
    }

    const spoofHtml = validateMediaFile({ name: "fake.jpg", type: "text/html", size: 1024 });
    assert.equal(spoofHtml.ok, false);

    const spoofSvg = validateMediaFile({ name: "fake.png", type: "image/svg+xml", size: 1024 });
    assert.equal(spoofSvg.ok, false);

    const spoofCross = validateMediaFile({ name: "fake.mp4", type: "image/jpeg", size: 1024 });
    assert.equal(spoofCross.ok, false);

    const empty = validateMediaFile({ name: "empty.jpg", type: "image/jpeg", size: 0 });
    assert.equal(empty.ok, false);

    const bigImg = validateMediaFile({ name: "huge.png", type: "image/png", size: MEDIA_MAX_BYTES.image + 1 });
    assert.equal(bigImg.ok, false);

    const bigVideo = validateMediaFile({ name: "huge.mp4", type: "video/mp4", size: MEDIA_MAX_BYTES.video + 1 });
    assert.equal(bigVideo.ok, false);

    pass("validateMediaFile rejects unsafe files, mismatched MIME types, empty files, and oversized files");
  }

  // 3. filterMediaAssets filters accurately by source and media type
  {
    const sample: UserMediaAsset[] = [
      {
        id: "1",
        user_id: "11111111-1111-4111-8111-111111111111",
        source: "upload",
        media_type: "image",
        storage_path: "u/a.jpg",
        public_url: "https://cdn.test/a.jpg",
        original_name: "a.jpg",
        mime_type: "image/jpeg",
        size_bytes: 100,
        prompt: null,
        funnel_id: null,
        created_at: "2026-12-14T10:00:00Z",
      },
      {
        id: "2",
        user_id: "11111111-1111-4111-8111-111111111111",
        source: "ai",
        media_type: "image",
        storage_path: "u/b.webp",
        public_url: "https://cdn.test/b.webp",
        original_name: "b.webp",
        mime_type: "image/webp",
        size_bytes: 200,
        prompt: "Minimal bathroom",
        funnel_id: null,
        created_at: "2026-12-14T10:01:00Z",
      },
      {
        id: "3",
        user_id: "11111111-1111-4111-8111-111111111111",
        source: "upload",
        media_type: "video",
        storage_path: "u/c.mp4",
        public_url: "https://cdn.test/c.mp4",
        original_name: "c.mp4",
        mime_type: "video/mp4",
        size_bytes: 300,
        prompt: null,
        funnel_id: null,
        created_at: "2026-12-14T10:02:00Z",
      },
    ];

    assert.equal(filterMediaAssets(sample, { source: "all" }).length, 3);
    assert.deepEqual(
      filterMediaAssets(sample, { source: "upload" }).map((item) => item.id),
      ["1", "3"],
    );
    assert.deepEqual(
      filterMediaAssets(sample, { source: "ai" }).map((item) => item.id),
      ["2"],
    );
    assert.deepEqual(
      filterMediaAssets(sample, { source: "upload", type: "video" }).map((item) => item.id),
      ["3"],
    );

    pass("filterMediaAssets filters by source (all/upload/ai) and media type");
  }

  // 4. buildUserMediaStoragePath stays scoped inside user_id and sanitizes traversal/special chars
  {
    const userId = "11111111-1111-4111-8111-111111111111";
    const path1 = buildUserMediaStoragePath({
      userId,
      source: "upload",
      originalName: "../../evil\\Фото Интерьера!.jfif",
      normalizedExtension: "jpg",
      timestamp: 1700000000000,
      uniqueId: "abc123",
    });
    assert.equal(path1, `${userId}/media-library/upload/1700000000000-abc123-evil-media.jpg`.replace("-evil-media", "-media"));
    assert.ok(path1.startsWith(`${userId}/media-library/upload/`));
    assert.equal(path1.includes(".."), false);
    assert.equal(path1.includes("\\"), false);

    const path2 = buildUserMediaStoragePath({
      userId,
      source: "ai",
      originalName: "Luxury Penthouse 2026.webp",
      normalizedExtension: "webp",
      timestamp: 1700000000001,
      uniqueId: "def456",
    });
    assert.equal(path2, `${userId}/media-library/ai/1700000000001-def456-luxury-penthouse-2026.webp`);

    assert.throws(() =>
      buildUserMediaStoragePath({
        userId: "../other-user",
        source: "upload",
        originalName: "test.jpg",
        normalizedExtension: "jpg",
      }),
    );

    pass("buildUserMediaStoragePath scopes paths under userId and prevents traversal");
  }

  // 5. normalizeFocalPoint normalizes all 9 3x3 focal points and defaults safely
  {
    const allPoints: FocalPoint[] = [
      "top-left",
      "top",
      "top-right",
      "left",
      "center",
      "right",
      "bottom-left",
      "bottom",
      "bottom-right",
    ];
    for (const point of allPoints) {
      assert.equal(normalizeFocalPoint(point), point);
    }
    assert.equal(normalizeFocalPoint("diagonal"), "center");
    assert.equal(normalizeFocalPoint(undefined), "center");
    assert.equal(normalizeFocalPoint(null), "center");

    pass("normalizeFocalPoint supports all 9 3x3 positions and defaults safely");
  }

  // 6. isMissingMediaLibraryTableError detects missing table errors accurately
  {
    assert.equal(isMissingMediaLibraryTableError({ code: "42P01", message: "relation does not exist" }), true);
    assert.equal(isMissingMediaLibraryTableError({ code: "PGRST205", message: "Could not find the table" }), true);
    assert.equal(
      isMissingMediaLibraryTableError({ message: "relation \"public.user_media_assets\" does not exist" }),
      true,
    );
    assert.equal(isMissingMediaLibraryTableError({ code: "23505", message: "duplicate key" }), false);

    pass("isMissingMediaLibraryTableError detects missing table errors without false positives");
  }

  // 7. Joystick coordinate snapping, objectPosition mapping, labels, and keyboard stepping
  {
    assert.equal(focalPointToObjectPosition("top-left"), "20% 18%");
    assert.equal(focalPointToObjectPosition("top"), "50% 18%");
    assert.equal(focalPointToObjectPosition("center"), "50% 50%");
    assert.equal(focalPointToObjectPosition("bottom-right"), "80% 82%");

    assert.equal(getFocalPointLabel("center"), "Центр");
    assert.equal(getFocalPointLabel("top-right"), "Сверху справа");
    assert.equal(getFocalPointLabel("bottom"), "Снизу");

    assert.equal(focalPointFromNormalizedCoords(0.1, 0.1), "top-left");
    assert.equal(focalPointFromNormalizedCoords(0.5, 0.1), "top");
    assert.equal(focalPointFromNormalizedCoords(0.9, 0.1), "top-right");
    assert.equal(focalPointFromNormalizedCoords(0.1, 0.5), "left");
    assert.equal(focalPointFromNormalizedCoords(0.5, 0.5), "center");
    assert.equal(focalPointFromNormalizedCoords(0.9, 0.5), "right");
    assert.equal(focalPointFromNormalizedCoords(0.1, 0.9), "bottom-left");
    assert.equal(focalPointFromNormalizedCoords(0.5, 0.9), "bottom");
    assert.equal(focalPointFromNormalizedCoords(0.9, 0.9), "bottom-right");
    // Out-of-bounds clamping & non-finite fallback
    assert.equal(focalPointFromNormalizedCoords(-2, 5), "bottom-left");
    assert.equal(focalPointFromNormalizedCoords(Number.NaN, Number.NaN), "center");

    assert.deepEqual(focalPointToNormalizedCoords("top-left"), { x: 0, y: 0 });
    assert.deepEqual(focalPointToNormalizedCoords("bottom-right"), { x: 1, y: 1 });

    // Keyboard navigation stays clamped to 3x3 bounds
    assert.equal(stepFocalPoint("center", -1, -1), "top-left");
    assert.equal(stepFocalPoint("top-left", -1, -1), "top-left");
    assert.equal(stepFocalPoint("bottom-right", 1, 1), "bottom-right");
    assert.equal(stepFocalPoint("left", 1, 1), "bottom");

    pass("Joystick focal-point coordinate snapping, CSS objectPosition, labels, and keyboard stepping work cleanly");
  }

  // 8. formatMediaErrorMessage translates 413, 415, 401/403, 429, 5xx, and network failures into clear Russian guidance
  {
    const err413Status = formatMediaErrorMessage({ status: 413, serverMessage: null }, "upload");
    assert.match(err413Status, /слишком большой/i);
    assert.match(err413Status, /сожмите|меньшего размера/i);

    const err413Proxy = formatMediaErrorMessage(
      { status: 500, serverMessage: "FUNCTION_PAYLOAD_TOO_LARGE" },
      "upload",
    );
    assert.match(err413Proxy, /слишком большой/i);

    const err413Code = formatMediaErrorMessage(413, "upload");
    assert.match(err413Code, /лимит сервера/i);

    const err401 = formatMediaErrorMessage({ status: 401 }, "upload");
    assert.match(err401, /сессия|войдите/i);

    const err403 = formatMediaErrorMessage({ status: 403 }, "delete");
    assert.match(err403, /прав/i);

    const err415 = formatMediaErrorMessage({ status: 415 }, "upload");
    assert.match(err415, /JFIF/i);

    const err429 = formatMediaErrorMessage({ status: 429 }, "generate");
    assert.match(err429, /подождите/i);

    const err500Html = formatMediaErrorMessage(
      { status: 500, serverMessage: "<!DOCTYPE html><html><body>500 Error</body></html>" },
      "upload",
    );
    assert.equal(err500Html.includes("<html>"), false);
    assert.match(err500Html, /код 500/i);

    const err503Clean = formatMediaErrorMessage(
      { status: 503, serverMessage: "Медиатека ещё не активирована в БД." },
      "delete",
    );
    assert.equal(err503Clean, "Медиатека ещё не активирована в БД.");

    const netErr = formatMediaErrorMessage(new TypeError("Failed to fetch"), "upload");
    assert.match(netErr, /соединение/i);

    const abortErr = formatMediaErrorMessage(new DOMException("The operation was aborted.", "AbortError"), "upload");
    assert.match(abortErr, /соединение|время ожидания/i);

    const clean400 = formatMediaErrorMessage(
      { status: 400, serverMessage: "Изображение слишком большое (максимум 10 МБ)." },
      "upload",
    );
    assert.equal(clean400, "Изображение слишком большое (максимум 10 МБ).");

    pass("formatMediaErrorMessage produces clear, actionable Russian messages for 413, 415, 401/403, 5xx, and network errors");
  }

  // 9. 1.jpeg (2.27 MB), image/jpg, gif, and site-asset signed upload validation
  {
    const size227Mb = Math.round(2.27 * 1024 * 1024);

    // Media library accepts 1.jpeg at 2.27 MB with image/jpeg and image/jpg, plus gif
    const jpeg227 = validateMediaFile({ name: "1.jpeg", type: "image/jpeg", size: size227Mb });
    assert.equal(jpeg227.ok, true);
    const jpeg227Alt = validateMediaFile({ name: "1.jpeg", type: "image/jpg", size: size227Mb });
    assert.equal(jpeg227Alt.ok, true);
    const gifMedia = validateMediaFile({ name: "anim.gif", type: "image/gif", size: 1_500_000 });
    assert.equal(gifMedia.ok, true);
    if (gifMedia.ok) {
      assert.equal(gifMedia.mediaType, "image");
      assert.equal(gifMedia.mimeType, "image/gif");
      assert.equal(gifMedia.normalizedExtension, "gif");
    }

    const mediaTooBigImg = validateMediaFile({
      name: "oversize.jpeg",
      type: "image/jpeg",
      size: MEDIA_MAX_BYTES.image + 1,
    });
    assert.equal(mediaTooBigImg.ok, false);
    if (!mediaTooBigImg.ok) assert.match(mediaTooBigImg.error, /10 МБ/);

    const mediaTooBigVid = validateMediaFile({
      name: "oversize.mp4",
      type: "video/mp4",
      size: MEDIA_MAX_BYTES.video + 1,
    });
    assert.equal(mediaTooBigVid.ok, false);
    if (!mediaTooBigVid.ok) assert.match(mediaTooBigVid.error, /25 МБ/);

    // Site asset validation accepts 1.jpeg (2.27 MB) across all image/hero kinds
    for (const kind of [
      "hero_media",
      "option_image",
      "match_image",
      "logo",
      "consultant_avatar",
      "gift_cover",
      "trust_avatar",
    ]) {
      const okRes = validateSiteAssetFile({
        kind,
        name: "1.jpeg",
        type: "image/jpeg",
        size: size227Mb,
      });
      assert.equal(okRes.ok, true, `Expected 1.jpeg (2.27 MB) to pass for ${kind}`);
    }

    // Site asset accepts image/jpg and image/gif
    const siteGifHero = validateSiteAssetFile({
      kind: "hero_media",
      name: "loop.gif",
      type: "image/gif",
      size: 1_200_000,
    });
    assert.equal(siteGifHero.ok, true);

    const siteGifOption = validateSiteAssetFile({
      kind: "option_image",
      name: "card.gif",
      type: "image/gif",
      size: 500_000,
    });
    assert.equal(siteGifOption.ok, true);

    const siteJpgMime = validateSiteAssetFile({
      kind: "option_image",
      name: "1.jpeg",
      type: "image/jpg",
      size: size227Mb,
    });
    assert.equal(siteJpgMime.ok, true);

    // Site asset rejects files above limits with clear Russian errors
    const tooBigImg = validateSiteAssetFile({
      kind: "option_image",
      name: "huge.jpeg",
      type: "image/jpeg",
      size: SITE_ASSET_LIMITS.image + 1,
    });
    assert.equal(tooBigImg.ok, false);
    if (!tooBigImg.ok) assert.match(tooBigImg.error, /10 МБ/);

    const tooBigVid = validateSiteAssetFile({
      kind: "consultant_video",
      name: "huge.mp4",
      type: "video/mp4",
      size: SITE_ASSET_LIMITS.video + 1,
    });
    assert.equal(tooBigVid.ok, false);
    if (!tooBigVid.ok) assert.match(tooBigVid.error, /25 МБ/);

    const tooBigFile = validateSiteAssetFile({
      kind: "gift_file",
      name: "huge.pdf",
      type: "application/pdf",
      size: SITE_ASSET_LIMITS.file + 1,
    });
    assert.equal(tooBigFile.ok, false);
    if (!tooBigFile.ok) assert.match(tooBigFile.error, /20 МБ/);

    // Kind/type mismatches rejected
    assert.equal(
      validateSiteAssetFile({ kind: "option_image", name: "clip.mp4", type: "video/mp4", size: 500_000 }).ok,
      false,
    );
    assert.equal(
      validateSiteAssetFile({ kind: "hero_media", name: "doc.pdf", type: "application/pdf", size: 500_000 }).ok,
      false,
    );

    // Storage path scoping and traversal safety
    const userId = "11111111-1111-4111-8111-111111111111";
    const siteId = "22222222-2222-4222-8222-222222222222";
    const sitePath = buildSiteAssetStoragePath({
      userId,
      siteId,
      kind: "hero_media",
      fileName: "../../secret/1.jpeg",
      normalizedExtension: "jpg",
      timestamp: 1700000000000,
      uniqueId: "a1b2c3",
    });
    assert.equal(sitePath, `${userId}/${siteId}/hero_media/1700000000000-a1b2c3-1.jpg`);
    assert.equal(sitePath.includes(".."), false);

    // 413 message does not mention outdated "до 4 МБ" limit
    const err413Updated = formatMediaErrorMessage(413, "upload");
    assert.equal(/до 4 МБ/i.test(err413Updated), false);
    assert.match(err413Updated, /10 МБ/);
    assert.match(err413Updated, /25 МБ/);

    pass("1.jpeg (2.27 MB), image/jpg, GIF, size limits, kind checks, and site-asset storage path validation pass");
  }

  console.log(`\nALL ${passed} MEDIA LIBRARY TESTS PASSED`);
}

runTests();
