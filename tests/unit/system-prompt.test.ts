import { describe, it, expect } from "vitest";
import {
  BLACKHOUSE_BASE_PROMPT,
  PROMPT_TOOL_NAMES,
  composeSystemPrompt,
} from "../../server/agents/system-prompt.js";
import { handleRequest, toolDefinitions } from "../../agent/sidecar/mcp.mjs";

/**
 * The base prompt is the only thing that tells an agent this harness exists.
 *
 * Before it, `SYSTEM_PROMPT` was pushed only when a blueprint or an agent had
 * one, and nothing seeds either — so no agent ever received a system prompt at
 * all. Asked for an HTML report, one built it and published it to an external
 * artifact service its CLI ships with; the humans who asked never saw it. These
 * tests pin the two properties that failure depended on: the base is always
 * present, and an operator's own prompt cannot displace it.
 */
describe("composeSystemPrompt layers the harness facts under the operator's text", () => {
  const base = { handle: "scout", blueprintPrompt: null, agentOverride: null };

  it("always includes the base, with no operator prompt at all", () => {
    const composed = composeSystemPrompt(base);
    expect(composed).toContain("Blackhouse workspace");
    expect(composed).toContain("post_message");
  });

  it("keeps the base when a blueprint prompt is set", () => {
    const composed = composeSystemPrompt({ ...base, blueprintPrompt: "Be terse." });
    expect(composed).toContain("Blackhouse workspace");
    expect(composed).toContain("Be terse.");
  });

  it("lets the agent override replace the blueprint prompt — but never the base", () => {
    const composed = composeSystemPrompt({
      ...base,
      blueprintPrompt: "Be terse.",
      agentOverride: "Be exhaustive.",
    });
    expect(composed).toContain("Be exhaustive.");
    expect(composed).not.toContain("Be terse.");
    // The whole point: a personality override is not an opt-out from knowing
    // where the output goes.
    expect(composed).toContain("Blackhouse workspace");
    expect(composed).toContain("submit_artifact");
  });

  it("treats a whitespace-only override as no override", () => {
    // "" is what an operator types to mean "inherit"; so is a stray newline.
    const composed = composeSystemPrompt({ ...base, blueprintPrompt: "  \n  " });
    expect(composed).toBe(composeSystemPrompt(base));
  });

  it("interpolates the handle and leaves no placeholder behind", () => {
    const composed = composeSystemPrompt({ ...base, handle: "reviewer" });
    expect(composed).toContain("@reviewer");
    expect(composed).not.toContain("{handle}");
  });

  it("does not double the sigil when a handle was stored with one", () => {
    // Handles are stored bare — `server/lib/mentions.ts` strips a leading `@`
    // before matching — but the template supplies its own, so a row that kept
    // the sigil would otherwise read "@@scout".
    expect(composeSystemPrompt({ ...base, handle: "@scout" })).toContain("@scout");
    expect(composeSystemPrompt({ ...base, handle: "@scout" })).not.toContain("@@");
  });

  it("never emits a double blank line", () => {
    // This string is passed through `--append-system-prompt "$(cat …)"`, so
    // stray padding at the seam ends up quoted into a transcript.
    for (const input of [
      base,
      { ...base, blueprintPrompt: "Be terse." },
      { ...base, blueprintPrompt: "\n\nBe terse.\n\n" },
      { ...base, agentOverride: "Be exhaustive." },
    ]) {
      expect(composeSystemPrompt(input)).not.toMatch(/\n{3,}/);
    }
  });
});

/**
 * The prompt names MCP tools, and the tools are served by `agent/sidecar/mcp.mjs`.
 *
 * An agent told to run a tool that does not exist reports that it "couldn't
 * submit this as a channel card" — observed with the old shell scripts when
 * they were named but never installed. These pin the prompt to the server's
 * real `tools/list` in both directions.
 */
describe("the base prompt names exactly the tools the MCP server lists", () => {
  async function listed(env: Record<string, string>) {
    const res = (await handleRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { env })) as {
      result: { tools: Array<{ name: string }> };
    };
    return res.result.tools.map((t) => t.name);
  }

  it("every tool named in the prompt is listed (browser enabled)", async () => {
    const names = await listed({ BLACKHOUSE_ENABLE_BROWSER: "1" });
    for (const tool of PROMPT_TOOL_NAMES) {
      expect(BLACKHOUSE_BASE_PROMPT).toContain(tool);
      expect(names, `${tool} is named in the prompt but not served`).toContain(tool);
    }
  });

  it("every listed tool is named in the prompt", async () => {
    for (const name of await listed({ BLACKHOUSE_ENABLE_BROWSER: "1" })) {
      expect(PROMPT_TOOL_NAMES as readonly string[]).toContain(name);
      expect(BLACKHOUSE_BASE_PROMPT).toContain(name);
    }
  });

  it("names no snake_case tool the server does not define", () => {
    const defined = new Set(toolDefinitions({ BLACKHOUSE_ENABLE_BROWSER: "1" }).map((t) => t.name));
    const named = BLACKHOUSE_BASE_PROMPT.match(/\b[a-z]+_[a-z_]+\b/g) ?? [];
    expect(named.length).toBeGreaterThan(0);
    for (const tool of new Set(named)) {
      expect(defined.has(tool), `${tool} is named in the prompt but not defined`).toBe(true);
    }
  });

  it("no longer mentions the deleted shell scripts", () => {
    expect(BLACKHOUSE_BASE_PROMPT).not.toMatch(/\.sh\b/);
  });
});
