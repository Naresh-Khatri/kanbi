import type { NextRequest } from "next/server";

import { getObjectBytes, presignDownload } from "@/lib/r2";
import { auth } from "@/server/better-auth";
import { db } from "@/server/db";
import {
  loadSharedMedia,
  sharedAccess,
  VIDEO_URL_TTL_S,
} from "@/server/media/shared";

const NOT_FOUND = () =>
  new Response("Not found", {
    status: 404,
    headers: { "Cache-Control": "no-store" },
  });

// file -> redirect to r2 (range requests stay on r2); poster/og -> bytes, since
// link-preview crawlers often won't follow redirects for og:image
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ token: string; asset: string }> },
) {
  const { token, asset } = await params;
  const row = await loadSharedMedia(db, token).catch(() => null);
  if (!row) return NOT_FOUND();
  if (row.visibility !== "public") {
    const session = await auth.api
      .getSession({ headers: req.headers })
      .catch(() => null);
    if ((await sharedAccess(db, row, session?.user.id)) !== "ok") {
      return NOT_FOUND();
    }
  }
  const v = row.version;

  if (asset === "file") {
    return new Response(null, {
      status: 302,
      headers: {
        Location: await presignDownload({
          key: v.key,
          expiresIn: VIDEO_URL_TTL_S,
        }),
        // link can be turned off at any time -> never cache the redirect
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  }

  const key =
    asset === "poster"
      ? v.posterKey
      : asset === "og"
        ? (v.ogKey ?? v.posterKey)
        : null;
  if (!key) return NOT_FOUND();
  const bytes = await getObjectBytes(key).catch(() => null);
  if (!bytes) return NOT_FOUND();
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/jpeg",
      // ?v=<version> busts it when a new render goes up
      "Cache-Control":
        row.visibility === "public"
          ? "public, max-age=3600"
          : "private, no-store",
      "Content-Length": String(bytes.byteLength),
    },
  });
}
