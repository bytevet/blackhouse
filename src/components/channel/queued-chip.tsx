import { Separator } from "@/components/ui/separator";
import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import type { QueuedView } from "./types";

/**
 * A message that has been posted but whose run has not been injected yet.
 *
 * It renders **in place, under the message it belongs to** — not in a separate
 * outbox. The point of the design note is that "why is nothing happening?" is
 * answered where you asked the question: who it waits on, what they are doing,
 * when it will land, and how to take it back.
 *
 * The dashed border is doing real work: it says "not yet delivered" without a
 * colour that would imply an error. Nothing is wrong; the agent is simply busy.
 */
export function QueuedChip({ queued, onCancel }: { queued: QueuedView; onCancel?: () => void }) {
  const interrupt = queued.mode === "interrupt";

  return (
    <div className="mt-2 inline-flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-2.5 py-1 text-xs text-muted-foreground">
      <span
        aria-hidden
        className={cn(
          "size-1.5 shrink-0 animate-pulse rounded-full",
          toneClasses[interrupt ? "danger" : "warning"].dot,
        )}
      />
      {/* The reason is the server's, verbatim. It is the only thing that
          distinguishes "the agent is busy" from "the agent is not running" and
          "the agent is paused", and those three are entirely different
          problems for the person reading this chip. Re-phrasing it here would
          flatten them back into one. */}
      <span>
        {interrupt ? "Interrupting" : "Queued"} ·{" "}
        <b className="font-semibold text-foreground">@{queued.agentHandle}</b> · {queued.reason}
      </span>
      {/* No cancel affordance unless something can actually cancel: a button
          that only clears the chip would claim to have stopped a run that is
          still on its way to the agent. */}
      {onCancel && (
        <>
          <Separator orientation="vertical" className="h-3" />
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer rounded-sm text-destructive underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            cancel
          </button>
        </>
      )}
    </div>
  );
}
