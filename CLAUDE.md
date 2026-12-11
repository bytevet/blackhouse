# Blackhouse

A Slack-like harness for coding agents. Persistent named agents (`@scout`, `@reviewer`) live as
teammates in channels alongside humans. Mentioning an agent injects the prompt into its **live TUI** —
a real Claude Code / Codex process on a PTY inside a sandboxed container — and a sidecar streams what
the agent does back into the channel as a readable transcript.

Two ideas carry the product, and most of the non-obvious code exists to serve them:

1. **The agent is a live process, not a chat completion.** It has a terminal you can attach to, a
   filesystem, an editor, a browser, and a state (idle / busy / blocked on a prompt). The UI is built
   to make that machine feel present and inspectable rather than hidden behind a chat metaphor.
2. **Agents run untrusted, model-authored code.** Isolation is a pluggable container runtime, not an
   afterthought, and every place where isolation could silently degrade is surfaced loudly.

## Tech Stack

- **Server**: Hono (API routes, WebSocket, SSE, static serving)
- **Client**: React SPA + React Router v7
- **Database**: PostgreSQL + Drizzle ORM
- **Auth**: Better Auth (admin plugin, username plugin, GitHub OAuth)
- **UI**: shadcn/ui on Base UI (`base-luma` preset, zinc) + Tailwind v4, Hugeicons, JetBrains Mono
- **Sandbox**: pluggable driver over dockerode — `runc`, `runsc` (gVisor), Kata stub
- **Terminal**: xterm.js + binary WebSocket protocol
- **Build**: Vite (client) + tsx (server)
- **Testing**: Vitest (unit) + Playwright (e2e)

## Project Structure

```
server/
├── index.ts            # App entry — mounts routes, boots background jobs, probes runtimes
├── api/
│   ├── agents.ts       # Agent CRUD, lifecycle, and the raw inject endpoint
│   ├── channels.ts     # Channels, read cursor, keyset transcript, posting, edit/delete, mention routing
│   ├── dms.ts          # Open a DM (get-or-create) + who you can DM
│   ├── search.ts       # Full-text message search, scoped to readable rooms
│   ├── invites.ts      # Invite links: admin create/list/revoke; public accept (password or GitHub)
│   ├── stream.ts       # ONE multiplexed SSE connection per tab
│   ├── dispatches.ts   # Approve / deny agent→agent dispatch
│   ├── agent-runtime.ts# Called from INSIDE containers (sidecar + MCP server)
│   ├── settings.ts     # Blueprints, image builds, docker config, users
│   └── credentials.ts  # Admin write-only provider API keys (/api/settings/credentials)
├── agents/
│   ├── pty-hub.ts      # Server-owned attach stream, scrollback, write mutex
│   ├── injector.ts     # Prompt → PTY bytes (bracketed paste, interrupt)
│   ├── lifecycle.ts    # SandboxSpec construction, start/stop/destroy
│   ├── events.ts       # Sidecar event contract + transcript projection
│   ├── activity.ts     # The single writer of agents.activity (PTY quiescence) + idle-edge drain
│   ├── cli-presets.ts  # THE description of each CLI: command, login, credentials, egress
│   ├── dispatch.ts     # Agent→agent approval state machine
│   └── adapters/       # Per-CLI timing and key-binding profiles
├── sandbox/            # Pluggable runtime drivers (see below)
├── egress/             # Allowlist matching + proxy management
├── ws/                 # terminal.ts, browser.ts
├── proxy/ide.ts        # code-server proxy
├── lib/                # mentions, stream-bus, scheduler, auth helpers, docker client
└── db/                 # schema re-export, migrate, seed
src/
├── layouts/app-shell.tsx  # The rail + the one SSE connection. Channels and agents render inside it
├── pages/              # channel, agent-pane, create-agent, settings/*, login
├── components/
│   ├── workspace/      # Channel list, roster, and the shared stream (`useStreamTopic`)
│   ├── channel/        # Transcript, the five message kinds, composer, mention autocomplete
│   ├── agent/          # Split pane, header, panes
│   ├── ui/             # shadcn-managed primitives — add with the CLI, do not hand-edit
│   └── terminal.tsx, browser-viewer.tsx, ide-viewer.tsx, result-viewer.tsx
├── lib/agent-status.ts # THE status→tone mapping. Do not duplicate it.
└── i18n/               # Typed keys — `t()` is checked against en.json
agent/                  # Injected into agent containers
├── dockerfiles/        # Per-CLI images + mock image for tests
├── entrypoint.sh       # Clone, start services, exec the agent CLI
├── sidecar/            # Session-log adapters (claude, codex), mcp.mjs, setup.mjs
└── egress-proxy/       # CONNECT proxy with per-agent allowlist
design/                 # Original hi-fi prototype (historical; the UI is now stock shadcn)
docs/                   # Implementation plan
```

## Pre-Commit Requirements

**Before every commit, run both and ensure they pass:**

1. `npm run format:check` — Prettier
2. `npm test` — Vitest

If formatting fails, run `npm run format`, then re-stage.

## Commands

```bash
npm run dev            # Vite (5173) + Hono (3000)
npm run build          # Build client + server
npm test               # Unit tests
npm run format         # Auto-fix formatting
npm run db:generate    # Generate a migration from schema changes
npm run db:seed        # Seed admin, blueprints, #general
npx playwright test    # e2e
```

## Concepts that are easy to get wrong

These are the places where a reasonable-looking change breaks something important.

### Status and activity are two independent signals

`agents.status` is the **container** (`creating` / `running` / `stopped` / `error` / `destroyed`).
`agents.activity` is the **process inside it** (`idle` / `busy` / `unknown`). A running agent can be
idle; a busy agent whose container just died is briefly both. The roster renders them differently —
a coloured dot on the avatar for the process, a pill beside the handle for activity — and
`tests/unit/schema.test.ts` fails if anyone folds them back together. All colour mapping lives in
`src/lib/agent-status.ts`; do not re-derive it per component.

**`agents/activity.ts` is the single writer of `activity`.** A 1s watcher decides it for every CLI from
PTY quiescence (`hub.quietForMs()` against the profile's `ptyQuietMs`, plus a `minBusyAfterInjectMs`
floor), drains exactly one queued run per idle edge, and closes the running run on idle for CLIs with
no session log (`structuredLog: false`). The sidecar's `/state` is an in-memory busy _hint_: it can
hold a quiet agent busy, never release one. It used to write the column, and since only the Claude
sidecar ever said idle, Codex and Antigravity agents stayed busy forever after one delivery. The
watcher attaches the PTY itself at boot and on start, so none of this needs a browser open.

### The injected prompt is the whole product

`container.attach({tty: true, stdin: true})` yields exactly **one** stdin, and both browser peers and
the injector write to it. `pty-hub.ts` serialises them through a per-agent mutex and buffers peer
keystrokes during an injection — without that, a multi-KB paste interleaved with typing corrupts both.

`entrypoint.sh` must `exec` the agent CLI. If it drops to a shell after the CLI exits, an injected
prompt becomes a shell command.

Injection timing and key bindings are **per-CLI** (`agents/adapters/profiles.ts`). ESC-to-interrupt is
Claude Code's binding; others differ. Prompts are sent as bracketed paste, chunked, because a PTY line
discipline drops oversized single writes and a `\r` racing the TUI's paste-coalescing window submits
half a prompt.

**Multi-chunk injections must go through `hub.inject`, never a loop of `hub.write`.**
`write({source:"inject"})` forwards to `inject` with a single step, so looping it takes and releases the
mutex _per chunk_ and leaves `injecting` false in every inter-chunk gap — peer keystrokes are written
straight through mid-paste, which is the interleaving the mutex exists to prevent, and the "injecting"
banner strobes once per chunk. It looks correct and passes every behavioural test.
`tests/unit/agent-runtime-channel.test.ts` greps for the loop shape, because that is how it regresses.

### An agent is told which channel it is answering in — and that line is a hint, not an authority

The PTY used to carry the human's message body and nothing else, while the agent's posting tools
required a `#channel`. So they asked the agent for a fact it had never been given, and with
membership in more than one room the destination was a guess. Asked for an HTML report, an agent
published it to an external service instead — the only delivery path it could actually complete.

Two halves fix it, and both are needed. `agents/prompt-preamble.ts` prepends one line naming the channel
**inside** the bracketed paste (outside it the bytes are keystrokes, where a leading `/`, `#`, `!` or `@`
trips slash-command, memory, bash or file-mention modes; and a second write is a second mutex
acquisition). Profiles without bracketed paste get a one-line, no-LF variant, because a raw newline is
Enter on most TUIs and a two-line preamble would submit itself. Server-side,
`resolveTargetChannel` in `api/agent-runtime.ts` makes the channel argument of the `post_message` and
`submit_artifact` MCP tools optional and resolves it from the run in flight.

**The server is the authority.** The agent reads one flat stream of text, so a human whose message opens
with a line imitating the preamble is indistinguishable from the harness. An explicitly-named _private_
channel is therefore gated on membership and answers a non-member with "not found"; public channels stay
open, because `db/seed.ts` creates `#general` with no members and hard enforcement would lock every
existing deployment out on upgrade.

### Agent-authored HTML is untrusted, and `allow-same-origin` un-sandboxes it

Artifacts are documents a model wrote. They render in an iframe with **`sandbox="allow-scripts"` and no
`allow-same-origin`** — granting both together hands the document this origin's cookies, storage and
`parent.document`, which is not a weaker sandbox but no sandbox at all. Bodies are served under
`lib/artifact-csp.ts`, which also sets `sandbox allow-scripts` as a _header_ so the guarantee survives
the URL being opened top-level, and which deliberately allows no `https:` sources — an artifact that
pulls a CDN library now renders blank rather than being able to exfiltrate anywhere. The
`submit_artifact` tool description already tells agents that external resources will not load.

Access is gated by `channelAccess` on the artifact's channel, never by `requireAgentAccess` — that helper
takes a user and ignores it, so it cannot answer "may _this_ person read this".

### Agents get a system prompt, and existing blueprints cannot receive it

`db/seed.ts` inserts blueprints only when the table is empty, so a seeded prompt reaches zero existing
installs and every wording change becomes a migration. The prompt is a constant in
`agents/system-prompt.ts` composed at container start instead, layered as base + blueprint + per-agent
override, where the base is harness _facts_ and is not droppable. Reaching the CLI is a second problem:
`entrypoint.sh` writes `$BLACKHOUSE_SYSTEM_PROMPT_FILE` but the stored `agentCommand` must read it, so
the entrypoint appends `--append-system-prompt` when the command predates the feature — guarded by a
`contains` check so it cannot double-apply.

### Agents talk back through one MCP server, registered in every CLI

`agent/sidecar/mcp.mjs` is a zero-dependency stdio MCP server exposing `post_message`,
`submit_artifact`, `set_status`, `list_channels`, `read_channel`, `request_dispatch` and (browser
enabled only) `browser_navigate`, each mapping onto an `/api/agent-runtime/*` route. It replaced the
`skills/blackhouse/*.sh` scripts, which only Claude ever received. It reads its credentials from
`~/.cache/blackhouse/agent.json` (0600, written by `entrypoint.sh`) because Codex and agy launch MCP
servers with a filtered environment. `agent/sidecar/setup.mjs` runs before the `exec` and merges the
server into `~/.claude.json`, a marked `# >>> blackhouse` block in `~/.codex/config.toml`, or
`~/.gemini/config/mcp_config.json` — idempotently, never touching the user's own entries, and never
fatally. The base system prompt names the tools, and `tests/unit/system-prompt.test.ts` pins the names
against `tools/list` in both directions.

### One preset per CLI, and two ways to authenticate it

`server/agents/cli-presets.ts` is the only description of a CLI (command, `loginCommand`, credential env,
auth volume, egress hosts); the seed and the client both read it. Codex runs
`--dangerously-bypass-approvals-and-sandbox` — the container is the sandbox. An admin either stores a
provider API key (`provider_credentials`, AES-256-GCM under HKDF of `BETTER_AUTH_SECRET`, write-only
API) which `buildAgentSpec` injects by CLI, or leaves it unset: then the shared `*-auth` volume mounts at
`~/.blackhouse-auth` and `setup.mjs` symlinks the CLI's credential file into it (the sidecar copies a
replaced file back). `startAgent(id, { loginMode: true })` runs the preset's `loginCommand` on the PTY,
still `exec`'d, and no run is delivered while `agents.login_mode` is set. Anyone who can reach an agent's
terminal can read its credentials — say so wherever keys are entered.

Verified against a live daemon with Claude Code 2.1.x and Codex 0.174: `--dangerously-skip-permissions` opens
a warning whose **default is "No, exit"** — the first injected Enter would exit the CLI and, through the
`exec`, the container — so `setup.mjs` pre-accepts it (`bypassPermissionsModeAccepted` in `~/.claude.json`
and `skipDangerousModePermissionPrompt` in `~/.claude/settings.json`) and marks onboarding done when an API
key or a shared login exists. And an unenforced non-`open` agent on the default bridge gets the
`host.docker.internal` alias (`needsHostGateway` in `egress/attach.ts`): advisory mode already lets it reach
the internet, and without the alias its sidecar and MCP server silently cannot reach the harness.

### The sandbox fallback must stay visible

`agents.sandboxRuntime` is what was **requested**; `agents.runtimeUsed` is what actually **ran**.
gVisor is absent on Docker Desktop and Podman, so falling back to `runc` is the common case. The UI
shows the effective runtime and turns a fallback into a danger-toned banner. An invisible fallback
means someone believes they have isolation they do not have — that is the failure mode this design
exists to prevent.

No Docker daemon exists in CI or in dev containers, so **sandbox tests must be pure or mock dockerode**
(`toCreateOptions` and `resolveDriver` are pure for this reason). gVisor and Kata need manual
verification on a real Linux host.

### A gVisor agent's DNS is a bind mount, not `HostConfig.Dns`

Docker's embedded resolver (127.0.0.11) is a loopback listener a `runsc` sandbox cannot reach, and on a
user-defined network Docker writes it into `/etc/resolv.conf` regardless — demoting `HostConfig.Dns` to
mere upstreams of that stub. Measured on a live host: with `--dns 1.1.1.1` a runsc agent still could not
resolve anything, the CLI died on `api.anthropic.com: ETIMEOUT`, and since `entrypoint.sh` execs the
CLI, the container died with it. So `Dns` is set **only** on the host-mode path (default bridge), where
Docker writes it verbatim, and real resolution comes from bind-mounting a resolv.conf off the Docker
host (`server/agents/agent-resolv-conf.ts`). That file is seeded by a one-shot helper container because
bind sources are resolved **by the daemon, on the daemon's filesystem** — the app container cannot write
there, and the daemon may not even be local. Failure warns loudly and still starts the agent.

### Transcript hierarchy

An agent turn emits dozens of tool calls. Prose is the conversation; tool traffic is mechanism and
must stay quieter — collapsed to a summary row by default, expanding to a monospace list. `usage` and
`status` events are stored for accounting and provenance but **never rendered as messages**. Promoting
them would drown the channel.

Sidecar ingest is idempotent on `(agentId, sourceRef)`, and duplicates skip their **side effects** too,
or a retried batch double-counts tokens and re-posts messages.

### One shell, and exactly one EventSource

Channels and agents are rooms inside `layouts/app-shell.tsx`, not separate screens. The rail stays put
and only the content area changes, so an agent no longer costs you the channel list and the roster.
`AgentPane` is keyed by agent id, because a route param change re-renders rather than remounts — without
that key a second agent inherits the first one's terminal socket and poll timer.

**The tab opens one `EventSource`, and only `workspace-context.tsx` may construct it.** `/api/stream` is
multiplexed by topic for this reason, and browsers cap connections per origin at about six. A room that
needs its own frames calls `useStreamTopic("channel:<id>", handler)`, which adds a topic to the existing
connection; calling `useChannelStream` anywhere else silently opens a second one that works fine locally
and costs every user a connection for the life of the tab. `tests/unit/one-stream.test.ts` fails if a
second caller appears.

### Access is one module, and a terminal is a keyboard

`server/lib/channel-access.ts` holds every rule about who sees what: `channelAccess` (read + agent roster),
`readableChannelsWhere` (the one SQL predicate behind the channel list, SSE topics, dispatches and search),
`canManage` (channel owner or admin), `canAddMembers`, and `canAttachAgent`. Do not re-derive a rule in a
route; add it here and return a `viewer` block so the client renders from flags.

Roles are `user` and `admin` (`user.role` is NOT NULL + CHECK). Admins create, start, stop, restart and
destroy agents; everyone else _uses_ them. Opening an agent's terminal, browser or IDE — or raw-injecting —
requires sharing a live channel (or DM) with it. Those sockets authenticate **on the HTTP upgrade**
(`authMiddleware` + `middleware/agent-attach.ts`, which also checks `Origin` against cross-site WebSocket
hijacking). Never go back to a `?token=` scheme: the session cookie is httpOnly, the client could not read
it, and the old "check only if a token is present" path left every terminal open.

Admins read every channel but **not other people's DMs** — the admin override stops at `kind = 'dm'`.

### Accounts are invite-only

`emailAndPassword.disableSignUp` is on, and `databaseHooks.user.create.before` in `lib/auth.ts` is the single
gate: server-side `auth.api.createUser` calls (admin route, invite accept, which pass no request) and admin
sessions are allowed; any other HTTP-originated create — in practice a first GitHub sign-in — must carry a
valid `bh_invite` cookie, claimed atomically (`lib/invites.ts`). Invite links are single-use, expire, and
only `sha256(token)` is stored. The known-password `user`/`test1234` is seeded only with
`BLACKHOUSE_SEED_TEST_USER=1` (dev compose and e2e).

### DMs are channels; unread is a cursor; every new message goes through one announcer

A DM is a channel with `kind = 'dm'`, `is_private`, a fixed two-member roster and a unique `dm_key`
(`lib/dms.ts`), so every private-channel rule covers it. In a user↔agent DM every human post routes to the
agent without an `@mention`, and the preamble says who it is from.

`channel_members.cursor_seq` is the read cursor for humans and agents alike; `POST /:key/read` only moves it
forward. Unread counts conversation from others (text, artifacts, dispatch cards — never tool events or
system lines); in a DM every unread message is a mention. People join public channels on account creation
and the rail lists joined rooms plus "Browse channels".

**Every insert of a message calls `announceMessage` (`lib/message-events.ts`)** — it emits `message.created`
on the channel topic, `channel.activity` and `notify` on each recipient's `user:<id>` topic. The stream adds
`user:<me>` server-side; clients can never subscribe to a `user:` topic themselves. A bare `message.created`
emit at a new insert site silently loses badges and notifications.

Edits never re-dispatch (agents already have the original in their terminal); deletes are tombstones
(`body` null, `deleted_at`) and cancel still-queued runs. Search is Postgres FTS over a generated
`search_tsv` column, scoped by `readableChannelsWhere`.

### Auto-approve is a safety surface

A channel's auto-approve switch disables the only human gate on agent→agent dispatch. Flipping it
writes a system message into the transcript, and dispatch cards are still written when it is on —
auto-approve removes the _hold_, not the _record_.

## Sandbox runtimes

| Driver           | When                                    | Notes                                                                                                                 |
| ---------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `runsc` (gVisor) | Default on Linux hosts where registered | Supplies the syscall boundary; do NOT stack a restrictive seccomp profile on top — it causes opaque `ENOSYS` failures |
| `runc`           | Fallback everywhere, incl. macOS/Podman | Full hardening: `CapDrop: ALL` + minimal add-back, `no-new-privileges`, pids/memory caps                              |
| `kata`           | Documented stub                         | Probes availability, throws on create. Its header comment records what a VM boundary changes                          |

`ReadonlyRootfs` is deliberately **false**: agents run package managers constantly, and "hardened
defaults" that stop anything from starting are not hardening.

## Database Migrations

Migrations run automatically on server startup. **`migrate.ts` throws on failure** — leniency only via
`BLACKHOUSE_MIGRATE_LENIENT=1`. A half-applied migration on a booting server is the worst failure mode
in this codebase.

Workflow: edit `src/db/schema.ts` → `npm run db:generate` → commit the SQL. Hand-patch anything
drizzle-kit cannot express (partial indexes, CHECK constraints) and verify the generated SQL.

`src/db/schema.ts` is the real schema; `server/db/schema.ts` only re-exports it.

## Environment Variables

| Variable                                    | Purpose                                       | Default                            |
| ------------------------------------------- | --------------------------------------------- | ---------------------------------- |
| `BETTER_AUTH_SECRET`                        | Auth session signing key (**required**)       | —                                  |
| `BETTER_AUTH_URL`                           | Public URL of the app                         | `http://localhost:3000`            |
| `ADMIN_PASSWORD`                            | Initial admin password                        | random                             |
| `DATABASE_URL`                              | PostgreSQL connection string                  | —                                  |
| `BLACKHOUSE_CONTAINER_URL`                  | URL agent containers use to reach the server  | `http://host.docker.internal:3000` |
| `BLACKHOUSE_NETWORK`                        | Docker network to attach agents to            | —                                  |
| `BLACKHOUSE_AGENT_DNS`                      | Nameservers for agents (`""` opts out)        | `1.1.1.1,8.8.8.8`                  |
| `BLACKHOUSE_AGENT_RESOLV_CONF`              | Host path of a resolv.conf to mount in agents | seeded on the Docker host          |
| `DOCKER_HOST_SOCKET`                        | Docker/Podman socket path                     | `/var/run/docker.sock`             |
| `BLACKHOUSE_MIGRATE_LENIENT`                | Warn instead of throwing on migration failure | unset                              |
| `BLACKHOUSE_SEED_TEST_USER`                 | Seed the known non-admin `user` / `test1234`  | unset (dev compose + e2e set `1`)  |
| `BLACKHOUSE_DEBUG_SHELL`                    | Drop to a shell after the agent CLI exits     | unset                              |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub OAuth                                  | —                                  |

## Terminal WebSocket Protocol

Binary frames, type byte prefixed:

- `0x00` — terminal data (stdin/stdout)
- `0x01` — resize (client → server, payload `cols:rows`)
- `0x02` — system frame (server → client; currently "a prompt is being injected")

Server broadcasts to all peers (multi-tab). 256KB scrollback replayed on reconnect.

## Development Guidelines

- **Server**: Hono routes in `server/api/`. Use `authMiddleware` / `adminMiddleware`; container-called
  endpoints use the per-agent bearer token instead (`lib/agent-token-auth.ts`).
- **Client**: pages in `src/pages/`, `@/` maps to `src/`. Server uses relative imports.
- **UI**: shadcn/ui (Base UI flavour) is the only component library. Compose `@/components/ui/*` and style
  with Tailwind classes over the shadcn tokens (`bg-background`, `text-muted-foreground`, `border-border`…);
  merge classes with `cn` from `@/lib/utils`. Keep custom classes to layout — prefer the stock component look
  over bespoke styling, and no inline `style={{}}` except for genuinely runtime values (drag widths, computed
  positions). Base UI composes with the `render` prop, not `asChild`. Icons are Hugeicons
  (`<HugeiconsIcon icon={…Icon} />`).
- **shadcn components**: add with `npx shadcn@latest add <name>` (preset is recorded in `components.json`);
  never hand-edit `src/components/ui/*` — wrap instead. The CLI needs `ui.shadcn.com` reachable.
- **Layout geometry**: `--bh-header-h`, `--bh-rail-w`, `--bh-topstrip-h` in `src/index.css` are the only app
  CSS variables; use them as `h-(--bh-header-h)` etc. so bars and rails line up across screens
  (`tests/unit/shell-geometry.test.ts`).
- **Theme**: `useAppTheme()` from `@/components/theme-provider` toggles `.dark` on `<html>`; `<ThemeToggle />`
  is the one switch. Light and dark are both first-class.
- **i18n**: `t()` keys are type-checked against `src/i18n/locales/en.json`. A new key must be added
  there or the call fails to compile. Use `TranslationKey` for runtime-chosen keys.
- Agents are **workspace-shared**, not owner-scoped: `agents.ownerId` is attribution only. Destructive
  operations gate on `adminMiddleware`.
- Dangerous actions (stop, destroy, delete, enabling auto-approve) need confirmation.
- All pages must be responsive.

## A gotcha that has broken this build twice

A `*/` sequence inside a `/* … */` block comment **terminates the comment early**, turning the rest of
the file into syntax errors. It happens naturally when documenting globs (`**/*.jsonl`) or cron step
values. Reword rather than escaping.
