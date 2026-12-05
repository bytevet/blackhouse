import { and, eq, exists, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";

/**
 * Who may see a channel, manage it, and reach the agents in it.
 *
 * One module because the same rule used to be written out in three places —
 * the channel list, the SSE topic filter and the per-channel read gate — and
 * three copies of an access rule is how one of them ends up leaking.
 *
 * **Public channels short-circuit before any membership lookup.** That is the
 * safety property, not an optimisation: `server/db/seed.ts` creates `#general`
 * with no members, so a gate that consulted membership first would lock every
 * user out of every room on upgrade.
 */

export type Viewer = { id: string; role?: string | null };
type ChannelRow = typeof schema.channels.$inferSelect;

export function isAdmin(user: Viewer): boolean {
  return user.role === "admin";
}

/**
 * Read access, plus the channel's agent roster (mention routing needs both and
 * re-querying per route is how they drift apart).
 */
export async function channelAccess(
  channel: ChannelRow,
  user: Viewer,
): Promise<{ canRead: boolean; agentIds: Set<string>; isMember: boolean; isOwner: boolean }> {
  const rows = await db
    .select({
      agentId: schema.channelMembers.agentId,
      userId: schema.channelMembers.userId,
      role: schema.channelMembers.role,
    })
    .from(schema.channelMembers)
    .where(eq(schema.channelMembers.channelId, channel.id));

  const agentIds = new Set<string>();
  let isMember = false;
  let isOwner = false;
  for (const row of rows) {
    if (row.agentId) agentIds.add(row.agentId);
    else if (row.userId === user.id) {
      isMember = true;
      isOwner = row.role === "owner";
    }
  }

  // Admins keep the override they have everywhere else; a private room they
  // cannot see is a room they cannot administer. Not DMs, though: a direct
  // message is a conversation between its participants, not a room anyone
  // administers.
  const canRead = !channel.isPrivate || isMember || (isAdmin(user) && channel.kind !== "dm");
  return { canRead, agentIds, isMember, isOwner };
}

/**
 * Rename, archive, delete, change roles, remove *other* members, enable
 * auto-approve. The channel's owner, or an admin.
 */
export function canManage(access: { isOwner: boolean }, user: Viewer): boolean {
  return access.isOwner || isAdmin(user);
}

/**
 * Add a person or an agent. Anyone who can read a public channel; only members
 * (or admins) of a private one — knowing a private channel's slug must not be
 * enough to walk in.
 */
export function canAddMembers(
  channel: Pick<ChannelRow, "isPrivate">,
  access: { isMember: boolean },
  user: Viewer,
): boolean {
  return !channel.isPrivate || access.isMember || isAdmin(user);
}

/** The `viewer` block API responses carry, so the client never re-derives rules. */
export function channelViewer(
  channel: Pick<ChannelRow, "isPrivate">,
  access: { isMember: boolean; isOwner: boolean },
  user: Viewer,
) {
  return {
    isMember: access.isMember,
    canManage: canManage(access, user),
    canAddMembers: canAddMembers(channel, access, user),
  };
}

/**
 * SQL predicate over `channels`: the rows this user may read. Used by the
 * channel list and the SSE topic filter, and anything else that lists rooms.
 */
export function readableChannelsWhere(user: Viewer): SQL | undefined {
  return or(
    // Admins read every channel — but never someone else's DM.
    isAdmin(user) ? eq(schema.channels.kind, "channel") : eq(schema.channels.isPrivate, false),
    exists(
      db
        .select({ one: sql`1` })
        .from(schema.channelMembers)
        .where(
          and(
            eq(schema.channelMembers.channelId, schema.channels.id),
            eq(schema.channelMembers.userId, user.id),
          ),
        ),
    ),
  );
}

/**
 * Of these channel ids, the ones this user may read. Two plain queries rather
 * than {@link readableChannelsWhere}: public rooms need no membership lookup,
 * so a workspace with no private channels pays for one query.
 */
export async function readableChannelIds(ids: string[], user: Viewer): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({
      id: schema.channels.id,
      isPrivate: schema.channels.isPrivate,
      kind: schema.channels.kind,
    })
    .from(schema.channels)
    .where(inArray(schema.channels.id, ids));

  // Public rooms for everyone; private channels for admins too; DMs and
  // other private rooms only through membership.
  const open = (r: (typeof rows)[number]) => !r.isPrivate || (isAdmin(user) && r.kind !== "dm");
  const allowed = new Set(rows.filter(open).map((r) => r.id));
  const privateIds = rows.filter((r) => !open(r)).map((r) => r.id);
  if (privateIds.length > 0) {
    const mine = await db
      .select({ channelId: schema.channelMembers.channelId })
      .from(schema.channelMembers)
      .where(
        and(
          inArray(schema.channelMembers.channelId, privateIds),
          eq(schema.channelMembers.userId, user.id),
        ),
      );
    for (const m of mine) allowed.add(m.channelId);
  }
  return allowed;
}

/**
 * The pure rule behind {@link canAttachAgent}: may this user open the agent's
 * terminal (and so type into it)? Yes for admins; otherwise only if the agent
 * sits in at least one live channel the user can read. A public channel counts
 * for everyone; a private one (or a DM) only for its members.
 */
export function decideAttach(
  user: Viewer,
  agentChannels: Array<{ isPrivate: boolean; isArchived: boolean; userIsMember: boolean }>,
): boolean {
  if (isAdmin(user)) return true;
  return agentChannels.some((c) => !c.isArchived && (!c.isPrivate || c.userIsMember));
}

/**
 * Terminal / browser / IDE / raw-inject access to an agent.
 *
 * A terminal is a keyboard on a machine running model-authored code, so it
 * follows the channels: you can reach an agent you share a room with.
 */
export async function canAttachAgent(agentId: string, user: Viewer): Promise<boolean> {
  if (isAdmin(user)) return true;
  const rooms = await db
    .select({
      channelId: schema.channels.id,
      isPrivate: schema.channels.isPrivate,
      isArchived: schema.channels.isArchived,
    })
    .from(schema.channelMembers)
    .innerJoin(schema.channels, eq(schema.channelMembers.channelId, schema.channels.id))
    .where(eq(schema.channelMembers.agentId, agentId));
  if (rooms.length === 0) return false;

  const privateIds = rooms.filter((r) => r.isPrivate).map((r) => r.channelId);
  const mine = new Set<string>();
  if (privateIds.length > 0) {
    const rows = await db
      .select({ channelId: schema.channelMembers.channelId })
      .from(schema.channelMembers)
      .where(
        and(
          inArray(schema.channelMembers.channelId, privateIds),
          eq(schema.channelMembers.userId, user.id),
        ),
      );
    for (const r of rows) mine.add(r.channelId);
  }
  return decideAttach(
    user,
    rooms.map((r) => ({
      isPrivate: r.isPrivate,
      isArchived: r.isArchived,
      userIsMember: mine.has(r.channelId),
    })),
  );
}
