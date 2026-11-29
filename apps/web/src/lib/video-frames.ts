import { formatDuration } from "@/lib/media-format";

export type VideoFrames = {
  durationMs: number | null;
  width: number | null;
  height: number | null;
  poster: Blob | null;
  og: Blob | null;
};

const OG_W = 1200;
const OG_H = 630;
// whatsapp drops og:image previews much over ~300 KB
const OG_MAX_BYTES = 290 * 1024;

const EMPTY: VideoFrames = {
  durationMs: null,
  width: null,
  height: null,
  poster: null,
  og: null,
};

function once(el: HTMLVideoElement, event: string, ms: number) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${event} timeout`)), ms);
    el.addEventListener(
      event,
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
    el.addEventListener(
      "error",
      () => {
        clearTimeout(timer);
        reject(new Error("video error"));
      },
      { once: true },
    );
  });
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));

/** Metadata + a poster and a 1200x630 link-preview card, all made in the browser. Never throws. */
export async function grabVideoFrames(file: File): Promise<VideoFrames> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await once(video, "loadeddata", 8000);
    const meta = {
      durationMs: Number.isFinite(video.duration)
        ? Math.round(video.duration * 1000)
        : null,
      width: video.videoWidth || null,
      height: video.videoHeight || null,
    };
    if (!meta.width || !meta.height) return { ...EMPTY, ...meta };
    // past remotion's usual fade-in, but early enough for short clips
    const at = Math.min(1.5, (video.duration || 0) / 3);
    if (at > 0.05) {
      const seeked = once(video, "seeked", 8000);
      video.currentTime = at;
      await seeked;
    }
    const [poster, og] = await Promise.all([
      drawPoster(video, meta.width, meta.height),
      drawOg(video, meta.width, meta.height, formatDuration(meta.durationMs)),
    ]);
    return { ...meta, poster, og };
  } catch {
    return {
      ...EMPTY,
      durationMs:
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.round(video.duration * 1000)
          : null,
      width: video.videoWidth || null,
      height: video.videoHeight || null,
    };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

function drawPoster(video: HTMLVideoElement, w: number, h: number) {
  const scale = Math.min(1, 1280 / w);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
  return toJpeg(canvas, 0.82);
}

async function drawOg(
  video: HTMLVideoElement,
  w: number,
  h: number,
  duration: string | null,
) {
  const canvas = document.createElement("canvas");
  canvas.width = OG_W;
  canvas.height = OG_H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, OG_W, OG_H);

  // portrait renders -> blurred fill behind a contained frame instead of a hard crop
  const cover = Math.max(OG_W / w, OG_H / h);
  if (h > w) {
    ctx.filter = "blur(28px) brightness(0.6)";
    ctx.drawImage(
      video,
      (OG_W - w * cover) / 2,
      (OG_H - h * cover) / 2,
      w * cover,
      h * cover,
    );
    ctx.filter = "none";
    const contain = Math.min(OG_W / w, OG_H / h);
    ctx.drawImage(
      video,
      (OG_W - w * contain) / 2,
      (OG_H - h * contain) / 2,
      w * contain,
      h * contain,
    );
  } else {
    ctx.drawImage(
      video,
      (OG_W - w * cover) / 2,
      (OG_H - h * cover) / 2,
      w * cover,
      h * cover,
    );
  }

  const shade = ctx.createLinearGradient(0, OG_H * 0.55, 0, OG_H);
  shade.addColorStop(0, "rgba(0,0,0,0)");
  shade.addColorStop(1, "rgba(0,0,0,0.45)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, OG_W, OG_H);

  const cx = OG_W / 2;
  const cy = OG_H / 2;
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = 40;
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.beginPath();
  ctx.arc(cx, cy, 72, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#0a0a0a";
  ctx.beginPath();
  ctx.moveTo(cx - 20, cy - 32);
  ctx.lineTo(cx + 34, cy);
  ctx.lineTo(cx - 20, cy + 32);
  ctx.closePath();
  ctx.fill();

  if (duration) {
    ctx.font = "600 30px system-ui, -apple-system, sans-serif";
    const tw = ctx.measureText(duration).width;
    const pw = tw + 32;
    const ph = 48;
    const px = OG_W - pw - 32;
    const py = OG_H - ph - 32;
    ctx.fillStyle = "rgba(0,0,0,0.72)";
    ctx.beginPath();
    ctx.roundRect(px, py, pw, ph, 10);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "middle";
    ctx.fillText(duration, px + 16, py + ph / 2 + 1);
  }

  for (const q of [0.82, 0.7, 0.58, 0.45]) {
    const blob = await toJpeg(canvas, q);
    if (!blob || blob.size <= OG_MAX_BYTES) return blob;
  }
  return null;
}
