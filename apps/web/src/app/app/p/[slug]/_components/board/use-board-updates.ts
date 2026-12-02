"use client";

import { useCallback, useMemo } from "react";

import { api, type RouterOutputs } from "@/trpc/react";

export type TaskUpdate = RouterOutputs["board"]["updates"][number];

/** Unseen activity per task since this user's last look. */
export function useBoardUpdates(boardId: string) {
  const { data } = api.board.updates.useQuery({ boardId });
  return useMemo(
    () => new Map((data ?? []).map((u) => [u.taskId, u] as const)),
    [data],
  );
}

/** taskId -> epoch ms of its latest real activity */
export function useLastActivity(boardId: string): ReadonlyMap<string, number> {
  const { data } = api.board.lastActivity.useQuery({ boardId });
  return useMemo(
    () => new Map((data ?? []).map((r) => [r.taskId, r.at.getTime()] as const)),
    [data],
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
const IDLE_AFTER_DAYS = 7;

/** whole days without activity, or undefined while still fresh */
export function idleDays(lastAt: number, now: number): number | undefined {
  const days = Math.floor((now - lastAt) / DAY_MS);
  return days >= IDLE_AFTER_DAYS ? days : undefined;
}

/** No taskId = whole board. Clears the cache first so badges drop instantly. */
export function useMarkSeen(boardId: string) {
  const utils = api.useUtils();
  const { mutate } = api.board.markSeen.useMutation({
    onSettled: () => utils.board.updates.invalidate({ boardId }),
  });
  return useCallback(
    (taskId?: string) => {
      utils.board.updates.setData({ boardId }, (old) =>
        taskId ? old?.filter((u) => u.taskId !== taskId) : [],
      );
      mutate({ boardId, taskId });
    },
    [boardId, mutate, utils],
  );
}

export function updateLabel(u: TaskUpdate): string {
  switch (u.reason) {
    case "done":
      return u.agent ? `Done by ${u.agent}` : "Moved to done";
    case "review":
      return u.agent ? `Ready for review · ${u.agent}` : "Ready for review";
    case "blocked":
      return u.agent ? `Blocked · ${u.agent}` : "Blocked";
    case "comment":
      return u.count > 1 ? "New comments" : "New comment";
    default:
      return u.agent ? `Updated by ${u.agent}` : "Updated";
  }
}
