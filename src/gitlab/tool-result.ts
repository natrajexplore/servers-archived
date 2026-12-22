import { z } from "zod";
import { upstreamReplyChars } from "./upstream.js";

// Longest text a tool result may carry; longer text is cut and labelled.
export const OUTPUT_LIMIT_CHARS = 40_000;

type TextItem = { type: string; text?: string };

const describe = (error: z.ZodError) =>
  error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join(', ');

// Validates tool arguments; a mismatch is the caller's fault.
export function parseArgs<T extends z.ZodTypeAny>(schema: T, args: unknown): z.infer<T> {
  const parsed = schema.safeParse(args);
  if (!parsed.success) throw new Error(`Invalid arguments: ${describe(parsed.error)}`);
  return parsed.data;
}

// A reply from GitLab that does not match the expected shape.
export function upstreamDataError(error: z.ZodError) {
  const text = `GitLab API returned unexpected data: ${describe(error)}`;
  return { content: [{ type: "text" as const, text }], isError: true };
}

type UpstreamReply = {
  ok: boolean;
  status: number;
  statusText: string;
  headers: { get(name: string): string | null };
};

// GitLab answered with an HTTP error status.
export class UpstreamStatusError extends Error {
  constructor(readonly status: number, statusText: string, readonly retryAfter: string | null) {
    super(`GitLab API error: ${status} ${statusText}`.trim());
  }
}

// Throws an UpstreamStatusError unless the reply has a success status.
export function checkResponse(response: UpstreamReply) {
  if (response.ok) return;
  const { status, statusText, headers } = response;
  throw new UpstreamStatusError(status, statusText, headers.get("retry-after"));
}

function retryHint({ status, retryAfter }: UpstreamStatusError) {
  if (status !== 408 && status !== 429 && status < 500) return "Retrying will not help until the request or credentials change.";
  return retryAfter ? `Retry after ${retryAfter} s.` : "Retrying later may succeed.";
}

// An upstream error status, as an isError result saying whether to retry.
export function upstreamStatusError(error: UpstreamStatusError) {
  const text = `${error.message}. ${retryHint(error)}`;
  return { content: [{ type: "text" as const, text }], isError: true };
}

function limitText(text: string, replyChars: number) {
  if (text.length > OUTPUT_LIMIT_CHARS) {
    const omitted = text.length - OUTPUT_LIMIT_CHARS;
    const label = `[truncated: ${omitted} more characters omitted; output is limited to ${OUTPUT_LIMIT_CHARS} characters]`;
    return `${text.slice(0, OUTPUT_LIMIT_CHARS)}\n${label}`;
  }
  if (replyChars <= OUTPUT_LIMIT_CHARS) return text;
  return `${text}\n[GitLab sent ${replyChars} characters; output is limited to the fields above]`;
}

// Caps every text item of a tool result at OUTPUT_LIMIT_CHARS and says so
// whenever GitLab's reply was larger than what is shown.
export function limitOutput<T extends { content: TextItem[] }>(result: T, replyChars = upstreamReplyChars()): T {
  const limit = (item: TextItem) =>
    typeof item.text === "string" ? { ...item, text: limitText(item.text, replyChars) } : item;
  return { ...result, content: result.content.map(limit) };
}
