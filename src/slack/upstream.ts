// Upstream helpers: one deadline for the whole tool call, and error results.
export const UPSTREAM_TIMEOUT_MS = 25_000;

export async function fetchJson(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<any> {
  const response = await fetch(url, { ...init, signal });
  if (response.status >= 400) {
    throw new Error(upstreamStatusMessage(response.status));
  }
  return response.json();
}

// Names an upstream HTTP error status and says whether retrying can help.
export function upstreamStatusMessage(status: number): string {
  const retryable = status === 429 || status >= 500;
  const advice = retryable
    ? "a retry later may succeed"
    : "a retry will not help until the request or credentials change";
  return `Slack API answered HTTP ${status}; ${advice}`;
}

export const OUTPUT_LIMIT_CHARS = 40_000;

// Serializes an upstream response, truncating it with a label when too large.
export function textResult(response: unknown) {
  const text = JSON.stringify(response) ?? "null";
  if (text.length <= OUTPUT_LIMIT_CHARS) {
    return { content: [{ type: "text", text }] };
  }
  const note = `\n[output truncated: showing ${OUTPUT_LIMIT_CHARS} of ${text.length} characters; use a smaller limit or pagination]`;
  return {
    content: [{ type: "text", text: text.slice(0, OUTPUT_LIMIT_CHARS) + note }],
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.name === "TimeoutError") {
    return `Slack API did not respond within ${UPSTREAM_TIMEOUT_MS / 1000} s (timed out)`;
  }
  return error instanceof Error ? error.message : String(error);
}

export function errorResult(error: unknown) {
  return {
    content: [
      { type: "text", text: JSON.stringify({ error: errorMessage(error) }) },
    ],
    isError: true,
  };
}
