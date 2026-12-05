import { ApiError } from "@/lib/api";

/**
 * `fetch` + JSON for routes the typed `hc` client cannot describe.
 *
 * The invite and credential routes parse their bodies by hand (`safeParse`)
 * rather than through `zValidator`, so hono infers no request type for them.
 * Errors come back as `{ error }`; that message is what reaches the
 * `ApiError`, so a 409 says "That username is taken" rather than a status.
 */
export async function requestJson<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch(path, {
    method: init.method ?? "GET",
    credentials: "include",
    signal: init.signal,
    ...(init.body !== undefined && {
      body: JSON.stringify(init.body),
      headers: { "Content-Type": "application/json" },
    }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => response.statusText);
    let message = text || response.statusText;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed?.error) message = parsed.error;
    } catch {
      /* not JSON — keep the raw text */
    }
    throw new ApiError(response.status, message);
  }
  return (await response.json()) as T;
}
