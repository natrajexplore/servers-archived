function retryAdvice(status: number): string {
  if (status === 408 || status === 429 || status >= 500) {
    return "This may be temporary: retry later, but after a failed write first check whether it took effect.";
  }
  return "Retrying the same call will not help: first check the access token, its permissions and the arguments.";
}

/** GitLab answered a request with an HTTP error status. */
export class GitLabApiError extends Error {
  constructor(status: number, statusText: string) {
    super(`GitLab API error: ${status} ${statusText}. ${retryAdvice(status)}`);
    this.name = "GitLabApiError";
  }
}
