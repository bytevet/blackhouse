import type { ReactElement, ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  BubbleChatIcon,
  CompassIcon,
  LockIcon,
  PlusSignIcon,
  Search01Icon,
  Settings01Icon,
  SidebarLeftIcon,
} from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationsToggle } from "@/components/workspace/notifications-toggle";
import { cn } from "@/lib/utils";
import { ActivityPill } from "./activity-pill";
import { AgentAvatar, UserAvatar } from "./agent-avatar";
import type { AgentView, ChannelView, UserView } from "./types";

const focusRing = "outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** The brand square, shared by the expanded header and the collapsed rail. */
const brandSquare =
  "grid size-8.5 flex-none place-items-center rounded-lg bg-primary text-[15px] font-bold text-primary-foreground";

/**
 * Workspace switcher, channel list, agent roster, current user.
 *
 * The roster is the part that matters: agents are *teammates* in this product,
 * so they sit in the same rail as the channels rather than in a settings page,
 * and each row carries both state signals — the process dot on the avatar, the
 * activity pill next to the handle, and the status line underneath saying what
 * it is actually doing.
 */
export function ChannelSidebar({
  workspace,
  channels,
  activeSlug,
  agents,
  activeAgentId = null,
  currentUser,
  channelsLoading = false,
  channelsError = null,
  agentsLoading = false,
  agentsError = null,
  collapsed = false,
  canCreateAgent = false,
  onToggleCollapsed,
  onCreateChannel,
  onBrowseChannels,
  onNewDm,
  onMessageAgent,
  onOpenSearch,
  onNavigate,
  onClose,
}: {
  workspace: { name: string; tagline: string };
  channels: ChannelView[];
  /** Null on a route that is not a channel — an agent, or the create dialog. */
  activeSlug: string | null;
  agents: AgentView[];
  /** The agent whose pane is open, so the rail can mark it the way it marks a channel. */
  activeAgentId?: string | null;
  currentUser: UserView;
  channelsLoading?: boolean;
  /** A roster that failed to load must say so. An empty rail would read as
   *  "this workspace has no agents", which is a different and much worse
   *  claim than "we could not reach the server". */
  channelsError?: string | null;
  agentsLoading?: boolean;
  agentsError?: string | null;
  /** Icon-strip mode. Absent on narrow viewports, where the rail is a drawer. */
  collapsed?: boolean;
  /** Admins only: agent lifecycle is admin-gated, so members get no "+". */
  canCreateAgent?: boolean;
  onToggleCollapsed?: () => void;
  onCreateChannel: () => void;
  /** Opens the dialog of public channels you have not joined, and archived ones. */
  onBrowseChannels?: () => void;
  /** Opens the DM picker. */
  onNewDm?: () => void;
  /** Opens (or creates) the DM with one agent. */
  onMessageAgent?: (agent: AgentView) => void;
  /** Opens the ⌘K palette. */
  onOpenSearch?: () => void;
  /** Called after any rail link is followed — closes the drawer on narrow. */
  onNavigate?: () => void;
  /** Set on narrow viewports, where the sidebar is a drawer. */
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  // What the create-agent dialog should leave on screen behind it.
  const createAgentState = { backgroundLocation: useLocation() };

  // The rail lists rooms you are in. Public channels you have not joined are
  // still in `channels` — "Browse channels" offers them.
  const joined = channels.filter((c) => c.kind === "channel" && c.joined);
  const dms = channels.filter((c) => c.kind === "dm");
  const agentsById = new Map(agents.map((a) => [a.id, a]));

  if (collapsed) {
    return (
      <CollapsedRail
        channels={joined}
        dms={dms}
        agentsById={agentsById}
        onOpenSearch={onOpenSearch}
        activeSlug={activeSlug}
        agents={agents}
        activeAgentId={activeAgentId}
        currentUser={currentUser}
        canCreateAgent={canCreateAgent}
        onExpand={onToggleCollapsed}
        onNavigate={onNavigate}
      />
    );
  }

  return (
    <aside className="flex h-full min-h-0 w-(--bh-rail-w) max-w-[86vw] flex-none flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      {/* Shares the channel header's height so the two bottom borders meet as
          one rule instead of stepping by a few pixels at the seam. */}
      <div className="flex h-(--bh-topstrip-h) flex-none items-center gap-2.5 border-b border-sidebar-border px-3.5">
        <Link
          to="/channels"
          onClick={onClose}
          aria-label="Blackhouse home"
          className={cn(brandSquare, focusRing)}
        >
          B
        </Link>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm leading-tight font-semibold">{workspace.name}</div>
          {/* Clipped rather than wrapped: the header is a fixed height shared
              with the channel bar next to it, so a second line here would
              break the rule across the top of the screen. */}
          <div className="mt-0.5 truncate text-xs text-muted-foreground">{workspace.tagline}</div>
        </div>
        {onOpenSearch && (
          <RailTip label={t("search.open")}>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onOpenSearch}
              aria-label={t("search.open")}
              className="text-muted-foreground hover:bg-sidebar-accent"
            >
              <HugeiconsIcon icon={Search01Icon} />
            </Button>
          </RailTip>
        )}
        {onToggleCollapsed && (
          <RailTip label="Collapse sidebar">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onToggleCollapsed}
              aria-label="Collapse sidebar"
              className="text-muted-foreground hover:bg-sidebar-accent"
            >
              <HugeiconsIcon icon={SidebarLeftIcon} />
            </Button>
          </RailTip>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2.5">
        <SectionHeading label="Channels" onAdd={onCreateChannel} addLabel="Create channel" first />
        <div className="flex flex-col gap-px">
          {joined.map((channel) => (
            <ChannelRow
              key={channel.id}
              channel={channel}
              active={channel.slug === activeSlug}
              onNavigate={onNavigate}
            />
          ))}
          {channelsError && (
            <RailNote tone="danger">Channels unavailable — {channelsError}</RailNote>
          )}
          {!channelsError && channelsLoading && channels.length === 0 && (
            <RailNote>Loading channels…</RailNote>
          )}
          {!channelsError && !channelsLoading && joined.length === 0 && (
            <RailNote>No channels yet</RailNote>
          )}
          {onBrowseChannels && (
            <button
              type="button"
              onClick={onBrowseChannels}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                focusRing,
              )}
            >
              <HugeiconsIcon icon={CompassIcon} className="size-3.5 flex-none" />
              <span className="min-w-0 truncate">{t("rail.browseChannels")}</span>
            </button>
          )}
        </div>

        <SectionHeading
          label={t("rail.directMessages")}
          onAdd={onNewDm}
          addLabel={onNewDm ? t("rail.newDm") : undefined}
        />
        <div className="flex flex-col gap-px">
          {dms.map((dm) => (
            <DmRow
              key={dm.id}
              dm={dm}
              agent={dmAgent(dm, agentsById)}
              active={dm.slug === activeSlug}
              onNavigate={onNavigate}
            />
          ))}
          {!channelsError && !channelsLoading && dms.length === 0 && (
            <RailNote>{t("rail.noDms")}</RailNote>
          )}
        </div>

        <SectionHeading
          label="Agents"
          count={agents.length}
          to={canCreateAgent ? "/agents/new" : undefined}
          toState={createAgentState}
          addLabel={canCreateAgent ? "Create agent" : undefined}
        />
        <div className="flex flex-col gap-0.5">
          {agents.map((agent) => (
            <AgentRow
              key={agent.id}
              agent={agent}
              active={agent.id === activeAgentId}
              onNavigate={onNavigate}
              onMessage={onMessageAgent ? () => onMessageAgent(agent) : undefined}
            />
          ))}
          {agentsError && <RailNote tone="danger">Roster unavailable — {agentsError}</RailNote>}
          {!agentsError && agentsLoading && agents.length === 0 && (
            <RailNote>Loading agents…</RailNote>
          )}
          {!agentsError && !agentsLoading && agents.length === 0 && (
            <RailNote>
              {canCreateAgent
                ? "No agents yet — create one to mention it here"
                : "No agents yet — an admin creates them"}
            </RailNote>
          )}
        </div>
      </div>

      {/* Who you are, then the two workspace-level controls. The theme toggle
          sits here rather than in the header because it is not part of the
          workspace's identity — it is a preference, and it belongs with the
          settings link at the foot of the rail. */}
      <div className="flex items-center gap-2 border-t border-sidebar-border px-3 py-2">
        <UserAvatar name={currentUser.name} size={28} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold">{currentUser.name}</div>
          <div className="text-[11px] text-muted-foreground">{currentUser.role ?? "member"}</div>
        </div>
        <NotificationsToggle />
        <ThemeToggle className="text-muted-foreground hover:bg-sidebar-accent" />
        <Button
          variant="ghost"
          size="icon-sm"
          nativeButton={false}
          render={<Link to="/settings" onClick={onClose} aria-label="Workspace settings" />}
          className="text-muted-foreground hover:bg-sidebar-accent"
        >
          <HugeiconsIcon icon={Settings01Icon} />
        </Button>
      </div>
    </aside>
  );
}

/** A tooltip on the right of a rail control. `children` is the trigger element. */
function RailTip({ label, children }: { label: ReactNode; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

/** One quiet line in the rail — loading, empty, or a load failure. */
function RailNote({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?: "muted" | "danger";
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : undefined}
      className={cn(
        "px-2.5 py-1.5 text-xs leading-relaxed wrap-anywhere",
        tone === "danger" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {children}
    </div>
  );
}

function SectionHeading({
  label,
  count,
  onAdd,
  to,
  toState,
  addLabel,
  first = false,
}: {
  label: string;
  count?: number;
  onAdd?: () => void;
  to?: string;
  /** Router state for `to` — carries the background location for modal routes. */
  toState?: unknown;
  /** Omit (with `to` and `onAdd`) for a heading with no add button. */
  addLabel?: string;
  /** First heading in the rail: no lead-in space above it. */
  first?: boolean;
}) {
  const addClass = "text-muted-foreground hover:bg-sidebar-accent";
  return (
    <div className={cn("flex items-center gap-1.5 pr-1.5 pb-1 pl-2", first ? "pt-1" : "pt-4")}>
      <span className="flex-1 text-xs tracking-wider text-muted-foreground uppercase">{label}</span>
      {count != null && <span className="text-xs text-muted-foreground">{count}</span>}
      {!addLabel ? null : to ? (
        <Button
          variant="outline"
          size="icon-xs"
          nativeButton={false}
          render={<Link to={to} state={toState} aria-label={addLabel} />}
          className={addClass}
        >
          <HugeiconsIcon icon={PlusSignIcon} />
        </Button>
      ) : (
        <Button
          variant="outline"
          size="icon-xs"
          onClick={onAdd}
          aria-label={addLabel}
          className={addClass}
        >
          <HugeiconsIcon icon={PlusSignIcon} />
        </Button>
      )}
    </div>
  );
}

function ChannelRow({
  channel,
  active,
  onNavigate,
}: {
  channel: ChannelView;
  active: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      to={`/channels/${channel.slug}`}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2 rounded-lg px-2 py-1",
        focusRing,
        active
          ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
          : channel.unreadCount > 0
            ? "font-semibold text-foreground hover:bg-sidebar-accent"
            : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
      )}
    >
      {/*
        `#` or a lock, the convention people already know from every other
        channel app. It replaces the sigil rather than sitting beside it: the
        two are the same fact about a room, and a `#` next to a lock reads as a
        public channel wearing a padlock. Not `aria-hidden` when private —
        "private" is information, where `#` is decoration.
      */}
      <span
        aria-hidden={!channel.isPrivate}
        title={channel.isPrivate ? "Private — members only" : undefined}
        className={cn(
          "inline-flex flex-none items-center",
          active ? "text-primary" : "text-muted-foreground",
        )}
      >
        {channel.isPrivate ? (
          <HugeiconsIcon icon={LockIcon} className="size-3" aria-label="Private" />
        ) : (
          "#"
        )}
      </span>
      <span className="min-w-0 truncate">{channel.slug}</span>
      <RowBadges unread={channel.unreadCount} mentions={channel.mentionCount} />
    </Link>
  );
}

/**
 * Unread and mention counts at the end of a row.
 *
 * A mention is addressed to you and gets the loud, destructive-toned badge
 * with an `@`; plain unread conversation gets the quiet one. When both apply
 * only the mention shows — it is the one that needs you.
 */
function RowBadges({ unread, mentions }: { unread: number; mentions: number }) {
  const { t } = useTranslation();
  if (mentions > 0) {
    return (
      <span
        title={t("rail.mentionsTitle", { count: mentions })}
        data-testid="mention-badge"
        className="ml-auto flex-none rounded-full bg-destructive px-1.5 text-xs font-semibold text-white"
      >
        @{mentions > 99 ? "99+" : mentions}
      </span>
    );
  }
  if (unread > 0) {
    return (
      <span
        title={t("rail.unreadTitle", { count: unread })}
        data-testid="unread-badge"
        className="ml-auto flex-none rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground"
      >
        {unread > 99 ? "99+" : unread}
      </span>
    );
  }
  return null;
}

/**
 * The agent on the other end of a DM: the roster's live copy, or — when the
 * roster no longer has it, because it was destroyed — a tile that says so.
 * Undefined for a DM with a person.
 */
export function dmAgent(dm: ChannelView, roster: Map<string, AgentView>): AgentView | undefined {
  const peer = dm.peer;
  if (peer?.kind !== "agent") return undefined;
  return (
    roster.get(peer.id) ?? {
      id: peer.id,
      handle: peer.handle,
      displayName: peer.displayName,
      status: "destroyed",
      activity: "unknown",
      statusLine: null,
    }
  );
}

/** Display name for a DM: the person, or the agent's handle. */
export function dmLabel(dm: ChannelView): string {
  const peer = dm.peer;
  if (!peer) return dm.name;
  return peer.kind === "user" ? peer.name : `@${peer.handle}`;
}

/**
 * One DM in the rail: the person's round avatar, or the agent's tile with its
 * process dot — a DM with an agent is still a conversation with a live machine.
 */
function DmRow({
  dm,
  agent,
  active,
  onNavigate,
}: {
  dm: ChannelView;
  /** The roster's live copy, when the peer is an agent. */
  agent?: AgentView;
  active: boolean;
  onNavigate?: () => void;
}) {
  const unread = dm.unreadCount > 0;
  const label = dmLabel(dm);
  return (
    <Link
      to={`/channels/${dm.slug}`}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2 rounded-lg px-2 py-1",
        focusRing,
        active
          ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
          : unread
            ? "font-semibold text-foreground hover:bg-sidebar-accent"
            : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
      )}
    >
      {agent ? (
        <AgentAvatar agent={agent} size={20} surface="ring-sidebar" />
      ) : (
        <UserAvatar name={label} size={20} />
      )}
      <span className="min-w-0 truncate">{label}</span>
      <RowBadges unread={dm.unreadCount} mentions={dm.mentionCount} />
    </Link>
  );
}

function AgentRow({
  agent,
  active,
  onNavigate,
  onMessage,
}: {
  agent: AgentView;
  active?: boolean;
  onNavigate?: () => void;
  /** "Message @x" — a sibling of the link, never nested inside it. */
  onMessage?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="group/agent relative">
      <AgentLink agent={agent} active={active} onNavigate={onNavigate} />
      {onMessage && (
        <Button
          variant="outline"
          size="icon-xs"
          onClick={() => {
            onNavigate?.();
            onMessage();
          }}
          aria-label={t("dm.messageHandle", { handle: agent.handle })}
          title={t("dm.messageHandle", { handle: agent.handle })}
          // Hover/focus-revealed on pointer devices; always there on touch,
          // where there is no hover to reveal it.
          className="absolute top-2 right-2 bg-sidebar text-muted-foreground opacity-100 group-hover/agent:opacity-100 focus-visible:opacity-100 hover:bg-sidebar-accent pointer-fine:opacity-0"
        >
          <HugeiconsIcon icon={BubbleChatIcon} />
        </Button>
      )}
    </div>
  );
}

function AgentLink({
  agent,
  active,
  onNavigate,
}: {
  agent: AgentView;
  active?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      to={`/agents/${agent.id}`}
      onClick={onNavigate}
      // An open agent is a room you are in, exactly like an open channel, so it
      // gets the same selected treatment rather than looking like a link you
      // have not followed.
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-start gap-2 rounded-lg p-2 hover:bg-sidebar-accent",
        focusRing,
        active && "bg-sidebar-accent",
      )}
    >
      <span className="mt-px">
        <AgentAvatar agent={agent} size={30} surface="ring-sidebar" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="text-sm font-semibold">@{agent.handle}</span>
          <ActivityPill activity={agent.activity} />
        </span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
          {agent.statusLine ?? agent.status}
        </span>
      </span>
    </Link>
  );
}

/**
 * The rail at 60px: initials and avatars, no labels.
 *
 * Every target carries a `Tooltip` because that is the only thing standing
 * between a column of two-letter squares and a guessing game — collapsing the
 * rail trades names for space, and the tooltip is what makes that trade
 * reversible without expanding again. The process dot stays: it is the signal
 * you most need at a glance, and it survives the loss of the status line.
 */
function CollapsedRail({
  channels,
  dms,
  agentsById,
  onOpenSearch,
  activeSlug,
  agents,
  activeAgentId,
  currentUser,
  canCreateAgent,
  onExpand,
  onNavigate,
}: {
  channels: ChannelView[];
  dms: ChannelView[];
  agentsById: Map<string, AgentView>;
  onOpenSearch?: () => void;
  activeSlug: string | null;
  agents: AgentView[];
  activeAgentId: string | null;
  currentUser: UserView;
  canCreateAgent: boolean;
  onExpand?: () => void;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const createAgentState = { backgroundLocation: useLocation() };

  return (
    <aside className="flex min-h-0 w-15 flex-none flex-col items-center gap-2 border-r border-sidebar-border bg-sidebar py-3 text-sidebar-foreground">
      <RailTip label="Expand sidebar">
        <button
          type="button"
          onClick={onExpand}
          aria-label="Expand sidebar"
          className={cn(brandSquare, focusRing, "cursor-pointer")}
        >
          B
        </button>
      </RailTip>

      {onOpenSearch && (
        <RailTip label={t("search.open")}>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onOpenSearch}
            aria-label={t("search.open")}
            className="text-muted-foreground hover:bg-sidebar-accent"
          >
            <HugeiconsIcon icon={Search01Icon} />
          </Button>
        </RailTip>
      )}

      <RailDivider />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col items-center gap-1.5 py-1">
          {channels.map((channel) => {
            const active = channel.slug === activeSlug;
            return (
              <RailTip
                key={channel.id}
                label={`${channel.isPrivate ? "🔒 " : "#"}${channel.slug}${
                  channel.isPrivate ? " · private" : ""
                }${channel.unreadCount ? ` · ${channel.unreadCount} unread` : ""}`}
              >
                <Link
                  to={`/channels/${channel.slug}`}
                  onClick={onNavigate}
                  aria-label={`#${channel.slug}`}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    // Inset ring rather than a border when active, so selecting
                    // a square does not change its size and shift the column.
                    "relative grid size-8.5 flex-none place-items-center rounded-lg text-sm font-semibold",
                    focusRing,
                    active
                      ? "bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-primary ring-inset"
                      : "border border-sidebar-border bg-background text-muted-foreground hover:bg-sidebar-accent",
                  )}
                >
                  {channel.slug.slice(0, 1).toUpperCase()}
                  {channel.isPrivate && <RailLock />}
                  {channel.unreadCount > 0 && <RailBadge count={channel.unreadCount} />}
                  {channel.hasMention && <RailMentionDot />}
                </Link>
              </RailTip>
            );
          })}

          {dms.length > 0 && <RailDivider />}

          {dms.map((dm) => {
            const active = dm.slug === activeSlug;
            const label = dmLabel(dm);
            const agent = dmAgent(dm, agentsById);
            return (
              <RailTip
                key={dm.id}
                label={`${label}${dm.unreadCount ? ` · ${dm.unreadCount} unread` : ""}`}
              >
                <Link
                  to={`/channels/${dm.slug}`}
                  onClick={onNavigate}
                  aria-label={label}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative grid size-9.5 flex-none place-items-center rounded-xl",
                    focusRing,
                    active && "bg-sidebar-accent",
                  )}
                >
                  {agent ? (
                    <AgentAvatar agent={agent} size={28} surface="ring-sidebar" />
                  ) : (
                    <UserAvatar name={label} size={28} />
                  )}
                  {dm.unreadCount > 0 && <RailBadge count={dm.unreadCount} />}
                </Link>
              </RailTip>
            );
          })}

          {agents.length > 0 && <RailDivider />}

          {agents.map((agent) => (
            <RailTip
              key={agent.id}
              label={`@${agent.handle} · ${agent.activity} · ${agent.statusLine ?? agent.status}`}
            >
              <Link
                to={`/agents/${agent.id}`}
                onClick={onNavigate}
                aria-label={`@${agent.handle}`}
                aria-current={agent.id === activeAgentId ? "page" : undefined}
                className={cn(
                  "grid size-9.5 flex-none place-items-center rounded-xl",
                  focusRing,
                  agent.id === activeAgentId && "bg-sidebar-accent",
                )}
              >
                <AgentAvatar agent={agent} size={30} surface="ring-sidebar" />
              </Link>
            </RailTip>
          ))}

          {canCreateAgent && (
            <RailTip label="Create agent">
              <Link
                to="/agents/new"
                state={createAgentState}
                onClick={onNavigate}
                aria-label="Create agent"
                className={cn(
                  "grid size-8.5 flex-none place-items-center rounded-lg border border-dashed border-sidebar-border text-muted-foreground hover:bg-sidebar-accent",
                  focusRing,
                )}
              >
                <HugeiconsIcon icon={PlusSignIcon} className="size-4" />
              </Link>
            </RailTip>
          )}
        </div>
      </div>

      <div className="mt-auto flex flex-col items-center gap-2 pt-2">
        <NotificationsToggle side="right" />
        <ThemeToggle className="text-muted-foreground hover:bg-sidebar-accent" />
        <RailTip label="Workspace settings">
          <Button
            variant="ghost"
            size="icon-sm"
            nativeButton={false}
            render={<Link to="/settings" onClick={onNavigate} aria-label="Workspace settings" />}
            className="text-muted-foreground hover:bg-sidebar-accent"
          >
            <HugeiconsIcon icon={Settings01Icon} />
          </Button>
        </RailTip>
        <RailTip label={`${currentUser.name} · ${currentUser.role ?? "member"}`}>
          <span className="grid place-items-center">
            <UserAvatar name={currentUser.name} size={30} />
          </span>
        </RailTip>
      </div>
    </aside>
  );
}

function RailDivider() {
  return <Separator aria-hidden className="my-1 w-6! flex-none bg-sidebar-border" />;
}

function RailBadge({ count }: { count: number }) {
  return (
    <span className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] text-primary-foreground">
      {count > 99 ? "99+" : count}
    </span>
  );
}

/**
 * The private marker on a collapsed square.
 *
 * Bottom-left because the other three corners are taken: unread sits top-right
 * and a mention bottom-right, and a marker that collides with either would
 * hide the one that is actually urgent.
 */
function RailLock() {
  return (
    <span
      aria-hidden
      className="absolute -bottom-1 -left-1 grid size-3.5 place-items-center rounded-full bg-sidebar text-muted-foreground"
    >
      <HugeiconsIcon icon={LockIcon} className="size-2" />
    </span>
  );
}

/** A mention is louder than an unread count, so it gets its own mark. */
function RailMentionDot() {
  return (
    <span
      aria-hidden
      className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-destructive ring-2 ring-sidebar"
    />
  );
}
