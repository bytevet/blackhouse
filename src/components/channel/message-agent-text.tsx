import { Badge } from "@/components/ui/badge";
import { AgentAvatar } from "./agent-avatar";
import { ArtifactCard } from "./artifact-card";
import { clockTime } from "./format";
import { Markdown } from "./markdown";
import type { AgentView, ArtifactView } from "./types";

/**
 * An agent's prose reply — the one kind of agent output that gets full-width
 * rich text.
 *
 * The `agent` badge next to the handle is not decoration. In a room where
 * humans and agents post side by side, "who said this" changes how much you
 * trust it, and the badge has to survive skimming: bordered, always in the
 * same position relative to the handle.
 */
export function MessageAgentText({
  agent,
  createdAt,
  body,
  artifact,
}: {
  agent: AgentView;
  createdAt: Date;
  body: string;
  artifact?: ArtifactView;
}) {
  return (
    <div className="flex gap-3 rounded-lg px-2 py-3">
      <AgentAvatar agent={agent} size={38} emphasis />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-sm font-bold text-foreground">@{agent.handle}</span>
          <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
            agent
          </Badge>
          <time dateTime={createdAt.toISOString()} className="text-xs text-muted-foreground">
            {clockTime(createdAt)}
          </time>
        </div>

        <div className="mt-1 text-sm wrap-anywhere">
          <Markdown source={body} />
        </div>

        {artifact && <ArtifactCard artifact={artifact} />}
      </div>
    </div>
  );
}
