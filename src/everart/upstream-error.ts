// Turns EverArt SDK errors into messages that name the upstream HTTP status
// and say whether retrying makes sense.
import { createRequire } from "node:module";

type ErrorClass = new (status: number, message: string, data?: unknown) => Error;
type EverArtUtil = { EverArtError: ErrorClass };

const require = createRequire(import.meta.url);

// The SDK builds its errors from the HTTP status but then drops it; keep it.
export function keepUpstreamStatus(
  util: EverArtUtil = require("everart/dist/util.js"),
): void {
  const Original = util.EverArtError;
  util.EverArtError = class extends Original {
    status: number;
    constructor(status: number, message: string, data?: unknown) {
      super(status, message, data);
      this.status = status;
    }
  };
}

const ADVICE: Record<number, string> = {
  401: "EverArt rejected the API key (HTTP 401 Unauthorized). Check EVERART_API_KEY; retrying will not help.",
  403: "EverArt refused access (HTTP 403 Forbidden). Check the API key's permissions; retrying will not help.",
  404: "EverArt could not find the requested model or generation (HTTP 404 Not Found). Check the model ID; retrying will not help.",
  429: "EverArt is rate limiting requests (HTTP 429 Too Many Requests). Wait a moment, then retry.",
};

function upstreamAdvice(status: number): string {
  if (ADVICE[status]) return ADVICE[status];
  if (status >= 500) {
    return `EverArt had a server error (HTTP ${status}). This is usually temporary; retry in a moment.`;
  }
  return `EverArt rejected the request (HTTP ${status}). Retrying the same request will not help; check the arguments.`;
}

export function describeUpstreamError(error: unknown): string {
  const message = error instanceof Error ? error.message : "Unknown error";
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status !== "number") return message;
  return `${upstreamAdvice(status)} Details: ${readableDetails(message)}`;
}

const HTML_PATTERN = /<!DOCTYPE|<\/?(html|head|body)\b/i;

// Gateways answer with HTML pages; never dump their markup into the message.
function readableDetails(message: string): string {
  if (!HTML_PATTERN.test(message)) return message;
  return "the upstream gateway returned an HTML error page instead of an EverArt API response.";
}
