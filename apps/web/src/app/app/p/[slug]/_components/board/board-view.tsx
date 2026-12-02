"use client";

import {
  type CollisionDetection,
  closestCenter,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  defaultDropAnimationSideEffects,
  KeyboardSensor,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  type DropAnimation,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { useRouter } from "next/navigation";
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence } from "motion/react";
import { useHotkeys } from "react-hotkeys-hook";
import { useAppShell } from "@/components/keybinds/shell-store";
import { Badge } from "@/components/ui/badge";
import { toastManager } from "@/components/ui/toast";
import { OPEN_TASK_EVENT } from "@/components/rich-text/hover-card";
import { CloseMilestoneDialog } from "@/components/milestone/close-milestone-dialog";
import {
  type EditableMilestone,
  MilestoneFormDialog,
} from "@/components/milestone/milestone-form-dialog";
import {
  isResolvedCategory,
  type MilestoneFilter,
  milestoneProgress,
  NO_MILESTONE,
  taskMatchesMilestone,
} from "@/lib/milestone";
import { POSITION_STEP, positionBetween } from "@/lib/position";
import { matchTaskParam, taskPageHref } from "@/lib/task-link";
import { buildTaskHaystack, parseTaskSearch } from "@/lib/task-search";
import { compareTasks } from "@/lib/task-sort";
import { api } from "@/trpc/react";
import { AddColumn } from "./add-column";
import { ArchivePanel } from "./archive-panel";
import { DigestPanel } from "./digest-panel";
import {
  type BoardFilters,
  BoardToolbar,
  EMPTY_FILTERS,
  hasActiveFilters,
  taskMatchesFilters,
} from "../board-toolbar";
import type {
  ActiveDrag,
  DropTarget,
  LabelInfo,
  MemberInfo,
  TaskRow,
} from "./board-types";
import { celebrate } from "./celebrate";
import { QuickAddTaskDialog } from "../quick-add-task-dialog";
import type { Priority } from "../priority";
import { BulkTaskActions } from "./bulk-task-actions";
import {
  type QuickEditField,
  QuickEditDialog,
  type QuickEditPatch,
  QuickEditProvider,
  type QuickEditTarget,
} from "./quick-edit";
import { SortableColumn } from "./sortable-column";
import { freshTaskIds, TaskCardPreview } from "./task-card";
import { HiddenColumns } from "./hidden-columns";
import { MilestoneMenu, type MilestoneOption } from "./milestone-menu";
import { MoveToMilestoneDialog } from "@/components/milestone/move-to-milestone-dialog";
import { TaskSheetHost } from "./task-sheet-host";
import {
  isTaskSheetOpen,
  openTaskSheet,
  useTaskSheet,
} from "./task-sheet-store";
import { useBoardRealtime } from "./use-board-realtime";
import { useTicketItems } from "./use-ticket-items";
import {
  useBoardUpdates,
  useLastActivity,
  useMarkSeen,
} from "./use-board-updates";
import { useBoardViewPreferences } from "./use-board-view-preferences";
import { getTaskViewMode, setTaskViewMode } from "../task-view-mode";

const QUICK_EDIT_KEYS: Record<string, QuickEditField> = {
  a: "assignee",
  p: "priority",
  d: "due",
  l: "labels",
};

const DROP_ANIMATION: DropAnimation = {
  duration: 160,
  easing: "cubic-bezier(0.23, 1, 0.32, 1)",
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: { opacity: "0" },
    },
  }),
};

function positionsForBlock(
  count: number,
  before: number | null,
  after: number | null,
) {
  return Array.from({ length: count }, (_, index) => {
    if (before != null && after != null) {
      const step = (after - before) / (count + 1);
      return before + step * (index + 1);
    }
    if (before != null) return before + POSITION_STEP * (index + 1);
    if (after != null) return after - POSITION_STEP * (count - index);
    return POSITION_STEP * (index + 1);
  });
}

function patchTaskLabels(
  rows: { taskId: string; labelId: string }[],
  taskIds: string[],
  add: string[] | undefined,
  remove: string[] | undefined,
) {
  if (!add?.length && !remove?.length) return rows;
  const ids = new Set(taskIds);
  const drop = new Set(remove);
  const kept = rows.filter((r) => !(ids.has(r.taskId) && drop.has(r.labelId)));
  const has = new Set(kept.map((r) => `${r.taskId}:${r.labelId}`));
  for (const taskId of taskIds) {
    for (const labelId of add ?? []) {
      if (!has.has(`${taskId}:${labelId}`)) kept.push({ taskId, labelId });
    }
  }
  return kept;
}

// render-phase on purpose: cards read freshTaskIds on their first render
function useMarkFreshTasks(tasks: { id: string }[]) {
  const seen = useRef<Set<string> | null>(null);
  if (seen.current === null) {
    seen.current = new Set(tasks.map((t) => t.id));
  } else {
    for (const t of tasks) {
      if (seen.current.has(t.id)) continue;
      seen.current.add(t.id);
      freshTaskIds.add(t.id);
    }
  }
  // after commit: cards in hidden/filtered columns mustn't animate when shown later
  useEffect(() => {
    freshTaskIds.clear();
  });
}

export function BoardView({
  boardId,
  projectId,
  projectKey,
  projectSlug,
}: {
  boardId: string;
  projectId: string;
  projectKey: string;
  projectSlug: string;
}) {
  const [data] = api.board.get.useSuspenseQuery({ boardId });
  const membersQuery = api.project.members.useQuery({ projectId });
  const members = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);
  const membersById = useMemo(() => {
    const map = new Map<string, MemberInfo>();
    for (const m of members) {
      map.set(m.userId, { name: m.name, image: m.image });
    }
    return map;
  }, [members]);
  const utils = api.useUtils();
  const { columns, tasks, labels, taskLabels, milestones, access } = data;
  const {
    preferences,
    setMilestoneFilter,
    setColumnCollapsed,
    setColumnHidden,
    setColumnSort,
    setDefaultColumnId,
  } = useBoardViewPreferences(boardId, data.viewPreferences);
  const canWrite = access.canWrite;
  const router = useRouter();

  const categoryByColumn = useMemo(
    () => new Map(columns.map((c) => [c.id, c.category])),
    [columns],
  );
  const openMilestones = useMemo<MilestoneOption[]>(
    () =>
      milestones
        .filter((m) => m.status !== "closed")
        .map((m) => ({
          id: m.id,
          name: m.name,
          status: m.status,
          targetAt: m.targetAt,
          progress: milestoneProgress(tasks, categoryByColumn, m.id),
        })),
    [milestones, tasks, categoryByColumn],
  );
  // stale pref (deleted/closed milestone) -> all tasks
  const milestoneFilter: MilestoneFilter =
    preferences.milestoneFilter === NO_MILESTONE ||
    openMilestones.some((m) => m.id === preferences.milestoneFilter)
      ? preferences.milestoneFilter
      : null;
  const milestoneNameById = useMemo(
    () =>
      milestoneFilter !== null && milestoneFilter !== NO_MILESTONE
        ? null
        : new Map(openMilestones.map((m) => [m.id, m.name])),
    [milestoneFilter, openMilestones],
  );
  const [milestoneForm, setMilestoneForm] = useState<{
    open: boolean;
    milestone: EditableMilestone | null;
  }>({ open: false, milestone: null });
  const [closingMilestoneId, setClosingMilestoneId] = useState<string | null>(
    null,
  );
  const [moveTaskIds, setMoveTaskIds] = useState<string[] | null>(null);
  const [quickEdit, setQuickEdit] = useState<QuickEditTarget | null>(null);
  const closing = useMemo(() => {
    if (!closingMilestoneId) return null;
    const m = milestones.find((x) => x.id === closingMilestoneId);
    if (!m) return null;
    let finished = 0;
    let unfinished = 0;
    for (const t of tasks) {
      if (t.milestoneId !== m.id || t.archivedAt) continue;
      if (isResolvedCategory(categoryByColumn.get(t.columnId))) finished++;
      else unfinished++;
    }
    return { milestone: { id: m.id, name: m.name }, finished, unfinished };
  }, [closingMilestoneId, milestones, tasks, categoryByColumn]);
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  useMarkFreshTasks(tasks);
  const openTaskRef = useRef((_taskId: string) => {});
  openTaskRef.current = (taskId: string) => {
    const t = tasks.find((x) => x.id === taskId);
    if (t && getTaskViewMode() === "page") {
      router.push(taskPageHref(projectSlug, t.number));
      return;
    }
    openTaskSheet(taskId);
    // focus ring re-renders the board -> after the sheet paints
    startTransition(() => setFocusedTaskId(taskId));
  };
  // read once, not via useSearchParams: url sync would re-render the whole board.
  // page mode -> replace so Back skips the board
  useEffect(() => {
    const taskParam = new URLSearchParams(window.location.search).get("task");
    if (!taskParam) return;
    const t = matchTaskParam(taskParam, tasksRef.current);
    if (!t) return;
    if (getTaskViewMode() === "page") {
      router.replace(taskPageHref(projectSlug, t.number));
      return;
    }
    setFocusedTaskId(t.id);
    openTaskSheet(t.id);
  }, [projectSlug, router]);
  // Clicking a "#KEY-123" ticket chip in any read-only render dispatches this
  // event; open that task here (chips are scoped to the current project).
  useEffect(() => {
    function onOpenTask(e: Event) {
      const id = (e as CustomEvent<{ taskId: string }>).detail?.taskId;
      if (id) openTaskRef.current(id);
    }
    window.addEventListener(OPEN_TASK_EVENT, onOpenTask);
    return () => window.removeEventListener(OPEN_TASK_EVENT, onOpenTask);
  }, []);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddColumnId, setQuickAddColumnId] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [digestOpen, setDigestOpen] = useState(false);
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(
    () => new Set(),
  );
  const selectionAnchorRef = useRef<string | null>(null);
  useEffect(() => {
    const available = new Set(
      tasks.filter((task) => !task.archivedAt).map((task) => task.id),
    );
    setSelectedTaskIds((current) => {
      const next = new Set([...current].filter((id) => available.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [tasks]);
  const createTaskToken = useAppShell((s) => s.createTaskToken);
  const lastCreateTaskToken = useRef(createTaskToken);
  useEffect(() => {
    if (createTaskToken === lastCreateTaskToken.current) return;
    lastCreateTaskToken.current = createTaskToken;
    if (columns.length > 0) {
      setQuickAddColumnId(
        columns.some((column) => column.id === preferences.defaultColumnId)
          ? preferences.defaultColumnId
          : null,
      );
      setQuickAddOpen(true);
    }
  }, [createTaskToken, columns, preferences.defaultColumnId]);

  const expandTask = useCallback(
    (number: number) => {
      setTaskViewMode("page");
      // drop ?task= first, else Back lands here and bounces to the page again
      const url = new URL(window.location.href);
      url.searchParams.delete("task");
      window.history.replaceState(null, "", url);
      router.push(taskPageHref(projectSlug, number));
    },
    [router, projectSlug],
  );

  const updates = useBoardUpdates(boardId);
  const lastActivity = useLastActivity(boardId);
  const markSeen = useMarkSeen(boardId);
  // seen while the updates filter is on -> keep showing until it's cleared
  const [keptIds, setKeptIds] = useState<ReadonlySet<string>>(() => new Set());
  const keepSeen = useCallback(
    (taskId: string) => setKeptIds((s) => new Set(s).add(taskId)),
    [],
  );

  useBoardRealtime(boardId);

  const preappliedTaskMoves = useRef(new Map<string, typeof data>());
  const preappliedColumnMoves = useRef(new Map<string, typeof data>());
  const preappliedBulkMove = useRef<typeof data | null>(null);

  function applyOptimisticTaskMove(vars: {
    taskId: string;
    toColumnId: string;
    before: number | null;
    after: number | null;
  }) {
    utils.board.get.setData({ boardId }, (old) => {
      if (!old) return old;
      const nextPosition = positionBetween(vars.before, vars.after);
      return {
        ...old,
        tasks: old.tasks.map((t) =>
          t.id === vars.taskId
            ? {
                ...t,
                columnId: vars.toColumnId,
                position: nextPosition,
              }
            : t,
        ),
      };
    });
  }

  function applyOptimisticTaskMoves(vars: {
    taskIds: string[];
    toColumnId: string;
    before: number | null;
    after: number | null;
  }) {
    const positions = positionsForBlock(
      vars.taskIds.length,
      vars.before,
      vars.after,
    );
    const positionById = new Map(
      vars.taskIds.map((taskId, index) => [taskId, positions[index]!] as const),
    );
    utils.board.get.setData({ boardId }, (old) => {
      if (!old) return old;
      return {
        ...old,
        tasks: old.tasks.map((task) => {
          const position = positionById.get(task.id);
          return position === undefined
            ? task
            : { ...task, columnId: vars.toColumnId, position };
        }),
      };
    });
  }

  function applyOptimisticColumnMove(vars: {
    columnId: string;
    before: number | null;
    after: number | null;
  }) {
    utils.board.get.setData({ boardId }, (old) => {
      if (!old) return old;
      const nextPosition = positionBetween(vars.before, vars.after);
      return {
        ...old,
        columns: old.columns.map((c) =>
          c.id === vars.columnId ? { ...c, position: nextPosition } : c,
        ),
      };
    });
  }

  const moveTask = api.task.move.useMutation({
    onMutate: (vars) => {
      void utils.board.get.cancel({ boardId });
      const wasPreapplied = preappliedTaskMoves.current.has(vars.taskId);
      const previous = wasPreapplied
        ? preappliedTaskMoves.current.get(vars.taskId)
        : utils.board.get.getData({ boardId });
      preappliedTaskMoves.current.delete(vars.taskId);
      if (!wasPreapplied) applyOptimisticTaskMove(vars);
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) utils.board.get.setData({ boardId }, ctx.previous);
    },
    onSettled: () => utils.board.get.invalidate({ boardId }),
  });
  const reorderColumn = api.column.reorder.useMutation({
    onMutate: (vars) => {
      void utils.board.get.cancel({ boardId });
      const wasPreapplied = preappliedColumnMoves.current.has(vars.columnId);
      const previous = wasPreapplied
        ? preappliedColumnMoves.current.get(vars.columnId)
        : utils.board.get.getData({ boardId });
      preappliedColumnMoves.current.delete(vars.columnId);
      if (!wasPreapplied) applyOptimisticColumnMove(vars);
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) utils.board.get.setData({ boardId }, ctx.previous);
    },
    onSettled: () => utils.board.get.invalidate({ boardId }),
  });
  const moveTasks = api.task.moveMany.useMutation({
    onMutate: async (vars) => {
      await utils.board.get.cancel({ boardId });
      const previous =
        preappliedBulkMove.current ?? utils.board.get.getData({ boardId });
      if (preappliedBulkMove.current) preappliedBulkMove.current = null;
      else applyOptimisticTaskMoves(vars);
      return { previous };
    },
    onError: (error, _vars, context) => {
      if (context?.previous) {
        utils.board.get.setData({ boardId }, context.previous);
      }
      toastManager.add({ type: "error", title: error.message });
    },
    onSettled: () => utils.board.get.invalidate({ boardId }),
  });
  const bulkUpdateTasks = api.task.bulkUpdate.useMutation({
    onMutate: async (vars) => {
      await utils.board.get.cancel({ boardId });
      const previous = utils.board.get.getData({ boardId });
      const selected = new Set(vars.taskIds);
      utils.board.get.setData({ boardId }, (old) =>
        old
          ? {
              ...old,
              tasks: old.tasks.map((task) =>
                selected.has(task.id)
                  ? {
                      ...task,
                      ...(vars.priority !== undefined
                        ? { priority: vars.priority }
                        : {}),
                      ...(vars.milestoneId !== undefined
                        ? { milestoneId: vars.milestoneId }
                        : {}),
                      ...(vars.assigneeId !== undefined
                        ? { assigneeId: vars.assigneeId }
                        : {}),
                      ...(vars.dueAt !== undefined
                        ? { dueAt: vars.dueAt }
                        : {}),
                      ...(vars.archived !== undefined
                        ? {
                            archivedAt: vars.archived ? new Date() : null,
                          }
                        : {}),
                    }
                  : task,
              ),
              taskLabels: patchTaskLabels(
                old.taskLabels,
                vars.taskIds,
                vars.addLabelIds,
                vars.removeLabelIds,
              ),
            }
          : old,
      );
      return { previous };
    },
    onError: (error, _vars, context) => {
      if (context?.previous) {
        utils.board.get.setData({ boardId }, context.previous);
      }
      toastManager.add({ type: "error", title: error.message });
    },
    onSettled: () => utils.board.get.invalidate({ boardId }),
  });

  const [filters, setFilters] = useState<BoardFilters>(EMPTY_FILTERS);
  const [toolbarExpanded, setToolbarExpanded] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  useHotkeys(
    "/",
    (e) => {
      e.preventDefault();
      setToolbarExpanded(true);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    },
    // lib matches e.code ("slash") by default -> "/" never fires
    { preventDefault: true, useKey: true },
  );

  const labelsByTask = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const tl of taskLabels) {
      const set = map.get(tl.taskId) ?? new Set<string>();
      set.add(tl.labelId);
      map.set(tl.taskId, set);
    }
    return map;
  }, [taskLabels]);

  const ticketItems = useTicketItems(tasks, columns, projectKey, membersById);

  const cardLabelsByTask = useMemo(() => {
    const byId = new Map(labels.map((l) => [l.id, l]));
    const map = new Map<string, LabelInfo[]>();
    for (const tl of taskLabels) {
      const l = byId.get(tl.labelId);
      if (!l) continue;
      const list = map.get(tl.taskId) ?? [];
      list.push({ id: l.id, name: l.name, color: l.color });
      map.set(tl.taskId, list);
    }
    return map;
  }, [labels, taskLabels]);

  const archivedTasks = useMemo(
    () =>
      tasks
        .filter((t) => t.archivedAt)
        .sort(
          (a, b) =>
            (b.archivedAt?.getTime() ?? 0) - (a.archivedAt?.getTime() ?? 0),
        ),
    [tasks],
  );
  const columnNameById = useMemo(
    () => new Map(columns.map((c) => [c.id, c.name])),
    [columns],
  );

  const filtersActive = hasActiveFilters(filters);
  const searchQuery = useMemo(
    () => parseTaskSearch(filters.query, projectKey),
    [filters.query, projectKey],
  );
  const searchingText = searchQuery !== null && !searchQuery.idOnly;
  // only built while searching text; rebuilt on any task/label/member change
  const searchHaystacks = useMemo(() => {
    const map = new Map<string, string>();
    if (!searchingText) return map;
    for (const t of tasks) {
      if (t.archivedAt) continue;
      const assignee = t.assigneeId
        ? membersById.get(t.assigneeId)?.name
        : null;
      const labelNames = (cardLabelsByTask.get(t.id) ?? []).map((l) => l.name);
      map.set(
        t.id,
        buildTaskHaystack(t, projectKey, [assignee, ...labelNames]),
      );
    }
    return map;
  }, [searchingText, tasks, membersById, cardLabelsByTask, projectKey]);
  const updatedIds = useMemo(
    () => new Set([...updates.keys(), ...keptIds]),
    [updates, keptIds],
  );

  const taskCountsByColumn = useMemo(() => {
    const counts = new Map(
      columns.map((column) => [column.id, { active: 0, all: 0 }]),
    );
    for (const task of tasks) {
      const count = counts.get(task.columnId) ?? { active: 0, all: 0 };
      count.all++;
      if (!task.archivedAt) count.active++;
      counts.set(task.columnId, count);
    }
    return counts;
  }, [columns, tasks]);

  const { tasksByColumn, visibleCount, totalCount } = useMemo(() => {
    const map = new Map<string, TaskRow[]>();
    for (const c of columns) map.set(c.id, []);
    let visible = 0;
    let total = 0;
    const empty = new Set<string>();
    for (const t of tasks) {
      if (t.archivedAt) continue;
      if (!taskMatchesMilestone(t, milestoneFilter)) continue;
      total++;
      if (
        filtersActive &&
        !taskMatchesFilters(
          t,
          labelsByTask.get(t.id) ?? empty,
          filters,
          updatedIds,
          searchQuery
            ? { query: searchQuery, haystack: searchHaystacks.get(t.id) ?? "" }
            : undefined,
        )
      ) {
        continue;
      }
      const list = map.get(t.columnId);
      if (list) {
        list.push(t);
        visible++;
      }
    }
    const lookups = {
      assigneeName: (id: string) => membersById.get(id)?.name,
      lastActivity: (t: { id: string; createdAt: Date }) =>
        lastActivity.get(t.id) ?? t.createdAt.getTime(),
    };
    for (const c of columns) {
      const list = map.get(c.id);
      if (!list) continue;
      const sort = preferences.sorts[c.id] ?? {
        mode: "manual" as const,
        dir: "asc" as const,
      };
      list.sort(compareTasks(sort.mode, sort.dir, lookups));
    }
    return { tasksByColumn: map, visibleCount: visible, totalCount: total };
  }, [
    columns,
    tasks,
    filters,
    filtersActive,
    labelsByTask,
    lastActivity,
    membersById,
    milestoneFilter,
    preferences.sorts,
    searchHaystacks,
    searchQuery,
    updatedIds,
  ]);

  const [active, setActive] = useState<ActiveDrag>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);
  const [sortBlockedColumnId, setSortBlockedColumnId] = useState<string | null>(
    null,
  );
  const dropTargetRef = useRef<DropTarget>(null);

  const updateDropTarget = useCallback((next: DropTarget) => {
    const previous = dropTargetRef.current;
    if (
      previous?.columnId === next?.columnId &&
      previous?.beforeTaskId === next?.beforeTaskId
    ) {
      return;
    }
    dropTargetRef.current = next;
    setDropTarget(next);
  }, []);

  const columnIds = useMemo(() => new Set(columns.map((c) => c.id)), [columns]);

  const collisionDetection = useCallback<CollisionDetection>(
    (args) => {
      if (args.active.data.current?.kind === "column") {
        return closestCenter({
          ...args,
          droppableContainers: args.droppableContainers.filter((d) =>
            columnIds.has(String(d.id)),
          ),
        });
      }

      // Pointer containment is both cheaper and less jittery than measuring the
      // distance to every card's four corners. Prefer the card under the pointer,
      // then its column drop zone. Keyboard dragging falls back to corners.
      const movingTaskIds = selectedTaskIds.has(String(args.active.id))
        ? selectedTaskIds
        : new Set([String(args.active.id)]);
      const pointerCollisions = pointerWithin(args);
      if (pointerCollisions.length > 0) {
        const task = pointerCollisions.find(
          ({ data, id }) =>
            data?.droppableContainer.data.current?.kind === "task" &&
            !movingTaskIds.has(String(id)),
        );
        if (task) return [task];

        const columnDropZone = pointerCollisions.find(
          ({ data }) =>
            data?.droppableContainer.data.current?.columnId !== undefined,
        );
        if (columnDropZone) return [columnDropZone];
      }

      return closestCenter({
        ...args,
        droppableContainers: args.droppableContainers.filter(
          (d) =>
            (d.data.current?.kind === "task" &&
              !movingTaskIds.has(String(d.id))) ||
            d.data.current?.columnId !== undefined,
        ),
      });
    },
    [columnIds, selectedTaskIds],
  );

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // press-and-hold on touch so swipes still pan the board
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  function onDragStart(e: DragStartEvent) {
    // Stop a realtime/refetch response from replacing the board while the user
    // is deciding where to drop.
    void utils.board.get.cancel({ boardId });
    const id = String(e.active.id);
    const kind = e.active.data.current?.kind as "task" | "column" | undefined;
    if (kind === "task") {
      const t = tasks.find((x) => x.id === id);
      if (t) {
        setActive({
          kind: "task",
          task: t,
          assignee: t.assigneeId
            ? (membersById.get(t.assigneeId) ?? null)
            : null,
          labels: cardLabelsByTask.get(t.id) ?? [],
        });
      }
    } else if (kind === "column") {
      const c = columns.find((x) => x.id === id);
      if (c) setActive({ kind: "column", column: c });
    }
  }

  function isDropAfter(
    a: DragOverEvent["active"] | DragEndEvent["active"],
    over: NonNullable<DragOverEvent["over"] | DragEndEvent["over"]>,
  ) {
    const activeRect = a.rect.current.translated;
    const overRect = over.rect;
    if (!activeRect || !overRect) return false;
    return (
      activeRect.top + activeRect.height / 2 >
      overRect.top + overRect.height / 2
    );
  }

  function getTaskDropTarget(
    e: DragOverEvent | DragMoveEvent | DragEndEvent,
  ): DropTarget {
    const { active: a, over } = e;
    if (!over) return null;
    const activeKind = a.data.current?.kind as "task" | "column" | undefined;
    if (activeKind !== "task") return null;
    const overKind = over.data.current?.kind as "task" | "column" | undefined;
    const columnId =
      (over.data.current?.columnId as string | undefined) ?? String(over.id);
    if (!columnId) return null;
    let beforeTaskId: string | null = null;
    if (overKind === "task" && String(over.id) !== String(a.id)) {
      const movingIds = selectedTaskIds.has(String(a.id))
        ? selectedTaskIds
        : new Set([String(a.id)]);
      if (isDropAfter(a, over)) {
        const list = (tasksByColumn.get(columnId) ?? []).filter(
          (task) => !movingIds.has(task.id),
        );
        const idx = list.findIndex((t) => t.id === over.id);
        beforeTaskId = list[idx + 1]?.id ?? null;
      } else {
        beforeTaskId = String(over.id);
      }
    }
    return { columnId, beforeTaskId };
  }

  function onDragMove(e: DragMoveEvent) {
    const target = getTaskDropTarget(e);
    updateDropTarget(target);
    updateSortedDragHint(e, target);
  }

  function onDragOver(e: DragOverEvent) {
    const target = getTaskDropTarget(e);
    updateDropTarget(target);
    updateSortedDragHint(e, target);
  }

  function updateSortedDragHint(
    e: DragMoveEvent | DragOverEvent,
    target: DropTarget,
  ) {
    const activeTask = tasks.find((task) => task.id === e.active.id);
    const sourceColumn = activeTask
      ? columns.find((column) => column.id === activeTask.columnId)
      : null;
    const sourceSort = sourceColumn
      ? (preferences.sorts[sourceColumn.id]?.mode ?? "manual")
      : "manual";
    setSortBlockedColumnId(
      activeTask &&
        sourceSort !== "manual" &&
        target?.columnId === activeTask.columnId
        ? activeTask.columnId
        : null,
    );
  }

  function onDragCancel() {
    setActive(null);
    updateDropTarget(null);
    setSortBlockedColumnId(null);
  }

  function onDragEnd(e: DragEndEvent) {
    const finalDropTarget = dropTargetRef.current ?? getTaskDropTarget(e);
    setActive(null);
    updateDropTarget(null);
    setSortBlockedColumnId(null);
    const { active: a, over } = e;
    if (!over) return;
    const activeKind = a.data.current?.kind as "task" | "column" | undefined;

    if (activeKind === "column") {
      const overColumnId =
        (over.data.current?.columnId as string | undefined) ?? String(over.id);
      if (!overColumnId || overColumnId === a.id) return;

      const sorted = [...columns].sort((x, y) => x.position - y.position);
      const fromIdx = sorted.findIndex((c) => c.id === a.id);
      const toIdx = sorted.findIndex((c) => c.id === overColumnId);
      if (fromIdx === -1 || toIdx === -1) return;
      const without = sorted.filter((c) => c.id !== a.id);
      const insertAt = toIdx;
      const before = without[insertAt - 1]?.position ?? null;
      const after = without[insertAt]?.position ?? null;
      const vars = {
        boardId,
        columnId: String(a.id),
        before,
        after,
      };
      const previous = utils.board.get.getData({ boardId });
      if (previous) {
        preappliedColumnMoves.current.set(vars.columnId, previous);
      }
      applyOptimisticColumnMove(vars);
      reorderColumn.mutate(vars);
      return;
    }

    if (activeKind === "task") {
      const targetColumnId = finalDropTarget?.columnId;
      if (!targetColumnId) return;

      const activeTask = tasks.find((t) => t.id === a.id);
      if (!activeTask) return;
      const movingTaskIds =
        selectedTaskIds.has(activeTask.id) && selectedTaskIds.size > 1
          ? selectedTaskIdsInVisualOrder()
          : [activeTask.id];
      const movingIdSet = new Set(movingTaskIds);
      const movingTasksInOrder = movingTaskIds
        .map((taskId) => tasks.find((task) => task.id === taskId))
        .filter((task): task is TaskRow => Boolean(task));
      const allAlreadyInTarget = movingTasksInOrder.every(
        (task) => task.columnId === targetColumnId,
      );
      const targetSort = preferences.sorts[targetColumnId]?.mode ?? "manual";
      if (targetSort !== "manual" && allAlreadyInTarget) {
        toastManager.add({
          title: "Clear sort to reorder tasks within this column",
        });
        return;
      }

      const columnTasks = [...(tasksByColumn.get(targetColumnId) ?? [])].filter(
        (task) => !movingIdSet.has(task.id),
      );

      let before: number | null = null;
      let after: number | null = null;

      let insertAt = columnTasks.length;
      if (finalDropTarget.beforeTaskId !== null) {
        const requestedIndex = columnTasks.findIndex(
          (t) => t.id === finalDropTarget.beforeTaskId,
        );
        if (requestedIndex !== -1) insertAt = requestedIndex;
      }
      before = columnTasks[insertAt - 1]?.position ?? null;
      after = columnTasks[insertAt]?.position ?? null;

      if (allAlreadyInTarget) {
        const currentOrder = tasksByColumn.get(targetColumnId) ?? [];
        const nextOrder = [...columnTasks];
        nextOrder.splice(insertAt, 0, ...movingTasksInOrder);
        const unchanged = nextOrder.every(
          (task, index) => task.id === currentOrder[index]?.id,
        );
        if (unchanged) return;
      }

      // Apply in the drop event's React batch so DragOverlay measures the new
      // card position. onMutate reuses this snapshot for rollback.
      const previous = utils.board.get.getData({ boardId });
      if (movingTaskIds.length > 1) {
        const vars = {
          boardId,
          taskIds: movingTaskIds,
          toColumnId: targetColumnId,
          before,
          after,
        };
        if (previous) preappliedBulkMove.current = previous;
        applyOptimisticTaskMoves(vars);
        moveTasks.mutate(vars);
      } else {
        const vars = {
          boardId,
          taskId: activeTask.id,
          toColumnId: targetColumnId,
          before,
          after,
        };
        if (previous) preappliedTaskMoves.current.set(vars.taskId, previous);
        applyOptimisticTaskMove(vars);
        moveTask.mutate(vars);
      }

      if (!allAlreadyInTarget) {
        const targetColumn = columns.find((c) => c.id === targetColumnId);
        if (targetColumn?.category === "completed") {
          celebrate();
        }
      }
    }
  }

  const sortedColumns = useMemo(
    () => [...columns].sort((a, b) => a.position - b.position),
    [columns],
  );
  const visibleColumns = useMemo(
    () =>
      sortedColumns.filter(
        (column) => !preferences.hiddenColumnIds.includes(column.id),
      ),
    [preferences.hiddenColumnIds, sortedColumns],
  );
  const hiddenColumns = useMemo(
    () =>
      sortedColumns.filter((column) =>
        preferences.hiddenColumnIds.includes(column.id),
      ),
    [preferences.hiddenColumnIds, sortedColumns],
  );
  function visibleTaskIdsInOrder() {
    return visibleColumns.flatMap((column) =>
      (tasksByColumn.get(column.id) ?? []).map((task) => task.id),
    );
  }

  function selectedTaskIdsInVisualOrder() {
    const visibleOrder = sortedColumns.flatMap((column) =>
      (tasksByColumn.get(column.id) ?? []).map((task) => task.id),
    );
    const ordered = visibleOrder.filter((taskId) =>
      selectedTaskIds.has(taskId),
    );
    const included = new Set(ordered);
    for (const task of tasks) {
      if (
        !task.archivedAt &&
        selectedTaskIds.has(task.id) &&
        !included.has(task.id)
      ) {
        ordered.push(task.id);
      }
    }
    return ordered;
  }

  function toggleTaskSelection(taskId: string, extend: boolean) {
    setFocusedTaskId(taskId);
    setSelectedTaskIds((current) => {
      const next = new Set(current);
      const anchor = selectionAnchorRef.current;
      if (extend && anchor) {
        const order = visibleTaskIdsInOrder();
        const from = order.indexOf(anchor);
        const to = order.indexOf(taskId);
        if (from !== -1 && to !== -1) {
          for (const id of order.slice(
            Math.min(from, to),
            Math.max(from, to) + 1,
          )) {
            next.add(id);
          }
          return next;
        }
      }
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      selectionAnchorRef.current = taskId;
      return next;
    });
  }

  function clearTaskSelection() {
    selectionAnchorRef.current = null;
    setSelectedTaskIds(new Set());
  }

  function moveSelectedTasks(toColumnId: string) {
    const taskIds = selectedTaskIdsInVisualOrder();
    if (taskIds.length === 0) return;
    const selected = new Set(taskIds);
    const destinationTasks = tasks
      .filter(
        (task) =>
          !task.archivedAt &&
          task.columnId === toColumnId &&
          !selected.has(task.id),
      )
      .sort((a, b) => a.position - b.position);
    moveTasks.mutate({
      boardId,
      taskIds,
      toColumnId,
      before: destinationTasks.at(-1)?.position ?? null,
      after: null,
    });
  }

  function setSelectedPriority(priority: Priority) {
    const taskIds = selectedTaskIdsInVisualOrder();
    if (taskIds.length === 0) return;
    bulkUpdateTasks.mutate({ boardId, taskIds, priority });
  }

  function openMilestoneMove() {
    if (!canWrite) return;
    if (openMilestones.length === 0) {
      toastManager.add({ title: "No open milestones yet" });
      return;
    }
    const ids = resolveTargets();
    if (ids) setMoveTaskIds(ids);
  }

  function resolveTargets() {
    const sheetId = useTaskSheet.getState().openId;
    // open sheet beats a leftover board selection: that's the task on screen
    if (sheetId) return [sheetId];
    const selected = selectedTaskIdsInVisualOrder();
    if (selected.length > 0) return selected;
    if (focusedTaskId) return [focusedTaskId];
    toastManager.add({ title: "Focus or select a task first" });
    return null;
  }

  function openQuickEdit(field: QuickEditField) {
    if (!canWrite) return;
    const taskIds = resolveTargets();
    if (taskIds) setQuickEdit({ field, taskIds });
  }

  function applyQuickEdit(taskIds: string[], patch: QuickEditPatch) {
    if (taskIds.length > 0)
      bulkUpdateTasks.mutate({ boardId, taskIds, ...patch });
  }

  function moveTasksToMilestone(taskIds: string[], milestoneId: string | null) {
    bulkUpdateTasks.mutate({ boardId, taskIds, milestoneId });
    const name = milestoneId
      ? (openMilestones.find((m) => m.id === milestoneId)?.name ?? "milestone")
      : null;
    const what = taskIds.length === 1 ? "Task" : `${taskIds.length} tasks`;
    toastManager.add({
      title: name
        ? `${what} moved to ${name}`
        : `${what} removed from milestone`,
    });
  }

  function archiveSelectedTasks() {
    const taskIds = selectedTaskIdsInVisualOrder();
    if (taskIds.length === 0) return;
    bulkUpdateTasks.mutate({ boardId, taskIds, archived: true });
    clearTaskSelection();
    const toastId = toastManager.add({
      title: `Archived ${taskIds.length} ${taskIds.length === 1 ? "task" : "tasks"}`,
      actionProps: {
        children: "Undo",
        onClick: () => {
          toastManager.close(toastId);
          bulkUpdateTasks.mutate({ boardId, taskIds, archived: false });
        },
      },
    });
  }

  function hideColumn(columnId: string) {
    if (visibleColumns.length <= 1) {
      toastManager.add({ title: "Keep at least one column visible" });
      return;
    }
    setColumnHidden(columnId, true);
  }

  function moveColumnByOffset(columnId: string, offset: -1 | 1) {
    const fromIndex = sortedColumns.findIndex(
      (column) => column.id === columnId,
    );
    const targetIndex = fromIndex + offset;
    if (
      fromIndex === -1 ||
      targetIndex < 0 ||
      targetIndex >= sortedColumns.length
    ) {
      return;
    }
    const without = sortedColumns.filter((column) => column.id !== columnId);
    const before = without[targetIndex - 1]?.position ?? null;
    const after = without[targetIndex]?.position ?? null;
    const vars = { boardId, columnId, before, after };
    const previous = utils.board.get.getData({ boardId });
    if (previous) preappliedColumnMoves.current.set(columnId, previous);
    applyOptimisticColumnMove(vars);
    reorderColumn.mutate(vars);
  }

  const handleOpenTask = useCallback(
    (taskId: string) => openTaskRef.current(taskId),
    [],
  );

  const handleAddTask = useCallback((columnId: string) => {
    setQuickAddColumnId(columnId);
    setQuickAddOpen(true);
  }, []);

  // Card-level keyboard navigation. The hotkey handlers read the latest board
  // state through a ref, so the bindings can stay stable and the handlers don't
  // capture stale columns/tasks.
  const navColumns = useMemo(
    () =>
      visibleColumns.map((c) => ({
        id: c.id,
        taskIds: (tasksByColumn.get(c.id) ?? []).map((t) => t.id),
      })),
    [tasksByColumn, visibleColumns],
  );
  // aiDraftOpen lives in the shell store (read imperatively in nav handlers so
  // opening the AI dialog never re-renders the board); the rest are local.
  // sheet state read imperatively (isTaskSheetOpen) for the same reason
  const navActive =
    !quickAddOpen &&
    !archiveOpen &&
    !digestOpen &&
    !milestoneForm.open &&
    !closingMilestoneId &&
    !moveTaskIds &&
    !quickEdit;
  const kbRef = useRef({
    navColumns,
    focusedTaskId,
    active: navActive,
    canWrite,
    openMilestoneMove,
    openQuickEdit,
  });
  kbRef.current = {
    navColumns,
    focusedTaskId,
    active: navActive,
    canWrite,
    openMilestoneMove,
    openQuickEdit,
  };

  const milestoneMoveToken = useAppShell((s) => s.milestoneMoveToken);
  const lastMilestoneMoveToken = useRef(milestoneMoveToken);
  useEffect(() => {
    if (milestoneMoveToken === lastMilestoneMoveToken.current) return;
    lastMilestoneMoveToken.current = milestoneMoveToken;
    kbRef.current.openMilestoneMove();
  }, [milestoneMoveToken]);
  const milestoneMoveAvailable = canWrite && openMilestones.length > 0;
  useEffect(() => {
    const { setMilestoneMoveAvailable } = useAppShell.getState();
    setMilestoneMoveAvailable(milestoneMoveAvailable);
    return () => setMilestoneMoveAvailable(false);
  }, [milestoneMoveAvailable]);
  const moveCurrent = useMemo(() => {
    if (!moveTaskIds) return undefined;
    const ids = new Set(
      tasks.filter((t) => moveTaskIds.includes(t.id)).map((t) => t.milestoneId),
    );
    return ids.size === 1 ? [...ids][0] : undefined;
  }, [moveTaskIds, tasks]);

  function moveFocus(dir: "up" | "down" | "left" | "right") {
    const { navColumns: cols, focusedTaskId: fid } = kbRef.current;
    const firstNonEmpty = cols.find((c) => c.taskIds.length > 0);
    if (!firstNonEmpty) return null;
    let ci = fid ? cols.findIndex((c) => c.taskIds.includes(fid)) : -1;
    if (ci === -1) {
      const first = firstNonEmpty.taskIds[0] ?? null;
      setFocusedTaskId(first);
      return first;
    }
    let ti = cols[ci]!.taskIds.indexOf(fid!);
    if (dir === "down") {
      ti = Math.min(ti + 1, cols[ci]!.taskIds.length - 1);
    } else if (dir === "up") {
      ti = Math.max(ti - 1, 0);
    } else {
      const step = dir === "right" ? 1 : -1;
      let nci = ci + step;
      while (nci >= 0 && nci < cols.length && cols[nci]!.taskIds.length === 0) {
        nci += step;
      }
      if (nci < 0 || nci >= cols.length) return null;
      ci = nci;
      ti = Math.min(ti, cols[ci]!.taskIds.length - 1);
    }
    const next = cols[ci]?.taskIds[ti];
    if (next) setFocusedTaskId(next);
    return next ?? null;
  }

  function moveFocusWithSelection(
    direction: "up" | "down" | "left" | "right",
    extend: boolean,
  ) {
    if (extend && !selectionAnchorRef.current && kbRef.current.focusedTaskId) {
      selectionAnchorRef.current = kbRef.current.focusedTaskId;
      setSelectedTaskIds((current) =>
        new Set(current).add(kbRef.current.focusedTaskId!),
      );
    }
    const next = moveFocus(direction);
    if (extend && next && kbRef.current.canWrite) {
      toggleTaskSelection(next, true);
    }
  }

  // lib drops presses w/ unlisted modifiers -> shift variants needed for e.shiftKey
  const cardKeyOpts = { enableOnFormTags: false } as const;
  useHotkeys(
    "down, shift+down",
    (e) => {
      if (
        useAppShell.getState().aiDraftOpen ||
        !kbRef.current.active ||
        isTaskSheetOpen()
      )
        return;
      e.preventDefault();
      moveFocusWithSelection("down", e.shiftKey);
    },
    cardKeyOpts,
  );
  useHotkeys(
    "up, shift+up",
    (e) => {
      if (
        useAppShell.getState().aiDraftOpen ||
        !kbRef.current.active ||
        isTaskSheetOpen()
      )
        return;
      e.preventDefault();
      moveFocusWithSelection("up", e.shiftKey);
    },
    cardKeyOpts,
  );
  useHotkeys(
    "right, shift+right",
    (e) => {
      if (
        useAppShell.getState().aiDraftOpen ||
        !kbRef.current.active ||
        isTaskSheetOpen()
      )
        return;
      e.preventDefault();
      moveFocusWithSelection("right", e.shiftKey);
    },
    cardKeyOpts,
  );
  useHotkeys(
    "left, shift+left",
    (e) => {
      if (
        useAppShell.getState().aiDraftOpen ||
        !kbRef.current.active ||
        isTaskSheetOpen()
      )
        return;
      e.preventDefault();
      moveFocusWithSelection("left", e.shiftKey);
    },
    cardKeyOpts,
  );
  useHotkeys(
    "enter, e",
    (e) => {
      if (
        useAppShell.getState().aiDraftOpen ||
        !kbRef.current.active ||
        isTaskSheetOpen() ||
        !kbRef.current.focusedTaskId
      )
        return;
      e.preventDefault();
      handleOpenTask(kbRef.current.focusedTaskId);
    },
    cardKeyOpts,
  );
  useHotkeys(
    "x, shift+x",
    (e) => {
      if (
        useAppShell.getState().aiDraftOpen ||
        !kbRef.current.active ||
        isTaskSheetOpen() ||
        !kbRef.current.focusedTaskId ||
        !kbRef.current.canWrite
      )
        return;
      e.preventDefault();
      toggleTaskSelection(kbRef.current.focusedTaskId, e.shiftKey);
    },
    cardKeyOpts,
  );
  useHotkeys(
    "m",
    (e) => {
      if (
        useAppShell.getState().aiDraftOpen ||
        !kbRef.current.active ||
        !kbRef.current.canWrite
      )
        return;
      e.preventDefault();
      kbRef.current.openMilestoneMove();
    },
    cardKeyOpts,
  );
  useHotkeys(
    ["a", "p", "d", "l"],
    (e, handler) => {
      if (
        useAppShell.getState().aiDraftOpen ||
        !kbRef.current.active ||
        !kbRef.current.canWrite
      )
        return;
      const field = QUICK_EDIT_KEYS[handler.keys?.join("") ?? ""];
      if (!field) return;
      e.preventDefault();
      kbRef.current.openQuickEdit(field);
    },
    cardKeyOpts,
  );
  useHotkeys(
    "esc",
    () => {
      if (
        !kbRef.current.active ||
        isTaskSheetOpen() ||
        selectedTaskIds.size === 0
      )
        return;
      clearTaskSelection();
    },
    cardKeyOpts,
  );

  const quickEditFns = useRef({ applyQuickEdit, selectedTaskIdsInVisualOrder });
  quickEditFns.current = { applyQuickEdit, selectedTaskIdsInVisualOrder };
  const selfId = api.user.me.useQuery().data?.id ?? null;
  const tasksById = useMemo(
    () => new Map(tasks.map((t) => [t.id, t])),
    [tasks],
  );
  const quickEditCtx = useMemo(
    () => ({
      members,
      labels,
      selfId,
      tasksById,
      labelsByTask,
      targetsFor: (taskId: string) =>
        selectedTaskIds.size > 1 && selectedTaskIds.has(taskId)
          ? quickEditFns.current.selectedTaskIdsInVisualOrder()
          : [taskId],
      apply: (taskIds: string[], patch: QuickEditPatch) =>
        quickEditFns.current.applyQuickEdit(taskIds, patch),
      openDialog: setQuickEdit,
    }),
    [members, labels, selfId, tasksById, labelsByTask, selectedTaskIds],
  );

  return (
    <main className="relative flex min-h-0 flex-1 flex-col">
      <QuickEditProvider value={quickEditCtx}>
        <BoardToolbar
          archivedCount={archivedTasks.length}
          expanded={toolbarExpanded}
          filters={filters}
          labels={labels}
          members={members}
          onChange={(next) => {
            if (next.updated !== filters.updated) setKeptIds(new Set());
            setFilters(next);
          }}
          onExpandedChange={setToolbarExpanded}
          onMarkAllSeen={() => markSeen()}
          updateCount={updates.size}
          onOpenArchive={() => setArchiveOpen(true)}
          onOpenDigest={() => setDigestOpen(true)}
          milestoneMenu={
            openMilestones.length > 0 || milestoneFilter !== null ? (
              <MilestoneMenu
                canWrite={canWrite}
                filter={milestoneFilter}
                milestones={openMilestones}
                onClose={setClosingMilestoneId}
                onCreate={() =>
                  setMilestoneForm({ open: true, milestone: null })
                }
                onEdit={(id) => {
                  const m = milestones.find((x) => x.id === id);
                  if (m) setMilestoneForm({ open: true, milestone: m });
                }}
                onFilterChange={setMilestoneFilter}
                settingsHref={`/app/p/${projectSlug}/settings/milestones`}
              />
            ) : null
          }
          ref={searchInputRef}
          totalCount={totalCount}
          visibleCount={visibleCount}
        />
        <DndContext
          collisionDetection={collisionDetection}
          onDragCancel={canWrite ? onDragCancel : undefined}
          onDragEnd={canWrite ? onDragEnd : undefined}
          onDragMove={canWrite ? onDragMove : undefined}
          onDragOver={canWrite ? onDragOver : undefined}
          onDragStart={canWrite ? onDragStart : undefined}
          sensors={sensors}
        >
          <div className="min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto md:snap-none">
            <div className="flex h-full min-w-max gap-3 p-4 md:gap-4 md:p-6">
              <SortableContext
                items={visibleColumns.map((c) => c.id)}
                strategy={horizontalListSortingStrategy}
              >
                {visibleColumns.map((col) => {
                  const sort = preferences.sorts[col.id] ?? {
                    mode: "manual" as const,
                    dir: "asc" as const,
                  };
                  return (
                    <SortableColumn
                      boardId={boardId}
                      canWrite={canWrite}
                      collapsed={preferences.collapsedColumnIds.includes(
                        col.id,
                      )}
                      column={col}
                      dropTarget={
                        dropTarget?.columnId === col.id ? dropTarget : null
                      }
                      focusedTaskId={focusedTaskId}
                      key={col.id}
                      labelsByTask={cardLabelsByTask}
                      membersById={membersById}
                      milestoneNameById={milestoneNameById}
                      onAddTask={handleAddTask}
                      onCollapseChange={(collapsed) =>
                        setColumnCollapsed(col.id, collapsed)
                      }
                      onHide={() => hideColumn(col.id)}
                      onMoveLeft={() => moveColumnByOffset(col.id, -1)}
                      onMoveRight={() => moveColumnByOffset(col.id, 1)}
                      onOpenTask={handleOpenTask}
                      onToggleTaskSelection={toggleTaskSelection}
                      onSortChange={(mode, dir) =>
                        setColumnSort(col.id, mode, dir)
                      }
                      isDefaultColumn={preferences.defaultColumnId === col.id}
                      onDefaultColumnChange={(isDefault) =>
                        setDefaultColumnId(isDefault ? col.id : null)
                      }
                      projectKey={projectKey}
                      selectedTaskIds={selectedTaskIds}
                      sortBlocked={sortBlockedColumnId === col.id}
                      sortDir={sort.dir}
                      sortMode={sort.mode}
                      tasks={tasksByColumn.get(col.id) ?? []}
                      updates={updates}
                      lastActivity={lastActivity}
                      deletionTaskCount={
                        taskCountsByColumn.get(col.id)?.all ?? 0
                      }
                      totalTaskCount={
                        taskCountsByColumn.get(col.id)?.active ?? 0
                      }
                      columns={sortedColumns}
                    />
                  );
                })}
              </SortableContext>
              {canWrite ? <AddColumn boardId={boardId} /> : null}
              <HiddenColumns
                columns={hiddenColumns}
                onShow={(columnId) => setColumnHidden(columnId, false)}
              />
            </div>
          </div>
          <DragOverlay
            dropAnimation={DROP_ANIMATION}
            style={{ willChange: "transform" }}
          >
            {active?.kind === "task" ? (
              <div className="relative">
                <TaskCardPreview
                  assignee={active.assignee}
                  labels={active.labels}
                  projectKey={projectKey}
                  task={active.task}
                />
                {selectedTaskIds.has(active.task.id) &&
                selectedTaskIds.size > 1 ? (
                  <Badge
                    className="absolute -end-2 -top-2 tabular-nums shadow-sm/5"
                    size="sm"
                    variant="info"
                  >
                    +{selectedTaskIds.size - 1}
                  </Badge>
                ) : null}
              </div>
            ) : active?.kind === "column" ? (
              <div className="bg-popover w-72 -rotate-1 rounded-xl border p-3 shadow-lg/10">
                <div className="text-sm font-medium">{active.column.name}</div>
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
        <AnimatePresence>
          {canWrite && selectedTaskIds.size > 0 ? (
            <BulkTaskActions
              key="bulk-actions"
              columns={sortedColumns}
              count={selectedTaskIds.size}
              onArchive={archiveSelectedTasks}
              onClear={clearTaskSelection}
              onMove={moveSelectedTasks}
              onPriorityChange={setSelectedPriority}
              onQuickEdit={(field) =>
                setQuickEdit({ field, taskIds: selectedTaskIdsInVisualOrder() })
              }
              onMilestone={
                openMilestones.length > 0 ? openMilestoneMove : undefined
              }
            />
          ) : null}
        </AnimatePresence>
        <TaskSheetHost
          boardId={boardId}
          canWrite={canWrite}
          columns={columns}
          labels={labels}
          onExpand={expandTask}
          onSeen={keepSeen}
          projectId={projectId}
          projectKey={projectKey}
          projectSlug={projectSlug}
          taskLabels={taskLabels}
          tasks={tasks}
          tickets={ticketItems}
        />
        <ArchivePanel
          boardId={boardId}
          canWrite={canWrite}
          columnNameById={columnNameById}
          onOpenChange={setArchiveOpen}
          open={archiveOpen}
          tasks={archivedTasks}
        />
        <MilestoneFormDialog
          boardId={boardId}
          milestone={milestoneForm.milestone}
          onOpenChange={(open) => setMilestoneForm((f) => ({ ...f, open }))}
          onSaved={(row) => {
            if (!milestoneForm.milestone) setMilestoneFilter(row.id);
          }}
          open={milestoneForm.open}
        />
        <QuickEditDialog
          onClose={() => setQuickEdit(null)}
          target={quickEdit}
        />
        <MoveToMilestoneDialog
          count={moveTaskIds?.length ?? 0}
          current={moveCurrent}
          milestones={openMilestones}
          onOpenChange={(open) => {
            if (!open) setMoveTaskIds(null);
          }}
          onSelect={(id) => {
            if (moveTaskIds) moveTasksToMilestone(moveTaskIds, id);
          }}
          open={moveTaskIds !== null}
        />
        <CloseMilestoneDialog
          boardId={boardId}
          finishedCount={closing?.finished ?? 0}
          milestone={closing?.milestone ?? null}
          onClosed={(id) => {
            if (milestoneFilter === id) setMilestoneFilter(null);
          }}
          onOpenChange={(open) => {
            if (!open) setClosingMilestoneId(null);
          }}
          otherMilestones={openMilestones.filter(
            (m) => m.id !== closingMilestoneId,
          )}
          projectSlug={projectSlug}
          unfinishedCount={closing?.unfinished ?? 0}
        />
        <DigestPanel
          boardId={boardId}
          canWrite={canWrite}
          members={members}
          onOpenChange={setDigestOpen}
          onOpenTask={handleOpenTask}
          open={digestOpen}
        />
        {columns.length > 0 ? (
          <QuickAddTaskDialog
            boardId={boardId}
            columns={columns}
            initialColumnId={quickAddColumnId}
            labels={labels}
            onOpenChange={setQuickAddOpen}
            open={quickAddOpen}
            projectId={projectId}
          />
        ) : null}
      </QuickEditProvider>
    </main>
  );
}
