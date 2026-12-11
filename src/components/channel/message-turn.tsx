import { useId, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import type { RunStatus } from "@/db/schema";
import { toneClasses, type StatusTone } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import { AgentAvatar } from "./agent-avatar";
import { compactCount, duration } from "./format";
import { ToolCallRow } from "./tool-call-row";
import type { AgentView, TurnView } from "./types";

/** Run outcome → tone. Distinct from agent status/activity: this is one run. */
const RUN_TONE: Record<RunStatus, { tone: StatusTone; pulse: boolean }> = {
  queued: { tone: "warning", pulse: true },
  injecting: { tone: "info", pulse: true },
  running: { tone: "info", pulse: true },
  done: { tone: "success", pulse: false },
  failed: { tone: "danger", pulse: false },
  cancelled: { tone: "neutral", pulse: false },
};

/**
 * An agent turn — every tool call it made answering one mention.
 *
 * **Collapsed by default**, to a single summary row. This is the highest-volume
 * thing in the transcript by an order of magnitude: a channel with three busy
 * agents produces hundreds of tool calls an hour, and if they render at the
 * same weight as prose the channel becomes unreadable, so the default state
 * is "one line saying it happened".
 *
 * Expanded, it is a monospace list and nothing else — no cards, no avatars per
 * row. The turn's job when open is to be *skimmable*, not expressive.
 */
export function MessageTurn({
  agent,
  turn,
  defaultOpen = false,
}: {
  agent: AgentView;
  turn: TurnView;
  /** Collapsed unless a caller has a reason — a failed run, say. */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const outcome = RUN_TONE[turn.status];

  return (
    <div className="flex gap-3 px-2 py-0.5">
      {/* Rail: an agent turn hangs off the conversation, it does not restart it. */}
      <div className="flex w-[38px] shrink-0 justify-center">
        <div aria-hidden className="mt-0.5 w-0.5 rounded-full bg-border" />
      </div>

      <div className="min-w-0 flex-1 overflow-hidden rounded-lg border bg-muted/30">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
          />

          <AgentAvatar agent={agent} size={22} showStatus={false} />

          <span className="shrink-0 text-xs text-muted-foreground">
            <b className="font-semibold text-foreground">@{agent.handle}</b> worked
          </span>

          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {turn.toolCallCount} tool calls · {duration(turn.durationMs)}
            {turn.tokens !== null && <> · {compactCount(turn.tokens)} tokens</>}
          </span>

          <span
            className={cn(
              "ml-auto flex shrink-0 items-center gap-1.5 text-xs",
              toneClasses[outcome.tone].text,
            )}
          >
            <span
              aria-hidden
              className={cn(
                "size-1.5 rounded-full",
                toneClasses[outcome.tone].dot,
                outcome.pulse && "animate-pulse",
              )}
            />
            {turn.status}
          </span>
        </button>

        {open && (
          <div id={bodyId} className="border-t px-3 pt-1 pb-2">
            {turn.toolCalls.map((call) => (
              <ToolCallRow key={call.id} call={call} />
            ))}
            {turn.toolCalls.length < turn.toolCallCount && (
              <div className="py-1 text-xs text-muted-foreground">
                … {turn.toolCallCount - turn.toolCalls.length} more
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
