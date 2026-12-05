/**
 * The one description of each supported agent CLI.
 *
 * There used to be two: `src/lib/agent-presets.ts` for the blueprint form and
 * the literal rows in `server/db/seed.ts`. They had already drifted — the seed
 * mounted state at `/home/workspace` while the client preset said
 * `~/.claude`, and Codex ran with `--sandbox workspace-write`, which blocked
 * the harness's own calls. Everything that needs a fact about a CLI reads it
 * from here: the seed, the client (via `@server/agents/cli-presets`), the
 * spec builder's credential injection, and migration 0005, whose `WHERE`
 * clauses pin the OLD values recorded in `LEGACY_SEEDED_COMMANDS`.
 *
 * PURE. No imports from the database or Node built-ins, because the client
 * bundle imports this file.
 */

export type PresetId = "claude-code" | "antigravity" | "codex" | "custom";

/** CLIs that have a provider credential an admin can set. */
export type CredentialCli = "claude-code" | "codex" | "antigravity";

export const CREDENTIAL_CLIS: readonly CredentialCli[] = ["claude-code", "codex", "antigravity"];

/** Where a shared login volume is mounted in login credential mode. */
export const AUTH_MOUNT_PATH = "/home/workspace/.blackhouse-auth";

export interface AgentPreset {
  id: PresetId;
  displayName: string;
  description: string;
  /**
   * The process the entrypoint execs. It must be the CLI itself, never a
   * shell: container-exit has to mean agent-exit, and an injected prompt
   * landing on a `bash` prompt would be run as a shell command.
   */
  agentCommand: string;
  /**
   * Run instead of `agentCommand` when an admin starts the agent in login
   * mode (`BLACKHOUSE_LOGIN_MODE=1`). Still exec'd — the terminal is how the
   * admin completes the flow. Empty when the CLI has no separate login step.
   */
  loginCommand: string;
  /**
   * Where the agent's OWN state volume is mounted. The whole home directory,
   * so `~/.claude.json`, `~/.codex/config.toml` and `~/.gemini` all persist
   * per agent. Never shared — the sidecar tails session logs under it.
   */
  stateMountPath: string;
  /** Env var the provider API key is injected as, in API-key mode. */
  credentialEnv: string | null;
  /**
   * Shared named volume holding a one-time CLI login, mounted at
   * {@link AUTH_MOUNT_PATH} in login mode. `setup.mjs` symlinks the CLI's
   * credential file into it.
   */
  authVolume: string | null;
  /** The CLI's credential file, relative to `$HOME`. Mirrors `setup.mjs`. */
  credentialFile: string | null;
  /** Hosts the CLI needs to reach its provider. Seeded into the allowlist. */
  egressHosts: string[];
  /**
   * Extra mounts beyond the per-agent workspace and state volumes. Empty for
   * every preset now: the auth volume is mounted by the spec builder, by
   * credential mode, rather than listed on the blueprint.
   */
  volumeMounts: { name: string; mountPath: string }[];
  dockerfilePath: string;
}

export const AGENT_PRESETS: Record<PresetId, AgentPreset> = {
  "claude-code": {
    id: "claude-code",
    displayName: "Claude Code",
    description: "Anthropic's CLI. Structured transcript from its session JSONL.",
    // `--append-system-prompt` carries the Blackhouse harness prompt (see
    // `server/agents/system-prompt.ts`). Spelled out so it stays visible — and
    // editable — in the blueprint form. `agent/entrypoint.sh` appends the same
    // flag only when AGENT_COMMAND does not already mention
    // BLACKHOUSE_SYSTEM_PROMPT_FILE, so the two cannot double-apply.
    agentCommand:
      'claude --dangerously-skip-permissions --append-system-prompt "$(cat "$BLACKHOUSE_SYSTEM_PROMPT_FILE")"',
    // `claude` with no prompt opens the TUI, whose first run walks through
    // `/login`. There is no separate non-interactive login subcommand.
    loginCommand: "claude",
    stateMountPath: "/home/workspace",
    credentialEnv: "ANTHROPIC_API_KEY",
    authVolume: "claude-auth",
    credentialFile: ".claude/.credentials.json",
    egressHosts: ["api.anthropic.com", "console.anthropic.com", "statsig.anthropic.com"],
    volumeMounts: [],
    dockerfilePath: "agent/dockerfiles/claude-code.Dockerfile",
  },
  codex: {
    id: "codex",
    displayName: "Codex",
    description: "OpenAI's CLI. Structured transcript from its rollout JSONL.",
    // The container is the sandbox. `--sandbox workspace-write` blocked the
    // harness's own MCP calls and network, and approvals would park the TUI on
    // a prompt nobody is watching. `tests/unit/cli-parity.test.ts` pins this.
    agentCommand: "codex --dangerously-bypass-approvals-and-sandbox",
    loginCommand: "codex login --device-auth",
    stateMountPath: "/home/workspace",
    credentialEnv: "OPENAI_API_KEY",
    authVolume: "codex-auth",
    credentialFile: ".codex/auth.json",
    egressHosts: ["api.openai.com", "auth.openai.com", "chatgpt.com"],
    volumeMounts: [],
    dockerfilePath: "agent/dockerfiles/codex.Dockerfile",
  },
  antigravity: {
    id: "antigravity",
    displayName: "Antigravity",
    description: "Google's CLI. Idle detection from terminal quiescence; no tool rows.",
    // No system-prompt flag exists on `agy`; the entrypoint delivers the
    // harness prompt as `~/.gemini/GEMINI.md` instead.
    agentCommand: "agy --dangerously-skip-permissions",
    loginCommand: "agy",
    stateMountPath: "/home/workspace",
    credentialEnv: "GEMINI_API_KEY",
    authVolume: "antigravity-auth",
    credentialFile: ".gemini/oauth_creds.json",
    egressHosts: [
      "generativelanguage.googleapis.com",
      "cloudcode-pa.googleapis.com",
      "oauth2.googleapis.com",
      "accounts.google.com",
    ],
    volumeMounts: [],
    dockerfilePath: "agent/dockerfiles/antigravity.Dockerfile",
  },
  custom: {
    id: "custom",
    displayName: "Custom",
    description: "Bring your own CLI. Idle detection from terminal quiescence.",
    agentCommand: "",
    loginCommand: "",
    stateMountPath: "/home/workspace",
    credentialEnv: null,
    authVolume: null,
    credentialFile: null,
    egressHosts: [],
    volumeMounts: [],
    dockerfilePath: "agent/dockerfiles/claude-code.Dockerfile",
  },
};

export const PRESET_OPTIONS = Object.values(AGENT_PRESETS);

export function getPreset(cli: string | null | undefined): AgentPreset {
  return AGENT_PRESETS[(cli ?? "custom") as PresetId] ?? AGENT_PRESETS.custom;
}

export function isCredentialCli(cli: string): cli is CredentialCli {
  return (CREDENTIAL_CLIS as readonly string[]).includes(cli);
}

/**
 * The commands earlier seeds wrote. Migration 0005 rewrites a blueprint row
 * only when its command still equals one of these exactly — an operator's own
 * edit is never touched. Recorded here so a test can pin the SQL to them.
 */
export const LEGACY_SEEDED_COMMANDS: Partial<Record<PresetId, string>> = {
  codex: "codex --sandbox workspace-write --ask-for-approval on-request",
};
