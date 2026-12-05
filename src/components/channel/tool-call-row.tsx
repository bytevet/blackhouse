import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import type { ToolCallView } from "./types";

/**
 * One tool call inside an expanded turn, as `glyph · verb · target · meta`.
 *
 * Four aligned columns in one monospace list, so twenty of them read as a
 * *list of actions* you can scan down rather than twenty sentences you have to
 * read. Only the glyph carries colour; colouring the whole row would make a
 * turn compete with the prose reply above it.
 *
 * The four fields arrive pre-derived from the sidecar (`agent_events.payload`)
 * — the client never re-parses raw tool input, which can be an entire file.
 */
export function ToolCallRow({ call }: { call: ToolCallView }) {
  return (
    <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
      <span aria-hidden className={cn("w-4 shrink-0 text-center", toneClasses[call.tone].text)}>
        {call.glyph}
      </span>
      <span className="min-w-11 shrink-0">{call.verb}</span>
      <span className="min-w-0 truncate text-foreground/80" title={call.target}>
        {call.target}
      </span>
      <span className="ml-auto shrink-0 pl-2">{call.meta}</span>
    </div>
  );
}
