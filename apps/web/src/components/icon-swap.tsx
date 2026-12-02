import type React from "react";

import { cn } from "@/lib/utils";

const BASE =
  "flex items-center justify-center [grid-area:1/1] transition-[opacity,scale,filter] duration-150 ease-out motion-reduce:transition-opacity";
// blur bridges the two glyphs so it reads as one morph, not two icons swapping
const HIDDEN = "scale-80 opacity-0 blur-[2px]";

/** crossfade two icons in place (copy -> check) */
export function IconSwap({
  active,
  from,
  to,
  className,
}: {
  active: boolean;
  from: React.ReactNode;
  to: React.ReactNode;
  className?: string;
}): React.ReactElement {
  return (
    <span
      className={cn("inline-grid shrink-0", className)}
      data-slot="icon-swap"
    >
      <span className={cn(BASE, active && HIDDEN)}>{from}</span>
      <span className={cn(BASE, !active && HIDDEN)}>{to}</span>
    </span>
  );
}
