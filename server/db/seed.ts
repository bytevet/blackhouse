import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { db } from "./index.js";
import * as schema from "./schema.js";
import { AGENT_PRESETS } from "../agents/cli-presets.js";

export async function runSeed() {
  const { hashPassword } = await import("better-auth/crypto");

  // Seed default admin user
  const existingAdmin = await db
    .select()
    .from(schema.user)
    .where(eq(schema.user.username, "admin"))
    .limit(1);

  if (existingAdmin.length === 0) {
    const password = process.env.ADMIN_PASSWORD || randomBytes(16).toString("base64url");
    const userId = crypto.randomUUID();
    const hashedPassword = await hashPassword(password);

    await db
      .insert(schema.user)
      .values({
        id: userId,
        name: "Admin",
        email: "admin@blackhouse.local",
        emailVerified: true,
        role: "admin",
        username: "admin",
      })
      .onConflictDoNothing({ target: schema.user.email });

    await db
      .insert(schema.account)
      .values({
        id: crypto.randomUUID(),
        accountId: userId,
        providerId: "credential",
        userId: userId,
        password: hashedPassword,
      })
      .onConflictDoNothing();

    console.log(`[blackhouse] Default admin user created (username: admin, password: ${password})`);
  } else if (process.env.ADMIN_PASSWORD) {
    // Admin exists AND operator pinned ADMIN_PASSWORD — reconcile the credential.
    // This is the "idempotent admin password" semantic: re-running the seed
    // with a different ADMIN_PASSWORD updates the existing admin's hash.
    // No-op when ADMIN_PASSWORD is unset (otherwise we'd lock the user out
    // of their existing chosen password on every restart).
    const adminUser = existingAdmin[0];
    const hashedPassword = await hashPassword(process.env.ADMIN_PASSWORD);
    const updated = await db
      .update(schema.account)
      .set({ password: hashedPassword, updatedAt: new Date() })
      .where(
        and(eq(schema.account.userId, adminUser.id), eq(schema.account.providerId, "credential")),
      )
      .returning({ id: schema.account.id });

    if (updated.length > 0) {
      console.log("[blackhouse] Admin password reconciled from ADMIN_PASSWORD env.");
    }
  }

  // A non-admin with a known credential (`user` / `test1234`) for e2e and dev.
  // Only with BLACKHOUSE_SEED_TEST_USER=1: on a real deployment a known
  // password is a way in, and invite-only means nobody should exist that an
  // admin did not let in. Created only when missing, never overwritten.
  const seedTestUser = process.env.BLACKHOUSE_SEED_TEST_USER === "1";
  const existingTestUser = !seedTestUser
    ? [{}]
    : await db.select().from(schema.user).where(eq(schema.user.username, "user")).limit(1);

  if (existingTestUser.length === 0) {
    const userId = crypto.randomUUID();
    const hashedPassword = await hashPassword("test1234");
    await db
      .insert(schema.user)
      .values({
        id: userId,
        name: "Test User",
        email: "user@blackhouse.local",
        emailVerified: true,
        role: "user",
        username: "user",
      })
      .onConflictDoNothing({ target: schema.user.email });

    await db
      .insert(schema.account)
      .values({
        id: crypto.randomUUID(),
        accountId: userId,
        providerId: "credential",
        userId,
        password: hashedPassword,
      })
      .onConflictDoNothing();

    console.log("[blackhouse] Default non-admin user created (username: user, password: test1234)");
  }

  // Seed default agent blueprints.
  //
  // Note what is deliberately NOT here: a shared `claude-config` volume mounted
  // at `~/.claude`. Every agent gets its own state volume (see
  // `server/agents/lifecycle.ts`), because the sidecar tails
  // `~/.claude/projects` for the channel transcript — one shared volume would
  // let every agent read every other agent's conversation.
  //
  // `*-auth` volumes ARE shared: they hold a provider login, which is the one
  // thing agents legitimately have in common. They are mounted by the spec
  // builder in login credential mode (`credentialPlan` in lifecycle.ts), not
  // listed on the blueprint.
  const existingBlueprints = await db.select().from(schema.agentBlueprints).limit(1);

  if (existingBlueprints.length === 0) {
    // Every value comes from `server/agents/cli-presets.ts`, the one place
    // that describes each CLI. Existing installs are brought up to date by
    // migration 0005, which rewrites only rows still equal to the old seed.
    await db.insert(schema.agentBlueprints).values(
      (["claude-code", "antigravity", "codex"] as const).map((id) => {
        const preset = AGENT_PRESETS[id];
        return {
          cli: preset.id,
          name: preset.displayName,
          description: preset.description,
          agentCommand: preset.agentCommand,
          stateMountPath: preset.stateMountPath,
          volumeMounts: preset.volumeMounts,
          egressAllowlist: preset.egressHosts,
        };
      }),
    );
    console.log("[blackhouse] Default agent blueprints created.");
  }

  // Seed a default channel so a fresh install has somewhere to talk.
  const existingChannels = await db.select().from(schema.channels).limit(1);
  if (existingChannels.length === 0) {
    const [general] = await db
      .insert(schema.channels)
      .values({
        slug: "general",
        name: "general",
        topic: "Everything, until it needs its own room.",
      })
      .returning();
    // Everyone seeded above joins it. Seeded accounts are inserted directly,
    // not through Better Auth, so the user-create hook that joins new people
    // to public channels never ran for them.
    const people = await db.select({ id: schema.user.id }).from(schema.user);
    if (people.length > 0) {
      await db
        .insert(schema.channelMembers)
        .values(
          people.map((p) => ({ channelId: general.id, userId: p.id, role: "member" as const })),
        )
        .onConflictDoNothing();
    }
    console.log("[blackhouse] Default #general channel created.");
  }

  // Seed default docker config
  await db
    .insert(schema.dockerConfigs)
    .values({ id: 1, socketPath: "/var/run/docker.sock" })
    .onConflictDoNothing({ target: schema.dockerConfigs.id });
}
