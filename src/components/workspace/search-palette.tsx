import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { HugeiconsIcon } from "@hugeicons/react";
import { LockIcon } from "@hugeicons/core-free-icons";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Spinner } from "@/components/ui/spinner";
import { ActivityPill } from "@/components/channel/activity-pill";
import { AgentAvatar, UserAvatar } from "@/components/channel/agent-avatar";
import { searchMessages, type SearchResult } from "@/components/channel/channel-api";
import { dmAgent, dmLabel } from "@/components/channel/channel-sidebar";
import { timeAgo } from "@/lib/time";
import { useWorkspace } from "./workspace-context";

/** Debounce for the message search — people type faster than Postgres answers. */
const SEARCH_DEBOUNCE_MS = 200;
const MAX_ROOMS = 6;

/**
 * ⌘K: jump to a room or an agent, or find a message.
 *
 * Rooms and agents are filtered here, from what the rail already holds; only
 * message search goes to the server, from two characters. Picking a message
 * opens its room with the message id in the navigation state, and the room
 * pages back until it has that message, then scrolls to it and flashes it.
 */
export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const workspace = useWorkspace();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setResults([]);
      setError(null);
    }
  }, [open]);

  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchMessages(q, { signal: controller.signal })
        .then((body) => {
          setResults(body.results);
          setError(null);
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) {
            setError(err instanceof Error ? err.message : String(err));
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [q]);

  const needle = q.toLowerCase();
  const rooms = useMemo(() => {
    const visible = workspace.channels.filter((c) => c.kind === "dm" || c.joined);
    const label = (c: (typeof visible)[number]) => (c.kind === "dm" ? dmLabel(c) : c.slug);
    return visible
      .filter((c) => !needle || label(c).toLowerCase().includes(needle) || c.slug.includes(needle))
      .slice(0, MAX_ROOMS);
  }, [workspace.channels, needle]);

  const agents = useMemo(
    () =>
      workspace.agents
        .filter(
          (a) =>
            !needle ||
            a.handle.toLowerCase().includes(needle) ||
            a.displayName.toLowerCase().includes(needle),
        )
        .slice(0, MAX_ROOMS),
    [workspace.agents, needle],
  );

  const go = (path: string, state?: unknown) => {
    onClose();
    navigate(path, state ? { state } : undefined);
  };

  const roomName = (hit: SearchResult) => {
    if (hit.channelKind !== "dm") return `#${hit.channelSlug}`;
    const row = workspace.channels.find((c) => c.id === hit.channelId);
    return row ? dmLabel(row) : t("search.directMessage");
  };

  const agentsById = new Map(workspace.agents.map((a) => [a.id, a]));

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={t("search.title")}
      description={t("search.description")}
      className="sm:max-w-xl"
    >
      {/* Filtering is ours: rooms by name here, messages by the server. */}
      <Command shouldFilter={false}>
        <CommandInput
          value={query}
          onValueChange={setQuery}
          placeholder={t("search.placeholder")}
          aria-label={t("search.placeholder")}
        />
        <CommandList className="max-h-[min(65vh,30rem)]">
          {rooms.length === 0 && agents.length === 0 && results.length === 0 && !searching && (
            <CommandEmpty>{q.length < 2 ? t("search.hint") : t("search.noResults")}</CommandEmpty>
          )}

          {rooms.length > 0 && (
            <CommandGroup heading={t("search.rooms")}>
              {rooms.map((room) => {
                const agent = dmAgent(room, agentsById);
                return (
                  <CommandItem
                    key={room.id}
                    value={`room:${room.id}`}
                    onSelect={() => go(`/channels/${room.slug}`)}
                  >
                    {room.kind === "dm" ? (
                      agent ? (
                        <AgentAvatar agent={agent} size={20} surface="ring-popover" />
                      ) : (
                        <UserAvatar name={dmLabel(room)} size={20} />
                      )
                    ) : (
                      <span
                        aria-hidden
                        className="grid size-5 place-items-center text-muted-foreground"
                      >
                        {room.isPrivate ? (
                          <HugeiconsIcon icon={LockIcon} className="size-3" />
                        ) : (
                          "#"
                        )}
                      </span>
                    )}
                    <span className="min-w-0 truncate">
                      {room.kind === "dm" ? dmLabel(room) : room.slug}
                    </span>
                    {room.mentionCount > 0 ? (
                      <span className="ml-auto rounded-full bg-destructive px-1.5 text-xs text-white">
                        @{room.mentionCount}
                      </span>
                    ) : room.unreadCount > 0 ? (
                      <span className="ml-auto rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
                        {room.unreadCount}
                      </span>
                    ) : null}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}

          {agents.length > 0 && (
            <CommandGroup heading={t("search.agents")}>
              {agents.map((agent) => (
                <CommandItem
                  key={agent.id}
                  value={`agent:${agent.id}`}
                  onSelect={() => go(`/agents/${agent.id}`)}
                >
                  <AgentAvatar agent={agent} size={20} surface="ring-popover" />
                  <span className="min-w-0 truncate">@{agent.handle}</span>
                  <ActivityPill activity={agent.activity} size="sm" />
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {q.length >= 2 && (
            <CommandGroup heading={t("search.messages")}>
              {searching && results.length === 0 && (
                <div className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                  <Spinner /> {t("search.searching")}
                </div>
              )}
              {error && (
                <p role="alert" className="px-3 py-2 text-xs text-destructive">
                  {error}
                </p>
              )}
              {!searching && !error && results.length === 0 && (
                <p className="px-3 py-3 text-xs text-muted-foreground">{t("search.noResults")}</p>
              )}
              {results.map((hit) => (
                <CommandItem
                  key={hit.id}
                  value={`message:${hit.id}`}
                  onSelect={() => go(`/channels/${hit.channelSlug}`, { focusMessageId: hit.id })}
                  className="items-start"
                  data-testid="search-message-result"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2 text-xs text-muted-foreground">
                      <span className="truncate font-semibold text-foreground">
                        {roomName(hit)}
                      </span>
                      <span className="truncate">
                        {hit.authorName ?? t("search.unknownAuthor")}
                      </span>
                      <span className="ml-auto flex-none">{timeAgo(hit.createdAt)}</span>
                    </div>
                    <div className="mt-0.5 line-clamp-2 text-sm font-normal wrap-anywhere">
                      <Snippet text={hit.snippet} />
                    </div>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

/**
 * `ts_headline` output with `<mark>` around the hits, rendered as text.
 *
 * The snippet is a fragment of a message body — anyone's, an agent's
 * included — so it is split on the two marker strings and every piece goes
 * through React as a string. It is never parsed as HTML.
 */
export function Snippet({ text }: { text: string }) {
  const parts = text.split(/(<mark>|<\/mark>)/);
  const out: React.ReactNode[] = [];
  let marked = false;
  parts.forEach((part, i) => {
    if (part === "<mark>") marked = true;
    else if (part === "</mark>") marked = false;
    else if (part)
      out.push(
        marked ? (
          <mark key={i} className="rounded-sm bg-primary/15 px-0.5 text-foreground">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      );
  });
  return <>{out}</>;
}
