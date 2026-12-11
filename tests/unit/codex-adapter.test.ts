import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import adapter, {
  digestCodexCall,
  fileFilter,
  mapLine,
  resetState,
  roots,
} from "../../agent/sidecar/adapters/codex.mjs";
import { fallbackSourceRef } from "../../agent/sidecar/lib/source-ref.mjs";
import { fallbackSourceRef as claudeRef } from "../../agent/sidecar/adapters/claude-code.mjs";

/**
 * The Codex rollout adapter, against a realistic fixture. Codex had no
 * transcript at all before this — its agents showed a prompt and then silence.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, "..", "fixtures", "codex-rollout.jsonl");
const LOG = "/home/workspace/.codex/sessions/2026/11/30/rollout-2026-11-30T10-00-00-abc.jsonl";

interface Ev {
  sourceRef: string;
  seq: number;
  type: string;
  occurredAt?: string;
  externalRunId?: string;
  payload: Record<string, any>;
}

function mapFixture(): Ev[] {
  const text = readFileSync(FIXTURE, "utf8");
  let offset = 0;
  let seq = 0;
  const out: Ev[] = [];
  for (const line of text.split("\n")) {
    if (line) {
      const r = mapLine({ line, path: LOG, offset, seq });
      seq = r.nextSeq;
      out.push(...(r.events as Ev[]));
    }
    offset += Buffer.byteLength(line, "utf8") + 1;
  }
  return out;
}

beforeEach(() => resetState());

describe("codex adapter on a fixture rollout", () => {
  it("brackets the task with turn_start and turn_end", () => {
    const types = mapFixture().map((e) => e.type);
    expect(types.filter((t) => t === "turn_start")).toHaveLength(1);
    expect(types.filter((t) => t === "turn_end")).toHaveLength(1);
    expect(types.indexOf("turn_start")).toBeLessThan(types.indexOf("turn_end"));
  });

  it("posts the assistant's answer exactly once (not again from agent_message)", () => {
    const texts = mapFixture().filter((e) => e.type === "assistant_text");
    expect(texts).toHaveLength(1);
    expect(texts[0].payload.text).toContain("**14** files");
    expect(texts[0].payload.model).toBe("gpt-5-codex");
  });

  it("renders shell calls as Bash with the inner command, and apply_patch as Edit", () => {
    const tools = mapFixture().filter((e) => e.type === "tool_use");
    expect(tools.map((t) => t.payload.toolName)).toEqual(["Bash", "Edit", "Bash"]);
    expect(tools[0].payload.input.command).toBe("rg -c TODO src | wc -l");
    expect(tools[0].payload.toolUseId).toBe("call_Q1w2E3r4");
    expect(tools[1].payload.input.file_path).toBe("src/todo.ts");
    expect(tools[2].payload.codexTool).toBe("shell");
  });

  it("maps outputs to tool_result with exit-code errors", () => {
    const results = mapFixture().filter((e) => e.type === "tool_result");
    expect(results.map((r) => r.payload.isError)).toEqual([false, false, true]);
    expect(results[0].payload.preview).toBe("14\n");
    expect(results[2].payload.exitCode).toBe(1);
  });

  it("emits usage from last_token_usage, tokens only, and skips a repeated total", () => {
    const usage = mapFixture().filter((e) => e.type === "usage");
    expect(usage).toHaveLength(2);
    expect(usage[0].payload).toMatchObject({
      inputTokens: 9120,
      outputTokens: 210,
      cacheReadTokens: 4096,
      model: "gpt-5-codex",
    });
    expect(usage[1].payload.inputTokens).toBe(10380);
    for (const u of usage) expect(u.payload.costUsd).toBeUndefined();
  });

  it("keeps reasoning, context and UI echoes as bookkeeping, unknown as raw", () => {
    const events = mapFixture();
    const statuses = events.filter((e) => e.type === "status").map((e) => e.payload.subtype);
    expect(statuses).toEqual(
      expect.arrayContaining([
        "session_meta",
        "turn_context",
        "context",
        "user_message",
        "thinking",
        "agent_message",
        "token_count",
      ]),
    );
    const raw = events.filter((e) => e.type === "raw");
    expect(raw).toHaveLength(1);
    expect(raw[0].payload.entryType).toBe("event_msg:some_future_event");
  });

  it("stamps every event after session_meta with the session id and a timestamp", () => {
    const events = mapFixture();
    for (const e of events.slice(1)) {
      expect(e.externalRunId).toBe("0199d1a2-7c3e-7f10-9b2a-3c4d5e6f7a8b");
      expect(e.occurredAt).toMatch(/^2026-11-30T10:/);
    }
  });

  it("uses deterministic sha1(path:offset) refs from the shared helper", () => {
    const a = mapFixture();
    resetState();
    const b = mapFixture();
    expect(a.map((e) => e.sourceRef)).toEqual(b.map((e) => e.sourceRef));
    expect(a[0].sourceRef).toBe(`${fallbackSourceRef(LOG, 0)}:0`);
    expect(new Set(a.map((e) => e.sourceRef)).size).toBe(a.length);
    // One helper, shared with the Claude adapter.
    expect(claudeRef).toBe(fallbackSourceRef);
  });

  it("never throws on garbage", () => {
    const r = mapLine({ line: "{not json", path: LOG, offset: 5, seq: 3 });
    expect(r.events[0].type).toBe("raw");
    expect(r.nextSeq).toBe(4);
    expect(mapLine({ line: "   ", path: LOG, offset: 0, seq: 0 }).events).toEqual([]);
  });

  it("clamps a huge tool input to a digest", () => {
    const d = digestCodexCall(
      "shell",
      JSON.stringify({ command: ["bash", "-lc", "x".repeat(10_000)] }),
    );
    expect(d.inputPreview.length).toBeLessThan(2200);
    expect(d.inputBytes).toBeGreaterThan(10_000);
  });
});

describe("codex adapter wiring", () => {
  it("tails $CODEX_HOME/sessions and only rollout files", () => {
    expect(roots({ HOME: "/home/workspace" })).toEqual(["/home/workspace/.codex/sessions"]);
    expect(roots({ CODEX_HOME: "/c" })).toEqual(["/c/sessions"]);
    expect(fileFilter("/c/sessions/2026/11/30/rollout-x.jsonl")).toBe(true);
    expect(fileFilter("/c/sessions/2026/11/30/history.jsonl")).toBe(false);
  });

  it("ends a turn only on turn_end", () => {
    expect([...adapter.TERMINAL_EVENT_TYPES]).toEqual(["turn_end"]);
  });

  it("is registered in the sidecar", () => {
    const src = readFileSync("agent/sidecar/index.mjs", "utf8");
    expect(src).toMatch(/codex:\s*\(\)\s*=>\s*import\("\.\/adapters\/codex\.mjs"\)/);
  });
});
