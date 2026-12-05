import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { Archive01Icon, LockIcon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fetchArchivedChannels } from "@/components/channel/channel-api";
import type { ChannelRow } from "@/components/channel/channel-mapping";
import type { ChannelView } from "@/components/channel/types";
import { useWorkspace } from "./workspace-context";

/**
 * "Browse channels": the public rooms you could join, and the archived ones.
 *
 * The rail lists only rooms you are in, so this is the way into everything
 * else. Joining is one click and opens the room; an archived room is
 * read-only, so it offers "View" rather than "Join". A private room an admin
 * can read but is not in also gets "View" — the server only lets a member
 * invite someone into a private room.
 */
export function BrowseChannelsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const workspace = useWorkspace();
  const [filter, setFilter] = useState("");
  const [archived, setArchived] = useState<ChannelRow[] | null>(null);
  const [archivedError, setArchivedError] = useState<string | null>(null);
  const [joining, setJoining] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFilter("");
    setArchived(null);
    setArchivedError(null);
    const controller = new AbortController();
    fetchArchivedChannels(controller.signal)
      .then((rows) => setArchived(rows.filter((r) => (r.kind ?? "channel") === "channel")))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setArchivedError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => controller.abort();
  }, [open]);

  const needle = filter.trim().toLowerCase();
  const matches = (c: { slug: string; topic?: string | null }) =>
    !needle || c.slug.includes(needle) || (c.topic ?? "").toLowerCase().includes(needle);

  const joinable = useMemo(
    () => workspace.channels.filter((c) => c.kind === "channel" && !c.joined),
    [workspace.channels],
  );

  const join = async (slug: string) => {
    setJoining(slug);
    const ok = await workspace.joinChannel(slug);
    setJoining(null);
    if (ok) onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("browse.title")}</DialogTitle>
          <DialogDescription>{t("browse.description")}</DialogDescription>
        </DialogHeader>

        <Input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={t("browse.filter")}
          aria-label={t("browse.filter")}
          autoFocus
        />

        <Tabs defaultValue="open" className="min-h-0 gap-3">
          <TabsList className="w-full">
            <TabsTrigger value="open">
              {t("browse.tabOpen")} · {joinable.length}
            </TabsTrigger>
            <TabsTrigger value="archived">
              {t("browse.tabArchived")}
              {archived ? ` · ${archived.length}` : ""}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="open" className="max-h-[50vh] overflow-y-auto">
            <BrowseList
              rows={joinable.filter(matches)}
              empty={joinable.length === 0 ? t("browse.emptyOpen") : t("browse.noMatch")}
              action={(channel) =>
                channel.isPrivate ? (
                  <Button
                    size="sm"
                    variant="outline"
                    nativeButton={false}
                    render={<Link to={`/channels/${channel.slug}`} onClick={onClose} />}
                  >
                    {t("browse.view")}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={joining !== null}
                    onClick={() => void join(channel.slug)}
                    aria-label={t("browse.joinNamed", { slug: channel.slug })}
                  >
                    {joining === channel.slug ? <Spinner /> : t("browse.join")}
                  </Button>
                )
              }
            />
          </TabsContent>

          <TabsContent value="archived" className="max-h-[50vh] overflow-y-auto">
            {archivedError ? (
              <p role="alert" className="py-4 text-center text-xs text-destructive">
                {archivedError}
              </p>
            ) : !archived ? (
              <div className="grid place-items-center py-6">
                <Spinner aria-label={t("common.loading")} />
              </div>
            ) : (
              <BrowseList
                rows={archived.filter(matches)}
                archived
                empty={archived.length === 0 ? t("browse.emptyArchived") : t("browse.noMatch")}
                action={(channel) => (
                  <Button
                    size="sm"
                    variant="outline"
                    nativeButton={false}
                    render={<Link to={`/channels/${channel.slug}`} onClick={onClose} />}
                  >
                    {t("browse.view")}
                  </Button>
                )}
              />
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

type BrowseRow = Pick<ChannelView, "id" | "slug" | "isPrivate"> & { topic?: string | null };

function BrowseList({
  rows,
  empty,
  archived = false,
  action,
}: {
  rows: BrowseRow[];
  empty: string;
  archived?: boolean;
  action: (row: BrowseRow) => React.ReactNode;
}) {
  if (rows.length === 0) {
    return <p className="py-6 text-center text-xs text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="flex flex-col divide-y">
      {rows.map((row) => (
        <li key={row.id} className="flex items-center gap-3 py-2.5">
          <span
            aria-hidden
            className="grid size-7 flex-none place-items-center text-muted-foreground"
          >
            {archived ? (
              <HugeiconsIcon icon={Archive01Icon} className="size-3.5" />
            ) : row.isPrivate ? (
              <HugeiconsIcon icon={LockIcon} className="size-3.5" />
            ) : (
              "#"
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{row.slug}</div>
            {row.topic && <div className="truncate text-xs text-muted-foreground">{row.topic}</div>}
          </div>
          {action(row)}
        </li>
      ))}
    </ul>
  );
}
