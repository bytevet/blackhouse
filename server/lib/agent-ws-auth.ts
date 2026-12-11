import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { agents } from "../db/schema.js";
import { getDockerClient } from "./docker.js";
import { streamBus } from "./stream-bus.js";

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

  // The row can outlive its container — a daemon restart or a crash stops it
  // without telling us. Attaching to an exited container still "works", so an
  // injected prompt went nowhere while the run reported delivered. Ask the
  // daemon, and correct the row when it disagrees.
  try {
    const docker = await getDockerClient();
    const info = await docker.getContainer(agent.containerId).inspect();
    if (!info.State?.Running) {
      await markStopped(agent.id, agent.status);
      return null;
    }
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode === 404) {
      await markStopped(agent.id, agent.status);
      return null;
    }
    // Daemon unreachable: keep the old behaviour rather than mark every agent down.
  }
  return { containerId: agent.containerId };
}

async function markStopped(agentId: string, previous: string) {
  await db
    .update(agents)
    .set({ status: "stopped", activity: "unknown", updatedAt: new Date() })
    .where(eq(agents.id, agentId));
  if (previous !== "stopped") {
    streamBus.emit("workspace", {
      type: "agent.status",
      agentId,
      status: "stopped",
      activity: "unknown",
    });
  }
}
