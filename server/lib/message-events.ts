import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { streamBus } from "./stream-bus.js";

/**
 * Announce a new message: the one place every author path goes through.
 *
 * There used to be a bare `message.created` emit at every insert site, and
 * that was enough while the only listener was the open room. Unread badges and
 * notifications need more — who is in the room, whether it is a DM, who was
 * mentioned — and seven copies of that would drift.
 *
 * Frames:
 * - `message.created` on `channel:<id>` — the open transcript appends it.
 * - `channel.activity` on `user:<member>` — each other human member's rail
 *   bumps its unread badge (only for kinds that count, see {@link countsAsUnread}).
 * - `notify` on `user:<recipient>` — a desktop notification for DM recipients
 *   and for people mentioned by name.
 *
 * Never throws: a broken badge must not fail a post that already landed.
 */

type MessageKind = (typeof schema.messages.$inferSelect)["kind"];

/** Mechanism (tool events, system lines) never makes a room unread; conversation does. */
export function countsAsUnread(kind: MessageKind): boolean {
  return kind === "text" || kind === "artifact" || kind === "dispatch_request";
}

/**
 * Pure: who gets which frame. `members` are the room's human members;
 * `mentioned` the users named in the message (already filtered to readers).
 */
export function planMessageFrames(input: {
  channelKind: "channel" | "dm";
  messageKind: MessageKind;
  authorUserId: string | null;
  members: string[];
  mentioned: string[];
}): {
  activity: Array<{ userId: string; mentionsYou: boolean }>;
  notify: Array<{ userId: string; reason: "dm" | "mention" }>;
} {
  const { channelKind, messageKind, authorUserId, members, mentioned } = input;
  if (!countsAsUnread(messageKind)) return { activity: [], notify: [] };

  const others = members.filter((u) => u !== authorUserId);
  const mentionedSet = new Set(mentioned.filter((u) => u !== authorUserId));
  const activity = others.map((userId) => ({
    userId,
    mentionsYou: channelKind === "dm" || mentionedSet.has(userId),
  }));

  const notify: Array<{ userId: string; reason: "dm" | "mention" }> = [];
  const seen = new Set<string>();
  if (channelKind === "dm") {
    for (const userId of others) {
      notify.push({ userId, reason: "dm" });
      seen.add(userId);
    }
  }
  for (const userId of mentionedSet) {
    if (!seen.has(userId)) notify.push({ userId, reason: "mention" });
  }
  return { activity, notify };
}

export function previewOf(body: string | null, max = 140): string {
  const flat = (body ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export async function announceMessage(input: {
  channelId: string;
  messageId: string;
  /** Users mentioned by name — already resolved and filtered to people who can read the room. */
  mentionedUserIds?: string[];
}): Promise<void> {
  const { channelId, messageId } = input;
  streamBus.emit(`channel:${channelId}`, { type: "message.created", channelId, messageId });

  try {
    const [message] = await db
      .select({
        seq: schema.messages.seq,
        kind: schema.messages.kind,
        body: schema.messages.body,
        authorUserId: schema.messages.authorUserId,
        authorAgentId: schema.messages.authorAgentId,
      })
      .from(schema.messages)
      .where(eq(schema.messages.id, messageId))
      .limit(1);
    if (!message || !countsAsUnread(message.kind)) return;

    const [channel] = await db
      .select({ kind: schema.channels.kind, slug: schema.channels.slug })
      .from(schema.channels)
      .where(eq(schema.channels.id, channelId))
      .limit(1);
    if (!channel) return;

    const memberRows = await db
      .select({ userId: schema.channelMembers.userId })
      .from(schema.channelMembers)
      .where(
        and(
          eq(schema.channelMembers.channelId, channelId),
          isNotNull(schema.channelMembers.userId),
        ),
      );
    const members = memberRows.map((m) => m.userId!).filter(Boolean);

    const plan = planMessageFrames({
      channelKind: channel.kind,
      messageKind: message.kind,
      authorUserId: message.authorUserId,
      members,
      mentioned: input.mentionedUserIds ?? [],
    });

    for (const a of plan.activity) {
      streamBus.emit(`user:${a.userId}`, {
        type: "channel.activity",
        channelId,
        seq: message.seq,
        authorUserId: message.authorUserId,
        mentionsYou: a.mentionsYou,
      });
    }
    if (plan.notify.length === 0) return;

    const author = await authorName(message.authorUserId, message.authorAgentId);
    const preview = previewOf(message.body);
    for (const n of plan.notify) {
      streamBus.emit(`user:${n.userId}`, {
        type: "notify",
        channelId,
        messageId,
        reason: n.reason,
        title: n.reason === "dm" ? author : `${author} in #${channel.slug}`,
        preview,
      });
    }
  } catch (err) {
    console.error("[blackhouse] announceMessage:", err);
  }
}

async function authorName(userId: string | null, agentId: string | null): Promise<string> {
  if (userId) {
    const [u] = await db
      .select({ name: schema.user.name })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .limit(1);
    if (u) return u.name;
  }
  if (agentId) {
    const [a] = await db
      .select({ handle: schema.agents.handle })
      .from(schema.agents)
      .where(eq(schema.agents.id, agentId))
      .limit(1);
    if (a) return `@${a.handle}`;
  }
  return "Someone";
}

/** Tell a user's other tabs they have read up to `seq` in a room. */
export function announceRead(userId: string, channelId: string, seq: number) {
  streamBus.emit(`user:${userId}`, { type: "channel.read", channelId, seq });
}

/** Ids of these users who are human members of the room — for filtering mentions. */
export async function membersAmong(channelId: string, userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await db
    .select({ userId: schema.channelMembers.userId })
    .from(schema.channelMembers)
    .where(
      and(
        eq(schema.channelMembers.channelId, channelId),
        inArray(schema.channelMembers.userId, userIds),
      ),
    );
  return new Set(rows.map((r) => r.userId!));
}
