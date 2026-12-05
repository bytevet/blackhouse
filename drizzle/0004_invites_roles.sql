-- Phase 1: invite-only accounts and a real role column.
--
-- 1) invites — single-use, expiring links. Only sha256(token) is stored.
CREATE TABLE IF NOT EXISTS "invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"note" text,
	"created_by" text,
	"expires_at" timestamp NOT NULL,
	"used_at" timestamp,
	"used_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "invites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "invites_role_valid" CHECK ("role" IN ('user', 'admin'))
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "invites" ADD CONSTRAINT "invites_created_by_user_id_fk"
    FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "invites" ADD CONSTRAINT "invites_used_by_user_id_fk"
    FOREIGN KEY ("used_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

-- 2) user.role was free text and nullable, and nothing validated it. Anything
--    that is not exactly 'admin' becomes 'user' — the least-privileged reading
--    of a value the app never understood — then the column is pinned.
UPDATE "user" SET "role" = 'user' WHERE "role" IS NULL OR "role" NOT IN ('user', 'admin');--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "role" SET DEFAULT 'user';--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "role" SET NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "user" ADD CONSTRAINT "user_role_valid" CHECK ("role" IN ('user', 'admin'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
