import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { agents } from "../db/schema.js";

/**
 * The container behind a running agent, or null.
 *
 * This answers "is there something to connect to", and nothing about *who*
 * is connecting. Authentication and the attach rule happen on the HTTP upgrade
 * request, before a socket exists — see `middleware/agent-attach.ts`. That
 * split is deliberate: the previous version authenticated only when a
 * `?token=` was supplied, the client could never read the httpOnly session
 * cookie to supply one, and so every terminal was open to anyone with an id.
 */
export async function resolveRunningContainer(
  agentId: string,
): Promise<{ containerId: string } | null> {
  let agent: typeof agents.$inferSelect | undefined;
  try {
    [agent] = await db.select().from(agents).where(eq(agents.id, agentId)).limit(1);
  } catch {
    // Malformed UUID — treat as not found rather than surfacing a 500.
    return null;
  }
  if (!agent || !agent.containerId || agent.status !== "running") return null;
  return { containerId: agent.containerId };
}
