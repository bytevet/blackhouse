import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { streamBus } from "../lib/stream-bus.js";
import { getProfile, type AdapterProfile } from "./adapters/profiles.js";
import { getPtyHub, type PtyHub } from "./pty-hub.js";
import { drainAgentQueue } from "./queue.js";

/**
 * Busy/idle for every CLI, decided in one place.
 *
 * `agents.activity` used to be written by the Claude sidecar's `/state` post
 * and by `deliverRun`'s optimistic `busy` — and by nothing else. Codex and
 * Antigravity have no state reporter, so after their first delivery they sat
 * at `busy` forever and every later queued mention was parked for good.
 *
 * Now this watcher is the SINGLE WRITER of `agents.activity` (bar the
 * optimistic busy at delivery, which it re-derives a second later). Its signal
 * is PTY quiescence, which every CLI has: the hub timestamps each output chunk,
 * and a TUI mid-turn repaints a spinner far more often than `ptyQuietMs`. The
 * sidecar's `/state` is demoted to a busy HINT (`noteSidecarState`) that can
 * hold an agent busy — a silent long tool call — but can never release one.
 *
 * On each idle edge it drains exactly one queued run, and for a CLI with no
 * session log (`structuredLog: false`) it closes the running run, because
 * nothing else will ever post that CLI's `turn_end`.
 */

export type Activity = "idle" | "busy" | "unknown";

export interface ActivityInputs {
  /** The hub holds an attach stream for this agent. */
  attached: boolean;
  /** An injection holds the write mutex right now. */
  injecting: boolean;
  /** ms since the PTY last printed anything. */
  quietMs: number;
  /** ms since the last injection finished (Infinity if none). */
  sinceInjectMs: number;
  /** ms since the PTY was attached (≈ container start). Infinity if unknown. */
  sinceAttachMs?: number;
  /** The sidecar reported busy recently enough to trust. */
  sidecarBusyFresh: boolean;
  profile: Pick<AdapterProfile, "ptyQuietMs" | "minBusyAfterInjectMs" | "structuredLog"> &
    Partial<Pick<AdapterProfile, "startupGraceMs">>;
}

/**
 * The whole rule, pure. Order matters: each clause can only push towards
 * busy, and `idle` is what is left when none of them fire.
 */
export function decideActivity(i: ActivityInputs): Activity {
  // No stream, no evidence. `unknown` keeps queue mode from injecting blind.
  if (!i.attached) return "unknown";
  if (i.injecting) return "busy";
  // Still booting: a CLI starting its MCP servers can be silent, and a prompt
  // pasted into it then is never submitted.
  if ((i.sinceAttachMs ?? Infinity) < (i.profile.startupGraceMs ?? 0)) return "busy";
  // The TUI may not have started repainting yet after the submit key.
  if (i.sinceInjectMs < i.profile.minBusyAfterInjectMs) return "busy";
  if (i.quietMs < i.profile.ptyQuietMs) return "busy";
  // A hint from the session log: the terminal is quiet but a tool call is
  // still outstanding. It can hold busy; it can never make anything idle.
  if (i.profile.structuredLog && i.sidecarBusyFresh) return "busy";
  return "idle";
}

// --- sidecar hint -----------------------------------------------------------

/** A hint older than this is ignored — the sidecar heartbeats every ~10s. */
export const SIDECAR_HINT_TTL_MS = 20_000;
/**
 * A busy hint cannot outlast this much PTY silence. A turn that ended in a way
 * the adapter never recognised (an interrupted tool call) would otherwise pin
 * the agent busy forever, which is the bug this module exists to remove.
 */
export const SIDECAR_HINT_MAX_HOLD_MS = 5 * 60_000;

const hints = new Map<string, { busy: boolean; at: number }>();

/** Called by `POST /api/agent-runtime/state`. In-memory only; never touches the row. */
export function noteSidecarState(agentId: string, activity: Activity, now = Date.now()): void {
  hints.set(agentId, { busy: activity === "busy", at: now });
}

export function sidecarBusyFresh(agentId: string, quietMs: number, now = Date.now()): boolean {
  const h = hints.get(agentId);
  if (!h || !h.busy) return false;
  if (now - h.at > SIDECAR_HINT_TTL_MS) return false;
  return quietMs < SIDECAR_HINT_MAX_HOLD_MS;
}

/** Test helper. */
export function resetSidecarHints(): void {
  hints.clear();
}

// --- watcher ------------------------------------------------------------------

export interface WatchedAgent {
  id: string;
  cli: string | null;
  status: string;
  activity: Activity;
  loginMode: boolean;
}

export interface ActivityWatcherDeps {
  hub: Pick<
    PtyHub,
    "isAttached" | "isInjecting" | "quietForMs" | "msSinceInject" | "ensureAttached"
  > &
    Partial<Pick<PtyHub, "msSinceAttach">>;
  /** Running agents with their current stored activity. */
  listAgents(): Promise<WatchedAgent[]>;
  /** Persist + broadcast. The only place activity is written. */
  writeActivity(agent: WatchedAgent, activity: Activity): Promise<void>;
  drain(agentId: string): Promise<unknown>;
  /** Close running runs for a CLI with no session log. */
  completeRuns(agentId: string): Promise<void>;
  now?: () => number;
  /** How long to wait before retrying a failed attach. */
  attachRetryMs?: number;
  log?: (msg: string, err?: unknown) => void;
}

export function createActivityWatcher(deps: ActivityWatcherDeps) {
  const now = deps.now ?? (() => Date.now());
  const attachRetryMs = deps.attachRetryMs ?? 10_000;
  const lastAttachTry = new Map<string, number>();
  let ticking = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  async function tick(): Promise<void> {
    // A slow database must not stack ticks on top of each other: two ticks
    // seeing the same edge would drain twice.
    if (ticking) return;
    ticking = true;
    try {
      const agents = await deps.listAgents();
      const t = now();
      for (const agent of agents) {
        await step(agent, t).catch((err) => deps.log?.(`activity: agent ${agent.id}`, err));
      }
    } finally {
      ticking = false;
    }
  }

  async function step(agent: WatchedAgent, t: number): Promise<void> {
    const attached = deps.hub.isAttached(agent.id);
    if (!attached) {
      // Attach so quiescence can be measured without a browser open. The
      // stream also carries the injector, so this is the same attach a
      // mention would have made.
      const last = lastAttachTry.get(agent.id) ?? -Infinity;
      if (t - last >= attachRetryMs) {
        lastAttachTry.set(agent.id, t);
        void deps.hub.ensureAttached(agent.id).catch(() => {});
      }
    }

    const quietMs = deps.hub.quietForMs(agent.id, t);
    const decided = decideActivity({
      attached,
      injecting: deps.hub.isInjecting(agent.id),
      quietMs,
      sinceInjectMs: deps.hub.msSinceInject(agent.id, t),
      sinceAttachMs: deps.hub.msSinceAttach?.(agent.id, t),
      sidecarBusyFresh: sidecarBusyFresh(agent.id, quietMs, t),
      profile: getProfile(agent.cli),
    });

    if (decided === agent.activity) return;
    await deps.writeActivity(agent, decided);

    // The idle EDGE — stored value was something else, decision is idle. The
    // next tick reads `idle` back and does nothing, so this fires once.
    if (decided === "idle" && !agent.loginMode) {
      if (!getProfile(agent.cli).structuredLog) await deps.completeRuns(agent.id);
      // Not awaited: delivery sleeps between paste chunks, and one agent's
      // injection must not stall every other agent's tick.
      void deps.drain(agent.id).catch((err) => deps.log?.(`drain ${agent.id}`, err));
    }
  }

  return {
    tick,
    start(intervalMs = 1000) {
      if (timer) return;
      timer = setInterval(() => {
        void tick().catch((err) => deps.log?.("activity tick failed", err));
      }, intervalMs);
      (timer as unknown as { unref?: () => void }).unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

// --- production wiring ----------------------------------------------------------

async function listRunningAgents(): Promise<WatchedAgent[]> {
  const rows = await db
    .select({
      id: schema.agents.id,
      status: schema.agents.status,
      activity: schema.agents.activity,
      loginMode: schema.agents.loginMode,
      cli: schema.agentBlueprints.cli,
    })
    .from(schema.agents)
    .innerJoin(schema.agentBlueprints, eq(schema.agents.blueprintId, schema.agentBlueprints.id))
    .where(eq(schema.agents.status, "running"));
  return rows;
}

async function writeActivity(agent: WatchedAgent, activity: Activity): Promise<void> {
  await db
    .update(schema.agents)
    .set({ activity, activityUpdatedAt: new Date() })
    .where(eq(schema.agents.id, agent.id));

  // The same frame the sidecar's `/state` route used to emit, so the roster
  // and agent header update without knowing who decided.
  streamBus.emit(`agent:${agent.id}`, {
    type: "agent.status",
    agentId: agent.id,
    status: agent.status,
    activity,
  });
}

async function completeRunningRuns(agentId: string): Promise<void> {
  const closed = await db
    .update(schema.runs)
    .set({ status: "done", finishedAt: new Date() })
    .where(and(eq(schema.runs.agentId, agentId), eq(schema.runs.status, "running")))
    .returning({ id: schema.runs.id, channelId: schema.runs.channelId });

  for (const run of closed) {
    streamBus.emitAll([`channel:${run.channelId}`, `agent:${agentId}`], {
      type: "run.updated",
      agentId,
      runId: run.id,
      status: "done",
    });
  }
}

let watcher: ReturnType<typeof createActivityWatcher> | null = null;

/**
 * Boot the process-wide watcher. Call after `ensurePtyHubConfigured()`; it
 * attaches every running agent on its first tick, so idle detection works with
 * no browser open and survives a server restart.
 */
export function startActivityWatcher(): void {
  if (watcher) return;
  watcher = createActivityWatcher({
    hub: getPtyHub(),
    listAgents: listRunningAgents,
    writeActivity,
    drain: (agentId) => drainAgentQueue(agentId),
    completeRuns: completeRunningRuns,
    log: (msg, err) => console.error(`[blackhouse] ${msg}:`, err),
  });
  watcher.start(1000);
}

export function stopActivityWatcher(): void {
  watcher?.stop();
  watcher = null;
}
