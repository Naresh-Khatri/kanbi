import { VideoOffIcon } from "lucide-react";
import Link from "next/link";

import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

export function MediaUnavailable() {
  return (
    <AuthShell>
      <Empty className="max-w-md">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <VideoOffIcon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>This video isn&apos;t available</EmptyTitle>
          <EmptyDescription>
            The link was turned off or no longer exists. Ask whoever sent it for
            a fresh one.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button render={<Link href="/" />} size="lg">
            Go to Kanbi
          </Button>
        </EmptyContent>
      </Empty>
    </AuthShell>
  );
}
