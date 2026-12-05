import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import {
  AGENT_PRESETS,
  LEGACY_SEEDED_COMMANDS,
  PRESET_OPTIONS,
} from "../../server/agents/cli-presets.js";

/**
 * Grep guards for the fixes that make Codex and Antigravity actually run.
 * Each of these regressed silently once: the image built green and the agent
 * died, or ran with a sandbox that blocked the harness.
 */

describe("Antigravity image", () => {
  it("verifies the binary the blueprint runs (`agy`), not `antigravity`", () => {
    const df = readFileSync("agent/dockerfiles/antigravity.Dockerfile", "utf8");
    expect(df).toContain("command -v agy");
    expect(df).not.toMatch(/command -v antigravity\b/);
    expect(AGENT_PRESETS.antigravity.agentCommand.split(" ")[0]).toBe("agy");
  });
});

describe("Codex command", () => {
  it("bypasses Codex's own sandbox — the container is the sandbox", () => {
    expect(AGENT_PRESETS.codex.agentCommand).toBe(
      "codex --dangerously-bypass-approvals-and-sandbox",
    );
  });

  it("migration 0005 rewrites exactly the old seeded command, nothing else", () => {
    const sql = readFileSync("drizzle/0005_cli_parity.sql", "utf8");
    expect(sql).toContain(`'${AGENT_PRESETS.codex.agentCommand}'`);
    expect(sql).toContain(`"agent_command" = '${LEGACY_SEEDED_COMMANDS.codex}'`);
    expect(sql).toContain("login_mode");
    expect(sql).toContain("provider_credentials");
  });

  it("is registered in the migration journal", () => {
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
    expect(journal.entries.map((e: { tag: string }) => e.tag)).toContain("0005_cli_parity");
  });
});

describe("one preset source", () => {
  it("the client copy is gone and the seed reads the presets", () => {
    expect(existsSync("src/lib/agent-presets.ts")).toBe(false);
    expect(readFileSync("server/db/seed.ts", "utf8")).toContain("AGENT_PRESETS");
  });

  it("every preset with a credential has a login command and an auth volume", () => {
    for (const p of PRESET_OPTIONS) {
      if (!p.credentialEnv) continue;
      expect(p.loginCommand, p.id).not.toBe("");
      expect(p.authVolume, p.id).toMatch(/-auth$/);
      expect(p.egressHosts.length, p.id).toBeGreaterThan(0);
      // The CLI must be exec'd itself, never through a shell.
      expect(p.agentCommand).not.toMatch(/^(ba)?sh\b/);
    }
  });
});

describe("the skills scripts are gone, the MCP server replaced them", () => {
  it("leaves no skill scripts or skills route behind", () => {
    expect(existsSync("agent/skills")).toBe(false);
    expect(existsSync("server/api/skills.ts")).toBe(false);
    expect(readFileSync("server/index.ts", "utf8")).not.toContain("agent-skills");
    const entry = readFileSync("agent/entrypoint.sh", "utf8");
    expect(entry).not.toContain("install_skills");
    expect(entry).not.toContain("trap ");
  });

  it("still execs the CLI, and runs setup.mjs before it", () => {
    const entry = readFileSync("agent/entrypoint.sh", "utf8");
    expect(entry).toContain('exec bash -c "exec $AGENT_COMMAND"');
    expect(entry).toContain('exec bash -c "exec $BLACKHOUSE_LOGIN_COMMAND"');
    expect(entry.indexOf("setup.mjs")).toBeLessThan(
      entry.indexOf('exec bash -c "exec $AGENT_COMMAND"'),
    );
    expect(entry).toContain("agent.json");
  });

  it("no Dockerfile copies a skills path", () => {
    for (const cli of ["claude-code", "codex", "antigravity", "mock"]) {
      const df = readFileSync(`agent/dockerfiles/${cli}.Dockerfile`, "utf8");
      expect(df, cli).not.toContain("agent/skills");
    }
  });
});
