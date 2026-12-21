// Every tool makes a single request, so this bounds the whole tool call.
const UPSTREAM_TIMEOUT_MS = 20_000;

function retryAdvice(status: number): string {
  if (status === 401 || status === 403) {
    return "The API key was refused: do not retry until the key or its permissions are fixed.";
  }
  if (status === 429) {
    return "Rate limit or quota exceeded: wait, then retry later.";
  }
  if (status === 408 || status >= 500) {
    return "This is probably temporary: retry later.";
  }
  return "Do not retry the same request: it would fail again.";
}

/** Says what happened, whether to retry and, if the body is the API's own JSON, its reason. */
async function httpError(response: Response): Promise<Error> {
  const body = await response.json().catch(() => undefined);
  const reason = body?.error_message || body?.status;
  const detail = reason ? ` Reason given: ${reason}` : "";
  return new Error(`Google Maps API answered HTTP ${response.status}. ${retryAdvice(response.status)}${detail}`);
}

/** Fetches JSON; an HTTP error status is thrown as an explained error. The time limit covers both the headers and the body. */
export async function fetchJson<T>(url: URL, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<T> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url.toString(), { signal });
    if (!response.ok) throw await httpError(response);
    return await response.json() as T;
  } catch (error) {
    if (signal.aborted) {
      throw new Error(`Google Maps API timed out: no complete response within ${timeoutMs / 1000} s`);
    }
    throw error;
  }
}
