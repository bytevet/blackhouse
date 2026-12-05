import { and, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";

/**
 * Unread and mention counts, per room, for one person.
 *
 * The read cursor is `channel_members.cursor_seq` (a `messages.seq`), advanced
 * by `POST /api/channels/:key/read`. "Unread" counts conversation from others
 * after it — text, artifacts and dispatch cards; tool events and system lines
 * are mechanism and never make a room bold. A mention is a person mention of
 * this user after the cursor; in a DM every unread message counts as one.
 */

export const UNREAD_KINDS = ["text", "artifact", "dispatch_request"] as const;

export type RoomState = { joined: boolean; cursorSeq: number; role: "owner" | "member" | null };
export type RoomCounts = { unread: number; mentions: number };

/** Pure: what the rail shows for one room. */
export function roomBadges(
  kind: "channel" | "dm",
  state: RoomState | undefined,
  counts: RoomCounts | undefined,
): { joined: boolean; unreadCount: number; mentionCount: number } {
  if (!state?.joined) return { joined: false, unreadCount: 0, mentionCount: 0 };
  const unread = counts?.unread ?? 0;
  return {
    joined: true,
    unreadCount: unread,
    mentionCount: kind === "dm" ? unread : (counts?.mentions ?? 0),
  };
}

export async function roomStatesFor(userId: string): Promise<Map<string, RoomState>> {
  const rows = await db
    .select({
      channelId: schema.channelMembers.channelId,
      cursorSeq: schema.channelMembers.cursorSeq,
      role: schema.channelMembers.role,
    })
    .from(schema.channelMembers)
    .where(eq(schema.channelMembers.userId, userId));
  return new Map(
    rows.map((r) => [r.channelId, { joined: true, cursorSeq: r.cursorSeq, role: r.role }]),
  );
}

export async function roomCountsFor(
  userId: string,
  channelIds: string[],
): Promise<Map<string, RoomCounts>> {
  const out = new Map<string, RoomCounts>();
  if (channelIds.length === 0) return out;
  const cm = schema.channelMembers;
  const m = schema.messages;

  const unread = await db
    .select({ channelId: m.channelId, n: sql<number>`count(*)::int` })
    .from(m)
    .innerJoin(cm, and(eq(cm.channelId, m.channelId), eq(cm.userId, userId)))
    .where(
      and(
        inArray(m.channelId, channelIds),
        gt(m.seq, cm.cursorSeq),
        inArray(m.kind, [...UNREAD_KINDS]),
        isNull(m.deletedAt),
        or(isNull(m.authorUserId), ne(m.authorUserId, userId)),
      ),
    )
    .groupBy(m.channelId);
  for (const r of unread) out.set(r.channelId, { unread: r.n, mentions: 0 });

  const mm = schema.messageMentions;
  const mentions = await db
    .select({ channelId: m.channelId, n: sql<number>`count(*)::int` })
    .from(mm)
    .innerJoin(m, eq(mm.messageId, m.id))
    .innerJoin(cm, and(eq(cm.channelId, m.channelId), eq(cm.userId, userId)))
    .where(
      and(
        eq(mm.userId, userId),
        inArray(m.channelId, channelIds),
        gt(m.seq, cm.cursorSeq),
        isNull(m.deletedAt),
      ),
    )
    .groupBy(m.channelId);
  for (const r of mentions) {
    const prev = out.get(r.channelId) ?? { unread: 0, mentions: 0 };
    out.set(r.channelId, { ...prev, mentions: r.n });
  }
  return out;
}

/** The newest message seq in a room (0 when empty). */
export async function latestSeq(channelId: string): Promise<number> {
  const [row] = await db
    .select({ seq: sql<number>`coalesce(max(${schema.messages.seq}), 0)::bigint` })
    .from(schema.messages)
    .where(eq(schema.messages.channelId, channelId));
  return Number(row?.seq ?? 0);
}
