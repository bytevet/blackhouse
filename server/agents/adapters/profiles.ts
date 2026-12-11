/**
 * Per-adapter injection + idle profiles.
 *
 * Every timing constant and control byte used when typing into a live TUI
 * lives here, keyed by CLI adapter. They are deliberately NOT global
 * constants: the interrupt key is Claude Code's binding, Codex and
 * Antigravity differ, and the paste-coalescing timers each Ink app uses are
 * empirically different. Tuning one CLI must not silently retune the others.
 *
 * Values marked "unverified" below still need to be checked against a real
 * container on a real host — see the plan's open risk #1 (injecting into a
 * TUI is the riskiest thing in the refactor).
 */

/** Adapter keys mirror `agent_blueprints.cli`. */
export type AdapterKey = "claude-code" | "codex" | "antigravity" | "custom" | "mock";

export interface AdapterProfile {
  /** Adapter key this profile belongs to. */
  id: AdapterKey;
  /** Human label, for UI/debug output. */
  label: string;

  // --- injection ------------------------------------------------------------

  /**
   * Bytes that stop the agent's current turn in `interrupt` mode.
   * Default is ESC (0x1b) — Claude Code's binding.
   */
  interruptBytes: Buffer;
  /** Bytes that submit the composer. Default CR (0x0d). */
  submitBytes: Buffer;
  /** Wrap the body in bracketed paste (`ESC[200~` … `ESC[201~`). */
  bracketedPaste: boolean;
  /** Pause after the interrupt key before pasting, so the TUI can settle. */
  postInterruptMs: number;
  /** Pause after the paste-end marker before submitting. Guards against
   *  racing the app's paste-coalescing timer. */
  preSubmitMs: number;
  /**
   * Max bytes per stdin write. Chunking is NOT optional: a PTY line
   * discipline silently drops a single multi-KB write.
   */
  chunkBytes: number;
  /** Gap between body chunks. */
  chunkDelayMs: number;

  // --- idle detection -------------------------------------------------------

  /**
   * How long the PTY must be quiet before the activity watcher
   * (`server/agents/activity.ts`) may call the agent idle. Every CLI gets
   * this clause; for a CLI with a structured log the sidecar's busy hint can
   * additionally hold it busy (a long silent `Bash` call), never release it.
   */
  ptyQuietMs: number;
  /**
   * Floor on busy after an injection lands. A TUI can take a beat to start
   * repainting after the submit key, and a quiet PTY in that gap would read
   * as idle and release the next queued prompt on top of the first.
   */
  minBusyAfterInjectMs: number;
  /**
   * How long after the PTY attaches (≈ the container started) the agent is
   * held busy. A CLI that is still booting can print nothing while it starts
   * its MCP servers, so quiescence reads idle — and a prompt pasted then sits
   * in the composer unsubmitted. Measured on a live daemon with Codex 0.174:
   * a mention a few seconds after start was pasted but its Enter was taken as
   * "queue", while the same mention once settled submitted normally.
   */
  startupGraceMs: number;
  /**
   * Whether the sidecar has a session-log adapter for this CLI. Without one
   * nothing ever posts `turn_end`, so the watcher closes the run itself on
   * the idle edge.
   */
  structuredLog: boolean;
}

const ESC = Buffer.from([0x1b]);
const CTRL_C = Buffer.from([0x03]);
const CR = Buffer.from([0x0d]);

const BASE = {
  interruptBytes: ESC,
  submitBytes: CR,
  bracketedPaste: true,
  postInterruptMs: 300,
  preSubmitMs: 200,
  chunkBytes: 2048,
  chunkDelayMs: 20,
  // Spinners repaint at least this often while a turn runs. (unverified per
  // CLI — "quiet-time thresholds" is on the real-host checklist.)
  ptyQuietMs: 2500,
  minBusyAfterInjectMs: 3000,
  startupGraceMs: 8000,
  structuredLog: false,
} satisfies Omit<AdapterProfile, "id" | "label">;

export const PROFILES: Record<AdapterKey, AdapterProfile> = {
  // Ink app, bracketed paste enabled, ESC cancels the in-flight turn.
  // The sidecar tails its session JSONL, so a silent tool call is still held
  // busy by the sidecar hint and quiescence can be a little shorter.
  "claude-code": {
    ...BASE,
    id: "claude-code",
    label: "Claude Code",
    ptyQuietMs: 2000,
    startupGraceMs: 6000,
    structuredLog: true,
  },

  // Also Ink-based. ESC interrupts, but the composer repaints more slowly
  // after a cancel, so it gets a longer post-interrupt settle. (unverified)
  // Rollout JSONL adapter in the sidecar (`agent/sidecar/adapters/codex.mjs`).
  codex: {
    ...BASE,
    id: "codex",
    label: "Codex",
    postInterruptMs: 450,
    ptyQuietMs: 2500,
    startupGraceMs: 12000,
    structuredLog: true,
  },

  // Interrupts on Ctrl-C rather than ESC, and coalesces pastes more
  // aggressively — smaller chunks, wider gaps. (unverified)
  antigravity: {
    ...BASE,
    id: "antigravity",
    label: "Antigravity",
    interruptBytes: CTRL_C,
    postInterruptMs: 400,
    preSubmitMs: 300,
    chunkBytes: 1024,
    chunkDelayMs: 30,
    // No session-log adapter: quiescence is the whole idle signal.
    ptyQuietMs: 2500,
    // Not measured (the installer host was unreachable); as cautious as Codex.
    startupGraceMs: 12000,
  },

  // BYO CLIs: assume the least about the target. No bracketed paste (an app
  // that does not enable paste mode would otherwise receive the literal
  // `ESC[200~` markers as text), conservative chunking.
  custom: {
    ...BASE,
    id: "custom",
    label: "Custom",
    bracketedPaste: false,
    chunkBytes: 512,
    chunkDelayMs: 30,
    ptyQuietMs: 3000,
    startupGraceMs: 3000,
  },

  // `tests/fixtures/mock-agent.sh` and the unit tests. Timings collapsed so
  // fake-timer tests stay readable; the byte sequence is identical.
  mock: {
    ...BASE,
    id: "mock",
    label: "Mock agent",
    postInterruptMs: 10,
    preSubmitMs: 5,
    chunkBytes: 16,
    chunkDelayMs: 1,
    ptyQuietMs: 50,
    minBusyAfterInjectMs: 20,
    startupGraceMs: 0,
    // The mock TUI writes Claude-shaped records the real adapter maps.
    structuredLog: true,
  },
};

export const DEFAULT_ADAPTER: AdapterKey = "claude-code";

/**
 * Look up a profile by adapter key, falling back to the `custom` (assume
 * nothing) profile for unknown keys rather than throwing — an unknown CLI
 * should degrade, not break dispatch.
 */
export function getProfile(cli: string | null | undefined): AdapterProfile {
  if (!cli) return PROFILES[DEFAULT_ADAPTER];
  return PROFILES[cli as AdapterKey] ?? PROFILES.custom;
}
