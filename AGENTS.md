# AGENTS.md

This file provides guidance to coding agents when working with code in this repository.

## Overview

Kanbi is a kanban app in a pnpm + Turborepo monorepo. Almost all work happens in **`apps/web`** — a Next.js 15 App Router app (T3-stack derived). `apps/focus` is an Expo companion app that talks to the web app's tRPC API via `kbf_` bearer device tokens; `packages/shared` exports only the QR pairing payload type (`PairPayload`) shared between them.

## Commands

Run from the repo root (pnpm 10, turbo):

```bash
pnpm dev:web          # dev server for web only (port 3333, turbopack)
pnpm build            # turbo build (all apps)
pnpm lint             # next lint (web)
pnpm typecheck        # tsc --noEmit
pnpm test             # vitest (web; *.test.ts beside the source)
pnpm format:write     # prettier (has tailwind class sorting plugin)

pnpm db:push          # push Drizzle schema to Postgres (dev workflow)
pnpm db:generate      # generate migration files
pnpm db:migrate       # run migrations (prod applies them on boot via src/instrumentation.ts)
pnpm db:studio        # Drizzle Studio
```

Inside `apps/web` you can also run `pnpm lint:fix`. Env vars are validated at startup by `src/env.js` (t3-env + Zod); `SKIP_ENV_VALIDATION=1` bypasses it (used in Docker builds). Empty-string env vars are treated as undefined.

## Web app architecture (`apps/web/src`)

Stack: Next.js 15 App Router, tRPC v11 + TanStack Query, Drizzle ORM on Postgres (`pg` pool), Better Auth, Tailwind v4 + coss ui (Base UI), dnd-kit, Zustand, Tiptap.

### Data flow

- **All API traffic goes through tRPC** — no server actions, no REST except the Better Auth catch-all (`/api/auth/[...all]`), the tRPC adapter (`/api/trpc/[trpc]`), the cron endpoints (`/api/cron/*`, guarded by `CRON_SECRET`), `/api/files/[id]` (auth-checked redirect to a presigned R2 URL; inline images in rich text point here), and the public video share routes `/v/[token]/{file,poster,og}` (token-checked; `file` redirects to a 6h presigned URL, images are streamed so link-preview bots get bytes).
- **R2 file lifecycle:** `attachment.remove`, `task.delete`, `project.delete`, `media.delete` and `media.deleteVersion` delete their R2 objects right away (best effort). Shared videos (`media/` prefix: video + poster + 1200x630 OG card per version, captured in the browser by `lib/video-frames.ts`) are kept until deleted; the sweep only drops `media/` objects with no `media_version` row. Everything else goes through the nightly sweep (`src/server/storage/`, 03:30 via `cron/scheduler.ts` or `/api/cron/storage-sweep`): doc images older than 24h that no page, revision, task description or comment mentions, plus `attachments/`/`docs/` objects with no row. Task attachments are never swept by reference (images dropped from a description/comment stay in the gallery). `STORAGE_SWEEP` = `off` | `dry-run` (default, logs counts only) | `on`. Don't delete doc images eagerly when a page changes: history and duplicates still point at them.
- Server components call `api.*` from `src/trpc/server.ts` (React `cache()` + `createCaller`, `server-only`); client components use `src/trpc/react.tsx`.
- `src/server/api/root.ts` composes ~15 domain routers from `src/server/api/routers/` (board, column, task, label, checklist, attachment, comment, share, activity, realtime, notification, device, focus, project, user).
- **Procedure types** in `src/server/api/trpc.ts` encode authorization: `protectedProcedure`, `projectProcedure` (membership via project ID), `boardProcedure` (membership via board ID), `publicBoardProcedure` (share token, no auth). Role checks inside handlers use `assertCanWrite` / `assertCanAdmin` from `src/server/api/permissions.ts`. Use the matching procedure type when adding endpoints.
- The tRPC context also accepts `Authorization: Bearer kbf_…` device tokens (SHA-256 hashed in DB) and synthesizes a session — this is how the Focus app authenticates.

### Database

- Schema lives entirely in `src/server/db/schema.ts`. App tables use `pgTableCreator` with a `kanbi_` prefix; Better Auth tables (`user`, `session`, `account`, `verification`) are unprefixed and owned by the adapter.
- IDs are nanoid text. **Ordering uses fractional positions**: columns/tasks have a `real` position column; insertion uses midpoints via `src/lib/position.ts` (`positionBetween`, `positionAtEnd`, `needsRebalance`) — never integer sequences.
- `src/server/db/index.ts` pins the `pg.Pool` on `globalThis` in dev to survive hot reload.

### Auth

Better Auth (`src/server/better-auth/`): `config.ts` (email/password + Google + GitHub OAuth, drizzle adapter, 5-min cookie cache), `server.ts` (`getSession()`, cache-wrapped), `client.ts` (browser client). The auth guard is `src/app/app/layout.tsx` — a server component that redirects to `/login` when there is no session.

### Realtime

- tRPC subscriptions over SSE: the client splits links in `src/trpc/react.tsx` (`httpSubscriptionLink` for subscriptions, `httpBatchStreamLink` otherwise).
- Server side is an in-process `EventEmitter` bus (`src/server/realtime/bus.ts`, pinned to `globalThis.__kanbiBus`) with `emitBoard`/`emitUser`. **Every mutating router must call `bus.emitBoard(boardId, { scope, ids })` after writing**, and `src/server/api/routers/realtime.ts` yields these to subscribed clients, which respond by invalidating TanStack Query caches (events never carry data).
- Note: the bus is single-instance only; multi-instance deploys would need Redis/LISTEN-NOTIFY (tracked in TODO.md).

### Routes

- `/` plus `/login`, `/signup`, etc. — marketing/auth surfaces.
- `/app/(dashboard)/` — project list, profile.
- `/app/p/[slug]/` — the board (the heart of the app; `?task=<number>` opens a task), `/app/p/[slug]/t/[number]/` — a task as a full page, `/app/p/[slug]/settings/`.
- `/b/[token]/` — public read-only shared board (no auth); `/invite/[token]/` — invite acceptance.
- Conventions: `_components/` holds route-private client components; `_lib/` holds server-only route helpers (e.g. `resolve-project.ts`). Pages/layouts are server components that prefetch via the server caller; interactivity lives in `"use client"` files under `_components/`.

### Board feature (`src/app/app/p/[slug]/_components/board/`)

- `board-view.tsx` orchestrates everything: dnd-kit DnD (sortable columns horizontally, tasks vertically; `closestCenter` for columns, `closestCorners` for tasks), filters, realtime subscription. Types in `board-types.ts` derive from `RouterOutputs["board"]["get"]`.
- The open task lives in `task-sheet-store.ts` (zustand), rendered by `task-sheet-host.tsx`. board-view must not subscribe to it: re-rendering board-view re-renders every column, which made opening a task lag. Don't read `useSearchParams`/`useParams` in board-view or cards for the same reason. Tasks open in the sheet or as a full page per the user's saved choice (`task-view-mode.ts`, localStorage). Build task links with `src/lib/task-link.ts`.
- **Mutations are optimistic**: `onMutate` cancels queries, snapshots, writes to the TanStack Query cache; `onError` rolls back; `onSettled` invalidates. Follow this pattern for new board mutations.
- Deletes are undoable (`use-undoable-board-delete.ts`): remove from cache immediately, defer the server mutation 6s, a coss toast (`toastManager`) with an Undo action restores the snapshot.
- Cross-component signals (create-task, AI import, command palette) go through the Zustand store `src/components/keybinds/shell-store.ts` (`useAppShell`).

### Docs feature (`src/app/app/p/[slug]/docs/`)

- Docs are project-scoped pages exposed beside the board at `/app/p/[slug]/docs/[documentId]`; they reuse project owner/editor/viewer permissions through `projectProcedure`.
- `src/server/api/routers/document.ts` owns the page tree, versioned saves, history/restore, search, and task backlinks. Page ordering uses the same fractional position helpers as board entities.
- Current content lives in `projectDocument`; immutable checkpoints live in `documentRevision`. Saves use an `expectedVersion` compare-and-swap so stale editors cannot overwrite newer work. Writers always edit in place; the client autosaves (debounced, flushed on blur/leave) with `coalesce: true`, which folds saves into the same editor's revision from the last 10 min so history stays one checkpoint per session. MCP/agent saves never coalesce.
- Ticket mentions inside page HTML are sanitized and normalized into `documentTaskLink`. The task sheet reads that join table to show linked Docs; clients must not write backlink rows directly.
- Page-to-page links (`[[` or slash "Link to page", `components/rich-text/page-mention.tsx`) are normalized the same way into `documentPageLink` on `update`/`restore` and power the "Linked from" list (`document.backlinks`).
- Per-page metadata outside versioning (so it never conflicts with autosave): `icon` (emoji, `document.setIcon`) and per-user favourites (`documentFavorite`, returned as `favoritedAt` on `list`). Doc images upload via `document.createUploadUrl`/`registerFile` into `documentFile` and are served by `/api/files/[id]`; the editor skips saves while uploads are in flight.
- Client page mutations (delete with 6s undo, duplicate, favourite, icon, move) live in `docs/_components/use-doc-actions.ts` and patch `document.list` optimistically. The sidebar supports drag-and-drop reorder/nest (`@dnd-kit`); the Move dialog stays as the keyboard path. `c` and the palette "New page" create a top-level page while docs are open (shell store `docCreateAvailable`).
- Presence (`src/server/documents/presence.ts`) is an in-memory heartbeat map polled every 15s. Single-instance only: move it to Redis/Postgres before running multiple web replicas.
- Shared server rich-text sanitization lives in `src/server/rich-text/`. Keep task/comment and document editor schemas compatible when adding nodes or marks.
- Docs intentionally do not share the board activity/digest stream or implement realtime coediting yet. Do not add either accidentally without defining document-specific invalidation and digest behavior.

### AI

`src/server/ai/model.ts` (server-only) builds a fallback chain — Groq (`gpt-oss-20b` → `gpt-oss-120b` → `qwen3.8-27b`; free limits are per model), then OpenRouter (`openrouter/free`) — for structured drafting, Ask Docs, and digests; only active when `GROQ_API_KEY` and/or `OPENROUTER_API_KEY` is set — treat the feature as optional.

### MCP server

`src/server/mcp/` exposes a Model Context Protocol server at `/api/mcp` (Streamable HTTP) so external agents (Claude Code, Codex, opencode, Grok) can capture approved tasks and work the user's own assigned tasks (`work.ts`: queue inferred from the repo name, start/finish via compare-and-swap `task.move`; `collaborate.ts`: comments, blockers, checklist, labels, presigned attachments, all limited to the user's assigned tasks, with agent comments marked by an html footer (`agent-note.ts`) instead of a schema column; `docs.ts`: docs list/get/search, plus create/update/move with markdown converted to editor HTML; `media.ts`: `share_video`/`confirm_video` upload a render and return its public `/v/` link). Auth is OAuth 2.1 via `@better-auth/oauth-provider`, registered alongside the `jwt()` plugin in `src/server/better-auth/config.ts`: agents self-register (RFC 7591 DCR), the user consents at `/consent`, and the route (`src/app/api/[transport]/route.ts`) verifies the resulting JWT against the JWKS. Tools wrap existing tRPC procedures through a JWT-to-session bridge (`caller.ts`), so ACLs, validation, and the realtime bus are all reused; per-tool checks gate the `kanbi:read` vs `kanbi:write` scopes. Agent-authored HTML is sanitized server-side (`sanitize.ts`). The `oauth_*` and `jwks` tables are unprefixed (owned by the Better Auth adapter); OAuth discovery docs live under `src/app/.well-known/`, served at both the root and the RFC-path-aware locations. **See `src/server/mcp/README.md`** for connecting agents, the tool/scope reference, and troubleshooting.

## Design language

**Read `DESIGN.md` before any UI work.** All UI is built from [coss ui](https://coss.com/ui) primitives (Base UI + Tailwind v4, docs map at https://coss.com/ui/llms.txt). `src/components/ui/` holds only coss files added via `pnpm dlx shadcn@latest add @coss/<name>`. Don't hand-edit them for one screen, and don't add custom primitives there. Use semantic tokens (`text-muted-foreground`, `bg-card`, `border`…), not raw colors. Use Base UI composition (`render`, not `asChild`). Use `toastManager`, not Sonner, and `Drawer`, not Sheet. Keep the app keyboard-first (shortcuts via `react-hotkeys-hook`, shown with `Kbd`).

Tailwind v4 is configured in `src/styles/globals.css` (coss neutral tokens, dark-only via `.dark` on `<html>`, no `tailwind.config.ts`). Shared domain components live in `src/components/<domain>/`.

## Other notes

- `next.config.js` uses `output: "standalone"` with `outputFileTracingRoot` at the monorepo root (Docker builds from the repo root with `apps/web/Dockerfile`).
- React/react-dom are pinned to 19.2.7 via pnpm overrides in the root package.json.
- `TODO.md` tracks known gaps and half-finished features (schema fields with no UI, etc.) — check it before assuming a feature is missing or before adding schema.
