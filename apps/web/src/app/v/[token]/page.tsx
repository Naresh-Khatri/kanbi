import type { Metadata } from "next";
import { cache } from "react";

import { MediaUnavailable } from "@/app/v/[token]/_components/media-unavailable";
import { PublicPlayer } from "@/app/v/[token]/_components/public-player";
import { formatDuration } from "@/lib/media-format";
import { api } from "@/trpc/server";

const loadMedia = cache((token: string) =>
  api.media.getPublic({ token }).catch(() => null),
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const data = await loadMedia(token);
  // capability urls -> keep out of search results
  const robots = { index: false, follow: false };
  if (!data || data.status !== "ok") {
    return { title: "Shared video · Kanbi", robots };
  }
  const v = data.version;
  const duration = formatDuration(v.durationMs);
  const description = [data.projectName, duration, "Tap to watch"]
    .filter(Boolean)
    .join(" · ");
  const image = v.hasPreview
    ? [
        {
          url: `/v/${token}/og?v=${v.number}`,
          width: 1200,
          height: 630,
          alt: data.title,
        },
      ]
    : undefined;
  return {
    title: data.title,
    description,
    robots,
    referrer: "no-referrer",
    openGraph: {
      type: "video.other",
      title: data.title,
      description,
      siteName: "Kanbi",
      url: `/v/${token}`,
      images: image,
      // discord / telegram / slack play this inline; whatsapp shows the card
      // next resolves images against metadataBase but not videos
      videos: [
        {
          url: new URL(
            `/v/${token}/file?v=${v.number}`,
            process.env.BETTER_AUTH_URL || "http://kanbi.localhost:3333",
          ).toString(),
          type: v.mime,
          width: v.width ?? undefined,
          height: v.height ?? undefined,
        },
      ],
    },
    twitter: {
      card: image ? "summary_large_image" : "summary",
      title: data.title,
      description,
      images: image?.map((i) => i.url),
    },
  };
}

export default async function SharedVideoPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const data = await loadMedia(token);
  if (!data || data.status !== "ok") {
    return (
      <MediaUnavailable
        reason={data?.status ?? "not_found"}
        returnUrl={`/v/${token}`}
      />
    );
  }
  return (
    <PublicPlayer
      projectName={data.projectName}
      title={data.title}
      token={token}
      visibility={data.visibility}
      version={data.version}
    />
  );
}
