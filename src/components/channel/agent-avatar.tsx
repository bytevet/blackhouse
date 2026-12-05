import { agentActivityConfig, agentStatusConfig, toneClasses } from "@/lib/agent-status";
import { cn } from "@/lib/utils";
import { initials } from "./format";
import type { AgentView } from "./types";

interface AgentAvatarProps {
  agent: AgentView;
  /** Edge length in px. 22 in a turn summary, 30 in the roster, 38 in the transcript. */
  size?: number;
  /**
   * Tailwind ring-colour class matching the surface the avatar sits on (e.g.
   * `ring-sidebar`, `ring-popover`). The process dot is punched out of the
   * avatar with a ring in this colour, so it reads as a hole rather than a
   * floating circle.
   */
  surface?: string;
  /** Suppress the process dot where the container state is not the point. */
  showStatus?: boolean;
  /** Agents that authored a message get the primary border. */
  emphasis?: boolean;
}

/**
 * An agent's avatar tile carrying **one** of the two state signals: the
 * process dot for `agents.status` (the container).
 *
 * `agents.activity` is deliberately not rendered here — it gets its own pill
 * next to the handle. The only nod to activity is the ring animation, which
 * is drawn in the *activity* tone precisely so it cannot be mistaken for the
 * process colour underneath it. A running agent can be idle; a busy agent can
 * be in a container that just died. Folding them into one indicator loses the
 * distinction exactly when you need it.
 */
export function AgentAvatar({
  agent,
  size = 30,
  surface = "ring-background",
  showStatus = true,
  emphasis = false,
}: AgentAvatarProps) {
  const status = agentStatusConfig[agent.status];
  const activity = agentActivityConfig[agent.activity];
  const small = size <= 26;

  return (
    <span
      className="relative inline-block flex-none"
      style={{ width: size, height: size }}
      title={`${agent.status} container · ${agent.activity}`}
    >
      <span
        className={cn(
          "grid size-full place-items-center border bg-muted font-bold tracking-tight",
          emphasis ? "border-primary text-primary" : "border-border text-foreground",
          // The ring is the *activity* signal, in the activity tone.
          activity.ring && cn("ring-2 animate-pulse", toneClasses[activity.tone].ring),
        )}
        // Radius and glyph scale with the `size` prop.
        style={{
          borderRadius: Math.max(6, Math.round(size * 0.26)),
          fontSize: Math.max(9, Math.round(size * 0.36)),
        }}
      >
        {initials(agent.displayName || agent.handle)}
      </span>
      {showStatus && (
        <span
          aria-hidden
          className={cn(
            "absolute rounded-full ring-2",
            small ? "-right-px -bottom-px size-2" : "-right-0.5 -bottom-0.5 size-2.5",
            surface,
            toneClasses[status.tone].dot,
            status.pulse && "animate-pulse",
          )}
        />
      )}
    </span>
  );
}

/** A human's avatar — a circle, so it never reads as an agent tile. */
export function UserAvatar({ name, size = 38 }: { name: string; size?: number }) {
  return (
    <span
      className={cn(
        "grid flex-none place-items-center rounded-full border font-bold",
        toneClasses.info.soft,
      )}
      // Sized from the prop.
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.34)) }}
    >
      {initials(name)}
    </span>
  );
}
