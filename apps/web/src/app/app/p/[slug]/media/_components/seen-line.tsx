import { formatRelative } from "@kanbi/shared";
import { EyeIcon, EyeOffIcon } from "lucide-react";

import type { RouterOutputs } from "@/trpc/react";

type Stats = RouterOutputs["media"]["list"][number]["stats"];

export function SeenLine({ stats }: { stats: Stats }) {
  if (stats.viewers === 0) {
    return (
      <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <EyeOffIcon aria-hidden="true" className="size-3.5" />
        Not opened yet
      </p>
    );
  }
  const watched =
    stats.maxWatchedPct >= 100
      ? "watched to the end"
      : stats.maxWatchedPct > 0
        ? `${stats.maxWatchedPct}% watched`
        : null;
  return (
    <p className="text-success-foreground flex items-center gap-1.5 text-xs">
      <EyeIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">
        {stats.viewers > 1
          ? `Opened by ${stats.viewers}${stats.opens > stats.viewers ? ` · ${stats.opens} opens` : ""}`
          : `Opened${stats.opens > 1 ? ` ${stats.opens} times` : ""}`}
        {watched && ` · ${watched}`}
        {stats.lastSeenAt && ` · ${formatRelative(stats.lastSeenAt)}`}
      </span>
    </p>
  );
}
