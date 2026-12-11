import { describe, it, expect } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildAntigravityConfig,
  buildClaudeConfig,
  buildClaudeSettings,
  buildCodexAuth,
  buildCodexConfig,
  credentialLinkFor,
  main,
  stripManagedToml,
  syncCredentialLink,
  TOML_BEGIN,
  TOML_END,
} from "../../agent/sidecar/setup.mjs";

/**
 * `agent/sidecar/setup.mjs` runs on EVERY boot against a home directory that
 * persists across restarts and holds the operator's own config. So every merge
 * must be idempotent (converge, never accumulate) and must leave everything
 * that is not ours exactly as it found it.
 */

const MCP = "/opt/blackhouse/sidecar/mcp.mjs";

describe("Claude ~/.claude.json", () => {
  it("adds mcpServers.blackhouse and keeps the user's own servers and keys", () => {
    const existing = {
      numStartups: 4,
      mcpServers: { mine: { command: "my-server" } },
      projects: { "/workspace": { allowedTools: ["Bash"] } },
    };
    const out = buildClaudeConfig(existing, { mcpPath: MCP, trustDirs: ["/workspace"] });
    expect(out.mcpServers.blackhouse).toEqual({
      type: "stdio",
      command: "node",
      args: [MCP],
      env: {},
    });
    expect(out.mcpServers.mine).toEqual({ command: "my-server" });
    expect(out.numStartups).toBe(4);
    expect(out.projects["/workspace"]).toEqual({
      allowedTools: ["Bash"],
      hasTrustDialogAccepted: true,
    });
    // Input is not mutated.
    expect(existing.mcpServers).not.toHaveProperty("blackhouse");
  });

  it("is idempotent", () => {
    const once = buildClaudeConfig(null, {
      mcpPath: MCP,
      trustDirs: ["/workspace"],
      apiKey: "sk-ant-0123456789abcdefghijXYZ",
    });
    const twice = buildClaudeConfig(once, {
      mcpPath: MCP,
      trustDirs: ["/workspace"],
      apiKey: "sk-ant-0123456789abcdefghijXYZ",
    });
    expect(twice).toEqual(once);
    expect(twice.customApiKeyResponses.approved).toHaveLength(1);
  });

  it("only pre-approves an API key when one is given", () => {
    expect(buildClaudeConfig({}, { mcpPath: MCP })).not.toHaveProperty("customApiKeyResponses");
  });
});

describe("Codex ~/.codex/config.toml", () => {
  const user = 'model = "gpt-5-codex"\n\n[mcp_servers.github]\ncommand = "gh-mcp"\n';

  it("appends one marked block and preserves the user's TOML", () => {
    const out = buildCodexConfig(user, { mcpPath: MCP, trustDirs: ["/workspace"] });
    expect(out.startsWith(user.trimEnd())).toBe(true);
    expect(out).toContain(TOML_BEGIN);
    expect(out).toContain(TOML_END);
    expect(out).toContain("[mcp_servers.blackhouse]");
    expect(out).toContain('command = "node"');
    expect(out).toContain(`args = ["${MCP}"]`);
    expect(out).toContain('[projects."/workspace"]\ntrust_level = "trusted"');
  });

  it("replaces its block on every run instead of stacking another", () => {
    const once = buildCodexConfig(user, { mcpPath: MCP, trustDirs: ["/workspace"] });
    const twice = buildCodexConfig(once, { mcpPath: MCP, trustDirs: ["/workspace"] });
    expect(twice).toBe(once);
    expect(twice.match(/\[mcp_servers\.blackhouse\]/g)).toHaveLength(1);

    const moved = buildCodexConfig(once, { mcpPath: "/new/mcp.mjs", trustDirs: ["/workspace"] });
    expect(moved).toContain('args = ["/new/mcp.mjs"]');
    expect(moved).not.toContain(MCP);
  });

  it("never redeclares a table the user already owns — TOML forbids it", () => {
    const own = 'model = "o3"\n\n[projects."/workspace"]\ntrust_level = "untrusted"\n';
    const out = buildCodexConfig(own, { mcpPath: MCP, trustDirs: ["/workspace"] });
    expect(out.match(/\[projects\."\/workspace"\]/g)).toHaveLength(1);
    expect(out).toContain('trust_level = "untrusted"');
  });

  it("works on an empty file and strips cleanly", () => {
    const out = buildCodexConfig("", { mcpPath: MCP, trustDirs: [] });
    expect(out.startsWith(TOML_BEGIN)).toBe(true);
    expect(stripManagedToml(out).trim()).toBe("");
  });

  it("writes auth.json for an API key but never over a ChatGPT login", () => {
    expect(buildCodexAuth(null, "sk-1")).toEqual({
      OPENAI_API_KEY: "sk-1",
      tokens: null,
      last_refresh: null,
    });
    expect(buildCodexAuth({ tokens: { id_token: "x" } }, "sk-1")).toBeNull();
    expect(buildCodexAuth(null, "")).toBeNull();
  });
});

describe("Antigravity ~/.gemini/config/mcp_config.json", () => {
  it("merges command/args and keeps the user's servers, idempotently", () => {
    const existing = { mcpServers: { other: { command: "x" } }, theme: "dark" };
    const once = buildAntigravityConfig(existing, { mcpPath: MCP });
    expect(once.mcpServers.blackhouse).toEqual({ command: "node", args: [MCP] });
    expect(once.mcpServers.other).toEqual({ command: "x" });
    expect(once.theme).toBe("dark");
    expect(buildAntigravityConfig(once, { mcpPath: MCP })).toEqual(once);
  });
});

describe("login-mode credential links", () => {
  it("maps each CLI's credential file into the auth volume", () => {
    expect(credentialLinkFor("claude-code", "/h", "/h/.blackhouse-auth")).toEqual({
      link: "/h/.claude/.credentials.json",
      target: "/h/.blackhouse-auth/.credentials.json",
    });
    expect(credentialLinkFor("codex", "/h", "/a")?.link).toBe("/h/.codex/auth.json");
    expect(credentialLinkFor("antigravity", "/h", "/a")?.link).toBe("/h/.gemini/oauth_creds.json");
    expect(credentialLinkFor("custom", "/h", "/a")).toBeNull();
  });

  it("links, stays put, and copies back a file the CLI wrote over the link", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "bh-cred-"));
    const pair = {
      link: path.join(root, "home/.codex/auth.json"),
      target: path.join(root, "auth/auth.json"),
    };

    expect(await syncCredentialLink(pair)).toBe("linked");
    expect(await fs.readlink(pair.link)).toBe(pair.target);
    expect(await syncCredentialLink(pair)).toBe("ok");

    // A token refresh via write-to-temp-and-rename replaces the symlink.
    await fs.unlink(pair.link);
    await fs.writeFile(pair.link, '{"tokens":"fresh"}');
    expect(await syncCredentialLink(pair)).toBe("copied-back");
    expect(await fs.readFile(pair.target, "utf8")).toBe('{"tokens":"fresh"}');
    expect((await fs.lstat(pair.link)).isSymbolicLink()).toBe(true);
    await fs.rm(root, { recursive: true, force: true });
  });
});

describe("main", () => {
  it("writes the Codex config and is safe to run twice", async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "bh-home-"));
    const env = {
      HOME: home,
      BLACKHOUSE_ADAPTER: "codex",
      BLACKHOUSE_CREDENTIAL_MODE: "apikey",
      OPENAI_API_KEY: "sk-x",
    };
    expect(await main(env, "/workspace/app")).toBe(0);
    expect(await main(env, "/workspace/app")).toBe(0);
    const toml = await fs.readFile(path.join(home, ".codex/config.toml"), "utf8");
    expect(toml.match(/\[mcp_servers\.blackhouse\]/g)).toHaveLength(1);
    expect(toml).toContain('[projects."/workspace/app"]');
    const auth = JSON.parse(await fs.readFile(path.join(home, ".codex/auth.json"), "utf8"));
    expect(auth.OPENAI_API_KEY).toBe("sk-x");
    expect((await fs.stat(path.join(home, ".codex/auth.json"))).mode & 0o777).toBe(0o600);
    await fs.rm(home, { recursive: true, force: true });
  });

  it("reports a failed step without throwing and still runs the rest", async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "bh-home-"));
    // A directory where the config file should be makes the write fail.
    await fs.mkdir(path.join(home, ".claude.json"));
    const failures = await main({ HOME: home, BLACKHOUSE_ADAPTER: "claude-code" }, "/workspace");
    expect(failures).toBe(1);
    await fs.rm(home, { recursive: true, force: true });
  });
});

describe("Claude Code's bypass-permissions warning is pre-accepted", () => {
  // Verified in a real PTY on Claude Code 2.1.x: without this, the agent
  // command's --dangerously-skip-permissions opens a dialog whose default is
  // "No, exit" — the first injected Enter would exit the CLI, and the
  // container with it.
  it("in ~/.claude.json, in every credential mode", () => {
    expect(buildClaudeConfig(null, { mcpPath: "/m.mjs" }).bypassPermissionsModeAccepted).toBe(true);
    expect(
      buildClaudeConfig(null, { mcpPath: "/m.mjs", apiKey: "sk-ant-x" })
        .bypassPermissionsModeAccepted,
    ).toBe(true);
  });

  it("in ~/.claude/settings.json, keeping the user's own settings", () => {
    expect(buildClaudeSettings({ theme: "light" })).toEqual({
      theme: "light",
      skipDangerousModePermissionPrompt: true,
    });
    expect(buildClaudeSettings(null)).toEqual({ skipDangerousModePermissionPrompt: true });
  });
});

describe("onboarding in login mode", () => {
  it("is skipped once a shared login exists, so a queued prompt cannot land in the theme picker", () => {
    expect(
      buildClaudeConfig(null, { mcpPath: "/m.mjs", signedIn: true }).hasCompletedOnboarding,
    ).toBe(true);
    // …and left alone otherwise: the admin's sign-in run needs the real flow.
    expect(buildClaudeConfig(null, { mcpPath: "/m.mjs" }).hasCompletedOnboarding).toBeUndefined();
  });
});
