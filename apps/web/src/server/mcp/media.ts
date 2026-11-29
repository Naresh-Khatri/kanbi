import "server-only";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { mediaShareUrl, whatsappShareUrl } from "@/lib/media-format";
import { MAX_MEDIA_BYTES } from "@/lib/media-limits";

import type { McpAuthorization } from "./authorization";
import { createMcpCaller } from "./caller";
import { MCP_ORIGIN } from "./config";
import { McpUserError, ok, toFailure, userFacing } from "./result";
import { type Caller, writeHints } from "./task-ref";

const VIDEO_MIMES = ["video/mp4", "video/webm", "video/quicktime"] as const;

const projectIdInput = z
  .string()
  .min(1)
  .describe("From get_work_queue or list_projects.");

const curl = (mime: string, url: string, file: string) =>
  `curl -fsS -X PUT -H 'Content-Type: ${mime}' --data-binary @${file} '${url}'`;

/** Video share links (/v/<token>) for renders and walkthroughs; kanbi:write only. */
export function registerMediaTools(server: McpServer, auth: McpAuthorization) {
  async function run(
    fn: (caller: Caller) => Promise<CallToolResult>,
  ): Promise<CallToolResult> {
    try {
      return await fn(await createMcpCaller(auth));
    } catch (err) {
      return toFailure(err);
    }
  }

  server.registerTool(
    "share_video",
    {
      title: "Start a video share upload",
      description: `Step 1 of 2 to share a video (e.g. a Remotion render or walkthrough) with a client by link, outside any task. Returns upload urls; PUT the video with the exact Content-Type (curl included), optionally PUT a thumbnail JPEG (1200x630, under 300 KB, e.g. \`remotion still\`) so the link shows a preview in WhatsApp, then call confirm_video. Pass mediaId (from an earlier confirm_video) to replace the video behind an existing link with a new version. Only when the user asks to share a video. Max ${MAX_MEDIA_BYTES / 1024 / 1024} MB.`,
      inputSchema: {
        projectId: projectIdInput,
        filename: z.string().trim().min(1).max(160),
        mime: z.enum(VIDEO_MIMES),
        sizeBytes: z.number().int().positive().max(MAX_MEDIA_BYTES),
        thumbnail: z
          .boolean()
          .default(true)
          .describe("Also return an upload url for a preview image."),
      },
      outputSchema: {
        key: z.string(),
        uploadUrl: z.string().url(),
        curl: z.string(),
        thumbnailKey: z.string().nullable(),
        thumbnailUploadUrl: z.string().url().nullable(),
        thumbnailCurl: z.string().nullable(),
        expiresInSeconds: z.number().int(),
      },
      annotations: {
        ...writeHints,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    // sizeBytes is only checked up front; confirm_video reads the real size
    async ({ projectId, filename, mime, sizeBytes, thumbnail }) =>
      run(async (caller) => {
        const up = await caller.media
          .createUploadUrl({
            projectId,
            filename,
            mime,
            sizeBytes,
            withImages: thumbnail,
          })
          .catch((err: unknown) => {
            if (
              err instanceof Error &&
              /R2 is not configured/.test(err.message)
            ) {
              throw new McpUserError(
                "Video sharing is not configured on this Kanbi server.",
              );
            }
            return userFacing(err);
          });
        return ok({
          key: up.key,
          uploadUrl: up.uploadUrl,
          curl: curl(mime, up.uploadUrl, "<path-to-video>"),
          thumbnailKey: up.poster?.key ?? null,
          thumbnailUploadUrl: up.poster?.uploadUrl ?? null,
          thumbnailCurl: up.poster
            ? curl("image/jpeg", up.poster.uploadUrl, "<path-to-jpeg>")
            : null,
          expiresInSeconds: 30 * 60,
        });
      }),
  );

  server.registerTool(
    "confirm_video",
    {
      title: "Finish a video share",
      description:
        "Step 2 of 2: after the PUT(s) from share_video succeeded, save the video and get its share link. Anyone with the link can watch, no Kanbi account needed. Give the user the url (and whatsappUrl to send it on WhatsApp). Pass title for a new video, or mediaId to add a new version behind an existing link.",
      inputSchema: {
        projectId: projectIdInput,
        key: z.string().min(1).max(400).describe("key from share_video."),
        filename: z.string().trim().min(1).max(160),
        thumbnailKey: z
          .string()
          .min(1)
          .max(400)
          .optional()
          .describe("thumbnailKey from share_video, only if you PUT it."),
        title: z.string().trim().min(1).max(160).optional(),
        mediaId: z.string().min(1).optional(),
        durationSeconds: z.number().positive().max(86_400).optional(),
        width: z.number().int().positive().max(16_384).optional(),
        height: z.number().int().positive().max(16_384).optional(),
      },
      outputSchema: {
        mediaId: z.string(),
        version: z.number().int(),
        title: z.string(),
        url: z.string().url().nullable(),
        whatsappUrl: z.string().url().nullable(),
      },
      annotations: { ...writeHints, idempotentHint: false },
    },
    async (args) =>
      run(async (caller) => {
        const { projectId, mediaId } = args;
        if (!mediaId && !args.title) {
          throw new McpUserError("Pass a title for a new video, or a mediaId.");
        }
        const upload = {
          key: args.key,
          filename: args.filename,
          // one image doubles as player poster and link preview
          posterKey: args.thumbnailKey,
          ogKey: args.thumbnailKey,
          durationMs: args.durationSeconds
            ? Math.round(args.durationSeconds * 1000)
            : undefined,
          width: args.width,
          height: args.height,
        };
        let id: string;
        let version = 1;
        if (mediaId) {
          const v = await caller.media
            .addVersion({ projectId, mediaId, upload })
            .catch(userFacing);
          id = v.id;
          version = v.number;
        } else {
          const c = await caller.media
            .create({ projectId, title: args.title!, upload })
            .catch(userFacing);
          id = c.id;
        }
        const row = await caller.media
          .get({ projectId, mediaId: id })
          .catch(userFacing);
        const url = row.shareToken
          ? mediaShareUrl(MCP_ORIGIN, row.shareToken)
          : null;
        return ok({
          mediaId: id,
          version,
          title: row.title,
          url,
          whatsappUrl: url ? whatsappShareUrl(row.title, url) : null,
        });
      }),
  );
}
