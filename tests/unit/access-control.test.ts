import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  canAddMembers,
  canManage,
  channelViewer,
  decideAttach,
  readableChannelsWhere,
} from "../../server/lib/channel-access.js";
import { isAllowedOrigin } from "../../server/middleware/agent-attach.js";
import {
  mergeEnvVars,
  redactBlueprint,
  redactEnvVars,
} from "../../server/lib/blueprint-secrets.js";
import {
  hashInviteToken,
  inviteState,
  newInviteToken,
  readCookie,
  userCreateGate,
} from "../../server/lib/invites.js";
import { roleSchema } from "../../server/lib/roles.js";

/**
 * Phase 1: who may do what.
 *
 * The rules are pure functions so they can be pinned exhaustively here without
 * a database; the wiring that applies them to routes is asserted on the source,
 * because "the route forgot the middleware" is the failure that matters and a
 * fake-db behavioural test cannot see it.
 */

const read = (p: string) => readFileSync(p, "utf8");
const admin = { id: "a", role: "admin" };
const alice = { id: "u-alice", role: "user" };

describe("decideAttach — who may open an agent's terminal", () => {
  const room = (
    over: Partial<{ isPrivate: boolean; isArchived: boolean; userIsMember: boolean }>,
  ) => ({
    isPrivate: false,
    isArchived: false,
    userIsMember: false,
    ...over,
  });

  it("lets an admin attach to any agent, even one in no channel", () => {
    expect(decideAttach(admin, [])).toBe(true);
  });

  it("refuses a user when the agent is in no channel at all", () => {
    expect(decideAttach(alice, [])).toBe(false);
  });

  it("lets anyone attach to an agent in a public channel", () => {
    expect(decideAttach(alice, [room({})])).toBe(true);
  });

  it("requires membership when the agent is only in private rooms (incl. DMs)", () => {
    expect(decideAttach(alice, [room({ isPrivate: true })])).toBe(false);
    expect(decideAttach(alice, [room({ isPrivate: true, userIsMember: true })])).toBe(true);
  });

  it("ignores archived channels", () => {
    expect(decideAttach(alice, [room({ isArchived: true })])).toBe(false);
  });

  it("is satisfied by any one qualifying room", () => {
    expect(decideAttach(alice, [room({ isPrivate: true }), room({})])).toBe(true);
  });
});

describe("channel management rules", () => {
  it("owner or admin manages; a plain member does not", () => {
    expect(canManage({ isOwner: true }, alice)).toBe(true);
    expect(canManage({ isOwner: false }, admin)).toBe(true);
    expect(canManage({ isOwner: false }, alice)).toBe(false);
  });

  it("anyone may add to a public channel; only members (or admins) to a private one", () => {
    expect(canAddMembers({ isPrivate: false }, { isMember: false }, alice)).toBe(true);
    expect(canAddMembers({ isPrivate: true }, { isMember: false }, alice)).toBe(false);
    expect(canAddMembers({ isPrivate: true }, { isMember: true }, alice)).toBe(true);
    expect(canAddMembers({ isPrivate: true }, { isMember: false }, admin)).toBe(true);
  });

  it("hands the client a viewer block instead of making it re-derive rules", () => {
    expect(channelViewer({ isPrivate: true }, { isMember: true, isOwner: false }, alice)).toEqual({
      isMember: true,
      canManage: false,
      canAddMembers: true,
    });
  });
});

describe("readableChannelsWhere — the one SQL predicate for listing rooms", () => {
  const toSql = (u: { id: string; role: string }) => {
    const pred = readableChannelsWhere(u);
    return pred ? new PgDialect().sqlToQuery(pred) : null;
  };

  it("lets an admin read every channel, but not other people's DMs", () => {
    const q = toSql(admin)!;
    expect(q.sql).toMatch(/"kind" = \$1/);
    expect(q.params[0]).toBe("channel");
    // …or a membership of their own, which is how an admin sees their own DMs.
    expect(q.params).toContain("a");
  });

  it("keeps public rooms and joins private ones on the caller's own membership", () => {
    const q = toSql(alice)!;
    expect(q.sql).toMatch(/"is_private" = \$1/);
    expect(q.sql).toMatch(/exists \(select/i);
    expect(q.sql).toMatch(/"channel_members"\."user_id" = \$\d/);
    // The user filter is a bound parameter carrying the caller's id — the
    // thing a fake-db test could never see go missing.
    expect(q.params).toContain("u-alice");
  });
});

describe("WebSocket origin check (cross-site WebSocket hijacking)", () => {
  const allowed = ["https://bh.example.com"];
  it("allows same-host and the configured public URL", () => {
    expect(isAllowedOrigin("http://localhost:5173", "localhost:5173", allowed)).toBe(true);
    expect(isAllowedOrigin("https://bh.example.com", "internal:3000", allowed)).toBe(true);
  });
  it("refuses another site", () => {
    expect(isAllowedOrigin("https://evil.example", "bh.example.com", allowed)).toBe(false);
    expect(isAllowedOrigin("not a url", "bh.example.com", allowed)).toBe(false);
  });
  it("lets a non-browser client (no Origin) through to the auth check", () => {
    expect(isAllowedOrigin(undefined, "bh.example.com", allowed)).toBe(true);
  });
});

describe("blueprint secrets are write-only", () => {
  it("redacts values but says which keys are set", () => {
    expect(
      redactEnvVars([
        { key: "A", value: "s3cret" },
        { key: "B", value: "" },
      ]),
    ).toEqual([
      { key: "A", isSet: true },
      { key: "B", isSet: false },
    ]);
    const row = redactBlueprint({ id: "x", envVars: [{ key: "A", value: "s3cret" }] });
    expect(JSON.stringify(row)).not.toContain("s3cret");
  });

  it("keeps a stored value when a write names the key without one", () => {
    const existing = [
      { key: "A", value: "keep-me" },
      { key: "B", value: "old" },
    ];
    expect(
      mergeEnvVars(existing, [{ key: "A" }, { key: "B", value: "new" }, { key: "C", value: null }]),
    ).toEqual([
      { key: "A", value: "keep-me" },
      { key: "B", value: "new" },
      { key: "C", value: "" },
    ]);
  });

  it("deletes a key the write leaves out", () => {
    expect(mergeEnvVars([{ key: "A", value: "x" }], [])).toEqual([]);
  });
});

describe("invites", () => {
  it("stores only a hash, and tokens are unguessable and distinct", () => {
    const a = newInviteToken();
    const b = newInviteToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(32);
    expect(hashInviteToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashInviteToken(a)).not.toContain(a);
  });

  it("knows valid, used, expired and unknown", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const later = new Date("2026-01-02T00:00:00Z");
    const earlier = new Date("2025-12-31T00:00:00Z");
    expect(inviteState(null, now)).toBe("unknown");
    expect(inviteState({ usedAt: null, expiresAt: later }, now)).toBe("valid");
    expect(inviteState({ usedAt: earlier, expiresAt: later }, now)).toBe("used");
    expect(inviteState({ usedAt: null, expiresAt: earlier }, now)).toBe("expired");
    expect(inviteState({ usedAt: null, expiresAt: now }, now)).toBe("expired");
  });

  it("gates account creation: server calls and admins pass, HTTP needs an invite", () => {
    expect(userCreateGate({ fromHttp: false, actorRole: null })).toBe("allow");
    expect(userCreateGate({ fromHttp: true, actorRole: "admin" })).toBe("allow");
    expect(userCreateGate({ fromHttp: true, actorRole: "user" })).toBe("needs-invite");
    expect(userCreateGate({ fromHttp: true, actorRole: undefined })).toBe("needs-invite");
  });

  it("reads the invite cookie out of a Cookie header", () => {
    expect(readCookie("a=1; bh_invite=tok%2D1; b=2", "bh_invite")).toBe("tok-1");
    expect(readCookie("a=1", "bh_invite")).toBeNull();
    expect(readCookie(undefined, "bh_invite")).toBeNull();
  });

  it("only two roles exist", () => {
    expect(roleSchema.safeParse("admin").success).toBe(true);
    expect(roleSchema.safeParse("user").success).toBe(true);
    expect(roleSchema.safeParse("owner").success).toBe(false);
  });
});

describe("wiring — the routes actually apply the rules", () => {
  it("agent lifecycle is admin-only", () => {
    const src = read("server/api/agents.ts");
    for (const route of [
      '.post("/",',
      '.post("/:id/start",',
      '.post("/:id/stop",',
      '.post("/:id/restart",',
    ]) {
      const at = src.indexOf(route);
      expect(at, route).toBeGreaterThan(-1);
      expect(src.slice(at, at + 120), route).toContain("adminMiddleware");
    }
    expect(src).toMatch(/\.delete\("\/:id", authMiddleware, adminMiddleware/);
  });

  it("raw injection has the terminal's gate", () => {
    const src = read("server/api/agents.ts");
    const inject = src.slice(src.indexOf('.post("/:id/inject"'));
    expect(inject.slice(0, 600)).toContain("canAttachAgent");
  });

  it("terminal and browser sockets authenticate on the upgrade request", () => {
    for (const file of ["server/ws/terminal.ts", "server/ws/browser.ts"]) {
      const src = read(file);
      expect(src, file).toMatch(
        /"\/:agentId",\s*authMiddleware,\s*requireAgentAttach,\s*upgradeWebSocket/,
      );
      expect(src, file).not.toContain('c.req.query("token")');
    }
    expect(read("server/proxy/ide.ts")).toContain("requireAgentAttach");
    expect(read("server/lib/agent-ws-auth.ts")).not.toMatch(/token\??:\s*string/);
  });

  it("the client never tries to read the httpOnly session cookie", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : [];
      });
    for (const file of walk("src")) {
      const src = read(file);
      expect(src, file).not.toContain("document.cookie");
      expect(src, file).not.toMatch(/\?token=/);
    }
  });

  it("blueprints (and their env vars) are admin-only and redacted", () => {
    const src = read("server/api/settings.ts");
    expect(src).toMatch(/\.get\("\/blueprints", adminMiddleware/);
    expect(src).toContain("rows.map(redactBlueprint)");
    expect(src).toMatch(/\.get\("\/blueprints\/:id\/build-status", adminMiddleware/);
  });

  it("dispatch decisions and the dispatch list respect channel access", () => {
    const src = read("server/api/dispatches.ts");
    expect(src).toContain("readableChannelsWhere");
    expect(src.match(/canDecide\(/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("an agent cannot read or dispatch into rooms it is not in", () => {
    const src = read("server/api/agent-runtime.ts");
    const readRoute = src.slice(src.indexOf('.get("/channels/:key/messages"'));
    expect(readRoute.slice(0, 800)).toContain("resolveWritableChannel");
    const mention = src.slice(src.indexOf('.post("/mention"'));
    expect(mention.slice(0, 3000)).toContain("is not a member of");
  });

  it("public sign-up is off and account creation is gated", () => {
    const src = read("server/lib/auth.ts");
    expect(src).toContain("disableSignUp: true");
    expect(src).toContain("userCreateGate");
    expect(read("server/api/settings.ts")).toContain("auth.api.createUser");
    expect(read("server/api/settings.ts")).not.toMatch(/auth\.api\.signUpEmail\(/);
  });

  it("the known-password test user only exists when asked for", () => {
    const src = read("server/db/seed.ts");
    expect(src).toContain('process.env.BLACKHOUSE_SEED_TEST_USER === "1"');
  });
});

describe("migration 0004", () => {
  const sqlText = () => read("drizzle/0004_invites_roles.sql");
  it("is registered in the journal", () => {
    const journal = JSON.parse(read("drizzle/meta/_journal.json")) as {
      entries: Array<{ idx: number; tag: string }>;
    };
    expect(journal.entries.find((e) => e.idx === 4)?.tag).toBe("0004_invites_roles");
  });
  it("creates invites with a hashed, unique token and a constrained role", () => {
    expect(sqlText()).toContain('CREATE TABLE IF NOT EXISTS "invites"');
    expect(sqlText()).toContain('"invites_token_hash_unique" UNIQUE("token_hash")');
    expect(sqlText()).toContain(`CHECK ("role" IN ('user', 'admin'))`);
  });
  it("backfills user.role to the least privilege before pinning it", () => {
    const s = sqlText();
    const backfill = s.indexOf(`UPDATE "user" SET "role" = 'user'`);
    const notNull = s.indexOf('ALTER COLUMN "role" SET NOT NULL');
    expect(backfill).toBeGreaterThan(-1);
    expect(notNull).toBeGreaterThan(backfill);
    expect(s).toContain('"user_role_valid"');
  });
});
