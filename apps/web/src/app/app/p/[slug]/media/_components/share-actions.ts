"use client";

import { toastManager } from "@/components/ui/toast";
import { mediaShareUrl } from "@/lib/media-format";

const shareUrlFor = (token: string) =>
  mediaShareUrl(window.location.origin, token);

export async function copyShareLink(
  token: string,
  visibility: "public" | "members" = "public",
) {
  try {
    await navigator.clipboard.writeText(shareUrlFor(token));
    toastManager.add({
      type: "success",
      title: "Link copied",
      // remind at the moment of sharing, before it reaches a client
      description:
        visibility === "members"
          ? "Only signed-in board members can open it"
          : undefined,
    });
  } catch {
    toastManager.add({ type: "error", title: "Couldn't copy the link" });
  }
}
