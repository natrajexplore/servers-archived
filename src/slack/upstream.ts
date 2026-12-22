// Upstream helpers: one deadline for the whole tool call, and error results.
export const UPSTREAM_TIMEOUT_MS = 25_000;

export async function fetchJson(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<any> {
  const response = await fetch(url, { ...init, signal });
  return response.json();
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
