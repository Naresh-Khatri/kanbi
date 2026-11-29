import "server-only";

import { and, eq, isNotNull } from "drizzle-orm";

import { resolveProjectAccess } from "@/server/api/permissions";
import type { db as Database } from "@/server/db";
import { media, mediaVersion, project } from "@/server/db/schema";

// long enough that seeking late in a long render never hits an expired url
export const VIDEO_URL_TTL_S = 6 * 60 * 60;

export const SHARE_TOKEN_RE = /^[a-z0-9]{24}$/;

/** Shared video behind a live link, with its current version; null when the link is off or unknown. */
export async function loadSharedMedia(db: typeof Database, token: string) {
  if (!SHARE_TOKEN_RE.test(token)) return null;
  const [row] = await db
    .select({
      id: media.id,
      projectId: media.projectId,
      title: media.title,
      visibility: media.visibility,
      createdById: media.createdById,
      projectName: project.name,
      version: {
        id: mediaVersion.id,
        number: mediaVersion.number,
        key: mediaVersion.key,
        mime: mediaVersion.mime,
        posterKey: mediaVersion.posterKey,
        ogKey: mediaVersion.ogKey,
        durationMs: mediaVersion.durationMs,
        width: mediaVersion.width,
        height: mediaVersion.height,
        createdAt: mediaVersion.createdAt,
        uploaderId: mediaVersion.uploaderId,
      },
    })
    .from(media)
    .innerJoin(project, eq(project.id, media.projectId))
    .innerJoin(mediaVersion, eq(mediaVersion.id, media.currentVersionId))
    .where(and(eq(media.shareToken, token), isNotNull(media.currentVersionId)))
    .limit(1);
  return row ?? null;
}

type SharedMedia = NonNullable<Awaited<ReturnType<typeof loadSharedMedia>>>;

export async function isProjectMember(
  db: typeof Database,
  projectId: string,
  userId: string | null | undefined,
) {
  if (!userId) return false;
  return resolveProjectAccess({ db, userId, projectId }).then(
    () => true,
    () => false,
  );
}

export async function sharedAccess(
  db: typeof Database,
  row: SharedMedia,
  userId: string | null | undefined,
): Promise<"ok" | "sign_in" | "forbidden"> {
  if (row.visibility === "public") return "ok";
  if (!userId) return "sign_in";
  return (await isProjectMember(db, row.projectId, userId))
    ? "ok"
    : "forbidden";
}
