import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Alert02Icon,
  Archive01Icon,
  ComputerTerminal01Icon,
  Delete02Icon,
  FlashIcon,
  Logout01Icon,
  Menu01Icon,
  MoreHorizontalIcon,
  Notification01Icon,
  PencilEdit02Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import { ActivityPill } from "./activity-pill";
import { AgentAvatar, UserAvatar } from "./agent-avatar";
import type { ChannelViewer } from "./channel-api";
import type { AgentView, ChannelView } from "./types";

/** What the overflow menu can ask the page to open. Each is gated on `viewer.canManage`. */
export type ChannelManageAction = "edit" | "archive" | "unarchive" | "delete";

/** `App.tsx` redirects `/channels` here; the server refuses to rename, archive or delete it. */
export const PROTECTED_CHANNEL = "general";

/**
 * `#slug`, who is in it, what it is about, and the controls that change the
 * room itself.
 *
 * The `auto-approve on` badge is permanent while the setting is on, and lives
 * in the header rather than the menu. A channel where agents dispatch each
 * other with no human hold must not look like any other channel — you have to
 * be able to tell from the top of the screen, without opening anything.
 */
export function ChannelHeader({
  channel,
  live = true,
  onToggleAutoApprove,
  onManageMembers,
  onManage,
  onLeaveChannel,
  onOpenSidebar,
  viewer = null,
  isArchived = false,
}: {
  channel: ChannelView;
  /** State of the multiplexed SSE connection. A transcript that has silently
   *  stopped updating looks exactly like a quiet channel, so the header says
   *  when it is no longer live. */
  live?: boolean;
  onToggleAutoApprove: (next: boolean) => void;
  /** Opens the members dialog — from the count, and from the overflow menu. */
  onManageMembers: () => void;
  /** Rename, archive, delete — only offered when `viewer.canManage`. */
  onManage?: (action: ChannelManageAction) => void;
  onLeaveChannel?: () => void;
  /** Present only on narrow viewports, where the sidebar is a drawer. */
  onOpenSidebar?: () => void;
  /** The server's flags for this user. Null while loading: nothing manageable is offered. */
  viewer?: ChannelViewer | null;
  isArchived?: boolean;
}) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmYolo, setConfirmYolo] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  return (
    // Two rows deep — title, then topic/repo — so this is taller than the
    // one-line breadcrumb bars and takes its own token. It is shared with the
    // sidebar's workspace block next to it, so the rule across the top of the
    // screen is continuous even when a channel has no topic.
    <header className="flex h-(--bh-topstrip-h) shrink-0 items-center gap-3 border-b px-3 md:px-5">
      {onOpenSidebar && (
        <Button
          variant="outline"
          size="icon-sm"
          onClick={onOpenSidebar}
          aria-label="Open channels"
          className="text-muted-foreground"
        >
          <HugeiconsIcon icon={Menu01Icon} />
        </Button>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span aria-hidden className="text-base text-muted-foreground">
            #
          </span>
          <h1 className="text-base font-bold">{channel.slug}</h1>
          <Separator orientation="vertical" className="h-3.5" />
          {/* The count is the way in to managing the roster, which is what the
              design makes it. The dashed underline is the affordance — it reads
              as editable rather than as a statistic. */}
          <button
            type="button"
            onClick={onManageMembers}
            title="Manage members"
            className="cursor-pointer rounded-sm text-xs text-muted-foreground underline decoration-dashed underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {channel.humanCount} humans · {channel.agentCount} agents
          </button>
        </div>
        <div className="mt-0.5 truncate text-xs text-muted-foreground">
          {channel.topic ?? "No topic set"}
          {channel.gitRepoUrl && (
            <>
              {" · "}
              <span>{channel.gitRepoUrl}</span>
              {channel.gitBranch && (
                <>
                  {" @ "}
                  <span>{channel.gitBranch}</span>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {!live && (
        <Badge
          variant="outline"
          role="status"
          title="Live updates are interrupted — reconnecting"
          className={toneClasses.warning.soft}
        >
          <span
            aria-hidden
            className={cn("size-1.5 animate-pulse rounded-full", toneClasses.warning.dot)}
          />
          reconnecting
        </Badge>
      )}

      {isArchived && (
        // Hidden on phones, where the header is tight and the banner above the
        // composer already says it.
        <Badge variant="outline" className={cn("hidden sm:inline-flex", toneClasses.neutral.soft)}>
          <HugeiconsIcon icon={Archive01Icon} />
          {t("channelManage.archivedBadge")}
        </Badge>
      )}

      {channel.autoApproveDispatch && (
        <Badge
          variant="outline"
          title="Agent→agent dispatch skips the human hold in this channel"
          className={toneClasses.info.soft}
        >
          <HugeiconsIcon icon={FlashIcon} />
          auto-approve on
        </Badge>
      )}

      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger
          render={<Button variant="outline" size="icon-sm" aria-label="Channel settings" />}
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[min(308px,78vw)] gap-0 overflow-hidden p-0">
          <ChannelMenu
            channel={channel}
            onManageMembers={() => {
              setMenuOpen(false);
              onManageMembers();
            }}
            onToggleAutoApprove={(next) => {
              // Turning the gate *off* is the dangerous direction, so it is the
              // one that asks. Turning it back on is a return to the safe state
              // and applies immediately.
              if (next) setConfirmYolo(true);
              else onToggleAutoApprove(false);
            }}
            viewer={viewer}
            isArchived={isArchived}
            onManage={(action) => {
              setMenuOpen(false);
              onManage?.(action);
            }}
            onLeaveChannel={() => {
              setMenuOpen(false);
              setConfirmLeave(true);
            }}
          />
        </PopoverContent>
      </Popover>

      <Dialog open={confirmYolo} onOpenChange={(open) => !open && setConfirmYolo(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Turn on auto-approve?</DialogTitle>
            <DialogDescription>
              Agents in #{channel.slug} will dispatch each other with no human approval. The
              dispatch cards still get written to the transcript, so you keep the record — you lose
              the hold.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Budget caps and loop guards still apply. The flip is recorded in the channel.
          </p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmYolo(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmYolo(false);
                setMenuOpen(false);
                onToggleAutoApprove(true);
              }}
            >
              Turn on auto-approve
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmLeave} onOpenChange={(open) => !open && setConfirmLeave(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Leave #{channel.slug}?</DialogTitle>
            <DialogDescription>
              You will stop receiving mentions from this channel. Agents stay where they are.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmLeave(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmLeave(false);
                onLeaveChannel?.();
              }}
            >
              Leave channel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </header>
  );
}

function ChannelMenu({
  channel,
  onToggleAutoApprove,
  onManageMembers,
  onManage,
  onLeaveChannel,
  viewer,
  isArchived,
}: {
  channel: ChannelView;
  onToggleAutoApprove: (next: boolean) => void;
  /** Opens the members dialog — from the count, and from the overflow menu. */
  onManageMembers: () => void;
  onManage: (action: ChannelManageAction) => void;
  onLeaveChannel: () => void;
  viewer: ChannelViewer | null;
  isArchived: boolean;
}) {
  const { t } = useTranslation();
  const on = channel.autoApproveDispatch;
  const canManage = viewer?.canManage ?? false;
  const permanent = channel.slug === PROTECTED_CHANNEL;
  // Turning the gate back on is open to anyone (it restores the safe state);
  // removing it takes the owner or an admin, as the server enforces.
  const switchLocked = !on && !canManage;
  const autoApproveSwitch = (
    <Switch
      size="sm"
      className="mt-1"
      checked={on}
      disabled={switchLocked}
      onCheckedChange={(checked) => onToggleAutoApprove(checked)}
      // The visible title is to the left; this is the switch's own
      // accessible name.
      aria-label="Auto-approve dispatches"
    />
  );

  return (
    <div>
      <div className="border-b px-3.5 py-2 text-[10.5px] tracking-wide text-muted-foreground uppercase">
        #{channel.slug} · channel settings
      </div>

      {/* The safety surface. Warning-toned even when off, because what it does
          is remove a gate — the row has to read as a hazard, not a preference. */}
      <div className={cn("px-3.5 py-3 transition-colors", on && toneClasses.warning.soft)}>
        <div className="flex items-start gap-2.5">
          <span
            className={cn(
              "mt-px grid size-7 shrink-0 place-items-center rounded-lg border",
              toneClasses.warning.soft,
            )}
          >
            <HugeiconsIcon icon={FlashIcon} className="size-3.5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-foreground">Auto-approve dispatches</span>
              <Badge
                variant="outline"
                className={cn("h-4 px-1 text-[9px] uppercase", toneClasses.warning.soft)}
              >
                yolo
              </Badge>
            </div>
            <p className="mt-1 text-xs leading-snug text-muted-foreground">
              Skip the approval hold — agents dispatch each other instantly in this channel.
              High-trust rooms only.
            </p>
            {on && (
              <div className={cn("mt-2 flex items-center gap-1 text-xs", toneClasses.warning.text)}>
                <HugeiconsIcon icon={Alert02Icon} className="size-3" />
                on for everyone in #{channel.slug}
              </div>
            )}
          </div>
          {switchLocked ? (
            // A disabled control swallows pointer events, so the tooltip hangs
            // off a focusable wrapper rather than the switch itself.
            <Tooltip>
              <TooltipTrigger
                render={<span tabIndex={0} className="mt-1 inline-flex rounded-full" />}
              >
                {autoApproveSwitch}
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                {t("channelManage.autoApproveLocked")}
              </TooltipContent>
            </Tooltip>
          ) : (
            autoApproveSwitch
          )}
        </div>
      </div>

      <Separator />

      <div className="p-1">
        <MenuItem icon={UserGroupIcon} onClick={onManageMembers}>
          Members
        </MenuItem>
        {canManage && (
          <MenuItem icon={PencilEdit02Icon} onClick={() => onManage("edit")}>
            {t("channelManage.editMenu")}
          </MenuItem>
        )}
        {canManage && !permanent && (
          <MenuItem
            icon={Archive01Icon}
            onClick={() => onManage(isArchived ? "unarchive" : "archive")}
          >
            {isArchived ? t("channelManage.unarchiveMenu") : t("channelManage.archiveMenu")}
          </MenuItem>
        )}
        <MenuItem icon={Notification01Icon}>Notification preferences</MenuItem>
        <MenuItem icon={Logout01Icon} danger onClick={onLeaveChannel}>
          Leave channel
        </MenuItem>
        {canManage && !permanent && (
          <MenuItem icon={Delete02Icon} danger onClick={() => onManage("delete")}>
            {t("channelManage.deleteMenu")}
          </MenuItem>
        )}
      </div>
    </div>
  );
}

function MenuItem({
  icon,
  children,
  danger,
  onClick,
}: {
  icon: React.ComponentProps<typeof HugeiconsIcon>["icon"];
  children: React.ReactNode;
  danger?: boolean;
  onClick?: () => void;
}) {
  return (
    <Button
      variant="ghost"
      onClick={onClick}
      className={cn(
        "w-full justify-start rounded-lg",
        danger
          ? "text-destructive hover:bg-destructive/10 hover:text-destructive"
          : "text-muted-foreground",
      )}
    >
      <HugeiconsIcon icon={icon} data-icon="inline-start" />
      {children}
    </Button>
  );
}

/**
 * The header of a DM: who is on the other end, not `#dm-…`.
 *
 * A DM has a fixed pair of members and no settings — no rename, archive,
 * member management or auto-approve — so none of the channel controls appear.
 * For an agent it carries both state signals, like every other surface, and a
 * way into its pane: the terminal is where the conversation actually lands.
 */
export function DmHeader({
  channel,
  agent,
  live = true,
  onOpenSidebar,
}: {
  channel: ChannelView;
  /** The roster's live copy of the agent, when the peer is one. */
  agent?: AgentView;
  live?: boolean;
  onOpenSidebar?: () => void;
}) {
  const { t } = useTranslation();
  const peer = channel.peer;
  const name =
    peer?.kind === "user" ? peer.name : peer?.kind === "agent" ? `@${peer.handle}` : channel.name;
  const sub =
    peer?.kind === "user"
      ? peer.username
        ? `@${peer.username}`
        : t("dm.directMessage")
      : peer?.kind === "agent"
        ? peer.displayName
        : t("dm.directMessage");

  return (
    <header className="flex h-(--bh-topstrip-h) shrink-0 items-center gap-3 border-b px-3 md:px-5">
      {onOpenSidebar && (
        <Button
          variant="outline"
          size="icon-sm"
          onClick={onOpenSidebar}
          aria-label="Open channels"
          className="text-muted-foreground"
        >
          <HugeiconsIcon icon={Menu01Icon} />
        </Button>
      )}

      {agent ? (
        <AgentAvatar agent={agent} size={32} />
      ) : (
        <UserAvatar name={peer?.kind === "user" ? peer.name : name} size={32} />
      )}

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="truncate text-base font-bold">{name}</h1>
          {agent && <ActivityPill activity={agent.activity} size="sm" />}
        </div>
        <div className="mt-0.5 truncate text-xs text-muted-foreground">
          {sub}
          {agent && ` · ${agent.statusLine ?? agent.status}`}
        </div>
      </div>

      {!live && (
        <Badge
          variant="outline"
          role="status"
          title="Live updates are interrupted — reconnecting"
          className={toneClasses.warning.soft}
        >
          <span
            aria-hidden
            className={cn("size-1.5 animate-pulse rounded-full", toneClasses.warning.dot)}
          />
          reconnecting
        </Badge>
      )}

      {agent && agent.status !== "destroyed" && (
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link to={`/agents/${agent.id}`} />}
        >
          <HugeiconsIcon icon={ComputerTerminal01Icon} data-icon="inline-start" />
          <span className="hidden sm:inline">{t("dm.openAgent")}</span>
          <span className="sm:hidden">{t("dm.openAgentShort")}</span>
        </Button>
      )}
    </header>
  );
}
