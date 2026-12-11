import { Hono } from "hono";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { adminMiddleware } from "../middleware/auth.js";
import { encryptCredential, lastFour } from "../lib/credential-crypto.js";
import { CREDENTIAL_CLIS, isCredentialCli, type CredentialCli } from "../agents/cli-presets.js";

/**
 * Provider API keys, per CLI. Admin-only and WRITE-ONLY: no route here ever
 * returns a key, encrypted or not. GET answers "is one set, and which" with
 * the last four characters; the value itself only leaves the server inside an
 * agent container's environment (`buildAgentSpec`).
 *
 * Note what that does and does not protect: anyone who can attach to an agent's
 * terminal can `echo $ANTHROPIC_API_KEY`. The settings page says so.
 */

export interface CredentialSummary {
  cli: CredentialCli;
  isSet: boolean;
  last4: string | null;
  updatedAt: string | null;
}

/** Pure projection: every supported CLI, set or not, never the value. */
export function summarizeCredentials(
  rows: Array<{ cli: string; last4: string; updatedAt: Date }>,
): CredentialSummary[] {
  return CREDENTIAL_CLIS.map((cli) => {
    const row = rows.find((r) => r.cli === cli);
    return {
      cli,
      isSet: Boolean(row),
      last4: row?.last4 ?? null,
      updatedAt: row ? row.updatedAt.toISOString() : null,
    };
  });
}

const putSchema = z.object({ apiKey: z.string().trim().min(8).max(4096) });

const app = new Hono()
  .get("/", adminMiddleware, async (c) => {
    const rows = await db
      .select({
        cli: schema.providerCredentials.cli,
        last4: schema.providerCredentials.last4,
        updatedAt: schema.providerCredentials.updatedAt,
      })
      .from(schema.providerCredentials);
    return c.json({ credentials: summarizeCredentials(rows) });
  })
  .put("/:cli", adminMiddleware, async (c) => {
    const cli = c.req.param("cli");
    if (!isCredentialCli(cli)) return c.json({ error: "Unknown CLI" }, 404);
    const parsed = putSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "apiKey is required" }, 400);

    let ciphertext: string;
    try {
      ciphertext = encryptCredential(parsed.data.apiKey);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Encryption failed" }, 500);
    }
    const now = new Date();
    const values = {
      cli,
      ciphertext,
      last4: lastFour(parsed.data.apiKey),
      updatedBy: c.get("session").user.id,
      updatedAt: now,
    };
    await db
      .insert(schema.providerCredentials)
      .values(values)
      .onConflictDoUpdate({ target: schema.providerCredentials.cli, set: values });

    // Echo the summary, never the key. Running agents keep the old value until
    // restarted: the key is in their environment, bound at container creation.
    return c.json({
      credential: { cli, isSet: true, last4: values.last4, updatedAt: now.toISOString() },
    });
  })
  .delete("/:cli", adminMiddleware, async (c) => {
    const cli = c.req.param("cli");
    if (!isCredentialCli(cli)) return c.json({ error: "Unknown CLI" }, 404);
    await db.delete(schema.providerCredentials).where(eq(schema.providerCredentials.cli, cli));
    return c.json({ credential: { cli, isSet: false, last4: null, updatedAt: null } });
  });

export default app;
