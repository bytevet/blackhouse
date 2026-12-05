import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useOutletContext, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { AlertCircleIcon, Archive01Icon, InformationCircleIcon } from "@hugeicons/core-free-icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  ChannelHeader,
  DmHeader,
  type ChannelManageAction,
} from "@/components/channel/channel-header";
import { ChannelManageDialogs } from "@/components/channel/channel-manage-dialogs";
import { Composer } from "@/components/channel/composer";
import { MembersDialog } from "@/components/channel/members-dialog";
import { Transcript } from "@/components/channel/transcript";
import {
  fetchChannel,
  fetchChannelMembers,
  removeChannelMember,
  type ChannelMembers,
} from "@/components/channel/channel-api";
import type { MentionPerson } from "@/components/channel/mention-autocomplete";
import { useDocumentVisible } from "@/hooks/use-document-visible";
import { useIsAdmin } from "@/lib/use-role";
import { SharedAgentNotice } from "@/components/channel/shared-agent-notice";
import { dmAgent } from "@/components/channel/channel-sidebar";
import { useStreamTopic } from "@/components/workspace/workspace-context";
import type { DeliveryMode, UserView } from "@/components/channel/types";
import { useChannelData } from "@/components/channel/use-channel-data";
import { useWorkspace } from "@/components/workspace/workspace-context";
import type { ShellContext } from "@/layouts/app-shell";
import { useSession } from "@/lib/auth-client";

/**
 * One channel: header, transcript, composer.
 *
 * The rail, the workspace data and the create-channel dialog moved to
 * `AppShell` — this renders inside it now, so that an agent opening in the same
 * content area does not take the channel list and roster down with it. What is
 * left is a layout over `useChannelData`: the draft and the delivery mode, and
 * nothing else.
 */

export function ChannelPage() {
  const { slug = "general" } = useParams();
  const { onOpenSidebar } = useOutletContext<ShellContext>() ?? {};
  const { data: session } = useSession();
  const workspace = useWorkspace();

  const currentUser = useMemo<UserView | null>(
    () =>
      session?.user
        ? { id: session.user.id, name: session.user.name, role: session.user.role ?? null }
        : null,
    [session?.user],
  );

  const data = useChannelData(slug, currentUser);
  const { channel } = data;
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const isAdmin = useIsAdmin();
  const isDm = channel?.kind === "dm";
  const peer = channel?.peer ?? null;
  const peerAgent = channel
    ? dmAgent(channel, new Map(workspace.agents.map((a) => [a.id, a])))
    : undefined;
  const [manage, setManage] = useState<ChannelManageAction | null>(null);

  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<DeliveryMode>("queue");
  const [membersOpen, setMembersOpen] = useState(false);
  const [members, setMembers] = useState<ChannelMembers | null>(null);
  /** Bumped on a `channel.members` frame, to refetch and to re-poke the dialog. */
  const [membersRev, setMembersRev] = useState(0);

  const channelId = channel?.id ?? null;
  const reloadDetail = data.reloadDetail;

  // --- Reading ------------------------------------------------------------

  // The provider skips the unread bump for the room on screen, and suppresses
  // its desktop notifications.
  const { setActiveChannel, markRead } = workspace;
  useEffect(() => {
    setActiveChannel(channelId);
    return () => setActiveChannel(null);
  }, [channelId, setActiveChannel]);

  // Read up to the newest message whenever it changes while you are looking —
  // on open, as messages arrive, and when the tab comes back into view.
  // Debounced so a burst of arrivals is one request.
  const visible = useDocumentVisible();
  const newestSeq = data.newestSeq;
  const loaded = !data.transcriptLoading;
  useEffect(() => {
    if (!channelId || !visible || !loaded) return;
    const timer = window.setTimeout(() => markRead(channelId, newestSeq || undefined), 350);
    return () => window.clearTimeout(timer);
  }, [channelId, newestSeq, visible, loaded, markRead]);

  // --- A search jump --------------------------------------------------------

  const focusMessageId =
    (location.state as { focusMessageId?: string } | null)?.focusMessageId ?? null;
  const [focusMissing, setFocusMissing] = useState(false);
  const ensureMessage = data.ensureMessage;
  useEffect(() => {
    setFocusMissing(false);
    if (!focusMessageId || !loaded) return;
    let live = true;
    void ensureMessage(focusMessageId).then((found) => {
      if (live && !found) setFocusMissing(true);
    });
    return () => {
      live = false;
    };
  }, [focusMessageId, loaded, ensureMessage, location.key]);
  useStreamTopic(null, (event) => {
    if (event.type === "channel.members") {
      setMembersRev((n) => n + 1);
      // The header's counts and the viewer flags come from the detail.
      if (event.channelId === channelId) reloadDetail();
    }
    if (event.type === "channel.updated" && event.channelId === channelId) {
      // Fetched by id: after a rename the old slug in the URL no longer
      // resolves, and following the room beats a "not found" for everyone in it.
      fetchChannel(event.channelId)
        .then((next) => {
          if (next.slug !== slug) navigate(`/channels/${next.slug}`, { replace: true });
          else reloadDetail();
        })
        .catch(() => reloadDetail());
    }
    if (event.type === "channel.deleted" && event.channelId === channelId) {
      navigate("/channels/general", { replace: true });
    }
  });

  // The roster the composer offers, not the whole workspace: only a member can
  // be mentioned here, so offering the rest is offering a mention that will be
  // refused.
  const channelKey = channel?.slug ?? slug;
  useEffect(() => {
    let live = true;
    fetchChannelMembers(channelKey)
      .then((next) => live && setMembers(next))
      .catch(() => live && setMembers(null));
    return () => {
      live = false;
    };
  }, [channelKey, membersRev]);

  const memberAgents = useMemo(() => {
    if (!members) return workspace.agents;
    const ids = new Set(members.agents.map((a) => a.id));
    return workspace.agents.filter((a) => ids.has(a.id));
  }, [members, workspace.agents]);

  const knownHandles = useMemo(() => memberAgents.map((a) => a.handle), [memberAgents]);

  /**
   * Who `@username` can reach here: everyone for a public channel, the members
   * for a private one or a DM. Only people with a username can be named.
   */
  const mentionPeople = useMemo<MentionPerson[]>(() => {
    const everyone = workspace.people.filter((p): p is typeof p & { username: string } =>
      Boolean(p.username),
    );
    if (!channel?.isPrivate) return everyone;
    if (!members) return [];
    const ids = new Set(members.people.map((p) => p.id));
    return everyone.filter((p) => ids.has(p.id));
  }, [workspace.people, channel?.isPrivate, members]);

  const selfUsername =
    (session?.user as { username?: string | null } | undefined)?.username ?? null;
  const mentionTargets = useMemo(
    () => ({
      agentHandles: knownHandles,
      usernames: workspace.people.map((p) => p.username ?? "").filter(Boolean),
      selfUsername,
    }),
    [knownHandles, workspace.people, selfUsername],
  );

  const messageActions = useMemo(
    () => ({
      currentUserId: currentUser?.id ?? null,
      isAdmin,
      onEdit: data.editMessage,
      onDelete: data.deleteMessage,
    }),
    [currentUser?.id, isAdmin, data.editMessage, data.deleteMessage],
  );

  // Leaving is removing your own membership row.
  const leaveChannel = useCallback(async () => {
    if (!channel || !currentUser) return;
    const detail = await fetchChannel(channel.slug).catch(() => null);
    const mine = detail?.members.find((m) => m.userId === currentUser.id);
    if (!mine) return;
    try {
      await removeChannelMember(channel.slug, mine.id);
      workspace.reload();
      navigate("/channels/general", { replace: true });
    } catch {
      reloadDetail();
    }
  }, [channel, currentUser, workspace, navigate, reloadDetail]);

  const dmName =
    peer?.kind === "user" ? peer.name : peer?.kind === "agent" ? `@${peer.handle}` : "";

  /**
   * Posting is optimistic, and the *outcome* is the server's.
   *
   * The draft is cleared only once the post is accepted: a failed send that
   * silently ate what you typed is worse than one that leaves it in the box for
   * you to retry. Whether the run was queued — and why — comes back on the
   * response and is rendered as the chip under the message; the client no
   * longer guesses from the roster's `activity`.
   */
  const send = useCallback(async () => {
    const body = draft.trim();
    if (!body) return;
    if (await data.send(body, mode)) setDraft("");
  }, [data, draft, mode]);

  return (
    <>
      {channel ? (
        <>
          {isDm ? (
            <DmHeader
              channel={channel}
              agent={peerAgent}
              live={workspace.live}
              onOpenSidebar={onOpenSidebar}
            />
          ) : (
            <ChannelHeader
              channel={channel}
              live={workspace.live}
              onToggleAutoApprove={(next) => void data.setAutoApprove(next)}
              onManageMembers={() => setMembersOpen(true)}
              onManage={setManage}
              onLeaveChannel={() => void leaveChannel()}
              onOpenSidebar={onOpenSidebar}
              viewer={data.viewer}
              isArchived={data.isArchived}
            />
          )}

          {peer?.kind === "agent" && <SharedAgentNotice handle={peer.handle} />}

          {focusMissing && (
            <Alert role="status" className="mx-3 mt-2 w-auto shrink-0 sm:mx-6">
              <HugeiconsIcon icon={InformationCircleIcon} />
              <AlertDescription className="flex items-center gap-2">
                <span className="min-w-0 flex-1">{t("search.notLoaded")}</span>
                <Button variant="ghost" size="sm" onClick={() => setFocusMissing(false)}>
                  {t("common.close")}
                </Button>
              </AlertDescription>
            </Alert>
          )}

          <div className="flex min-h-0 flex-1">
            <Transcript
              entries={data.entries}
              knownHandles={knownHandles}
              mentionTargets={mentionTargets}
              messageActions={messageActions}
              focusMessageId={focusMessageId}
              emptyText={isDm ? t("dm.emptyRoom", { name: dmName }) : undefined}
              loading={data.transcriptLoading}
              error={data.transcriptError}
              onRetry={data.reloadTranscript}
              hasMore={data.hasMore}
              loadingMore={data.loadingMore}
              onLoadOlder={data.loadOlder}
              onCancelQueued={(runId) => void data.cancelQueued(runId)}
              onApproveDispatch={(id, prompt) => void data.approveDispatch(id, prompt)}
              onDenyDispatch={(id) => void data.denyDispatch(id)}
            />
          </div>

          {data.actionError && (
            <ActionError message={data.actionError} onDismiss={data.clearActionError} />
          )}

          {data.notMembers.length > 0 && (
            <NotMemberNote
              handles={data.notMembers}
              slug={channel.slug}
              onManage={() => setMembersOpen(true)}
              onDismiss={data.clearNotMembers}
            />
          )}

          {data.isArchived && (
            <Alert role="status" className="mx-3 w-auto shrink-0 sm:mx-6">
              <HugeiconsIcon icon={Archive01Icon} />
              <AlertTitle>{t("channelManage.archivedTitle")}</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="min-w-0 flex-[1_1_240px]">{t("channelManage.archivedBody")}</span>
                {data.viewer?.canManage && (
                  <Button size="sm" variant="outline" onClick={() => setManage("unarchive")}>
                    {t("channelManage.unarchiveMenu")}
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}

          <Composer
            disabled={data.isArchived}
            channelSlug={channel.slug}
            agents={memberAgents}
            people={mentionPeople}
            placeholder={
              !isDm
                ? undefined
                : peer?.kind === "agent"
                  ? t("dm.placeholderAgent", { name: dmName })
                  : t("dm.placeholder", { name: dmName })
            }
            label={isDm ? t("dm.composerLabel", { name: dmName }) : undefined}
            showMode={!isDm || peer?.kind === "agent"}
            value={draft}
            onChange={setDraft}
            mode={mode}
            onModeChange={setMode}
            onSend={() => void send()}
          />

          <MembersDialog
            onMessage={(target) => {
              setMembersOpen(false);
              void workspace.openDm(target);
            }}
            open={membersOpen && !isDm}
            onClose={() => setMembersOpen(false)}
            channelKey={channel.slug}
            channelSlug={channel.slug}
            isPrivate={channel.isPrivate}
            revision={membersRev}
            viewer={data.viewer}
            currentUserId={currentUser?.id ?? null}
          />

          <ChannelManageDialogs
            channel={channel}
            action={manage}
            onClose={() => setManage(null)}
            onUpdated={(row) => {
              data.applyDetail(row);
              if (row.slug !== channel.slug) navigate(`/channels/${row.slug}`, { replace: true });
            }}
            onDeleted={() => {
              workspace.reload();
              navigate("/channels/general", { replace: true });
            }}
          />
        </>
      ) : (
        <MissingChannel
          slug={slug}
          loading={data.channelLoading}
          error={data.channelError}
          onRetry={data.reload}
          onOpenSidebar={onOpenSidebar}
        />
      )}
    </>
  );
}

/**
 * A mention that resolved to a real agent which is not in this channel.
 *
 * The message posted and nothing was dispatched, which from the composer looks
 * exactly like an agent that is simply slow to answer. Borrows the queued
 * chip's dashed treatment because it is the same kind of statement — something
 * you said is not going to happen yet, and here is the way to change that.
 */
function NotMemberNote({
  handles,
  slug,
  onManage,
  onDismiss,
}: {
  handles: string[];
  slug: string;
  onManage: () => void;
  onDismiss: () => void;
}) {
  const names = handles.map((h) => `@${h}`).join(", ");
  return (
    <div
      role="status"
      className="mx-3 flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-dashed px-2.5 py-1 text-xs text-muted-foreground sm:mx-6"
    >
      <span className="min-w-0 flex-1">
        {names} {handles.length > 1 ? "are" : "is"} not in #{slug} — nothing was dispatched.
      </span>
      <Button variant="ghost" size="sm" onClick={onManage}>
        Add to channel
      </Button>
      <Button variant="ghost" size="sm" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}

/**
 * A write that failed, said out loud above the composer.
 *
 * Posting, approving and toggling auto-approve all land here. A silent failure
 * on any of the three would leave the screen looking like the action worked.
 */
function ActionError({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <Alert variant="destructive" className="mx-3 w-auto shrink-0 sm:mx-6">
      <HugeiconsIcon icon={AlertCircleIcon} />
      <AlertDescription className="flex items-center gap-2">
        <span className="min-w-0 flex-1 wrap-anywhere">{message}</span>
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          Dismiss
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/** No channel to show — either still loading, failed to load, or genuinely absent. */
function MissingChannel({
  slug,
  loading,
  error,
  onRetry,
  onOpenSidebar,
}: {
  slug: string;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenSidebar?: () => void;
}) {
  return (
    <div className="grid flex-1 place-items-center p-6 text-center">
      <div className="max-w-md">
        <div className="text-base font-semibold">
          {loading
            ? "Loading channel…"
            : error
              ? "Could not open this channel"
              : `#${slug} not found`}
        </div>
        <div className="mt-1.5 text-xs text-muted-foreground wrap-anywhere">
          {error ?? (loading ? "" : "It may have been archived, or the name may be misspelled.")}
        </div>
        {!loading && (
          <div className="mt-3.5 flex justify-center gap-2">
            <Button variant="outline" size="sm" onClick={onRetry}>
              Retry
            </Button>
            {onOpenSidebar && (
              <Button variant="ghost" size="sm" onClick={onOpenSidebar}>
                Browse channels
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
