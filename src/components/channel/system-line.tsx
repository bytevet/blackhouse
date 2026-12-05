import { clockTime } from "./format";

/**
 * A channel-level change, recorded in the transcript.
 *
 * Flipping auto-approve writes one of these, and that is the point: silently
 * disabling the only human gate on agent→agent dispatch is exactly the kind of
 * change that has to be visible in history. Quiet, no avatar — it is a fact
 * about the room, not something anyone said.
 */
export function SystemLine({ body, createdAt }: { body: string; createdAt: Date }) {
  return (
    <div className="flex items-baseline gap-2 py-1 pr-2 pl-14 text-xs text-muted-foreground">
      <span aria-hidden>·</span>
      <span className="min-w-0 wrap-anywhere">{body}</span>
      <time dateTime={createdAt.toISOString()} className="ml-auto shrink-0">
        {clockTime(createdAt)}
      </time>
    </div>
  );
}
