"use client";

import { formatDate } from "@kanbi/shared";
import {
  CalendarDaysIcon,
  CalendarIcon,
  CalendarXIcon,
  CheckIcon,
  SignalHighIcon,
  TagIcon,
  UserIcon,
  UserRoundXIcon,
} from "lucide-react";
import { createContext, useContext, useState } from "react";
import { Calendar } from "@/components/ui/calendar";
import {
  Command,
  CommandDialog,
  CommandDialogPopup,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
} from "@/components/ui/command";
import { UserAvatar } from "@/components/user-avatar";
import type { RouterOutputs } from "@/trpc/react";
import {
  PRIORITIES,
  PRIORITY_META,
  type Priority,
  PriorityIcon,
} from "../priority";
import { LabelSwatch, type LabelOption } from "../task-properties";
import type { TaskRow } from "./board-types";
import type { MenuParts } from "./menu-parts";

export type QuickEditField = "assignee" | "priority" | "due" | "labels";
export type QuickEditTarget = { field: QuickEditField; taskIds: string[] };
export type QuickEditPatch = {
  priority?: Priority;
  assigneeId?: string | null;
  dueAt?: Date | null;
  addLabelIds?: string[];
  removeLabelIds?: string[];
};

type QuickEditContextValue = {
  members: RouterOutputs["project"]["members"];
  labels: LabelOption[];
  selfId: string | null;
  tasksById: Map<string, TaskRow>;
  labelsByTask: Map<string, Set<string>>;
  /** card in a multi-selection -> whole selection */
  targetsFor: (taskId: string) => string[];
  apply: (taskIds: string[], patch: QuickEditPatch) => void;
  openDialog: (target: QuickEditTarget) => void;
};

const QuickEditContext = createContext<QuickEditContextValue | null>(null);
export const QuickEditProvider = QuickEditContext.Provider;

const MIXED = "__mixed__";
const NONE = "__none__";

function sharedValue<T>(
  ids: string[],
  get: (id: string) => T,
): T | typeof MIXED {
  if (ids.length === 0) return MIXED;
  const first = get(ids[0]!);
  return ids.every((id) => get(id) === first) ? first : MIXED;
}

// dueAt is stored as utc midnight of the picked day
const dueIso = (d: Date | null | undefined) =>
  d ? new Date(d).toISOString().slice(0, 10) : null;

function localIso(d: Date) {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function addDays(base: Date, days: number) {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d;
}

function duePresets() {
  const today = new Date();
  const dow = today.getDay();
  const toFriday = dow < 5 ? 5 - dow : 12 - dow;
  const toMonday = (8 - dow) % 7 || 7;
  return [
    { key: "today", label: "Today", date: today },
    { key: "tomorrow", label: "Tomorrow", date: addDays(today, 1) },
    { key: "eow", label: "End of week", date: addDays(today, toFriday) },
    { key: "next-week", label: "Next week", date: addDays(today, toMonday) },
  ].map((p) => ({ ...p, iso: localIso(p.date) }));
}

const isoToDue = (iso: string) => new Date(iso);

function shortDate(d: Date) {
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function summarize(ctx: QuickEditContextValue, ids: string[]) {
  const task = (id: string) => ctx.tasksById.get(id);
  return {
    priority: sharedValue(ids, (id) => task(id)?.priority as Priority),
    assignee: sharedValue(ids, (id) => task(id)?.assigneeId ?? null),
    due: sharedValue(ids, (id) => dueIso(task(id)?.dueAt)),
    anyDue: ids.some((id) => task(id)?.dueAt != null),
    labelCount: (labelId: string) =>
      ids.filter((id) => ctx.labelsByTask.get(id)?.has(labelId)).length,
  };
}

function orderedMembers(ctx: QuickEditContextValue) {
  return [...ctx.members].sort((a, b) =>
    a.userId === ctx.selfId ? -1 : b.userId === ctx.selfId ? 1 : 0,
  );
}

function toggleLabel(
  ctx: QuickEditContextValue,
  ids: string[],
  labelId: string,
  allHave: boolean,
) {
  ctx.apply(
    ids,
    allHave ? { removeLabelIds: [labelId] } : { addLabelIds: [labelId] },
  );
}

/** assignee/priority/due/labels submenus for the card's … and context menus */
export function QuickEditMenuItems({
  parts: P,
  taskId,
}: {
  parts: MenuParts;
  taskId: string;
}) {
  const ctx = useContext(QuickEditContext);
  if (!ctx) return null;
  return <QuickEditSubmenus ctx={ctx} parts={P} taskId={taskId} />;
}

function QuickEditSubmenus({
  ctx,
  parts: P,
  taskId,
}: {
  ctx: QuickEditContextValue;
  parts: MenuParts;
  taskId: string;
}) {
  const ids = ctx.targetsFor(taskId);
  const s = summarize(ctx, ids);
  const presets = duePresets();
  const scope =
    ids.length > 1 ? (
      <P.Group>
        <P.GroupLabel>{ids.length} selected tasks</P.GroupLabel>
      </P.Group>
    ) : null;

  return (
    <>
      <P.Sub>
        <P.SubTrigger>
          <UserIcon aria-hidden="true" /> Assignee
        </P.SubTrigger>
        <P.SubPopup className="w-56">
          {scope}
          <P.RadioGroup
            onValueChange={(v: string) =>
              ctx.apply(ids, { assigneeId: v === NONE ? null : v })
            }
            value={s.assignee === MIXED ? MIXED : (s.assignee ?? NONE)}
          >
            <P.RadioItem closeOnClick value={NONE}>
              <span className="flex items-center gap-2">
                <UserRoundXIcon
                  aria-hidden="true"
                  className="text-muted-foreground"
                />
                Unassigned
              </span>
            </P.RadioItem>
            {orderedMembers(ctx).map((m) => (
              <P.RadioItem closeOnClick key={m.userId} value={m.userId}>
                <span className="flex min-w-0 items-center gap-2">
                  <UserAvatar image={m.image} name={m.name} size={18} />
                  <span className="truncate">
                    {m.userId === ctx.selfId ? `${m.name} (you)` : m.name}
                  </span>
                </span>
              </P.RadioItem>
            ))}
          </P.RadioGroup>
        </P.SubPopup>
      </P.Sub>
      <P.Sub>
        <P.SubTrigger>
          <SignalHighIcon aria-hidden="true" /> Priority
        </P.SubTrigger>
        <P.SubPopup className="w-44">
          {scope}
          <P.RadioGroup
            onValueChange={(v: Priority) => ctx.apply(ids, { priority: v })}
            value={s.priority}
          >
            {PRIORITIES.map((p) => (
              <P.RadioItem closeOnClick key={p} value={p}>
                <span className="flex items-center gap-2">
                  <PriorityIcon priority={p} />
                  {PRIORITY_META[p].label}
                </span>
              </P.RadioItem>
            ))}
          </P.RadioGroup>
        </P.SubPopup>
      </P.Sub>
      <P.Sub>
        <P.SubTrigger>
          <CalendarDaysIcon aria-hidden="true" /> Due date
        </P.SubTrigger>
        <P.SubPopup className="w-60">
          {scope}
          {presets.map((p) => (
            <P.Item
              key={p.key}
              onClick={() => ctx.apply(ids, { dueAt: isoToDue(p.iso) })}
            >
              <CalendarIcon aria-hidden="true" />
              {p.label}
              <P.Shortcut className="tracking-normal">
                {shortDate(p.date)}
              </P.Shortcut>
            </P.Item>
          ))}
          <P.Item
            onClick={() =>
              // let the menu close + restore focus before the dialog takes it
              setTimeout(() => ctx.openDialog({ field: "due", taskIds: ids }))
            }
          >
            <CalendarDaysIcon aria-hidden="true" /> Pick a date…
          </P.Item>
          {s.anyDue ? (
            <>
              <P.Separator />
              <P.Item onClick={() => ctx.apply(ids, { dueAt: null })}>
                <CalendarXIcon aria-hidden="true" /> Remove due date
              </P.Item>
            </>
          ) : null}
        </P.SubPopup>
      </P.Sub>
      <P.Sub>
        <P.SubTrigger>
          <TagIcon aria-hidden="true" /> Labels
        </P.SubTrigger>
        <P.SubPopup className="w-52">
          {scope}
          {ctx.labels.length === 0 ? (
            <P.Item disabled>No labels yet</P.Item>
          ) : (
            ctx.labels.map((l) => {
              const n = s.labelCount(l.id);
              const all = n === ids.length;
              return (
                <P.CheckboxItem
                  checked={all}
                  key={l.id}
                  onCheckedChange={() => toggleLabel(ctx, ids, l.id, all)}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <LabelSwatch color={l.color} />
                    <span className="truncate">{l.name}</span>
                    {n > 0 && !all ? (
                      <span className="text-muted-foreground ms-auto text-xs tabular-nums">
                        {n}/{ids.length}
                      </span>
                    ) : null}
                  </span>
                </P.CheckboxItem>
              );
            })
          )}
        </P.SubPopup>
      </P.Sub>
    </>
  );
}

type Entry = {
  key: string;
  label: string;
  icon: React.ReactNode;
  checked?: boolean;
  hint?: string;
  run: () => void;
  /** labels toggle in place; "pick a date" swaps to the calendar */
  stayOpen?: boolean;
};

const PLACEHOLDER: Record<QuickEditField, [string, string]> = {
  assignee: ["Assign to…", "Assign {n} tasks to…"],
  priority: ["Set priority…", "Set priority for {n} tasks…"],
  due: ["Set due date…", "Set due date for {n} tasks…"],
  labels: ["Toggle labels…", "Toggle labels on {n} tasks…"],
};

type DialogProps = { target: QuickEditTarget | null; onClose: () => void };

/** keyboard picker shared by a/p/d/l, the bulk bar and "Pick a date…" */
export function QuickEditDialog(props: DialogProps) {
  const ctx = useContext(QuickEditContext);
  return ctx ? <QuickEditDialogInner ctx={ctx} {...props} /> : null;
}

function QuickEditDialogInner({
  ctx,
  target,
  onClose,
}: DialogProps & { ctx: QuickEditContextValue }) {
  const [query, setQuery] = useState("");
  const [calendar, setCalendar] = useState(false);
  // keep last target while the close animation runs; reset per open
  const [shown, setShown] = useState(target);
  if (target && target !== shown) {
    setShown(target);
    setQuery("");
    setCalendar(false);
  }

  const ids = shown?.taskIds ?? [];
  const field = shown?.field ?? "priority";
  const s = summarize(ctx, ids);

  const items = ((): Entry[] => {
    if (!shown) return [];
    const apply = (patch: QuickEditPatch) => ctx.apply(ids, patch);
    switch (field) {
      case "priority":
        return PRIORITIES.map((p) => ({
          key: p,
          label: PRIORITY_META[p].label,
          icon: <PriorityIcon priority={p} />,
          checked: s.priority === p,
          run: () => apply({ priority: p }),
        }));
      case "assignee":
        return [
          {
            key: NONE,
            label: "Unassigned",
            icon: <UserRoundXIcon aria-hidden="true" />,
            checked: s.assignee === null,
            run: () => apply({ assigneeId: null }),
          },
          ...orderedMembers(ctx).map((m) => ({
            key: m.userId,
            label: m.userId === ctx.selfId ? `${m.name} (you)` : m.name,
            icon: <UserAvatar image={m.image} name={m.name} size={18} />,
            checked: s.assignee === m.userId,
            run: () => apply({ assigneeId: m.userId }),
          })),
        ];
      case "due":
        return [
          ...duePresets().map((p) => ({
            key: p.key,
            label: p.label,
            icon: <CalendarIcon aria-hidden="true" />,
            hint: shortDate(p.date),
            checked: s.due === p.iso,
            run: () => apply({ dueAt: isoToDue(p.iso) }),
          })),
          {
            key: "pick",
            label: "Pick a date…",
            icon: <CalendarDaysIcon aria-hidden="true" />,
            hint:
              s.due !== MIXED && s.due
                ? formatDate(isoToDueLocal(s.due), { relativeDays: false })
                : undefined,
            stayOpen: true,
            run: () => setCalendar(true),
          },
          ...(s.anyDue
            ? [
                {
                  key: "clear",
                  label: "Remove due date",
                  icon: <CalendarXIcon aria-hidden="true" />,
                  run: () => apply({ dueAt: null }),
                },
              ]
            : []),
        ];
      case "labels":
        return ctx.labels.map((l) => {
          const n = s.labelCount(l.id);
          const all = n === ids.length;
          return {
            key: l.id,
            label: l.name,
            icon: <LabelSwatch color={l.color} />,
            checked: all,
            hint: n > 0 && !all ? `${n}/${ids.length}` : undefined,
            stayOpen: true,
            run: () => toggleLabel(ctx, ids, l.id, all),
          };
        });
    }
  })();

  const q = query.trim().toLowerCase();
  const filtered = q
    ? items.filter((i) => i.label.toLowerCase().includes(q))
    : items;

  const [one, many] = PLACEHOLDER[field];
  const placeholder =
    ids.length > 1 ? many.replace("{n}", String(ids.length)) : one;
  const selectedDue =
    s.due !== MIXED && s.due ? isoToDueLocal(s.due) : undefined;

  return (
    <CommandDialog
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={target !== null}
    >
      <CommandDialogPopup aria-label={placeholder}>
        {calendar ? (
          <div className="flex justify-center p-2">
            <Calendar
              autoFocus
              defaultMonth={selectedDue}
              mode="single"
              onSelect={(d: Date | undefined) => {
                if (!d) return;
                ctx.apply(ids, { dueAt: isoToDue(localIso(d)) });
                onClose();
              }}
              selected={selectedDue}
            />
          </div>
        ) : (
          <Command
            filteredItems={filtered}
            items={items}
            itemToStringValue={(item) => (item as Entry).label}
            mode="none"
            onValueChange={(v, details) => {
              // item picks would copy the label into the input
              if (details.reason !== "item-press") setQuery(v);
            }}
            value={query}
          >
            <CommandInput placeholder={placeholder} />
            <CommandPanel>
              <CommandEmpty>
                {field === "labels" && items.length === 0
                  ? "No labels yet."
                  : "No matches."}
              </CommandEmpty>
              <CommandList>
                {(item: Entry) => (
                  <CommandItem
                    className="[&_svg]:text-muted-foreground gap-2.5 [&_svg]:size-4 [&_svg]:shrink-0"
                    key={item.key}
                    onClick={() => {
                      item.run();
                      if (!item.stayOpen) onClose();
                    }}
                    value={item}
                  >
                    {item.icon}
                    <span className="min-w-0 flex-1 truncate">
                      {item.label}
                    </span>
                    {item.hint ? (
                      <span className="text-muted-foreground text-xs tabular-nums">
                        {item.hint}
                      </span>
                    ) : null}
                    {item.checked ? (
                      <CheckIcon aria-hidden="true" />
                    ) : (
                      <span aria-hidden="true" className="size-4 shrink-0" />
                    )}
                  </CommandItem>
                )}
              </CommandList>
            </CommandPanel>
          </Command>
        )}
      </CommandDialogPopup>
    </CommandDialog>
  );
}

function isoToDueLocal(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
}
