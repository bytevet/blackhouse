import "dotenv/config";
import pg from "pg";
import type { Page } from "@playwright/test";
import { createAgent, getBaseUrl, type AgentSummary } from "./helpers";

/**
 * Real-data setup for UI specs.
 *
 * The channel and dispatch specs used to assert against `mock-data.ts` (a
 * `#backend` room, `@reviewer`, a pending card from "Dana Okafor"). The page
 * reads the API now, so those fixtures were pinning a mock nobody renders.
 * These helpers build the same situations out of real rows, each test with
 * its own uniquely named room so runs never share state.
 */

const rand = () => Math.random().toString(36).slice(2, 8);

async function api<T>(
  page: Page,
  method: "get" | "post" | "put" | "delete",
  path: string,
  data?: unknown,
): Promise<T> {
  const res = await page.request[method](`${getBaseUrl()}${path}`, {
    data,
    failOnStatusCode: false,
  });
  if (!res.ok())
    throw new Error(`${method.toUpperCase()} ${path} → ${res.status()} ${await res.text()}`);
  return (await res.json()) as T;
}

export interface Room {
  id: string;
  slug: string;
  topic: string;
}

/** A fresh public room owned by the signed-in user, with a recognisable topic. */
export async function createRoom(page: Page, opts: { isPrivate?: boolean } = {}): Promise<Room> {
  const slug = `e2e-room-${rand()}`;
  const topic = `Topic for ${slug}`;
  const row = await api<{ id: string; slug: string }>(page, "post", "/api/channels", {
    slug,
    topic,
    isPrivate: opts.isPrivate ?? false,
  });
  return { id: row.id, slug: row.slug, topic };
}

export async function addAgentToRoom(page: Page, room: Room, agentId: string): Promise<void> {
  await api(page, "post", `/api/channels/${room.slug}/members`, { agentId });
}

/** Create an agent (admin) and put it in the room. It is never started, so mentions queue. */
export async function agentInRoom(
  page: Page,
  room: Room,
  handlePrefix = "e2e",
): Promise<AgentSummary> {
  const agent = await createAgent(page, { handle: `${handlePrefix}-${rand()}` });
  await addAgentToRoom(page, room, agent.id);
  return agent;
}

export async function deleteRoom(page: Page, room: Room): Promise<void> {
  await page.request
    .delete(`${getBaseUrl()}/api/channels/${room.slug}`, { failOnStatusCode: false })
    .catch(() => {});
}

/**
 * An agent's bearer token, read from the database. The API never returns it —
 * it is issued to the container — so specs that act *as* an agent (filing a
 * dispatch request) read it the way the container receives it: from the row.
 */
export async function agentToken(agentId: string): Promise<string> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required for specs that act as an agent");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const res = await client.query<{ agent_token: string }>(
      "select agent_token from agents where id = $1",
      [agentId],
    );
    const token = res.rows[0]?.agent_token;
    if (!token) throw new Error(`agent ${agentId} has no token`);
    return token;
  } finally {
    await client.end();
  }
}

/** File a real dispatch request as `from`, through the same endpoint the MCP tool uses. */
export async function fileDispatch(
  page: Page,
  from: AgentSummary,
  toHandle: string,
  room: Room,
  prompt: string,
): Promise<{ dispatchId: string }> {
  const token = await agentToken(from.id);
  const res = await page.request.post(`${getBaseUrl()}/api/agent-runtime/mention`, {
    headers: { Authorization: `Bearer ${token}`, "X-Blackhouse-Agent": from.id },
    data: { channel: room.slug, handle: toHandle, prompt },
    failOnStatusCode: false,
  });
  if (!res.ok()) throw new Error(`dispatch → ${res.status()} ${await res.text()}`);
  return (await res.json()) as { dispatchId: string };
}
