import { STATUS_CODES } from "node:http";
import { createRequire } from "node:module";

interface UpstreamResponse {
  status: number;
  data: unknown;
}

function adviceFor(status: number): string {
  if (status === 429) return "Wait a moment, then retry.";
  if (status === 408 || status >= 500) {
    return "The problem may be temporary: retry later.";
  }
  if (status === 401 || status === 403) {
    return "Do not retry until EVERART_API_KEY is a valid key with access.";
  }
  if (status === 404) {
    return "Do not retry with the same arguments: check the model ID.";
  }
  return "Do not retry with the same arguments.";
}

export function describeUpstreamError({ status, data }: UpstreamResponse): string {
  const reason = STATUS_CODES[status] ?? "Unknown status";
  // Only JSON bodies are worth showing; a string is an HTML or proxy page.
  const details =
    data && typeof data === "object" ? ` Details: ${JSON.stringify(data)}` : "";
  return `EverArt API answered HTTP ${status} (${reason}). ${adviceFor(status)}${details}`;
}

/**
 * The everart SDK drops the HTTP status from the errors it throws, so read it
 * from the response first, in the axios instance the SDK itself uses.
 */
export function explainUpstreamErrors(): void {
  const sdkRequire = createRequire(import.meta.resolve("everart"));
  const axios = sdkRequire("axios");
  axios.interceptors.response.use((response: UpstreamResponse) => {
    if (response.status >= 400) throw new Error(describeUpstreamError(response));
    return response;
  });
}
