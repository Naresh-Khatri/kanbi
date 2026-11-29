"use client";

import { formatRelative } from "@kanbi/shared";
import {
  CopyIcon,
  EllipsisIcon,
  FilmIcon,
  Link2Icon,
  Link2OffIcon,
  MessageCircleIcon,
  PencilIcon,
  PlayIcon,
  RefreshCwIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { formatDuration } from "@/lib/media-format";
import type { RouterOutputs } from "@/trpc/react";

import { SeenLine } from "./seen-line";
import { copyShareLink, openWhatsApp } from "./share-actions";

export type MediaItem = RouterOutputs["media"]["list"][number];

export type MediaCardAction =
  | "open"
  | "rename"
  | "newVersion"
  | "disableLink"
  | "enableLink"
  | "resetLink"
  | "delete";

export function MediaCard({
  item,
  canWrite,
  onAction,
}: {
  item: MediaItem;
  canWrite: boolean;
  onAction: (action: MediaCardAction, item: MediaItem) => void;
}) {
  const duration = formatDuration(item.version.durationMs);
  const token = item.shareToken;

  return (
    <article className="group bg-card flex flex-col overflow-hidden rounded-xl border">
      <button
        aria-label={`Open ${item.title}`}
        className="bg-muted focus-visible:ring-ring relative aspect-video w-full overflow-hidden outline-none focus-visible:ring-2"
        onClick={() => onAction("open", item)}
        type="button"
      >
        {item.posterUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- presigned r2 url
          <img
            alt=""
            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            src={item.posterUrl}
          />
        ) : (
          <span className="text-muted-foreground flex size-full items-center justify-center">
            <FilmIcon aria-hidden="true" className="size-8" />
          </span>
        )}
        <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100">
          <span className="flex size-12 items-center justify-center rounded-full bg-white/90 text-black shadow-lg">
            <PlayIcon
              aria-hidden="true"
              className="ml-0.5 size-5 fill-current"
            />
          </span>
        </span>
        {duration && (
          <span className="absolute right-2 bottom-2 rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white tabular-nums">
            {duration}
          </span>
        )}
      </button>

      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-medium" title={item.title}>
              {item.title}
            </h3>
            <p className="text-muted-foreground text-xs">
              {item.version.number > 1 && `v${item.version.number} · `}
              {formatRelative(item.version.createdAt)}
            </p>
          </div>
          {canWrite && (
            <Menu>
              <MenuTrigger
                aria-label="Video actions"
                render={<Button size="icon-sm" variant="ghost" />}
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => onAction("newVersion", item)}>
                  <UploadIcon />
                  Upload new version
                </MenuItem>
                <MenuItem onClick={() => onAction("rename", item)}>
                  <PencilIcon />
                  Rename
                </MenuItem>
                <MenuSeparator />
                {token ? (
                  <>
                    <MenuItem onClick={() => onAction("resetLink", item)}>
                      <RefreshCwIcon />
                      Reset link
                    </MenuItem>
                    <MenuItem onClick={() => onAction("disableLink", item)}>
                      <Link2OffIcon />
                      Turn link off
                    </MenuItem>
                  </>
                ) : (
                  <MenuItem onClick={() => onAction("enableLink", item)}>
                    <Link2Icon />
                    Turn link on
                  </MenuItem>
                )}
                <MenuSeparator />
                <MenuItem
                  onClick={() => onAction("delete", item)}
                  variant="destructive"
                >
                  <Trash2Icon />
                  Delete
                </MenuItem>
              </MenuPopup>
            </Menu>
          )}
        </div>

        {token ? (
          <SeenLine stats={item.stats} />
        ) : (
          <Badge className="self-start" variant="outline">
            <Link2OffIcon aria-hidden="true" />
            Link off
          </Badge>
        )}

        {token && (
          <div className="mt-auto flex gap-2 pt-1">
            <Button
              className="flex-1"
              onClick={() => void copyShareLink(token)}
              size="sm"
              variant="outline"
            >
              <CopyIcon aria-hidden="true" />
              Copy link
            </Button>
            <Button
              className="flex-1"
              onClick={() => openWhatsApp(item.title, token)}
              size="sm"
              variant="outline"
            >
              <MessageCircleIcon aria-hidden="true" />
              WhatsApp
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}
