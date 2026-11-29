"use client";

import { useCallback } from "react";

import { MAX_MEDIA_BYTES } from "@/lib/media-limits";
import { grabVideoFrames } from "@/lib/video-frames";
import { api } from "@/trpc/react";

const MIME_BY_EXT: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};

export function videoMime(file: File) {
  if (/^video\/(mp4|webm|quicktime)$/.test(file.type)) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? null;
}

/** Why a file can't be shared, or null when it can. */
export function rejectReason(file: File) {
  if (!videoMime(file)) return "Only mp4, webm or mov videos can be shared.";
  if (file.size > MAX_MEDIA_BYTES) {
    return `Videos can be up to ${MAX_MEDIA_BYTES / 1024 / 1024} MB.`;
  }
  return null;
}

export const titleFromFilename = (name: string) =>
  name
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .trim() || "Untitled video";

// fetch has no upload progress
function putWithProgress(
  url: string,
  body: Blob,
  contentType: string,
  onProgress?: (fraction: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Upload failed (${xhr.status})`));
    xhr.onerror = () => reject(new Error("Upload failed: network error"));
    xhr.send(body);
  });
}

/** frames + presign in parallel -> PUT video (with progress) and images -> register. */
export function useMediaUpload(projectId: string) {
  const { mutateAsync: createUploadUrl } =
    api.media.createUploadUrl.useMutation();
  const { mutateAsync: create } = api.media.create.useMutation();
  const { mutateAsync: addVersion } = api.media.addVersion.useMutation();

  return useCallback(
    async (
      file: File,
      opts: {
        mediaId?: string;
        title?: string;
        onProgress?: (fraction: number) => void;
      } = {},
    ) => {
      const mime = videoMime(file);
      if (!mime) throw new Error(rejectReason(file)!);
      const [frames, urls] = await Promise.all([
        grabVideoFrames(file),
        createUploadUrl({
          projectId,
          filename: file.name,
          mime,
          sizeBytes: file.size,
        }),
      ]);
      const images = await Promise.all([
        frames.poster && urls.poster
          ? putWithProgress(urls.poster.uploadUrl, frames.poster, "image/jpeg")
              .then(() => urls.poster!.key)
              .catch(() => null)
          : null,
        frames.og && urls.og
          ? putWithProgress(urls.og.uploadUrl, frames.og, "image/jpeg")
              .then(() => urls.og!.key)
              .catch(() => null)
          : null,
      ]);
      await putWithProgress(urls.uploadUrl, file, mime, opts.onProgress);
      const upload = {
        key: urls.key,
        filename: file.name,
        posterKey: images[0],
        ogKey: images[1],
        durationMs: frames.durationMs,
        width: frames.width,
        height: frames.height,
      };
      if (opts.mediaId) {
        return addVersion({ projectId, mediaId: opts.mediaId, upload });
      }
      return create({
        projectId,
        title: opts.title ?? titleFromFilename(file.name),
        upload,
      });
    },
    [projectId, createUploadUrl, create, addVersion],
  );
}
