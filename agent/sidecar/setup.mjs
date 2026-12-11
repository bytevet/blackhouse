#!/usr/bin/env node
/**
 * Per-CLI setup, run by `entrypoint.sh` just before it `exec`s the agent CLI.
 *
 * Three jobs, all of them config-file merges:
 *
 *  1. Register the Blackhouse MCP server (`mcp.mjs`) with whichever CLI this
 *     container runs — `~/.claude.json`, `~/.codex/config.toml`, or
 *     `~/.gemini/config/mcp_config.json`.
 *  2. Pre-answer the first-run dialogs that would otherwise park the TUI on a
 *     prompt nobody is watching (folder trust, API-key approval). A TUI sitting
 *     on a dialog is quiet, and quiet reads as idle — a queued mention would be
 *     typed into the dialog.
 *  3. In login credential mode, symlink the CLI's credential file into the
 *     shared auth volume so one admin login serves every agent of that kind.
 *
 * EVERY MERGE PRESERVES THE USER'S OWN ENTRIES. The state volume is the whole
 * home directory and survives restarts, so these files hold whatever the
 * operator or the CLI itself put there; we own exactly one key / one marked
 * block and touch nothing else. Every builder is idempotent: running setup on
 * every boot must converge, not accumulate.
 *
 * NOTHING HERE IS FATAL. `main` catches per step and the entrypoint ignores the
 * exit status — an agent with no MCP server can still be mentioned and watched;
 * an agent that never started cannot.
 *
 * The builders are pure (strings/objects in, strings/objects out) and exported
 * for `tests/unit/cli-setup.test.ts`.
 */

import { promises as fsp, constants as fsConstants } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const MCP_SERVER_KEY = "blackhouse";
export const TOML_BEGIN = "# >>> blackhouse (managed by Blackhouse; edits inside are overwritten)";
export const TOML_END = "# <<< blackhouse";

/** `$HOME`-relative credential file per adapter. Mirrors `server/agents/cli-presets.ts`. */
export const CREDENTIAL_FILES = {
  "claude-code": ".claude/.credentials.json",
  codex: ".codex/auth.json",
  antigravity: ".gemini/oauth_creds.json",
};

export function mcpServerSpec(mcpPath) {
  return { command: "node", args: [mcpPath] };
}

// --- Claude Code ---------------------------------------------------------------

/**
 * Merge into `~/.claude.json`. User-scope `mcpServers` need no per-project
 * approval, unlike a project `.mcp.json`.
 *
 * @param {object|null} existing parsed file, or null if absent/corrupt
 * @param {{mcpPath: string, trustDirs?: string[], apiKey?: string, signedIn?: boolean}} opts
 *   `signedIn`: a shared subscription login already exists and this is not
 *   the admin's own sign-in run, so first-run onboarding (theme picker, login
 *   choice) must not appear — a queued prompt would type into it.
 */
export function buildClaudeConfig(existing, opts) {
  const cfg = isPlainObject(existing) ? structuredClone(existing) : {};
  cfg.mcpServers = isPlainObject(cfg.mcpServers) ? cfg.mcpServers : {};
  cfg.mcpServers[MCP_SERVER_KEY] = { type: "stdio", ...mcpServerSpec(opts.mcpPath), env: {} };

  // The agent command passes --dangerously-skip-permissions, and Claude Code
  // then opens a warning whose DEFAULT answer is "No, exit". The first injected
  // prompt's Enter would pick it, the CLI would exit, and — since the
  // entrypoint execs it — the container with it. Verified on Claude Code
  // 2.1.x in a real PTY; the matching settings.json key is written too.
  cfg.bypassPermissionsModeAccepted = true;

  cfg.projects = isPlainObject(cfg.projects) ? cfg.projects : {};
  for (const dir of opts.trustDirs ?? []) {
    const entry = isPlainObject(cfg.projects[dir]) ? cfg.projects[dir] : {};
    entry.hasTrustDialogAccepted = true;
    cfg.projects[dir] = entry;
  }

  if (opts.apiKey) {
    // Interactive Claude asks "use this API key?" the first time it sees
    // ANTHROPIC_API_KEY, keyed by the key's last 20 characters. Verified on
    // Claude Code 2.1.x: with this and onboarding marked done it opens
    // straight to its prompt.
    const tail = opts.apiKey.slice(-20);
    const responses = isPlainObject(cfg.customApiKeyResponses) ? cfg.customApiKeyResponses : {};
    const approved = Array.isArray(responses.approved) ? responses.approved : [];
    if (!approved.includes(tail)) approved.push(tail);
    responses.approved = approved;
    responses.rejected = Array.isArray(responses.rejected)
      ? responses.rejected.filter((k) => k !== tail)
      : [];
    cfg.customApiKeyResponses = responses;
    cfg.hasCompletedOnboarding = true;
  }
  if (opts.signedIn) cfg.hasCompletedOnboarding = true;
  return cfg;
}

/**
 * Merge into `~/.claude/settings.json`: the settings-file form of the
 * bypass-permissions acceptance (`skipDangerousModePermissionPrompt`).
 * Either key alone suppresses the warning on 2.1.x; both are written so a
 * release that reads only one still starts.
 *
 * @param {object|null} existing
 */
export function buildClaudeSettings(existing) {
  const cfg = isPlainObject(existing) ? structuredClone(existing) : {};
  cfg.skipDangerousModePermissionPrompt = true;
  return cfg;
}

// --- Codex -----------------------------------------------------------------------

function tomlString(value) {
  return JSON.stringify(String(value));
}

/** Remove our marked block (and any number of stale duplicates). */
export function stripManagedToml(text) {
  const lines = String(text ?? "").split("\n");
  const out = [];
  let inside = false;
  for (const line of lines) {
    if (line.trim() === TOML_BEGIN || line.trim().startsWith("# >>> blackhouse")) {
      inside = true;
      continue;
    }
    if (inside && line.trim() === TOML_END) {
      inside = false;
      continue;
    }
    if (!inside) out.push(line);
  }
  return out.join("\n");
}

function hasTomlTable(text, header) {
  return text.split("\n").some((line) => line.trim() === header);
}

/**
 * Replace the marked block in `~/.codex/config.toml`.
 *
 * A table the user already declared outside our block is left to them rather
 * than redeclared: TOML forbids defining a table twice, and a file Codex
 * cannot parse would take the whole CLI down, not just our server.
 */
export function buildCodexConfig(existingText, opts) {
  const base = stripManagedToml(existingText).replace(/\s+$/, "");
  const block = [TOML_BEGIN];

  const serverHeader = `[mcp_servers.${MCP_SERVER_KEY}]`;
  if (!hasTomlTable(base, serverHeader)) {
    const spec = mcpServerSpec(opts.mcpPath);
    block.push(serverHeader);
    block.push(`command = ${tomlString(spec.command)}`);
    block.push(`args = [${spec.args.map(tomlString).join(", ")}]`);
    block.push("");
  }
  for (const dir of opts.trustDirs ?? []) {
    const header = `[projects.${tomlString(dir)}]`;
    if (hasTomlTable(base, header)) continue;
    block.push(header);
    block.push(`trust_level = "trusted"`);
    block.push("");
  }
  if (block[block.length - 1] === "") block.pop();
  block.push(TOML_END);

  return `${base ? `${base}\n\n` : ""}${block.join("\n")}\n`;
}

/**
 * `~/.codex/auth.json` for API-key mode — the shape `codex login --with-api-key`
 * writes. Only written over a file that is absent or itself API-key-only, so a
 * ChatGPT login an operator made by hand is never clobbered. (unverified)
 */
export function buildCodexAuth(existing, apiKey) {
  if (!apiKey) return null;
  if (isPlainObject(existing) && existing.tokens) return null;
  return { OPENAI_API_KEY: apiKey, tokens: null, last_refresh: null };
}

// --- Antigravity -------------------------------------------------------------------

export function buildAntigravityConfig(existing, opts) {
  const cfg = isPlainObject(existing) ? structuredClone(existing) : {};
  cfg.mcpServers = isPlainObject(cfg.mcpServers) ? cfg.mcpServers : {};
  cfg.mcpServers[MCP_SERVER_KEY] = mcpServerSpec(opts.mcpPath);
  return cfg;
}

// --- login-mode credential links -----------------------------------------------------

/**
 * Where the CLI's credential file lives and where it should point, or null if
 * this adapter has no shared login.
 */
export function credentialLinkFor(adapter, home, authDir) {
  const rel = CREDENTIAL_FILES[adapter];
  if (!rel) return null;
  return { link: path.join(home, rel), target: path.join(authDir, path.basename(rel)) };
}

/**
 * Converge one credential link. Exported for the sidecar, which calls it
 * periodically: a CLI that refreshes its token by write-to-temp-and-rename
 * replaces our symlink with a regular file, and without the copy-back the
 * refreshed token would live only in this agent's state volume.
 *
 *  - link is a regular file  → copy it into the volume (it is the newest), relink
 *  - link missing/dangling   → relink (the CLI will write through it on login)
 *  - link already correct    → nothing
 */
export async function syncCredentialLink({ link, target }, fs = fsp) {
  await fs.mkdir(path.dirname(link), { recursive: true });
  await fs.mkdir(path.dirname(target), { recursive: true });

  let st = null;
  try {
    st = await fs.lstat(link);
  } catch {
    st = null;
  }
  if (st && st.isSymbolicLink()) {
    const current = await fs.readlink(link).catch(() => "");
    if (current === target) return "ok";
    await fs.unlink(link);
  } else if (st && st.isFile()) {
    await fs.copyFile(link, target);
    await fs.chmod(target, 0o600).catch(() => {});
    await fs.unlink(link);
    await fs.symlink(target, link);
    return "copied-back";
  }
  await fs.symlink(target, link);
  return "linked";
}

// --- I/O ---------------------------------------------------------------------------

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, "utf8"));
  } catch {
    return null;
  }
}

async function readText(file) {
  try {
    return await fsp.readFile(file, "utf8");
  } catch {
    return "";
  }
}

/** Write via temp + rename so a CLI never reads a half-written config. */
async function writeAtomic(file, content, mode) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.blackhouse-tmp`;
  await fsp.writeFile(tmp, content, mode ? { mode } : undefined);
  await fsp.rename(tmp, file);
}

function log(msg) {
  process.stderr.write(`[blackhouse-setup] ${msg}\n`);
}

/**
 * Read env, write files. Each step is isolated so one failure (a corrupt
 * config, a read-only path) does not skip the others.
 */
export async function main(env = process.env, cwd = process.cwd()) {
  const home = env.HOME || "/home/workspace";
  const adapter = env.BLACKHOUSE_ADAPTER || "";
  const here = path.dirname(fileURLToPath(import.meta.url));
  const mcpPath = path.join(here, "mcp.mjs");
  const trustDirs = [...new Set(["/workspace", cwd].filter(Boolean))];
  const authDir = env.BLACKHOUSE_AUTH_DIR || path.join(home, ".blackhouse-auth");
  const mode = env.BLACKHOUSE_CREDENTIAL_MODE || "login";

  const steps = [];

  if (adapter === "claude-code" || adapter === "mock") {
    steps.push([
      "claude mcp",
      async () => {
        const file = path.join(home, ".claude.json");
        // Login mode with a login already on the shared volume, and not the
        // admin's sign-in run itself: skip onboarding like API-key mode does.
        const shared = credentialLinkFor("claude-code", home, authDir);
        const signedIn =
          mode !== "apikey" &&
          env.BLACKHOUSE_LOGIN_MODE !== "1" &&
          shared !== null &&
          (await fsp
            .stat(shared.target)
            .then((st) => st.size > 0)
            .catch(() => false));
        const next = buildClaudeConfig(await readJson(file), {
          mcpPath,
          trustDirs,
          apiKey: mode === "apikey" ? env.ANTHROPIC_API_KEY : undefined,
          signedIn,
        });
        await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`, 0o600);
      },
    ]);
    steps.push([
      "claude settings",
      async () => {
        const dir = path.join(home, ".claude");
        await fsp.mkdir(dir, { recursive: true });
        const file = path.join(dir, "settings.json");
        const next = buildClaudeSettings(await readJson(file));
        await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`, 0o600);
      },
    ]);
  }

  if (adapter === "codex") {
    const codexHome = env.CODEX_HOME || path.join(home, ".codex");
    steps.push([
      "codex mcp",
      async () => {
        const file = path.join(codexHome, "config.toml");
        await writeAtomic(file, buildCodexConfig(await readText(file), { mcpPath, trustDirs }));
      },
    ]);
    if (mode === "apikey" && env.OPENAI_API_KEY) {
      steps.push([
        "codex auth",
        async () => {
          const file = path.join(codexHome, "auth.json");
          const next = buildCodexAuth(await readJson(file), env.OPENAI_API_KEY);
          if (next) await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`, 0o600);
        },
      ]);
    }
  }

  if (adapter === "antigravity") {
    steps.push([
      "antigravity mcp",
      async () => {
        const file = path.join(home, ".gemini", "config", "mcp_config.json");
        const next = buildAntigravityConfig(await readJson(file), { mcpPath });
        await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
      },
    ]);
  }

  if (mode === "login") {
    const pair = credentialLinkFor(adapter, home, authDir);
    if (pair) {
      steps.push([
        "credential link",
        async () => {
          // No volume mounted means no shared login to point at; leave the
          // CLI's own file alone rather than linking into an empty directory.
          try {
            await fsp.access(authDir, fsConstants.W_OK);
          } catch {
            log(`credential link skipped: ${authDir} is not a writable mount`);
            return;
          }
          log(`credential link: ${await syncCredentialLink(pair)}`);
        },
      ]);
    }
  }

  let failures = 0;
  for (const [name, run] of steps) {
    try {
      await run();
    } catch (err) {
      failures += 1;
      log(`${name} failed (continuing): ${err?.message ?? err}`);
    }
  }
  return failures;
}

const invokedDirectly =
  process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`;
if (invokedDirectly) {
  main().then(
    (failures) => process.exit(failures ? 1 : 0),
    (err) => {
      log(`fatal: ${err?.stack ?? err}`);
      process.exit(1);
    },
  );
}
