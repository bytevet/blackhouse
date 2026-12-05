#!/usr/bin/env node
/**
 * The Blackhouse MCP server — how an agent talks back to its workspace.
 *
 * One stdio MCP server, registered in all three CLIs by `setup.mjs`, replaces
 * the seven shell scripts that used to live in `agent/skills/blackhouse/`.
 * Those only reached Claude Code (they were installed into `~/.claude/skills`),
 * depended on `jq` and `curl`, and were fetched at boot by a parser written in
 * awk. An MCP tool is something every CLI already knows how to call, with a
 * schema the model reads, so Codex and Antigravity agents can post to a
 * channel too.
 *
 * Every tool maps onto an existing `/api/agent-runtime/*` endpoint. The server
 * stays the authority on where a write lands: `channel` is optional on
 * post_message and submit_artifact because the server resolves it from the
 * run the agent is answering (`resolveTargetChannel`), and an explicitly named
 * private channel is still gated on membership there, not here.
 *
 * PROTOCOL: newline-delimited JSON-RPC 2.0 on stdin/stdout — `initialize`,
 * `tools/list`, `tools/call`, `ping`; notifications are ignored. Nothing but
 * protocol frames may be written to stdout; diagnostics go to stderr.
 *
 * CREDENTIALS come from `~/.cache/blackhouse/agent.json` (0600, written by
 * `entrypoint.sh`), because Codex and agy launch MCP servers with a filtered
 * environment and `AGENT_TOKEN` does not survive. Env vars, when present,
 * override the file.
 *
 * Zero dependencies — it ships inside the sidecar tarball and never gets an
 * `npm install`. `handleRequest` is pure over injected `fetch`/`readFile` so
 * the protocol is testable without a process or a network.
 */

import { promises as fsp, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import readline from "node:readline";

export const SERVER_NAME = "blackhouse";
export const SERVER_VERSION = "1.0.0";
export const PROTOCOL_VERSION = "2025-06-18";
const SUPPORTED_PROTOCOLS = new Set(["2024-11-05", "2025-03-26", "2025-06-18"]);

/** Mirrors the `/artifacts` route's body cap. */
export const ARTIFACT_MAX_BYTES = 2_000_000;

const BROWSER_SERVICE_URL = "http://127.0.0.1:9223";

const CHANNEL_PROP = {
  type: "string",
  description:
    "Optional '#channel' slug. Omit it to answer in the channel the current prompt came from.",
};

/**
 * Tool definitions. `browser_navigate` exists only when the browser service
 * was started — advertising a tool that cannot work invites the model to rely
 * on it.
 *
 * `tests/unit/system-prompt.test.ts` pins these names against the base system
 * prompt, so the prompt can never name a tool this server does not list.
 */
export function toolDefinitions(env = process.env) {
  const tools = [
    {
      name: "post_message",
      description:
        "Say something in a Blackhouse channel. This is how you answer the humans: work that " +
        "ends in your terminal reached nobody.",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", description: "Markdown message body (max 20000 chars)." },
          channel: CHANNEL_PROP,
          request_id: {
            type: "string",
            description:
              "Optional idempotency key; a retry with the same key will not double-post.",
          },
        },
        required: ["text"],
      },
    },
    {
      name: "submit_artifact",
      description:
        "Publish something to LOOK at (an HTML report, a chart, a mockup) as a card in the " +
        "channel. Nobody can open a file path you print — submit the file instead. HTML must be " +
        "self-contained: external scripts, styles and fonts will not load.",
      inputSchema: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Path of the file to publish, inside this container.",
          },
          content: { type: "string", description: "Inline content, instead of path." },
          title: { type: "string", description: "Card heading. Strongly recommended." },
          kind: {
            type: "string",
            enum: ["html", "text", "link", "file"],
            description: "Default html.",
          },
          url: { type: "string", description: "For kind=link." },
          channel: CHANNEL_PROP,
        },
      },
    },
    {
      name: "set_status",
      description:
        "Set your one-line status shown under your handle in the roster: what you are working " +
        "on right now, present tense, specific.",
      inputSchema: {
        type: "object",
        properties: { status: { type: "string", description: "Max 200 chars." } },
        required: ["status"],
      },
    },
    {
      name: "list_channels",
      description: "List the channels you belong to and the other agents you could ask for help.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "read_channel",
      description:
        "Read a channel's recent history for context you were not present for. Not an inbox: " +
        "work arrives in your terminal. Do not poll this.",
      inputSchema: {
        type: "object",
        properties: {
          channel: { type: "string", description: "'#channel' slug." },
          limit: { type: "number", description: "Max messages (default 50, max 200)." },
        },
        required: ["channel"],
      },
    },
    {
      name: "request_dispatch",
      description:
        "Ask a human to dispatch another agent. THIS DOES NOT DISPATCH: it files a card a human " +
        "approves, edits, denies or lets expire. Assume the peer knows nothing; do not wait or " +
        "poll for a reply — keep working on what you can do yourself.",
      inputSchema: {
        type: "object",
        properties: {
          handle: { type: "string", description: "Target agent, e.g. '@reviewer'." },
          prompt: { type: "string", description: "What you want them to do." },
          channel: {
            type: "string",
            description:
              "'#channel' the card lands in. Omit to use the channel you are answering in.",
          },
        },
        required: ["handle", "prompt"],
      },
    },
  ];
  if (env.BLACKHOUSE_ENABLE_BROWSER === "1") {
    tools.push({
      name: "browser_navigate",
      description:
        "Open a URL in the embedded browser the humans can watch in the agent's Browser tab.",
      inputSchema: {
        type: "object",
        properties: {
          url: { type: "string" },
          action: {
            type: "string",
            enum: ["navigate", "back", "forward", "reload"],
            description: "Default navigate.",
          },
        },
        required: [],
      },
    });
  }
  return tools;
}

// --- config ------------------------------------------------------------------

export function agentConfigPath(env = process.env) {
  return path.join(env.HOME || "/home/workspace", ".cache", "blackhouse", "agent.json");
}

/** File first, env overrides. Never throws. */
export function loadConfig(env = process.env, read = (p) => readFileSync(p, "utf8")) {
  let file = {};
  try {
    const parsed = JSON.parse(read(agentConfigPath(env)));
    if (parsed && typeof parsed === "object") file = parsed;
  } catch {
    // Absent or unreadable: env may still carry everything.
  }
  return {
    baseUrl: String(env.BLACKHOUSE_URL || file.url || "").replace(/\/+$/, ""),
    agentId: String(env.AGENT_ID || file.agentId || ""),
    token: String(env.AGENT_TOKEN || file.token || ""),
  };
}

// --- protocol ----------------------------------------------------------------

function ok(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function textResult(text, isError = false) {
  const out = { content: [{ type: "text", text }] };
  if (isError) out.isError = true;
  return out;
}

class ToolError extends Error {}

/**
 * Handle one JSON-RPC message. Returns the response object, or `null` for a
 * notification (anything without an `id`), which gets no reply.
 *
 * @param {object} req
 * @param {{fetch?: typeof fetch, readFile?: (p: string) => Promise<Buffer|string>,
 *          config?: {baseUrl: string, agentId: string, token: string},
 *          env?: Record<string, string|undefined>, cwd?: string}} deps
 */
export async function handleRequest(req, deps = {}) {
  if (!req || typeof req !== "object" || Array.isArray(req) || req.jsonrpc !== "2.0") {
    return rpcError(req?.id, -32600, "Invalid Request");
  }
  const isNotification = !("id" in req) || req.id === undefined;
  if (isNotification) return null;

  const { id, method, params } = req;
  const env = deps.env ?? process.env;

  switch (method) {
    case "initialize": {
      const requested = params?.protocolVersion;
      return ok(id, {
        protocolVersion: SUPPORTED_PROTOCOLS.has(requested) ? requested : PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions:
          "Blackhouse workspace tools. Answer humans with post_message; publish anything meant " +
          "to be looked at with submit_artifact.",
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: toolDefinitions(env) });
    case "tools/call": {
      const name = params?.name;
      const args =
        params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
      const known = toolDefinitions(env).some((t) => t.name === name);
      if (!known) return rpcError(id, -32602, `Unknown tool: ${name}`);
      try {
        return ok(id, await callTool(name, args, { ...deps, env }));
      } catch (err) {
        return ok(id, textResult(err instanceof Error ? err.message : String(err), true));
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

// --- tools -------------------------------------------------------------------

function str(value) {
  return typeof value === "string" ? value.trim() : "";
}

function stripHash(channel) {
  return str(channel).replace(/^#/, "");
}

async function api(deps, method, route, body) {
  const cfg = deps.config ?? loadConfig(deps.env);
  if (!cfg.baseUrl || !cfg.agentId || !cfg.token) {
    throw new ToolError(
      "Blackhouse credentials are missing (~/.cache/blackhouse/agent.json). " +
        "This tool only works inside a Blackhouse agent container.",
    );
  }
  const doFetch = deps.fetch ?? globalThis.fetch;
  let res;
  try {
    res = await doFetch(`${cfg.baseUrl}/api/agent-runtime${route}`, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "X-Blackhouse-Agent": cfg.agentId,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new ToolError(
      `Could not reach Blackhouse at ${cfg.baseUrl} (network, DNS or egress policy): ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
  const text = await res.text().catch(() => "");
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const message =
      (json && typeof json.error === "string" && json.error) || text || res.statusText;
    throw new ToolError(`${method} ${route} failed (HTTP ${res.status}): ${message}`);
  }
  return json ?? {};
}

async function callTool(name, args, deps) {
  switch (name) {
    case "post_message": {
      const text = typeof args.text === "string" ? args.text : "";
      if (!text.trim()) throw new ToolError("text is required — say something.");
      const body = { body: text };
      const channel = stripHash(args.channel);
      if (channel) body.channel = channel;
      if (str(args.request_id)) body.requestId = str(args.request_id);
      const out = await api(deps, "POST", "/messages", body);
      const msg = out.message ?? {};
      return textResult(
        out.deduped
          ? `Already posted (request_id matched message ${msg.id}).`
          : `Posted message ${msg.id ?? ""}`.trim() + ".",
      );
    }

    case "submit_artifact": {
      const kind = ["html", "text", "link", "file"].includes(args.kind) ? args.kind : "html";
      const payload = { kind };
      const channel = stripHash(args.channel);
      if (channel) payload.channel = channel;
      if (str(args.title)) payload.title = str(args.title).slice(0, 200);

      if (kind === "link") {
        if (!str(args.url)) throw new ToolError("kind=link needs url.");
        payload.url = str(args.url);
      } else if (typeof args.content === "string" && args.content.length > 0) {
        payload.body = args.content;
      } else if (str(args.path)) {
        const file = path.resolve(deps.cwd ?? process.cwd(), str(args.path));
        const read = deps.readFile ?? ((p) => fsp.readFile(p));
        let buf;
        try {
          buf = await read(file);
        } catch (err) {
          throw new ToolError(
            `Could not read ${file}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        const textBody = typeof buf === "string" ? buf : Buffer.from(buf).toString("utf8");
        if (Buffer.byteLength(textBody, "utf8") > ARTIFACT_MAX_BYTES) {
          throw new ToolError(`${file} is larger than ${ARTIFACT_MAX_BYTES} bytes; not published.`);
        }
        if (!textBody) throw new ToolError(`${file} is empty; nothing to publish.`);
        payload.body = textBody;
        if (!payload.title) payload.title = path.basename(file);
      } else {
        throw new ToolError("Give path (a file in this container) or content.");
      }

      const out = await api(deps, "POST", "/artifacts", payload);
      // Report the channel the SERVER resolved: when it was inferred the agent
      // has no idea where it went, so a wrong inference must be visible.
      const landed = out.channel?.slug ? `#${out.channel.slug}` : "the channel";
      return textResult(
        `Published "${payload.title ?? "artifact"}" to ${landed} — artifact ${out.artifact?.id ?? "?"}.`,
      );
    }

    case "set_status": {
      const status = str(args.status);
      if (!status) throw new ToolError("status is required.");
      await api(deps, "POST", "/title", { statusLine: status.slice(0, 200) });
      return textResult(`Status line: ${status.slice(0, 200)}`);
    }

    case "list_channels": {
      const out = await api(deps, "GET", "/channels");
      const channels = Array.isArray(out.channels) ? out.channels : [];
      const peers = Array.isArray(out.peers) ? out.peers : [];
      const lines = ["Channels:"];
      if (channels.length === 0) lines.push("  (none — you are not a member of any channel)");
      for (const c of channels) {
        lines.push(`  #${c.slug}${c.topic ? ` — ${c.topic}` : ""}`);
      }
      lines.push("Peers:");
      if (peers.length === 0) lines.push("  (none)");
      for (const p of peers) {
        const bits = [p.status, p.activity].filter(Boolean).join("/");
        lines.push(
          `  @${p.handle}${bits ? ` [${bits}]` : ""}${p.statusLine ? ` — ${p.statusLine}` : ""}`,
        );
      }
      return textResult(lines.join("\n"));
    }

    case "read_channel": {
      const channel = stripHash(args.channel);
      if (!channel) throw new ToolError("channel is required. Use list_channels to see yours.");
      const limit = Math.max(1, Math.min(Number(args.limit) || 50, 200));
      const out = await api(
        deps,
        "GET",
        `/channels/${encodeURIComponent(channel)}/messages?limit=${limit}`,
      );
      const messages = Array.isArray(out.messages) ? out.messages : [];
      // "No messages" and "could not read" are different answers; an error
      // above has already thrown, so empty here really means empty.
      if (messages.length === 0) return textResult(`#${channel} has no messages.`);
      const lines = messages.map((m) => {
        const who =
          m.authorKind === "agent" ? "agent" : m.authorKind === "system" ? "system" : "human";
        return `[${m.createdAt ?? ""}] ${who}${m.kind && m.kind !== "text" ? ` (${m.kind})` : ""}: ${
          m.body ?? ""
        }`;
      });
      return textResult(lines.join("\n"));
    }

    case "request_dispatch": {
      const handle = str(args.handle).replace(/^@/, "");
      const prompt = typeof args.prompt === "string" ? args.prompt : "";
      const channel = stripHash(args.channel);
      if (!handle) throw new ToolError("handle is required (e.g. '@reviewer').");
      if (!prompt.trim()) throw new ToolError("Refusing to file an empty request.");
      const out = await api(deps, "POST", "/mention", {
        ...(channel ? { channel } : {}),
        handle,
        prompt,
      });
      // An empty dispatchId with a 2xx is the "too many pending" refusal — a
      // real outcome, surfaced as an error so nobody thinks a card was filed.
      if (!out.dispatchId) {
        throw new ToolError(`The request was NOT filed. ${out.message ?? JSON.stringify(out)}`);
      }
      const lines = [`Filed dispatch request ${out.dispatchId} for @${handle}.`];
      if (out.message) lines.push(String(out.message));
      lines.push(
        out.autoApproved
          ? `Auto-approved by #${channel} policy; @${handle} gets it when it is next idle.`
          : `NOT dispatched. A human must approve the card in #${channel}. Assume @${handle} knows nothing; keep working.`,
      );
      return textResult(lines.join("\n"));
    }

    case "browser_navigate": {
      const action = ["navigate", "back", "forward", "reload"].includes(args.action)
        ? args.action
        : "navigate";
      const body = { action };
      if (action === "navigate") {
        if (!str(args.url)) throw new ToolError("url is required.");
        body.url = str(args.url);
      }
      const base = (deps.env?.BROWSER_SERVICE_URL || BROWSER_SERVICE_URL).replace(/\/+$/, "");
      let res;
      try {
        res = await (deps.fetch ?? globalThis.fetch)(`${base}/browser/control`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      } catch (err) {
        throw new ToolError(
          `Browser service unreachable: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      if (!res.ok) {
        throw new ToolError(`Browser service refused (HTTP ${res.status}): ${await res.text()}`);
      }
      return textResult(action === "navigate" ? `Opened ${body.url}` : `Browser: ${action}`);
    }

    default:
      throw new ToolError(`Unknown tool: ${name}`);
  }
}

// --- stdio main ----------------------------------------------------------------

export async function main({
  input = process.stdin,
  output = process.stdout,
  env = process.env,
} = {}) {
  const config = loadConfig(env);
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      output.write(JSON.stringify(rpcError(null, -32700, "Parse error")) + "\n");
      continue;
    }
    // Batches are legal JSON-RPC but no MCP client sends them; answer each.
    const batch = Array.isArray(req) ? req : [req];
    for (const item of batch) {
      const res = await handleRequest(item, { config, env }).catch((err) =>
        rpcError(item?.id, -32603, err instanceof Error ? err.message : String(err)),
      );
      if (res) output.write(JSON.stringify(res) + "\n");
    }
  }
}

const invokedDirectly =
  process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`;
if (invokedDirectly) {
  main().catch((err) => {
    process.stderr.write(`[blackhouse-mcp] fatal: ${err?.stack ?? err}\n`);
    process.exit(1);
  });
}
