"use client";

import { CardPanel } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toastManager } from "@/components/ui/toast";
import { UserAvatar } from "@/components/user-avatar";
import { api } from "@/trpc/react";
import { Section } from "./section";

const NONE = "none";

export function TaskDefaultsSection({
  projectId,
  slug,
  canWrite,
}: {
  projectId: string;
  slug: string;
  canWrite: boolean;
}) {
  const utils = api.useUtils();
  const project = api.project.bySlug.useQuery({ slug }).data;
  const members = api.project.members.useQuery({ projectId }).data;
  const update = api.project.update.useMutation({
    onSuccess: () =>
      Promise.all([
        utils.project.bySlug.invalidate({ slug }),
        utils.board.get.invalidate(),
      ]),
    onError: (err) => toastManager.add({ type: "error", title: err.message }),
  });
  if (!project || !members) return null;

  const pending =
    update.isPending && update.variables.defaultAssigneeId !== undefined
      ? update.variables.defaultAssigneeId
      : project.defaultAssigneeId;
  const value =
    pending && members.some((m) => m.userId === pending) ? pending : NONE;
  const current = members.find((m) => m.userId === value);

  return (
    <Section
      description="Applies to tasks created on the board, from AI drafts and by agents."
      id="task-defaults"
      title="Task defaults"
    >
      <CardPanel>
        <Field disabled={!canWrite} name="defaultAssignee">
          <FieldLabel>Default assignee</FieldLabel>
          <Select
            disabled={!canWrite || update.isPending}
            onValueChange={(next) => {
              if (!next) return;
              update.mutate({
                projectId,
                defaultAssigneeId: next === NONE ? null : next,
              });
            }}
            value={value}
          >
            <SelectTrigger className="max-w-64">
              <SelectValue>
                {current ? (
                  <span className="flex items-center gap-2">
                    <UserAvatar
                      image={current.image}
                      name={current.name}
                      size={18}
                    />
                    {current.name}
                  </span>
                ) : (
                  "Unassigned"
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={NONE}>Unassigned</SelectItem>
              {members.map((m) => (
                <SelectItem key={m.userId} value={m.userId}>
                  <span className="flex items-center gap-2">
                    <UserAvatar image={m.image} name={m.name} size={18} />
                    {m.name}
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <FieldDescription>
            {canWrite
              ? "Can still be changed on each task."
              : "Only members who can edit can change this."}
          </FieldDescription>
        </Field>
      </CardPanel>
    </Section>
  );
}
