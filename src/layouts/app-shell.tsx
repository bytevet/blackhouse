import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Outlet, useMatch, useNavigate, useParams } from "react-router";
import { ChannelSidebar } from "@/components/channel/channel-sidebar";
import { normaliseRepoUrl } from "@/components/channel/channel-api";
import { CreateChannelDialog } from "@/components/channel/create-channel-dialog";
import { useMediaQuery } from "@/components/channel/use-media-query";
import type { UserView } from "@/components/channel/types";
import { WorkspaceProvider, useWorkspace } from "@/components/workspace/workspace-context";
import { BrowseChannelsDialog } from "@/components/workspace/browse-channels-dialog";
import { DmPickerDialog } from "@/components/workspace/dm-picker-dialog";
import { SearchPalette } from "@/components/workspace/search-palette";
import { useSidebarCollapsed } from "@/components/workspace/use-sidebar-collapsed";
import { useSession } from "@/lib/auth-client";
import { useIsAdmin } from "@/lib/use-role";

/**
 * The one shell every room renders inside.
 *
 * Channels and agents used to be separate full-viewport screens, each with its
 * own sidebar — so opening an agent cost you the channel list, the roster and
 * the transcript you were reading, and getting back meant a breadcrumb. Agents
 * are meant to read as teammates in a workspace, and the workspace vanished the
 * moment you looked at one.
 *
 * Now the rail is permanent and only the centre swaps. The prototype models
 * that as `view: 'channel' | 'agent'` state; here it is a layout route with an
 * `<Outlet />`, which gets the same result while keeping every room a real URL —
 * deep links, the back button, and an agent you can paste to a colleague.
 */

/** Header of the rail. The instance has no workspace record to read from yet. */
const WORKSPACE = { name: "Blackhouse", tagline: "blackhouse · self-hosted" };

export function AppShell() {
  return (
    <WorkspaceProvider>
      <Shell />
    </WorkspaceProvider>
  );
}

function Shell() {
  const navigate = useNavigate();
  const narrow = useMediaQuery("(max-width: 900px)");
  const { data: session } = useSession();
  const workspace = useWorkspace();
  const isAdmin = useIsAdmin();

  const { slug } = useParams();
  const agentMatch = useMatch("/agents/:agentId");
  // `new` is the create dialog, not an agent — it must not light up a rail row.
  const activeAgentId =
    agentMatch?.params.agentId && agentMatch.params.agentId !== "new"
      ? agentMatch.params.agentId
      : null;

  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [dmPickerOpen, setDmPickerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const { t } = useTranslation();

  // ⌘K / Ctrl+K from anywhere in the shell — including from inside the
  // composer, which is where your hands are.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const currentUser = useMemo<UserView | null>(
    () =>
      session?.user
        ? { id: session.user.id, name: session.user.name, role: session.user.role ?? null }
        : null,
    [session?.user],
  );

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const sidebar = (
    <ChannelSidebar
      workspace={WORKSPACE}
      channels={workspace.channels}
      activeSlug={slug ?? null}
      agents={workspace.agents}
      activeAgentId={activeAgentId}
      currentUser={currentUser ?? { id: "unknown", name: "Signed out" }}
      channelsLoading={workspace.channelsLoading}
      channelsError={workspace.channelsError}
      agentsLoading={workspace.agentsLoading}
      agentsError={workspace.agentsError}
      // The rail collapses only where there is room for the distinction to
      // matter. On a phone it is already a drawer, and a 60px strip over the
      // transcript would be a third state with no benefit.
      collapsed={!narrow && collapsed}
      canCreateAgent={isAdmin}
      onToggleCollapsed={narrow ? undefined : () => setCollapsed((c) => !c)}
      onCreateChannel={() => {
        setDrawerOpen(false);
        setCreateOpen(true);
      }}
      onBrowseChannels={() => {
        setDrawerOpen(false);
        setBrowseOpen(true);
      }}
      onNewDm={() => {
        setDrawerOpen(false);
        setDmPickerOpen(true);
      }}
      onMessageAgent={(agent) => void workspace.openDm({ agentId: agent.id })}
      onOpenSearch={() => {
        setDrawerOpen(false);
        setSearchOpen(true);
      }}
      onNavigate={narrow ? closeDrawer : undefined}
      onClose={narrow ? closeDrawer : undefined}
    />
  );

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-sm text-foreground">
      {/* Wide: a permanent rail. Narrow: a drawer over the content, because the
          content is the part that has to survive a phone. */}
      {!narrow && sidebar}
      {narrow && drawerOpen && (
        <div className="fixed inset-0 z-60 flex">
          <div className="h-full">{sidebar}</div>
          <button
            type="button"
            aria-label="Close channels"
            onClick={closeDrawer}
            className="flex-1 cursor-pointer bg-black/50"
          />
        </div>
      )}

      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <Outlet context={{ onOpenSidebar: narrow ? () => setDrawerOpen(true) : undefined }} />
        {workspace.actionError && (
          // Workspace-level writes (open a DM, join a channel) have no page of
          // their own to report on, so a failure floats over whichever is open.
          <Alert
            variant="destructive"
            className="absolute inset-x-3 top-3 z-40 w-auto shadow-md sm:left-auto sm:max-w-md"
          >
            <HugeiconsIcon icon={AlertCircleIcon} />
            <AlertDescription className="flex items-center gap-2">
              <span className="min-w-0 flex-1 wrap-anywhere">{workspace.actionError}</span>
              <Button variant="ghost" size="sm" onClick={workspace.clearActionError}>
                {t("common.close")}
              </Button>
            </AlertDescription>
          </Alert>
        )}
      </main>

      <BrowseChannelsDialog open={browseOpen} onClose={() => setBrowseOpen(false)} />
      <DmPickerDialog open={dmPickerOpen} onClose={() => setDmPickerOpen(false)} />
      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />

      <CreateChannelDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={async ({ slug: newSlug, repo, branch, isPrivate }) => {
          const gitRepoUrl = normaliseRepoUrl(repo);
          const created = await workspace.createChannel({
            slug: newSlug,
            gitRepoUrl,
            gitBranch: gitRepoUrl ? branch || "main" : null,
            isPrivate,
          });
          setCreateOpen(false);
          if (created) navigate(`/channels/${created.slug}`);
        }}
      />
    </div>
  );
}

/** What the shell hands its rooms through the outlet. */
export interface ShellContext {
  /** Present only on narrow viewports, where the rail is a drawer. */
  onOpenSidebar?: () => void;
}
