import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, max, sql, sum, count } from "drizzle-orm";
import { z } from "zod";

import { shareToken } from "@/lib/ids";
import {
  buildMediaKey,
  deleteObject,
  deleteObjects,
  headObject,
  MAX_MEDIA_BYTES,
  MAX_MEDIA_IMAGE_BYTES,
  presignDownload,
  presignUpload,
} from "@/lib/r2";
import {
  assertCanWrite,
  createTRPCRouter,
  projectProcedure,
  publicProcedure,
} from "@/server/api/trpc";
import type { db as Database } from "@/server/db";
import {
  media,
  mediaVersion,
  mediaView,
  user as userTable,
} from "@/server/db/schema";
import {
  isProjectMember,
  loadSharedMedia,
  sharedAccess,
  VIDEO_URL_TTL_S,
} from "@/server/media/shared";

const VIDEO_MIME_RE = /^video\/(mp4|webm|quicktime)$/;
const POSTER_TTL_S = 60 * 60;

const uploadInput = z.object({
  key: z.string().min(1).max(400),
  filename: z.string().trim().min(1).max(160),
  posterKey: z.string().min(1).max(400).nullish(),
  ogKey: z.string().min(1).max(400).nullish(),
  durationMs: z.number().int().positive().max(86_400_000).nullish(),
  width: z.number().int().positive().max(16_384).nullish(),
  height: z.number().int().positive().max(16_384).nullish(),
});
type UploadInput = z.infer<typeof uploadInput>;

const ownKey = (projectId: string, key: string) =>
  key.startsWith(`media/${projectId}/`) && !key.includes("..");

/** Size/type come from R2, not the client. Bad images are dropped, not fatal. */
async function verifyUpload(projectId: string, u: UploadInput) {
  if (!ownKey(projectId, u.key)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "That upload key does not belong to this project.",
    });
  }
  const head = await headObject(u.key);
  if (!head || head.sizeBytes === 0) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "No uploaded file at that key yet.",
    });
  }
  if (
    head.sizeBytes > MAX_MEDIA_BYTES ||
    !head.contentType ||
    !VIDEO_MIME_RE.test(head.contentType)
  ) {
    await deleteObject(u.key).catch(() => undefined);
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Only mp4, webm or mov videos up to ${MAX_MEDIA_BYTES / 1024 / 1024} MB can be shared.`,
    });
  }
  const image = async (key: string | null | undefined) => {
    if (!key || !ownKey(projectId, key)) return null;
    const h = await headObject(key).catch(() => null);
    if (
      h &&
      h.sizeBytes > 0 &&
      h.sizeBytes <= MAX_MEDIA_IMAGE_BYTES &&
      h.contentType?.startsWith("image/")
    ) {
      return key;
    }
    if (h) await deleteObject(key).catch(() => undefined);
    return null;
  };
  const [posterKey, ogKey] = await Promise.all([
    image(u.posterKey),
    image(u.ogKey),
  ]);
  return {
    key: u.key,
    filename: u.filename,
    mime: head.contentType,
    sizeBytes: head.sizeBytes,
    posterKey,
    ogKey,
    durationMs: u.durationMs ?? null,
    width: u.width ?? null,
    height: u.height ?? null,
  };
}

async function loadMedia(
  db: typeof Database,
  projectId: string,
  mediaId: string,
) {
  const [row] = await db
    .select()
    .from(media)
    .where(and(eq(media.id, mediaId), eq(media.projectId, projectId)))
    .limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND" });
  return row;
}

const versionKeys = (v: {
  key: string;
  posterKey: string | null;
  ogKey: string | null;
}) => [v.key, v.posterKey, v.ogKey].filter((k): k is string => !!k);

async function viewStats(db: typeof Database, versionIds: string[]) {
  if (versionIds.length === 0) return new Map<string, ViewStats>();
  const rows = await db
    .select({
      versionId: mediaView.versionId,
      viewers: count(),
      opens: sum(mediaView.opens).mapWith(Number),
      maxWatchedPct: max(mediaView.watchedPct),
      lastSeenAt: max(mediaView.lastSeenAt),
    })
    .from(mediaView)
    .where(inArray(mediaView.versionId, versionIds))
    .groupBy(mediaView.versionId);
  return new Map(
    rows.map((r) => [
      r.versionId,
      {
        viewers: r.viewers,
        opens: r.opens ?? 0,
        maxWatchedPct: r.maxWatchedPct ?? 0,
        lastSeenAt: r.lastSeenAt,
      },
    ]),
  );
}
export type ViewStats = {
  viewers: number;
  opens: number;
  maxWatchedPct: number;
  lastSeenAt: Date | null;
};

/** Per-viewer rows, oldest first so anonymous "Viewer N" numbers stay stable. */
async function viewerLists(db: typeof Database, versionIds: string[]) {
  const rows = await db
    .select({
      id: mediaView.id,
      versionId: mediaView.versionId,
      name: userTable.name,
      opens: mediaView.opens,
      watchedPct: mediaView.watchedPct,
      lastSeenAt: mediaView.lastSeenAt,
    })
    .from(mediaView)
    .leftJoin(userTable, eq(userTable.id, mediaView.userId))
    .where(inArray(mediaView.versionId, versionIds))
    .orderBy(mediaView.createdAt);
  const lists = new Map<string, Omit<(typeof rows)[number], "versionId">[]>();
  for (const { versionId, ...r } of rows) {
    lists.set(versionId, [...(lists.get(versionId) ?? []), r]);
  }
  return lists;
}

const NO_VIEWS: ViewStats = {
  viewers: 0,
  opens: 0,
  maxWatchedPct: 0,
  lastSeenAt: null,
};

const posterUrl = (key: string | null) =>
  key ? presignDownload({ key, expiresIn: POSTER_TTL_S }) : null;

const viewerKeyInput = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export const mediaRouter = createTRPCRouter({
  list: projectProcedure.query(async ({ ctx, input }) => {
    const rows = await ctx.db
      .select({
        id: media.id,
        title: media.title,
        shareToken: media.shareToken,
        visibility: media.visibility,
        createdAt: media.createdAt,
        version: {
          id: mediaVersion.id,
          number: mediaVersion.number,
          posterKey: mediaVersion.posterKey,
          durationMs: mediaVersion.durationMs,
          sizeBytes: mediaVersion.sizeBytes,
          createdAt: mediaVersion.createdAt,
        },
      })
      .from(media)
      .innerJoin(mediaVersion, eq(mediaVersion.id, media.currentVersionId))
      .where(eq(media.projectId, input.projectId))
      .orderBy(desc(mediaVersion.createdAt));
    const stats = await viewStats(
      ctx.db,
      rows.map((r) => r.version.id),
    );
    return Promise.all(
      rows.map(async ({ version: { posterKey, ...version }, ...r }) => ({
        ...r,
        version,
        posterUrl: await posterUrl(posterKey),
        stats: stats.get(version.id) ?? NO_VIEWS,
      })),
    );
  }),

  get: projectProcedure
    .input(z.object({ mediaId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const row = await loadMedia(ctx.db, input.projectId, input.mediaId);
      const versions = await ctx.db
        .select({
          id: mediaVersion.id,
          number: mediaVersion.number,
          key: mediaVersion.key,
          filename: mediaVersion.filename,
          sizeBytes: mediaVersion.sizeBytes,
          posterKey: mediaVersion.posterKey,
          ogKey: mediaVersion.ogKey,
          durationMs: mediaVersion.durationMs,
          width: mediaVersion.width,
          height: mediaVersion.height,
          createdAt: mediaVersion.createdAt,
          uploaderName: userTable.name,
        })
        .from(mediaVersion)
        .innerJoin(userTable, eq(userTable.id, mediaVersion.uploaderId))
        .where(eq(mediaVersion.mediaId, row.id))
        .orderBy(desc(mediaVersion.number));
      const ids = versions.map((v) => v.id);
      const [stats, viewers] = await Promise.all([
        viewStats(ctx.db, ids),
        viewerLists(ctx.db, ids),
      ]);
      return {
        id: row.id,
        title: row.title,
        shareToken: row.shareToken,
        visibility: row.visibility,
        currentVersionId: row.currentVersionId,
        versions: await Promise.all(
          versions.map(async ({ key, posterKey, ogKey: _og, ...v }) => ({
            ...v,
            videoUrl: await presignDownload({
              key,
              expiresIn: VIDEO_URL_TTL_S,
            }),
            posterUrl: await posterUrl(posterKey),
            stats: stats.get(v.id) ?? NO_VIEWS,
            viewers: viewers.get(v.id) ?? [],
          })),
        ),
      };
    }),

  /** Presigned PUTs for the video plus its browser-made poster and preview card. */
  createUploadUrl: projectProcedure
    .input(
      z.object({
        filename: z.string().min(1).max(160),
        mime: z.string().regex(VIDEO_MIME_RE),
        sizeBytes: z.number().int().positive().max(MAX_MEDIA_BYTES),
        withImages: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertCanWrite(ctx.access);
      const key = buildMediaKey({
        projectId: input.projectId,
        filename: input.filename,
      });
      // 50-100 MB on a slow link can outlast the 5 min default
      const uploadUrl = await presignUpload({
        key,
        contentType: input.mime,
        expiresIn: 60 * 30,
      });
      if (!input.withImages) return { key, uploadUrl, poster: null, og: null };
      const image = async (name: string) => {
        const k = buildMediaKey({ projectId: input.projectId, filename: name });
        return {
          key: k,
          uploadUrl: await presignUpload({ key: k, contentType: "image/jpeg" }),
        };
      };
      const [poster, og] = await Promise.all([
        image("poster.jpg"),
        image("preview.jpg"),
      ]);
      return { key, uploadUrl, poster, og };
    }),

  create: projectProcedure
    .input(
      z.object({
        title: z.string().trim().min(1).max(160),
        upload: uploadInput,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertCanWrite(ctx.access);
      const file = await verifyUpload(input.projectId, input.upload);
      return ctx.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(media)
          .values({
            projectId: input.projectId,
            title: input.title,
            shareToken: shareToken(),
            createdById: ctx.session.user.id,
          })
          .returning({ id: media.id, shareToken: media.shareToken });
        const [version] = await tx
          .insert(mediaVersion)
          .values({
            ...file,
            mediaId: row!.id,
            number: 1,
            uploaderId: ctx.session.user.id,
          })
          .returning({ id: mediaVersion.id });
        await tx
          .update(media)
          .set({ currentVersionId: version!.id })
          .where(eq(media.id, row!.id));
        return { id: row!.id, shareToken: row!.shareToken };
      });
    }),

  /** New render behind the same link. */
  addVersion: projectProcedure
    .input(z.object({ mediaId: z.string().min(1), upload: uploadInput }))
    .mutation(async ({ ctx, input }) => {
      assertCanWrite(ctx.access);
      const row = await loadMedia(ctx.db, input.projectId, input.mediaId);
      const file = await verifyUpload(input.projectId, input.upload);
      return ctx.db.transaction(async (tx) => {
        // lock the media row so concurrent uploads can't take the same number
        await tx.execute(
          sql`select 1 from ${media} where ${media.id} = ${row.id} for update`,
        );
        const [last] = await tx
          .select({ n: max(mediaVersion.number) })
          .from(mediaVersion)
          .where(eq(mediaVersion.mediaId, row.id));
        const number = (last?.n ?? 0) + 1;
        const [version] = await tx
          .insert(mediaVersion)
          .values({
            ...file,
            mediaId: row.id,
            number,
            uploaderId: ctx.session.user.id,
          })
          .returning({ id: mediaVersion.id });
        await tx
          .update(media)
          .set({ currentVersionId: version!.id })
          .where(eq(media.id, row.id));
        return { id: row.id, versionId: version!.id, number };
      });
    }),

  setCurrentVersion: projectProcedure
    .input(
      z.object({ mediaId: z.string().min(1), versionId: z.string().min(1) }),
    )
    .mutation(async ({ ctx, input }) => {
      assertCanWrite(ctx.access);
      const row = await loadMedia(ctx.db, input.projectId, input.mediaId);
      const [v] = await ctx.db
        .select({ id: mediaVersion.id })
        .from(mediaVersion)
        .where(
          and(
            eq(mediaVersion.id, input.versionId),
            eq(mediaVersion.mediaId, row.id),
          ),
        )
        .limit(1);
      if (!v) throw new TRPCError({ code: "NOT_FOUND" });
      await ctx.db
        .update(media)
        .set({ currentVersionId: v.id })
        .where(eq(media.id, row.id));
    }),

  deleteVersion: projectProcedure
    .input(
      z.object({ mediaId: z.string().min(1), versionId: z.string().min(1) }),
    )
    .mutation(async ({ ctx, input }) => {
      assertCanWrite(ctx.access);
      const row = await loadMedia(ctx.db, input.projectId, input.mediaId);
      if (row.currentVersionId === input.versionId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Switch the link to another version before deleting this one.",
        });
      }
      const [v] = await ctx.db
        .delete(mediaVersion)
        .where(
          and(
            eq(mediaVersion.id, input.versionId),
            eq(mediaVersion.mediaId, row.id),
          ),
        )
        .returning({
          key: mediaVersion.key,
          posterKey: mediaVersion.posterKey,
          ogKey: mediaVersion.ogKey,
        });
      if (!v) throw new TRPCError({ code: "NOT_FOUND" });
      // misses -> nightly storage sweep
      void deleteObjects(versionKeys(v));
    }),

  rename: projectProcedure
    .input(
      z.object({
        mediaId: z.string().min(1),
        title: z.string().trim().min(1).max(160),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertCanWrite(ctx.access);
      const row = await loadMedia(ctx.db, input.projectId, input.mediaId);
      await ctx.db
        .update(media)
        .set({ title: input.title })
        .where(eq(media.id, row.id));
    }),

  /** Off kills the link; on (or reset) mints a new one, so old links stay dead. */
  setLink: projectProcedure
    .input(
      z.object({
        mediaId: z.string().min(1),
        action: z.enum(["enable", "disable", "reset"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertCanWrite(ctx.access);
      const row = await loadMedia(ctx.db, input.projectId, input.mediaId);
      if (input.action === "enable" && row.shareToken) {
        return { shareToken: row.shareToken };
      }
      const token = input.action === "disable" ? null : shareToken();
      await ctx.db
        .update(media)
        .set({ shareToken: token })
        .where(eq(media.id, row.id));
      return { shareToken: token };
    }),

  setVisibility: projectProcedure
    .input(
      z.object({
        mediaId: z.string().min(1),
        visibility: z.enum(["public", "members"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertCanWrite(ctx.access);
      const row = await loadMedia(ctx.db, input.projectId, input.mediaId);
      await ctx.db
        .update(media)
        .set({ visibility: input.visibility })
        .where(eq(media.id, row.id));
    }),

  delete: projectProcedure
    .input(z.object({ mediaId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      assertCanWrite(ctx.access);
      const row = await loadMedia(ctx.db, input.projectId, input.mediaId);
      const versions = await ctx.db
        .select({
          key: mediaVersion.key,
          posterKey: mediaVersion.posterKey,
          ogKey: mediaVersion.ogKey,
        })
        .from(mediaVersion)
        .where(eq(mediaVersion.mediaId, row.id));
      await ctx.db.delete(media).where(eq(media.id, row.id));
      void deleteObjects(versions.flatMap(versionKeys));
    }),

  getPublic: publicProcedure
    .input(z.object({ token: z.string().min(1).max(64) }))
    .query(async ({ ctx, input }) => {
      const row = await loadSharedMedia(ctx.db, input.token);
      if (!row) return { status: "not_found" as const };
      const access = await sharedAccess(ctx.db, row, ctx.session?.user.id);
      if (access !== "ok") return { status: access };
      const v = row.version;
      return {
        status: "ok" as const,
        title: row.title,
        projectName: row.projectName,
        visibility: row.visibility,
        version: {
          number: v.number,
          mime: v.mime,
          durationMs: v.durationMs,
          width: v.width,
          height: v.height,
          hasPoster: !!v.posterKey,
          hasPreview: !!(v.ogKey ?? v.posterKey),
          updatedAt: v.createdAt,
        },
      };
    }),

  /** Called by the page after hydration, so link-preview crawlers never count. */
  recordView: publicProcedure
    .input(
      z.object({ token: z.string().min(1).max(64), viewerKey: viewerKeyInput }),
    )
    .mutation(async ({ ctx, input }) => {
      const row = await loadSharedMedia(ctx.db, input.token);
      if (!row) return { counted: false };
      const userId = ctx.session?.user.id ?? null;
      if ((await sharedAccess(ctx.db, row, userId)) !== "ok") {
        return { counted: false };
      }
      // public: skip the team so client views stay clean; members-only: the
      // team is the audience, so only skip whoever made it
      const skip =
        row.visibility === "public"
          ? await isProjectMember(ctx.db, row.projectId, userId)
          : userId === row.createdById || userId === row.version.uploaderId;
      if (skip) return { counted: false };
      await ctx.db
        .insert(mediaView)
        .values({
          mediaId: row.id,
          versionId: row.version.id,
          viewerKey: input.viewerKey,
          userId,
        })
        .onConflictDoUpdate({
          target: [mediaView.versionId, mediaView.viewerKey],
          set: {
            opens: sql`${mediaView.opens} + 1`,
            userId: sql`coalesce(excluded.user_id, ${mediaView.userId})`,
            lastSeenAt: new Date(),
          },
        });
      return { counted: true };
    }),

  reportProgress: publicProcedure
    .input(
      z.object({
        token: z.string().min(1).max(64),
        viewerKey: viewerKeyInput,
        pct: z.number().int().min(0).max(100),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const row = await loadSharedMedia(ctx.db, input.token);
      if (!row) return;
      // only touches rows recordView made, so skipped viewers stay uncounted
      await ctx.db
        .update(mediaView)
        .set({
          watchedPct: sql`greatest(${mediaView.watchedPct}, ${input.pct})`,
          lastSeenAt: new Date(),
        })
        .where(
          and(
            eq(mediaView.versionId, row.version.id),
            eq(mediaView.viewerKey, input.viewerKey),
          ),
        );
    }),
});
