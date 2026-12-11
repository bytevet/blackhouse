import { describe, it, expect } from "vitest";
import { shouldNotify, type NotifyDecisionInput } from "../../src/lib/notify";
import {
  applyActivity,
  applyRead,
  attentionTotal,
  documentTitle,
} from "../../src/components/workspace/unread";
import type { ChannelRow } from "../../src/components/channel/channel-mapping";
import { Snippet } from "../../src/components/workspace/search-palette";

const base: NotifyDecisionInput = {
  optedIn: true,
  permission: "granted",
  documentVisible: true,
  activeChannelId: "other",
  channelId: "room",
};

describe("shouldNotify", () => {
  it("notifies when opted in, granted, and the room is not on screen", () => {
    expect(shouldNotify(base)).toBe(true);
  });

  it("never notifies without the per-device opt-in", () => {
    expect(shouldNotify({ ...base, optedIn: false })).toBe(false);
  });

  it("never notifies without browser permission", () => {
    expect(shouldNotify({ ...base, permission: "default" })).toBe(false);
    expect(shouldNotify({ ...base, permission: "denied" })).toBe(false);
    expect(shouldNotify({ ...base, permission: "unsupported" })).toBe(false);
  });

  it("stays quiet for the room you are looking at", () => {
    expect(shouldNotify({ ...base, activeChannelId: "room" })).toBe(false);
  });

  it("notifies for the open room when the tab is hidden", () => {
    expect(shouldNotify({ ...base, activeChannelId: "room", documentVisible: false })).toBe(true);
  });

  it("notifies on a route that is not a room", () => {
    expect(shouldNotify({ ...base, activeChannelId: null })).toBe(true);
  });
});

function row(id: string, extra: Partial<ChannelRow> = {}): ChannelRow {
  return {
    id,
    slug: id,
    name: id,
    autoApproveDispatch: false,
    isPrivate: false,
    joined: true,
    unreadCount: 0,
    mentionCount: 0,
    ...extra,
  };
}

describe("unread reducer", () => {
  it("bumps unread, and mentions only when the frame says so", () => {
    let { rows } = applyActivity([row("a")], { channelId: "a", seq: 5 }, null);
    expect(rows[0]).toMatchObject({ unreadCount: 1, mentionCount: 0, latestSeq: 5 });
    ({ rows } = applyActivity(rows, { channelId: "a", seq: 6, mentionsYou: true }, null));
    expect(rows[0]).toMatchObject({ unreadCount: 2, mentionCount: 1 });
  });

  it("does not bump the room that is open and visible", () => {
    const { rows } = applyActivity([row("a")], { channelId: "a", seq: 5 }, "a");
    expect(rows[0].unreadCount).toBe(0);
    expect(rows[0].latestSeq).toBe(5);
  });

  it("ignores a replayed frame", () => {
    const first = applyActivity([row("a")], { channelId: "a", seq: 5 }, null).rows;
    const again = applyActivity(first, { channelId: "a", seq: 5 }, null).rows;
    expect(again[0].unreadCount).toBe(1);
  });

  it("asks for a refetch for a room it has never seen", () => {
    expect(applyActivity([row("a")], { channelId: "b", seq: 1 }, null).stale).toBe(true);
  });

  it("clears on a read that reaches the newest known seq", () => {
    const bumped = applyActivity([row("a")], { channelId: "a", seq: 9, mentionsYou: true }, null);
    const { rows, stale } = applyRead(bumped.rows, { channelId: "a", seq: 9 });
    expect(rows[0]).toMatchObject({ unreadCount: 0, mentionCount: 0, lastReadSeq: 9 });
    expect(stale).toBe(false);
  });

  it("leaves a partial read for the refetch", () => {
    const bumped = applyActivity([row("a")], { channelId: "a", seq: 9 }, null);
    const { rows, stale } = applyRead(bumped.rows, { channelId: "a", seq: 4 });
    expect(rows[0].unreadCount).toBe(1);
    expect(stale).toBe(true);
  });

  it("totals mentions (DM unread counts as mentions) for the title", () => {
    const rows = [
      row("a", { unreadCount: 7, mentionCount: 0 }),
      row("dm", { kind: "dm", unreadCount: 2, mentionCount: 2 }),
      row("b", { mentionCount: 1, unreadCount: 3 }),
      row("c", { joined: false, mentionCount: 4 }),
    ];
    expect(attentionTotal(rows)).toBe(3);
    expect(documentTitle("Blackhouse", 3)).toBe("(3) Blackhouse");
    expect(documentTitle("Blackhouse", 0)).toBe("Blackhouse");
  });
});

describe("search snippet", () => {
  it("is split on the mark tags, never parsed as HTML", () => {
    const out = Snippet({ text: "a <mark>hit</mark> <img src=x onerror=alert(1)>" });
    const parts = (out.props as { children: Array<{ type: string; props: { children: string } }> })
      .children;
    expect(parts.map((p) => [p.type, p.props.children])).toEqual([
      ["span", "a "],
      ["mark", "hit"],
      ["span", " <img src=x onerror=alert(1)>"],
    ]);
  });
});
