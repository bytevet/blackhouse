/**
 * Blueprint `envVars` carry provider keys and tokens, so they are write-only
 * over the API: a read returns which keys are set, never their values, and a
 * write that names a key without a value keeps the stored one. That is what
 * lets an editor round-trip a blueprint it was never shown the secrets of.
 */

export type EnvVar = { key: string; value: string };
export type IncomingEnvVar = { key: string; value?: string | null };
export type RedactedEnvVar = { key: string; isSet: boolean };

export function redactEnvVars(vars: EnvVar[] | null | undefined): RedactedEnvVar[] {
  return (vars ?? []).map((v) => ({ key: v.key, isSet: v.value !== "" }));
}

/**
 * The stored list after a write. Order and membership follow `incoming` — a key
 * left out is deleted — and a value of `undefined`/`null` keeps the existing
 * value for that key (or empty, for a key that never had one).
 */
export function mergeEnvVars(
  existing: EnvVar[] | null | undefined,
  incoming: IncomingEnvVar[],
): EnvVar[] {
  const prior = new Map((existing ?? []).map((v) => [v.key, v.value]));
  return incoming.map((v) => ({
    key: v.key,
    value: v.value ?? prior.get(v.key) ?? "",
  }));
}

/** A blueprint row as the API may show it. */
export function redactBlueprint<T extends { envVars?: EnvVar[] | null }>(
  row: T,
): Omit<T, "envVars"> & { envVars: RedactedEnvVar[] } {
  return { ...row, envVars: redactEnvVars(row.envVars) };
}
