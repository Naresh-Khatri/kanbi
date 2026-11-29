"use client";

import { toastManager } from "@/components/ui/toast";
import { mediaShareUrl, whatsappShareUrl } from "@/lib/media-format";

export const shareUrlFor = (token: string) =>
  mediaShareUrl(window.location.origin, token);

export async function copyShareLink(token: string) {
  try {
    await navigator.clipboard.writeText(shareUrlFor(token));
    toastManager.add({ type: "success", title: "Link copied" });
  } catch {
    toastManager.add({ type: "error", title: "Couldn't copy the link" });
  }
}

export function openWhatsApp(title: string, token: string) {
  window.open(
    whatsappShareUrl(title, shareUrlFor(token)),
    "_blank",
    "noopener,noreferrer",
  );
}
