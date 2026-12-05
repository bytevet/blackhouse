import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin, username } from "better-auth/plugins";
import { eq, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { consumeInvite, INVITE_COOKIE, readCookie, userCreateGate } from "./invites.js";

/** Invites claimed during an OAuth create, waiting for the user id to exist. */
const pendingInviteByEmail = new Map<string, string>();

/** A username nobody has, derived from a GitHub login. */
async function freeUsername(base: string): Promise<string> {
  // GitHub logins may contain `-`, which Better Auth's username() plugin rejects.
  const clean =
    base
      .toLowerCase()
      .replace(/-/g, "_")
      .replace(/[^a-z0-9_]/g, "") || "user";
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? clean : `${clean}_${Math.random().toString(16).slice(2, 6)}`;
    const [taken] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.username, candidate))
      .limit(1);
    if (!taken) return candidate;
  }
  return `${clean}_${Date.now().toString(36)}`;
}

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
  }),
  emailAndPassword: {
    enabled: true,
    // Invite-only. Accounts are made by an admin, or by accepting an invite
    // link (`api/invites.ts`), both of which call `auth.api.createUser`
    // server-side.
    disableSignUp: true,
  },
  socialProviders: {
    github: {
      clientId: process.env.GITHUB_CLIENT_ID!,
      clientSecret: process.env.GITHUB_CLIENT_SECRET!,
      mapProfileToUser: (profile) => ({
        username: String(profile.login ?? "")
          .toLowerCase()
          .replace(/-/g, "_"),
      }),
    },
  },
  databaseHooks: {
    user: {
      create: {
        /**
         * The single gate on account creation. See `userCreateGate` for the
         * rule; an HTTP create without an admin session must present a valid
         * invite cookie, which is claimed atomically here and decides the role.
         */
        before: async (user, ctx) => {
          const request = ctx?.request;
          const actor = (ctx?.context as { session?: { user?: { role?: string } } } | undefined)
            ?.session?.user;
          const gate = userCreateGate({ fromHttp: Boolean(request), actorRole: actor?.role });

          const data: typeof user = { ...user };
          if (typeof data.username === "string" && data.username) {
            data.username = await freeUsername(data.username);
          }
          if (gate === "allow") return { data };

          const token = readCookie(request?.headers.get("cookie"), INVITE_COOKIE);
          const invite = token ? await consumeInvite(token) : null;
          if (!invite) {
            throw new APIError("FORBIDDEN", {
              message: "Blackhouse is invite-only. Ask an admin for an invite link.",
            });
          }
          pendingInviteByEmail.set(user.email.toLowerCase(), invite.id);
          return { data: { ...data, role: invite.role } };
        },
        after: async (user) => {
          // A new person starts in every public channel, caught up — the same
          // state migration 0006 put existing people in.
          await db.execute(sql`
            INSERT INTO channel_members (channel_id, user_id, role, cursor_seq)
            SELECT c.id, ${user.id}, 'member',
                   COALESCE((SELECT max(m.seq) FROM messages m WHERE m.channel_id = c.id), 0)
            FROM channels c
            WHERE c.is_private = false AND c.is_archived = false
            ON CONFLICT DO NOTHING`);

          const inviteId = pendingInviteByEmail.get(user.email.toLowerCase());
          if (!inviteId) return;
          pendingInviteByEmail.delete(user.email.toLowerCase());
          await db
            .update(schema.invites)
            .set({ usedBy: user.id })
            .where(eq(schema.invites.id, inviteId));
        },
      },
    },
  },
  plugins: [admin(), username()],
});
