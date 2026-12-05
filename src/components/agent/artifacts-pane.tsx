import { useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowLeft01Icon, BrowserIcon } from "@hugeicons/core-free-icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ResultViewer } from "@/components/result-viewer";
import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import type { AgentDetail } from "./agent-data";
import { MOCK_ARTIFACTS, MOCK_NOTICE } from "./mock-data";

/**
 * What the agent has produced for humans to read.
 *
 * There is no artifacts endpoint yet (`server/api/` has agents, auth, settings
 * and skills), so the grid is placeholder data from `mock-data.ts` — with one
 * genuine entry: the agent's latest submitted HTML result, which
 * `ResultViewer` already fetches. That one is labelled `live`; every other
 * card says plainly that it has no bytes behind it, rather than opening onto a
 * convincing but fabricated preview.
 */
export interface ArtifactsPaneProps {
  agent: AgentDetail;
  /** Split mode: tighter insets. */
  compact?: boolean;
}

export function ArtifactsPane({ agent, compact = false }: ArtifactsPaneProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = MOCK_ARTIFACTS.find((artifact) => artifact.id === selectedId) ?? null;
  const padding = compact ? "px-4 py-4" : "p-5";

  if (selected) {
    return (
      <div className={cn("flex min-h-0 flex-1 flex-col gap-3", padding)}>
        <div className="flex items-center gap-2.5">
          <Button variant="ghost" size="sm" onClick={() => setSelectedId(null)}>
            <HugeiconsIcon icon={ArrowLeft01Icon} aria-hidden="true" data-icon="inline-start" />
            All artifacts
          </Button>
          <span className="truncate text-sm font-semibold">{selected.name}</span>
          {!selected.live && <Badge variant="outline">placeholder</Badge>}
        </div>

        <div className="min-h-0 flex-1 overflow-hidden rounded-xl border bg-card">
          {selected.live ? (
            // Contract after the viewer port: `agentId`.
            <ResultViewer agentId={agent.id} updatedAt={agent.updatedAt} />
          ) : (
            <div className="grid h-full place-items-center p-6 text-center text-sm text-muted-foreground">
              <div className="flex max-w-md flex-col items-center gap-2.5">
                <HugeiconsIcon icon={BrowserIcon} aria-hidden="true" className="size-6" />
                <div>
                  {MOCK_NOTICE} Artifact history needs <code>GET /api/agents/:id/artifacts</code>.
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("min-h-0 flex-1 overflow-y-auto", padding)}>
      <div className="grid max-w-[1100px] grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
        {MOCK_ARTIFACTS.map((artifact) => (
          <button
            key={artifact.id}
            type="button"
            onClick={() => setSelectedId(artifact.id)}
            className="block overflow-hidden rounded-xl border bg-card text-left transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <div
              className={cn(
                "grid h-30 place-items-center border-b bg-muted/40",
                toneClasses[artifact.tone === "accent" ? "info" : artifact.tone].text,
              )}
            >
              <HugeiconsIcon icon={BrowserIcon} aria-hidden="true" className="size-6" />
            </div>
            <div className="px-3 py-2.5">
              <div className="truncate text-sm font-semibold">{artifact.name}</div>
              <div className="mt-1 text-xs text-muted-foreground">{artifact.meta}</div>
            </div>
          </button>
        ))}
      </div>
      <p className="mt-4 max-w-[1100px] text-xs text-muted-foreground">
        Only “Latest result” is live. {MOCK_NOTICE}
      </p>
    </div>
  );
}
