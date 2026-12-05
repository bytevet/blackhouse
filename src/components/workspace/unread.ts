import type { ChannelRow } from "@/components/channel/channel-mapping";

/**
 * The rail's unread bookkeeping, as pure functions over the channel rows.
 *
 * The server is the authority — `GET /api/channels` computes the counts from
 * each member's read cursor — and these only keep the rail honest between
 * fetches: a `channel.activity` frame bumps a room, a `channel.read` frame
 * clears it. Anything these cannot apply exactly (a room the list has never
 * seen, a read that stops short of what we know arrived) is reported back as
 * `stale`, and the caller refetches rather than guessing.
 */

export interface ActivityFrame {
  channelId: string;
  seq: number;
  mentionsYou?: boolean;
}

export interface ReadFrame {
  channelId: string;
  seq: number;
}

export interface UnreadResult {
  rows: ChannelRow[];
  /** The frame could not be applied exactly; refetch the list. */
  stale: boolean;
}

/**
 * Something new arrived in a room. `openChannelId` is the room on screen *and*
 * visible — that one is about to be marked read, so it is not bumped.
 */
export function applyActivity(
  rows: ChannelRow[],
  frame: ActivityFrame,
  openChannelId: string | null,
): UnreadResult {
  const index = rows.findIndex((row) => row.id === frame.channelId);
  if (index === -1) return { rows, stale: true };
  const row = rows[index];
  if ((row.latestSeq ?? 0) >= frame.seq) return { rows, stale: false };

  const next: ChannelRow = { ...row, latestSeq: frame.seq };
  if (frame.channelId !== openChannelId && row.joined !== false) {
    next.unreadCount = (row.unreadCount ?? 0) + 1;
    next.mentionCount = (row.mentionCount ?? 0) + (frame.mentionsYou ? 1 : 0);
  }
  const out = rows.slice();
  out[index] = next;
  return { rows: out, stale: false };
}

/** This person read a room up to `seq`, here or in another tab. */
export function applyRead(rows: ChannelRow[], frame: ReadFrame): UnreadResult {
  const index = rows.findIndex((row) => row.id === frame.channelId);
  if (index === -1) return { rows, stale: false };
  const row = rows[index];
  const caughtUp = frame.seq >= (row.latestSeq ?? 0);
  const out = rows.slice();
  out[index] = {
    ...row,
    lastReadSeq: Math.max(row.lastReadSeq ?? 0, frame.seq),
    // Only a read that reaches everything we know about clears the badge
    // outright. A partial read leaves the counts for the refetch to correct.
    ...(caughtUp ? { unreadCount: 0, mentionCount: 0 } : {}),
  };
  return { rows: out, stale: !caughtUp && (row.unreadCount ?? 0) > 0 };
}

/**
 * The number in the tab title: mentions plus unread DMs (a DM message counts as
 * a mention server-side). Plain channel chatter does not count — a busy
 * `#general` would otherwise keep the title permanently lit.
 */
export function attentionTotal(rows: ChannelRow[]): number {
  let total = 0;
  for (const row of rows) {
    if (row.joined === false) continue;
    total += row.mentionCount ?? 0;
  }
  return total;
}

/** `(3) Blackhouse`, or the bare title at zero. */
export function documentTitle(base: string, total: number): string {
  return total > 0 ? `(${total > 99 ? "99+" : total}) ${base}` : base;
}
