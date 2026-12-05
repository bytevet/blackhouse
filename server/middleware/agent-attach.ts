import { createMiddleware } from "hono/factory";
import type { AuthEnv } from "./auth.js";
import { canAttachAgent } from "../lib/channel-access.js";
import { auth } from "../lib/auth.js";

/**
 * Is this browser Origin allowed to open a socket onto an agent?
 *
 * WebSockets are not covered by CORS, so without this a page on any site the
 * user visits could open `wss://<blackhouse>/api/terminal/<id>` and the browser
 * would attach the session cookie (cross-site WebSocket hijacking). Allowed:
 * the request's own host, the public URL, and Better Auth's trusted origins.
 * A request with no Origin is not a browser and carries no ambient cookie risk.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  host: string | undefined,
  allowed: string[],
): boolean {
  if (!origin) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (host && parsed.host === host) return true;
  return allowed.some((a) => {
    try {
      return new URL(a).origin === parsed.origin;
    } catch {
      return false;
    }
  });
}

function allowedOrigins(): string[] {
  const list = [process.env.BETTER_AUTH_URL ?? "http://localhost:3000"];
  const trusted = (auth.options as { trustedOrigins?: unknown }).trustedOrigins;
  if (Array.isArray(trusted))
    list.push(...trusted.filter((t): t is string => typeof t === "string"));
  return list;
}

/**
 * The gate for everything that is a keyboard or screen onto an agent's
 * container: terminal, browser stream, IDE. Runs after `authMiddleware` on the
 * HTTP request (the upgrade, for sockets), so a refusal is a plain 403 before
 * any socket exists. Param `:agentId` or `:id`.
 */
export const requireAgentAttach = createMiddleware<AuthEnv>(async (c, next) => {
  if (!isAllowedOrigin(c.req.header("origin"), c.req.header("host"), allowedOrigins())) {
    return c.json({ error: "Origin not allowed" }, 403);
  }
  const agentId = c.req.param("agentId") ?? c.req.param("id");
  if (!agentId) return c.json({ error: "Agent not found" }, 404);
  const user = c.get("session").user;
  if (!(await canAttachAgent(agentId, user))) {
    return c.json({ error: "You don't share a channel with this agent" }, 403);
  }
  await next();
});
