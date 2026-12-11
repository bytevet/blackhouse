import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dmKey, dmSlug } from "../../server/lib/dms.js";
import { countsAsUnread, planMessageFrames, previewOf } from "../../server/lib/message-events.js";
import { roomBadges } from "../../server/lib/unread.js";
import { normaliseQuery, MAX_QUERY } from "../../server/api/search.js";
import { messageActionAllowed } from "../../server/api/channels.js";
import { channelPreamble } from "../../server/agents/prompt-preamble.js";
import { parseTopics } from "../../server/lib/stream-bus.js";

/**
 * Phase 3: DMs, unread counts, notifications, edit/delete, search.
 *
 * The decisions are pure and pinned here; the SQL that applies them is checked
 * in migration text, and the routes end-to-end in tests/e2e/slack.spec.ts.
 */

const read = (p: string) => readFileSync(p, "utf8");

describe("DM identity", () => {
  const dana = { kind: "user" as const, id: "u-dana" };
  const rob = { kind: "user" as const, id: "u-rob" };
  const scout = { kind: "agent" as const, id: "a-1" };

  it("is the same conversation whichever side opens it", () => {
    expect(dmKey(dana, rob)).toBe(dmKey(rob, dana));
    expect(dmKey(dana, scout)).toBe(dmKey(scout, dana));
  });

  it("tells a person from an agent with the same id", () => {
    expect(dmKey(dana, { kind: "agent", id: "u-rob" })).not.toBe(dmKey(dana, rob));
  });

  it("derives a stable, opaque, slug-safe name", () => {
    const slug = dmSlug(dmKey(dana, rob));
    expect(slug).toMatch(/^dm-[0-9a-f]{12}$/);
    expect(slug).toBe(dmSlug(dmKey(rob, dana)));
    expect(slug).not.toContain("dana");
  });
});

describe("what makes a room unread", () => {
  it("counts conversation, not mechanism", () => {
    expect(countsAsUnread("text")).toBe(true);
    expect(countsAsUnread("artifact")).toBe(true);
    expect(countsAsUnread("dispatch_request")).toBe(true);
    expect(countsAsUnread("event")).toBe(false);
    expect(countsAsUnread("system")).toBe(false);
  });

  it("shows nothing for a room you have not joined", () => {
    expect(roomBadges("channel", undefined, { unread: 9, mentions: 2 })).toEqual({
      joined: false,
      unreadCount: 0,
      mentionCount: 0,
    });
  });

  it("counts every unread DM message as a mention", () => {
    const joined = { joined: true, cursorSeq: 4, role: "member" as const };
    expect(roomBadges("dm", joined, { unread: 3, mentions: 0 })).toMatchObject({
      unreadCount: 3,
      mentionCount: 3,
    });
    expect(roomBadges("channel", joined, { unread: 3, mentions: 1 })).toMatchObject({
      unreadCount: 3,
      mentionCount: 1,
    });
  });
});

describe("who hears about a new message", () => {
  it("bumps every other member's badge, never the author's", () => {
    const plan = planMessageFrames({
      channelKind: "channel",
      messageKind: "text",
      authorUserId: "u-1",
      members: ["u-1", "u-2", "u-3"],
      mentioned: [],
    });
    expect(plan.activity.map((a) => a.userId)).toEqual(["u-2", "u-3"]);
    expect(plan.notify).toEqual([]);
  });

  it("notifies the people mentioned, and flags it on their badge", () => {
    const plan = planMessageFrames({
      channelKind: "channel",
      messageKind: "text",
      authorUserId: "u-1",
      members: ["u-1", "u-2", "u-3"],
      mentioned: ["u-3", "u-1"],
    });
    expect(plan.notify).toEqual([{ userId: "u-3", reason: "mention" }]);
    expect(plan.activity.find((a) => a.userId === "u-3")?.mentionsYou).toBe(true);
    expect(plan.activity.find((a) => a.userId === "u-2")?.mentionsYou).toBe(false);
  });

  it("notifies the other side of a DM, once, even if also mentioned", () => {
    const plan = planMessageFrames({
      channelKind: "dm",
      messageKind: "text",
      authorUserId: "u-1",
      members: ["u-1", "u-2"],
      mentioned: ["u-2"],
    });
    expect(plan.notify).toEqual([{ userId: "u-2", reason: "dm" }]);
  });

  it("an agent's reply in a DM notifies the person (author is no user)", () => {
    const plan = planMessageFrames({
      channelKind: "dm",
      messageKind: "text",
      authorUserId: null,
      members: ["u-2"],
      mentioned: [],
    });
    expect(plan.notify).toEqual([{ userId: "u-2", reason: "dm" }]);
  });

  it("says nothing for tool events and system lines", () => {
    const plan = planMessageFrames({
      channelKind: "dm",
      messageKind: "event",
      authorUserId: null,
      members: ["u-2"],
      mentioned: ["u-2"],
    });
    expect(plan).toEqual({ activity: [], notify: [] });
  });

  it("previews on one line, bounded", () => {
    expect(previewOf("a\n\n  b\tc")).toBe("a b c");
    const long = previewOf("x".repeat(500));
    expect(long.length).toBe(140);
    expect(long.endsWith("…")).toBe(true);
    expect(previewOf(null)).toBe("");
  });
});

describe("edit and delete", () => {
  const mine = { authorUserId: "u-1", kind: "text" as const };
  const user = { id: "u-1", role: "user" };
  const other = { id: "u-2", role: "user" };
  const admin = { id: "u-9", role: "admin" };

  it("only the author edits, and only text", () => {
    expect(messageActionAllowed("edit", mine, user)).toBe("ok");
    expect(messageActionAllowed("edit", mine, other)).not.toBe("ok");
    expect(messageActionAllowed("edit", mine, admin)).not.toBe("ok");
    expect(messageActionAllowed("edit", { ...mine, kind: "artifact" }, user)).not.toBe("ok");
  });

  it("the author or an admin deletes", () => {
    expect(messageActionAllowed("delete", mine, user)).toBe("ok");
    expect(messageActionAllowed("delete", mine, admin)).toBe("ok");
    expect(messageActionAllowed("delete", mine, other)).not.toBe("ok");
    expect(messageActionAllowed("delete", { authorUserId: null, kind: "text" }, other)).not.toBe(
      "ok",
    );
  });

  it("an edit never re-dispatches; queued runs follow it; a delete cancels them", () => {
    const src = read("server/api/channels.ts");
    const patch = src.slice(src.indexOf('.patch("/:key/messages/:messageId"'));
    const patchBody = patch.slice(0, patch.indexOf('.delete("/:key/messages/:messageId"'));
    expect(patchBody).not.toContain("routeMention");
    expect(patchBody).not.toContain("announceMessage");
    expect(patchBody).toMatch(/eq\(schema\.runs\.status, "queued"\)/);
    const del = src.slice(src.indexOf('.delete("/:key/messages/:messageId"'));
    expect(del.slice(0, 1500)).toContain('status: "cancelled"');
    expect(del.slice(0, 1500)).toContain("body: null");
  });
});

describe("cancelling a queued run", () => {
  it("only cancels a run that is still queued, and only for whoever may", () => {
    const src = read("server/api/channels.ts");
    const route = src.slice(src.indexOf('.post("/:key/runs/:runId/cancel"'));
    const body = route.slice(0, 2500);
    // Conditional update: a run the drainer just released is not "cancelled"
    // while it is already typing into the terminal.
    expect(body).toMatch(/eq\(schema\.runs\.status, "queued"\)\)\)/);
    expect(body).toContain("409");
    expect(body).toMatch(/run\.requesterUserId !== user\.id && !canManage\(access, user\)/);
  });
});

describe("search", () => {
  it("ignores empty and one-character queries and bounds long ones", () => {
    expect(normaliseQuery(undefined)).toBeNull();
    expect(normaliseQuery("  a ")).toBeNull();
    expect(normaliseQuery("  ab ")).toBe("ab");
    expect(normaliseQuery("x".repeat(500))!.length).toBe(MAX_QUERY);
  });

  it("is scoped to readable rooms and skips deleted messages", () => {
    const src = read("server/api/search.ts");
    expect(src).toContain("readableChannelsWhere(user)");
    expect(src).toContain("isNull(schema.messages.deletedAt)");
    expect(src).toContain("websearch_to_tsquery");
  });
});

describe("DM routing and the preamble", () => {
  it("routes every human post in an agent DM to the agent", () => {
    const src = read("server/api/channels.ts");
    expect(src).toMatch(/if \(channel\.kind === "dm"\) \{\s*const dmAgents/);
  });

  it("tells the agent it is a direct message, on one line", () => {
    const line = channelPreamble({ slug: "dm-abc", bracketedPaste: false, dmFrom: "Dana\nOkafor" });
    expect(line).toBe("[blackhouse] direct message from Dana Okafor (#dm-abc) — reply here.");
    expect(line).not.toContain("\n");
    expect(channelPreamble({ slug: "general", bracketedPaste: true })).toBe(
      "[blackhouse] channel #general — reply here.",
    );
  });

  it("a DM with a destroyed agent leaves the rail", () => {
    const src = read("server/api/channels.ts");
    expect(src).toMatch(/peer\?\.kind === "agent" && peer\.status === "destroyed"/);
  });

  it("DMs refuse membership changes and settings", () => {
    const src = read("server/api/channels.ts");
    expect(src.match(/dmIsFixed\(c\)/g)?.length).toBeGreaterThanOrEqual(4);
  });
});

describe("the rail applies stream frames to the latest rows", () => {
  it("never replaces state with a result computed from the ref snapshot", () => {
    // The ref only catches up on render. Computing from it and then calling
    // setChannelRows(result) wrote stale rows over a list that had just been
    // fetched — under a busy channel, the rail went empty. Frames must be
    // applied as functional updates.
    const src = read("src/components/workspace/workspace-context.tsx");
    expect(src).not.toMatch(/setChannelRows\((result|local)\.rows\)/);
    expect(src).toMatch(/setChannelRows\(\(prev\) => applyActivity\(prev,/);
    expect(src).toMatch(/setChannelRows\(\(prev\) => applyRead\(prev,/);
  });
});

describe("user topics", () => {
  it("cannot be requested by a client", () => {
    expect(parseTopics("user:u-1,workspace")).toEqual(["workspace"]);
  });
});

describe("migration 0006", () => {
  const sqlText = () => read("drizzle/0006_slack_ux.sql");

  it("is registered in the journal after 0005", () => {
    const journal = JSON.parse(read("drizzle/meta/_journal.json")) as {
      entries: Array<{ idx: number; tag: string; when: number }>;
    };
    const e6 = journal.entries.find((e) => e.idx === 6)!;
    const e5 = journal.entries.find((e) => e.idx === 5)!;
    expect(e6.tag).toBe("0006_slack_ux");
    expect(e6.when).toBeGreaterThan(e5.when);
  });

  it("makes DMs private channels with a unique key", () => {
    const s = sqlText();
    expect(s).toContain(`CREATE TYPE "public"."channel_kind" AS ENUM('channel', 'dm')`);
    expect(s).toContain('"channels_dm_key_unique" UNIQUE("dm_key")');
    expect(s).toContain(`CHECK ("kind" = 'channel' OR "is_private")`);
  });

  it("starts humans caught up, so an upgrade does not light every room", () => {
    const s = sqlText();
    const backfill = s.indexOf('UPDATE "channel_members" cm');
    const drop = s.indexOf('DROP COLUMN IF EXISTS "last_read_at"');
    expect(backfill).toBeGreaterThan(-1);
    expect(drop).toBeGreaterThan(backfill);
  });

  it("joins everyone to public channels and nothing private", () => {
    const s = sqlText();
    expect(s).toMatch(
      /WHERE c\."is_private" = false AND c\."is_archived" = false\s+ON CONFLICT DO NOTHING/,
    );
  });

  it("keeps mention uniqueness per subject", () => {
    const s = sqlText();
    expect(s).toContain("message_mentions_exactly_one_subject");
    expect(s).toMatch(
      /"uq_message_mentions" ON "message_mentions" \("message_id","agent_id"\) WHERE agent_id IS NOT NULL/,
    );
    expect(s).toMatch(/"uq_message_mentions_user" .* WHERE user_id IS NOT NULL/);
  });

  it("generates the search vector in SQL with a GIN index", () => {
    const s = sqlText();
    expect(s).toContain(`GENERATED ALWAYS AS (to_tsvector('simple', coalesce("body", ''))) STORED`);
    expect(s).toContain('USING gin ("search_tsv")');
  });
});
