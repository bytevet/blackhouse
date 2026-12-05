import { Badge } from "@/components/ui/badge";
import { agentActivityConfig, toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import type { AgentActivity } from "@/db/schema";

/**
 * The **activity** signal: what the agent process is doing right now.
 *
 * A pill, never a dot — the dot on the avatar is the container's process
 * state, and the whole point of the design's first note is that these two
 * fail independently. Reading "running" and "busy" off one indicator is how
 * you end up mentioning an agent that will not answer for four minutes.
 */
export function ActivityPill({
  activity,
  size = "md",
}: {
  activity: AgentActivity;
  size?: "sm" | "md";
}) {
  const entry = agentActivityConfig[activity];

  return (
    <Badge
      variant="outline"
      className={cn(
        "flex-none",
        size === "sm" ? "h-4 px-1.5 text-[10px]" : "text-[11px]",
        entry.tone === "neutral" ? "font-normal" : "font-semibold",
        toneClasses[entry.tone].soft,
      )}
    >
      {activity}
    </Badge>
  );
}
