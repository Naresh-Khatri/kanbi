"use client";

import { formatRelative } from "@kanbi/shared";
import {
  CopyIcon,
  EllipsisIcon,
  FilmIcon,
  GlobeIcon,
  Link2Icon,
  Link2OffIcon,
  LockIcon,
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
import { IconAction } from "./icon-action";
import { copyShareLink } from "./share-actions";

export type MediaItem = RouterOutputs["media"]["list"][number];

export type MediaCardAction =
  | "open"
  | "rename"
  | "newVersion"
  | "disableLink"
  | "enableLink"
  | "resetLink"
  | "makePublic"
  | "makeMembersOnly"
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
            className="size-full object-cover transition-transform duration-200 ease-out motion-safe:group-hover:scale-[1.02]"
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
        {item.visibility === "members" && (
          <span className="absolute top-2 left-2 flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white">
            <LockIcon aria-hidden="true" className="size-3" />
            Board only
          </span>
        )}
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
                {item.visibility === "public" ? (
                  <MenuItem onClick={() => onAction("makeMembersOnly", item)}>
                    <LockIcon />
                    Make board only
                  </MenuItem>
                ) : (
                  <MenuItem onClick={() => onAction("makePublic", item)}>
                    <GlobeIcon />
                    Make public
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
          <div className="mt-auto flex items-center justify-between gap-2">
            <SeenLine stats={item.stats} />
            <IconAction
              label={
                item.visibility === "members"
                  ? "Copy board-only link"
                  : "Copy link"
              }
              onClick={() => void copyShareLink(token, item.visibility)}
            >
              <CopyIcon />
            </IconAction>
          </div>
        ) : (
          <Badge className="self-start" variant="outline">
            <Link2OffIcon aria-hidden="true" />
            Link off
          </Badge>
        )}
      </div>
    </article>
  );
}
