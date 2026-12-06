import { TRPCError } from "@trpc/server";
import { and, eq, inArray } from "drizzle-orm";

import type { db as Database } from "@/server/db";
import { project, projectMember } from "@/server/db/schema";
import { missingReferenceIds } from "@/server/tasks/validation";

export async function assertProjectAssignees(
  db: typeof Database,
  projectId: string,
  assigneeIds: readonly string[],
) {
  const requestedIds = Array.from(new Set(assigneeIds));
  if (requestedIds.length === 0) return;

  const [ownerRows, memberRows] = await Promise.all([
    db
      .select({ id: project.ownerId })
      .from(project)
      .where(eq(project.id, projectId))
      .limit(1),
    db
      .select({ id: projectMember.userId })
      .from(projectMember)
      .where(
        and(
          eq(projectMember.projectId, projectId),
          inArray(projectMember.userId, requestedIds),
        ),
      ),
  ]);
  const missing = missingReferenceIds(requestedIds, [
    ...ownerRows,
    ...memberRows,
  ]);
  if (missing.length > 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "One or more assignees do not belong to this project.",
    });
  }
}

export async function clearDefaultAssignee(
  db: typeof Database,
  projectId: string,
  userId: string,
) {
  await db
    .update(project)
    .set({ defaultAssigneeId: null })
    .where(
      and(eq(project.id, projectId), eq(project.defaultAssigneeId, userId)),
    );
}
