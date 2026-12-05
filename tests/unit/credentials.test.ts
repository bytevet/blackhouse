import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  decryptCredential,
  deriveCredentialKey,
  encryptCredential,
  lastFour,
} from "../../server/lib/credential-crypto.js";
import { summarizeCredentials } from "../../server/api/credentials.js";
import { buildAgentSpec, credentialPlan } from "../../server/agents/lifecycle.js";
import { AUTH_MOUNT_PATH } from "../../server/agents/cli-presets.js";

/**
 * Provider API keys: encrypted at rest, write-only through the API, and only
 * ever decrypted into an agent container's environment.
 */

const key = deriveCredentialKey("test-secret-at-least-32-characters-long");

describe("credential crypto", () => {
  it("round-trips", () => {
    const packed = encryptCredential("sk-ant-api03-secret", key);
    expect(packed).not.toContain("sk-ant");
    expect(decryptCredential(packed, key)).toBe("sk-ant-api03-secret");
  });

  it("uses a fresh IV every time", () => {
    expect(encryptCredential("same", key)).not.toBe(encryptCredential("same", key));
  });

  it("fails loudly under a different secret or on tampering", () => {
    const packed = encryptCredential("sk-1", key);
    expect(() => decryptCredential(packed, deriveCredentialKey("another-secret"))).toThrow();
    const raw = Buffer.from(packed, "base64");
    raw[raw.length - 1] ^= 0xff;
    expect(() => decryptCredential(raw.toString("base64"), key)).toThrow();
    expect(() => decryptCredential("AAAA", key)).toThrow(/Malformed/);
  });

  it("refuses to derive a key with no secret", () => {
    expect(() => deriveCredentialKey("")).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("shows only the last four characters", () => {
    expect(lastFour("  sk-abcdef1234  ")).toBe("1234");
  });
});

describe("the API never returns a key", () => {
  it("summarizes every CLI as {cli,isSet,last4,updatedAt} only", () => {
    const at = new Date("2026-12-01T00:00:00Z");
    const out = summarizeCredentials([
      { cli: "codex", last4: "wxyz", updatedAt: at, ciphertext: "SECRET" } as never,
    ]);
    expect(out.map((c) => c.cli)).toEqual(["claude-code", "codex", "antigravity"]);
    expect(out[1]).toEqual({
      cli: "codex",
      isSet: true,
      last4: "wxyz",
      updatedAt: at.toISOString(),
    });
    expect(out[0]).toEqual({ cli: "claude-code", isSet: false, last4: null, updatedAt: null });
    expect(JSON.stringify(out)).not.toContain("SECRET");
  });

  it("selects no ciphertext and is admin-gated on every route", () => {
    const src = readFileSync("server/api/credentials.ts", "utf8");
    const get = src.slice(src.indexOf('.get("/"'), src.indexOf('.put("/:cli"'));
    expect(get).not.toContain("ciphertext");
    for (const route of ['.get("/"', '.put("/:cli"', '.delete("/:cli"']) {
      expect(src).toContain(`${route}, adminMiddleware`);
    }
    // PUT echoes the summary, not the body it was given.
    const put = src.slice(src.indexOf('.put("/:cli"'), src.indexOf('.delete("/:cli"'));
    expect(put).not.toMatch(/c\.json\([^;]*parsed\.data\.apiKey/);
  });
});

const agent = {
  id: "agent-1",
  handle: "scout",
  agentToken: "tok",
  workspaceVolume: "bh-ws-agent-1",
  stateVolume: "bh-state-agent-1",
  systemPromptOverride: null,
  gitRepoUrl: null,
  gitBranch: null,
  containerImage: null,
  egressPolicy: null,
  loginMode: false,
} as unknown as Parameters<typeof buildAgentSpec>[0];

function blueprint(cli: string, envVars: Array<{ key: string; value: string }> = []) {
  return {
    cli,
    agentCommand: "x",
    image: "img",
    stateMountPath: "/home/workspace",
    systemPrompt: null,
    envVars,
    volumeMounts: [],
    egressPolicy: "open",
    enableIde: false,
    enableBrowser: false,
  } as unknown as Parameters<typeof buildAgentSpec>[1];
}

describe("buildAgentSpec injects the right credential per CLI", () => {
  const cases = [
    ["claude-code", "ANTHROPIC_API_KEY", "claude-auth"],
    ["codex", "OPENAI_API_KEY", "codex-auth"],
    ["antigravity", "GEMINI_API_KEY", "antigravity-auth"],
  ] as const;

  for (const [cli, envName, volume] of cases) {
    it(`${cli}: API key mode injects ${envName} and mounts no auth volume`, () => {
      const spec = buildAgentSpec(agent, blueprint(cli), { blackhouseUrl: "", apiKey: "sk-123" });
      expect(spec.env).toContain(`${envName}=sk-123`);
      expect(spec.env).toContain("BLACKHOUSE_CREDENTIAL_MODE=apikey");
      expect(spec.mounts?.some((m) => m.source === volume)).toBe(false);
      // No other provider's key leaks in.
      for (const [, other] of cases) {
        if (other !== envName) expect(spec.env.some((e) => e.startsWith(`${other}=`))).toBe(false);
      }
    });

    it(`${cli}: no key means login mode with ${volume} at ~/.blackhouse-auth`, () => {
      const spec = buildAgentSpec(agent, blueprint(cli), { blackhouseUrl: "" });
      expect(spec.env).toContain("BLACKHOUSE_CREDENTIAL_MODE=login");
      expect(spec.env.some((e) => e.startsWith(`${envName}=`))).toBe(false);
      expect(spec.mounts).toContainEqual({ source: volume, target: AUTH_MOUNT_PATH });
    });
  }

  it("sign-in mode withholds the key and runs the preset's login command", () => {
    const spec = buildAgentSpec({ ...agent, loginMode: true }, blueprint("codex"), {
      blackhouseUrl: "",
      apiKey: "sk-123",
    });
    expect(spec.env).toContain("BLACKHOUSE_LOGIN_MODE=1");
    expect(spec.env).toContain("BLACKHOUSE_LOGIN_COMMAND=codex login --device-auth");
    expect(spec.env).toContain("BLACKHOUSE_CREDENTIAL_MODE=login");
    expect(spec.env.some((e) => e.startsWith("OPENAI_API_KEY="))).toBe(false);
  });

  it("a blueprint's own key counts as API-key mode and still overrides the workspace one", () => {
    const spec = buildAgentSpec(
      agent,
      blueprint("claude-code", [{ key: "ANTHROPIC_API_KEY", value: "sk-blueprint" }]),
      { blackhouseUrl: "", apiKey: "sk-workspace" },
    );
    const keys = spec.env.filter((e) => e.startsWith("ANTHROPIC_API_KEY="));
    // Docker takes the last occurrence.
    expect(keys[keys.length - 1]).toBe("ANTHROPIC_API_KEY=sk-blueprint");
    expect(
      credentialPlan(
        agent,
        blueprint("claude-code", [{ key: "ANTHROPIC_API_KEY", value: "x" }]),
        undefined,
      ).mode,
    ).toBe("apikey");
  });

  it("custom CLIs get no credential handling at all", () => {
    const spec = buildAgentSpec(agent, blueprint("custom"), { blackhouseUrl: "", apiKey: "sk" });
    expect(spec.env.some((e) => e.startsWith("BLACKHOUSE_CREDENTIAL_MODE="))).toBe(false);
  });
});
