/**
 * The Channel View's HTTP surface.
 *
 * Plain `fetch` rather than the `hono/client` RPC wrapper, and the reason is
 * concrete: the channel and dispatch routes parse their bodies by hand
 * (`await c.req.json()` + `safeParse`) instead of going through `zValidator`,
 * so hono infers no request type for them and `$post({ json })` does not
 * type-check. `unwrap`/`ApiError` from `@/lib/api` are still used, so failures
 * surface with a status code the UI can act on.
 */

import { ApiError } from "@/lib/api";
import type { InjectionMode } from "@/db/schema";
import type {
  AgentRow,
  ArtifactRow,
  ChannelMemberRow,
  ChannelRow,
  DispatchRow,
  MessageRow,
} from "./channel-mapping";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    ...init,
    headers: init.body ? { "Content-Type": "application/json", ...init.headers } : init.headers,
  });

  if (!response.ok) {
    // The API answers errors as `{ error }`; fall back to the raw text so a
    // proxy's HTML error page still reaches the user as *something*.
    const text = await response.text().catch(() => response.statusText);
    let message = text || response.statusText;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed?.error) message = parsed.error;
    } catch {
      /* not JSON — keep the raw text */
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as T;
}

const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body) });

// --- Channels -------------------------------------------------------------

export function fetchChannels(signal?: AbortSignal): Promise<ChannelRow[]> {
  return request<ChannelRow[]>("/api/channels", { signal });
}

/** Archived rooms, for the "Browse channels" dialog. */
export function fetchArchivedChannels(signal?: AbortSignal): Promise<ChannelRow[]> {
  return request<ChannelRow[]>("/api/channels?archived=1", { signal });
}

/**
 * Move the read cursor forward (default: the newest message). Reading a public
 * channel you have not joined joins it.
 */
export function markChannelRead(key: string, seq?: number): Promise<{ ok: boolean; seq: number }> {
  return request(`/api/channels/${encodeURIComponent(key)}/read`, {
    method: "POST",
    ...json(seq === undefined ? {} : { seq }),
  });
}

/** Join a public channel, caught up to now. */
export function joinChannel(key: string): Promise<{ ok: boolean }> {
  return request(`/api/channels/${encodeURIComponent(key)}/join`, { method: "POST", ...json({}) });
}

// --- Direct messages --------------------------------------------------------

export interface DmCandidatePerson {
  id: string;
  name: string;
  username: string | null;
}

export interface DmCandidateAgent {
  id: string;
  handle: string;
  displayName: string;
  status: string;
  activity: string;
}

export interface DmCandidates {
  people: DmCandidatePerson[];
  agents: DmCandidateAgent[];
}

/** Everyone you could DM: every other person, and every live agent. */
export function fetchDmCandidates(signal?: AbortSignal): Promise<DmCandidates> {
  return request<DmCandidates>("/api/dms/candidates", { signal });
}

/** Get or create the DM with one person or one agent. */
export function openDm(
  target: { userId: string } | { agentId: string },
): Promise<{ id: string; slug: string; created: boolean }> {
  return request("/api/dms", { method: "POST", ...json(target) });
}

// --- Search -------------------------------------------------------------------

export interface SearchResult {
  id: string;
  seq: number | string;
  channelId: string;
  channelSlug: string;
  channelKind: "channel" | "dm";
  authorKind: "user" | "agent" | "system";
  authorName: string | null;
  createdAt: string;
  /** Plain text with `<mark>…</mark>` around hits. Never rendered as HTML. */
  snippet: string;
}

export function searchMessages(
  q: string,
  options: { channelId?: string; signal?: AbortSignal } = {},
): Promise<{ results: SearchResult[] }> {
  const query = new URLSearchParams({ q });
  if (options.channelId) query.set("channel", options.channelId);
  return request(`/api/search?${query}`, options.signal ? { signal: options.signal } : {});
}

/** `viewer` on `GET /api/channels/:key` — what the signed-in user may do here. */
export interface ChannelViewer {
  isMember: boolean;
  /** Owner or admin: rename, archive, delete, member roles, enabling auto-approve. */
  canManage: boolean;
  canAddMembers: boolean;
}

export type ChannelDetail = ChannelRow & {
  members: ChannelMemberRow[];
  isArchived?: boolean;
  /** Absent only in the optimistic copy written after a toggle, before the refetch. */
  viewer?: ChannelViewer;
};

export function fetchChannel(key: string, signal?: AbortSignal): Promise<ChannelDetail> {
  return request<ChannelDetail>(`/api/channels/${encodeURIComponent(key)}`, { signal });
}

export interface CreateChannelInput {
  slug: string;
  gitRepoUrl?: string | null;
  gitBranch?: string | null;
  isPrivate?: boolean;
}

export function createChannel(input: CreateChannelInput): Promise<ChannelRow> {
  return request<ChannelRow>("/api/channels", { method: "POST", ...json(input) });
}

/** Rename, re-slug or re-topic. Owner or admin; `#general` cannot be re-slugged (409). */
export function updateChannel(
  key: string,
  input: { name?: string; slug?: string; topic?: string | null },
): Promise<ChannelRow & { isArchived?: boolean }> {
  return request(`/api/channels/${encodeURIComponent(key)}`, { method: "PATCH", ...json(input) });
}

export function archiveChannel(key: string, archived: boolean): Promise<ChannelRow> {
  return request<ChannelRow>(
    `/api/channels/${encodeURIComponent(key)}/${archived ? "archive" : "unarchive"}`,
    { method: "POST", ...json({}) },
  );
}

export function deleteChannel(key: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/api/channels/${encodeURIComponent(key)}`, {
    method: "DELETE",
  });
}

/** Promote or demote a human member. Owner or admin. */
export function setChannelMemberRole(
  key: string,
  memberId: string,
  role: "owner" | "member",
): Promise<unknown> {
  return request(
    `/api/channels/${encodeURIComponent(key)}/members/${encodeURIComponent(memberId)}`,
    { method: "PATCH", ...json({ role }) },
  );
}

// --- Members ---------------------------------------------------------------

/** A human in a channel, as the members dialog renders them. */
export interface ChannelPerson {
  memberId: string;
  id: string;
  name: string;
  email: string;
  /** Workspace role — `admin`, or null for an ordinary member. */
  role: string | null;
}

/** An agent in a channel. Carries both state signals, like every other surface. */
export interface ChannelAgentMember {
  memberId: string;
  id: string;
  handle: string;
  displayName: string;
  status: string;
  activity: string;
  statusLine: string | null;
}

export interface ChannelMembers {
  people: ChannelPerson[];
  agents: ChannelAgentMember[];
}

export function fetchChannelMembers(key: string, signal?: AbortSignal): Promise<ChannelMembers> {
  return request<ChannelMembers>(`/api/channels/${encodeURIComponent(key)}/members`, { signal });
}

export interface MemberCandidates {
  people: Array<{ id: string; name: string; email: string }>;
  agents: Array<{ id: string; handle: string; displayName: string }>;
}

export function fetchMemberCandidates(
  key: string,
  signal?: AbortSignal,
): Promise<MemberCandidates> {
  return request<MemberCandidates>(`/api/channels/${encodeURIComponent(key)}/members/candidates`, {
    signal,
  });
}

export function addChannelMember(
  key: string,
  input: { userId: string } | { agentId: string },
): Promise<unknown> {
  return request(`/api/channels/${encodeURIComponent(key)}/members`, {
    method: "POST",
    ...json(input),
  });
}

export function removeChannelMember(key: string, memberId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(
    `/api/channels/${encodeURIComponent(key)}/members/${encodeURIComponent(memberId)}`,
    { method: "DELETE" },
  );
}

export function setAutoApprove(key: string, enabled: boolean): Promise<ChannelRow> {
  return request<ChannelRow>(`/api/channels/${encodeURIComponent(key)}/auto-approve`, {
    method: "PUT",
    ...json({ enabled }),
  });
}

/**
 * `owner/repo` → a real URL, because the server validates `gitRepoUrl` with
 * `z.string().url()` while the create dialog asks for the short form. Anything
 * that is neither is dropped rather than sent — a 400 on channel creation
 * because of an optional field would be baffling.
 */
export function normaliseRepoUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[\w.-]+\/[\w.-]+$/.test(value)) return `https://github.com/${value}`;
  return null;
}

// --- Transcript -----------------------------------------------------------

export interface MessagePage {
  /** Newest first, as the keyset endpoint returns them. */
  messages: MessageRow[];
  hasMore: boolean;
  /** `<ISO>,<id>` — opaque. Pass it back verbatim as `before`. */
  nextCursor: string | null;
}

export function fetchMessages(
  key: string,
  options: { limit?: number; before?: string | null; signal?: AbortSignal } = {},
): Promise<MessagePage> {
  const query = new URLSearchParams();
  if (options.limit) query.set("limit", String(options.limit));
  // Verbatim: the cursor is `(createdAt, id)` and re-encoding it as an offset
  // double-renders rows in a channel that appends while you scroll.
  if (options.before) query.set("before", options.before);
  const suffix = query.toString() ? `?${query}` : "";
  return request<MessagePage>(
    `/api/channels/${encodeURIComponent(key)}/messages${suffix}`,
    options.signal ? { signal: options.signal } : {},
  );
}

/** One entry of the post response's `dispatched[]` — the server's routing verdict. */
export interface DispatchOutcome {
  agentId: string;
  runId: string;
  queued: boolean;
  /** Why it was queued, in the server's words. Distinguishes "busy" from "not
   *  running" from "paused", which read very differently to a user. */
  reason?: string;
}

export interface PostMessageResult {
  message: MessageRow;
  dispatched: DispatchOutcome[];
  /**
   * Handles that were mentioned but are not in this channel, so nothing was
   * dispatched to them. The message still posted — losing what someone typed
   * over a membership detail would be worse than telling them about it.
   */
  notMembers?: string[];
}

export function postMessage(
  key: string,
  input: { body: string; mode: InjectionMode; requestId: string },
): Promise<PostMessageResult> {
  return request<PostMessageResult>(`/api/channels/${encodeURIComponent(key)}/messages`, {
    method: "POST",
    ...json(input),
  });
}

/** Edit your own text message. Agents that already received it keep the original. */
export function editMessage(key: string, messageId: string, body: string): Promise<MessageRow> {
  return request<MessageRow>(
    `/api/channels/${encodeURIComponent(key)}/messages/${encodeURIComponent(messageId)}`,
    { method: "PATCH", ...json({ body }) },
  );
}

/** Delete a message — your own, or anyone's as an admin. Leaves a tombstone. */
export function deleteMessage(key: string, messageId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(
    `/api/channels/${encodeURIComponent(key)}/messages/${encodeURIComponent(messageId)}`,
    { method: "DELETE" },
  );
}

/** Take back a still-queued run. 409 once it has been delivered. */
export function cancelQueuedRun(key: string, runId: string): Promise<unknown> {
  return request(
    `/api/channels/${encodeURIComponent(key)}/runs/${encodeURIComponent(runId)}/cancel`,
    { method: "POST", ...json({}) },
  );
}

// --- Agents & dispatches --------------------------------------------------

export function fetchAgents(signal?: AbortSignal): Promise<AgentRow[]> {
  return request<AgentRow[]>("/api/agents", { signal });
}

export function fetchAgentArtifacts(agentId: string, signal?: AbortSignal): Promise<ArtifactRow[]> {
  return request<ArtifactRow[]>(`/api/agents/${encodeURIComponent(agentId)}/artifacts`, { signal });
}

/**
 * Artifact metadata for the cards in one channel.
 *
 * Replaces asking every agent in the transcript for its own last 50 artifacts
 * and merging the answers: that was one request per author, it returned rows
 * from other channels, and it silently missed anything that had scrolled out
 * of an agent's window. Artifacts belong to a channel, so ask the channel.
 */
export function fetchChannelArtifacts(
  key: string,
  ids: string[],
  signal?: AbortSignal,
): Promise<ArtifactRow[]> {
  const query = ids.length > 0 ? `?ids=${encodeURIComponent(ids.join(","))}` : "";
  return request<ArtifactRow[]>(`/api/channels/${encodeURIComponent(key)}/artifacts${query}`, {
    signal,
  });
}

export function fetchDispatches(signal?: AbortSignal): Promise<DispatchRow[]> {
  return request<DispatchRow[]>("/api/dispatches", { signal });
}

export function approveDispatch(id: string, prompt?: string): Promise<{ runId?: string }> {
  return request<{ runId?: string }>(`/api/dispatches/${encodeURIComponent(id)}/approve`, {
    method: "POST",
    ...json(prompt ? { prompt } : {}),
  });
}

export function denyDispatch(id: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/api/dispatches/${encodeURIComponent(id)}/deny`, {
    method: "POST",
    ...json({}),
  });
}
