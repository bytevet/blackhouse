import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";

/**
 * Direct messages are channels with `kind = 'dm'`, a fixed membership of two
 * participants, and a deterministic `dm_key`. Building them on the channel
 * machinery means every private-channel rule — the read gate, SSE topics,
 * terminal access, agent read/write — already covers them.
 */

export type Participant = { kind: "user" | "agent"; id: string };

/** Pure: the order-independent identity of a conversation between two participants. */
export function dmKey(a: Participant, b: Participant): string {
  const tag = (p: Participant) => `${p.kind === "user" ? "u" : "a"}:${p.id}`;
  return [tag(a), tag(b)].sort().join("|");
}

/** Pure: a stable, opaque slug for a DM (`dm-` + 12 hex chars of its key's hash). */
export function dmSlug(key: string): string {
  return `dm-${createHash("sha256").update(key).digest("hex").slice(0, 12)}`;
}

/**
 * Get the DM between `me` and `other`, creating it if needed. Race-free: the
 * unique `dm_key` makes a concurrent second create a no-op that falls through
 * to the select.
 */
export async function getOrCreateDm(meUserId: string, other: Participant) {
  const key = dmKey({ kind: "user", id: meUserId }, other);
  const [created] = await db
    .insert(schema.channels)
    .values({
      slug: dmSlug(key),
      name: "Direct message",
      kind: "dm",
      dmKey: key,
      isPrivate: true,
      createdBy: meUserId,
    })
    .onConflictDoNothing({ target: schema.channels.dmKey })
    .returning();

  const channel =
    created ??
    (await db.select().from(schema.channels).where(eq(schema.channels.dmKey, key)).limit(1))[0];
  if (!channel) throw new Error("Could not open the conversation");

  // Every time, not only on create: idempotent, and it repairs a DM whose
  // member insert failed after the channel row landed.
  await db
    .insert(schema.channelMembers)
    .values([
      { channelId: channel.id, userId: meUserId, role: "member" },
      other.kind === "user"
        ? { channelId: channel.id, userId: other.id, role: "member" as const }
        : { channelId: channel.id, agentId: other.id, role: "member" as const },
    ])
    .onConflictDoNothing();
  return { channel, created: Boolean(created) };
}

export type DmPeer =
  | { kind: "user"; id: string; name: string; username: string | null }
  | { kind: "agent"; id: string; handle: string; displayName: string; status: string };

/** For each DM the viewer is in, who is on the other end. */
export async function dmPeers(dmIds: string[], viewerId: string): Promise<Map<string, DmPeer>> {
  const out = new Map<string, DmPeer>();
  if (dmIds.length === 0) return out;

  const users = await db
    .select({
      channelId: schema.channelMembers.channelId,
      id: schema.user.id,
      name: schema.user.name,
      username: schema.user.username,
    })
    .from(schema.channelMembers)
    .innerJoin(schema.user, eq(schema.channelMembers.userId, schema.user.id))
    .where(inArray(schema.channelMembers.channelId, dmIds));
  for (const u of users) {
    if (u.id !== viewerId) {
      out.set(u.channelId, { kind: "user", id: u.id, name: u.name, username: u.username });
    }
  }

  const agents = await db
    .select({
      channelId: schema.channelMembers.channelId,
      id: schema.agents.id,
      handle: schema.agents.handle,
      displayName: schema.agents.displayName,
      status: schema.agents.status,
    })
    .from(schema.channelMembers)
    .innerJoin(schema.agents, eq(schema.channelMembers.agentId, schema.agents.id))
    .where(
      and(
        inArray(schema.channelMembers.channelId, dmIds),
        isNotNull(schema.channelMembers.agentId),
      ),
    );
  for (const a of agents) {
    out.set(a.channelId, {
      kind: "agent",
      id: a.id,
      handle: a.handle,
      displayName: a.displayName,
      status: a.status,
    });
  }
  return out;
}
