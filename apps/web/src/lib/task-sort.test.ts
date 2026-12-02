import { describe, expect, it } from "vitest";
import { compareTasks } from "./task-sort";

const t = (id: string, position: number, createdAt: number) => ({
  id,
  number: position,
  position,
  priority: "none",
  assigneeId: null,
  dueAt: null,
  createdAt: new Date(createdAt),
});

describe("lastActivity sort", () => {
  const tasks = [t("a", 1, 100), t("b", 2, 200), t("c", 3, 300)];
  const activity = new Map([["a", 900]]);
  const lookups = {
    assigneeName: () => undefined,
    lastActivity: (x: { id: string; createdAt: Date }) =>
      activity.get(x.id) ?? x.createdAt.getTime(),
  };

  it("falls back to createdAt when a task has no activity", () => {
    const ids = (dir: "asc" | "desc") =>
      [...tasks]
        .sort(compareTasks("lastActivity", dir, lookups))
        .map((x) => x.id);
    expect(ids("desc")).toEqual(["a", "c", "b"]);
    expect(ids("asc")).toEqual(["b", "c", "a"]);
  });
});
