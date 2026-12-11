import { Hono } from "hono";
import { z } from "zod";
import { and, eq, ne } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { authMiddleware, type AuthEnv } from "../middleware/auth.js";
import { getOrCreateDm } from "../lib/dms.js";
import { streamBus } from "../lib/stream-bus.js";

/**
 * Direct messages: `/api/dms`. A DM is a channel (kind 'dm'), so reading and
 * posting go through the ordinary channel routes by its slug; this file only
 * opens one and lists who you could open one with.
 */
const app = new Hono<AuthEnv>()
  /** Everyone you could DM: other people, and every live agent. */
  .get("/candidates", authMiddleware, async (c) => {
    const me = c.get("session").user;
    const people = await db
      .select({ id: schema.user.id, name: schema.user.name, username: schema.user.username })
      .from(schema.user)
      .where(ne(schema.user.id, me.id))
      .orderBy(schema.user.name);
    const agents = await db
      .select({
        id: schema.agents.id,
        handle: schema.agents.handle,
        displayName: schema.agents.displayName,
        status: schema.agents.status,
        activity: schema.agents.activity,
      })
      .from(schema.agents)
      .where(ne(schema.agents.status, "destroyed"))
      .orderBy(schema.agents.handle);
    return c.json({ people, agents });
  })

  /** Open (get or create) the DM with one person or one agent. */
  .post("/", authMiddleware, async (c) => {
    const me = c.get("session").user;
    const parsed = z
      .object({ userId: z.string().min(1).optional(), agentId: z.string().uuid().optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success || Boolean(parsed.data.userId) === Boolean(parsed.data.agentId)) {
      return c.json({ error: "Provide exactly one of userId or agentId" }, 400);
    }

    if (parsed.data.userId) {
      if (parsed.data.userId === me.id) return c.json({ error: "You can't DM yourself" }, 400);
      const [other] = await db
        .select({ id: schema.user.id })
        .from(schema.user)
        .where(eq(schema.user.id, parsed.data.userId))
        .limit(1);
      if (!other) return c.json({ error: "User not found" }, 404);
    } else {
      const [agent] = await db
        .select({ id: schema.agents.id })
        .from(schema.agents)
        .where(
          and(eq(schema.agents.id, parsed.data.agentId!), ne(schema.agents.status, "destroyed")),
        )
        .limit(1);
      if (!agent) return c.json({ error: "Agent not found" }, 404);
    }

    const { channel, created } = await getOrCreateDm(
      me.id,
      parsed.data.userId
        ? { kind: "user", id: parsed.data.userId }
        : { kind: "agent", id: parsed.data.agentId! },
    );
    // The other person's rail gains the DM; tell only them (and my other tabs).
    if (created) {
      const topics = [`user:${me.id}`] as Array<`user:${string}`>;
      if (parsed.data.userId) topics.push(`user:${parsed.data.userId}`);
      streamBus.emitAll(topics, { type: "channel.updated", channelId: channel.id });
    }
    return c.json({ id: channel.id, slug: channel.slug, created }, created ? 201 : 200);
  });

export default app;
