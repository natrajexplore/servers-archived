// Every tool makes a single request, so this bounds the whole tool call.
const UPSTREAM_TIMEOUT_MS = 20_000;

/** Fetches JSON; the time limit covers both the headers and the body. */
export async function fetchJson<T>(url: URL, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<T> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url.toString(), { signal });
    return await response.json() as T;
  } catch (error) {
    if (signal.aborted) {
      throw new Error(`Google Maps API timed out: no complete response within ${timeoutMs / 1000} s`);
    }
    throw error;
  }
}
