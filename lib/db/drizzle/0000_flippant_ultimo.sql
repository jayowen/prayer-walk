CREATE TABLE "campuses" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"campus_id" text,
	"email" text,
	"phone_number" text,
	"zip_code" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "covered_cells" (
	"id" serial PRIMARY KEY NOT NULL,
	"h3_index" text NOT NULL,
	"campus_id" text DEFAULT 'unassigned' NOT NULL,
	"walk_count" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "walk_cells" (
	"id" serial PRIMARY KEY NOT NULL,
	"walk_id" text NOT NULL,
	"user_id" text NOT NULL,
	"h3_index" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "walks" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"client_walk_id" text NOT NULL,
	"campus_id" text,
	"route_json" text NOT NULL,
	"distance_miles" double precision NOT NULL,
	"party_size" integer DEFAULT 1 NOT NULL,
	"neighborhood" text,
	"reflection" text,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"campus_id" text,
	"zone_h3_cells" jsonb NOT NULL,
	"goal_pct" double precision DEFAULT 100 NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "walk_cells" ADD CONSTRAINT "walk_cells_walk_id_walks_id_fk" FOREIGN KEY ("walk_id") REFERENCES "public"."walks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "walks" ADD CONSTRAINT "walks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "covered_cells_h3_campus_uq" ON "covered_cells" USING btree ("h3_index","campus_id");--> statement-breakpoint
CREATE INDEX "covered_cells_campus_idx" ON "covered_cells" USING btree ("campus_id");--> statement-breakpoint
CREATE INDEX "walk_cells_walk_idx" ON "walk_cells" USING btree ("walk_id");--> statement-breakpoint
CREATE INDEX "walk_cells_user_idx" ON "walk_cells" USING btree ("user_id","h3_index");--> statement-breakpoint
CREATE UNIQUE INDEX "walks_user_client_walk_id_uq" ON "walks" USING btree ("user_id","client_walk_id");--> statement-breakpoint
CREATE INDEX "walks_user_started_idx" ON "walks" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE INDEX "walks_started_idx" ON "walks" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "walks_campus_idx" ON "walks" USING btree ("campus_id");