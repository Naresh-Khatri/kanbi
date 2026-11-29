import { LockIcon, VideoOffIcon } from "lucide-react";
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
import { withReturnUrl } from "@/lib/return-url";

const COPY = {
  not_found: {
    title: "This video isn't available",
    body: "The link was turned off or no longer exists. Ask whoever sent it for a fresh one.",
  },
  sign_in: {
    title: "Sign in to watch",
    body: "This video is only for people on the board. Sign in with your Kanbi account to watch it.",
  },
  forbidden: {
    title: "This video is private",
    body: "Only people on the board can watch it. Ask whoever sent it to add you, or to make it public.",
  },
};

export function MediaUnavailable({
  reason,
  returnUrl,
}: {
  reason: keyof typeof COPY;
  returnUrl: string;
}) {
  const copy = COPY[reason];
  const Icon = reason === "not_found" ? VideoOffIcon : LockIcon;
  return (
    <AuthShell>
      <Empty className="max-w-md">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Icon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{copy.title}</EmptyTitle>
          <EmptyDescription>{copy.body}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          {reason === "sign_in" ? (
            <Button
              render={<Link href={withReturnUrl("/login", returnUrl)} />}
              size="lg"
            >
              Sign in
            </Button>
          ) : (
            <Button render={<Link href="/" />} size="lg">
              Go to Kanbi
            </Button>
          )}
        </EmptyContent>
      </Empty>
    </AuthShell>
  );
}
