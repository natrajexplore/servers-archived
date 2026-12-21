function retryAdvice(response: Response, isWrite: boolean): string {
  if (response.status === 429) {
    const seconds = response.headers.get("retry-after");
    return `Rate limited: retry after ${seconds ? `${seconds} seconds` : "a short wait"}.`;
  }
  if (response.status >= 500) {
    return isWrite
      ? "The write may still have taken effect: check before you retry, to avoid a duplicate."
      : "This may be temporary: retry later.";
  }
  if (response.status === 401) {
    return "Do not retry: the Slack token was rejected and must be fixed first.";
  }
  return "Do not retry the same request: it will fail again.";
}

// Turns an HTTP failure from Slack into an error that says whether to retry.
export function assertUpstreamOk(response: Response, isWrite: boolean): void {
  if (response.ok) return;
  const status = `${response.status} ${response.statusText}`.trim();
  throw new Error(
    `Slack API request failed with HTTP ${status}. ${retryAdvice(response, isWrite)}`,
  );
}
