/**
 * Codex rollout JSONL adapter.
 *
 * Codex appends one JSON object per line to
 * `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<timestamp>-<uuid>.jsonl`
 * (`$CODEX_HOME` defaults to `~/.codex`). Each line is an envelope
 * `{timestamp, type, payload}` where `type` is one of:
 *
 *   session_meta   once per file: session id, cwd, CLI version
 *   turn_context   per turn: model, cwd, approval/sandbox policy
 *   response_item  what the model saw/said: message, reasoning, function_call,
 *                  function_call_output, custom_tool_call(_output), ...
 *   event_msg      UI events: task_started, user_message, agent_message,
 *                  token_count, task_complete, turn_aborted, ...
 *
 * Mapping (see `CONTRACT.md` for the event union):
 *
 *   event_msg task_started             -> turn_start
 *   event_msg task_complete/aborted    -> turn_end
 *   response_item message (assistant)  -> assistant_text
 *   response_item *call                -> tool_use   (shell calls render as Bash)
 *   response_item *call_output         -> tool_result
 *   event_msg token_count              -> usage      (tokens only — Codex reports no cost)
 *   everything else known              -> status
 *   anything unknown                   -> raw
 *
 * The assistant's prose is written twice — once as a `response_item` message
 * and once as an `event_msg agent_message` — so only the former becomes
 * `assistant_text`; the latter is a `status`, or every answer would post twice.
 *
 * THE FORMAT IS UNDOCUMENTED AND VERSION-COUPLED, exactly like Claude Code's,
 * and the same rules apply: never throw, unknown becomes `raw`, never ship a
 * full tool input.
 */

import { digestToolInput, preview, PREVIEW_LIMIT } from "./claude-code.mjs";
import { fallbackSourceRef, refFor } from "../lib/source-ref.mjs";

export const profile = {
  pollIntervalMs: 500,
  idleQuietMs: 1500,
  heartbeatMs: 10_000,
};

/** Only `task_complete` reliably means Codex handed control back. */
export const TERMINAL_EVENT_TYPES = new Set(["turn_end"]);

/**
 * Per-file context carried between lines: the session id (from
 * `session_meta`), the model (from `turn_context`), and the last cumulative
 * token total so a repeated `token_count` is not counted twice.
 */
const fileState = new Map();

function stateFor(path) {
  let s = fileState.get(path);
  if (!s) {
    s = { sessionId: undefined, model: undefined, lastTotal: undefined };
    fileState.set(path, s);
  }
  return s;
}

/** Test helper. */
export function resetState() {
  fileState.clear();
}

function isoOrUndefined(value) {
  if (typeof value !== "string" || !value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

function parseArgs(raw) {
  if (raw && typeof raw === "object") return raw;
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : { input: raw };
  } catch {
    // custom_tool_call (apply_patch) carries free text, not JSON.
    return { input: raw };
  }
}

/** `["bash","-lc","ls -la"]` -> `ls -la`; anything else is joined. */
function commandString(cmd) {
  if (typeof cmd === "string") return cmd;
  if (!Array.isArray(cmd)) return "";
  const parts = cmd.map(String);
  if (parts.length === 3 && /(^|\/)(ba|z)?sh$/.test(parts[0]) && /^-l?c$/.test(parts[1])) {
    return parts[2];
  }
  return parts.join(" ");
}

const SHELL_TOOLS = new Set([
  "shell",
  "container.exec",
  "exec_command",
  "local_shell",
  "unified_exec",
]);

/**
 * Reduce a Codex tool call to the server's tool-row shape. Shell calls are
 * renamed `Bash` with a string `command`, so they render as `▶ Ran ls -la`
 * exactly like Claude's; `apply_patch` becomes `Edit` on the first file the
 * patch touches.
 */
export function digestCodexCall(name, rawArgs) {
  const args = parseArgs(rawArgs);
  const tool = String(name ?? "tool");

  if (SHELL_TOOLS.has(tool)) {
    const command = commandString(args.cmd ?? args.command);
    const digest = digestToolInput("Bash", { ...args, command });
    return { ...digest, codexTool: tool };
  }

  if (tool === "apply_patch") {
    const text = typeof args.input === "string" ? args.input : String(args.patch ?? "");
    const match = /\*\*\* (?:Update|Add|Delete) File: (.+)/.exec(text);
    const files = [...text.matchAll(/\*\*\* (?:Update|Add|Delete) File: (.+)/g)].length;
    const digest = digestToolInput("Edit", match ? { file_path: match[1].trim() } : {});
    return {
      ...digest,
      inputBytes: Buffer.byteLength(text, "utf8"),
      inputPreview: preview(text, PREVIEW_LIMIT),
      meta: files > 1 ? `${files} files` : digest.meta,
      codexTool: tool,
    };
  }

  return { ...digestToolInput(tool, args), codexTool: tool };
}

/** `function_call_output.output` is a JSON string `{output, metadata}` or plain text. */
function parseOutput(raw) {
  let text = "";
  let exitCode;
  if (typeof raw === "string") {
    text = raw;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && typeof parsed.output === "string") {
        text = parsed.output;
        if (typeof parsed.metadata?.exit_code === "number") exitCode = parsed.metadata.exit_code;
      }
    } catch {
      // plain text
    }
  } else if (raw && typeof raw === "object") {
    text = typeof raw.content === "string" ? raw.content : JSON.stringify(raw);
    if (raw.success === false) exitCode = 1;
  }
  return { text, exitCode };
}

function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b) => b && typeof b === "object" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n");
}

const RAW_INLINE_LIMIT = 16 * 1024;

function rawOf(entry) {
  let serialised = "";
  try {
    serialised = JSON.stringify(entry) ?? "";
  } catch {
    serialised = String(entry);
  }
  if (serialised.length <= RAW_INLINE_LIMIT && entry && typeof entry === "object") {
    return { entry };
  }
  return { entryPreview: preview(serialised, PREVIEW_LIMIT), entryBytes: serialised.length };
}

function num(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function build(entry, state, push) {
  const type = entry.type;
  // Very old rollouts wrote bare items with no envelope.
  const p = entry.payload && typeof entry.payload === "object" ? entry.payload : entry;

  if (type === "session_meta") {
    if (typeof p.id === "string") state.sessionId = p.id.slice(0, 200);
    push("status", {
      subtype: "session_meta",
      cwd: p.cwd,
      cliVersion: p.cli_version,
      originator: p.originator,
    });
    return;
  }

  if (type === "turn_context") {
    if (typeof p.model === "string") state.model = p.model;
    push("status", {
      subtype: "turn_context",
      model: p.model,
      cwd: p.cwd,
      approvalPolicy: p.approval_policy,
      sandboxPolicy:
        typeof p.sandbox_policy === "object" ? p.sandbox_policy?.mode : p.sandbox_policy,
    });
    return;
  }

  if (type === "compacted") {
    push("status", { subtype: "compacted" });
    return;
  }

  if (type === "event_msg") {
    switch (p.type) {
      case "task_started":
        push("turn_start", { source: "codex", model: state.model });
        return;
      case "task_complete":
        push("turn_end", {
          stopReason: "task_complete",
          model: state.model,
          lastAgentMessage:
            typeof p.last_agent_message === "string"
              ? preview(p.last_agent_message, 512)
              : undefined,
        });
        return;
      case "turn_aborted":
        push("turn_end", { stopReason: "aborted", reason: p.reason, model: state.model });
        return;
      case "user_message":
        push("status", {
          subtype: "user_message",
          text: preview(typeof p.message === "string" ? p.message : "", PREVIEW_LIMIT),
        });
        return;
      case "agent_message":
        push("status", { subtype: "agent_message" });
        return;
      case "agent_reasoning":
      case "agent_reasoning_raw_content":
        push("status", { subtype: "thinking", model: state.model });
        return;
      case "token_count": {
        const info = p.info;
        const last = info?.last_token_usage;
        const totalNow = info?.total_token_usage?.total_tokens;
        // Codex re-emits an unchanged total (e.g. on rate-limit updates);
        // counting it again would double-bill the run.
        if (!last || (totalNow !== undefined && totalNow === state.lastTotal)) {
          push("status", { subtype: "token_count", rateLimits: p.rate_limits ? true : undefined });
          return;
        }
        state.lastTotal = totalNow;
        push("usage", {
          model: state.model,
          inputTokens: num(last.input_tokens),
          outputTokens: num(last.output_tokens),
          cacheReadTokens: num(last.cached_input_tokens),
          reasoningTokens: num(last.reasoning_output_tokens),
        });
        return;
      }
      case "exec_command_begin":
      case "exec_command_end":
      case "patch_apply_begin":
      case "patch_apply_end":
      case "mcp_tool_call_begin":
      case "mcp_tool_call_end":
      case "web_search_begin":
      case "web_search_end":
      case "background_event":
      case "error":
      case "stream_error":
        // The tool rows come from response_item; these are the UI's view of
        // the same calls and would duplicate them.
        push("status", {
          subtype: p.type,
          message: typeof p.message === "string" ? preview(p.message, 512) : undefined,
        });
        return;
      default:
        push("raw", { entryType: `event_msg:${p.type ?? "unknown"}`, ...rawOf(entry) });
        return;
    }
  }

  if (type === "response_item" || !entry.payload) {
    switch (p.type) {
      case "message": {
        if (p.role === "assistant") {
          const text = contentText(p.content);
          if (text.trim()) push("assistant_text", { text, model: state.model });
          return;
        }
        // user/developer/system items are the injected prompt plus the
        // environment context and AGENTS.md — bookkeeping, not conversation.
        push("status", { subtype: "context", role: p.role });
        return;
      }
      case "reasoning":
        push("status", { subtype: "thinking", model: state.model });
        return;
      case "function_call":
      case "custom_tool_call":
        push("tool_use", {
          toolUseId: typeof p.call_id === "string" ? p.call_id : undefined,
          ...digestCodexCall(p.name, p.type === "custom_tool_call" ? p.input : p.arguments),
        });
        return;
      case "local_shell_call":
        push("tool_use", {
          toolUseId: typeof p.call_id === "string" ? p.call_id : undefined,
          ...digestCodexCall("local_shell", { command: p.action?.command }),
        });
        return;
      case "web_search_call":
        push("tool_use", {
          ...digestToolInput("WebSearch", { query: p.action?.query ?? "" }),
          codexTool: "web_search",
        });
        return;
      case "function_call_output":
      case "custom_tool_call_output":
      case "local_shell_call_output": {
        const { text, exitCode } = parseOutput(p.output);
        push("tool_result", {
          toolUseId: typeof p.call_id === "string" ? p.call_id : undefined,
          isError: exitCode !== undefined && exitCode !== 0,
          exitCode,
          resultBytes: Buffer.byteLength(text, "utf8"),
          lines: text ? text.split("\n").length : 0,
          preview: preview(text, PREVIEW_LIMIT),
        });
        return;
      }
      default:
        push("raw", { entryType: `response_item:${p.type ?? "unknown"}`, ...rawOf(entry) });
        return;
    }
  }

  push("raw", { entryType: typeof type === "string" ? type : "unknown", ...rawOf(entry) });
}

/**
 * Map one parsed envelope. Rollout lines carry no per-record id, so identity is
 * always `sha1(path:offset)` from the shared helper.
 */
export function mapEntry(entry, ctx) {
  const seqStart = Number.isFinite(ctx?.seq) ? ctx.seq : 0;
  const path = ctx?.path ?? "";
  const base = fallbackSourceRef(path, ctx?.offset ?? 0);
  const state = stateFor(path);
  const occurredAt = isoOrUndefined(entry?.timestamp);

  const events = [];
  const push = (type, payload) => {
    const event = {
      sourceRef: refFor(base, events.length),
      seq: seqStart + events.length,
      type,
      payload: payload ?? {},
    };
    if (occurredAt) event.occurredAt = occurredAt;
    if (state.sessionId) event.externalRunId = state.sessionId;
    events.push(event);
  };

  try {
    build(entry, state, push);
  } catch {
    events.length = 0;
    push("raw", {
      entryType: typeof entry?.type === "string" ? entry.type : "unknown",
      ...rawOf(entry),
    });
  }
  if (events.length === 0) {
    push("raw", {
      entryType: typeof entry?.type === "string" ? entry.type : "unknown",
      ...rawOf(entry),
    });
  }
  return { events, nextSeq: seqStart + events.length };
}

export function mapLine({ line, path, offset, seq }) {
  const text = typeof line === "string" ? line.trim() : "";
  if (!text) return { events: [], nextSeq: seq };

  let entry;
  try {
    entry = JSON.parse(text);
  } catch {
    entry = undefined;
  }
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return {
      events: [
        {
          sourceRef: refFor(fallbackSourceRef(path, offset), 0),
          seq,
          type: "raw",
          payload: { parseError: true, linePreview: preview(text, PREVIEW_LIMIT) },
        },
      ],
      nextSeq: seq + 1,
    };
  }
  return mapEntry(entry, { path, offset, seq });
}

export function roots(env = process.env) {
  const codexHome = env.CODEX_HOME || `${env.HOME || "/home/workspace"}/.codex`;
  return [`${codexHome}/sessions`];
}

export function fileFilter(filePath) {
  const name = filePath.slice(filePath.lastIndexOf("/") + 1);
  return name.startsWith("rollout-") && name.endsWith(".jsonl");
}

export default {
  name: "codex",
  profile,
  roots,
  fileFilter,
  mapLine,
  mapEntry,
  TERMINAL_EVENT_TYPES,
};
