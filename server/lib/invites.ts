import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import type { Role } from "./roles.js";

/**
 * Invite links: the only way a new person gets an account.
 *
 * A link carries a random token; the database keeps only its sha256, so a
 * leaked table does not leak usable invites. Links are single-use and expire.
 */

/** The cookie that carries an invite across the GitHub OAuth round trip. */
export const INVITE_COOKIE = "bh_invite";
/** Upper bound on how long a link may live (30 days). */
export const MAX_INVITE_HOURS = 720;

export function newInviteToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type InviteState = "valid" | "used" | "expired" | "unknown";

/** Pure: what a row (or its absence) means right now. */
export function inviteState(
  row: { usedAt: Date | null; expiresAt: Date } | null | undefined,
  now = new Date(),
): InviteState {
  if (!row) return "unknown";
  if (row.usedAt) return "used";
  if (row.expiresAt.getTime() <= now.getTime()) return "expired";
  return "valid";
}

export async function findInvite(token: string) {
  const [row] = await db
    .select()
    .from(schema.invites)
    .where(eq(schema.invites.tokenHash, hashInviteToken(token)))
    .limit(1);
  return row ?? null;
}

/**
 * Atomically claim an invite: one UPDATE that only matches an unused,
 * unexpired row, so two people racing the same link cannot both get in.
 * Returns the invite's role, or null if it was not claimable.
 */
export async function consumeInvite(token: string): Promise<{ id: string; role: Role } | null> {
  const [row] = await db
    .update(schema.invites)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(schema.invites.tokenHash, hashInviteToken(token)),
        isNull(schema.invites.usedAt),
        gt(schema.invites.expiresAt, sql`now()`),
      ),
    )
    .returning({ id: schema.invites.id, role: schema.invites.role });
  if (!row) return null;
  return { id: row.id, role: row.role === "admin" ? "admin" : "user" };
}

/** Record who used a claimed invite, once their account exists. */
export async function markInviteUsedBy(inviteId: string, userId: string) {
  await db.update(schema.invites).set({ usedBy: userId }).where(eq(schema.invites.id, inviteId));
}

/** Read one cookie out of a raw Cookie header. */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Pure: may this user-create go ahead, and does it need an invite?
 *
 * - No HTTP request behind it → a trusted server-side call (`auth.api.createUser`
 *   from the admin route, the invite-accept route, or the seed). Allowed.
 * - An admin's own session → the admin plugin's create-user endpoint. Allowed.
 * - Anything else over HTTP — in practice a first GitHub sign-in — needs an
 *   invite. Public email sign-up never reaches here: it is disabled outright.
 */
export function userCreateGate(input: {
  fromHttp: boolean;
  actorRole: string | null | undefined;
}): "allow" | "needs-invite" {
  if (!input.fromHttp) return "allow";
  if (input.actorRole === "admin") return "allow";
  return "needs-invite";
}
