import type { AgentStatus, AgentActivity } from "@/db/schema";

/**
 * Agent state is **two independent signals**, and conflating them is the
 * mistake this module exists to prevent:
 *
 * - `status` is the *container*: creating / running / stopped / error / destroyed.
 * - `activity` is the *agent process inside it*: idle / busy / unknown.
 *
 * A running agent can be idle, and a busy agent whose container just died is
 * momentarily "running + busy" until the sidecar heartbeat lapses. The design
 * renders them differently for exactly this reason — a coloured dot on the
 * avatar for the process, a pill beside the handle for the activity.
 *
 * Colours are Tailwind class strings, defined once here and nowhere else.
 * `danger` uses shadcn's `destructive` token; the other tones use Tailwind's
 * stock palette, which reads correctly on both themes. Class strings are
 * written out in full (never built by concatenation) so Tailwind can see them.
 */

/** Semantic tone names for agent and run state. */
export type StatusTone = "success" | "danger" | "warning" | "info" | "neutral";

export interface AgentStatusEntry {
  /** Tone for the process dot on the agent's avatar. */
  tone: StatusTone;
  /** i18n key for the human-readable label. */
  labelKey: string;
  /** Should the dot pulse? Reserved for transient states. */
  pulse: boolean;
}

export const agentStatusConfig: Record<AgentStatus, AgentStatusEntry> = {
  creating: { tone: "warning", labelKey: "agentStatus.creating", pulse: true },
  running: { tone: "success", labelKey: "agentStatus.running", pulse: false },
  stopped: { tone: "neutral", labelKey: "agentStatus.stopped", pulse: false },
  error: { tone: "danger", labelKey: "agentStatus.error", pulse: false },
  destroyed: { tone: "neutral", labelKey: "agentStatus.destroyed", pulse: false },
};

export interface AgentActivityEntry {
  tone: StatusTone;
  labelKey: string;
  /**
   * Busy agents ring, so a roster of ten reads at a glance. `unknown` does not
   * ring: it means the sidecar heartbeat lapsed, which is an absence of
   * information rather than an event worth drawing the eye to.
   */
  ring: boolean;
}

export const agentActivityConfig: Record<AgentActivity, AgentActivityEntry> = {
  idle: { tone: "neutral", labelKey: "agentActivity.idle", ring: false },
  busy: { tone: "info", labelKey: "agentActivity.busy", ring: true },
  unknown: { tone: "neutral", labelKey: "agentActivity.unknown", ring: false },
};

export interface ToneClasses {
  /** Solid fill, for status dots. */
  dot: string;
  /** Foreground colour, for text and icons. */
  text: string;
  /** Tinted background + text + border, for pills and banners. */
  soft: string;
  /** Ring colour, for the busy-pulse around an avatar. */
  ring: string;
}

export const toneClasses: Record<StatusTone, ToneClasses> = {
  success: {
    dot: "bg-emerald-500",
    text: "text-emerald-600 dark:text-emerald-400",
    soft: "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-400",
    ring: "ring-emerald-500/60",
  },
  warning: {
    dot: "bg-amber-500",
    text: "text-amber-600 dark:text-amber-400",
    soft: "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-400",
    ring: "ring-amber-500/60",
  },
  danger: {
    dot: "bg-destructive",
    text: "text-destructive",
    soft: "bg-destructive/10 text-destructive border-destructive/30",
    ring: "ring-destructive/60",
  },
  info: {
    dot: "bg-sky-500",
    text: "text-sky-600 dark:text-sky-400",
    soft: "bg-sky-500/10 text-sky-700 border-sky-500/30 dark:text-sky-400",
    ring: "ring-sky-500/60",
  },
  neutral: {
    dot: "bg-muted-foreground/60",
    text: "text-muted-foreground",
    soft: "bg-muted text-muted-foreground border-border",
    ring: "ring-muted-foreground/40",
  },
};

/** Can this agent accept an injected prompt right now? */
export function canAcceptInjection(status: AgentStatus): boolean {
  return status === "running";
}

/**
 * Whether a queued message would deliver immediately. `unknown` counts as
 * deliverable: the dispatcher falls back to PTY quiescence when the sidecar
 * has not reported, and refusing to ever deliver to an agent whose sidecar is
 * silent would strand every non-Claude-Code CLI.
 */
export function deliversImmediately(activity: AgentActivity): boolean {
  return activity !== "busy";
}
