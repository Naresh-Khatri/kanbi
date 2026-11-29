CREATE TABLE "kanbi_media" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"title" text NOT NULL,
	"share_token" text,
	"current_version_id" text,
	"created_by_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone,
	CONSTRAINT "kanbi_media_share_token_unique" UNIQUE("share_token")
);
--> statement-breakpoint
CREATE TABLE "kanbi_media_version" (
	"id" text PRIMARY KEY NOT NULL,
	"media_id" text NOT NULL,
	"number" integer NOT NULL,
	"key" text NOT NULL,
	"filename" text NOT NULL,
	"mime" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"poster_key" text,
	"og_key" text,
	"duration_ms" integer,
	"width" integer,
	"height" integer,
	"uploader_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kanbi_media_view" (
	"id" text PRIMARY KEY NOT NULL,
	"media_id" text NOT NULL,
	"version_id" text NOT NULL,
	"viewer_key" text NOT NULL,
	"opens" integer DEFAULT 1 NOT NULL,
	"watched_pct" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "kanbi_media" ADD CONSTRAINT "kanbi_media_project_id_kanbi_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."kanbi_project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kanbi_media" ADD CONSTRAINT "kanbi_media_current_version_id_kanbi_media_version_id_fk" FOREIGN KEY ("current_version_id") REFERENCES "public"."kanbi_media_version"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kanbi_media" ADD CONSTRAINT "kanbi_media_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kanbi_media_version" ADD CONSTRAINT "kanbi_media_version_media_id_kanbi_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."kanbi_media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kanbi_media_version" ADD CONSTRAINT "kanbi_media_version_uploader_id_user_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kanbi_media_view" ADD CONSTRAINT "kanbi_media_view_media_id_kanbi_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."kanbi_media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kanbi_media_view" ADD CONSTRAINT "kanbi_media_view_version_id_kanbi_media_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."kanbi_media_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_project_idx" ON "kanbi_media" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "media_version_number_uq" ON "kanbi_media_version" USING btree ("media_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "media_version_key_uq" ON "kanbi_media_version" USING btree ("key");--> statement-breakpoint
CREATE UNIQUE INDEX "media_view_viewer_uq" ON "kanbi_media_view" USING btree ("version_id","viewer_key");--> statement-breakpoint
CREATE INDEX "media_view_media_idx" ON "kanbi_media_view" USING btree ("media_id");