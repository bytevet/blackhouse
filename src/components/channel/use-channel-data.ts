import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { InjectionMode } from "@/db/schema";
import { type ChannelStreamEvent } from "@/hooks/use-channel-stream";
import { useStreamTopic, useWorkspace } from "@/components/workspace/workspace-context";
import { useResource } from "@/hooks/use-resource";
import {
  approveDispatch as approveDispatchRequest,
  cancelQueuedRun,
  deleteMessage as deleteMessageRequest,
  denyDispatch as denyDispatchRequest,
  editMessage as editMessageRequest,
  fetchChannel,
  fetchChannelArtifacts,
  type ChannelViewer,
  fetchDispatches,
  fetchMessages,
  postMessage,
  setAutoApprove as setAutoApproveRequest,
} from "./channel-api";
import {
  mapChannel,
  mapTranscript,
  memberCounts,
  type ArtifactRow,
  type ChannelRow,
  type DispatchRow,
  type MessageRow,
  type RunSummary,
} from "./channel-mapping";
import type { AgentView, ChannelView, QueuedView, TranscriptEntry, UserView } from "./types";

/**
 * Everything one channel reads and writes.
 *
 * Scoped to the *room*, not the workspace: the channel list and the agent
 * roster moved to `WorkspaceProvider` when the sidebar outlived this page, and
 * the SSE connection went with them. This hook attaches its `channel:<id>`
 * topic to that shared stream through `useStreamTopic` rather than opening one
 * — see the provider for why the tab must only ever hold a single EventSource.
 *
 * The page above it stays a layout: it holds the draft, the delivery mode and
 * the dialogs, and nothing else. Keyset pagination and optimistic posting live
 * here, and the mapping they feed is the pure function in `channel-mapping.ts`.
 */

/** How many messages a page asks for — the server's own default. */
const PAGE_SIZE = 50;

/**
 * SSE tells us *that* a message exists, not what it says, so every frame costs
 * a fetch. Sidecar events arrive in bursts (one row per tool call), so the
 * refetch is coalesced instead of fired per frame.
 */
const REFRESH_DEBOUNCE_MS = 150;

/** Ceiling on that coalescing, so a busy agent's steady event stream still
 *  reaches the screen instead of resetting the timer forever. */
const MAX_REFRESH_DELAY_MS = 600;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function newRequestId(): string {
  // `randomUUID` needs a secure context; a plain-HTTP self-hosted instance is a
  // supported deployment, so the fallback is not theoretical.
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** A message posted but not yet acknowledged by the server. */
interface PendingMessage {
  requestId: string;
  body: string;
  createdAt: Date;
}

export interface ChannelData {
  /** The channel named by the route, or `null` while loading / when missing. */
  channel: ChannelView | null;
  channelLoading: boolean;
  channelError: string | null;

  entries: TranscriptEntry[];
  transcriptLoading: boolean;
  transcriptError: string | null;
  reloadTranscript: () => void;
  /** Re-fetch everything — the retry for a screen that failed before it had a channel. */
  reload: () => void;

  hasMore: boolean;
  loadingMore: boolean;
  loadOlder: () => void;

  /** Resolves false when the post failed; `actionError` carries why. */
  send: (body: string, mode: InjectionMode) => Promise<boolean>;
  /**
   * Handles mentioned in the last post that are not in this channel, so nothing
   * was dispatched to them. Cleared on the next send.
   */
  notMembers: string[];
  clearNotMembers: () => void;
  approveDispatch: (dispatchId: string, prompt?: string) => Promise<void>;
  denyDispatch: (dispatchId: string) => Promise<void>;
  setAutoApprove: (enabled: boolean) => Promise<void>;

  /** Last write failure, for the banner above the composer. */
  actionError: string | null;
  clearActionError: () => void;

  /** The server's verdict on what the signed-in user may do here; null until loaded. */
  viewer: ChannelViewer | null;
  /** Archived rooms are read-only: the server answers a post with 409. */
  isArchived: boolean;
  /** Re-fetch just the channel detail — after a `channel.updated` or `channel.members` frame. */
  reloadDetail: () => void;
  /** Merge a row a write just returned, without waiting for the refetch. */
  applyDetail: (row: ChannelRow & { isArchived?: boolean }) => void;

  /** Highest `seq` loaded — what "read up to here" means for this room. */
  newestSeq: number;
  /** Edit your own text message. Resolves false (with `actionError`) on failure. */
  editMessage: (messageId: string, body: string) => Promise<boolean>;
  /** Delete a message — yours, or anyone's as an admin. */
  deleteMessage: (messageId: string) => Promise<boolean>;
  /**
   * Page back until `messageId` is loaded, at most `maxPages` pages. Resolves
   * whether it is now in the transcript — for opening a search hit.
   */
  ensureMessage: (messageId: string, maxPages?: number) => Promise<boolean>;
  /** Take back a still-queued run and drop its chip. */
  cancelQueued: (runId: string) => Promise<void>;
}

export function useChannelData(slug: string, currentUser: UserView | null): ChannelData {
  // --- This channel --------------------------------------------------------

  // The rail's copy of the channel list. Read rather than fetched: the
  // provider already has it, and a second fetch would be a second source of
  // truth for the same rows.
  const workspace = useWorkspace();
  const channelRows = workspace.channels;
  // The roster, for the queued chip's handle and the transcript's authorship.
  const agents = workspace.agents;
  const applyChannel = workspace.applyChannel;
  // Authors by id. The users list is admin-only, so the DM candidates (every
  // other person, to anyone signed in) are what names a human author.
  const people = workspace.people;
  const users = useMemo<Record<string, UserView>>(
    () => Object.fromEntries(people.map((p) => [p.id, { id: p.id, name: p.name }])),
    [people],
  );

  const detailResource = useResource((signal) => fetchChannel(slug, signal), [slug]);

  const detail = detailResource.data;
  const counts = useMemo(() => memberCounts(detail?.members), [detail]);

  const channel = useMemo<ChannelView | null>(() => {
    // The detail response is authoritative (it carries the member list); the
    // list response is what makes the header render before it lands, and it
    // alone carries the rail's fields — the badges and a DM's peer.
    const listed = channelRows.find((c) => c.slug === slug) ?? null;
    if (detail && detail.slug === slug) {
      const mapped = mapChannel(detail, counts);
      return listed
        ? {
            ...mapped,
            peer: listed.peer,
            joined: listed.joined,
            unreadCount: listed.unreadCount,
            mentionCount: listed.mentionCount,
            hasMention: listed.hasMention,
          }
        : mapped;
    }
    return listed;
  }, [detail, slug, counts, channelRows]);

  const channelId = channel?.id ?? null;

  const channels = useMemo(
    () =>
      channelRows.map((row) =>
        // Keep the active channel's live auto-approve state in the rail too, so
        // the badge and the list never disagree after a toggle.
        row.slug === slug && channel ? channel : mapChannel(row),
      ),
    [channelRows, slug, channel],
  );

  // --- Transcript ---------------------------------------------------------

  const [rows, setRows] = useState<MessageRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [transcriptLoading, setTranscriptLoading] = useState(true);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [queued, setQueued] = useState<Record<string, QueuedView>>({});
  const [runs, setRuns] = useState<Record<string, RunSummary>>({});
  const [artifacts, setArtifacts] = useState<Record<string, ArtifactRow>>({});
  const [actionError, setActionError] = useState<string | null>(null);

  /**
   * Bumped on every channel change so an in-flight response for the channel
   * you just left cannot land in the channel you just opened.
   */
  const generation = useRef(0);

  const mergeRows = useCallback((incoming: MessageRow[]) => {
    if (incoming.length === 0) return;
    setRows((prev) => {
      const byId = new Map(prev.map((row) => [row.id, row]));
      for (const row of incoming) byId.set(row.id, row);
      return [...byId.values()];
    });
    // Reconciliation: a real row carrying our `requestId` *is* the optimistic
    // row, so drop the local copy. Doing it here rather than only in `send`
    // covers the case where the SSE refetch beats the POST response back.
    const acknowledged = new Set(
      incoming.map((row) => row.requestId).filter((id): id is string => Boolean(id)),
    );
    if (acknowledged.size > 0) {
      setPending((prev) => prev.filter((item) => !acknowledged.has(item.requestId)));
    }
  }, []);

  // First page, and a full reset whenever the channel changes.
  useEffect(() => {
    if (!slug) return;
    generation.current += 1;
    const mine = generation.current;
    const controller = new AbortController();

    setRows([]);
    setPending([]);
    setQueued({});
    setCursor(null);
    setHasMore(false);
    setTranscriptError(null);
    setTranscriptLoading(true);

    fetchMessages(slug, { limit: PAGE_SIZE, signal: controller.signal })
      .then((page) => {
        if (mine !== generation.current) return;
        setRows(page.messages);
        setCursor(page.nextCursor);
        setHasMore(page.hasMore);
        setTranscriptError(null);
      })
      .catch((err: unknown) => {
        if (mine !== generation.current || controller.signal.aborted) return;
        // An error must never look like an empty channel: the transcript
        // renders the failure, and "nothing was said" stays a distinct state.
        setTranscriptError(errorText(err));
      })
      .finally(() => {
        if (mine === generation.current) setTranscriptLoading(false);
      });

    return () => controller.abort();
  }, [slug, reloadNonce]);

  const loadOlder = useCallback(() => {
    if (!cursor || loadingMore) return;
    const mine = generation.current;
    setLoadingMore(true);
    // The cursor goes back verbatim. It is `(createdAt, id)`, so rows appended
    // while you scroll shift nothing — which an offset would not survive.
    fetchMessages(slug, { limit: PAGE_SIZE, before: cursor })
      .then((page) => {
        if (mine !== generation.current) return;
        mergeRows(page.messages);
        setCursor(page.nextCursor);
        setHasMore(page.hasMore);
      })
      .catch((err: unknown) => {
        if (mine === generation.current) setActionError(errorText(err));
      })
      .finally(() => {
        if (mine === generation.current) setLoadingMore(false);
      });
  }, [cursor, loadingMore, slug, mergeRows]);

  /**
   * Pull the newest page and merge it. Used for every live update, because SSE
   * carries ids rather than rows. It deliberately does not touch `cursor` or
   * `hasMore` — those describe how far *back* we have read.
   */
  const refreshTimer = useRef<number | null>(null);
  const refreshDeadline = useRef(0);

  const refreshNewest = useCallback(() => {
    const now = Date.now();
    if (refreshTimer.current === null) {
      refreshDeadline.current = now + MAX_REFRESH_DELAY_MS;
    } else if (now + REFRESH_DEBOUNCE_MS > refreshDeadline.current) {
      // A continuous burst must not starve the refresh forever: past the
      // deadline, let the already-scheduled fetch fire instead of pushing it.
      return;
    } else {
      window.clearTimeout(refreshTimer.current);
    }

    // Captured at *schedule* time, not fire time. Without this, a frame that
    // arrives just before you switch channels lands a page from the channel
    // you left into the channel you opened.
    const mine = generation.current;
    const key = slug;

    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = null;
      if (mine !== generation.current) return;
      fetchMessages(key, { limit: PAGE_SIZE })
        .then((page) => {
          if (mine !== generation.current) return;
          mergeRows(page.messages);
          setTranscriptError(null);
        })
        .catch(() => {
          // A failed background refresh is not worth replacing a readable
          // transcript with an error; the next frame retries.
        });
    }, REFRESH_DEBOUNCE_MS);
  }, [slug, mergeRows]);

  useEffect(
    () => () => {
      if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
    },
    [],
  );

  // --- Dispatch rows ------------------------------------------------------

  const dispatchesResource = useResource<DispatchRow[]>((signal) => fetchDispatches(signal), []);
  const [dispatchRows, setDispatchRows] = useState<DispatchRow[]>([]);

  useEffect(() => {
    if (dispatchesResource.data) setDispatchRows(dispatchesResource.data);
  }, [dispatchesResource.data]);

  const reloadDispatches = useCallback(async () => {
    const mine = generation.current;
    const fresh = await fetchDispatches().catch(() => null);
    if (fresh && mine === generation.current) setDispatchRows(fresh);
  }, []);

  const dispatches = useMemo(
    () => Object.fromEntries(dispatchRows.map((row) => [row.id, row])),
    [dispatchRows],
  );

  // --- Artifact enrichment ------------------------------------------------

  /**
   * Artifact ids the server has already answered for.
   *
   * "Answered", not "asked". The previous version marked an id the moment it
   * built the request and swallowed the rejection, so a single failed fetch —
   * a dropped connection, a 500, a reload mid-flight — poisoned that artifact
   * for the life of the tab: the card kept its title from `messages.body` and
   * never gained a kind, a size or a body, with nothing anywhere saying why.
   *
   * A successful response marks every id it was asked about, including ones it
   * returned no row for. That case is an answer too — the artifact is deleted,
   * or lives in another channel — and re-asking on every render would not
   * change it.
   */
  const resolvedArtifacts = useRef(new Set<string>());
  /** Ids in an outstanding request, so a re-render mid-flight does not duplicate it. */
  const pendingArtifacts = useRef(new Set<string>());

  useEffect(() => {
    if (!slug) return;

    const wanted = [
      ...new Set(
        rows
          .filter((row) => row.kind === "artifact")
          .map((row) => row.metadata?.artifactId)
          .filter((id): id is string => typeof id === "string")
          .filter((id) => !resolvedArtifacts.current.has(id) && !pendingArtifacts.current.has(id)),
      ),
    ];
    if (wanted.length === 0) return;

    for (const id of wanted) pendingArtifacts.current.add(id);
    const mine = generation.current;
    let live = true;

    // One request for the whole screen, scoped to this channel — not one per
    // author, which is what it used to be.
    fetchChannelArtifacts(slug, wanted)
      .then((list) => {
        if (!live || mine !== generation.current) return;
        for (const id of wanted) resolvedArtifacts.current.add(id);
        if (list.length === 0) return;
        setArtifacts((prev) => {
          const next = { ...prev };
          for (const artifact of list) next[artifact.id] = artifact;
          return next;
        });
      })
      .catch(() => {
        // Deliberately left unresolved: the next render retries. A transient
        // failure must not be indistinguishable from "this artifact is gone".
      })
      .finally(() => {
        for (const id of wanted) pendingArtifacts.current.delete(id);
      });

    return () => {
      live = false;
    };
  }, [rows, slug]);

  // --- The one SSE subscription -------------------------------------------

  const onStreamEvent = useCallback(
    (event: ChannelStreamEvent) => {
      switch (event.type) {
        case "message.created":
        case "message.updated":
          if (!channelId || event.channelId === channelId) refreshNewest();
          break;

        case "run.updated": {
          const status = event.status as RunSummary["status"];
          setRuns((prev) => ({
            ...prev,
            [event.runId]: { ...prev[event.runId], id: event.runId, status },
          }));
          // The chip says "waiting"; once the run leaves the queue it is no
          // longer waiting, and a chip that outlives its run is a lie.
          if (status !== "queued") {
            setQueued((prev) => {
              const next: Record<string, QueuedView> = {};
              for (const [messageId, view] of Object.entries(prev)) {
                if (view.runId !== event.runId) next[messageId] = view;
              }
              return next;
            });
          }
          break;
        }

        case "dispatch.updated":
          if (!channelId || event.channelId === channelId) {
            void reloadDispatches();
            refreshNewest();
          }
          break;
      }
    },
    [channelId, refreshNewest, reloadDispatches],
  );

  // One topic, one handler, on the connection the provider already holds.
  useStreamTopic(channelId ? `channel:${channelId}` : null, onStreamEvent);

  // --- Writes -------------------------------------------------------------

  const [notMembers, setNotMembers] = useState<string[]>([]);

  const send = useCallback(
    async (body: string, mode: InjectionMode): Promise<boolean> => {
      const trimmed = body.trim();
      if (!trimmed) return false;
      const requestId = newRequestId();
      const mine = generation.current;

      setActionError(null);
      setNotMembers([]);
      setPending((prev) => [...prev, { requestId, body: trimmed, createdAt: new Date() }]);

      try {
        const result = await postMessage(slug, { body: trimmed, mode, requestId });
        if (mine !== generation.current) return true;

        mergeRows([result.message]);
        setPending((prev) => prev.filter((item) => item.requestId !== requestId));

        // The queue/interrupt verdict is the *server's*, not ours: it is the
        // only side that knows whether the agent is busy, stopped or paused,
        // and those three read very differently. The reason travels verbatim.
        // A mention that resolved to a real agent which is not in this channel.
        // The message posted; nothing was dispatched, and saying so is the only
        // thing standing between the poster and waiting on a reply that is
        // never coming.
        setNotMembers(result.notMembers ?? []);

        const outcome = result.dispatched.find((item) => item.queued);
        if (outcome) {
          const agent = agents.find((item) => item.id === outcome.agentId);
          setQueued((prev) => ({
            ...prev,
            [result.message.id]: {
              runId: outcome.runId,
              agentHandle: agent?.handle ?? "agent",
              reason: outcome.reason ?? "waiting to be delivered",
              mode,
            },
          }));
        }
        for (const item of result.dispatched) {
          setRuns((prev) => ({
            ...prev,
            [item.runId]: {
              ...prev[item.runId],
              id: item.runId,
              status: item.queued ? "queued" : "running",
            },
          }));
        }
        return true;
      } catch (err) {
        if (mine === generation.current) {
          setPending((prev) => prev.filter((item) => item.requestId !== requestId));
          setActionError(errorText(err));
        }
        return false;
      }
    },
    [slug, agents, mergeRows],
  );

  const approveDispatch = useCallback(
    async (dispatchId: string, prompt?: string) => {
      setActionError(null);
      try {
        await approveDispatchRequest(dispatchId, prompt);
        await reloadDispatches();
        refreshNewest();
      } catch (err) {
        setActionError(errorText(err));
      }
    },
    [reloadDispatches, refreshNewest],
  );

  const denyDispatch = useCallback(
    async (dispatchId: string) => {
      setActionError(null);
      try {
        await denyDispatchRequest(dispatchId);
        await reloadDispatches();
        refreshNewest();
      } catch (err) {
        setActionError(errorText(err));
      }
    },
    [reloadDispatches, refreshNewest],
  );

  const setAutoApprove = useCallback(
    async (enabled: boolean) => {
      setActionError(null);
      try {
        const updated = await setAutoApproveRequest(slug, enabled);
        applyChannel(updated);
        detailResource.set(detail ? { ...detail, ...updated } : { ...updated, members: [] });
        // The server writes a system message recording the flip; it arrives on
        // the stream, but pull it in immediately so the record is visible even
        // if the stream is down.
        refreshNewest();
      } catch (err) {
        setActionError(errorText(err));
      }
    },
    [slug, detail, detailResource, refreshNewest, applyChannel],
  );

  // --- Projection ---------------------------------------------------------

  const entries = useMemo(() => {
    const maxSeq = rows.reduce((max, row) => Math.max(max, Number(row.seq) || 0), 0);
    const optimistic: MessageRow[] = pending.map((item, index) => ({
      id: `pending:${item.requestId}`,
      seq: maxSeq + 1 + index,
      authorKind: "user",
      authorUserId: currentUser?.id ?? null,
      kind: "text",
      body: item.body,
      requestId: item.requestId,
      createdAt: item.createdAt,
    }));

    return mapTranscript({
      messages: [...rows, ...optimistic],
      agents,
      currentUser,
      users,
      dispatches,
      runs,
      artifacts,
      queued,
    });
  }, [rows, pending, currentUser, users, agents, dispatches, runs, artifacts, queued]);

  const newestSeq = useMemo(
    () => rows.reduce((max, row) => Math.max(max, Number(row.seq) || 0), 0),
    [rows],
  );

  const editMessage = useCallback(
    async (messageId: string, body: string): Promise<boolean> => {
      setActionError(null);
      try {
        const updated = await editMessageRequest(slug, messageId, body);
        mergeRows([updated]);
        return true;
      } catch (err) {
        setActionError(errorText(err));
        return false;
      }
    },
    [slug, mergeRows],
  );

  const deleteMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      setActionError(null);
      try {
        await deleteMessageRequest(slug, messageId);
        // The tombstone, now — the `message.updated` frame confirms it.
        setRows((prev) =>
          prev.map((row) =>
            row.id === messageId
              ? { ...row, body: null, deletedAt: new Date().toISOString() }
              : row,
          ),
        );
        return true;
      } catch (err) {
        setActionError(errorText(err));
        return false;
      }
    },
    [slug],
  );

  // The loaded rows and cursor, for `ensureMessage`'s loop, which must see each
  // page's result before asking for the next.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;

  const cancelQueued = useCallback(
    async (runId: string) => {
      setActionError(null);
      try {
        await cancelQueuedRun(slug, runId);
        setRuns((prev) => ({
          ...prev,
          [runId]: { ...prev[runId], id: runId, status: "cancelled" },
        }));
        setQueued((prev) => {
          const next: Record<string, QueuedView> = {};
          for (const [messageId, view] of Object.entries(prev)) {
            if (view.runId !== runId) next[messageId] = view;
          }
          return next;
        });
      } catch (err) {
        setActionError(errorText(err));
      }
    },
    [slug],
  );

  const ensureMessage = useCallback(
    async (messageId: string, maxPages = 10): Promise<boolean> => {
      const mine = generation.current;
      if (rowsRef.current.some((row) => row.id === messageId)) return true;
      let next = cursorRef.current;
      for (let page = 0; page < maxPages && next; page += 1) {
        const result = await fetchMessages(slug, { limit: PAGE_SIZE, before: next }).catch(
          () => null,
        );
        if (!result || mine !== generation.current) return false;
        mergeRows(result.messages);
        next = result.nextCursor;
        setCursor(result.nextCursor);
        setHasMore(result.hasMore);
        if (result.messages.some((row) => row.id === messageId)) return true;
      }
      return false;
    },
    [slug, mergeRows],
  );

  return {
    channel,
    channelLoading: detailResource.loading && !channel,
    channelError: detailResource.error,

    entries,
    transcriptLoading,
    transcriptError,
    reloadTranscript: useCallback(() => setReloadNonce((n) => n + 1), []),
    // `reload` on each resource is a stable `useCallback`, so this identity
    // only changes when a resource is genuinely replaced.
    reload: useCallback(() => {
      detailResource.reload();
      dispatchesResource.reload();
      setReloadNonce((n) => n + 1);
    }, [detailResource.reload, dispatchesResource.reload]),

    hasMore,
    loadingMore,
    loadOlder,

    send,
    notMembers,
    clearNotMembers: useCallback(() => setNotMembers([]), []),
    approveDispatch,
    denyDispatch,
    setAutoApprove,

    actionError,
    clearActionError: useCallback(() => setActionError(null), []),

    viewer: detail?.slug === slug ? (detail.viewer ?? null) : null,
    isArchived: detail?.slug === slug ? Boolean(detail.isArchived) : false,
    reloadDetail: detailResource.reload,
    newestSeq,
    editMessage,
    deleteMessage,
    ensureMessage,
    cancelQueued,
    applyDetail: useCallback(
      (row: ChannelRow & { isArchived?: boolean }) => {
        applyChannel(row);
        detailResource.set(detail ? { ...detail, ...row } : { ...row, members: [] });
      },
      [applyChannel, detail, detailResource],
    ),
  };
}
