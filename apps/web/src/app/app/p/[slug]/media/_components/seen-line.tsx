import { formatRelative } from "@kanbi/shared";

import type { RouterOutputs } from "@/trpc/react";

type Stats = RouterOutputs["media"]["list"][number]["stats"];

export function SeenLine({ stats }: { stats: Stats }) {
  return (
    <p className="text-muted-foreground truncate text-xs tabular-nums">
      {stats.opens === 0
        ? "No views yet"
        : [
            stats.opens === 1
              ? "1 view"
              : `${stats.opens.toLocaleString()} views`,
            stats.maxWatchedPct >= 100 && "watched to the end",
            stats.lastSeenAt && `seen ${formatRelative(stats.lastSeenAt)}`,
          ]
            .filter(Boolean)
            .join(" · ")}
    </p>
  );
}
