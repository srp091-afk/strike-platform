import assert from "node:assert/strict";

import {
  buildUserMediaStoragePath,
  filterMediaAssets,
  isMissingMediaLibraryTableError,
  MEDIA_MAX_BYTES,
  normalizeFocalPoint,
  validateMediaFile,
  type UserMediaAsset,
} from "@/lib/media/media-library";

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

  // 5. normalizeFocalPoint normalizes valid focal points and defaults safely
  {
    assert.equal(normalizeFocalPoint("center"), "center");
    assert.equal(normalizeFocalPoint("left"), "left");
    assert.equal(normalizeFocalPoint("right"), "right");
    assert.equal(normalizeFocalPoint("top"), "top");
    assert.equal(normalizeFocalPoint("bottom"), "center");
    assert.equal(normalizeFocalPoint(undefined), "center");
    assert.equal(normalizeFocalPoint(null), "center");

    pass("normalizeFocalPoint supports center/left/right/top and defaults safely");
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

  console.log(`\nALL ${passed} MEDIA LIBRARY TESTS PASSED`);
}

runTests();
