/**
 * Event identity, shared by every adapter.
 *
 * Ingest dedups on `(agentId, sourceRef)` with `ON CONFLICT DO NOTHING`, and
 * the skip covers side effects too — so a ref must be deterministic: a
 * container restart that rewinds to an earlier offset has to produce the same
 * ref for the same bytes, or the transcript grows duplicates on every reboot.
 */

import { createHash } from "node:crypto";

/** Max length the server accepts for a sourceRef. */
export const SOURCE_REF_MAX = 200;

/** Identity for a line with no id of its own: `sha1(path:offset)`. */
export function fallbackSourceRef(path, offset) {
  return createHash("sha1").update(`${path}:${offset}`).digest("hex");
}

/**
 * One line can produce several events. They share the line's identity and are
 * distinguished by index, which keeps every ref stable under replay.
 */
export function refFor(base, index) {
  return `${base}:${index}`.slice(0, SOURCE_REF_MAX);
}
