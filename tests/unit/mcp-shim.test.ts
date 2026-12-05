import { describe, it, expect, vi } from "vitest";
import { PassThrough } from "node:stream";
import {
  handleRequest,
  loadConfig,
  main,
  toolDefinitions,
  ARTIFACT_MAX_BYTES,
} from "../../agent/sidecar/mcp.mjs";

/**
 * The Blackhouse MCP server (`agent/sidecar/mcp.mjs`) — the one way an agent
 * of any CLI posts back to its workspace. Exercised through `handleRequest`
 * with a fake fetch, so every request shape is asserted exactly as the
 * `/api/agent-runtime/*` routes will receive it.
 */

const config = { baseUrl: "http://bh:3000", agentId: "agent-1", token: "tok" };

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string, _init?: RequestInit) => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: "x",
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  }));
}

async function call(
  name: string,
  args: Record<string, unknown>,
  deps: Record<string, unknown> = {},
): Promise<{ text: string; isError?: boolean; raw: any }> {
  const res = (await handleRequest(
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } },
    { config, env: {}, ...deps },
  )) as any;
  return { text: res.result?.content?.[0]?.text ?? "", isError: res.result?.isError, raw: res };
}

function sent(fetch: ReturnType<typeof fakeFetch>) {
  const [url, init] = fetch.mock.calls[0];
  return {
    url,
    method: init?.method,
    headers: init?.headers as Record<string, string>,
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
  };
}

describe("protocol", () => {
  it("answers initialize with tools capability and echoes a supported version", async () => {
    const res = (await handleRequest(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } },
      { config, env: {} },
    )) as any;
    expect(res.id).toBe(1);
    expect(res.result.protocolVersion).toBe("2024-11-05");
    expect(res.result.capabilities.tools).toBeDefined();
    expect(res.result.serverInfo.name).toBe("blackhouse");
  });

  it("falls back to its own version for an unknown one", async () => {
    const res = (await handleRequest(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } },
      { config, env: {} },
    )) as any;
    expect(res.result.protocolVersion).toBe("2025-06-18");
  });

  it("answers ping, ignores notifications, rejects unknown methods", async () => {
    expect(await handleRequest({ jsonrpc: "2.0", id: 2, method: "ping" }, {})).toEqual({
      jsonrpc: "2.0",
      id: 2,
      result: {},
    });
    expect(
      await handleRequest({ jsonrpc: "2.0", method: "notifications/initialized" }, {}),
    ).toBeNull();
    const res = (await handleRequest({ jsonrpc: "2.0", id: 3, method: "nope" }, {})) as any;
    expect(res.error.code).toBe(-32601);
  });

  it("rejects an unknown tool as invalid params", async () => {
    const { raw } = await call("rm_rf", {});
    expect(raw.error.code).toBe(-32602);
  });

  it("only offers browser_navigate when the browser service was started", () => {
    expect(toolDefinitions({}).map((t: any) => t.name)).not.toContain("browser_navigate");
    expect(toolDefinitions({ BLACKHOUSE_ENABLE_BROWSER: "1" }).map((t: any) => t.name)).toContain(
      "browser_navigate",
    );
  });

  it("speaks newline-delimited JSON-RPC over streams, nothing else on stdout", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on("data", (c) => chunks.push(String(c)));
    const done = main({ input, output, env: { HOME: "/nonexistent" } });
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    input.write("not json\n");
    input.end();
    await done;
    const lines = chunks
      .join("")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect(lines[1].error.code).toBe(-32700);
  });
});

describe("tools map onto the agent-runtime endpoints", () => {
  it("post_message omits channel so the server resolves it from the run", async () => {
    const fetch = fakeFetch(201, { message: { id: "m1" }, deduped: false });
    const { text, isError } = await call("post_message", { text: "hello" }, { fetch });
    const req = sent(fetch);
    expect(isError).toBeUndefined();
    expect(req.url).toBe("http://bh:3000/api/agent-runtime/messages");
    expect(req.method).toBe("POST");
    expect(req.headers.Authorization).toBe("Bearer tok");
    expect(req.headers["X-Blackhouse-Agent"]).toBe("agent-1");
    expect(req.body).toEqual({ body: "hello" });
    expect(text).toContain("m1");
  });

  it("post_message passes an explicit channel without its sigil, and request_id", async () => {
    const fetch = fakeFetch(201, { message: { id: "m1" } });
    await call("post_message", { text: "x", channel: "#ops", request_id: "r1" }, { fetch });
    expect(sent(fetch).body).toEqual({ body: "x", channel: "ops", requestId: "r1" });
  });

  it("returns the server's error as isError, verbatim", async () => {
    const fetch = fakeFetch(409, { error: "No channel given and no run in flight" });
    const { text, isError } = await call("post_message", { text: "x" }, { fetch });
    expect(isError).toBe(true);
    expect(text).toContain("HTTP 409");
    expect(text).toContain("No channel given and no run in flight");
  });

  it("reports an unreachable server as isError rather than throwing", async () => {
    const fetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const { text, isError } = await call("set_status", { status: "x" }, { fetch });
    expect(isError).toBe(true);
    expect(text).toContain("ECONNREFUSED");
  });

  it("refuses to call out with no credentials", async () => {
    const fetch = fakeFetch(200, {});
    const { isError, text } = await call(
      "list_channels",
      {},
      { fetch, config: { baseUrl: "", agentId: "", token: "" } },
    );
    expect(isError).toBe(true);
    expect(text).toContain("agent.json");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("submit_artifact reads a container file and reports where the server put it", async () => {
    const fetch = fakeFetch(201, { artifact: { id: "a1" }, channel: { slug: "general" } });
    const readFile = vi.fn(async () => Buffer.from("<html>hi</html>"));
    const { text } = await call(
      "submit_artifact",
      { path: "out/report.html", title: "Report" },
      { fetch, readFile, cwd: "/workspace" },
    );
    expect(readFile).toHaveBeenCalledWith("/workspace/out/report.html");
    const req = sent(fetch);
    expect(req.url).toBe("http://bh:3000/api/agent-runtime/artifacts");
    expect(req.body).toEqual({ kind: "html", title: "Report", body: "<html>hi</html>" });
    expect(text).toContain("#general");
    expect(text).toContain("a1");
  });

  it("submit_artifact titles an untitled file by its name, and refuses oversize files", async () => {
    const fetch = fakeFetch(201, { artifact: { id: "a1" } });
    await call(
      "submit_artifact",
      { path: "/tmp/chart.html" },
      { fetch, readFile: async () => "<svg/>" },
    );
    expect(sent(fetch).body.title).toBe("chart.html");

    const big = await call(
      "submit_artifact",
      { path: "/tmp/big.html" },
      { fetch: fakeFetch(201, {}), readFile: async () => "x".repeat(ARTIFACT_MAX_BYTES + 1) },
    );
    expect(big.isError).toBe(true);
  });

  it("submit_artifact with an unreadable path is an error, not an empty card", async () => {
    const { isError, text } = await call(
      "submit_artifact",
      { path: "/nope" },
      {
        fetch: fakeFetch(201, {}),
        readFile: async () => {
          throw new Error("ENOENT");
        },
      },
    );
    expect(isError).toBe(true);
    expect(text).toContain("ENOENT");
  });

  it("submit_artifact link kind sends url", async () => {
    const fetch = fakeFetch(201, { artifact: { id: "a1" } });
    await call("submit_artifact", { kind: "link", url: "https://ci/1", title: "CI" }, { fetch });
    expect(sent(fetch).body).toEqual({ kind: "link", title: "CI", url: "https://ci/1" });
  });

  it("set_status posts statusLine to /title", async () => {
    const fetch = fakeFetch(200, { ok: true });
    await call("set_status", { status: "reading auth" }, { fetch });
    expect(sent(fetch).url).toMatch(/\/title$/);
    expect(sent(fetch).body).toEqual({ statusLine: "reading auth" });
  });

  it("read_channel GETs the channel's messages and says so when empty", async () => {
    const fetch = fakeFetch(200, { messages: [] });
    const { text } = await call("read_channel", { channel: "#general", limit: 500 }, { fetch });
    expect(sent(fetch).url).toBe(
      "http://bh:3000/api/agent-runtime/channels/general/messages?limit=200",
    );
    expect(sent(fetch).method).toBe("GET");
    expect(text).toContain("no messages");
  });

  it("list_channels formats channels and peers", async () => {
    const fetch = fakeFetch(200, {
      channels: [{ slug: "general", topic: "all" }],
      peers: [{ handle: "reviewer", status: "running", activity: "idle" }],
    });
    const { text } = await call("list_channels", {}, { fetch });
    expect(text).toContain("#general");
    expect(text).toContain("@reviewer");
  });

  it("request_dispatch files a card and says it did NOT dispatch", async () => {
    const fetch = fakeFetch(201, { dispatchId: "d1", status: "pending", autoApproved: false });
    const { text, isError } = await call(
      "request_dispatch",
      { handle: "@reviewer", prompt: "review", channel: "#general" },
      { fetch },
    );
    expect(isError).toBeUndefined();
    expect(sent(fetch).body).toEqual({ channel: "general", handle: "reviewer", prompt: "review" });
    expect(text).toContain("NOT dispatched");
  });

  it("request_dispatch surfaces the too-many-pending refusal as an error", async () => {
    const fetch = fakeFetch(201, { dispatchId: "", message: "Too many pending dispatches" });
    const { text, isError } = await call(
      "request_dispatch",
      { handle: "reviewer", prompt: "x", channel: "general" },
      { fetch },
    );
    expect(isError).toBe(true);
    expect(text).toContain("NOT filed");
  });

  it("browser_navigate posts to the in-container browser service", async () => {
    const fetch = fakeFetch(200, "ok");
    await call(
      "browser_navigate",
      { url: "http://localhost:5173" },
      { fetch, env: { BLACKHOUSE_ENABLE_BROWSER: "1" } },
    );
    expect(sent(fetch).url).toBe("http://127.0.0.1:9223/browser/control");
    expect(sent(fetch).body).toEqual({ action: "navigate", url: "http://localhost:5173" });
  });
});

describe("loadConfig", () => {
  it("reads agent.json and lets env override it", () => {
    const read = vi.fn(() =>
      JSON.stringify({ url: "http://file:3000/", agentId: "file-id", token: "file-tok" }),
    );
    expect(loadConfig({ HOME: "/h" }, read)).toEqual({
      baseUrl: "http://file:3000",
      agentId: "file-id",
      token: "file-tok",
    });
    expect(read).toHaveBeenCalledWith("/h/.cache/blackhouse/agent.json");
    expect(loadConfig({ HOME: "/h", AGENT_TOKEN: "env-tok" }, read).token).toBe("env-tok");
  });

  it("survives a missing file", () => {
    const cfg = loadConfig({ HOME: "/h" }, () => {
      throw new Error("ENOENT");
    });
    expect(cfg).toEqual({ baseUrl: "", agentId: "", token: "" });
  });
});
