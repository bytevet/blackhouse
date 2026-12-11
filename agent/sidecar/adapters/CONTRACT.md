# Sidecar adapter contract

An adapter turns one CLI's private session log into Blackhouse's public event
union. It is the only file in the sidecar that is allowed to know what a
particular CLI writes to disk.

## The zero-effort option: write no adapter at all

**Emitting nothing is a supported configuration.** If `BLACKHOUSE_ADAPTER`
names a CLI with no adapter registered (Antigravity, custom), the sidecar logs
one line and does no tailing. The server's activity watcher
(`server/agents/activity.ts`) still decides busy/idle from PTY quiescence for
every CLI, drains the queue on each idle edge, and — because nothing will ever
post a `turn_end` for such a CLI — closes the running run itself on idle.

The documented losses:

- No transcript rows beyond what the agent posts itself through the Blackhouse
  MCP tools (`post_message`, `submit_artifact`).
- No tool calls and no token or cost accounting, so budget caps do not apply.
- Weaker idle detection. Quiescence alone cannot tell "finished, waiting for
  you" from "sitting on a y/n permission prompt", so a queued prompt released
  against a dialog answers the dialog. `setup.mjs` pre-answers the first-run
  dialogs it knows about for this reason.

Write an adapter when the CLI has a real structured log and the tool-level
transcript is worth the maintenance. Claude Code and Codex have one.

## Writing an adapter

Add `agent/sidecar/adapters/<name>.mjs` and register it in the `ADAPTERS` map
in `agent/sidecar/index.mjs`. Node builtins and global `fetch` only — the
sidecar is fetched over the wire at boot and never gets an `npm install`.

The default export must provide:

| Member                 | Type                                               | Purpose                                                             |
| ---------------------- | -------------------------------------------------- | ------------------------------------------------------------------- |
| `name`                 | `string`                                           | Matches the `BLACKHOUSE_ADAPTER` value.                             |
| `profile`              | `{pollIntervalMs, idleQuietMs, heartbeatMs}`       | Timing, per adapter — not global constants. Tune these empirically. |
| `roots(env)`           | `(env) => string[]`                                | Directories to scan recursively for log files.                      |
| `fileFilter(path)`     | `(path) => boolean`                                | Which files in those directories are session logs.                  |
| `mapLine(input)`       | `({line, path, offset, seq}) => {events, nextSeq}` | The whole job. See below.                                           |
| `TERMINAL_EVENT_TYPES` | `Set<string>`                                      | Event types that mean "this turn is over".                          |

`mapLine` receives one complete line — the tailer holds partial trailing lines
until their newline arrives, so you never see half a record.

### Rules `mapLine` must obey

1. **Never throw.** Return a `raw` event instead. A thrown exception stops the
   tail loop and takes the entire transcript down; a `raw` event costs one
   ugly row. The sidecar wraps your call in a `try` anyway, but that net exists
   for bugs, not for design.
2. **Unknown entry type becomes `raw` carrying the whole object.** These log
   formats are undocumented and version-coupled. When the upstream CLI adds a
   record type, the correct behaviour is to keep going and show the operator
   something they can read, not to go quiet.
3. **Never emit a full tool input.** A single `Write` call can carry an entire
   file. Send a digest — byte count, key names, the few identifying fields the
   server needs to render a row — plus a preview clamped to 2 KB
   (`TOOL_INPUT_PREVIEW_LIMIT` in `server/agents/events.ts`). The server
   truncates again on ingest; do not rely on that.
4. **Never advance a watermark you did not successfully map.** The tailer owns
   offsets and only moves them past complete lines, so this mostly means: do
   not swallow a line by returning no events for it. If you understood nothing,
   say `raw`.
5. **`sourceRef` must be deterministic.** Ingest dedups on
   `(agentId, sourceRef)` with `ON CONFLICT DO NOTHING`, and the skip covers
   side effects too — no double-counted tokens, no re-posted messages. That is
   what lets the sidecar be stupid about delivery: replay after a restart, an
   offset rewind, or a retried batch all collapse. Prefer an id the CLI itself
   stamps per record (Claude Code writes a `uuid`); fall back to
   `sha1(path + ":" + offset)` from `lib/source-ref.mjs` (Codex rollouts have
   no per-record id, so that adapter always uses it). Where one line yields several events, suffix
   the index: `<base>:0`, `<base>:1`. Max 200 characters.
6. **`seq` is an ordering hint, not an identity.** It restarts at 0 when the
   container restarts. Never key anything on it.

### The event union

`turn_start`, `assistant_text`, `tool_use`, `tool_result`, `turn_end`,
`status`, `usage`, `raw`. Defined in `server/agents/events.ts`; the payload is
`.passthrough()`, so extra fields survive rather than being dropped.

What the server does with each:

- `assistant_text` — rendered as prose in the channel. Put the text in
  `payload.text`.
- `tool_use` — rendered as a collapsed activity row of glyph, verb, target and
  meta. Put the tool name in `payload.toolName`, the _reduced_ identifying
  fields in `payload.input`, and the human-readable right column in
  `payload.meta`. The server derives glyph and verb from the tool name.
- `tool_result`, `turn_start`, `turn_end` — activity rows.
- `usage` — never rendered; drives budget accounting. The server reads
  `costUsd`, `inputTokens` and `outputTokens` (snake_case also accepted). An
  agent whose adapter emits no `usage` events has no enforceable budget cap.
- `status`, `raw` — stored for provenance, never rendered.

### Activity

The sidecar computes a hint: session log quiet for `profile.idleQuietMs`
**and** the last non-bookkeeping event's type in `TERMINAL_EVENT_TYPES` means
idle, anything else busy. It POSTs that to `/api/agent-runtime/state` on every
transition and at least every `profile.heartbeatMs`.

The server treats it as a **busy hint only**. The activity watcher is the
single writer of `agents.activity`, deciding from PTY quiescence; a fresh busy
hint can hold a quiet agent busy (a long silent tool call), but nothing the
sidecar says can make an agent idle. A busy hint stops counting after 20s
without a heartbeat or 5 minutes of PTY silence, so an adapter that misses a
turn's end cannot pin an agent busy forever.

Start in `unknown`, never `idle`.

## Testing an adapter without credentials

`tests/fixtures/mock-agent-tui.sh` is a fake TUI: it echoes injected stdin so
you can prove a prompt reached the PTY, and appends synthetic Claude-shaped
records to a session log so you can prove the adapter maps them. Paired with
`agent/dockerfiles/mock.Dockerfile` it exercises the whole slice — inject,
tail, map, post, render — with no agent API key anywhere.

Unit-test the mapping directly against fixture lines; see
`tests/unit/claude-jsonl-adapter.test.ts`.
