import { UserAvatar } from "./agent-avatar";
import { clockTime } from "./format";
import { segmentBody } from "./mentions";
import { QueuedChip } from "./queued-chip";
import type { QueuedView, UserView } from "./types";

/**
 * A human's message: round avatar, name, time, prose with mention chips.
 *
 * This is the loudest row in the transcript and that is intentional — it is
 * the only kind a person authored, and everything below it is a consequence
 * of it. Agent output is quieter by design.
 */
export function MessageHuman({
  author,
  createdAt,
  body,
  knownHandles,
  queued,
  onCancelQueued,
}: {
  author: UserView;
  createdAt: Date;
  body: string;
  /** Handles that resolve to a real agent — unknown ones stay plain text. */
  knownHandles: string[];
  queued?: QueuedView;
  onCancelQueued?: () => void;
}) {
  return (
    <div className="flex gap-3 rounded-lg px-2 py-2.5">
      <UserAvatar name={author.name} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-sm font-bold">{author.name}</span>
          <time dateTime={createdAt.toISOString()} className="text-xs text-muted-foreground">
            {clockTime(createdAt)}
          </time>
        </div>
        <div className="mt-0.5 text-sm leading-relaxed text-foreground wrap-anywhere">
          <MentionText body={body} knownHandles={knownHandles} />
        </div>
        {queued && <QueuedChip queued={queued} onCancel={onCancelQueued} />}
      </div>
    </div>
  );
}

/**
 * Message body with `@handle` rendered as a chip.
 *
 * A chip is a promise that a run was created, so only *resolved* handles get
 * one; `@ghost` renders as the text the author typed. Anything else would
 * imply an agent is working when nothing was dispatched.
 */
export function MentionText({ body, knownHandles }: { body: string; knownHandles: string[] }) {
  return (
    <>
      {segmentBody(body, knownHandles).map((segment, i) =>
        segment.type === "mention" && segment.known ? (
          <span key={i} className="rounded-sm bg-primary/10 px-1 py-px font-medium text-primary">
            {segment.text}
          </span>
        ) : (
          <span key={i}>{segment.text}</span>
        ),
      )}
    </>
  );
}
