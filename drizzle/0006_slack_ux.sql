-- Phase 3: DMs, unread + mentions, edit/delete, search.

-- 1) DMs are channels with kind='dm' and a deterministic, unique dm_key.
DO $$ BEGIN
  CREATE TYPE "public"."channel_kind" AS ENUM('channel', 'dm');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN IF NOT EXISTS "kind" "channel_kind" DEFAULT 'channel' NOT NULL;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN IF NOT EXISTS "dm_key" text;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "channels" ADD CONSTRAINT "channels_dm_key_unique" UNIQUE("dm_key");
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "channels" ADD CONSTRAINT "channels_dm_has_key" CHECK (("kind" = 'dm') = ("dm_key" IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "channels" ADD CONSTRAINT "channels_dm_is_private" CHECK ("kind" = 'channel' OR "is_private");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

-- 2) One read cursor for humans and agents: cursor_seq. Humans start "caught
--    up" so an upgrade does not light every channel with its whole history.
UPDATE "channel_members" cm
SET "cursor_seq" = COALESCE((SELECT max(m."seq") FROM "messages" m WHERE m."channel_id" = cm."channel_id"), 0)
WHERE cm."user_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_members" DROP COLUMN IF EXISTS "last_read_at";--> statement-breakpoint

-- 3) Everyone joins every public channel that exists today, caught up. The
--    sidebar now lists the rooms you have joined (plus "Browse channels"), and
--    before this nobody had joined #general, which has no members by seed.
INSERT INTO "channel_members" ("channel_id", "user_id", "role", "cursor_seq")
SELECT c."id", u."id", 'member',
       COALESCE((SELECT max(m."seq") FROM "messages" m WHERE m."channel_id" = c."id"), 0)
FROM "channels" c CROSS JOIN "user" u
WHERE c."is_private" = false AND c."is_archived" = false
ON CONFLICT DO NOTHING;--> statement-breakpoint

-- 4) People can be mentioned: message_mentions gains user_id; exactly one subject.
ALTER TABLE "message_mentions" ADD COLUMN IF NOT EXISTS "user_id" text;--> statement-breakpoint
ALTER TABLE "message_mentions" ALTER COLUMN "agent_id" DROP NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "message_mentions" ADD CONSTRAINT "message_mentions_user_id_user_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "message_mentions" ADD CONSTRAINT "message_mentions_exactly_one_subject"
    CHECK (("agent_id" IS NOT NULL)::int + ("user_id" IS NOT NULL)::int = 1);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DROP INDEX IF EXISTS "uq_message_mentions";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_message_mentions" ON "message_mentions" ("message_id","agent_id") WHERE agent_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_message_mentions_user" ON "message_mentions" ("message_id","user_id") WHERE user_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_message_mentions_user" ON "message_mentions" ("user_id","created_at");--> statement-breakpoint

-- 5) Edit / delete.
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "edited_at" timestamp;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp;--> statement-breakpoint

-- 6) Search. A generated column so the app can never forget to maintain it;
--    'simple' because transcripts are code and identifiers as much as prose,
--    and English stemming mangles both. This rewrites the table once.
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "search_tsv" tsvector
  GENERATED ALWAYS AS (to_tsvector('simple', coalesce("body", ''))) STORED;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_messages_search" ON "messages" USING gin ("search_tsv");
