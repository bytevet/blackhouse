import { Hono } from "hono";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { adminMiddleware, type AuthEnv } from "../middleware/auth.js";
import { auth } from "../lib/auth.js";
import { roleSchema } from "../lib/roles.js";
import {
  findInvite,
  hashInviteToken,
  INVITE_COOKIE,
  inviteState,
  markInviteUsedBy,
  consumeInvite,
  MAX_INVITE_HOURS,
  newInviteToken,
} from "../lib/invites.js";

/** Where an invite link points. The SPA route `/invite/:token` renders the form. */
function inviteUrl(token: string): string {
  const base = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}/invite/${token}`;
}

/**
 * Admin side: `/api/settings/invites`.
 */
export const adminInvites = new Hono<AuthEnv>()
  .get("/", adminMiddleware, async (c) => {
    const rows = await db
      .select({
        id: schema.invites.id,
        role: schema.invites.role,
        note: schema.invites.note,
        expiresAt: schema.invites.expiresAt,
        usedAt: schema.invites.usedAt,
        createdAt: schema.invites.createdAt,
        usedByName: schema.user.name,
      })
      .from(schema.invites)
      .leftJoin(schema.user, eq(schema.invites.usedBy, schema.user.id))
      .orderBy(desc(schema.invites.createdAt))
      .limit(200);
    return c.json(rows.map((r) => ({ ...r, state: inviteState(r) })));
  })

  /** Create a link. The URL (with its token) is returned this once and never again. */
  .post("/", adminMiddleware, async (c) => {
    const parsed = z
      .object({
        role: roleSchema.default("user"),
        expiresInHours: z.number().int().min(1).max(MAX_INVITE_HOURS).default(72),
        note: z.string().max(200).optional().nullable(),
      })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, 400);
    }
    const token = newInviteToken();
    const [row] = await db
      .insert(schema.invites)
      .values({
        tokenHash: hashInviteToken(token),
        role: parsed.data.role,
        note: parsed.data.note ?? null,
        createdBy: c.get("session").user.id,
        expiresAt: new Date(Date.now() + parsed.data.expiresInHours * 3600_000),
      })
      .returning();
    return c.json(
      { id: row.id, role: row.role, expiresAt: row.expiresAt, url: inviteUrl(token) },
      201,
    );
  })

  .delete("/:id", adminMiddleware, async (c) => {
    await db
      .delete(schema.invites)
      .where(eq(schema.invites.id, c.req.param("id")!))
      .catch(() => null);
    return c.json({ ok: true });
  });

const acceptSchema = z.object({
  name: z.string().trim().min(1).max(120),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(32)
    // Better Auth's username() plugin allows letters, digits, `_` and `.`; no `-`.
    .regex(/^[a-z0-9][a-z0-9_]*$/, "Username must be lowercase letters, digits or _"),
  password: z.string().min(8).max(200),
  email: z.string().email().optional(),
});

/**
 * Public side: `/api/invites`. No session — the token is the credential.
 */
export const publicInvites = new Hono()
  .get("/:token", async (c) => {
    const row = await findInvite(c.req.param("token")!);
    const state = inviteState(row);
    return c.json({ state, role: state === "valid" ? row!.role : null });
  })

  /** Accept with a username and password. Creates the account and signs it in. */
  .post("/:token/accept", async (c) => {
    const token = c.req.param("token")!;
    const parsed = acceptSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, 400);
    }
    const input = parsed.data;

    if (inviteState(await findInvite(token)) !== "valid") {
      return c.json({ error: "This invite link is no longer valid" }, 410);
    }

    // A username that matches an agent handle would make `@name` ambiguous.
    const [takenUser] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.username, input.username))
      .limit(1);
    const [takenAgent] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.handle, input.username))
      .limit(1);
    if (takenUser || takenAgent) return c.json({ error: "That username is taken" }, 409);

    const email = (input.email ?? `${input.username}@users.blackhouse.local`).toLowerCase();
    const [takenEmail] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.email, email))
      .limit(1);
    if (takenEmail) return c.json({ error: "An account with that email already exists" }, 409);

    const invite = await consumeInvite(token);
    if (!invite) return c.json({ error: "This invite link is no longer valid" }, 410);

    let userId: string;
    try {
      const created = await auth.api.createUser({
        body: {
          name: input.name,
          email,
          password: input.password,
          role: invite.role,
          data: { username: input.username, displayUsername: input.username },
        },
      });
      userId = created.user.id;
    } catch (err) {
      // Give the link back: the person did nothing wrong that should burn it.
      await db.update(schema.invites).set({ usedAt: null }).where(eq(schema.invites.id, invite.id));
      return c.json(
        { error: err instanceof Error ? err.message : "Could not create the account" },
        400,
      );
    }
    await markInviteUsedBy(invite.id, userId);

    // Sign the new account in and pass Better Auth's session cookie through.
    const signIn = await auth.api.signInUsername({
      body: { username: input.username, password: input.password },
      asResponse: true,
    });
    const res = c.json({ ok: true }, 201);
    for (const cookie of signIn.headers.getSetCookie()) res.headers.append("set-cookie", cookie);
    return res;
  })

  /**
   * Accept with GitHub: park the token in a short-lived cookie, then the client
   * starts the OAuth flow. The user-create hook claims it on the way back.
   * SameSite=Lax is what lets it ride the top-level redirect from GitHub.
   */
  .post("/:token/github", async (c) => {
    const token = c.req.param("token")!;
    if (inviteState(await findInvite(token)) !== "valid") {
      return c.json({ error: "This invite link is no longer valid" }, 410);
    }
    const secure = (process.env.BETTER_AUTH_URL ?? "").startsWith("https:") ? "; Secure" : "";
    c.header(
      "set-cookie",
      `${INVITE_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`,
    );
    return c.json({ ok: true });
  });
