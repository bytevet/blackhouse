import { Hono } from "hono";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { authMiddleware, type AuthEnv } from "../middleware/auth.js";
import { readableChannelsWhere } from "../lib/channel-access.js";

/** Longest query we will hand to Postgres. */
export const MAX_QUERY = 200;
const LIMIT = 50;

/** Pure: normalise a raw `q` — trimmed, bounded, or null when there is nothing to search. */
export function normaliseQuery(raw: string | undefined | null): string | null {
  const q = (raw ?? "").trim().slice(0, MAX_QUERY);
  return q.length >= 2 ? q : null;
}

/**
 * Message search: `GET /api/search?q=...&channel=<id>`.
 *
 * Postgres full text over the generated `messages.search_tsv`, scoped by the
 * same `readableChannelsWhere` predicate the channel list uses, so a result can
 * never come from a room the caller cannot open. Deleted messages are excluded.
 * `websearch_to_tsquery` accepts what people type ("quoted phrases", -minus).
 */
const app = new Hono<AuthEnv>().get("/", authMiddleware, async (c) => {
  const q = normaliseQuery(c.req.query("q"));
  if (!q) return c.json({ results: [] });
  const user = c.get("session").user;
  const channelId = c.req.query("channel");
  const query = sql`websearch_to_tsquery('simple', ${q})`;

  const rows = await db
    .select({
      id: schema.messages.id,
      seq: schema.messages.seq,
      channelId: schema.messages.channelId,
      channelSlug: schema.channels.slug,
      channelKind: schema.channels.kind,
      authorKind: schema.messages.authorKind,
      authorName: sql<string | null>`coalesce(${schema.user.name}, '@' || ${schema.agents.handle})`,
      createdAt: schema.messages.createdAt,
      snippet: sql<string>`ts_headline('simple', coalesce(${schema.messages.body}, ''), ${query}, 'StartSel=<mark>,StopSel=</mark>,MaxFragments=2,MaxWords=18,MinWords=6')`,
    })
    .from(schema.messages)
    .innerJoin(schema.channels, eq(schema.messages.channelId, schema.channels.id))
    .leftJoin(schema.user, eq(schema.messages.authorUserId, schema.user.id))
    .leftJoin(schema.agents, eq(schema.messages.authorAgentId, schema.agents.id))
    .where(
      and(
        sql`${schema.messages.searchTsv} @@ ${query}`,
        isNull(schema.messages.deletedAt),
        readableChannelsWhere(user),
        channelId && /^[0-9a-f-]{36}$/i.test(channelId)
          ? eq(schema.messages.channelId, channelId)
          : undefined,
      ),
    )
    .orderBy(desc(sql`ts_rank(${schema.messages.searchTsv}, ${query})`), desc(schema.messages.seq))
    .limit(LIMIT);

  return c.json({ results: rows });
});

export default app;
