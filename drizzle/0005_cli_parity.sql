-- Phase 2: three CLIs at parity.
--
-- 1) agents.login_mode — an admin started the agent to sign its CLI in; the
--    PTY runs the preset's loginCommand and no run is delivered meanwhile.
ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "login_mode" boolean DEFAULT false NOT NULL;--> statement-breakpoint

-- 2) provider_credentials — one admin-set API key per CLI, AES-256-GCM
--    encrypted under a key derived from BETTER_AUTH_SECRET. Never returned by
--    the API; only decrypted into an agent container's environment.
CREATE TABLE IF NOT EXISTS "provider_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cli" "agent_cli" NOT NULL,
	"ciphertext" text NOT NULL,
	"last4" text NOT NULL,
	"updated_by" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "provider_credentials_cli_unique" UNIQUE("cli")
);--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "provider_credentials" ADD CONSTRAINT "provider_credentials_updated_by_user_id_fk"
    FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

-- 3) Seeded blueprints. db/seed.ts only inserts into an empty table, so every
--    existing install still runs the old defaults. Each UPDATE matches the
--    EXACT old seeded value and nothing else: a blueprint an operator edited is
--    left exactly as they wrote it.
--
-- Codex ran under its own sandbox, which blocked the harness's MCP calls and
-- network; the container is the sandbox. Pinned by tests/unit/cli-parity.test.ts.
UPDATE "agent_blueprints"
  SET "agent_command" = 'codex --dangerously-bypass-approvals-and-sandbox', "updated_at" = now()
  WHERE "cli" = 'codex'
    AND "agent_command" = 'codex --sandbox workspace-write --ask-for-approval on-request';--> statement-breakpoint

-- The *-auth volumes are now mounted by the spec builder at ~/.blackhouse-auth,
-- by credential mode, instead of being listed on the blueprint.
UPDATE "agent_blueprints" SET "volume_mounts" = '[]'::jsonb, "updated_at" = now()
  WHERE "cli" = 'claude-code'
    AND "volume_mounts" = '[{"name":"claude-auth","mountPath":"/home/workspace/.config/claude-auth"}]'::jsonb;--> statement-breakpoint
UPDATE "agent_blueprints" SET "volume_mounts" = '[]'::jsonb, "updated_at" = now()
  WHERE "cli" = 'codex'
    AND "volume_mounts" = '[{"name":"codex-auth","mountPath":"/home/workspace/.codex-auth"}]'::jsonb;--> statement-breakpoint
UPDATE "agent_blueprints" SET "volume_mounts" = '[]'::jsonb, "updated_at" = now()
  WHERE "cli" = 'antigravity'
    AND "volume_mounts" = '[{"name":"antigravity-auth","mountPath":"/home/workspace/.gemini-auth"}]'::jsonb;--> statement-breakpoint

-- Descriptions that promised a PTY scraper which never shipped.
UPDATE "agent_blueprints"
  SET "description" = 'OpenAI''s CLI. Structured transcript from its rollout JSONL.'
  WHERE "cli" = 'codex'
    AND "description" = 'Transcript is PTY-scraped server-side; no in-container adapter.';--> statement-breakpoint
UPDATE "agent_blueprints"
  SET "description" = 'Google''s CLI. Idle detection from terminal quiescence; no tool rows.'
  WHERE "cli" = 'antigravity'
    AND "description" = 'Transcript is PTY-scraped server-side; no in-container adapter.';--> statement-breakpoint
UPDATE "agent_blueprints"
  SET "description" = 'Anthropic''s CLI. Structured transcript from its session JSONL.'
  WHERE "cli" = 'claude-code'
    AND "description" = 'Anthropic''s CLI. Rich structured transcripts via session JSONL.';
