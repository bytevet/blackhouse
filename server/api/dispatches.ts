import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { authMiddleware, type AuthEnv } from "../middleware/auth.js";
import { approveDispatch, denyDispatch } from "../agents/dispatch.js";
import { readableChannelIds, readableChannelsWhere, type Viewer } from "../lib/channel-access.js";

/**
 * A dispatch card belongs to a channel, and deciding one is as good as typing
 * into the target agent — so both need read access to that channel. Unreadable
 * is "not found", the same as everywhere a private room is involved.
 */
async function canDecide(dispatchId: string, user: Viewer): Promise<boolean> {
  const [row] = await db
    .select({ channelId: schema.dispatchRequests.channelId })
    .from(schema.dispatchRequests)
    .where(eq(schema.dispatchRequests.id, dispatchId))
    .limit(1)
    .catch(() => []);
  if (!row) return false;
  return (await readableChannelIds([row.channelId], user)).has(row.channelId);
}

const app = new Hono<AuthEnv>()

  .get("/", authMiddleware, async (c) => {
    const status = c.req.query("status");
    const readable = db
      .select({ id: schema.channels.id })
      .from(schema.channels)
      .where(readableChannelsWhere(c.get("session").user));
    const rows = await db
      .select()
      .from(schema.dispatchRequests)
      .where(
        and(
          inArray(schema.dispatchRequests.channelId, readable),
          status && ["pending", "approved", "denied", "expired"].includes(status)
            ? eq(
                schema.dispatchRequests.status,
                status as (typeof schema.DISPATCH_STATUSES)[number],
              )
            : undefined,
        ),
      )
      .orderBy(desc(schema.dispatchRequests.createdAt))
      .limit(100);
    return c.json(rows);
  })

  /**
   * Approve, optionally rewriting the prompt first.
   *
   * The edited text is stored in `approvedPrompt` beside the agent's original
   * rather than replacing it — "edit & approve" must leave a record of what
   * was actually asked for versus what was allowed through.
   */
  .post("/:id/approve", authMiddleware, async (c) => {
    const parsed = z
      .object({ prompt: z.string().max(20_000).optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "Invalid input" }, 400);
    if (!(await canDecide(c.req.param("id")!, c.get("session").user))) {
      return c.json({ error: "Dispatch not found" }, 404);
    }

    const result = await approveDispatch(
      c.req.param("id")!,
      c.get("session").user.id,
      parsed.data.prompt,
    );
    if (!result.ok) return c.json({ error: result.error }, 409);
    return c.json({ ok: true, runId: result.runId });
  })

  .post("/:id/deny", authMiddleware, async (c) => {
    if (!(await canDecide(c.req.param("id")!, c.get("session").user))) {
      return c.json({ error: "Dispatch not found" }, 404);
    }
    const result = await denyDispatch(c.req.param("id")!, c.get("session").user.id);
    if (!result.ok) return c.json({ error: result.error }, 409);
    return c.json({ ok: true });
  });

export default app;
