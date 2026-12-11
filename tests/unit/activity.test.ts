import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createActivityWatcher,
  decideActivity,
  noteSidecarState,
  resetSidecarHints,
  sidecarBusyFresh,
  SIDECAR_HINT_MAX_HOLD_MS,
  SIDECAR_HINT_TTL_MS,
  type Activity,
  type ActivityInputs,
  type WatchedAgent,
} from "../../server/agents/activity.js";
import { PROFILES, getProfile } from "../../server/agents/adapters/profiles.js";

/**
 * Busy/idle for every CLI. Before `activity.ts`, only the Claude sidecar ever
 * reported idle, so a Codex or Antigravity agent was `busy` forever after its
 * first delivery and every later queued mention parked for good.
 */

const profile = { ptyQuietMs: 2500, minBusyAfterInjectMs: 3000, structuredLog: true };
const base: ActivityInputs = {
  attached: true,
  injecting: false,
  quietMs: 10_000,
  sinceInjectMs: Infinity,
  sidecarBusyFresh: false,
  profile,
};

describe("decideActivity truth table", () => {
  const rows: Array<[string, Partial<ActivityInputs>, Activity]> = [
    ["quiet, attached, nothing pending", {}, "idle"],
    ["not attached — no evidence", { attached: false }, "unknown"],
    ["not attached beats everything", { attached: false, injecting: true }, "unknown"],
    ["mid-injection", { injecting: true }, "busy"],
    ["just injected, TUI not repainting yet", { sinceInjectMs: 500 }, "busy"],
    ["injected long ago", { sinceInjectMs: 60_000 }, "idle"],
    ["PTY printing", { quietMs: 100 }, "busy"],
    ["PTY quiet exactly at the threshold", { quietMs: 2500 }, "idle"],
    ["quiet but sidecar says a tool is outstanding", { sidecarBusyFresh: true }, "busy"],
    [
      "sidecar hint ignored for a CLI with no session log",
      { sidecarBusyFresh: true, profile: { ...profile, structuredLog: false } },
      "idle",
    ],
  ];
  for (const [name, over, expected] of rows) {
    it(`${name} → ${expected}`, () => {
      expect(decideActivity({ ...base, ...over })).toBe(expected);
    });
  }

  it("the sidecar hint can only hold busy, never release it", () => {
    // Every busy-producing input stays busy whatever the hint says.
    for (const over of [{ injecting: true }, { quietMs: 10 }, { sinceInjectMs: 1 }]) {
      expect(decideActivity({ ...base, ...over, sidecarBusyFresh: false })).toBe("busy");
      expect(decideActivity({ ...base, ...over, sidecarBusyFresh: true })).toBe("busy");
    }
  });
});

describe("profiles carry real quiescence thresholds", () => {
  it("every real CLI waits seconds, not milliseconds", () => {
    for (const cli of ["claude-code", "codex", "antigravity", "custom"] as const) {
      expect(PROFILES[cli].ptyQuietMs).toBeGreaterThanOrEqual(2000);
      expect(PROFILES[cli].minBusyAfterInjectMs).toBeGreaterThan(0);
    }
    expect(PROFILES.codex.ptyQuietMs).toBe(2500);
    expect(PROFILES.antigravity.ptyQuietMs).toBe(2500);
  });

  it("only CLIs with a sidecar adapter claim a structured log", () => {
    expect(getProfile("claude-code").structuredLog).toBe(true);
    expect(getProfile("codex").structuredLog).toBe(true);
    expect(getProfile("antigravity").structuredLog).toBe(false);
    expect(getProfile("custom").structuredLog).toBe(false);
  });
});

describe("sidecar busy hint", () => {
  beforeEach(() => resetSidecarHints());

  it("is fresh only while recent, busy, and not past the max hold", () => {
    noteSidecarState("a", "busy", 1000);
    expect(sidecarBusyFresh("a", 0, 1000)).toBe(true);
    expect(sidecarBusyFresh("a", 0, 1000 + SIDECAR_HINT_TTL_MS + 1)).toBe(false);
    expect(sidecarBusyFresh("a", SIDECAR_HINT_MAX_HOLD_MS, 1000)).toBe(false);
    noteSidecarState("a", "idle", 2000);
    expect(sidecarBusyFresh("a", 0, 2000)).toBe(false);
    expect(sidecarBusyFresh("never", 0, 2000)).toBe(false);
  });
});

/** A fake hub whose clock is the fake timers'. */
function fakeHub() {
  const state = { attached: true, injecting: false, lastOutput: Date.now(), lastInject: 0 };
  return {
    state,
    output() {
      state.lastOutput = Date.now();
    },
    hub: {
      isAttached: () => state.attached,
      isInjecting: () => state.injecting,
      quietForMs: (_id: string, now = Date.now()) => now - state.lastOutput,
      msSinceInject: (_id: string, now = Date.now()) =>
        state.lastInject ? now - state.lastInject : Infinity,
      ensureAttached: vi.fn(async () => {
        state.attached = true;
      }),
    },
  };
}

function harness(cli = "codex") {
  const h = fakeHub();
  const agent: WatchedAgent = {
    id: "a1",
    cli,
    status: "running",
    activity: "unknown",
    loginMode: false,
  };
  const writes: Activity[] = [];
  const drain = vi.fn(async () => null);
  const completeRuns = vi.fn(async () => {});
  const watcher = createActivityWatcher({
    hub: h.hub,
    listAgents: async () => [{ ...agent }],
    writeActivity: async (_a, activity) => {
      writes.push(activity);
      agent.activity = activity;
    },
    drain,
    completeRuns,
  });
  return { h, agent, writes, drain, completeRuns, watcher };
}

describe("activity watcher (fake timers)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    resetSidecarHints();
  });
  afterEach(() => vi.useRealTimers());

  async function run(w: ReturnType<typeof harness>, seconds: number, everyTick?: () => void) {
    for (let i = 0; i < seconds; i++) {
      everyTick?.();
      await w.watcher.tick();
      await vi.advanceTimersByTimeAsync(1000);
    }
  }

  it("does not flap while a spinner repaints faster than the threshold", async () => {
    const w = harness();
    // Output every second for 30s: one write (unknown→busy), no idle in between.
    await run(w, 30, () => w.h.output());
    expect(w.writes).toEqual(["busy"]);
    expect(w.drain).not.toHaveBeenCalled();
  });

  it("drains exactly once per idle edge", async () => {
    const w = harness();
    await run(w, 3, () => w.h.output()); // busy
    await run(w, 10); // goes quiet → one idle edge, then stays idle
    expect(w.writes).toEqual(["busy", "idle"]);
    expect(w.drain).toHaveBeenCalledTimes(1);

    // A second turn: busy again, then a second edge, a second drain.
    await run(w, 3, () => w.h.output());
    await run(w, 10);
    expect(w.writes).toEqual(["busy", "idle", "busy", "idle"]);
    expect(w.drain).toHaveBeenCalledTimes(2);
  });

  it("holds busy through the post-inject floor even on a silent PTY", async () => {
    const w = harness();
    await run(w, 5); // idle
    w.drain.mockClear();
    w.h.state.lastInject = Date.now();
    w.agent.activity = "busy"; // deliverRun's optimistic write
    await run(w, 2);
    expect(w.agent.activity).toBe("busy");
    await run(w, 3);
    expect(w.agent.activity).toBe("idle");
    expect(w.drain).toHaveBeenCalledTimes(1);
  });

  it("closes runs on idle only for CLIs with no session log", async () => {
    const ag = harness("antigravity");
    await run(ag, 3, () => ag.h.output());
    await run(ag, 5);
    expect(ag.completeRuns).toHaveBeenCalledTimes(1);

    const cx = harness("codex");
    await run(cx, 3, () => cx.h.output());
    await run(cx, 5);
    expect(cx.completeRuns).not.toHaveBeenCalled();
  });

  it("a fresh sidecar busy hint holds a quiet structured-log agent busy", async () => {
    const w = harness("claude-code");
    await run(w, 6, () => noteSidecarState("a1", "busy"));
    expect(w.agent.activity).toBe("busy");
    noteSidecarState("a1", "idle");
    await run(w, 1);
    expect(w.agent.activity).toBe("idle");
  });

  it("attaches an unattached agent (no browser needed) and reports unknown meanwhile", async () => {
    const w = harness();
    w.h.state.attached = false;
    w.agent.activity = "idle";
    await w.watcher.tick();
    expect(w.h.hub.ensureAttached).toHaveBeenCalledWith("a1");
    expect(w.writes).toEqual(["unknown"]);
    expect(w.drain).not.toHaveBeenCalled();
  });

  it("never drains an agent in login mode", async () => {
    const w = harness();
    w.agent.loginMode = true;
    await run(w, 3, () => w.h.output());
    await run(w, 5);
    expect(w.agent.activity).toBe("idle");
    expect(w.drain).not.toHaveBeenCalled();
  });
});

describe("startup grace — a booting CLI is busy even when it is silent", () => {
  // Measured with Codex 0.174 on a live daemon: a prompt pasted while it was
  // starting its MCP servers sat in the composer unsubmitted.
  const profile = {
    ptyQuietMs: 2500,
    minBusyAfterInjectMs: 3000,
    structuredLog: true,
    startupGraceMs: 12000,
  };
  const quiet = {
    attached: true,
    injecting: false,
    quietMs: 60_000,
    sinceInjectMs: Infinity,
    sidecarBusyFresh: false,
    profile,
  };

  it("holds busy inside the grace window", () => {
    expect(decideActivity({ ...quiet, sinceAttachMs: 5_000 })).toBe("busy");
  });

  it("lets quiescence decide once the window has passed", () => {
    expect(decideActivity({ ...quiet, sinceAttachMs: 13_000 })).toBe("idle");
  });

  it("is a no-op for profiles without a grace period", () => {
    expect(
      decideActivity({ ...quiet, profile: { ...profile, startupGraceMs: 0 }, sinceAttachMs: 1 }),
    ).toBe("idle");
  });

  it("every real CLI profile has one", async () => {
    const { PROFILES } = await import("../../server/agents/adapters/profiles.js");
    expect(PROFILES.codex.startupGraceMs).toBeGreaterThanOrEqual(10_000);
    expect(PROFILES["claude-code"].startupGraceMs).toBeGreaterThan(0);
    expect(PROFILES.antigravity.startupGraceMs).toBeGreaterThan(0);
  });
});
