"use client";

import { formatRelative } from "@kanbi/shared";
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  MessageCircleIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { toastManager } from "@/components/ui/toast";
import { formatBytes, formatDuration } from "@/lib/media-format";
import { cn } from "@/lib/utils";
import { api } from "@/trpc/react";

import { SeenLine } from "./seen-line";
import { copyShareLink, openWhatsApp, shareUrlFor } from "./share-actions";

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

  return (
    <>
      <DialogHeader>
        <DialogTitle className="pe-8">{data.title}</DialogTitle>
      </DialogHeader>
      <DialogPanel className="flex flex-col gap-4">
        {playing && (
          <video
            className="aspect-video w-full rounded-lg bg-black"
            controls
            key={playing.id}
            playsInline
            poster={playing.posterUrl ?? undefined}
            preload="metadata"
            src={playing.videoUrl}
          />
        )}

        {data.shareToken ? (
          <div className="flex flex-wrap items-center gap-2">
            <code className="bg-muted text-muted-foreground min-w-0 flex-1 truncate rounded-md px-2.5 py-1.5 text-xs">
              {shareUrlFor(data.shareToken)}
            </code>
            <Button
              onClick={() => void copyShareLink(data.shareToken!)}
              size="sm"
              variant="outline"
            >
              <CopyIcon aria-hidden="true" />
              Copy
            </Button>
            <Button
              onClick={() => openWhatsApp(data.title, data.shareToken!)}
              size="sm"
              variant="outline"
            >
              <MessageCircleIcon aria-hidden="true" />
              WhatsApp
            </Button>
            <Button
              aria-label="Open share page"
              render={
                <a
                  href={`/v/${data.shareToken}`}
                  rel="noreferrer"
                  target="_blank"
                />
              }
              size="icon-sm"
              variant="ghost"
            >
              <ExternalLinkIcon />
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            The share link is off. Turn it on from the card menu to share this
            video.
          </p>
        )}

        <section aria-label="Versions" className="flex flex-col gap-1">
          <h4 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
            Versions
          </h4>
          <ul className="flex flex-col divide-y rounded-lg border">
            {data.versions.map((v) => {
              const current = v.id === data.currentVersionId;
              return (
                <li
                  className={cn(
                    "flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2",
                    v.id === playing?.id && "bg-accent/40",
                  )}
                  key={v.id}
                >
                  <button
                    className="flex min-w-0 flex-1 flex-col items-start text-left"
                    onClick={() => setSelectedId(v.id)}
                    type="button"
                  >
                    <span className="flex items-center gap-2 text-sm font-medium">
                      Version {v.number}
                      {current && (
                        <Badge variant="secondary">On the link</Badge>
                      )}
                    </span>
                    <span className="text-muted-foreground truncate text-xs">
                      {[
                        formatDuration(v.durationMs),
                        formatBytes(v.sizeBytes),
                        v.uploaderName,
                        formatRelative(v.createdAt),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <SeenLine stats={v.stats} />
                  </button>
                  {canWrite && !current && (
                    <div className="flex items-center gap-1">
                      <Button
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
                        size="xs"
                        variant="outline"
                      >
                        <CheckIcon aria-hidden="true" />
                        Put on link
                      </Button>
                      <Button
                        aria-label={`Delete version ${v.number}`}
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
                        variant="ghost"
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </DialogPanel>
    </>
  );
}
