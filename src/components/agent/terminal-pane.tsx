import { useRef, useState } from "react";
import { TerminalPanel } from "@/components/terminal";
import { toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import type { AgentBlueprint, AgentDetail } from "./agent-data";
import { NoAgentAccess } from "./no-access";

/**
 * The terminal, in its window chrome.
 *
 * This is the marquee surface of the whole product — a real CLI on a real PTY
 * — so it gets a frame that reads as an application window rather than a
 * debug drawer: traffic lights, the container's short id, and a live attach
 * indicator. In split mode the chrome collapses to nothing (matching the
 * prototype) because at 26–50% width every pixel of the grid counts.
 *
 * `TerminalPanel` itself is owned by the viewer port; this only ever wraps it.
 */
export interface TerminalPaneProps {
  agent: AgentDetail;
  /**
   * Supplies the CLI name in the title bar. Null while it loads or if the
   * fetch fails, in which case the title is simply shorter — it used to carry
   * an invented shell name (`zsh`/`bash` picked by hashing the blueprint id)
   * alongside an invented CLI, and a missing word beats a wrong one.
   */
  blueprint: AgentBlueprint | null;
  /** Split mode: drop the chrome and the frame inset. */
  compact?: boolean;
  /**
   * The red light is a real stop — it routes to the same confirmation. Absent
   * for non-admins, who cannot stop an agent; the light is then decoration.
   */
  onStopClick?: () => void;
  /** `viewer.canAttach`. False renders an explanation instead of a socket that would be refused. */
  canAttach?: boolean;
  /**
   * A URL was clicked in the terminal output. Provided so it opens in the
   * agent's own headless browser rather than in a new tab of the operator's —
   * `localhost:3000` means something different inside the sandbox.
   */
  onLinkClick?: (url: string) => void;
}

/** `f7a3…` — enough of the container id to match against `docker ps`. */
function shortContainerId(containerId: string | null): string | null {
  return containerId ? containerId.slice(0, 12) : null;
}

export function TerminalPane({
  agent,
  blueprint,
  compact = false,
  onStopClick,
  canAttach = true,
  onLinkClick,
}: TerminalPaneProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const attached = agent.status === "running";

  function toggleFullscreen() {
    const el = frameRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().then(() => setFullscreen(false));
    } else {
      void el.requestFullscreen?.().then(
        () => setFullscreen(true),
        () => setFullscreen(false),
      );
    }
  }

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", !compact && "px-5 py-4")}>
      {/* Scoped `dark`: the terminal is dark in both themes, and its chrome with it. */}
      <div
        ref={frameRef}
        className={cn(
          "dark flex min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground",
          !compact && "rounded-xl border",
        )}
      >
        {!compact && (
          <div className="flex flex-none items-center gap-2.5 border-b bg-card px-3.5 py-2">
            <div className="flex gap-1.5">
              {onStopClick ? (
                <button
                  type="button"
                  onClick={onStopClick}
                  aria-label="Stop agent"
                  title="Stop · ends the terminal session"
                  className={cn(lightClass, toneClasses.danger.dot)}
                />
              ) : (
                <span
                  aria-hidden="true"
                  className={cn(lightClass, toneClasses.danger.dot, "cursor-default opacity-30")}
                />
              )}
              <span
                aria-hidden="true"
                title="Minimize — unavailable"
                className={cn(lightClass, toneClasses.warning.dot, "cursor-not-allowed opacity-30")}
              />
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen terminal"}
                title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                className={cn(lightClass, toneClasses.success.dot)}
              />
            </div>
            <span className="ml-1.5 truncate text-xs text-muted-foreground">
              {[shortContainerId(agent.containerId) ?? `agent-${agent.handle}`, blueprint?.cli]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span
              className={cn(
                "ml-1 inline-flex items-center gap-1.5 text-xs",
                attached ? toneClasses.success.text : toneClasses.neutral.text,
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  attached ? cn(toneClasses.success.dot, "animate-pulse") : toneClasses.neutral.dot,
                )}
              />
              {attached ? "attached" : "detached"}
            </span>
          </div>
        )}

        <div className="min-h-0 flex-1">
          {/* Contract after the viewer port: `agentId` + `status`. */}
          {canAttach ? (
            <TerminalPanel agentId={agent.id} status={agent.status} onLinkClick={onLinkClick} />
          ) : (
            <NoAgentAccess handle={agent.handle} />
          )}
        </div>
      </div>
    </div>
  );
}

const lightClass =
  "size-3 flex-none cursor-pointer rounded-full border-0 p-0 outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
