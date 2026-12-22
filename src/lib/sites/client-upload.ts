"use client";

import {
  formatMediaErrorMessage,
  validateMediaFile,
  type MediaType,
  type UserMediaAsset,
} from "@/lib/media/media-library";
import { validateSiteAssetFile, type SiteAssetGroup, type SiteAssetKind } from "@/lib/sites/site-asset-upload";
import { createSupabaseBrowserClient } from "@/lib/supabase";

/**
 * Ensures the File's `.type` matches the normalized MIME type before sending
 * via Supabase `uploadToSignedUrl`, because `@supabase/storage-js` builds
 * FormData using `file.type` and ignores `options.contentType` for File/Blob.
 */
function normalizeFileForUpload(file: File, mimeType: string): File {
  if (file.type === mimeType) return file;
  return new File([file], file.name, { type: mimeType, lastModified: file.lastModified });
}

function uploadBlobToSignedUrlWithProgress(
  signedUrl: string,
  file: File,
  onProgress: (pct: number) => void,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    const body = new FormData();
    body.append("cacheControl", "31536000");
    body.append("", file);

    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve({ ok: true });
        return;
      }
      let serverMessage: string | null = null;
      try {
        const parsed = JSON.parse(xhr.responseText || "{}") as { message?: string; error?: string };
        serverMessage = parsed.message || parsed.error || null;
      } catch {
        serverMessage = xhr.responseText || null;
      }
      resolve({
        ok: false,
        error: formatMediaErrorMessage({ status: xhr.status, serverMessage }, "upload"),
      });
    };
    xhr.onerror = () => {
      resolve({
        ok: false,
        error: formatMediaErrorMessage(new TypeError("Network error"), "upload"),
      });
    };
    xhr.onabort = () => {
      resolve({
        ok: false,
        error: formatMediaErrorMessage(new DOMException("Aborted", "AbortError"), "upload"),
      });
    };
    xhr.send(body);
  });
}

export type DirectSiteAssetResult =
  | {
      ok: true;
      url: string;
      fileName: string;
      mimeType: string;
      group: SiteAssetGroup;
      size: number;
    }
  | { ok: false; error: string };

/** Uploads a quiz/site editor asset directly to Supabase Storage via signed upload URL. */
export async function uploadSiteAssetDirect(input: {
  siteId: string;
  kind: SiteAssetKind;
  file: File;
  onProgress?: (pct: number) => void;
}): Promise<DirectSiteAssetResult> {
  const check = validateSiteAssetFile({
    kind: input.kind,
    name: input.file.name,
    type: input.file.type,
    size: input.file.size,
  });
  if (!check.ok) {
    return { ok: false, error: check.error };
  }

  try {
    const signResponse = await fetch("/api/sites/upload-asset/signed-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        siteId: input.siteId,
        kind: input.kind,
        fileName: input.file.name,
        mimeType: input.file.type || check.mimeType,
        size: input.file.size,
      }),
    });
    const signed = (await signResponse.json().catch(() => null)) as {
      bucket?: string;
      path?: string;
      token?: string;
      signedUrl?: string;
      publicUrl?: string;
      fileName?: string;
      mimeType?: string;
      group?: SiteAssetGroup;
      error?: string;
    } | null;

    if (
      !signResponse.ok ||
      !signed?.bucket ||
      !signed.path ||
      !signed.token ||
      !signed.publicUrl
    ) {
      return {
        ok: false,
        error: formatMediaErrorMessage(
          { status: signResponse.status, serverMessage: signed?.error },
          "upload",
        ),
      };
    }

    const mimeType = signed.mimeType || check.mimeType;
    const normalizedFile = normalizeFileForUpload(input.file, mimeType);

    if (input.onProgress && signed.signedUrl) {
      input.onProgress(0);
      const uploaded = await uploadBlobToSignedUrlWithProgress(
        signed.signedUrl,
        normalizedFile,
        input.onProgress,
      );
      if (!uploaded.ok) return uploaded;
    } else {
      const { error: uploadError } = await createSupabaseBrowserClient()
        .storage.from(signed.bucket)
        .uploadToSignedUrl(signed.path, signed.token, normalizedFile, {
          contentType: mimeType,
          cacheControl: "31536000",
          upsert: false,
        });
      if (uploadError) {
        return {
          ok: false,
          error: formatMediaErrorMessage(
            {
              status: "statusCode" in uploadError ? Number(uploadError.statusCode) || null : null,
              serverMessage: uploadError.message,
            },
            "upload",
          ),
        };
      }
    }

    return {
      ok: true,
      url: signed.publicUrl,
      fileName: signed.fileName || input.file.name.slice(0, 180),
      mimeType,
      group: signed.group || check.group,
      size: input.file.size,
    };
  } catch (caughtError) {
    return { ok: false, error: formatMediaErrorMessage(caughtError, "upload") };
  }
}

export type DirectHeroMediaResult =
  | {
      ok: true;
      url: string;
      mediaType: MediaType;
      mimeType: string;
      fileName: string;
      asset: UserMediaAsset | null;
      migrationPending: boolean;
    }
  | { ok: false; error: string };

/** Uploads hero background image/video directly to Supabase Storage and records it in media library. */
export async function uploadHeroMediaDirect(input: {
  file: File;
  funnelId?: string | null;
}): Promise<DirectHeroMediaResult> {
  const check = validateMediaFile({
    name: input.file.name,
    type: input.file.type,
    size: input.file.size,
  });
  if (!check.ok) {
    return { ok: false, error: check.error };
  }

  try {
    const signResponse = await fetch("/api/media-library/signed-upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fileName: input.file.name,
        mimeType: input.file.type || check.mimeType,
        size: input.file.size,
        funnelId: input.funnelId || null,
      }),
    });
    const signed = (await signResponse.json().catch(() => null)) as {
      bucket?: string;
      path?: string;
      token?: string;
      signedUrl?: string;
      publicUrl?: string;
      mediaType?: MediaType;
      mimeType?: string;
      fileName?: string;
      funnelId?: string | null;
      error?: string;
    } | null;

    if (
      !signResponse.ok ||
      !signed?.bucket ||
      !signed.path ||
      !signed.token ||
      !signed.publicUrl
    ) {
      return {
        ok: false,
        error: formatMediaErrorMessage(
          { status: signResponse.status, serverMessage: signed?.error },
          "upload",
        ),
      };
    }

    const mimeType = signed.mimeType || check.mimeType;
    const mediaType: MediaType = signed.mediaType || check.mediaType;
    const fileName = signed.fileName || input.file.name.slice(0, 180);
    const normalizedFile = normalizeFileForUpload(input.file, mimeType);

    const { error: uploadError } = await createSupabaseBrowserClient()
      .storage.from(signed.bucket)
      .uploadToSignedUrl(signed.path, signed.token, normalizedFile, {
        contentType: mimeType,
        cacheControl: "31536000",
        upsert: false,
      });

    if (uploadError) {
      return {
        ok: false,
        error: formatMediaErrorMessage(
          {
            status: "statusCode" in uploadError ? Number(uploadError.statusCode) || null : null,
            serverMessage: uploadError.message,
          },
          "upload",
        ),
      };
    }

    let asset: UserMediaAsset | null = null;
    let migrationPending = false;
    try {
      const completeResponse = await fetch("/api/media-library/complete-upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          path: signed.path,
          originalName: fileName,
          mimeType,
          sizeBytes: input.file.size,
          mediaType,
          funnelId: signed.funnelId ?? null,
        }),
      });
      const completed = (await completeResponse.json().catch(() => null)) as {
        asset?: UserMediaAsset | null;
        migrationPending?: boolean;
      } | null;
      if (completeResponse.ok && completed) {
        asset = completed.asset ?? null;
        migrationPending = Boolean(completed.migrationPending);
      }
    } catch {
      // Non-fatal: the file is already safely stored at signed.publicUrl.
    }

    return {
      ok: true,
      url: signed.publicUrl,
      mediaType,
      mimeType,
      fileName,
      asset,
      migrationPending,
    };
  } catch (caughtError) {
    return { ok: false, error: formatMediaErrorMessage(caughtError, "upload") };
  }
}
