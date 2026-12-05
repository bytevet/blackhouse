import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Encryption for provider API keys at rest (`provider_credentials`).
 *
 * AES-256-GCM, with the key derived by HKDF-SHA256 from `BETTER_AUTH_SECRET`
 * rather than stored anywhere: a database dump alone yields nothing, and
 * there is no second secret for an operator to lose. The `info` label
 * separates this key from anything else ever derived from the same secret.
 *
 * Rotating `BETTER_AUTH_SECRET` makes every stored key undecryptable. That is
 * the correct failure — `decryptCredential` throws, the agent starts without a
 * key, and the admin re-enters it — rather than a silent fallback.
 *
 * Packed format: base64(iv[12] ‖ tag[16] ‖ ciphertext). Pure over its inputs.
 */

const IV_BYTES = 12;
const TAG_BYTES = 16;
const HKDF_SALT = "blackhouse/provider-credentials/v1";
const HKDF_INFO = "aes-256-gcm";

export function deriveCredentialKey(secret: string | undefined = process.env.BETTER_AUTH_SECRET) {
  if (!secret) throw new Error("BETTER_AUTH_SECRET is required to store provider credentials");
  return Buffer.from(hkdfSync("sha256", secret, HKDF_SALT, HKDF_INFO, 32));
}

export function encryptCredential(plaintext: string, key: Buffer = deriveCredentialKey()): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function decryptCredential(packed: string, key: Buffer = deriveCredentialKey()): string {
  const raw = Buffer.from(packed, "base64");
  if (raw.length < IV_BYTES + TAG_BYTES) throw new Error("Malformed credential ciphertext");
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final(),
  ]).toString("utf8");
}

/** What an admin sees instead of the key. */
export function lastFour(value: string): string {
  return value.trim().slice(-4);
}
