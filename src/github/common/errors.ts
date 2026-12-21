export class GitHubError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly response: unknown
  ) {
    super(message);
    this.name = "GitHubError";
  }
}

export class GitHubValidationError extends GitHubError {
  constructor(message: string, status: number, response: unknown) {
    super(message, status, response);
    this.name = "GitHubValidationError";
  }
}

export class GitHubResourceNotFoundError extends GitHubError {
  constructor(resource: string) {
    super(`Resource not found: ${resource}`, 404, { message: `${resource} not found` });
    this.name = "GitHubResourceNotFoundError";
  }
}

export class GitHubAuthenticationError extends GitHubError {
  constructor(message = "Authentication failed") {
    super(message, 401, { message });
    this.name = "GitHubAuthenticationError";
  }
}

export class GitHubPermissionError extends GitHubError {
  constructor(message = "Insufficient permissions") {
    super(message, 403, { message });
    this.name = "GitHubPermissionError";
  }
}

export class GitHubRateLimitError extends GitHubError {
  constructor(
    message = "Rate limit exceeded",
    public readonly resetAt: Date
  ) {
    super(message, 429, { message, reset_at: resetAt.toISOString() });
    this.name = "GitHubRateLimitError";
  }
}

export class GitHubConflictError extends GitHubError {
  constructor(message: string) {
    super(message, 409, { message });
    this.name = "GitHubConflictError";
  }
}

const CHECK_BEFORE_RETRYING =
  "If this call changes data, check whether the change was made before retrying.";

/** The request failed, and the reply (say, a gateway's HTML page) has no message from GitHub. */
export class GitHubUnexplainedError extends GitHubError {
  constructor(status: number, response: unknown) {
    const advice = status >= 500
      ? `This is usually temporary, so try again later. ${CHECK_BEFORE_RETRYING}`
      : "Retrying the same call is unlikely to help.";
    super(`GitHub API request failed with HTTP status ${status} and no explanation. ${advice}`, status, response);
    this.name = "GitHubUnexplainedError";
  }
}

/** GitHub reported success, but its reply lacks data that the tool needs. */
export class GitHubReplyError extends Error {
  constructor(fault: string) {
    super(`Unexpected reply from the GitHub API: ${fault}. ${CHECK_BEFORE_RETRYING}`);
    this.name = "GitHubReplyError";
  }
}

export function isGitHubError(error: unknown): error is GitHubError {
  return error instanceof GitHubError;
}

export function createGitHubError(status: number, response: any): GitHubError {
  switch (status) {
    case 401:
      return new GitHubAuthenticationError(response?.message);
    case 403:
      return new GitHubPermissionError(response?.message);
    case 404:
      return new GitHubResourceNotFoundError(response?.message || "Resource");
    case 409:
      return new GitHubConflictError(response?.message || "Conflict occurred");
    case 422:
      return new GitHubValidationError(
        response?.message || "Validation failed",
        status,
        response
      );
    case 429:
      return new GitHubRateLimitError(
        response?.message,
        new Date(response?.reset_at || Date.now() + 60000)
      );
    default:
      return response?.message
        ? new GitHubError(response.message, status, response)
        : new GitHubUnexplainedError(status, response);
  }
}