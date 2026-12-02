"use client";

import { formatRelative } from "@kanbi/shared";
import { LockIcon, PlayIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Logo } from "@/components/brand/logo";
import { formatDuration, parseStartTime } from "@/lib/media-format";
import { cn } from "@/lib/utils";
import { getViewerKey } from "@/lib/viewer-key";
import { api } from "@/trpc/react";

const SPEEDS = [1, 1.5, 2] as const;

type Props = {
  token: string;
  title: string;
  projectName: string;
  visibility: "public" | "members";
  version: {
    number: number;
    durationMs: number | null;
    width: number | null;
    height: number | null;
    hasPoster: boolean;
    updatedAt: Date;
  };
};

export function PublicPlayer({
  token,
  title,
  projectName,
  visibility,
  version,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const viewerKey = useRef<string | null>(null);
  const reported = useRef(0);

  const recordView = api.media.recordView.useMutation();
  const reportProgress = api.media.reportProgress.useMutation();
  const counted = useRef(false);

  // client-side on purpose: whatsapp/slack preview bots never run js
  useEffect(() => {
    viewerKey.current = getViewerKey();
    recordView.mutate(
      { token, viewerKey: viewerKey.current },
      { onSuccess: (r) => (counted.current = r.counted) },
    );
    const t = parseStartTime(
      new URLSearchParams(window.location.search).get("t"),
    );
    const v = videoRef.current;
    if (t > 0 && v) {
      const seek = () => {
        v.currentTime = Math.min(t, Math.max(0, v.duration - 0.5));
      };
      if (v.readyState >= 1) seek();
      else v.addEventListener("loadedmetadata", seek, { once: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const sendProgress = (force: boolean) => {
    const v = videoRef.current;
    if (!v || !viewerKey.current || !counted.current || !v.duration) return;
    const pct = Math.min(100, Math.round((v.currentTime / v.duration) * 100));
    const done = v.ended || pct >= 98 ? 100 : pct;
    // every 10% while playing; exact value on pause/end
    if (done <= reported.current) return;
    if (!force && Math.floor(done / 10) <= Math.floor(reported.current / 10))
      return;
    reported.current = done;
    reportProgress.mutate({ token, viewerKey: viewerKey.current, pct: done });
  };

  const play = () => {
    const v = videoRef.current;
    if (!v) return;
    setStarted(true);
    void v.play().catch(() => undefined);
  };

  const changeSpeed = (s: number) => {
    setSpeed(s);
    if (videoRef.current) videoRef.current.playbackRate = s;
  };

  const aspect =
    version.width && version.height
      ? `${version.width} / ${version.height}`
      : "16 / 9";
  const duration = formatDuration(version.durationMs);

  return (
    <main className="bg-background flex min-h-dvh flex-col">
      <header className="flex items-center px-4 py-3 sm:px-6">
        <Link
          className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 rounded-md text-sm transition-colors"
          href="/"
        >
          <Logo className="size-5" />
          Kanbi
        </Link>
      </header>

      <div className="flex flex-1 flex-col items-center justify-center px-0 pb-10 sm:px-6">
        <div className="w-full max-w-5xl">
          <div
            className="sm:border-border/60 relative mx-auto max-h-[78dvh] w-full overflow-hidden bg-black sm:rounded-xl sm:border"
            style={{
              aspectRatio: aspect,
              maxWidth: `calc(78dvh * ${aspect.replace(" / ", "/")})`,
            }}
          >
            <video
              className="size-full"
              controls={started}
              onEnded={() => sendProgress(true)}
              onPause={() => sendProgress(true)}
              onPlay={() => setStarted(true)}
              onTimeUpdate={() => sendProgress(false)}
              playsInline
              poster={
                version.hasPoster
                  ? `/v/${token}/poster?v=${version.number}`
                  : undefined
              }
              preload="metadata"
              ref={videoRef}
              src={`/v/${token}/file?v=${version.number}`}
            />
            {!started && (
              <button
                aria-label={`Play ${title}`}
                className="group absolute inset-0 flex items-center justify-center bg-black/20 transition-colors hover:bg-black/10"
                onClick={play}
                type="button"
              >
                <span className="flex size-20 items-center justify-center rounded-full bg-white/95 text-black shadow-2xl transition-transform duration-150 ease-out group-hover:scale-105 group-active:scale-[0.97] motion-reduce:transition-none sm:size-24">
                  <PlayIcon className="ml-1 size-9 fill-current sm:size-10" />
                </span>
                {duration && (
                  <span className="absolute right-3 bottom-3 rounded-md bg-black/70 px-2 py-0.5 text-sm font-medium text-white tabular-nums">
                    {duration}
                  </span>
                )}
              </button>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-start justify-between gap-3 px-4 sm:px-0">
            <div className="min-w-0">
              <h1 className="text-lg font-semibold text-balance sm:text-xl">
                {title}
              </h1>
              {visibility === "members" && (
                // members may forward the link; tell them outsiders can't open it
                <p className="text-muted-foreground mt-1 flex items-center gap-1.5 text-sm">
                  <LockIcon aria-hidden="true" className="size-3.5" />
                  Board only. People outside {projectName} can&apos;t open this link
                </p>
              )}
              <p className="text-muted-foreground mt-0.5 text-sm">
                {projectName}
                {version.number > 1 && ` · Version ${version.number}`}
                {" · "}Updated {formatRelative(version.updatedAt)}
              </p>
            </div>
            <div
              aria-label="Playback speed"
              className="border-border/60 flex shrink-0 items-center rounded-lg border p-0.5"
              role="group"
            >
              {SPEEDS.map((s) => (
                <button
                  aria-pressed={speed === s}
                  className={cn(
                    "text-muted-foreground hover:text-foreground h-7 min-w-11 rounded-md px-2 text-xs font-medium tabular-nums transition-colors",
                    speed === s && "bg-accent text-foreground",
                  )}
                  key={s}
                  onClick={() => changeSpeed(s)}
                  type="button"
                >
                  {s}×
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
