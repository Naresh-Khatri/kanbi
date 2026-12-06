import { TRPCError } from "@trpc/server";
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  max,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import {
  deriveProjectKey,
  normalizeProjectKey,
  PROJECT_KEY_PATTERN,
  shareToken,
  slugify,
  slugSuffix,
} from "@/lib/ids";
import { DEFAULT_COLUMNS } from "@/lib/default-board";
import { DEFAULT_LABELS } from "@/lib/palette";
import { deleteObjects } from "@/lib/r2";
import {
  assertCanAdmin,
  createTRPCRouter,
  projectProcedure,
  protectedProcedure,
} from "@/server/api/trpc";
import { roleCan, type ProjectRole } from "@/server/api/permissions";
import {
  activity,
  board,
  boardColumn,
  documentFile,
  label,
  media,
  mediaVersion,
  project,
  projectInvite,
  projectInviteLink,
  projectMember,
  task,
  taskAttachment,
  user as userTable,
} from "@/server/db/schema";
import {
  inviteLinkStatus,
  loadInvite,
  loadInviteLink,
  normalizeEmail,
  sameEmail,
} from "@/server/invites";
import { sendProjectInviteEmail } from "@/server/mail";
import { createNotifications } from "@/server/notifications/create";
import { bus } from "@/server/realtime/bus";
import {
  assertProjectAssignees,
  clearDefaultAssignee,
} from "@/server/tasks/assignees";

const INVITE_LINK_MAX_USES = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

const INVITE_LINK_ERRORS = {
  expired: "This invite link has expired",
  revoked: "This invite link was turned off",
  full: "This invite link has reached its join limit",
} as const;

async function requireOpenInvite(
  db: Parameters<typeof loadInvite>[0],
  token: string,
  viewer: { email: string },
) {
  const inv = await loadInvite(db, token);
  if (!inv) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Invite not found" });
  }
  if (inv.status === "used") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This invite has already been used",
    });
  }
  if (inv.status === "expired") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This invite has expired",
    });
  }
  // link alone isn't enough -> must be signed in as the invited email
  if (!sameEmail(inv.email, viewer.email)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `This invite was sent to ${inv.email}. Sign in with that account to respond.`,
    });
  }
  return inv;
}

export const projectRouter = createTRPCRouter({
  list: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const access = or(
      eq(project.ownerId, userId),
      eq(projectMember.userId, userId),
    );
    const rows = await ctx.db
      .selectDistinct({
        id: project.id,
        slug: project.slug,
        key: project.key,
        name: project.name,
        description: project.description,
        color: project.color,
        icon: project.icon,
        status: project.status,
        ownerId: project.ownerId,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
        role: sql<ProjectRole>`case when ${project.ownerId} = ${userId} then 'owner'::kanbi_project_role else ${projectMember.role} end`.as(
          "role",
        ),
      })
      .from(project)
      .leftJoin(
        projectMember,
        and(
          eq(projectMember.projectId, project.id),
          eq(projectMember.userId, userId),
        ),
      )
      .where(and(access, ne(project.status, "archived")))
      .orderBy(desc(project.updatedAt));

    if (rows.length === 0) return [];
    const projectIds = rows.map((r) => r.id);

    // Task counts per project and explicit workflow category, non-archived only.
    const columnCounts = await ctx.db
      .select({
        projectId: board.projectId,
        columnCategory: boardColumn.category,
        count: sql<number>`count(*)::int`,
      })
      .from(task)
      .innerJoin(boardColumn, eq(boardColumn.id, task.columnId))
      .innerJoin(board, eq(board.id, task.boardId))
      .where(and(inArray(board.projectId, projectIds), isNull(task.archivedAt)))
      .groupBy(board.projectId, boardColumn.category);

    // Most recent activity per project's board.
    const lastActivity = await ctx.db
      .select({
        projectId: board.projectId,
        lastActivityAt: max(activity.createdAt),
      })
      .from(activity)
      .innerJoin(board, eq(board.id, activity.boardId))
      .where(inArray(board.projectId, projectIds))
      .groupBy(board.projectId);

    const totals = new Map<
      string,
      { totalTasks: number; doneTasks: number; inProgressTasks: number }
    >();
    for (const row of columnCounts) {
      const acc = totals.get(row.projectId) ?? {
        totalTasks: 0,
        doneTasks: 0,
        inProgressTasks: 0,
      };
      acc.totalTasks += row.count;
      if (row.columnCategory === "completed") acc.doneTasks += row.count;
      else if (
        row.columnCategory === "started" ||
        row.columnCategory === "review"
      )
        acc.inProgressTasks += row.count;
      totals.set(row.projectId, acc);
    }

    const activityByProject = new Map(
      lastActivity.map((r) => [r.projectId, r.lastActivityAt]),
    );

    const enriched = rows.map((r) => ({
      ...r,
      totalTasks: totals.get(r.id)?.totalTasks ?? 0,
      doneTasks: totals.get(r.id)?.doneTasks ?? 0,
      inProgressTasks: totals.get(r.id)?.inProgressTasks ?? 0,
      lastActivityAt: activityByProject.get(r.id) ?? null,
    }));

    // Active first (most recently active first, nulls last), then on-hold.
    const byRecency = (
      a: (typeof enriched)[number],
      b: (typeof enriched)[number],
    ) => {
      if (!a.lastActivityAt && !b.lastActivityAt) return 0;
      if (!a.lastActivityAt) return 1;
      if (!b.lastActivityAt) return -1;
      return b.lastActivityAt.getTime() - a.lastActivityAt.getTime();
    };
    const active = enriched
      .filter((p) => p.status === "active")
      .sort(byRecency);
    const onHold = enriched
      .filter((p) => p.status === "on_hold")
      .sort(byRecency);
    return [...active, ...onHold];
  }),

  listArchived: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    return ctx.db
      .selectDistinct({
        id: project.id,
        slug: project.slug,
        name: project.name,
        description: project.description,
        color: project.color,
        status: project.status,
        role: sql<ProjectRole>`case when ${project.ownerId} = ${userId} then 'owner'::kanbi_project_role else ${projectMember.role} end`.as(
          "role",
        ),
      })
      .from(project)
      .leftJoin(
        projectMember,
        and(
          eq(projectMember.projectId, project.id),
          eq(projectMember.userId, userId),
        ),
      )
      .where(
        and(
          eq(project.status, "archived"),
          or(eq(project.ownerId, userId), eq(projectMember.userId, userId)),
        ),
      )
      .orderBy(desc(project.updatedAt));
  }),

  bySlug: protectedProcedure
    .input(z.object({ slug: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const row = await ctx.db
        .select({
          id: project.id,
          slug: project.slug,
          key: project.key,
          name: project.name,
          description: project.description,
          systemPrompt: project.systemPrompt,
          color: project.color,
          icon: project.icon,
          status: project.status,
          discloseAgents: project.discloseAgents,
          defaultAssigneeId: project.defaultAssigneeId,
          ownerId: project.ownerId,
          boardId: board.id,
          role: sql<ProjectRole | null>`case when ${project.ownerId} = ${userId} then 'owner'::kanbi_project_role else ${projectMember.role} end`,
        })
        .from(project)
        .innerJoin(board, eq(board.projectId, project.id))
        .leftJoin(
          projectMember,
          and(
            eq(projectMember.projectId, project.id),
            eq(projectMember.userId, userId),
          ),
        )
        // slugs are unique per owner only: pick one this user can open, own first
        .where(eq(project.slug, input.slug))
        .orderBy(
          sql`case when ${project.ownerId} = ${userId} then 0 when ${projectMember.userId} is not null then 1 else 2 end`,
        )
        .limit(1);

      const hit = row[0];
      if (!hit) throw new TRPCError({ code: "NOT_FOUND" });
      if (hit.ownerId !== userId && !hit.role) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      return hit;
    }),

  create: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1).max(80),
        description: z.string().max(500).optional(),
        systemPrompt: z.string().max(4000).optional(),
        color: z.string().optional(),
        icon: z.string().optional(),
        // explicit key is used as-is or refused; never suffixed
        key: z.string().min(2).max(10).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const base = slugify(input.name) || "project";
      const baseKey = deriveProjectKey(input.name);
      const wantedKey =
        input.key === undefined ? undefined : normalizeProjectKey(input.key);
      if (wantedKey !== undefined && !PROJECT_KEY_PATTERN.test(wantedKey)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Key must be 2–10 letters or digits and start with a letter",
        });
      }

      return ctx.db.transaction(async (tx) => {
        let slug = base;
        for (let i = 0; i < 5; i++) {
          const exists = await tx
            .select({ id: project.id })
            .from(project)
            .where(and(eq(project.ownerId, userId), eq(project.slug, slug)))
            .limit(1);
          if (exists.length === 0) break;
          slug = `${base}-${slugSuffix()}`;
        }

        // Ticket key is unique per owner; suffix a counter on collision (e.g.
        // MAR, MAR2, MAR3) the same way slugs disambiguate.
        const freeKey = async (from: string) => {
          let key = from;
          for (let i = 2; i < 50; i++) {
            const exists = await tx
              .select({ id: project.id })
              .from(project)
              .where(and(eq(project.ownerId, userId), eq(project.key, key)))
              .limit(1);
            if (exists.length === 0) break;
            key = `${from.slice(0, 10 - String(i).length)}${i}`;
          }
          return key;
        };
        const key = await freeKey(wantedKey ?? baseKey);
        if (wantedKey !== undefined && key !== wantedKey) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `Key ${wantedKey} is already used by another of your projects. Try ${key}, or pick another key.`,
          });
        }

        const [row] = await tx
          .insert(project)
          .values({
            ownerId: userId,
            slug,
            key,
            name: input.name,
            description: input.description,
            systemPrompt: input.systemPrompt,
            color: input.color,
            icon: input.icon,
          })
          .returning();
        if (!row) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        const [boardRow] = await tx
          .insert(board)
          .values({ projectId: row.id })
          .returning();
        if (!boardRow) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await tx.insert(projectMember).values({
          projectId: row.id,
          userId,
          role: "owner",
          acceptedAt: new Date(),
        });

        const columns = await tx
          .insert(boardColumn)
          .values(DEFAULT_COLUMNS.map((c) => ({ boardId: boardRow.id, ...c })))
          .returning();
        const todo = columns.find((c) => c.category === "unstarted");
        const inProgress = columns.find((c) => c.category === "started");

        await tx
          .insert(label)
          .values(DEFAULT_LABELS.map((l) => ({ boardId: boardRow.id, ...l })));

        if (todo && inProgress) {
          // Seed tickets take the first numbers; keep the counter in sync.
          const seedTasks = [
            {
              boardId: boardRow.id,
              columnId: todo.id,
              number: 1,
              title: "Welcome to your new board",
              description:
                "Drag tasks between columns, press **C** to quick-add, or click a task to see the full detail panel.",
              priority: "medium" as const,
              position: 1,
              reporterId: userId,
            },
            {
              boardId: boardRow.id,
              columnId: todo.id,
              number: 2,
              title: "Invite your team",
              description:
                "Use the Share button in the top right to invite collaborators or create a read-only public link.",
              priority: "low" as const,
              position: 2,
              reporterId: userId,
            },
            {
              boardId: boardRow.id,
              columnId: inProgress.id,
              number: 3,
              title: "Connect an AI agent",
              description:
                "Add Kanbi to Claude Code, Codex or any MCP client (see /docs/mcp), assign yourself a task, and let the agent pick it up. Press `C` anywhere to quick-add a task by hand.",
              priority: "none" as const,
              position: 1,
              reporterId: userId,
            },
          ];
          await tx.insert(task).values(seedTasks);
          await tx
            .update(project)
            .set({ taskCounter: seedTasks.length })
            .where(eq(project.id, row.id));
        }
        return row;
      });
    }),

  update: projectProcedure
    .input(
      z.object({
        name: z.string().min(1).max(80).optional(),
        description: z.string().max(500).nullable().optional(),
        systemPrompt: z.string().max(4000).nullable().optional(),
        color: z.string().nullable().optional(),
        icon: z.string().nullable().optional(),
        key: z.string().min(2).max(10).optional(),
        discloseAgents: z.boolean().optional(),
        defaultAssigneeId: z.string().min(1).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!ctx.access.canWrite) throw new TRPCError({ code: "FORBIDDEN" });
      if (input.defaultAssigneeId) {
        await assertProjectAssignees(ctx.db, input.projectId, [
          input.defaultAssigneeId,
        ]);
      }
      const { projectId, key, ...rest } = input;
      if (rest.discloseAgents !== undefined && !ctx.access.canAdmin) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Only the project owner can change agent disclosure",
        });
      }

      let normalizedKey: string | undefined;
      if (key !== undefined) {
        // The key is the project's identity across every existing ticket id, so
        // gate changes on admin (owner) and guard the per-owner unique index.
        if (!ctx.access.canAdmin) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only the project owner can change the ticket key",
          });
        }
        normalizedKey = normalizeProjectKey(key);
        if (!PROJECT_KEY_PATTERN.test(normalizedKey)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Key must be 2–10 letters or digits and start with a letter",
          });
        }
        const [proj] = await ctx.db
          .select({ ownerId: project.ownerId })
          .from(project)
          .where(eq(project.id, projectId))
          .limit(1);
        if (!proj) throw new TRPCError({ code: "NOT_FOUND" });
        const clash = await ctx.db
          .select({ id: project.id })
          .from(project)
          .where(
            and(
              eq(project.ownerId, proj.ownerId),
              eq(project.key, normalizedKey),
              ne(project.id, projectId),
            ),
          )
          .limit(1);
        if (clash.length > 0) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "That key is already used by another of your projects",
          });
        }
      }

      await ctx.db
        .update(project)
        .set(normalizedKey ? { ...rest, key: normalizedKey } : rest)
        .where(eq(project.id, projectId));
    }),

  delete: projectProcedure.mutation(async ({ ctx, input }) => {
    assertCanAdmin(ctx.access);
    const [attachments, docFiles, mediaFiles] = await Promise.all([
      ctx.db
        .select({ key: taskAttachment.key })
        .from(taskAttachment)
        .innerJoin(task, eq(task.id, taskAttachment.taskId))
        .innerJoin(board, eq(board.id, task.boardId))
        .where(eq(board.projectId, input.projectId)),
      ctx.db
        .select({ key: documentFile.key })
        .from(documentFile)
        .where(eq(documentFile.projectId, input.projectId)),
      ctx.db
        .select({
          key: mediaVersion.key,
          posterKey: mediaVersion.posterKey,
          ogKey: mediaVersion.ogKey,
        })
        .from(mediaVersion)
        .innerJoin(media, eq(media.id, mediaVersion.mediaId))
        .where(eq(media.projectId, input.projectId)),
    ]);
    await ctx.db.delete(project).where(eq(project.id, input.projectId));
    // misses -> nightly storage sweep
    void deleteObjects([
      ...[...attachments, ...docFiles].map((f) => f.key),
      ...mediaFiles.flatMap((f) =>
        [f.key, f.posterKey, f.ogKey].filter((k): k is string => !!k),
      ),
    ]);
  }),

  setStatus: projectProcedure
    .input(z.object({ status: z.enum(["active", "on_hold", "archived"]) }))
    .mutation(async ({ ctx, input }) => {
      const [current] = await ctx.db
        .select({ status: project.status, boardId: board.id })
        .from(project)
        .innerJoin(board, eq(board.projectId, project.id))
        .where(eq(project.id, input.projectId))
        .limit(1);
      if (!current) throw new TRPCError({ code: "NOT_FOUND" });
      if (input.status === "archived" || current.status === "archived") {
        assertCanAdmin(ctx.access);
      } else if (!ctx.access.canWrite) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await ctx.db
        .update(project)
        .set({ status: input.status })
        .where(eq(project.id, input.projectId));
      bus.emitBoard(current.boardId, {
        scope: "board",
        ids: [current.boardId],
      });
    }),

  leave: projectProcedure.mutation(async ({ ctx, input }) => {
    if (ctx.access.role === "owner") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "Owners can't leave their own project. Transfer ownership or delete the project instead.",
      });
    }
    await ctx.db
      .delete(projectMember)
      .where(
        and(
          eq(projectMember.projectId, input.projectId),
          eq(projectMember.userId, ctx.session.user.id),
        ),
      );
    await clearDefaultAssignee(ctx.db, input.projectId, ctx.session.user.id);
  }),

  invite: projectProcedure
    .input(
      z.object({
        email: z.string().email(),
        role: z.enum(["editor", "viewer"]).default("editor"),
        expiresInDays: z.number().int().min(1).max(30).default(7),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!ctx.access.canAdmin) throw new TRPCError({ code: "FORBIDDEN" });
      const email = normalizeEmail(input.email);

      const [member] = await ctx.db
        .select({ userId: userTable.id })
        .from(userTable)
        .innerJoin(project, eq(project.id, input.projectId))
        .leftJoin(
          projectMember,
          and(
            eq(projectMember.projectId, project.id),
            eq(projectMember.userId, userTable.id),
          ),
        )
        .where(
          and(
            eq(userTable.email, email),
            or(
              eq(project.ownerId, userTable.id),
              eq(projectMember.userId, userTable.id),
            ),
          ),
        )
        .limit(1);
      if (member) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `${email} already has access to this project`,
        });
      }

      const [pending] = await ctx.db
        .select({ id: projectInvite.id })
        .from(projectInvite)
        .where(
          and(
            eq(projectInvite.projectId, input.projectId),
            eq(projectInvite.email, email),
            isNull(projectInvite.acceptedAt),
            or(
              isNull(projectInvite.expiresAt),
              gt(projectInvite.expiresAt, new Date()),
            ),
          ),
        )
        .limit(1);
      if (pending) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `${email} already has a pending invite. Copy its link or revoke it first.`,
        });
      }

      const expiresAt = new Date(Date.now() + input.expiresInDays * DAY_MS);
      const [row] = await ctx.db
        .insert(projectInvite)
        .values({
          projectId: input.projectId,
          email,
          role: input.role,
          token: shareToken(),
          invitedById: ctx.session.user.id,
          expiresAt,
        })
        .returning();
      if (!row) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const [proj] = await ctx.db
        .select({ name: project.name })
        .from(project)
        .where(eq(project.id, input.projectId))
        .limit(1);
      try {
        await sendProjectInviteEmail(row.email, {
          token: row.token,
          projectName: proj?.name ?? "a project",
          inviterName: ctx.session.user.name,
        });
      } catch (err) {
        console.error("failed to send invite email", err);
      }

      const existing = await ctx.db
        .select({ id: userTable.id })
        .from(userTable)
        .where(eq(userTable.email, row.email))
        .limit(1);
      if (existing[0]) {
        await createNotifications(ctx.db, [
          {
            userId: existing[0].id,
            actorId: ctx.session.user.id,
            type: "project.invited",
            projectId: input.projectId,
            data: {
              projectName: proj?.name ?? "a project",
              token: row.token,
            },
          },
        ]);
      }
      return row;
    }),

  listInvites: projectProcedure.query(({ ctx, input }) => {
    // rows carry tokens -> admins only
    if (!ctx.access.canAdmin) throw new TRPCError({ code: "FORBIDDEN" });
    return ctx.db
      .select()
      .from(projectInvite)
      .where(
        and(
          eq(projectInvite.projectId, input.projectId),
          // unaccepted only
        ),
      )
      .orderBy(desc(projectInvite.createdAt));
  }),

  revokeInvite: projectProcedure
    .input(z.object({ inviteId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      if (!ctx.access.canAdmin) throw new TRPCError({ code: "FORBIDDEN" });
      await ctx.db
        .delete(projectInvite)
        .where(
          and(
            eq(projectInvite.id, input.inviteId),
            eq(projectInvite.projectId, input.projectId),
          ),
        );
    }),

  acceptInvite: protectedProcedure
    .input(z.object({ token: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const inv = await requireOpenInvite(
        ctx.db,
        input.token,
        ctx.session.user,
      );
      const userId = ctx.session.user.id;
      const now = new Date();

      const joined = await ctx.db.transaction(async (tx) => {
        // claim first -> two tabs can't both accept
        const [claimed] = await tx
          .update(projectInvite)
          .set({ acceptedAt: now })
          .where(
            and(eq(projectInvite.id, inv.id), isNull(projectInvite.acceptedAt)),
          )
          .returning({ id: projectInvite.id });
        if (!claimed) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "This invite has already been used",
          });
        }
        if (inv.ownerId === userId) return false;

        const [existing] = await tx
          .select({ role: projectMember.role })
          .from(projectMember)
          .where(
            and(
              eq(projectMember.projectId, inv.projectId),
              eq(projectMember.userId, userId),
            ),
          )
          .limit(1);
        if (existing) {
          // invite may upgrade, never downgrade (owner row incl.)
          if (!roleCan(existing.role, inv.role)) {
            await tx
              .update(projectMember)
              .set({ role: inv.role })
              .where(
                and(
                  eq(projectMember.projectId, inv.projectId),
                  eq(projectMember.userId, userId),
                ),
              );
          }
          return false;
        }
        await tx.insert(projectMember).values({
          projectId: inv.projectId,
          userId,
          role: inv.role,
          acceptedAt: now,
        });
        return true;
      });

      if (joined) {
        await createNotifications(ctx.db, [
          {
            userId: inv.invitedById,
            actorId: userId,
            type: "project.member_joined",
            projectId: inv.projectId,
            data: {
              projectName: inv.projectName,
              memberName: ctx.session.user.name,
            },
          },
        ]);
      }

      return { projectSlug: inv.projectSlug };
    }),

  declineInvite: protectedProcedure
    .input(z.object({ token: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const inv = await requireOpenInvite(
        ctx.db,
        input.token,
        ctx.session.user,
      );
      await ctx.db.delete(projectInvite).where(eq(projectInvite.id, inv.id));
    }),

  createInviteLink: projectProcedure
    .input(
      z.object({
        role: z.enum(["editor", "viewer"]).default("viewer"),
        maxUses: z.number().int().min(1).max(INVITE_LINK_MAX_USES),
        expiresInDays: z.number().int().min(1).max(30),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!ctx.access.canAdmin) throw new TRPCError({ code: "FORBIDDEN" });
      const [row] = await ctx.db
        .insert(projectInviteLink)
        .values({
          projectId: input.projectId,
          token: shareToken(),
          role: input.role,
          maxUses: input.maxUses,
          expiresAt: new Date(Date.now() + input.expiresInDays * DAY_MS),
          createdById: ctx.session.user.id,
        })
        .returning();
      if (!row) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      return row;
    }),

  listInviteLinks: projectProcedure.query(async ({ ctx, input }) => {
    if (!ctx.access.canAdmin) throw new TRPCError({ code: "FORBIDDEN" });
    const links = await ctx.db
      .select()
      .from(projectInviteLink)
      .where(
        and(
          eq(projectInviteLink.projectId, input.projectId),
          isNull(projectInviteLink.revokedAt),
        ),
      )
      .orderBy(desc(projectInviteLink.createdAt));
    if (links.length === 0) return [];
    const joiners = await ctx.db
      .select({
        linkId: projectMember.joinedViaLinkId,
        userId: userTable.id,
        name: userTable.name,
        image: userTable.image,
      })
      .from(projectMember)
      .innerJoin(userTable, eq(userTable.id, projectMember.userId))
      .where(
        inArray(
          projectMember.joinedViaLinkId,
          links.map((l) => l.id),
        ),
      );
    const now = new Date();
    return links.map((l) => ({
      ...l,
      status: inviteLinkStatus(l, now),
      joined: joiners.filter((j) => j.linkId === l.id),
    }));
  }),

  revokeInviteLink: projectProcedure
    .input(z.object({ linkId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      if (!ctx.access.canAdmin) throw new TRPCError({ code: "FORBIDDEN" });
      await ctx.db
        .update(projectInviteLink)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(projectInviteLink.id, input.linkId),
            eq(projectInviteLink.projectId, input.projectId),
          ),
        );
    }),

  acceptInviteLink: protectedProcedure
    .input(z.object({ token: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const link = await loadInviteLink(ctx.db, input.token);
      if (!link) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Invite not found" });
      }
      const userId = ctx.session.user.id;
      if (link.ownerId === userId) return { projectSlug: link.projectSlug };
      if (link.status !== "valid") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: INVITE_LINK_ERRORS[link.status],
        });
      }
      const now = new Date();

      const joined = await ctx.db.transaction(async (tx) => {
        // existing members never consume a seat (and never get downgraded)
        const [member] = await tx
          .insert(projectMember)
          .values({
            projectId: link.projectId,
            userId,
            role: link.role,
            acceptedAt: now,
            joinedViaLinkId: link.id,
          })
          .onConflictDoNothing()
          .returning({ userId: projectMember.userId });
        if (!member) return false;

        // guarded increment = the real cap check under concurrency
        const [claimed] = await tx
          .update(projectInviteLink)
          .set({ usesCount: sql`${projectInviteLink.usesCount} + 1` })
          .where(
            and(
              eq(projectInviteLink.id, link.id),
              isNull(projectInviteLink.revokedAt),
              or(
                isNull(projectInviteLink.expiresAt),
                gt(projectInviteLink.expiresAt, now),
              ),
              sql`${projectInviteLink.usesCount} < ${projectInviteLink.maxUses}`,
            ),
          )
          .returning({ id: projectInviteLink.id });
        if (!claimed) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: INVITE_LINK_ERRORS.full,
          });
        }
        return true;
      });

      if (joined) {
        await createNotifications(ctx.db, [
          {
            userId: link.createdById,
            actorId: userId,
            type: "project.member_joined",
            projectId: link.projectId,
            data: {
              projectName: link.projectName,
              memberName: ctx.session.user.name,
            },
          },
        ]);
      }
      return { projectSlug: link.projectSlug };
    }),

  members: projectProcedure.query(async ({ ctx, input }) => {
    return ctx.db
      .select({
        userId: projectMember.userId,
        // owner from project.ownerId; member row can be stale
        role: sql<ProjectRole>`case when ${project.ownerId} = ${projectMember.userId} then 'owner'::kanbi_project_role else ${projectMember.role} end`,
        acceptedAt: projectMember.acceptedAt,
        name: userTable.name,
        email: userTable.email,
        image: userTable.image,
      })
      .from(projectMember)
      .innerJoin(project, eq(project.id, projectMember.projectId))
      .innerJoin(userTable, eq(userTable.id, projectMember.userId))
      .where(eq(projectMember.projectId, input.projectId));
  }),

  setMemberRole: projectProcedure
    .input(
      z.object({
        userId: z.string().min(1),
        role: z.enum(["editor", "viewer"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!ctx.access.canAdmin) throw new TRPCError({ code: "FORBIDDEN" });
      const [proj] = await ctx.db
        .select({ ownerId: project.ownerId })
        .from(project)
        .where(eq(project.id, input.projectId))
        .limit(1);
      if (!proj) throw new TRPCError({ code: "NOT_FOUND" });
      if (proj.ownerId === input.userId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Can't change the project owner's role",
        });
      }
      await ctx.db
        .update(projectMember)
        .set({ role: input.role })
        .where(
          and(
            eq(projectMember.projectId, input.projectId),
            eq(projectMember.userId, input.userId),
          ),
        );
    }),

  removeMember: projectProcedure
    .input(z.object({ userId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      if (!ctx.access.canAdmin) throw new TRPCError({ code: "FORBIDDEN" });
      const [proj] = await ctx.db
        .select({ ownerId: project.ownerId })
        .from(project)
        .where(eq(project.id, input.projectId))
        .limit(1);
      if (!proj) throw new TRPCError({ code: "NOT_FOUND" });
      if (proj.ownerId === input.userId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Can't remove the project owner",
        });
      }
      await ctx.db
        .delete(projectMember)
        .where(
          and(
            eq(projectMember.projectId, input.projectId),
            eq(projectMember.userId, input.userId),
          ),
        );
      await clearDefaultAssignee(ctx.db, input.projectId, input.userId);
    }),

  /** The current member's own notification preferences for this project. */
  notificationPrefs: projectProcedure.query(async ({ ctx, input }) => {
    const [row] = await ctx.db
      .select({ digestEmail: projectMember.digestEmail })
      .from(projectMember)
      .where(
        and(
          eq(projectMember.projectId, input.projectId),
          eq(projectMember.userId, ctx.session.user.id),
        ),
      )
      .limit(1);
    return { digestEmail: row?.digestEmail ?? false };
  }),

  setDigestEmail: projectProcedure
    .input(z.object({ enabled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .update(projectMember)
        .set({ digestEmail: input.enabled })
        .where(
          and(
            eq(projectMember.projectId, input.projectId),
            eq(projectMember.userId, ctx.session.user.id),
          ),
        );
      return { digestEmail: input.enabled };
    }),
});
