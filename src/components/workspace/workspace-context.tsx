import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useChannelStream, type ChannelStreamEvent } from "@/hooks/use-channel-stream";
import { useResource } from "@/hooks/use-resource";
import {
  createChannel as createChannelRequest,
  fetchAgents,
  fetchChannel,
  fetchChannels,
  fetchDmCandidates,
  joinChannel as joinChannelRequest,
  markChannelRead,
  openDm as openDmRequest,
  type CreateChannelInput,
  type DmCandidatePerson,
} from "@/components/channel/channel-api";
import { currentPermission, readOptIn, shouldNotify } from "@/lib/notify";
import { applyActivity, applyRead, attentionTotal, documentTitle } from "./unread";
import {
  mapAgent,
  mapChannel,
  type AgentRow,
  type ChannelRow,
} from "@/components/channel/channel-mapping";
import type { AgentView, ChannelView } from "@/components/channel/types";

/**
 * Workspace-wide state: the channel list, the agent roster, and the one
 * EventSource the whole tab shares.
 *
 * This exists because the sidebar outlived the page it used to belong to. It
 * now renders on every route in `AppShell`, so the data behind it cannot live
 * in `useChannelData` — a channel page that unmounts when you open an agent
 * would take the roster with it.
 *
 * **The stream is the reason this is a provider and not a plain hook.**
 * `GET /api/stream` is multiplexed by topic precisely so a tab opens one
 * connection rather than one per room, and browsers cap concurrent connections
 * to an origin at around six. Lifting the roster while leaving the channel page
 * its own `useChannelStream` would have quietly made it two — invisible in
 * development, permanent in production. So the provider owns the single
 * subscription and rooms attach to it through `useStreamTopic` below.
 *
 * The roster events (`agent.status`, `agent.status_line`) are handled here
 * rather than fanned out, because the roster is this module's own state.
 * Everything else is broadcast to whoever is listening.
 */

export interface WorkspaceData {
  channels: ChannelView[];
  channelsLoading: boolean;
  channelsError: string | null;

  agents: AgentView[];
  agentsLoading: boolean;
  agentsError: string | null;

  /** True while the shared SSE connection is up. */
  live: boolean;

  /** Resolves null when the create failed; `actionError` carries why. */
  createChannel: (input: CreateChannelInput) => Promise<ChannelRow | null>;
  /**
   * Patch one channel row in place after a write that changed it.
   *
   * Without this the rail keeps a stale copy: the channel page's own detail
   * fetch is authoritative for the open room, but leaving on a stale row and
   * coming back shows the pre-write state until the next full reload.
   */
  applyChannel: (row: ChannelRow) => void;
  /** Re-fetch the channel list and roster — the retry for a rail that failed. */
  reload: () => void;

  /**
   * Every other person in the workspace, from `GET /api/dms/candidates`. The
   * transcript names authors from it and the composer offers `@username`.
   */
  people: DmCandidatePerson[];

  /**
   * Tell the provider which room is on screen. A `channel.activity` frame for
   * that room (while the tab is visible) is not counted as unread, because the
   * page is about to mark it read; a `notify` frame for it is not shown.
   */
  setActiveChannel: (channelId: string | null) => void;
  /** Move this person's read cursor in a room and clear its badge locally. */
  markRead: (channelId: string, seq?: number) => void;
  /** Open (get or create) a DM and navigate to it. */
  openDm: (target: { userId: string } | { agentId: string }) => Promise<void>;
  /** Join a public channel from "Browse channels" and open it. */
  joinChannel: (slug: string) => Promise<boolean>;

  /** Last workspace-level write failure, for the shell to surface. */
  actionError: string | null;
  clearActionError: () => void;

  /**
   * Attach a topic and a handler to the shared stream. Called by
   * `useStreamTopic`; components should use that instead.
   */
  attach: (topic: string | null, handler: StreamHandler) => () => void;
}

type StreamHandler = (event: ChannelStreamEvent) => void;

const WorkspaceContext = createContext<WorkspaceData | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const channelsResource = useResource<ChannelRow[]>((signal) => fetchChannels(signal), []);
  const agentsResource = useResource<AgentRow[]>((signal) => fetchAgents(signal), []);
  const peopleResource = useResource((signal) => fetchDmCandidates(signal), []);
  const people = useMemo(() => peopleResource.data?.people ?? [], [peopleResource.data]);

  /** The room on screen, by id. A ref: nothing renders from it. */
  const activeChannelRef = useRef<string | null>(null);
  /** Mirrors `channelRows` for the stream handler, which must stay stable. */
  const rowsRef = useRef<ChannelRow[]>([]);

  const [channelRows, setChannelRows] = useState<ChannelRow[]>([]);
  const [agents, setAgents] = useState<AgentView[]>([]);

  useEffect(() => {
    if (channelsResource.data) setChannelRows(channelsResource.data);
  }, [channelsResource.data]);

  rowsRef.current = channelRows;

  // `(3) Blackhouse` — mentions plus unread DMs, the things addressed to you.
  const attention = attentionTotal(channelRows);
  const baseTitle = t("brand.title");
  useEffect(() => {
    document.title = documentTitle(baseTitle, attention);
  }, [attention, baseTitle]);

  useEffect(() => {
    if (agentsResource.data) setAgents(agentsResource.data.map(mapAgent));
  }, [agentsResource.data]);

  // --- The shared subscription -------------------------------------------

  /**
   * Topics are ref-counted. Two components asking for the same topic must not
   * make the second unsubscribe undo the first, and a channel→agent→channel
   * walk must not churn the connection when the topic set is unchanged.
   */
  const topicCounts = useRef(new Map<string, number>());
  const [extraTopics, setExtraTopics] = useState<string[]>([]);
  const handlers = useRef(new Set<StreamHandler>());

  const attach = useCallback((topic: string | null, handler: StreamHandler) => {
    handlers.current.add(handler);

    if (topic) {
      const counts = topicCounts.current;
      counts.set(topic, (counts.get(topic) ?? 0) + 1);
      setExtraTopics([...counts.keys()]);
    }

    return () => {
      handlers.current.delete(handler);
      if (!topic) return;
      const counts = topicCounts.current;
      const next = (counts.get(topic) ?? 1) - 1;
      if (next <= 0) counts.delete(topic);
      else counts.set(topic, next);
      setExtraTopics([...counts.keys()]);
    };
  }, []);

  // `reload` is defined below; the handler reaches it through a ref so that
  // adding a subscriber never rebuilds the connection.
  const reloadRef = useRef<() => void>(() => {});
  const reloadChannelsRef = useRef<() => void>(() => {});

  /**
   * A `notify` frame → maybe a desktop notification. The decision is the pure
   * `shouldNotify`; this is only the side effect. Never prompts — the opt-in
   * control is the one place that asks for permission.
   */
  const notifyRef = useRef<(event: Extract<ChannelStreamEvent, { type: "notify" }>) => void>(
    () => {},
  );
  notifyRef.current = (event) => {
    const show = shouldNotify({
      optedIn: readOptIn(),
      permission: currentPermission(),
      documentVisible: document.visibilityState === "visible",
      activeChannelId: activeChannelRef.current,
      channelId: event.channelId,
    });
    if (!show) return;
    try {
      const note = new window.Notification(event.title, {
        body: event.preview,
        tag: event.channelId,
      });
      note.onclick = () => {
        window.focus();
        note.close();
        const known = rowsRef.current.find((row) => row.id === event.channelId);
        if (known) {
          navigate(`/channels/${known.slug}`);
          return;
        }
        // A DM opened a moment ago may not be in the list yet; the channel
        // routes accept an id as well as a slug.
        fetchChannel(event.channelId)
          .then((row) => navigate(`/channels/${row.slug}`))
          .catch(() => navigate(`/channels/${event.channelId}`));
      };
    } catch {
      // Some browsers (Android Chrome) only allow notifications from a service
      // worker and throw here. The badge still carries the news.
    }
  };

  const onEvent = useCallback((event: ChannelStreamEvent) => {
    // The roster is this module's state, so it is updated here rather than
    // pushed at subscribers who would each have to know how to apply it.
    switch (event.type) {
      case "agent.status":
        setAgents((prev) =>
          prev.map((agent) =>
            agent.id === event.agentId
              ? {
                  ...agent,
                  status: event.status as AgentView["status"],
                  activity: event.activity as AgentView["activity"],
                }
              : agent,
          ),
        );
        break;

      case "agent.status_line":
        setAgents((prev) =>
          prev.map((agent) =>
            agent.id === event.agentId ? { ...agent, statusLine: event.statusLine } : agent,
          ),
        );
        break;

      case "agent.created":
        // The frame carries only an id, and the roster needs a whole row, so
        // this refetches. It is a refetch on an actual change rather than a
        // timer — the rail used to go stale the moment anyone added an agent,
        // because the shell mounts once and nothing else ever refreshed it.
        reloadRef.current();
        break;

      case "agent.removed":
        setAgents((prev) => prev.filter((agent) => agent.id !== event.agentId));
        break;

      case "channel.updated":
        // A rename or an archive. The frame carries only an id, and an archive
        // must drop the row (the list excludes archived rooms), so refetch.
        reloadChannelsRef.current();
        break;

      case "channel.deleted":
        setChannelRows((prev) => prev.filter((row) => row.id !== event.channelId));
        break;

      case "channel.members":
        // Someone joined or left the open room — possibly this person from
        // another tab, which changes what the rail lists.
        reloadChannelsRef.current();
        break;

      // Functional updates, never `setChannelRows(applyX(rowsRef.current))`:
      // the ref only catches up on render, so a frame landing between a fetch
      // resolving and the next render would apply to the *old* rows and write
      // them over the fresh list. Under a busy channel that wiped the rail.
      case "channel.activity": {
        const open = document.visibilityState === "visible" ? activeChannelRef.current : null;
        if (applyActivity(rowsRef.current, event, open).stale) reloadChannelsRef.current();
        setChannelRows((prev) => applyActivity(prev, event, open).rows);
        break;
      }

      case "channel.read": {
        if (applyRead(rowsRef.current, event).stale) reloadChannelsRef.current();
        setChannelRows((prev) => applyRead(prev, event).rows);
        break;
      }

      case "notify":
        notifyRef.current(event);
        break;
    }

    // Every frame still reaches the rooms: an agent going idle is roster state
    // *and* something the open channel may want to react to.
    for (const handler of handlers.current) handler(event);
  }, []);

  const topics = useMemo(() => ["workspace", ...extraTopics], [extraTopics]);
  const { connected } = useChannelStream(topics, onEvent);

  // --- Writes -------------------------------------------------------------

  const [actionError, setActionError] = useState<string | null>(null);

  const createChannel = useCallback(
    async (input: CreateChannelInput): Promise<ChannelRow | null> => {
      setActionError(null);
      try {
        const created = await createChannelRequest(input);
        setChannelRows((prev) => [...prev, created].sort((a, b) => a.slug.localeCompare(b.slug)));
        return created;
      } catch (err) {
        // A failed create must not close the dialog silently — the caller
        // checks for null and the shell renders this message.
        setActionError(err instanceof Error ? err.message : String(err));
        return null;
      }
    },
    [],
  );

  const applyChannel = useCallback((row: ChannelRow) => {
    setChannelRows((prev) => prev.map((c) => (c.id === row.id ? { ...c, ...row } : c)));
  }, []);

  const reloadChannels = channelsResource.reload;
  const reloadAgents = agentsResource.reload;
  const reloadPeople = peopleResource.reload;
  const reload = useCallback(() => {
    reloadChannels();
    reloadAgents();
    reloadPeople();
  }, [reloadChannels, reloadAgents, reloadPeople]);

  const setActiveChannel = useCallback((channelId: string | null) => {
    activeChannelRef.current = channelId;
  }, []);

  /** Last seq posted per room, so a re-render does not re-post the same read. */
  const postedReads = useRef(new Map<string, number>());

  const markRead = useCallback((channelId: string, seq?: number) => {
    const known = postedReads.current.get(channelId);
    if (seq !== undefined && known !== undefined && known >= seq) return;
    if (seq !== undefined) postedReads.current.set(channelId, seq);
    // Clear the badge now; the server's `channel.read` frame confirms it.
    const frame = { channelId, seq: seq ?? Number.MAX_SAFE_INTEGER };
    setChannelRows((prev) => applyRead(prev, frame).rows);
    markChannelRead(channelId, seq).catch(() => {
      postedReads.current.delete(channelId);
    });
  }, []);

  /** Pull the list now and wait for it — used before navigating to a new room. */
  const refreshChannelsNow = useCallback(async () => {
    try {
      const rows = await fetchChannels();
      setChannelRows(rows);
    } catch {
      reloadChannels();
    }
  }, [reloadChannels]);

  const openDm = useCallback(
    async (target: { userId: string } | { agentId: string }) => {
      setActionError(null);
      try {
        const dm = await openDmRequest(target);
        // The rail and the header both name the peer from the list row, so it
        // has to be there before the room opens.
        if (dm.created || !rowsRef.current.some((row) => row.id === dm.id)) {
          await refreshChannelsNow();
        }
        navigate(`/channels/${dm.slug}`);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      }
    },
    [navigate, refreshChannelsNow],
  );

  const joinChannel = useCallback(
    async (slug: string) => {
      setActionError(null);
      try {
        await joinChannelRequest(slug);
        await refreshChannelsNow();
        navigate(`/channels/${slug}`);
        return true;
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [navigate, refreshChannelsNow],
  );
  reloadRef.current = reloadAgents;
  reloadChannelsRef.current = reloadChannels;

  const channels = useMemo(() => channelRows.map((row) => mapChannel(row)), [channelRows]);

  const value = useMemo<WorkspaceData>(
    () => ({
      channels,
      channelsLoading: channelsResource.loading,
      channelsError: channelsResource.error,
      agents,
      agentsLoading: agentsResource.loading,
      agentsError: agentsResource.error,
      live: connected,
      createChannel,
      applyChannel,
      reload,
      people,
      setActiveChannel,
      markRead,
      openDm,
      joinChannel,
      actionError,
      clearActionError: () => setActionError(null),
      attach,
    }),
    [
      channels,
      channelsResource.loading,
      channelsResource.error,
      agents,
      agentsResource.loading,
      agentsResource.error,
      connected,
      createChannel,
      applyChannel,
      reload,
      people,
      setActiveChannel,
      markRead,
      openDm,
      joinChannel,
      actionError,
      attach,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceData {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace must be used inside <WorkspaceProvider>");
  return value;
}

/**
 * Subscribe to the shared stream for as long as this component is mounted,
 * optionally adding a topic to the connection.
 *
 * Use this rather than `useChannelStream` directly. A second EventSource would
 * work, look correct locally, and cost every user one of their handful of
 * per-origin connections for the life of the tab.
 */
export function useStreamTopic(topic: string | null, handler: StreamHandler): void {
  const { attach } = useWorkspace();

  // The handler closes over state and changes most renders. Keeping it in a ref
  // means a re-render never detaches and re-attaches the subscription — which
  // for a topic-carrying subscriber would rebuild the EventSource.
  const ref = useRef(handler);
  ref.current = handler;

  useEffect(() => attach(topic, (event) => ref.current(event)), [attach, topic]);
}
