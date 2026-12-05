import { useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { AlertCircleIcon, RotateClockwiseIcon } from "@hugeicons/core-free-icons";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { DispatchCard } from "./dispatch-card";
import { dayKey, dayLabel } from "./format";
import { MessageAgentText } from "./message-agent-text";
import { MessageHuman, type MentionTargets } from "./message-human";
import { MessageTurn } from "./message-turn";
import { ArtifactCard } from "./artifact-card";
import { SystemLine } from "./system-line";
import type { TranscriptEntry } from "./types";
import { cn } from "@/lib/utils";

/** How long a search jump's target stays highlighted. */
const FLASH_MS = 2600;

/** Who may do what to a human message, and how to do it. */
export interface MessageActions {
  currentUserId: string | null;
  isAdmin: boolean;
  onEdit: (messageId: string, body: string) => Promise<boolean>;
  onDelete: (messageId: string) => Promise<boolean>;
}

/**
 * The scroller. Day dividers, one row per entry, pinned to the bottom.
 *
 * It knows nothing about fetching: entries arrive as a prop, already ordered
 * oldest → newest the way a keyset page does, and the load/empty/error states
 * arrive as flags. The one rule it enforces is that **a failure never renders
 * as an empty channel** — "nothing was said here" and "we could not load what
 * was said here" are different facts, and a reader cannot tell them apart from
 * an empty scroller.
 */
export function Transcript({
  entries,
  knownHandles,
  loading = false,
  error = null,
  onRetry,
  hasMore = false,
  loadingMore = false,
  onLoadOlder,
  onApproveDispatch,
  onDenyDispatch,
  onCancelQueued,
  mentionTargets,
  messageActions,
  focusMessageId = null,
  emptyText,
}: {
  entries: TranscriptEntry[];
  /** Handles that resolve to a real agent, for mention chips. */
  knownHandles: string[];
  /** People (and you) for person-mention chips. */
  mentionTargets?: MentionTargets;
  /** Edit / delete on human messages. Absent: no menu. */
  messageActions?: MessageActions;
  /**
   * Scroll to and flash this message once it is loaded — the target of a
   * search jump. A new value (even the same id, re-requested) flashes again
   * when the caller changes `focusKey`-style identity by passing a new string.
   */
  focusMessageId?: string | null;
  /** Replaces the default empty-room note (a DM says who it is with). */
  emptyText?: React.ReactNode;
  /** First page in flight. */
  loading?: boolean;
  /** Why the transcript could not be loaded. Rendered above whatever we do have. */
  error?: string | null;
  onRetry?: () => void;
  /** More history exists behind the keyset cursor. */
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadOlder?: () => void;
  onApproveDispatch?: (dispatchId: string, prompt: string) => void;
  onDenyDispatch?: (dispatchId: string) => void;
  /** Omitted when there is nothing that can cancel — the chip then shows no
   *  cancel affordance rather than a button that does not reach the run. */
  onCancelQueued?: (runId: string) => void;
}) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const newestId = entries[entries.length - 1]?.id;

  // Follow the tail. A live transcript that does not scroll is a transcript
  // you have to babysit. Keyed on the *newest* entry rather than the count, so
  // prepending a page of history does not yank you back to the bottom.
  useEffect(() => {
    // `?.` on the method too: not every host implements it (jsdom does not),
    // and the transcript must still render where it does not.
    bottomRef.current?.scrollIntoView?.({ block: "end" });
  }, [newestId]);

  // A search jump: once the target is in the DOM, centre it and flash it.
  // Declared after the tail-follow so that, landing in the same commit, it wins.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const handledFocus = useRef<string | null>(null);
  const present = focusMessageId ? entries.some((e) => e.id === focusMessageId) : false;
  useEffect(() => {
    if (!focusMessageId || !present || handledFocus.current === focusMessageId) return;
    handledFocus.current = focusMessageId;
    const node = scrollerRef.current?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(focusMessageId)}"]`,
    );
    node?.scrollIntoView?.({ block: "center" });
    setFlashId(focusMessageId);
    const timer = window.setTimeout(() => setFlashId(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [focusMessageId, present]);
  useEffect(() => {
    if (!focusMessageId) handledFocus.current = null;
  }, [focusMessageId]);

  let lastDay = "";

  return (
    <div ref={scrollerRef} className="min-w-0 flex-1 overflow-y-auto px-3 pt-5 pb-2 sm:px-6">
      <div className="mx-auto flex max-w-[820px] flex-col gap-0.5">
        {error && <TranscriptError message={error} onRetry={onRetry} />}

        {hasMore && (
          <div className="flex justify-center pt-0.5 pb-3">
            <Button variant="ghost" size="sm" disabled={loadingMore} onClick={onLoadOlder}>
              {loadingMore ? "Loading…" : "Load older messages"}
            </Button>
          </div>
        )}

        {loading && entries.length === 0 && <TranscriptNote>Loading transcript…</TranscriptNote>}

        {!loading && !error && entries.length === 0 && (
          <TranscriptNote>
            {emptyText ?? (
              <>
                Nothing here yet. Mention an agent with <code>@handle</code> to start a run.
              </>
            )}
          </TranscriptNote>
        )}

        {entries.map((entry) => {
          const key = dayKey(entry.createdAt);
          const divider = key !== lastDay;
          lastDay = key;
          return (
            <div key={entry.id}>
              {divider && <DayDivider label={dayLabel(entry.createdAt)} />}
              <div
                data-message-id={entry.id}
                data-flash={flashId === entry.id || undefined}
                className={cn(
                  "rounded-lg transition-colors duration-700",
                  flashId === entry.id && "bg-primary/10 ring-1 ring-primary/40",
                )}
              >
                <TranscriptRow
                  entry={entry}
                  knownHandles={knownHandles}
                  mentionTargets={mentionTargets}
                  messageActions={messageActions}
                  onApproveDispatch={onApproveDispatch}
                  onDenyDispatch={onDenyDispatch}
                  onCancelQueued={onCancelQueued}
                />
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} className="h-2" />
      </div>
    </div>
  );
}

function TranscriptRow({
  entry,
  knownHandles,
  mentionTargets,
  messageActions,
  onApproveDispatch,
  onDenyDispatch,
  onCancelQueued,
}: {
  entry: TranscriptEntry;
  knownHandles: string[];
  mentionTargets?: MentionTargets;
  messageActions?: MessageActions;
  onApproveDispatch?: (dispatchId: string, prompt: string) => void;
  onDenyDispatch?: (dispatchId: string) => void;
  onCancelQueued?: (runId: string) => void;
}) {
  switch (entry.kind) {
    case "human": {
      // Optimistic rows have no server id yet; nothing to edit or delete.
      const persisted = !entry.id.startsWith("pending:");
      const mine = Boolean(
        messageActions?.currentUserId && entry.author.id === messageActions.currentUserId,
      );
      return (
        <MessageHuman
          author={entry.author}
          createdAt={entry.createdAt}
          body={entry.body}
          knownHandles={knownHandles}
          mentionTargets={mentionTargets}
          editedAt={entry.editedAt}
          deleted={entry.deleted}
          canEdit={persisted && mine}
          canDelete={persisted && (mine || Boolean(messageActions?.isAdmin))}
          onEdit={messageActions ? (body) => messageActions.onEdit(entry.id, body) : undefined}
          onDelete={messageActions ? () => messageActions.onDelete(entry.id) : undefined}
          queued={entry.queued}
          onCancelQueued={
            entry.queued && onCancelQueued ? () => onCancelQueued(entry.queued!.runId) : undefined
          }
        />
      );
    }
    case "agent-text":
      return (
        <MessageAgentText
          agent={entry.agent}
          createdAt={entry.createdAt}
          body={entry.body}
          artifact={entry.artifact}
        />
      );
    case "turn":
      return <MessageTurn agent={entry.agent} turn={entry.turn} />;
    case "artifact":
      return (
        <div className="flex gap-3 px-2 py-0.5">
          <div className="w-[38px] shrink-0" />
          <div className="min-w-0 flex-1">
            <ArtifactCard artifact={entry.artifact} />
          </div>
        </div>
      );
    case "dispatch":
      return (
        <DispatchCard
          dispatch={entry.dispatch}
          onApprove={(prompt) => onApproveDispatch?.(entry.dispatch.id, prompt)}
          onDeny={() => onDenyDispatch?.(entry.dispatch.id)}
        />
      );
    case "system":
      return <SystemLine body={entry.body} createdAt={entry.createdAt} />;
  }
}

/**
 * The load failure, stated as a failure.
 *
 * Danger-toned and explicit about what is missing, because the alternative — an
 * empty scroller — reads as "this channel is quiet", which is the single most
 * misleading thing this screen could say.
 */
function TranscriptError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Alert variant="destructive" className="mb-3.5">
      <HugeiconsIcon icon={AlertCircleIcon} />
      <AlertTitle>Could not load this channel&apos;s messages</AlertTitle>
      <AlertDescription className="text-xs wrap-anywhere">{message}</AlertDescription>
      {onRetry && (
        <AlertAction>
          <Button variant="outline" size="sm" onClick={onRetry}>
            <HugeiconsIcon icon={RotateClockwiseIcon} data-icon="inline-start" />
            Retry
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}

function TranscriptNote({ children }: { children: React.ReactNode }) {
  return <div className="px-2 py-6 text-center text-xs text-muted-foreground">{children}</div>;
}

function DayDivider({ label }: { label: string }) {
  return (
    <div className="mt-1 mb-3.5 flex items-center gap-3">
      <Separator className="flex-1" />
      <span className="text-xs text-muted-foreground">{label}</span>
      <Separator className="flex-1" />
    </div>
  );
}
