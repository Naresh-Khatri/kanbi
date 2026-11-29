"use client";

import { FilmIcon, UploadIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { toastManager } from "@/components/ui/toast";
import { nanoid } from "@/lib/ids";
import { cn } from "@/lib/utils";
import { api } from "@/trpc/react";

import { MediaCard, type MediaCardAction, type MediaItem } from "./media-card";
import { MediaDetailDialog } from "./media-detail-dialog";
import { copyShareLink } from "./share-actions";
import {
  rejectReason,
  titleFromFilename,
  useMediaUpload,
} from "./use-media-upload";

type QueuedUpload = {
  id: string;
  label: string;
  progress: number;
  error?: string;
};

export function MediaWorkspace({
  projectId,
  canWrite,
}: {
  projectId: string;
  canWrite: boolean;
}) {
  const utils = api.useUtils();
  const list = api.media.list.useQuery({ projectId });
  const upload = useMediaUpload(projectId);
  const [queue, setQueue] = useState<QueuedUpload[]>([]);
  const [dragging, setDragging] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<MediaItem | null>(null);
  const [confirm, setConfirm] = useState<{
    kind: "delete" | "resetLink";
    item: MediaItem;
  } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<MediaItem | null>(null);

  const refresh = () => utils.media.list.invalidate({ projectId });
  const onError = (e: { message: string }) =>
    toastManager.add({ type: "error", title: e.message });
  const setLink = api.media.setLink.useMutation({ onError });
  const remove = api.media.delete.useMutation({ onError });
  const setVisibility = api.media.setVisibility.useMutation({
    onError,
    onSuccess: refresh,
  });

  const patch = (id: string, next: Partial<QueuedUpload>) =>
    setQueue((q) => q.map((u) => (u.id === id ? { ...u, ...next } : u)));

  const startUploads = (files: File[], target: MediaItem | null) => {
    for (const file of target ? files.slice(0, 1) : files) {
      const reason = rejectReason(file);
      if (reason) {
        toastManager.add({
          type: "error",
          title: file.name,
          description: reason,
        });
        continue;
      }
      const id = nanoid();
      setQueue((q) => [
        ...q,
        {
          id,
          label: target
            ? `New version of ${target.title}`
            : titleFromFilename(file.name),
          progress: 0,
        },
      ]);
      upload(file, {
        mediaId: target?.id,
        onProgress: (f) => patch(id, { progress: f }),
      })
        .then(async (res) => {
          setQueue((q) => q.filter((u) => u.id !== id));
          await refresh();
          if ("shareToken" in res && res.shareToken) {
            toastManager.add({
              type: "success",
              title: "Video ready to share",
              actionProps: {
                children: "Copy link",
                onClick: () => void copyShareLink(res.shareToken!),
              },
            });
          } else if ("number" in res) {
            toastManager.add({
              type: "success",
              title: `Version ${res.number} is now on the link`,
            });
          }
        })
        .catch((e: Error) => patch(id, { error: e.message }));
    }
  };

  const pickFiles = (target: MediaItem | null) => {
    versionTarget.current = target;
    fileInput.current?.click();
  };

  const onAction = (action: MediaCardAction, item: MediaItem): void => {
    switch (action) {
      case "open":
        return setOpenId(item.id);
      case "rename":
        return setRenaming(item);
      case "newVersion":
        return pickFiles(item);
      case "delete":
      case "resetLink":
        return setConfirm({ kind: action, item });
      case "makePublic":
      case "makeMembersOnly":
        return setVisibility.mutate(
          {
            projectId,
            mediaId: item.id,
            visibility: action === "makePublic" ? "public" : "members",
          },
          {
            onSuccess: () =>
              toastManager.add({
                type: "success",
                title:
                  action === "makePublic"
                    ? "Anyone with the link can watch"
                    : "Only board members can watch",
                actionProps: {
                  children: "Undo",
                  onClick: () =>
                    onAction(
                      action === "makePublic"
                        ? "makeMembersOnly"
                        : "makePublic",
                      item,
                    ),
                },
              }),
          },
        );
      case "enableLink":
      case "disableLink":
        return setLink.mutate(
          {
            projectId,
            mediaId: item.id,
            action: action === "enableLink" ? "enable" : "disable",
          },
          {
            onSuccess: () => {
              toastManager.add({
                type: "success",
                title:
                  action === "enableLink"
                    ? "Link turned on"
                    : "Link turned off",
              });
              return refresh();
            },
          },
        );
    }
  };

  const runConfirm = () => {
    if (!confirm) return;
    const { kind, item } = confirm;
    const done = () => {
      setConfirm(null);
      return refresh();
    };
    if (kind === "delete") {
      remove.mutate({ projectId, mediaId: item.id }, { onSuccess: done });
    } else {
      setLink.mutate(
        { projectId, mediaId: item.id, action: "reset" },
        {
          onSuccess: async (r) => {
            await done();
            if (r.shareToken) void copyShareLink(r.shareToken, item.visibility);
          },
        },
      );
    }
  };

  const items = list.data ?? [];
  const dropProps = canWrite
    ? {
        onDragOver: (e: React.DragEvent) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        },
        onDragLeave: (e: React.DragEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDragging(false);
          }
        },
        onDrop: (e: React.DragEvent) => {
          e.preventDefault();
          setDragging(false);
          startUploads(Array.from(e.dataTransfer.files), null);
        },
      }
    : {};

  return (
    <div
      className={cn(
        "relative flex min-h-0 flex-1 flex-col overflow-y-auto",
        dragging &&
          "after:border-primary after:bg-primary/5 after:pointer-events-none after:absolute after:inset-3 after:rounded-2xl after:border-2 after:border-dashed",
      )}
      {...dropProps}
    >
      <input
        accept="video/mp4,video/webm,video/quicktime,.mp4,.m4v,.webm,.mov"
        className="hidden"
        multiple
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          startUploads(files, versionTarget.current);
          versionTarget.current = null;
        }}
        ref={fileInput}
        type="file"
      />

      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold">Media</h1>
            <p className="text-muted-foreground text-sm">
              Share videos with a link that plays in one tap. No account needed.
            </p>
          </div>
          {canWrite && (
            <Button onClick={() => pickFiles(null)}>
              <UploadIcon aria-hidden="true" />
              Upload video
            </Button>
          )}
        </header>

        {queue.length > 0 && (
          <ul className="flex flex-col gap-2">
            {queue.map((u) => (
              <li
                className="bg-card flex items-center gap-3 rounded-lg border px-3 py-2"
                key={u.id}
              >
                <FilmIcon
                  aria-hidden="true"
                  className="text-muted-foreground size-4 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{u.label}</p>
                  {u.error ? (
                    <p className="text-destructive-foreground text-xs">
                      {u.error}
                    </p>
                  ) : (
                    <Progress
                      className="mt-1"
                      value={Math.round(u.progress * 100)}
                    >
                      <ProgressTrack>
                        <ProgressIndicator />
                      </ProgressTrack>
                    </Progress>
                  )}
                </div>
                <span className="text-muted-foreground w-10 text-right text-xs tabular-nums">
                  {u.error ? "" : `${Math.round(u.progress * 100)}%`}
                </span>
                {u.error && (
                  <Button
                    aria-label="Dismiss"
                    onClick={() =>
                      setQueue((q) => q.filter((x) => x.id !== u.id))
                    }
                    size="icon-xs"
                    variant="ghost"
                  >
                    <XIcon />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        {list.isPending ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton className="aspect-[4/3] rounded-xl" key={i} />
            ))}
          </div>
        ) : items.length === 0 && queue.length === 0 ? (
          <Empty className="rounded-2xl border border-dashed py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FilmIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No videos yet</EmptyTitle>
              <EmptyDescription>
                {canWrite
                  ? "Drop a walkthrough or render here. You'll get a link that previews nicely on WhatsApp and plays in one tap."
                  : "Videos shared in this project will show up here."}
              </EmptyDescription>
            </EmptyHeader>
            {canWrite && (
              <EmptyContent>
                <Button onClick={() => pickFiles(null)}>
                  <UploadIcon aria-hidden="true" />
                  Upload video
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => (
              <MediaCard
                canWrite={canWrite}
                item={item}
                key={item.id}
                onAction={onAction}
              />
            ))}
          </div>
        )}
      </div>

      <MediaDetailDialog
        canWrite={canWrite}
        mediaId={openId}
        onOpenChange={(o) => !o && setOpenId(null)}
        projectId={projectId}
      />

      <RenameDialog
        item={renaming}
        onClose={() => setRenaming(null)}
        onSaved={refresh}
        projectId={projectId}
      />

      <AlertDialog
        onOpenChange={(o) => !o && setConfirm(null)}
        open={!!confirm}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === "delete"
                ? "Delete this video?"
                : "Reset the link?"}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-pretty">
              {confirm?.kind === "delete"
                ? `"${confirm.item.title}" and all its versions will be removed, and anyone with the link will lose access.`
                : "The current link stops working. A new one is copied for you to send again."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              Cancel
            </AlertDialogClose>
            <Button
              loading={remove.isPending || setLink.isPending}
              onClick={runConfirm}
              variant={confirm?.kind === "delete" ? "destructive" : "default"}
            >
              {confirm?.kind === "delete" ? "Delete video" : "Reset link"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

function RenameDialog({
  projectId,
  item,
  onClose,
  onSaved,
}: {
  projectId: string;
  item: MediaItem | null;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const rename = api.media.rename.useMutation({
    onSuccess: async () => {
      await onSaved();
      onClose();
    },
    onError: (e) => toastManager.add({ type: "error", title: e.message }),
  });
  return (
    <Dialog onOpenChange={(o) => !o && onClose()} open={!!item}>
      <DialogPopup>
        {item && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const title = String(
                new FormData(e.currentTarget).get("title") ?? "",
              ).trim();
              if (title) rename.mutate({ projectId, mediaId: item.id, title });
            }}
          >
            <DialogHeader>
              <DialogTitle>Rename video</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <Input
                aria-label="Title"
                autoFocus
                defaultValue={item.title}
                maxLength={160}
                name="title"
              />
            </DialogPanel>
            <DialogFooter>
              <Button loading={rename.isPending} type="submit">
                Save
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogPopup>
    </Dialog>
  );
}
