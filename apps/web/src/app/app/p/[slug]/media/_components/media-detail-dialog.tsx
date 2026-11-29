"use client";

import { formatRelative } from "@kanbi/shared";
import {
  ChevronDownIcon,
  CopyIcon,
  GlobeIcon,
  Link2Icon,
  Link2OffIcon,
  LockIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import {
  Dialog,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { toastManager } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { api, type RouterOutputs } from "@/trpc/react";

import { IconAction } from "./icon-action";
import { copyShareLink } from "./share-actions";

export function MediaDetailDialog({
  projectId,
  mediaId,
  canWrite,
  onOpenChange,
}: {
  projectId: string;
  mediaId: string | null;
  canWrite: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={!!mediaId}>
      <DialogPopup className="sm:max-w-3xl">
        {mediaId && (
          <DetailBody
            canWrite={canWrite}
            mediaId={mediaId}
            projectId={projectId}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function DetailBody({
  projectId,
  mediaId,
  canWrite,
}: {
  projectId: string;
  mediaId: string;
  canWrite: boolean;
}) {
  const utils = api.useUtils();
  const query = api.media.get.useQuery({ projectId, mediaId });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const refresh = () =>
    Promise.all([
      utils.media.get.invalidate({ projectId, mediaId }),
      utils.media.list.invalidate({ projectId }),
    ]);
  const onError = (e: { message: string }) =>
    toastManager.add({ type: "error", title: e.message });
  const makeCurrent = api.media.setCurrentVersion.useMutation({
    onSuccess: () => {
      toastManager.add({
        type: "success",
        title: "Link now shows this version",
      });
      return refresh();
    },
    onError,
  });
  const setVisibility = api.media.setVisibility.useMutation({
    onSuccess: refresh,
    onError,
  });
  const deleteVersion = api.media.deleteVersion.useMutation({
    onSuccess: () => {
      setSelectedId(null);
      return refresh();
    },
    onError,
  });

  const data = query.data;
  if (!data) {
    return (
      <DialogPanel className="flex flex-col gap-3 pt-12">
        <Skeleton className="aspect-video w-full rounded-lg" />
        <Skeleton className="h-5 w-1/2" />
      </DialogPanel>
    );
  }
  const playing =
    data.versions.find((v) => v.id === selectedId) ??
    data.versions.find((v) => v.id === data.currentVersionId) ??
    data.versions[0];

  const multi = data.versions.length > 1;

  return (
    <DialogPanel className="flex flex-col gap-3 pt-14">
      {playing && (
        <video
          className="aspect-video w-full rounded-xl bg-black"
          controls
          key={playing.id}
          playsInline
          poster={playing.posterUrl ?? undefined}
          preload="metadata"
          src={playing.videoUrl}
        />
      )}

      <div className="flex items-start justify-between gap-3">
        <DialogTitle className="min-w-0 text-lg leading-snug font-semibold">
          {data.title}
        </DialogTitle>
        <div className="flex shrink-0 items-center gap-2">
          <VisibilityPicker
            canWrite={canWrite}
            loading={setVisibility.isPending}
            onChange={(visibility) =>
              setVisibility.mutate({ projectId, mediaId, visibility })
            }
            value={data.visibility}
          />
          {data.shareToken ? (
            <Button
              className="shrink-0 rounded-full"
              onClick={() =>
                void copyShareLink(data.shareToken!, data.visibility)
              }
              size="sm"
              variant="secondary"
            >
              <CopyIcon aria-hidden="true" />
              Copy link
            </Button>
          ) : (
            <Button
              className="shrink-0 rounded-full"
              disabled
              size="sm"
              variant="secondary"
            >
              <Link2OffIcon aria-hidden="true" />
              Link off
            </Button>
          )}
        </div>
      </div>

      <VisibilityNote visibility={data.visibility} />

      {playing && <Stats version={playing} />}

      {multi && (
        <ul aria-label="Versions" className="flex flex-col">
          {data.versions.map((v) => {
            const current = v.id === data.currentVersionId;
            return (
              <li
                className={cn(
                  "-mx-2 flex items-center gap-2 rounded-md px-2 py-1.5",
                  v.id === playing?.id && "bg-accent/50",
                )}
                key={v.id}
              >
                <button
                  className="flex min-w-0 flex-1 items-baseline gap-2 text-left text-sm"
                  onClick={() => setSelectedId(v.id)}
                  type="button"
                >
                  <span className="font-medium">Version {v.number}</span>
                  {current ? (
                    <Link2Icon
                      aria-label="On the link"
                      className="text-primary size-3.5 self-center"
                    />
                  ) : (
                    <span className="text-muted-foreground truncate text-xs">
                      {formatRelative(v.createdAt)}
                    </span>
                  )}
                </button>
                {canWrite && !current && (
                  <>
                    <IconAction
                      label="Put on link"
                      loading={
                        makeCurrent.isPending &&
                        makeCurrent.variables?.versionId === v.id
                      }
                      onClick={() =>
                        makeCurrent.mutate({
                          projectId,
                          mediaId,
                          versionId: v.id,
                        })
                      }
                      size="icon-xs"
                    >
                      <Link2Icon />
                    </IconAction>
                    <IconAction
                      label={`Delete version ${v.number}`}
                      loading={
                        deleteVersion.isPending &&
                        deleteVersion.variables?.versionId === v.id
                      }
                      onClick={() =>
                        deleteVersion.mutate({
                          projectId,
                          mediaId,
                          versionId: v.id,
                        })
                      }
                      size="icon-xs"
                    >
                      <Trash2Icon />
                    </IconAction>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </DialogPanel>
  );
}

type Visibility = RouterOutputs["media"]["get"]["visibility"];

const VISIBILITY = {
  public: { label: "Public", hint: "Anyone with the link", Icon: GlobeIcon },
  members: {
    label: "Board only",
    hint: "Signed-in board members",
    Icon: LockIcon,
  },
} as const;

function VisibilityPicker({
  value,
  canWrite,
  loading,
  onChange,
}: {
  value: Visibility;
  canWrite: boolean;
  loading: boolean;
  onChange: (v: Visibility) => void;
}) {
  // read-only viewers get VisibilityNote alone
  if (!canWrite) return null;
  const { label, Icon } = VISIBILITY[value];
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            className="rounded-full"
            loading={loading}
            size="sm"
            variant="secondary"
          />
        }
      >
        <Icon aria-hidden="true" />
        {label}
        <ChevronDownIcon aria-hidden="true" className="opacity-60" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          onValueChange={(v) => v !== value && onChange(v as Visibility)}
          value={value}
        >
          {(Object.keys(VISIBILITY) as Visibility[]).map((key) => {
            const o = VISIBILITY[key];
            return (
              <MenuRadioItem key={key} value={key}>
                <span className="flex flex-col">
                  <span className="flex items-center gap-1.5">
                    <o.Icon aria-hidden="true" className="size-3.5" />
                    {o.label}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {o.hint}
                  </span>
                </span>
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function VisibilityNote({ visibility }: { visibility: Visibility }) {
  const { hint, Icon } = VISIBILITY[visibility];
  return (
    <p className="text-muted-foreground -mt-1 flex items-center gap-1.5 text-sm">
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {hint} can watch
    </p>
  );
}

// youtube-style: views = total opens of this version
function Stats({
  version,
}: {
  version: RouterOutputs["media"]["get"]["versions"][number];
}) {
  const { opens, viewers, maxWatchedPct } = version.stats;
  const names = version.viewers.flatMap((v) => (v.name ? [v.name] : []));
  const detail = [
    viewers > 0 && `${viewers} ${viewers === 1 ? "person" : "people"}`,
    maxWatchedPct >= 100
      ? "watched to the end"
      : maxWatchedPct > 0
        ? `up to ${maxWatchedPct}% watched`
        : viewers > 0 && "not played yet",
    names.length > 0 && `seen by ${names.join(", ")}`,
  ].filter(Boolean);
  return (
    <div className="bg-muted/60 flex flex-col gap-0.5 rounded-xl px-3 py-2.5 text-sm">
      <p className="font-medium tabular-nums">
        {opens === 1 ? "1 view" : `${opens.toLocaleString()} views`}
        <span className="text-muted-foreground ms-2 font-normal">
          {formatRelative(version.createdAt)}
        </span>
      </p>
      {detail.length > 0 && (
        <p className="text-muted-foreground first-letter:uppercase">
          {detail.join(" · ")}
        </p>
      )}
    </div>
  );
}
